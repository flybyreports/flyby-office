// What the page knows: who is signed in, which company is showing, and that company's records.
// Records arrive from the service's pull route (the same one the phones use) and are kept in memory only.

import { api } from "./api.js";

const TOKEN_KEY = "flyby.office.token", TEAM_KEY = "flyby.office.team", UNTIL_KEY = "flyby.office.until";
const keep = {
  get(k) { try { return localStorage.getItem(k) || ""; } catch { return ""; } },
  set(k, v) { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch { /* private window: stays signed in until the tab closes */ } },
};
export const savedToken = () => keep.get(TOKEN_KEY);
export const saveToken = (t) => keep.set(TOKEN_KEY, t);
// When this sign-in ends (the service says so when the code is accepted: 30 days later). Kept only so the page can
// say why it is asking for a new code; the service is what actually ends the sign-in.
export const savedUntil = () => Number(keep.get(UNTIL_KEY)) || 0;
export const saveUntil = (ms) => keep.set(UNTIL_KEY, ms ? String(ms) : "");
export const savedTeam = () => keep.get(TEAM_KEY);
export const saveTeam = (id) => keep.set(TEAM_KEY, id);

export const store = {
  user: null,
  teams: [],
  teamId: "",
  loaded: false,      // the first full pull has finished
  seq: 0,
  shares: null,       // null until loaded; then a list from the shares route
  records: new Map(), // "kind:id" -> { kind, id, data, updatedAt, updatedBy }
};

export const team = () => store.teams.find((t) => t.id === store.teamId) || null;
export const canChange = () => { const t = team(); return !!t && t.role !== "viewer"; };
export const ROLE_NAMES = { owner: "Admin", editor: "Editor", viewer: "Viewer" };
export const ROLE_MEANS = { owner: "Manages people and the company's settings", editor: "Adds and changes jobs, photos and reports", viewer: "Can look at the team's work but not change it" };
export function personName(id) {
  const m = (team()?.members || []).find((p) => p.id === id);
  return m ? m.name || m.email.split("@")[0] : "";
}

export function takeSession(me) {
  store.user = me.user;
  store.teams = me.teams || [];
  if (!store.teams.some((t) => t.id === store.teamId)) {
    const saved = savedTeam();
    store.teamId = (store.teams.find((t) => t.id === saved) || store.teams[0] || { id: "" }).id;
  }
}

// Whether the company is paying. The service describes each company's plan when it says who is signed in:
//   plan: null                                    no plan: the company is on its free first report
//   plan: { id, expires, active, graceUntil }     a plan or trial; it counts as paid until `graceUntil` (three days
//                                                 past its end date, the same allowance the service and the phones give)
// "unknown" is anything else (an older service that does not say, or a reply that could not be read).
export function planState(t = team()) {
  if (!t || !("plan" in t)) return "unknown";
  if (t.plan === null) return "free";
  const until = Number(t.plan && t.plan.graceUntil);
  if (!t.plan || typeof t.plan !== "object" || !Number.isFinite(until) || until <= 0) return "unknown";
  return Date.now() < until ? "paid" : "free";
}
// "Require sign-off before sending" is one setting for the whole company, set by a team admin (on a phone, a tablet or
// the Team page here). The service says it with each company when it says who is signed in:
//   requireSignoff: true | false     the setting
//   (not there)                      an older service that does not have the setting: nothing is required, and the
//                                    Team page shows no switch, because it could not be saved
export const knowsSignoff = (t = team()) => !!t && typeof t.requireSignoff === "boolean";
export const requiresSignoff = (t = team()) => !!t && t.requireSignoff === true;
// The service's answer to a change of the setting (or its refusal of an unsigned report) is kept straight away.
export function keepSignoff(teamId, value) {
  const mine = store.teams.find((x) => x.id === teamId);
  if (!mine) return;
  if (typeof value === "boolean") mine.requireSignoff = value; else delete mine.requireSignoff;
}

// Takes what the service now says about the company that is showing (a reply from /me or from a team admin route,
// which answer the same way): its people, invites, roles, primary owner, plan and settings. Returns false when the
// person is no longer in that company.
export function keepTeam(me) {
  const teamId = store.teamId, fresh = ((me && me.teams) || []).find((x) => x.id === teamId), mine = store.teams.find((x) => x.id === teamId);
  if (!fresh || !mine) return false;
  for (const k of Object.keys(mine)) if (!(k in fresh)) delete mine[k];
  Object.assign(mine, fresh);
  return true;
}
// Who is on the team, who is invited and what they may do, asked again (an admin on a phone can change any of it).
// Resolves true when something on the Team page is different.
export async function refreshTeam() {
  const teamId = store.teamId, t = team();
  const was = JSON.stringify(t && [t.members, t.invites, t.inviteRoles, t.ownerId, t.role, t.teamSettings, t.requireSignoff]);
  const me = await api.me();
  if (teamId !== store.teamId || !keepTeam(me)) return false;
  const now = team();
  return was !== JSON.stringify([now.members, now.invites, now.inviteRoles, now.ownerId, now.role, now.teamSettings, now.requireSignoff]);
}
// "Editors can delete photos and reports": a team setting (on unless an admin turns it off). An editor may not delete
// photos, reports, jobs, scans or visits while it is off; the service refuses such a delete with "admins_only_delete".
export const knowsTeamSettings = (t = team()) => !!t && !!t.teamSettings && typeof t.teamSettings.editorsCanDelete === "boolean";
export const canDeleteWork = (t = team()) => !!t && t.role !== "viewer" && (t.role === "owner" || !knowsTeamSettings(t) || t.teamSettings.editorsCanDelete);
export const isPrimaryOwner = (id, t = team()) => !!t && !!t.ownerId && t.ownerId === id;

// Asks the service again who is paying (a plan can start or end while this page is open) and whether the company
// requires sign-off (an admin can change that on a phone at any time), and keeps the answers.
// Only the plan, the free report and that setting are taken: the company that is showing never changes underneath the page.
export async function refreshPlan() {
  const teamId = store.teamId;
  const me = await api.me();
  const fresh = (me.teams || []).find((x) => x.id === teamId), mine = store.teams.find((x) => x.id === teamId);
  if (!fresh || !mine || teamId !== store.teamId) return "unknown";
  if ("plan" in fresh) mine.plan = fresh.plan; else delete mine.plan;
  mine.freeReport = fresh.freeReport;
  keepSignoff(teamId, fresh.requireSignoff);
  return planState(mine);
}

export function resetRecords() {
  store.records = new Map(); store.seq = 0; store.loaded = false; store.shares = null; index = null;
  resetPay();
}

// Asks for everything after the last change seen. Returns true when something changed.
export async function pull() {
  const teamId = store.teamId;
  let changed = false;
  for (let page = 0; page < 200; page++) {
    const got = await api.pull(teamId, store.seq, pay.cursor);
    if (teamId !== store.teamId) return false;          // the company was switched while this was on its way
    // Payment requests come in the same answer, on their own cursor (payments.js has the rules). No `payments` key: this
    // service has no payments, so they are hidden and none are sent.
    const paid = takePayments(got.payments);
    if (paid.changed) changed = true;
    for (const r of got.records || []) {
      const key = `${r.kind}:${r.id}`;
      const have = store.records.get(key);
      if (have && (have.seq || 0) > (r.seq || 0)) continue;   // this page saved a newer copy while the answer was on its way
      if (r.deleted) store.records.delete(key); else store.records.set(key, r);
      changed = true;
    }
    store.seq = got.seq || store.seq;
    if (!got.more && !paid.more) break;
  }
  if (!store.loaded) { store.loaded = true; changed = true; }
  if (changed) index = null;
  return changed;
}

export async function loadShares() {
  const teamId = store.teamId;
  const got = await api.shares(teamId);
  if (teamId !== store.teamId) return false;
  const next = got.shares || [];
  const changed = JSON.stringify(next) !== JSON.stringify(store.shares);
  store.shares = next;
  return changed;
}
// Used after this page saves something, so the page shows it without waiting for the next pull.
export function putRecord(r) { store.records.set(`${r.kind}:${r.id}`, r); index = null; }
export function dropRecord(kind, id) { store.records.delete(`${kind}:${id}`); index = null; }
export const shareFor = (jobId) => (store.shares || []).find((s) => s.job_id === jobId) || null;

// ---- Looking things up ----
let index = null;
function built() {
  if (index) return index;
  const by = { job: new Map(), photo: new Map(), report: new Map(), block: new Map(), comment: new Map(), visit: new Map() };
  for (const r of store.records.values()) if (by[r.kind]) by[r.kind].set(r.id, r);
  const group = (map, field) => {
    const out = new Map();
    for (const r of map.values()) {
      const k = r.data?.[field];
      if (!k) continue;
      if (!out.has(k)) out.set(k, []);
      out.get(k).push(r);
    }
    return out;
  };
  index = { by, photosOf: group(by.photo, "jobID"), reportsOf: group(by.report, "jobID"), blocksOf: group(by.block, "reportID"), commentsOf: group(by.comment, "blockID"), visitsOf: group(by.visit, "jobID") };
  for (const list of index.visitsOf.values()) list.sort(visitOrder);
  for (const list of index.photosOf.values()) list.sort((a, b) => photoTime(b) - photoTime(a));
  for (const list of index.reportsOf.values()) list.sort((a, b) => reportTime(b) - reportTime(a));
  for (const list of index.blocksOf.values()) list.sort((a, b) => (a.data.order || 0) - (b.data.order || 0));
  return index;
}

export const photoTime = (p) => Number(p.data.takenAt) || p.updatedAt || 0;
export const reportTime = (r) => Number(r.data.submittedAt) || Number(r.data.updatedAt) || Number(r.data.createdAt) || r.updatedAt || 0;
export const isSubmitted = (r) => r.data.status === "submitted";
// The phone's rule: a submitted report, or one somebody signed off, is not edited until it is reopened there.
export const isSigned = (r) => !!r.data.signoffAt;
export const isLocked = (r) => isSubmitted(r) || isSigned(r);

export const job = (id) => built().by.job.get(id) || null;
export const photo = (id) => built().by.photo.get(id) || null;
export const report = (id) => built().by.report.get(id) || null;
export const photosOf = (jobId) => built().photosOf.get(jobId) || [];
export const reportsOf = (jobId) => built().reportsOf.get(jobId) || [];
export const blocksOf = (reportId) => built().blocksOf.get(reportId) || [];
export const commentsOn = (blockId) => built().commentsOf.get(blockId) || [];
export const allReports = () => [...built().by.report.values()].sort((a, b) => reportTime(b) - reportTime(a));

// When a job last saw any work, for putting the busiest jobs first.
export function jobTime(j) {
  const p = photosOf(j.id)[0], r = reportsOf(j.id)[0];
  return Math.max(Number(j.data.createdAt) || 0, p ? photoTime(p) : 0, r ? reportTime(r) : 0);
}
export const allJobs = () => [...built().by.job.values()].sort((a, b) => jobTime(b) - jobTime(a));

// What came in during the last `days` days: photos taken, reports started, reports submitted, reports signed off.
export function recentActivity(days = 7) {
  const from = Date.now() - days * 86_400_000;
  const out = [];
  const b = built().by;
  for (const p of b.photo.values()) if (photoTime(p) >= from && b.job.has(p.data.jobID)) out.push({ what: "photo", at: photoTime(p), jobId: p.data.jobID, rec: p });
  for (const r of b.report.values()) {
    if (!b.job.has(r.data.jobID)) continue;
    const d = r.data;
    if (isSubmitted(r)) { if (Number(d.submittedAt) >= from) out.push({ what: "submitted", at: Number(d.submittedAt), jobId: d.jobID, rec: r }); }
    else if ((Number(d.createdAt) || r.updatedAt || 0) >= from) out.push({ what: "started", at: Number(d.createdAt) || r.updatedAt, jobId: d.jobID, rec: r });
    if (Number(d.signoffAt) >= from) out.push({ what: "signed", at: Number(d.signoffAt), jobId: d.jobID, rec: r });
  }
  return out.sort((x, y) => y.at - x.at);
}

// ---- Assigned visits ----
// A visit is a person, a day (and, if it matters, a time of day) and the reports to complete on a job. It is not a
// calendar: no lengths, no reminders, no time zones.
// The Android app defines the record (its Sync.kt), and this page reads and writes exactly that, through the same
// pull and push as everything else:
//   jobID         the job
//   assigneeID    the Flyby account id of the person going
//   assigneeName  their name as it was when the visit was assigned
//   day           "yyyy-MM-dd", a calendar day where it was assigned (no time, no time zone)
//   templates     the names of the reports to complete, a list of words (built-in checklists: see CHECKLISTS)
//   note          up to 300 characters
//   createdBy     the name of whoever assigned it
//   createdByID   the account id of whoever assigned it (or last gave it to someone else); left out when not known,
//                 and the service then keeps the one it has. Check-in alerts tell this person.
//   createdAt     when (milliseconds)
//   doneAt        when it was marked done (milliseconds), or null while it is still to do
//   time          optional: "HH:mm" (24-hour), the job's own clock time. Missing, null or anything else = any time
// Anything else a record carries is sent back untouched.
export const NOTE_MAX = 300;
// Built-in checklists are told apart by a stable id, never by the name shown (owner decision 6, 22 Dec 2026). Their
// names are now sentence case ("Roof inspection"); before that they were Title Case ("Roof Inspection"). The phones
// differ in what they store: Android uses the id ("roof-inspection") and keeps the old name in saved data; the iPhone
// keeps the old Title Case name as its key. Both match names in any case, and so does this page: a stored id, the
// name now or the old name all mean the same checklist. What a visit already says is never rewritten, and a built-in
// newly ticked here is written under its old name, the one every copy of the apps, old or new, recognizes.
export const CHECKLISTS = [
  { id: "roof-inspection", name: "Roof inspection", former: "Roof Inspection" },
  { id: "storm-damage", name: "Storm damage", former: "Storm Damage" },
  { id: "final-walkthrough", name: "Final walkthrough", former: "Final Walkthrough" },
  { id: "job-completion", name: "Job completion", former: "Job Completion" },
  { id: "site-safety", name: "Site safety", former: "Site Safety" },
];
const OTHER_REPORTS = ["Walk & Talk", "Photo report"];
const same = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
// Which built-in checklist a stored name or id means, or null (a company's own checklist, or another kind of report).
export const checklistOf = (stored) => CHECKLISTS.find((c) => same(c.id, stored) || same(c.name, stored) || same(c.former, stored)) || null;
// How a stored report name is shown: a built-in under its name now, anything else as it was written.
export const reportLabel = (stored) => { const c = checklistOf(stored); return c ? c.name : String(stored); };
// Whether two stored names mean the same report (a built-in under its id, old or new name; or the same words in any case).
export const sameReport = (a, b) => same(a, b) || (!!checklistOf(a) && checklistOf(a) === checklistOf(b));
// The reports a visit can ask for: the apps' built-in checklists, then the two other kinds of report. (A company's own
// checklists are kept on the phone that made them and are not in the company's records, so this page cannot list
// them; one already named on a visit is kept and shown.) `label` is shown; `write` is what a new tick stores.
export const VISIT_REPORTS = [...CHECKLISTS.map((c) => ({ label: c.name, write: c.former })), ...OTHER_REPORTS.map((r) => ({ label: r, write: r }))];
const two = (n) => String(n).padStart(2, "0");
// A calendar day on this computer, as the record writes it. "Today" is this browser's own date.
export const localDay = (d = new Date()) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
// The day as a date on this computer (noon, so no clock change can move it), or null when it is not a day.
export function dayDate(day) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(day || ""));
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12);
  return localDay(d) === m[0] ? d : null;
}
export function addDays(day, n) { const d = dayDate(day) || new Date(); d.setDate(d.getDate() + n); return localDay(d); }
// The Sunday that starts the week `day` is in.
export const weekStart = (day) => addDays(day, -(dayDate(day) || new Date()).getDay());
// The apps' rule: done when doneAt holds a number.
export const visitDone = (v) => v.data.doneAt !== null && v.data.doneAt !== undefined && !Number.isNaN(Number(v.data.doneAt));
export const visitReports = (v) => (Array.isArray(v.data.templates) ? v.data.templates : []).map((t) => String(t)).filter((t) => t.trim());
// The visit's time of day as "HH:mm", or "" when it has none (missing, null, or not a time: all read as "any time").
export const visitTime = (v) => (typeof v.data.time === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v.data.time) ? v.data.time : "");
// By day; within a day, visits with a time first (earliest first), then the rest in the order they were assigned.
const byTime = (a, b) => { const x = visitTime(a), y = visitTime(b); return x && y ? (x < y ? -1 : x > y ? 1 : 0) : x ? -1 : y ? 1 : 0; };
const visitOrder = (a, b) => (String(a.data.day) < String(b.data.day) ? -1 : String(a.data.day) > String(b.data.day) ? 1 : byTime(a, b) || (Number(a.data.createdAt) || 0) - (Number(b.data.createdAt) || 0) || (a.id < b.id ? -1 : 1));
export const visit = (id) => built().by.visit.get(id) || null;
export const visitsOf = (jobId) => built().visitsOf.get(jobId) || [];
// Every visit to a job that is here, by day, then by time, then in the order they were assigned (the apps' order).
export const allVisits = () => [...built().by.visit.values()].filter((v) => built().by.job.has(v.data.jobID)).sort(visitOrder);
// The people a visit can be given to: everyone on the team who can make reports.
export const visitPeople = () => (team()?.members || []).filter((m) => m.role !== "viewer").map((m) => ({ id: m.id, name: m.name || m.email.split("@")[0] }));
// Saves one visit (or removes it) through the same push the report editor uses. `base` is the change number this page
// last saw for the visit (0 for a new one): if someone else changed it meanwhile the service does not save, and the
// answer says so with their version: { conflict: true, theirs: record | null (they removed it), seq }.
export async function saveVisit(id, data, base, remove = false) {
  const teamId = store.teamId;
  const got = await api.push(teamId, [{ kind: "visit", id, data, base, ...(remove ? { deleted: true } : {}) }]);
  if (teamId !== store.teamId) return { ok: false };          // the company was switched while this was on its way
  const c = (got.conflicts || []).find((x) => x.kind === "visit" && x.id === id);
  if (c) {
    if (c.deleted) dropRecord("visit", id); else putRecord(c);
    return { ok: false, conflict: true, theirs: c.deleted ? null : c, seq: c.seq || 0 };
  }
  // Deleting is admin-only in this company (an admin turned "Editors can delete photos and reports" off): the visit
  // stays, and the service sends its stored copy back.
  const no = (got.refused || []).find((x) => x.kind === "visit" && x.id === id);
  if (no) {
    if (no.record && !no.record.deleted) putRecord(no.record);
    if (no.code === "admins_only_delete" && team()) team().teamSettings = { ...(team().teamSettings || {}), editorsCanDelete: false };
    return { ok: false, refused: no.error || "That wasn't saved.", code: no.code || "" };
  }
  const saved = (got.saved || []).find((x) => x.kind === "visit" && x.id === id);
  if (remove) dropRecord("visit", id);
  else putRecord({ kind: "visit", id, data, seq: saved ? saved.seq : got.seq || 0, updatedAt: Date.now(), updatedBy: store.user ? store.user.id : "", deleted: false });
  return { ok: true };
}

// ---- Client approval on the report link ----
// A client link can ask the client to approve one report: they type their name and press Approve on the link, and the
// service puts that on the report as its sign-off (signoffMethod "link"). Each link says where its approval stands:
//   ask_approval      the company asked for approval on this link
//   approval_report   the report it named (null: the newest submitted report on the link)
//   approval          null, or { name, at, report, for_earlier_version, … } once the client has approved
//   can_ask_again     the approved report has changed since (and is still there): asking again on the same link
//                     clears that approval and shows the client the form again, for the report as it is now
//   earlier_approvals approvals given on this link before the one above ([{ name, at, report }], oldest first)
// An approval is for the words the client was shown. When the report has changed since, the service says
// `for_earlier_version`, and that approval no longer counts as a sign-off for sending.
// The choice, and the one sentence that says what it means, wherever it is offered.
export const ASK_NAME = "Ask the client to approve", ASK_MEANS = "They type their name and tap Approve on the link. It counts as the report's sign-off.";
export const ALREADY_APPROVED = "This job's client link has already been approved, so what it asks can't be changed. To ask again, switch the link off on the job's page and create a new one.";
export const NO_APPROVAL_YET = "The link was made, but asking for approval isn't available yet, so it is a view-only link.";
export const isLinkSignoff = (r) => !!r.data.signoffAt && r.data.signoffMethod === "link";
// The report a link asks (or asked) the client to approve, or "" when there is none.
export function linkAsksFor(s) {
  if (!s) return "";
  if (s.approval) return s.approval.report || "";
  if (!s.ask_approval) return "";
  if (s.approval_report) return s.approval_report;
  const done = reportsOf(s.job_id).filter(isSubmitted).sort((a, b) => (Number(b.data.submittedAt) || 0) - (Number(a.data.submittedAt) || 0));
  return done[0] ? done[0].id : "";
}
// Where approval stands on a link: null (never asked), { state: "waiting" }, or { state: "approved" | "earlier", name, at }.
// A link that is waiting again after the company asked again also carries `earlier`: { name, at } of the last approval
// of an earlier version of that report, or null.
export function linkApproval(s) {
  if (!s) return null;
  if (s.approval) return { state: s.approval.for_earlier_version ? "earlier" : "approved", name: s.approval.name || "the client", at: Number(s.approval.at) || 0 };
  return s.ask_approval ? { state: "waiting", earlier: earlierApproval(s, linkAsksFor(s)) } : null;
}
export function earlierApproval(s, reportId) {
  const mine = ((s && s.earlier_approvals) || []).filter((a) => a && a.report === reportId), a = mine[mine.length - 1];
  return a ? { name: a.name || "the client", at: Number(a.at) || 0 } : null;
}
// The same, for one report. (With the link switched off, a report approved on it still says so: that is on the report.)
export function reportApproval(r) {
  const s = shareFor(r.data.jobID), mine = !!s && linkAsksFor(s) === r.id;
  if (mine && s.approval) return linkApproval(s);
  // Asked again after the report changed: the report still carries the earlier approval as its sign-off until the
  // client approves again, and the link is what says it is waiting.
  const waiting = mine ? linkApproval(s) : null, again = !!waiting && !!waiting.earlier && waiting.earlier.at === Number(r.data.signoffAt);
  if (isLinkSignoff(r) && !again) return { state: "approved", name: r.data.signoffName || "the client", at: Number(r.data.signoffAt) || 0 };
  return waiting;
}
// True when the report's sign-off is an approval on the link for an earlier version of the report (whether or not
// the client has since been asked again).
export const signoffIsOld = (r) => isLinkSignoff(r) && ["earlier", "waiting"].includes((reportApproval(r) || {}).state);
// True when the link can ask the client again for this report: it was approved there, and has changed since.
export const canAskAgain = (r) => { const s = shareFor(r.data.jobID); return !!s && s.can_ask_again === true && !!s.approval && s.approval.report === r.id; };
// Signed off for sending: any sign-off, except a link approval of an earlier version (the service's rule too).
export const signedForSending = (r) => isSigned(r) && !signoffIsOld(r);
// Creates the job's client link, or changes what an existing one asks. `ask` as in api.createShare.
export async function shareJob(jobId, ask) {
  let got;
  try { got = await api.createShare(store.teamId, jobId, ask || undefined); }
  catch (e) { if (e && e.code === "already_approved") e.message = ALREADY_APPROVED; throw e; }
  // A service that does not know about approval yet makes a view-only link and says nothing about asking.
  if (ask && ask.on && got.ask_approval !== true) throw Object.assign(new Error(NO_APPROVAL_YET), { kind: "refused", code: "no_approval", share: got });
  return got;
}


// ---- Payment requests ----
// A company can ask a client for money and note what came in (the service's docs/payments-contract.md; the rules for
// every app are build/mockups/payments-spec.md). Optional, off unless a team admin turns it on. Flyby never moves, holds
// or confirms money. It is a "payment request", never an invoice or a receipt. Money is whole cents, never decimals.
// Payment data never comes with the team's own records: it is asked for with `payments=<cursor>` on the same pull and
// answered on its own cursor, only to people with the right (an admin, or an editor while "Let editors use payments" is
// on). This page keeps it in memory only, like everything else.
//   supported  the last answer had a `payments` key (an older service, during a rollback, has none)
//   access     this person may see and use payments right now
//   settings   the company's settings: { on, link, how, editors, planActive, blocked } (admins always; others while they have access)
//   requests   id -> { id, data: { jobId, reportId, amountCents, currency, what, createdBy, createdAt, canceledAt }, seq }
//   payments   id -> { id, data: { requestId, amountCents, method, receivedOn, note, recordedBy, createdAt }, seq }
export const pay = { supported: false, access: false, settings: null, cursor: 0, requests: new Map(), payments: new Map() };
function resetPay() { Object.assign(pay, { supported: false, access: false, settings: null, cursor: 0, requests: new Map(), payments: new Map() }); }

// Takes in a pull's `payments`. Returns { changed, more }: whether anything shown changed, and whether to ask again.
function takePayments(p) {
  const was = JSON.stringify([pay.supported, pay.access, pay.settings]);
  let changed = false, more = false;
  if (!p || typeof p !== "object") {
    // A service without payments: hide them; what is here and the cursor stay, so a service put back carries on.
    pay.supported = false; pay.access = false; pay.settings = null;
  } else {
    pay.supported = true;
    pay.settings = p.settings && typeof p.settings === "object" ? p.settings : null;
    if (p.access !== true) {
      // The right is gone (switched off, editors switched off, made a viewer): nothing about payments stays on the page,
      // and the cursor starts again, so everything comes again when the right comes back.
      pay.access = false;
      if (pay.requests.size || pay.payments.size || pay.cursor) changed = true;
      pay.requests = new Map(); pay.payments = new Map(); pay.cursor = 0;
    } else {
      pay.access = true;
      for (const r of p.records || []) {
        const map = r.kind === "payment_request" ? pay.requests : r.kind === "payment" ? pay.payments : null;
        if (!map || typeof r.id !== "string") continue;
        const have = map.get(r.id);
        if (have && (have.seq || 0) > (r.seq || 0)) continue;
        // A record whose job was deleted arrives deleted; it comes again in full if the job is put back.
        if (r.deleted) map.delete(r.id); else map.set(r.id, { id: r.id, data: r.data || {}, seq: r.seq || 0, updatedAt: r.updatedAt, updatedBy: r.updatedBy });
        changed = true;
      }
      pay.cursor = Number(p.seq) || pay.cursor;
      more = p.more === true;
    }
  }
  if (was !== JSON.stringify([pay.supported, pay.access, pay.settings])) changed = true;
  return { changed, more };
}

export const isAdmin = (t = team()) => !!t && t.role === "owner";
// Payments show anywhere on the page: on, the person's role includes them, and Flyby hasn't switched them off.
export const payShown = () => pay.supported && pay.access && !!pay.settings && pay.settings.on === true && pay.settings.blocked !== true;
// New requests (and their links) need an active plan; recording on existing ones still works without.
export const payCanRequest = () => payShown() && pay.settings.planActive !== false;
// The settings a team admin sees on the Team page (they are told about them even while payments are off).
export const paySettingsShown = () => isAdmin() && pay.supported && !!pay.settings;
// The settings as the service last said them (after this page changed them, straight away).
export function keepPaySettings(settings) { if (settings && typeof settings === "object") pay.settings = settings; }

// A request with its payments and what follows from them. Worked out, never kept.
//   received = sum of its payments; left = what is still owed, never below zero (two phones recording at the same time
//   without a signal may go over: that shows as Paid); state = "canceled" | "paid" | "outstanding".
export function requestView(r) {
  const pays = [...pay.payments.values()].filter((p) => p.data.requestId === r.id)
    .sort((a, b) => (String(a.data.receivedOn) < String(b.data.receivedOn) ? -1 : String(a.data.receivedOn) > String(b.data.receivedOn) ? 1 : (Number(a.data.createdAt) || 0) - (Number(b.data.createdAt) || 0)));
  const amount = Math.trunc(Number(r.data.amountCents) || 0), received = pays.reduce((n, p) => n + Math.trunc(Number(p.data.amountCents) || 0), 0);
  const left = Math.max(0, amount - received), canceled = r.data.canceledAt !== null && r.data.canceledAt !== undefined;
  const last = pays.reduce((a, p) => (!a || (Number(p.data.createdAt) || 0) > (Number(a.data.createdAt) || 0) || ((Number(p.data.createdAt) || 0) === (Number(a.data.createdAt) || 0) && p.id > a.id) ? p : a), null);
  return { request: r, payments: pays, amount, received, left, canceled, state: canceled ? "canceled" : left === 0 ? "paid" : "outstanding", last, canCancel: !canceled && pays.length === 0 };
}
// Every request on a job that is still here, newest first. Only while payments show.
export function requestViews(jobId = "") {
  if (!payShown()) return [];
  return [...pay.requests.values()].filter((r) => (!jobId || r.data.jobId === jobId) && job(r.data.jobId))
    .sort((a, b) => (Number(b.data.createdAt) || 0) - (Number(a.data.createdAt) || 0) || (a.id < b.id ? 1 : -1)).map(requestView);
}
// What the company is still owed: what is left on requests that are not canceled, on jobs that are still here.
export const outstandingTotal = (views) => views.filter((v) => !v.canceled).reduce((n, v) => n + v.left, 0);

// Sends payment records, on their own (never with the team's records), and keeps the service's answer on the page.
// Each record is { kind, id, data, deleted? }. A new record goes whole; a cancel only { canceledAt }; an undo is the
// payment deleted. Saved records are never sent whole again (they are frozen once saved), and `source` never goes.
// Returns { saved: [...], refused: [{ kind, id, code, error, record? }], conflicts: [...] }.
export async function pushPayments(records) {
  const teamId = store.teamId;
  const got = await api.push(teamId, records);
  if (teamId !== store.teamId) return { saved: [], refused: [], conflicts: [] };
  const answer = got.payments || { saved: [], refused: [], conflicts: [] };
  const mapOf = (kind) => (kind === "payment_request" ? pay.requests : pay.payments);
  for (const s of answer.saved || []) {
    const sent = records.find((r) => r.kind === s.kind && r.id === s.id);
    if (!sent) continue;
    const map = mapOf(s.kind), have = map.get(s.id);
    if (sent.deleted) map.delete(s.id);
    else map.set(s.id, { id: s.id, data: have ? { ...have.data, ...sent.data } : { ...sent.data }, seq: s.seq || 0, updatedAt: Date.now(), updatedBy: store.user ? store.user.id : "" });
  }
  // Someone else's newer copy, or the stored copy that comes back with a refusal: that is what is true now.
  for (const c of answer.conflicts || []) { const map = mapOf(c.kind); if (c.deleted) map.delete(c.id); else map.set(c.id, { id: c.id, data: c.data || {}, seq: c.seq || 0 }); }
  for (const r of answer.refused || []) if (r.record && r.record.data) mapOf(r.kind).set(r.id, { id: r.id, data: r.record.data, seq: r.record.seq || 0 });
  return { saved: answer.saved || [], refused: answer.refused || [], conflicts: answer.conflicts || [] };
}

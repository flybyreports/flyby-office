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
}

// Asks for everything after the last change seen. Returns true when something changed.
export async function pull() {
  const teamId = store.teamId;
  let changed = false;
  for (let page = 0; page < 200; page++) {
    const got = await api.pull(teamId, store.seq);
    if (teamId !== store.teamId) return false;          // the company was switched while this was on its way
    for (const r of got.records || []) {
      const key = `${r.kind}:${r.id}`;
      const have = store.records.get(key);
      if (have && (have.seq || 0) > (r.seq || 0)) continue;   // this page saved a newer copy while the answer was on its way
      if (r.deleted) store.records.delete(key); else store.records.set(key, r);
      changed = true;
    }
    store.seq = got.seq || store.seq;
    if (!got.more) break;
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
//   templates     the names of the reports to complete, a list of words
//   note          up to 300 characters
//   createdBy     the name of whoever assigned it
//   createdAt     when (milliseconds)
//   doneAt        when it was marked done (milliseconds), or null while it is still to do
//   time          optional: "HH:mm" (24-hour), the job's own clock time. Missing, null or anything else = any time
// Anything else a record carries is sent back untouched.
export const NOTE_MAX = 300;
// The reports a visit can ask for: the apps' built-in checklists, then the two other kinds of report. (A company's own
// checklists are kept on the phone that made them and are not in the company's records, so this page cannot list
// them; one already named on a visit is kept and shown.)
export const VISIT_REPORTS = ["Roof Inspection", "Storm Damage", "Final Walkthrough", "Job Completion", "Site Safety", "Walk & Talk", "Photo report"];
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

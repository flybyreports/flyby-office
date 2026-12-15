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
  const by = { job: new Map(), photo: new Map(), report: new Map(), block: new Map(), comment: new Map() };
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
  index = { by, photosOf: group(by.photo, "jobID"), reportsOf: group(by.report, "jobID"), blocksOf: group(by.block, "reportID"), commentsOf: group(by.comment, "blockID") };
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

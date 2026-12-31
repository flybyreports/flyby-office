// Calls to the Flyby Reports service. Every failure becomes a Problem with a plain sentence people can act on;
// status numbers and raw replies never reach the screen.

import { API, CONTACT } from "./config.js";

export class Problem extends Error {
  // kind: "signedout" | "offline" | "forbidden" | "missing" | "refused" | "server"
  // code: the service's own name for a refusal the page handles specially ("signoff_required", "already_approved",
  //       the payment codes such as "plan_required" or "payments_blocked"), or "".
  constructor(kind, message, code = "") { super(message); this.kind = kind; this.code = code; }
}

const SENTENCES = {
  signedout: "You've been signed out. Sign in again to continue.",
  expired: "For your security, please sign in again.",      // a sign-in on the web lasts 30 days
  offline: "Can't reach Anthus. Check your internet connection. This page will keep trying.",
  forbidden: "Your role on this team doesn't allow that. Ask a team admin if you need it changed.",
  missing: "That isn't there anymore. It may have been removed.",
  server: `Something went wrong on our side. Try again in a minute. If it keeps happening, email ${CONTACT}.`,
};
export const sentence = (kind) => SENTENCES[kind] || SENTENCES.server;

let token = "";
export const setToken = (t) => { token = t || ""; };
export const hasToken = () => !!token;

// `file`, when given, is sent as it is (a PDF being uploaded): { bytes, type }.
async function send(method, path, body, raw, file) {
  const headers = {};
  if (token) headers.authorization = "Bearer " + token;
  if (body !== undefined) headers["content-type"] = "application/json";
  if (file) headers["content-type"] = file.type;
  let reply;
  try {
    reply = await fetch(API + path, { method, headers, body: file ? file.bytes : body !== undefined ? JSON.stringify(body) : undefined, credentials: "omit", cache: "no-store" });   // nothing is left in the browser's cache on a shared computer
  } catch {
    throw new Problem("offline", SENTENCES.offline);
  }
  if (reply.ok) return raw ? reply : reply.json().catch(() => ({}));
  // The service writes its refusals as plain sentences ("That code isn't right."); those are shown as they are.
  const told = await reply.json().catch(() => null);
  const said = told && typeof told.error === "string" ? told.error : "", code = told && typeof told.code === "string" ? told.code : "";
  const signingIn = path.startsWith("/auth/start") || path.startsWith("/auth/verify");
  if (reply.status === 401 && !signingIn) throw new Problem("signedout", SENTENCES.signedout);
  if (reply.status === 403) throw new Problem("forbidden", said || SENTENCES.forbidden, code);
  if (reply.status === 404) throw new Problem("missing", SENTENCES.missing, code);
  if (reply.status >= 500) throw new Problem("server", signingIn && said ? said : SENTENCES.server);
  throw new Problem("refused", said || SENTENCES.server, code);
}

export const api = {
  start: (email) => send("POST", "/auth/start", { email }),
  // `web: true` tells the service this sign-in is from the office web app: it lasts 30 days, and the reply says when
  // it ends (`expires`). Phone and tablet sign-ins do not end.
  verify: (email, code) => send("POST", "/auth/verify", { email, code, name: "", web: true }),
  me: () => send("GET", "/me"),
  setName: (name) => send("PATCH", "/me", { name }),
  // Makes a company with the person signed in as its admin (the same route the phones use when someone has no company
  // yet). The reply is the same as `me`. The free first report and the team rules come with it, as on a phone.
  makeCompany: (name) => send("POST", "/teams", { name }),
  // "Require sign-off before sending", for the whole company. Only a team admin may change it; the reply is the same
  // as `me`. (A service that does not know the setting yet answers with a refusal, so the page offers no switch then.)
  setSignoff: (team, on) => send("PATCH", `/teams/${team}`, { requireSignoff: !!on }),
  signOut: () => send("POST", "/auth/signout", {}),
  // `payments`, when given, is this page's payment cursor: the answer then also carries the company's payment requests
  // and payments (see store.js). Without it the answer is exactly what it always was.
  pull: (team, since, payments) => send("GET", `/teams/${team}/pull?since=${since}` + (payments === undefined ? "" : `&payments=${payments}`)),
  // Saves records. Each may carry `base`, the change number last seen for it: the service then refuses that record if
  // someone else changed it meanwhile, and the reply lists it under `conflicts` with their version (see editor.js).
  push: (team, records) => send("POST", `/teams/${team}/push`, { records }),
  shares: (team) => send("GET", `/teams/${team}/shares`),
  // Payment requests (the service's docs/payments-contract.md). Settings: only a team admin may change them; send only
  // the fields to change. The reply is { settings }.
  paymentSettings: (team, fields) => send("PATCH", `/teams/${team}/payment-settings`, fields),
  // The client's link for one payment request: { url, … }. Asking again for the same request gives the same link.
  paymentLink: (team, request, withReport) => send("POST", `/teams/${team}/payment-links`, { request, withReport: !!withReport }),
  // `ask`, when given, says whether the link asks the client to approve: { on, report }. `report` (only with on) names
  // the report to approve; a draft named this way is shown on the link. Without `ask` the request is what it always was.
  createShare: (team, job, ask) => send("POST", `/teams/${team}/shares`, ask ? { job, askApproval: !!ask.on, ...(ask.on && ask.report ? { report: ask.report } : {}) } : { job }),
  removeShare: (team, job) => send("DELETE", `/teams/${team}/shares/${encodeURIComponent(job)}`),
  file: async (team, name) => (await send("GET", `/teams/${team}/files/${encodeURIComponent(name)}`, undefined, true)).blob(),
  // The same route the phones upload photos and report PDFs through.
  putFile: (team, name, bytes, type) => send("PUT", `/teams/${team}/files/${encodeURIComponent(name)}`, undefined, false, { bytes, type }),
  // Emails a report's PDF (already uploaded as report-{id}.pdf) to the client. Replies go to the person signed in.
  // `tzOffset` is how far this computer's clock is from UTC, so the date in the email is the date printed on the PDF.
  sendReport: (team, reportId, to, note, tzOffset) => send("POST", `/teams/${team}/reports/${encodeURIComponent(reportId)}/send`, { to, note, tzOffset }),
  // ---- Team admin (the service's team.js and its member routes). Most replies are the same as `me`. ----
  // Inviting an address that already has an account adds that person straight away; asking again for an address
  // already invited sends the email again (and changes the role). A plan that is full is refused with a sentence.
  invite: (team, email, role) => send("POST", `/teams/${team}/invites`, { email, role }),
  cancelInvite: (team, email) => send("DELETE", `/teams/${team}/invites/${encodeURIComponent(email)}`),
  // role: "owner" (shown as Admin) | "editor" | "viewer"
  setRole: (team, userId, role) => send("PATCH", `/teams/${team}/members/${encodeURIComponent(userId)}`, { role }),
  removeMember: (team, userId) => send("DELETE", `/teams/${team}/members/${encodeURIComponent(userId)}`),
  // Ends every sign-in the person has, on every phone, tablet and browser: { ok, signedOut, self }.
  signOutEverywhere: (team, userId) => send("POST", `/teams/${team}/members/${encodeURIComponent(userId)}/sign-out`, {}),
  // Makes a teammate the company's primary owner (and an admin): the reply is `me` plus { ownerId, planNote }.
  handover: (team, to) => send("POST", `/teams/${team}/handover`, { to }),
  // Admins: the company's activity, newest first: { items, next } (`next` is the `before` for the following page).
  activity: (team, before) => send("GET", `/teams/${team}/activity?limit=50` + (before ? `&before=${before}` : "")),
  // { editorsCanDelete } (admins). The reply is { settings }.
  setTeamSettings: (team, fields) => send("PATCH", `/teams/${team}/team-settings`, fields),
  hasFile: async (team, name) => {
    try { await send("HEAD", `/teams/${team}/files/${encodeURIComponent(name)}`, undefined, true); return true; }
    catch (e) { if (e.kind === "missing") return false; throw e; }
  },
};

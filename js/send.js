// Finishing a draft report from the office: "Preview and send" shows the PDF the client gets, with the phone's
// choices (style, cover page), then "Send to client" opens "Share report": Email, Copy link, Download PDF, Print.
// It follows the phone (ReportEditorView.swift, ReportPreviewView.swift, ShareReportSheet.swift in the iPhone app):
// the same checks before sending and the same words. Once something has actually gone out (Email, Copy link or
// Print), the PDF is stored under the phones' file name (report-{id}.pdf) and the report becomes Submitted.
// Download PDF depends on the company's plan:
//   with a plan or trial   people download just to look, so it saves a copy to this computer and nothing else
//                          happens: nothing is stored on the service and the report stays a draft.
//   with no plan           the company is on its free first report, and on the phones making the PDF spends it. So
//                          here the download counts as sending, exactly like the other three: the PDF is stored,
//                          the report becomes Submitted (which is what spends the free report on the service) and
//                          it locks. The panel says so before anything is pressed.
//   not known              (the service could not be asked) treated as no plan.
// Closing without sending leaves the report a draft; so does anything that fails on the way.
//
// A company can require a sign-off before a report is sent (one setting for the whole company; see store.js). While
// it is on, a report nobody has signed off is not submitted from here by any route: "Send to client" says why and
// what to do instead of opening Share report. A signature is collected in the app on a phone or tablet, never here.
// The preview still works, and so does a download that only saves a copy (a company with a plan or trial).
// The other way to get a sign-off starts here: the job's client link can ask the client to approve the report (they
// type their name and press Approve on the link; the service records that as the report's sign-off). The message
// offers it ("Ask client to approve"), and the two places a link is made from a report have the same choice as a switch.
//
// A report that is already Submitted has "Share PDF again" (the phone's words) beside "Open PDF": the same panel, but
// it works on the PDF that is already stored (report-{id}.pdf) and changes nothing. See "Share PDF again" below.

import { api } from "./api.js";
import { CONTACT } from "./config.js";
import { store, report, job, photo, blocksOf, commentsOn, canChange, isSubmitted, putRecord, dropRecord, loadShares, shareFor, planState, refreshPlan, requiresSignoff, keepSignoff,
  shareJob, linkAsksFor, linkApproval, reportApproval, signoffIsOld, signedForSending, canAskAgain, ALREADY_APPROVED, ASK_NAME, ASK_MEANS } from "./store.js";
import { h, add, icon, announce, approvalLine, earlierWords, fullWhen } from "./dom.js";
import { notice } from "./photos.js";
import { STYLES, coverFor, coverJson, styleFor } from "./pdf/look.js";

let pv = null;      // the one preview that is open, or null

export const canSend = (r) => canChange() && !isSubmitted(r);
export function sendButton(r, route, onSent) {
  return h("button", { class: "btn btn-filled", type: "button", id: "preview-send", onclick: () => open(r.id, route, onSent) }, icon("eye"), "Preview and send");
}
// Signing out or switching company while the preview is open: it closes and nothing is sent.
export function drop() { if (again) again.close(); if (pv) { const d = pv.dialog; pv.gone = true; document.querySelectorAll("dialog.ask, dialog.sheet").forEach((x) => x.close()); d.close(); } }

// What the PDF is made from, so the preview can tell when a phone has changed the report underneath it.
function madeFrom(id) {
  const r = report(id);
  if (!r) return "";
  const j = job(r.data.jobID), d = r.data;
  return JSON.stringify([d.title, d.jobID, d.coverPhotoID, d.signoffAt, d.signoffName, signoffIsOld(r), j ? j.seq : 0,
    blocksOf(id).map((b) => [b.id, b.seq, b.data.photoID ? (photo(b.data.photoID) || {}).seq || 0 : 0])]);
}
// Called when new work has arrived from the service (app.js asks every 20 seconds).
export function refresh() {
  if (again && !again.sending) {
    // Sharing again is only for a submitted report. If a phone reopened it as a draft, or it was deleted, the panel closes.
    const r = report(again.id);
    if (!r || !isSubmitted(r)) { again.close(); notice(r ? "This report was reopened as a draft on a phone or tablet, so it has no PDF to share now." : "This report was deleted by someone on your team."); }
  }
  const p = pv;
  if (!p || p.sending || p.done) return;
  const r = report(p.id);
  if (!r || isSubmitted(r)) {
    drop();
    return notice(r ? "This report was submitted from a phone or tablet, so there is nothing left to send here." : "This report was deleted by someone on your team.");
  }
  if (p.built && p.from !== madeFrom(p.id) && !document.querySelector("dialog.ask, dialog.sheet")) {
    rebuild().then(() => { if (pv === p) announce("The report was changed by someone on your team. The preview shows the latest version."); });
  } else if (p.built && !document.querySelector("dialog.ask, dialog.sheet")) drawSide();      // e.g. the client link now waits for approval
}

const openTodos = (id) => blocksOf(id).flatMap((b) => commentsOn(b.id)).filter((c) => c.data.assignee && !c.data.done).length;
const unreviewed = (id) => blocksOf(id).filter((b) => b.data.aiDrafted).length;
// True when a download counts as sending: the company has no plan or trial, or that could not be found out.
// The service is asked each time, so a plan bought or ended while this page was open is seen.
async function checkPlan(p) {
  let state = "unknown";
  try { state = await refreshPlan(); } catch (e) { if (e && e.kind === "signedout") throw e; }
  if (pv === p) p.downloadSends = state !== "paid";
  return state;
}
// True when the company requires sign-off and nobody has signed this report off: it cannot be submitted from here.
// (An approval on the report link for an earlier version of the report does not count: the report has changed since.)
// Approved on the link for an earlier version, and the client has not been asked again.
const approvedEarlier = (r) => signoffIsOld(r) && (reportApproval(r) || {}).state === "earlier";
const needsSignoff = (id) => { const r = report(id); return !!r && requiresSignoff() && !signedForSending(r); };
// The report is filed under a job, so its client link can ask the client to approve it.
const SIGNOFF_NEEDED = "Your company requires a client's or manager's sign-off before a report is sent, and this report isn't signed off yet. You can share the report link and ask your client to approve it there, or get a sign-off in the Flyby Reports app on a phone or tablet. Then send the report from here or from the app.";
// No job, so no link: the app is the only way (the words this message has always had).
const SIGNOFF_NEEDED_APP = "Your company requires a client's or manager's sign-off before a report is sent, and this report isn't signed off yet. A sign-off can't be collected on this page. Get it in the Flyby Reports app on a phone or tablet, then send the report from there or from here.";
// Approved on the link, then changed: the same link can ask the client again.
const SIGNOFF_NEEDED_OLD = "Your company requires a client's or manager's sign-off before a report is sent. This report was approved on the report link, but it has changed since then, so that approval is for an earlier version. You can ask your client to approve it again on the same link, or get a new sign-off in the Flyby Reports app on a phone or tablet.";
// …and when the link cannot ask again (it is switched off, or the service does not say it can).
const SIGNOFF_NEEDED_OLD_APP = "Your company requires a client's or manager's sign-off before a report is sent. This report was approved on the report link, but it has changed since then, so that approval is for an earlier version. To send it, get a new sign-off in the Flyby Reports app on a phone or tablet.";
const SIDE_SIGNOFF = "This report needs a sign-off before it can be sent. Ask your client to approve it on the report link, or collect a sign-off in the Flyby Reports app on a phone or tablet.";
const SIDE_SIGNOFF_APP = "This report needs a sign-off before it can be sent. Sign-offs are collected in the Flyby Reports app on a phone or tablet.";
const SIDE_SIGNOFF_OLD = "This report was approved on the report link for an earlier version, and it has changed since then. Ask your client to approve it again on the link, or collect a new sign-off in the Flyby Reports app on a phone or tablet.";
const SIDE_SIGNOFF_OLD_APP = "This report was approved on the report link for an earlier version, and it has changed since then. It needs a new sign-off before it can be sent.";
const SIDE_WAITING = "Waiting for the client to approve on the report link. This page updates by itself when they do.";
const ASK_AGAIN = "Ask the client again";
// The switch for that choice, where a link is made from a report. Off unless switched on.
const askSwitch = (on, onchange) => h("label", { class: "switch", for: "share-ask" },
  h("span", { class: "switch-words" }, h("span", { class: "switch-name", text: ASK_NAME }), h("span", { class: "style-note", id: "share-ask-means", text: ASK_MEANS })),
  h("input", { type: "checkbox", role: "switch", id: "share-ask", checked: on, "aria-describedby": "share-ask-means", onchange: (ev) => onchange(ev.target.checked) }), h("span", { class: "switch-track", "aria-hidden": "true" }));
const SIGNOFF_COPY = " You can still download the PDF to look at. That doesn't send it, and the report stays a draft.";
const megabytes = (n) => (n < 100_000 ? `${Math.max(1, Math.round(n / 1000))} KB` : `${(n / 1_000_000).toFixed(1)} MB`);

// ---------------------------------------------------------------- Preview
async function open(reportId, route, onSent) {
  if (pv) return;
  const opener = document.activeElement;
  const pagesEl = h("div", { class: "preview-pages", id: "preview-pages", tabindex: "0", role: "region", "aria-label": "The report, as your client gets it" });
  const side = h("div", { class: "preview-side" });
  const dialog = h("dialog", { class: "preview", "aria-labelledby": "preview-title" },
    h("header", { class: "preview-top" },
      h("button", { class: "btn btn-text", type: "button", id: "preview-close", onclick: () => { if (!pv || !pv.sending) dialog.close(); } }, icon("close"), "Close"),
      h("h2", { id: "preview-title", text: "Preview" })),
    h("div", { class: "preview-body" }, pagesEl, side));
  pv = { id: reportId, route, onSent, dialog, pagesEl, side, choice: {}, built: null, missing: 0, look: {}, turn: 0, assets: null, sending: false, markReviewed: false, downloadSends: planState() !== "paid", asking: false };
  dialog.addEventListener("close", () => {
    const was = pv; pv = null;
    dialog.remove();
    if (was && was.assets) for (const a of was.assets.map.values()) if (a && a.bitmap && a.bitmap.close) a.bitmap.close();
    const back = document.getElementById("preview-send") || (opener && document.contains(opener) ? opener : document.getElementById("detail"));
    if (back && back.focus) back.focus();
  });
  // Escape closes the preview only when nothing is on its way out.
  dialog.addEventListener("cancel", (ev) => { if (pv && pv.sending) ev.preventDefault(); });
  document.body.appendChild(dialog);
  dialog.showModal();
  drawSide();
  const p = pv;
  checkPlan(p).then(() => { if (pv === p) drawSide(); }, () => {});      // signed out: the PDF's own requests say so
  await rebuild();
}

// Makes the PDF again (first time, or after a change of style or cover) and shows its pages.
async function rebuild() {
  const p = pv, turn = ++p.turn;
  p.built = null;
  status(h("p", { class: "preview-wait", role: "status" }, h("span", { class: "spinner", "aria-hidden": "true" }), "Making the PDF…"));
  drawSide();
  try {
    const { model, make, newAssets } = await import("./pdf/make.js");
    const { paint } = await import("./pdf/paint.js");
    if (!p.assets) p.assets = newAssets();
    const from = madeFrom(p.id);
    const { m, missing, look } = await model(p.id, p.assets, p.choice);
    const built = await make(m, p.assets);
    if (pv !== p || turn !== p.turn) return;
    p.built = built; p.from = from; p.missing = missing; p.look = look; p.title = m.reportTitle;
    p.pagesEl.textContent = "";
    built.pages.forEach((ops, n) => {
      const canvas = h("canvas", { class: "preview-page", role: "img", "aria-label": `Page ${n + 1} of ${built.pages.length}` });
      canvas.width = 612; canvas.height = 792;
      p.pagesEl.appendChild(canvas);
      const draw = () => paint(canvas, ops, p.assets, Math.min(2.5, Math.max(1.5, window.devicePixelRatio || 1) * 1.25));
      if (n < 2 || !("IntersectionObserver" in window)) draw();
      else { const io = new IntersectionObserver((seen) => { if (seen.some((e) => e.isIntersecting)) { io.disconnect(); draw(); } }, { root: p.pagesEl, rootMargin: "800px" }); io.observe(canvas); }
    });
    p.pagesEl.scrollTop = 0;
    announce(`Preview ready. ${built.pages.length} ${built.pages.length === 1 ? "page" : "pages"}.`);
  } catch (e) {
    if (pv !== p || turn !== p.turn) return;
    if (e && e.kind === "signedout") { p.dialog.close(); return p.route.problem(e); }
    status(h("div", { class: "preview-wait", role: "alert" },
      h("p", {}, h("strong", { text: "Couldn't create the PDF. " }), e && e.kind === "offline" ? "Check your internet connection and try again." : `Try again. If it keeps happening, email ${CONTACT}.`),
      h("button", { class: "btn btn-outline", type: "button", id: "preview-retry", onclick: rebuild }, "Try again")));
  }
  drawSide();
}
function status(el) { pv.pagesEl.textContent = ""; pv.pagesEl.appendChild(el); }

// The choices beside the pages: style, cover page, and the one filled button.
function drawSide() {
  const p = pv, r = report(p.id);
  if (!r) return;
  const keep = document.activeElement && p.side.contains(document.activeElement) ? document.activeElement.id : "";
  const own = { style: p.choice.style !== undefined ? p.choice.style : r.data.style, cover: p.choice.cover !== undefined ? p.choice.cover : r.data.cover };
  const style = styleFor(own, p.look), cover = coverFor(own, p.look);
  p.side.textContent = "";
  const styles = h("div", { class: "style-list", role: "group", "aria-labelledby": "pv-style-h" });
  for (const s of STYLES) {
    styles.appendChild(h("button", { class: "style-choice" + (s.key === style ? " is-on" : ""), type: "button", id: `pv-style-${s.key}`, "aria-pressed": String(s.key === style),
      onclick: () => { if (s.key === style) return; p.choice.style = s.key; saveLook(); rebuild().then(() => document.getElementById(`pv-style-${s.key}`)?.focus()); } },
      h("span", { class: "style-name" }, s.key === style && icon("check"), s.label), h("span", { class: "style-note", text: s.note })));
  }
  const box = h("input", { type: "checkbox", role: "switch", id: "pv-cover", checked: cover.on,
    onchange: (ev) => { p.choice.cover = coverJson({ ...cover, on: ev.target.checked }); saveLook(); rebuild().then(() => document.getElementById("pv-cover")?.focus()); } });
  const pages = p.built ? `${p.built.pages.length} ${p.built.pages.length === 1 ? "page" : "pages"} · ${megabytes(p.built.bytes.length)}` : "";
  add(p.side,
    h("div", { class: "preview-choices" },
      h("h3", { id: "pv-style-h", text: "Style" }), styles,
      h("label", { class: "switch", for: "pv-cover" }, h("span", { class: "switch-words" }, h("span", { class: "switch-name", text: "Cover page" }), h("span", { class: "style-note", text: cover.on ? "On" : "Off" })), box, h("span", { class: "switch-track", "aria-hidden": "true" })),
      needsSignoff(p.id) && h("p", { class: "note", id: "pv-signoff" }, icon("signed"), !approvedEarlier(r) ? (job(r.data.jobID) ? SIDE_SIGNOFF : SIDE_SIGNOFF_APP) : canAskAgain(r) ? SIDE_SIGNOFF_OLD : SIDE_SIGNOFF_OLD_APP),
      needsSignoff(p.id) && approvedEarlier(r) && canAskAgain(r) && h("div", { class: "actions pv-again" },
        h("button", { class: "btn btn-outline", type: "button", id: "pv-ask-again", onclick: () => askOnLink(p) }, icon("link"), ASK_AGAIN)),
      needsSignoff(p.id) && (reportApproval(r) || {}).state === "waiting" && h("p", { class: "note", role: "status", id: "pv-approval" }, icon("waiting"), SIDE_WAITING),
      p.said && h("p", { class: "note", role: "status", id: "pv-saved" }, icon("check"), p.said),
      p.missing > 0 && h("p", { class: "note note-warn", id: "pv-missing" }, icon("warn"), `${p.missing === 1 ? "1 photo hasn't" : `${p.missing} photos haven't`} finished uploading from the phone, so ${p.missing === 1 ? "it is" : "they are"} not in this PDF yet.`)),
    h("div", { class: "preview-send" },
      pages && h("p", { class: "muted small", id: "pv-size", text: pages }),
      h("button", { class: "btn btn-filled btn-wide", type: "button", id: "send-to-client", disabled: !p.built, onclick: sendTapped }, icon("send"), "Send to client"),
      // Said here, at the moment it matters (the phone's own sentence; with no plan a download counts too).
      h("p", { class: "muted small", id: "pv-marks", text: p.downloadSends ? "Sending or downloading marks the report as submitted." : "Sending marks the report as submitted." })));
  if (keep) document.getElementById(keep)?.focus();
}

// The look chosen here is kept on the report, as on the phone, so the phones print it the same way. Quiet: if this
// save does not get through, the choice still goes with the report when it is submitted.
async function saveLook() {
  const p = pv;
  try { await saveReport(p, (data) => ({ ...data, ...p.choice, updatedAt: Date.now() })); } catch { /* sent again with the submit */ }
}
// Saves a change to the report record on top of whatever is newest, so a change made on a phone meanwhile is kept.
// Returns the saved data, or null when the report turned out to be submitted already.
async function saveReport(p, change, extra = () => []) {
  for (let turn = 0; turn < 4; turn++) {
    const r = report(p.id);
    if (!r) throw Object.assign(new Error("This report was deleted by someone on your team."), { kind: "missing" });
    if (isSubmitted(r)) return null;
    const data = change(r.data);
    const records = [{ kind: "report", id: r.id, data, base: r.seq || 0 }, ...extra()];
    const got = await api.push(store.teamId, records);
    const mine = { updatedAt: Date.now(), updatedBy: store.user ? store.user.id : "", deleted: false };
    for (const s of got.saved || []) { const rec = records.find((x) => x.kind === s.kind && x.id === s.id); if (rec) putRecord({ kind: rec.kind, id: rec.id, data: rec.data, seq: s.seq, ...mine }); }
    for (const c of got.conflicts || []) { if (c.deleted) dropRecord(c.kind, c.id); else putRecord(c); }
    if (!(got.conflicts || []).length) return data;
  }
  throw new Error("busy");
}

// ---------------------------------------------------------------- Before sending: the phone's checks
// A small question on top of the preview. Resolves true when the filled button is chosen.
// `other`, when given, is one more outlined button; choosing it resolves "other".
function ask({ name, title, message, confirm, other = "", cancel = "Cancel", id }) {
  return new Promise((done) => {
    let answer = false;
    const d = h("dialog", { class: "ask", id, "aria-labelledby": id + "-t", "aria-describedby": id + "-m" },
      h("span", { class: "ask-icon", "aria-hidden": "true" }, icon(name)),
      h("h2", { id: id + "-t", text: title }), h("p", { id: id + "-m", text: message }),
      h("div", { class: "actions" },
        confirm && h("button", { class: "btn btn-filled", type: "button", id: id + "-yes", onclick: () => { answer = true; d.close(); } }, confirm),
        other && h("button", { class: "btn btn-outline", type: "button", id: id + "-other", onclick: () => { answer = "other"; d.close(); } }, other),
        h("button", { class: "btn btn-outline", type: "button", id: id + "-no", onclick: () => d.close() }, cancel)));
    d.addEventListener("close", () => { d.remove(); done(answer); });
    document.body.appendChild(d);
    d.showModal();
    (document.getElementById(id + "-no") || d).focus();
  });
}

async function sendTapped() {
  const p = pv, r = report(p.id);
  if (!r || !p.built || p.asking) return;
  p.asking = true;
  try { await beforeShare(p, r); } finally { p.asking = false; }
}
async function beforeShare(p, r) {
  const back = () => document.getElementById("send-to-client")?.focus();
  // A company can require a sign-off before a report is sent. The service is asked now, so a setting an admin switched
  // on or off since this page loaded counts (if it cannot be reached, the last answer stands). The client links are
  // asked for too: they say whether an approval on the link is still for the report as it is now.
  p.said = "";
  try { await checkPlan(p); } catch (e) { if (pv === p) { p.dialog.close(); p.route.problem(e); } return; }
  if (requiresSignoff()) { try { await loadShares(); } catch (e) { if (e && e.kind === "signedout") { if (pv === p) { p.dialog.close(); p.route.problem(e); } return; } } }
  if (pv !== p) return;
  drawSide();
  if (needsSignoff(p.id)) return signoffNeeded(p);
  const open = openTodos(p.id);
  if (open > 0 && !(await ask({ id: "ask-todos", name: "todo", title: `${open} open to-do${open === 1 ? "" : "s"}`, confirm: "Submit anyway",
    message: `Your team still has ${open === 1 ? "an open to-do" : "open to-dos"} on this report. The client never sees ${open === 1 ? "it" : "them"}, but the work may not be finished.` }))) return back();
  if (pv !== p) return;
  const n = unreviewed(p.id);
  p.markReviewed = false;
  if (n > 0) {
    if (!(await ask({ id: "ask-review", name: "sparkle", title: `${n} drafted section${n === 1 ? "" : "s"} not reviewed`, confirm: "Mark reviewed & submit",
      message: `You're sending this report, so give ${n === 1 ? "it" : "them"} a quick read. Sections drafted from a recording can get details wrong.` }))) return back();
    if (pv !== p) return;
    p.markReviewed = true;      // sections only count as reviewed once the report has actually gone out
  }
  // What Download PDF does depends on the company's plan, so the plan is asked for now and the panel says what is true.
  try { await checkPlan(p); } catch (e) { if (pv === p) { p.dialog.close(); p.route.problem(e); } return; }
  if (pv !== p) return;
  drawSide();
  share();
}

// The report cannot go out: the company requires a sign-off and it has none. Says why and what to do. With a plan or
// trial a download only saves a copy, so that is still offered here; with no plan a download would submit, so it is not.
// A report filed under a job has one more way: "Ask client to approve" (see askOnLink).
async function signoffNeeded(p) {
  const copy = !p.downloadSends, r = report(p.id);
  const old = !!r && approvedEarlier(r), again = old && canAskAgain(r), viaLink = !!r && !old && !!job(r.data.jobID);
  const yes = await ask({ id: "ask-signoff", name: "signed", title: "Sign-off needed", confirm: copy ? "Download PDF" : "", other: again ? ASK_AGAIN : viaLink ? "Ask client to approve" : "", cancel: "OK",
    message: (again ? SIGNOFF_NEEDED_OLD : old ? SIGNOFF_NEEDED_OLD_APP : viaLink ? SIGNOFF_NEEDED : SIGNOFF_NEEDED_APP) + (copy ? SIGNOFF_COPY : "") });
  if (pv !== p) return;
  if (yes === "other") return askOnLink(p);
  if (yes) {
    if (!p.built || p.from !== madeFrom(p.id)) await rebuild();      // someone changed the report meanwhile: the copy is the latest
    if (pv !== p) return;
    if (p.built) { saveFile(p.built.bytes, p.title); p.said = "PDF downloaded. The report is still a draft."; announce(p.said); drawSide(); }
  }
  document.getElementById("send-to-client")?.focus();
}

// "Ask client to approve", from the message above: the job's client link is made (or changed) to ask the client to
// approve this report, and the link is given to copy. The report stays a draft and nothing is sent; once the client
// has approved, it can be sent from here. Asked first, because the link then shows this draft to whoever has it.
function askOnLink(p) {
  approvalSheet(p.id, { alive: () => pv === p, problem: (e) => { p.dialog.close(); p.route.problem(e); },
    closed: () => { drawSide(); document.getElementById("send-to-client")?.focus(); } });
}
// "Ask the client again", on the job's page and the report's page: for a report that was approved on the link and has
// changed since. The same sheet; when it closes the page is drawn again, so it shows Waiting.
export function askAgainButton(r, route, id) {
  return h("button", { class: "btn btn-outline", type: "button", id, onclick: () => approvalSheet(r.id, { alive: () => true, problem: (e) => route.problem(e), closed: () => route.redraw(id) }) }, icon("link"), ASK_AGAIN);
}
// The sheet itself. `ctx`: alive() is false once whatever opened it is gone; problem(e) takes a signed-out;
// closed() runs when the sheet closes. Three questions, by what the job's link is now:
//   no approval yet            "Ask your client to approve this report?"   (a link is made, or the link starts asking)
//   approved, report changed   "Ask your client to approve again?"         (the same link asks again)
//   approved, nothing changed  it cannot ask; the sheet says so
function approvalSheet(reportId, ctx) {
  const r = report(reportId), j = r && job(r.data.jobID);
  if (!r || !j || document.getElementById("ask-approval")) return;
  let view = "confirm", problem = "", working = "", got = null, fresh = false, askedAgain = false;
  const body = h("div", { class: "sheet-body" });
  const d = h("dialog", { class: "sheet", id: "ask-approval", "aria-labelledby": "approval-title" },
    h("header", { class: "sheet-top" }, h("h2", { id: "approval-title", text: "Ask client to approve" }),
      h("button", { class: "icon-btn", type: "button", id: "approval-close", "aria-label": "Close", title: "Close", onclick: () => { if (!working) d.close(); } }, icon("close"))),
    body);
  d.addEventListener("cancel", (ev) => { if (working) ev.preventDefault(); });
  d.addEventListener("close", () => { d.remove(); if (ctx.alive()) ctx.closed(); });
  const closeButton = (label = "Close") => h("button", { class: "btn btn-outline", type: "button", id: "approval-done", onclick: () => d.close() }, label);
  const trouble = () => problem && h("div", { class: "note note-warn", role: "alert", id: "approval-problem" }, icon("warn"), h("span", {}, problem));
  function draw(focus) {
    body.textContent = "";
    const has = shareFor(j.id), state = has && linkApproval(has), again = !!has && !!has.approval && canAskAgain(r);
    if (working) add(body, h("p", { class: "sheet-wait", role: "status", id: "approval-working" }, h("span", { class: "spinner", "aria-hidden": "true" }), working));
    else if (view === "confirm" && again) {
      // Approved, and the report has changed since: the same link can ask again.
      add(body,
        h("p", {}, h("strong", { text: "Ask your client to approve again?" })),
        h("p", { class: "muted", id: "approval-means", text: `${state.name} approved an earlier version on ${fullWhen(state.at)}, and the report has changed since then. Until you ask, their link still shows the version they approved. The same link will ask them to approve the report as it is now. Their earlier approval stays on record.` }),
        h("p", { class: "muted small", id: "approval-report", text: `Report: ${r.data.title || "Untitled report"}` }),
        trouble(),
        h("div", { class: "actions" },
          h("button", { class: "btn btn-filled", type: "button", id: "approval-yes", onclick: make }, icon("link"), "Ask again"),
          closeButton("Cancel")));
    } else if (view === "confirm" && has && has.approval) {
      // One approval per link while the report is as it was approved. This job's link has one, so it cannot ask.
      add(body, approvalLine(state, "approval-state"), h("p", { id: "approval-cant", text: ALREADY_APPROVED }), h("div", { class: "actions" }, closeButton()));
    } else if (view === "confirm") {
      const draft = !isSubmitted(r);
      add(body,
        h("p", {}, h("strong", { text: "Ask your client to approve this report?" })),
        h("p", { class: "muted", id: "approval-means", text: ASK_MEANS }),
        h("p", { class: "muted", id: "approval-shows", text: !draft ? (has ? "This job already has a client link. From now on it asks your client to approve this report." : "This creates a client link for the job. It shows the job's submitted reports and asks your client to approve this one.")
          : has ? "This job already has a client link. From now on it shows this draft too, so your client can read what they approve. The report stays a draft until you send it."
          : "This creates a client link for the job. It shows this draft, so your client can read what they approve, and the job's submitted reports. The report stays a draft until you send it." }),
        trouble(),
        h("div", { class: "actions" },
          h("button", { class: "btn btn-filled", type: "button", id: "approval-yes", onclick: make }, icon("link"), has ? "Ask on the link" : "Create link"),
          closeButton("Cancel")));
    } else {
      const field = h("input", { class: "field", id: "approval-url", type: "text", readonly: true, value: got.url, onfocus: (ev) => ev.target.select() });
      const now = linkApproval(got) || { state: "waiting" };
      add(body,
        approvalLine(now, "approval-state"),
        now.earlier && h("p", { class: "muted small", id: "approval-earlier", text: earlierWords(now.earlier) }),
        h("div", { class: "search" }, h("label", { for: "approval-url", text: "Link to send to your client" }), field),
        h("p", { class: "muted small", id: "approval-next", text: askedAgain ? "It is the same link as before. Paste it into an email or message to your client, so they know to look again."
          // (The service emails whoever created the link when the client approves; said only to the person who just did.)
          : fresh ? "Paste the link into an email or message to your client. We'll email you when they approve. Then send the report from here."
          : "Paste the link into an email or message to your client. When they have approved, send the report from here." }),
        h("div", { class: "actions" },
          h("button", { class: "btn btn-filled", type: "button", id: "approval-copy", onclick: async () => {
            try { await navigator.clipboard.writeText(got.url); } catch { field.focus(); field.select(); try { document.execCommand("copy"); } catch { /* the link is selected; Ctrl+C or Cmd+C copies it */ } }
            d.close();
            notice("Link copied. Paste it into an email or message to your client.");
          } }, icon("copy"), "Copy link"),
          closeButton("Done")));
    }
    if (focus) document.getElementById(focus)?.focus();
  }
  async function make() {
    const had = shareFor(j.id), again = !!had && !!had.approval && canAskAgain(r);
    problem = ""; working = again ? "Asking again…" : "Making the link…"; draw(); announce(working);
    try { got = await shareJob(j.id, { on: true, report: r.id }); await loadShares().catch(() => {}); }
    catch (e) {
      working = "";
      if (!ctx.alive()) return;
      if (e && e.kind === "signedout") { d.close(); return ctx.problem(e); }
      await loadShares().catch(() => {});
      problem = e && e.kind === "forbidden" ? e.message : e && (e.code === "already_approved" || e.code === "no_approval") ? e.message : again ? "Couldn't ask again. Check your connection and try again." : "Couldn't make the link. Check your connection and try again.";
      announce(problem);
      return draw(document.getElementById("approval-yes") ? "approval-yes" : "approval-done");
    }
    working = "";
    if (!ctx.alive()) return;
    fresh = !had; askedAgain = again;
    // Asked again, yet the link still shows the old approval: the service did not take it (it changed nothing).
    if (again && got.approval) { problem = "Couldn't ask again. Try again in a minute."; announce(problem); return draw("approval-yes"); }
    view = "made";
    announce(again ? "The link asks your client to approve again." : "The link is ready. It asks your client to approve this report.");
    draw("approval-copy");
  }
  document.body.appendChild(d);
  d.showModal();
  // The links are asked for first, so the question says what is true (this job's link may have changed a moment ago).
  // A link that already asks for approval of this report is simply shown again, to copy.
  const settle = () => {
    const s = shareFor(j.id);
    if (view === "confirm" && s && !s.approval && s.ask_approval && linkAsksFor(s) === r.id) { got = s; view = "made"; return draw("approval-copy"); }
    draw(s && s.approval && !canAskAgain(r) ? "approval-done" : "approval-yes");
  };
  settle();
  loadShares().catch(() => {}).then(() => { if (ctx.alive() && d.open && !working && view === "confirm") settle(); });
}

// ---------------------------------------------------------------- Share report
function share() {
  const p = pv, r = report(p.id), j = job(r.data.jobID);
  const counts = p.downloadSends;      // fixed while the panel is open, so what it says is what it does
  let view = "menu", note = "", to = "", problem = null, linkUrl = "", working = "", retry = null, saved = "";
  // "Ask the client to approve" for the link: off, unless this job's link already asks for approval of this report.
  const asksThis = () => { const s = shareFor(j.id); return !!s && !s.approval && !!s.ask_approval && linkAsksFor(s) === r.id; };
  let askOn = !!j && asksThis();
  const body = h("div", { class: "sheet-body" });
  const d = h("dialog", { class: "sheet", id: "share-report", "aria-labelledby": "share-title" },
    h("header", { class: "sheet-top" }, h("h2", { id: "share-title", text: "Share report" }),
      h("button", { class: "icon-btn", type: "button", id: "share-close", "aria-label": "Close", title: "Close", onclick: () => { if (!p.sending) d.close(); } }, icon("close"))),
    body);
  d.addEventListener("cancel", (ev) => { if (p.sending) ev.preventDefault(); });
  d.addEventListener("close", () => {
    d.remove();
    if (pv !== p) return;
    if (p.done) return p.dialog.close();          // already sent (the link was showing): the preview goes too
    p.markReviewed = false;
    document.getElementById("send-to-client")?.focus();
  });
  const row = (id, name, title, detail, action, disabled) => h("button", { class: "share-row", type: "button", id, disabled, onclick: action },
    h("span", { class: "share-icon", "aria-hidden": "true" }, icon(name)), h("span", { class: "share-words" }, h("span", { class: "share-title", text: title }), h("span", { class: "share-detail", text: detail })), icon("next", "share-chev"));
  const trouble = () => problem && h("div", { class: "note note-warn", role: "alert", id: "share-problem" }, icon("warn"), h("span", {}, problem), retry && h("button", { class: "btn btn-outline", type: "button", id: "share-retry", onclick: retry }, "Try again"));

  function draw(focus) {
    body.textContent = "";
    if (working) {
      add(body, h("p", { class: "sheet-wait", role: "status", id: "share-working" }, h("span", { class: "spinner", "aria-hidden": "true" }), working));
    } else if (view === "menu") {
      add(body,
        h("p", { class: "muted small", id: "share-what", text: counts ? "Email, Copy link, Download PDF and Print all mark the report as submitted." : "Email, Copy link and Print mark the report as submitted. Download PDF does not." }),
        trouble(),
        saved && h("p", { class: "note", role: "status", id: "share-saved" }, icon("check"), saved),
        h("div", { class: "share-rows" },
          row("share-email", "mail", "Email", "Send the PDF by email", () => { view = "email"; problem = null; draw("share-to"); }),
          row("share-link", "link", "Copy link", j ? "Send the report as a view-only web page" : "This report isn't filed under a job, so it has no link.", () => { view = "link"; problem = null; draw("share-link-yes"); }, !j),
          row("share-download", "download", "Download PDF", counts ? "Downloading counts as sending this report." : "Saves a copy. The report stays a draft.", () => finish("download")),
          row("share-print", "print", "Print", "Opens the PDF in a new tab to print", async () => { const extra = { tab: printTab() }; await finish("print", extra); if (!extra.shown) shut(extra.tab); })));
    } else if (view === "email") {
      const field = h("input", { class: "field", id: "share-to", type: "text", inputmode: "email", autocomplete: "email", autocapitalize: "none", spellcheck: "false", value: to, "aria-describedby": "share-to-hint", placeholder: "client@example.com", oninput: (ev) => { to = ev.target.value; } });
      const words = h("textarea", { class: "field", id: "share-note", rows: "3", maxlength: "1000", "aria-describedby": "share-note-hint", oninput: (ev) => { note = ev.target.value; } });
      words.value = note;
      add(body,
        h("form", { novalidate: true, id: "share-form", onsubmit: (ev) => {
          ev.preventDefault();
          const list = [...new Set(to.split(/[,;\s]+/).map((x) => x.trim().toLowerCase()).filter(Boolean))];
          const bad = list.find((x) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x));
          problem = !list.length ? "Enter your client's email address." : bad ? `This doesn't look like an email address: ${bad}` : list.length > 3 ? "A report can be emailed to up to 3 addresses at a time." : null;
          if (problem) return draw("share-to");
          finish("email", { to: list, note: note.trim() });
        } },
          h("div", { class: "search" }, h("label", { for: "share-to", text: "Client's email address" }), field,
            h("p", { class: "muted small", id: "share-to-hint", text: "Up to 3 addresses, separated by commas." })),
          h("div", { class: "search" }, h("label", { for: "share-note", text: "Note to your client (optional)" }), words,
            h("p", { class: "muted small", id: "share-note-hint" }, "The PDF is attached. When your client replies, the reply goes to you at ", h("strong", { text: store.user.email }), ".")),
          trouble(),
          h("div", { class: "actions" },
            h("button", { class: "btn btn-filled", type: "submit", id: "share-send" }, icon("send"), "Send email"),
            h("button", { class: "btn btn-outline", type: "button", id: "share-back", onclick: () => { view = "menu"; problem = null; draw("share-email"); } }, "Back"))));
    } else if (view === "link") {
      // A draft goes out this way too: the phone asks first, because the link is what sends it.
      const has = shareFor(j.id);
      add(body,
        h("p", {}, h("strong", { text: "Send the report and copy its link?" })),
        h("p", { class: "muted", text: "The report is marked as submitted and its link is copied for you to paste to your client." }),
        // A link that was already approved keeps that approval (one per link), so there is nothing to choose.
        has && has.approval ? approvalLine(linkApproval(has), "share-approval") : askSwitch(askOn, (on) => { askOn = on; }),
        trouble(),
        h("div", { class: "actions" },
          h("button", { class: "btn btn-filled", type: "button", id: "share-link-yes", onclick: () => finish("link") }, icon("link"), "Send and copy link"),
          h("button", { class: "btn btn-outline", type: "button", id: "share-back", onclick: () => { view = "menu"; problem = null; draw("share-link"); } }, "Back")));
    } else if (view === "copy") {
      // The browser didn't let the page copy by itself (some need a fresh press): the link is here to copy.
      const field = h("input", { class: "field", id: "share-url", type: "text", readonly: true, value: linkUrl, onfocus: (ev) => ev.target.select() });
      add(body,
        h("p", { class: "status-line" }, h("span", { class: "chip chip-ok" }, icon("check"), "Submitted"), "Copy the link and paste it to your client."),
        h("div", { class: "search" }, h("label", { for: "share-url", text: "Link to send to your client" }), field),
        h("div", { class: "actions" },
          h("button", { class: "btn btn-filled", type: "button", id: "share-copy", onclick: async () => {
            try { await navigator.clipboard.writeText(linkUrl); } catch { field.focus(); field.select(); try { document.execCommand("copy"); } catch { /* the link is selected; Ctrl+C or Cmd+C copies it */ } }
            closeAll("Submitted · Link copied");
          } }, icon("copy"), "Copy link"),
          h("button", { class: "btn btn-outline", type: "button", id: "share-done", onclick: () => closeAll("") }, "Done")));
    }
    if (focus) document.getElementById(focus)?.focus();
  }
  const busy = (text) => { working = text; p.sending = !!text; draw(); if (text) announce(text); };
  const failed = (text, again = null) => { problem = text; retry = again; busy(""); announce(text); draw(again ? "share-retry" : view === "email" ? "share-to" : view === "link" ? "share-link-yes" : "share-problem"); };
  const reason = (e) => (e && (e.kind === "offline" || e.kind === "server") ? "Check your connection and try again." : e && e.message && e.kind ? e.message : "Try again.");
  function closeAll(said) {
    p.done = true; p.sending = false;
    d.close(); p.dialog.close();
    if (p.onSent) p.onSent();
    p.route.redraw("lock-note");
    document.getElementById("detail")?.focus({ preventScroll: true });
    if (said) { notice(said); announce(said + ". The report is now locked."); }
  }

  // Something is going out. Order matters: nothing is marked Submitted until the PDF is stored and (for email) sent.
  async function finish(how, extra = {}) {
    problem = null; retry = null; saved = "";
    if (!p.built || p.from !== madeFrom(p.id)) {
      // Someone changed the report since the preview was made: the PDF that goes out is made again from the latest.
      busy("Making the PDF…");
      await rebuild();
      if (pv !== p) return;
      if (!p.built) return failed("Couldn't create the PDF, so nothing was sent and the report is still a draft. Try again.");
    }
    const name = `report-${p.id}.pdf`, bytes = p.built.bytes;
    if (how === "download" && !counts) {
      // With a plan or trial: a copy for this computer only. Nothing is uploaded, nothing is marked, and the panel
      // stays open so the report can still be sent from here. (With no plan it goes on below, like Print.)
      saveFile(bytes, p.title);
      saved = "PDF downloaded. The report is still a draft.";
      busy(""); announce(saved);
      return draw("share-download");
    }
    const signedOut = (e) => { if (e && e.kind === "signedout") { p.sending = false; d.close(); p.dialog.close(); p.route.problem(e); return true; } return false; };
    // From here on the report is being submitted. The service only checks the sign-off rule for an email, so the page
    // checks it for every route, asking the service first in case the rule was switched on while this panel was open.
    const stop = () => { busy(""); d.close(); signoffNeeded(p); };
    busy("Uploading the PDF…");
    try { await refreshPlan(); } catch (e) { if (signedOut(e)) return; }
    if (pv !== p) return;
    if (needsSignoff(p.id)) return stop();
    try { await api.putFile(store.teamId, name, bytes, "application/pdf"); }
    catch (e) { if (signedOut(e)) return; return failed(`The PDF couldn't be uploaded, so nothing was sent and the report is still a draft. ${reason(e)}`); }
    if (how === "email") {
      busy("Sending the email…");
      try { await api.sendReport(store.teamId, p.id, extra.to, extra.note, new Date(Number(r.data.createdAt) || Date.now()).getTimezoneOffset()); }
      catch (e) {
        if (signedOut(e)) return;
        // The service refused because the company requires sign-off (switched on a moment ago): nothing was sent.
        if (e && e.code === "signoff_required") { keepSignoff(store.teamId, true); return stop(); }
        return failed(`The email wasn't sent, and the report is still a draft. ${reason(e)}`);
      }
    }
    if (how === "link") {
      busy("Making the link…");
      try {
        // The job's link as it is, unless the choice to ask for approval says otherwise; a new link when there is none.
        const had = shareFor(j.id), change = !!had && !had.approval && askOn !== asksThis();
        const got = !had ? await shareJob(j.id, askOn ? { on: true, report: r.id } : null) : change ? await shareJob(j.id, { on: askOn, report: r.id }) : had;
        linkUrl = got.url;
        loadShares().catch(() => {});
      } catch (e) {
        if (signedOut(e)) return;
        if (e && (e.code === "already_approved" || e.code === "no_approval")) { loadShares().catch(() => {}); return failed(`${e.message} The report is still a draft.`); }
        return failed(e && e.kind === "forbidden" ? e.message : "Couldn't make the link. Check your connection and try again. The report is still a draft.");
      }
    }
    const submit = async () => {
      problem = null; retry = null;
      busy("Marking the report as submitted…");
      try {
        const now = Date.now();
        // The fields the phone sets when a report goes out: status, the time, and "last changed".
        await saveReport(p, (data) => ({ ...data, ...p.choice, status: "submitted", submittedAt: now, updatedAt: now }),
          () => (p.markReviewed ? blocksOf(p.id).filter((b) => b.data.aiDrafted).map((b) => ({ kind: "block", id: b.id, data: { ...b.data, aiDrafted: false }, base: b.seq || 0 })) : []));
      } catch (e) {
        if (signedOut(e)) return false;
        failed(how === "email" ? `The email was sent, but the report couldn't be marked Submitted. ${reason(e)}` : `The report couldn't be marked Submitted, so it is still a draft. ${reason(e)}`,
          how === "email" ? async () => { if (await submit()) after(); } : null);
        return false;
      }
      return true;
    };
    const after = async () => {
      if (how === "email") return closeAll(`Submitted · Email sent to ${extra.to.length === 1 ? extra.to[0] : `${extra.to.length} addresses`}`);
      if (how === "download") { saveFile(bytes, p.title); return closeAll("Submitted · PDF downloaded"); }
      if (how === "print") { extra.shown = printFile(bytes, extra.tab); return closeAll("Submitted · " + (extra.shown ? PRINT_OPENED : PRINT_BLOCKED)); }
      try { await navigator.clipboard.writeText(linkUrl); closeAll("Submitted · Link copied"); }
      catch { p.done = true; view = "copy"; busy(""); draw("share-copy"); p.onSent && p.onSent(); p.route.redraw(); }
    };
    if (await submit()) after();
  }

  document.body.appendChild(d);
  d.showModal();
  draw("share-email");
}

// ---------------------------------------------------------------- Share PDF again
// For a report that is already Submitted. The same panel, working on the PDF that is already stored for the report
// (report-{id}.pdf: the file the client link and the phones use). Nothing is made again, nothing is uploaded and the
// report is not saved, so its submitted time stays as it was. Email is sent by the service from that stored file.
// Viewers get Download PDF and Print only: the service lets a viewer read the stored PDF (that is "Open PDF"), but
// not email a report or create a client link.
let again = null;      // the one "Share PDF again" panel that is open, or null
const NO_PDF = "There is no PDF stored for this report, so it can't be opened or shared from here. The phone or tablet that submitted it hasn't uploaded one. You can still share it from the Flyby Reports app on that phone or tablet.";
export const noPdfText = NO_PDF;
export function shareAgainButton(r, route) {
  return h("button", { class: "btn btn-outline", type: "button", id: "share-again", onclick: () => shareAgain(r.id, route) }, icon("send"), "Share PDF again");
}

function shareAgain(reportId, route) {
  const r = report(reportId);
  if (again || pv || !r || !isSubmitted(r)) return;
  const full = canChange(), j = job(r.data.jobID), name = `report-${reportId}.pdf`;
  let view = "menu", bytes = null, note = "", to = "", problem = null, linkUrl = "", working = "", retry = null, saved = "", askOn = false;
  const body = h("div", { class: "sheet-body" });
  const d = h("dialog", { class: "sheet", id: "share-report", "aria-labelledby": "share-title" },
    h("header", { class: "sheet-top" }, h("h2", { id: "share-title", text: "Share report" }),
      h("button", { class: "icon-btn", type: "button", id: "share-close", "aria-label": "Close", title: "Close", onclick: () => { if (!me.sending) d.close(); } }, icon("close"))),
    body);
  const me = again = { id: reportId, sending: false, close: () => { me.sending = false; d.close(); } };
  d.addEventListener("cancel", (ev) => { if (me.sending) ev.preventDefault(); });
  d.addEventListener("close", () => {
    d.remove();
    if (again === me) again = null;
    document.getElementById("share-again")?.focus();
  });
  const row = (id, iconName, title, detail, action, disabled) => h("button", { class: "share-row", type: "button", id, disabled, onclick: action },
    h("span", { class: "share-icon", "aria-hidden": "true" }, icon(iconName)), h("span", { class: "share-words" }, h("span", { class: "share-title", text: title }), h("span", { class: "share-detail", text: detail })), icon("next", "share-chev"));
  const trouble = () => problem && h("div", { class: "note note-warn", role: "alert", id: "share-problem" }, icon("warn"), h("span", {}, problem), retry && h("button", { class: "btn btn-outline", type: "button", id: "share-retry", onclick: retry }, "Try again"));
  const backTo = (id) => h("button", { class: "btn btn-outline", type: "button", id: "share-back", onclick: () => { view = "menu"; problem = null; retry = null; draw(id); } }, "Back");

  function draw(focus) {
    body.textContent = "";
    if (working) {
      add(body, h("p", { class: "sheet-wait", role: "status", id: "share-working" }, h("span", { class: "spinner", "aria-hidden": "true" }), working));
    } else if (view === "none") {
      // No PDF is stored for this report (the page offers no button then; this is for one that went missing meanwhile).
      add(body, h("p", { id: "share-none", text: NO_PDF }),
        h("div", { class: "actions" }, h("button", { class: "btn btn-filled", type: "button", id: "share-done", onclick: () => d.close() }, "Close")));
    } else if (view === "failed") {
      add(body, trouble(), h("div", { class: "actions" }, h("button", { class: "btn btn-outline", type: "button", id: "share-done", onclick: () => d.close() }, "Close")));
    } else if (view === "menu") {
      add(body,
        h("p", { class: "muted small", id: "share-what", text: "This report is already submitted. Sharing it again changes nothing." }),
        trouble(),
        saved && h("p", { class: "note", role: "status", id: "share-saved" }, icon("check"), saved),
        h("div", { class: "share-rows" },
          full && row("share-email", "mail", "Email", "Send the PDF by email", () => { view = "email"; problem = null; saved = ""; draw("share-to"); }),
          full && row("share-link", "link", "Copy link", j ? "Send the report as a view-only web page" : "This report isn't filed under a job, so it has no link.", copyLink, !j),
          row("share-download", "download", "Download PDF", "Saves a copy to this computer", () => { problem = null; saveFile(bytes, r.data.title); saved = "PDF downloaded."; announce(saved); draw("share-download"); }),
          row("share-print", "print", "Print", "Opens the PDF in a new tab to print", () => done(printFile(bytes, printTab()) ? PRINT_OPENED : PRINT_BLOCKED))),
        !full && h("p", { class: "note", id: "share-viewer" }, icon("lock"), "Your role is Viewer, so you can download or print this report. To email it or send its link, ask a team admin or editor."));
    } else if (view === "email") {
      const field = h("input", { class: "field", id: "share-to", type: "text", inputmode: "email", autocomplete: "email", autocapitalize: "none", spellcheck: "false", value: to, "aria-describedby": "share-to-hint", placeholder: "client@example.com", oninput: (ev) => { to = ev.target.value; } });
      const words = h("textarea", { class: "field", id: "share-note", rows: "3", maxlength: "1000", "aria-describedby": "share-note-hint", oninput: (ev) => { note = ev.target.value; } });
      words.value = note;
      add(body,
        h("form", { novalidate: true, id: "share-form", onsubmit: (ev) => {
          ev.preventDefault();
          const list = [...new Set(to.split(/[,;\s]+/).map((x) => x.trim().toLowerCase()).filter(Boolean))];
          const bad = list.find((x) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x));
          problem = !list.length ? "Enter your client's email address." : bad ? `This doesn't look like an email address: ${bad}` : list.length > 3 ? "A report can be emailed to up to 3 addresses at a time." : null;
          if (problem) return draw("share-to");
          email(list, note.trim());
        } },
          h("div", { class: "search" }, h("label", { for: "share-to", text: "Client's email address" }), field,
            h("p", { class: "muted small", id: "share-to-hint", text: "Up to 3 addresses, separated by commas." })),
          h("div", { class: "search" }, h("label", { for: "share-note", text: "Note to your client (optional)" }), words,
            h("p", { class: "muted small", id: "share-note-hint" }, "The PDF is attached. When your client replies, the reply goes to you at ", h("strong", { text: store.user.email }), ".")),
          trouble(),
          h("div", { class: "actions" },
            h("button", { class: "btn btn-filled", type: "submit", id: "share-send" }, icon("send"), "Send email"), backTo("share-email"))));
    } else if (view === "link") {
      // The job has no client link yet. Making one is a change to the job (not to the report), so it is asked first.
      add(body,
        h("p", {}, h("strong", { text: "Create a client link and copy it?" })),
        h("p", { class: "muted", text: "This job has no client link yet. A client link is a web page your client opens without an account. It shows this job's submitted reports and their photos." }),
        askSwitch(askOn, (on) => { askOn = on; }),
        trouble(),
        h("div", { class: "actions" },
          h("button", { class: "btn btn-filled", type: "button", id: "share-link-yes", onclick: () => makeLink() }, icon("link"), "Create and copy link"), backTo("share-link")));
    } else if (view === "copy") {
      // The browser didn't let the page copy by itself (some need a fresh press): the link is here to copy.
      const field = h("input", { class: "field", id: "share-url", type: "text", readonly: true, value: linkUrl, onfocus: (ev) => ev.target.select() });
      add(body,
        h("p", { text: "Copy the link and paste it to your client." }),
        h("div", { class: "search" }, h("label", { for: "share-url", text: "Link to send to your client" }), field),
        h("div", { class: "actions" },
          h("button", { class: "btn btn-filled", type: "button", id: "share-copy", onclick: async () => {
            try { await navigator.clipboard.writeText(linkUrl); } catch { field.focus(); field.select(); try { document.execCommand("copy"); } catch { /* the link is selected; Ctrl+C or Cmd+C copies it */ } }
            done(asked ? COPIED_ASKING : COPIED);
          } }, icon("copy"), "Copy link"),
          h("button", { class: "btn btn-outline", type: "button", id: "share-done", onclick: () => d.close() }, "Done")));
    }
    if (focus) document.getElementById(focus)?.focus();
  }
  const COPIED = "Link copied. Paste it into an email or message to your client.";
  const COPIED_ASKING = "Link copied. It asks your client to approve this report. Paste it into an email or message to your client.";
  let asked = false;      // the link just made asks for approval
  const busy = (text) => { working = text; me.sending = !!text; draw(); if (text) announce(text); };
  const failed = (text, focus) => { problem = text; busy(""); announce(text); draw(focus || "share-problem"); };
  const reason = (e) => (e && (e.kind === "offline" || e.kind === "server") ? "Check your connection and try again." : e && e.message && e.kind ? e.message : "Try again.");
  const signedOut = (e) => { if (e && e.kind === "signedout") { me.close(); route.problem(e); return true; } return false; };
  const gone = () => again !== me;
  function done(said) { me.close(); notice(said); announce(said); }

  // The stored PDF is fetched once, when the panel opens. Download PDF and Print hand the browser exactly these bytes.
  async function fetchPdf() {
    problem = null; retry = null; view = "menu";
    busy("Getting the PDF…");
    try { bytes = new Uint8Array(await (await api.file(store.teamId, name)).arrayBuffer()); }
    catch (e) {
      if (gone() || signedOut(e)) return;
      if (e && e.kind === "missing") { view = "none"; busy(""); announce(NO_PDF); return draw("share-done"); }
      view = "failed"; retry = fetchPdf;
      return failed(`Couldn't get this report's PDF. ${reason(e)}`, "share-retry");
    }
    if (gone()) return;
    busy("");
    draw(full ? "share-email" : "share-download");
  }
  // The service attaches the stored PDF itself; the page sends only the addresses and the note.
  async function email(list, words) {
    problem = null;
    busy("Sending the email…");
    try { await api.sendReport(store.teamId, reportId, list, words, new Date(Number(r.data.createdAt) || Date.now()).getTimezoneOffset()); }
    catch (e) { if (gone() || signedOut(e)) return; return failed(`The email wasn't sent. ${reason(e)}`, "share-to"); }
    if (gone()) return;
    done(`Email sent to ${list.length === 1 ? list[0] : `${list.length} addresses`}`);
  }
  // Copy link: the job's client link as it is. Only when the job has none is one made, after asking.
  async function copyLink() {
    problem = null; saved = "";
    if (store.shares === null) {
      busy("Getting the link…");
      try { await loadShares(); } catch (e) { if (gone() || signedOut(e)) return; return failed(`Couldn't get the link. ${reason(e)}`, "share-link"); }
      if (gone()) return;
      busy("");
    }
    const has = shareFor(j.id);
    if (!has) { view = "link"; return draw("share-link-yes"); }
    linkUrl = has.url;
    copy();
  }
  async function makeLink() {
    problem = null;
    busy("Making the link…");
    try { linkUrl = (await shareJob(j.id, askOn ? { on: true, report: reportId } : null)).url; asked = askOn; loadShares().catch(() => {}); }
    catch (e) {
      if (gone() || signedOut(e)) return;
      if (e && e.code === "no_approval") { loadShares().catch(() => {}); view = "menu"; return failed(e.message, "share-link"); }
      return failed(e && (e.kind === "forbidden" || e.code === "already_approved") ? e.message : "Couldn't make the link. Check your connection and try again.", "share-link-yes");
    }
    if (gone()) return;
    busy("");
    copy();
  }
  async function copy() {
    try { await navigator.clipboard.writeText(linkUrl); done(asked ? COPIED_ASKING : COPIED); }
    catch { view = "copy"; draw("share-copy"); }
  }

  document.body.appendChild(d);
  d.showModal();
  fetchPdf();
}

// ---------------------------------------------------------------- The PDF leaves the page
function saveFile(bytes, title) {
  import("./pdf/make.js").then(({ fileName }) => {
    const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
    const a = h("a", { href: url, download: fileName(title) });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  });
}
// Print shows the PDF itself in a new tab, where the browser prints it at full size. (Printing it from a hidden frame
// made browsers treat it as a web page: shrunk inside margins, with the web address and date along the bottom.)
// The tab is opened at the click, before any upload, so the browser does not block it.
function printTab() {
  let tab = null;
  try { tab = window.open("", "_blank"); } catch {}
  if (tab) { try { tab.document.title = "Report PDF"; tab.document.body.textContent = "Getting the report ready…"; } catch {} }
  return tab;
}
function shut(tab) { try { if (tab && !tab.closed) tab.close(); } catch {} }
const PRINT_OPENED = "The PDF is open in a new tab. Print it from there.";
const PRINT_BLOCKED = "PDF sent to print. If no print window opens, choose Open PDF and print from there.";
// True when the PDF is showing in a tab. False when the browser allowed no tab and the hidden frame was used instead.
function printFile(bytes, tab) {
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
  setTimeout(() => URL.revokeObjectURL(url), 600_000);
  try { if (tab && !tab.closed) { tab.location.replace(url); return true; } } catch {}
  try { if (window.open(url, "_blank")) return true; } catch {}
  document.getElementById("print-frame")?.remove();
  const frame = h("iframe", { id: "print-frame", class: "print-frame", title: "Report PDF, for printing", "aria-hidden": "true", tabindex: "-1" });
  frame.addEventListener("load", () => setTimeout(() => { try { frame.contentWindow.focus(); frame.contentWindow.print(); } catch {} }, 400));
  frame.src = url;
  document.body.appendChild(frame);
  setTimeout(() => frame.remove(), 600_000);
  return false;
}

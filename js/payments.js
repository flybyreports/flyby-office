// Payment requests in the office: the job's Payments section, the company's Payments page (reached from Today and from
// the Team page), the line on Today, and the settings on the Team page. The words and the behavior are the phones'
// (Android's ui/Payments.kt and data/Payments.kt, the iPhone's Payments.swift); the approved flow is
// build/mockups/payment-requests.html. Nothing here takes or confirms money, and nothing here says a link was sent.

import { api } from "./api.js";
import { store, team, job, reportsOf, isSubmitted, reportTime, pay, payShown, payCanRequest, paySettingsShown, keepPaySettings,
  requestViews, outstandingTotal, pushPayments, localDay, dayDate, loadShares } from "./store.js";
import { h, add, icon, count, announce } from "./dom.js";
import { notice } from "./photos.js";

// ---------------------------------------------------------------- Money and words
const MAX_CENTS = 99_999_999, WHAT_MOST = 120, NOTE_MOST = 200, HOW_MOST = 300, LINK_MOST = 300;
const group = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
// "4,850.00": dollars and cents, worked out in whole cents.
export const plain = (cents) => `${group(Math.floor(Math.abs(cents) / 100))}.${String(Math.abs(cents) % 100).padStart(2, "0")}`;
// "$4,850.00": always with cents.
export const money = (cents) => (cents < 0 ? "-$" : "$") + plain(cents);
// What a person typed, as cents: "4,850", "$4850.5", "12.05". Null when it isn't an amount (letters, three places after
// the point, a minus). Read as text, so no floating point is ever involved.
export function parseMoney(text) {
  const t = String(text || "").trim().replace(/^\$/, "").trim().replace(/[,\s]/g, "");
  const m = /^(\d{0,9})(?:\.(\d{0,2}))?$/.exec(t);
  if (!m || (!m[1] && !m[2])) return null;
  return Number(m[1] || "0") * 100 + Number((m[2] || "").padEnd(2, "0"));
}
export const METHODS = [["check", "Check"], ["cash", "Cash"], ["card", "Card"], ["bank", "Bank transfer"]];
const methodTitle = (m) => (METHODS.find(([k]) => k === m) || [, "Other"])[1];
// "December 21, 2026", for a "YYYY-MM-DD" day.
const longDay = (day) => { const d = dayDate(day); return d ? d.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" }) : String(day || ""); };
// "$2,000.00 by card, December 21, 2026 · Check 1042" (the note is for the team only).
const payLine = (p) => `${money(Number(p.data.amountCents) || 0)} by ${methodTitle(p.data.method).toLowerCase()}, ${longDay(p.data.receivedOn)}` + (p.data.note ? ` · ${p.data.note}` : "");
// One line, as the service keeps it: no control or direction-changing characters, spaces run together.
const oneLine = (s) => String(s || "").replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, "").replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ").replace(/\s+/g, " ").trim();
const take = (s, n) => [...s].slice(0, n).join("");
// The instructions as the service keeps them (line breaks kept).
const cleanHow = (s) => String(s || "").replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, "").replace(/\r\n?/g, "\n")
  .replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]+/g, " ").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();

// The host of a payment link the service would take ("square.link"), or "" when it would refuse it: https only, a real
// host name (no IP address, no local names), no user:password@ part, nothing a browser would rewrite, 300 characters.
const SPECIAL = new Set(["localhost", "local", "internal", "invalid", "test", "lan", "home", "corp", "intranet", "onion", "arpa"]);
export function linkHost(raw) {
  const v = String(raw || "").trim();
  if (!v || v.length > LINK_MOST || /[\s\u0000-\u001f\u007f-\u009f\\"'<>`\u2028\u2029\u202a-\u202e\u2066-\u2069\ufeff]/.test(v) || !/^https:\/\/[^/?#]/i.test(v)) return "";
  const authority = v.slice(8).split(/[/?#]/)[0];
  if (authority.includes("@")) return "";
  let u;
  try { u = new URL(v); } catch { return ""; }
  const name = u.hostname.toLowerCase();
  if (!/^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{2,59})$/.test(name) || SPECIAL.has(name.split(".").pop())) return "";
  return u.port ? `${name}:${u.port}` : name;
}

// The phones' words for what the service refuses about payments (the same on iPhone and Android).
export const WORDS = {
  plan: "Payments need a paid plan.",
  name: "Your company name can't be used for payment pages. Contact Flyby support.",
  link: "That link can't be used. Use the payment page from your own payment service.",
  blocked: "Payments are switched off for your company. Contact Flyby support.",
  // Plans are bought in the store on a phone or tablet; this page can't sell one.
  planHow: "A team admin chooses a plan in the Flyby Reports app on a phone or tablet, under Account. Plans can't be bought on this page.",
  gone: "Payments aren't available.",
};
const tooMuch = (left) => `That's more than the ${money(left)} left on this request.`;
// A refusal from making a link or saving settings, said plainly.
function wordsFor(e) {
  switch (e && e.code) {
    case "plan_required": return WORDS.plan;
    case "name_not_allowed": return WORDS.name;
    case "link_not_allowed": return WORDS.link;
    case "payments_blocked": return WORDS.blocked;
    case "payments_off": case "payments_no_access": return WORDS.gone;
    case "try_again": return "Couldn't make the link just now. Try again.";
    case "request_canceled": return "This payment request was canceled.";
    default: return (e && e.message) || "Try again.";
  }
}
// A record the service turned down, said plainly (the phones' sentences). `what`: the request's "What it's for".
function refusedWords(r, what, left) {
  const named = what ? ` “${what}”` : "";
  switch (r.code) {
    case "request_canceled": return `Someone on your team canceled the payment request${named}, so the payment you recorded wasn't saved.`;
    case "has_payments": return `Someone on your team recorded a payment on${what ? named : " the payment request"}, so it wasn't canceled.`;
    case "job_gone": return `The job was deleted by someone on your team, so your change to the payment request${named} wasn't saved.`;
    case "too_much": return tooMuch(left);
    case "plan_required": return WORDS.plan;
    case "name_not_allowed": return WORDS.name;
    case "payments_blocked": return WORDS.blocked;
    case "payments_off": case "payments_no_access": return WORDS.gone;
    default: return `Your change to the payment request${named} wasn't saved. ` + (r.error || "Try again.");
  }
}

// The short message that goes with a payment link. Never says it was sent.
function message(contact, company, cents, withReport, url) {
  const first = String(contact || "").trim().split(/\s+/)[0];
  return `${first ? `Hi ${first}` : "Hi"}, here is ${withReport ? "your report and a" : "a"} payment request from ${String(company || "").trim() || "us"} for ${money(cents)}.\n${url}`;
}
const subject = (company) => `Payment request from ${String(company || "").trim() || "your contractor"}`;
// How the client can pay, from the company's settings, in a line.
function payToLine(s) {
  const host = s && linkHost(s.link);
  return [host && `Pay online at ${host}`, s && String(s.how || "").trim() && "Your other ways to pay"].filter(Boolean).join(" · ") || "No payment link or instructions yet. Clients are asked to contact you.";
}
// The company name on reports (and so on the client's page), as the Team page reads it; the company's own name until then.
let companyShown = "";
function companyName() {
  const t = team();
  if (!companyShown) {
    Promise.all([import("./pdf/make.js"), import("./pdf/look.js")]).then(async ([make, look]) => { companyShown = look.companyName((await make.companyLook(true)).look, t.name) || ""; }).catch(() => {});
  }
  return companyShown || (t ? t.name : "");
}
export const dropPayments = () => { companyShown = ""; ui.paid = false; document.getElementById("pay-sheet")?.close(); };

// Things the page remembers while it is open.
const ui = { paid: false, settings: { team: "", saving: false, problem: "", linkProblem: "", plan: false } };

// ---------------------------------------------------------------- One request
function tag(v) {
  if (v.state === "paid") return h("span", { class: "chip chip-ok pay-tag", id: `pay-tag-${v.request.id}` }, icon("paid"), "Paid");
  return h("span", { class: "chip chip-draft pay-tag", id: `pay-tag-${v.request.id}` }, icon("clock"), v.received > 0 ? `${money(v.left)} left` : "Outstanding");
}
function item(v, route, withJob) {
  const r = v.request, id = r.id, j = job(r.data.jobId);
  const li = h("li", { class: "pay-item", id: `pay-${id}` },
    h("div", { class: "pay-main" },
      h("span", { class: "item-title", id: `pay-amount-${id}`, text: money(v.amount) }),
      withJob && j && h("a", { class: "item-sub", href: `#/jobs/job/${j.id}`, text: j.data.name || "Untitled job" }),
      h("span", { class: "item-sub", text: String(r.data.what || "Payment") + (r.data.reportId ? " · With report" : "") }),
      v.payments.map((p) => h("span", { class: "item-sub pay-line", text: payLine(p) }))),
    tag(v));
  const acts = h("div", { class: "pay-actions" });
  if (v.state === "outstanding") {
    add(acts, h("button", { class: "btn btn-text", type: "button", id: `pay-record-${id}`, onclick: () => openRecord(id, route, `pay-record-${id}`) }, "Record payment"),
      h("button", { class: "btn btn-text", type: "button", id: `pay-again-${id}`, onclick: () => openSendAgain(id, route, `pay-again-${id}`) }, "Send again"),
      v.canCancel && h("button", { class: "btn btn-text pay-cancel", type: "button", id: `pay-cancel-${id}`, onclick: (ev) => cancel(id, route, ev.currentTarget) }, "Cancel"));
  }
  if (v.payments.length) add(acts, h("button", { class: "btn btn-text", type: "button", id: `pay-undo-${id}`, onclick: (ev) => undo(id, route, ev.currentTarget) }, "Undo last payment"));
  if (acts.childNodes.length) add(li, acts);
  return li;
}
const list = (views, route, withJob) => h("ul", { class: "visit-list pay-list" }, views.map((v) => item(v, route, withJob)));

// ---------------------------------------------------------------- On a job
// After Visits, as on the phones (Visits, Payments, Photos, Reports). Only while payments show for this person.
export function jobPayments(j, route) {
  if (!payShown()) return null;
  const views = requestViews(j.id).filter((v) => !v.canceled);
  return h("section", { class: "block", id: "job-payments", "aria-labelledby": "job-payments-h" },
    h("div", { class: "block-head" }, h("h2", { id: "job-payments-h", text: "Payments" }),
      payCanRequest() && h("button", { class: "btn btn-outline", type: "button", id: "pay-request", onclick: () => openRequest(j.id, route, "pay-request") }, icon("plus"), "Request payment")),
    views.length ? list(views, route, false) : h("p", { class: "muted", id: "job-payments-none", text: "No payment requests on this job." }));
}

// ---------------------------------------------------------------- On Today: one line, only while payments show
export function todayPayments() {
  if (!payShown() || !store.loaded) return null;
  const views = requestViews(), total = outstandingTotal(views), n = views.filter((v) => v.state === "outstanding").length;
  return h("div", { class: "day" }, h("a", { class: "card visits-today", id: "today-payments", href: "#/payments" },
    icon("payments"), h("span", { class: "pay-today" }, h("span", { class: "item-title", text: "Payments" }),
      h("span", { class: "item-sub", id: "today-payments-total", text: n ? `${money(total)} outstanding · ${count(n, "request")}` : "Nothing outstanding" })), icon("next")));
}

// ---------------------------------------------------------------- The company's payments
export function paymentsPage(route) {
  const t = team();
  const box = h("div", { class: "page narrow" }, h("header", { class: "page-head" }, h("p", { class: "overline", text: t.name }), h("h1", { text: "Payments" })));
  if (!store.loaded) return add(box, h("p", { class: "muted", text: "Getting your team's work…" }));
  // The right went away (or payments were switched off) while the page was open: nothing about payments is shown.
  if (!payShown()) return add(box, h("p", { class: "muted", id: "payments-gone", text: WORDS.gone }));
  const views = requestViews().filter((v) => !v.canceled), shown = views.filter((v) => (ui.paid ? v.state === "paid" : v.state === "outstanding"));
  const seg = (paid, label) => h("button", { class: "seg" + (ui.paid === paid ? " is-on" : ""), type: "button", id: paid ? "payments-paid" : "payments-outstanding", "aria-pressed": ui.paid === paid ? "true" : "false",
    onclick: () => { ui.paid = paid; route.redraw(paid ? "payments-paid" : "payments-outstanding"); } }, icon("check", "seg-check"), label);
  return add(box,
    h("p", { class: "overline", text: "Outstanding" }),
    h("h2", { id: "payments-total", text: money(outstandingTotal(views)) }),
    h("div", { class: "segs pay-segs", role: "group", "aria-label": "Show" }, seg(false, "Outstanding"), seg(true, "Paid")),
    shown.length ? list(shown, route, true) : h("p", { class: "muted pay-none", id: "payments-none", text: ui.paid ? "No paid requests yet." : "Nothing outstanding." }));
}

// ---------------------------------------------------------------- Changes: each goes to the service at once
async function sendRecords(records, what, left, route) {
  try {
    const got = await pushPayments(records);
    const refused = got.refused[0];
    // Someone else got there first: say so, and ask the service at once what is true now (its copy replaces this page's).
    if (refused) { notice(refusedWords(refused, what, left)); route.redraw(); route.sync(); return false; }
    if (got.conflicts.length) { notice(`Someone on your team changed the payment request${what ? ` “${what}”` : ""} at the same time, so your change wasn't saved.`); route.redraw(); route.sync(); return false; }
    return got.saved.length > 0;
  } catch (e) {
    if (e && e.kind === "signedout") { route.problem(e); return false; }
    notice(e && e.kind === "forbidden" ? WORDS.gone : (e && e.message) || "That wasn't saved. Try again.");
    return false;
  }
}
const viewOf = (id) => requestViews().find((v) => v.request.id === id) || null;

// Cancel: only while nothing is recorded on it (the service checks again). A canceled request can't come back.
async function cancel(id, route, button) {
  const v = viewOf(id);
  if (!v || !v.canCancel) return;
  button.disabled = true;
  if (await sendRecords([{ kind: "payment_request", id, data: { canceledAt: Date.now() } }], v.request.data.what, v.left, route)) {
    route.redraw(); notice("Payment request canceled"); announce("Payment request canceled");
  } else button.disabled = false;
}
// Undo last payment: the payment is removed (it can't come back; record a new one to correct it).
async function undo(id, route, button) {
  const v = viewOf(id);
  if (!v || !v.last) return;
  button.disabled = true;
  if (await sendRecords([{ kind: "payment", id: v.last.id, data: {}, deleted: true }], v.request.data.what, v.left, route)) {
    route.redraw(document.getElementById(`pay-record-${id}`) ? `pay-record-${id}` : ""); notice("Payment removed"); announce("Payment removed");
  } else button.disabled = false;
}

// ---------------------------------------------------------------- Sheets
function sheet(title, opener, sub) {
  document.getElementById("pay-sheet")?.close();
  let busy = false;
  const body = h("div", { class: "sheet-body" }, sub && h("p", { class: "muted", id: "pay-sheet-sub", text: sub }));
  const head = h("h2", { id: "pay-sheet-title", text: title });
  const d = h("dialog", { class: "sheet", id: "pay-sheet", "aria-labelledby": "pay-sheet-title" },
    h("header", { class: "sheet-top" }, head, h("button", { class: "icon-btn", type: "button", id: "pay-close", "aria-label": "Close", title: "Close", onclick: () => { if (!busy) d.close(); } }, icon("close"))), body);
  d.addEventListener("cancel", (ev) => { if (busy) ev.preventDefault(); });
  d.addEventListener("close", () => { d.remove(); document.getElementById(opener)?.focus(); });
  document.body.appendChild(d);
  d.showModal();
  return { d, body, head, setBusy: (b) => { busy = b; }, retitle: (t, s) => { head.textContent = t; body.textContent = ""; if (s) add(body, h("p", { class: "muted", id: "pay-sheet-sub", text: s })); } };
}
const errorLine = (id) => h("p", { class: "error", role: "alert", id, hidden: true });
const say = (line, text) => { line.hidden = !text; line.textContent = ""; if (text) add(line, icon("close"), text); };
function moneyField(id, label, value, describedBy) {
  const input = h("input", { class: "field", id, type: "text", inputmode: "decimal", autocomplete: "off", value, "aria-describedby": describedBy });
  return { input, el: h("div", { class: "search" }, h("label", { for: id, text: label }), h("div", { class: "pay-money" }, h("span", { "aria-hidden": "true", text: "$" }), input)) };
}
const plansButton = () => h("p", { class: "style-note", id: "pay-plan-how", text: WORDS.planHow });

// "Request payment": the amount, what it's for, the report if wanted, and how the client can pay. Next saves the request
// and makes its link, then offers Email and Copy link.
function openRequest(jobId, route, opener) {
  const j = job(jobId);
  if (!j || !payCanRequest()) return;
  // The report a client sees on the job's link: the newest one submitted.
  const rep = reportsOf(jobId).filter(isSubmitted).sort((a, b) => reportTime(b) - reportTime(a))[0] || null;
  const s = sheet("Request payment", opener, [j.data.name, j.data.contactName].filter(Boolean).join(" · "));
  const amount = moneyField("pay-amount", "Amount", "", "pay-amount-problem"), amountProblem = errorLine("pay-amount-problem");
  const what = h("input", { class: "field", id: "pay-what", type: "text", maxlength: String(WHAT_MOST), placeholder: "Payment", autocomplete: "off" });
  const include = rep && h("input", { type: "checkbox", role: "switch", id: "pay-include", checked: true, "aria-describedby": "pay-include-report" });
  const problem = errorLine("pay-problem"), planHow = plansButton(); planHow.hidden = true;
  const next = h("button", { class: "btn btn-filled", type: "submit", id: "pay-next" }, "Next");
  let made = null;
  const form = h("form", { novalidate: true, id: "pay-request-form", onsubmit: async (ev) => {
    ev.preventDefault();
    if (next.disabled) return;
    say(problem, ""); planHow.hidden = true;
    if (!made) {
      const cents = parseMoney(amount.input.value);
      if (cents === null || cents <= 0) { say(amountProblem, "Enter an amount, such as 4,850.00"); return amount.input.focus(); }
      if (cents > MAX_CENTS) { say(amountProblem, `Enter an amount up to ${money(MAX_CENTS)}`); return amount.input.focus(); }
      say(amountProblem, "");
      const id = crypto.randomUUID(), data = { jobId, reportId: include && include.checked ? rep.id : null, amountCents: cents, currency: "USD",
        what: take(oneLine(what.value), WHAT_MOST) || "Payment", createdBy: store.user ? store.user.id : "", createdAt: Date.now(), canceledAt: null };
      next.disabled = true; s.setBusy(true); next.textContent = "Saving…";
      const ok = await sendRecords([{ kind: "payment_request", id, data }], data.what, cents, route);
      next.disabled = false; s.setBusy(false); next.textContent = "Next";
      if (!ok) return;
      made = { id, data };
      route.redraw();
      [amount.input, what, include].forEach((x) => x && (x.disabled = true));
    }
    next.disabled = true; s.setBusy(true); next.textContent = "Making the link…";
    try {
      const url = await linkFor(made.id, !!made.data.reportId, jobId);
      s.setBusy(false);
      showSend(s, j, made.data.amountCents, !!made.data.reportId, url);
    } catch (e) {
      s.setBusy(false); next.disabled = false; next.textContent = "Try again";
      if (e && e.kind === "signedout") return route.problem(e);
      say(problem, "The payment request is saved. " + (e && e.kind === "offline" ? "Couldn't make its link. Try again." : wordsFor(e)));
      planHow.hidden = !(e && e.code === "plan_required");
    }
  } },
    amount.el, amountProblem,
    h("div", { class: "search" }, h("label", { for: "pay-what", text: "What it's for" }), what),
    rep && h("label", { class: "switch", for: "pay-include" }, h("span", { class: "switch-words" }, h("span", { class: "switch-name", text: "Include the report" }),
      h("span", { class: "style-note", id: "pay-include-report", text: rep.data.title || "Report" })), include, h("span", { class: "switch-track", "aria-hidden": "true" })),
    h("div", { class: "switch-words", id: "pay-how-can" }, h("span", { class: "switch-name", text: "How they can pay" }), h("span", { class: "style-note", text: payToLine(pay.settings) })),
    problem, planHow,
    h("div", { class: "actions" }, next));
  add(s.body, form);
  amount.input.focus();
}

// The client's link for a request. With the report, the job's client link has to exist first: it is made the way the
// Client link card makes it (view only), and the payment link asked for again.
async function linkFor(requestId, withReport, jobId) {
  try { return (await api.paymentLink(store.teamId, requestId, withReport)).url; }
  catch (e) {
    if (!(e && e.code === "no_report_link")) throw e;
    await api.createShare(store.teamId, jobId);
    loadShares().catch(() => {});
    return (await api.paymentLink(store.teamId, requestId, withReport)).url;
  }
}

// Email or Copy link, with the short message. Nothing here says it was sent: the person sends it.
function showSend(s, j, cents, withReport, url) {
  const contact = String(j.data.contactName || "").trim();
  s.retitle(contact ? `Send to ${contact}` : "Send to your client");
  const text = message(contact, companyName(), cents, withReport, url);
  const mail = `mailto:?subject=${encodeURIComponent(subject(companyName()))}&body=${encodeURIComponent(text)}`;
  const row = (tagName, attrs, name, title, detail) => h(tagName, { class: "share-row", ...attrs }, h("span", { class: "share-icon" }, icon(name)),
    h("span", { class: "share-words" }, h("span", { class: "share-title", text: title }), h("span", { class: "share-detail", text: detail })), icon("next", "share-chev"));
  add(s.body,
    h("p", { class: "note pay-message", id: "pay-message", text }),
    h("div", { class: "share-rows" },
      row("a", { href: mail, id: "pay-email" }, "mail", "Email", "Your email app opens with this ready to send"),
      row("button", { type: "button", id: "pay-copy", onclick: async () => {
        try { await navigator.clipboard.writeText(url); } catch { const f = h("textarea", {}, url); document.body.appendChild(f); f.select(); try { document.execCommand("copy"); } catch { /* shown in the message */ } f.remove(); }
        s.d.close(); notice("Link copied"); announce("Link copied");
      } }, "copy", "Copy link", "Paste it anywhere")));
  document.getElementById("pay-copy").focus();
}

// "Send again": the same link (asking again for it gives the same one), then the same two ways.
async function openSendAgain(id, route, opener) {
  const v = viewOf(id), j = v && job(v.request.data.jobId);
  if (!v || !j) return;
  const s = sheet("Send again", opener, j.data.name || "");
  const wait = h("p", { class: "sheet-wait", id: "pay-wait", text: "Making the link…" });
  add(s.body, wait);
  try {
    const url = await linkFor(id, !!v.request.data.reportId, j.id);
    if (!document.body.contains(s.d)) return;
    showSend(s, j, v.left, !!v.request.data.reportId, url);
  } catch (e) {
    if (e && e.kind === "signedout") { s.d.close(); return route.problem(e); }
    wait.remove();
    const problem = errorLine("pay-problem");
    say(problem, e && e.kind === "offline" ? "Couldn't make the link. Try again." : wordsFor(e));
    add(s.body, problem, e && e.code === "plan_required" && plansButton(),
      h("div", { class: "actions" }, h("button", { class: "btn btn-filled", type: "button", id: "pay-again-retry", onclick: () => { s.d.close(); openSendAgain(id, route, opener); } }, "Try again")));
  }
}

// "Record payment": what came in (what's left, unless changed; never more), how, an optional note for the team, today.
function openRecord(id, route, opener) {
  const v = viewOf(id), j = v && job(v.request.data.jobId);
  if (!v || v.state !== "outstanding") return;
  const s = sheet("Record payment", opener, [j && j.data.name, `${money(v.left)} left to pay`].filter(Boolean).join(" · "));
  const amount = moneyField("pay-received", "Amount received", plain(v.left), "pay-received-problem"), problem = errorLine("pay-received-problem");
  let method = "check";
  const ways = METHODS.map(([k, label]) => h("button", { class: "seg" + (k === method ? " is-on" : ""), type: "button", id: `pay-way-${k}`, "aria-pressed": k === method ? "true" : "false",
    onclick: () => { method = k; ways.forEach((b, i) => { const on = METHODS[i][0] === k; b.classList.toggle("is-on", on); b.setAttribute("aria-pressed", on ? "true" : "false"); }); } }, icon("check", "seg-check"), label));
  const note = h("input", { class: "field", id: "pay-note", type: "text", maxlength: String(NOTE_MOST), autocomplete: "off" });
  const save = h("button", { class: "btn btn-filled", type: "submit", id: "pay-save" }, "Save payment");
  const today = localDay();
  add(s.body, h("form", { novalidate: true, id: "pay-record-form", onsubmit: async (ev) => {
    ev.preventDefault();
    if (save.disabled) return;
    const now = viewOf(id);
    if (!now || now.state !== "outstanding") { s.d.close(); return route.redraw(); }
    const cents = parseMoney(amount.input.value);
    if (cents === null || cents <= 0) { say(problem, "Enter the amount you received"); return amount.input.focus(); }
    if (cents > now.left) { say(problem, `That's more than the ${money(now.left)} left to pay`); return amount.input.focus(); }
    say(problem, "");
    const data = { requestId: id, amountCents: cents, method, receivedOn: today, recordedBy: store.user ? store.user.id : "", createdAt: Date.now() };
    const words = take(oneLine(note.value), NOTE_MOST);
    if (words) data.note = words;
    save.disabled = true; s.setBusy(true);
    const ok = await sendRecords([{ kind: "payment", id: crypto.randomUUID(), data }], now.request.data.what, now.left, route);
    s.setBusy(false); save.disabled = false;
    if (!ok) return;
    const left = now.left - cents;
    s.d.close(); route.redraw();
    const said = left > 0 ? `${money(left)} left to pay` : "Paid in full";
    notice(said); announce(said);
  } },
    amount.el, problem,
    h("fieldset", { class: "choices" }, h("legend", { text: "How they paid" }), h("div", { class: "segs pay-ways", role: "group", "aria-label": "How they paid" }, ways)),
    h("div", { class: "search" }, h("label", { for: "pay-note", text: "Note (optional, only your team sees it)" }), note),
    h("p", { class: "muted", id: "pay-day", text: `Received today, ${longDay(today)}` }),
    h("div", { class: "actions" }, save)));
  amount.input.focus(); amount.input.select();
}

// ---------------------------------------------------------------- Team page: the settings, for team admins
// The switch saves at once (off hides everything everywhere and deletes nothing); the link, the instructions and the
// editors switch save with Save. The service checks everything again.
export function paymentSettings(route, refresh) {
  if (!paySettingsShown()) return null;
  const t = team(), st = ui.settings, s = pay.settings;
  if (st.team !== t.id) Object.assign(st, { team: t.id, saving: false, problem: "", linkProblem: "", plan: false });
  const box = h("section", { class: "block", id: "team-payments", "aria-labelledby": "team-payments-h" }, h("h2", { id: "team-payments-h", text: "Payments" }));
  // Flyby switched the company's payments off: that is all there is to say here.
  if (s.blocked === true) return add(box, h("p", { class: "note", id: "pay-blocked" }, icon("lock"), WORDS.blocked));
  // No active plan: payments can't be turned on and no new requests can be made. What exists is kept.
  if (s.planActive === false) add(box, h("div", { class: "note pay-plan", id: "pay-plan" }, icon("lock"), h("span", {}, h("strong", { text: WORDS.plan }), " ", WORDS.planHow)));
  const fail = (e) => {
    if (e && e.kind === "signedout") { route.problem(e); return true; }
    st.problem = "That wasn't saved. " + (e && e.kind === "offline" ? "Check your internet connection and try again." : wordsFor(e));
    st.plan = !!e && e.code === "plan_required" && s.planActive !== false;
    return false;
  };
  const on = s.on === true;
  const sw = h("input", { type: "checkbox", role: "switch", id: "pay-on", checked: on, disabled: st.saving, "aria-describedby": "pay-on-means", onchange: async (ev) => {
    const want = ev.target.checked, teamId = t.id;
    st.saving = true; st.problem = ""; st.plan = false; ev.target.disabled = true;
    try { keepPaySettings((await api.paymentSettings(teamId, { on: want })).settings); st.saving = false; if (store.teamId === teamId) await refresh(); announce(want ? "Payments are on." : "Payments are off."); }
    catch (e) { st.saving = false; if (fail(e)) return; announce(st.problem); }
    if (store.teamId === teamId) route.redraw("pay-on");
  } });
  add(box, h("label", { class: "switch", for: "pay-on" },
    h("span", { class: "switch-words" }, h("span", { class: "switch-name", text: "Request payments" }),
      h("span", { class: "style-note", id: "pay-on-means", text: on ? "Your team sees Payments on jobs and on Home." : "Off. Turn it off any time. Your records are kept." })),
    sw, h("span", { class: "switch-track", "aria-hidden": "true" })),
    st.problem && h("p", { class: "note note-warn team-note", role: "alert", id: "pay-problem" }, icon("warn"), st.problem),
    st.plan && plansButton());
  if (!on) return box;
  const views = requestViews();
  add(box, h("a", { class: "switch switch-fixed pay-all", id: "pay-view-all", href: "#/payments" },
    h("span", { class: "switch-words" }, h("span", { class: "switch-name", text: "View all payments" }), h("span", { class: "style-note", id: "pay-view-all-total", text: `${money(outstandingTotal(views))} outstanding` })), icon("next")));
  const link = h("input", { class: "field", id: "pay-link", type: "url", inputmode: "url", maxlength: String(LINK_MOST), autocomplete: "off", value: s.link || "", "aria-describedby": "pay-link-help pay-link-where" });
  const linkHelp = h("p", { class: "style-note", id: "pay-link-help" });
  const paintLink = () => {
    linkHelp.textContent = st.linkProblem || (linkHost(link.value) ? `Clients' Pay online button opens ${linkHost(link.value)}.` : "Starts with https://");
    linkHelp.classList.toggle("pay-bad", !!st.linkProblem);
  };
  link.addEventListener("input", () => { st.linkProblem = ""; paintLink(); });
  paintLink();
  const how = h("textarea", { class: "field", id: "pay-how", rows: "3", "aria-describedby": "pay-how-count pay-how-warn" });
  how.value = s.how || "";
  const howCount = h("p", { class: "style-note", id: "pay-how-count" });
  const paintHow = () => { const n = [...cleanHow(how.value)].length; howCount.textContent = `${[...how.value].length} / ${HOW_MOST}`; howCount.classList.toggle("pay-bad", n > HOW_MOST); };
  how.addEventListener("input", paintHow); paintHow();
  const editors = h("input", { type: "checkbox", role: "switch", id: "pay-editors", checked: s.editors === true, "aria-describedby": "pay-editors-means" });
  const save = h("button", { class: "btn btn-filled", type: "submit", id: "pay-settings-save", disabled: st.saving }, st.saving ? "Saving…" : "Save");
  const form = h("form", { novalidate: true, id: "pay-settings", onsubmit: async (ev) => {
    ev.preventDefault();
    if (st.saving) return;
    st.problem = ""; st.plan = false;
    const trimmed = link.value.trim();
    if (trimmed && !linkHost(trimmed)) { st.linkProblem = "Use the full link, starting with https://"; paintLink(); return link.focus(); }
    if ([...cleanHow(how.value)].length > HOW_MOST) { st.problem = `Keep the other ways to pay to ${HOW_MOST} characters or fewer.`; return route.redraw("pay-how"); }
    const teamId = t.id;
    st.saving = true; save.disabled = true; save.textContent = "Saving…";
    try {
      keepPaySettings((await api.paymentSettings(teamId, { link: trimmed || null, how: cleanHow(how.value), editors: editors.checked })).settings);
      st.saving = false; notice("Payment settings saved"); announce("Payment settings saved");
    } catch (e) {
      st.saving = false;
      if (e && (e.code === "bad_link" || e.code === "link_not_allowed")) st.linkProblem = e.code === "bad_link" ? "Use the full link, starting with https://" : WORDS.link;
      else if (fail(e)) return;
    }
    if (store.teamId === teamId) route.redraw(st.linkProblem ? "pay-link" : "pay-settings-save");
  } },
    h("div", { class: "search" }, h("label", { for: "pay-link", text: "Your payment link (optional)" }), link, linkHelp,
      h("p", { class: "style-note", id: "pay-link-where", text: "From Square, Stripe, PayPal or any service you use. The money goes straight to you, never through Flyby." })),
    h("div", { class: "search" }, h("label", { for: "pay-how", text: "Other ways to pay (optional)" }), how, howCount,
      h("p", { class: "style-note pay-warn", id: "pay-how-warn", text: "Clients see this under the amount. Don't put bank account numbers here, because anyone with the link can read it." })),
    h("label", { class: "switch", for: "pay-editors" }, h("span", { class: "switch-words" }, h("span", { class: "switch-name", text: "Let editors use payments" }),
      h("span", { class: "style-note", id: "pay-editors-means", text: "They can request and record. Only admins can change this page." })), editors, h("span", { class: "switch-track", "aria-hidden": "true" })),
    h("div", { class: "actions" }, save));
  return add(box, form);
}

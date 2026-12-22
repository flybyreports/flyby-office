// Flyby Reports · Office. Starts the page, signs people in, draws the frame (rail, list, detail) and keeps it fresh.

import { isLocal, devShortcut, CONTACT } from "./config.js";
import { api, setToken, sentence } from "./api.js";
import { store, team, takeSession, resetRecords, pull, loadShares, savedToken, saveToken, savedUntil, saveUntil, saveTeam, ROLE_NAMES } from "./store.js";
import { h, add, icon, announce } from "./dom.js";
import { forgetFiles, notice } from "./photos.js";
import * as views from "./views.js";

const app = document.getElementById("app");
const SECTIONS = [["today", "Today"], ["visits", "Visits"], ["jobs", "Jobs"], ["reports", "Reports"], ["team", "Team"]];
let timer = 0, busy = false, shell = null;

// ---------------------------------------------------------------- Starting
async function boot() {
  const dev = devShortcut();
  if (dev) {
    // Localhost only (see config.js). The token is used for this tab and not saved.
    setToken(dev.token);
    if (dev.team) store.teamId = dev.team;
    history.replaceState(null, "", location.pathname + location.search + "#/" + dev.view);
  } else setToken(savedToken());
  window.addEventListener("hashchange", () => draw());
  document.addEventListener("visibilitychange", () => { if (!document.hidden && shell) tick(); });
  window.addEventListener("online", () => { if (shell) tick(); });
  // Leaving or reloading with something typed that has not been saved yet: the browser asks first.
  window.addEventListener("beforeunload", (ev) => { if (views.unsavedEdits()) { ev.preventDefault(); ev.returnValue = ""; } });
  matchMedia("(max-width: 900px)").addEventListener("change", () => draw(true));
  // The account menu closes with Escape or a click anywhere else.
  document.addEventListener("keydown", (ev) => { if (ev.key === "Escape" && shell && !shell.menu.hidden) { shell.toggleMenu(false); shell.accountButton.focus(); } });
  document.addEventListener("click", (ev) => { if (shell && !shell.menu.hidden && !shell.menu.contains(ev.target) && !shell.accountButton.contains(ev.target)) shell.toggleMenu(false); });
  if (!dev && !savedToken()) return signIn();
  await enter();
  // localhost only: `dev` is null anywhere else, so demo.js is never asked for there. It is not part of the published
  // site (tools/make_site.py leaves it out); a copy of that folder opened on localhost simply carries on without it.
  if (dev && dev.demo) { try { (await import("./demo.js")).run(dev.demo); } catch { /* no demo.js in this copy */ } }
}

// Why the service no longer accepts this sign-in: its 30 days are up (said plainly), or it was ended some other way.
const signedOutWords = () => { const until = savedUntil(); return sentence(until && Date.now() >= until - 60_000 ? "expired" : "signedout"); };

async function enter() {
  app.textContent = ""; add(app, h("p", { class: "boot", text: "Loading Flyby Reports…" }));
  try {
    takeSession(await api.me());
  } catch (e) {
    if (e.kind === "signedout") return leave(signedOutWords());
    return wholePage("Can't reach Flyby Reports", e.message, "Try again", enter);
  }
  if (!String(store.user.name || "").trim()) return askName();
  if (!store.teams.length) {
    return wholePage("You're not on a team yet",
      `You're signed in as ${store.user.email}, but this email address isn't on a company's team. Set up your company in the Flyby Reports app on your phone, or ask your team admin to add this email address. Then come back and try again.`,
      "Try again", enter, true);
  }
  saveTeam(store.teamId);
  buildShell();
  openTeam();
}

function openTeam() {
  clearInterval(timer);
  views.dropEditing();
  resetRecords(); forgetFiles();
  draw();
  tick();
  timer = setInterval(tick, 20_000);       // new photos and reports show up by themselves
}

// One round of "anything new?". Runs every 20 seconds while the page is in view.
async function tick() {
  if (busy || !shell || (document.hidden && store.loaded)) return;
  busy = true;
  try {
    let changed = await pull();
    if (store.shares === null || route().kind === "job" || route().kind === "report") changed = (await loadShares()) || changed;
    banner("");
    if (changed) { draw(true); views.refreshSending(); }      // an open preview is made again when the report changed underneath it
  } catch (e) { problem(e); }
  busy = false;
}

async function problem(e) {
  // Signed out with unsaved typing on the page: the words stay where they are so they can be copied.
  if (e.kind === "signedout" && views.unsavedEdits()) { clearInterval(timer); return banner("You've been signed out. What you typed is still on this page: copy anything you need, then reload the page and sign in again."); }
  if (e.kind === "signedout") return leave(signedOutWords());
  if (e.kind === "offline" || e.kind === "server") return banner(e.message);
  if (e.kind === "forbidden" || e.kind === "missing") {
    // Most likely removed from this company: ask again which companies this person is in.
    clearInterval(timer);
    try { store.teamId = ""; takeSession(await api.me()); } catch (again) { return again.kind === "signedout" ? leave(signedOutWords()) : banner(again.message); }
    if (!store.teams.length) return enter();
    saveTeam(store.teamId); buildShell(); openTeam();
    return notice("You no longer have access to that company, so another one is showing.");
  }
  return banner(e.message);
}

function leave(message) {
  clearInterval(timer); shell = null;
  views.dropEditing();
  setToken(""); saveToken(""); saveUntil(0); resetRecords(); forgetFiles();
  store.user = null; store.teams = []; store.teamId = "";
  document.querySelectorAll("dialog").forEach((d) => d.remove());
  signIn(message);
}

// ---------------------------------------------------------------- Signing in
function card(...inside) {
  app.textContent = "";
  add(app, h("main", { class: "entry" },
    h("div", { class: "entry-card" }, h("p", { class: "brand", text: "Flyby Reports · Office" }), ...inside),
    h("p", { class: "entry-foot" }, "Need help? Email ", h("a", { href: `mailto:${CONTACT}`, text: CONTACT }))));
}
const errorLine = () => h("p", { class: "error", role: "alert", hidden: true });
const say = (line, text) => { line.hidden = !text; line.textContent = ""; if (text) add(line, icon("close"), text); };

function wholePage(title, text, button, action, withSignOut) {
  card(h("h1", { text: title }), h("p", { class: "muted", text }),
    h("div", { class: "actions" }, h("button", { class: "btn btn-filled", type: "button", onclick: action }, button),
      withSignOut && h("button", { class: "btn btn-outline", type: "button", onclick: signOut }, "Sign out")));
}

function signIn(message) {
  const err = errorLine();
  const email = h("input", { class: "field", id: "email", type: "email", autocomplete: "email", inputmode: "email", required: true, placeholder: "you@company.com" });
  const button = h("button", { class: "btn btn-filled btn-wide", type: "submit" }, "Send me a code");
  const form = h("form", { novalidate: true, onsubmit: async (ev) => {
    ev.preventDefault();
    const value = email.value.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) { say(err, "Enter your email address, like you@company.com."); email.focus(); return; }
    button.disabled = true; say(err, "");
    try { const got = await api.start(value); enterCode(value, isLocal ? got.devCode : ""); }
    catch (e) { say(err, e.message); button.disabled = false; }
  } },
    h("div", { class: "search" }, h("label", { for: "email", text: "Email address" }), email), err, button);
  card(h("h1", { text: "Sign in" }),
    message && h("p", { class: "note", role: "status" }, icon("lock"), message),
    h("p", { class: "muted", text: "Use the email address you use in the Flyby Reports app. We'll email you a six-digit code. There is no password." }), form);
  email.focus();
}

function enterCode(email, devCode) {
  const err = errorLine();
  const code = h("input", { class: "field field-code", id: "code", type: "text", inputmode: "numeric", autocomplete: "one-time-code", maxlength: "6", pattern: "[0-9]{6}", required: true, value: devCode || "" });
  const button = h("button", { class: "btn btn-filled btn-wide", type: "submit" }, "Sign in");
  const form = h("form", { novalidate: true, onsubmit: async (ev) => {
    ev.preventDefault();
    const value = code.value.replace(/\D/g, "");
    if (value.length !== 6) { say(err, "Enter the six-digit code from the email."); code.focus(); return; }
    button.disabled = true; say(err, "");
    try {
      const got = await api.verify(email, value);
      setToken(got.token); saveToken(got.token); saveUntil(got.expires);
      await enter();
    } catch (e) { say(err, e.message); button.disabled = false; code.focus(); code.select(); }
  } },
    h("div", { class: "search" }, h("label", { for: "code", text: "Six-digit code" }), code), err, button);
  card(h("h1", { text: "Check your email" }),
    h("p", { class: "muted" }, "We sent a six-digit code to ", h("strong", { text: email }), ". It works for 10 minutes. If it isn't there, look in your junk folder."),
    form,
    h("button", { class: "btn btn-text btn-wide", type: "button", onclick: () => signIn() }, "Use a different email or send a new code"));
  code.focus();
}

function askName() {
  const err = errorLine();
  const name = h("input", { class: "field", id: "name", type: "text", autocomplete: "name", maxlength: "80", required: true });
  const button = h("button", { class: "btn btn-filled btn-wide", type: "submit" }, "Continue");
  card(h("h1", { text: "What's your name?" }), h("p", { class: "muted", text: "Your team sees this name next to your work." }),
    h("form", { novalidate: true, onsubmit: async (ev) => {
      ev.preventDefault();
      if (!name.value.trim()) { say(err, "Enter your name."); name.focus(); return; }
      button.disabled = true;
      try { await api.setName(name.value.trim()); await enter(); }
      catch (e) { if (e.kind === "signedout") return leave(signedOutWords()); say(err, e.message); button.disabled = false; }
    } }, h("div", { class: "search" }, h("label", { for: "name", text: "Your name" }), name), err, button));
  name.focus();
}

const LOSE = "Some of your changes to a report aren't saved yet. If you continue, they will be lost. Continue?";
async function signOut() {
  if (views.unsavedEdits() && !confirm(LOSE)) return;
  try { await api.signOut(); } catch { /* signing out on this computer still happens */ }
  leave("");
  announce("You are signed out.");
}

// ---------------------------------------------------------------- The frame
function route() {
  const parts = location.hash.replace(/^#\/?/, "").split("/");
  // "payments" (the company's payment requests) has no place in the rail: it is reached from Today and the Team page.
  const section = SECTIONS.some(([k]) => k === parts[0]) || parts[0] === "payments" ? parts[0] : "today";
  const kind = parts[1] === "job" || parts[1] === "report" ? parts[1] : "";
  return { section, kind, id: kind ? parts[2] || "" : "" };
}

function buildShell() {
  app.textContent = "";
  const nav = h("nav", { class: "rail", "aria-label": "Sections" }, h("p", { class: "rail-brand", "aria-hidden": "true", text: "Flyby" }));
  const links = {};
  for (const [key, label] of SECTIONS) {
    links[key] = h("a", { class: "rail-item", href: `#/${key}`, id: `nav-${key}` }, h("span", { class: "rail-icon" }, icon(key)), h("span", { class: "rail-label", text: label }));
    nav.appendChild(links[key]);
  }
  const menu = h("div", { class: "account-menu", id: "account-menu", hidden: true });
  const accountButton = h("button", { class: "rail-item rail-account", type: "button", id: "account", "aria-expanded": "false", "aria-controls": "account-menu",
    onclick: () => toggleMenu() }, h("span", { class: "rail-icon avatar", text: views.initials(store.user.name || store.user.email) }), h("span", { class: "rail-label", text: "Account" }));
  const toggleMenu = (open = menu.hidden) => { menu.hidden = !open; accountButton.setAttribute("aria-expanded", String(open)); if (open) menu.querySelector("select, button")?.focus(); };
  add(nav, h("span", { class: "rail-space" }), accountButton);

  const t = team();
  add(menu,
    h("p", { class: "item-title", text: store.user.name || store.user.email }),
    h("p", { class: "item-sub", text: store.user.email }),
    h("p", { class: "item-meta", text: `Your role at ${t.name}: ${ROLE_NAMES[t.role] || "Editor"}` }),
    store.teams.length > 1
      ? h("div", { class: "search" }, h("label", { for: "company", text: "Company" }),
          h("select", { class: "field", id: "company", onchange: (ev) => { if (views.unsavedEdits() && !confirm(LOSE)) { ev.target.value = store.teamId; return; } store.teamId = ev.target.value; saveTeam(store.teamId); location.hash = "#/today"; buildShell(); openTeam(); announce(`Now showing ${team().name}.`); } },
            store.teams.map((x) => h("option", { value: x.id, selected: x.id === store.teamId, text: x.name }))))
      : null,
    h("button", { class: "btn btn-outline btn-wide", type: "button", onclick: signOut }, "Sign out"),
    h("p", { class: "item-meta" }, "Help: ", h("a", { href: `mailto:${CONTACT}`, text: CONTACT })));

  const alert = h("div", { class: "banner", role: "alert", hidden: true });
  const list = h("section", { class: "list-pane", "aria-label": "List" });
  const detail = h("main", { class: "detail-pane", id: "detail", tabindex: "-1" });
  shell = { root: h("div", { class: "shell" }, nav, list, detail, menu), links, list, detail, alert, last: "", menu, accountButton, toggleMenu };
  add(app, alert, shell.root);
}

function banner(text) {
  if (!shell) return;
  if (shell.alert.textContent === text) return;
  shell.alert.hidden = !text; shell.alert.textContent = text;
}

// Draws the list and the detail for the address in the bar. `quiet` means the data changed underneath (keep the
// person's place: scroll position and keyboard focus stay where they were).
function draw(quiet = false, focusId = "") {
  if (!shell) return;
  const r = route();
  r.redraw = (id) => draw(true, id || "");
  r.problem = problem;
  r.sync = async () => { try { if (await pull()) draw(true); } catch (e) { problem(e); } };
  const same = shell.last === location.hash;
  const keepFocus = focusId || (quiet || same ? document.activeElement?.id : "");
  const scroll = quiet || same ? [shell.list.scrollTop, shell.detail.scrollTop, window.scrollY] : [shell.list.scrollTop, 0, 0];
  shell.last = location.hash;

  for (const [key] of SECTIONS) {
    shell.links[key].classList.toggle("is-on", key === r.section);
    if (key === r.section) shell.links[key].setAttribute("aria-current", "page"); else shell.links[key].removeAttribute("aria-current");
  }
  const names = { ...Object.fromEntries(SECTIONS), payments: "Payments" };
  const single = r.section === "team" || r.section === "visits" || r.section === "payments";      // one page, no list beside it
  shell.root.className = "shell" + (r.kind && !single ? " has-detail" : "") + (single ? " single" : "");
  shell.list.textContent = "";
  // A report being edited is not rebuilt underneath the person typing: its boxes update themselves (see editor.js).
  const editingHere = (s) => !!s && s.kind === "report" && views.editingOnScreen(s.id, shell.detail);
  const leaveOtherEditing = (s) => { const id = views.editingId(); if (id && !(s && s.kind === "report" && s.id === id)) views.leaveEditing(); };

  if (single) {
    leaveOtherEditing(null);
    shell.detail.textContent = "";
    add(shell.detail, r.section === "team" ? views.teamPage(r) : r.section === "payments" ? views.paymentsPage(r) : views.visitsPage(r));
    document.title = `${names[r.section]} · ${team().name} · Flyby Reports`;
  } else {
    // On a wide screen with nothing chosen, the newest item is shown so the right side is never blank.
    let shown = r.kind ? r : null;
    if (!shown && store.loaded && !matchMedia("(max-width: 900px)").matches) {
      const first = r.section === "today" ? views.todayFirst() : r.section === "jobs" ? views.jobsFirst() : views.reportsFirst();
      // ...and it stays put while new work arrives, until the person chooses something else.
      const kept = shell.auto && shell.auto.hash === location.hash && (shell.auto.kind === "job" ? views.has.job(shell.auto.id) : views.has.report(shell.auto.id)) ? shell.auto : null;
      const pick = kept && !(r.section === "reports" && kept.filter !== views.ui.reportFilter) ? kept : first;
      if (pick) { shown = { ...r, kind: pick.kind, id: pick.id, auto: true }; shell.auto = { hash: location.hash, kind: pick.kind, id: pick.id, filter: views.ui.reportFilter }; }
    }
    const mark = shown || r;      // the list marks whichever item is showing on the right
    leaveOtherEditing(shown);
    const live = store.loaded && editingHere(shown) && views.refreshEditing(shown);
    if (!live) shell.detail.textContent = "";
    add(shell.list, r.section === "today" ? views.todayList(mark) : r.section === "jobs" ? views.jobsList(mark) : views.reportsList(mark));
    if (live) { /* still showing, already up to date */ }
    else if (!store.loaded) add(shell.detail, h("div", { class: "page" }, h("p", { class: "muted", text: "Getting your team's work…" })));
    else if (!shown) add(shell.detail, views.nothingPicked(r.section));
    else add(shell.detail, shown.kind === "job" ? views.jobPage(shown) : views.reportPage(shown));
    document.title = `${names[r.section]} · ${team().name} · Flyby Reports`;
  }
  shell.list.scrollTop = scroll[0]; shell.detail.scrollTop = scroll[1]; window.scrollTo(0, scroll[2]);
  const again = keepFocus && document.getElementById(keepFocus);
  if (again) {
    again.focus({ preventScroll: true });
    if (again.type === "search") { try { again.setSelectionRange(again.value.length, again.value.length); } catch { /* fine */ } }
  }
  else if (!quiet && !same && r.kind) shell.detail.focus({ preventScroll: true });   // moving to a page: reading starts at its top
}

boot();

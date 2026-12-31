// Anthus · Office. Starts the page, signs people in (and signs new companies up), draws the frame (rail, list, detail) and keeps it fresh.

import { isLocal, devShortcut, CONTACT, onTestServer, APP_STORE, GOOGLE_PLAY, IOS_LIVE } from "./config.js";
import { api, setToken, sentence } from "./api.js";
import { store, team, takeSession, resetRecords, pull, loadShares, savedToken, saveToken, savedUntil, saveUntil, saveTeam, ROLE_NAMES } from "./store.js";
import { h, add, icon, announce } from "./dom.js";
import { forgetFiles, notice } from "./photos.js";
import * as views from "./views.js";

const app = document.getElementById("app");
// signup/index.html says data-page="signup": the same app, started at "Create your company" (a link for the website's
// Pricing page). Links between the two pages are relative, so both work under any address.
const SIGNUP_PAGE = document.body.dataset.page === "signup";
// On this computer the address bar's ?api=… (see config.js) goes along, so both pages talk to the same test service.
const local = (href) => (isLocal ? href + location.search : href);
const OFFICE_HOME = local(SIGNUP_PAGE ? "../" : "./"), SIGNUP_HOME = local(SIGNUP_PAGE ? "./" : "signup/");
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
  if (SIGNUP_PAGE) {
    // The sign-up page (signup/index.html). Someone already signed in on this browser goes straight to the office.
    if (savedToken()) return location.replace(OFFICE_HOME);
    return signUp();
  }
  if (!dev && !savedToken()) return signIn();
  await enter();
  // localhost only: `dev` is null anywhere else, so demo.js is never asked for there. It is not part of the published
  // site (tools/make_site.py leaves it out); a copy of that folder opened on localhost simply carries on without it.
  if (dev && dev.demo) { try { (await import("./demo.js")).run(dev.demo); } catch { /* no demo.js in this copy */ } }
}

// Why the service no longer accepts this sign-in: its 30 days are up (said plainly), or it was ended some other way.
const signedOutWords = () => { const until = savedUntil(); return sentence(until && Date.now() >= until - 60_000 ? "expired" : "signedout"); };

async function enter() {
  app.textContent = ""; add(app, h("p", { class: "boot", text: "Loading Anthus…" }));
  try {
    takeSession(await api.me());
  } catch (e) {
    if (e.kind === "signedout") return leave(signedOutWords());
    return wholePage("Can't reach Anthus", e.message, "Try again", enter);
  }
  // Signed in with no company yet (new to Anthus, or not invited yet): the company can be made right here.
  if (!store.teams.length) return nameCompany();
  if (!String(store.user.name || "").trim()) return askName();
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
    // (`e.notice`: the person left the company themselves, so the page says that instead.)
    return notice(e.notice || "You no longer have access to that company, so another one is showing.");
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

// ---------------------------------------------------------------- Signing in and signing up
// Both use the phones' sign-in: an email address, then a six-digit code from an email. There is no password.
//   Sign in:   email → code → the office (a new person with no company is offered "Name your company").
//   Sign up:   email → code → name your company → welcome (the free first job and report) → get the app.
// The company is made with the same call the phones make, so the free first report, the team rules and the code rules
// (30 seconds between codes, five tries) are the service's, exactly as on a phone.

// The Anthus logo: the site's wordmark (icons/anthus-wordmark.svg, drawn in the text color by the style sheet) and its ™.
const logo = () => h("span", { class: "logo", role: "img", "aria-label": "Anthus" }, h("span", { class: "logo-word" }), h("span", { class: "logo-tm", "aria-hidden": "true", text: "™" }));
// One step on its own card. `title` is the browser tab's title; reading starts at the step's first field, or at its
// heading when it has none (`focus`).
function card(...inside) {
  app.textContent = "";
  add(app, h("main", { class: "entry" },
    h("div", { class: "entry-card" },
      h("p", { class: "brand" }, logo(), !SIGNUP_PAGE && h("span", { class: "brand-office", text: "Office" }),
        onTestServer && h("span", { class: "chip chip-test", title: "This copy of the page uses the test server, not the real one." }, "Test server")),
      ...inside),
    h("p", { class: "entry-foot" }, "Need help? ", h("a", { href: `mailto:${CONTACT}`, text: CONTACT }))));
}
function titled(title) { document.title = `${title} · Anthus`; }
function focusFirst(el) { (el || app.querySelector("h1"))?.focus(); }
const errorLine = (id) => h("p", { class: "error", id, role: "alert", hidden: true });
const say = (line, text) => { line.hidden = !text; line.textContent = ""; if (text) add(line, icon("close"), text); };
// A field's problem: said under the form, and tied to the field so a screen reader reads it with the field.
function wrong(field, line, text) {
  say(line, text);
  if (!field) return;
  if (text) { field.setAttribute("aria-invalid", "true"); field.setAttribute("aria-describedby", line.id); field.focus(); }
  else { field.removeAttribute("aria-invalid"); field.removeAttribute("aria-describedby"); }
}
const fieldBox = (id, label, input, hint) => h("div", { class: "search" }, h("label", { for: id, text: label }), input, hint && h("p", { class: "field-hint", id: `${id}-hint`, text: hint }));
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// A code is exactly six digits standing alone ("…your code is 123456" gives 123456; 12345 and 1234567 give nothing),
// the same rule as the phones' paste.
const codeIn = (text) => (String(text || "").match(/(?:^|\D)(\d{6})(?!\d)/) || [])[1] || "";

function wholePage(title, text, button, action, withSignOut) {
  titled(title);
  card(h("h1", { text: title, tabindex: "-1" }), h("p", { class: "muted", text }),
    h("div", { class: "actions" }, h("button", { class: "btn btn-filled", type: "button", onclick: action }, button),
      withSignOut && h("button", { class: "btn btn-outline", type: "button", onclick: signOut }, "Sign out")));
  focusFirst();
}

// The first step of both: the email address. `mode` is "signin" or "signup".
function askEmail(mode, message) {
  const signup = mode === "signup";
  const err = errorLine("email-error");
  const email = h("input", { class: "field", id: "email", type: "email", autocomplete: "email", inputmode: "email", required: true, placeholder: "you@company.com", spellcheck: "false", autocapitalize: "none" });
  const button = h("button", { class: "btn btn-filled btn-wide", type: "submit" }, "Send me a code");
  const form = h("form", { novalidate: true, onsubmit: async (ev) => {
    ev.preventDefault();
    const value = email.value.trim();
    if (!EMAIL.test(value)) return wrong(email, err, "Enter your email address, like you@company.com.");
    button.disabled = true; wrong(email, err, "");
    try { const got = await api.start(value); enterCode(mode, value, isLocal ? got.devCode : ""); }
    catch (e) { wrong(email, err, e.message); button.disabled = false; }
  } },
    fieldBox("email", signup ? "Work email" : "Email address", email), err, button);
  titled(signup ? "Create your company" : "Sign in");
  card(h("h1", { text: signup ? "Create your company" : "Sign in" }),
    message && h("p", { class: "note", role: "status" }, icon("lock"), message),
    h("p", { class: "muted", text: signup
      ? "Start with your work email address. We'll send you a six-digit sign-in code. No password needed. Your first job and first complete report are free."
      : "Use the same email address you use in the Anthus app. We'll send you a six-digit sign-in code. No password needed." }),
    form,
    h("p", { class: "entry-switch" }, signup ? "Already use Anthus? " : "New to Anthus? ",
      h("a", { href: signup ? OFFICE_HOME : SIGNUP_HOME, id: signup ? "to-signin" : "to-signup", text: signup ? "Sign in" : "Create your company" })));
  email.focus();
}
function signIn(message) { askEmail("signin", message); }
function signUp(message) { askEmail("signup", message); }

function enterCode(mode, email, devCode) {
  const err = errorLine("code-error");
  let lastTried = "";
  const code = h("input", { class: "field field-code", id: "code", type: "text", inputmode: "numeric", autocomplete: "one-time-code", maxlength: "6", pattern: "[0-9]{6}", required: true,
    value: devCode || "", "aria-describedby": "code-hint" });
  const button = h("button", { class: "btn btn-filled btn-wide", type: "submit" }, mode === "signup" ? "Continue" : "Sign in");
  const sent = h("p", { class: "field-hint", role: "status" });
  const submit = async () => {
    const value = code.value.replace(/\D/g, "");
    if (value.length !== 6) return wrong(code, err, "Enter the six-digit code from the email.");
    if (button.disabled) return;
    lastTried = value;
    button.disabled = true; wrong(code, err, "");
    try {
      const got = await api.verify(email, value);
      setToken(got.token); saveToken(got.token); saveUntil(got.expires);
      takeSession(got);
      await signedIn(mode);
    } catch (e) { wrong(code, err, e.message); button.disabled = false; code.select(); }
  };
  // Pasting the email's text (or just the code) fills in the six digits and goes on by itself, as on the phones.
  // A code filled in by the browser or the phone's keyboard goes on by itself too. Typing it does not, so nobody is
  // hurried. A code already tried is never sent again by itself: it stays in the box to be corrected.
  const take = (text) => {
    const found = codeIn(text);
    if (!found) { wrong(code, err, "No code found to paste. Copy the six digits from your email first."); return; }
    code.value = found; wrong(code, err, "");
    if (found !== lastTried) submit();
  };
  code.addEventListener("paste", (ev) => {
    const text = ev.clipboardData ? ev.clipboardData.getData("text") : "";
    if (!codeIn(text) && /^\s*\d{1,5}\s*$/.test(text)) return;      // a few digits at a time: pasted as they are
    ev.preventDefault(); take(text);
  });
  code.addEventListener("input", (ev) => {
    const digits = code.value.replace(/\D/g, "").slice(0, 6);
    if (digits !== code.value) code.value = digits;
    const filledIn = ev.inputType === "insertReplacementText" || ev.inputType === "insertFromPaste" || ev.inputType === undefined;
    if (digits.length === 6 && filledIn && digits !== lastTried) submit();
  });
  const pasteButton = navigator.clipboard && navigator.clipboard.readText
    ? h("button", { class: "btn btn-text", type: "button", id: "paste-code", onclick: async () => {
        try { take(await navigator.clipboard.readText()); } catch { wrong(code, err, "This browser didn't allow pasting. Click in the box and paste with Ctrl+V or ⌘V."); }
      } }, icon("paste"), "Paste code")
    : null;
  const resend = h("button", { class: "btn btn-text", type: "button", id: "resend", onclick: async () => {
    resend.disabled = true; sent.textContent = ""; wrong(null, err, "");
    try {
      const got = await api.start(email);
      if (isLocal && got.devCode) code.value = got.devCode;
      lastTried = "";
      sent.textContent = `A new code is on its way to ${email}. The old one no longer works.`;
    } catch (e) { say(err, e.message); }
    resend.disabled = false;
  } }, "Send a new code");
  const form = h("form", { novalidate: true, onsubmit: (ev) => { ev.preventDefault(); submit(); } },
    fieldBox("code", "Six-digit code", code),
    h("div", { class: "code-tools" }, pasteButton, h("p", { class: "field-hint", id: "code-hint", text: "Copied the code from your email? Paste it here." })),
    err, button, sent);
  titled("Check your email");
  card(h("h1", { text: "Check your email" }),
    h("p", { class: "muted" }, "We sent a six-digit code to ", h("strong", { text: email }), ". It works for 10 minutes. If it isn't there, look in your junk folder."),
    form,
    h("div", { class: "entry-links" }, resend,
      h("button", { class: "btn btn-text", type: "button", id: "other-email", onclick: () => askEmail(mode) }, "Use a different email")));
  code.focus();
  if (devCode) code.select();
}

// After the code: a company to make, or the office.
async function signedIn(mode) {
  if (!store.teams.length) return nameCompany();
  if (mode === "signup") {
    const t = team();
    return wholePage("You're already on Anthus", `${store.user.email} is already on ${store.teams.length > 1 ? "more than one company's team" : `${t.name}'s team`}. Open Anthus Office to see your team's work, or sign in on the app with this email address.`,
      "Open Anthus Office", openOffice, true);
  }
  await enter();
}

// Name the company (and, for someone new, the person). The person who makes it is its admin.
function nameCompany() {
  const err = errorLine("company-error");
  const needsName = !String(store.user.name || "").trim();
  const name = needsName ? h("input", { class: "field", id: "name", type: "text", autocomplete: "name", maxlength: "80", required: true, placeholder: "First and last name" }) : null;
  const company = h("input", { class: "field", id: "company-name", type: "text", autocomplete: "organization", maxlength: "80", required: true, placeholder: "e.g. Summit Roofing" });
  const button = h("button", { class: "btn btn-filled btn-wide", type: "submit" }, "Create company");
  const form = h("form", { novalidate: true, onsubmit: async (ev) => {
    ev.preventDefault();
    if (name && !name.value.trim()) return wrong(name, err, "Enter your name.");
    if (!company.value.trim()) return wrong(company, err, "Enter your company's name.");
    button.disabled = true; button.textContent = "Creating…"; wrong(name, err, ""); wrong(company, err, "");
    try {
      if (name) takeSession(await api.setName(name.value.trim()));
      // Asked first, so a second click, a second tab or a retry after a dropped connection never makes two companies.
      const now = await api.me();
      if (!(now.teams || []).length) {
        const made = await api.makeCompany(company.value.trim());
        const before = new Set(store.teams.map((x) => x.id));
        takeSession(made);
        const mine = made.teams.find((x) => !before.has(x.id) && x.role === "owner") || made.teams[0];
        store.teamId = mine.id;
      } else takeSession(now);
      saveTeam(store.teamId);
      announce(`${team().name} is ready.`);
      welcome();
    } catch (e) {
      if (e.kind === "signedout") return leave(signedOutWords());
      wrong(null, err, e.message); button.disabled = false; button.textContent = "Create company";
    }
  } },
    name && fieldBox("name", "Your name", name, "Shown to your team and on reports."),
    fieldBox("company-name", "Company name", company, "Shown on your reports. You can change it later."),
    err, button);
  titled("Name your company");
  card(h("h1", { text: "Name your company" }),
    h("p", { class: "muted", text: "This creates your company's space in Anthus. You'll be its admin, and you can invite the people you work with." }),
    form,
    h("p", { class: "note" }, icon("team"), h("span", {}, "Is your company already on Anthus? Ask a team admin to invite ", h("strong", { text: store.user.email }), " instead.")),
    h("div", { class: "entry-links" },
      h("button", { class: "btn btn-text", type: "button", id: "check-invite", onclick: checkInvited }, "I've been invited, check again"),
      h("button", { class: "btn btn-text btn-quiet", type: "button", onclick: signOut }, "Sign out")));
  (name || company).focus();
}
async function checkInvited() {
  try { takeSession(await api.me()); } catch (e) { return e.kind === "signedout" ? leave(signedOutWords()) : notice(e.message); }
  if (store.teams.length) return enter();
  notice(`No invitation for ${store.user.email} yet. Ask your team admin to invite this email address.`);
}

// The company is made: the free first job and report, then the app.
function welcome() {
  const t = team();
  titled("Welcome");
  card(h("div", { class: "hero-mark", "aria-hidden": "true" }, icon("gift")),
    h("h1", { text: "Welcome to Anthus", tabindex: "-1" }),
    h("p", { class: "muted" }, h("strong", { text: t.name }), " is ready, and you're its admin."),
    h("div", { class: "offer" },
      h("p", { class: "offer-title", text: "Your first job and first complete report are free" }),
      h("p", { class: "offer-text", text: "PDF included. Walk the job, take photos and talk: the app drafts the report from what you said, and you can change every word." })),
    h("button", { class: "btn btn-filled btn-wide", type: "button", id: "to-app", onclick: getTheApp }, "Next: get the app"));
  focusFirst();
}

function getTheApp() {
  const storeLink = (href, id, glyph, name, sub) => h("a", { class: "store-link", href, id, target: "_blank", rel: "noopener noreferrer" },
    icon(glyph), h("span", { class: "store-words" }, h("span", { class: "store-name", text: name }), h("span", { class: "store-sub", text: sub })),
    h("span", { class: "visually-hidden", text: " (opens in a new tab)" }));
  titled("Get the app");
  card(h("h1", { text: "Get the Anthus app", tabindex: "-1" }),
    h("p", { class: "muted" }, "Make your first report on your phone or tablet. Sign in with ", h("strong", { text: store.user.email }), ": we'll email you a code, just like here."),
    h("div", { class: "store-links" },
      IOS_LIVE ? storeLink(APP_STORE, "app-store", "iphone", "App Store", "iPhone and iPad")
        : h("div", { class: "store-link store-soon", id: "app-store-soon" }, icon("iphone"),
            h("span", { class: "store-words" }, h("span", { class: "store-name", text: "iPhone app" }), h("span", { class: "store-sub", text: "Coming soon" }))),
      storeLink(GOOGLE_PLAY, "google-play", "android", "Google Play", "Android phones and tablets")),
    h("p", { class: "note" }, icon("payments"), h("span", { text: "Plans are chosen in the app, when you need more than your free report. They're billed by your app store." })),
    h("p", { class: "muted entry-next", text: "You can also use Anthus Office here on the web: see your team's jobs, photos and reports, and invite your team." }),
    h("button", { class: "btn btn-outline btn-wide", type: "button", id: "open-office", onclick: openOffice }, "Open Anthus Office"));
  focusFirst();
}

// From the sign-up page the office opens at its own address. The sign-in is kept in this browser, so it carries over;
// in a private window that keeps nothing, the office opens here instead.
function openOffice() {
  if (SIGNUP_PAGE && savedToken()) return location.assign(OFFICE_HOME + "#/today");
  enter();
}

function askName() {
  const err = errorLine("name-error");
  const name = h("input", { class: "field", id: "name", type: "text", autocomplete: "name", maxlength: "80", required: true });
  const button = h("button", { class: "btn btn-filled btn-wide", type: "submit" }, "Continue");
  titled("Your name");
  card(h("h1", { text: "What's your name?" }), h("p", { class: "muted", text: "Your team sees this name next to your work." }),
    h("form", { novalidate: true, onsubmit: async (ev) => {
      ev.preventDefault();
      if (!name.value.trim()) return wrong(name, err, "Enter your name.");
      button.disabled = true;
      try { await api.setName(name.value.trim()); await enter(); }
      catch (e) { if (e.kind === "signedout") return leave(signedOutWords()); wrong(name, err, e.message); button.disabled = false; }
    } }, fieldBox("name", "Your name", name), err, button));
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
  // The Team page has two tabs: its people (#/team) and, for team admins, the company's activity (#/team/activity).
  const tab = section === "team" && parts[1] === "activity" ? "activity" : "";
  return { section, kind, id: kind ? parts[2] || "" : "", tab };
}

function buildShell() {
  app.textContent = "";
  const nav = h("nav", { class: "rail", "aria-label": "Sections" }, h("p", { class: "rail-brand", "aria-hidden": "true" }, logo()));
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
  // This person's sign-in here has ended on purpose (a team admin chose "Sign out of all devices" for themselves).
  r.signedOut = (message) => leave(message);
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
    document.title = `${names[r.section]} · ${team().name} · Anthus`;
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
    document.title = `${names[r.section]} · ${team().name} · Anthus`;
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

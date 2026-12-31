// The screens: Today, Jobs, Reports, Team, one job, one report.
// Each list function fills the middle column; each detail function fills the right side.

import { api } from "./api.js";
import { store, team, canChange, personName, ROLE_NAMES, ROLE_MEANS, job, photo, report, photosOf, reportsOf, blocksOf, commentsOn,
  allJobs, allReports, recentActivity, isSubmitted, isSigned, isLocked, reportTime, photoTime, loadShares, shareFor, knowsSignoff, requiresSignoff, keepSignoff, refreshPlan,
  shareJob, linkAsksFor, linkApproval, reportApproval, isLinkSignoff, signoffIsOld, canAskAgain, ASK_NAME, ASK_MEANS } from "./store.js";
import * as editor from "./editor.js";
import * as sending from "./send.js";
import { h, add, icon, time, date, dayName, when, fullWhen, count, announce, statusChip, approvalWords, approvalLine, earlierWords } from "./dom.js";
import { photoFrame, openPhoto, download, notice, photoAlt } from "./photos.js";
import { jobVisits, todayLine, dropVisits, assignVisit } from "./visits.js";
import { jobPayments, todayPayments, paymentSettings, dropPayments } from "./payments.js";
import { teamTabs, peopleBlock, deleteSetting, activityPage, freshTeam, dropTeam } from "./team.js";
export { visitsPage } from "./visits.js";
export { paymentsPage } from "./payments.js";

// Things the page remembers while it is open (not saved anywhere).
export const has = { job: (id) => !!job(id), report: (id) => !!report(id) };
export const ui = { jobSearch: "", reportFilter: "all", pdf: new Map(), confirmOff: "", askApproval: "", showLink: "", todayRange: "today" };      // todayRange: "today" | "week" (Last 7 days)      // askApproval: the job whose "Ask the client to approve" is switched on, before its link is created

const empty = (title, text, name = "photo") => h("div", { class: "empty" }, icon(name), h("p", { class: "empty-title", text: title }), h("p", { text }));
const paneHead = (title, ...more) => h("header", { class: "pane-head" }, h("p", { class: "overline", text: team()?.name || "" }), h("h1", { text: title }), ...more);
const loading = () => h("p", { class: "muted pad", text: "Getting your team's work…" });
const jobLine = (j) => [j.data.contactName, j.data.address].filter(Boolean).join(" · ");
const reportTitle = (r) => r.data.title || "Untitled report";

// ---------------------------------------------------------------- Today
export function todayList(route) {
  // Owner's Office review (31 Dec): Today shows today (this computer's day, as on the phones); "Last 7 days" shows the week.
  const week = ui.todayRange === "week";
  const pick = (range) => () => { if (ui.todayRange === range) return; ui.todayRange = range; route.redraw(`today-range-${range}`); announce(range === "week" ? "Showing the last 7 days." : "Showing today."); };
  const switcher = h("div", { class: "segs today-switch", role: "group", "aria-label": "Show" },
    [["today", "Today"], ["week", "Last 7 days"]].map(([range, label]) =>
      h("button", { class: "seg" + (ui.todayRange === range ? " is-on" : ""), type: "button", id: `today-range-${range}`, "aria-pressed": ui.todayRange === range ? "true" : "false", onclick: pick(range) }, icon("check", "seg-check"), label)));
  const box = h("div", {}, paneHead("Today", h("p", { class: "muted", text: week ? "New photos and reports from the last 7 days. This list updates by itself." : "New photos and reports from your team today. This list updates by itself." }), switcher));
  if (!store.loaded) return add(box, loading());
  add(box, todayLine());      // "3 visits today, 1 done", only on a day that has visits
  add(box, todayPayments());  // what the company is still owed, only while payments show (the phones' Home card)
  const midnight = new Date(); midnight.setHours(0, 0, 0, 0);
  const events = recentActivity(7).filter((e) => week || e.at >= midnight.getTime());
  const days = new Map();
  for (const e of events) {
    const k = dayName(e.at);
    if (!days.has(k)) days.set(k, new Map());
    const jobs = days.get(k);
    if (!jobs.has(e.jobId)) jobs.set(e.jobId, []);
    jobs.get(e.jobId).push(e);
  }
  if (!days.has("Today")) {
    // Not a dead end: somewhere to go next (Assign a visit for those who can, View jobs for everyone).
    const next = h("div", { class: "actions empty-actions" },
      canChange() && h("button", { class: "btn btn-filled", type: "button", id: "today-assign", onclick: () => assignVisit(route, "today-assign") }, "Assign a visit"),
      h("a", { class: canChange() ? "btn btn-outline" : "btn btn-filled", id: "today-jobs", href: "#/jobs" }, "View jobs"));
    const none = empty("No activity today", "Photos and reports from your team will appear here.", "today");
    none.appendChild(next);
    add(box, h("section", { class: "day" }, h("h2", { class: "day-name", text: "Today" }), none));
  }
  for (const [day, jobs] of days) {
    const section = h("section", { class: "day" }, h("h2", { class: "day-name", text: day }));
    for (const [jobId, list] of jobs) section.appendChild(activityCard(job(jobId), list, route));
    box.appendChild(section);
  }
  return box;
}

function activityCard(j, events, route) {
  const photos = events.filter((e) => e.what === "photo");
  const others = events.filter((e) => e.what !== "photo");
  const current = route.kind === "job" && route.id === j.id;
  const card = h("article", { class: "card activity" + (current ? " is-current" : "") },
    h("a", { class: "card-link", id: `today-${j.id}-${events[0].at}`, href: `#/today/job/${j.id}`, "aria-current": current ? "true" : null },
      h("span", { class: "item-title", text: j.data.name || "Untitled job" }),
      jobLine(j) && h("span", { class: "item-sub", text: jobLine(j) })));
  if (photos.length) {
    const who = [...new Set(photos.map((e) => personName(e.rec.updatedBy)).filter(Boolean))];
    add(card, h("p", { class: "activity-line" }, icon("photo"),
      h("span", {}, h("strong", { text: count(photos.length, "new photo") }), who.length ? ` from ${who.slice(0, 2).join(" and ")}` : "", ` · latest ${time(photos[0].at)}`)));
    const strip = h("div", { class: "strip" });
    for (const e of photos.slice(0, 4)) {
      strip.appendChild(h("button", { class: "strip-photo", type: "button", "aria-label": `Open ${photoAlt(e.rec)}`, onclick: () => openPhoto(e.rec.id, photos.map((x) => x.rec)) }, photoFrame(e.rec)));
    }
    if (photos.length > 4) strip.appendChild(h("span", { class: "strip-more", text: `+${photos.length - 4} more` }));
    card.appendChild(strip);
  }
  for (const e of others) {
    const label = e.what === "submitted" ? "Report submitted" : e.what === "signed" ? (isLinkSignoff(e.rec) ? `Approved by ${e.rec.data.signoffName || "the client"} on the report link` : `Signed off by ${e.rec.data.signoffName || "the client"}`) : "Draft report started";
    const on = route.kind === "report" && route.id === e.rec.id;
    card.appendChild(h("a", { class: "activity-line activity-report" + (on ? " is-current" : ""), href: `#/today/report/${e.rec.id}`, id: `today-${e.what}-${e.rec.id}`, "aria-current": on ? "true" : null },
      icon(e.what === "submitted" ? "check" : e.what === "signed" ? "signed" : "draft"),
      h("span", {}, h("strong", { text: label }), `: ${reportTitle(e.rec)} · ${time(e.at)}`)));
  }
  return card;
}

export function todayFirst() {
  const e = recentActivity(7)[0];
  return e ? { kind: "job", id: e.jobId } : null;
}

// ---------------------------------------------------------------- Jobs
export function jobsList(route) {
  const results = h("div", { class: "items", id: "job-results" });
  const fill = () => {
    results.textContent = "";
    const q = ui.jobSearch.trim().toLowerCase();
    const jobs = allJobs().filter((j) => !q || [j.data.name, j.data.contactName, j.data.address].some((v) => String(v || "").toLowerCase().includes(q)));
    if (!store.loaded) return add(results, loading());
    if (!jobs.length) {
      return add(results, q ? empty("No jobs match that search", "Try part of the job name, the customer's name or the address.", "search")
        : empty("No jobs yet", "Jobs your team creates in Anthus on a phone or tablet will be listed here.", "jobs"));
    }
    for (const j of jobs) {
      const current = route.kind === "job" && route.id === j.id;
      results.appendChild(h("a", { class: "item" + (current ? " is-current" : ""), id: `job-${j.id}`, href: `#/jobs/job/${j.id}`, "aria-current": current ? "true" : null },
        h("span", { class: "item-title", text: j.data.name || "Untitled job" }),
        jobLine(j) && h("span", { class: "item-sub", text: jobLine(j) }),
        h("span", { class: "item-meta", text: [count(photosOf(j.id).length, "photo"), count(reportsOf(j.id).length, "report"), j.data.stage].filter(Boolean).join(" · ") })));
    }
    return results;
  };
  const input = h("input", { class: "field", id: "job-search", type: "search", value: ui.jobSearch, placeholder: "Name, customer or address", autocomplete: "off",
    oninput: (ev) => { ui.jobSearch = ev.target.value; fill(); } });
  fill();
  return h("div", {}, paneHead("Jobs", h("div", { class: "search" }, h("label", { for: "job-search", text: "Search jobs" }), input)), results);
}
export const jobsFirst = () => { const j = allJobs()[0]; return j ? { kind: "job", id: j.id } : null; };

// ---------------------------------------------------------------- Reports
export function reportsList(route) {
  const box = h("div", {});
  const all = allReports().filter((r) => job(r.data.jobID));
  const shown = filtered(all);
  const tab = (key, label, n) => h("button", { class: "seg" + (ui.reportFilter === key ? " is-on" : ""), type: "button", id: `filter-${key}`, "aria-pressed": ui.reportFilter === key ? "true" : "false",
    onclick: () => { ui.reportFilter = key; route.redraw(); } }, icon("check", "seg-check"), `${label} `, h("span", { class: "seg-n", text: `(${n})` }));
  add(box, paneHead("Reports",
    h("div", { class: "segs", role: "group", "aria-label": "Show" },
      tab("all", "All", all.length), tab("drafts", "Drafts", all.filter((r) => !isSubmitted(r)).length), tab("submitted", "Submitted", all.filter(isSubmitted).length))));
  const items = h("div", { class: "items" });
  if (!store.loaded) add(items, loading());
  else if (!shown.length) {
    add(items, ui.reportFilter === "drafts" ? empty("No drafts", "Reports your team has started but not yet submitted will be listed here.", "draft")
      : ui.reportFilter === "submitted" ? empty("No submitted reports", "Reports appear here once someone on your team submits them.", "check")
      : empty("No reports yet", "Reports your team makes in Anthus on a phone or tablet will be listed here, across all jobs.", "reports"));
  }
  for (const r of shown) {
    const current = route.kind === "report" && route.id === r.id;
    items.appendChild(h("a", { class: "item" + (current ? " is-current" : ""), id: `report-${r.id}`, href: `#/reports/report/${r.id}`, "aria-current": current ? "true" : null },
      h("span", { class: "item-row" }, h("span", { class: "item-title", text: reportTitle(r) }), statusChip(isSubmitted(r))),
      h("span", { class: "item-sub", text: job(r.data.jobID).data.name || "Untitled job" }),
      h("span", { class: "item-meta", text: (isSubmitted(r) ? "Submitted " : "Last changed ") + when(reportTime(r)) })));
  }
  return add(box, items);
}
const filtered = (list) => list.filter((r) => ui.reportFilter === "all" || (ui.reportFilter === "submitted") === isSubmitted(r));
export const reportsFirst = () => { const r = filtered(allReports().filter((x) => job(x.data.jobID)))[0]; return r ? { kind: "report", id: r.id } : null; };

// ---------------------------------------------------------------- Team
export function teamPage(route) {
  const t = team(), admin = t.role === "owner";
  if (!setting.saving) freshTeam(route);      // who is on the team, and the company's settings (sign-off among them), asked again now and then
  const box = h("div", { class: "page narrow" }, h("header", { class: "page-head" }, h("p", { class: "overline", text: t.name }), h("h1", { text: "Team" }),
    h("p", { class: "muted", text: admin ? "Everyone who can see this company's jobs, photos and reports. Invite people, change what they can do, and remove people who have left."
      : "Everyone who can see this company's jobs, photos and reports. A team admin manages who is on the team." })), teamTabs(route));
  if (admin && route.tab === "activity") return add(box, activityPage(route));
  // "Team settings": who may delete work (when the service knows the setting). Then one "Reports" section: the sign-off
  // setting (when the service knows it) and the company name printed on reports.
  const deleting = deleteSetting(t, route);
  const controls = signoffSetting(t, route), name = reportName(t, route, !!controls);
  return add(box, peopleBlock(t, route),
    deleting && h("section", { class: "block", id: "team-permissions", "aria-labelledby": "team-permissions-h" }, h("h2", { id: "team-permissions-h", text: "Team settings" }), deleting),
    (controls || name) && add(h("section", { class: "block", id: "team-settings", "aria-labelledby": "team-settings-h" }, h("h2", { id: "team-settings-h", text: "Reports" })), controls, name),
    paymentSettings(route, () => route.sync()));      // team admins only, and only when the service has payments
}

// "Company name on reports": the one name every report carries, whoever makes it. A team admin sets it in the app with
// the company's report look (report-look.json in the company's files); until then it is the company's own name. This
// page only shows it: the office does not change the company's report look, so it never writes that file.
const named = { team: "", name: null, asked: 0 };
function reportName(t, route, below) {
  if (named.team !== t.id) { named.team = t.id; named.name = null; named.asked = 0; }
  if (route && Date.now() - named.asked > 15_000) {
    named.asked = Date.now();
    const teamId = t.id;
    Promise.all([import("./pdf/make.js"), import("./pdf/look.js")]).then(async ([make, look]) => {
      const name = look.companyName((await make.companyLook(true)).look, t.name);
      if (store.teamId !== teamId || named.team !== teamId || name === named.name) return;
      named.name = name;
      if (!setting.saving) route.redraw();
    }).catch(() => {});      // could not be read just now: nothing is shown rather than a name that may be wrong
  }
  if (!named.name) return null;
  return h("div", { class: "switch switch-fixed" + (below ? " team-note" : ""), id: "report-name" }, h("span", { class: "switch-words" },
    h("span", { class: "switch-name", text: "Company name on reports" }), h("span", { id: "report-name-value", text: named.name }),
    h("span", { class: "style-note", id: "report-name-by", text: "A team admin sets this in the Anthus app, under Report look." })));
}

// "Require sign-off before sending": one setting for the whole company, the same one the phones show. A team admin
// gets the switch; everyone else sees what it is set to. A service that does not know the setting says nothing about
// it, and then nothing is shown (a switch that could not be saved would be worse than none).
const SIGNOFF_NAME = "Require sign-off before sending", SIGNOFF_MEANS = "A client or manager has to sign off a report before it can be sent to the client.";
const setting = { saving: false, problem: "", asked: 0, team: "" };
function signoffSetting(t, route) {
  if (!knowsSignoff(t)) return null;
  if (setting.team !== t.id) { setting.team = t.id; setting.problem = ""; setting.saving = false; }
  const on = requiresSignoff(t);
  const words = (...more) => h("span", { class: "switch-words" }, h("span", { class: "switch-name", id: "signoff-name", text: SIGNOFF_NAME }), h("span", { class: "style-note", id: "signoff-means", text: SIGNOFF_MEANS }), ...more);
  const box = document.createDocumentFragment();
  if (t.role !== "owner") {
    return add(box, h("div", { class: "switch switch-fixed", id: "signoff-fixed" },
      words(h("span", { class: "style-note", id: "signoff-by", text: "Set by your team admin." })),
      h("span", { class: on ? "chip chip-ok" : "chip chip-draft", id: "signoff-state" }, on && icon("check"), on ? "On" : "Off")));
  }
  const input = h("input", { type: "checkbox", role: "switch", id: "signoff-switch", checked: on, disabled: setting.saving, "aria-describedby": "signoff-means", onchange: async (ev) => {
    const want = ev.target.checked, teamId = t.id;
    setting.saving = true; setting.problem = "";
    ev.target.disabled = true;
    try {
      const me = await api.setSignoff(teamId, want);
      const now = ((me.teams || []).find((x) => x.id === teamId) || {}).requireSignoff;
      if (typeof now !== "boolean") throw Object.assign(new Error("not saved"), { kind: "refused", message: "" });
      keepSignoff(teamId, now);
      const said = now ? "Sign-off is now required before a report is sent." : "Sign-off is no longer required before a report is sent.";
      notice(said); announce(said);
    } catch (e) {
      setting.saving = false;
      if (e && e.kind === "signedout") return route.problem(e);
      // Not saved: the switch goes back to what the company's setting really is, and the page says so.
      setting.problem = e && e.kind === "forbidden" ? `${e.message} The setting was not changed.`
        : e && e.kind === "offline" ? "Couldn't save that. Check your internet connection and try again. The setting was not changed."
        : "Couldn't save that. Try again in a minute. The setting was not changed.";
      announce(setting.problem);
      if (e && e.kind === "forbidden") { try { await refreshPlan(); } catch { /* shown as it was */ } }
    }
    setting.saving = false;
    if (store.teamId === teamId) route.redraw("signoff-switch");
  } });
  return add(box, h("label", { class: "switch", for: "signoff-switch" }, words(), input, h("span", { class: "switch-track", "aria-hidden": "true" })),
    setting.problem && h("p", { class: "note note-warn team-note", role: "alert", id: "signoff-problem" }, icon("warn"), setting.problem));
}
export const initials = (s) => String(s || "?").split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("") || "?";

// ---------------------------------------------------------------- One job
export function jobPage(route) {
  const j = job(route.id);
  if (!j) return gone("This job isn't here anymore", "It may have been removed by someone on your team.", route);
  const d = j.data;
  const photos = photosOf(j.id), reports = reportsOf(j.id);
  const box = h("div", { class: "page" }, backLink(route),
    h("header", { class: "page-head" }, h("p", { class: "overline", text: [...new Set([d.workType, d.stage].filter(Boolean))].join(" · ") || "Job" }), h("h1", { text: d.name || "Untitled job" })));

  const facts = h("dl", { class: "facts facts-wide" });
  const fact = (k, v) => add(facts, h("div", {}, h("dt", { text: k }), h("dd", {}, v || h("span", { class: "muted", text: "Not added" }))));
  fact("Customer", d.contactName);
  fact("Phone", d.contactPhone && h("a", { href: "tel:" + String(d.contactPhone).replace(/[^0-9+]/g, ""), text: d.contactPhone }));
  fact("Address", d.address);
  fact("Created", d.createdAt ? date(Number(d.createdAt)) : "");
  add(box, h("section", { class: "card", "aria-label": "Job details" }, facts));

  // The phones' order: Visits, then Payments, then the rest.
  add(box, clientLink(j, route), jobVisits(j, route), jobPayments(j, route));

  const reportBox = h("section", { class: "block" }, h("h2", {}, "Reports ", h("span", { class: "muted", text: `(${reports.length})` })));
  if (!reports.length) add(reportBox, empty("No reports for this job yet", "Reports your team starts for this job on a phone or tablet will be listed here, marked Draft or Submitted.", "reports"));
  else {
    const list = h("div", { class: "items items-card" });
    for (const r of reports) {
      list.appendChild(h("a", { class: "item", id: `jobreport-${r.id}`, href: `#/${route.section}/report/${r.id}` },
        h("span", { class: "item-row" }, h("span", { class: "item-title", text: reportTitle(r) }), statusChip(isSubmitted(r))),
        h("span", { class: "item-meta", text: [r.data.reportType, (isSubmitted(r) ? "Submitted " : "Last changed ") + when(reportTime(r))].filter(Boolean).join(" · ") }),
        reportApproval(r) && h("span", { class: "item-meta", id: `jobreport-approval-${r.id}`, text: approvalWords(reportApproval(r)) })));
    }
    reportBox.appendChild(list);
  }
  add(box, reportBox);

  const photoBox = h("section", { class: "block" }, h("h2", {}, "Photos ", h("span", { class: "muted", text: `(${photos.length})` })));
  if (!photos.length) add(photoBox, empty("No photos for this job yet", "Photos your team takes on site will appear here, each shown whole with its time, place and caption."));
  else {
    const grid = h("ul", { class: "photo-grid" });
    for (const p of photos) {
      grid.appendChild(h("li", { class: "photo-card" },
        h("button", { class: "photo-open", type: "button", id: `photo-${p.id}`, "aria-label": `Open ${photoAlt(p)}`, onclick: () => openPhoto(p.id, photos) },
          photoFrame(p), p.data.videoFileName && h("span", { class: "badge", text: "Video" })),
        h("div", { class: "photo-text" },
          h("p", { class: "photo-caption" + (p.data.caption ? "" : " muted"), text: p.data.caption || "No caption" }),
          h("p", { class: "item-meta", text: [when(photoTime(p)), p.data.area].filter(Boolean).join(" · ") }))));
    }
    photoBox.appendChild(grid);
  }
  return add(box, photoBox);
}

// The client link for a job: whether one exists, how often it was opened, and the three things you can do with it.
function clientLink(j, route) {
  const box = h("section", { class: "card client-link", "aria-labelledby": "cl-title" }, h("h2", { id: "cl-title" }, icon("link"), "Share with client"));
  const act = async (work, said) => {
    try { await work(); await loadShares(); announce(said); }
    catch (e) {
      if (e.kind === "signedout") return route.problem(e);
      notice(e.kind === "forbidden" ? "Your role on this team doesn't allow changing client links. Ask a team admin or editor." : e.message);
      await loadShares().catch(() => {});      // what the link really is now (a refused change leaves it as it was)
    }
    ui.confirmOff = ""; route.redraw(focus);
  };
  let focus = "";
  // "Ask the client to approve": off unless switched on. `onchange` gets true or false.
  const askSwitch = (on, onchange) => h("label", { class: "switch", for: "cl-ask" },
    h("span", { class: "switch-words" }, h("span", { class: "switch-name", text: ASK_NAME }), h("span", { class: "style-note", id: "cl-ask-means", text: ASK_MEANS })),
    h("input", { type: "checkbox", role: "switch", id: "cl-ask", checked: on, "aria-describedby": "cl-ask-means", onchange: (ev) => onchange(ev.target.checked, ev.target) }), h("span", { class: "switch-track", "aria-hidden": "true" }));
  if (store.shares === null) return add(box, h("p", { class: "muted", text: "Checking for a client link…" }));
  const s = shareFor(j.id);
  const viewerNote = !canChange() && h("p", { class: "note" }, icon("lock"), "Your role is Viewer, so you can look at client links but not share a job or stop sharing it. Ask a team admin or editor.");
  if (!s) {
    return add(box,
      h("p", { class: "status-line" }, h("span", { class: "chip chip-draft", text: "Link off" }), "This job has no client link."),
      h("p", { class: "muted", text: "A client link is a web page your client opens without an account. It shows this job's submitted reports and their photos. Drafts stay with your team." }),
      canChange() && askSwitch(ui.askApproval === j.id, (on) => { ui.askApproval = on ? j.id : ""; }),
      canChange() && h("div", { class: "actions" }, h("button", { class: "btn btn-filled", type: "button", id: "cl-create",
        onclick: (ev) => {
          ev.currentTarget.disabled = true;
          const asking = ui.askApproval === j.id;
          act(async () => { await shareJob(j.id, asking ? { on: true } : null); ui.askApproval = ""; }, asking ? "The client link was created. It asks the client to approve." : "The client link was created.");
        } }, icon("link"), "Create client link")),
      viewerNote);
  }
  // Owner's Office review (31 Dec): the status stays in view ("Link active"); views and the last opening are secondary;
  // the address itself is behind "Show link" (Copy link and Preview cover the usual needs).
  const opened = s.opened ? `Opened ${count(s.opened, "time")}${s.last_opened_at ? `, last on ${fullWhen(s.last_opened_at)}` : ""}` : "Not opened yet";
  const field = h("input", { class: "field", id: "cl-url", type: "text", readonly: true, value: s.url, onfocus: (ev) => ev.target.select() });
  const shown = ui.showLink === j.id;
  add(box,
    h("p", { class: "status-line" }, h("span", { class: "chip chip-ok", id: "cl-status" }, icon("check"), "Link active"),
      h("span", { class: "muted small", id: "cl-opened", text: opened + (s.created_at ? ` · Created ${date(s.created_at)}` : "") })),
    shown && h("div", { class: "search" }, h("label", { for: "cl-url", text: "Link to send to your client" }), field),
    h("p", { class: "muted small", text: s.all_photos ? "Shows this job's submitted reports and all of the job's photos." : "Shows this job's submitted reports and the photos in them. Drafts stay with your team." }));
  // Where the client's approval stands, and (until they approve) the choice to ask for it.
  const ap = linkApproval(s), target = report(linkAsksFor(s));
  if (ap) {
    add(box, approvalLine(ap, "cl-approval"),
      h("p", { class: "muted small", id: "cl-approval-report", text: target
        ? `${ap.state === "waiting" ? "Report to approve" : "Report"}: ${reportTitle(target)}${ap.state === "waiting" && !isSubmitted(target) ? ". This draft is shown on the link so your client can read it." : ""}`
        : ap.state === "waiting" ? "This job has no submitted report to approve yet. The link asks once one is submitted." : "That report isn't here anymore." }),
      // Asked again after the report changed: who approved the earlier version, quietly.
      ap.state === "waiting" && ap.earlier && h("p", { class: "muted small", id: "cl-approval-earlier", text: earlierWords(ap.earlier) }));
  }
  if (canChange() && !s.approval) {
    add(box, askSwitch(!!s.ask_approval, (on, input) => {
      input.disabled = true; focus = "cl-ask";
      act(() => shareJob(j.id, { on }), on ? "The link now asks the client to approve." : "The link no longer asks the client to approve.");
    }));
  }
  const actions = h("div", { class: "actions" },
    h("button", { class: "btn btn-filled", type: "button", id: "cl-copy", onclick: async () => {
      try { await navigator.clipboard.writeText(s.url); notice("Link copied. Paste it into an email or message to your client."); }
      catch { ui.showLink = j.id; route.redraw("cl-url"); notice("Select the link and copy it with Ctrl+C or Cmd+C."); }
    } }, icon("copy"), "Copy link"),
    // Preview: the client's page as they see it, without counting as their opening (preview_url; older links have none).
    s.preview_url && h("a", { class: "btn btn-outline", id: "cl-preview", href: s.preview_url, target: "_blank", rel: "noopener" }, "Preview"),
    h("button", { class: "btn btn-text", type: "button", id: "cl-show", "aria-expanded": shown ? "true" : "false",
      onclick: () => { ui.showLink = shown ? "" : j.id; route.redraw(shown ? "cl-show" : "cl-url"); } }, shown ? "Hide link" : "Show link"));
  if (canChange()) {
    if (ui.confirmOff === j.id) {
      add(box, actions, h("div", { class: "confirm", role: "group", "aria-label": `Stop sharing ${j.data.name || "this job"}?` },
        h("p", {}, h("strong", { text: `Stop sharing ${j.data.name || "this job"}? ` }), "The link, its photos and its downloads stop working right away. Sharing again makes a new link."),
        h("div", { class: "actions" },
          h("button", { class: "btn btn-danger", type: "button", id: "cl-off-yes", onclick: (ev) => { ev.currentTarget.disabled = true; act(() => api.removeShare(store.teamId, j.id), "Sharing stopped. The link no longer works."); } }, "Stop sharing"),
          h("button", { class: "btn btn-outline", type: "button", id: "cl-off-no", onclick: () => { ui.confirmOff = ""; route.redraw(); } }, "Keep sharing"))));
      return box;
    }
    // Approved, and the report has changed since: the same link can ask the client again.
    if (ap && ap.state === "earlier" && target && canAskAgain(target)) add(actions, sending.askAgainButton(target, route, "cl-ask-again"));
    add(actions, h("button", { class: "btn btn-outline push-end", type: "button", id: "cl-off", onclick: () => { ui.confirmOff = j.id; route.redraw("cl-off-no"); } }, "Stop sharing"));
  }
  return add(box, actions, viewerNote);
}

// ---------------------------------------------------------------- One report
export function reportPage(route) {
  const r = report(route.id);
  if (!r) return gone("This report isn't here anymore", "It may have been removed by someone on your team.", route);
  if (editor.isOpen(r.id)) { editor.open(r.id, route); editor.refresh(); }      // takes in anything new first; may close itself (report submitted meanwhile)
  const editing = editor.isOpen(r.id);
  const d = r.data, j = job(d.jobID), blocks = blocksOf(r.id), submitted = isSubmitted(r);
  const titleBlock = blocks.find((b) => b.data.kind === "title"), metaBlock = blocks.find((b) => b.data.kind === "meta");
  const title = (editing && editor.currentTitle()) || (titleBlock && titleBlock.data.text) || reportTitle(r);
  const details = (metaBlock && metaBlock.data.text) || [d.reportType, date(reportTime(r))].filter(Boolean).join(" · ");
  const inReport = blocks.filter((b) => b.data.kind === "photo").map((b) => photo(b.data.photoID)).filter(Boolean);

  // The client's approval on the report link, when one was asked for or given (old: given for an earlier version).
  const approval = reportApproval(r), old = signoffIsOld(r);

  const box = h("div", { class: "page" }, backLink(route));
  const pdfSlot = h("span", { class: "pdf-slot" });
  add(box, h("header", { class: "page-head report-head" },
    h("div", {},
      h("p", { class: "overline" }, "Report for ", j ? h("a", { href: `#/${route.section}/job/${j.id}`, text: j.data.name || "Untitled job" }) : "a job that was removed"),
      h("h1", { id: "report-h1", text: title }),
      h("p", { class: "chips" }, statusChip(submitted),
        approval && approval.state === "waiting" && (old || !d.signoffAt) ? h("span", { class: "chip chip-draft", id: "chip-approval" }, icon("waiting"), "Waiting for the client to approve")
          : old ? h("span", { class: "chip chip-draft", id: "chip-approval" }, icon("signed"), "Approved for an earlier version")
          : d.signoffAt ? h("span", { class: "chip chip-ok" }, icon("signed"), "Signed off")
          : approval && approval.state === "waiting" ? h("span", { class: "chip chip-draft", id: "chip-approval" }, icon("waiting"), "Waiting for the client to approve")
          : d.signoffRequestedAt ? h("span", { class: "chip chip-draft" }, icon("waiting"), "Waiting for sign-off") : null)),
    !editing && pdfSlot));
  if (editing) add(box, editor.bar());       // its own row, so it stays in view while a long report scrolls
  const pdfNote = h("div", { class: "pdf-note" });
  if (submitted && !editing) pdfButton(r, pdfSlot, pdfNote, route);
  // Editing is for admins and editors, on drafts nobody has signed. The phone's rule, said in one sentence when it applies.
  if (!editing && canChange()) {
    if (!isLocked(r)) {
      add(pdfSlot, h("button", { class: "btn btn-outline", type: "button", id: "edit-report", onclick: () => {
        editor.open(r.id, route);
        const first = blocks.find((b) => b.data.kind === "title") || blocks[0];
        route.redraw(first ? `e-${first.id}-text` : "edit-done");
        announce("Editing this report. Changes save automatically.");
      } }, icon("draft"), "Edit"));
    } else {
      add(box, h("p", { class: "note lock-note", id: "lock-note" }, icon("lock"), submitted
        ? "This report has been submitted and can't be changed here; to change it, reopen it as a draft in the Anthus app on your phone or tablet."
        : "This report has been signed off and can't be changed here; to change it, remove the sign-off in the Anthus app on your phone or tablet."));
    }
  }
  if (submitted && !editing) add(box, pdfNote);
  // Finishing is for admins and editors too: any draft, signed off or not, can be previewed as the PDF and sent.
  if (!editing && sending.canSend(r)) add(pdfSlot, sending.sendButton(r, route, () => ui.pdf.set(`report-${r.id}.pdf`, true)));
  if (editing) return add(box, h("div", { class: "report-layout" }, editor.column(), teamOnly(r)));

  // ---- The report as the client reads it ----
  const paper = h("article", { class: "paper", "aria-label": "Report, as your client reads it" }, h("h2", { class: "paper-title", text: title }), details && h("p", { class: "paper-meta", text: details }));
  const body = blocks.filter((b) => b.data.kind !== "title" && b.data.kind !== "meta");
  if (!body.length) add(paper, h("p", { class: "muted", text: store.loaded ? "This report has no content yet. Text and photos added on a phone or tablet will appear here." : "Getting the report…" }));
  for (const b of body) {
    const k = b.data.kind;
    if (k === "heading") add(paper, h("h3", { text: b.data.text || "" }));
    else if (k === "bullets") add(paper, h("ul", {}, (b.data.items || []).map((i) => h("li", { text: i }))));
    else if (k === "photo") {
      const p = photo(b.data.photoID);
      if (!p) continue;
      // In a report the caption is the one written for this report (the block's own text, as on the phone and in the
      // PDF); a photo nobody captioned in the report falls back to the caption it has in the job.
      const cap = String(b.data.text || "").trim() || [p.data.caption, p.data.area].filter(Boolean).join(" · ");
      add(paper, h("figure", {},
        h("button", { class: "photo-open", type: "button", id: `rphoto-${b.id}`, "aria-label": `Open ${photoAlt(p)}`, onclick: () => openPhoto(p.id, inReport) }, photoFrame(p, "frame-report")),
        cap && h("figcaption", { text: cap })));
    } else if (b.data.text) add(paper, h("p", { class: "para", text: b.data.text }));
  }
  if (d.signoffAt && d.signoffMethod === "link") {
    // Approved by the client on the report link: said as what it is. No signature was drawn, so none is shown.
    add(paper, h("section", { class: "signoff" + (old ? " signoff-old" : ""), "aria-label": "Sign-off" },
      h("p", { class: "signoff-line" }, icon("signed"), h("strong", { text: `Approved by ${d.signoffName || "the client"} (${d.signoffRole || "Client"}) on the report link` })),
      h("p", { class: "item-meta", text: fullWhen(Number(d.signoffAt)) + (old ? " · For an earlier version. The report has changed since then." + (approval.state === "earlier" ? " Your client still sees the version they approved." : "") : "") }),
      old && approval.state === "waiting" && h("p", { class: "item-meta", id: "signoff-waiting", text: "Your client has been asked to approve the report as it is now." }),
      old && approval.state === "earlier" && canChange() && canAskAgain(r) && h("div", { class: "actions" }, sending.askAgainButton(r, route, "report-ask-again"))));
  } else if (d.signoffAt) {
    const how = d.signoffMethod === "signature" ? "Signed on the phone or tablet" : "Approved by reply to the report, recorded by the preparer";
    add(paper, h("section", { class: "signoff", "aria-label": "Sign-off" },
      h("p", { class: "signoff-line" }, icon("signed"), h("strong", { text: `Signed off by ${d.signoffName || "the client"}${d.signoffRole ? `, ${d.signoffRole}` : ""}` })),
      h("p", { class: "item-meta", text: `${fullWhen(Number(d.signoffAt))} · ${how}` }),
      d.signoffSignature && /^[A-Za-z0-9+/=]+$/.test(d.signoffSignature) && h("img", { class: "signature", alt: `Signature of ${d.signoffName || "the client"}`, src: "data:image/png;base64," + d.signoffSignature })));
  }

  return add(box, h("div", { class: "report-layout" }, paper, teamOnly(r)));
}

// ---- Team only: never part of what the client sees ----
function teamOnly(r) {
  const d = r.data, blocks = blocksOf(r.id), submitted = isSubmitted(r);
  const notes = [];
  for (const b of blocks) for (const c of commentsOn(b.id)) notes.push({ c, b });
  notes.sort((x, y) => (Number(x.c.data.createdAt) || 0) - (Number(y.c.data.createdAt) || 0));
  const todos = notes.filter((n) => n.c.data.assignee), comments = notes.filter((n) => !n.c.data.assignee);
  const about = (b) => { const t = b.data.kind === "photo" ? "a photo" : b.data.kind === "bullets" ? (b.data.items || [])[0] : b.data.text; return t ? `On “${String(t).slice(0, 48)}${String(t).length > 48 ? "…" : ""}”` : ""; };
  const note = ({ c, b }, todo) => h("li", { class: "note-item" },
    todo && h("p", { class: "todo-state" }, c.data.done ? h("span", { class: "chip chip-ok" }, icon("check"), "Done") : h("span", { class: "chip chip-draft", text: "To do" }), ` For ${c.data.assignee}`),
    h("p", { class: "note-text", text: c.data.text || "" }),
    h("p", { class: "item-meta", text: [c.data.author, c.data.createdAt ? when(Number(c.data.createdAt)) : "", about(b)].filter(Boolean).join(" · ") }));
  const facts = h("dl", { class: "facts" });
  const fact = (k, v) => v && add(facts, h("div", {}, h("dt", { text: k }), h("dd", { text: v })));
  fact("Status", submitted ? "Submitted" : "Draft. Clients can't see drafts.");
  fact("Started", fullWhen(Number(d.createdAt)));
  fact("Last changed", fullWhen(Number(d.updatedAt)));
  fact("Submitted", submitted ? fullWhen(Number(d.submittedAt)) : "");
  const drafted = blocks.filter((b) => b.data.aiDrafted).length;
  fact("To review", !submitted && drafted ? `${count(drafted, "section")} drafted from a recording, not reviewed yet` : "");
  fact("Sign-off", d.signoffAt ? `${d.signoffName || "Client"}, ${fullWhen(Number(d.signoffAt))}` : d.signoffRequestedAt ? `Asked for on ${date(Number(d.signoffRequestedAt))}` : "");
  const ap = reportApproval(r);
  fact("Client approval", ap ? approvalWords(ap) + (ap.state === "earlier" ? ". The report has changed since then." : ap.state === "waiting" && ap.earlier ? `. ${earlierWords(ap.earlier)}` : "") : "");
  return h("aside", { class: "team-only", id: "team-only", "aria-labelledby": "to-title" },
    h("h2", { id: "to-title" }, icon("lock"), "Team only"),
    h("p", { class: "muted small", text: "Your client never sees anything in this panel." }),
    facts,
    h("h3", { text: `To-dos (${todos.length})` }),
    todos.length ? h("ul", { class: "notes" }, todos.map((n) => note(n, true))) : h("p", { class: "muted small", text: "To-dos your team assigns on this report will appear here." }),
    h("h3", { text: `Comments (${comments.length})` }),
    comments.length ? h("ul", { class: "notes" }, comments.map((n) => note(n, false))) : h("p", { class: "muted small", text: "Comments your team leaves on this report will appear here." }));
}

// ---- Editing: what app.js needs to keep the page being typed in from being rebuilt ----
export const editingId = () => editor.openId();
export const editingOnScreen = (reportId, within) => editor.onScreen(reportId, within);
export const leaveEditing = () => editor.leavePage();
export const dropEditing = () => { editor.drop(); sending.drop(); dropVisits(); dropPayments(); dropTeam(); };
export const refreshSending = () => sending.refresh();
export const unsavedEdits = () => editor.unsaved();
// New data arrived while the editor is showing: the boxes update themselves; the Team only panel is rebuilt.
export function refreshEditing(route) {
  const r = report(route.id);
  if (!r || !editor.refresh()) return false;
  const old = document.getElementById("team-only");
  if (old) old.replaceWith(teamOnly(r));
  const head = document.getElementById("report-h1"), t = editor.currentTitle();
  if (head && t !== null && head.textContent !== (t || "Untitled report")) head.textContent = t || "Untitled report";
  return true;
}

// "Open PDF" and "Share PDF again" appear only when the service holds this report's PDF (the apps upload it when a
// report is submitted). When it holds none, the page says so instead of offering buttons that could only fail.
function pdfButton(r, slot, noteSlot, route) {
  const name = `report-${r.id}.pdf`;
  const draw = () => {
    slot.textContent = ""; noteSlot.textContent = "";
    const stored = ui.pdf.get(name);
    if (stored === false) add(noteSlot, h("p", { class: "note lock-note", id: "no-pdf-note" }, icon("pdf"), sending.noPdfText));
    if (stored !== true) return;
    add(slot, h("button", { class: "btn btn-filled", type: "button", id: "open-pdf", onclick: async (ev) => {
      const b = ev.currentTarget;
      const tab = window.open("", "_blank");      // opened right away so the browser doesn't block it
      b.disabled = true;
      try {
        const url = URL.createObjectURL(new Blob([await api.file(store.teamId, name)], { type: "application/pdf" }));
        if (tab) tab.location.href = url; else { const a = h("a", { href: url, download: name }); document.body.appendChild(a); a.click(); a.remove(); }
        setTimeout(() => URL.revokeObjectURL(url), 600_000);
      } catch (e) { if (tab) tab.close(); notice(e.message); }
      b.disabled = false;
    } }, icon("pdf"), "Open PDF"));
    // The phone's "Share PDF again": email, link, download or print the stored PDF without changing the report.
    add(slot, sending.shareAgainButton(r, route));
  };
  if (ui.pdf.has(name)) draw();
  if (ui.pdf.get(name) === true) return;
  // Not known yet, or not there when last asked (a phone may have uploaded it since): ask, and show what is true now.
  api.hasFile(store.teamId, name).then((yes) => { if (ui.pdf.get(name) !== yes) { ui.pdf.set(name, yes); draw(); } }, () => {});
}

function backLink(route) {
  const names = { today: "Today", jobs: "Jobs", reports: "Reports" };
  return h("a", { class: "back", href: `#/${route.section}`, id: "back" }, icon("back"), `Back to ${names[route.section] || "the list"}`);
}
function gone(title, text, route) {
  return h("div", { class: "page" }, backLink(route), empty(title, text, "reports"));
}
export function nothingPicked(section) {
  const text = { today: "Choose a job or report on the left to see it here.", jobs: "Choose a job on the left to see its details, photos and reports here.", reports: "Choose a report on the left to read it here." }[section];
  return h("div", { class: "page" }, empty("Nothing selected", text || "", section === "jobs" ? "jobs" : "reports"));
}

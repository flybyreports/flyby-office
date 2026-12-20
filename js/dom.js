// Small helpers for building the page. Everything typed by people is put on the page as text, never as HTML.

export function h(tag, attrs, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") e.className = v;
    else if (k === "text") e.textContent = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? "" : v);
  }
  add(e, ...children);
  return e;
}
export function add(parent, ...children) {
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false || c === "") continue;
    parent.appendChild(typeof c === "string" || typeof c === "number" ? document.createTextNode(String(c)) : c);
  }
  return parent;
}

// Icons are decoration: the words next to them always carry the meaning.
const PATHS = {
  today: "M7 3v3M17 3v3M4 9h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM8 13h3v3H8z",
  jobs: "M4 8h16v11H4zM9 8V5h6v3M4 13h16",
  reports: "M7 3h7l5 5v13H7zM14 3v5h5M10 13h6M10 17h6",
  team: "M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM3 20c0-3.3 2.7-5.5 6-5.5s6 2.2 6 5.5M16 5.2a3 3 0 0 1 0 5.6M17.5 14.8c2 .7 3.5 2.5 3.5 5.2",
  check: "M5 12.5l4.5 4.5L19 7.5",
  draft: "M4 20h4L19 9l-4-4L4 16zM13 7l4 4",
  download: "M12 4v11M7 11l5 5 5-5M5 20h14",
  close: "M6 6l12 12M18 6L6 18",
  back: "M15 5l-7 7 7 7",
  next: "M9 5l7 7-7 7",
  link: "M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1",
  copy: "M9 9h10v11H9zM5 15V4h10",
  photo: "M4 6h16v13H4zM4 16l4.5-4.5 3.5 3.5 2.5-2.5L20 17M15.5 10.5a1 1 0 1 0 0-2 1 1 0 0 0 0 2z",
  search: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM16 16l4.5 4.5",
  pdf: "M7 3h7l5 5v13H7zM14 3v5h5",
  person: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4.5 20.5c0-4 3.4-6 7.5-6s7.5 2 7.5 6",
  signed: "M4 17c2-3 3.5-8 5.5-8 2.5 0-1.5 8 1 8 1.5 0 2-3 3.5-3 1 0 1 2 2.5 2H20M4 21h16",
  lock: "M7 11V8a5 5 0 0 1 10 0v3M5 11h14v10H5z",
  clock: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2",
  up: "M12 19V5M6 11l6-6 6 6",
  down: "M12 5v14M6 13l6 6 6-6",
  bin: "M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13M10 11v6M14 11v6",
  plus: "M12 5v14M5 12h14",
  minus: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM8 12h8",
  sparkle: "M11 4l1.7 4.8L17.5 10.5l-4.8 1.7L11 17l-1.7-4.8L4.5 10.5l4.8-1.7zM18.5 14.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z",
  warn: "M12 4l9 16H3zM12 10v4M12 17.2v.3",
  offline: "M4 4l16 16M7 18a4 4 0 0 1-.8-7.9A6 6 0 0 1 8.6 7M12 6a6 6 0 0 1 6 5 3.5 3.5 0 0 1 2.2 5.8",
  text: "M5 7h14M5 12h14M5 17h9",
  list: "M9 7h10M9 12h10M9 17h10M5 7h.01M5 12h.01M5 17h.01",
  heading: "M6 5v14M18 5v14M6 12h12",
  eye: "M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  send: "M4 4.5l16.5 7.5L4 19.500l2.500-7.500zM6.5 12h7",
  mail: "M4 6h16v12H4zM4 7.500l8 6 8-6",
  print: "M7 9V4h10v5M7 17H5V9h14v8h-2M7 14h10v6H7z",
  visits: "M12 21s-6.500-5.600-6.500-10.500a6.500 6.500 0 0 1 13 0C18.500 15.400 12 21 12 21zM12 13a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5z",
  todo: "M10 6h10M10 12h10M10 18h10M4 6l1.200 1.200L7.500 5M4 12l1.200 1.200L7.500 11M4 18l1.200 1.200L7.500 17",
};
export function icon(name, cls = "") {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  svg.setAttribute("class", "icon " + cls);
  const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
  p.setAttribute("d", PATHS[name] || "");
  svg.appendChild(p);
  return svg;
}

// ---- Dates, said the way people say them ----
const startOfDay = (ms) => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); };
const DAY = 86_400_000;
export const time = (ms) => new Date(ms).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
export const date = (ms) => new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
export function dayName(ms) {
  const days = Math.round((startOfDay(Date.now()) - startOfDay(ms)) / DAY);
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days > 1 && days < 7) return new Date(ms).toLocaleDateString("en-US", { weekday: "long" });
  return date(ms);
}
export const when = (ms) => (ms ? `${dayName(ms)}, ${time(ms)}` : "");
export const fullWhen = (ms) => (ms ? `${date(ms)} at ${time(ms)}` : "");
export const count = (n, one, many) => `${n} ${n === 1 ? one : many || one + "s"}`;

// Says something to screen readers without moving focus.
export function announce(text) {
  const live = document.getElementById("live");
  if (!live) return;
  live.textContent = "";
  setTimeout(() => { live.textContent = text; }, 50);
}

export function statusChip(submitted) {
  return h("span", { class: "chip " + (submitted ? "chip-ok" : "chip-draft") }, icon(submitted ? "check" : "draft"), submitted ? "Submitted" : "Draft");
}

// Where a client's approval on the report link stands (see store.js), in the same words everywhere.
export const approvalWords = (a) => (a.state === "waiting" ? "Waiting for the client to approve" : a.state === "earlier" ? "Approved for an earlier version" : `Approved by ${a.name} on ${fullWhen(a.at)}`);
// One line: the state as a chip, then who and when. Read out, it is the sentence above.
export function approvalLine(a, id, more = "") {
  if (a.state === "waiting") return h("p", { class: "status-line approval-line", id }, h("span", { class: "chip chip-draft" }, icon("clock"), "Waiting for the client to approve"), more && ` ${more}`);
  if (a.state === "earlier") return h("p", { class: "status-line approval-line", id }, h("span", { class: "chip chip-draft" }, icon("signed"), "Approved for an earlier version"), ` ${a.name} approved on ${fullWhen(a.at)}. The report has changed since then. Your client still sees the version they approved.`);
  return h("p", { class: "status-line approval-line", id }, h("span", { class: "chip chip-ok" }, icon("check"), "Approved"), h("span", { text: ` by ${a.name} on ${fullWhen(a.at)}` }), more && ` ${more}`);
}
// The quiet line under "Waiting" after the company asked again: who approved the earlier version, and when.
export const earlierWords = (e) => `${e.name} approved an earlier version on ${fullWhen(e.at)}.`;

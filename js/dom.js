// Small helpers for building the page. Everything typed by people is put on the page as text, never as HTML.
import { ICONS } from "./icons.js";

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
// They are Material Symbols Outlined, the same pictures the phone app uses (js/icons.js, made by tools/material_icons.swift).
// The few drawn filled when chosen (the sections) carry both shapes; the style sheet shows the filled one on the chosen section.
export function icon(name, cls = "") {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  svg.setAttribute("class", "icon " + cls);
  const [, outline = "", filled] = ICONS[name] || [];
  for (const [d, kind] of [[outline, "icon-out"], [filled, "icon-fill"]]) {
    if (!d) continue;
    const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
    p.setAttribute("d", d);
    if (filled) p.setAttribute("class", kind);
    svg.appendChild(p);
  }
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
  if (a.state === "waiting") return h("p", { class: "status-line approval-line", id }, h("span", { class: "chip chip-draft" }, icon("waiting"), "Waiting for the client to approve"), more && ` ${more}`);
  if (a.state === "earlier") return h("p", { class: "status-line approval-line", id }, h("span", { class: "chip chip-draft" }, icon("signed"), "Approved for an earlier version"), ` ${a.name} approved on ${fullWhen(a.at)}. The report has changed since then. Your client still sees the version they approved.`);
  return h("p", { class: "status-line approval-line", id }, h("span", { class: "chip chip-ok" }, icon("check"), "Approved"), h("span", { text: ` by ${a.name} on ${fullWhen(a.at)}` }), more && ` ${more}`);
}
// The quiet line under "Waiting" after the company asked again: who approved the earlier version, and when.
export const earlierWords = (e) => `${e.name} approved an earlier version on ${fullWhen(e.at)}.`;

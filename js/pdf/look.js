// How a report looks when printed: the three styles, the cover page choices and the company's report color.
// The same rules as the phone apps (ReportLook.swift in the iPhone app), so the PDF made here matches theirs.

// Keys match the phones, so a report's look travels between the office and the phones.
export const STYLES = [
  { key: "classic", label: "Classic band", note: "Color header, photos two across" },
  { key: "sheet", label: "Field sheet", note: "Compact, photos three across" },
  { key: "photo", label: "Photo-led", note: "Numbered sections, each beside its photos" },
];
export const isStyle = (s) => STYLES.some((x) => x.key === s);

// What a report's cover page shows. Saved on the report as a small piece of JSON (same keys as the phones).
// `noPhoto` is true when someone chose "No cover photo" in the app (see the cover photo rule in layout.js).
// `more` holds whatever else the JSON carries (settings a newer app added), so saving from here loses nothing.
const COVER_KEYS = ["on", "square", "logo", "company", "title", "address", "date"];
export function coverOptions(json, on = false) {
  const c = { on, layout: "medium", square: false, logo: true, company: true, title: true, address: true, date: true, noPhoto: false, more: {} };
  let d = null;
  try { d = typeof json === "string" ? JSON.parse(json) : null; } catch { d = null; }
  if (!d || typeof d !== "object" || Array.isArray(d)) return c;
  for (const k of COVER_KEYS) if (typeof d[k] === "boolean") c[k] = d[k];
  if (["small", "medium", "large"].includes(d.layout)) c.layout = d.layout;
  c.noPhoto = d.noPhoto === true;
  for (const k of Object.keys(d)) if (!COVER_KEYS.includes(k) && k !== "layout" && k !== "noPhoto") c.more[k] = d[k];
  return c;
}
// Written with the keys in alphabetical order, as the phones write it. `noPhoto` is written only when it is true.
export function coverJson(c) {
  const all = { ...(c.more || {}), address: c.address, company: c.company, date: c.date, layout: c.layout, logo: c.logo, on: c.on, square: c.square, title: c.title, ...(c.noPhoto === true ? { noPhoto: true } : {}) };
  return JSON.stringify(Object.fromEntries(Object.keys(all).sort().map((k) => [k, all[k]])));
}

// The style a report prints in: its own if it was given one, otherwise the company's usual.
export const styleFor = (report, look) => (isStyle(report.style) ? report.style : isStyle(look && look.style) ? look.style : "classic");
// The cover a report prints with: its own choices if it has any, otherwise the company's usual (on or off).
export const coverFor = (report, look) => (typeof report.cover === "string" && report.cover ? coverOptions(report.cover) : coverOptions(null, !!(look && look.cover === true)));

// The company name printed on a report: the one a team admin set with the company's report look (`company` in
// report-look.json), otherwise the company's own name. The same rule as the phones, so everyone prints the same name.
export const companyName = (look, teamName) => (look && typeof look.company === "string" && look.company.trim()) || String(teamName || "").trim();

// ---- The company's report color. Colors here are [red, green, blue], each from 0 to 1. ----
// Whatever is chosen, the report stays readable: words on the color turn black when the color is light, and
// colored words on white are darkened until they pass the text contrast standard (4.5 to 1).
export const STANDARD = "2B2B2B";      // neutral charcoal until an admin chooses, as on the phones (ReportColour.standard)
export function parse(hex) {
  const h = String(hex ?? "").replace(/[#\s]/g, "");
  if (!/^[0-9a-fA-F]{6}$/.test(h)) return null;
  const v = parseInt(h, 16);
  return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
}
export const hex = (c) => "#" + c.map((x) => Math.round(Math.min(Math.max(x, 0), 1) * 255).toString(16).padStart(2, "0")).join("").toUpperCase();
export function luminance(c) {
  const lin = (x) => (x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4));
  return 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
}
export function contrast(a, b) {
  const la = luminance(a), lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
const WHITE = [1, 1, 1], BLACK = [0, 0, 0];
// The color for words printed on white: the chosen color itself, or a darker shade of it when it is too pale to read.
export function ink(c) {
  let out = c, k = 1;
  while (contrast(out, WHITE) < 4.5 && k > 0.05) { k -= 0.05; out = [c[0] * k, c[1] * k, c[2] * k]; }
  return out;
}
// The color for words printed on the chosen color: white, or black when the color is light.
export const textOn = (c) => (contrast(WHITE, c) >= contrast(BLACK, c) ? WHITE : BLACK);
// A very pale wash of the color, for the strip of job details under the header.
export const tint = (c) => c.map((x) => 1 - (1 - x) * 0.08);

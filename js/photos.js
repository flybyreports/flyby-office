// Photos and other files. They are fetched from the service with the sign-in token and shown from memory.
// Photos are always shown whole: previews fit inside their frame and are never cropped.

import { api, sentence } from "./api.js";
import { store, photosOf, job } from "./store.js";
import { h, add, icon, fullWhen, announce } from "./dom.js";

const urls = new Map();      // file name -> address of the copy held in memory
const waiting = new Map();   // file name -> promise for it
let running = 0;
const queue = [];

function slot() {
  if (running < 4) { running++; return Promise.resolve(); }
  return new Promise((go) => queue.push(go));
}
function done() {
  const next = queue.shift();
  if (next) next(); else running--;
}

export function fileUrl(name) {
  if (urls.has(name)) return Promise.resolve(urls.get(name));
  if (waiting.has(name)) return waiting.get(name);
  const teamId = store.teamId;
  const p = (async () => {
    await slot();
    try {
      const blob = await api.file(teamId, name);
      const url = URL.createObjectURL(blob);
      if (teamId === store.teamId) urls.set(name, url);
      return url;
    } finally { done(); waiting.delete(name); }
  })();
  waiting.set(name, p);
  return p;
}

// Called on sign-out and when the company changes: nothing from the last company stays in memory.
export function forgetFiles() {
  for (const u of urls.values()) URL.revokeObjectURL(u);
  urls.clear(); waiting.clear();
}

export const stillName = (p) => p.data.annotatedFileName || p.data.fileName || "";
export const photoAlt = (p) => [p.data.videoFileName ? "Video" : "Photo", p.data.caption, p.data.area].filter(Boolean).join(": ").replace(/^(Photo|Video)$/, "$1 with no caption");

const seen = "IntersectionObserver" in window ? new IntersectionObserver((entries) => {
  for (const e of entries) if (e.isIntersecting) { seen.unobserve(e.target); e.target.dispatchEvent(new CustomEvent("load-now")); }
}, { rootMargin: "400px" }) : null;

// A frame holding one whole photo. It loads when it comes near the screen.
export function photoFrame(p, cls = "", now = false) {
  const frame = h("span", { class: "frame " + cls });
  const name = stillName(p);
  const show = (url) => { frame.textContent = ""; add(frame, h("img", { src: url, alt: photoAlt(p) })); };
  const fail = (e) => {
    frame.textContent = "";
    frame.classList.add("frame-empty");
    add(frame, icon("photo"), h("span", { text: e && e.kind === "offline" ? "Can't load this photo right now" : "This photo hasn't finished uploading from the phone yet" }));
  };
  if (!name) { fail(); return frame; }
  if (urls.has(name)) { show(urls.get(name)); return frame; }
  add(frame, h("span", { class: "frame-wait", text: "Loading photo…" }));
  const load = () => fileUrl(name).then(show, fail);
  if (seen && !now) { frame.addEventListener("load-now", load, { once: true }); seen.observe(frame); } else load();
  return frame;
}

export async function download(name, button) {
  const label = button ? button.lastChild.textContent : "";
  if (button) { button.disabled = true; button.lastChild.textContent = "Getting the file…"; }
  try {
    const blob = await api.file(store.teamId, name);
    const url = URL.createObjectURL(blob);
    const a = h("a", { href: url, download: name });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    announce("The file was saved to your downloads.");
  } catch (e) {
    announce(e.message);
    notice(e.kind === "missing" ? "That file isn't on the service yet. It may still be uploading from the phone." : e.message || sentence("server"));
  } finally {
    if (button) { button.disabled = false; button.lastChild.textContent = label; }
  }
}

// A short message at the bottom of the screen that goes away by itself.
export function notice(text) {
  document.querySelector(".toast")?.remove();
  const t = h("div", { class: "toast", role: "alert", text });
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 6000);
}

// ---- One photo, large, with its details ----
export function openPhoto(photoId, list) {
  const photos = list && list.length ? list : [];
  let at = Math.max(0, photos.findIndex((p) => p.id === photoId));
  if (!photos.length) return;
  const opener = document.activeElement;
  const dialog = h("dialog", { class: "viewer", "aria-label": "Photo" });
  const stage = h("div", { class: "viewer-stage" });
  const side = h("div", { class: "viewer-side" });
  const close = () => { dialog.close(); };
  const go = (step) => { at = (at + step + photos.length) % photos.length; draw(); };

  function draw() {
    const p = photos[at], d = p.data;
    stage.textContent = ""; side.textContent = "";
    add(stage, photoFrame(p, "frame-large", true));
    if (photos.length > 1) {
      add(stage,
        h("button", { class: "viewer-nav viewer-prev", type: "button", "aria-label": "Previous photo", onclick: () => go(-1) }, icon("back")),
        h("button", { class: "viewer-nav viewer-next", type: "button", "aria-label": "Next photo", onclick: () => go(1) }, icon("next")));
    }
    const j = job(d.jobID);
    const facts = h("dl", { class: "facts" });
    const fact = (k, v) => v && add(facts, h("div", {}, h("dt", { text: k }), h("dd", { text: v })));
    fact("Taken", fullWhen(Number(d.takenAt)));
    fact("Place", d.area);
    if (typeof d.latitude === "number" && typeof d.longitude === "number") fact("Location", `${d.latitude.toFixed(5)}, ${d.longitude.toFixed(5)}`);
    fact("Job", j ? j.data.name : "");
    fact("Tags", (d.tags || []).join(", "));
    fact("Said on site", d.spokenText);
    add(side,
      h("div", { class: "viewer-top" },
        h("p", { class: "overline", text: photos.length > 1 ? `${d.videoFileName ? "Video" : "Photo"} ${at + 1} of ${photos.length}` : d.videoFileName ? "Video" : "Photo" }),
        h("button", { class: "btn btn-text", type: "button", onclick: close }, icon("close"), "Close")),
      h("h2", { class: d.caption ? "" : "muted", text: d.caption || "No caption" }),
      facts,
      h("div", { class: "actions" },
        d.fileName && h("button", { class: "btn btn-filled", type: "button", onclick: (ev) => download(d.fileName, ev.currentTarget) }, icon("download"), "Download"),
        d.annotatedFileName && h("button", { class: "btn btn-outline", type: "button", onclick: (ev) => download(d.annotatedFileName, ev.currentTarget) }, icon("download"), "Download marked-up copy"),
        d.videoFileName && h("button", { class: "btn btn-outline", type: "button", onclick: (ev) => download(d.videoFileName, ev.currentTarget) }, icon("download"), "Download video")),
      d.annotatedFileName && h("p", { class: "muted small", text: "Showing the marked-up copy. Download saves the original photo." }));
  }

  dialog.addEventListener("keydown", (ev) => {
    if (photos.length < 2) return;
    if (ev.key === "ArrowLeft") go(-1);
    if (ev.key === "ArrowRight") go(1);
  });
  dialog.addEventListener("close", () => { dialog.remove(); if (opener && opener.focus && document.contains(opener)) opener.focus(); });
  add(dialog, stage, side);
  document.body.appendChild(dialog);
  draw();
  dialog.showModal();
  side.querySelector(".btn-text")?.focus();
}

export const jobPhotos = (jobId) => photosOf(jobId);

// Editing a draft report, in place. It follows the phone's block editor: each piece in its own box, a plus between
// pieces, a bin beside each. Field names are the ones the phones sync (see SyncEngine.swift in the iPhone app):
//   report: title, status, updatedAt, signoffAt …      block: reportID, order, kind, text, items, aiDrafted, photoID
// A photo's caption inside a report is the photo block's own `text`, as on the phone.
//
// Saving is automatic. Every record is sent with `base`, the change number last seen for it, so the service refuses
// a save when someone else changed the same record meanwhile (it sends back their version). Fields nobody else
// touched are merged quietly; when both people changed the same words, the person here chooses. Nothing typed is
// dropped or overwritten without that choice.

import { api } from "./api.js";
import { store, report, blocksOf, commentsOn, photo, personName, canChange, isLocked, putRecord, dropRecord } from "./store.js";
import { h, add, icon, announce, when } from "./dom.js";
import { photoFrame, openPhoto, photoAlt, notice } from "./photos.js";

const J = (v) => JSON.stringify(v === undefined ? null : v);
const clone = (v) => JSON.parse(JSON.stringify(v));
const WORDS = ["text", "items"];                 // the fields people type
const UNDO_MS = 8000, TYPING_MS = 900, RETRY_MS = 5000;
const NAMES = { title: "Report title", meta: "Details", heading: "Heading", paragraph: "Text", bullets: "Bulleted list", photo: "Photo" };

let ed = null;        // the one report being edited, or null
let redraw = () => {};

export const isOpen = (reportId) => !!ed && ed.id === reportId;
export const openId = () => (ed ? ed.id : "");
export const onScreen = (reportId, within) => isOpen(reportId) && !!ed.root && within.contains(ed.root);
// True while something typed here has not reached the service.
export const unsaved = () => !!ed && (ed.saving || ed.reportDirty || [...ed.items.values()].some((it) => it.dirty));

export function open(reportId, route) {
  if (ed && ed.id !== reportId) drop();
  redraw = route.redraw;
  if (!ed) {
    ed = { id: reportId, team: store.teamId, items: new Map(), reportDirty: false, title: null, saving: false, again: false, timer: 0, state: "idle", message: "", undo: null, frozen: "", adder: "", root: null, closing: false };
    absorb();
  }
  if (ed) ed.closing = false;
  return ed;
}

// Forgets the editor without saving (company switched, signed out, or the report is gone).
export function drop() {
  if (!ed) return;
  clearTimeout(ed.timer);
  if (ed.undo) { clearTimeout(ed.undo.timer); ed.undo.toast.remove(); }
  ed = null;
}

// The person moved to another page. What is not saved yet is saved now; the editor closes once everything is in.
export function leavePage() {
  if (!ed) return;
  if (ed.frozen) return drop();
  commitDelete();
  ed.closing = true;
  ed.root = null;
  if (unsaved()) save(); else drop();
}

// ---------------------------------------------------------------- What is on the service vs. what is here
function newItem(id, data, seq, onServer) {
  return { id, data, baseSeq: seq, baseJson: J(data), dirty: false, gone: false, rev: 0, conflict: null, onServer, el: null, sig: "" };
}
function forget(it) {
  ed.items.delete(it.id);
  if (ed.undo && ed.undo.id === it.id) { clearTimeout(ed.undo.timer); ed.undo.toast.remove(); ed.undo = null; }
}

// Takes in what the last pull brought. Pieces not being changed here simply update; a piece with unsaved changes
// here is merged field by field (see meet).
function absorb() {
  const seen = new Set();
  for (const rec of blocksOf(ed.id)) {
    seen.add(rec.id);
    const it = ed.items.get(rec.id);
    if (!it) { ed.items.set(rec.id, newItem(rec.id, clone(rec.data), rec.seq || 0, true)); continue; }
    it.onServer = true;
    if ((rec.seq || 0) > it.baseSeq) meet(it, rec.data, rec.seq || 0, rec.updatedBy);
  }
  for (const it of [...ed.items.values()]) {
    if (seen.has(it.id) || !it.onServer) continue;      // not on the service yet: it was added here
    it.onServer = false;
    meet(it, null, store.seq, "");                       // someone deleted it
  }
  // The report itself: submitted, signed off or removed while this page was editing it.
  const rep = report(ed.id);
  const why = !rep ? "This report was deleted by someone on your team"
    : rep.data.status === "submitted" ? "This report was submitted from a phone or tablet"
    : rep.data.signoffAt ? "This report was signed off" : !canChange() ? "Your role on this team changed to Viewer" : "";
  if (why && !ed.frozen) {
    clearTimeout(ed.timer);
    if (ed.undo) undoDelete();
    if ([...ed.items.values()].some((it) => it.dirty) && !ed.closing) {
      ed.frozen = `${why} while you were editing, so your last changes could not be saved. They are still on this page: copy anything you need, then choose Done.`;
      announce(ed.frozen);
    } else {
      const was = ed.closing;
      drop();
      if (!was) notice(`${why}, so editing has stopped.`);
    }
  }
}

// Someone else's version of a piece has arrived (`theirs` is null when they deleted it).
function meet(it, theirs, seq, by) {
  const base = JSON.parse(it.baseJson) || {};
  const rebase = () => { it.baseSeq = seq; it.baseJson = J(theirs); };
  if (theirs === null) {
    const typed = it.dirty && !it.gone && WORDS.some((f) => J(it.data[f]) !== J(base[f]));
    if (!typed) return forget(it);
    it.baseSeq = seq;
    it.conflict = { theirs: null, by, fields: [] }; it.rev++;
    return said("Someone else deleted a part while you were editing it. Choose Keep mine or Use theirs.");
  }
  if (it.gone) {
    if (J(theirs) === it.baseJson) { it.baseSeq = seq; return; }
    // Deleted here, changed there: their change wins and the piece comes back, and the page says so.
    if (ed.undo && ed.undo.id === it.id) { clearTimeout(ed.undo.timer); ed.undo.toast.remove(); ed.undo = null; }
    it.gone = false; it.data = clone(theirs); it.dirty = false; it.rev++; rebase();
    return notice("Someone else changed a part you deleted, so it was put back.");
  }
  if (!it.dirty) { it.data = clone(theirs); it.rev++; rebase(); return; }
  // Both changed it. Field by field: a field only one person changed keeps that change.
  const merged = clone(theirs), clash = [];
  for (const f of new Set([...Object.keys(it.data), ...Object.keys(theirs)])) {
    const m = J(it.data[f]), b = J(base[f]), t = J(theirs[f]);
    if (m === b || m === t) continue;
    merged[f] = it.data[f];                    // changed here: what is on this screen stays for now
    if (t !== b && WORDS.includes(f)) clash.push(f);
  }
  const fields = [...new Set([...(it.conflict ? it.conflict.fields : []), ...clash])].filter((f) => J(merged[f]) !== J(theirs[f]));
  it.data = merged; rebase(); it.rev++;
  it.dirty = J(merged) !== J(theirs);
  if (fields.length) {
    const fresh = !it.conflict;
    it.conflict = { theirs: clone(theirs), by, fields };
    if (fresh) said("Someone else changed a part while you were editing it. Choose Keep mine or Use theirs.");
  } else it.conflict = null;
}

function keepMine(it) {
  it.conflict = null; it.dirty = true; it.rev++;
  changed(); paint(); focusField(it);
  announce("Kept your version.");
}
function useTheirs(it) {
  const c = it.conflict;
  if (c.theirs === null) { forget(it); paint(); focusNear(null); announce("Their change was used. The part is deleted."); return idle(); }
  for (const f of c.fields) it.data[f] = clone(c.theirs[f]);
  it.conflict = null; it.dirty = J(it.data) !== it.baseJson; it.rev++;
  changed(); paint(); focusField(it);
  announce("Their version was used.");
}

// ---------------------------------------------------------------- Order
const sorted = () => [...ed.items.values()].filter((it) => !it.gone).sort((a, b) => (Number(a.data.order) || 0) - (Number(b.data.order) || 0) || (a.id < b.id ? -1 : 1));
function parts() {
  const all = sorted();
  const title = all.find((it) => it.data.kind === "title") || null, meta = all.find((it) => it.data.kind === "meta") || null;
  return { title, meta, body: all.filter((it) => it !== title && it !== meta), all };
}
function setOrder(it, n) { if (it.data.order !== n) { it.data.order = n; it.dirty = true; it.rev++; } }

function move(it, by) {
  const { body } = parts();
  const i = body.indexOf(it), j = i + by;
  if (i < 0 || j < 0 || j >= body.length) return;
  const a = Number(it.data.order) || 0, b = Number(body[j].data.order) || 0;
  if (a !== b) { setOrder(it, b); setOrder(body[j], a); }
  else { [body[i], body[j]] = [body[j], body[i]]; const { all } = parts(); const head = all.filter((x) => !body.includes(x)); [...head, ...body].forEach((x, n) => setOrder(x, n)); }
  changed(); paint();
  const want = document.getElementById(`e-${it.id}-${by < 0 ? "up" : "down"}`);
  (want && !want.disabled ? want : document.getElementById(`e-${it.id}-${by < 0 ? "down" : "up"}`))?.focus();
  announce(`Moved ${by < 0 ? "up" : "down"}. Now ${j + 1} of ${body.length}.`);
}

function insertAfter(after, kind) {
  const { all } = parts();
  const at = all.indexOf(after);
  const id = crypto.randomUUID().toUpperCase();
  const it = newItem(id, { reportID: ed.id, order: (Number(after.data.order) || 0) + 1, kind, text: "", items: kind === "bullets" ? [""] : [], aiDrafted: false, photoID: null }, 0, false);
  it.baseJson = "null"; it.dirty = true;
  ed.items.set(id, it);
  let last = it.data.order;                    // everything after makes room, as on the phone
  for (const next of all.slice(at + 1)) { if ((Number(next.data.order) || 0) <= last) setOrder(next, last + 1); last = Number(next.data.order) || 0; }
  ed.adder = "";
  changed(); paint(); focusField(it);
  announce(`${NAMES[kind]} added.`);
}

// ---------------------------------------------------------------- Delete, with Undo for a few seconds
function remove(it) {
  commitDelete();
  const { body } = parts();
  const near = body[body.indexOf(it) + 1] || body[body.indexOf(it) - 1] || null;
  it.gone = true; it.dirty = true; it.rev++;
  const button = h("button", { class: "btn toast-btn", type: "button", id: "e-undo", onclick: undoDelete }, "Undo");
  const toast = h("div", { class: "toast toast-undo", role: "status" }, h("span", { text: "Block deleted" }), button);
  const nearId = near ? near.id : "";
  ed.undo = { id: it.id, toast, timer: setTimeout(() => { const had = document.activeElement === button; commitDelete(); if (had) focusNear(nearId); }, UNDO_MS) };
  document.body.appendChild(toast);
  paint(); status();
  button.focus();
  announce("Block deleted. Undo is available for a few seconds.");
}
function undoDelete() {
  if (!ed || !ed.undo) return;
  const it = ed.items.get(ed.undo.id);
  clearTimeout(ed.undo.timer); ed.undo.toast.remove(); ed.undo = null;
  if (!it) return;
  it.gone = false; it.rev++;
  it.dirty = J(it.data) !== it.baseJson;
  paint(); focusField(it); idle();
  announce("Block put back.");
}
function commitDelete() {
  if (!ed || !ed.undo) return;
  const it = ed.items.get(ed.undo.id);
  clearTimeout(ed.undo.timer); ed.undo.toast.remove(); ed.undo = null;
  if (it && !it.onServer && it.baseSeq === 0) ed.items.delete(it.id);      // added here and never saved: nothing to tell the service
  changed(0);
}

// ---------------------------------------------------------------- Saving
function changed(wait = TYPING_MS) {
  if (!ed || ed.frozen) return;
  ed.reportDirty = true;                        // any edit counts as a change to the report ("last changed"), as on the phone
  ed.state = "saving"; ed.message = "";
  clearTimeout(ed.timer);
  ed.timer = setTimeout(save, wait);
  status();
}
function idle() { if (ed && !unsaved() && ed.state !== "idle") { ed.state = "saved"; status(); } }
const waiting = (it) => it.dirty && !it.conflict && !(it.gone && ed.undo && ed.undo.id === it.id);

export async function save() {
  const e = ed;
  if (!e || e.frozen) return;
  clearTimeout(e.timer);
  if (e.saving) { e.again = true; return; }
  const rep = report(e.id);
  if (!rep) return;
  const out = [...e.items.values()].filter(waiting);
  if (!out.length && !e.reportDirty) { settle(e); return; }
  const sent = new Map(out.map((it) => [it.id, J(it.data)]));
  const records = out.map((it) => ({ kind: "block", id: it.id, data: JSON.parse(sent.get(it.id)), base: it.baseSeq, ...(it.gone ? { deleted: true } : {}) }));
  // Comments on a deleted piece go with it, as on the phone.
  const lostComments = out.filter((it) => it.gone).flatMap((it) => commentsOn(it.id));
  for (const c of lostComments) records.push({ kind: "comment", id: c.id, data: c.data, deleted: true });
  const titleItem = parts().title;
  const repData = { ...rep.data, title: titleItem ? titleItem.data.text : e.title !== null ? e.title : rep.data.title, updatedAt: Date.now() };
  records.push({ kind: "report", id: rep.id, data: repData, base: rep.seq || 0 });
  e.saving = true; e.reportDirty = false; e.state = "saving"; status();
  let got;
  try {
    got = await api.push(e.team, records);
  } catch (err) {
    e.saving = false; e.reportDirty = true;
    if (ed !== e) return;
    const stop = err.kind === "signedout" || err.kind === "forbidden" || err.kind === "refused" || err.kind === "missing";
    e.state = err.kind === "offline" ? "offline" : stop ? "stopped" : "error";
    e.message = err.kind === "offline" ? "You're offline. What you typed is kept on this page and will be saved when the connection returns."
      : err.kind === "signedout" ? "You've been signed out, so this isn't saved. What you typed is still on this page: copy anything you need, then reload the page and sign in again."
      : stop ? `Not saved. ${err.message}` : "Couldn't save just now. What you typed is kept on this page. Trying again…";
    if (!stop) e.timer = setTimeout(save, RETRY_MS);
    said(e.message); status();
    return;
  }
  e.saving = false;
  const seqOf = new Map((got.saved || []).map((s) => [`${s.kind}:${s.id}`, s.seq]));
  const mine = { updatedAt: Date.now(), updatedBy: store.user ? store.user.id : "", deleted: false };
  for (const it of out) {
    const seq = seqOf.get(`block:${it.id}`);
    if (seq === undefined) continue;                                        // refused: handled below
    if (it.gone) { dropRecord("block", it.id); e.items.delete(it.id); for (const c of lostComments) if (c.data.blockID === it.id) dropRecord("comment", c.id); continue; }
    const json = sent.get(it.id);
    it.baseSeq = seq; it.baseJson = json; it.onServer = true;
    it.dirty = J(it.data) !== json;                                         // typed more while this was on its way
    putRecord({ kind: "block", id: it.id, data: JSON.parse(json), seq, ...mine });
  }
  if (seqOf.has(`report:${rep.id}`)) putRecord({ kind: "report", id: rep.id, data: repData, seq: seqOf.get(`report:${rep.id}`), ...mine });
  for (const c of got.conflicts || []) {
    if (c.deleted) dropRecord(c.kind, c.id); else putRecord(c);
    if (c.kind === "report") e.reportDirty = true;                          // the phone touched the report too: send again on top of theirs
    const it = c.kind === "block" ? e.items.get(c.id) : null;
    if (it) { it.onServer = !c.deleted; meet(it, c.deleted ? null : c.data, c.seq, c.updatedBy); }
  }
  if (ed !== e) return;
  absorb();                                                                 // also notices a report that was submitted meanwhile
  if (ed !== e) return redraw();
  settle(e);
  redraw();
}

function settle(e) {
  const more = e.again || e.reportDirty || [...e.items.values()].some(waiting);
  e.again = false;
  if (more && !e.frozen) { e.state = "saving"; clearTimeout(e.timer); e.timer = setTimeout(save, 50); }
  else {
    if (e.state !== "idle" || e.message) e.state = "saved";
    e.message = "";
    if (e.closing && !unsaved()) return drop();
  }
  status();
}

window.addEventListener("online", () => { if (ed && (ed.state === "offline" || ed.state === "error")) { announce("Back online. Saving…"); save(); } });

// ---------------------------------------------------------------- The page
let lastSaid = "";
function said(text) { if (text !== lastSaid) announce(text); lastSaid = text; setTimeout(() => { lastSaid = ""; }, 4000); }

// The strip at the top right of the report while editing: what the save is doing, and Done.
export function bar() {
  ed.statusEl = h("p", { class: "save-status", id: "save-status" });
  ed.reviewEl = h("p", { class: "chip chip-review", id: "review-count", hidden: true });
  status();
  return h("div", { class: "edit-bar" }, ed.reviewEl, ed.statusEl,
    h("button", { class: "btn btn-filled", type: "button", id: "edit-done", onclick: done }, icon("check"), "Done"));
}

function status() {
  if (!ed || !ed.statusEl) return;
  const el = ed.statusEl, conflicts = [...ed.items.values()].filter((it) => it.conflict).length;
  el.textContent = "";
  const s = ed.frozen ? "stopped" : ed.state;
  el.className = "save-status is-" + (s === "saved" && conflicts ? "choice" : s);
  if (ed.frozen) add(el, icon("lock"), h("span", { text: "Editing has stopped" }));
  else if (s === "idle") add(el, icon("check"), h("span", { text: "Changes save automatically" }));
  else if (s === "saving") add(el, h("span", { class: "spinner", "aria-hidden": "true" }), h("span", { text: "Saving…" }));
  else if (s === "saved") add(el, icon(conflicts ? "warn" : "check"), h("span", { text: conflicts ? `Saved, except ${conflicts === 1 ? "1 part that needs" : `${conflicts} parts that need`} your choice below` : "Saved" }));
  else add(el, icon(s === "offline" ? "offline" : "warn"), h("span", { text: ed.message }),
    s === "stopped" && h("button", { class: "btn btn-outline", type: "button", id: "save-retry", onclick: () => { ed.reportDirty = true; save(); } }, "Try again"));
  const left = [...ed.items.values()].filter((it) => !it.gone && it.data.aiDrafted).length;
  if (ed.reviewEl) { ed.reviewEl.hidden = !left; ed.reviewEl.textContent = ""; if (left) add(ed.reviewEl, icon("sparkle"), `${left} drafted section${left === 1 ? "" : "s"} to review`); }
}

async function done() {
  if (!ed) return;
  if (ed.frozen) { drop(); return redraw("edit-report"); }
  commitDelete();
  if ([...ed.items.values()].some((it) => it.conflict)) {
    const first = [...ed.items.values()].find((it) => it.conflict);
    notice("Someone else changed a part while you were editing. Choose Keep mine or Use theirs first.");
    return document.getElementById(`e-${first.id}-mine`)?.focus();
  }
  if (unsaved()) { clearTimeout(ed.timer); await save(); for (let i = 0; i < 40 && ed && (ed.saving || ed.state === "saving"); i++) await new Promise((r) => setTimeout(r, 100)); }
  if (!ed) return redraw("edit-report");
  if (unsaved()) return notice(ed.message || "Your changes aren't saved yet. Stay on this page until it says Saved.");
  drop();
  redraw("edit-report");
  announce("Editing finished. Everything is saved.");
}

// The column of boxes. Built once; after that paint() changes only the boxes whose content changed, so the box
// being typed in is left alone when other pieces arrive from the phones.
export function column() {
  ed.listEl = h("div", { class: "eb-list" });
  ed.noteEl = h("p", { class: "note note-warn", role: "alert", hidden: true });
  ed.root = h("section", { class: "editor", "aria-label": "Report, being edited" },
    h("p", { class: "muted small editor-hint", text: "Type straight into the report. Changes are saved as you go, and your team's phones and tablets get them the next time they sync." }),
    ed.noteEl, ed.listEl);
  for (const it of ed.items.values()) { it.el = null; it.sig = ""; }
  paint();
  return ed.root;
}

// Called when new data arrived while the editor is on screen.
export function refresh() {
  if (!ed) return false;
  absorb();
  if (!ed) return false;
  paint(); status();
  return true;
}
export const currentTitle = () => { const t = ed && parts().title; return t ? t.data.text : ed && ed.title !== null ? ed.title : null; };

function paint() {
  if (!ed || !ed.listEl) return;
  const list = ed.listEl;
  const active = document.activeElement && list.contains(document.activeElement) ? document.activeElement : null;
  const keep = active && active.id ? { id: active.id, a: active.selectionStart, b: active.selectionEnd } : null;
  ed.noteEl.hidden = !ed.frozen; ed.noteEl.textContent = "";
  if (ed.frozen) add(ed.noteEl, icon("lock"), ed.frozen);
  const { title, meta, body } = parts();
  const want = [title, meta, ...body].filter(Boolean);
  want.forEach((it) => {
    const i = body.indexOf(it);
    const p = it.data.kind === "photo" ? photo(it.data.photoID) : null;
    const sig = [it.rev, it.data.kind, i > 0, i >= 0 && i < body.length - 1, it === title, it === meta, ed.adder === it.id, ed.frozen, p ? p.seq : "", it.conflict ? J(it.conflict) : ""].join("|");
    if (!it.el || it.sig !== sig) { const el = block(it, { fixed: it === title || it === meta, up: i > 0, down: i >= 0 && i < body.length - 1, adder: it !== title || !meta }); if (it.el && it.el.parentNode === list) list.replaceChild(el, it.el); it.el = el; it.sig = sig; }
  });
  const els = new Set(want.map((it) => it.el));
  for (const child of [...list.children]) if (!els.has(child)) child.remove();
  want.forEach((it, n) => { if (list.children[n] !== it.el) list.insertBefore(it.el, list.children[n] || null); });
  if (!want.length) add(list, h("p", { class: "muted", text: "This report has no content yet." }));
  for (const it of ed.items.values()) if (!want.includes(it)) it.el = null;
  if (keep && document.activeElement !== active) {
    const again = document.getElementById(keep.id);
    if (again) { again.focus({ preventScroll: true }); if (keep.a !== undefined && keep.a !== null) { try { again.setSelectionRange(keep.a, keep.b); } catch { /* not a text field */ } } }
  }
  fitAll();
}

// Text boxes are as tall as their words.
function fit(t) { t.style.height = "auto"; t.style.height = t.scrollHeight + "px"; }
function fitAll() {
  const go = () => { if (ed && ed.listEl) ed.listEl.querySelectorAll("textarea").forEach(fit); };
  go(); requestAnimationFrame(go);
}
window.addEventListener("resize", fitAll);
if (document.fonts && document.fonts.ready) document.fonts.ready.then(fitAll);

function focusField(it) { const el = document.getElementById(`e-${it.id}-text`) || document.getElementById(`e-${it.id}-i0`); if (el) { el.focus(); try { el.setSelectionRange(el.value.length, el.value.length); } catch { /* fine */ } } }
function focusNear(id) { const it = (id && ed && ed.items.get(id)) || (ed && parts().all[0]); if (it && !it.gone) focusField(it); }

function field(it, id, cls, placeholder, label, get, set) {
  const t = h("textarea", { class: "e-field " + cls, id, rows: "1", placeholder, "aria-label": label, spellcheck: "true", readonly: !!ed.frozen });
  t.value = get() || "";
  t.addEventListener("input", () => {
    set(t.value);
    it.dirty = true;
    if (it.mineEl) showWords(it.mineEl, it.data);
    fit(t); changed();
    if (it.data.kind === "title") { const head = document.getElementById("report-h1"); if (head) head.textContent = t.value || "Untitled report"; }
  });
  return t;
}

function block(it, where) {
  const d = it.data, k = d.kind, off = !!ed.frozen;
  it.mineEl = null;
  const box = h("div", { class: "eb-box eb-" + k });
  if (k === "title") add(box, field(it, `e-${it.id}-text`, "e-title", "Report title", "Report title", () => d.text, (v) => { it.data.text = v; }));
  else if (k === "meta") add(box, field(it, `e-${it.id}-text`, "e-meta", "Details", "Details", () => d.text, (v) => { it.data.text = v; }));
  else if (k === "heading") add(box, h("span", { class: "h-badge", "aria-hidden": "true", text: "H" }), field(it, `e-${it.id}-text`, "e-heading", "Heading", "Heading", () => d.text, (v) => { it.data.text = v; }));
  else if (k === "bullets") add(box, bullets(it));
  else if (k === "photo") add(box, photoPart(it));
  else add(box, field(it, `e-${it.id}-text`, "e-para", "Start typing…", "Text", () => d.text, (v) => { it.data.text = v; }));

  const tool = (what, label, name, action, disabled) => h("button", { class: "icon-btn", type: "button", id: `e-${it.id}-${what}`, "aria-label": label, title: label, disabled: disabled || off, onclick: action }, icon(name));
  const tools = where.fixed ? h("div", { class: "eb-tools eb-tools-none", "aria-hidden": "true" }) : h("div", { class: "eb-tools" },
    tool("up", "Move up", "up", () => move(it, -1), !where.up),
    tool("down", "Move down", "down", () => move(it, 1), !where.down),
    // Photos are not added or removed here yet, so a photo has no bin; it can still be moved and captioned.
    k === "photo" ? h("span", { class: "icon-btn", "aria-hidden": "true" }) : tool("bin", "Delete block", "bin", () => remove(it)));
  const el = h("div", { class: "eb" + (where.adder ? "" : " eb-plain"), role: "group", "aria-label": NAMES[k] || "Text" }, h("div", { class: "eb-row" }, box, tools));

  // Drafted by the app from a recording and not looked at yet: said in words, with an icon, and one button to accept it.
  if (d.aiDrafted && !where.fixed) {
    add(el, h("div", { class: "review-bar" },
      h("p", { class: "review-words" }, icon("sparkle"), h("span", {}, h("strong", { text: "Drafted from a recording" }), " · Not reviewed yet")),
      h("button", { class: "btn btn-review", type: "button", id: `e-${it.id}-ok`, disabled: off, onclick: () => {
        it.data.aiDrafted = false; it.dirty = true; it.rev++;
        changed(0); paint(); focusField(it);
        const left = [...ed.items.values()].filter((x) => !x.gone && x.data.aiDrafted).length;
        notice(left > 0 ? `Marked reviewed · ${left} left` : "All drafted sections reviewed");
      } }, icon("check"), "Looks good")));
  }

  if (it.conflict) add(el, conflictBox(it));

  if (where.adder) {
    const isOpenHere = ed.adder === it.id;
    const choose = (kind, label, name) => h("button", { class: "btn btn-outline adder-choice", type: "button", id: `e-${it.id}-add-${kind}`, onclick: () => insertAfter(it, kind) }, icon(name), label);
    const plus = h("button", { class: "adder-plus", type: "button", id: `e-${it.id}-add`, "aria-label": "Add block here", title: "Add block here", "aria-expanded": String(isOpenHere), disabled: off,
      onclick: () => { ed.adder = isOpenHere ? "" : it.id; paint(); document.getElementById(isOpenHere ? `e-${it.id}-add` : `e-${it.id}-add-paragraph`)?.focus(); } }, h("span", { class: "plus-dot" }, icon(isOpenHere ? "close" : "plus")));
    const adder = h("div", { class: "adder" + (isOpenHere ? " is-open" : "") }, h("span", { class: "adder-line" }), plus, h("span", { class: "adder-line" }));
    add(el, adder);
    if (isOpenHere) {
      add(el, h("div", { class: "adder-menu", role: "group", "aria-label": "Add here", onkeydown: (ev) => { if (ev.key === "Escape") { ev.stopPropagation(); ed.adder = ""; paint(); document.getElementById(`e-${it.id}-add`)?.focus(); } } },
        choose("paragraph", "Text", "text"), choose("bullets", "Bulleted list", "list"), choose("heading", "Heading", "heading")));
    }
  }
  return el;
}

function bullets(it) {
  const wrap = h("div", { class: "e-bullets" });
  const items = Array.isArray(it.data.items) ? it.data.items : (it.data.items = []);
  const redo = (focusIndex) => { it.dirty = true; it.rev++; changed(); paint(); const el = document.getElementById(`e-${it.id}-i${focusIndex}`) || document.getElementById(`e-${it.id}-additem`); if (el) { el.focus(); try { el.setSelectionRange(el.value.length, el.value.length); } catch { /* a button */ } } };
  const ul = h("ul", { class: "e-items" });
  items.forEach((text, n) => {
    const t = field(it, `e-${it.id}-i${n}`, "e-item", "Observation", `Item ${n + 1}`, () => items[n], (v) => { items[n] = v; });
    t.addEventListener("keydown", (ev) => {
      if (ed.frozen) return;
      if (ev.key === "Enter" && !ev.shiftKey && !ev.isComposing) { ev.preventDefault(); items.splice(n + 1, 0, ""); redo(n + 1); }
      else if (ev.key === "Backspace" && t.value === "" && items.length > 1) { ev.preventDefault(); items.splice(n, 1); redo(Math.max(0, n - 1)); }
    });
    add(ul, h("li", {}, h("span", { class: "dot", "aria-hidden": "true" }), t,
      items.length > 1 && h("button", { class: "icon-btn", type: "button", id: `e-${it.id}-rm${n}`, "aria-label": `Remove item ${n + 1}`, title: "Remove item", disabled: !!ed.frozen,
        onclick: () => { items.splice(n, 1); redo(Math.min(n, items.length - 1)); announce("Item removed."); } }, icon("minus"))));
  });
  return add(wrap, ul, h("button", { class: "btn btn-text add-item", type: "button", id: `e-${it.id}-additem`, disabled: !!ed.frozen, onclick: () => { items.push(""); redo(items.length - 1); } }, icon("plus"), "Add item"));
}

function photoPart(it) {
  const p = photo(it.data.photoID);
  if (!p) return h("p", { class: "muted photo-gone" }, icon("photo"), "This photo was deleted");
  const inReport = parts().body.filter((x) => x.data.kind === "photo").map((x) => photo(x.data.photoID)).filter(Boolean);
  return h("div", { class: "e-photo" },
    h("button", { class: "photo-open", type: "button", id: `e-${it.id}-photo`, "aria-label": `Open ${photoAlt(p)}`, onclick: () => openPhoto(p.id, inReport) }, photoFrame(p, "frame-report")),
    field(it, `e-${it.id}-text`, "e-caption", "Add a caption", "Caption for this photo", () => it.data.text, (v) => { it.data.text = v; }),
    h("p", { class: "item-meta", text: [when(Number(p.data.takenAt) || p.updatedAt || 0), p.data.area].filter(Boolean).join(" · ") }));
}

function showWords(el, data) {
  el.textContent = "";
  if (!data) return add(el, h("p", { class: "muted", text: "This part was deleted." }));
  if (data.kind === "bullets") return add(el, h("ul", {}, (data.items || []).map((i) => h("li", { text: i }))));
  return add(el, h("p", { class: data.text ? "" : "muted", text: data.text || "(empty)" }));
}

function conflictBox(it) {
  const c = it.conflict, who = personName(c.by);
  const mine = h("div", { class: "conflict-words" }), theirs = h("div", { class: "conflict-words" });
  it.mineEl = mine;
  showWords(mine, it.data); showWords(theirs, c.theirs);
  return h("div", { class: "conflict", role: "group", "aria-label": "Two versions of this part" },
    h("p", { class: "conflict-title" }, icon("warn"), h("strong", { text: c.theirs ? "Someone else changed this part while you were editing" : "Someone else deleted this part while you were editing" })),
    h("p", { class: "small", text: "Nothing has been lost. Both versions are below. Choose which one to keep." }),
    h("div", { class: "conflict-cols" },
      h("div", { class: "conflict-col" }, h("p", { class: "conflict-who", text: "Yours" }), mine),
      h("div", { class: "conflict-col" }, h("p", { class: "conflict-who", text: who ? `Theirs (${who})` : "Theirs" }), theirs)),
    h("div", { class: "actions" },
      h("button", { class: "btn btn-filled", type: "button", id: `e-${it.id}-mine`, onclick: () => keepMine(it) }, "Keep mine"),
      h("button", { class: "btn btn-outline", type: "button", id: `e-${it.id}-theirs`, onclick: () => useTheirs(it) }, "Use theirs")));
}

// Makes a report's PDF in the browser: the same PDF the phones make (see layout.js), with real, selectable text
// in Roboto and the photos embedded as JPEG at about the size the phone uses.
// The PDF library and the font files are this site's own copies (vendor/); they are fetched only when needed.

import { api } from "../api.js";
import { photoLedHeader } from "../config.js";
import { store, team, report, job, photo, blocksOf, photosOf, signoffIsOld } from "../store.js";
import { layout, PAGE, ASCENT } from "./layout.js";
import { styleFor, coverFor, companyName } from "./look.js";

const FONT_FILES = { regular: "Roboto-Regular.ttf", semibold: "Roboto-Medium.ttf", bold: "Roboto-Bold.ttf" };
export const FONT_FAMILY = "Flyby Report";
const FONT_WEIGHTS = { regular: 400, semibold: 500, bold: 700 };

let libPromise = null;
// The library, the font files, and the same fonts made available for drawing the preview.
function lib() {
  if (libPromise) return libPromise;
  libPromise = (async () => {
    const pdf = await import("../../vendor/pdf-lib.esm.min.js");
    await import("../../vendor/fontkit.umd.min.js");            // an older-style script: it leaves itself at globalThis.fontkit
    const fonts = {};
    await Promise.all(Object.entries(FONT_FILES).map(async ([weight, file]) => {
      const got = await fetch(new URL("../../vendor/fonts/" + file, import.meta.url));
      if (!got.ok) throw new Error("font");
      fonts[weight] = await got.arrayBuffer();
      const face = new FontFace(FONT_FAMILY, fonts[weight].slice(0), { weight: String(FONT_WEIGHTS[weight]) });
      document.fonts.add(await face.load());
    }));
    return { pdf, fontkit: globalThis.fontkit, fonts };
  })();
  libPromise.catch(() => { libPromise = null; });
  return libPromise;
}

// ---- The company's usual look and logo: small files kept with the company's files, the same ones the phones use ----
// The look also carries the company name printed on reports, which an admin can change on a phone at any time, so a
// copy older than a minute is read again.
const looks = new Map();     // team id -> { look, logo, at }
export async function companyLook(fresh = false) {
  const teamId = store.teamId, had = looks.get(teamId);
  if (!fresh && had && Date.now() - had.at < 60_000) return had;
  const quiet = (p) => p.catch((e) => { if (e.kind === "missing") return null; throw e; });
  const [lookFile, logoFile] = await Promise.all([quiet(api.file(teamId, "report-look.json")), quiet(api.file(teamId, "company-logo.png"))]);
  let look = {};
  try { look = lookFile && lookFile.size < 16384 ? JSON.parse(await lookFile.text()) || {} : {}; } catch { look = {}; }
  // A logo that was taken off is stored as a tiny marker, not a picture.
  let logo = null;
  if (logoFile && logoFile.size > 64) {
    const head = new Uint8Array(await logoFile.slice(0, 8).arrayBuffer());
    if (head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47) logo = logoFile;
  }
  const out = { look: typeof look === "object" && !Array.isArray(look) ? look : {}, logo, at: Date.now() };
  looks.set(teamId, out);
  return out;
}

// ---- Words the phone writes the same way ----
const plainSpaces = (s) => s.replace(/[\u00A0\u202F]/g, " ");
const dateShort = (ms) => plainSpaces(new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }));
const dateLong = (ms) => plainSpaces(new Date(ms).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" }));
const clock = (ms) => plainSpaces(new Date(ms).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }));
const coordinateText = (lat, lon) => `${Math.abs(lat).toFixed(5)}° ${lat >= 0 ? "N" : "S"}, ${Math.abs(lon).toFixed(5)}° ${lon >= 0 ? "E" : "W"}`;
const facing = (heading) => "Facing " + ["N", "NE", "E", "SE", "S", "SW", "W", "NW"][Math.floor((((heading % 360) + 360) % 360 + 22.5) / 45) % 8];
const num = (v) => (typeof v === "number" && isFinite(v) ? v : null);
function meters(lat1, lon1, lat2, lon2) {
  const rad = Math.PI / 180, a = Math.sin((lat2 - lat1) * rad / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin((lon2 - lon1) * rad / 2) ** 2;
  return 6371000 * 2 * Math.asin(Math.sqrt(a));
}
// "Rear slope · Nov 15, 2026 at 9:41 AM · On site ✓ · 37.80440° N, 122.27120° W": the line under a photo.
function stampText(p, j) {
  const d = p.data, parts = [];
  const lat = num(d.latitude), lon = num(d.longitude), jlat = j ? num(j.data.latitude) : null, jlon = j ? num(j.data.longitude) : null;
  if (d.area) parts.push(d.area); else if (num(d.heading) !== null) parts.push(facing(d.heading));
  const taken = Number(d.takenAt) || p.updatedAt || 0;
  if (taken) parts.push(`${dateShort(taken)} at ${clock(taken)}`);
  if (lat === null || lon === null) parts.push("Location not recorded");
  else if (jlat !== null && jlon !== null && meters(lat, lon, jlat, jlon) < 200) parts.push("On site ✓");
  let s = parts.join(" · ");
  if (d.videoFileName) s = "Video still · " + s;
  if (lat !== null && lon !== null) s += " · " + coordinateText(lat, lon);
  return s;
}
const displayName = (p) => p.data.annotatedFileName || p.data.fileName || "";

// ---- Pictures ----
// key -> { bitmap, w, h, blob }. Kept while the preview is open, so changing the style does not fetch them again.
export function newAssets() { return { map: new Map(), jpegs: new Map() }; }
async function loadPicture(assets, key, getBlob) {
  if (assets.map.has(key)) return assets.map.get(key);
  let out = null;
  try {
    const blob = await getBlob();
    const bitmap = await createImageBitmap(blob);
    out = { bitmap, w: bitmap.width, h: bitmap.height, blob };
  } catch (e) {
    if (e && (e.kind === "signedout" || e.kind === "offline")) throw e;
    out = null;                                  // not uploaded from the phone yet, or not a picture: left out, as on the phone
  }
  assets.map.set(key, out);
  return out;
}
async function inTurns(list, work, at = 4) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(at, list.length) }, async () => { while (i < list.length) await work(list[i++]); }));
}
// The photo made smaller (never larger) and saved as JPEG, as the phone does before it goes in the PDF.
async function jpeg(assets, key, pixels, quality) {
  const id = `${key}|${pixels}|${quality}`;
  if (assets.jpegs.has(id)) return assets.jpegs.get(id);
  const a = assets.map.get(key);
  const scale = Math.min(1, pixels / Math.max(a.w, a.h));
  const w = Math.max(1, Math.round(a.w * scale)), h = Math.max(1, Math.round(a.h * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, w, h);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(a.bitmap, 0, 0, w, h);
  const blob = await new Promise((done) => canvas.toBlob(done, "image/jpeg", quality));
  const bytes = new Uint8Array(await blob.arrayBuffer());
  assets.jpegs.set(id, bytes);
  return bytes;
}

// ---- What goes in the report ----
// `choice` may carry a style or cover the person is trying in the preview before it is saved.
export async function model(reportId, assets, choice = {}) {
  const r = report(reportId);
  if (!r) throw new Error("gone");
  const d = r.data, j = job(d.jobID), teamId = store.teamId;
  const { look, logo } = await companyLook();
  const own = { style: choice.style !== undefined ? choice.style : d.style, cover: choice.cover !== undefined ? choice.cover : d.cover };
  const blocks = blocksOf(reportId).map((b) => ({ kind: b.data.kind, text: b.data.text || "", items: Array.isArray(b.data.items) ? b.data.items : [], rec: b.data.kind === "photo" ? photo(b.data.photoID) : null }));
  const cover = coverFor(own, look);
  const coverRec = cover.on && d.coverPhotoID ? photosOf(d.jobID).find((p) => p.id === d.coverPhotoID) || null : null;

  const wanted = new Map();
  for (const b of blocks) if (b.rec && displayName(b.rec)) wanted.set(displayName(b.rec), b.rec);
  if (coverRec && displayName(coverRec)) wanted.set(displayName(coverRec), coverRec);
  await inTurns([...wanted.keys()], (name) => loadPicture(assets, name, () => api.file(teamId, name)));
  if (logo) await loadPicture(assets, "company-logo.png", async () => logo);
  let sig = null;
  if (d.signoffAt && typeof d.signoffSignature === "string" && /^[A-Za-z0-9+/=]+$/.test(d.signoffSignature)) {
    sig = await loadPicture(assets, "signature:" + reportId, async () => new Blob([Uint8Array.from(atob(d.signoffSignature), (c) => c.charCodeAt(0))], { type: "image/png" }));
  }

  const info = (p) => {
    const name = displayName(p), a = name ? assets.map.get(name) : null;
    return { id: p.id, key: a ? name : null, w: a ? a.w : 0, h: a ? a.h : 0, tags: Array.isArray(p.data.tags) ? p.data.tags : [], area: p.data.area || "", stamp: stampText(p, j) };
  };
  const missing = blocks.filter((b) => b.kind === "photo" && !(b.rec && assets.map.get(displayName(b.rec)))).length;
  // "Prepared by": the name on the report's details line when it has one; otherwise the person making this PDF (the phone's rule).
  const metaText = (blocks.find((b) => b.kind === "meta") || { text: "" }).text;
  const named = /Prepared by ([^·\n]+)/.exec(metaText);
  // The company name on the report: the one set with the company's look, otherwise the company's own name (see look.js).
  const teamName = (team() && team().name) || "", company = companyName(look, teamName);
  let preparedBy = choice.preparedBy !== undefined ? choice.preparedBy : named ? named[1].trim() : (store.user && store.user.name) || "";
  for (const c of [company, teamName]) if (c && preparedBy.endsWith(", " + c)) preparedBy = preparedBy.slice(0, -c.length - 2);
  const created = Number(d.createdAt) || r.updatedAt || Date.now();
  const logoPic = logo ? assets.map.get("company-logo.png") : null;
  let signoff = null;
  if (d.signoffAt && d.signoffName) {
    let how = (d.signoffMethod === "signature" ? "Signed on the phone or tablet" : "Approved by reply to the report, recorded by the preparer") + ".";
    if (num(d.signoffLatitude) !== null && num(d.signoffLongitude) !== null) how += ` Location: ${coordinateText(d.signoffLatitude, d.signoffLongitude)}.`;
    signoff = { name: d.signoffName, who: d.signoffRole ? `${d.signoffName} (${d.signoffRole})` : d.signoffName,
      when: `${dateLong(Number(d.signoffAt))} at ${clock(Number(d.signoffAt))}`, how, sig: sig ? { key: "signature:" + reportId, w: sig.w, h: sig.h } : null };
    // Approved by the client on the report link: one plain line (see layout.js). `old`: the report has changed since.
    if (d.signoffMethod === "link") signoff = { ...signoff, link: true, old: signoffIsOld(r), how: "", sig: null };
  }
  const m = {
    reportTitle: d.title || "", reportType: d.reportType || "", dateShort: dateShort(created), dateLong: dateLong(created),
    style: styleFor(own, look), cover, coverOwn: typeof own.cover === "string" && !!own.cover, coverPhotoID: d.coverPhotoID || "",
    company, colour: look.colour, preparedBy,
    job: j ? { name: j.data.name || "", address: j.data.address || "", contactName: j.data.contactName || "" } : null,
    jobPhotos: coverRec ? { [coverRec.id]: info(coverRec) } : {},
    blocks: blocks.map((b) => ({ kind: b.kind, text: b.text, items: b.items, photo: b.rec ? info(b.rec) : null })),
    photoLedHeader,      // an experiment, "today" unless asked for on localhost (see config.js)
    signoff, logo: logoPic ? { key: "company-logo.png", w: logoPic.w, h: logoPic.h } : null,
  };
  return { m, missing, look };
}

// The name the phone gives the file: the report's title, without the letters a file name cannot hold.
export const fileName = (title) => ((String(title || "").split(/[/\\?%*|"<>:]/).join("-").trim()) || "Report") + ".pdf";

// The font library (vendor/fontkit, 1.1.1) writes a cut-down font with its letter shapes at half-offsets, which only
// works when every shape has an even number of bytes. Roboto's shapes do not, and letters would go missing. This
// pads each shape to an even length as it is added. It reaches into the pinned library, so check it if that is updated;
// if the library's insides are not as expected it does nothing, and make() then embeds the whole font instead.
function evenGlyphs(pdfFont) {
  const subset = pdfFont && pdfFont.embedder && pdfFont.embedder.subset;
  if (!subset || typeof subset._addGlyph !== "function") return false;
  const add = subset._addGlyph;
  subset._addGlyph = function (gid) {
    const at = add.call(this, gid);
    const data = this.glyf && this.glyf[at];
    if (data && data.length % 2) {
      const padded = new Uint8Array(data.length + 1);
      padded.set(data);
      this.glyf[at] = typeof data.constructor.from === "function" ? data.constructor.from(padded) : padded;
      this.offset += 1;
    }
    return at;
  };
  return true;
}

// Makes the PDF. Returns { bytes, pages } where `pages` are the drawing instructions the preview paints.
export async function make(m, assets) {
  const { pdf, fontkit, fonts } = await lib();
  const doc = await pdf.PDFDocument.create();
  doc.registerFontkit(fontkit);
  const font = {};
  // Only the letters a report uses go into the file, which keeps it small.
  for (const weight of Object.keys(FONT_FILES)) {
    font[weight] = await doc.embedFont(fonts[weight], { subset: true });
    if (!evenGlyphs(font[weight])) font[weight] = await doc.embedFont(fonts[weight], { subset: false });      // larger file, but no letter can go missing
  }
  const widths = new Map();
  const measure = (s, size, weight) => {
    const k = weight + "|" + s;
    let w = widths.get(k);
    if (w === undefined) { w = font[weight].widthOfTextAtSize(s, 1000) / 1000; widths.set(k, w); }
    return w * size;
  };
  const pages = layout(m, measure);

  const Y = (v) => PAGE.h - v;
  const color = (hexText) => { const v = parseInt(hexText.slice(1), 16); return pdf.rgb(((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255); };
  const K = 0.5523;
  const path = (x, y, w, h, r) => {
    r = Math.min(r, w / 2, h / 2);
    if (r <= 0) return [pdf.moveTo(x, Y(y)), pdf.lineTo(x + w, Y(y)), pdf.lineTo(x + w, Y(y + h)), pdf.lineTo(x, Y(y + h)), pdf.closePath()];
    const k = r * (1 - K);
    return [pdf.moveTo(x + r, Y(y)), pdf.lineTo(x + w - r, Y(y)), pdf.appendBezierCurve(x + w - k, Y(y), x + w, Y(y + k), x + w, Y(y + r)),
      pdf.lineTo(x + w, Y(y + h - r)), pdf.appendBezierCurve(x + w, Y(y + h - k), x + w - k, Y(y + h), x + w - r, Y(y + h)),
      pdf.lineTo(x + r, Y(y + h)), pdf.appendBezierCurve(x + k, Y(y + h), x, Y(y + h - k), x, Y(y + h - r)),
      pdf.lineTo(x, Y(y + r)), pdf.appendBezierCurve(x, Y(y + k), x + k, Y(y), x + r, Y(y)), pdf.closePath()];
  };
  const embedded = new Map();
  const picture = async (op) => {
    const id = op.pixels ? `${op.key}|${op.pixels}|${op.quality}` : op.key;
    if (!embedded.has(id)) {
      let img = null;
      try {
        img = op.pixels ? await doc.embedJpg(await jpeg(assets, op.key, op.pixels, op.quality))
          : await doc.embedPng(new Uint8Array(await assets.map.get(op.key).blob.arrayBuffer()));
      } catch { img = null; }
      embedded.set(id, img);
    }
    return embedded.get(id);
  };

  for (const ops of pages) {
    const page = doc.addPage([PAGE.w, PAGE.h]);
    for (const op of ops) {
      if (op.t === "rect") page.pushOperators(pdf.pushGraphicsState(), pdf.setFillingColor(color(op.color)), ...path(op.x, op.y, op.w, op.h, op.r), pdf.fill(), pdf.popGraphicsState());
      else if (op.t === "line") page.drawLine({ start: { x: op.x0, y: Y(op.y) }, end: { x: op.x1, y: Y(op.y) }, thickness: op.width, color: color(op.color) });
      else if (op.t === "text") {
        if (op.kern) page.pushOperators(pdf.setCharacterSpacing(op.kern));
        page.drawText(op.s, { x: op.x, y: Y(op.top + ASCENT * op.size), size: op.size, font: font[op.weight], color: color(op.color), ...(op.alpha < 1 ? { opacity: op.alpha } : {}) });
        if (op.kern) page.pushOperators(pdf.setCharacterSpacing(0));
      } else if (op.t === "check") {
        const b = op.top + ASCENT * op.size, s = op.size;
        page.pushOperators(pdf.pushGraphicsState(), pdf.setStrokingColor(color(op.color)), pdf.setLineWidth(s * 0.085),
          pdf.moveTo(op.x + s * 0.14, Y(b - s * 0.3)), pdf.lineTo(op.x + s * 0.34, Y(b - s * 0.06)), pdf.lineTo(op.x + s * 0.72, Y(b - s * 0.64)), pdf.stroke(), pdf.popGraphicsState());
      } else if (op.t === "image") {
        const img = await picture(op);
        if (!img) continue;
        if (op.clip) page.pushOperators(pdf.pushGraphicsState(), ...path(op.clip.x, op.clip.y, op.clip.w, op.clip.h, op.clip.r), pdf.clip(), pdf.endPath());
        page.drawImage(img, { x: op.x, y: Y(op.y + op.h), width: op.w, height: op.h });
        if (op.clip) page.pushOperators(pdf.popGraphicsState());
      }
    }
  }
  doc.setTitle(m.reportTitle || "Report");
  doc.setCreator("Flyby Reports");
  doc.setProducer("Flyby Reports");
  const bytes = await doc.save();
  return { bytes, pages };
}

// Lays a report out on US Letter pages. This is a line-for-line port of the iPhone app's exporter
// (FlyBy/Services/PDFExporter.swift): same page, margins, header by style, facts strip, headings, paragraphs,
// bullets, photo rows filled by shape (photos are never cropped), captions, sign-off block and page foot.
// When the phone's exporter changes, change this the same way.
//
// It does not draw. It returns pages, each a list of simple instructions (text, rectangle, line, picture), which
// write.js turns into a PDF and paint.js draws on the screen for the preview, so the two always agree.
//
//   rect    { x, y, w, h, color, r }                         filled, corners rounded by r
//   line    { x0, x1, y, color, width }                      horizontal rule
//   text    { s, x, top, size, weight, color, kern, alpha }  one line; `top` is the top of its line box
//   check   { x, top, size, color }                          the tick in "On site ✓" (Roboto has no such letter)
//   image   { key, pixels, quality, x, y, w, h, clip: { x, y, w, h, r } }
// All numbers are points from the top left corner of the page.

import { parse, hex, ink, textOn, tint, STANDARD } from "./look.js";

export const PAGE = { w: 612, h: 792 };
// The phone sets its text in the iPhone's system font. Its line is 1.193 times the type size, with the baseline
// 0.952 down; Roboto is laid out on the same grid so that lines, gaps and page breaks fall where the phone's do.
export const LINE = 1.193, ASCENT = 0.952, CHECK = 0.82;

const RULE = "#E3DFE9", MUTED = "#625B71", GRAY = "#808080", DARK = "#555555", BLACK = "#000000", WHITE = "#FFFFFF";
// Tabs and odd spaces become plain spaces; anything else a font cannot print is dropped.
const clean = (s) => String(s ?? "").replace(/\r\n?/g, "\n").replace(/[\t\u00A0\u2007\u202F]/g, " ").replace(/[\u0000-\u0009\u000B-\u001F\u007F\u200B-\u200F\u2028\u2029\uFEFF]/g, "");
const trimmed = (s) => String(s ?? "").trim();

// m: see make.js (`model`). measure(text, size, weight) gives the width of a piece of text in points.
export function layout(m, measure) {
  const margin = 50, contentWidth = PAGE.w - margin * 2, bottom = PAGE.h - margin - 16;
  // The company's report color: `band` fills the header, `brand` is the same color made dark enough to read as
  // words on white, `onBand` is the color of words printed on the header.
  const colour = parse(m.colour) || parse(STANDARD);
  const band = hex(colour), brand = hex(ink(colour)), onBand = hex(textOn(colour)), wash = hex(tint(colour));
  const style = m.style, cover = m.cover, company = m.company || "", firm = company || "Flyby Reports", job = m.job;
  // The page the report proper starts on: 2 when there is a cover page in front.
  const firstBody = cover.on ? 2 : 1;
  const pages = [];
  let ops = null, y = 0, pageNo = 0;

  const width = (s, size, weight) => {
    const parts = s.split("✓");
    return parts.reduce((sum, p) => sum + (p ? measure(p, size, weight) : 0), 0) + (parts.length - 1) * CHECK * size;
  };
  const attr = (s, size, o = {}) => ({ s: clean(s), size, weight: o.weight || "regular", color: o.color || BLACK, kern: o.spaced ? size * 0.08 : 0,
    center: !!o.center, spacing: o.spacing ?? 2, alpha: o.alpha ?? 1 });
  const wide = (s, a) => width(s, a.size, a.weight) + a.kern * [...s].length;
  function wrap(a, w) {
    if (a.wrapped === w) return a.lines;
    const out = [];
    for (const para of a.s.split("\n")) {
      // A line may end after a space or after a hyphen inside a word.
      let line = "";
      for (let token of para.match(/[^\s-]*-+(?=[^\s-])|\S+\s*|\s+/g) || []) {
        if (wide((line + token).trimEnd(), a) <= w) { line += token; continue; }
        if (line.trim()) { out.push(line.trimEnd()); line = ""; }
        while (wide(token.trimEnd(), a) > w && [...token].length > 1) {      // one word wider than the line: broken by letter
          const chars = [...token];
          let n = chars.length - 1;
          while (n > 1 && wide(chars.slice(0, n).join(""), a) > w) n--;
          out.push(chars.slice(0, n).join(""));
          token = chars.slice(n).join("");
        }
        line = token;
      }
      out.push(line.trimEnd());
    }
    a.wrapped = w; a.lines = out;
    return out;
  }
  const pitch = (a) => a.size * LINE + a.spacing;
  const height = (a, w) => { if (!a.s) return 0; const n = wrap(a, w).length; return Math.ceil(n * a.size * LINE + (n - 1) * a.spacing); };
  function put(s, x, top, a) {
    const parts = s.split("✓");
    parts.forEach((part, i) => {
      if (part) { ops.push({ t: "text", s: part, x, top, size: a.size, weight: a.weight, color: a.color, kern: a.kern, alpha: a.alpha }); x += wide(part, a); }
      if (i < parts.length - 1) { ops.push({ t: "check", x, top, size: a.size, color: a.color }); x += CHECK * a.size + a.kern; }
    });
  }
  const draw = (a, x, top, w) => wrap(a, w).forEach((ln, i) => put(ln, a.center ? x + (w - wide(ln, a)) / 2 : x, top + i * pitch(a), a));
  const drawAt = (a, x, top) => put(a.s, x, top, a);
  const line = (y0, o = {}) => ops.push({ t: "line", x0: margin, x1: o.to ?? PAGE.w - margin, y: y0, color: o.color || RULE, width: o.width ?? 0.8 });
  const fill = (x, top, w, h, color, r = 0) => ops.push({ t: "rect", x, y: top, w, h, color, r });

  function newPage() {
    ops = []; pages.push(ops);
    pageNo += 1;
    // The first page has its own header; later pages carry the company name small at the top.
    if (pageNo > firstBody) drawAt(attr(firm.toUpperCase(), 8.5, { color: brand, spaced: true }), margin, margin - 22);
    line(PAGE.h - margin + 3, { width: 0.7 });
    const pn = attr(`Page ${pageNo - firstBody + 1}`, 8.5, { color: GRAY });
    drawAt(pn, PAGE.w - margin - wide(pn.s, pn), PAGE.h - margin + 6);
    let foot = clean(m.reportTitle);
    if ([...foot].length > 80) foot = [...foot].slice(0, 79).join("") + "…";
    drawAt(attr(foot, 8.5, { color: GRAY }), margin, PAGE.h - margin + 6);
    y = margin;
  }
  const ensure = (h) => { if (y + h > bottom) newPage(); };
  function text(s, size, o) {
    const w = (o.width ?? contentWidth) - (o.indent || 0);
    const a = attr(s, size, o);
    const h = height(a, w);
    y += o.before || 0;
    if (h > bottom - margin) {
      // Longer than a whole page (the phone lets this run off the foot): here it carries on line by line.
      for (const ln of wrap(a, w)) { ensure(a.size * LINE); put(ln, margin + (o.indent || 0), y, a); y += pitch(a); }
      y += o.after - a.spacing;
      return;
    }
    ensure(h);
    draw(a, margin + (o.indent || 0), y, w);
    y += h + o.after;
  }

  const gap = 14;
  const picture = (c, x, top, w, h, radius = 4) => ops.push({ t: "image", key: c.key, pixels: c.pixels, quality: c.quality || 0.7, x, y: top, w, h, clip: { x, y: top, w, h, r: radius } });
  // A picture that fills a box, cut to it from the middle (the photo-led header and a square cover photo only).
  function filling(c, x, top, w, h) {
    const scale = Math.max(w / c.pw, h / c.ph), iw = c.pw * scale, ih = c.ph * scale;
    ops.push({ t: "image", key: c.key, pixels: c.pixels, quality: c.quality || 0.7, x: x + w / 2 - iw / 2, y: top + h / 2 - ih / 2, w: iw, h: ih, clip: { x, y: top, w, h, r: 0 } });
  }
  let photoNo = 0;
  function cell(pb, cellWidth, maxHeight, pixels) {
    const p = pb.photo;
    if (!p || !p.key) return null;
    photoNo += 1;
    const ratio = p.h / Math.max(p.w, 1);
    let w = cellWidth, h = w * ratio;
    if (h > maxHeight) { h = maxHeight; w = h / ratio; }
    const cap = trimmed(pb.text);
    return { key: p.key, pixels, w, h, caption: `Photo ${photoNo}${cap ? ` · ${cap}` : ""}`, stamp: p.stamp };
  }
  const sized = (c, w, h) => ({ ...c, w, h });
  // One row of whole photos at a shared height, each as wide as its own shape needs, captions underneath.
  function shapedRow(cells, small) {
    const caps = cells.map((c) => [attr(c.caption, small ? 8.5 : 9.5, { weight: "semibold", spacing: 1.5 }), attr(c.stamp, small ? 7.5 : 8, { color: GRAY, spacing: 1.5 })]);
    const imageH = Math.max(0, ...cells.map((c) => c.h));
    const textH = Math.max(0, ...cells.map((c, k) => height(caps[k][0], c.w) + 2 + height(caps[k][1], c.w)));
    ensure(imageH + 6 + textH);
    let x = margin;
    cells.forEach((c, k) => {
      picture(c, x, y, c.w, c.h);
      draw(caps[k][0], x, y + imageH + 6, c.w);
      draw(caps[k][1], x, y + imageH + 6 + height(caps[k][0], c.w) + 2, c.w);
      x += c.w + gap;
    });
    y += imageH + 6 + textH + 16;
  }
  // A lone upright photo: the whole photo on the left, with its caption, tags, time and place beside it
  // instead of beneath, so the page is not left two-thirds empty.
  function tallPhotoBesideWords(c, tags, area) {
    const w = Math.min(contentWidth * 0.42, c.w), h = c.h;
    const textX = margin + w + 16, textW = contentWidth - w - 16;
    const cap = attr(c.caption, 11, { weight: "semibold", spacing: 2 });
    const tagLine = tags.length ? attr(tags.join("  ·  "), 8.5, { weight: "semibold", color: brand, spacing: 1.5 }) : null;
    // Time, accuracy and place each get a line of their own beside the photo.
    // (The area's own name can hold a " · ", as in "Rear slope · north": it stays on one line.)
    const named = !!area && c.stamp.startsWith(area + " · ");
    const rest = named ? c.stamp.slice(area.length + 3) : c.stamp;
    const stamp = attr((named ? area + "\n" : "") + rest.split(" · ").join("\n"), 8.5, { color: GRAY, spacing: 2.5 });
    ensure(Math.max(h, height(cap, textW) + 60));
    picture(c, margin, y, w, h);
    let ty = y + 2;
    draw(cap, textX, ty, textW); ty += height(cap, textW) + 6;
    if (tagLine) { draw(tagLine, textX, ty, textW); ty += height(tagLine, textW) + 6; }
    draw(stamp, textX, ty, textW); ty += height(stamp, textW);
    y = Math.max(y + h, ty) + 16;
  }
  // A run of photos. Every photo is shown whole (never cropped): rows are filled by shape, so three upright
  // photos or two wide ones share a line at one height. `across` is how many wide photos fit a line in this style.
  function photoGrid(run, across) {
    const small = across >= 3;
    // Tallest a row may be, and the height below which a row has too many photos in it.
    const maxH = small ? 190 : 270, minH = small ? 105 : 150;
    const loaded = [];
    // Sized later, once its row is known; here only the photo's own shape matters.
    for (const pb of run) { const c = cell(pb, 1000, 100_000, run.length === 1 ? 1600 : 1100); if (c) loaded.push([c, pb]); }
    if (loaded.length === 1) {
      const [c, pb] = loaded[0];
      const ratio = c.h / Math.max(c.w, 1);
      if (ratio > 1.1) {
        const h = Math.min(300, contentWidth * 0.42 * ratio);
        tallPhotoBesideWords(sized(c, h / ratio, h), pb.photo.tags || [], pb.photo.area || "");
      } else {
        const h = Math.min(240, contentWidth * ratio);
        shapedRow([sized(c, h / ratio, h)], false);
      }
      return;
    }
    const aspect = (c) => c.w / Math.max(c.h, 1);
    const rowHeight = (row) => (contentWidth - gap * (row.length - 1)) / Math.max(row.reduce((s, c) => s + aspect(c), 0), 0.01);
    const flush = (row) => {
      if (!row.length) return;
      let h = Math.min(maxH, rowHeight(row));
      // A row that misses the foot of the page by a little is made slightly smaller instead of
      // leaving its heading behind and half a page empty.
      const roomHere = bottom - y - 70;   // 70 = the gap under the photos plus up to three lines of caption
      if (h > roomHere && roomHere >= h * 0.7) h = roomHere;
      shapedRow(row.map((c) => sized(c, h * aspect(c), h)), small || row.length >= 3);
    };
    let row = [];
    for (const [c] of loaded) {
      // Full enough already, and one more would squeeze every photo in it too small: start a new row.
      if (row.length && rowHeight(row) <= maxH && rowHeight([...row, c]) < minH) { flush(row); row = []; }
      row.push(c);
      if (rowHeight(row) <= maxH && (row.length >= across + 1 || rowHeight(row) <= (maxH + minH) / 2)) { flush(row); row = []; }
    }
    flush(row);
  }

  // ---- What goes in the header ----
  const blocks = m.blocks;
  const titleBlock = blocks.find((b) => b.kind === "title");
  const fullTitle = (titleBlock && trimmed(titleBlock.text)) || m.reportTitle || "";
  const metaBlock = blocks.find((b) => b.kind === "meta");
  const meta = metaBlock ? trimmed(metaBlock.text) : "";
  // Titles start as "Job name · Report type". Printed, the report type is the headline and the job goes beneath it.
  // A title someone rewrote is printed as they wrote it.
  const jobName = trimmed(job && job.name);
  const split = !!jobName && fullTitle.startsWith(jobName + " · ") && fullTitle.length > jobName.length + 3;
  const title = split ? fullTitle.slice(jobName.length + 3) : fullTitle;
  const subline = split ? jobName : "";
  const kindLine = (subline || (m.reportType || "Report") + " report").toUpperCase();
  const facts = [["Address", (job && job.address) || ""], ["Date", m.dateShort], ["Prepared by", m.preparedBy || ""], ["Company", company], ["Client", (job && job.contactName) || ""]]
    .filter((f) => trimmed(f[1]));
  const factHeights = (columns, w) => {
    const colW = (w - 10 * (columns - 1)) / columns, rows = [];
    for (let i = 0; i < facts.length; i += columns) rows.push(Math.max(0, ...facts.slice(i, i + columns).map((f) => height(attr(f[1], 9.5), colW))));
    return { colW, rows };
  };
  const factRows = (columns, w) => factHeights(columns, w).rows.reduce((sum, h) => sum + 11 + h + 8, 0);
  function factGrid(left, top, w, columns) {
    const { colW, rows } = factHeights(columns, w);
    let rowTop = top;
    rows.forEach((h, n) => {
      facts.slice(n * columns, n * columns + columns).forEach((f, k) => {
        const x = left + k * (colW + 10);
        drawAt(attr(f[0].toUpperCase(), 7, { color: MUTED, spaced: true }), x, rowTop);
        draw(attr(f[1], 9.5), x, rowTop + 11, colW);
      });
      rowTop += 11 + h + 8;
    });
  }
  // The company's logo, when one has been added, sits at the top right of the first page in every style.
  const logo = m.logo;
  const logoWidth = (h) => (logo ? Math.min(150, logo.w / Math.max(logo.h, 1) * h) : 0);
  function drawLogo(top, h, onColour) {
    if (!logo) return;
    const w = logoWidth(h), lh = w * logo.h / Math.max(logo.w, 1), x = PAGE.w - margin - w;
    // On the colored band the logo gets a white plate, so dark logos stay readable.
    if (onColour) fill(x - 6, top - 5, w + 12, lh + 10, WHITE, 6);
    ops.push({ t: "image", key: logo.key, x, y: top, w, h: lh, clip: null });
  }
  const logoRoom = logo ? logoWidth(40) + 26 : 0;
  const firstPhoto = blocks.find((b) => b.kind === "photo" && b.photo);

  // ---- Optional cover page: logo, company, photo, title, address and date, centered. It has no page number. ----
  if (cover.on) {
    ops = []; pages.push(ops);
    pageNo += 1;
    // The cover photo, the same rule in every app: the photo chosen for the cover, if it is still there; otherwise none
    // when "No cover photo" was chosen for this report (`noPhoto` in the report's own cover); otherwise the first photo.
    const chosenBlock = m.coverPhotoID ? blocks.find((b) => b.photo && b.photo.id === m.coverPhotoID) : null;
    const chosen = (m.coverPhotoID && m.jobPhotos && m.jobPhotos[m.coverPhotoID]) || (chosenBlock && chosenBlock.photo) || null;
    const source = chosen || (m.coverOwn && cover.noPhoto ? null : firstPhoto && firstPhoto.photo) || null;
    const photo = source && source.key ? { key: source.key, pixels: 1800, quality: 0.75, pw: source.w, ph: source.h } : null;
    const frac = cover.layout === "small" ? 0.42 : cover.layout === "large" ? 1 : 0.68;
    let pw = contentWidth * frac, ph = 0;
    if (photo) {
      ph = cover.square ? pw : pw * photo.ph / Math.max(photo.pw, 1);
      const maxH = cover.layout === "large" ? 420 : 360;
      if (ph > maxH) { pw *= maxH / ph; ph = maxH; }
    }
    const showLogo = cover.logo ? logo : null;
    const titleA = attr(title, 26, { weight: "bold", center: true });
    const address = (job && job.address) || "";
    // Work out the height of everything first, so the block sits in the middle of the page.
    let total = 0;
    if (showLogo) total += 64 + 14;
    if (cover.company && company) total += 28;
    if (photo) total += ph + 28;
    if (cover.title) total += height(titleA, contentWidth) + 10 + (subline ? 30 : 0);
    if (cover.address && address) total += 20;
    if (cover.date) total += 18;
    y = Math.max(margin, (PAGE.h - total) / 2 - 20);
    fill(0, 0, PAGE.w, 10, band);
    const centred = (a, after) => { draw(a, margin, y, contentWidth); y += height(a, contentWidth) + after; };
    if (showLogo) {
      const lh = 64, lw = Math.min(220, showLogo.w / Math.max(showLogo.h, 1) * lh);
      ops.push({ t: "image", key: showLogo.key, x: (PAGE.w - lw) / 2, y, w: lw, h: lh, clip: null });
      y += lh + 14;
    }
    if (cover.company && company) centred(attr(company.toUpperCase(), 11, { weight: "bold", color: brand, spaced: true, center: true }), 14);
    if (photo) {
      const x = (PAGE.w - pw) / 2;
      if (cover.square) filling(photo, x, y, pw, ph);            // center-cropped to a square, the one place a photo is cut
      else ops.push({ t: "image", key: photo.key, pixels: 1800, quality: 0.75, x, y, w: pw, h: ph, clip: null });
      y += ph + 28;
    }
    if (cover.title) {
      centred(titleA, subline ? 6 : 10);
      if (subline) centred(attr(subline, 14, { color: DARK, center: true }), 12);
    }
    if (cover.address && address) centred(attr(address, 11.5, { color: MUTED, center: true }), 6);
    if (cover.date) centred(attr(m.dateLong, 10.5, { color: MUTED, center: true }), 0);
  }

  // ---- First page header, by style ----
  newPage();
  if (style === "classic") {
    const tA = attr(title, 22, { weight: "bold", color: onBand });
    const tW = contentWidth - logoRoom;
    const bandH = Math.max(34 + height(tA, tW) + 20, logo ? 84 : 0);
    fill(0, 0, PAGE.w, bandH, band);
    drawAt(attr(kindLine, 8, { color: onBand, alpha: 0.86, spaced: true }), margin, 21);
    draw(tA, margin, 38, tW);
    drawLogo((bandH - 40) / 2, 40, true);
    y = bandH;
    if (facts.length) {
      const h = factRows(4, contentWidth) + 12;
      fill(0, y, PAGE.w, h, wash);
      factGrid(margin, y + 10, contentWidth, 4);
      y += h;
    } else if (meta) { y += 10; text(meta, 10.5, { color: DARK, after: 0 }); }
    y += 16;
  } else if (style === "sheet") {
    drawAt(attr(firm.toUpperCase(), 8.5, { color: MUTED, spaced: true }), margin, margin - 22);
    drawLogo(y - 6, 36, false);
    text(title, 20, { weight: "bold", after: 2, width: contentWidth - logoRoom });
    text(kindLine, 8, { color: MUTED, after: 6, spaced: true });
    line(y, { color: BLACK, width: 1.6 });
    y += 10;
    if (facts.length) {
      const h = factRows(3, contentWidth - 20) + 12;
      fill(margin, y, contentWidth, h, "#F6F5F8", 5);
      factGrid(margin + 10, y + 10, contentWidth - 20, 3);
      y += h;
    } else if (meta) text(meta, 10.5, { color: DARK, after: 0 });
    y += 14;
  } else {
    // An experiment (m.photoLedHeader, see config.js): other ways to start the page. Anything but A, B or C is
    // "today", the band below, exactly as the phone draws it.
    const start = ["A", "B", "C"].includes(m.photoLedHeader) ? m.photoLedHeader : "today";
    const lead = firstPhoto && firstPhoto.photo.key ? firstPhoto.photo : null;
    let beside = null;
    if (start === "today") {
      // The report's first photo becomes a wide cover across the top of the page.
      if (lead) {
        filling({ key: lead.key, pixels: 1600, pw: lead.w, ph: lead.h }, 0, 0, PAGE.w, 190);
        y = 190 + 18;
      }
    } else if (start === "B") {
      fill(0, 0, PAGE.w, 10, band);      // a slim line of the company color, as on the cover page
    } else if (start === "C" && lead) {
      // The first photo, whole, to the right of the title: narrower when it is upright. It still appears in its section.
      const ratio = lead.h / Math.max(lead.w, 1);
      let w = ratio > 1 ? 170 : 230, h = w * ratio;
      if (h > 240) { h = 240; w = h / ratio; }
      beside = { w, h, x: PAGE.w - margin - w, top: y + (logo ? 38 + 12 : 0) };      // under the logo when there is one
      picture({ key: lead.key, pixels: 1100 }, beside.x, beside.top, w, h);
    }
    const headW = beside ? contentWidth - beside.w - 20 : contentWidth;
    drawLogo(y, 38, false);
    text(kindLine, 8, { color: MUTED, after: 3, spaced: true, width: headW });
    text(title, 24, { weight: "bold", after: 8, width: Math.min(headW, contentWidth - logoRoom) });
    // Beside a photo the column is narrow, so each fact gets a line of its own instead of breaking in the middle of a name.
    const factLine = facts.map((f) => (f[0] === "Prepared by" ? `Prepared by ${f[1]}` : f[1])).join(beside ? "\n" : "   ·   ");
    const shown = factLine || meta;
    if (shown) {
      const rule = beside ? { to: margin + headW } : {};
      line(y, rule);
      text(shown, 9.5, { color: MUTED, before: 6, after: 6, width: headW });
      line(y, rule);
    }
    if (beside) y = Math.max(y, beside.top + beside.h + 4);
    y += 14;
  }

  // ---- Body ----
  function heading(t, number, room) {
    ensure(room);
    if (style === "classic") text(t.toUpperCase(), 10, { weight: "bold", color: brand, before: 10, after: 6, spaced: true });
    else if (style === "sheet") {
      text(t.toUpperCase(), 9.5, { weight: "bold", before: 10, after: 3, spaced: true });
      line(y, { color: BLACK });
      y += 7;
    } else {
      y += 10;
      ensure(30);
      drawAt(attr(String(number), 18, { weight: "bold", color: brand }), margin, y - 2);
      const a = attr(t, 13, { weight: "bold" });
      draw(a, margin + 30, y + 2, contentWidth - 30);
      y += Math.max(height(a, contentWidth - 30) + 2, 20) + 6;
    }
  }
  // A checklist line ("#3 Question? Failed. Note: …") split into its words, result and note.
  function status(item) {
    const got = /^(#\d+ [\s\S]*?) (Pass|Failed|N\/A|Flagged for review|Not answered)\.( Note: [\s\S]*)?$/.exec(item);
    return got ? { body: got[1], result: got[2], note: got[3] ? got[3].trim() : "" } : null;
  }
  const CHIPS = { Pass: ["Pass", "#E3F4EA", "#1F7A4D"], Failed: ["Failed", "#FBE4E2", "#B3261E"], "Flagged for review": ["Flagged", "#FDF0D9", "#B26A00"] };
  function words(b, w = contentWidth) {
    const t = trimmed(b.text);
    if (b.kind === "paragraph") { if (t) text(t, 11, { after: 8, width: w }); return; }
    if (b.kind !== "bullets") return;
    for (const item of b.items || []) {
      if (!String(item).trim()) continue;
      ensure(16);
      const s = status(clean(item));
      if (!s) {
        drawAt(attr("•", 11, { color: brand }), margin + 2, y);
        text(item, 11, { indent: 14, after: 4, width: w });
        continue;
      }
      // Unanswered items are left out; the summary gives the count.
      if (s.result === "Not answered") continue;
      const [label, back, inkC] = CHIPS[s.result] || [s.result, "#EEECF1", MUTED];
      const chip = attr(label, 8.5, { weight: "bold", color: inkC });
      const chipW = wide(chip.s, chip) + 14;
      const a = attr(s.body + (s.note ? "\n" + s.note : ""), 11);
      const tw = w - chipW - 12;
      const h = height(a, tw);
      ensure(Math.min(h, bottom - margin));
      draw(a, margin, y, tw);
      const cx = margin + w - chipW;
      fill(cx, y + 1, chipW, 14, back, 7);
      drawAt(chip, cx + 7, y + 2.5);
      y += h + 5;
      line(y, { to: margin + w, width: 0.6 });
      y += 5;
    }
    y += 4;
  }
  const wordsHeight = (list, w) => list.reduce((sum, b) => {
    if (b.kind === "paragraph") return sum + (trimmed(b.text) ? height(attr(trimmed(b.text), 11), w) + 8 : 0);
    if (b.kind === "bullets") return sum + (b.items || []).reduce((s, item) => s + height(attr(item, 11), w - 14) + 4, 4);
    return sum;
  }, 0);

  const body = blocks.filter((b) => b.kind !== "title" && b.kind !== "meta");
  const photoRun = (from) => { let n = 0; while (from + n < body.length && body[from + n].kind === "photo") n++; return n; };
  let sectionNo = 0;
  for (let bi = 0; bi < body.length; bi++) {
    const b = body[bi];
    if (b.kind === "heading") {
      const t = trimmed(b.text);
      if (!t) continue;
      sectionNo += 1;
      // Keep a heading on the same page as what follows it (photos need much more room).
      const run = bi + 1 < body.length ? photoRun(bi + 1) : 0;
      const room = run === 0 ? 70 : run === 1 ? 320 : style === "sheet" ? 210 : 280;
      let sideBySide = false;
      if (style === "photo") {
        // Photo-led: the section's words go on the left with its photos stacked on the right, when that fits.
        const rest = [];
        for (let k = bi + 1; k < body.length && body[k].kind !== "heading"; k++) rest.push(body[k]);
        const sectionWords = rest.filter((x) => x.kind !== "photo");
        const sectionPhotos = rest.filter((x) => x.kind === "photo" && x.photo);
        const leftW = contentWidth * 0.6, rightW = contentWidth - leftW - gap;
        if (sectionPhotos.length && sectionPhotos.length <= 3 && sectionWords.length) {
          const startNo = photoNo;
          const cells = sectionPhotos.map((x) => cell(x, rightW, 150, 1100)).filter(Boolean);
          const capA = (c) => [attr(c.caption, 8.5, { weight: "semibold", spacing: 1.5 }), attr(c.stamp, 7.5, { color: GRAY, spacing: 1.5 })];
          const capH = (c) => capA(c).map((a) => height(a, rightW));
          const rightH = cells.reduce((sum, c) => { const h = capH(c); return sum + c.h + 5 + h[0] + 2 + h[1] + 12; }, 0);
          const need = Math.max(wordsHeight(sectionWords, leftW), rightH);
          const fitsHere = y + 50 + need <= bottom;
          if (need <= bottom - margin - 60 && cells.length && (fitsHere || bottom - y < 220)) {
            sideBySide = true;
            // The heading and its whole section move to a new page together if they don't fit here.
            heading(t, sectionNo, 50 + need);
            let py = y;
            for (const c of cells) {
              const x = margin + leftW + gap, [cap, stamp] = capA(c), h = capH(c);
              picture(c, x, py, c.w, c.h);
              draw(cap, x, py + c.h + 5, rightW);
              draw(stamp, x, py + c.h + 5 + h[0] + 2, rightW);
              py += c.h + 5 + h[0] + 2 + h[1] + 12;
            }
            for (const w of sectionWords) words(w, leftW);
            y = Math.max(y, py) + 4;
            line(y);
            y += 4;
            bi += rest.length;
          } else photoNo = startNo;   // too tall to sit side by side: use the plain flow below
        }
      }
      if (!sideBySide) heading(t, sectionNo, room);
    } else if (b.kind === "paragraph" || b.kind === "bullets") words(b);
    else if (b.kind === "photo") {
      const run = photoRun(bi);
      photoGrid(body.slice(bi, bi + run), style === "sheet" ? 3 : 2);
      bi += run - 1;
    }
  }

  // Sign-off from the client or manager goes at the end, kept together on one page.
  const so = m.signoff;
  if (so) {
    ensure(so.sig ? 170 : 90);
    text("Sign-off", 15, { weight: "semibold", color: brand, before: 14, after: 6 });
    if (so.link) text(`Approved by ${so.name} on the report link, ${so.when}${so.old ? ", for an earlier version of this report" : ""}.`, 11, { after: 8 });
    else {
      text(`Approved by ${so.who || so.name} on ${so.when}.`, 11, { after: 4 });
      text(so.how, 9.5, { color: DARK, after: 8 });
    }
    if (so.sig) {
      const h = 60, w = Math.min(contentWidth * 0.6, so.sig.w / Math.max(so.sig.h, 1) * h);
      ops.push({ t: "image", key: so.sig.key, x: margin, y, w, h, clip: null });
      y += h + 4;
      line(y, { to: margin + 240, color: GRAY, width: 0.5 });
      y += 4;
      text(so.name, 9.5, { color: DARK, after: 4 });
    }
  }
  return pages;
}

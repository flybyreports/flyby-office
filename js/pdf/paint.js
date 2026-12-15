// Draws one laid-out page (see layout.js) on a canvas, for the preview. It paints the same instructions the PDF is
// written from, in the same font, so what is on the screen is what the client gets.

import { PAGE, ASCENT } from "./layout.js";
import { FONT_FAMILY } from "./make.js";

const WEIGHT = { regular: 400, semibold: 500, bold: 700 };

function box(ctx, x, y, w, h, r) {
  r = Math.min(r || 0, w / 2, h / 2);
  ctx.beginPath();
  if (r <= 0) { ctx.rect(x, y, w, h); return; }
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export function paint(canvas, ops, assets, scale = 2) {
  canvas.width = Math.round(PAGE.w * scale); canvas.height = Math.round(PAGE.h * scale);
  const ctx = canvas.getContext("2d");
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, PAGE.w, PAGE.h);
  ctx.textBaseline = "alphabetic";
  ctx.imageSmoothingQuality = "high";
  for (const op of ops) {
    if (op.t === "rect") { ctx.fillStyle = op.color; box(ctx, op.x, op.y, op.w, op.h, op.r); ctx.fill(); }
    else if (op.t === "line") { ctx.strokeStyle = op.color; ctx.lineWidth = op.width; ctx.lineCap = "butt"; ctx.beginPath(); ctx.moveTo(op.x0, op.y); ctx.lineTo(op.x1, op.y); ctx.stroke(); }
    else if (op.t === "text") {
      ctx.font = `${WEIGHT[op.weight]} ${op.size}px "${FONT_FAMILY}", Roboto, sans-serif`;
      ctx.fillStyle = op.color; ctx.globalAlpha = op.alpha;
      const y = op.top + ASCENT * op.size;
      // The PDF sets its letters without kerning pairs, so the preview does too; otherwise lines would end in different places.
      if ("fontKerning" in ctx) ctx.fontKerning = "none";
      if (!op.kern) ctx.fillText(op.s, op.x, y);
      else if ("letterSpacing" in ctx) { ctx.letterSpacing = op.kern + "px"; ctx.fillText(op.s, op.x, y); ctx.letterSpacing = "0px"; }
      else { let x = op.x; for (const ch of op.s) { ctx.fillText(ch, x, y); x += ctx.measureText(ch).width + op.kern; } }
      ctx.globalAlpha = 1;
    } else if (op.t === "check") {
      const b = op.top + ASCENT * op.size, s = op.size;
      ctx.strokeStyle = op.color; ctx.lineWidth = s * 0.085; ctx.lineCap = "butt"; ctx.lineJoin = "miter";
      ctx.beginPath(); ctx.moveTo(op.x + s * 0.14, b - s * 0.3); ctx.lineTo(op.x + s * 0.34, b - s * 0.06); ctx.lineTo(op.x + s * 0.72, b - s * 0.64); ctx.stroke();
    } else if (op.t === "image") {
      const a = assets.map.get(op.key);
      if (!a) continue;
      ctx.save();
      if (op.clip) { box(ctx, op.clip.x, op.clip.y, op.clip.w, op.clip.h, op.clip.r); ctx.clip(); }
      ctx.drawImage(a.bitmap, op.x, op.y, op.w, op.h);
      ctx.restore();
    }
  }
}

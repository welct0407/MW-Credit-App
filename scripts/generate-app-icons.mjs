#!/usr/bin/env node
// R232 B1: regenerates the eight app logo and icon files from the two logo sources (1254 px RGBA PNGs, kept on Drive, not
// in Git), overwriting them under their existing names:
//   apps/pwa/pwa/icons/      icon-192.png, icon-512.png, apple-touch-icon.png   (DEV, orange source)
//   apps/pwa/pwa/icons-prod/ icon-192.png, icon-512.png, apple-touch-icon.png   (PROD, raspberry source)
//   apps/pwa/src/assets/     loan-manager-logo-dev-orange.png, loan-manager-logo-prod-pink.png (in-app logo; the "pink" name is
//                            kept for the promotion tooling although the colour is raspberry)
//
//   node scripts/generate-app-icons.mjs --dev <orange source.png> --prod <raspberry source.png> [--out <root>]
//
// Clean-up (Archie's R232 spec 3.3): the sources carry about 1,100 to 2,000 stray pixels and an off-centre body. Keep only
// the largest 8-connected region of alpha >= 24, grown by 3 px (a disc) so the soft rim stays; every other pixel becomes
// fully transparent; crop to what is left, pad to a square and centre. The glass body is drawn at alpha 240 to 254; alpha
// 240 and above becomes 255 (UX-R232-LOGO-02), in the body and again in every output, so icons are solid; the soft edge
// below 240 stays.
// Outputs (sharp, Lanczos 3):
//   icon-192, icon-512   transparent, the body at 96 % of the canvas, centred (truecolour PNG);
//   apple-touch-icon     180 px, opaque: the body at 107 %, centre-cropped (UX-R232-LOGO-01), so the iOS corner mask (about a
//                        22 % squircle) cuts inside the glass rather than past the body's own 28 % corners; what is left of the
//                        corners is filled with the body's base colour, the median of 17 x 17 px patches 8 % inside the edge at
//                        the middle of each side (away from the rim and the lettering), never black;
//   in-app logo          192 px, transparent, body at 96 %, palette PNG (256 colours) to stay under 100 KB; 144 px if not.
// No maskable icon (R232 decision 3.6). The same sources and sharp version give the same bytes.
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32 } from 'node:zlib';
import sharp from 'sharp';

const ALPHA_MIN = 24, GROW = 3, SOLID = 240, BODY = 0.96, TOUCH_BODY = 1.07, BASE_INSET = 0.08, BASE_PATCH = 8, LOGO_LIMIT = 100 * 1024;

/** UX-R232-LOGO-02: alpha at or above SOLID becomes 255 (RGBA buffer, in place). */
const solidify = (rgba) => { for (let i = 3; i < rgba.length; i += 4) if (rgba[i] >= SOLID) rgba[i] = 255; return rgba; };

/** The cleaned, square, centred body: { data (RGBA), size, base: [r, g, b] }. */
export async function cleanSource(file) {
  const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width: w, height: h } = info;
  const solid = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) solid[i] = data[i * 4 + 3] >= ALPHA_MIN ? 1 : 0;
  // Largest 8-connected region.
  const label = new Int32Array(w * h), stack = new Int32Array(w * h);
  let best = 0, bestSize = 0, next = 0;
  for (let start = 0; start < w * h; start++) {
    if (!solid[start] || label[start]) continue;
    next++; let top = 0, size = 0; stack[top++] = start; label[start] = next;
    while (top) {
      const p = stack[--top], x = p % w, y = (p - x) / w; size++;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if ((dx || dy) && nx >= 0 && ny >= 0 && nx < w && ny < h) { const q = ny * w + nx; if (solid[q] && !label[q]) { label[q] = next; stack[top++] = q; } }
      }
    }
    if (size > bestSize) { bestSize = size; best = next; }
  }
  if (!best) throw new Error(`${file}: no pixel with alpha >= ${ALPHA_MIN}`);
  // Grow the region by GROW px (disc) and keep the source pixels inside it; everything else fully transparent.
  const keep = new Uint8Array(w * h);
  for (let p = 0; p < w * h; p++) {
    if (label[p] !== best) continue;
    const x = p % w, y = (p - x) / w;
    for (let dy = -GROW; dy <= GROW; dy++) for (let dx = -GROW; dx <= GROW; dx++) {
      const nx = x + dx, ny = y + dy;
      if (dx * dx + dy * dy <= GROW * GROW && nx >= 0 && ny >= 0 && nx < w && ny < h) keep[ny * w + nx] = 1;
    }
  }
  const clean = Buffer.alloc(w * h * 4);
  let x0 = w, y0 = h, x1 = -1, y1 = -1, dropped = 0;
  for (let p = 0; p < w * h; p++) {
    if (!data[p * 4 + 3]) continue;
    if (!keep[p]) { dropped++; continue; }
    data.copy(clean, p * 4, p * 4, p * 4 + 4);
    const x = p % w, y = (p - x) / w;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  const cw = x1 - x0 + 1, ch = y1 - y0 + 1, size = Math.max(cw, ch);
  const square = Buffer.alloc(size * size * 4), ox = (size - cw) >> 1, oy = (size - ch) >> 1;
  for (let y = 0; y < ch; y++) clean.copy(square, ((y + oy) * size + ox) * 4, ((y + y0) * w + x0) * 4, ((y + y0) * w + x1 + 1) * 4);
  solidify(square);
  // Base colour: median per channel of patches BASE_INSET inside the body edge at the middle of each side.
  const cx = ox + (cw >> 1), cy = oy + (ch >> 1), inX = Math.round(cw * BASE_INSET), inY = Math.round(ch * BASE_INSET), samples = [[], [], []];
  for (const [sx, sy] of [[cx, oy + inY], [cx, oy + ch - 1 - inY], [ox + inX, cy], [ox + cw - 1 - inX, cy]])
    for (let dy = -BASE_PATCH; dy <= BASE_PATCH; dy++) for (let dx = -BASE_PATCH; dx <= BASE_PATCH; dx++) {
      const i = ((sy + dy) * size + sx + dx) * 4;
      if (square[i + 3] === 255) for (let c = 0; c < 3; c++) samples[c].push(square[i + c]);
    }
  if (!samples[0].length) throw new Error(`${file}: no solid body pixel to sample`);
  const base = samples.map((v) => v.sort((a, b) => a - b)[v.length >> 1]);
  return { data: square, size, base, removed: { strays: dropped, crop: [x0, y0, cw, ch] } };
}

const raw = (body) => sharp(body.data, { raw: { width: body.size, height: body.size, channels: 4 } });
/** A pipeline's RGBA output with alpha >= SOLID made 255, as a new sharp input. */
async function solid(pipeline) {
  const { data, info } = await pipeline.ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return sharp(solidify(data), { raw: { width: info.width, height: info.height, channels: 4 } });
}

/** Transparent canvas `size` px, the body at `share` of it, centred (alpha solidified). */
async function placed(body, size, share) {
  const inner = Math.round(size * share), pad = size - inner, before = pad >> 1;
  const scaled = await raw(body).resize(inner, inner, { kernel: 'lanczos3' }).png().toBuffer();
  return solid(sharp(scaled).extend({ top: before, left: before, bottom: pad - before, right: pad - before, background: { r: 0, g: 0, b: 0, alpha: 0 } }));
}

/** 180 px opaque touch icon: the body at TOUCH_BODY of the canvas, centre-cropped, on the base colour. */
async function touchIcon(body, size = 180) {
  const inner = Math.round(size * TOUCH_BODY), off = (inner - size) >> 1;
  const scaled = await raw(body).resize(inner, inner, { kernel: 'lanczos3' }).png().toBuffer();
  const cropped = await sharp(scaled).extract({ left: off, top: off, width: size, height: size }).png().toBuffer();
  const [r, g, b] = body.base;
  return (await solid(sharp(cropped))).flatten({ background: { r, g, b } }).png({ compressionLevel: 9, adaptiveFiltering: true }).toBuffer();
}

/** A palette PNG's transparency (tRNS) entries at or above SOLID set to 255: quantising can give an edge entry 240 to 254. */
export function solidPalette(png) {
  const out = Buffer.from(png);
  for (let at = 8; at + 12 <= out.length;) {
    const length = out.readUInt32BE(at), type = out.toString('latin1', at + 4, at + 8);
    if (type === 'tRNS') {
      for (let i = at + 8; i < at + 8 + length; i++) if (out[i] >= SOLID) out[i] = 255;
      out.writeUInt32BE(crc32(out.subarray(at + 4, at + 8 + length)), at + 8 + length);
    }
    if (type === 'IEND') break;
    at += 12 + length;
  }
  return out;
}

export async function renderAll(body) {
  const icon = async (size) => (await placed(body, size, BODY)).png({ compressionLevel: 9, adaptiveFiltering: true }).toBuffer();
  const palette = async (size) => solidPalette(await (await placed(body, size, BODY)).png({ palette: true, colours: 256, effort: 10, compressionLevel: 9 }).toBuffer());
  let logo = await palette(192);
  if (logo.length >= LOGO_LIMIT) logo = await palette(144);
  return { 'icon-192.png': await icon(192), 'icon-512.png': await icon(512), 'apple-touch-icon.png': await touchIcon(body), logo };
}

async function main(argv) {
  const opt = {};
  for (let i = 0; i < argv.length; i += 2) {
    if (!['--dev', '--prod', '--out'].includes(argv[i]) || !argv[i + 1]) throw new Error('usage: --dev <orange.png> --prod <raspberry.png> [--out <root>]');
    opt[argv[i].slice(2)] = argv[i + 1];
  }
  if (!opt.dev || !opt.prod) throw new Error('--dev and --prod are required');
  const root = path.resolve(opt.out ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '..'));
  for (const [environment, source, icons, logoName] of [['dev', opt.dev, 'apps/pwa/pwa/icons', 'loan-manager-logo-dev-orange.png'], ['prod', opt.prod, 'apps/pwa/pwa/icons-prod', 'loan-manager-logo-prod-pink.png']]) {
    const body = await cleanSource(source), files = await renderAll(body);
    mkdirSync(path.join(root, icons), { recursive: true }); mkdirSync(path.join(root, 'apps/pwa/src/assets'), { recursive: true });
    for (const name of ['icon-192.png', 'icon-512.png', 'apple-touch-icon.png']) writeFileSync(path.join(root, icons, name), files[name]);
    writeFileSync(path.join(root, 'apps/pwa/src/assets', logoName), files.logo);
    const hex = '#' + body.base.map((c) => c.toString(16).padStart(2, '0')).join('');
    process.stdout.write(`${environment}: removed ${body.removed.strays} px outside the body; body ${body.removed.crop[2]}x${body.removed.crop[3]} at ${body.removed.crop[0]},${body.removed.crop[1]}; base ${hex}; ` +
      Object.entries(files).map(([n, b]) => `${n === 'logo' ? logoName : n} ${b.length} B`).join(', ') + '\n');
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((e) => { process.stderr.write(`generate-app-icons: ${e.message}\n`); process.exit(1); });
}

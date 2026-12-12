import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import sharp from 'sharp';
import opentype from 'opentype.js';

const require = createRequire(import.meta.url);
const PREVIEW_SIDE = 500;

// ── marca d'água em vetor (sem depender de fontes instaladas no computador) ──
function textPath(text, size) {
  const fontFile = require.resolve('@fontsource/plus-jakarta-sans/files/plus-jakarta-sans-latin-800-normal.woff');
  return fs.readFile(fontFile).then((buf) => {
    const font = opentype.parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
    const p = font.getPath(text, 0, 0, size, { letterSpacing: 0.08 });
    const bb = p.getBoundingBox();
    return { d: p.toPathData(2), w: bb.x2 - bb.x1, x1: bb.x1, y1: bb.y1, y2: bb.y2 };
  });
}

async function watermarkSvg(w, h, marca) {
  const size = Math.max(15, Math.round(Math.min(w, h) * 0.058));
  const t = await textPath(marca, size);
  const tileW = Math.round(t.w + size * 1.6);
  const tileH = Math.round(size * 3.1);
  const tx = (tileW - t.w) / 2 - t.x1;
  const ty = tileH / 2 - (t.y1 + t.y2) / 2;
  // Dois traços: contorno escuro + preenchimento claro → visível em fundo claro e escuro
  const glyph = `<path d="${t.d}" transform="translate(${tx.toFixed(1)} ${ty.toFixed(1)})"`;
  const tile = `${glyph} fill="none" stroke="#000" stroke-opacity=".42" stroke-width="${(size * 0.12).toFixed(2)}" stroke-linejoin="round"/>` +
               `${glyph} fill="#fff" fill-opacity=".62"/>`;
  // Duas linhas por telha; a de baixo fica deslocada meia telha (com cópia de cada lado para o texto não ser cortado)
  const row = (dx, dy) => `<g transform="translate(${dx} ${dy})">${tile}</g>`;
  const cell = row(0, 0) + row(tileW / 2, tileH) + row(-tileW / 2, tileH);
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">` +
    `<defs><pattern id="m" width="${tileW}" height="${tileH * 2}" patternUnits="userSpaceOnUse" patternTransform="rotate(-30 ${w / 2} ${h / 2})">` +
    `${cell}</pattern></defs><rect width="100%" height="100%" fill="url(#m)"/></svg>`
  );
}

export async function buildPreview(buf, marca = 'FORMATURA 2026') {
  const image = sharp(buf, { limitInputPixels: 50_000_000 });
  if ((await image.metadata()).format !== 'jpeg') throw new Error('O arquivo precisa ser JPEG.');
  const { data: resized, info } = await image.rotate()
    .resize({ width: PREVIEW_SIDE, height: PREVIEW_SIDE, fit: 'inside', withoutEnlargement: true })
    .toBuffer({ resolveWithObject: true });
  const watermark = await watermarkSvg(info.width, info.height, marca);
  const data = await sharp(resized).composite([{ input: watermark }]).jpeg({ quality: 74, mozjpeg: true }).toBuffer();
  return { data, info };
}

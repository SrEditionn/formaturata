#!/usr/bin/env node
// Prepara as fotos da formatura:
//   1) gera as prévias (≈500 px, marca d'água diagonal repetida) em fotos/previas/ e o fotos/catalogo.json
//   2) envia os ORIGINAIS para o armazenamento privado do Netlify (Netlify Blobs) — nunca para o GitHub
//
// Uso:  node preparar-fotos.mjs "C:\caminho\da\pasta-com-as-fotos" [--so-previas] [--otimizar] [--marca "TEXTO"]
// Envio: precisa de NETLIFY_SITE_ID e NETLIFY_AUTH_TOKEN (veja docs/FOTOS.md).

import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import opentype from 'opentype.js';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..');

const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const srcDir = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--marca');
const MARCA = (opt('--marca', 'FORMATURA 2026') || '').toUpperCase();
const SO_PREVIAS = flag('--so-previas');
const OTIMIZAR = flag('--otimizar'); // reduz o ORIGINAL enviado: lado maior 3600 px, qualidade 92 (arquivo bem menor)
const PREVIEW_SIDE = 500;

if (!srcDir) {
  console.error('Uso: node preparar-fotos.mjs <pasta-com-as-fotos> [--so-previas] [--otimizar] [--marca "TEXTO"]');
  process.exit(1);
}

import { existsSync } from 'node:fs';
if (!existsSync(path.join(repoRoot, 'netlify.toml'))) {
  console.error('✖ Este script precisa ficar na pasta "scripts" do repositório formaturata (a pasta acima dele deve ter o netlify.toml).');
  console.error('  Hoje ele está em: ' + here);
  console.error('  Baixe o repositório (git clone, branch fotos-formatura) e rode de dentro de formaturata\\scripts. Não copie só o arquivo.');
  process.exit(1);
}

const src = path.resolve(srcDir);
const rel = path.relative(repoRoot, src);
if (!rel.startsWith('..') && !path.isAbsolute(rel)) {
  console.error('✖ A pasta das fotos está DENTRO do repositório. Mova-a para fora (ex.: Documentos) para os originais não irem para o GitHub.');
  process.exit(1);
}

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

async function watermarkSvg(w, h) {
  const size = Math.max(15, Math.round(Math.min(w, h) * 0.058));
  const t = await textPath(MARCA, size);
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

// ── leitura da pasta ──
const naturalSort = (a, b) => a.localeCompare(b, 'pt-BR', { numeric: true, sensitivity: 'base' });
const entries = (await fs.readdir(src, { withFileTypes: true }))
  .filter((e) => e.isFile() && !e.name.startsWith('.'))
  .map((e) => e.name).sort(naturalSort);
const jpgs = entries.filter((n) => /\.jpe?g$/i.test(n));
const ignorados = entries.filter((n) => !/\.jpe?g$/i.test(n));
if (!jpgs.length) { console.error('✖ Nenhum arquivo .jpg/.jpeg encontrado em', src); process.exit(1); }
if (ignorados.length) console.warn(`⚠ Ignorando ${ignorados.length} arquivo(s) que não são JPG: ${ignorados.slice(0, 5).join(', ')}${ignorados.length > 5 ? '…' : ''}`);

const outDir = path.join(repoRoot, 'fotos', 'previas');
await fs.mkdir(outDir, { recursive: true });

const catalogo = [];
const originais = []; // { id, file, bytes }
const vistos = new Set();
let i = 0;
for (const name of jpgs) {
  i++;
  const buf = await fs.readFile(path.join(src, name));
  if (buf[0] !== 0xff || buf[1] !== 0xd8) { console.warn(`⚠ ${name} não é um JPEG válido — ignorada`); continue; }
  const id = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 12); // mesmo arquivo → mesmo id
  if (vistos.has(id)) { console.warn(`⚠ ${name} é idêntica a outra foto — ignorada`); continue; }
  vistos.add(id);

  const base = sharp(buf).rotate().resize({ width: PREVIEW_SIDE, height: PREVIEW_SIDE, fit: 'inside', withoutEnlargement: true });
  const { data: resized, info } = await base.toBuffer({ resolveWithObject: true });
  const wm = await watermarkSvg(info.width, info.height);
  await sharp(resized).composite([{ input: wm }]).jpeg({ quality: 74, mozjpeg: true }).toFile(path.join(outDir, id + '.jpg')); // sem EXIF/GPS
  
  let enviar = buf;
  if (OTIMIZAR) enviar = await sharp(buf).rotate().resize({ width: 3600, height: 3600, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 92, mozjpeg: true }).toBuffer();
  catalogo.push({ id, w: info.width, h: info.height, bytes: 0 });
  originais.push({ id, file: path.join(src, name), bytes: enviar.length, data: OTIMIZAR ? enviar : null });
  if (buf.length > 18 * 1024 * 1024) console.warn(`⚠ ${name} tem ${(buf.length / 1048576).toFixed(1)} MB — acima de ~18 MB o download pode falhar. Reduza essa foto.`);
  process.stdout.write(`\r  prévias: ${i}/${jpgs.length}`);
}
process.stdout.write('\n');

// remove prévias de fotos que saíram da pasta
const keep = new Set(catalogo.map((c) => c.id + '.jpg'));
for (const f of await fs.readdir(outDir)) if (f.endsWith('.jpg') && !keep.has(f)) await fs.unlink(path.join(outDir, f));

for (const c of catalogo) c.bytes = originais.find((o) => o.id === c.id).bytes;
const catalogoJson = { versao: 1, precoCentavos: 500, fotos: catalogo };
await fs.writeFile(path.join(repoRoot, 'fotos', 'catalogo.json'), JSON.stringify(catalogoJson));
const previasBytes = (await Promise.all(catalogo.map((c) => fs.stat(path.join(outDir, c.id + '.jpg'))))).reduce((s, x) => s + x.size, 0);
console.log(`✔ ${catalogo.length} prévias geradas (${(previasBytes / 1048576).toFixed(1)} MB) e fotos/catalogo.json atualizado.`);

if (SO_PREVIAS) { console.log('Pulando o envio dos originais (--so-previas).'); process.exit(0); }

// ── envio dos originais para o armazenamento privado ──
const siteID = process.env.NETLIFY_SITE_ID;
const token = process.env.NETLIFY_AUTH_TOKEN;
if (!siteID || !token) {
  console.error('\n✖ Faltam NETLIFY_SITE_ID e/ou NETLIFY_AUTH_TOKEN, então os originais NÃO foram enviados. Veja docs/FOTOS.md (passo 3).');
  process.exit(2);
}
const { getStore } = await import('@netlify/blobs');
const store = getStore({ name: 'fotos-originais', siteID, token, consistency: 'strong' });
const meta = getStore({ name: 'fotos-meta', siteID, token, consistency: 'strong' });

let enviados = 0, jaExistiam = 0;
for (const o of originais) {
  const existente = await store.getMetadata(o.id);
  if (existente && Number(existente.metadata?.bytes) === o.bytes) { jaExistiam++; continue; }
  await store.set(o.id, o.data || (await fs.readFile(o.file)), { metadata: { bytes: o.bytes } });
  enviados++;
  process.stdout.write(`\r  originais: ${enviados + jaExistiam}/${originais.length}`);
}
process.stdout.write('\n');
await meta.setJSON('catalogo', catalogoJson); // o servidor só aceita ids que estão aqui
console.log(`✔ Originais no armazenamento privado: ${enviados} enviados, ${jaExistiam} já estavam lá.`);
console.log('Próximo passo: faça commit/push de fotos/ (só prévias + catalogo.json) e o Netlify publica.');

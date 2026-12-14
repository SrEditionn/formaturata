// Servidor local de TESTE da página /musicas: código real das funções + armazenamento em memória
// + YouTube simulado (oEmbed e busca). Uso: node tests/dev-musicas.mjs [porta]
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../netlify/functions/_musicas/core.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.argv[2] || 8889);
const toml = fs.readFileSync(path.join(root, 'netlify.toml'), 'utf8');
const CSP = (toml.match(/for = "\/musicas\/\*"[\s\S]*?Content-Security-Policy = "([^"]+)"/) || [])[1];
const mem = () => { const m = new Map(); return { m,
  async getJSON(k) { return m.has(k) ? structuredClone(m.get(k)) : null; }, async setJSON(k, v) { m.set(k, structuredClone(v)); },
  async getStream(k) { return m.has(k) ? new Response(m.get(k)).body : null; }, async setBinary(k, b) { m.set(k, b); }, async delete(k) { m.delete(k); } }; };
const stores = { records: mem(), audio: mem() };
const fetchFn = async (url) => {
  const u = String(url);
  if (u.includes('/oembed')) return new Response(JSON.stringify({ title: 'Evidências (Ao Vivo)', author_name: 'Canal Oficial' }));
  if (u.includes('/youtube/v3/search')) return new Response(JSON.stringify({ items: [
    { id: { videoId: 'dQw4w9WgXcQ' }, snippet: { title: 'Evidências - Chitãozinho & Xororó', channelTitle: 'Canal Oficial' } },
    { id: { videoId: 'aaaaaaaaaaa' }, snippet: { title: 'Evidências (cover)', channelTitle: 'Outro canal' } }] }));
  if (u.includes('/youtube/v3/videos')) return new Response(JSON.stringify({ items: [{ id: 'dQw4w9WgXcQ', contentDetails: { duration: 'PT3M35S' } }, { id: 'aaaaaaaaaaa', contentDetails: { duration: 'PT4M1S' } }] }));
  throw new Error('rede ' + u);
};
const app = createApp({ stores, fetchFn, env: { MUSICAS_ADMIN_KEY: 'chave-admin', MUSICAS_YT_API_KEY: 'k' } });
const routes = { alunos: app.alunos, aluno: app.aluno, escolher: app.escolher, audio: app.audio, buscar: app.buscar, admin: app.admin };
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css' };

http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  try {
    const m = url.pathname.match(/^\/api\/musicas\/(\w+)$/);
    if (m && routes[m[1]]) {
      const chunks = []; for await (const c of req) chunks.push(c);
      const r = await routes[m[1]](new Request(url, { method: req.method, headers: req.headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks) }));
      const headers = {}; r.headers.forEach((v, k) => { headers[k] = v; });
      res.writeHead(r.status, headers); return res.end(Buffer.from(await r.arrayBuffer()));
    }
    if (url.pathname === '/__state') { res.setHeader('content-type', 'application/json'); return res.end(JSON.stringify({ records: Object.fromEntries([...stores.records.m].map(([k, v]) => [k, { ...v, tokenHash: undefined }])) })); }
    let p = url.pathname; if (p === '/musicas') p = '/musicas/index.html'; else if (p === '/musicas/admin') p = '/musicas/admin.html';
    const file = path.join(root, path.normalize(p));
    if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end('404'); }
    const hdr = { 'content-type': types[path.extname(file)] || 'application/octet-stream' }; if (p.startsWith('/musicas/') && CSP) hdr['content-security-policy'] = CSP;
    res.writeHead(200, hdr); fs.createReadStream(file).pipe(res);
  } catch (e) { console.error(e); res.writeHead(500); res.end('erro'); }
}).listen(PORT, () => console.log('dev-musicas em ' + PORT));

// Servidor local de TESTE: serve o site estático, aplica as regras do netlify.toml (redirects/CSP)
// e roda o código REAL das funções com armazenamento em memória e um Mercado Pago simulado.
// Uso: node tests/dev-server.mjs [porta]
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createApp } from '../netlify/functions/_fotos/core.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.argv[2] || 8888);
const SITE = `http://localhost:${PORT}`;
const SECRET = 'segredo-dev';
const toml = fs.readFileSync(path.join(root, 'netlify.toml'), 'utf8');
const CSP = (toml.match(/Content-Security-Policy = "([^"]+)"/) || [])[1];

const mem = () => { const m = new Map(); return { m,
  async getJSON(k) { return m.has(k) ? structuredClone(m.get(k)) : null; },
  async setJSON(k, v, o = {}) { if (o.onlyIfNew && m.has(k)) return { modified: false }; m.set(k, structuredClone(v)); return { modified: true }; },
  async getStream(k) { return m.has(k) ? new Response(m.get(k)).body : null; } }; };
const stores = { meta: mem(), orders: mem(), originals: mem() };
const catalogo = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/catalogo.json'), 'utf8'));
stores.meta.m.set('catalogo', catalogo);
for (const f of catalogo.fotos) stores.originals.m.set(f.id, Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), crypto.createHash('sha256').update(f.id).digest(), Buffer.alloc(150000, f.id.charCodeAt(0))]));

const prefs = new Map(), payments = new Map();
const mpFetch = async (url, opts = {}) => {
  const u = new URL(url); const out = (c, d) => new Response(JSON.stringify(d), { status: c });
  if (u.pathname === '/checkout/preferences') {
    const id = 'pref-' + (prefs.size + 1); prefs.set(id, JSON.parse(opts.body));
    return out(201, { id, init_point: `https://www.mercadopago.com.br/checkout/v1/redirect?pref_id=${id}` });
  }
  if (u.pathname === '/v1/payments/search') { const ref = u.searchParams.get('external_reference'); return out(200, { results: [...payments.values()].filter((p) => p.external_reference === ref) }); }
  const m = u.pathname.match(/^\/v1\/payments\/(\d+)$/);
  if (m) return payments.has(m[1]) ? out(200, payments.get(m[1])) : out(404, {});
  return out(404, {});
};
const app = createApp({ stores, fetchFn: mpFetch, env: { MP_FOTOS_ACCESS_TOKEN: 'TEST-x', MP_FOTOS_WEBHOOK_SECRET: SECRET, FOTOS_SITE_URL: SITE } });

const routes = { '/api/fotos/catalogo': app.catalogo, '/api/fotos/cupom': app.cupom, '/api/fotos/checkout': app.checkout, '/api/fotos/pedido': app.pedido, '/api/fotos/download': app.download, '/api/fotos/webhook': app.webhook };
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg' };

function signed(paymentId) {
  const reqId = crypto.randomUUID(), ts = String(Date.now());
  const v1 = crypto.createHmac('sha256', SECRET).update(`id:${paymentId};request-id:${reqId};ts:${ts};`).digest('hex');
  return new Request(`${SITE}/api/fotos/webhook?data.id=${paymentId}&type=payment`, { method: 'POST', headers: { 'x-signature': `ts=${ts},v1=${v1}`, 'x-request-id': reqId }, body: '{}' });
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, SITE);
  try {
    // Controles do simulador de Mercado Pago: /__pay?pref=pref-1&status=approved|pending|rejected&webhook=1
    if (url.pathname === '/__pay') {
      const pref = prefs.get(url.searchParams.get('pref')); const status = url.searchParams.get('status') || 'approved';
      const id = String(9000 + payments.size + 1); const it = pref.items[0];
      payments.set(id, { id: Number(id), status, external_reference: pref.external_reference, transaction_amount: it.quantity * it.unit_price, currency_id: 'BRL', payment_method_id: 'pix' });
      if (url.searchParams.get('webhook') === '1') await app.webhook(signed(id));
      res.setHeader('content-type', 'application/json'); return res.end(JSON.stringify({ back: pref.back_urls.success + `&payment_id=${id}&status=${status}&collection_status=${status}` }));
    }
    const h = routes[url.pathname];
    if (h) {
      const chunks = []; for await (const c of req) chunks.push(c);
      const r = await h(new Request(url, { method: req.method, headers: req.headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks) }));
      const headers = {}; r.headers.forEach((v, k) => { headers[k] = v; });
      if (r.headers.get('set-cookie')) headers['set-cookie'] = r.headers.get('set-cookie').replace('; Secure', ''); // http local
      res.writeHead(r.status, headers); return res.end(Buffer.from(await r.arrayBuffer()));
    }
    let p = url.pathname;
    if (p === '/fotos') p = '/fotos/index.html'; else if (p === '/fotos/pedido') p = '/fotos/pedido.html';
    // o servidor de teste usa prévias de mentira (tests/fixtures) no lugar das reais
    if (p === '/fotos/catalogo.json') p = '/tests/fixtures/catalogo.json'; else if (p.startsWith('/fotos/previas/')) p = '/tests/fixtures/previas/' + p.slice(15);
    const file = path.join(root, path.normalize(p).replace(/^(\.\.[/\\])+/, ''));
    if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end('404'); }
    const hdr = { 'content-type': types[path.extname(file)] || 'application/octet-stream' };
    if ((p.startsWith('/fotos/') || p.startsWith('/tests/fixtures/')) && CSP) hdr['content-security-policy'] = CSP;
    res.writeHead(200, hdr); fs.createReadStream(file).pipe(res);
  } catch (e) { console.error(e); res.writeHead(500); res.end('erro'); }
}).listen(PORT, () => console.log('dev-server em ' + SITE));

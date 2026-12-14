import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import sharp from 'sharp';
import { CHUNK_BYTES, createAdmin } from '../netlify/functions/_fotos/admin.mjs';
import { buildPreview } from '../scripts/fotos-imagem.mjs';
import { createApp } from '../netlify/functions/_fotos/core.mjs';

const SITE = 'https://ta3.example.app';
const SECRET = 'segredo-de-teste';
const A = 'aaaaaaaaaaaa', B = 'bbbbbbbbbbbb', C = 'cccccccccccc';

function memStore() {
  const m = new Map();
  const versions = new Map();
  return {
    m,
    async getJSON(k) { return m.has(k) ? structuredClone(m.get(k)) : null; },
    async getJSONEntry(k) { return m.has(k) ? { data: structuredClone(m.get(k)), etag: versions.get(k) } : null; },
    async setJSON(k, v, o = {}) {
      if ((o.onlyIfNew && m.has(k)) || (o.onlyIfMatch && versions.get(k) !== o.onlyIfMatch)) return { modified: false };
      m.set(k, structuredClone(v)); versions.set(k, crypto.randomUUID()); return { modified: true };
    },
    async set(k, v, options = {}) { return this.setJSON(k, v, options); },
    async delete(k) { m.delete(k); },
    async getBuffer(k) { return m.get(k) ?? null; },
    async getStream(k) {
      if (!m.has(k)) return null;
      return new Response(m.get(k)).body;
    },
  };
}

// Mercado Pago de mentira: guarda preferências e pagamentos como a API oficial devolveria
function fakeMP() {
  const st = { prefs: [], payments: new Map(), calls: [] };
  st.fetch = async (url, opts = {}) => {
    const u = new URL(url); st.calls.push(`${opts.method || 'GET'} ${u.pathname}`);
    const out = (code, data) => new Response(JSON.stringify(data), { status: code });
    if (u.pathname === '/checkout/preferences') {
      const body = JSON.parse(opts.body); const id = 'pref-' + (st.prefs.length + 1);
      st.prefs.push({ id, body });
      return out(201, { id, init_point: `https://mp.example/checkout?pref_id=${id}` });
    }
    if (u.pathname === '/v1/payments/search') {
      const ref = u.searchParams.get('external_reference');
      return out(200, { results: [...st.payments.values()].filter((p) => p.external_reference === ref) });
    }
    const m = u.pathname.match(/^\/v1\/payments\/(\d+)$/);
    if (m) return st.payments.has(m[1]) ? out(200, st.payments.get(m[1])) : out(404, { message: 'not found' });
    return out(404, {});
  };
  return st;
}

function setup() {
  const stores = { meta: memStore(), orders: memStore(), originals: memStore(), previews: memStore(), staging: memStore() };
  stores.meta.m.set('catalogo', { fotos: [A, B, C].map((id) => ({ id })) });
  for (const id of [A, B, C]) stores.originals.m.set(id, `JPG-ORIGINAL-${id}`);
  const mp = fakeMP();
  const app = createApp({
    stores, fetchFn: mp.fetch,
    env: { MP_FOTOS_ACCESS_TOKEN: 'TEST-token', MP_FOTOS_WEBHOOK_SECRET: SECRET, FOTOS_SITE_URL: SITE },
  });
  return { app, stores, mp };
}

const post = (path, body, headers = {}) => new Request(SITE + path, {
  method: 'POST', headers: { 'content-type': 'application/json', origin: SITE, ...headers }, body: JSON.stringify(body),
});
const get = (path, headers = {}) => new Request(SITE + path, { headers });
const cookieOf = (res) => (res.headers.get('set-cookie') || '').split(';')[0];

async function buy(ctx, ids) {
  const res = await ctx.app.checkout(post('/api/fotos/checkout', { ids }));
  assert.equal(res.status, 200);
  const data = await res.json();
  return { ...data, cookie: cookieOf(res) };
}

function signedWebhook(paymentId, { secret = SECRET, requestId = 'req-1', ts = '1700000000', type = 'payment' } = {}) {
  const manifest = `id:${paymentId};request-id:${requestId};ts:${ts};`;
  const v1 = crypto.createHmac('sha256', secret).update(manifest).digest('hex');
  return new Request(`${SITE}/api/fotos/webhook?data.id=${paymentId}&type=${type}`, {
    method: 'POST',
    headers: { 'x-signature': `ts=${ts},v1=${v1}`, 'x-request-id': requestId, 'content-type': 'application/json' },
    body: JSON.stringify({ type, data: { id: String(paymentId) } }),
  });
}

const pay = (ctx, orderId, over = {}) => {
  const p = { id: 9001, status: 'approved', external_reference: 'foto_' + orderId, transaction_amount: 10, currency_id: 'BRL', payment_method_id: 'pix', ...over };
  ctx.mp.payments.set(String(p.id), p);
  return p;
};

// ───────────────────────── valor e validação ─────────────────────────
test('duas fotos somam R$ 10,00 e o preço do navegador é ignorado', async () => {
  const ctx = setup();
  const res = await ctx.app.checkout(post('/api/fotos/checkout', { ids: [A, B], preco: 1, total: 1, amountCents: 1 }));
  const data = await res.json();
  assert.equal(data.totalCents, 1000);
  const item = ctx.mp.prefs[0].body.items[0];
  assert.equal(item.quantity * item.unit_price, 10);
  assert.equal(item.unit_price, 5);
  assert.equal(item.currency_id, 'BRL');
  assert.equal(ctx.mp.prefs[0].body.items.length, 1);
  assert.equal((await ctx.stores.orders.getJSON('o/' + data.orderId)).amountCents, 1000);
  assert.equal(ctx.mp.prefs[0].body.external_reference, 'foto_' + data.orderId);
  assert.equal(ctx.mp.prefs[0].body.notification_url, SITE + '/api/fotos/webhook');
  assert.ok(!ctx.mp.prefs[0].body.excluded_payment_methods, 'Pix não pode ser excluído');
  assert.ok(!JSON.stringify(ctx.mp.prefs[0].body).includes('"pix"'));
});

test('duplicatas são removidas antes de calcular o total', async () => {
  const ctx = setup();
  const data = await buy(ctx, [A, A, B, A]);
  assert.equal(data.count, 2);
  assert.equal(data.totalCents, 1000);
});

test('ids inválidos, desconhecidos ou lista vazia são recusados e nada é cobrado', async () => {
  const ctx = setup();
  for (const ids of [[], ['../../etc'], ['zzzzzzzzzzzz'], ['dddddddddddd'], [A, 'dddddddddddd'], 'abc', null]) {
    const res = await ctx.app.checkout(post('/api/fotos/checkout', { ids }));
    assert.equal(res.status, 400, JSON.stringify(ids));
  }
  assert.equal(ctx.mp.prefs.length, 0);
});

test('checkout recusa origem de outro site', async () => {
  const ctx = setup();
  const res = await ctx.app.checkout(post('/api/fotos/checkout', { ids: [A] }, { origin: 'https://golpe.example' }));
  assert.equal(res.status, 403);
});

// ───────────────────────── pendente bloqueia ─────────────────────────
test('pagamento pendente: mostra aguardando e BLOQUEIA o download', async () => {
  const ctx = setup();
  const o = await buy(ctx, [A, B]);
  pay(ctx, o.orderId, { status: 'pending' });

  const res = await ctx.app.pedido(get(`/api/fotos/pedido?o=${o.orderId}`, { cookie: o.cookie }));
  assert.equal((await res.json()).state, 'pending');

  const dl = await ctx.app.download(get(`/api/fotos/download?o=${o.orderId}&p=${A}`, { cookie: o.cookie }));
  assert.equal(dl.status, 402);
});

test('voltar do Mercado Pago com ?status=approved na URL não libera nada sozinho', async () => {
  const ctx = setup();
  const o = await buy(ctx, [A]);
  const res = await ctx.app.pedido(get(`/api/fotos/pedido?o=${o.orderId}&status=approved&collection_status=approved&payment_id=123456`, { cookie: o.cookie }));
  assert.equal((await res.json()).state, 'pending');
  const dl = await ctx.app.download(get(`/api/fotos/download?o=${o.orderId}&p=${A}&status=approved`, { cookie: o.cookie }));
  assert.equal(dl.status, 402);
});

test('pagamento recusado aparece como rejected e continua bloqueado', async () => {
  const ctx = setup();
  const o = await buy(ctx, [A]);
  pay(ctx, o.orderId, { status: 'rejected', transaction_amount: 5 });
  const res = await ctx.app.pedido(get(`/api/fotos/pedido?o=${o.orderId}`, { cookie: o.cookie }));
  const body = await res.json();
  assert.equal(body.state, 'rejected');
  assert.ok(body.retryUrl);
});

// ───────────────────────── pago libera só o escolhido ─────────────────────────
test('pedido pago libera somente as fotos escolhidas (webhook assinado)', async () => {
  const ctx = setup();
  const o = await buy(ctx, [A, B]);
  pay(ctx, o.orderId);
  const wh = await ctx.app.webhook(signedWebhook(9001));
  assert.equal(wh.status, 200);

  const st = await (await ctx.app.pedido(get(`/api/fotos/pedido?o=${o.orderId}`, { cookie: o.cookie }))).json();
  assert.equal(st.state, 'approved');

  for (const id of [A, B]) {
    const dl = await ctx.app.download(get(`/api/fotos/download?o=${o.orderId}&p=${id}`, { cookie: o.cookie }));
    assert.equal(dl.status, 200);
    assert.equal(await dl.text(), `JPG-ORIGINAL-${id}`);
    assert.match(dl.headers.get('content-disposition'), /attachment; filename="formatura-/);
    assert.equal(dl.headers.get('content-type'), 'image/jpeg');
  }
  // C existe no acervo, mas não foi comprada
  const nope = await ctx.app.download(get(`/api/fotos/download?o=${o.orderId}&p=${C}`, { cookie: o.cookie }));
  assert.equal(nope.status, 404);
  assert.notEqual(await nope.text(), `JPG-ORIGINAL-${C}`);
});

test('na volta do checkout, o servidor confirma na API oficial mesmo sem webhook', async () => {
  const ctx = setup();
  const o = await buy(ctx, [A, B]);
  pay(ctx, o.orderId);
  const st = await (await ctx.app.pedido(get(`/api/fotos/pedido?o=${o.orderId}&payment_id=9001`, { cookie: o.cookie }))).json();
  assert.equal(st.state, 'approved');
  assert.ok(ctx.mp.calls.some((c) => c.startsWith('GET /v1/payments/')));
});

// ───────────────────────── sessão do comprador ─────────────────────────
test('sem cookie/token, ou com token de outro pedido, não baixa nada', async () => {
  const ctx = setup();
  const o1 = await buy(ctx, [A]);
  const o2 = await buy(ctx, [B]);
  pay(ctx, o1.orderId, { id: 1001, transaction_amount: 5 });
  pay(ctx, o2.orderId, { id: 1002, transaction_amount: 5 });
  await ctx.app.webhook(signedWebhook(1001));
  await ctx.app.webhook(signedWebhook(1002));

  const semCookie = await ctx.app.download(get(`/api/fotos/download?o=${o1.orderId}&p=${A}`));
  assert.equal(semCookie.status, 404);
  const cookieDeOutro = await ctx.app.download(get(`/api/fotos/download?o=${o1.orderId}&p=${A}`, { cookie: o2.cookie }));
  assert.equal(cookieDeOutro.status, 404);
  const tokenDeOutro = await ctx.app.download(get(`/api/fotos/download?o=${o1.orderId}&p=${A}`, { 'x-order-token': o2.token }));
  assert.equal(tokenDeOutro.status, 404);
  // O pedido 2 não consegue pegar a foto do pedido 1
  const cruzado = await ctx.app.download(get(`/api/fotos/download?o=${o2.orderId}&p=${A}`, { cookie: o2.cookie }));
  assert.equal(cruzado.status, 404);
});

test('link privado: token no cabeçalho recupera o pedido e recria o cookie', async () => {
  const ctx = setup();
  const o = await buy(ctx, [A]);
  pay(ctx, o.orderId, { transaction_amount: 5 });
  await ctx.app.webhook(signedWebhook(9001));
  const res = await ctx.app.pedido(get(`/api/fotos/pedido?o=${o.orderId}`, { 'x-order-token': o.token }));
  assert.equal((await res.json()).state, 'approved');
  assert.match(res.headers.get('set-cookie'), /HttpOnly; Secure; SameSite=Lax/);
  const dl = await ctx.app.download(get(`/api/fotos/download?o=${o.orderId}&p=${A}`, { cookie: cookieOf(res) }));
  assert.equal(dl.status, 200);
});

test('não dá pra baixar escolhendo ids inválidos', async () => {
  const ctx = setup();
  const o = await buy(ctx, [A]);
  pay(ctx, o.orderId, { transaction_amount: 5 });
  await ctx.app.webhook(signedWebhook(9001));
  for (const p of ['../x', '', 'AAAAAAAAAAAA', A + 'a']) {
    const dl = await ctx.app.download(get(`/api/fotos/download?o=${o.orderId}&p=${encodeURIComponent(p)}`, { cookie: o.cookie }));
    assert.equal(dl.status, 404, p);
  }
});

// ───────────────────────── webhook ─────────────────────────
test('webhook com assinatura inválida, ausente ou de outro segredo → 401 e não libera', async () => {
  const ctx = setup();
  const o = await buy(ctx, [A, B]);
  pay(ctx, o.orderId);
  assert.equal((await ctx.app.webhook(signedWebhook(9001, { secret: 'errado' }))).status, 401);
  assert.equal((await ctx.app.webhook(new Request(`${SITE}/api/fotos/webhook?data.id=9001&type=payment`, { method: 'POST', body: '{}' }))).status, 401);
  // assinatura válida para outro data.id não serve
  const outra = signedWebhook(7777);
  const forjada = new Request(`${SITE}/api/fotos/webhook?data.id=9001&type=payment`, { method: 'POST', headers: outra.headers, body: '{}' });
  assert.equal((await ctx.app.webhook(forjada)).status, 401);
  assert.equal(await ctx.app._orderState(o.orderId), 'pending');
});

test('webhook sem segredo configurado falha fechado (500)', async () => {
  const ctx = setup();
  const app = createApp({ stores: ctx.stores, fetchFn: ctx.mp.fetch, env: { MP_FOTOS_ACCESS_TOKEN: 'x' } });
  assert.equal((await app.webhook(signedWebhook(1))).status, 500);
});

test('notificações repetidas não duplicam a liberação', async () => {
  const ctx = setup();
  const o = await buy(ctx, [A, B]);
  pay(ctx, o.orderId);
  let writes = 0;
  const orig = ctx.stores.orders.setJSON.bind(ctx.stores.orders);
  ctx.stores.orders.setJSON = async (k, v, op) => { const r = await orig(k, v, op); if (k.startsWith('p/') && r.modified) writes++; return r; };
  await Promise.all([1, 2, 3, 4, 5].map(() => ctx.app.webhook(signedWebhook(9001))));
  assert.equal(writes, 1);
  assert.equal(await ctx.app._orderState(o.orderId), 'approved');
});

test('valor, moeda ou referência diferentes NÃO liberam', async () => {
  for (const over of [{ transaction_amount: 5 }, { transaction_amount: 10.01 }, { currency_id: 'USD' }, { external_reference: 'outro-pedido-xx' }]) {
    const ctx = setup();
    const o = await buy(ctx, [A, B]);
    pay(ctx, o.orderId, over);
    await ctx.app.webhook(signedWebhook(9001));
    const st = await (await ctx.app.pedido(get(`/api/fotos/pedido?o=${o.orderId}`, { cookie: o.cookie }))).json();
    assert.notEqual(st.state, 'approved', JSON.stringify(over));
    const dl = await ctx.app.download(get(`/api/fotos/download?o=${o.orderId}&p=${A}`, { cookie: o.cookie }));
    assert.equal(dl.status, 402, JSON.stringify(over));
  }
});

test('pagamento de outro fluxo do site (sem pedido de foto) é ignorado com 200', async () => {
  const ctx = setup();
  pay(ctx, 'rifa-123', { id: 555 });
  const res = await ctx.app.webhook(signedWebhook(555));
  assert.equal(res.status, 200);
});

test('falha ao consultar o Mercado Pago no webhook devolve 500 para ele tentar de novo', async () => {
  const ctx = setup();
  const app = createApp({ stores: ctx.stores, env: { MP_FOTOS_ACCESS_TOKEN: 'x', MP_FOTOS_WEBHOOK_SECRET: SECRET }, fetchFn: async () => { throw new Error('rede'); } });
  assert.equal((await app.webhook(signedWebhook(1234))).status, 500);
});

test('reembolso revoga os downloads', async () => {
  const ctx = setup();
  const o = await buy(ctx, [A, B]);
  pay(ctx, o.orderId);
  await ctx.app.webhook(signedWebhook(9001));
  pay(ctx, o.orderId, { status: 'refunded' });
  await ctx.app.webhook(signedWebhook(9001, { requestId: 'req-2' }));
  const dl = await ctx.app.download(get(`/api/fotos/download?o=${o.orderId}&p=${A}`, { cookie: o.cookie }));
  assert.equal(dl.status, 402);
  const st = await (await ctx.app.pedido(get(`/api/fotos/pedido?o=${o.orderId}`, { cookie: o.cookie }))).json();
  assert.equal(st.state, 'refunded');
});

test('assinatura confere com o exemplo do formato oficial (id:..;request-id:..;ts:..;)', async () => {
  // vetor calculado de forma independente com openssl-like HMAC
  const manifest = 'id:123456;request-id:4ed4fa2b-0b31-42ec-a62f-ad793c486c59;ts:1781009491;';
  const v1 = crypto.createHmac('sha256', 'abc').update(manifest).digest('hex');
  const ctx = setup();
  const app = createApp({ stores: ctx.stores, fetchFn: ctx.mp.fetch, env: { MP_FOTOS_ACCESS_TOKEN: 'x', MP_FOTOS_WEBHOOK_SECRET: 'abc' } });
  const res = await app.webhook(new Request(`${SITE}/api/fotos/webhook?data.id=123456&type=payment`, {
    method: 'POST',
    headers: { 'x-signature': `ts=1781009491,v1=${v1}`, 'x-request-id': '4ed4fa2b-0b31-42ec-a62f-ad793c486c59' }, body: '{}',
  }));
  assert.equal(res.status, 200); // assinatura aceita (pagamento 123456 não existe → ignorado)
});

test('cupom altera o valor do pagamento e preserva o download por pedido', async () => {
  const ctx = setup();
  ctx.stores.meta.m.set('cupons', [{ code: 'TURMA20', active: true, kind: 'percent', value: 20 }]);
  const quote = await ctx.app.cupom(post('/api/fotos/cupom', { ids: [A, B], cupom: 'turma20' }));
  assert.equal((await quote.json()).totalCents, 800);
  assert.equal((await ctx.app.checkout(post('/api/fotos/checkout', { ids: [A, B], cupom: 'TURMA20', totalComCupom: 801 }))).status, 409);
  const res = await ctx.app.checkout(post('/api/fotos/checkout', { ids: [A, B], cupom: 'TURMA20', totalComCupom: 800, total: 1 }));
  const { orderId } = await res.json();
  assert.equal(ctx.mp.prefs[0].body.items[0].unit_price, 8);
  pay(ctx, orderId, { transaction_amount: 8 });
  await ctx.app.webhook(signedWebhook(9001));
  const headers = { cookie: cookieOf(res) };
  assert.equal((await ctx.app.download(get('/api/fotos/download?o=' + orderId + '&p=' + A, headers))).status, 200);
  assert.equal((await ctx.app.download(get('/api/fotos/download?o=' + orderId + '&p=' + C, headers))).status, 404);
});

test('cupom inativo e código de um checkout não criam pagamento indevido', async () => {
  const ctx = setup();
  assert.equal((await ctx.app.checkout(post('/api/fotos/checkout', { ids: [A], cupom: 'TURMA20' }))).status, 400);
  ctx.stores.meta.m.set('cupons', [{ code: 'PESSOA1', active: true, single: true, kind: 'fixed', value: 100 }]);
  const req = () => post('/api/fotos/checkout', { ids: [A], cupom: 'PESSOA1' });
  const results = await Promise.all([ctx.app.checkout(req()), ctx.app.checkout(req())]);
  assert.deepEqual(results.map(result => result.status).sort(), [200, 409]);
  assert.equal((await ctx.app.checkout(req())).status, 400);
});

test('painel protege os cupons e publica somente a prévia marcada sem alterar o original', async () => {
  const ctx = setup();
  const secret = 'uma-senha-longa-para-este-teste';
  const admin = createAdmin({ stores: ctx.stores, secret, buildPreview });
  const api = '/api/fotos/admin?acao=';
  const coupon = { code: 'AMIGO', active: true, kind: 'fixed', value: 100 };
  assert.equal((await admin(post(api + 'cupom', coupon))).status, 401);
  const login = await admin(post(api + 'entrar', { token: secret }));
  assert.equal(login.status, 200);
  const headers = { cookie: cookieOf(login) };
  assert.equal((await admin(post(api + 'cupom', coupon, { ...headers, origin: 'https://example.net' }))).status, 403);
  assert.equal((await admin(post(api + 'cupom', coupon, headers))).status, 200);
  assert.equal((await (await admin(get(api + 'dados', headers))).json()).cupons.some(c => c.code === 'AMIGO' && c.active), true);

  const jpeg = await sharp({ create: { width: 900, height: 600, channels: 3, background: '#dddddd' } }).jpeg().toBuffer();
  const original = Buffer.concat([jpeg, Buffer.alloc(CHUNK_BYTES)]);
  const uploadId = 'a'.repeat(32);
  const details = { parts: 2, size: original.length };
  const missing = await admin(post(api + 'publicar&id=' + uploadId, details, headers));
  assert.equal(missing.status, 409);
  for (let i = 0; i < details.parts; i++) {
    const part = original.subarray(i * CHUNK_BYTES, (i + 1) * CHUNK_BYTES);
    const sent = await admin(new Request(SITE + api + 'parte&id=' + uploadId + '&parte=' + i, {
      method: 'POST', headers: { ...headers, origin: SITE }, body: part,
    }));
    assert.equal(sent.status, 200);
  }
  const published = await admin(post(api + 'publicar&id=' + uploadId, details, headers));
  assert.equal(published.status, 200);
  const cats = await (await ctx.app.catalogo(get('/api/fotos/catalogo'))).json();
  assert.equal(cats.fotos.length, 4);
  const photo = cats.fotos.at(-1);
  assert.deepEqual([photo.w, photo.h, photo.painel], [500, 333, true]);
  assert.deepEqual(Buffer.from(ctx.stores.originals.m.get(photo.id)), original);
  const image = await ctx.app.previa(get('/api/fotos/previa?p=' + photo.id));
  assert.equal(image.status, 200);
  const preview = Buffer.from(await image.arrayBuffer());
  assert.equal((await sharp(preview).metadata()).width, 500);
  const { data } = await sharp(preview).raw().toBuffer({ resolveWithObject: true });
  assert.ok(data.some(value => value < 200) && data.some(value => value > 230));
  assert.equal(ctx.stores.staging.m.size, 0);
});

test('presente de 100% libera apenas as fotos escolhidas e pode ser resgatado uma vez', async () => {
  const ctx = setup();
  const admin = createAdmin({ stores: ctx.stores, secret: 'S9q4Hx', buildPreview });
  const login = await admin(post('/api/fotos/admin?acao=entrar', { token: 'S9q4Hx' }));
  assert.equal(login.status, 200);
  const grant = await admin(post('/api/fotos/admin?acao=presente', { ids: [A, B] }, { cookie: cookieOf(login) }));
  assert.equal(grant.status, 200);
  const { code } = await grant.json();
  assert.match(code, /^P-[A-F0-9]{20}$/);
  const key = '1'.repeat(64);
  const other = '2'.repeat(64);
  const quote = await ctx.app.cupom(post('/api/fotos/cupom', { ids: [], cupom: code, resgate: key }));
  assert.deepEqual((await quote.json()).giftPhotos, [A, B]);
  const checkout = (ids, resgate) => ctx.app.checkout(post('/api/fotos/checkout', { ids, cupom: code, resgate, totalComCupom: 0 }));
  assert.equal((await checkout([A, C], key)).status, 400);
  assert.equal((await checkout([A, B])).status, 400);
  const responses = await Promise.all([checkout([A, B], key), checkout([A, B], other)]);
  assert.equal(responses.filter(res => res.ok).length, 1);
  const i = responses.findIndex(res => res.ok);
  const winner = responses[i];
  const activeKey = i === 0 ? key : other;
  const lostKey = i === 0 ? other : key;
  const gift = await winner.json();
  assert.equal(gift.free, true);
  assert.equal(ctx.mp.prefs.length, 0);
  assert.equal(ctx.mp.calls.length, 0);
  assert.equal((await checkout([A, B], lostKey)).status, 400);
  assert.equal((await (await checkout([A, B], activeKey)).json()).orderId, gift.orderId);
  const options = { cookie: cookieOf(winner) };
  const receipt = await ctx.app.pedido(get('/api/fotos/pedido?o=' + gift.orderId, options));
  const data = await receipt.json();
  assert.deepEqual([data.state, data.totalCents, data.gift], ['approved', 0, true]);
  assert.equal((await ctx.app.download(get('/api/fotos/download?o=' + gift.orderId + '&p=' + B, options))).status, 200);
  assert.equal((await ctx.app.download(get('/api/fotos/download?o=' + gift.orderId + '&p=' + C, options))).status, 404);
});

test('senha curta tem limite de tentativas e sair invalida a sessão no servidor', async () => {
  const ctx = setup();
  let now = Date.now();
  const admin = createAdmin({ stores: ctx.stores, secret: 'Q2ht7Y', now: () => now });
  const api = '/api/fotos/admin?acao=';
  for (let i = 0; i < 12; i++) {
    assert.equal((await admin(post(api + 'entrar', { token: 'senha-errada' }))).status, 401);
  }
  assert.equal((await admin(post(api + 'entrar', { token: 'Q2ht7Y' }))).status, 429);
  now += 10 * 60 * 1000;
  const login = await admin(post(api + 'entrar', { token: 'Q2ht7Y' }));
  assert.equal(login.status, 200);
  const headers = { cookie: cookieOf(login) };
  assert.equal((await admin(get(api + 'dados', headers))).status, 200);
  assert.equal((await admin(post(api + 'sair', {}, headers))).status, 200);
  assert.equal((await admin(get(api + 'dados', headers))).status, 401);
});

test('substituir e retirar fotos afeta só novos pedidos e preserva downloads já comprados', async () => {
  const ctx = setup();
  const purchase = await buy(ctx, [A, B]);
  pay(ctx, purchase.orderId);
  await ctx.app.webhook(signedWebhook(9001));
  const admin = createAdmin({ stores: ctx.stores, secret: 'H7w9sY', buildPreview });
  const api = '/api/fotos/admin?acao=';
  const login = await admin(post(api + 'entrar', { token: 'H7w9sY' }));
  const headers = { cookie: cookieOf(login) };
  const fromGallery = async () => (await (await ctx.app.catalogo(get('/api/fotos/catalogo'))).json()).fotos.map(photo => photo.id);
  assert.equal((await admin(post(api + 'retirar-foto', { id: B }))).status, 401);

  const jpg = await sharp({ create: { width: 640, height: 800, channels: 3, background: '#cccccc' } }).jpeg().toBuffer();
  const pending = 'b'.repeat(32);
  const payload = { parts: 1, size: jpg.length, replaces: A };
  const send = async () => admin(post(api + 'publicar&id=' + pending, payload, headers));
  assert.equal((await send()).status, 409);
  assert.deepEqual(await fromGallery(), [A, B, C]);
  assert.equal((await admin(new Request(SITE + api + 'parte&id=' + pending + '&parte=0', {
    method: 'POST', headers: { ...headers, origin: SITE }, body: jpg,
  }))).status, 200);
  assert.equal((await send()).status, 200);
  const newId = crypto.createHash('sha256').update(jpg).digest('hex').slice(0, 12);
  assert.deepEqual(await fromGallery(), [newId, B, C]);
  assert.equal((await admin(post(api + 'retirar-foto', { id: B }, headers))).status, 200);
  assert.deepEqual(await fromGallery(), [newId, C]);
  for (const id of [A, B]) {
    assert.equal((await ctx.app.checkout(post('/api/fotos/checkout', { ids: [id] }))).status, 400);
    assert.equal((await ctx.app.download(get('/api/fotos/download?o=' + purchase.orderId + '&p=' + id, { cookie: purchase.cookie }))).status, 200);
  }
  assert.equal((await buy(ctx, [newId])).totalCents, 500);
});

// Núcleo da página /fotos: pedido, checkout, confirmação, webhook e download.
// Tudo recebe as dependências por parâmetro (armazenamento, fetch, variáveis),
// assim os testes rodam sem rede e as funções do Netlify ficam finas.

import crypto from 'node:crypto';

import { PHOTO_ID_RE, PRICE_CENTS, quoteOrder, readCatalog } from './ofertas.mjs';

export { PRICE_CENTS };
export const MAX_PHOTOS = 150;

const ORDER_ID_RE = /^[A-Za-z0-9_-]{16}$/;
const REF_PREFIX = 'foto_'; // marca os pagamentos das fotos (o financeiro ignora esse prefixo)
const PAYMENT_ID_RE = /^\d{3,20}$/;
const COOKIE_MAX_AGE = 60 * 60 * 24 * 30;

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

function safeEqual(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

function json(status, data, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-robots-tag': 'noindex, nofollow, noarchive',
      ...extraHeaders,
    },
  });
}

function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

function orderCookie(orderId, token) {
  return `fo_${orderId}=${token}; Path=/api/fotos; Max-Age=${COOKIE_MAX_AGE}; HttpOnly; Secure; SameSite=Lax`;
}

export function createApp({ stores, env = {}, fetchFn = fetch, now = () => Date.now() }) {
  const { meta, orders, originals } = stores;

  // ───────────── Mercado Pago ─────────────
  const mpBase = () => env.MP_API_BASE || 'https://api.mercadopago.com';

  async function mp(path, { method = 'GET', body, headers = {} } = {}) {
    const token = env.MP_FOTOS_ACCESS_TOKEN;
    if (!token) throw Object.assign(new Error('MP_FOTOS_ACCESS_TOKEN não configurado'), { config: true });
    const res = await fetchFn(mpBase() + path, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...headers },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(9000),
    });
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { /* resposta não-JSON */ }
    if (!res.ok) throw Object.assign(new Error(`Mercado Pago HTTP ${res.status}`), { status: res.status, data });
    return data;
  }

  const getPayment = (id) => mp(`/v1/payments/${encodeURIComponent(id)}`);
  const searchPayments = (ref) =>
    mp(`/v1/payments/search?external_reference=${encodeURIComponent(ref)}&sort=date_created&criteria=desc&limit=20`);

  // ───────────── Pedidos ─────────────
  const getOrder = (id) => (ORDER_ID_RE.test(id || '') ? orders.getJSON('o/' + id) : null);

  async function orderState(id, giftCode) {
    if (giftCode) return (await orders.getJSON('cupom/' + giftCode))?.orderId === id ? 'approved' : 'pending';
    const [paid, revoked] = await Promise.all([orders.getJSON('p/' + id), orders.getJSON('r/' + id)]);
    if (paid && revoked) return 'refunded';
    if (paid) return 'approved';
    return 'pending';
  }

  // Autenticação do comprador: cookie de sessão do pedido OU cabeçalho com o token do link privado.
  async function authenticate(req, orderId) {
    const order = await getOrder(orderId);
    if (!order) return null;
    const cookies = parseCookies(req.headers.get('cookie'));
    const token = req.headers.get('x-order-token') || cookies['fo_' + orderId] || '';
    if (!token || !safeEqual(sha256(token), order.tokenHash)) return null;
    return { order, token, viaHeader: !!req.headers.get('x-order-token') };
  }

  // Regra única de liberação. Só aprova se pedido, valor e moeda baterem com o que o servidor registrou.
  async function reconcile(order, payment) {
    if (order.giftCode || !payment || String(payment.external_reference || '') !== REF_PREFIX + order.id) return { applied: false, reason: 'referencia' };
    const cents = Math.round(Number(payment.transaction_amount) * 100);
    if (payment.currency_id !== 'BRL' || cents !== order.amountCents) {
      console.warn('[fotos] pagamento não confere com o pedido', order.id, payment.id, cents, payment.currency_id);
      return { applied: false, reason: 'valor' };
    }
    const st = payment.status;
    if (st === 'approved') {
      const r = await orders.setJSON('p/' + order.id, { paymentId: String(payment.id), at: now() }, { onlyIfNew: true });
      return { applied: true, first: r.modified !== false };
    }
    if (st === 'refunded' || st === 'charged_back') {
      const paid = await orders.getJSON('p/' + order.id);
      if (paid && String(paid.paymentId) === String(payment.id)) {
        await orders.setJSON('r/' + order.id, { paymentId: String(payment.id), status: st, at: now() }, { onlyIfNew: true });
        return { applied: true, revoked: true };
      }
    }
    return { applied: false, reason: 'status:' + st };
  }

  async function readQuote(req, autoGift = false) {
    if (req.method !== 'POST') return failure(405, { error: 'metodo' });
    const origin = req.headers.get('origin');
    if (origin) {
      let same = false;
      try { same = new URL(origin).host === new URL(req.url).host; } catch { /* inválido */ }
      if (!same) return failure(403, { error: 'origem' });
    }
    if (!(req.headers.get('content-type') || '').includes('application/json')) return failure(415, { error: 'formato' });

    let body;
    try { body = await req.json(); } catch { return failure(400, { error: 'json' }); }
    if (!body || !Array.isArray(body.ids)) return failure(400, { error: 'ids' });
    if (body.ids.length > 1000) return failure(400, { error: 'muitas_fotos' });

    // Valida o formato, remove duplicatas e ignora qualquer preço enviado pelo navegador
    const ids = [...new Set(body.ids.map(String))];
    if (!ids.length && (!autoGift || !body.cupom)) return failure(400, { error: 'sem_fotos' });
    if (ids.length > MAX_PHOTOS) return failure(400, { error: 'muitas_fotos' });
    if (!ids.every((i) => PHOTO_ID_RE.test(i))) return failure(400, { error: 'foto_invalida' });

    const redeemToken = typeof body.resgate === 'string' && /^[0-9a-f]{64}$/.test(body.resgate) ? body.resgate : undefined;
    const redeemHash = redeemToken ? sha256(redeemToken) : undefined;
    const quote = await quoteOrder(stores, ids, body.cupom, { autoGift, redeemHash });
    if (quote.error) return failure(400, quote);
    if (body.totalComCupom !== undefined && quote.amountCents !== body.totalComCupom) {
      return failure(409, { error: 'cupom_valor_alterado' });
    }
    return { ids, ...quote, redeemToken, redeemHash };
  }

  function failure(status, data) { return { response: json(status, data) }; }

  async function cupom(req) {
    const quote = await readQuote(req, true);
    if (quote.response) return quote.response;
    return json(200, {
      totalCents: quote.amountCents,
      discountCents: quote.discountCents,
      code: quote.coupon?.code,
      ...(quote.coupon?.kind === 'gift' ? { giftPhotos: quote.ids } : {}),
    });
  }

  async function catalogo(req) {
    if (req.method !== 'GET') return json(405, { error: 'metodo' });
    return json(200, await readCatalog(meta));
  }

  async function previa(req) {
    if (req.method !== 'GET') return json(405, { error: 'metodo' });
    const id = new URL(req.url).searchParams.get('p');
    const stream = PHOTO_ID_RE.test(id || '') ? await stores.previews.getStream(id) : null;
    if (!stream) return json(404, { error: 'nao_encontrado' });
    return new Response(stream, { headers: {
      'content-type': 'image/jpeg',
      'cache-control': 'public, max-age=31536000, immutable',
      'x-robots-tag': 'noindex, nofollow, noarchive',
      'x-content-type-options': 'nosniff',
    } });
  }

  async function redeemGift({ ids, coupon, claim, redeemToken, redeemHash }) {
    if (!redeemHash) return json(400, { error: 'presente_sessao' });
    const key = 'cupom/' + coupon.code;
    let orderId = claim?.orderId;
    if (!orderId) {
      orderId = crypto.randomBytes(12).toString('base64url');
      await orders.setJSON('o/' + orderId, {
        id: orderId, tokenHash: redeemHash, ids, amountCents: 0, currency: 'BRL',
        giftCode: coupon.code, createdAt: now(),
      });
      const reserved = await orders.setJSON(key, { orderId, redeemHash, at: now() }, { onlyIfNew: true });
      if (!reserved.modified) {
        const existing = await orders.getJSON(key);
        if (existing?.redeemHash !== redeemHash) return json(409, { error: 'cupom_invalido' });
        orderId = existing.orderId;
      }
    }
    return json(200, { orderId, token: redeemToken, free: true, totalCents: 0 },
      { 'set-cookie': orderCookie(orderId, redeemToken) });
  }

  async function checkout(req) {
    const quote = await readQuote(req);
    if (quote.response) return quote.response;
    if (quote.coupon?.kind === 'gift') return redeemGift(quote);
    const { ids, amountCents, discountCents, coupon } = quote;
    const count = ids.length;
    const orderId = crypto.randomBytes(12).toString('base64url');
    const token = crypto.randomBytes(32).toString('base64url');
    const site = (env.FOTOS_SITE_URL || env.URL || new URL(req.url).origin).replace(/\/$/, '');
    const back = `${site}/fotos/pedido?o=${orderId}`;

    let pref;
    try {
      pref = await mp('/checkout/preferences', {
        method: 'POST',
        headers: { 'X-Idempotency-Key': orderId },
        body: {
          items: [{
            id: 'fotos-formatura',
            title: count === 1 ? 'Foto da Formatura' : `Fotos da Formatura (${count})`,
            quantity: discountCents ? 1 : count,
            unit_price: (discountCents ? amountCents : PRICE_CENTS) / 100,
            currency_id: 'BRL',
          }],
          external_reference: REF_PREFIX + orderId,
          back_urls: { success: back, pending: back, failure: back },
          auto_return: 'approved',
          notification_url: `${site}/api/fotos/webhook`,
          statement_descriptor: 'FORMATURA',
          // Pix, cartão e saldo ficam ativos; boleto e caixa eletrônico são tirados (demoram dias).
          payment_methods: { excluded_payment_types: [{ id: 'ticket' }, { id: 'atm' }], installments: 1 },
          expires: true,
          expiration_date_to: new Date(now() + 3 * 24 * 3600 * 1000).toISOString(),
        },
      });
    } catch (e) {
      console.error('[fotos] falha ao criar checkout:', e.message, JSON.stringify(e.data || {}).slice(0, 500));
      return json(502, { error: e.config ? 'config' : 'checkout' });
    }
    if (!pref?.init_point) return json(502, { error: 'checkout' });

    await orders.setJSON('o/' + orderId, {
      id: orderId,
      tokenHash: sha256(token),
      ids,
      amountCents,
      discountCents,
      ...(coupon ? { coupon: coupon.code } : {}),
      currency: 'BRL',
      preferenceId: pref.id,
      initPoint: pref.init_point,
      createdAt: now(),
    });

    if (coupon?.single) {
      const claim = await orders.setJSON('cupom/' + coupon.code, { orderId, at: now() }, { onlyIfNew: true });
      if (!claim.modified) return json(409, { error: 'cupom_invalido' });
    }

    return json(200, { orderId, token, url: pref.init_point, count, totalCents: amountCents },
      { 'set-cookie': orderCookie(orderId, token) });
  }

  // ───────────── GET /api/fotos/pedido?o=ID[&payment_id=N] ─────────────
  async function pedido(req) {
    if (req.method !== 'GET') return json(405, { error: 'metodo' });
    const url = new URL(req.url);
    const auth = await authenticate(req, url.searchParams.get('o'));
    if (!auth) return json(404, { error: 'nao_encontrado' });
    const { order } = auth;

    let state = await orderState(order.id, order.giftCode);
    let rejected = false;
    if (state === 'pending') {
      // Confirma na API oficial. O que veio na URL de retorno é só uma dica de onde olhar.
      try {
        const hint = url.searchParams.get('payment_id') || url.searchParams.get('collection_id');
        const list = [];
        if (hint && PAYMENT_ID_RE.test(hint)) list.push(await getPayment(hint));
        const found = await searchPayments(REF_PREFIX + order.id);
        list.push(...(found?.results || []));
        for (const p of list) await reconcile(order, p);
        state = await orderState(order.id, order.giftCode);
        rejected = state === 'pending' && list.length > 0 &&
          list.every((p) => p.status === 'rejected' || p.status === 'cancelled');
      } catch (e) {
        console.warn('[fotos] não consegui consultar o Mercado Pago agora:', e.message);
      }
    }

    const body = {
      orderId: order.id,
      state: rejected ? 'rejected' : state, // pending | approved | rejected | refunded
      count: order.ids.length,
      totalCents: order.amountCents,
      photos: order.ids,
      ...(order.giftCode ? { gift: true } : {}),
    };
    if (state === 'pending') body.retryUrl = order.initPoint;
    const headers = auth.viaHeader ? { 'set-cookie': orderCookie(order.id, auth.token) } : {};
    return json(200, body, headers);
  }

  // ───────────── GET /api/fotos/download?o=ID&p=FOTO ─────────────
  async function download(req) {
    if (req.method !== 'GET') return json(405, { error: 'metodo' });
    const url = new URL(req.url);
    const photoId = url.searchParams.get('p') || '';
    const auth = await authenticate(req, url.searchParams.get('o'));
    if (!auth) return json(404, { error: 'nao_encontrado' });
    const { order } = auth;

    if ((await orderState(order.id, order.giftCode)) !== 'approved') return json(402, { error: 'pagamento_nao_confirmado' });
    const index = order.ids.indexOf(photoId);
    if (!PHOTO_ID_RE.test(photoId) || index < 0) return json(404, { error: 'foto_nao_pertence_ao_pedido' });

    const stream = await originals.getStream(photoId);
    if (!stream) return json(404, { error: 'arquivo_indisponivel' });
    return new Response(stream, {
      status: 200,
      headers: {
        'content-type': 'image/jpeg',
        'content-disposition': `attachment; filename="formatura-${String(index + 1).padStart(2, '0')}-${photoId.slice(0, 6)}.jpg"`,
        'cache-control': 'private, no-store',
        'x-robots-tag': 'noindex, nofollow, noarchive',
        'x-content-type-options': 'nosniff',
      },
    });
  }

  // ───────────── POST /api/fotos/webhook ─────────────
  function verifySignature(req, dataIdFromQuery) {
    const secret = env.MP_FOTOS_WEBHOOK_SECRET;
    if (!secret) return 'config';
    const header = req.headers.get('x-signature') || '';
    let ts = '', v1 = '';
    for (const part of header.split(',')) {
      const [k, v] = part.split('=').map((s) => (s || '').trim());
      if (k === 'ts') ts = v; else if (k === 'v1') v1 = v;
    }
    if (!ts || !v1) return 'invalida';
    let manifest = '';
    if (dataIdFromQuery) manifest += `id:${String(dataIdFromQuery).toLowerCase()};`;
    const reqId = req.headers.get('x-request-id');
    if (reqId) manifest += `request-id:${reqId};`;
    manifest += `ts:${ts};`;
    const expected = crypto.createHmac('sha256', secret).update(manifest).digest('hex');
    return safeEqual(expected, v1) ? 'ok' : 'invalida';
  }

  async function webhook(req) {
    if (req.method !== 'POST') return json(405, { error: 'metodo' });
    const url = new URL(req.url);
    const dataId = url.searchParams.get('data.id') || url.searchParams.get('id');

    const sig = verifySignature(req, url.searchParams.get('data.id'));
    if (sig === 'config') { console.error('[fotos] MP_FOTOS_WEBHOOK_SECRET não configurado'); return json(500, { error: 'config' }); }
    if (sig !== 'ok') return json(401, { error: 'assinatura' });

    let payload = {};
    try { payload = JSON.parse(await req.text()); } catch { /* corpo vazio */ }
    const type = url.searchParams.get('type') || url.searchParams.get('topic') || payload.type || payload.topic;
    const paymentId = String(dataId || payload?.data?.id || '');
    if (type !== 'payment' || !PAYMENT_ID_RE.test(paymentId)) return json(200, { ok: true, ignored: true });

    let payment;
    try {
      payment = await getPayment(paymentId);
    } catch (e) {
      if (e.status === 404) return json(200, { ok: true, ignored: true });
      console.error('[fotos] webhook: erro consultando pagamento', e.message);
      return json(500, { error: 'tente_de_novo' }); // o Mercado Pago repete a notificação
    }
    const ref = String(payment?.external_reference || '');
    const order = ref.startsWith(REF_PREFIX) ? await getOrder(ref.slice(REF_PREFIX.length)) : null;
    if (!order) return json(200, { ok: true, ignored: true }); // pagamento de outro fluxo do site (financeiro etc.)

    try {
      const r = await reconcile(order, payment);
      return json(200, { ok: true, applied: r.applied });
    } catch (e) {
      console.error('[fotos] webhook: erro ao registrar', e.message);
      return json(500, { error: 'tente_de_novo' });
    }
  }

  return { checkout, pedido, download, webhook, cupom, catalogo, previa, _reconcile: reconcile, _orderState: orderState };
}

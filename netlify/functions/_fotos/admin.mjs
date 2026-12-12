import crypto from 'node:crypto';
import { COUPON_RE, getCoupons, normalizeCode, readCatalog } from './ofertas.mjs';

export const CHUNK_BYTES = 3 * 1024 * 1024;
export const MAX_UPLOAD_BYTES = 18 * 1024 * 1024;
const MAX_PARTS = MAX_UPLOAD_BYTES / CHUNK_BYTES;
const SESSION_SECONDS = 8 * 60 * 60;
const COOKIE = '__Secure-fotos-admin';
const UPLOAD_RE = /^[a-f0-9]{32}$/;

function json(status, body, cookie) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-robots-tag': 'noindex, nofollow, noarchive',
      ...(cookie ? { 'set-cookie': cookie } : {}),
    },
  });
}

function equal(a, b) {
  const hash = value => crypto.createHash('sha256').update(value).digest();
  return crypto.timingSafeEqual(hash(a), hash(b));
}

function cookie(value, maxAge) {
  return COOKIE + '=' + value + '; Path=/api/fotos/admin; Max-Age=' + maxAge + '; HttpOnly; Secure; SameSite=Strict';
}

async function updateList(store, key, initial, change) {
  for (let attempt = 0; attempt < 8; attempt++) {
    const current = await store.getJSONEntry(key);
    const next = change(current?.data ?? initial);
    if (!next) return false;
    const result = await store.setJSON(key, next, current ? { onlyIfMatch: current.etag } : { onlyIfNew: true });
    if (result.modified) return true;
  }
  throw new Error('O painel recebeu alterações simultâneas. Tente de novo.');
}

export function createAdmin({ stores, buildPreview, secret, now = Date.now }) {
  const { meta, orders, previews, originals, staging } = stores;
  const sign = payload => crypto.createHmac('sha256', secret).update('fotos-admin:' + payload).digest('base64url');

  function signedIn(req) {
    const match = (req.headers.get('cookie') || '').match(/(?:^|;\s*)__Secure-fotos-admin=(\d{10})\.([A-Za-z0-9_-]{43})(?:;|$)/);
    return match && Number(match[1]) > Math.floor(now() / 1000) && equal(sign(match[1]), match[2]);
  }

  async function saveCoupon(req) {
    const body = await req.json();
    const code = normalizeCode(body.code);
    const kind = body.kind;
    const value = body.value;
    const max = kind === 'percent' ? 99 : 74999;
    if (!COUPON_RE.test(code) || !['percent', 'fixed'].includes(kind) || !Number.isInteger(value) || value < 1 || value > max) {
      return json(400, { error: 'Use um código de 3 a 24 caracteres e um desconto válido.' });
    }
    if (await orders.getJSON('cupom/' + code)) {
      return json(409, { error: 'Este código já foi usado em um checkout. Crie outro código.' });
    }
    const coupon = { code, kind, value, active: body.active === true, single: body.single === true };
    await updateList(meta, 'cupons', await getCoupons(meta), list => {
      const others = list.filter(item => item.code !== code);
      return [...others, coupon].sort((a, b) => a.code.localeCompare(b.code));
    });
    return json(200, { ok: true });
  }

  async function discard(uploadId) {
    await Promise.allSettled(Array.from({ length: MAX_PARTS }, (_, i) => staging.delete(uploadId + '/' + i)));
  }

  async function upload(req, url, action) {
    const uploadId = url.searchParams.get('id') || '';
    if (!UPLOAD_RE.test(uploadId)) return json(400, { error: 'Envio inválido.' });

    if (action === 'cancelar-envio') {
      await discard(uploadId);
      return json(200, { ok: true });
    }

    if (action === 'parte') {
      const index = url.searchParams.get('parte') ?? '';
      const length = Number(req.headers.get('content-length'));
      if (!/^[0-5]$/.test(index) || length > CHUNK_BYTES) return json(400, { error: 'Parte inválida.' });
      const data = await req.arrayBuffer();
      if (!data.byteLength || data.byteLength > CHUNK_BYTES) return json(400, { error: 'Parte inválida.' });
      await staging.set(uploadId + '/' + index, data);
      return json(200, { ok: true });
    }

    const { parts, size } = await req.json();
    if (!Number.isInteger(size) || size < 1 || size > MAX_UPLOAD_BYTES || parts !== Math.ceil(size / CHUNK_BYTES)) {
      return json(400, { error: 'Envie um JPG de até 18 MB.' });
    }
    const data = await Promise.all(Array.from({ length: parts }, (_, i) => staging.getBuffer(uploadId + '/' + i)));
    if (data.some((part, i) => part?.byteLength !== Math.min(CHUNK_BYTES, size - i * CHUNK_BYTES))) {
      return json(409, { error: 'O envio ficou incompleto. Envie essa foto novamente.' });
    }
    const original = Buffer.concat(data.map(part => Buffer.from(part)));
    const id = crypto.createHash('sha256').update(original).digest('hex').slice(0, 12);
    const catalog = await readCatalog(meta);
    if (catalog.fotos.some(photo => photo.id === id)) {
      await discard(uploadId);
      return json(200, { ok: true, duplicate: true });
    }

    let preview;
    try { preview = await buildPreview(original); }
    catch {
      await discard(uploadId);
      return json(400, { error: 'Não foi possível ler esse JPG. Confira o arquivo antes de enviar.' });
    }
    // O catálogo só referencia a foto depois que os dois arquivos existem.
    await Promise.all([
      originals.set(id, original, { onlyIfNew: true, metadata: { bytes: size } }),
      previews.set(id, preview.data, { onlyIfNew: true }),
    ]);
    const photo = { id, w: preview.info.width, h: preview.info.height, bytes: size };
    const added = await updateList(meta, 'catalogo-painel', [], list =>
      list.some(item => item.id === id) ? null : [...list, photo]);
    await discard(uploadId);
    return json(200, { ok: true, duplicate: !added });
  }

  return async function admin(req) {
    if (typeof secret !== 'string' || secret.length < 24) return json(503, { error: 'Configure FOTOS_ADMIN_TOKEN no Netlify.' });
    const url = new URL(req.url);
    const action = url.searchParams.get('acao');

    try {
      if (req.method === 'GET' && action === 'dados') {
        if (!signedIn(req)) return json(401, { error: 'Entre para abrir o painel.' });
        const [coupons, catalog] = await Promise.all([getCoupons(meta), readCatalog(meta)]);
        const cupons = await Promise.all(coupons.map(async coupon => ({
          ...coupon,
          used: !!(await orders.getJSON('cupom/' + coupon.code)),
        })));
        return json(200, { cupons, totalFotos: catalog.fotos.length });
      }
      if (req.method !== 'POST') return json(405, { error: 'Método inválido.' });
      if (req.headers.get('origin') !== url.origin) return json(403, { error: 'Origem inválida.' });

      if (action === 'entrar') {
        const { token } = await req.json();
        if (typeof token !== 'string' || token.length > 256 || !equal(secret, token)) return json(401, { error: 'Senha incorreta.' });
        const expiry = String(Math.floor(now() / 1000) + SESSION_SECONDS);
        return json(200, { ok: true }, cookie(expiry + '.' + sign(expiry), SESSION_SECONDS));
      }
      if (action === 'sair') return json(200, { ok: true }, cookie('', 0));
      if (!signedIn(req)) return json(401, { error: 'Sua sessão terminou. Entre novamente.' });
      if (action === 'cupom') return await saveCoupon(req);
      if (['parte', 'publicar', 'cancelar-envio'].includes(action)) return await upload(req, url, action);
      return json(404, { error: 'Ação inválida.' });
    } catch (error) {
      if (error instanceof SyntaxError) return json(400, { error: 'Dados inválidos.' });
      console.error('[fotos-admin]', error.message);
      return json(500, { error: 'Não foi possível concluir. Tente novamente.' });
    }
  };
}

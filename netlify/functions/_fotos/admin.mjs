import crypto from 'node:crypto';
import { COUPON_RE, PHOTO_ID_RE, applyCatalogOps, getCoupons, normalizeCode, readCatalog } from './ofertas.mjs';

export const CHUNK_BYTES = 3 * 1024 * 1024;
export const MAX_UPLOAD_BYTES = 18 * 1024 * 1024;
const MAX_PARTS = MAX_UPLOAD_BYTES / CHUNK_BYTES;
const SESSION_SECONDS = 8 * 60 * 60;
const LOGIN_WINDOW_MS = 10 * 60 * 1000;
const LOGIN_LIMIT = 12;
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
  function sessionId(req) {
    const match = (req.headers.get('cookie') || '').match(/(?:^|;\s*)__Secure-fotos-admin=([0-9a-f]{64})(?:;|$)/);
    return match?.[1] ?? null;
  }

  function sessionKey(token) {
    return 'admin-sessao/' + crypto.createHmac('sha256', token).update(secret).digest('hex');
  }

  async function signedIn(req) {
    const token = sessionId(req);
    if (!token) return false;
    const session = await meta.getJSON(sessionKey(token));
    return session?.expiresAt > now();
  }

  async function login(req) {
    const currentTime = now();
    const claimed = await updateList(meta, 'admin-tentativas', { count: 0, until: 0 }, current => {
      if (current.until <= currentTime) return { count: 1, until: currentTime + LOGIN_WINDOW_MS };
      return current.count < LOGIN_LIMIT ? { ...current, count: current.count + 1 } : null;
    });
    if (!claimed) return json(429, { error: 'Limite de tentativas. Aguarde até 10 minutos e tente novamente.' });
    const { token } = await req.json();
    if (typeof token !== 'string' || token.length > 256 || !equal(secret, token)) return json(401, { error: 'Senha incorreta.' });
    const session = crypto.randomBytes(32).toString('hex');
    await meta.setJSON(sessionKey(session), { expiresAt: currentTime + SESSION_SECONDS * 1000 });
    return json(200, { ok: true }, cookie(session, SESSION_SECONDS));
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
    const saved = await updateList(meta, 'cupons', await getCoupons(meta), list => {
      if (list.some(item => item.code === code && item.kind === 'gift')) return null;
      const others = list.filter(item => item.code !== code);
      return [...others, coupon].sort((a, b) => a.code.localeCompare(b.code));
    });
    return saved ? json(200, { ok: true }) : json(409, { error: 'Este código pertence a um presente.' });
  }

  async function saveGift(req) {
    const { ids } = await req.json();
    if (!Array.isArray(ids) || !ids.length || ids.length > 150 || !ids.every(id => typeof id === 'string' && PHOTO_ID_RE.test(id))) {
      return json(400, { error: 'Selecione de 1 a 150 fotos.' });
    }
    const known = new Set((await readCatalog(meta)).fotos.map(photo => photo.id));
    if (!ids.every(id => known.has(id))) return json(400, { error: 'Atualize a lista de fotos antes de criar o presente.' });
    const code = 'P-' + crypto.randomBytes(10).toString('hex').toUpperCase();
    const gift = { code, kind: 'gift', active: true, single: true, ids: [...new Set(ids)] };
    const saved = await updateList(meta, 'cupons', await getCoupons(meta), list =>
      list.some(item => item.code === code) ? null : [...list, gift]);
    return saved ? json(200, { code }) : json(409, { error: 'Crie o presente novamente.' });
  }

  async function editCatalog(op) {
    const base = (await readCatalog(meta, [])).fotos;
    return updateList(meta, 'catalogo-operacoes', [], list => {
      const active = new Set(applyCatalogOps(base, list).map(photo => photo.id));
      if (op.remove && !active.has(op.remove)) return null;
      if (op.photo && active.has(op.photo.id)) return null;
      return [...list, op];
    });
  }

  async function removePhoto(req) {
    const { id } = await req.json();
    if (typeof id !== 'string' || !PHOTO_ID_RE.test(id)) return json(400, { error: 'Foto inválida.' });
    const removed = await editCatalog({ remove: id });
    return removed ? json(200, { ok: true }) : json(404, { error: 'A foto já saiu da galeria.' });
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

    const { parts, size, replaces } = await req.json();
    if (replaces !== undefined && (typeof replaces !== 'string' || !PHOTO_ID_RE.test(replaces))) {
      return json(400, { error: 'Foto para substituir inválida.' });
    }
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
    if (replaces && !catalog.fotos.some(photo => photo.id === replaces)) {
      await discard(uploadId);
      return json(409, { error: 'A foto a substituir já saiu da galeria.' });
    }
    if (catalog.fotos.some(photo => photo.id === id)) {
      await discard(uploadId);
      return replaces
        ? json(409, { error: 'O JPG escolhido já está na galeria. A foto anterior continua publicada.' })
        : json(200, { ok: true, duplicate: true });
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
    const added = await editCatalog({ ...(replaces ? { remove: replaces } : {}), photo });
    await discard(uploadId);
    if (!added && replaces) return json(409, { error: 'O catálogo mudou. Atualize a lista antes de substituir.' });
    return json(200, { ok: true, duplicate: !added });
  }

  return async function admin(req) {
    if (typeof secret !== 'string' || secret.length < 6 || secret.length > 256) return json(503, { error: 'Configure FOTOS_ADMIN_TOKEN no Netlify.' });
    const url = new URL(req.url);
    const action = url.searchParams.get('acao');

    try {
      if (req.method === 'GET' && action === 'dados') {
        if (!(await signedIn(req))) return json(401, { error: 'Entre para abrir o painel.' });
        const [coupons, catalog] = await Promise.all([getCoupons(meta), readCatalog(meta)]);
        const cupons = await Promise.all(coupons.map(async coupon => ({
          ...coupon,
          used: !!(await orders.getJSON('cupom/' + coupon.code)),
        })));
        return json(200, { cupons, totalFotos: catalog.fotos.length });
      }
      if (req.method !== 'POST') return json(405, { error: 'Método inválido.' });
      if (req.headers.get('origin') !== url.origin) return json(403, { error: 'Origem inválida.' });

      if (action === 'entrar') return await login(req);
      if (action === 'sair') {
        const token = sessionId(req);
        if (token) await meta.delete(sessionKey(token));
        return json(200, { ok: true }, cookie('', 0));
      }
      if (!(await signedIn(req))) return json(401, { error: 'Sua sessão terminou. Entre novamente.' });
      if (action === 'presente') return await saveGift(req);
      if (action === 'retirar-foto') return await removePhoto(req);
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

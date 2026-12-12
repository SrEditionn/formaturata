export const PHOTO_ID_RE = /^[0-9a-f]{12}$/;
export const PRICE_CENTS = 500;
export const COUPON_RE = /^[A-Z0-9][A-Z0-9_-]{2,23}$/;
const DEFAULT_COUPON = { code: 'TURMA20', kind: 'percent', value: 20, active: false, single: false };

export function normalizeCode(value) {
  return typeof value === 'string' ? value.trim().toUpperCase() : '';
}

export async function getCoupons(meta) {
  return (await meta.getJSON('cupons')) ?? [DEFAULT_COUPON];
}

export async function readCatalog(meta) {
  const [base, extra] = await Promise.all([meta.getJSON('catalogo'), meta.getJSON('catalogo-painel')]);
  const fotos = new Map((base?.fotos ?? []).map(photo => [photo.id, photo]));
  for (const photo of extra ?? []) {
    // A referência ao arquivo privado original continua usando o mesmo ID.
    if (!fotos.has(photo.id)) fotos.set(photo.id, { ...photo, painel: true });
  }
  return { versao: 1, precoCentavos: PRICE_CENTS, fotos: [...fotos.values()] };
}

export async function quoteOrder({ meta, orders }, ids, rawCode) {
  const catalog = await readCatalog(meta);
  const known = new Set(catalog.fotos.map(photo => photo.id));
  if (!ids.every(id => known.has(id))) return { error: 'foto_invalida' };

  const subtotalCents = ids.length * PRICE_CENTS;
  if (!rawCode) return { subtotalCents, amountCents: subtotalCents, discountCents: 0 };
  const code = normalizeCode(rawCode);
  const coupon = COUPON_RE.test(code) && (await getCoupons(meta)).find(item => item.code === code && item.active);
  if (!coupon || (coupon.single && await orders.getJSON('cupom/' + code))) {
    return { error: 'cupom_invalido' };
  }

  const discountCents = coupon.kind === 'percent'
    ? Math.round(subtotalCents * coupon.value / 100)
    : coupon.value;
  const amountCents = subtotalCents - discountCents;
  if (amountCents <= 0) return { error: 'cupom_total_minimo' };
  return { subtotalCents, discountCents, amountCents, coupon };
}

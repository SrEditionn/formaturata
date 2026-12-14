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

export function applyCatalogOps(fotos, ops) {
  const result = [...fotos];
  for (const op of ops) {
    const index = op.remove ? result.findIndex(photo => photo.id === op.remove) : -1;
    if (op.photo) result.splice(index < 0 ? result.length : index, index < 0 ? 0 : 1, { ...op.photo, painel: true });
    else if (index >= 0) result.splice(index, 1);
  }
  return result;
}

export async function readCatalog(meta, operations) {
  const [base, extra, savedOps] = await Promise.all([
    meta.getJSON('catalogo'),
    meta.getJSON('catalogo-painel'),
    operations ?? meta.getJSON('catalogo-operacoes'),
  ]);
  const fotos = new Map((base?.fotos ?? []).map(photo => [photo.id, photo]));
  for (const photo of extra ?? []) {
    // A referência ao arquivo privado original continua usando o mesmo ID.
    if (!fotos.has(photo.id)) fotos.set(photo.id, { ...photo, painel: true });
  }
  return { versao: 1, precoCentavos: PRICE_CENTS, fotos: applyCatalogOps([...fotos.values()], savedOps ?? []) };
}

export async function quoteOrder({ meta, orders }, ids, rawCode, { autoGift = false, redeemHash } = {}) {
  const catalog = await readCatalog(meta);
  const known = new Set(catalog.fotos.map(photo => photo.id));
  if (!ids.every(id => known.has(id))) return { error: 'foto_invalida' };

  const subtotalCents = ids.length * PRICE_CENTS;
  if (!rawCode) return { subtotalCents, amountCents: subtotalCents, discountCents: 0 };
  const code = normalizeCode(rawCode);
  const coupon = COUPON_RE.test(code) && (await getCoupons(meta)).find(item => item.code === code && item.active);
  const claim = coupon?.single ? await orders.getJSON('cupom/' + code) : null;
  if (!coupon || (claim && (coupon.kind !== 'gift' || !redeemHash || claim.redeemHash !== redeemHash))) {
    return { error: 'cupom_invalido' };
  }

  if (coupon.kind === 'gift') {
    const giftIds = coupon.ids;
    if (!giftIds.every(id => known.has(id))) return { error: 'foto_invalida' };
    if (!autoGift && (ids.length !== giftIds.length || !giftIds.every(id => ids.includes(id)))) {
      return { error: 'presente_fotos' };
    }
    return { ids: giftIds, amountCents: 0, discountCents: giftIds.length * PRICE_CENTS, coupon, claim };
  }

  const discountCents = coupon.kind === 'percent'
    ? Math.round(subtotalCents * coupon.value / 100)
    : coupon.value;
  const amountCents = subtotalCents - discountCents;
  if (amountCents <= 0) return { error: 'cupom_total_minimo' };
  return { subtotalCents, discountCents, amountCents, coupon };
}

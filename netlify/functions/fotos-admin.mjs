import { getStores } from './_fotos/runtime.mjs';
import { createAdmin } from './_fotos/admin.mjs';
import { buildPreview } from '../../scripts/fotos-imagem.mjs';

export default (req) => createAdmin({
  stores: getStores(),
  secret: process.env.FOTOS_ADMIN_TOKEN,
  buildPreview,
})(req);

export const config = { path: '/api/fotos/admin' };

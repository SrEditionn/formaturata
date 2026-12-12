import { getApp } from './_fotos/runtime.mjs';

const routes = {
  '/api/fotos/catalogo': 'catalogo',
  '/api/fotos/previa': 'previa',
  '/api/fotos/cupom': 'cupom',
};

export default (req) => getApp()[routes[new URL(req.url).pathname]](req);

export const config = { path: ['/api/fotos/catalogo', '/api/fotos/previa', '/api/fotos/cupom'] };

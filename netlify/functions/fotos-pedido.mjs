import { getApp } from './_fotos/runtime.mjs';

export default async (req) => getApp().pedido(req);

export const config = { path: '/api/fotos/pedido' };

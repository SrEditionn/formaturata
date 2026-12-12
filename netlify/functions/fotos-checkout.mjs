import { getApp } from './_fotos/runtime.mjs';

export default async (req) => getApp().checkout(req);

export const config = { path: '/api/fotos/checkout' };

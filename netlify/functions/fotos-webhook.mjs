import { getApp } from './_fotos/runtime.mjs';

export default async (req) => getApp().webhook(req);

export const config = { path: '/api/fotos/webhook' };

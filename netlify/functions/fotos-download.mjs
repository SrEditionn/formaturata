import { getApp } from './_fotos/runtime.mjs';

export default async (req) => getApp().download(req);

export const config = { path: '/api/fotos/download' };

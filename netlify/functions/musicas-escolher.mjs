import { getApp } from './_musicas/runtime.mjs';

export default async (req) => getApp().escolher(req);

export const config = { path: '/api/musicas/escolher' };

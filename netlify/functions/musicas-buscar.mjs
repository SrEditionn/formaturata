import { getApp } from './_musicas/runtime.mjs';

export default async (req) => getApp().buscar(req);

export const config = { path: '/api/musicas/buscar' };

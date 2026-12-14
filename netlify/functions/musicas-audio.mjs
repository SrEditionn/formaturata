import { getApp } from './_musicas/runtime.mjs';

export default async (req) => getApp().audio(req);

export const config = { path: '/api/musicas/audio' };

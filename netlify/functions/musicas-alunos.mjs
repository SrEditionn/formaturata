import { getApp } from './_musicas/runtime.mjs';

export default async (req) => getApp().alunos(req);

export const config = { path: '/api/musicas/alunos' };

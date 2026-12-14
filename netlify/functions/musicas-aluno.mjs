import { getApp } from './_musicas/runtime.mjs';

export default async (req) => getApp().aluno(req);

export const config = { path: '/api/musicas/aluno' };

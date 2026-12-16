// Run with Node 20+, ffmpeg and yt-dlp on PATH. The key is read from the environment.
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { cutYoutubeAudio } from '../netlify/functions/_musicas/render-audio.mjs';

const run = promisify(execFile);
const site = 'https://taterceiro.netlify.app';
const key = process.env.MUSICAS_ADMIN_KEY;
if (!key) throw new Error('Defina MUSICAS_ADMIN_KEY no ambiente antes de executar.');
const headers = { 'x-admin-key': key };
const response = await fetch(site + '/api/musicas/admin', { headers, signal: AbortSignal.timeout(15000) });
if (!response.ok) throw new Error('Painel indisponível ou chave inválida (HTTP ' + response.status + ').');
const { alunos } = await response.json();
const pending = alunos.filter(({ record }) => record?.choice === 'youtube' && !record.audio);
const childOptions = { env: { ...process.env, MUSICAS_ADMIN_KEY: undefined }, timeout: 120000 };
let failed = 0;

for (const { id, name, record } of pending) {
  const clip = record.youtube;
  const dir = await mkdtemp(join(tmpdir(), 'musicas-formatura-'));
  try {
    const input = join(dir, 'origem.audio');
    const output = join(dir, 'trecho.mp3');
    await run('yt-dlp', ['--no-playlist', '--js-runtimes', 'node', '-f', 'bestaudio',
      '--no-part', '-o', input, 'https://www.youtube.com/watch?v=' + clip.videoId], childOptions);
    await cutYoutubeAudio({ input, output, start: clip.start, end: clip.end, ffmpeg: 'ffmpeg' });
    const url = new URL('/api/musicas/audio', site);
    url.searchParams.set('id', id);
    url.searchParams.set('versao-youtube', [clip.videoId, clip.start, clip.end].join(':'));
    const uploaded = await fetch(url, {
      method: 'PUT',
      headers: { ...headers, 'content-type': 'audio/mpeg' },
      body: await readFile(output),
      signal: AbortSignal.timeout(30000),
    });
    if (!uploaded.ok) throw new Error('Falha ao gravar (HTTP ' + uploaded.status + ').');
    console.log(name + ' · MP3 pronto');
  } catch (error) {
    failed++;
    const reason = error.stderr ? 'Falha ao obter ou recortar o áudio.' : error.message;
    console.error(name + ' · ' + reason);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
console.log((pending.length - failed) + '/' + pending.length + ' MP3 preparados nesta execução.');
if (failed) process.exitCode = 1;

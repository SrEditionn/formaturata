import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const require = createRequire(import.meta.url);

export async function cutYoutubeAudio({ input, output, start, end, ffmpeg }) {
  const duration = end - start;
  const fadeIn = Math.min(0.25, duration / 4);
  const fadeOut = Math.min(0.45, duration / 4);
  // Transcoding with accurate seek decodes and discards samples up to the selected start.
  await run(ffmpeg, ['-nostdin', '-hide_banner', '-loglevel', 'error', '-ss', String(start), '-i', input,
    '-map', '0:a:0', '-t', String(duration), '-af', `afade=t=in:d=${fadeIn},afade=t=out:st=${duration - fadeOut}:d=${fadeOut}`,
    '-c:a', 'libmp3lame', '-b:a', '320k', '-map_metadata', '-1', '-y', output],
  { env: { PATH: process.env.PATH, LANG: 'C.UTF-8', SystemRoot: process.env.SystemRoot }, timeout: 45000, maxBuffer: 65536 });
}

async function downloadWithProvider(videoId, apiKey) {
  const request = new URL('https://tunelio.dev/create');
  request.searchParams.set('url', 'https://www.youtube.com/watch?v=' + videoId);
  request.searchParams.set('quality', 'opus');
  const response = await fetch(request, {
    headers: { authorization: 'Bearer ' + apiKey },
    redirect: 'error',
    signal: AbortSignal.timeout(25000),
  });
  if (!response.ok) throw new Error('Provedor HTTP ' + response.status);
  const input = new URL((await response.json()).url);
  if (input.protocol !== 'https:' || input.username || input.password || input.port ||
      !(input.hostname === 'tunelio.dev' || input.hostname.endsWith('.tunelio.dev'))) {
    throw new Error('URL inválida retornada pelo provedor');
  }
  return input.href;
}

export async function renderYoutubeAudio(clip) {
  const directory = await mkdtemp(join(tmpdir(), 'musicas-'));
  try {
    const ffmpeg = require.resolve('@ffmpeg-installer/linux-x64/ffmpeg');
    const apiKey = process.env.MUSICAS_TUNELIO_API_KEY;
    let input = join(directory, 'original.audio');
    if (apiKey) input = await downloadWithProvider(clip.videoId, apiKey);
    else {
      try {
        await run(join(process.cwd(), 'node_modules', '.musicas-bin', 'yt-dlp'), [
          '--ignore-config', '--no-playlist', '--js-runtimes', 'node:' + process.execPath,
          '--socket-timeout', '8', '--retries', '1', '--extractor-retries', '0',
          '--max-filesize', '160M', '-f', 'bestaudio', '--no-part', '-o', input,
          'https://www.youtube.com/watch?v=' + clip.videoId,
        ], { cwd: directory, env: { PATH: process.env.PATH, LANG: 'C.UTF-8' }, timeout: 55000, maxBuffer: 65536 });
      } catch (error) {
        if (error.code === 'ENOENT' || error.code === 'EACCES') throw new Error('Processador indisponível');
        if (/HTTP Error 403|sign in|bot/i.test(error.stderr || '')) throw new Error('Origem bloqueou o download');
        throw new Error('Falha ao obter o áudio de origem');
      }
    }
    const output = join(directory, 'trecho.mp3');
    try {
      await cutYoutubeAudio({ input, output, start: clip.start, end: clip.end, ffmpeg });
      return await readFile(output);
    } catch {
      throw new Error('Falha ao converter o trecho');
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

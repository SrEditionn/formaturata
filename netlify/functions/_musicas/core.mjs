// /musicas — cada aluno escolhe a música da formatura (trecho de até 40 s):
//   "livre" · YouTube (id + início/fim, convertido para MP3) · MP3 enviado pelo aluno.
import crypto from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { ALUNOS } from './alunos.mjs';
import { mp3Info } from './mp3.mjs';

export const MAX_SECONDS = 40;
export const MAX_AUDIO_BYTES = 2.5 * 1024 * 1024; // 40 s a 320 kbps ≈ 1,6 MB
const UNKNOWN_YOUTUBE_TITLE = 'Música do YouTube';
const VIDEO_RE = /^[A-Za-z0-9_-]{11}$/;

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const safeEqual = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const clean = (s, max) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const json = (status, data) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow, noarchive' } });

export function parseYoutubeId(input) {
  try {
    const u = new URL(String(input).trim());
    if (!/^https?:$/.test(u.protocol)) return null;
    const h = u.hostname.replace(/^www\.|^m\./, '');
    let id = null;
    if (h === 'youtu.be') id = u.pathname.slice(1).split('/')[0];
    else if (h === 'youtube.com' || h === 'music.youtube.com' || h === 'youtube-nocookie.com') {
      if (u.pathname === '/watch') id = u.searchParams.get('v');
      else { const m = u.pathname.match(/^\/(?:shorts|embed|live|v)\/([^/?]+)/); id = m && m[1]; }
    }
    return id && VIDEO_RE.test(id) ? id : null;
  } catch { return null; }
}

const isoToSeconds = (iso) => { const m = String(iso || '').match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/); return m ? (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0) : 0; };
const youtubeVersion = (y) => y && `${y.videoId}:${y.start}:${y.end}`;
const audioMeta = (buf, info, title) => ({
  size: buf.length,
  seconds: Math.round(info.seconds * 10) / 10,
  kbps: Math.round(info.bitrate / 1000),
  title,
});
const asciiName = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w.\- ]/g, '_');

function musicTitle(record) {
  const title = record.youtube?.title || record.audio?.title;
  if (!title || (record.choice === 'youtube' && title === UNKNOWN_YOUTUBE_TITLE)) return '';
  return title.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/['’]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function isDuplicate(roster, id, choice) {
  if (choice.choice === 'livre') return false;
  const title = musicTitle(choice);
  return Object.entries(roster).some(([otherId, other]) =>
    otherId !== id && other.choice !== 'livre' && (
      (choice.youtube && choice.youtube.videoId === other.youtube?.videoId) ||
      (choice.audioHash && choice.audioHash === other.audioHash) ||
      (title && title === musicTitle(other))
    ));
}

export function createApp({ stores, env = {}, fetchFn = fetch, now = () => Date.now(), searchCache = new Map(), queueYoutube, renderYoutubeAudio }) {
  const { records, audio } = stores;
  const find = (id) => ALUNOS.find((a) => a.id === id) || null;
  const authOwner = (req, rec) => !!rec && !!rec.tokenHash && safeEqual(sha256(req.headers.get('x-edit-token') || ''), rec.tokenHash);
  const isAdmin = (req) => !!env.MUSICAS_ADMIN_KEY && safeEqual(req.headers.get('x-admin-key') || '', env.MUSICAS_ADMIN_KEY);
  const sameOrigin = (req) => { const o = req.headers.get('origin'); if (!o) return true; try { return new URL(o).host === new URL(req.url).host; } catch { return false; } };
  const canEdit = (req, rec) => !rec || authOwner(req, rec) || rec.open === true;
  const view = (rec) => ({ choice: rec.choice, youtube: rec.youtube || null, audio: rec.audio || null, updatedAt: rec.updatedAt });

  function issueToken(old) {
    if (old && !old.open && old.tokenHash) return { token: null, tokenHash: old.tokenHash };
    const token = crypto.randomBytes(24).toString('base64url');
    return { token, tokenHash: sha256(token) };
  }

  async function changeRecord(id, change) {
    // A single conditional write checks uniqueness and saves the choice together.
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const { data, etag } = await records.read();
      const previous = data[id];
      const { next, response } = change(previous, data);
      if (!next || await records.write({ ...data, [id]: next }, etag)) return { previous, response };
    }
    return { response: json(503, { error: 'indisponivel' }) };
  }

  async function store(id, patch, req, denied = 'ja_enviado') {
    const { previous, response } = await changeRecord(id, (old, roster) => {
      if (!canEdit(req, old)) return { response: json(403, { error: denied }) };
      if (isDuplicate(roster, id, patch)) return { response: json(409, { error: 'musica_duplicada' }) };
      const { token, tokenHash } = issueToken(old);
      const next = { id, name: find(id).name, tokenHash, open: false, createdAt: old?.createdAt || now(), ...patch, updatedAt: now() };
      return { next, response: json(200, { ...view(next), ...(token ? { token } : {}) }) };
    });
    if (response.ok && previous?.audio) await audio.delete(previous.audioKey || id).catch(() => {});
    return response;
  }

  async function readRoster(project) {
    const { data } = await records.read();
    return ALUNOS.map((a) => project(a, data[a.id]));
  }

  // GET /api/musicas/alunos
  async function alunos(req) {
    if (req.method !== 'GET') return json(405, { error: 'metodo' });
    try {
      const { data } = await records.read();
      const tracks = Object.values(data).filter((r) => r.choice === 'youtube' || r.choice === 'arquivo');
      return json(200, {
        alunos: ALUNOS.map((a) => ({ ...a, choice: data[a.id]?.choice ?? null })),
        mp3: {
          total: tracks.length,
          prontos: tracks.filter((r) => r.audio).length,
          preparando: tracks.filter((r) => r.preparation?.state === 'processando').length,
          falharam: tracks.filter((r) => r.preparation?.state === 'falhou').length,
          bloqueadosNaOrigem: tracks.filter((r) => r.preparation?.detail === 'Origem bloqueou o download').length,
          falhasAoObter: tracks.filter((r) => r.preparation?.detail === 'Falha ao obter o áudio de origem').length,
        },
      });
    } catch (error) {
      console.error('[musicas] alunos:', error.name, error.message);
      return json(503, { error: 'indisponivel', alunos: ALUNOS });
    }
  }

  // GET /api/musicas/aluno?id=
  async function aluno(req) {
    if (req.method !== 'GET') return json(405, { error: 'metodo' });
    const id = new URL(req.url).searchParams.get('id') || '';
    const a = find(id); if (!a) return json(404, { error: 'nao_encontrado' });
    const { data } = await records.read();
    const rec = data[id];
    const owner = authOwner(req, rec);
    return json(200, { id, name: a.name, enviado: !!rec, editable: canEdit(req, rec), record: owner ? view(rec) : null });
  }

  // POST /api/musicas/escolher   {id, choice:'livre'} | {id, choice:'youtube', link|videoId, start, end}
  async function escolher(req) {
    if (req.method !== 'POST') return json(405, { error: 'metodo' });
    if (!sameOrigin(req)) return json(403, { error: 'origem' });
    if (!(req.headers.get('content-type') || '').includes('application/json')) return json(415, { error: 'formato' });
    let b; try { b = await req.json(); } catch { return json(400, { error: 'json' }); }
    const id = String(b?.id || ''); if (!find(id)) return json(404, { error: 'nao_encontrado' });
    const { data } = await records.read();
    const old = data[id];
    if (!canEdit(req, old)) return json(403, { error: 'ja_enviado' });

    if (b.choice === 'livre') return store(id, { choice: 'livre' }, req);
    if (b.choice !== 'youtube') return json(400, { error: 'escolha' });

    let videoId = b.link ? parseYoutubeId(b.link) : String(b.videoId || '');
    if (b.link && !videoId) return json(400, { error: 'so_youtube' });
    if (!VIDEO_RE.test(videoId || '')) return json(400, { error: 'so_youtube' });
    const start = Math.floor(Number(b.start)), end = Math.floor(Number(b.end));
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start || end > 6 * 3600) return json(400, { error: 'trecho' });
    if (end - start > MAX_SECONDS) return json(400, { error: 'trecho_longo', max: MAX_SECONDS });

    // confere que o vídeo existe e pode ser reproduzido (oEmbed oficial do YouTube, sem chave)
    let title = clean(b.title, 120), channel = clean(b.channel, 80);
    try {
      const r = await fetchFn(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent('https://www.youtube.com/watch?v=' + videoId)}`, { signal: AbortSignal.timeout(6000) });
      if (r.status === 404 || r.status === 401 || r.status === 403) return json(400, { error: 'video_indisponivel' });
      if (r.ok) { const o = await r.json(); title = clean(o.title, 120) || title; channel = clean(o.author_name, 80) || channel; }
    } catch { /* YouTube fora do ar para o servidor: aceita com o título que o navegador mandou */ }
    const response = await store(id, { choice: 'youtube', youtube: { videoId, title: title || UNKNOWN_YOUTUBE_TITLE, channel, start, end } }, req);
    if (response.ok && queueYoutube) await queueYoutube(id);
    return response;
  }

  // PUT /api/musicas/audio?id=&name=   (corpo = MP3 já cortado)   |   GET (dono ou admin)
  async function audioHandler(req) {
    const u = new URL(req.url); const id = u.searchParams.get('id') || '';
    const a = find(id); if (!a) return json(404, { error: 'nao_encontrado' });
    const { data } = await records.read();
    const rec = data[id];

    if (req.method === 'GET') {
      if (!rec || !rec.audio || (!isAdmin(req) && !authOwner(req, rec))) return json(404, { error: 'sem_audio' });
      const st = await audio.getStream(rec.audioKey || id); if (!st) return json(404, { error: 'sem_audio' });
      const fn = a.name + '.mp3';
      return new Response(st, { headers: { 'content-type': 'audio/mpeg', 'content-disposition': `attachment; filename="${asciiName(fn)}"; filename*=UTF-8''${encodeURIComponent(fn)}`, 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff', 'x-robots-tag': 'noindex' } });
    }
    if (req.method !== 'PUT') return json(405, { error: 'metodo' });
    if (!sameOrigin(req)) return json(403, { error: 'origem' });
    const importVersion = u.searchParams.get('versao-youtube');
    if (importVersion ? !isAdmin(req) : !canEdit(req, rec)) return json(403, { error: 'sem_permissao' });
    if (Number(req.headers.get('content-length') || 0) > MAX_AUDIO_BYTES) return json(413, { error: 'arquivo_grande' });
    const buf = Buffer.from(await req.arrayBuffer());
    if (!buf.length || buf.length > MAX_AUDIO_BYTES) return json(413, { error: 'arquivo_grande' });
    const info = mp3Info(buf);
    if (info.frames < 10) return json(400, { error: 'mp3_invalido' });
    if (info.seconds > MAX_SECONDS + 0.5) return json(400, { error: 'mais_de_40s', seconds: Math.round(info.seconds * 10) / 10 });
    const audioKey = id + '/' + crypto.randomUUID();
    if (importVersion) {
      if (rec?.choice !== 'youtube' || youtubeVersion(rec.youtube) !== importVersion) {
        return json(409, { error: 'trecho_alterado' });
      }
      return attachYoutubeAudio(id, rec.youtube, buf);
    }
    const patch = {
      choice: 'arquivo',
      audio: audioMeta(buf, info, clean(u.searchParams.get('name'), 100)),
      audioKey,
      audioHash: sha256(buf),
    };
    if (isDuplicate(data, id, patch)) return json(409, { error: 'musica_duplicada' });
    await audio.setBinary(audioKey, buf);
    const response = await store(id, patch, req, 'sem_permissao');
    if (!response.ok) await audio.delete(audioKey).catch(() => {});
    return response;
  }

  async function attachYoutubeAudio(id, clip, buf, job) {
    const info = mp3Info(buf);
    if (buf.length > MAX_AUDIO_BYTES || info.frames < 10 || Math.abs(info.seconds - (clip.end - clip.start)) > 0.25) {
      return json(422, { error: 'trecho_incompleto' });
    }
    const key = id + '/' + crypto.randomUUID();
    await audio.setBinary(key, buf);
    const { previous, response } = await changeRecord(id, (current) => {
      if (current?.choice !== 'youtube' || youtubeVersion(current.youtube) !== youtubeVersion(clip) ||
          (job && current.preparation?.job !== job)) {
        return { response: json(409, { error: 'trecho_alterado' }) };
      }
      const next = {
        ...current, audioKey: key, audio: audioMeta(buf, info, current.youtube.title), preparation: null,
      };
      return { next, response: json(200, { ok: true }) };
    });
    if (!response.ok) await audio.delete(key).catch(() => {});
    else if (previous?.audioKey) await audio.delete(previous.audioKey).catch(() => {});
    return response;
  }

  async function prepareOne(id) {
    const job = crypto.randomUUID();
    const { previous, response } = await changeRecord(id, (record) => {
      const recent = record?.preparation?.state === 'processando' && now() - record.preparation.at < 180000;
      if (record?.choice !== 'youtube' || record.audio || recent) return { response: json(409, {}) };
      return {
        next: { ...record, preparation: { state: 'processando', job, at: now() } },
        response: json(200, {}),
      };
    });
    if (!response.ok) return;
    try {
      const bytes = await renderYoutubeAudio(previous.youtube);
      const result = await attachYoutubeAudio(id, previous.youtube, bytes, job);
      if (result.ok || result.status === 409) return;
      throw new Error('Áudio incompleto ou gravação indisponível');
    } catch (error) {
      await changeRecord(id, (record) => {
        if (record?.preparation?.job !== job) return { response: json(409, {}) };
        return {
          next: { ...record, preparation: { state: 'falhou', at: now(), detail: error.message.slice(0, 100) } },
          response: json(200, {}),
        };
      });
    }
  }

  async function preparar(req) {
    if (req.method !== 'POST') return json(405, { error: 'metodo' });
    if (!isAdmin(req)) return json(401, { error: 'chave' });
    if (!renderYoutubeAudio) return json(503, { error: 'config' });
    let body;
    try { body = await req.json(); } catch { return json(400, { error: 'json' }); }
    if (body?.id) {
      if (!find(body.id)) return json(404, { error: 'nao_encontrado' });
      await prepareOne(body.id);
      return json(200, { ok: true });
    }
    // Each track gets its own invocation and fresh storage credentials.
    if (!queueYoutube) return json(503, { error: 'config' });
    const { data } = await records.read();
    const pending = ALUNOS.filter(({ id }) => {
      const record = data[id];
      return record?.choice === 'youtube' && !record.audio &&
        (!body?.onlyPending || record.preparation?.state !== 'falhou');
    });
    for (let start = 0; start < pending.length; start += 3) {
      if (start) await delay(15000);
      await Promise.all(pending.slice(start, start + 3).map(({ id }) => queueYoutube(id)));
    }
    return json(200, { ok: true });
  }

  // GET /api/musicas/buscar?q=  — pesquisa no YouTube (API oficial; precisa de MUSICAS_YT_API_KEY)
  async function buscar(req) {
    if (req.method !== 'GET') return json(405, { error: 'metodo' });
    if (!env.MUSICAS_YT_API_KEY) return json(503, { error: 'sem_chave' });
    const q = clean(new URL(req.url).searchParams.get('q'), 100);
    if (q.length < 3) return json(400, { error: 'curto' });
    const key = q.toLowerCase(), hit = searchCache.get(key);
    if (hit && now() - hit.at < 6 * 3600 * 1000) return json(200, { resultados: hit.data });
    try {
      const k = encodeURIComponent(env.MUSICAS_YT_API_KEY);
      const s = await (await fetchFn(`https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&videoEmbeddable=true&maxResults=8&q=${encodeURIComponent(q)}&key=${k}`, { signal: AbortSignal.timeout(8000) })).json();
      if (s.error) { console.error('[musicas] YouTube API:', JSON.stringify(s.error).slice(0, 300)); return json(s.error.code === 403 ? 429 : 502, { error: s.error.code === 403 ? 'cota' : 'busca' }); }
      const ids = (s.items || []).map((x) => x.id?.videoId).filter((x) => VIDEO_RE.test(x || ''));
      const d = ids.length ? await (await fetchFn(`https://www.googleapis.com/youtube/v3/videos?part=contentDetails&id=${ids.join(',')}&key=${k}`, { signal: AbortSignal.timeout(8000) })).json() : { items: [] };
      const dur = new Map((d.items || []).map((x) => [x.id, isoToSeconds(x.contentDetails?.duration)]));
      const data = (s.items || []).filter((x) => ids.includes(x.id.videoId)).map((x) => ({ id: x.id.videoId, title: clean(x.snippet?.title, 120), channel: clean(x.snippet?.channelTitle, 80), thumb: `https://i.ytimg.com/vi/${x.id.videoId}/mqdefault.jpg`, seconds: dur.get(x.id.videoId) || 0 }));
      searchCache.set(key, { at: now(), data });
      return json(200, { resultados: data });
    } catch (e) { console.error('[musicas] busca:', e.message); return json(502, { error: 'busca' }); }
  }

  // GET/POST /api/musicas/admin
  async function admin(req) {
    if (!env.MUSICAS_ADMIN_KEY) return json(503, { error: 'config' });
    if (!isAdmin(req)) return json(401, { error: 'chave' });
    if (req.method === 'POST') {
      if (!sameOrigin(req)) return json(403, { error: 'origem' });
      let b; try { b = await req.json(); } catch { return json(400, { error: 'json' }); }
      const id = String(b?.id || '');
      if (b?.action === 'preparar') {
        if (id && !find(id)) return json(404, { error: 'nao_encontrado' });
        return queueYoutube && await queueYoutube(id) ? json(202, { ok: true }) : json(503, { error: 'fila_indisponivel' });
      }
      if (!find(id)) return json(404, { error: 'nao_encontrado' });
      const { response } = await changeRecord(id, (record) => record
        ? { next: { ...record, open: true }, response: json(200, { ok: true }) }
        : { response: json(404, { error: 'nao_encontrado' }) });
      return response;
    }
    if (req.method !== 'GET') return json(405, { error: 'metodo' });
    return json(200, { alunos: await readRoster((a, r) => ({
      ...a,
      record: r ? {
        ...view(r), open: !!r.open,
        preparation: r.choice === 'youtube' && !r.audio ? {
          state: r.preparation?.state || 'pendente',
          detail: r.preparation?.detail || null,
        } : null,
      } : null,
    })) });
  }

  return { alunos, aluno, escolher, audio: audioHandler, buscar, admin, preparar };
}

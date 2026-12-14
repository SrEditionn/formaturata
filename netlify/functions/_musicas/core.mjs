// /musicas — cada aluno escolhe a música da formatura (trecho de até 40 s):
//   "livre" (qualquer música) · YouTube (id + início/fim, sem baixar nada) · arquivo MP3 já cortado no navegador.
import crypto from 'node:crypto';
import { ALUNOS } from './alunos.mjs';
import { mp3Info } from './mp3.mjs';

export const MAX_SECONDS = 40;
export const MAX_AUDIO_BYTES = 2.5 * 1024 * 1024; // 40 s a 320 kbps ≈ 1,6 MB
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
const asciiName = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w.\- ]/g, '_');

export function createApp({ stores, env = {}, fetchFn = fetch, now = () => Date.now() }) {
  const { records, audio } = stores;
  const find = (id) => ALUNOS.find((a) => a.id === id) || null;
  const authOwner = (req, rec) => !!rec && !!rec.tokenHash && safeEqual(sha256(req.headers.get('x-edit-token') || ''), rec.tokenHash);
  const isAdmin = (req) => !!env.MUSICAS_ADMIN_KEY && safeEqual(req.headers.get('x-admin-key') || '', env.MUSICAS_ADMIN_KEY);
  const sameOrigin = (req) => { const o = req.headers.get('origin'); if (!o) return true; try { return new URL(o).host === new URL(req.url).host; } catch { return false; } };
  const canEdit = (req, rec) => !rec || authOwner(req, rec) || rec.open === true;
  const view = (rec) => ({ choice: rec.choice, youtube: rec.youtube || null, audio: rec.audio || null, updatedAt: rec.updatedAt });

  async function issueToken(old) { // primeira vez (ou edição liberada pelo admin) → novo token
    if (old && !old.open && old.tokenHash) return { token: null, tokenHash: old.tokenHash };
    const token = crypto.randomBytes(24).toString('base64url');
    return { token, tokenHash: sha256(token) };
  }

  async function store(id, old, patch, req) {
    const { token, tokenHash } = await issueToken(old);
    const rec = { id, name: find(id).name, tokenHash, open: false, createdAt: old?.createdAt || now(), ...patch, updatedAt: now() };
    if (old?.audio && rec.choice !== 'arquivo') await audio.delete(id).catch(() => {});
    await records.setJSON('s/' + id, rec);
    return json(200, { ...view(rec), ...(token ? { token } : {}) });
  }

  // GET /api/musicas/alunos
  async function alunos(req) {
    if (req.method !== 'GET') return json(405, { error: 'metodo' });
    const out = [];
    for (const a of ALUNOS) { const r = await records.getJSON('s/' + a.id); out.push({ id: a.id, name: a.name, choice: r ? r.choice : null }); }
    return json(200, { alunos: out });
  }

  // GET /api/musicas/aluno?id=
  async function aluno(req) {
    if (req.method !== 'GET') return json(405, { error: 'metodo' });
    const id = new URL(req.url).searchParams.get('id') || '';
    const a = find(id); if (!a) return json(404, { error: 'nao_encontrado' });
    const rec = await records.getJSON('s/' + id);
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
    const old = await records.getJSON('s/' + id);
    if (!canEdit(req, old)) return json(403, { error: 'ja_enviado' });

    if (b.choice === 'livre') return store(id, old, { choice: 'livre' }, req);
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
    return store(id, old, { choice: 'youtube', youtube: { videoId, title: title || 'Música do YouTube', channel, start, end } }, req);
  }

  // PUT /api/musicas/audio?id=&name=   (corpo = MP3 já cortado)   |   GET (dono ou admin)
  async function audioHandler(req) {
    const u = new URL(req.url); const id = u.searchParams.get('id') || '';
    const a = find(id); if (!a) return json(404, { error: 'nao_encontrado' });
    const rec = await records.getJSON('s/' + id);

    if (req.method === 'GET') {
      if (!rec || rec.choice !== 'arquivo' || (!isAdmin(req) && !authOwner(req, rec))) return json(404, { error: 'sem_audio' });
      const st = await audio.getStream(id); if (!st) return json(404, { error: 'sem_audio' });
      const fn = a.name + '.mp3';
      return new Response(st, { headers: { 'content-type': 'audio/mpeg', 'content-disposition': `attachment; filename="${asciiName(fn)}"; filename*=UTF-8''${encodeURIComponent(fn)}`, 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff', 'x-robots-tag': 'noindex' } });
    }
    if (req.method !== 'PUT') return json(405, { error: 'metodo' });
    if (!sameOrigin(req)) return json(403, { error: 'origem' });
    if (!canEdit(req, rec)) return json(403, { error: 'sem_permissao' });
    if (Number(req.headers.get('content-length') || 0) > MAX_AUDIO_BYTES) return json(413, { error: 'arquivo_grande' });
    const buf = Buffer.from(await req.arrayBuffer());
    if (!buf.length || buf.length > MAX_AUDIO_BYTES) return json(413, { error: 'arquivo_grande' });
    const info = mp3Info(buf);
    if (info.frames < 10) return json(400, { error: 'mp3_invalido' });
    if (info.seconds > MAX_SECONDS + 0.5) return json(400, { error: 'mais_de_40s', seconds: Math.round(info.seconds * 10) / 10 });
    await audio.setBinary(id, buf);
    const audioMeta = { size: buf.length, seconds: Math.round(info.seconds * 10) / 10, kbps: Math.round(info.bitrate / 1000), title: clean(u.searchParams.get('name'), 100) };
    return store(id, rec, { choice: 'arquivo', audio: audioMeta }, req);
  }

  // GET /api/musicas/buscar?q=  — pesquisa no YouTube (API oficial; precisa de MUSICAS_YT_API_KEY)
  const cache = new Map();
  async function buscar(req) {
    if (req.method !== 'GET') return json(405, { error: 'metodo' });
    if (!env.MUSICAS_YT_API_KEY) return json(503, { error: 'sem_chave' });
    const q = clean(new URL(req.url).searchParams.get('q'), 100);
    if (q.length < 3) return json(400, { error: 'curto' });
    const key = q.toLowerCase(), hit = cache.get(key);
    if (hit && now() - hit.at < 6 * 3600 * 1000) return json(200, { resultados: hit.data });
    try {
      const k = encodeURIComponent(env.MUSICAS_YT_API_KEY);
      const s = await (await fetchFn(`https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&videoEmbeddable=true&maxResults=8&q=${encodeURIComponent(q)}&key=${k}`, { signal: AbortSignal.timeout(8000) })).json();
      if (s.error) { console.error('[musicas] YouTube API:', JSON.stringify(s.error).slice(0, 300)); return json(s.error.code === 403 ? 429 : 502, { error: s.error.code === 403 ? 'cota' : 'busca' }); }
      const ids = (s.items || []).map((x) => x.id?.videoId).filter((x) => VIDEO_RE.test(x || ''));
      const d = ids.length ? await (await fetchFn(`https://www.googleapis.com/youtube/v3/videos?part=contentDetails&id=${ids.join(',')}&key=${k}`, { signal: AbortSignal.timeout(8000) })).json() : { items: [] };
      const dur = new Map((d.items || []).map((x) => [x.id, isoToSeconds(x.contentDetails?.duration)]));
      const data = (s.items || []).filter((x) => ids.includes(x.id.videoId)).map((x) => ({ id: x.id.videoId, title: clean(x.snippet?.title, 120), channel: clean(x.snippet?.channelTitle, 80), thumb: `https://i.ytimg.com/vi/${x.id.videoId}/mqdefault.jpg`, seconds: dur.get(x.id.videoId) || 0 }));
      cache.set(key, { at: now(), data });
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
      const rec = await records.getJSON('s/' + String(b?.id || '')); if (!rec) return json(404, { error: 'nao_encontrado' });
      rec.open = true; await records.setJSON('s/' + rec.id, rec); return json(200, { ok: true });
    }
    if (req.method !== 'GET') return json(405, { error: 'metodo' });
    const out = [];
    for (const a of ALUNOS) { const r = await records.getJSON('s/' + a.id); out.push({ id: a.id, name: a.name, record: r ? { ...view(r), open: !!r.open } : null }); }
    return json(200, { alunos: out });
  }

  return { alunos, aluno, escolher, audio: audioHandler, buscar, admin };
}

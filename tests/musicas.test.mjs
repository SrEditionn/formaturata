import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { Mp3Encoder } from '@breezystack/lamejs';
import { createApp, parseYoutubeId } from '../netlify/functions/_musicas/core.mjs';
import { mp3Info } from '../netlify/functions/_musicas/mp3.mjs';
import { memoryMusicStores } from './memory-musicas.mjs';

const SITE = 'https://ta3.example.app';
// MP3 de verdade (tom senoidal) com a duração pedida, 320 kbps
function makeMp3(seconds, kbps = 320) {
  const enc = new Mp3Encoder(1, 44100, kbps), n = Math.round(44100 * seconds), pcm = new Int16Array(n);
  for (let i = 0; i < n; i++) pcm[i] = Math.round(8000 * Math.sin(2 * Math.PI * 440 * i / 44100));
  const out = []; for (let i = 0; i < n; i += 1152) { const b = enc.encodeBuffer(pcm.subarray(i, i + 1152)); if (b.length) out.push(Buffer.from(b)); }
  out.push(Buffer.from(enc.flush())); return Buffer.concat(out);
}

const ytFetch = (status = 200, body = { title: 'Evidências', author_name: 'Chitãozinho & Xororó' }) => async (url) => {
  if (String(url).includes('youtube.com/oembed')) return new Response(JSON.stringify(body), { status });
  throw new Error('rede inesperada ' + url);
};
const setup = (extra = {}) => { const { stores, blobs } = memoryMusicStores();
  return { stores, blobs, app: createApp({ stores, fetchFn: ytFetch(), env: { MUSICAS_ADMIN_KEY: 'chave-admin', ...extra.env }, ...extra.app }) }; };
const post = (p, b, h = {}) => new Request(SITE + p, { method: 'POST', headers: { 'content-type': 'application/json', origin: SITE, ...h }, body: JSON.stringify(b) });
const get = (p, h = {}) => new Request(SITE + p, { headers: h });
const put = (p, body, h = {}) => new Request(SITE + p, { method: 'PUT', headers: { origin: SITE, 'content-type': 'audio/mpeg', ...h }, body });

test('links do YouTube são reconhecidos; outras plataformas são recusadas', () => {
  for (const u of ['https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'https://youtu.be/dQw4w9WgXcQ?t=10', 'https://music.youtube.com/watch?v=dQw4w9WgXcQ&si=x', 'https://m.youtube.com/shorts/dQw4w9WgXcQ', 'https://www.youtube.com/embed/dQw4w9WgXcQ'])
    assert.equal(parseYoutubeId(u), 'dQw4w9WgXcQ', u);
  for (const u of ['https://open.spotify.com/track/abc', 'https://soundcloud.com/a/b', 'https://evil.com/watch?v=dQw4w9WgXcQ', 'https://youtube.com.evil.com/watch?v=dQw4w9WgXcQ', 'javascript:alert(1)', 'texto', 'https://www.youtube.com/watch?v=curto'])
    assert.equal(parseYoutubeId(u), null, u);
});

test('lista traz os 28 alunos com o status de cada um', async () => {
  const { app } = setup();
  const r = await (await app.alunos(get('/api/musicas/alunos'))).json();
  assert.equal(r.alunos.length, 28); assert.ok(r.alunos.every((a) => a.choice === null));
  assert.ok(r.alunos.some((a) => a.name === 'Renan Jordan de Albuquerque Teixeira'));
});

test('"qualquer música" é registrado e devolve o token só na primeira vez', async () => {
  const { app } = setup();
  const d = await (await app.escolher(post('/api/musicas/escolher', { id: 'a01', choice: 'livre' }))).json();
  assert.equal(d.choice, 'livre'); assert.ok(d.token);
  const lista = await (await app.alunos(get('/api/musicas/alunos'))).json();
  assert.equal(lista.alunos[0].choice, 'livre');
  const troca = await (await app.escolher(post('/api/musicas/escolher', { id: 'a01', choice: 'youtube', link: 'https://youtu.be/dQw4w9WgXcQ', start: 10, end: 50 }, { 'x-edit-token': d.token }))).json();
  assert.equal(troca.token, undefined); assert.equal(troca.youtube.videoId, 'dQw4w9WgXcQ');
});

test('YouTube: guarda id e trecho; título vem do YouTube; máx. 40 s; só YouTube', async () => {
  const { app } = setup();
  const ok = await app.escolher(post('/api/musicas/escolher', { id: 'a02', choice: 'youtube', link: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', start: 65, end: 105, title: 'forjado' }));
  const d = await ok.json(); assert.equal(ok.status, 200);
  assert.deepEqual([d.youtube.start, d.youtube.end, d.youtube.title], [65, 105, 'Evidências']);
  const bad = async (b) => (await app.escolher(post('/api/musicas/escolher', { id: 'a03', choice: 'youtube', ...b }))).json();
  assert.equal((await bad({ link: 'https://open.spotify.com/track/x', start: 0, end: 30 })).error, 'so_youtube');
  assert.equal((await bad({ videoId: 'dQw4w9WgXcQ', start: 0, end: 41 })).error, 'trecho_longo');
  assert.equal((await bad({ videoId: 'dQw4w9WgXcQ', start: 50, end: 50 })).error, 'trecho');
  assert.equal((await bad({ videoId: 'dQw4w9WgXcQ', start: -5, end: 20 })).error, 'trecho');
  const edited = await app.escolher(post('/api/musicas/escolher',
    { id: 'a02', choice: 'youtube', videoId: 'dQw4w9WgXcQ', start: 0, end: 40 }, { 'x-edit-token': d.token }));
  assert.equal((await edited.json()).youtube.end, 40);
});

test('vídeo removido/privado é recusado; YouTube fora do ar não trava o envio', async () => {
  const off = setup({ app: { fetchFn: ytFetch(404, {}) } });
  const r = await off.app.escolher(post('/api/musicas/escolher', { id: 'a04', choice: 'youtube', videoId: 'dQw4w9WgXcQ', start: 0, end: 30 }));
  assert.equal((await r.json()).error, 'video_indisponivel');
  const down = setup({ app: { fetchFn: async () => { throw new Error('rede'); } } });
  const r2 = await down.app.escolher(post('/api/musicas/escolher', { id: 'a04', choice: 'youtube', videoId: 'dQw4w9WgXcQ', start: 0, end: 30, title: 'Minha música' }));
  assert.equal(r2.status, 200); assert.equal((await r2.json()).youtube.title, 'Minha música');
});

test('sem o token ninguém altera nem vê a escolha de outro aluno', async () => {
  const { app } = setup();
  const d = await (await app.escolher(post('/api/musicas/escolher', { id: 'a05', choice: 'livre' }))).json();
  assert.equal((await app.escolher(post('/api/musicas/escolher', { id: 'a05', choice: 'livre' }))).status, 403);
  assert.equal((await app.escolher(post('/api/musicas/escolher', { id: 'a05', choice: 'livre' }, { 'x-edit-token': 'errado' }))).status, 403);
  const estranho = await (await app.aluno(get('/api/musicas/aluno?id=a05'))).json();
  assert.equal(estranho.record, null); assert.equal(estranho.editable, false);
  const dono = await (await app.aluno(get('/api/musicas/aluno?id=a05', { 'x-edit-token': d.token }))).json();
  assert.equal(dono.record.choice, 'livre');
});

test('id inexistente e origem de outro site são recusados', async () => {
  const { app } = setup();
  assert.equal((await app.escolher(post('/api/musicas/escolher', { id: 'zz', choice: 'livre' }))).status, 404);
  assert.equal((await app.escolher(post('/api/musicas/escolher', { id: 'a01', choice: 'livre' }, { origin: 'https://golpe.example' }))).status, 403);
  assert.equal((await app.escolher(post('/api/musicas/escolher', { id: 'a01', choice: 'rap' }))).status, 400);
});

test('o servidor mede o MP3: 40 s passa, 41 s+ não passa', async () => {
  const ok = makeMp3(40), longo = makeMp3(55);
  const a = mp3Info(ok); assert.ok(Math.abs(a.seconds - 40) < 0.2, String(a.seconds)); assert.equal(a.bitrate, 320000);
  assert.ok(ok.length < 2.5 * 1024 * 1024, 'um trecho de 40 s em 320 kbps cabe no limite');
  const { app, stores } = setup();
  const r = await app.audio(put('/api/musicas/audio?id=a06&name=Minha%20m%C3%BAsica', ok));
  const d = await r.json(); assert.equal(r.status, 200); assert.equal(d.choice, 'arquivo'); assert.equal(d.audio.kbps, 320); assert.equal(stores.audio.files.size, 1);
  const r2 = await app.audio(put('/api/musicas/audio?id=a07', longo)); assert.equal(r2.status, 400); assert.equal((await r2.json()).error, 'mais_de_40s');
  assert.equal(stores.audio.files.size, 1);
});

test('arquivo que não é MP3, vazio ou grande demais é recusado', async () => {
  const { app } = setup();
  assert.equal((await app.audio(put('/api/musicas/audio?id=a08', Buffer.from('<html>não sou mp3</html>'.repeat(50))))).status, 400);
  assert.equal((await app.audio(put('/api/musicas/audio?id=a08', Buffer.alloc(0)))).status, 413);
  assert.equal((await app.audio(put('/api/musicas/audio?id=a08', Buffer.alloc(3 * 1024 * 1024, 1)))).status, 413);
});

test('áudio de outro aluno não é sobrescrito; só dono/admin baixam; nome do arquivo = nome do aluno', async () => {
  const { app } = setup(); const mp3 = makeMp3(20);
  const d = await (await app.audio(put('/api/musicas/audio?id=a09', mp3))).json();
  assert.equal((await app.audio(put('/api/musicas/audio?id=a09', mp3))).status, 403);                 // outro aparelho
  assert.equal((await app.audio(get('/api/musicas/audio?id=a09'))).status, 404);                       // estranho não baixa
  const dono = await app.audio(get('/api/musicas/audio?id=a09', { 'x-edit-token': d.token }));
  assert.equal(dono.status, 200); assert.equal(Buffer.from(await dono.arrayBuffer()).length, mp3.length);
  const adm = await app.audio(get('/api/musicas/audio?id=a09', { 'x-admin-key': 'chave-admin' }));
  assert.match(adm.headers.get('content-disposition'), /filename\*=UTF-8''Gabriel%20Ferreira%20Barroso\.mp3/);
});

test('trocar de arquivo para YouTube apaga o MP3 guardado', async () => {
  const { app, stores } = setup(); const d = await (await app.audio(put('/api/musicas/audio?id=a10', makeMp3(10)))).json();
  assert.equal(stores.audio.files.size, 1);
  await app.escolher(post('/api/musicas/escolher', { id: 'a10', choice: 'youtube', videoId: 'dQw4w9WgXcQ', start: 0, end: 20 }, { 'x-edit-token': d.token }));
  assert.equal(stores.audio.files.size, 0);
});

test('busca no YouTube: usa a API oficial, tem cache e avisa quando falta a chave', async () => {
  assert.equal((await setup().app.buscar(get('/api/musicas/buscar?q=evidencias'))).status, 503);
  let calls = 0;
  const fetchFn = async (url) => { calls++; const u = String(url);
    if (u.includes('/search')) return new Response(JSON.stringify({ items: [{ id: { videoId: 'dQw4w9WgXcQ' }, snippet: { title: 'Evidências', channelTitle: 'Canal' } }] }));
    return new Response(JSON.stringify({ items: [{ id: 'dQw4w9WgXcQ', contentDetails: { duration: 'PT4M5S' } }] })); };
  const { app } = setup({ env: { MUSICAS_YT_API_KEY: 'k' }, app: { fetchFn } });
  const r = await (await app.buscar(get('/api/musicas/buscar?q=evidencias'))).json();
  assert.deepEqual(r.resultados[0], { id: 'dQw4w9WgXcQ', title: 'Evidências', channel: 'Canal', thumb: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/mqdefault.jpg', seconds: 245 });
  await app.buscar(get('/api/musicas/buscar?q=Evidencias')); assert.equal(calls, 2); // 2ª busca veio do cache
  assert.equal((await app.buscar(get('/api/musicas/buscar?q=ab'))).status, 400);
});

test('admin: exige a chave, lista tudo sem token e libera a edição de quem perdeu o aparelho', async () => {
  const { app } = setup();
  const d = await (await app.escolher(post('/api/musicas/escolher', { id: 'a11', choice: 'livre' }))).json();
  assert.equal((await app.admin(get('/api/musicas/admin'))).status, 401);
  const all = await (await app.admin(get('/api/musicas/admin', { 'x-admin-key': 'chave-admin' }))).json();
  assert.equal(all.alunos.length, 28); assert.equal(all.alunos[10].record.choice, 'livre');
  assert.ok(!JSON.stringify(all).includes(d.token) && !JSON.stringify(all).includes('tokenHash'));
  await app.admin(post('/api/musicas/admin', { id: 'a11' }, { 'x-admin-key': 'chave-admin' }));
  const novo = await (await app.escolher(post('/api/musicas/escolher', { id: 'a11', choice: 'livre' }))).json();
  assert.ok(novo.token && novo.token !== d.token);
  assert.equal((await app.escolher(post('/api/musicas/escolher', { id: 'a11', choice: 'livre' }, { 'x-edit-token': d.token }))).status, 403);
  assert.equal((await setup({ env: { MUSICAS_ADMIN_KEY: '' } }).app.admin(get('/api/musicas/admin'))).status, 503);
});

test('bloqueia o mesmo vídeo ou título, inclusive escolhas já salvas antes da atualização', async () => {
  const { app, blobs, stores } = setup({ app: { fetchFn: ytFetch(503, {}) } });
  const token = 'token-antigo';
  await blobs.setJSON('s/a01', {
    id: 'a01',
    choice: 'youtube',
    tokenHash: createHash('sha256').update(token).digest('hex'),
    youtube: { videoId: 'dQw4w9WgXcQ', title: 'Evidências – Ao Vivo', start: 0, end: 20 },
  });
  const submit = (id, videoId, title, headers) => app.escolher(post('/api/musicas/escolher',
    { id, choice: 'youtube', videoId, start: 15, end: 45, title }, headers));

  for (const r of [
    await submit('a02', 'dQw4w9WgXcQ', 'Outro título'),
    await submit('a02', 'aaaaaaaaaaa', '  EVIDENCIAS ao-vivo '),
    await app.audio(put('/api/musicas/audio?id=a02&name=Evidencias%20ao%20vivo', makeMp3(3))),
  ]) {
    assert.equal(r.status, 409);
    assert.deepEqual(await r.json(), { error: 'musica_duplicada' });
  }
  assert.equal(stores.audio.files.size, 0);
  assert.equal((await submit('a01', 'dQw4w9WgXcQ', 'Ainda a mesma', { 'x-edit-token': token })).status, 200);
  assert.equal((await submit('a02', 'aaaaaaaaaaa', 'Evidências – Ao Vivo')).status, 200);
  assert.ok((await blobs.get('turma/v1')).a01);
});

test('envios simultâneos da mesma música têm um único vencedor', async () => {
  const { app } = setup();
  const send = (id) => app.escolher(post('/api/musicas/escolher',
    { id, choice: 'youtube', videoId: 'dQw4w9WgXcQ', start: 0, end: 30 }));
  const results = await Promise.all([send('a03'), send('a04')]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  for (const id of ['a01', 'a02']) {
    assert.equal((await app.escolher(post('/api/musicas/escolher', { id, choice: 'livre' }))).status, 200);
  }
  const list = await (await app.alunos(get('/api/musicas/alunos'))).json();
  assert.equal(list.alunos.filter((a) => a.choice === 'youtube').length, 1);
});

test('bloqueia o mesmo MP3 reenviado com outro título', async () => {
  const { app, stores } = setup();
  const mp3 = makeMp3(3);
  assert.equal((await app.audio(put('/api/musicas/audio?id=a03&name=musica', mp3))).status, 200);
  const response = await app.audio(put('/api/musicas/audio?id=a04&name=outro', mp3));
  assert.equal(response.status, 409);
  assert.deepEqual(await response.json(), { error: 'musica_duplicada' });
  assert.equal(stores.audio.files.size, 1);
});

test('falha no armazenamento mantém os nomes e indica que os status estão indisponíveis', async () => {
  const { app } = setup({ app: { stores: { records: { async read() { throw new Error('Token expired'); } } } } });
  const r = await app.alunos(get('/api/musicas/alunos'));
  const d = await r.json();
  assert.equal(r.status, 503);
  assert.equal(d.error, 'indisponivel');
  assert.equal(d.alunos.length, 28);
  assert.ok(d.alunos.every((a) => !Object.hasOwn(a, 'choice')));
});

test('gera e serve MP3 do YouTube após salvar, mantendo a escolha original', async () => {
  const queued = [];
  const mp3 = makeMp3(2);
  const { app } = setup({ app: {
    queueYoutube: async (id) => { queued.push(id); return true; },
    renderYoutubeAudio: async (clip) => { assert.deepEqual([clip.start, clip.end], [15, 17]); return mp3; },
  } });
  const saved = await app.escolher(post('/api/musicas/escolher',
    { id: 'a01', choice: 'youtube', videoId: 'dQw4w9WgXcQ', start: 15, end: 17 }));
  assert.equal(saved.status, 200);
  assert.deepEqual(queued, ['a01']);
  const admin = { 'x-admin-key': 'chave-admin' };
  assert.equal((await app.admin(post('/api/musicas/admin', { action: 'preparar' }, admin))).status, 202);
  await app.preparar(post('/api/musicas/preparar', {}, admin));
  assert.deepEqual(queued, ['a01', '', 'a01']);
  await app.preparar(post('/api/musicas/preparar', { id: 'a01' }, admin));
  const result = await (await app.admin(get('/api/musicas/admin', admin))).json();
  assert.equal(result.alunos[0].record.choice, 'youtube');
  assert.equal(result.alunos[0].record.youtube.start, 15);
  assert.equal(result.alunos[0].record.audio.seconds, 2);
  const served = await app.audio(get('/api/musicas/audio?id=a01', admin));
  assert.equal(served.headers.get('content-type'), 'audio/mpeg');
  assert.deepEqual(Buffer.from(await served.arrayBuffer()), mp3);
  assert.equal((await app.audio(get('/api/musicas/audio?id=a01'))).status, 404);
});

test('recusa anexar um MP3 feito para um trecho que já mudou', async () => {
  const { app } = setup();
  const admin = { 'x-admin-key': 'chave-admin' };
  await app.escolher(post('/api/musicas/escolher', { id: 'a01', choice: 'youtube', videoId: 'dQw4w9WgXcQ', start: 14, end: 17 }));
  const rejected = await app.audio(put('/api/musicas/audio?id=a01&versao-youtube=dQw4w9WgXcQ:15:17', makeMp3(2), admin));
  assert.equal(rejected.status, 409);
  const accepted = await app.audio(put('/api/musicas/audio?id=a01&versao-youtube=dQw4w9WgXcQ:14:17', makeMp3(3), admin));
  assert.equal(accepted.status, 200);
});

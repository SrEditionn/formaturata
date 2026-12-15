(function () {
  'use strict';
  var MAX = 40;
  var root = document.getElementById('root');
  var $ = function (s, p) { return (p || document).querySelector(s); };
  function h(tag, attrs) {
    var e = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      if (k === 'class') e.className = attrs[k]; else if (k === 'text') e.textContent = attrs[k];
      else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), attrs[k]); else e.setAttribute(k, attrs[k]);
    });
    for (var i = 2; i < arguments.length; i++) { var c = arguments[i]; if (c != null) e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); }
    return e;
  }
  var fmt = function (s) { s = Math.max(0, Math.round(s)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
  function toast(t) { var el = $('#toast'); el.textContent = t; el.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(function () { el.hidden = true; }, 4500); }
  function ls(k, v) { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) { return null; } }
  function ytId(input) {
    try {
      var u = new URL(String(input).trim()); if (!/^https?:$/.test(u.protocol)) return null;
      var host = u.hostname.replace(/^www\.|^m\./, ''), id = null;
      if (host === 'youtu.be') id = u.pathname.slice(1).split('/')[0];
      else if (host === 'youtube.com' || host === 'music.youtube.com') {
        if (u.pathname === '/watch') id = u.searchParams.get('v'); else { var m = u.pathname.match(/^\/(?:shorts|embed|live|v)\/([^/?]+)/); id = m && m[1]; }
      }
      return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
    } catch (e) { return null; }
  }
  function api(path, opts, token) {
    opts = opts || {};
    opts.headers = Object.assign({}, opts.headers || {});
    if (token) opts.headers['x-edit-token'] = token;
    var controller = new AbortController();
    var timeout = setTimeout(function () { controller.abort(); }, opts.method ? 45000 : 15000);
    opts.signal = controller.signal;
    return fetch(path, opts).then(function (r) {
      return r.json().catch(function () { return null; }).then(function (d) {
        return Object.assign({}, d, { _status: r.status, _ok: r.ok && !!d });
      });
    }).catch(function () { return { _ok: false, error: 'conexao' }; })
      .finally(function () { clearTimeout(timeout); });
  }
  var ERR = {
    musica_duplicada: 'Essa música já está sendo usada por um aluno. Escolha outra.',
    indisponivel: 'O serviço está temporariamente indisponível. Tente de novo em instantes.',
    conexao: 'Conexão interrompida. Verifique a internet e tente de novo.',
    so_youtube: 'Só aceitamos links do YouTube (youtube.com ou youtu.be). Cole o link da música no YouTube.',
    video_indisponivel: 'Esse vídeo não pode ser usado (privado, removido ou bloqueado). Escolha outro.',
    trecho_longo: 'O trecho pode ter no máximo 40 segundos.', trecho: 'Trecho inválido. Ajuste o início e a duração.',
    ja_enviado: 'Essa pessoa já escolheu a música. Para mudar, use o aparelho/link de quem escolheu ou peça ao organizador para liberar.',
    sem_permissao: 'Essa pessoa já escolheu a música. Peça ao organizador para liberar a edição.',
    mais_de_40s: 'O arquivo ficou com mais de 40 segundos. Corte um trecho menor.', mp3_invalido: 'Não consegui ler o áudio. Tente outro arquivo.',
    arquivo_grande: 'O trecho ficou grande demais. Escolha um trecho menor.'
  };
  var errText = function (d) { return ERR[d.error] || 'Algo deu errado. Tente de novo.'; };

  // ───── YouTube IFrame API ─────
  var ytReady = null;
  function loadYT() {
    if (ytReady) return ytReady;
    ytReady = new Promise(function (res, rej) {
      if (window.YT && window.YT.Player) return res();
      var prev = window.onYouTubeIframeAPIReady; window.onYouTubeIframeAPIReady = function () { if (prev) prev(); res(); };
      var s = document.createElement('script'); s.src = 'https://www.youtube.com/iframe_api'; s.onerror = function () { ytReady = null; rej(new Error('yt')); }; document.head.appendChild(s);
    });
    return ytReady;
  }

  // ───── componente de corte (início + duração ≤ 40 s) ─────
  // media: { duration(), seek(t), play(), pause(), time() }
  function trimUI(opts) {
    var st = { start: 0, len: Math.min(MAX, 30), dur: opts.duration || 0 };
    var box = h('div', { class: 'trim' });
    var sRange = h('input', { type: 'range', min: '0', max: '0', step: '1', value: '0', 'aria-label': 'Início do trecho' });
    var lRange = h('input', { type: 'range', min: '1', max: String(MAX), step: '1', value: String(st.len), 'aria-label': 'Duração do trecho' });
    var sLab = h('b'), lLab = h('b'), sum = h('div', { class: 'sum' });
    var play = h('button', { class: 'btn ghost', type: 'button' }), timer = null;
    function limits() {
      var maxStart = Math.max(0, Math.floor(st.dur) - 1); sRange.max = String(maxStart);
      st.start = Math.min(st.start, maxStart);
      var maxLen = st.dur ? Math.max(1, Math.min(MAX, Math.floor(st.dur - st.start))) : MAX;
      lRange.max = String(maxLen); st.len = Math.min(Math.max(1, st.len), maxLen);
      sRange.value = String(st.start); lRange.value = String(st.len);
      sLab.textContent = fmt(st.start); lLab.textContent = st.len + ' s';
      sum.textContent = ''; sum.appendChild(document.createTextNode('Trecho: ')); sum.appendChild(h('b', { text: fmt(st.start) + ' → ' + fmt(st.start + st.len) })); sum.appendChild(document.createTextNode(' (' + st.len + ' s, máximo ' + MAX + ' s)'));
      stop();
    }
    function stop() { clearInterval(timer); timer = null; play.textContent = '▶ Ouvir trecho'; try { opts.media.pause(); } catch (e) { /* */ } }
    function nudge(d) { return h('button', { type: 'button', text: (d > 0 ? '+' : '−') + Math.abs(d) + ' s', onclick: function () { st.start = Math.max(0, st.start + d); limits(); } }); }
    sRange.addEventListener('input', function () { st.start = +sRange.value; limits(); });
    lRange.addEventListener('input', function () { st.len = +lRange.value; limits(); });
    play.onclick = function () {
      if (timer) { stop(); return; }
      opts.media.seek(st.start); opts.media.play(); play.textContent = '⏸ Parar';
      timer = setInterval(function () { if (opts.media.time() >= st.start + st.len - 0.1) stop(); }, 150);
    };
    var save = h('button', { class: 'btn', type: 'button', text: opts.saveLabel, onclick: function () { stop(); opts.onSave(st, save); } });
    box.appendChild(h('label', null, 'Início do trecho ', sLab)); box.appendChild(sRange);
    box.appendChild(h('div', { class: 'nudge' }, nudge(-5), nudge(-1), nudge(1), nudge(5)));
    box.appendChild(h('label', null, 'Duração ', lLab)); box.appendChild(lRange);
    box.appendChild(sum); box.appendChild(h('div', { class: 'btns' }, play, save));
    limits();
    return { el: box, setDuration: function (d) { st.dur = d; limits(); }, stop: stop, state: st };
  }

  // ───── estado e telas ─────
  var students = [], cur = null, token = '';
  var listAvailable = false, listRequest = 0;

  function retryMessage(message, retry) {
    return h('div', { class: 'info' }, h('p', { text: message }),
      h('button', { class: 'pill', type: 'button', text: 'Tentar de novo', onclick: retry }));
  }

  function chip(c) {
    if (c === 'livre') return h('span', { class: 'chip free', text: 'Qualquer música' });
    if (c === 'youtube') return h('span', { class: 'chip ok', text: '✓ YouTube' });
    if (c === 'arquivo') return h('span', { class: 'chip ok', text: '✓ Arquivo' });
    return h('span', { class: 'chip', text: c === null ? 'Pendente' : 'Status indisponível' });
  }

  function showList() {
    var oldSearch = $('input[aria-label="Procurar nome"]', root);
    var query = oldSearch ? oldSearch.value : '';
    var focused = oldSearch === document.activeElement;
    cur = null; history.replaceState(null, '', '/musicas'); root.textContent = '';
    if (!listAvailable) {
      root.appendChild(retryMessage(students.length ? 'A lista está visível. Os status podem estar desatualizados.' : 'Não consegui carregar os nomes da turma.', loadList));
    }
    if (!students.length) return;
    var done = students.filter(function (s) { return s.choice; }).length;
    var f = h('input', { class: 'search', type: 'search', placeholder: 'Procurar seu nome…', 'aria-label': 'Procurar nome', autocomplete: 'off' });
    f.value = query;
    var list = h('div', { class: 'list' });
    function draw() {
      var q = f.value.trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''); list.textContent = '';
      students.forEach(function (s) {
        if (q && s.name.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').indexOf(q) < 0) return;
        list.appendChild(h('button', { class: 'row', type: 'button', onclick: function () { openStudent(s.id); } }, h('span', { class: 'nm', text: s.name }), chip(s.choice)));
      });
      if (!list.firstChild) list.appendChild(h('div', { class: 'msg', text: 'Nenhum nome encontrado.' }));
    }
    f.addEventListener('input', draw); draw();
    if (listAvailable) root.appendChild(h('div', { class: 'info' }, h('b', { text: done + ' de ' + students.length }), ' já escolheram. Toque no seu nome; se não tiver preferência, é só marcar "qualquer música".'));
    root.appendChild(f); root.appendChild(list);
    if (focused) f.focus();
  }

  function openStudent(id) {
    ++listRequest;
    root.textContent = ''; root.appendChild(h('div', { class: 'msg', text: 'Carregando…' }));
    var hashT = new URLSearchParams(location.hash.slice(1)).get('t');
    token = hashT || ls('musicas:tok:' + id) || '';
    api('/api/musicas/aluno?id=' + encodeURIComponent(id), {}, token).then(function (d) {
      if (d._status === 404) { toast('Aluno não encontrado.'); return loadList(); }
      if (!d._ok) {
        root.textContent = '';
        root.appendChild(h('button', { class: 'pill', type: 'button', text: '← Todos os nomes', onclick: loadList }));
        root.appendChild(retryMessage('Não consegui abrir a escolha. Verifique a conexão e tente de novo.', function () { openStudent(id); }));
        return;
      }
      cur = d; if (hashT) ls('musicas:tok:' + id, hashT);
      history.replaceState(null, '', '/musicas?a=' + encodeURIComponent(id) + (token ? '#t=' + encodeURIComponent(token) : ''));
      showStudent();
    });
  }

  var activePlayer = null;
  function showStudent() {
    var d = cur; root.textContent = ''; activePlayer = null;
    root.appendChild(h('button', { class: 'pill', type: 'button', text: '← Todos os nomes', onclick: function () { loadList(); } }));
    root.appendChild(h('h2', { class: 'h2s', text: d.name }));

    if (d.record) root.appendChild(currentCard(d));
    else if (d.enviado && !d.editable) {
      root.appendChild(h('div', { class: 'status wait' }, h('div', { class: 'ico', text: '🔒' }), h('h2', { text: 'Música já escolhida' }), h('p', { text: 'Para mudar, abra pelo mesmo aparelho (ou link privado) de quem escolheu, ou peça ao organizador para liberar.' })));
      return;
    }
    root.appendChild(h('div', { class: 'h2s', text: d.record ? 'Alterar música' : 'Escolher música' }));
    var tabs = h('div', { class: 'tabs', role: 'tablist' }), body = h('div');
    var defs = [['Buscar', tabBuscar], ['Link', tabLink], ['Arquivo', tabArquivo], ['Qualquer', tabLivre]];
    function sel(i) { if (activePlayer && activePlayer.destroy) { try { activePlayer.destroy(); } catch (e) { /* */ } } activePlayer = null; Array.prototype.forEach.call(tabs.children, function (b, j) { b.setAttribute('aria-selected', j === i); }); body.textContent = ''; body.appendChild(defs[i][1]()); }
    defs.forEach(function (x, i) { tabs.appendChild(h('button', { type: 'button', role: 'tab', text: x[0], onclick: function () { sel(i); } })); });
    root.appendChild(tabs); root.appendChild(body); sel(0);
  }
  function loadList() {
    var request = ++listRequest;
    if (students.length) showList();
    else {
      root.textContent = '';
      root.appendChild(h('div', { class: 'msg', text: 'Carregando…' }));
    }
    function refresh(attempt) {
      if (request !== listRequest) return;
      api('/api/musicas/alunos').then(function (d) {
        if (request !== listRequest) return;
        listAvailable = d._ok && Array.isArray(d.alunos) && d.alunos.length > 0;
        if (listAvailable || (!students.length && Array.isArray(d.alunos))) students = d.alunos;
        showList();
        if (!listAvailable && attempt < 2) {
          setTimeout(function () { refresh(attempt + 1); }, 1500 * (attempt + 1));
        }
      });
    }
    refresh(0);
  }

  function currentCard(d) {
    var r = d.record, c = h('div', { class: 'status ok' });
    c.appendChild(h('div', { class: 'ico', text: '✅' })); c.appendChild(h('h2', { text: 'Música salva' }));
    if (r.choice === 'livre') c.appendChild(h('p', { text: 'Você marcou: pode ser qualquer música.' }));
    if (r.choice === 'youtube') {
      var y = r.youtube;
      c.appendChild(h('div', { class: 'cur', style: 'margin-top:12px;text-align:left' }, h('img', { src: 'https://i.ytimg.com/vi/' + y.videoId + '/mqdefault.jpg', alt: '' }), h('div', { class: 't' }, h('b', { text: y.title }), h('span', { text: y.channel + ' · trecho ' + fmt(y.start) + ' → ' + fmt(y.end) + ' (' + (y.end - y.start) + ' s)' }))));
    }
    if (r.choice === 'arquivo') {
      c.appendChild(h('p', { text: 'Arquivo enviado: ' + (r.audio.title || 'áudio') + ' · ' + r.audio.seconds + ' s · MP3 ' + r.audio.kbps + ' kbps' }));
      var au = h('audio', { controls: '', style: 'width:100%;margin-top:10px' });
      fetch('/api/musicas/audio?id=' + encodeURIComponent(cur.id), { headers: { 'x-edit-token': token } }).then(function (x) { return x.ok ? x.blob() : null; }).then(function (b) { if (b) au.src = URL.createObjectURL(b); });
      c.appendChild(au);
    }
    return c;
  }

  function saved(d, target) {
    if (d.token) ls('musicas:tok:' + target.id, d.token);
    var student = students.find(function (s) { return s.id === target.id; });
    if (student) student.choice = d.choice;
    toast('Música salva! ✓');
    if (cur !== target) return;
    if (d.token) token = d.token;
    cur.enviado = true;
    cur.editable = true;
    cur.record = d;
    history.replaceState(null, '', '/musicas?a=' + encodeURIComponent(cur.id) + (token ? '#t=' + encodeURIComponent(token) : ''));
    showStudent();
  }

  function tabLivre() {
    var p = h('div', { class: 'panel' }, h('h3', { text: 'Pode ser qualquer música' }), h('p', { class: 'hint', text: 'Sem preferência? Os organizadores escolhem uma música para o seu momento.' }));
    var b = h('button', { class: 'btn', type: 'button', text: 'Confirmar: qualquer música', onclick: function () {
      var target = cur;
      b.disabled = true; api('/api/musicas/escolher', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: target.id, choice: 'livre' }) }, token).then(function (d) { if (d._ok) saved(d, target); else { toast(errText(d)); b.disabled = false; } });
    } });
    p.appendChild(b); return p;
  }

  // ── trecho do YouTube: player + corte ──
  function ytTrim(wrap, videoId, fallbackTitle) {
    wrap.textContent = '';
    var pbox = h('div', { class: 'player' }, h('div', { id: 'ytp' })), msg = h('div', { class: 'hint', text: 'Carregando o vídeo…' });
    var player = null, trim = null, info = { title: fallbackTitle || '', channel: '' };
    var media = { seek: function (t) { player.seekTo(t, true); }, play: function () { player.playVideo(); }, pause: function () { try { player.pauseVideo(); } catch (e) { /* */ } }, time: function () { return player.getCurrentTime(); } };
    trim = trimUI({ duration: 0, media: media, saveLabel: 'Salvar esta música', onSave: function (st, btn) {
      var target = cur;
      btn.disabled = true; btn.textContent = 'Salvando…';
      try { var vd = player.getVideoData(); info.title = vd.title || info.title; info.channel = vd.author || ''; } catch (e) { /* */ }
      api('/api/musicas/escolher', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: target.id, choice: 'youtube', videoId: videoId, start: Math.round(st.start), end: Math.round(st.start + st.len), title: info.title, channel: info.channel }) }, token)
        .then(function (d) { if (d._ok) saved(d, target); else { toast(errText(d)); btn.disabled = false; btn.textContent = 'Salvar esta música'; } });
    } });
    wrap.appendChild(h('div', { class: 'panel' }, pbox, msg, trim.el));
    loadYT().then(function () {
      player = new YT.Player('ytp', { videoId: videoId, playerVars: { playsinline: 1, rel: 0, modestbranding: 1, origin: location.origin }, events: {
        onReady: function () {
          var n = 0, iv = setInterval(function () { var d = player.getDuration(); if (d > 0 || ++n > 25) { clearInterval(iv); if (d > 0) trim.setDuration(d); msg.textContent = d > 0 ? 'Ouça a música inteira, escolha o início e salve o trecho de até 40 s.' : 'Escolha o início e a duração do trecho.'; } }, 250);
        },
        onError: function () { msg.className = 'err'; msg.textContent = 'Esse vídeo não pode ser reproduzido aqui (bloqueado ou removido). Escolha outro.'; }
      } });
      activePlayer = { destroy: function () { try { trim.stop(); player.destroy(); } catch (e) { /* */ } } };
    }).catch(function () { msg.className = 'err'; msg.textContent = 'Não consegui carregar o player do YouTube. Verifique a conexão.'; });
  }

  function tabBuscar() {
    var out = h('div'), wrap = h('div');
    var inp = h('input', { class: 'search', type: 'search', placeholder: 'Nome da música ou artista…', autocomplete: 'off', 'aria-label': 'Buscar música' });
    var go = h('button', { class: 'btn', type: 'button', text: 'Buscar' });
    function run() {
      var q = inp.value.trim(); if (q.length < 3) { out.textContent = ''; out.appendChild(h('div', { class: 'err', text: 'Digite pelo menos 3 letras.' })); return; }
      out.textContent = ''; out.appendChild(h('div', { class: 'hint', text: 'Buscando…' })); go.disabled = true;
      api('/api/musicas/buscar?q=' + encodeURIComponent(q)).then(function (d) {
        go.disabled = false; out.textContent = '';
        if (d.error === 'sem_chave') return out.appendChild(h('div', { class: 'err', text: 'A busca ainda não está ativada. Use a aba "Link" e cole o link do YouTube.' }));
        if (d.error === 'cota') return out.appendChild(h('div', { class: 'err', text: 'O limite de buscas de hoje acabou. Use a aba "Link" e cole o link do YouTube.' }));
        if (!d._ok) return out.appendChild(h('div', { class: 'err', text: 'Não consegui buscar agora. Tente de novo ou use a aba "Link".' }));
        if (!d.resultados.length) return out.appendChild(h('div', { class: 'hint', text: 'Nada encontrado. Tente outras palavras (ex.: nome da música + artista).' }));
        d.resultados.forEach(function (r) {
          out.appendChild(h('button', { class: 'res', type: 'button', onclick: function () { out.textContent = ''; wrap.textContent = ''; ytTrim(wrap, r.id, r.title); wrap.scrollIntoView({ behavior: 'smooth' }); } },
            h('img', { src: r.thumb, alt: '', loading: 'lazy' }), h('div', null, h('b', { text: r.title }), h('span', { text: r.channel + (r.seconds ? ' · ' + fmt(r.seconds) : '') }))));
        });
      }).catch(function () { go.disabled = false; out.textContent = ''; out.appendChild(h('div', { class: 'err', text: 'Sem conexão.' })); });
    }
    go.onclick = run; inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') run(); });
    return h('div', null, h('div', { class: 'panel' }, h('h3', { text: 'Buscar a música' }), h('p', { class: 'hint', text: 'Escreva o nome e confira se é a música certa antes de escolher.' }), h('div', { class: 'field' }, inp, go), out), wrap);
  }

  function tabLink() {
    var wrap = h('div'), err = h('div', { class: 'err' });
    var inp = h('input', { class: 'search', type: 'url', placeholder: 'https://www.youtube.com/watch?v=…', autocomplete: 'off', 'aria-label': 'Link do YouTube' });
    var go = h('button', { class: 'btn', type: 'button', text: 'Continuar', onclick: function () {
      var id = ytId(inp.value); err.textContent = ''; wrap.textContent = '';
      if (!id) { err.textContent = ERR.so_youtube; return; }
      ytTrim(wrap, id, ''); wrap.scrollIntoView({ behavior: 'smooth' });
    } });
    return h('div', null, h('div', { class: 'panel' }, h('h3', { text: 'Colar o link do YouTube' }), h('p', { class: 'hint', text: 'Só aceitamos links do YouTube (youtube.com ou youtu.be).' }), h('div', { class: 'field' }, inp, go), err), wrap);
  }

  // ── arquivo próprio: corta no navegador e converte para MP3 320 kbps ──
  function tabArquivo() {
    var wrap = h('div'), err = h('div', { class: 'err' });
    var file = h('input', { type: 'file', accept: 'audio/*,.mp3,.m4a,.wav,.ogg,.aac,.flac', 'aria-label': 'Arquivo de áudio', style: 'width:100%;min-height:44px' });
    var p = h('div', { class: 'panel' }, h('h3', { text: 'Enviar um arquivo de áudio' }), h('p', { class: 'hint', text: 'MP3, M4A, WAV… Se passar de 40 segundos, você escolhe o trecho aqui mesmo. O site entrega em MP3 de alta qualidade (320 kbps).' }), file, err);
    file.addEventListener('change', function () {
      var f = file.files[0]; err.textContent = ''; wrap.textContent = ''; if (!f) return;
      if (f.size > 80 * 1048576) { err.textContent = 'Arquivo muito grande (máx. 80 MB).'; return; }
      var url = URL.createObjectURL(f), au = h('audio', { controls: '', src: url, style: 'width:100%;margin-bottom:8px' });
      au.addEventListener('error', function () { err.textContent = 'Não consegui ler esse arquivo de áudio.'; wrap.textContent = ''; });
      au.addEventListener('loadedmetadata', function () {
        var dur = au.duration; if (!isFinite(dur)) { err.textContent = 'Não consegui ler a duração do arquivo.'; return; }
        var media = { seek: function (t) { au.currentTime = t; }, play: function () { au.play(); }, pause: function () { au.pause(); }, time: function () { return au.currentTime; } };
        var bar = h('div', { class: 'bar2' }, h('i')), note = h('div', { class: 'hint', text: dur <= MAX ? 'O arquivo tem ' + fmt(dur) + ' — dentro do limite de 40 s. Você pode usar tudo ou cortar um pedaço.' : 'O arquivo tem ' + fmt(dur) + '. Escolha o trecho de até 40 s.' });
        var trim = trimUI({ duration: dur, media: media, saveLabel: 'Cortar e enviar', onSave: function (st, btn) { upload(f, st, btn, bar); } });
        if (dur <= MAX) { trim.state.len = Math.max(1, Math.floor(dur)); trim.setDuration(dur); }
        wrap.appendChild(h('div', { class: 'panel' }, au, note, trim.el, bar));
      });
    });
    return h('div', null, p, wrap);
  }

  function encodeMp3(buf, start, len, onProgress) {
    var sr = buf.sampleRate, ch = Math.min(2, buf.numberOfChannels), from = Math.floor(start * sr), to = Math.min(buf.length, from + Math.floor(len * sr));
    var enc = new lamejs.Mp3Encoder(ch, sr, 320), parts = [], BLOCK = 1152, chunks = 0;
    function toI16(a, s, e) { var o = new Int16Array(e - s); for (var i = s; i < e; i++) { var v = Math.max(-1, Math.min(1, a[i])); o[i - s] = v < 0 ? v * 0x8000 : v * 0x7FFF; } return o; }
    var L = buf.getChannelData(0), R = ch === 2 ? buf.getChannelData(1) : null;
    return new Promise(function (resolve) {
      var i = from;
      (function step() {
        var t0 = Date.now();
        while (i < to && Date.now() - t0 < 30) {
          var e = Math.min(i + BLOCK, to), out = ch === 2 ? enc.encodeBuffer(toI16(L, i, e), toI16(R, i, e)) : enc.encodeBuffer(toI16(L, i, e));
          if (out.length) parts.push(new Uint8Array(out)); i = e; chunks++;
        }
        onProgress((i - from) / Math.max(1, to - from));
        if (i < to) return setTimeout(step, 0);
        var last = enc.flush(); if (last.length) parts.push(new Uint8Array(last));
        resolve(new Blob(parts, { type: 'audio/mpeg' }));
      })();
    });
  }

  function upload(f, st, btn, bar) {
    var target = cur, editToken = token;
    var label = btn.textContent; btn.disabled = true; btn.textContent = 'Processando…';
    var fill = bar.firstChild, setP = function (x) { fill.style.width = Math.round(x * 100) + '%'; };
    var AC = window.AudioContext || window.webkitAudioContext, ctx = new AC({ sampleRate: 44100 });
    f.arrayBuffer().then(function (ab) {
      return new Promise(function (res, rej) { var p = ctx.decodeAudioData(ab, res, rej); if (p && p.catch) p.catch(rej); });
    }).then(function (buf) {
      return encodeMp3(buf, st.start, Math.min(st.len, MAX), function (x) { setP(x * 0.8); });
    }).then(function (blob) {
      btn.textContent = 'Enviando…'; setP(0.85);
      return api('/api/musicas/audio?id=' + encodeURIComponent(target.id) + '&name=' + encodeURIComponent(f.name.replace(/\.[^.]+$/, '').slice(0, 80)), { method: 'PUT', headers: { 'content-type': 'audio/mpeg' }, body: blob }, editToken);
    }).then(function (d) {
      setP(1); if (d._ok) saved(d, target); else { toast(errText(d)); btn.disabled = false; btn.textContent = label; }
    }).catch(function () { toast('Não consegui processar esse arquivo. Tente um MP3 ou M4A.'); btn.disabled = false; btn.textContent = label; });
  }

  var initialStudent = new URLSearchParams(location.search).get('a');
  if (initialStudent) openStudent(initialStudent);
  else loadList();
})();

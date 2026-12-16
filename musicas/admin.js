(function () {
  'use strict';
  var root = document.getElementById('root'), key = '';
  try { key = sessionStorage.getItem('musicas:admin') || ''; } catch (e) { /* */ }
  var fmt = function (s) { s = Math.max(0, Math.round(s)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
  function h(tag, attrs) {
    var e = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) { if (k === 'class') e.className = attrs[k]; else if (k === 'text') e.textContent = attrs[k]; else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), attrs[k]); else e.setAttribute(k, attrs[k]); });
    for (var i = 2; i < arguments.length; i++) { var c = arguments[i]; if (c != null) e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); }
    return e;
  }
  function toast(t) { var el = document.getElementById('toast'); el.textContent = t; el.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(function () { el.hidden = true; }, 4000); }
  var H = function () { return { 'x-admin-key': key }; };

  function login(msg) {
    root.textContent = '';
    var inp = h('input', { class: 'search', type: 'password', placeholder: 'Chave da organização', autocomplete: 'current-password', 'aria-label': 'Chave' });
    var go = function () { key = inp.value.trim(); load(); };
    inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') go(); });
    root.appendChild(h('div', { class: 'panel narrow', style: 'max-width:420px;margin:20px auto' }, h('h3', { text: 'Entrar' }), h('p', { class: 'hint', text: 'Digite a chave da organização (MUSICAS_ADMIN_KEY).' }), inp, h('div', { class: 'err', text: msg || '' }), h('div', { style: 'margin-top:10px' }, h('button', { class: 'btn', type: 'button', text: 'Entrar', onclick: go }))));
  }

  function load() {
    fetch('/api/musicas/admin', { headers: H() }).then(function (r) {
      if (r.status === 503) return login('A chave ainda não foi configurada no Netlify (MUSICAS_ADMIN_KEY).');
      if (r.status === 401) return login(key ? 'Chave incorreta.' : '');
      return r.text().then(function (txt) {
        var d = null; try { d = JSON.parse(txt); } catch (e) { /* não é JSON */ }
        if (!r.ok || !d || !d.alunos) return login('Erro do servidor (código ' + r.status + '). Veja os logs da função musicas-admin no Netlify.');
        try { sessionStorage.setItem('musicas:admin', key); } catch (e) { /* */ }
        render(d.alunos);
      });
    }).catch(function () { login('Sem conexão com o servidor.'); });
  }

  function download(blob, name) { var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 4000); }
  function studentNumber(student) {
    var match = /^a(\d+)$/.exec(student.id);
    if (!match) throw new Error('Aluno sem número oficial');
    return match[1].padStart(2, '0');
  }
  function shortName(student) {
    return student.name.trim().split(/\s+/).slice(0, 2).join(' ').replace(/[\\/:*?"<>|]/g, '');
  }
  function numberedName(student) {
    return studentNumber(student) + ' ' + shortName(student);
  }
  function fileName(student) {
    return numberedName(student) + '.mp3';
  }
  function placeholder(student, tag, detail) {
    return { name: numberedName(student) + ' [' + tag + '].txt',
      data: new TextEncoder().encode(studentNumber(student) + ' - ' + student.name + '\r\n' + detail + '\r\n') };
  }
  function audioBlob(id) {
    return fetch('/api/musicas/audio?id=' + encodeURIComponent(id), { headers: H() }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.arrayBuffer();
    }).then(function (bytes) {
      if (!bytes.byteLength) throw new Error('Arquivo vazio');
      return new Blob([bytes], { type: 'audio/mpeg' });
    });
  }

  var urlCache = new Map();
  function prepareAudio(a) {
    if (urlCache.has(a.id)) return urlCache.get(a.id);
    var entry = {};
    urlCache.set(a.id, entry);
    entry.ready = audioBlob(a.id).then(function (blob) {
      entry.url = URL.createObjectURL(blob);
      if (urlCache.get(a.id) !== entry) URL.revokeObjectURL(entry.url);
      return entry.url;
    }).catch(function (error) {
      if (urlCache.get(a.id) === entry) urlCache.delete(a.id);
      throw error;
    });
    return entry;
  }

  function playAudio() {
    ui.au.play().catch(function () {
      ui.pp.textContent = '▶';
      ui.sub.textContent += ' · Toque no play do áudio.';
    });
  }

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

  // ───── player único: toca o arquivo (MP3) ou o trecho do YouTube de cada aluno ─────
  var Q = [], cur = -1, auto = false, player = null, token = 0, ui = {};

  function setNow(text, extra) { ui.now.textContent = text; ui.sub.textContent = extra || ''; }
  function stopAll() {
    try { ui.au.pause(); } catch (e) { /* */ }
    if (player) {
      try { player.destroy(); } catch (e) { /* */ }
      player = null;
    }
  }
  function next() { if (cur + 1 < Q.length) playItem(cur + 1, auto); else { auto = false; setNow('Fim da lista ✓', 'Todas as músicas foram tocadas.'); ui.pp.textContent = '▶'; } }
  function prev() { if (cur > 0) playItem(cur - 1, auto); }

  function playItem(i, autoAdvance) {
    if (i < 0 || i >= Q.length) return;
    ++token; stopAll(); ui.au.removeAttribute('src'); ui.au.load(); cur = i; auto = !!autoAdvance; var my = ++token, a = Q[i], r = a.record;
    var head = (i + 1) + ' de ' + Q.length + ' · ' + a.name;
    ui.panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
    ui.pp.textContent = '⏸';
    if (r.audio) {
      ui.ytwrap.hidden = true; ui.au.hidden = false;
      setNow(head, 'Arquivo MP3 · ' + r.audio.seconds + ' s · carregando…');
      var entry = prepareAudio(a);
      function startAudio(url) {
        if (my !== token) return;
        ui.au.src = url;
        ui.au.load();
        setNow(head, 'Arquivo MP3 · ' + r.audio.seconds + ' s');
        playAudio();
        if (Q[i + 1] && Q[i + 1].record.audio) prepareAudio(Q[i + 1]).ready.catch(function () {});
      }
      if (entry.url) startAudio(entry.url);
      else entry.ready.then(startAudio).catch(function () {
        if (my !== token) return;
        ui.pp.textContent = '▶';
        setNow(head, 'Falha ao carregar o MP3. Toque em ▶ para tentar novamente.');
      });
    } else {
      var y = r.youtube; ui.au.hidden = true; ui.ytwrap.hidden = false;
      setNow(head, 'YouTube · ' + y.title + ' · trecho ' + fmt(y.start) + ' → ' + fmt(y.end));
      loadYT().then(function () {
        if (my !== token) return;
        ui.ytwrap.replaceChildren(h('div', { id: 'ytadm' }));
        player = new YT.Player('ytadm', { videoId: y.videoId, playerVars: { playsinline: 1, rel: 0, autoplay: 1, start: y.start, end: y.end, origin: location.origin }, events: {
          onReady: function (e) { if (my === token) e.target.loadVideoById({ videoId: y.videoId, startSeconds: y.start, endSeconds: y.end }); },
          onStateChange: function (e) { if (my === token && e.data === 0) { if (auto) next(); else ui.pp.textContent = '▶'; } },
          onAutoplayBlocked: function () { if (my === token) ui.pp.textContent = '▶'; },
          onError: function () { if (my === token) { ui.pp.textContent = '▶'; setNow(head, 'O YouTube recusou a reprodução deste vídeo.'); } }
        } });
      }).catch(function () { if (my === token) setNow(head, 'Não consegui carregar o player do YouTube.'); });
    }
  }
  function togglePlay() {
    if (cur < 0) return Q.length ? playItem(0, true) : toast('Ainda não há músicas escolhidas.');
    var r = Q[cur].record;
    if (r.audio) { if (!ui.au.getAttribute('src')) return playItem(cur, auto); if (ui.au.paused) { ui.pp.textContent = '⏸'; playAudio(); } else { ui.au.pause(); ui.pp.textContent = '▶'; } }
    else if (player && player.getPlayerState) { if (player.getPlayerState() === 1) { player.pauseVideo(); ui.pp.textContent = '▶'; } else { player.playVideo(); ui.pp.textContent = '⏸'; } }
  }

  function buildPanel() {
    ui.now = h('b', { text: 'Modo ensaio' }); ui.sub = h('div', { class: 'hint', style: 'margin:2px 0 8px', text: 'Toque ▶ numa linha, ou toque todas em sequência — cada uma só no trecho escolhido.' });
    ui.au = h('audio', { controls: '', style: 'width:100%;margin-bottom:8px', hidden: '' });
    ui.au.addEventListener('play', function () { ui.pp.textContent = '⏸'; });
    ui.au.addEventListener('pause', function () { ui.pp.textContent = '▶'; });
    ui.au.addEventListener('ended', function () { if (auto) next(); else ui.pp.textContent = '▶'; });
    ui.ytwrap = h('div', { class: 'player', style: 'max-width:360px;min-height:200px;margin-bottom:8px', hidden: '' }, h('div', { id: 'ytadm' }));
    ui.pp = h('button', { class: 'btn', type: 'button', text: '▶', 'aria-label': 'Tocar ou pausar', onclick: togglePlay });
    var all = h('button', { class: 'btn small', type: 'button', text: '▶ Tocar todas em sequência', onclick: function () { if (!Q.length) return toast('Ainda não há músicas escolhidas.'); playItem(0, true); } });
    ui.panel = h('div', { class: 'panel', style: 'border-color:rgba(167,139,250,.5)' }, h('h3', { text: '🎧 Modo ensaio' }), ui.now, ui.sub, ui.au, ui.ytwrap,
      h('div', { class: 'acts', style: 'display:flex;gap:8px;flex-wrap:wrap' }, h('button', { class: 'btn small ghost', type: 'button', text: '⏮', 'aria-label': 'Anterior', onclick: prev }), ui.pp, h('button', { class: 'btn small ghost', type: 'button', text: '⏭', 'aria-label': 'Próxima', onclick: function () { next(); } }), all));
    return ui.panel;
  }

  function render(list) {
    ++token;
    stopAll();
    urlCache.forEach(function (entry) { if (entry.url) URL.revokeObjectURL(entry.url); });
    urlCache.clear();
    root.textContent = ''; Q = list.filter(function (a) { return a.record && (a.record.choice === 'arquivo' || a.record.choice === 'youtube'); }); cur = -1; auto = false; token++;
    var c = { yt: 0, ar: 0, li: 0, pe: 0 };
    list.forEach(function (a) { var r = a.record; if (!r) c.pe++; else if (r.choice === 'youtube') c.yt++; else if (r.choice === 'arquivo') c.ar++; else c.li++; });
    var cbox = h('div', { class: 'counts' });
    [['YouTube', c.yt], ['Arquivo', c.ar], ['Qualquer', c.li], ['Pendentes', c.pe]].forEach(function (x) { cbox.appendChild(h('div', null, h('b', { text: String(x[1]) }), h('span', { text: x[0] }))); });
    root.appendChild(cbox);
    root.appendChild(buildPanel());
    Q.filter(function (a) { return a.record.audio; }).slice(0, 3).forEach(function (a) {
      prepareAudio(a).ready.catch(function () {});
    });

    var pending = Q.filter(function (a) { return !a.record.audio; }).length;
    var progress = h('p', { class: 'hint', role: 'status', text: (Q.length - pending) + '/' + Q.length + ' MP3 prontos' });
    root.appendChild(h('div', { class: 'acts', style: 'display:flex;gap:8px;flex-wrap:wrap;margin-bottom:6px' },
      h('button', { class: 'btn small', type: 'button', text: '⬇ Baixar todos os MP3 (ZIP)', onclick: function (e) { zipAll(list, e.target); } }),
      pending ? h('button', { class: 'btn small ghost', type: 'button', text: 'Preparar MP3 pendentes', onclick: function (e) { prepareAll(e.target, progress); } }) : null,
      h('button', { class: 'btn small ghost', type: 'button', text: '⬇ Planilha (CSV)', onclick: function () { csv(list); } }),
      h('button', { class: 'btn small ghost', type: 'button', text: 'Atualizar', onclick: load })));
    root.appendChild(progress);

    var tb = h('tbody');
    list.forEach(function (a) {
      var r = a.record, what = h('td'), acts = h('td'), nm = h('td', { text: studentNumber(a) + ' ' + a.name, style: 'font-weight:700' }), qi = Q.indexOf(a);
      if (!r) what.appendChild(h('span', { class: 'chip', text: 'Pendente' }));
      else if (r.choice === 'livre') what.appendChild(h('span', { class: 'chip free', text: 'Qualquer música' }));
      else if (r.choice === 'youtube') {
        var y = r.youtube; what.appendChild(h('div', null, h('b', { text: y.title }), h('div', { class: 'hint', style: 'margin:0', text: 'YouTube · ' + y.channel + ' · ' + fmt(y.start) + ' → ' + fmt(y.end) + ' (' + (y.end - y.start) + ' s)' })));
        if (!r.audio && r.preparation) {
          var state = r.preparation.state;
          var detail = r.preparation.detail;
          what.appendChild(h('div', { class: 'hint', text: state === 'falhou' ? 'Falha ao gerar o MP3' + (detail ? ' · ' + detail : '') :
            state === 'processando' ? 'Gerando MP3…' : 'MP3 pendente' }));
        }
      } else if (r.choice === 'arquivo') {
        what.appendChild(h('div', null, h('b', { text: r.audio.title || 'Arquivo enviado' }), h('div', { class: 'hint', style: 'margin:0', text: 'Arquivo · ' + r.audio.seconds + ' s · MP3 ' + r.audio.kbps + ' kbps' })));
      }
      if (qi >= 0) {
        acts.appendChild(h('div', { class: 'acts', style: 'display:flex;gap:6px;flex-wrap:wrap' },
          h('button', { class: 'btn small', type: 'button', text: '▶ Ouvir', onclick: function () { playItem(qi, false); } }),
          r.audio ? h('button', { class: 'btn small ghost', type: 'button', text: '⬇ MP3', onclick: function () {
            audioBlob(a.id).then(function (b) { download(b, fileName(a)); }).catch(function () { toast('Não consegui baixar.'); });
          } }) : null));
        if (r.youtube && !r.audio) {
          var local = h('input', { type: 'file', accept: 'audio/mpeg,.mp3', hidden: '', onchange: function () {
            if (local.files[0]) importClip(a, local.files[0]);
          } });
          acts.appendChild(local);
          acts.appendChild(h('button', { class: 'clear', type: 'button', text: 'Anexar MP3 já cortado', onclick: function () { local.click(); } }));
        }
      }
      if (r) acts.appendChild(h('div', { style: 'margin-top:6px' }, h('button', { class: 'clear', type: 'button', text: r.open ? 'Edição liberada' : 'Liberar edição', onclick: function () {
        if (r.open || !confirm('Liberar ' + a.name + ' para escolher/alterar de novo?')) return;
        fetch('/api/musicas/admin', { method: 'POST', headers: Object.assign({ 'content-type': 'application/json' }, H()), body: JSON.stringify({ id: a.id }) }).then(function (response) { if (!response.ok) throw new Error(); toast('Edição liberada.'); load(); })
          .catch(function () { toast('Falha ao liberar a edição.'); });
      } })));
      tb.appendChild(h('tr', null, nm, what, acts));
    });
    root.appendChild(h('div', { class: 'adm-wrap' }, h('table', { class: 'adm' }, h('thead', null, h('tr', null, h('th', { text: 'Aluno' }), h('th', { text: 'Música' }), h('th', { text: 'Ações' }))), tb)));
  }

  var q = function (s) { return '"' + String(s == null ? '' : s).replace(/"/g, '""') + '"'; };
  function ytRows(list) {
    var rows = [['Aluno', 'Música', 'Canal', 'Link (já na minutagem)', 'Início', 'Fim', 'Duração (s)']];
    list.forEach(function (a) { var y = a.record && a.record.choice === 'youtube' && a.record.youtube; if (y) rows.push([a.name, y.title, y.channel, 'https://www.youtube.com/watch?v=' + y.videoId + '&t=' + y.start + 's', fmt(y.start), fmt(y.end), y.end - y.start]); });
    return rows;
  }
  var toCsv = function (rows) { return '﻿' + rows.map(function (r) { return r.map(q).join(';'); }).join('\r\n'); };
  function csv(list) {
    var rows = [['Aluno', 'Escolha', 'Música', 'Canal', 'Link', 'Início', 'Fim']];
    list.forEach(function (a) {
      var r = a.record;
      if (!r) rows.push([a.name, 'Pendente']);
      else if (r.choice === 'livre') rows.push([a.name, 'Qualquer música']);
      else if (r.choice === 'youtube') rows.push([a.name, 'YouTube', r.youtube.title, r.youtube.channel, 'https://www.youtube.com/watch?v=' + r.youtube.videoId + '&t=' + r.youtube.start + 's', fmt(r.youtube.start), fmt(r.youtube.end)]);
      else rows.push([a.name, 'Arquivo MP3', r.audio.title, '', '', '0:00', fmt(r.audio.seconds)]);
    });
    download(new Blob([toCsv(rows)], { type: 'text/csv;charset=utf-8' }), 'musicas-formatura.csv');
  }

  function monitorBatch(progress, attempt) {
    if (!progress.isConnected || attempt >= 80) return;
    setTimeout(function () {
      if (!progress.isConnected) return;
      fetch('/api/musicas/alunos').then(function (r) { return r.json(); }).then(function (d) {
        if (!d.mp3) return monitorBatch(progress, attempt + 1);
        var state = d.mp3;
        progress.textContent = state.prontos + '/' + state.total + ' MP3 prontos' +
          (state.falharam ? ' · ' + state.falharam + ' com falha' : '');
        if (state.prontos === state.total || (state.falharam && state.falharam + state.prontos === state.total)) {
          if (cur < 0) load();
          else progress.textContent += ' · Atualize a lista para ver os novos arquivos.';
        } else monitorBatch(progress, attempt + 1);
      }).catch(function () { monitorBatch(progress, attempt + 1); });
    }, 6500);
  }

  function prepareAll(btn, progress) {
    var label = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Enviando…';
    fetch('/api/musicas/admin', {
      method: 'POST',
      headers: Object.assign({ 'content-type': 'application/json' }, H()),
      body: JSON.stringify({ action: 'preparar' })
    }).then(function (r) {
      if (r.status !== 202) throw new Error('Fila indisponível');
      progress.textContent = 'Gerando MP3…';
      monitorBatch(progress, 0);
    }).catch(function () { toast('Não consegui iniciar a geração dos MP3.'); })
      .finally(function () { btn.disabled = false; btn.textContent = label; });
  }

  function importClip(student, file) {
    var y = student.record.youtube;
    var version = [y.videoId, y.start, y.end].join(':');
    fetch('/api/musicas/audio?id=' + encodeURIComponent(student.id) + '&versao-youtube=' + encodeURIComponent(version), {
      method: 'PUT',
      headers: Object.assign({ 'content-type': 'audio/mpeg' }, H()),
      body: file
    }).then(function (r) {
      if (r.status === 422) throw new Error('A duração do MP3 precisa bater com o trecho escolhido.');
      if (r.status === 409) throw new Error('A escolha mudou. Atualize a lista.');
      if (!r.ok) throw new Error('Não consegui anexar o MP3.');
      toast('MP3 anexado.');
      load();
    }).catch(function (e) { toast(e.message); });
  }

  async function zipAll(list, btn) {
    var label = btn.textContent;
    var files = [], failures = 0, pending = 0;
    btn.disabled = true;
    btn.textContent = 'Atualizando a lista…';
    try {
      // Always use the latest saved choices, even if the admin page has been open for hours.
      var response = await fetch('/api/musicas/admin', { headers: H(), cache: 'no-store' });
      if (!response.ok) throw new Error('Não consegui atualizar a lista.');
      var current = (await response.json()).alunos;
      if (!Array.isArray(current) || !current.length) throw new Error('Lista indisponível.');
      current.sort(function (a, b) { return Number(studentNumber(a)) - Number(studentNumber(b)); });
      for (var i = 0; i < current.length; i++) {
        var student = current[i], r = student.record;
        btn.textContent = 'Preparando ZIP… ' + (i + 1) + '/' + current.length;
        if (!r) {
          files.push(placeholder(student, 'PENDENTE - QUALQUER MÚSICA', 'Ainda não escolheu música. Se continuar pendente no dia, a organização pode tocar qualquer música.'));
          pending++;
        } else if (r.choice === 'livre') {
          files.push(placeholder(student, 'QUALQUER MÚSICA', 'O aluno escolheu qualquer música. A organização pode definir a faixa.'));
        } else if (!r.audio) {
          var detail = 'Música escolhida, mas o MP3 ainda não está pronto.';
          if (r.youtube) detail += '\r\nTrecho: ' + fmt(r.youtube.start) + ' - ' + fmt(r.youtube.end) + '\r\nMúsica: ' + r.youtube.title;
          files.push(placeholder(student, 'MP3 PENDENTE', detail));
          pending++;
        } else {
          try {
            var blob = await audioBlob(student.id);
            files.push({ name: fileName(student), data: new Uint8Array(await blob.arrayBuffer()) });
          } catch {
            files.push(placeholder(student, 'FALHA NO DOWNLOAD', 'Música escolhida, mas não foi possível baixar o MP3. Atualize e tente novamente.'));
            failures++;
          }
        }
      }
      download(MiniZip.zip(files), pending || failures ? 'musicas-formatura-parcial.zip' : 'musicas-formatura.zip');
      if (failures) toast(failures + ' MP3 falharam; as posições foram preservadas no ZIP.');
      else if (pending) toast('ZIP com todos os alunos em ordem; pendências identificadas em TXT.');
    } catch (e) {
      toast(e.message || 'Não consegui montar o ZIP.');
    } finally {
      btn.disabled = false;
      btn.textContent = label;
    }
  }

  if (key) load(); else login('');
})();

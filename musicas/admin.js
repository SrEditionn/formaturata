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
      return r.json().then(function (d) { try { sessionStorage.setItem('musicas:admin', key); } catch (e) { /* */ } render(d.alunos); });
    }).catch(function () { login('Sem conexão.'); });
  }

  function download(blob, name) { var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 4000); }
  var fileName = function (n) { return n.replace(/[\\/:*?"<>|]/g, '') + '.mp3'; };
  function audioBlob(id) { return fetch('/api/musicas/audio?id=' + id, { headers: H() }).then(function (r) { if (!r.ok) throw new Error('x'); return r.blob(); }); }

  var ytReady = null, openPlayer = null;
  function loadYT() {
    if (ytReady) return ytReady;
    ytReady = new Promise(function (res, rej) { if (window.YT && window.YT.Player) return res(); window.onYouTubeIframeAPIReady = res; var s = document.createElement('script'); s.src = 'https://www.youtube.com/iframe_api'; s.onerror = rej; document.head.appendChild(s); });
    return ytReady;
  }
  function playCut(cell, y) {
    if (openPlayer) { try { openPlayer.destroy(); } catch (e) { /* */ } openPlayer = null; }
    document.querySelectorAll('.cutbox').forEach(function (n) { n.remove(); });
    var box = h('div', { class: 'cutbox player', style: 'margin-top:8px;max-width:360px' }, h('div', { id: 'ytadm' })); cell.appendChild(box);
    loadYT().then(function () {
      var timer = null;
      openPlayer = new YT.Player('ytadm', { videoId: y.videoId, playerVars: { playsinline: 1, rel: 0, start: y.start, autoplay: 1, origin: location.origin }, events: {
        onReady: function (e) { e.target.seekTo(y.start, true); e.target.playVideo(); timer = setInterval(function () { if (e.target.getCurrentTime() >= y.end) { e.target.pauseVideo(); clearInterval(timer); } }, 150); }
      } });
    });
  }

  function render(list) {
    root.textContent = '';
    var c = { yt: 0, ar: 0, li: 0, pe: 0 };
    list.forEach(function (a) { var r = a.record; if (!r) c.pe++; else if (r.choice === 'youtube') c.yt++; else if (r.choice === 'arquivo') c.ar++; else c.li++; });
    var cbox = h('div', { class: 'counts' });
    [['YouTube', c.yt], ['Arquivo', c.ar], ['Qualquer', c.li], ['Pendentes', c.pe]].forEach(function (x) { cbox.appendChild(h('div', null, h('b', { text: String(x[1]) }), h('span', { text: x[0] }))); });
    root.appendChild(cbox);

    var tools = h('div', { class: 'acts', style: 'margin-bottom:10px' },
      h('button', { class: 'btn small', type: 'button', text: '⬇ Exportar planilha (CSV)', onclick: function () { csv(list); } }),
      h('button', { class: 'btn small ghost', type: 'button', text: '⬇ Baixar todos os MP3 (ZIP)', onclick: function (e) { zipAll(list, e.target); } }),
      h('button', { class: 'btn small ghost', type: 'button', text: 'Atualizar', onclick: load }));
    root.appendChild(tools);

    var tb = h('tbody');
    list.forEach(function (a) {
      var r = a.record, what = h('td'), acts = h('td'), nm = h('td', { text: a.name, style: 'font-weight:700' });
      if (!r) what.appendChild(h('span', { class: 'chip', text: 'Pendente' }));
      else if (r.choice === 'livre') what.appendChild(h('span', { class: 'chip free', text: 'Qualquer música' }));
      else if (r.choice === 'youtube') {
        var y = r.youtube; what.appendChild(h('div', null, h('b', { text: y.title }), h('div', { class: 'hint', style: 'margin:0', text: y.channel + ' · ' + fmt(y.start) + ' → ' + fmt(y.end) + ' (' + (y.end - y.start) + ' s)' })));
        acts.appendChild(h('div', { class: 'acts' },
          h('button', { class: 'btn small', type: 'button', text: '▶ Ouvir trecho', onclick: function () { playCut(what, y); } }),
          h('a', { class: 'btn small ghost', href: 'https://www.youtube.com/watch?v=' + y.videoId + '&t=' + y.start + 's', target: '_blank', rel: 'noopener', text: 'Abrir no YouTube' })));
      } else if (r.choice === 'arquivo') {
        what.appendChild(h('div', null, h('b', { text: r.audio.title || 'Arquivo enviado' }), h('div', { class: 'hint', style: 'margin:0', text: r.audio.seconds + ' s · MP3 ' + r.audio.kbps + ' kbps' })));
        var au = h('audio', { controls: '', preload: 'none' }); what.appendChild(au);
        au.addEventListener('play', function () { if (!au.src) { audioBlob(a.id).then(function (b) { au.src = URL.createObjectURL(b); au.play(); }).catch(function () { toast('Não consegui carregar o áudio.'); }); } }, { once: false });
        acts.appendChild(h('div', { class: 'acts' }, h('button', { class: 'btn small', type: 'button', text: '⬇ Baixar MP3', onclick: function () { audioBlob(a.id).then(function (b) { download(b, fileName(a.name)); }).catch(function () { toast('Não consegui baixar.'); }); } })));
      }
      if (r) acts.appendChild(h('div', { style: 'margin-top:6px' }, h('button', { class: 'clear', type: 'button', text: r.open ? 'Edição liberada' : 'Liberar edição', onclick: function () {
        if (r.open || !confirm('Liberar ' + a.name + ' para escolher/alterar de novo?')) return;
        fetch('/api/musicas/admin', { method: 'POST', headers: Object.assign({ 'content-type': 'application/json' }, H()), body: JSON.stringify({ id: a.id }) }).then(function () { toast('Edição liberada.'); load(); });
      } })));
      tb.appendChild(h('tr', null, nm, what, acts));
    });
    root.appendChild(h('div', { class: 'adm-wrap' }, h('table', { class: 'adm' }, h('thead', null, h('tr', null, h('th', { text: 'Aluno' }), h('th', { text: 'Música' }), h('th', { text: 'Ações' }))), tb)));
  }

  function csv(list) {
    var q = function (s) { return '"' + String(s == null ? '' : s).replace(/"/g, '""') + '"'; };
    var rows = [['Aluno', 'Escolha', 'Música', 'Canal', 'Link', 'Início', 'Fim']];
    list.forEach(function (a) {
      var r = a.record;
      if (!r) rows.push([a.name, 'Pendente']);
      else if (r.choice === 'livre') rows.push([a.name, 'Qualquer música']);
      else if (r.choice === 'youtube') rows.push([a.name, 'YouTube', r.youtube.title, r.youtube.channel, 'https://www.youtube.com/watch?v=' + r.youtube.videoId + '&t=' + r.youtube.start + 's', fmt(r.youtube.start), fmt(r.youtube.end)]);
      else rows.push([a.name, 'Arquivo MP3', r.audio.title, '', '', '0:00', fmt(r.audio.seconds)]);
    });
    download(new Blob(['﻿' + rows.map(function (r) { return r.map(q).join(';'); }).join('\r\n')], { type: 'text/csv;charset=utf-8' }), 'musicas-formatura.csv');
  }

  function zipAll(list, btn) {
    var items = list.filter(function (a) { return a.record && a.record.choice === 'arquivo'; });
    if (!items.length) return toast('Ainda não há arquivos MP3 enviados.');
    var label = btn.textContent, done = 0; btn.disabled = true;
    Promise.all(items.map(function (a) { return audioBlob(a.id).then(function (b) { return b.arrayBuffer(); }).then(function (ab) { btn.textContent = 'Baixando… ' + (++done) + '/' + items.length; return { name: fileName(a.name), data: new Uint8Array(ab) }; }); }))
      .then(function (files) { download(MiniZip.zip(files), 'musicas-formatura.zip'); })
      .catch(function () { toast('Falha ao montar o ZIP.'); }).then(function () { btn.disabled = false; btn.textContent = label; });
  }

  if (key) load(); else login('');
})();

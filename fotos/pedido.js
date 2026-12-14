(function () {
  'use strict';
  var root = document.getElementById('root');
  var q = new URLSearchParams(location.search);
  var orderId = q.get('o') || '';
  var paymentHint = q.get('payment_id') || q.get('collection_id') || '';
  var money = function (c) { return (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }); };

  function load(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } }
  function save(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* ignora */ } }
  function toast(t) { var el = document.getElementById('toast'); el.textContent = t; el.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(function () { el.hidden = true; }, 4200); }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; }

  // Token do link privado (#t=...) ou o guardado neste aparelho; o cookie de sessão também vale.
  var token = new URLSearchParams(location.hash.slice(1)).get('t') || '';
  if (!token) { var mine = (load('fotos:orders') || []).filter(function (o) { return o.id === orderId; })[0]; token = mine ? mine.token : ''; }
  // Limpa da barra de endereço o que veio do Mercado Pago (ids de pagamento)
  try { history.replaceState(null, '', '/fotos/pedido?o=' + encodeURIComponent(orderId) + (token ? '#t=' + encodeURIComponent(token) : '')); } catch (e) { /* ignora */ }

  var authHeaders = token ? { 'x-order-token': token } : {};
  var catalog = {}, attempts = 0, timer = null, current = null, stopped = false;
  var START = Date.now();

  function pedidoUrl() {
    return '/api/fotos/pedido?o=' + encodeURIComponent(orderId) + (paymentHint && !current ? '&payment_id=' + encodeURIComponent(paymentHint) : '');
  }
  function dlUrl(id) { return '/api/fotos/download?o=' + encodeURIComponent(orderId) + '&p=' + encodeURIComponent(id); }

  function statusCard(kind, icon, title, text) {
    var c = el('div', 'status ' + kind);
    var i = el('div', 'ico'); if (icon === 'spin') i.appendChild(el('span', 'spin')); else i.textContent = icon;
    c.appendChild(i); c.appendChild(el('h2', '', title)); if (text) c.appendChild(el('p', '', text));
    return c;
  }

  function recoverBox() {
    var box = el('div', 'recover');
    var b = el('b', '', 'Link privado do pedido'); box.appendChild(b);
    box.appendChild(document.createTextNode(' — guarde para baixar de novo ou abrir em outro aparelho. Quem tiver o link consegue baixar estas fotos.'));
    var row = el('div', 'row'); var inp = el('input'); inp.readOnly = true; inp.setAttribute('aria-label', 'Link privado do pedido');
    inp.value = location.origin + '/fotos/pedido?o=' + encodeURIComponent(orderId) + (token ? '#t=' + encodeURIComponent(token) : '');
    inp.addEventListener('focus', function () { inp.select(); });
    var cp = el('button', 'btn small', 'Copiar');
    cp.onclick = function () { (navigator.clipboard ? navigator.clipboard.writeText(inp.value) : Promise.reject()).then(function () { toast('Link copiado!'); }, function () { inp.select(); toast('Selecione e copie o link.'); }); };
    row.appendChild(inp); row.appendChild(cp); box.appendChild(row);
    return box;
  }

  function render(d) {
    current = d; root.textContent = '';
    var resumo = d.count + (d.count === 1 ? ' foto' : ' fotos') + ' · ' + money(d.totalCents);

    if (d.state === 'approved') {
      var c = statusCard('ok', '✅', d.gift ? 'Fotos liberadas' : 'Pagamento aprovado', resumo);
      var actions = el('div', 'actions');
      var all = el('button', 'btn', d.count === 1 ? 'Baixar a foto comprada' : 'Baixar todas as fotos compradas');
      all.onclick = function () { downloadAll(d, all); };
      actions.appendChild(all); c.appendChild(actions); root.appendChild(c);

      root.appendChild(el('div', 'h2s', 'Suas fotos'));
      var list = el('div', 'buyl');
      d.photos.forEach(function (id, i) {
        var card = el('div', 'buy'); var im = el('img'); im.src = '/fotos/previas/' + id + '.jpg'; im.alt = 'Foto comprada ' + (i + 1); im.loading = 'lazy'; im.decoding = 'async';
        var a = el('a', 'btn', 'Baixar JPG'); a.href = dlUrl(id); a.setAttribute('download', '');
        card.appendChild(im); card.appendChild(a); list.appendChild(card);
      });
      root.appendChild(list); root.appendChild(recoverBox());
    } else if (d.state === 'pending') {
      var w = statusCard('wait', 'spin', 'Aguardando confirmação', resumo + '. Se você pagou por Pix, a confirmação costuma levar alguns segundos. Esta página atualiza sozinha.');
      var act = el('div', 'actions');
      var chk = el('button', 'btn', 'Verificar agora'); chk.onclick = function () { chk.disabled = true; poll(true).then(function () { chk.disabled = false; }); };
      act.appendChild(chk);
      if (d.retryUrl) { var back = el('a', 'btn ghost', 'Voltar ao pagamento'); back.href = d.retryUrl; act.appendChild(back); }
      w.appendChild(act); root.appendChild(w); root.appendChild(recoverBox());
    } else if (d.state === 'rejected') {
      var r = statusCard('bad', '⚠️', 'Pagamento não aprovado', 'O pagamento não foi concluído. Nada foi cobrado e as fotos não foram liberadas.');
      var ra = el('div', 'actions');
      if (d.retryUrl) { var again = el('a', 'btn', 'Tentar pagar de novo'); again.href = d.retryUrl; ra.appendChild(again); }
      var home = el('a', 'btn ghost', 'Voltar às fotos'); home.href = '/fotos'; ra.appendChild(home);
      r.appendChild(ra); root.appendChild(r);
    } else if (d.state === 'refunded') {
      root.appendChild(statusCard('bad', '↩️', 'Pagamento reembolsado', 'Este pedido foi reembolsado, por isso o download foi desativado.'));
    }
  }

  function notFound() {
    root.textContent = '';
    var c = statusCard('bad', '🔒', 'Pedido não encontrado neste aparelho', 'Por segurança, o pedido só abre no aparelho em que a compra foi feita ou pelo link privado. Abra o link privado que você guardou, ou volte e faça um novo pedido.');
    var a = el('div', 'actions'); var h = el('a', 'btn ghost', 'Voltar às fotos'); h.href = '/fotos'; a.appendChild(h); c.appendChild(a); root.appendChild(c);
  }

  function poll(manual) {
    clearTimeout(timer);
    return fetch(pedidoUrl(), { headers: authHeaders, credentials: 'same-origin', cache: 'no-store' }).then(function (r) {
      if (r.status === 404) { stopped = true; notFound(); return; }
      if (!r.ok) throw new Error('http');
      return r.json().then(function (d) {
        render(d);
        if (d.state === 'pending') schedule();
      });
    }).catch(function () {
      if (manual) toast('Não foi possível verificar agora. Tente de novo em instantes.');
      if (!current) { root.textContent = ''; root.appendChild(statusCard('wait', '📡', 'Sem conexão', 'Não conseguimos falar com o servidor. Tentando de novo…')); }
      schedule();
    });
  }
  function schedule() {
    if (stopped) return; attempts++;
    if (Date.now() - START > 15 * 60 * 1000) return; // depois de 15 min, só manualmente
    timer = setTimeout(function () { poll(false); }, attempts < 8 ? 3000 : 8000);
  }
  document.addEventListener('visibilitychange', function () { if (!document.hidden && current && current.state === 'pending' && !stopped) poll(false); });

  // ── downloads ──
  function fetchPhoto(id) {
    return fetch(dlUrl(id), { headers: authHeaders, credentials: 'same-origin' }).then(function (r) { if (!r.ok) throw new Error('dl'); return r.arrayBuffer(); });
  }
  function saveBlob(blob, name) {
    var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
  }
  function sequential(ids) {
    ids.forEach(function (id, i) {
      setTimeout(function () { var a = document.createElement('a'); a.href = dlUrl(id); a.setAttribute('download', ''); document.body.appendChild(a); a.click(); a.remove(); }, i * 900);
    });
    toast('Iniciando os downloads. Se o navegador pedir, permita baixar vários arquivos.');
  }
  async function downloadAll(d, btn) {
    var ids = d.photos, label = btn.textContent;
    var total = ids.reduce(function (s, id) { return s + ((catalog[id] && catalog[id].bytes) || 0); }, 0);
    if (ids.length === 1) { sequential(ids); return; }
    if (!window.MiniZip || !total || total > 60 * 1048576) { sequential(ids); return; } // muita coisa: baixa uma a uma
    btn.disabled = true;
    try {
      var files = [], done = 0, next = 0;
      async function worker() {
        while (next < ids.length) {
          var i = next++; var buf = await fetchPhoto(ids[i]);
          files[i] = { name: 'formatura-' + String(i + 1).padStart(2, '0') + '.jpg', data: new Uint8Array(buf) };
          btn.textContent = 'Preparando… ' + (++done) + '/' + ids.length;
        }
      }
      await Promise.all([worker(), worker(), worker()]);
      saveBlob(MiniZip.zip(files), 'fotos-formatura.zip');
    } catch (e) {
      toast('Não consegui montar o ZIP. Baixando uma a uma…'); sequential(ids);
    } finally { btn.disabled = false; btn.textContent = label; }
  }

  // Colar o link privado (só muda o #) na mesma aba: recarrega para usar o token novo
  window.addEventListener('hashchange', function () { location.reload(); });

  if (!/^[A-Za-z0-9_-]{16}$/.test(orderId)) { notFound(); return; }
  fetch('/fotos/catalogo.json').then(function (r) { return r.ok ? r.json() : { fotos: [] }; }).catch(function () { return { fotos: [] }; })
    .then(function (c) { (c.fotos || []).forEach(function (f) { catalog[f.id] = f; }); return poll(false); });
})();

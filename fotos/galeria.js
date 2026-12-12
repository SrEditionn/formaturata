(function () {
  'use strict';
  var PRICE = 500, BATCH = 30;
  var $ = function (id) { return document.getElementById(id); };
  var money = function (c) { return (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }); };
  var grid = $('grid'), msg = $('msg'), pay = $('pay'), sum = $('sum'), clearBtn = $('clear');
  var fotos = [], shown = 0, sel = new Set(), els = {}, lbIndex = -1, busy = false;

  var coupon = null, quoteVersion = 0;
  var couponInput = $('couponCode'), couponStatus = $('couponStatus'), couponApply = $('couponApply');
  var previewUrl = function (f) { return (f.painel ? '/api/fotos/previa?p=' : '/fotos/previas/') + f.id + (f.painel ? '' : '.jpg'); };
  var couponErrors = {
    cupom_invalido: 'Este cupom está indisponível ou já foi usado.',
    cupom_valor_alterado: 'O desconto mudou. Aplique o cupom novamente.',
    cupom_total_minimo: 'O desconto precisa deixar um valor a pagar. Selecione mais fotos.',
    foto_invalida: 'Uma das fotos não está disponível. Atualize a página.'
  };

  function load(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } }
  function save(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* modo privado */ } }

  function toast(t) {
    var el = $('toast'); el.textContent = t; el.hidden = false;
    clearTimeout(toast.t); toast.t = setTimeout(function () { el.hidden = true; }, 4200);
  }

  function updateBar() {
    var n = sel.size;
    if (!n) { sum.textContent = 'Toque nas fotos para selecionar'; }
    else { sum.innerHTML = ''; var b = document.createElement('b'); b.textContent = money(coupon ? coupon.totalCents : n * PRICE);
      sum.appendChild(b); sum.appendChild(document.createTextNode(n + (n === 1 ? ' foto selecionada' : ' fotos selecionadas'))); }
    pay.disabled = busy || !n; clearBtn.hidden = !n;
    save('fotos:sel', Array.from(sel));
  }

  function paint(id) {
    var el = els[id]; if (!el) return;
    var on = sel.has(id); el.classList.toggle('sel', on);
    el.querySelector('.chk').setAttribute('aria-pressed', on);
    el.querySelector('.chk i').textContent = on ? '✓' : '';
  }
  function clearQuote(message) {
    quoteVersion++;
    if (coupon) couponStatus.textContent = message || '';
    coupon = null;
  }

  if ('ResizeObserver' in window) {
    new ResizeObserver(function () {
      document.documentElement.style.setProperty('--bar-h', $('bar').offsetHeight + 'px');
    }).observe($('bar'));
  }

  $('couponForm').onsubmit = async function (e) {
    e.preventDefault();
    if (!sel.size) { couponStatus.textContent = 'Selecione pelo menos uma foto.'; return; }
    coupon = null;
    updateBar();
    var version = ++quoteVersion;
    couponApply.disabled = true;
    couponStatus.textContent = 'Conferindo cupom…';
    try {
      var res = await fetch('/api/fotos/cupom', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ids: Array.from(sel), cupom: couponInput.value.trim() })
      });
      var data = await res.json();
      if (version !== quoteVersion) return;
      if (!res.ok || !data.code) throw new Error(data.error || 'cupom_invalido');
      coupon = data;
      couponInput.value = coupon.code;
      couponStatus.textContent = 'Desconto de ' + money(coupon.discountCents) + ' aplicado.';
    } catch (error) {
      if (version === quoteVersion) couponStatus.textContent = couponErrors[error.message] || 'Não foi possível conferir o cupom.';
    } finally { couponApply.disabled = false; updateBar(); }
  };
  couponInput.addEventListener('input', function () {
    clearQuote('Aplique o novo código para conferir o desconto.');
    couponStatus.textContent = '';
    updateBar();
  });

  function toggle(id) { clearQuote('A seleção mudou. Aplique o cupom novamente.'); if (sel.has(id)) sel.delete(id); else sel.add(id); paint(id); updateBar(); if (lbIndex >= 0) lbPaint(); }

  function build(f, i) {
    var el = document.createElement('figure'); el.className = 'item'; el.dataset.id = f.id;
    el.style.setProperty('--r', (f.w / f.h).toFixed(4));
    var img = document.createElement('img');
    img.src = previewUrl(f); img.width = f.w; img.height = f.h;
    img.loading = 'lazy'; img.decoding = 'async'; img.alt = 'Foto ' + (i + 1);
    img.addEventListener('load', function () { img.classList.add('ok'); });
    img.addEventListener('error', function () { img.classList.add('ok'); img.alt = 'Foto indisponível'; });
    if (img.complete && img.naturalWidth) img.classList.add('ok');
    var chk = document.createElement('button'); chk.type = 'button'; chk.className = 'chk';
    chk.setAttribute('aria-label', 'Selecionar foto ' + (i + 1)); chk.innerHTML = '<i></i>';
    var zoom = document.createElement('button'); zoom.type = 'button'; zoom.className = 'zoom';
    zoom.setAttribute('aria-label', 'Ampliar foto ' + (i + 1)); zoom.innerHTML = '<i>⤢</i>';
    el.appendChild(img); el.appendChild(chk); el.appendChild(zoom);
    el.addEventListener('click', function (e) {
      if (e.target.closest('.zoom')) { openLb(i); return; }
      toggle(f.id);
    });
    els[f.id] = el; paint(f.id);
    return el;
  }

  // Monta a galeria aos poucos; as imagens ainda são carregadas só quando chegam perto da tela (loading=lazy)
  function more() {
    if (shown >= fotos.length) return;
    var frag = document.createDocumentFragment();
    for (var end = Math.min(shown + BATCH, fotos.length); shown < end; shown++) frag.appendChild(build(fotos[shown], shown));
    grid.appendChild(frag);
  }
  function watch() {
    if (!('IntersectionObserver' in window)) { while (shown < fotos.length) more(); return; }
    new IntersectionObserver(function (es) { if (es[0].isIntersecting) more(); }, { rootMargin: '900px 0px' }).observe($('sentinel'));
  }

  // Lightbox
  function lbPaint() {
    var f = fotos[lbIndex]; var on = sel.has(f.id);
    $('lbSel').textContent = on ? '✓ Selecionada — remover' : 'Selecionar · ' + money(PRICE);
    $('lbSel').classList.toggle('ghost', on);
  }
  function openLb(i) {
    lbIndex = i; while (shown <= i) more();
    $('lbImg').src = previewUrl(fotos[i]); $('lb').hidden = false; lbPaint(); $('lbSel').focus();
  }
  function stepLb(d) { var n = (lbIndex + d + fotos.length) % fotos.length; openLb(n); }
  function closeLb() { $('lb').hidden = true; lbIndex = -1; }
  $('lbClose').onclick = closeLb; $('lbPrev').onclick = function () { stepLb(-1); }; $('lbNext').onclick = function () { stepLb(1); };
  $('lbSel').onclick = function () { toggle(fotos[lbIndex].id); };
  document.addEventListener('keydown', function (e) {
    if ($('lb').hidden) return;
    if (e.key === 'Escape') closeLb(); else if (e.key === 'ArrowLeft') stepLb(-1); else if (e.key === 'ArrowRight') stepLb(1);
  });
  var x0 = null;
  $('lb').addEventListener('touchstart', function (e) { x0 = e.touches[0].clientX; }, { passive: true });
  $('lb').addEventListener('touchend', function (e) {
    if (x0 === null) return; var dx = e.changedTouches[0].clientX - x0; x0 = null;
    if (Math.abs(dx) > 60) stepLb(dx < 0 ? 1 : -1);
  });

  clearBtn.onclick = function () { var ids = Array.from(sel); clearQuote(); sel.clear(); ids.forEach(paint); updateBar(); };

  // Pagamento: o servidor valida as fotos e calcula o total; aqui só enviamos os identificadores
  pay.onclick = async function () {
    if (!sel.size || busy || couponApply.disabled) return;
    if (couponInput.value.trim() && !coupon) {
      $('couponBox').open = true;
      couponStatus.textContent = 'Aplique o cupom ou limpe o campo para continuar.';
      couponInput.focus();
      return;
    }
    busy = true; pay.disabled = true; pay.textContent = 'Abrindo pagamento…';
    try {
      var res = await fetch('/api/fotos/checkout', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ids: Array.from(sel), cupom: coupon?.code, totalComCupom: coupon?.totalCents })
      });
      var d = await res.json().catch(function () { return {}; });
      if (!res.ok || !d.url) throw new Error(d.error || 'erro');
      var host = new URL(d.url).hostname;
      if (!/(^|\.)mercadopago\.com(\.br)?$/.test(host)) throw new Error('destino');
      var orders = load('fotos:orders') || [];
      orders.unshift({ id: d.orderId, token: d.token, at: Date.now() });
      save('fotos:orders', orders.slice(0, 10));
      location.href = d.url;
    } catch (e) {
      if (e.message.startsWith('cupom_')) {
        clearQuote();
        $('couponBox').open = true;
        couponStatus.textContent = couponErrors[e.message] || '';
      }
      toast(couponErrors[e.message] || 'Não foi possível abrir o pagamento. Tente de novo.');
      busy = false; pay.textContent = 'Finalizar pagamento'; updateBar();
    }
  };
  // Voltou do Mercado Pago pelo botão "voltar": reabilita o botão
  window.addEventListener('pageshow', function (e) { if (e.persisted) { busy = false; pay.textContent = 'Finalizar pagamento'; updateBar(); } });

  $('share').onclick = async function () {
    var url = location.origin + '/fotos';
    try {
      if (navigator.share) await navigator.share({ title: 'Fotos da Formatura', text: 'Escolha suas fotos da formatura:', url: url });
      else { await navigator.clipboard.writeText(url); toast('Link copiado!'); }
    } catch (e) { /* cancelado */ }
  };

  var last = (load('fotos:orders') || [])[0];
  if (last && last.id) {
    $('pedidoLink').href = '/fotos/pedido?o=' + encodeURIComponent(last.id) + '#t=' + encodeURIComponent(last.token || '');
    $('pedidoBanner').hidden = false;
  }

  fetch('/api/fotos/catalogo').then(function (r) {
    if (!r.ok) throw new Error('Catálogo indisponível');
    return r.json();
  }).catch(function () {
    return fetch('/fotos/catalogo.json').then(function (r) {
      if (!r.ok) throw new Error('Catálogo indisponível');
      return r.json();
    });
  }).then(function (c) {
    fotos = c.fotos || [];
    if (!fotos.length) { msg.textContent = 'As fotos ainda não foram publicadas. Volte em breve!'; return; }
    var known = new Set(fotos.map(function (f) { return f.id; }));
    (load('fotos:sel') || []).forEach(function (id) { if (known.has(id)) sel.add(id); });
    msg.hidden = true; more(); watch(); updateBar();
  }).catch(function () {
    msg.innerHTML = 'Não foi possível carregar as fotos.<br>';
    var b = document.createElement('button'); b.className = 'btn small'; b.textContent = 'Tentar de novo'; b.onclick = function () { location.reload(); };
    msg.appendChild(b);
  });
})();

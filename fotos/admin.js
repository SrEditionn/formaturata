'use strict';

const $ = id => document.getElementById(id);
const mb = 1024 * 1024;
const chunkBytes = 3 * mb;
const status = message => { $('status').textContent = message; };
const selectedGifts = new Set();
const money = cents => (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

async function api(action, options = {}) {
  const { body, raw, params } = options;
  const query = new URLSearchParams({ acao: action, ...params });
  const res = await fetch('/api/fotos/admin?' + query, body !== undefined || raw !== undefined ? {
    method: 'POST',
    headers: { 'content-type': raw === undefined ? 'application/json' : 'application/octet-stream' },
    body: raw ?? JSON.stringify(body)
  } : {});
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || 'O servidor não concluiu a operação.'), { status: res.status });
  return data;
}

function updateValueInput() {
  const percent = $('tipo').value === 'percent';
  $('valor').step = percent ? '1' : '0.01';
  $('valor').min = percent ? '1' : '0.01';
  $('valor').max = percent ? '99' : '749.99';
}

function editCoupon(coupon) {
  $('codigo').value = coupon?.code ?? '';
  $('tipo').value = coupon?.kind ?? 'percent';
  $('valor').value = coupon ? (coupon.kind === 'percent' ? coupon.value : coupon.value / 100) : '';
  $('ativo').checked = coupon?.active ?? true;
  $('unico').checked = coupon?.single ?? false;
  updateValueInput();
}

async function refresh() {
  const data = await api('dados');
  $('login').hidden = true;
  $('painel').hidden = false;
  $('totalFotos').textContent = data.totalFotos + ' fotos na galeria';
  const items = data.cupons.map(coupon => {
    const item = document.createElement('li');
    const button = document.createElement('button');
    button.className = 'pill';
    button.type = 'button';
    const value = coupon.kind === 'gift' ? '100% · ' + coupon.ids.length + ' foto(s)'
      : coupon.kind === 'percent' ? coupon.value + '%' : money(coupon.value);
    const state = coupon.used ? 'usado' : coupon.active ? 'ativo' : 'inativo';
    button.textContent = coupon.code + ' · ' + value + ' · ' + state;
    button.disabled = coupon.used;
    button.onclick = () => {
      if (coupon.kind === 'gift') { showGift(coupon.code); return; }
      editCoupon(coupon);
      $('codigo').focus();
    };
    item.append(button);
    return item;
  });
  $('cupons').replaceChildren(...items);
}

function formHandler(id, task) {
  $(id).onsubmit = async event => {
    event.preventDefault();
    const button = event.submitter || $(id).querySelector('button[type="submit"]');
    button.disabled = true;
    try { await task(); }
    catch (err) { status(err.message); }
    finally { if (id === 'formPresente') countGift(); else button.disabled = false; }
  };
}

formHandler('login', async () => {
  await api('entrar', { body: { token: $('senha').value } });
  $('senha').value = '';
  status('');
  await refresh();
});

$('sair').onclick = async () => {
  try { await api('sair', { body: {} }); location.reload(); }
  catch (err) { status(err.message); }
};

$('novo').onclick = () => { editCoupon(); $('codigo').focus(); };
$('tipo').onchange = updateValueInput;
formHandler('formCupom', async () => {
  const kind = $('tipo').value;
  const value = $('valor').valueAsNumber;
  await api('cupom', { body: {
    code: $('codigo').value, kind, value: kind === 'percent' ? value : Math.round(value * 100),
    active: $('ativo').checked, single: $('unico').checked
  } });
  status('Cupom salvo.');
  await refresh();
});

function showGift(code) {
  $('linkPresente').value = location.origin + '/fotos#presente=' + encodeURIComponent(code);
  $('codigoPresente').textContent = 'Código do cupom: ' + code;
  $('resultadoPresente').hidden = false;
  $('linkPresente').focus();
}

function countGift() {
  $('totalPresente').textContent = selectedGifts.size + ' foto(s) selecionada(s)';
  $('criarPresente').disabled = !selectedGifts.size;
}

async function loadGiftCatalog() {
  const res = await fetch('/api/fotos/catalogo');
  if (!res.ok) throw new Error('Não foi possível carregar as fotos.');
  const { fotos } = await res.json();
  const list = fotos.map((photo, i) => {
    const label = document.createElement('label');
    const img = document.createElement('img');
    const check = document.createElement('input');
    const number = document.createTextNode(' Foto ' + (i + 1));
    img.src = photo.painel ? '/api/fotos/previa?p=' + photo.id : '/fotos/previas/' + photo.id + '.jpg';
    img.alt = '';
    img.loading = 'lazy';
    check.type = 'checkbox';
    check.checked = selectedGifts.has(photo.id);
    check.onchange = () => {
      if (check.checked) selectedGifts.add(photo.id);
      else selectedGifts.delete(photo.id);
      countGift();
    };
    label.append(img, check, number);
    return label;
  });
  $('listaPresente').replaceChildren(...list);
}

$('escolherPresente').ontoggle = () => {
  if ($('escolherPresente').open) loadGiftCatalog().catch(err => status(err.message));
};

$('copiarPresente').onclick = async () => {
  try { await navigator.clipboard.writeText($('linkPresente').value); status('Link copiado.'); }
  catch { $('linkPresente').select(); status('Selecione e copie o link.'); }
};

formHandler('formPresente', async () => {
  const data = await api('presente', { body: { ids: [...selectedGifts] } });
  selectedGifts.clear();
  $('escolherPresente').open = false;
  showGift(data.code);
  await refresh();
});

async function sendPhoto(file) {
  if (file.size > 18 * mb || !/\.jpe?g$/i.test(file.name)) throw new Error('Escolha um JPG de até 18 MB.');
  const id = crypto.randomUUID().replaceAll('-', '');
  const parts = Math.ceil(file.size / chunkBytes);
  try {
    for (let i = 0; i < parts; i++) {
      const raw = file.slice(i * chunkBytes, (i + 1) * chunkBytes);
      await api('parte', { raw, params: { id, parte: i } });
    }
    return await api('publicar', { body: { size: file.size, parts }, params: { id } });
  } catch (err) {
    await api('cancelar-envio', { body: {}, params: { id } }).catch(() => {});
    throw err;
  }
}

formHandler('upload', async () => {
  const files = [...$('arquivos').files];
  $('resultados').replaceChildren();
  let published = 0;
  for (const [i, file] of files.entries()) {
    $('progresso').textContent = 'Enviando ' + (i + 1) + ' de ' + files.length + '…';
    const item = document.createElement('li');
    try {
      const result = await sendPhoto(file);
      if (!result.duplicate) published++;
      item.textContent = file.name + (result.duplicate ? ' · já está na galeria' : ' · publicada');
    } catch (err) {
      item.textContent = file.name + ' · ' + err.message;
    }
    $('resultados').append(item);
  }
  $('progresso').textContent = published + ' de ' + files.length + ' fotos novas publicadas.';
  $('arquivos').value = '';
  await refresh();
});

refresh().catch(err => { if (err.status !== 401) status(err.message); });

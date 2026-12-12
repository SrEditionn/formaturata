// Liga o núcleo ao Netlify Blobs (armazenamento privado — não existe URL pública para nada daqui).
import { getStore } from '@netlify/blobs';
import { createApp } from './core.mjs';

function wrap(name) {
  const store = getStore({ name, consistency: 'strong' });
  return {
    getJSON: (key) => store.get(key, { type: 'json' }),
    setJSON: (key, data, opts) => store.setJSON(key, data, opts),
    getStream: (key) => store.get(key, { type: 'stream' }),
  };
}

let app;
export function getApp() {
  if (!app) {
    app = createApp({
      stores: { meta: wrap('fotos-meta'), orders: wrap('fotos-pedidos'), originals: wrap('fotos-originais') },
      env: process.env,
    });
  }
  return app;
}

// Liga o núcleo ao Netlify Blobs (armazenamento privado — não existe URL pública para nada daqui).
import { getStore } from '@netlify/blobs';
import { createApp } from './core.mjs';

function wrap(name) {
  const store = getStore({ name, consistency: 'strong' });
  return {
    getJSON: (key) => store.get(key, { type: 'json' }),
    setJSON: (key, data, opts) => store.setJSON(key, data, opts),
    getJSONEntry: (key) => store.getWithMetadata(key, { type: 'json' }),
    getBuffer: (key) => store.get(key, { type: 'arrayBuffer' }),
    set: (key, data, opts) => store.set(key, data, opts),
    delete: (key) => store.delete(key),
    getStream: (key) => store.get(key, { type: 'stream' }),
  };
}

export function getStores() {
  return {
    meta: wrap('fotos-meta'),
    orders: wrap('fotos-pedidos'),
    originals: wrap('fotos-originais'),
    previews: wrap('fotos-previas'),
    staging: wrap('fotos-envios'),
  };
}

let app;
export function getApp() {
  if (!app) {
    app = createApp({
      stores: getStores(),
      env: process.env,
    });
  }
  return app;
}

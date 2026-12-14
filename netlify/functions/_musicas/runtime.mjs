import { getStore } from '@netlify/blobs';
import { createApp } from './core.mjs';

let app;
export function getApp() {
  if (!app) {
    const rec = getStore({ name: 'musicas-registros', consistency: 'strong' });
    const aud = getStore({ name: 'musicas-audio', consistency: 'strong' });
    app = createApp({
      env: process.env,
      stores: {
        records: { getJSON: (k) => rec.get(k, { type: 'json' }), setJSON: (k, v) => rec.setJSON(k, v) },
        audio: { getStream: (k) => aud.get(k, { type: 'stream' }), setBinary: (k, b) => aud.set(k, b), delete: (k) => aud.delete(k) },
      },
    });
  }
  return app;
}

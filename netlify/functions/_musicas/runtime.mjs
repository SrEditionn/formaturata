import { getStore } from '@netlify/blobs';
import { createApp } from './core.mjs';
import { createRecords } from './records.mjs';

const searchCache = new Map();

export function handle(action) {
  return async (req) => {
    try {
      // Each invocation supplies a fresh Blobs token. Keep only the YouTube cache between requests.
      const records = getStore({ name: 'musicas-registros', consistency: 'strong' });
      const audio = getStore({ name: 'musicas-audio', consistency: 'strong' });
      const app = createApp({
        env: process.env,
        searchCache,
        stores: {
          records: createRecords(records),
          audio: {
            getStream: (key) => audio.get(key, { type: 'stream' }),
            setBinary: (key, value) => audio.set(key, value),
            delete: (key) => audio.delete(key),
          },
        },
      });
      return await app[action](req);
    } catch (error) {
      console.error('[musicas]', action, error.name, error.message);
      return Response.json({ error: 'indisponivel' }, {
        status: 503,
        headers: { 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow, noarchive' },
      });
    }
  };
}

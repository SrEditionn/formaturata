import { getStore } from '@netlify/blobs';
import { createApp } from './core.mjs';
import { createRecords } from './records.mjs';

const searchCache = new Map();

export async function queueYoutube(siteUrl, adminKey, id, onlyPending = false) {
  if (!adminKey) return false;
  try {
    const url = new URL('/.netlify/functions/musicas-preparar-background', siteUrl || 'https://taterceiro.netlify.app');
    url.protocol = 'https:';
    const response = await fetch(url, {
      method: 'POST',
      redirect: 'error',
      headers: { 'content-type': 'application/json', 'x-admin-key': adminKey },
      body: JSON.stringify({ id, onlyPending }),
      signal: AbortSignal.timeout(6000),
    });
    return response.status === 202;
  } catch {
    return false;
  }
}

export function handle(action, options = {}) {
  return async (req, context) => {
    try {
      // Each invocation supplies a fresh Blobs token. Keep only the YouTube cache between requests.
      const records = getStore({ name: 'musicas-registros', consistency: 'strong' });
      const audio = getStore({ name: 'musicas-audio', consistency: 'strong' });
      const app = createApp({
        env: process.env,
        searchCache,
        queueYoutube: (id) => queueYoutube(context?.site?.url, process.env.MUSICAS_ADMIN_KEY, id),
        ...options,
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

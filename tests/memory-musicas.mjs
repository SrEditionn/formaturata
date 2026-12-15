import { createRecords } from '../netlify/functions/_musicas/records.mjs';

export function memoryMusicStores() {
  const values = new Map();
  let version = 0;
  const blobs = {
    async get(key) { return structuredClone(values.get(key)?.data ?? null); },
    async getWithMetadata(key) { return structuredClone(values.get(key) ?? null); },
    async setJSON(key, data, { onlyIfNew, onlyIfMatch } = {}) {
      const current = values.get(key);
      if ((onlyIfNew && current) || (onlyIfMatch && current?.etag !== onlyIfMatch)) return { modified: false };
      values.set(key, { data: structuredClone(data), etag: String(++version) });
      return { modified: true };
    },
  };
  const files = new Map();
  const audio = {
    files,
    async getStream(key) { return files.has(key) ? new Response(files.get(key)).body : null; },
    async setBinary(key, buffer) { files.set(key, buffer); },
    async delete(key) { files.delete(key); },
  };
  return { blobs, stores: { records: createRecords(blobs), audio } };
}

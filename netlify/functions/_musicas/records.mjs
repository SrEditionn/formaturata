import { ALUNOS } from './alunos.mjs';

const KEY = 'turma/v1';

export function createRecords(store) {
  return {
    async read() {
      const roster = await store.getWithMetadata(KEY, { type: 'json' });
      if (roster) {
        if (!roster.etag) throw new Error('Missing roster ETag');
        return roster;
      }

      // The first write imports choices saved by the previous version.
      const data = {};
      const batchSize = 7;
      for (let start = 0; start < ALUNOS.length; start += batchSize) {
        const entries = await Promise.all(ALUNOS.slice(start, start + batchSize).map(async ({ id }) =>
          [id, await store.get('s/' + id, { type: 'json' })]));
        for (const [id, record] of entries) if (record) data[id] = record;
      }
      return { data, etag: null };
    },
    async write(data, etag) {
      const options = etag === null ? { onlyIfNew: true } : { onlyIfMatch: etag };
      const result = await store.setJSON(KEY, data, options);
      return result.modified;
    },
  };
}

import { queueYoutube } from './_musicas/runtime.mjs';

export default {
  async deploySucceeded({ deploy, site }) {
    if (deploy.context === 'production' && site.name === 'taterceiro') {
      const queued = await queueYoutube(deploy.permalinkUrl || site.url, process.env.MUSICAS_ADMIN_KEY, undefined, true);
      if (!queued) console.warn('[musicas] Não foi possível iniciar o lote após publicar');
    }
  },
};

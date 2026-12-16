import { handle } from './_musicas/runtime.mjs';
import { renderYoutubeAudio } from './_musicas/render-audio.mjs';

export default handle('preparar', { renderYoutubeAudio });

export const config = { background: true, method: 'POST' };

// Lê os quadros de um MP3 (Layer III) e calcula a duração real — assim o servidor confere os 40 s sem confiar no navegador.
const BR1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const BR2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
const SR = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };

export function mp3Info(buf) {
  let i = 0;
  if (buf.length > 10 && buf.toString('latin1', 0, 3) === 'ID3') {
    i = 10 + (((buf[6] & 0x7f) << 21) | ((buf[7] & 0x7f) << 14) | ((buf[8] & 0x7f) << 7) | (buf[9] & 0x7f));
  }
  let frames = 0, seconds = 0, bitrate = 0, sampleRate = 0, skipped = 0;
  while (i + 4 <= buf.length) {
    const b1 = buf[i + 1], b2 = buf[i + 2];
    const ver = (b1 >> 3) & 3, layer = (b1 >> 1) & 3, bi = b2 >> 4, si = (b2 >> 2) & 3;
    const ok = buf[i] === 0xff && (b1 & 0xe0) === 0xe0 && ver !== 1 && layer === 1 && bi > 0 && bi < 15 && si < 3;
    if (!ok) { i++; if (++skipped > 4096 && frames === 0) break; continue; }
    const br = (ver === 3 ? BR1 : BR2)[bi] * 1000, sr = SR[ver][si], pad = (b2 >> 1) & 1;
    const len = Math.floor(((ver === 3 ? 144 : 72) * br) / sr) + pad;
    if (frames === 0) { bitrate = br; sampleRate = sr; }
    frames++; seconds += (ver === 3 ? 1152 : 576) / sr; i += len;
  }
  return { frames, seconds, bitrate, sampleRate };
}

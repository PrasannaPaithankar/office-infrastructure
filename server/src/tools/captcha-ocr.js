/**
 * Best-effort reader for the GST portal CAPTCHA (6 dark digits on a light tiled grid with a red
 * strike line). The result is only a suggestion; the tool falls back to manual entry.
 */
import { createRequire } from 'node:module';
import path from 'node:path';
import { PNG } from 'pngjs';
import { createWorker, OEM, PSM } from 'tesseract.js';

const require = createRequire(import.meta.url);
// Bundled language data, so OCR works on an intranet server without CDN access.
const LANG_PATH = path.join(path.dirname(require.resolve('@tesseract.js-data/eng/package.json')), '4.0.0_best_int');

let workerPromise;
let queue = Promise.resolve();

function getWorker() {
  workerPromise ??= (async () => {
    const w = await createWorker('eng', OEM.LSTM_ONLY, { langPath: LANG_PATH, cacheMethod: 'none', gzip: true });
    await w.setParameters({ tessedit_char_whitelist: '0123456789' });
    return w;
  })().catch((e) => {
    workerPromise = undefined;
    throw e;
  });
  return workerPromise;
}

/** Remove the grid and the red line; returns a black-on-white, 3x upscaled PNG. */
export function cleanCaptcha(buffer, redReach = 5) {
  const src = PNG.sync.read(buffer);
  const { width: W, height: H } = src;
  const N = W * H;
  const dark = new Uint8Array(N);
  const red = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    const [r, g, b] = [src.data[i * 4], src.data[i * 4 + 1], src.data[i * 4 + 2]];
    if (r - g > 60 && r - b > 60) red[i] = 1;
    else if ((r + g + b) / 3 < 60) dark[i] = 1;
  }
  const at = (a, x, y) => (x < 0 || y < 0 || x >= W || y >= H ? 0 : a[y * W + x]);
  const morph = (a, erode) => {
    const out = new Uint8Array(N);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        let c = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) c += at(a, x + dx, y + dy);
        out[y * W + x] = erode ? +(c === 9) : +(c > 0);
      }
    }
    return out;
  };
  // Opening drops the 1px grid lines while keeping the thicker digit strokes.
  const ink = morph(morph(dark, true), false);
  // Bridge digit strokes that the red line cut through.
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (!red[y * W + x]) continue;
      let up = 0;
      let down = 0;
      for (let d = 1; d <= redReach; d++) {
        up |= at(ink, x, y - d);
        down |= at(ink, x, y + d);
      }
      if (up && down) ink[y * W + x] = 1;
    }
  }

  const S = 3;
  const PAD = 20;
  const out = new PNG({ width: W * S + PAD * 2, height: H * S + PAD * 2 });
  out.data.fill(255);
  for (let y = 0; y < H * S; y++) {
    for (let x = 0; x < W * S; x++) {
      if (!ink[Math.floor(y / S) * W + Math.floor(x / S)]) continue;
      const o = ((y + PAD) * out.width + x + PAD) * 4;
      out.data[o] = out.data[o + 1] = out.data[o + 2] = 0;
    }
  }
  return PNG.sync.write(out);
}

/** Returns the 6 digits read from the CAPTCHA, or '' if no clean-up variant gave a 6-digit read. */
export function readCaptcha(buffer) {
  const job = queue.then(async () => {
    const worker = await getWorker();
    const votes = new Map();
    for (const psm of [PSM.SINGLE_LINE, PSM.SINGLE_WORD]) {
      await worker.setParameters({ tessedit_pageseg_mode: psm });
      for (const reach of [8, 5, 3, 0]) {
        const digits = (await worker.recognize(cleanCaptcha(buffer, reach))).data.text.replace(/\D/g, '');
        if (digits.length === 6) votes.set(digits, (votes.get(digits) ?? 0) + 1);
      }
    }
    return [...votes].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
  });
  queue = job.catch(() => {});
  return job;
}

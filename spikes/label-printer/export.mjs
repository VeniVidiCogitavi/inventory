// Writes server-rendered labels as PNGs for the Android spike app, turned to run
// along 29 mm tape (306 dots across), so the Brother SDK prints them at actual size.
// node export.mjs <out-dir> [count]
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createCanvas } from '@napi-rs/canvas';
import { renderLabel } from './labels.mjs';
import { samples } from './samples.mjs';

const [dir, count = '30'] = process.argv.slice(2);
if (!dir) throw new Error('Usage: node export.mjs <out-dir> [count]');
mkdirSync(dir, { recursive: true });
const ids = [];
for (const [i, s] of samples(Number(count)).entries()) {
  const { bitmap, text } = await renderLabel(s);
  const canvas = createCanvas(bitmap.height, bitmap.width);
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(bitmap.height, bitmap.width);
  for (let y = 0; y < bitmap.width; y++) {
    for (let x = 0; x < bitmap.height; x++) {
      const v = bitmap.ink[(bitmap.height - 1 - x) * bitmap.width + y] ? 0 : 255;
      img.data.set([v, v, v, 255], (y * bitmap.height + x) * 4);
    }
  }
  ctx.putImageData(img, 0, 0);
  const name = `label-${String(i + 1).padStart(2, '0')}.png`;
  writeFileSync(join(dir, name), canvas.toBuffer('image/png'));
  ids.push(`${name} ${text}`);
}
writeFileSync(join(dir, 'labels.txt'), `${ids.join('\n')}\n`);
console.log(`${ids.length} labels in ${dir}`);

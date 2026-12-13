// Reads the job back the way the printer would, then decodes each QR code from it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import jsQRModule from 'jsqr';
import { itemId } from './ids.mjs';
import { HEIGHT, renderLabel, WIDTH } from './labels.mjs';
import { buildJob, MEDIA, parseStatus } from './raster.mjs';
import { samples } from './samples.mjs';

const jsQR = jsQRModule.default ?? jsQRModule;

function readPages(job) {
  const pages = [];
  let rows = [], red = 0, p = 402, declared;
  while (p < job.length) {
    const c = job[p];
    if (c === 0x1b) {
      const op = job[p + 2];
      if (op === 0x7a) declared = job.readUInt32LE(p + 7);
      p += { 0x7a: 13, 0x64: 5 }[op] ?? 4;
    } else if (c === 0x4d) p += 2;
    else if (c === 0x67 || c === 0x77) {
      assert.equal(job[p + 2], 90);
      const row = job.subarray(p + 3, p + 93);
      if (c === 0x77 && job[p + 1] === 2) red += row.reduce((a, b) => a + b, 0);
      else rows.push(row);
      p += 93;
    } else if (c === 0x0c || c === 0x1a) {
      assert.equal(rows.length, declared);
      assert.equal(c === 0x1a, p === job.length - 1);
      pages.push(rows); rows = []; p++;
    } else assert.fail(`Unexpected byte ${c.toString(16)} at ${p}`);
  }
  assert.equal(red, 0);
  return pages;
}

// The tape seen from the printed side: first bit at the right, with white tape margins.
function toImage(rows) {
  const pad = 35, w = 720, h = rows.length + 2 * pad;
  const data = new Uint8ClampedArray(w * h * 4).fill(255);
  rows.forEach((row, y) => {
    for (let pin = 0; pin < 720; pin++) {
      if (row[pin >> 3] & (0x80 >> (pin & 7))) data.fill(0, ((y + pad) * w + (719 - pin)) * 4, ((y + pad) * w + (719 - pin)) * 4 + 3);
    }
  });
  return { data, w, h };
}

test('Item ID matches the design example', () => {
  assert.deepEqual(itemId(4000), { text: 'I-03X0-4', payload: 'I03X04' });
});

test('samples are unique and cover the symbol check characters', () => {
  const ids = samples(30).map((s) => itemId(s.id).payload);
  assert.equal(new Set(ids).size, 30);
  assert.deepEqual(ids.slice(0, 5).map((s) => s.at(-1)), ['*', '~', '$', '=', 'U']);
});

for (const key of Object.keys(MEDIA)) {
  test(`20-label job on ${key}: ink stays on the label and every QR reads back`, async () => {
    const media = MEDIA[key];
    const labels = [];
    for (const s of samples(20)) labels.push(await renderLabel(s));
    const pages = readPages(buildJob(labels.map((l) => l.bitmap), media));
    assert.equal(pages.length, 20);
    pages.forEach((rows, i) => {
      for (const row of rows) for (let pin = 0; pin < 720; pin++) {
        if (row[pin >> 3] & (0x80 >> (pin & 7))) assert.ok(pin >= media.right && pin < media.right + media.pins);
      }
      const { data, w, h } = toImage(rows);
      assert.equal(jsQR(data, w, h, { inversionAttempts: 'dontInvert' })?.data, labels[i].payload);
    });
  });
}

test('29 mm label is 51 mm long', () => {
  assert.equal(Math.round(((WIDTH + 2 * MEDIA['29'].margin) / 300) * 25.4), 51);
  assert.equal(HEIGHT, MEDIA['29'].pins);
});

test('status reply parsing', () => {
  const b = Buffer.alloc(32);
  b.set([0x80, 0x20, 0x42, 0x34, 0x41]); b[9] = 0x10; b[10] = 29; b[11] = 0x0b; b[17] = 90;
  const s = parseStatus(b);
  assert.deepEqual([s.model, s.mediaWidth, s.mediaLength, s.errors], ['QL-820NWB', 29, 90, ['cover open']]);
});

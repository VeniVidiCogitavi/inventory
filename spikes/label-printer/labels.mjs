// Renders the LB-1 label as a strictly black/white bitmap, 300 dpi.
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { createCanvas, GlobalFonts } from '@napi-rs/canvas';
import bwipjs from 'bwip-js/node';
import { itemId } from './ids.mjs';

const require = createRequire(import.meta.url);
const fonts = join(dirname(require.resolve('dejavu-fonts-ttf/package.json')), 'ttf');
for (const [file, name] of [
  ['DejaVuSans.ttf', 'Label'],
  ['DejaVuSans-Bold.ttf', 'LabelBold'],
  ['DejaVuSansMono-Bold.ttf', 'LabelMono'],
]) {
  if (!GlobalFonts.registerFromPath(join(fonts, file), name)) throw new Error(`Cannot load ${file}`);
}

// 29 x 51 mm label: 602 dots long minus the printer's 35-dot margin at each end,
// by the 306 printable dots across 29 mm tape.
export const WIDTH = 532;
export const HEIGHT = 306;
const QR_SCALE = 8; // dots per module = 0.68 mm
const QR_SIZE = 21 * QR_SCALE; // QR version 1
const TEXT_X = 8 + QR_SIZE + 4 * QR_SCALE; // keeps the 4-module quiet zone
const TEXT_W = WIDTH - TEXT_X;

function wrap(ctx, text, maxLines) {
  const fits = (s) => ctx.measureText(s).width <= TEXT_W;
  const shorten = (s) => {
    if (fits(s)) return s;
    while (s && !fits(`${s}…`)) s = s.slice(0, -1);
    return `${s.trimEnd()}…`;
  };
  const words = text.split(/\s+/);
  const lines = [];
  while (words.length && lines.length < maxLines) {
    if (lines.length === maxLines - 1) {
      lines.push(shorten(words.splice(0).join(' ')));
      break;
    }
    let line = words.shift();
    while (words.length && fits(`${line} ${words[0]}`)) line += ` ${words.shift()}`;
    lines.push(shorten(line));
  }
  return lines;
}

export async function renderLabel({ id, name, added, exp }) {
  const { text, payload } = itemId(id);
  const canvas = createCanvas(WIDTH, HEIGHT);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, WIDTH, HEIGHT);

  const qr = bwipjs.raw({ bcid: 'qrcode', text: payload, eclevel: 'Q', version: '1' })[0];
  if (qr.pixx !== 21) throw new Error(`Unexpected QR size ${qr.pixx}`);
  ctx.fillStyle = '#000';
  const qrY = Math.floor((HEIGHT - QR_SIZE) / 2);
  qr.pixs.forEach((on, i) => {
    if (on) ctx.fillRect(8 + (i % 21) * QR_SCALE, qrY + Math.floor(i / 21) * QR_SCALE, QR_SCALE, QR_SCALE);
  });

  ctx.textBaseline = 'alphabetic';
  ctx.font = '36px LabelBold';
  wrap(ctx, name, 2).forEach((line, i) => ctx.fillText(line, TEXT_X, 44 + i * 42));
  ctx.font = '34px LabelBold';
  if (exp) ctx.fillText(`Exp ${exp}`, TEXT_X, 148);
  ctx.font = '28px Label';
  ctx.fillText(`Added ${added}`, TEXT_X, 190);
  ctx.font = '60px LabelMono';
  ctx.fillText(text, TEXT_X, 270);

  // Threshold: a thermal head has no grey.
  const img = ctx.getImageData(0, 0, WIDTH, HEIGHT);
  const ink = new Uint8Array(WIDTH * HEIGHT);
  for (let i = 0; i < ink.length; i++) {
    ink[i] = img.data[i * 4] < 128 ? 1 : 0;
    img.data.fill(ink[i] ? 0 : 255, i * 4, i * 4 + 3);
  }
  ctx.putImageData(img, 0, 0);
  return { bitmap: { width: WIDTH, height: HEIGHT, ink }, png: canvas.toBuffer('image/png'), text, payload };
}

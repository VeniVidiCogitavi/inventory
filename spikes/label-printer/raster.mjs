// Brother raster jobs for the QL-820NWB.
// Source: Brother Raster Command Reference QL-800/810W/820NWB v1.01.
const ROW_BYTES = 90; // 720 pins

// rotate: the label runs along the tape (29 mm rolls) instead of across it (62 mm).
export const MEDIA = {
  '29': { about: '29 mm continuous (DK-2210 paper, DK-2211 film)', type: 0x0a, width: 29, length: 0, pins: 306, right: 6, margin: 35, rotate: true },
  '29x90': { about: '29 x 90 mm die-cut (DK-1201)', type: 0x0b, width: 29, length: 90, pins: 306, right: 6, margin: 0, rows: 991, rotate: true },
  '62': { about: '62 mm continuous (DK-2205)', type: 0x0a, width: 62, length: 0, pins: 696, right: 12, margin: 35, rotate: false },
  '62red': { about: '62 mm continuous black/red (DK-2251)', type: 0x0a, width: 62, length: 0, pins: 696, right: 12, margin: 35, rotate: false, twoColor: true },
};

// Bitmap as it lies on the tape: x across the tape, y along it.
function toTape({ width, height, ink }, media) {
  if (!media.rotate) return { width, height, at: (x, y) => ink[y * width + x] };
  return { width: height, height: width, at: (x, y) => ink[(height - 1 - x) * width + y] };
}

export function buildJob(bitmaps, media) {
  const out = [Buffer.alloc(400), Buffer.from([0x1b, 0x40])];
  const cmd = (...bytes) => out.push(Buffer.from(bytes));
  bitmaps.forEach((bitmap, page) => {
    const tape = toTape(bitmap, media);
    const rows = media.rows ?? tape.height;
    if (tape.width > media.pins || tape.height > rows) throw new Error('Label does not fit this media');
    const offset = media.right + Math.floor((media.pins - tape.width) / 2);
    const top = Math.floor((rows - tape.height) / 2);

    cmd(0x1b, 0x69, 0x61, 0x01); // raster mode
    cmd(0x1b, 0x69, 0x21, 0x00); // automatic status on
    const n = Buffer.alloc(4);
    n.writeUInt32LE(rows);
    // Valid flags: type, width, length (die-cut), quality (not in two-colour), recovery.
    const flags = 0x86 | (media.length ? 0x08 : 0) | (media.twoColor ? 0 : 0x40);
    cmd(0x1b, 0x69, 0x7a, flags, media.type, media.width, media.length, ...n, page ? 1 : 0, 0);
    cmd(0x1b, 0x69, 0x4d, 0x40); // auto cut
    cmd(0x1b, 0x69, 0x41, 0x01); // after every label
    cmd(0x1b, 0x69, 0x4b, media.twoColor ? 0x09 : 0x08); // cut at end, 300 dpi
    cmd(0x1b, 0x69, 0x64, media.margin, 0x00);
    cmd(0x4d, 0x00); // no compression

    for (let y = 0; y < rows; y++) {
      const row = Buffer.alloc(ROW_BYTES);
      const src = y - top;
      if (src >= 0 && src < tape.height) {
        for (let x = 0; x < tape.width; x++) {
          if (!tape.at(x, src)) continue;
          const pin = offset + (tape.width - 1 - x); // first bit is the right-hand edge
          row[pin >> 3] |= 0x80 >> (pin & 7);
        }
      }
      if (media.twoColor) {
        out.push(Buffer.from([0x77, 0x01, ROW_BYTES]), row, Buffer.from([0x77, 0x02, ROW_BYTES]), Buffer.alloc(ROW_BYTES));
      } else {
        out.push(Buffer.from([0x67, 0x00, ROW_BYTES]), row);
      }
    }
    cmd(page === bitmaps.length - 1 ? 0x1a : 0x0c);
  });
  return Buffer.concat(out);
}

export const STATUS_REQUEST = Buffer.concat([Buffer.alloc(400), Buffer.from([0x1b, 0x40, 0x1b, 0x69, 0x53])]);

const ERRORS = [
  ['no media', 'end of media', 'cutter jam', null, 'printer in use', 'printer turned off', null, null],
  ['replace media (wrong roll)', 'expansion buffer full', 'communication error', null, 'cover open', null, 'media cannot be fed', 'system error'],
];

export function parseStatus(b) {
  if (b.length < 32 || b[0] !== 0x80 || b[1] !== 0x20 || b[2] !== 0x42) throw new Error(`Not a status reply: ${b.toString('hex')}`);
  const errors = ERRORS.flatMap((names, i) => names.map((name, bit) => (b[8 + i] & (1 << bit) ? name ?? `unknown ${i + 1}/${bit}` : null)).filter(Boolean));
  return { model: b[4] === 0x41 ? 'QL-820NWB' : `0x${b[4].toString(16)}`, mediaWidth: b[10], mediaType: b[11], mediaLength: b[17], statusType: b[18], errors };
}

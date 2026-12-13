// node print.mjs --media 29x90 --count 1                    render only, into out/
// node print.mjs --media 29x90 --count 1 --host 192.168.x.x  render and print
// node print.mjs --status --host 192.168.x.x                 try to read printer status
import { mkdirSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { parseArgs } from 'node:util';
import { renderLabel } from './labels.mjs';
import { buildJob, MEDIA, parseStatus, STATUS_REQUEST } from './raster.mjs';
import { samples } from './samples.mjs';

const { values: o } = parseArgs({ options: {
  host: { type: 'string' }, port: { type: 'string', default: '9100' },
  media: { type: 'string' }, count: { type: 'string', default: '1' }, status: { type: 'boolean' },
} });

function connect() {
  return new Promise((resolve, reject) => {
    const s = net.connect({ host: o.host, port: Number(o.port) });
    s.setTimeout(5000, () => s.destroy(new Error(`No connection to ${o.host}:${o.port}`)));
    s.once('error', reject);
    s.once('connect', () => { s.setTimeout(0); s.off('error', reject); resolve(s); });
  });
}

if (o.status) {
  if (!o.host) throw new Error('--status needs --host');
  const s = await connect();
  const reply = await new Promise((resolve, reject) => {
    let buf = Buffer.alloc(0);
    const timer = setTimeout(() => resolve(buf), 5000);
    s.on('error', reject);
    s.on('data', (d) => { buf = Buffer.concat([buf, d]); if (buf.length >= 32) { clearTimeout(timer); resolve(buf); } });
    s.write(STATUS_REQUEST);
  });
  s.destroy();
  console.log(reply.length ? parseStatus(reply) : 'Connected, but no status reply in 5 s.');
} else {
  const media = MEDIA[o.media];
  const count = Number(o.count);
  if (!media || !(Number.isInteger(count) && count > 0)) {
    console.error('Give --count and --media, matching the loaded roll:');
    for (const [key, m] of Object.entries(MEDIA)) console.error(`  ${key.padEnd(6)} ${m.about}`);
    process.exit(1);
  }
  mkdirSync('out', { recursive: true });
  const labels = [];
  for (const s of samples(count)) {
    const label = await renderLabel(s);
    writeFileSync(`out/${label.payload.replace(/[*~]/g, (c) => ({ '*': 'star', '~': 'tilde' })[c])}.png`, label.png);
    labels.push(label);
  }
  const job = buildJob(labels.map((l) => l.bitmap), media);
  console.log(`${labels.length} label(s), ${job.length} bytes: ${labels.map((l) => l.text).join('  ')}`);
  if (o.host) {
    const s = await connect();
    const start = Date.now();
    await new Promise((resolve, reject) => { s.on('error', reject); s.on('close', resolve); s.resume(); s.end(job); });
    // Port 9100 doesn't confirm printing, so count the labels by hand.
    console.log(`Sent in ${((Date.now() - start) / 1000).toFixed(1)} s. Check the printer: sent does not mean printed.`);
  }
}

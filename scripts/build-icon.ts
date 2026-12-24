/** Draws the app icon (a moustached man behind his sewing machine) from the game's own sprites. */
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

const out = process.argv[2];
if (!out) throw new Error('usage: tsx scripts/build-icon.ts <file.png>');

const SPRITES = path.resolve(import.meta.dirname, '../public/sprites');
const manifest = JSON.parse(await fs.readFile(path.join(SPRITES, 'manifest.json'), 'utf8'));
const work = manifest.sprites?.find?.((s: { file: string }) => s.file === 'worker-c-work.png');
const strip = sharp(path.join(SPRITES, 'worker-c-work.png'));
const { width = 832, height = 174 } = await strip.metadata();
const frameW: number = work?.frameWidth ?? Math.round(width / 8);

// macOS icon grid: an 824 px rounded square centred in 1024 px
const box = 824;
const pad = (1024 - box) / 2;
const mask = Buffer.from(
  `<svg width="${box}" height="${box}"><rect width="${box}" height="${box}" rx="185" fill="#fff"/></svg>`,
);
const room = Buffer.from(`<svg width="${box}" height="${box}" xmlns="http://www.w3.org/2000/svg">
  <rect width="${box}" height="${box}" fill="#efe6cf"/>
  <g fill="#bfe3f7" stroke="#fff" stroke-width="16">
    <rect x="40" y="70" width="232" height="250"/><rect x="296" y="70" width="232" height="250"/><rect x="552" y="70" width="232" height="250"/>
  </g>
  <rect x="24" y="322" width="${box - 48}" height="16" fill="#fff"/>
  <rect y="560" width="${box}" height="${box - 560}" fill="#c9bda8"/>
</svg>`);

const man = await sharp(path.join(SPRITES, 'worker-c-work.png'))
  .extract({ left: 0, top: 0, width: frameW, height: Math.round(height * 0.72) })
  .resize({ width: frameW * 5, kernel: 'nearest' })
  .png()
  .toBuffer({ resolveWithObject: true });
const table = await sharp(path.join(SPRITES, 'machine-table.png'))
  .resize({ width: 700, kernel: 'nearest' })
  .png()
  .toBuffer({ resolveWithObject: true });
const tableTop = 455;
const tableH = Math.min(table.info.height, box - tableTop);
const tableCut = await sharp(table.data)
  .extract({ left: 0, top: 0, width: table.info.width, height: tableH })
  .toBuffer();

const face = await sharp(room)
  .composite([
    { input: man.data, left: Math.round((box - man.info.width) / 2), top: 96 },
    { input: tableCut, left: Math.round((box - table.info.width) / 2), top: tableTop },
    { input: mask, blend: 'dest-in' },
  ])
  .png()
  .toBuffer();

await sharp({ create: { width: 1024, height: 1024, channels: 4, background: '#0000' } })
  .composite([{ input: face, left: pad, top: pad }])
  .png()
  .toFile(out);

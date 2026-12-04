#!/usr/bin/env node
/**
 * Image pipeline: source-images/ -> src/assets/img/photos/ (AVIF + WebP + JPEG, three widths).
 *
 *   npm run images
 *
 * - Reads src/data/photos.json. For each entry it looks for a file whose name matches `sourceName`
 *   (case-insensitive, extension optional) first in source-images/cleaned/ (text-free versions),
 *   then in source-images/.
 * - Photos with embedded text or overlays must be cleaned BEFORE this step. Put the cleaned
 *   file in source-images/cleaned/ with the same base name. Photos that cannot be cleaned
 *   should be replaced; leave them out of photos.json and the site will skip them.
 * - sharp strips EXIF metadata (including GPS location) and applies the camera rotation.
 * - Writes src/data/photos.generated.json, which the build reads to emit <picture> markup.
 * - Also builds the fixed figures listed in FIGURES below.
 */
import sharp from 'sharp';
import { readdirSync, readFileSync, writeFileSync, mkdirSync, existsSync, statSync } from 'node:fs';
import { join, dirname, parse } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC_IMG = join(ROOT, 'source-images');
const OUT = join(ROOT, 'src/assets/img');
const OUT_PHOTOS = join(OUT, 'photos');
mkdirSync(OUT_PHOTOS, { recursive: true });

const WIDTHS = [480, 800];
const FIGURES = [
  { src: 'fc1-drawing-full.png', out: 'fc1-drawing', widths: [900, 1400, 2000] }
];

const walk = (dir) =>
  !existsSync(dir) ? [] :
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });

const norm = (s) => parse(s).name.toLowerCase().replace(/[^a-z0-9]/g, '');

async function encode(input, outBase, widths) {
  const meta = await sharp(input).rotate().metadata();
  const srcW = meta.orientation && meta.orientation >= 5 ? meta.height : meta.width;
  const srcH = meta.orientation && meta.orientation >= 5 ? meta.width : meta.height;
  const usable = widths.filter((w) => w <= srcW);
  if (!usable.length) usable.push(Math.min(...widths, srcW));
  for (const w of usable) {
    const base = sharp(input).rotate().resize({ width: w, withoutEnlargement: true });
    await base.clone().avif({ quality: 50, effort: 4 }).toFile(`${outBase}-${w}.avif`);
    await base.clone().webp({ quality: 70 }).toFile(`${outBase}-${w}.webp`);
    // JPEG is only the last-resort fallback, so one size is enough (the build uses 800, or the largest for drawings).
    if (w === (usable.includes(800) ? 800 : usable[usable.length - 1])) await base.clone().jpeg({ quality: 76, mozjpeg: true }).toFile(`${outBase}-${w}.jpg`);
  }
  const ratio = srcH / srcW;
  const w = Math.min(usable[usable.length - 1], 1200);
  return { widths: usable, w: usable.includes(800) ? 800 : usable[usable.length - 1], h: Math.round((usable.includes(800) ? 800 : usable[usable.length - 1]) * ratio) };
}

const photos = JSON.parse(readFileSync(join(ROOT, 'src/data/photos.json'), 'utf8')).photos;
const cleaned = walk(join(SRC_IMG, 'cleaned'));
const originals = walk(SRC_IMG).filter((f) => !f.includes(`${join(SRC_IMG, 'cleaned')}`));
const find = (name) =>
  cleaned.find((f) => norm(f) === norm(name)) || originals.find((f) => norm(f) === norm(name));

const manifest = {};
let done = 0;
for (const p of photos) {
  const file = find(p.sourceName);
  if (!file) { console.log(`  skip  ${p.id}: no file matching "${p.sourceName}"`); continue; }
  const usedClean = cleaned.includes(file);
  const info = await encode(file, join(OUT_PHOTOS, p.id), WIDTHS);
  manifest[p.id] = info;
  done++;
  console.log(`  ok    ${p.id} (${usedClean ? 'cleaned' : 'ORIGINAL, check for baked-in text'})`);
}
writeFileSync(join(ROOT, 'src/data/photos.generated.json'), JSON.stringify(manifest, null, 2));

for (const f of FIGURES) {
  const file = join(SRC_IMG, f.src);
  if (!existsSync(file)) { console.log(`  skip  figure ${f.out}: ${f.src} missing`); continue; }
  const info = await encode(file, join(OUT_PHOTOS, f.out), f.widths);
  writeFileSync(join(ROOT, `src/data/${f.out}.generated.json`), JSON.stringify(info, null, 2));
  console.log(`  ok    figure ${f.out}`);
}
console.log(`\n${done} of ${photos.length} photos processed.`);

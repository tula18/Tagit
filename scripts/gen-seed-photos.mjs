#!/usr/bin/env node
// One-off generator for supabase/seed/photos/*.webp (committed — the seed itself needs no tools).
// Renders stylized product cards (category-tinted gradient + brand/model text) with ffmpeg. They are
// clearly placeholders, not product photography: no third-party images are copied into the repo.
// Usage: node scripts/gen-seed-photos.mjs   (needs ffmpeg with libwebp on PATH)
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

import { ROOT, run } from './lib/env.mjs';
import { SEED_ITEMS } from '../supabase/seed/seed_items.mjs';

const OUT = join(ROOT, 'supabase', 'seed', 'photos');
mkdirSync(OUT, { recursive: true });

const FONT = process.platform === 'win32' ? 'C\\:/Windows/Fonts/segoeuib.ttf' : process.platform === 'darwin' ? '/System/Library/Fonts/Helvetica.ttc' : '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf';
const esc = (s) => s.replace(/\\/g, '\\\\').replace(/:/g, '\\:').replace(/'/g, "\u2019").replace(/%/g, '\\%');

for (const item of SEED_ITEMS) {
  for (const [i, angle] of ['front', 'detail'].entries()) {
    const [x1, y1] = i === 0 ? [900, 900] : [0, 900];
    const filter = [
      `drawbox=x=0:y=0:w=900:h=6:color=0x00E599:t=fill`,
      `drawtext=fontfile='${FONT}':text='${esc(item.brand.toUpperCase())}':fontcolor=0x9CA3AF:fontsize=40:x=(w-text_w)/2:y=330`,
      `drawtext=fontfile='${FONT}':text='${esc(item.model)}':fontcolor=white:fontsize=${item.model.length > 16 ? 58 : 72}:x=(w-text_w)/2:y=400`,
      `drawtext=fontfile='${FONT}':text='${angle === 'front' ? 'TAGIT SEED' : 'DETAIL'}':fontcolor=0x00E599@0.55:fontsize=26:x=(w-text_w)/2:y=560`,
    ].join(',');
    const out = join(OUT, `${item.key}_${i}.webp`);
    const src = `gradients=s=900x900:c0=0x${item.tint}:c1=0x0C0E12:x0=${900 - x1}:y0=0:x1=${x1}:y1=${y1}:n=2:d=1`;
    const r = run('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', `"${src}"`, '-vf', `"${filter}"`, '-frames:v', '1', '-c:v', 'libwebp', '-quality', '72', `"${out}"`]);
    if (!r.ok) {
      console.error(r.stderr || r.error);
      process.exit(1);
    }
    console.log('✔', out);
  }
}

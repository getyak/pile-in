import { statSync } from 'node:fs';
import { readdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';

// Bundled avatar artwork never paints larger than 96 CSS px, so 288 px covers 3x displays.
// Run from the repository root: node dev/brand-avatar-variants.mjs
const require = createRequire(new URL('../apps/personal/package.json', import.meta.url));
const sharp = require('sharp');
const assets = resolve('packages/brand/assets');
const size = Number(process.argv[2] || 288);
const suffix = '-' + size + '.png';
const sources = (await readdir(assets)).filter(name => /^people-anime-[a-z]+\.png$/.test(name) || name === 'agentstudio.png');

for (const file of sources) {
  const source = join(assets, file);
  const target = source.replace(/\.png$/, suffix);
  const image = sharp(source).resize(size, size, { fit: 'cover', kernel: 'lanczos3' });
  await writeFile(target, await image.png({ palette: true, quality: 90, compressionLevel: 9, adaptiveFiltering: true }).toBuffer());
  const meta = await sharp(target).metadata();
  console.log(file, '->', target.split(/[\\/]/).pop(), meta.width + 'x' + meta.height, statSync(target).size);
}

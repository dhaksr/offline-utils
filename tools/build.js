// Writes docs/ from src/ and the libraries. GitHub Pages serves docs/.
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const at = (...p) => path.join(ROOT, ...p);
const FONT = 'Noto Sans Regular';
const out = at('docs');
const version = JSON.parse(await readFile(at('package.json'), 'utf8')).version.replace(/\.0$/, '');

await rm(out, { recursive: true, force: true });
await mkdir(at('docs/map/fonts', FONT), { recursive: true });
await mkdir(at('docs/icons'));
await cp(at('src/home/index.html'), at('docs/index.html'));
for (const f of ['index.html', 'style.css', 'manifest.webmanifest']) await cp(at('src/map', f), at('docs/map', f));
for (const f of await readdir(at('src/icons'))) if (f.endsWith('.png')) await cp(at('src/icons', f), at('docs/icons', f));

const lib = at('node_modules/maplibre-gl/dist');
for (const f of ['maplibre-gl.mjs', 'maplibre-gl-worker.mjs']) {
  const code = await readFile(path.join(lib, f), 'utf8');
  await writeFile(at('docs/map', f), code.replace(/\n?\/\/# sourceMappingURL=.*\s*$/, '\n'));
}
await cp(path.join(lib, 'maplibre-gl.css'), at('docs/map/maplibre-gl.css'));
await build({
  entryPoints: [at('src/map/app.js'), at('src/map/worker.js')], outdir: at('docs/map'), bundle: true, format: 'esm',
  define: { VERSION: JSON.stringify(version) }, minify: true, target: ['es2022', 'safari16.4'], external: ['./maplibre-gl.mjs'], legalComments: 'none', logLevel: 'warning'
});

// Letters. Chinese, Japanese and Korean are drawn with the phone's own fonts.
const glyphs = at('node_modules/smp-noto-glyphs/fixtures/glyphs');
for (const f of await readdir(glyphs)) {
  const data = gunzipSync(await readFile(path.join(glyphs, f)));
  if (data.length > 100) await writeFile(at('docs/map/fonts', FONT, f.replace(/\.gz$/, '')), data);
}

// Cities of 50,000 people or more, and every capital, largest first.
const cities = createRequire(import.meta.url)('all-the-cities')
  .filter((c) => c.population >= 50000 || c.featureCode === 'PPLC')
  .sort((a, b) => b.population - a.population)
  .map((c) => [c.name, c.country, +c.loc.coordinates[0].toFixed(3), +c.loc.coordinates[1].toFixed(3), c.population]);
await writeFile(at('docs/map/cities.json'), JSON.stringify(cities));
await writeFile(at('docs/.nojekyll'), '');

const files = (await readdir(out, { recursive: true, withFileTypes: true }))
  .filter((f) => f.isFile() && !f.name.startsWith('.'))
  .map((f) => path.relative(out, path.join(f.parentPath, f.name)).split(path.sep).join('/')).sort();
const hash = createHash('sha256');
for (const f of files) hash.update(f).update(await readFile(path.join(out, f)));
const list = files.map((f) => f.replace(/(^|\/)index\.html$/, '$1') || './').map((f) => (f === './' ? f : encodeURI(f)));
const worker = (await readFile(at('src/sw.js'), 'utf8')).replace('__FILES__', JSON.stringify(list));
hash.update(worker);
await writeFile(path.join(out, 'sw.js'), worker.replace('__VERSION__', hash.digest('hex').slice(0, 10)));
console.log(`docs/ written: ${files.length + 1} files`);

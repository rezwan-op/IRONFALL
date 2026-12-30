// Produces dist/index.html + dist/game.js (for the server) and a single-file offline version.
import { build } from 'esbuild';
import { readFile, writeFile, mkdir } from 'node:fs/promises';

await mkdir('dist', { recursive: true });
const out = await build({ entryPoints: ['client/src/main.js'], bundle: true, minify: true, format: 'iife', target: 'es2020', write: false, legalComments: 'none' });
const js = out.outputFiles[0].text;
const html = await readFile('client/template.html', 'utf8');
await writeFile('dist/game.js', js);
await writeFile('dist/index.html', html.replace('<!--SCRIPT-->', () => '<script src="game.js"></script>'));
const inline = js.replace(/<\/script/gi, '<\\/script');
await writeFile('dist/ironfall-solo.html', html.replace('<!--SCRIPT-->', () => `<script>window.__SOLO__=true</script>\n<script>${inline}</script>`));
console.log(`built: game.js ${(js.length / 1024).toFixed(0)} KB`);

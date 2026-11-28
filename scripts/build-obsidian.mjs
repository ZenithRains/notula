import { copyFileSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(__dirname, '..');
const EXAMPLE_DIR = resolve(ROOT_DIR, 'examples/obsidian-plugin');
const OUT_DIR = resolve(ROOT_DIR, 'dist-obsidian');

const pkg = JSON.parse(readFileSync(resolve(ROOT_DIR, 'package.json'), 'utf8'));

await build({
  root: ROOT_DIR,
  logLevel: 'warn',
  build: {
    outDir: OUT_DIR,
    emptyOutDir: true,
    target: ['es2020', 'safari14'],
    minify: 'esbuild',
    sourcemap: false,
    lib: {
      entry: resolve(EXAMPLE_DIR, 'main.ts'),
      formats: ['cjs'],
      fileName: () => 'main.js',
    },
    rollupOptions: {
      external: ['obsidian'],
      output: {
        exports: 'auto',
      },
    },
  },
});

mkdirSync(OUT_DIR, { recursive: true });

const manifest = {
  id: 'notula-scores',
  name: 'Notula Music Scores',
  version: pkg.version,
  minAppVersion: '1.4.0',
  description:
    'Clean-room, KaTeX-like pure TypeScript music snippet engraving and Web Audio playback for Obsidian notes.',
  author: 'Notula Contributors',
  isDesktopOnly: false,
};

writeFileSync(
  resolve(OUT_DIR, 'manifest.json'),
  JSON.stringify(manifest, null, 2) + '\n',
  'utf8'
);
copyFileSync(resolve(EXAMPLE_DIR, 'styles.css'), resolve(OUT_DIR, 'styles.css'));

for (const fileName of ['main.js', 'manifest.json', 'styles.css']) {
  const size = statSync(resolve(OUT_DIR, fileName)).size;
  const kb = (size / 1024).toFixed(2);
  console.log('[build:obsidian] dist-obsidian/' + fileName + ': ' + size + ' B (' + kb + ' KiB)');
}

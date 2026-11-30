import { copyFileSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(__dirname, '..');
const EXAMPLE_DIR = resolve(ROOT_DIR, 'examples/obsidian-plugin');
const OUT_DIR = resolve(ROOT_DIR, 'dist-obsidian');

const pkg = JSON.parse(readFileSync(resolve(ROOT_DIR, 'package.json'), 'utf8'));
const manifest = JSON.parse(readFileSync(resolve(EXAMPLE_DIR, 'manifest.json'), 'utf8'));

const notices = readFileSync(resolve(ROOT_DIR, 'THIRD_PARTY_NOTICES.md'), 'utf8');
const smplrLicense = /^```text\n(MIT License[\s\S]*?)\n```$/m.exec(notices)?.[1];
if (!smplrLicense) throw new Error('Missing smplr MIT license in THIRD_PARTY_NOTICES.md');

await build({
  root: ROOT_DIR,
  publicDir: false,
  configFile: false,
  logLevel: 'warn',
  esbuild: { pure: ['console.log', 'console.warn'] },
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
      external: id => id === 'obsidian' || id.startsWith('@codemirror/'),
      output: {
        exports: 'auto',
        inlineDynamicImports: true,
        banner: `/*! smplr\n${smplrLicense}\n*/`,
      },
    },
  },
});

mkdirSync(OUT_DIR, { recursive: true });

writeFileSync(
  resolve(OUT_DIR, 'manifest.json'),
  JSON.stringify({ ...manifest, version: pkg.version }, null, 2) + '\n',
  'utf8'
);
copyFileSync(resolve(EXAMPLE_DIR, 'styles.css'), resolve(OUT_DIR, 'styles.css'));

for (const fileName of ['main.js', 'manifest.json', 'styles.css']) {
  const size = statSync(resolve(OUT_DIR, fileName)).size;
  const kb = (size / 1024).toFixed(2);
  console.log('[build:obsidian] dist-obsidian/' + fileName + ': ' + size + ' B (' + kb + ' KiB)');
}

import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(__dirname, '..');
const OUT_DIR = resolve(ROOT_DIR, 'dist-obsidian');

const VIRTUAL_ID = 'virtual:notula-obsidian-entry';
const VIRTUAL_RESOLVED_ID = `\0${VIRTUAL_ID}`;
const OBSIDIAN_ENTRY_PATH = resolve(ROOT_DIR, 'src/integrations/obsidian.ts').replaceAll('\\', '/');

const pkg = JSON.parse(readFileSync(resolve(ROOT_DIR, 'package.json'), 'utf8'));

await build({
  root: ROOT_DIR,
  logLevel: 'warn',
  plugins: [
    {
      name: 'notula-obsidian-virtual-entry',
      resolveId(id) {
        if (id === VIRTUAL_ID || id.endsWith(`/${VIRTUAL_ID}`)) {
          return VIRTUAL_RESOLVED_ID;
        }
        return null;
      },
      load(id) {
        if (id === VIRTUAL_RESOLVED_ID) {
          return [
            `import { MarkdownRenderChild, Plugin } from 'obsidian';`,
            `import { createNotulaObsidianPluginClass } from ${JSON.stringify(OBSIDIAN_ENTRY_PATH)};`,
            `export default createNotulaObsidianPluginClass(Plugin, { MarkdownRenderChild });`,
          ].join('\n');
        }
        return null;
      },
    },
  ],
  build: {
    outDir: OUT_DIR,
    emptyOutDir: true,
    target: 'es2020',
    minify: 'esbuild',
    sourcemap: false,
    lib: {
      entry: VIRTUAL_ID,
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
  `${JSON.stringify(manifest, null, 2)}\n`,
  'utf8'
);

const stylesCss = `/* Notula Music Scores — Obsidian Community Plugin Styles */

.notula-obsidian-block {
  position: relative;
  margin: 0.75rem 0;
  padding: 0.5rem 0.75rem;
  border-radius: 6px;
  background-color: var(--background-primary-alt, transparent);
  border: 1px solid var(--background-modifier-border, rgba(128, 128, 128, 0.2));
  color: var(--text-normal, currentColor);
  overflow-x: auto;
}

.notula-obsidian-toolbar {
  display: flex;
  justify-content: flex-end;
  align-items: center;
  gap: 0.35rem;
  margin-bottom: 0.35rem;
}

.notula-obsidian-play-btn {
  appearance: none;
  cursor: pointer;
  font-size: 0.78rem;
  line-height: 1.2;
  padding: 0.2rem 0.55rem;
  border-radius: 4px;
  border: 1px solid var(--background-modifier-border, rgba(128, 128, 128, 0.35));
  background-color: var(--background-secondary, rgba(128, 128, 128, 0.1));
  color: var(--text-normal, currentColor);
  transition: background-color 120ms ease, border-color 120ms ease;
}

.notula-obsidian-play-btn:hover {
  background-color: var(--background-modifier-hover, rgba(128, 128, 128, 0.2));
}

.notula-obsidian-play-btn.is-playing {
  border-color: var(--interactive-accent, #2563eb);
  color: var(--interactive-accent, #2563eb);
}

.notula-obsidian-stage {
  width: 100%;
}

.notula-block svg {
  display: block;
  max-width: 100%;
  height: auto;
}

.notula-inline svg {
  display: inline-block;
  vertical-align: -0.25em;
}

.notula-score .notula-playing.notula-notehead,
.notula-score .notula-playing.notula-flag,
.notula-score .notula-playing.notula-dot,
.notula-score .notula-playing.notula-accidental,
.notula-score .notula-playing.notula-stem,
.notula-score .notula-playing.notula-ledgerLine {
  fill: var(--interactive-accent, var(--accent, #2563eb)) !important;
}

.notula-score .notula-playing.notula-graceSlash {
  stroke: var(--interactive-accent, var(--accent, #2563eb)) !important;
}
`;

writeFileSync(resolve(OUT_DIR, 'styles.css'), stylesCss, 'utf8');

for (const fileName of ['main.js', 'manifest.json', 'styles.css']) {
  const size = statSync(resolve(OUT_DIR, fileName)).size;
  const kb = (size / 1024).toFixed(2);
  console.log(`[build:obsidian] dist-obsidian/${fileName}: ${size} B (${kb} KiB)`);
}

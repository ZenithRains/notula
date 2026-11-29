import { copyFileSync, mkdirSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, resolve } from 'node:path';
import { searchForWorkspaceRoot } from 'vite';
import { defineConfig } from 'vitest/config';

export default defineConfig(({ mode }) => ({
  plugins: [{
    name: 'site-static-files',
    apply: 'build',
    closeBundle() {
      mkdirSync(resolve('dist'), { recursive: true });
      for (const filename of ['LICENSE', 'THIRD_PARTY_NOTICES.md', 'llms.txt']) {
        copyFileSync(resolve(filename), resolve('dist', filename));
      }
    },
  }],
  server: {
    port: 5173,
    // Vitest imports compiled documentation fixtures from the system temp directory.
    fs: mode === 'test' ? { allow: [searchForWorkspaceRoot(process.cwd()), realpathSync(tmpdir())] } : undefined,
  },
  build: {
    target: 'safari14',
    rollupOptions: {
      input: { index: resolve('index.html') },
    },
    assetsInlineLimit: filePath => {
      const name = basename(filePath);
      return name === 'favicon.svg' || name === 'logo-light.svg' || name === 'logo-dark.svg' ? false : undefined;
    },
  },
  test: {
    include: ['tests/**/*.test.ts'],
  },
}));

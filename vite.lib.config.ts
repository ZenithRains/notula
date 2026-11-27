import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, transformWithEsbuild } from 'vite';

const __dirname = dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  plugins: [
    {
      name: 'notula-es-minify',
      enforce: 'post',
      async renderChunk(code, chunk) {
        const out = await transformWithEsbuild(code, chunk.fileName, {
          minify: true,
          format: 'esm',
          target: ['es2020', 'edge88', 'firefox78', 'chrome87', 'safari14'],
          sourcemap: true,
        });
        return { code: out.code, map: out.map };
      },
    },
  ],
  build: {
    outDir: 'dist-lib',
    emptyOutDir: false,
    target: 'esnext',
    lib: {
      entry: {
        index: resolve(__dirname, 'src/index.ts'),
        audio: resolve(__dirname, 'src/audio/index.ts'),
        integrations: resolve(__dirname, 'src/integrations/index.ts'),
      },
      formats: ['es'],
      fileName: (_format, entryName) => `${entryName}.js`,
    },
    sourcemap: true,
    minify: false,
  },
});

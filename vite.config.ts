import { defineConfig } from 'vitest/config';

export default defineConfig({
  server: {
    port: 5173,
  },
  build: { target: 'safari14' },
  test: {
    include: ['tests/**/*.test.ts'],
  },
});

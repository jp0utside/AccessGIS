import { defineConfig } from 'vitest/config';

export default defineConfig({
  appType: 'spa',
  build: { target: 'es2022', chunkSizeWarningLimit: 4000 },
  test: {
    environment: 'jsdom',
    include: ['tests/unit/**/*.test.ts', 'tests/benchmark/**/*.test.ts'],
  },
});

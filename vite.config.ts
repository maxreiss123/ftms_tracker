import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Relative paths so the same build works inside the native apps and on a
  // sub-path such as https://<user>.github.io/ftms_tracker/.
  base: './',
  build: {
    outDir: 'dist',
    target: 'es2020',
  },
  test: {
    include: ['tests/**/*.test.ts'],
  },
});

import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Relative asset URLs so the build works under the GitHub Pages subpath
  // (/starmines-3d/) as well as at a domain root.
  base: './',
  server: {
    host: true,
    port: 5173,
    strictPort: true,
  },
  preview: {
    host: true,
    port: 4173,
    strictPort: true,
  },
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
  },
});

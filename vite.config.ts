import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Relative asset URLs so the build works under the GitHub Pages subpath
  // (/starmines-3d/) as well as at a domain root.
  base: './',
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
  },
});

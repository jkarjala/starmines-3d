import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Relative asset URLs so the build works under a GitLab Pages subpath
  // (https://<group>.gitlab.io/<project>/) as well as at a domain root.
  base: './',
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
  },
});

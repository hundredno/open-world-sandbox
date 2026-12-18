import { defineConfig } from 'vitest/config';

export default defineConfig({
  define: { __COMMIT__: '"test"', __OFFLINE__: 'false', __BUILD_TIME__: '"test"' },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
});

import { defineConfig, type Plugin } from 'vite';
import { sharedDefine } from './vite.shared.ts';

/** The web build fetches map chunks over HTTP, so the offline bundle is an empty stub. */
function offlineMapsStub(): Plugin {
  const id = 'virtual:offline-maps';
  return {
    name: 'offline-maps-stub',
    resolveId: (s) => (s === id ? '\0' + id : null),
    load: (s) => (s === '\0' + id ? 'export default {};' : null),
  };
}

export default defineConfig({
  plugins: [offlineMapsStub()],
  base: './',
  define: sharedDefine(false),
  build: {
    target: 'es2022',
    sourcemap: false,
    // The 3D world is a lazily-imported chunk; keep the boot chunk tiny.
    chunkSizeWarningLimit: 700,
  },
  server: { host: true },
});

import { defineConfig, type Plugin } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { gzipSync } from 'node:zlib';
import { readdirSync, readFileSync, statSync, existsSync, copyFileSync, mkdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { sharedDefine } from './vite.shared.ts';

/**
 * Offline build: every baked map file under public/maps is gzipped + base64'd into a
 * virtual module so the whole game (all cities) works from one .html file.
 */
function offlineMaps(): Plugin {
  const id = 'virtual:offline-maps';
  const resolved = '\0' + id;
  return {
    name: 'offline-maps',
    resolveId(source) {
      return source === id ? resolved : null;
    },
    load(loadId) {
      if (loadId !== resolved) return null;
      const root = 'public/maps';
      const files: Record<string, string> = {};
      const walk = (dir: string) => {
        if (!existsSync(dir)) return;
        for (const name of readdirSync(dir)) {
          const p = join(dir, name);
          if (statSync(p).isDirectory()) walk(p);
          else files[relative(root, p).split('\\').join('/')] = gzipSync(readFileSync(p), { level: 9 }).toString('base64');
        }
      };
      walk(root);
      return `export default ${JSON.stringify(files)};`;
    },
  };
}

/** The single-file build lands next to the web build as dist/open-world-sandbox.html. */
function moveToDist(): Plugin {
  return {
    name: 'move-to-dist',
    closeBundle() {
      mkdirSync('dist', { recursive: true });
      copyFileSync('.cache/single/index.html', 'dist/open-world-sandbox.html');
    },
  };
}

export default defineConfig({
  base: './',
  define: sharedDefine(true),
  publicDir: false,
  plugins: [offlineMaps(), viteSingleFile({ removeViteModuleLoader: true }), moveToDist()],
  build: {
    target: 'es2022',
    outDir: '.cache/single',
    emptyOutDir: true,
    chunkSizeWarningLimit: 100000,
    rollupOptions: {
      input: 'index.html',
      output: { entryFileNames: 'offline.js' },
    },
  },
});

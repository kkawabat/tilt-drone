import { resolve } from 'path';
import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  // The signaling URL is public (it ends up in the bundle either way), but it
  // is a build input rather than source so local dev can point at a local server.
  const env = loadEnv(mode, process.cwd(), '');
  const signalingServerUrl = env.SIGNALING_SERVER_URL || '';

  return {
    // Served from a sub-path (games.kankawabata.com/tilt-drone/), so keep every
    // asset URL relative.
    base: './',
    define: {
      __SIGNALING_SERVER_URL__: JSON.stringify(signalingServerUrl),
    },
    resolve: {
      // GameWork is consumed from source via the git submodule. It has no
      // runtime dependencies and no published package yet.
      alias: { gamework: resolve(__dirname, 'vendor/gamework/src/index.ts') },
    },
    build: {
      outDir: 'dist',
      emptyOutDir: true,
      target: 'es2020',
      // three.js is most of the display bundle; one chunk is fine for a toy.
      chunkSizeWarningLimit: 700,
      rollupOptions: {
        input: {
          index: 'index.html',
          pilot: 'pilot.html',
        },
      },
    },
    server: { port: 3000 },
  };
});

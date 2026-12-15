import { defineConfig } from 'vite';
import { resolve } from 'node:path';

export default defineConfig({
  base: './',
  // 5199 by default; PORT overrides it when that one is taken.
  server: { port: Number(process.env.PORT) || 5199, strictPort: true },
  build: {
    target: ['safari17', 'chrome103'],
    outDir: 'dist',
    emptyOutDir: true,
    chunkSizeWarningLimit: 1500,
    // index.html: the standalone page and the old iframe panel. panel.js: the module Home
    // Assistant loads as a frontend resource for the <house3d-panel>/<house3d-card> element.
    rollupOptions: {
      input: {
        index: resolve(__dirname, 'index.html'),
        panel: resolve(__dirname, 'src/panel-entry.js'),
      },
      output: {
        entryFileNames: (chunk) => (chunk.name === 'panel' ? 'panel.js' : 'assets/[name]-[hash].js'),
        chunkFileNames: 'assets/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash][extname]',
      },
    },
  },
});

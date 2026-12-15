// House 3D as a HACS frontend plugin: ONE JavaScript file, no chunks, no side-car CSS.
//
// HACS downloads the assets of a GitHub release into /config/www/community/<repo>/ and registers
// the file named by hacs.json#filename as a frontend module. There is no build step on the Home
// Assistant host, so the module must not ask for anything else at runtime:
//
//   - `import('./main.js')` and the editor/scan modules are inlined into the single output file
//     (`inlineDynamicImports`), instead of becoming hashed chunk files;
//   - every stylesheet is imported with `?inline` (style.css in panel-entry.js, editor.css and
//     scan.css in their modules), so there is no CSS asset to fetch either;
//   - the demo plan is a JSON import in config.js, so the first launch does not fetch
//     plans/demo.json — that file is not part of a HACS install.
//
// One consequence to keep in mind: `inlineDynamicImports` also makes the formerly lazy modules
// (main.js, editor.js, scan.js) execute when the bundle loads. panel-entry.js therefore sets
// window.__HOUSE3D_EMBEDDED__ so main.js does not boot itself, and calls start(<the card's #app>)
// from its mount path. Do not move that boot back to main.js's top level.
//
// The normal builds (vite.config.js / vite.demo.config.js) are unchanged and still emit chunks for
// /local/house3d/. This config only writes ../dist-hacs/house3d.js.
import { defineConfig } from 'vite';
import { resolve } from 'node:path';

export default defineConfig({
  // Do not copy web/public/ (plans/, favicon) next to the bundle: a HACS install is the JS file
  // only, and a stray plans/demo.json would hide whether the demo really is bundled.
  publicDir: false,
  build: {
    target: ['safari17', 'chrome103'],
    outDir: resolve(__dirname, '../dist-hacs'),
    emptyOutDir: true,
    // No entry HTML and all CSS is inlined: nothing but the one module should be written.
    cssCodeSplit: false,
    lib: {
      entry: resolve(__dirname, 'src/panel-entry.js'),
      formats: ['es'],
      fileName: () => 'house3d.js',
    },
    rollupOptions: {
      output: {
        inlineDynamicImports: true,
        entryFileNames: 'house3d.js',
      },
    },
  },
});

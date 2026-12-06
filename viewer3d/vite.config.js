import { defineConfig } from 'vite';
import { cpSync, mkdirSync } from 'fs';

// Library build: one ES module (three.js and the tiles renderer included) plus the Draco and Basis decoders
// it loads on demand. `npm run build` writes to dist/ and copies into the Angular app's assets.
const APP_ASSETS = '../frontend/src/assets/viewer3d';

export default defineConfig({
  build: {
    lib: { entry: 'src/dd-model-viewer.js', formats: ['es'], fileName: () => 'dd-model-viewer.js' },
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
    target: 'es2020',
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
  plugins: [{
    name: 'copy-decoders-and-publish',
    closeBundle() {
      for (const lib of ['draco', 'basis']) {
        mkdirSync(`dist/decoders/${lib}`, { recursive: true });
        cpSync(`node_modules/three/examples/jsm/libs/${lib}`, `dist/decoders/${lib}`, { recursive: true });
      }
      cpSync('dist', APP_ASSETS, { recursive: true });
    },
  }],
});

import { resolve } from 'node:path';
import { defineConfig } from 'vite';

// The viewer serves one response. Library mode also embeds the local fonts.
export default defineConfig({
  build: {
    outDir: '.workspace',
    lib: {
      entry: resolve(import.meta.dirname, 'main.ts'),
      formats: ['es'],
      fileName: 'workspace',
      cssFileName: 'workspace',
    },
  },
});

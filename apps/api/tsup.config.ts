import { defineConfig } from 'tsup';

export default defineConfig({
  // The parse worker is its own entry: in-worker.ts starts it from dist/parse-worker.js.
  entry: {
    index: 'src/index.ts',
    'parse-worker': 'src/ingest/parsers/parse-worker.ts',
  },
  format: ['esm'],
  target: 'node22',
  platform: 'node',
  sourcemap: true,
  clean: true,
  // The shared workspace package ships TypeScript source, so bundle it in.
  noExternal: ['@virallens/shared'],
});

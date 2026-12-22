import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

/** Leaves a .br and a .gz beside each text file, for the server to send instead. */
function precompress() {
  let out = '';
  return {
    name: 'mingle-precompress',
    apply: 'build' as const,
    configResolved: (c: { root: string; build: { outDir: string } }) => {
      out = path.resolve(c.root, c.build.outDir);
    },
    closeBundle() {
      for (const f of fs.readdirSync(out, { recursive: true, encoding: 'utf8' })) {
        const file = path.join(out, f);
        if (!/\.(js|mjs|css|svg|json)$/.test(f) || fs.statSync(file).size < 1024) continue;
        const raw = fs.readFileSync(file);
        fs.writeFileSync(`${file}.br`, zlib.brotliCompressSync(raw, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 10 } }));
        fs.writeFileSync(`${file}.gz`, zlib.gzipSync(raw, { level: 9 }));
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), precompress()],
  server: {
    port: 5173,
    proxy: { '/api': 'http://localhost:3000' },
  },
  build: { outDir: 'dist', sourcemap: true },
  test: { environment: 'jsdom' },
} as never);

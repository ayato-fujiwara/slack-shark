import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const pkg = JSON.parse(
  readFileSync(new URL('./package.json', import.meta.url), 'utf-8'),
) as { version: string };

function offlineEditor(): Plugin {
  return {
    name: 'offline-editor',
    apply: 'build',
    enforce: 'post',
    generateBundle: {
      order: 'post',
      handler(_, bundle) {
        const worker = readFileSync(new URL('./src/service-worker.js', import.meta.url), 'utf-8');
        const shell = [
          'manifest.webmanifest', 'icon-192.png', 'icon-512.png',
          'samples/shark-photo.jpg', 'samples/shark-photo-thumb.jpg',
          'samples/shark-vector.ai', 'samples/shark-vector-thumb.png',
        ];
        const optional = ['models/yunet_n_320_320.onnx'];
        const revision = createHash('sha256').update(worker);
        for (const file of [...shell, ...optional]) {
          revision.update(readFileSync(new URL(`./public/${file}`, import.meta.url)));
        }
        // Core editing, both samples, GIF encoding and project files work on
        // the first offline launch. Large AI/HEIC chunks are cached on demand.
        for (const file of Object.keys(bundle).sort()) {
          const lazy = /^assets\/(heic-to-|ort[.-]|aiInference-|aiCutout\.|detectFaces-|mochiy-pop-one-|m-plus-rounded-1c-)/.test(file);
          (lazy ? optional : shell).push(file);
          const output = bundle[file];
          revision.update(file).update(output.type === 'asset' ? output.source : output.code);
        }
        const manifest = JSON.stringify({ shell, optional, revision: revision.digest('hex') });
        this.emitFile({ type: 'asset', fileName: 'sw.js', source: `const build = ${manifest};\n${worker}` });
      },
    },
  };
}

export default defineConfig({
  base: process.env.VITE_BASE_PATH || '/',
  worker: { format: 'es' },
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
  plugins: [react(), tailwindcss(), offlineEditor()],
});

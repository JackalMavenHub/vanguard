import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

// `npm run build`     → normal multi-asset build, for Vercel/Netlify
// `npm run build:one` → everything inlined into one HTML file, for the artifact
//                       (an Artifact has a strict CSP that blocks every external
//                       host, so nothing may load from a URL at runtime)
const singleFile = process.env.SINGLE_FILE === '1';

export default defineConfig({
  plugins: [react(), tailwindcss(), ...(singleFile ? [viteSingleFile()] : [])],
  // The dashboard imports the real parsers from ../ingest and the real
  // cancellation data from ../data, so the dev server needs to serve above root.
  server: { fs: { allow: ['..', '../..'] } },
  build: {
    target: 'es2020',
    cssCodeSplit: !singleFile,
    assetsInlineLimit: singleFile ? 100_000_000 : 4096,
  },
});

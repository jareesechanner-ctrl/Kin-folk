import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  // GitHub Pages serves the game from /Kin-folk/; the deploy workflow sets PAGES_BASE
  base: process.env.PAGES_BASE || '/',
  plugins: [react(), tailwindcss()],
  // The pixel-art tile set (engine/tileAssets.js) is ~2 MB of embedded images, split into its own chunk and
  // fetched after the page opens; it is the only chunk allowed past the usual 500 kB warning.
  build: { chunkSizeWarningLimit: 2200 },
  server: {
    port: 3000,
    host: '0.0.0.0',
  },
});

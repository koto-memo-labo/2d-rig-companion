import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { vtsIphoneBridgePlugin } from '../scripts/vtsIphoneBridgePlugin.mjs';
import { petBridgePlugin } from '../server/petBridgePlugin';

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss(), vtsIphoneBridgePlugin(), petBridgePlugin()],
  optimizeDeps: {
    exclude: ['chibi-runtime'],
  },
  worker: {
    format: 'es',
  },
  server: {
    port: 5173,
    host: true,
  },
});

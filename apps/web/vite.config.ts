import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { createLogger, defineConfig } from 'vite';

// Closing a tab resets its proxied collaboration socket. That is normal, so the dev proxy does not log a stack trace.
const logger = createLogger();
const logError = logger.error;
logger.error = (message, options) => {
  if (/ws proxy (socket )?error/.test(message) && /ECONNRESET|EPIPE/.test(message)) return;
  logError(message, options);
};

const api = process.env.API_URL ?? 'http://localhost:3000';
const collab = process.env.COLLAB_URL ?? 'ws://localhost:3001';

export default defineConfig({
  customLogger: logger,
  plugins: [react(), tailwindcss()],
  server: {
    port: Number(process.env.WEB_PORT ?? 5173),
    strictPort: true,
    proxy: {
      '/api': { target: api, changeOrigin: false },
      '/collab': { target: collab, ws: true, changeOrigin: true },
    },
  },
  preview: {
    port: Number(process.env.WEB_PORT ?? 4173),
    proxy: {
      '/api': { target: api, changeOrigin: false },
      '/collab': { target: collab, ws: true, changeOrigin: true },
    },
  },
  build: {
    sourcemap: true,
    chunkSizeWarningLimit: 1500,
  },
});

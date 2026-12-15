import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const apiTarget = process.env.VITE_API_TARGET || 'http://localhost:8080';

const proxyWithHtmlBypass = {
  target: apiTarget,
  bypass(req) {
    if (req.headers.accept && req.headers.accept.includes('text/html')) {
      return '/index.html';
    }
    return undefined;
  },
};

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/auth': proxyWithHtmlBypass,
      '/events': proxyWithHtmlBypass,
      '/shows': proxyWithHtmlBypass,
      '/holds': proxyWithHtmlBypass,
      '/bookings': proxyWithHtmlBypass,
      '/admin': proxyWithHtmlBypass,
      '/health': proxyWithHtmlBypass,
    },
  },
});

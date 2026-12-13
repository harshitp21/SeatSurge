import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const apiTarget = process.env.VITE_API_TARGET || 'http://localhost:8080';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/auth': apiTarget,
      '/events': apiTarget,
      '/shows': apiTarget,
      '/holds': apiTarget,
      '/bookings': apiTarget,
      '/admin': apiTarget,
      '/health': apiTarget,
    },
  },
});


import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  root: __dirname,
  plugins: [react()],
  server: {
    port: 5173,
    proxy: { '/api': 'http://localhost:8787' },
    // Allow temporary Cloudflare quick-tunnel links (`cloudflared tunnel --url`).
    allowedHosts: ['.trycloudflare.com'],
  },
});

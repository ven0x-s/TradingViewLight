import { defineConfig } from 'vite';

const backend = process.env.LWTV_BACKEND ?? 'http://127.0.0.1:8000';

export default defineConfig({
  server: {
    port: 5173,
    open: true,
    proxy: {
      '/api': backend,
      '/ws': { target: backend.replace('http', 'ws'), ws: true },
    },
  },
});

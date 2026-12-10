import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: { '/api': 'http://localhost:3000' },
  },
  build: {
    rollupOptions: {
      // Duas telas: almoxarifado (/) e app do comboio (/celular/)
      input: { principal: resolve(import.meta.dirname, 'index.html'), celular: resolve(import.meta.dirname, 'celular/index.html') },
    },
  },
});

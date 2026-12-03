import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5174,
    // When the Express backend is ready, API calls to /api will be forwarded to it.
    proxy: {
      '/api': 'http://localhost:5000',
    },
  },
});

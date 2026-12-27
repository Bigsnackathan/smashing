import { defineConfig } from 'vite';
import basicSsl from '@vitejs/plugin-basic-ssl';

// Relative base lets the same build run at a domain root or under /smashing/ on GitHub Pages.
export default defineConfig({
  base: './',
  resolve: { alias: { 'physx-1': new URL('./physx-1/index.ts', import.meta.url).pathname } },
  plugins: process.env.HTTPS ? [basicSsl()] : [],
  build: { target: 'es2022', chunkSizeWarningLimit: 4000 },
  test: { include: ['tests/unit/**/*.test.ts'] },
} as any);

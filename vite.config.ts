import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// 纯静态站点：相对 base，产物可直接放到任意静态目录或 nginx 容器。
export default defineConfig({
  base: './',
  plugins: [react()],
  build: {
    target: 'esnext',
    outDir: 'dist',
    sourcemap: false,
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
  },
  preview: {
    host: '127.0.0.1',
    port: 8765,
  },
});

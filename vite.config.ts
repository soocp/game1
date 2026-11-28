import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  server: {
    port: 5274,
    host: '127.0.0.1',
    // 打包/回归会大量写 .stage*、release*、dist、_verify：
    // 不忽略的话 Vite 会把这些当成源码改动，测试跑到一半整页 reload（__ECHO__ 消失）
    watch: {
      ignored: [
        '**/.stage*/**',
        '**/release*/**',
        '**/dist/**',
        '**/dist-app*/**',
        '**/.asar-out/**',
        '**/_verify/**',
      ],
    },
  },
  build: {
    target: 'es2022',
    outDir: 'dist',
    assetsInlineLimit: 0,
    rollupOptions: { input: { main: 'index.html', editor: 'editor.html' } },
  },
});

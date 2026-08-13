import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  // PWA 部署在 /test/ 子路径下（桌面端 server.js 与 relay nginx 均以此提供静态文件），
  // base 必须为 /test/ 才能使构建产物中的资源引用为 /test/assets/...
  base: '/test/',
  server: {
    port: 5174,
    host: '0.0.0.0',
  },
  build: {
    outDir: 'dist',
  },
})

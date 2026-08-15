import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'path'

export default defineConfig({
  plugins: [react()],
  base: './',
  build: {
    outDir: 'dist',
    // 禁用清空输出目录：避免触发系统安全删除拦截（safe-delete）导致构建失败。
    // 改为"覆盖写"而非"删除后重建"，既满足"禁用删除操作"约束，又规避回收站 trash 中止的坑。
    emptyOutDir: false,
  },
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src'),
    },
  },
  server: {
    port: 5173,
  },
})

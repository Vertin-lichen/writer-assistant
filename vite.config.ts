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
    // 改用 3000：原 5173 落在 Windows 保留端口段 5141-5240 内，
    // Node 绑定会报 EACCES（详见《作家助手_electron_dev_端口EACCES排查_20260817.md》）。
    port: 3000,
  },
})

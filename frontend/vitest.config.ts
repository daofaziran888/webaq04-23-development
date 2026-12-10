import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  plugins: [vue()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  test: {
    // 视图组件测试在文件内用 `// @vitest-environment jsdom` 指定 jsdom；
    // 纯领域测试默认走 node 环境，速度更快。
    environment: 'node',
    globals: true,
    include: ['tests/**/*.test.ts'],
  },
})

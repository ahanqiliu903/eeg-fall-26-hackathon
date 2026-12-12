import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'

export default defineConfig({
  optimizeDeps: { include: ["react/jsx-dev-runtime", "react/jsx-runtime"] },
  envDir: fileURLToPath(new URL('../../', import.meta.url)),
})

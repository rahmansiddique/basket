import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [react()],
  server: {
    // Port 3000 belongs to the API. strictPort stops Vite picking another port.
    port: 5173,
    strictPort: true,
    proxy: {
      '/v1': 'http://localhost:3000',
    },
  },
  test: {
    environment: 'jsdom',
  },
})

import { defineConfig } from 'vite'
import preact from '@preact/preset-vite'

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [preact()],
  // K7/D25: fixed ports with strictPort. The backend allows only these origins by default
  // (HT_ALLOWED_ORIGINS: 5173 dev, 4173 preview). Without strictPort Vite silently moves to the
  // next free port, and the browser would then be blocked by CORS with no clear cause.
  server: { port: 5173, strictPort: true },
  preview: { port: 4173, strictPort: true },
  build: {
    target: 'es2022',
    outDir: 'dist',
  },
})

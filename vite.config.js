import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import process from 'node:process'

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = { ...loadEnv(mode, process.cwd(), ''), ...process.env }
  // Opcional, solo para desarrollo local: si se define API_PROXY_TARGET
  // (p. ej. https://catalogo-web-tj3k.vercel.app), las rutas /api/* se leen
  // desde ese despliegue. No afecta al build de producción.
  const apiTarget = env.API_PROXY_TARGET

  return {
    plugins: [react()],
    server: apiTarget
      ? { proxy: { '/api': { target: apiTarget, changeOrigin: true, secure: true } } }
      : undefined,
  }
})

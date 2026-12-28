import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import process from 'node:process'
import { resolve } from 'node:path'

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = { ...loadEnv(mode, process.cwd(), ''), ...process.env }
  // Opcional, solo para desarrollo local: si se define API_PROXY_TARGET
  // (p. ej. https://catalogo-web-tj3k.vercel.app), las rutas /api/* se leen
  // desde ese despliegue. No afecta al build de producción.
  const apiTarget = env.API_PROXY_TARGET

  return {
    plugins: [react()],
    // Dos páginas: la tienda (index.html) y el panel privado de analítica (admin.html, bundle propio).
    build: { rollupOptions: { input: { main: resolve(process.cwd(), 'index.html'), admin: resolve(process.cwd(), 'admin.html') } } },
    server: apiTarget
      ? { proxy: { '/api': { target: apiTarget, changeOrigin: true, secure: true } } }
      : undefined,
  }
})

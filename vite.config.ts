import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { resolve } from 'path'
import { copyFileSync, existsSync, mkdirSync } from 'fs'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    {
      name: 'copy-sql-wasm',
      writeBundle() {
        const wasmDestDir = resolve(__dirname, 'dist/sql-wasm')
        if (!existsSync(wasmDestDir)) {
          mkdirSync(wasmDestDir, { recursive: true })
        }
        // Copy both wasm files that sql.js might request
        const wasmFiles = ['sql-wasm.wasm', 'sql-wasm-browser.wasm']
        for (const file of wasmFiles) {
          const wasmSrc = resolve(__dirname, 'node_modules/sql.js/dist', file)
          const wasmDest = resolve(wasmDestDir, file)
          if (existsSync(wasmSrc)) {
            copyFileSync(wasmSrc, wasmDest)
          }
        }
      },
    },
    {
      name: 'wasm-headers',
      configureServer(server) {
        server.middlewares.use((req, res, next) => {
          if (req.url?.startsWith('/sql-wasm/')) {
            res.setHeader('Content-Type', 'application/wasm')
          }
          next()
        })
      },
      configurePreviewServer(server) {
        server.middlewares.use((req, res, next) => {
          if (req.url?.startsWith('/sql-wasm/')) {
            res.setHeader('Content-Type', 'application/wasm')
          }
          next()
        })
      },
    },
  ],
  worker: {
    format: 'es',
  },
  build: {
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
      },
    },
    commonjsOptions: {
      include: [/sql\.js/, /node_modules/],
    },
  },
  optimizeDeps: {
    include: ['sql.js'],
  },
})

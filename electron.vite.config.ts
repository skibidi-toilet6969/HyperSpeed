import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'path'

export default defineConfig({
  main: {},
  preload: {},
  renderer: {
    resolve: {
      alias: {
        '@renderer': resolve('src/renderer/src')
      }
    },
    plugins: [react()],
    build: {
      rollupOptions: {
        input: {
          index: resolve('src/renderer/index.html'),
          'monaco-editor.worker': resolve(
            'node_modules/monaco-editor/esm/vs/editor/editor.worker.js'
          )
        },
        output: {
          entryFileNames: (chunk) =>
            chunk.name === 'monaco-editor.worker'
              ? 'monaco-worker/monaco-editor.worker.js'
              : 'assets/[name]-[hash].js',
          chunkFileNames: 'assets/[name]-[hash].js',
          assetFileNames: 'assets/[name]-[hash][extname]'
        }
      }
    }
  }
})

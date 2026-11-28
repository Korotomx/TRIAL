import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    watch: {
      ignored: ['**/.scratch/**', '**/evidence/**'],
    },
    proxy: {
      '/functions': {
        target: 'https://prereq-graph-za77za4aexl.qoder.zone',
        changeOrigin: true,
        secure: true,
        headers: {
          Origin: 'https://prereq-graph-za77za4aexl.qoder.zone',
          Referer: 'https://prereq-graph-za77za4aexl.qoder.zone/',
        },
      },
    },
  },
})
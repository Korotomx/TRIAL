import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

declare const process: { env: Record<string, string | undefined> }

const hosted = 'https://prereq-graph-za77za4aexl.qoder.zone'
const localTarget = process.env.TRIAL_FUNCTIONS_URL

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    watch: {
      ignored: ['**/.scratch/**', '**/evidence/**'],
    },
    proxy: {
      '/functions': {
        target: localTarget || hosted,
        changeOrigin: true,
        secure: true,
        headers: localTarget ? {} : {
          Origin: hosted,
          Referer: `${hosted}/`,
        },
      },
    },
  },
})
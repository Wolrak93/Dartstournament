import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

// Node.js 25+ has its own localStorage, which hides the one from jsdom in the tests.
// Older versions may not know the flag and would refuse to start with it.
const webStorageFlag = '--experimental-webstorage'
const testExecArgv = process.allowedNodeEnvironmentFlags.has(webStorageFlag)
  ? ['--no-experimental-webstorage']
  : []

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    // Hostnames of Cloudflare quick tunnels (localhost and IPs are always allowed).
    allowedHosts: ['.trycloudflare.com'],
    proxy: {
      // The prefix keeps API paths apart from frontend routes such as /mobile/bracket.
      '/api': {
        target: 'http://127.0.0.1:8000',
        ws: true,
        rewrite: (path) => path.replace(/^\/api/, ''),
      },
    },
  },
  test: {
    environment: 'jsdom',
    execArgv: testExecArgv,
    setupFiles: ['./src/test-setup.ts'],
  },
})

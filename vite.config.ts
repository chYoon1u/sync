import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import path from 'node:path'

const proxy = {
  '/api/ws': { target: 'http://127.0.0.1:8080', ws: true },
  '^/(api/|oauth2/|login/oauth2/|logout(?:[?]|$))': 'http://127.0.0.1:8080',
}

// Derive a closed set of URLs from this build, including icons copied directly from public/.
function offlineShell(): Plugin {
  return {
    name: 'sync-offline-shell',
    apply: 'build',
    enforce: 'post',
    generateBundle(_, bundle) {
      const worker = readFileSync(path.resolve(__dirname, 'scripts/shell-worker.js'), 'utf8')
      const index = bundle['index.html']
      const hash = createHash('sha256').update(worker).update(
        index?.type === 'asset' ? index.source : readFileSync(path.resolve(__dirname, 'index.html')),
      )
      const assets = Object.keys(bundle).filter((name) =>
        /^assets\/[\w.-]+\.(?:js|css|svg|png|webp|woff2?)$/.test(name)).sort()
      for (const name of assets) {
        const file = bundle[name]
        hash.update(name).update(file.type === 'chunk' ? file.code : file.source)
      }
      const publicDir = path.resolve(__dirname, 'public')
      for (const icon of readdirSync(publicDir).filter((name) => /^[\w-]+\.svg$/.test(name)).sort()) {
        assets.push(icon)
        hash.update(icon).update(readFileSync(path.join(publicDir, icon)))
      }
      const manifest = { revision: hash.digest('hex'), assets }
      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: `const shell = ${JSON.stringify(manifest)}\n${worker}`,
      })
    },
  }
}

export default defineConfig({
  plugins: [react(), tailwindcss(), offlineShell()],
  base: './',
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    fs: {
      deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/server/.local/**', '**/server/build/**'],
    },
    watch: { ignored: ['**/server/**'] },
    proxy,
  },
  preview: { host: '127.0.0.1', port: 4173, strictPort: true, proxy },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  build: {
    outDir: 'dist',
  },
})

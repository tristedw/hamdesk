import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import fs from 'node:fs'
// The mic page is opened through a tunnel where every new connection takes seconds, so it is one file.
const oneFile: Plugin = {
  name: 'one-file', enforce: 'post',
  generateBundle(_, out) {
    const page = Object.values(out).find(f => f.fileName.endsWith('.html'))
    if (page?.type !== 'asset') return
    let html = String(page.source)
    for (const f of Object.values(out)) {
      if (f === page) continue
      const src = f.type === 'chunk' ? f.code.replace(/<\/script/g, '<\\/script') : String(f.source)
      const tag = f.type === 'chunk' ? /<script[^>]*src="[^"]*"[^>]*><\/script>/ : /<link rel="stylesheet"[^>]*>/
      if (!tag.test(html)) this.error(`no place for ${f.fileName}`)
      html = html.replace(tag, () => f.type === 'chunk' ? `<script type="module">${src}</script>` : `<style>${src}</style>`)
      delete out[f.fileName]
    }
    page.source = html.replace('href="/icon.svg"', () => `href="data:image/svg+xml;base64,${fs.readFileSync('src/ui/public/icon.svg').toString('base64')}"`)
  },
}
export default defineConfig({ root: 'src/ui', publicDir: false, plugins: [react(), oneFile], build: { rolldownOptions: { input: 'src/ui/mic.html' }, outDir: '../../dist/ui', emptyOutDir: false, assetsInlineLimit: 1e6, modulePreload: false } })

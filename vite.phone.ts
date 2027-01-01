import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
// The phone page. It lands in relay/site with fixed names, because the relay is put online from the source as it is.
export default defineConfig({ root: 'src/phone', plugins: [react()], build: { rolldownOptions: { input: 'src/phone/phone.html', output: { entryFileNames: 'phone/app.js', chunkFileNames: 'phone/[name].js', assetFileNames: 'phone/[name][extname]' } }, outDir: '../../relay/site', emptyOutDir: true, assetsInlineLimit: 0, modulePreload: false } })

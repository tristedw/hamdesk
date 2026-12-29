import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
export default defineConfig({ root: 'src/ui', plugins: [react()], worker: { format: 'es' }, build: { rolldownOptions: { input: ['src/ui/index.html', 'src/ui/mic.html'] }, outDir: '../../dist/ui', emptyOutDir: true, chunkSizeWarningLimit: 3000 } })

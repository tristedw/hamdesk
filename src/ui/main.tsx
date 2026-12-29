import '@fontsource/poppins/latin-400.css'
import '@fontsource/poppins/latin-500.css'
import '@fontsource/poppins/latin-600.css'
import './app.css'
import { createRoot } from 'react-dom/client'
import { App } from './App.tsx'
import { start } from './store.ts'
import { follow } from './logic.ts'
import { noiseStart } from './noise.ts'
import { micStart } from './micplay.ts'
start(); follow(); noiseStart(); micStart()
createRoot(document.getElementById('root')!).render(<App />)

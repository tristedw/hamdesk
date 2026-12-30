import '@fontsource/poppins/latin-400.css'
import '@fontsource/poppins/latin-500.css'
import '@fontsource/poppins/latin-600.css'
import './app.css'
import { createRoot } from 'react-dom/client'
import { App } from './App.tsx'
import { start } from './store.ts'
import { follow, present } from './logic.ts'
import { noiseStart } from './noise.ts'
import { micStart } from './micplay.ts'
import { farStart } from './far.ts'
import { padStart } from './paddle.ts'
start(); follow(); present(); noiseStart(); micStart(); farStart(); padStart()
createRoot(document.getElementById('root')!).render(<App />)

import { createRoot } from 'react-dom/client'
import '@fontsource-variable/archivo/standard.css'
import './style.css'
import { App } from './App'
createRoot(document.getElementById('root')!).render(<App />)
// Lets the automated checks call the engine directly. Not present in the shipped build.
if (import.meta.env.MODE === 'test') void Promise.all([import('./engine/client'), import('./convert'), import('./store'), import('./sign')]).then(([a, b, c, d]) => { (window as any).quireTest = { engine: a.engine, convert: b, store: c, sign: d } })

import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import App from './App'
import './index.css'

// GitHub Pages serves 404.html for unknown paths; it bounces here with ?p=<path>.
const p = new URLSearchParams(window.location.search).get('p')
if (p) {
  window.history.replaceState(null, '', p)
}

// GitHub Pages serves the site under /NexMCPanel/, Vercel/custom domains at root.
const basename = window.location.pathname.startsWith('/NexMCPanel') ? '/NexMCPanel' : '/'

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <BrowserRouter basename={basename}>
      <App />
    </BrowserRouter>
  </React.StrictMode>,
)

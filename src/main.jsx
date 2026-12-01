import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import ErrorBoundary from './components/ErrorBoundary.jsx'
import { installChunkRecovery } from './utils/chunkRecovery.js'

// A session left open across a deploy can request chunks that no longer
// exist; recover with one guarded reload instead of an error wall.
installChunkRecovery();

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ErrorBoundary onReset={() => { window.location.href = '/'; }}>
      <App />
    </ErrorBoundary>
  </StrictMode>,
)

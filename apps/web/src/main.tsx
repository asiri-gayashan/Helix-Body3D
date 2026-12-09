// Must stay the first import: it starts the 3D downloads before anything else runs.
import './start-downloads';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { demoFallbackAllowed } from './content';
import './styles.css';

// Tests read the mode from the page: production builds show an error, CI builds may fall back.
document.documentElement.dataset['demoFallback'] = String(demoFallbackAllowed);

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

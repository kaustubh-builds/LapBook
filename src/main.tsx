import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

/**
 * Bundle all 5 handwriting fonts locally via `@fontsource/*` (latin subset only
 * for minimal bundle size). Zero internet connection or Google Fonts CDN is
 * ever needed at runtime.
 */
import '@fontsource/caveat/latin-400.css';
import '@fontsource/caveat/latin-600.css';
import '@fontsource/caveat/latin-700.css';

import '@fontsource/kalam/latin-300.css';
import '@fontsource/kalam/latin-400.css';
import '@fontsource/kalam/latin-700.css';

import '@fontsource/patrick-hand/latin-400.css';
import '@fontsource/shadows-into-light/latin-400.css';

import '@fontsource/dancing-script/latin-400.css';
import '@fontsource/dancing-script/latin-600.css';
import '@fontsource/dancing-script/latin-700.css';

import App from './App';
import { applyConfigCssVariables } from './config/appConfig';
import './styles/index.css';

applyConfigCssVariables(document.documentElement);

const rootEl = document.getElementById('root');
if (!rootEl) {
  throw new Error('Root element #root not found in index.html');
}

createRoot(rootEl).render(
  <StrictMode>
    <App />
  </StrictMode>
);

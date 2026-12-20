import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App';
import { ConfirmHost } from './components/ConfirmDialog';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
    <ConfirmHost />
  </StrictMode>,
);

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  const scope = import.meta.env.BASE_URL;
  void navigator.serviceWorker.register(`${scope}sw.js`, { scope }).catch(error => {
    // Editing remains available online when the browser blocks offline storage.
    console.warn('オフライン起動を有効にできませんでした。', error);
  });
}

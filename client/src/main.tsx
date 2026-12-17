import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/global.css';
import './styles/menu.css';
import './styles/hud.css';
import './styles/mobile.css';
import App from './App';

if ('serviceWorker' in navigator) {
  navigator.serviceWorker
    .getRegistrations()
    .then((registrations) => {
      for (const registration of registrations) {
        registration.unregister();
      }
    })
    .catch(() => {});
}

if ('caches' in window) {
  caches
    .keys()
    .then((cacheNames) => {
      for (const cacheName of cacheNames) {
        caches.delete(cacheName);
      }
    })
    .catch(() => {});
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { isNativeApp } from './utils/platform.ts';
import './index.css';

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  );
}

// Register PWA Service Worker safely after mount & load (skipped inside native Capacitor apps & auth bridge)
if (
  import.meta.env.PROD &&
  !isNativeApp() &&
  typeof window !== 'undefined' &&
  !window.location.search.includes('native_auth=1') &&
  'serviceWorker' in navigator
) {
  window.addEventListener('load', () => {
    try {
      registerSW({
        immediate: true,
        onRegisterError(err) {
          console.warn('SW registration skipped:', err);
        },
      });
    } catch {
      // Ignore restricted WebView / iOS Private Browsing SW errors
    }
  });
}

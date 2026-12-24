import './lib/logger/consoleCapture';
import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { store } from './store';
import { initializePwaUpdateManager } from './services/pwaUpdateManager';
import { initializeListeningEventSync } from './services/listeningEventSyncService';
import './index.css';

initializePwaUpdateManager(store);
initializeListeningEventSync();

const rootElement = document.getElementById('root');
if (rootElement) {
    ReactDOM.createRoot(rootElement).render(
        <React.StrictMode>
            <App />
        </React.StrictMode>
    );
}

// Register the PWA worker with playback-aware activation. Android uses its packaged native assets.

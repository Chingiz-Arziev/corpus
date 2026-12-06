import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './app/styles/global.scss';
import './shared/i18n';
import { App } from './app/App';
import { signalReady } from './shared/telegram/telegram';
import { followTheme } from './shared/telegram/theme';

followTheme();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// Lets Telegram replace its loading placeholder with the app.
signalReady();

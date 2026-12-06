import { isMiniApp, webApp } from './telegram';

type Theme = 'light' | 'dark';

function currentTheme(): Theme {
  if (webApp && isMiniApp) return webApp.colorScheme === 'dark' ? 'dark' : 'light';
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function apply(theme: Theme): void {
  document.documentElement.dataset.theme = theme;
  if (!webApp || !isMiniApp || !webApp.isVersionAtLeast('6.9')) return;
  // Match Telegram's own chrome to the app background, so there is no seam.
  const background = getComputedStyle(document.documentElement).getPropertyValue('--color-bg').trim();
  if (!/^#[0-9a-f]{6}$/i.test(background)) return;
  webApp.setHeaderColor(background);
  webApp.setBackgroundColor(background);
  if (webApp.isVersionAtLeast('7.10')) webApp.setBottomBarColor?.(background);
}

/** Follows the user's Telegram (or system) light/dark setting. */
export function followTheme(): Theme {
  const theme = currentTheme();
  apply(theme);
  if (webApp && isMiniApp) {
    webApp.onEvent('themeChanged', () => apply(currentTheme()));
  } else {
    window
      .matchMedia('(prefers-color-scheme: dark)')
      .addEventListener('change', () => apply(currentTheme()));
  }
  return theme;
}

export const activeTheme = (): Theme =>
  document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';

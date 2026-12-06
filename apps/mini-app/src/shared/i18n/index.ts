import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import { languageHint } from '../telegram/telegram';
import en from './locales/en.json';
import ru from './locales/ru.json';

export const LANGUAGES = ['en', 'ru'] as const;
export type Language = (typeof LANGUAGES)[number];

const STORAGE_KEY = 'corpus.language';

const isLanguage = (value: unknown): value is Language =>
  typeof value === 'string' && (LANGUAGES as readonly string[]).includes(value);

function stored(): Language | null {
  try {
    const value = window.localStorage.getItem(STORAGE_KEY);
    return isLanguage(value) ? value : null;
  } catch {
    return null; // storage can be unavailable in a locked-down webview
  }
}

/** The user's own choice wins; otherwise the language Telegram reports. */
function initialLanguage(): Language {
  const hint = (languageHint ?? navigator.language ?? 'en').toLowerCase().slice(0, 2);
  return stored() ?? (isLanguage(hint) ? hint : 'en');
}

void i18n.use(initReactI18next).init({
  resources: { en: { translation: en }, ru: { translation: ru } },
  lng: initialLanguage(),
  fallbackLng: 'en',
  interpolation: { escapeValue: false }, // React escapes values itself
});
document.documentElement.lang = i18n.language;

export function setLanguage(language: Language): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, language);
  } catch {
    // The choice simply will not survive a restart.
  }
  document.documentElement.lang = language;
  void i18n.changeLanguage(language);
}

export const currentLanguage = (): Language => (isLanguage(i18n.language) ? i18n.language : 'en');

export default i18n;

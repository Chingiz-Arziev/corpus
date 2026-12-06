import type en from './locales/en.json';

// Makes `t('…')` check its keys against the English resource file.
declare module 'i18next' {
  interface CustomTypeOptions {
    defaultNS: 'translation';
    resources: { translation: typeof en };
  }
}

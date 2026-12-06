/**
 * A thin, typed layer over the official Telegram Mini Apps script
 * (https://core.telegram.org/bots/webapps), which index.html loads as
 * `window.Telegram.WebApp`. Only the members this app uses are declared.
 *
 * Every helper degrades quietly when a method is missing — in an older Telegram
 * client or in an ordinary browser during development.
 */

export type InvoiceStatus = 'paid' | 'cancelled' | 'failed' | 'pending';

interface BackButton {
  show(): void;
  hide(): void;
  onClick(callback: () => void): void;
  offClick(callback: () => void): void;
}

interface HapticFeedback {
  impactOccurred(style: 'light' | 'medium' | 'heavy'): void;
  notificationOccurred(type: 'success' | 'warning' | 'error'): void;
  selectionChanged(): void;
}

interface TelegramWebApp {
  /** Signed launch data. The only thing sent to the server for sign-in. */
  initData: string;
  /** Unverified copy of the same data: used for display hints only, never for decisions. */
  initDataUnsafe: { user?: { language_code?: string }; start_param?: string };
  version: string;
  platform: string;
  colorScheme: 'light' | 'dark';
  isVersionAtLeast(version: string): boolean;
  ready(): void;
  expand(): void;
  setHeaderColor(color: string): void;
  setBackgroundColor(color: string): void;
  setBottomBarColor?(color: string): void;
  enableClosingConfirmation(): void;
  disableClosingConfirmation(): void;
  onEvent(event: 'themeChanged', handler: () => void): void;
  offEvent(event: 'themeChanged', handler: () => void): void;
  openInvoice(url: string, callback?: (status: InvoiceStatus) => void): void;
  openLink(url: string): void;
  openTelegramLink(url: string): void;
  downloadFile?(params: { url: string; file_name: string }, callback?: (accepted: boolean) => void): void;
  showConfirm(message: string, callback: (confirmed: boolean) => void): void;
  BackButton: BackButton;
  HapticFeedback: HapticFeedback;
}

declare global {
  interface Window {
    Telegram?: { WebApp?: TelegramWebApp };
  }
}

/** The WebApp object when the Telegram script loaded, in or out of Telegram. */
export const webApp: TelegramWebApp | null = window.Telegram?.WebApp ?? null;

/** Launch data signed by Telegram; empty when the page was not opened as a Mini App. */
export const initData: string = webApp?.initData ?? '';

/** True when there is launch data to sign in with. */
export const isMiniApp = initData.length > 0;

const external = window.external as { notify?: unknown } | undefined;
/**
 * True when a Telegram client is actually hosting the page (and so draws its own
 * back button). False in an ordinary browser opened with a development link.
 */
export const hasTelegramChrome =
  isMiniApp &&
  ('TelegramWebviewProxy' in window || window.parent !== window || typeof external?.notify === 'function');

const supports = (version: string) => Boolean(webApp && isMiniApp && webApp.isVersionAtLeast(version));

/** Language Telegram reports for the user, as a hint for the first render. */
export const languageHint: string | undefined = webApp?.initDataUnsafe.user?.language_code;

/** Parameter of a `t.me/<bot>?startapp=…` link, if the app was opened through one. */
export const startParam: string | undefined = webApp?.initDataUnsafe.start_param;

export function haptic(kind: 'success' | 'warning' | 'error' | 'tap' | 'select'): void {
  if (!supports('6.1')) return;
  const feedback = webApp!.HapticFeedback;
  if (kind === 'tap') feedback.impactOccurred('light');
  else if (kind === 'select') feedback.selectionChanged();
  else feedback.notificationOccurred(kind);
}

export const canOpenInvoice = (): boolean => supports('6.1');

/** Opens a Telegram invoice and resolves with how it was closed. */
export function openInvoice(url: string): Promise<InvoiceStatus> {
  return new Promise((resolve, reject) => {
    if (!canOpenInvoice()) {
      reject(new Error('Invoices are not supported by this Telegram client'));
      return;
    }
    try {
      webApp!.openInvoice(url, resolve);
    } catch (error) {
      reject(error instanceof Error ? error : new Error(String(error)));
    }
  });
}

/**
 * Hands a file link to the platform. Telegram shows its own download dialog
 * (Bot API 8.0+); older clients open the link in the browser, which downloads it
 * because the server sends it as an attachment.
 */
export function downloadFile(url: string, fileName: string): void {
  if (supports('8.0') && webApp!.downloadFile && url.startsWith('https://')) {
    webApp!.downloadFile({ url, file_name: fileName });
  } else if (supports('6.1')) {
    webApp!.openLink(url);
  } else {
    window.location.assign(url);
  }
}

export function openTelegramLink(url: string): void {
  if (supports('6.1')) webApp!.openTelegramLink(url);
  else window.open(url, '_blank', 'noopener');
}

/** A native confirmation dialog, falling back to the browser's. */
export function confirmAction(message: string): Promise<boolean> {
  if (supports('6.2')) {
    return new Promise((resolve) => webApp!.showConfirm(message, resolve));
  }
  return Promise.resolve(window.confirm(message));
}

/** While set, Telegram asks before closing the app (e.g. during an upload). */
export function setClosingConfirmation(enabled: boolean): void {
  if (!supports('6.2')) return;
  if (enabled) webApp!.enableClosingConfirmation();
  else webApp!.disableClosingConfirmation();
}

/** Shows Telegram's back button while `handler` is registered. Returns the cleanup. */
export function showBackButton(handler: () => void): () => void {
  if (!hasTelegramChrome || !supports('6.1')) return () => {};
  const button = webApp!.BackButton;
  button.onClick(handler);
  button.show();
  return () => {
    button.offClick(handler);
    button.hide();
  };
}

/** Tells Telegram the app has rendered and asks for the full height. */
export function signalReady(): void {
  if (!webApp || !isMiniApp) return;
  webApp.ready();
  webApp.expand();
}

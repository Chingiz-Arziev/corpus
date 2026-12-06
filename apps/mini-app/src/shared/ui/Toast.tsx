import { createContext, type ReactNode, useCallback, useContext, useMemo, useRef, useState } from 'react';
import { cx } from '../lib/cx';
import { haptic } from '../telegram/telegram';
import { Icon } from './Icon';
import styles from './Toast.module.scss';

type Tone = 'success' | 'error' | 'info';

interface ToastApi {
  success(message: string): void;
  error(message: string): void;
  info(message: string): void;
}

const ToastContext = createContext<ToastApi | null>(null);

/** Brief messages that confirm an action or report a failure. One at a time. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<{ id: number; tone: Tone; message: string } | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const counter = useRef(0);

  const show = useCallback((tone: Tone, message: string) => {
    window.clearTimeout(timer.current);
    counter.current += 1;
    setToast({ id: counter.current, tone, message });
    if (tone !== 'info') haptic(tone);
    timer.current = window.setTimeout(() => setToast(null), tone === 'error' ? 5000 : 3200);
  }, []);

  const api = useMemo<ToastApi>(
    () => ({
      success: (message) => show('success', message),
      error: (message) => show('error', message),
      info: (message) => show('info', message),
    }),
    [show],
  );

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div className={styles['region']} aria-live="polite">
        {toast && (
          <div key={toast.id} className={cx(styles['toast'], styles[`tone-${toast.tone}`])} role="status">
            <Icon name={toast.tone === 'success' ? 'check' : toast.tone === 'error' ? 'alert' : 'info'} size={18} />
            <span>{toast.message}</span>
          </div>
        )}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastApi {
  const api = useContext(ToastContext);
  if (!api) throw new Error('useToast must be used inside <ToastProvider>');
  return api;
}

import { type ReactNode, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon } from './Icon';
import styles from './Sheet.module.scss';

interface SheetProps {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}

/**
 * A panel that slides up from the bottom. Built on the native <dialog>, which
 * keeps focus inside, closes on Escape and blocks the page behind it.
 */
export function Sheet({ open, title, onClose, children }: SheetProps) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      className={styles['sheet']}
      onClose={onClose}
      onClick={(event) => {
        // A click on the dialog element itself is a click on the backdrop.
        if (event.target === ref.current) onClose();
      }}
    >
      {open && (
        <div className={styles['panel']}>
          <div className={styles['header']}>
            <h2 className={styles['title']}>{title}</h2>
            <button type="button" className={styles['close']} onClick={onClose} aria-label={t('common.close')}>
              <Icon name="x" size={20} />
            </button>
          </div>
          {children}
        </div>
      )}
    </dialog>
  );
}

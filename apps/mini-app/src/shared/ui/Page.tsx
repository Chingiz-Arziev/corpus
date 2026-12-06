import { type ReactNode, useCallback, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { cx } from '../lib/cx';
import { hasTelegramChrome, showBackButton } from '../telegram/telegram';
import { Icon } from './Icon';
import styles from './Page.module.scss';

interface PageProps {
  title: string;
  subtitle?: string;
  /** Controls shown at the end of the title row. */
  action?: ReactNode;
  /** Where "back" leads. Set on screens that are not one of the main tabs. */
  backTo?: string;
  /** Leaves room for a bar pinned to the bottom of the screen. */
  withBottomBar?: boolean;
  children: ReactNode;
}

/** The frame every screen shares: title, optional back navigation, content column. */
export function Page({ title, subtitle, action, backTo, withBottomBar, children }: PageProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();

  const goBack = useCallback(() => {
    if (!backTo) return;
    // Step back through history when the previous screen is ours (it keeps its
    // scroll position); otherwise — the app was opened on this screen — go up.
    const index = (window.history.state as { idx?: number } | null)?.idx ?? 0;
    if (index > 0) void navigate(-1);
    else void navigate(backTo, { replace: true });
  }, [backTo, navigate]);

  // Inside Telegram the client draws the back button in its own header.
  useEffect(() => {
    if (!backTo) return;
    return showBackButton(goBack);
  }, [backTo, goBack]);

  return (
    <div className={cx(styles['page'], withBottomBar && styles['with-bottom-bar'])}>
      <header className={styles['header']}>
        {backTo && !hasTelegramChrome && (
          <button type="button" className={styles['back']} onClick={goBack}>
            <Icon name="chevron-left" size={18} />
            {t('common.back')}
          </button>
        )}
        <div className={styles['title-row']}>
          <div className={styles['titles']}>
            <h1 className={styles['title']}>{title}</h1>
            {subtitle && <p className={styles['subtitle']}>{subtitle}</p>}
          </div>
          {action && <div className={styles['action']}>{action}</div>}
        </div>
      </header>
      {children}
    </div>
  );
}

/** A titled block inside a page. */
export function Section({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className={styles['section']}>
      <div className={styles['section-header']}>
        <h2 className={styles['section-title']}>{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

/** Actions pinned to the bottom edge of a screen without the tab bar. */
export function BottomBar({ children }: { children: ReactNode }) {
  return (
    <div className={styles['bottom-bar']}>
      <div className={styles['bottom-bar-inner']}>{children}</div>
    </div>
  );
}

import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { errorMessage } from '../lib/error-message';
import { Button } from './Button';
import { Icon, type IconName } from './Icon';
import styles from './StateView.module.scss';

interface StateViewProps {
  icon?: IconName;
  title: string;
  text?: string;
  action?: ReactNode;
}

/** A centred message for "nothing here" and "could not load". */
export function StateView({ icon = 'inbox', title, text, action }: StateViewProps) {
  return (
    <div className={styles['state']}>
      <span className={styles['icon']}>
        <Icon name={icon} size={26} />
      </span>
      <h2 className={styles['title']}>{title}</h2>
      {text && <p className={styles['text']}>{text}</p>}
      {action && <div className={styles['action']}>{action}</div>}
    </div>
  );
}

/** The standard "could not load" view with a retry button. */
export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const { t } = useTranslation();
  return (
    <StateView
      icon="alert"
      title={t('errors.title')}
      text={errorMessage(error, t)}
      action={
        onRetry && (
          <Button variant="secondary" onClick={onRetry}>
            {t('common.retry')}
          </Button>
        )
      }
    />
  );
}

import { useTranslation } from 'react-i18next';
import { cx } from '../lib/cx';
import { formatNumber } from '../lib/format';
import { Icon } from './Icon';
import styles from './Stars.module.scss';

interface StarsProps {
  value: number;
  size?: 'sm' | 'md' | 'lg';
  /** Show "Free" instead of a zero amount. */
  freeWhenZero?: boolean;
  className?: string;
}

/** An amount in Telegram Stars. */
export function Stars({ value, size = 'md', freeWhenZero = false, className }: StarsProps) {
  const { t, i18n } = useTranslation();
  if (freeWhenZero && value === 0) {
    return <span className={cx(styles['stars'], styles[`size-${size}`], styles['free'], className)}>{t('common.free')}</span>;
  }
  return (
    <span
      className={cx(styles['stars'], styles[`size-${size}`], className)}
      aria-label={t('common.stars', { count: value })}
    >
      <Icon name="star" size={size === 'lg' ? 20 : size === 'md' ? 16 : 13} className={styles['icon']} />
      <span aria-hidden="true">{formatNumber(value, i18n.language)}</span>
    </span>
  );
}

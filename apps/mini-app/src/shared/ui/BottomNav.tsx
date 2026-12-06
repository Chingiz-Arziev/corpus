import { useTranslation } from 'react-i18next';
import { NavLink } from 'react-router';
import { cx } from '../lib/cx';
import { haptic } from '../telegram/telegram';
import styles from './BottomNav.module.scss';
import { Icon, type IconName } from './Icon';

const TABS: ReadonlyArray<{ to: string; icon: IconName; label: 'catalog' | 'library' | 'sell' | 'profile' }> = [
  { to: '/', icon: 'grid', label: 'catalog' },
  { to: '/library', icon: 'folder', label: 'library' },
  { to: '/sell', icon: 'tag', label: 'sell' },
  { to: '/profile', icon: 'user', label: 'profile' },
];

/** The four main sections of the app. */
export function BottomNav() {
  const { t } = useTranslation();
  return (
    <nav className={styles['nav']}>
      <div className={styles['inner']}>
        {TABS.map((tab) => (
          <NavLink
            key={tab.to}
            to={tab.to}
            end={tab.to === '/'}
            className={({ isActive }) => cx(styles['tab'], isActive && styles['active'])}
            onClick={() => haptic('select')}
          >
            <Icon name={tab.icon} size={22} />
            <span>{t(`nav.${tab.label}`)}</span>
          </NavLink>
        ))}
      </div>
    </nav>
  );
}

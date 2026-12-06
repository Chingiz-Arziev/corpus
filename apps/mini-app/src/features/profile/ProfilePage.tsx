import { lazy, Suspense } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { useSession } from '@/features/auth/session';
import { LANGUAGES, type Language, setLanguage } from '@/shared/i18n';
import { openTelegramLink } from '@/shared/telegram/telegram';
import { Badge } from '@/shared/ui/Badge';
import { Card } from '@/shared/ui/Card';
import { Icon } from '@/shared/ui/Icon';
import { Page, Section } from '@/shared/ui/Page';
import { Segmented } from '@/shared/ui/Segmented';
import { Skeleton } from '@/shared/ui/Skeleton';
import styles from './ProfilePage.module.scss';

// The wallet connector is large and needed only here, so it loads with this section.
const WalletSection = lazy(() => import('./WalletSection'));

const LANGUAGE_NAMES: Record<Language, string> = { en: 'English', ru: 'Русский' };

export function ProfilePage() {
  const { t, i18n } = useTranslation();
  const { me, config } = useSession();
  const name = [me.firstName, me.lastName].filter(Boolean).join(' ');
  const bot = config.botUsername;

  return (
    <Page title={t('profile.title')}>
      <Card className={styles['identity']}>
        <span className={styles['avatar']} aria-hidden="true">
          {name.slice(0, 1).toUpperCase()}
        </span>
        <div className={styles['who']}>
          <div className={styles['name-row']}>
            <strong className={styles['name']}>{name}</strong>
            {me.role === 'admin' && <Badge tone="accent">{t('profile.admin')}</Badge>}
          </div>
          <span className={styles['handle']}>
            {me.username ? `@${me.username} · ` : ''}
            {t('profile.telegramId', { id: me.telegramId })}
          </span>
        </div>
      </Card>

      <Section
        title={t('profile.wallet')}
        aside={<Badge tone={config.tonNetwork === 'mainnet' ? 'neutral' : 'warning'}>{t(`profile.network.${config.tonNetwork}`)}</Badge>}
      >
        <Suspense
          fallback={
            <Card>
              <Skeleton height={44} radius={12} />
            </Card>
          }
        >
          <WalletSection />
        </Suspense>
      </Section>

      <Section title={t('profile.language')}>
        <Segmented
          label={t('profile.language')}
          value={i18n.language as Language}
          options={LANGUAGES.map((value) => ({ value, label: LANGUAGE_NAMES[value] }))}
          onChange={setLanguage}
        />
      </Section>

      {(bot || me.role === 'admin') && (
        <Section title={t('profile.help')}>
          <Card flush>
            {me.role === 'admin' && (
              <Link to="/admin" className={styles['row']}>
                <Icon name="shield" size={20} />
                <span>{t('profile.moderation')}</span>
                <Icon name="chevron-right" size={18} />
              </Link>
            )}
            {bot && (
              <>
                <button type="button" className={styles['row']} onClick={() => openTelegramLink(`https://t.me/${bot}`)}>
                  <Icon name="file" size={20} />
                  <span>{t('profile.terms')}</span>
                  <Icon name="chevron-right" size={18} />
                </button>
                <button type="button" className={styles['row']} onClick={() => openTelegramLink(`https://t.me/${bot}`)}>
                  <Icon name="send" size={20} />
                  <span>{t('profile.support')}</span>
                  <Icon name="chevron-right" size={18} />
                </button>
              </>
            )}
          </Card>
          {bot && <p className={styles['note']}>{t('profile.helpHint')}</p>}
        </Section>
      )}
    </Page>
  );
}

import { useQuery } from '@tanstack/react-query';
import { type ReactNode, useEffect, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { FullScreenLoader, ScrollMemory } from '@/app/AppShell';
import { hasSession, signIn } from '@/shared/api/client';
import { endpoints } from '@/shared/api/endpoints';
import { keys } from '@/shared/api/query-client';
import { isMiniApp, openTelegramLink, startParam } from '@/shared/telegram/telegram';
import { Button } from '@/shared/ui/Button';
import { Icon } from '@/shared/ui/Icon';
import { ErrorState, StateView } from '@/shared/ui/StateView';
import styles from './AuthGate.module.scss';
import { SessionContext } from './session';

/** `t.me/<bot>?startapp=d_<dataset id>` opens that dataset directly. */
const DATASET_LINK = /^d_([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

/**
 * Signs the user in with Telegram's launch data before anything else renders.
 * The server verifies that data; the app never decides who the user is.
 */
export function AuthGate({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const navigate = useNavigate();

  const config = useQuery({ queryKey: keys.config, queryFn: endpoints.config, staleTime: Infinity });
  const me = useQuery({
    queryKey: keys.me,
    // First call signs in; later refetches (after linking a wallet, say) read the profile.
    queryFn: () => (hasSession() ? endpoints.me() : signIn()),
    enabled: isMiniApp,
    staleTime: Infinity,
  });

  const followedLink = useRef(false);
  useEffect(() => {
    if (!me.data || followedLink.current) return;
    followedLink.current = true;
    const datasetId = startParam ? DATASET_LINK.exec(startParam)?.[1] : undefined;
    if (datasetId) void navigate(`/datasets/${datasetId}`);
  }, [me.data, navigate]);

  const session = useMemo(
    () => (me.data && config.data ? { me: me.data, config: config.data } : null),
    [me.data, config.data],
  );

  if (!isMiniApp) {
    const bot = config.data?.botUsername;
    return (
      <div className={styles['screen']}>
        <span className={styles['logo']}>
          <Icon name="send" size={30} />
        </span>
        <h1 className={styles['title']}>{t('auth.outsideTitle')}</h1>
        <p className={styles['text']}>{t('auth.outsideText')}</p>
        {bot && (
          <Button size="lg" onClick={() => openTelegramLink(`https://t.me/${bot}`)}>
            {t('auth.openBot')}
          </Button>
        )}
      </div>
    );
  }

  if (me.isError) {
    return (
      <div className={styles['screen']}>
        <StateView
          icon="lock"
          title={t('auth.failedTitle')}
          text={t('auth.failedText')}
          action={
            <Button variant="secondary" onClick={() => void me.refetch()}>
              {t('common.retry')}
            </Button>
          }
        />
      </div>
    );
  }
  if (config.isError) {
    return (
      <div className={styles['screen']}>
        <ErrorState error={config.error} onRetry={() => void config.refetch()} />
      </div>
    );
  }
  if (!session) return <FullScreenLoader label={t('auth.signingIn')} />;

  return (
    <SessionContext.Provider value={session}>
      <ScrollMemory />
      {children}
    </SessionContext.Provider>
  );
}

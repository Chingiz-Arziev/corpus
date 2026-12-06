import { TON_CHAIN_IDS } from '@corpus/shared';
import { useQueryClient } from '@tanstack/react-query';
import {
  type ConnectedWallet,
  THEME,
  TonConnectUIProvider,
  useTonConnectUI,
} from '@tonconnect/ui-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSession } from '@/features/auth/session';
import { isApiError } from '@/shared/api/client';
import { endpoints } from '@/shared/api/endpoints';
import { keys } from '@/shared/api/query-client';
import { currentLanguage } from '@/shared/i18n';
import { shortAddress } from '@/shared/lib/format';
import { confirmAction } from '@/shared/telegram/telegram';
import { activeTheme } from '@/shared/telegram/theme';
import { Button } from '@/shared/ui/Button';
import { Card } from '@/shared/ui/Card';
import { Icon } from '@/shared/ui/Icon';
import { useToast } from '@/shared/ui/Toast';
import styles from './WalletSection.module.scss';

type Phase = 'idle' | 'preparing' | 'waiting' | 'verifying';

const KNOWN_REASONS = ['wrong_network', 'unsupported_wallet', 'expired'] as const;
type KnownReason = (typeof KNOWN_REASONS)[number];

/**
 * Linking a TON wallet for payouts.
 *
 * The wallet signs a one-time value issued by the API (TON Connect's `ton_proof`)
 * and the API checks the signature, so an address is stored only after its owner
 * has proven control of it. Nothing is signed that could move funds. The TON
 * Connect session is closed right after the check: the app needs the proven
 * address, not a live connection to the wallet.
 */
export default function WalletSection() {
  const { i18n } = useTranslation();
  const { config } = useSession();
  return (
    <TonConnectUIProvider
      manifestUrl={`${__APP_URL__}/tonconnect-manifest.json`}
      restoreConnection={false}
      language={currentLanguage()}
      uiPreferences={{ theme: activeTheme() === 'dark' ? THEME.DARK : THEME.LIGHT }}
      actionsConfiguration={
        config.botUsername ? { twaReturnUrl: `https://t.me/${config.botUsername}` } : undefined
      }
      key={i18n.language}
    >
      <WalletCard />
    </TonConnectUIProvider>
  );
}

function WalletCard() {
  const { t } = useTranslation();
  const { me, config } = useSession();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [tonConnectUI] = useTonConnectUI();
  const [phase, setPhase] = useState<Phase>('idle');
  const [unlinking, setUnlinking] = useState(false);
  // True between "Link wallet" and the outcome, so stray events are ignored.
  const linking = useRef(false);
  const networkName = t(`profile.network.${config.tonNetwork}`);

  useEffect(() => {
    const finish = async (message: { ok: true } | { ok: false; text: string }) => {
      linking.current = false;
      setPhase('idle');
      if (tonConnectUI.connected) await tonConnectUI.disconnect().catch(() => undefined);
      if (message.ok) toast.success(t('profile.walletLinked'));
      else toast.error(message.text);
    };

    const verify = async (wallet: ConnectedWallet | null) => {
      if (!wallet || !linking.current) return;
      const proof = wallet.connectItems?.tonProof;
      if (!proof || !('proof' in proof)) {
        await finish({ ok: false, text: t('profile.walletErrors.no_proof') });
        return;
      }
      setPhase('verifying');
      try {
        await endpoints.walletVerify({
          address: wallet.account.address,
          chain: wallet.account.chain as '-239' | '-3',
          walletStateInit: wallet.account.walletStateInit,
          publicKey: wallet.account.publicKey,
          proof: proof.proof,
        });
        await queryClient.invalidateQueries({ queryKey: keys.me });
        await finish({ ok: true });
      } catch (error) {
        const reason = isApiError(error)
          ? (error.details as { reason?: string } | undefined)?.reason
          : undefined;
        const text = isApiError(error, 'conflict')
          ? t('profile.walletErrors.conflict')
          : KNOWN_REASONS.includes(reason as KnownReason)
            ? t(`profile.walletErrors.${reason as KnownReason}`, { network: networkName })
            : t('profile.walletErrors.generic');
        await finish({ ok: false, text });
      }
    };
    const stopStatus = tonConnectUI.onStatusChange((wallet) => void verify(wallet));

    // The user closed the wallet list without choosing anything.
    const stopModal = tonConnectUI.onModalStateChange((state) => {
      if (state.status === 'closed' && linking.current && !tonConnectUI.connected) {
        linking.current = false;
        setPhase('idle');
      }
    });

    return () => {
      stopStatus();
      stopModal();
    };
  }, [tonConnectUI, queryClient, toast, t, networkName]);

  async function link(): Promise<void> {
    setPhase('preparing');
    try {
      if (tonConnectUI.connected) await tonConnectUI.disconnect();
      tonConnectUI.setConnectionNetwork(TON_CHAIN_IDS[config.tonNetwork]);
      const { payload } = await endpoints.walletProofPayload();
      tonConnectUI.setConnectRequestParameters({ state: 'ready', value: { tonProof: payload } });
      linking.current = true;
      setPhase('waiting');
      await tonConnectUI.openModal();
    } catch {
      linking.current = false;
      setPhase('idle');
      toast.error(t('profile.walletErrors.generic'));
    }
  }

  async function unlink(): Promise<void> {
    if (!(await confirmAction(t('profile.walletUnlinkConfirm')))) return;
    setUnlinking(true);
    try {
      await endpoints.walletUnlink();
      await queryClient.invalidateQueries({ queryKey: keys.me });
      toast.success(t('profile.walletUnlinked'));
    } catch {
      toast.error(t('errors.generic'));
    } finally {
      setUnlinking(false);
    }
  }

  const copy = async (address: string) => {
    try {
      await navigator.clipboard.writeText(address);
      toast.success(t('common.copied'));
    } catch {
      // Clipboard access can be denied in a webview.
    }
  };

  if (me.wallet) {
    const { address } = me.wallet;
    return (
      <Card className={styles['wallet']}>
        <div className={styles['linked']}>
          <span className={styles['icon']}>
            <Icon name="wallet" size={20} />
          </span>
          <button type="button" className={styles['address']} onClick={() => void copy(address)} title={t('common.copy')}>
            <code>{shortAddress(address)}</code>
            <Icon name="copy" size={15} />
          </button>
          <Button variant="ghost" size="sm" loading={unlinking} onClick={() => void unlink()}>
            {t('profile.walletUnlink')}
          </Button>
        </div>
        <p className={styles['hint']}>{t('profile.walletHint')}</p>
      </Card>
    );
  }

  return (
    <Card className={styles['wallet']}>
      <p className={styles['hint']}>{t('profile.walletHint')}</p>
      <Button block icon={<Icon name="wallet" size={18} />} loading={phase !== 'idle'} onClick={() => void link()}>
        {phase === 'preparing'
          ? t('profile.walletPreparing')
          : phase === 'waiting'
            ? t('profile.walletWaiting')
            : phase === 'verifying'
              ? t('profile.walletVerifying')
              : t('profile.walletLink')}
      </Button>
    </Card>
  );
}

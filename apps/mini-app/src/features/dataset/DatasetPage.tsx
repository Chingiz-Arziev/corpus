import type { DatasetDetail } from '@corpus/shared';
import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams } from 'react-router';
import { FullScreenLoader } from '@/app/AppShell';
import { useSession } from '@/features/auth/session';
import { isApiError } from '@/shared/api/client';
import { endpoints } from '@/shared/api/endpoints';
import { keys } from '@/shared/api/query-client';
import { formatBytes, formatDate, formatNumber, formatStarsAsUsd, languageName } from '@/shared/lib/format';
import { canOpenInvoice, openTelegramLink } from '@/shared/telegram/telegram';
import { Badge, type BadgeTone } from '@/shared/ui/Badge';
import { Button } from '@/shared/ui/Button';
import { Card } from '@/shared/ui/Card';
import { Icon } from '@/shared/ui/Icon';
import { BottomBar, Page, Section } from '@/shared/ui/Page';
import { Stars } from '@/shared/ui/Stars';
import { ErrorState, StateView } from '@/shared/ui/StateView';
import { useToast } from '@/shared/ui/Toast';
import styles from './DatasetPage.module.scss';
import { SamplePreview } from './SamplePreview';
import { useDownload } from './use-download';
import { usePurchase } from './use-purchase';

export const STATUS_TONE: Record<DatasetDetail['status'], BadgeTone> = {
  draft: 'neutral',
  pending_review: 'warning',
  published: 'success',
  rejected: 'danger',
  unlisted: 'neutral',
  blocked: 'danger',
};

export function DatasetPage() {
  const { id = '' } = useParams();
  const { t } = useTranslation();
  const navigate = useNavigate();
  const dataset = useQuery({ queryKey: keys.dataset(id), queryFn: () => endpoints.dataset(id) });

  if (dataset.isPending) return <FullScreenLoader />;
  if (dataset.isError) {
    const missing = isApiError(dataset.error, 'not_found') || isApiError(dataset.error, 'validation_failed');
    return (
      <Page title="" backTo="/">
        {missing ? (
          <StateView
            icon="search"
            title={t('dataset.notFoundTitle')}
            text={t('dataset.notFoundText')}
            action={<Button onClick={() => void navigate('/', { replace: true })}>{t('dataset.toCatalog')}</Button>}
          />
        ) : (
          <ErrorState error={dataset.error} onRetry={() => void dataset.refetch()} />
        )}
      </Page>
    );
  }
  return <DatasetView dataset={dataset.data} />;
}

function DatasetView({ dataset }: { dataset: DatasetDetail }) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;
  const { config } = useSession();
  const toast = useToast();
  const { download, busy } = useDownload(dataset.id);

  const facts: Array<[string, ReactNode]> = [
    [t('dataset.facts.modality'), t(`modality.${dataset.modality}`)],
    [t('dataset.facts.languages'), dataset.languages.map((code) => languageName(code, locale)).join(', ')],
    [t('dataset.facts.format'), dataset.format],
    [t('dataset.facts.size'), dataset.sizeBytes === null ? '' : formatBytes(dataset.sizeBytes, locale)],
    [t('dataset.facts.rows'), dataset.rowsCount === null ? '' : formatNumber(dataset.rowsCount, locale)],
    [t('dataset.facts.sales'), dataset.salesCount > 0 ? formatNumber(dataset.salesCount, locale) : ''],
    [t('dataset.facts.published'), dataset.publishedAt ? formatDate(dataset.publishedAt, locale) : ''],
  ];
  const checksum = dataset.dataFile?.sha256;

  const share = () => {
    const link = `https://t.me/${config.botUsername}?startapp=d_${dataset.id}`;
    const text = t('dataset.shareText', { title: dataset.title });
    openTelegramLink(`https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(text)}`);
  };

  const copyChecksum = async () => {
    if (!checksum) return;
    try {
      await navigator.clipboard.writeText(checksum);
      toast.success(t('common.copied'));
    } catch {
      // Clipboard access can be denied in a webview; the value stays selectable.
    }
  };

  return (
    <Page
      title={dataset.title}
      backTo="/"
      withBottomBar
      action={
        config.botUsername && dataset.status === 'published' ? (
          <Button variant="secondary" size="sm" icon={<Icon name="share" size={16} />} onClick={share} aria-label={t('dataset.share')} />
        ) : undefined
      }
    >
      <div className={styles['lead']}>
        <p className={styles['seller']}>
          {t('dataset.by', { name: dataset.seller.displayName })}
          {dataset.seller.username && <span> · @{dataset.seller.username}</span>}
        </p>
        <div className={styles['badges']}>
          {dataset.status !== 'published' && <Badge tone={STATUS_TONE[dataset.status]}>{t(`status.${dataset.status}`)}</Badge>}
          <Badge tone="accent">{t(`modality.${dataset.modality}`)}</Badge>
          <Badge>{t(`license.${dataset.license}`)}</Badge>
          {dataset.tags.map((tag) => (
            <Badge key={tag}>#{tag}</Badge>
          ))}
        </div>
        {dataset.summary && <p className={styles['summary']}>{dataset.summary}</p>}
      </div>

      {dataset.containsPersonalData && (
        <div className={styles['notice']} role="note">
          <Icon name="alert" size={18} />
          <p>{t('dataset.personalData')}</p>
        </div>
      )}

      {dataset.description && (
        <Section title={t('dataset.about')}>
          <p className={styles['description']}>{dataset.description}</p>
        </Section>
      )}

      <Section title={t('dataset.details')}>
        <Card flush>
          <dl className={styles['facts']}>
            {facts
              .filter(([, value]) => value !== '')
              .map(([label, value]) => (
                <div key={label} className={styles['fact']}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            <div className={styles['fact']}>
              <dt>{t('dataset.facts.license')}</dt>
              <dd>
                {t(`license.${dataset.license}`)}
                <span className={styles['fact-note']}>{t(`licenseHint.${dataset.license}`)}</span>
              </dd>
            </div>
            {checksum && (
              <div className={styles['fact']}>
                <dt>{t('dataset.facts.checksum')}</dt>
                <dd>
                  <button type="button" className={styles['checksum']} onClick={() => void copyChecksum()} title={t('common.copy')}>
                    <code>{checksum.slice(0, 16)}…</code>
                    <Icon name="copy" size={14} />
                  </button>
                </dd>
              </div>
            )}
          </dl>
        </Card>
        {dataset.licenseNotes && (
          <div>
            <h3 className={styles['subheading']}>{t('dataset.licenseNotes')}</h3>
            <p className={styles['description']}>{dataset.licenseNotes}</p>
          </div>
        )}
      </Section>

      <Section title={t('dataset.sample')}>
        {dataset.sampleFile?.status === 'ready' ? (
          <>
            <Card flush>
              {dataset.sampleFile.preview ? (
                <SamplePreview preview={dataset.sampleFile.preview} />
              ) : (
                <p className={styles['muted-box']}>{t('dataset.sampleNoPreview')}</p>
              )}
            </Card>
            <Button
              variant="secondary"
              icon={<Icon name="download" size={18} />}
              loading={busy === 'sample'}
              onClick={() => void download('sample')}
            >
              {t('dataset.downloadSample')} · {formatBytes(dataset.sampleFile.sizeBytes, locale)}
            </Button>
          </>
        ) : (
          <p className={styles['muted']}>{t('dataset.sampleMissing')}</p>
        )}
      </Section>

      <PurchaseBar dataset={dataset} downloading={busy === 'data'} onDownload={() => void download('data')} />
    </Page>
  );
}

interface PurchaseBarProps {
  dataset: DatasetDetail;
  downloading: boolean;
  onDownload: () => void;
}

/** The one action that matters on this screen, pinned to the bottom. */
function PurchaseBar({ dataset, downloading, onDownload }: PurchaseBarProps) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { config } = useSession();
  const { purchase, phase } = usePurchase(dataset);
  const { access } = dataset;
  const size = dataset.sizeBytes === null ? '' : ` · ${formatBytes(dataset.sizeBytes, i18n.language)}`;

  if (access.isSeller) {
    return (
      <BottomBar>
        <p className={styles['bar-note']}>{t('dataset.ownListing')}</p>
        <Button size="lg" block variant="secondary" onClick={() => void navigate(`/sell/${dataset.id}`)}>
          {t('dataset.manage')}
        </Button>
      </BottomBar>
    );
  }

  if (access.canDownload) {
    return (
      <BottomBar>
        <Button size="lg" block icon={<Icon name="download" size={20} />} loading={downloading} onClick={onDownload}>
          {t('dataset.download')}
          {size}
        </Button>
      </BottomBar>
    );
  }

  if (access.purchased) {
    // Bought, but the listing was blocked afterwards: the file is withheld.
    return (
      <BottomBar>
        <p className={styles['bar-warning']}>{t('dataset.blockedOwned')}</p>
      </BottomBar>
    );
  }

  if (dataset.status !== 'published') {
    return (
      <BottomBar>
        <p className={styles['bar-note']}>{t('dataset.notOnSale')}</p>
      </BottomBar>
    );
  }

  if (dataset.priceStars === 0) {
    return (
      <BottomBar>
        <Button size="lg" block loading={phase !== 'idle'} onClick={() => void purchase()}>
          {t('dataset.getFree')}
        </Button>
      </BottomBar>
    );
  }

  const blocker = !config.paymentsEnabled
    ? t('dataset.paymentsOff')
    : !canOpenInvoice()
      ? t('dataset.updateTelegram')
      : null;

  return (
    <BottomBar>
      <div className={styles['price-row']}>
        <Stars value={dataset.priceStars} size="lg" />
        <span className={styles['usd']}>
          {t('common.approx', { amount: formatStarsAsUsd(dataset.priceStars, i18n.language) })}
        </span>
      </div>
      {blocker ? (
        <p className={styles['bar-warning']}>{blocker}</p>
      ) : (
        <>
          <Button size="lg" block loading={phase !== 'idle'} onClick={() => void purchase()}>
            {phase === 'creating'
              ? t('dataset.creatingOrder')
              : phase === 'confirming'
                ? t('dataset.confirming')
                : t('dataset.buy')}
          </Button>
          <p className={styles['bar-note']}>{t('dataset.terms')}</p>
        </>
      )}
    </BottomBar>
  );
}

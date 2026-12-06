import type { Purchase } from '@corpus/shared';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';
import { useDownload } from '@/features/dataset/use-download';
import { endpoints } from '@/shared/api/endpoints';
import { keys } from '@/shared/api/query-client';
import { formatBytes, formatDate } from '@/shared/lib/format';
import { Badge } from '@/shared/ui/Badge';
import { Button } from '@/shared/ui/Button';
import { Card } from '@/shared/ui/Card';
import { Icon } from '@/shared/ui/Icon';
import { Page } from '@/shared/ui/Page';
import { Skeleton } from '@/shared/ui/Skeleton';
import { Stars } from '@/shared/ui/Stars';
import { ErrorState, StateView } from '@/shared/ui/StateView';
import styles from './LibraryPage.module.scss';

/** Everything the user has bought or claimed, ready to download again. */
export function LibraryPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const purchases = useQuery({ queryKey: keys.purchases, queryFn: endpoints.purchases });

  return (
    <Page title={t('library.title')}>
      {purchases.isPending ? (
        <div className={styles['list']} aria-busy="true">
          {[0, 1].map((index) => (
            <Card key={index} className={styles['placeholder']}>
              <Skeleton width="65%" height={20} />
              <Skeleton width="40%" height={14} />
              <Skeleton height={44} radius={12} />
            </Card>
          ))}
        </div>
      ) : purchases.isError ? (
        <ErrorState error={purchases.error} onRetry={() => void purchases.refetch()} />
      ) : purchases.data.length === 0 ? (
        <StateView
          icon="folder"
          title={t('library.emptyTitle')}
          text={t('library.emptyText')}
          action={<Button onClick={() => void navigate('/')}>{t('library.browse')}</Button>}
        />
      ) : (
        <div className={styles['list']}>
          {purchases.data.map((purchase) => (
            <PurchaseCard key={purchase.id} purchase={purchase} />
          ))}
        </div>
      )}
    </Page>
  );
}

function PurchaseCard({ purchase }: { purchase: Purchase }) {
  const { t, i18n } = useTranslation();
  const { dataset } = purchase;
  const { download, busy } = useDownload(dataset.id);
  // A listing blocked after the sale stays in the library, but its file is withheld.
  const blocked = dataset.status === 'blocked';

  return (
    <Card className={styles['purchase']}>
      <Link to={`/datasets/${dataset.id}`} className={styles['link']}>
        <div className={styles['top']}>
          <h2 className={styles['title']}>{dataset.title}</h2>
          <Icon name="chevron-right" size={18} />
        </div>
        <div className={styles['meta']}>
          <span>{t('library.purchasedOn', { date: formatDate(purchase.purchasedAt, i18n.language) })}</span>
          <Stars value={purchase.priceStars} size="sm" freeWhenZero />
        </div>
      </Link>
      {blocked ? (
        <Badge tone="danger">{t('status.blocked')}</Badge>
      ) : (
        <Button
          variant="secondary"
          block
          icon={<Icon name="download" size={18} />}
          loading={busy === 'data'}
          onClick={() => void download('data')}
        >
          {t('common.download')}
          {dataset.sizeBytes !== null && ` · ${formatBytes(dataset.sizeBytes, i18n.language)}`}
        </Button>
      )}
    </Card>
  );
}

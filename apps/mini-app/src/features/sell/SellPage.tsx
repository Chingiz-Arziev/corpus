import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';
import { useSession } from '@/features/auth/session';
import { STATUS_TONE } from '@/features/dataset/DatasetPage';
import { endpoints } from '@/shared/api/endpoints';
import { keys } from '@/shared/api/query-client';
import { formatDate, formatStarsAsUsd } from '@/shared/lib/format';
import { Badge, type BadgeTone } from '@/shared/ui/Badge';
import { Button } from '@/shared/ui/Button';
import { Card } from '@/shared/ui/Card';
import { Icon } from '@/shared/ui/Icon';
import { Page, Section } from '@/shared/ui/Page';
import { Skeleton } from '@/shared/ui/Skeleton';
import { Stars } from '@/shared/ui/Stars';
import { ErrorState, StateView } from '@/shared/ui/StateView';
import styles from './SellPage.module.scss';

const EARNING_TONE: Record<string, BadgeTone> = {
  pending: 'warning',
  available: 'success',
  paid_out: 'accent',
  reversed: 'neutral',
};

/** The seller's side: what was earned and what is listed. */
export function SellPage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { me, config } = useSession();
  const listings = useQuery({ queryKey: keys.myDatasets, queryFn: endpoints.myDatasets });
  const earnings = useQuery({ queryKey: keys.earnings, queryFn: endpoints.earnings });

  const hasSales = (earnings.data?.items.length ?? 0) > 0;
  const figures = earnings.data
    ? ([
        ['onHold', earnings.data.summary.pendingStars],
        ['available', earnings.data.summary.availableStars],
        ['paidOut', earnings.data.summary.paidOutStars],
      ] as const)
    : null;

  return (
    <Page
      title={t('sell.title')}
      subtitle={t('sell.subtitle')}
      action={
        <Button size="sm" icon={<Icon name="plus" size={16} />} onClick={() => void navigate('/sell/new')}>
          {t('sell.newListing')}
        </Button>
      }
    >
      <Section title={t('sell.earnings')}>
        {earnings.isError ? (
          <ErrorState error={earnings.error} onRetry={() => void earnings.refetch()} />
        ) : (
          <Card className={styles['earnings']}>
            <div className={styles['figures']}>
              {(figures ?? [['onHold', null], ['available', null], ['paidOut', null]] as const).map(([name, value]) => (
                <div key={name} className={styles['figure']}>
                  <span className={styles['figure-label']}>{t(`sell.${name}`)}</span>
                  {value === null ? (
                    <Skeleton width={56} height={22} />
                  ) : (
                    <>
                      <Stars value={value} size="lg" />
                      <span className={styles['figure-usd']}>
                        {t('common.approx', { amount: formatStarsAsUsd(value, i18n.language) })}
                      </span>
                    </>
                  )}
                </div>
              ))}
            </div>
            <p className={styles['hint']}>
              {t('sell.earningsHint', { count: config.earningsHoldDays })} {t('sell.payoutsNotOpen')}
            </p>
          </Card>
        )}

        {!me.wallet && (
          <Link to="/profile" className={styles['wallet-prompt']}>
            <span className={styles['wallet-icon']}>
              <Icon name="wallet" size={20} />
            </span>
            <span className={styles['wallet-text']}>
              <strong>{t('sell.linkWalletTitle')}</strong>
              <span>{t('sell.linkWalletText')}</span>
            </span>
            <Icon name="chevron-right" size={18} />
          </Link>
        )}
      </Section>

      <Section title={t('sell.listings')}>
        {listings.isPending ? (
          <Card flush aria-busy="true">
            {[0, 1].map((index) => (
              <div key={index} className={styles['row']}>
                <Skeleton width="60%" height={18} />
                <Skeleton width={64} height={18} />
              </div>
            ))}
          </Card>
        ) : listings.isError ? (
          <ErrorState error={listings.error} onRetry={() => void listings.refetch()} />
        ) : listings.data.length === 0 ? (
          <StateView
            icon="tag"
            title={t('sell.listingsEmptyTitle')}
            text={t('sell.listingsEmptyText')}
            action={<Button onClick={() => void navigate('/sell/new')}>{t('sell.newListing')}</Button>}
          />
        ) : (
          <Card flush>
            {listings.data.map((dataset) => (
              <Link key={dataset.id} to={`/sell/${dataset.id}`} className={styles['row']}>
                <span className={styles['row-main']}>
                  <span className={styles['row-title']}>{dataset.title}</span>
                  <span className={styles['row-meta']}>
                    <Badge tone={STATUS_TONE[dataset.status]}>{t(`status.${dataset.status}`)}</Badge>
                    {dataset.salesCount > 0 && <span>{t('catalog.sales', { count: dataset.salesCount })}</span>}
                  </span>
                </span>
                <Stars value={dataset.priceStars} freeWhenZero />
                <Icon name="chevron-right" size={18} className={styles['chevron']} />
              </Link>
            ))}
          </Card>
        )}
      </Section>

      {hasSales && earnings.data && (
        <Section title={t('sell.recentSales')}>
          <Card flush>
            {earnings.data.items.map((earning) => (
              <div key={earning.id} className={styles['row']}>
                <span className={styles['row-main']}>
                  <span className={styles['row-title']}>{earning.datasetTitle}</span>
                  <span className={styles['row-meta']}>
                    <Badge tone={EARNING_TONE[earning.status] ?? 'neutral'}>{t(`earningStatus.${earning.status}`)}</Badge>
                    <span>{formatDate(earning.createdAt, i18n.language)}</span>
                  </span>
                </span>
                <Stars value={earning.netStars} />
              </div>
            ))}
          </Card>
        </Section>
      )}
    </Page>
  );
}

import type { AdminOrder, AdminUser, DatasetStatus, DatasetSummary, OrderStatus } from '@corpus/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { useSession } from '@/features/auth/session';
import { endpoints } from '@/shared/api/endpoints';
import { keys } from '@/shared/api/query-client';
import { errorMessage } from '@/shared/lib/error-message';
import { formatDate, formatNumber } from '@/shared/lib/format';
import { useDebounced } from '@/shared/lib/use-debounced';
import { Badge } from '@/shared/ui/Badge';
import { Button } from '@/shared/ui/Button';
import { Card } from '@/shared/ui/Card';
import { Chip, ChipRow } from '@/shared/ui/Chip';
import { TextArea, TextInput } from '@/shared/ui/Form';
import { Page } from '@/shared/ui/Page';
import { Segmented } from '@/shared/ui/Segmented';
import { Sheet } from '@/shared/ui/Sheet';
import { Skeleton } from '@/shared/ui/Skeleton';
import { Stars } from '@/shared/ui/Stars';
import { ErrorState, StateView } from '@/shared/ui/StateView';
import { useToast } from '@/shared/ui/Toast';
import styles from './AdminPage.module.scss';

type Tab = 'listings' | 'orders' | 'users';
interface Decision {
  kind: 'reject' | 'block' | 'refund' | 'blockUser';
  id: string;
  title: string;
}

const LISTING_STATUSES: DatasetStatus[] = ['pending_review', 'published', 'blocked'];
const ORDER_STATUSES: OrderStatus[] = ['paid', 'refunded'];
const USER_FILTERS = ['all', 'active', 'blocked'] as const;
type UserFilter = (typeof USER_FILTERS)[number];

/** Moderation of listings and refunds. The API enforces the admin role on every call. */
export default function AdminPage() {
  const { t } = useTranslation();
  const { me } = useSession();
  const [tab, setTab] = useState<Tab>('listings');
  const [decision, setDecision] = useState<Decision | null>(null);

  if (me.role !== 'admin') {
    return (
      <Page title={t('admin.title')}>
        <StateView icon="lock" title={t('admin.noAccess')} />
      </Page>
    );
  }

  return (
    <Page title={t('admin.title')}>
      <StatsTiles />
      <Segmented
        label={t('admin.title')}
        value={tab}
        options={[
          { value: 'listings', label: t('admin.tabs.listings') },
          { value: 'orders', label: t('admin.tabs.orders') },
          { value: 'users', label: t('admin.tabs.users') },
        ]}
        onChange={setTab}
      />
      {tab === 'listings' && <Listings onDecide={setDecision} />}
      {tab === 'orders' && <Orders onDecide={setDecision} />}
      {tab === 'users' && <Users onDecide={setDecision} />}
      <DecisionSheet decision={decision} onClose={() => setDecision(null)} />
    </Page>
  );
}

function StatsTiles() {
  const { t, i18n } = useTranslation();
  const stats = useQuery({ queryKey: keys.adminStats, queryFn: endpoints.adminStats });
  if (stats.isError) return <ErrorState error={stats.error} onRetry={() => void stats.refetch()} />;

  const tiles = [
    ['pending', stats.data?.datasetsPendingReview],
    ['published', stats.data?.datasetsPublished],
    ['users', stats.data?.users],
    ['orders', stats.data?.ordersPaid],
    ['gross', stats.data?.grossStars],
    ['fee', stats.data?.feeStars],
  ] as const;

  return (
    <div className={styles['tiles']}>
      {tiles.map(([name, value]) => (
        <Card key={name} className={styles['tile']}>
          <span className={styles['tile-label']}>{t(`admin.stats.${name}`)}</span>
          {value === undefined ? (
            <Skeleton width={40} height={24} />
          ) : (
            <strong className={styles['tile-value']}>{formatNumber(value, i18n.language)}</strong>
          )}
        </Card>
      ))}
    </div>
  );
}

function Listings({ onDecide }: { onDecide: (decision: Decision) => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<DatasetStatus>('pending_review');
  const listings = useQuery({
    queryKey: keys.adminDatasets(status),
    queryFn: () => endpoints.adminDatasets(status),
  });

  const approve = useMutation({
    mutationFn: (id: string) => endpoints.adminApprove(id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: keys.admin });
      void queryClient.invalidateQueries({ queryKey: keys.catalogAll });
      toast.success(t('admin.done.approve'));
    },
    onError: (error) => toast.error(errorMessage(error, t)),
  });

  return (
    <>
      <ChipRow label={t('admin.tabs.listings')}>
        {LISTING_STATUSES.map((value) => (
          <Chip key={value} selected={status === value} onClick={() => setStatus(value)}>
            {t(`status.${value}`)}
          </Chip>
        ))}
      </ChipRow>

      {listings.isPending ? (
        <ListPlaceholder />
      ) : listings.isError ? (
        <ErrorState error={listings.error} onRetry={() => void listings.refetch()} />
      ) : listings.data.items.length === 0 ? (
        <StateView title={t('admin.empty')} />
      ) : (
        <div className={styles['list']}>
          {listings.data.items.map((dataset: DatasetSummary) => (
            <Card key={dataset.id} className={styles['item']}>
              <div className={styles['item-top']}>
                <Link to={`/datasets/${dataset.id}`} className={styles['item-title']}>
                  {dataset.title}
                </Link>
                <Stars value={dataset.priceStars} freeWhenZero />
              </div>
              <p className={styles['item-meta']}>
                {t('admin.seller', { name: dataset.seller.displayName })}
                {dataset.seller.username && ` · @${dataset.seller.username}`}
              </p>
              {dataset.summary && <p className={styles['item-text']}>{dataset.summary}</p>}
              <div className={styles['item-actions']}>
                {status === 'pending_review' && (
                  <>
                    <Button
                      size="sm"
                      loading={approve.isPending && approve.variables === dataset.id}
                      disabled={approve.isPending}
                      onClick={() => approve.mutate(dataset.id)}
                    >
                      {t('admin.approve')}
                    </Button>
                    <Button size="sm" variant="secondary" onClick={() => onDecide({ kind: 'reject', id: dataset.id, title: dataset.title })}>
                      {t('admin.reject')}
                    </Button>
                  </>
                )}
                {status === 'published' && (
                  <Button size="sm" variant="danger" onClick={() => onDecide({ kind: 'block', id: dataset.id, title: dataset.title })}>
                    {t('admin.block')}
                  </Button>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}
    </>
  );
}

function Orders({ onDecide }: { onDecide: (decision: Decision) => void }) {
  const { t, i18n } = useTranslation();
  const [status, setStatus] = useState<OrderStatus>('paid');
  const orders = useQuery({ queryKey: keys.adminOrders(status), queryFn: () => endpoints.adminOrders(status) });

  return (
    <>
      <ChipRow label={t('admin.tabs.orders')}>
        {ORDER_STATUSES.map((value) => (
          <Chip key={value} selected={status === value} onClick={() => setStatus(value)}>
            {t(`admin.orderStatus.${value}`)}
          </Chip>
        ))}
      </ChipRow>

      {orders.isPending ? (
        <ListPlaceholder />
      ) : orders.isError ? (
        <ErrorState error={orders.error} onRetry={() => void orders.refetch()} />
      ) : orders.data.items.length === 0 ? (
        <StateView title={t('admin.empty')} />
      ) : (
        <div className={styles['list']}>
          {orders.data.items.map((order: AdminOrder) => (
            <Card key={order.id} className={styles['item']}>
              <div className={styles['item-top']}>
                <Link to={`/datasets/${order.datasetId}`} className={styles['item-title']}>
                  {order.datasetTitle}
                </Link>
                <Stars value={order.priceStars} />
              </div>
              <p className={styles['item-meta']}>
                {t('admin.buyer', { name: order.buyer.displayName })}
                {order.buyer.username && ` · @${order.buyer.username}`} · ID {order.buyer.telegramId}
              </p>
              <p className={styles['item-meta']}>
                {formatDate(order.paidAt ?? order.createdAt, i18n.language)}
                {order.earningStatus && (
                  <>
                    {' · '}
                    <Badge>{t(`earningStatus.${order.earningStatus}`)}</Badge>
                  </>
                )}
              </p>
              {order.refundReason && <p className={styles['item-text']}>{order.refundReason}</p>}
              {order.status === 'paid' && order.earningStatus !== 'paid_out' && (
                <div className={styles['item-actions']}>
                  <Button size="sm" variant="danger" onClick={() => onDecide({ kind: 'refund', id: order.id, title: order.datasetTitle })}>
                    {t('admin.refund')}
                  </Button>
                </div>
              )}
            </Card>
          ))}
        </div>
      )}
    </>
  );
}

function Users({ onDecide }: { onDecide: (decision: Decision) => void }) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<UserFilter>('all');
  const query = useDebounced(search.trim(), 300);
  const users = useQuery({
    queryKey: keys.adminUsers(query, filter),
    queryFn: () => endpoints.adminUsers(query, filter === 'all' ? undefined : filter),
    placeholderData: keepPreviousData,
  });

  const unblock = useMutation({
    mutationFn: (id: string) => endpoints.adminUnblockUser(id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: keys.admin });
      toast.success(t('admin.done.unblock'));
    },
    onError: (error) => toast.error(errorMessage(error, t)),
  });

  return (
    <>
      <TextInput
        type="search"
        enterKeyHint="search"
        value={search}
        maxLength={100}
        placeholder={t('admin.userSearch')}
        aria-label={t('admin.userSearch')}
        onChange={setSearch}
      />
      <ChipRow label={t('admin.tabs.users')}>
        {USER_FILTERS.map((value) => (
          <Chip key={value} selected={filter === value} onClick={() => setFilter(value)}>
            {t(`admin.userFilter.${value}`)}
          </Chip>
        ))}
      </ChipRow>

      {users.isPending ? (
        <ListPlaceholder />
      ) : users.isError ? (
        <ErrorState error={users.error} onRetry={() => void users.refetch()} />
      ) : users.data.items.length === 0 ? (
        <StateView title={t('admin.empty')} />
      ) : (
        <div className={styles['list']}>
          {users.data.items.map((user: AdminUser) => (
            <Card key={user.id} className={styles['item']}>
              <div className={styles['item-top']}>
                <span className={styles['item-title']}>{user.displayName}</span>
                {user.role === 'admin' ? (
                  <Badge tone="accent">{t('admin.adminBadge')}</Badge>
                ) : (
                  user.status === 'blocked' && <Badge tone="danger">{t('admin.userFilter.blocked')}</Badge>
                )}
              </div>
              <p className={styles['item-meta']}>
                {user.username && `@${user.username} · `}ID {user.telegramId}
              </p>
              <p className={styles['item-meta']}>
                {t('admin.userSince', { date: formatDate(user.createdAt, i18n.language) })}
                {' · '}
                {t('admin.userListings', { count: user.datasetsPublished })}
              </p>
              {user.role !== 'admin' && (
                <div className={styles['item-actions']}>
                  {user.status === 'active' ? (
                    <Button
                      size="sm"
                      variant="danger"
                      onClick={() => onDecide({ kind: 'blockUser', id: user.id, title: user.displayName })}
                    >
                      {t('admin.blockUser')}
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      variant="secondary"
                      loading={unblock.isPending && unblock.variables === user.id}
                      disabled={unblock.isPending}
                      onClick={() => unblock.mutate(user.id)}
                    >
                      {t('admin.unblock')}
                    </Button>
                  )}
                </div>
              )}
            </Card>
          ))}
        </div>
      )}
    </>
  );
}

function ListPlaceholder() {
  return (
    <div className={styles['list']} aria-busy="true">
      {[0, 1].map((index) => (
        <Card key={index} className={styles['item']}>
          <Skeleton width="60%" height={18} />
          <Skeleton width="40%" height={14} />
        </Card>
      ))}
    </div>
  );
}

/** Rejecting, blocking and refunding all need a reason the other side will read. */
function DecisionSheet({ decision, onClose }: { decision: Decision | null; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [reason, setReason] = useState('');

  const close = () => {
    setReason('');
    onClose();
  };

  const act = useMutation({
    mutationFn: async (target: Decision): Promise<void> => {
      const text = reason.trim();
      if (target.kind === 'reject') await endpoints.adminReject(target.id, text);
      else if (target.kind === 'block') await endpoints.adminBlock(target.id, text);
      else if (target.kind === 'blockUser') await endpoints.adminBlockUser(target.id, text);
      else await endpoints.adminRefund(target.id, text);
    },
    onSuccess: async (_result, target) => {
      await queryClient.invalidateQueries({ queryKey: keys.admin });
      void queryClient.invalidateQueries({ queryKey: keys.catalogAll });
      toast.success(t(`admin.done.${target.kind}`));
      close();
    },
    onError: (error) => toast.error(errorMessage(error, t)),
  });

  return (
    <Sheet open={decision !== null} title={decision ? t(`admin.reasonTitle.${decision.kind}`) : ''} onClose={close}>
      {decision && (
        <>
          <p className={styles['sheet-target']}>{decision.title}</p>
          <TextArea
            value={reason}
            rows={4}
            maxLength={500}
            placeholder={t('admin.reasonPlaceholder')}
            aria-label={t(`admin.reasonTitle.${decision.kind}`)}
            onChange={setReason}
          />
          <p className={styles['sheet-hint']}>{t(`admin.reasonHint.${decision.kind}`)}</p>
          <Button
            size="lg"
            block
            variant={decision.kind === 'reject' ? 'primary' : 'danger'}
            disabled={reason.trim().length < 3}
            loading={act.isPending}
            onClick={() => act.mutate(decision)}
          >
            {t(`admin.${decision.kind}`)}
          </Button>
        </>
      )}
    </Sheet>
  );
}

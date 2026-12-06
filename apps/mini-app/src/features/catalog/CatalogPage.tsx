import { CATALOG_SORTS, type CatalogSort, MODALITIES, type Modality } from '@corpus/shared';
import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router';
import { endpoints } from '@/shared/api/endpoints';
import { keys } from '@/shared/api/query-client';
import { useDebounced } from '@/shared/lib/use-debounced';
import { Button } from '@/shared/ui/Button';
import { Chip, ChipRow } from '@/shared/ui/Chip';
import { Select } from '@/shared/ui/Form';
import { Icon } from '@/shared/ui/Icon';
import { Page } from '@/shared/ui/Page';
import { Skeleton } from '@/shared/ui/Skeleton';
import { ErrorState, StateView } from '@/shared/ui/StateView';
import styles from './CatalogPage.module.scss';
import { DatasetCard } from './DatasetCard';

const isModality = (value: string | null): value is Modality =>
  value !== null && (MODALITIES as readonly string[]).includes(value);
const isSort = (value: string | null): value is CatalogSort =>
  value !== null && (CATALOG_SORTS as readonly string[]).includes(value);

export function CatalogPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();

  // Filters live in the address, so they survive opening a dataset and coming back.
  const [params, setParams] = useSearchParams();
  const modality = isModality(params.get('type')) ? (params.get('type') as Modality) : null;
  const freeOnly = params.get('free') === '1';
  const sort: CatalogSort = isSort(params.get('sort')) ? (params.get('sort') as CatalogSort) : 'newest';
  const query = params.get('q') ?? '';

  const setParam = (name: string, value: string | null) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        if (value) next.set(name, value);
        else next.delete(name);
        return next;
      },
      { replace: true },
    );

  const [search, setSearch] = useState(query);
  const settledSearch = useDebounced(search.trim(), 300);
  useEffect(() => {
    if (settledSearch !== query) setParam('q', settledSearch || null);
    // Only the typed text drives this; `query` changing is its result.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settledSearch]);

  const filters = {
    q: query || undefined,
    modality: modality ?? undefined,
    free: freeOnly ? 'true' : undefined,
    sort,
  };
  const filtered = Boolean(query || modality || freeOnly);

  const catalog = useInfiniteQuery({
    queryKey: keys.catalog(filters),
    queryFn: ({ pageParam, signal }) => endpoints.catalog({ ...filters, cursor: pageParam, limit: 20 }, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
  });
  const datasets = catalog.data?.pages.flatMap((page) => page.items) ?? [];

  // Loads the next page as the end of the list scrolls into view.
  const sentinel = useRef<HTMLDivElement>(null);
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = catalog;
  useEffect(() => {
    const element = sentinel.current;
    if (!element || !hasNextPage) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && !isFetchingNextPage) void fetchNextPage();
      },
      { rootMargin: '400px' },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);

  const reset = () => {
    setSearch('');
    setParams({}, { replace: true });
  };

  return (
    <Page title={t('catalog.title')} subtitle={t('catalog.subtitle')}>
      <div className={styles['controls']}>
        <label className={styles['search']}>
          <Icon name="search" size={18} />
          <input
            type="search"
            enterKeyHint="search"
            value={search}
            maxLength={80}
            placeholder={t('catalog.searchPlaceholder')}
            aria-label={t('catalog.searchPlaceholder')}
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>

        <ChipRow label={t('dataset.facts.modality')}>
          <Chip selected={modality === null} onClick={() => setParam('type', null)}>
            {t('catalog.all')}
          </Chip>
          {MODALITIES.filter((value) => value !== 'other').map((value) => (
            <Chip key={value} selected={modality === value} onClick={() => setParam('type', modality === value ? null : value)}>
              {t(`modality.${value}`)}
            </Chip>
          ))}
        </ChipRow>

        <div className={styles['sort-row']}>
          <Chip selected={freeOnly} onClick={() => setParam('free', freeOnly ? null : '1')}>
            {t('catalog.freeOnly')}
          </Chip>
          <Select
            className={styles['sort']}
            aria-label={t('catalog.sortLabel')}
            value={sort}
            options={CATALOG_SORTS.map((value) => ({ value, label: t(`catalog.sort.${value}`) }))}
            onChange={(value) => setParam('sort', value === 'newest' ? null : value)}
          />
        </div>
      </div>

      {catalog.isPending ? (
        <div className={styles['list']} aria-busy="true">
          {[0, 1, 2, 3].map((index) => (
            <div key={index} className={styles['placeholder']}>
              <Skeleton width="70%" height={20} />
              <Skeleton height={14} />
              <Skeleton width="50%" height={14} />
            </div>
          ))}
        </div>
      ) : catalog.isError ? (
        <ErrorState error={catalog.error} onRetry={() => void catalog.refetch()} />
      ) : datasets.length === 0 ? (
        filtered ? (
          <StateView
            icon="search"
            title={t('catalog.emptyFilteredTitle')}
            text={t('catalog.emptyFilteredText')}
            action={
              <Button variant="secondary" onClick={reset}>
                {t('catalog.resetFilters')}
              </Button>
            }
          />
        ) : (
          <StateView
            title={t('catalog.emptyTitle')}
            text={t('catalog.emptyText')}
            action={<Button onClick={() => void navigate('/sell/new')}>{t('catalog.listYours')}</Button>}
          />
        )
      ) : (
        <div className={styles['list']} style={{ opacity: catalog.isPlaceholderData ? 0.6 : 1 }}>
          {datasets.map((dataset) => (
            <DatasetCard key={dataset.id} dataset={dataset} />
          ))}
          {hasNextPage && (
            <div ref={sentinel}>
              <Button variant="secondary" block loading={isFetchingNextPage} onClick={() => void fetchNextPage()}>
                {t('common.loadMore')}
              </Button>
            </div>
          )}
        </div>
      )}
    </Page>
  );
}

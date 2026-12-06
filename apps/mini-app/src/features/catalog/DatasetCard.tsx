import type { DatasetSummary } from '@corpus/shared';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { formatBytes, formatCompact } from '@/shared/lib/format';
import { Badge } from '@/shared/ui/Badge';
import { Stars } from '@/shared/ui/Stars';
import styles from './DatasetCard.module.scss';

/** One listing in a list: enough to decide whether to open it. */
export function DatasetCard({ dataset }: { dataset: DatasetSummary }) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;

  const facts = [
    dataset.languages.slice(0, 3).join(', ').toUpperCase() + (dataset.languages.length > 3 ? '…' : ''),
    dataset.format,
    dataset.sizeBytes === null ? '' : formatBytes(dataset.sizeBytes, locale),
    dataset.rowsCount === null ? '' : t('catalog.rows', { value: formatCompact(dataset.rowsCount, locale) }),
    dataset.salesCount > 0 ? t('catalog.sales', { count: dataset.salesCount }) : '',
  ].filter(Boolean);

  return (
    <Link to={`/datasets/${dataset.id}`} className={styles['dataset-card']}>
      <div className={styles['top']}>
        <h3 className={styles['title']}>{dataset.title}</h3>
        <Stars value={dataset.priceStars} freeWhenZero className={styles['price']} />
      </div>
      {dataset.summary && <p className={styles['summary']}>{dataset.summary}</p>}
      <div className={styles['meta']}>
        <Badge tone="accent">{t(`modality.${dataset.modality}`)}</Badge>
        <span className={styles['facts']}>{facts.join(' · ')}</span>
      </div>
    </Link>
  );
}

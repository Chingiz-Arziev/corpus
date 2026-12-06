import type { SamplePreview as Preview } from '@corpus/shared';
import { useTranslation } from 'react-i18next';
import styles from './SamplePreview.module.scss';

/** The first rows of the public sample, as the server parsed them. */
export function SamplePreview({ preview }: { preview: Preview }) {
  const { t } = useTranslation();
  return (
    <div className={styles['sample-preview']}>
      {preview.kind === 'table' ? (
        <div className={styles['scroll']} tabIndex={0}>
          <table className={styles['table']}>
            <thead>
              <tr>
                {preview.columns.map((column, index) => (
                  <th key={index} scope="col">
                    {column}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {preview.rows.map((row, rowIndex) => (
                <tr key={rowIndex}>
                  {row.map((cell, cellIndex) => (
                    <td key={cellIndex}>{cell}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <pre className={styles['text']} tabIndex={0}>
          {preview.text}
        </pre>
      )}
      {preview.truncated && <p className={styles['note']}>{t('dataset.sampleTruncated')}</p>}
    </div>
  );
}

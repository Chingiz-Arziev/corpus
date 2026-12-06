import { type DatasetFile, FILE_NAME_FORBIDDEN, type FileKind } from '@corpus/shared';
import { useQueryClient } from '@tanstack/react-query';
import { type ChangeEvent, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isApiError, uploadTo } from '@/shared/api/client';
import { endpoints } from '@/shared/api/endpoints';
import { keys } from '@/shared/api/query-client';
import { errorMessage } from '@/shared/lib/error-message';
import { formatBytes } from '@/shared/lib/format';
import { setClosingConfirmation } from '@/shared/telegram/telegram';
import { Button } from '@/shared/ui/Button';
import { Icon } from '@/shared/ui/Icon';
import { useToast } from '@/shared/ui/Toast';
import styles from './FileSlot.module.scss';

interface FileSlotProps {
  datasetId: string;
  kind: FileKind;
  file: DatasetFile | null;
  maxBytes: number;
  label: string;
  hint: string;
  /** False once the listing is under review or live: the file can only be viewed. */
  editable: boolean;
}

type Phase = { name: 'idle' } | { name: 'uploading'; progress: number } | { name: 'checking' };

/**
 * One file of a listing. The bytes go straight to storage at an address the API
 * issues; the API then measures and hashes what arrived before accepting it.
 */
export function FileSlot({ datasetId, kind, file, maxBytes, label, hint, editable }: FileSlotProps) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const abort = useRef<AbortController | null>(null);
  const [phase, setPhase] = useState<Phase>({ name: 'idle' });
  const [removing, setRemoving] = useState(false);

  const busy = phase.name !== 'idle';
  const ready = file?.status === 'ready' ? file : null;
  const refresh = () => queryClient.invalidateQueries({ queryKey: keys.dataset(datasetId) });

  // Leaving the screen stops the upload; the half-sent file is discarded by the server.
  useEffect(() => () => abort.current?.abort(), []);
  useEffect(() => {
    if (!busy) return;
    setClosingConfirmation(true);
    return () => setClosingConfirmation(false);
  }, [busy]);

  async function upload(chosen: File): Promise<void> {
    if (chosen.size === 0) return toast.error(t('editor.files.empty'));
    if (chosen.size > maxBytes) {
      return toast.error(t('editor.files.tooLarge', { size: formatBytes(maxBytes, i18n.language) }));
    }
    if (FILE_NAME_FORBIDDEN.test(chosen.name)) return toast.error(t('editor.files.badName'));

    const controller = new AbortController();
    abort.current = controller;
    setPhase({ name: 'uploading', progress: 0 });
    try {
      const ticket = await endpoints.requestUpload(datasetId, {
        kind,
        fileName: chosen.name,
        sizeBytes: chosen.size,
        contentType: chosen.type || 'application/octet-stream',
      });
      await uploadTo(ticket.upload, chosen, (progress) => setPhase({ name: 'uploading', progress }), controller.signal);
      setPhase({ name: 'checking' });
      await endpoints.completeUpload(datasetId, ticket.file.id);
    } catch (error) {
      const cancelled = error instanceof DOMException && error.name === 'AbortError';
      if (!cancelled) {
        toast.error(isApiError(error, 'network_error') ? t('editor.files.failed') : errorMessage(error, t));
      }
    } finally {
      abort.current = null;
      setPhase({ name: 'idle' });
      await refresh();
    }
  }

  const onChoose = (event: ChangeEvent<HTMLInputElement>) => {
    const chosen = event.target.files?.[0];
    event.target.value = ''; // lets the same file be chosen again after a failure
    if (chosen) void upload(chosen);
  };

  async function remove(): Promise<void> {
    if (!file) return;
    setRemoving(true);
    try {
      await endpoints.deleteFile(datasetId, file.id);
    } catch (error) {
      toast.error(errorMessage(error, t));
    } finally {
      setRemoving(false);
      await refresh();
    }
  }

  return (
    <div className={styles['file-slot']}>
      <div className={styles['head']}>
        <span className={styles['label']}>{label}</span>
        {ready && (
          <span className={styles['ready']}>
            <Icon name="check" size={14} />
          </span>
        )}
      </div>

      {phase.name === 'uploading' || phase.name === 'checking' ? (
        <div className={styles['progress']} role="status">
          <div className={styles['progress-row']}>
            <span>
              {phase.name === 'uploading'
                ? t('editor.files.uploading', { percent: Math.round(phase.progress * 100) })
                : t('editor.files.checking')}
            </span>
            {phase.name === 'uploading' && (
              <button type="button" className={styles['link']} onClick={() => abort.current?.abort()}>
                {t('common.cancel')}
              </button>
            )}
          </div>
          <div className={styles['track']}>
            <div
              className={styles['bar']}
              style={{ width: `${phase.name === 'uploading' ? Math.max(2, phase.progress * 100) : 100}%` }}
            />
          </div>
        </div>
      ) : ready ? (
        <div className={styles['current']}>
          <Icon name="file" size={20} />
          <span className={styles['name']}>
            <span>{ready.fileName}</span>
            <span className={styles['size']}>{formatBytes(ready.sizeBytes, i18n.language)}</span>
          </span>
          {editable && (
            <span className={styles['actions']}>
              <Button variant="ghost" size="sm" onClick={() => input.current?.click()}>
                {t('editor.files.replace')}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                loading={removing}
                aria-label={t('editor.files.remove')}
                icon={<Icon name="trash" size={16} />}
                onClick={() => void remove()}
              />
            </span>
          )}
        </div>
      ) : (
        <>
          <p className={styles['hint']}>{hint}</p>
          {editable && (
            <Button variant="secondary" icon={<Icon name="upload" size={18} />} onClick={() => input.current?.click()}>
              {t('editor.files.choose')}
            </Button>
          )}
        </>
      )}

      <input ref={input} type="file" hidden onChange={onChoose} />
    </div>
  );
}

import type { FileKind } from '@corpus/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { endpoints } from '@/shared/api/endpoints';
import { errorMessage } from '@/shared/lib/error-message';
import { downloadFile } from '@/shared/telegram/telegram';
import { useToast } from '@/shared/ui/Toast';

/** Asks the API for a short-lived link and hands it to Telegram to download. */
export function useDownload(datasetId: string) {
  const { t } = useTranslation();
  const toast = useToast();
  const [busy, setBusy] = useState<FileKind | null>(null);

  async function download(kind: FileKind): Promise<void> {
    if (busy) return;
    setBusy(kind);
    try {
      const link = await endpoints.downloadLink(datasetId, kind);
      downloadFile(link.url, link.fileName);
      toast.info(t('dataset.downloadStarted'));
    } catch (error) {
      toast.error(errorMessage(error, t) || t('dataset.downloadFailed'));
    } finally {
      setBusy(null);
    }
  }

  return { download, busy };
}

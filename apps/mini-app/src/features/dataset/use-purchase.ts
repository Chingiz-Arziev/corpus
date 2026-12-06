import type { DatasetDetail } from '@corpus/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isApiError } from '@/shared/api/client';
import { endpoints } from '@/shared/api/endpoints';
import { keys } from '@/shared/api/query-client';
import { errorMessage } from '@/shared/lib/error-message';
import { openInvoice } from '@/shared/telegram/telegram';
import { useToast } from '@/shared/ui/Toast';

export type PurchasePhase = 'idle' | 'creating' | 'paying' | 'confirming';

const POLL_INTERVAL_MS = 1500;
const POLL_ATTEMPTS = 20;

const wait = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));

/**
 * Asks the server whether an order has been paid, until it has or time runs out.
 * The server learns about a payment from Telegram, a moment after the invoice
 * closes — so the answer of the invoice window itself is never taken as proof.
 */
async function waitForPayment(orderId: string): Promise<boolean> {
  for (let attempt = 0; attempt < POLL_ATTEMPTS; attempt += 1) {
    const order = await endpoints.order(orderId).catch(() => null);
    if (order?.status === 'paid') return true;
    if (order?.status === 'refunded') return false;
    await wait(POLL_INTERVAL_MS);
  }
  return false;
}

/** Buying a dataset with Telegram Stars, or claiming a free one. */
export function usePurchase(dataset: DatasetDetail) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [phase, setPhase] = useState<PurchasePhase>('idle');

  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: keys.dataset(dataset.id) }),
      queryClient.invalidateQueries({ queryKey: keys.purchases }),
      queryClient.invalidateQueries({ queryKey: keys.catalogAll }),
    ]);

  async function purchase(): Promise<void> {
    if (phase !== 'idle') return;
    setPhase('creating');
    try {
      const { order, invoiceLink } = await endpoints.createOrder(dataset.id);
      if (!invoiceLink) {
        await refresh();
        toast.success(t('dataset.claimDone'));
        return;
      }

      setPhase('paying');
      const status = await openInvoice(invoiceLink);
      if (status === 'cancelled') return;
      if (status === 'failed') {
        toast.error(t('dataset.paymentFailed'));
        return;
      }

      setPhase('confirming');
      const paid = await waitForPayment(order.id);
      await refresh();
      if (paid) toast.success(t('dataset.purchaseDone'));
      else toast.info(t('dataset.paymentPending'));
    } catch (error) {
      // "You already own this dataset": show the current state instead of an error.
      if (isApiError(error, 'conflict')) await refresh();
      else toast.error(errorMessage(error, t));
    } finally {
      setPhase('idle');
    }
  }

  return { purchase, phase };
}

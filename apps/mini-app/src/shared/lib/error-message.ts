import type { TFunction } from 'i18next';
import { isApiError } from '../api/client';

/** A sentence for the user explaining why a request failed. */
export function errorMessage(error: unknown, t: TFunction): string {
  if (!isApiError(error)) return t('errors.generic');
  switch (error.code) {
    case 'network_error':
      return t('errors.network');
    case 'not_found':
      return t('errors.notFound');
    case 'forbidden':
      return t('errors.forbidden');
    case 'rate_limited':
      return t('errors.rateLimited');
    case 'payment_unavailable':
      return t('errors.paymentUnavailable');
    case 'payload_too_large':
      return t('errors.tooLarge');
    case 'conflict':
      return t('errors.conflict');
    default:
      return t('errors.generic');
  }
}

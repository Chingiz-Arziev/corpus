import type { ApiErrorCode } from '@corpus/shared';

const STATUS_BY_CODE: Record<ApiErrorCode, number> = {
  validation_failed: 400,
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  payload_too_large: 413,
  rate_limited: 429,
  internal_error: 500,
  payment_unavailable: 503,
};

/**
 * The one error type services throw on purpose. The exception filter turns it
 * into `{ error: { code, message, details } }` with the matching HTTP status.
 */
export class AppError extends Error {
  readonly status: number;

  constructor(
    readonly code: ApiErrorCode,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'AppError';
    this.status = STATUS_BY_CODE[code];
  }

  static validation(message: string, details?: unknown): AppError {
    return new AppError('validation_failed', message, details);
  }

  static unauthorized(message = 'Authentication required'): AppError {
    return new AppError('unauthorized', message);
  }

  static forbidden(message = 'You are not allowed to do this'): AppError {
    return new AppError('forbidden', message);
  }

  static notFound(what = 'Resource'): AppError {
    return new AppError('not_found', `${what} not found`);
  }

  static conflict(message: string, details?: unknown): AppError {
    return new AppError('conflict', message, details);
  }
}

/** True for a Prisma unique-constraint violation, optionally on a given column. */
export function isUniqueViolation(error: unknown, field?: string): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const candidate = error as { code?: unknown; meta?: { target?: unknown } };
  if (candidate.code !== 'P2002') return false;
  if (!field) return true;
  return JSON.stringify(candidate.meta ?? {}).includes(field);
}

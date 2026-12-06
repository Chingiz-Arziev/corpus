import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  Logger,
} from '@nestjs/common';
import type { ApiErrorBody, ApiErrorCode } from '@corpus/shared';
import type { Request, Response } from 'express';
import { AppError } from './errors.js';

const CODE_BY_STATUS: Record<number, ApiErrorCode> = {
  400: 'validation_failed',
  401: 'unauthorized',
  403: 'forbidden',
  404: 'not_found',
  409: 'conflict',
  413: 'payload_too_large',
  429: 'rate_limited',
};

interface Normalised {
  status: number;
  code: ApiErrorCode;
  message: string;
  details?: unknown;
}

function normalise(exception: unknown): Normalised {
  if (exception instanceof AppError) {
    return {
      status: exception.status,
      code: exception.code,
      message: exception.message,
      details: exception.details,
    };
  }
  if (exception instanceof HttpException) {
    const status = exception.getStatus();
    if (status >= 500) {
      return { status, code: 'internal_error', message: 'Internal server error' };
    }
    return {
      status,
      code: CODE_BY_STATUS[status] ?? 'validation_failed',
      message: exception.message,
    };
  }
  // body-parser and similar middleware raise plain errors carrying a status.
  const status = (exception as { status?: unknown } | null)?.status;
  if (typeof status === 'number' && status >= 400 && status < 500) {
    return {
      status,
      code: CODE_BY_STATUS[status] ?? 'validation_failed',
      message: status === 413 ? 'Request body is too large' : 'Malformed request',
    };
  }
  return { status: 500, code: 'internal_error', message: 'Internal server error' };
}

/** Gives every failure the same JSON shape and keeps internals out of responses. */
@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger('ApiExceptionFilter');

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const response = http.getResponse<Response>();
    const request = http.getRequest<Request>();
    const error = normalise(exception);

    if (exception instanceof AppError && error.status >= 500) {
      // A deliberate "not available" answer, not a fault: no stack trace needed.
      this.logger.warn(`${request.method} ${request.originalUrl}: ${error.message}`);
    } else if (error.status >= 500) {
      this.logger.error(
        `${request.method} ${request.originalUrl} failed`,
        exception instanceof Error ? exception.stack : String(exception),
      );
    }
    if (response.headersSent) return;

    const body: ApiErrorBody = {
      error: {
        code: error.code,
        message: error.message,
        ...(error.details === undefined ? {} : { details: error.details }),
      },
    };
    response.status(error.status).json(body);
  }
}

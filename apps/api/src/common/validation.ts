import { StandardSchemaValidationPipe } from '@nestjs/common';
import { idSchema } from '@corpus/shared';
import { AppError } from './errors.js';

/**
 * Validates every `@Body({ schema })`, `@Query({ schema })` and
 * `@Param(name, { schema })` against its schema and reports failures in the
 * API's error shape.
 */
export function createValidationPipe(): StandardSchemaValidationPipe {
  return new StandardSchemaValidationPipe({
    exceptionFactory: (issues) =>
      AppError.validation(
        'Request validation failed',
        issues.map((issue) => ({
          path: (issue.path ?? [])
            .map((segment) =>
              typeof segment === 'object' && segment !== null ? segment.key : segment,
            )
            .join('.'),
          message: issue.message,
        })),
      ),
  });
}

/** `@Param('id', UUID_PARAM)` */
export const UUID_PARAM = { schema: idSchema } as const;

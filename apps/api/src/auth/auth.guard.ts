import {
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { UserRole } from '@corpus/shared';
import type { Request } from 'express';
import { AppError } from '../common/errors.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { TokensService } from './tokens.service.js';

export interface AuthUser {
  id: string;
  telegramId: bigint;
  role: UserRole;
}

type RequestWithUser = Request & { user?: AuthUser };

const PUBLIC_KEY = 'corpus:public';
const OPTIONAL_AUTH_KEY = 'corpus:optional-auth';
const ADMIN_ONLY_KEY = 'corpus:admin-only';

/** No authentication at all (webhooks, signed storage links, health). */
export const Public = () => SetMetadata(PUBLIC_KEY, true);
/** Anonymous access allowed; a token, when sent, must be valid. */
export const OptionalAuth = () => SetMetadata(OPTIONAL_AUTH_KEY, true);
export const AdminOnly = () => SetMetadata(ADMIN_ONLY_KEY, true);

/** The authenticated user. Use on routes that require a token. */
export const CurrentUser = createParamDecorator((_: unknown, context: ExecutionContext) => {
  const user = context.switchToHttp().getRequest<RequestWithUser>().user;
  if (!user) throw AppError.unauthorized();
  return user;
});

/** The authenticated user or null. Use with `@OptionalAuth()`. */
export const Viewer = createParamDecorator(
  (_: unknown, context: ExecutionContext) =>
    context.switchToHttp().getRequest<RequestWithUser>().user ?? null,
);

/**
 * Applied to every route. Routes are private unless marked otherwise, so a new
 * endpoint cannot be exposed by forgetting a decorator.
 *
 * The user row is read on each request: blocking an account or removing the
 * admin role takes effect immediately, not when the access token expires.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: TokensService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC_KEY, targets)) return true;

    const request = context.switchToHttp().getRequest<RequestWithUser>();
    const header = request.headers.authorization;
    const token = header?.startsWith('Bearer ') ? header.slice(7).trim() : null;

    if (!token) {
      if (this.reflector.getAllAndOverride<boolean>(OPTIONAL_AUTH_KEY, targets)) return true;
      throw AppError.unauthorized();
    }

    const userId = await this.tokens.verifyAccessToken(token);
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, telegramId: true, role: true, status: true },
    });
    if (!user) throw AppError.unauthorized();
    if (user.status !== 'active') throw AppError.forbidden('Account is blocked');

    if (
      this.reflector.getAllAndOverride<boolean>(ADMIN_ONLY_KEY, targets) &&
      user.role !== 'admin'
    ) {
      throw AppError.forbidden();
    }

    request.user = { id: user.id, telegramId: user.telegramId, role: user.role };
    return true;
  }
}

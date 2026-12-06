import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { AuthTokens } from '@corpus/shared';
import { jwtVerify, SignJWT } from 'jose';
import { AppError } from '../common/errors.js';
import { AppConfig } from '../config/app-config.js';
import { PrismaService } from '../prisma/prisma.service.js';

const ISSUER = 'corpus';
const AUDIENCE = 'corpus-api';

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

/**
 * Access tokens are short-lived JWTs. Refresh tokens are opaque random strings
 * stored only as SHA-256 hashes and rotated on every use.
 */
@Injectable()
export class TokensService {
  constructor(
    private readonly config: AppConfig,
    private readonly prisma: PrismaService,
  ) {}

  async signAccessToken(userId: string): Promise<string> {
    return new SignJWT({})
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(userId)
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setIssuedAt()
      .setExpirationTime(`${this.config.accessTokenTtlSeconds}s`)
      .sign(this.config.jwtSecret);
  }

  /** Returns the user id, or throws `unauthorized`. */
  async verifyAccessToken(token: string): Promise<string> {
    try {
      const { payload } = await jwtVerify(token, this.config.jwtSecret, {
        issuer: ISSUER,
        audience: AUDIENCE,
        algorithms: ['HS256'],
      });
      if (!payload.sub) throw new Error('missing subject');
      return payload.sub;
    } catch {
      throw AppError.unauthorized('Access token is invalid or expired');
    }
  }

  async issue(userId: string, familyId: string = randomUUID()): Promise<AuthTokens> {
    const refreshToken = randomBytes(32).toString('base64url');
    await this.prisma.session.create({
      data: {
        userId,
        familyId,
        tokenHash: hashToken(refreshToken),
        expiresAt: new Date(Date.now() + this.config.refreshTokenTtlDays * 86_400_000),
      },
    });
    return {
      accessToken: await this.signAccessToken(userId),
      refreshToken,
      expiresIn: this.config.accessTokenTtlSeconds,
    };
  }

  /**
   * Exchanges a refresh token for a new pair. A token works once; presenting one
   * that was already used means it leaked, so the whole family is revoked.
   */
  async rotate(refreshToken: string): Promise<{ userId: string; tokens: AuthTokens }> {
    const session = await this.prisma.session.findUnique({
      where: { tokenHash: hashToken(refreshToken) },
      include: { user: { select: { status: true } } },
    });
    if (!session) throw AppError.unauthorized('Refresh token is invalid');

    if (session.revokedAt) {
      await this.prisma.session.updateMany({
        where: { familyId: session.familyId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      throw AppError.unauthorized('Refresh token was already used');
    }
    if (session.expiresAt <= new Date()) throw AppError.unauthorized('Refresh token has expired');
    if (session.user.status !== 'active') throw AppError.forbidden('Account is blocked');

    // Conditional update: of two concurrent requests with the same token, one wins.
    const claimed = await this.prisma.session.updateMany({
      where: { id: session.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (claimed.count !== 1) throw AppError.unauthorized('Refresh token was already used');

    return { userId: session.userId, tokens: await this.issue(session.userId, session.familyId) };
  }

  async revoke(refreshToken: string): Promise<void> {
    await this.prisma.session.updateMany({
      where: { tokenHash: hashToken(refreshToken), revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }
}

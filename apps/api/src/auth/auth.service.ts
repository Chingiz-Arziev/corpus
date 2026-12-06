import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import type { AuthResponse, AuthTokens } from '@corpus/shared';
import { AppError } from '../common/errors.js';
import { AppConfig } from '../config/app-config.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { toMe } from '../users/users.service.js';
import { InitDataError, verifyInitData } from './telegram-init-data.js';
import { TokensService } from './tokens.service.js';

@Injectable()
export class AuthService implements OnApplicationBootstrap {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly config: AppConfig,
    private readonly prisma: PrismaService,
    private readonly tokens: TokensService,
  ) {}

  /** Makes the admin role in the database match ADMIN_TELEGRAM_IDS. */
  async onApplicationBootstrap(): Promise<void> {
    const adminIds = [...this.config.adminTelegramIds];
    const demoted = await this.prisma.user.updateMany({
      where: { role: 'admin', telegramId: { notIn: adminIds } },
      data: { role: 'user' },
    });
    const promoted = await this.prisma.user.updateMany({
      where: { role: 'user', telegramId: { in: adminIds } },
      data: { role: 'admin' },
    });
    if (demoted.count || promoted.count) {
      this.logger.log(`Admin roles synced: +${promoted.count} / -${demoted.count}`);
    }
  }

  async loginWithTelegram(initData: string): Promise<AuthResponse> {
    let verified;
    try {
      verified = verifyInitData(initData, this.config.bot.token, {
        maxAgeSeconds: this.config.initDataMaxAgeSeconds,
      });
    } catch (error) {
      if (error instanceof InitDataError) {
        // The reason is logged, not returned: a caller probing with forged data learns nothing.
        this.logger.warn(error.message);
        throw AppError.unauthorized('Telegram launch data is invalid or expired');
      }
      throw error;
    }

    const telegramId = BigInt(verified.user.id);
    const profile = {
      username: verified.user.username ?? null,
      firstName: verified.user.first_name,
      lastName: verified.user.last_name ?? null,
      photoUrl: verified.user.photo_url ?? null,
      languageCode: verified.user.language_code ?? null,
      role: this.config.adminTelegramIds.has(telegramId) ? ('admin' as const) : ('user' as const),
    };

    const user = await this.prisma.user.upsert({
      where: { telegramId },
      create: { telegramId, ...profile },
      update: profile,
      include: { wallet: true },
    });
    if (user.status !== 'active') throw AppError.forbidden('Account is blocked');

    const tokens = await this.tokens.issue(user.id);
    return { ...tokens, user: toMe(user) };
  }

  async refresh(refreshToken: string): Promise<AuthTokens> {
    return (await this.tokens.rotate(refreshToken)).tokens;
  }

  async logout(refreshToken: string): Promise<void> {
    await this.tokens.revoke(refreshToken);
  }
}

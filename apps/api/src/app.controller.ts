import { Controller, Get } from '@nestjs/common';
import type { EarningsOverview, Me, PublicConfig } from '@corpus/shared';
import { type AuthUser, CurrentUser, Public } from './auth/auth.guard.js';
import { AppConfig } from './config/app-config.js';
import { EarningsService } from './earnings/earnings.service.js';
import { PrismaService } from './prisma/prisma.service.js';
import { UsersService } from './users/users.service.js';

/** Small read-only endpoints that do not belong to a larger module. */
@Controller()
export class AppController {
  constructor(
    private readonly config: AppConfig,
    private readonly prisma: PrismaService,
    private readonly users: UsersService,
    private readonly earnings: EarningsService,
  ) {}

  @Get('health')
  @Public()
  async health(): Promise<{ status: 'ok' }> {
    await this.prisma.$queryRaw`SELECT 1`;
    return { status: 'ok' };
  }

  /** Settings the Mini App needs before the user signs in. */
  @Get('config')
  @Public()
  publicConfig(): PublicConfig {
    return {
      platformFeeBps: this.config.platformFeeBps,
      maxPriceStars: this.config.maxPriceStars,
      earningsHoldDays: this.config.earningsHoldDays,
      maxDataFileBytes: this.config.maxDataFileBytes,
      maxSampleFileBytes: this.config.maxSampleFileBytes,
      tonNetwork: this.config.ton.network,
      botUsername: this.config.bot.username,
      paymentsEnabled: this.config.bot.apiEnabled,
    };
  }

  @Get('me')
  me(@CurrentUser() user: AuthUser): Promise<Me> {
    return this.users.getMe(user.id);
  }

  @Get('me/earnings')
  myEarnings(@CurrentUser() user: AuthUser): Promise<EarningsOverview> {
    return this.earnings.overview(user);
  }
}

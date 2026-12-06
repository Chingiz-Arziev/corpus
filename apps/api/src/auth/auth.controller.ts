import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  type AuthResponse,
  type AuthTokens,
  type RefreshRequest,
  refreshRequestSchema,
  type TelegramAuthRequest,
  telegramAuthRequestSchema,
} from '@corpus/shared';
import { Public } from './auth.guard.js';
import { AuthService } from './auth.service.js';

@Controller('auth')
@Public()
@Throttle({ default: { limit: 20, ttl: 60_000 } })
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  /** Exchanges Mini App launch data for a session. */
  @Post('telegram')
  @HttpCode(200)
  telegram(
    @Body({ schema: telegramAuthRequestSchema }) body: TelegramAuthRequest,
  ): Promise<AuthResponse> {
    return this.auth.loginWithTelegram(body.initData);
  }

  @Post('refresh')
  @HttpCode(200)
  refresh(@Body({ schema: refreshRequestSchema }) body: RefreshRequest): Promise<AuthTokens> {
    return this.auth.refresh(body.refreshToken);
  }

  @Post('logout')
  @HttpCode(204)
  async logout(@Body({ schema: refreshRequestSchema }) body: RefreshRequest): Promise<void> {
    await this.auth.logout(body.refreshToken);
  }
}

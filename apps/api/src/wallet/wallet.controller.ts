import { Body, Controller, Delete, HttpCode, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  type Wallet,
  type WalletProofPayload,
  type WalletVerifyRequest,
  walletVerifyRequestSchema,
} from '@corpus/shared';
import { type AuthUser, CurrentUser } from '../auth/auth.guard.js';
import { WalletService } from './wallet.service.js';

@Controller('wallet')
@Throttle({ default: { limit: 30, ttl: 60_000 } })
export class WalletController {
  constructor(private readonly wallets: WalletService) {}

  @Post('proof-payload')
  @HttpCode(200)
  proofPayload(@CurrentUser() user: AuthUser): Promise<WalletProofPayload> {
    return this.wallets.createProofPayload(user.id);
  }

  @Post('verify')
  @HttpCode(200)
  verify(
    @CurrentUser() user: AuthUser,
    @Body({ schema: walletVerifyRequestSchema }) body: WalletVerifyRequest,
  ): Promise<Wallet> {
    return this.wallets.verifyAndLink(user.id, body);
  }

  @Delete()
  @HttpCode(204)
  async unlink(@CurrentUser() user: AuthUser): Promise<void> {
    await this.wallets.unlink(user.id);
  }
}

import { randomBytes } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import type { Wallet as WalletDto, WalletProofPayload, WalletVerifyRequest } from '@corpus/shared';
import { AuditService } from '../audit/audit.service.js';
import { AppError, isUniqueViolation } from '../common/errors.js';
import { AppConfig } from '../config/app-config.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { toWalletDto } from '../users/users.service.js';
import { TonCenterClient } from './ton-center.client.js';
import { TonProofError, verifyTonProof } from './ton-proof.js';
import { WALLET_TG_TRAMPOLINE_CODE_HASH } from './wallet-keys.js';

/** Wallets whose key is read from the chain: only Telegram's built-in wallet. */
const ON_CHAIN_KEY_WALLETS: ReadonlySet<string> = new Set([WALLET_TG_TRAMPOLINE_CODE_HASH]);

@Injectable()
export class WalletService {
  private readonly logger = new Logger(WalletService.name);

  constructor(
    private readonly config: AppConfig,
    private readonly prisma: PrismaService,
    private readonly tonCenter: TonCenterClient,
    private readonly audit: AuditService,
  ) {}

  /** Issues the single-use value the wallet will sign. */
  async createProofPayload(userId: string): Promise<WalletProofPayload> {
    const now = Date.now();
    const expiresAt = new Date(now + this.config.ton.proofMaxAgeSeconds * 1000);
    const payload = randomBytes(32).toString('hex');

    await this.prisma.$transaction([
      this.prisma.walletProofNonce.deleteMany({
        where: { userId, expiresAt: { lt: new Date(now - 86_400_000) } },
      }),
      this.prisma.walletProofNonce.create({ data: { userId, payload, expiresAt } }),
    ]);
    return { payload, expiresAt: expiresAt.toISOString() };
  }

  async verifyAndLink(userId: string, request: WalletVerifyRequest): Promise<WalletDto> {
    const nonce = await this.prisma.walletProofNonce.findUnique({
      where: { payload: request.proof.payload },
    });
    if (!nonce || nonce.userId !== userId || nonce.usedAt || nonce.expiresAt <= new Date()) {
      throw AppError.validation('Wallet proof rejected', { reason: 'unknown_or_expired_payload' });
    }

    let verified;
    try {
      verified = await verifyTonProof(request, {
        network: this.config.ton.network,
        domain: this.config.ton.proofDomain,
        maxAgeSeconds: this.config.ton.proofMaxAgeSeconds,
        onChain: { codeHashes: ON_CHAIN_KEY_WALLETS, resolver: this.tonCenter },
      });
    } catch (error) {
      if (error instanceof TonProofError) {
        this.logger.warn(`${error.message} (user ${userId})`);
        throw AppError.validation('Wallet proof rejected', { reason: error.reason });
      }
      throw error;
    }

    try {
      const wallet = await this.prisma.$transaction(async (tx) => {
        // Consuming the nonce inside the transaction makes a proof usable once,
        // even if the same request is sent twice at the same moment.
        const consumed = await tx.walletProofNonce.updateMany({
          where: { id: nonce.id, usedAt: null, expiresAt: { gt: new Date() } },
          data: { usedAt: new Date() },
        });
        if (consumed.count !== 1) {
          throw AppError.validation('Wallet proof rejected', { reason: 'payload_already_used' });
        }

        await tx.wallet.deleteMany({ where: { userId } });
        const created = await tx.wallet.create({
          data: {
            userId,
            network: this.config.ton.network,
            address: verified.rawAddress,
            publicKey: verified.publicKey.toString('hex'),
            verifiedAt: new Date(),
          },
        });
        await this.audit.record(
          {
            actorId: userId,
            action: 'wallet.linked',
            entityType: 'wallet',
            entityId: created.id,
            metadata: { address: verified.rawAddress, walletVersion: verified.walletVersion },
          },
          tx,
        );
        return created;
      });
      return toWalletDto(wallet);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw AppError.conflict('This wallet is already linked to another account');
      }
      throw error;
    }
  }

  async unlink(userId: string): Promise<void> {
    const removed = await this.prisma.wallet.deleteMany({ where: { userId } });
    if (removed.count > 0) {
      await this.audit.record({
        actorId: userId,
        action: 'wallet.unlinked',
        entityType: 'user',
        entityId: userId,
      });
    }
  }
}

import { Injectable } from '@nestjs/common';
import type { Me, Seller, Wallet as WalletDto } from '@corpus/shared';
import { Address } from '@ton/core';
import { AppError } from '../common/errors.js';
import type { User, Wallet } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';

export function toWalletDto(wallet: Wallet): WalletDto {
  return {
    // Non-bounceable: the form wallets display to their owner and the safe one
    // for plain transfers to an account that may not be deployed yet.
    address: Address.parse(wallet.address).toString({
      bounceable: false,
      urlSafe: true,
      testOnly: wallet.network === 'testnet',
    }),
    rawAddress: wallet.address,
    network: wallet.network,
    verifiedAt: wallet.verifiedAt.toISOString(),
  };
}

export function toMe(user: User & { wallet: Wallet | null }): Me {
  return {
    id: user.id,
    telegramId: user.telegramId.toString(),
    username: user.username,
    firstName: user.firstName,
    lastName: user.lastName,
    photoUrl: user.photoUrl,
    languageCode: user.languageCode,
    role: user.role,
    wallet: user.wallet ? toWalletDto(user.wallet) : null,
    createdAt: user.createdAt.toISOString(),
  };
}

export function toSeller(user: Pick<User, 'id' | 'firstName' | 'lastName' | 'username'>): Seller {
  return {
    id: user.id,
    displayName: [user.firstName, user.lastName].filter(Boolean).join(' '),
    username: user.username,
  };
}

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  async getMe(userId: string): Promise<Me> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { wallet: true },
    });
    if (!user) throw AppError.unauthorized();
    return toMe(user);
  }
}

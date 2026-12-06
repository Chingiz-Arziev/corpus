import { Injectable, Logger } from '@nestjs/common';
import type { Order as OrderDto } from '@corpus/shared';
import type { AuthUser } from '../auth/auth.guard.js';
import { AuditService } from '../audit/audit.service.js';
import { AppError, isUniqueViolation } from '../common/errors.js';
import { AppConfig } from '../config/app-config.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { TelegramApiError, TelegramBotClient } from '../telegram/bot-api.client.js';
import { BOT_TEXTS, pickLanguage } from '../telegram/bot-texts.js';
import { BotService } from '../telegram/bot.service.js';
import { orderIdFromPayload, OrdersService, toOrderDto } from './orders.service.js';

export interface PreCheckoutQuery {
  id: string;
  fromTelegramId: number;
  languageCode?: string;
  currency: string;
  totalAmount: number;
  invoicePayload: string;
}

export interface SuccessfulPayment {
  fromTelegramId: number;
  currency: string;
  totalAmount: number;
  invoicePayload: string;
  telegramChargeId: string;
}

export type FulfilmentResult = 'fulfilled' | 'already_fulfilled' | 'rejected';

/**
 * The two Telegram callbacks that move money, and refunds.
 *
 * Access to a paid dataset is granted in exactly one place — `fulfil` — and only
 * on Telegram's own `successful_payment` message. Nothing the Mini App reports
 * about a payment is ever taken as proof.
 */
@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(
    private readonly config: AppConfig,
    private readonly prisma: PrismaService,
    private readonly orders: OrdersService,
    private readonly bot: TelegramBotClient,
    private readonly notifications: BotService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Last check before Telegram charges the buyer. Returns null to approve, or the
   * message Telegram shows to the buyer when the charge is refused.
   */
  async checkBeforeCharge(query: PreCheckoutQuery): Promise<string | null> {
    const texts = BOT_TEXTS[pickLanguage(query.languageCode)].checkout;

    const orderId = orderIdFromPayload(query.invoicePayload);
    if (!orderId) return texts.mismatch;
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: { buyer: { select: { telegramId: true } }, dataset: { select: { status: true } } },
    });
    if (!order) return texts.mismatch;

    // An invoice link can be forwarded; only the buyer it was made for may pay it.
    if (order.buyer.telegramId !== BigInt(query.fromTelegramId)) return texts.mismatch;
    if (query.currency !== 'XTR' || query.totalAmount !== order.priceStars) return texts.mismatch;
    if (order.status !== 'pending' || order.expiresAt <= new Date()) return texts.expired;
    if (order.dataset.status !== 'published') return texts.unavailable;

    const owned = await this.prisma.purchase.count({
      where: { userId: order.buyerId, datasetId: order.datasetId, status: 'active' },
    });
    if (owned > 0) return texts.alreadyOwned;

    return null;
  }

  /**
   * Records a payment Telegram has taken and opens access.
   *
   * Telegram may deliver the same message more than once. The order moves to
   * `paid` through a conditional update and the charge id is unique, so a repeat
   * finds nothing left to do: one payment, one purchase, one earning.
   */
  async fulfil(payment: SuccessfulPayment): Promise<FulfilmentResult> {
    const orderId = orderIdFromPayload(payment.invoicePayload);
    const order = orderId ? await this.prisma.order.findUnique({ where: { id: orderId } }) : null;

    if (!order) {
      this.logger.error(`Payment ${payment.telegramChargeId} names an unknown order`);
      await this.audit.record({
        actorId: null,
        action: 'payment.unmatched',
        entityType: 'payment',
        entityId: payment.telegramChargeId,
        metadata: { payload: payment.invoicePayload, totalAmount: payment.totalAmount },
      });
      return 'rejected';
    }
    if (order.telegramChargeId === payment.telegramChargeId) return 'already_fulfilled';

    if (payment.currency !== 'XTR' || payment.totalAmount !== order.priceStars) {
      // Cannot happen with an invoice we issued; if it does, a person must look at it.
      this.logger.error(`Payment ${payment.telegramChargeId} does not match order ${order.id}`);
      await this.audit.record({
        actorId: null,
        action: 'payment.mismatch',
        entityType: 'order',
        entityId: order.id,
        metadata: {
          telegramChargeId: payment.telegramChargeId,
          currency: payment.currency,
          totalAmount: payment.totalAmount,
          expected: order.priceStars,
        },
      });
      return 'rejected';
    }

    const now = new Date();
    let outcome: 'fulfilled' | 'already_fulfilled' | 'settled_elsewhere' | 'duplicate_purchase';
    try {
      outcome = await this.prisma.$transaction(async (tx) => {
        // Money has already moved, so an order that expired meanwhile is still honoured.
        const claimed = await tx.order.updateMany({
          where: { id: order.id, status: { in: ['pending', 'expired'] } },
          data: { status: 'paid', paidAt: now, telegramChargeId: payment.telegramChargeId },
        });
        if (claimed.count !== 1) {
          // Either a second delivery of this same message arrived while the first
          // was being processed, or the order was settled by a different charge.
          const settled = await tx.order.findUniqueOrThrow({ where: { id: order.id } });
          return settled.telegramChargeId === payment.telegramChargeId
            ? 'already_fulfilled'
            : 'settled_elsewhere';
        }

        const paid = await tx.order.findUniqueOrThrow({ where: { id: order.id } });
        if (!(await this.orders.grantAccess(tx, paid))) return 'duplicate_purchase';

        await tx.earning.create({
          data: {
            sellerId: paid.sellerId,
            datasetId: paid.datasetId,
            orderId: paid.id,
            grossStars: paid.priceStars,
            feeStars: paid.feeStars,
            netStars: paid.netStars,
            availableAt: new Date(now.getTime() + this.config.earningsHoldDays * 86_400_000),
          },
        });
        return 'fulfilled';
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        // A concurrent delivery of this same message may have won the race.
        const current = await this.prisma.order.findUnique({ where: { id: order.id } });
        if (current?.telegramChargeId === payment.telegramChargeId) return 'already_fulfilled';
      }
      throw error;
    }

    if (outcome === 'already_fulfilled') return 'already_fulfilled';
    if (outcome !== 'fulfilled') {
      // The buyer was charged for something they already have: either this order
      // was settled by another charge, or they paid two orders for one dataset.
      await this.returnDuplicateCharge(order.id, payment, outcome);
      return 'rejected';
    }

    const dataset = await this.prisma.dataset.findUnique({
      where: { id: order.datasetId },
      select: { title: true },
    });
    const title = dataset?.title ?? '';
    await this.notifications.notify(order.buyerId, (t) => t.purchased(title), {
      withOpenButton: true,
    });
    await this.notifications.notify(order.sellerId, (t) =>
      t.sold(title, order.netStars, this.config.earningsHoldDays),
    );
    return 'fulfilled';
  }

  /**
   * Refunds a charge that bought nothing. If Telegram cannot be reached the case
   * is left in the audit log for an administrator.
   */
  private async returnDuplicateCharge(
    orderId: string,
    payment: SuccessfulPayment,
    cause: 'settled_elsewhere' | 'duplicate_purchase',
  ): Promise<void> {
    let refunded: boolean;
    try {
      await this.bot.refundStarPayment(BigInt(payment.fromTelegramId), payment.telegramChargeId);
      refunded = true;
    } catch (error) {
      refunded = error instanceof TelegramApiError && /ALREADY_REFUNDED/i.test(error.description);
      if (!refunded) this.logger.error(`Automatic refund of ${payment.telegramChargeId} failed`);
    }
    if (refunded && cause === 'duplicate_purchase') {
      await this.prisma.order.updateMany({
        where: { id: orderId, status: 'paid', telegramChargeId: payment.telegramChargeId },
        data: { status: 'refunded', refundedAt: new Date(), refundReason: 'Duplicate purchase' },
      });
    }
    await this.audit.record({
      actorId: null,
      action: refunded ? 'payment.duplicate_refunded' : 'payment.needs_manual_refund',
      entityType: 'order',
      entityId: orderId,
      metadata: {
        cause,
        telegramChargeId: payment.telegramChargeId,
        totalAmount: payment.totalAmount,
      },
    });
  }

  /**
   * Returns the Stars to the buyer, withdraws access and cancels the seller's
   * earning. Safe to repeat: Telegram refuses a second refund of the same charge,
   * and that refusal is treated as "already done".
   */
  async refund(admin: AuthUser, orderId: string, reason: string): Promise<OrderDto> {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: { buyer: { select: { telegramId: true } }, earning: true, dataset: true },
    });
    if (!order) throw AppError.notFound('Order');
    if (order.status === 'refunded') return toOrderDto(order);
    if (order.status !== 'paid' || !order.telegramChargeId) {
      throw AppError.conflict('Only paid orders can be refunded');
    }
    if (order.earning?.status === 'paid_out') {
      throw AppError.conflict('The seller has already been paid for this order');
    }

    try {
      await this.bot.refundStarPayment(order.buyer.telegramId, order.telegramChargeId);
    } catch (error) {
      const alreadyRefunded =
        error instanceof TelegramApiError && /ALREADY_REFUNDED/i.test(error.description);
      if (!alreadyRefunded) throw error;
    }

    const now = new Date();
    const refunded = await this.prisma.$transaction(async (tx) => {
      const changed = await tx.order.updateMany({
        where: { id: order.id, status: 'paid' },
        data: { status: 'refunded', refundedAt: now, refundReason: reason },
      });
      if (changed.count === 1) {
        await tx.purchase.updateMany({
          where: { orderId: order.id, status: 'active' },
          data: { status: 'revoked', revokedAt: now },
        });
        await tx.earning.updateMany({
          where: { orderId: order.id, status: { in: ['pending', 'available'] } },
          data: { status: 'reversed' },
        });
        await tx.dataset.updateMany({
          where: { id: order.datasetId, salesCount: { gt: 0 } },
          data: { salesCount: { decrement: 1 } },
        });
        await this.audit.record(
          {
            actorId: admin.id,
            action: 'order.refunded',
            entityType: 'order',
            entityId: order.id,
            metadata: { reason, priceStars: order.priceStars },
          },
          tx,
        );
      }
      return tx.order.findUniqueOrThrow({ where: { id: order.id } });
    });

    await this.notifications.notify(order.buyerId, (t) =>
      t.refunded(order.dataset.title, order.priceStars),
    );
    return toOrderDto(refunded);
  }
}

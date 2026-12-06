import { Injectable } from '@nestjs/common';
import {
  type CreateOrderResponse,
  type Order as OrderDto,
  type Purchase as PurchaseDto,
  splitSale,
} from '@corpus/shared';
import type { AuthUser } from '../auth/auth.guard.js';
import { AuditService } from '../audit/audit.service.js';
import { AppError, isUniqueViolation } from '../common/errors.js';
import { AppConfig } from '../config/app-config.js';
import { datasetInclude, toSummary } from '../datasets/dataset.mappers.js';
import type { Order } from '../generated/prisma/client.js';
import { PrismaService, type Tx } from '../prisma/prisma.service.js';
import { TelegramBotClient } from '../telegram/bot-api.client.js';

/** Telegram limits: invoice title 1–32 characters, description 1–255. */
const INVOICE_TITLE_MAX = 32;
const INVOICE_DESCRIPTION_MAX = 255;

const clip = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;

export const invoicePayloadFor = (orderId: string) => `order:${orderId}`;

/** Returns the order id carried by an invoice payload, or null if it is not ours. */
export function orderIdFromPayload(payload: string): string | null {
  const match = /^order:([0-9a-f-]{36})$/i.exec(payload);
  return match?.[1] ?? null;
}

export function toOrderDto(order: Order): OrderDto {
  return {
    id: order.id,
    datasetId: order.datasetId,
    status: order.status,
    priceStars: order.priceStars,
    createdAt: order.createdAt.toISOString(),
    expiresAt: order.expiresAt.toISOString(),
    paidAt: order.paidAt?.toISOString() ?? null,
  };
}

@Injectable()
export class OrdersService {
  constructor(
    private readonly config: AppConfig,
    private readonly prisma: PrismaService,
    private readonly bot: TelegramBotClient,
    private readonly audit: AuditService,
  ) {}

  /**
   * Starts a purchase. A free dataset is granted at once; a paid one produces an
   * order and a Telegram Stars invoice, and access follows only when Telegram
   * reports the payment (see PaymentsService).
   */
  async create(user: AuthUser, datasetId: string): Promise<CreateOrderResponse> {
    const dataset = await this.prisma.dataset.findUnique({ where: { id: datasetId } });
    if (!dataset || dataset.status !== 'published') throw AppError.notFound('Dataset');
    if (dataset.sellerId === user.id) {
      throw AppError.conflict('You cannot buy your own dataset');
    }
    const owned = await this.prisma.purchase.count({
      where: { userId: user.id, datasetId, status: 'active' },
    });
    if (owned > 0) throw AppError.conflict('You already own this dataset');

    const now = new Date();
    const split = splitSale(dataset.priceStars, this.config.platformFeeBps);

    if (dataset.priceStars === 0) {
      try {
        const order = await this.prisma.$transaction(async (tx) => {
          const created = await tx.order.create({
            data: {
              buyerId: user.id,
              sellerId: dataset.sellerId,
              datasetId,
              status: 'paid',
              priceStars: 0,
              feeStars: 0,
              netStars: 0,
              expiresAt: now,
              paidAt: now,
            },
          });
          if (!(await this.grantAccess(tx, created))) {
            throw AppError.conflict('You already own this dataset');
          }
          return created;
        });
        return { order: toOrderDto(order), invoiceLink: null };
      } catch (error) {
        // Two simultaneous claims: the second one loses on the unique purchase row.
        if (isUniqueViolation(error)) throw AppError.conflict('You already own this dataset');
        throw error;
      }
    }

    if (!this.bot.enabled) {
      throw new AppError('payment_unavailable', 'Payments are not configured on this server');
    }

    // Reuse an open order at the same price instead of piling up duplicates when
    // the buyer taps Buy more than once.
    const order =
      (await this.prisma.order.findFirst({
        where: {
          buyerId: user.id,
          datasetId,
          status: 'pending',
          priceStars: dataset.priceStars,
          expiresAt: { gt: new Date(now.getTime() + 60_000) },
        },
        orderBy: { createdAt: 'desc' },
      })) ??
      (await this.prisma.order.create({
        data: {
          buyerId: user.id,
          sellerId: dataset.sellerId,
          datasetId,
          status: 'pending',
          priceStars: split.grossStars,
          feeStars: split.feeStars,
          netStars: split.netStars,
          expiresAt: new Date(now.getTime() + this.config.orderTtlMinutes * 60_000),
        },
      }));

    const invoiceLink = await this.bot.createStarsInvoiceLink({
      title: clip(dataset.title, INVOICE_TITLE_MAX),
      description: clip(dataset.summary || dataset.title, INVOICE_DESCRIPTION_MAX),
      payload: invoicePayloadFor(order.id),
      amountStars: order.priceStars,
    });
    return { order: toOrderDto(order), invoiceLink };
  }

  /**
   * Gives the buyer of a settled order the right to download. Returns false, and
   * changes nothing, when the buyer already holds an active purchase of the
   * dataset. The purchase row is unique per buyer and dataset, so after a refund
   * it is revived rather than duplicated.
   */
  async grantAccess(tx: Tx, order: Order): Promise<boolean> {
    const key = { userId: order.buyerId, datasetId: order.datasetId };
    const existing = await tx.purchase.findUnique({ where: { userId_datasetId: key } });
    if (existing?.status === 'active') return false;

    if (existing) {
      await tx.purchase.update({
        where: { id: existing.id },
        data: {
          orderId: order.id,
          priceStars: order.priceStars,
          status: 'active',
          revokedAt: null,
          createdAt: new Date(),
        },
      });
    } else {
      await tx.purchase.create({
        data: { ...key, orderId: order.id, priceStars: order.priceStars },
      });
    }
    await tx.dataset.update({
      where: { id: order.datasetId },
      data: { salesCount: { increment: 1 } },
    });
    await this.audit.record(
      {
        actorId: order.priceStars === 0 ? order.buyerId : null,
        action: order.priceStars === 0 ? 'order.claimed_free' : 'order.paid',
        entityType: 'order',
        entityId: order.id,
        metadata: { datasetId: order.datasetId, priceStars: order.priceStars },
      },
      tx,
    );
    return true;
  }

  async get(user: AuthUser, id: string): Promise<OrderDto> {
    const order = await this.prisma.order.findUnique({ where: { id } });
    if (!order || order.buyerId !== user.id) throw AppError.notFound('Order');
    return toOrderDto(order);
  }

  async listPurchases(user: AuthUser): Promise<PurchaseDto[]> {
    const purchases = await this.prisma.purchase.findMany({
      where: { userId: user.id, status: 'active' },
      orderBy: { createdAt: 'desc' },
      include: { dataset: { include: datasetInclude } },
    });
    return purchases.map((purchase) => ({
      id: purchase.id,
      priceStars: purchase.priceStars,
      purchasedAt: purchase.createdAt.toISOString(),
      dataset: toSummary(purchase.dataset),
    }));
  }

  /** Marks unpaid orders past their deadline. Run periodically. */
  async expireStale(now = new Date()): Promise<number> {
    const result = await this.prisma.order.updateMany({
      where: { status: 'pending', expiresAt: { lte: now } },
      data: { status: 'expired' },
    });
    return result.count;
  }
}

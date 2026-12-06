import { Injectable } from '@nestjs/common';
import type {
  AdminOrder,
  adminOrderQuerySchema,
  adminDatasetQuerySchema,
  AdminStats,
  AdminUser,
  adminUserQuerySchema,
  DatasetDetail,
  DatasetStatus,
  DatasetSummary,
  Page,
} from '@corpus/shared';
import type { z } from 'zod';
import type { AuthUser } from '../auth/auth.guard.js';
import { AuditService } from '../audit/audit.service.js';
import { decodeCursor, toPage } from '../common/cursor.js';
import { AppError } from '../common/errors.js';
import { likeLiteral } from '../common/search.js';
import { AppConfig } from '../config/app-config.js';
import { datasetInclude, toDetail, toSummary } from '../datasets/dataset.mappers.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { BotService } from '../telegram/bot.service.js';
import { toSeller } from '../users/users.service.js';

type DatasetQuery = z.output<typeof adminDatasetQuerySchema>;
type OrderQuery = z.output<typeof adminOrderQuerySchema>;
type UserQuery = z.output<typeof adminUserQuerySchema>;

const person = { select: { id: true, firstName: true, lastName: true, username: true, telegramId: true } };

const USER_COUNTS = {
  _count: { select: { datasets: { where: { status: 'published' as const } } } },
};

function toAdminUser(user: {
  id: string;
  telegramId: bigint;
  username: string | null;
  firstName: string;
  lastName: string | null;
  role: AdminUser['role'];
  status: AdminUser['status'];
  createdAt: Date;
  _count: { datasets: number };
}): AdminUser {
  return {
    ...toSeller(user),
    telegramId: user.telegramId.toString(),
    role: user.role,
    status: user.status,
    createdAt: user.createdAt.toISOString(),
    datasetsPublished: user._count.datasets,
  };
}

@Injectable()
export class AdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly bot: BotService,
    private readonly config: AppConfig,
  ) {}

  /** Listings in a given status, oldest first, so the review queue is first in, first out. */
  async listDatasets(query: DatasetQuery): Promise<Page<DatasetSummary>> {
    const cursor = decodeCursor(query.cursor);
    const rows = await this.prisma.dataset.findMany({
      where: {
        status: query.status,
        ...(cursor ? { OR: [{ updatedAt: { gt: new Date(String(cursor.k)) } }, { updatedAt: new Date(String(cursor.k)), id: { gt: cursor.id } }] } : {}),
      },
      orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
      take: query.limit + 1,
      include: datasetInclude,
    });
    return toPage(
      rows,
      query.limit,
      (row) => ({ k: row.updatedAt.toISOString(), id: row.id }),
      toSummary,
    );
  }

  async approve(admin: AuthUser, id: string): Promise<DatasetDetail> {
    const dataset = await this.decide(admin, id, ['pending_review'], 'published', null);
    await this.bot.notify(dataset.seller.id, (t) => t.approved(dataset.title), {
      withOpenButton: true,
    });
    return dataset;
  }

  async reject(admin: AuthUser, id: string, reason: string): Promise<DatasetDetail> {
    const dataset = await this.decide(admin, id, ['pending_review'], 'rejected', reason);
    await this.bot.notify(dataset.seller.id, (t) => t.rejected(dataset.title, reason));
    return dataset;
  }

  /** Takes a listing off the catalog and withholds its file from buyers. */
  async block(admin: AuthUser, id: string, reason: string): Promise<DatasetDetail> {
    const dataset = await this.decide(
      admin,
      id,
      ['published', 'unlisted', 'pending_review'],
      'blocked',
      reason,
    );
    await this.bot.notify(dataset.seller.id, (t) => t.blocked(dataset.title, reason));
    return dataset;
  }

  private async decide(
    admin: AuthUser,
    id: string,
    from: DatasetStatus[],
    to: DatasetStatus,
    reason: string | null,
  ): Promise<DatasetDetail> {
    const dataset = await this.prisma.$transaction(async (tx) => {
      const current = await tx.dataset.findUnique({ where: { id } });
      if (!current) throw AppError.notFound('Dataset');
      if (!from.includes(current.status)) {
        throw AppError.conflict(`A listing that is "${current.status}" cannot become "${to}"`);
      }
      // Conditional on the status read above: two moderators cannot both decide.
      const changed = await tx.dataset.updateMany({
        where: { id, status: current.status },
        data: {
          status: to,
          rejectionReason: reason,
          // The first publication dates the listing; re-approval keeps its place.
          ...(to === 'published' && !current.publishedAt ? { publishedAt: new Date() } : {}),
        },
      });
      if (changed.count !== 1) throw AppError.conflict('The listing was changed by someone else');
      await this.audit.record(
        {
          actorId: admin.id,
          action: `dataset.${to}`,
          entityType: 'dataset',
          entityId: id,
          metadata: { from: current.status, ...(reason ? { reason } : {}) },
        },
        tx,
      );
      return tx.dataset.findUniqueOrThrow({ where: { id }, include: datasetInclude });
    });
    return toDetail(dataset, { isSeller: false, purchased: false, canDownload: true });
  }

  /** Orders that involved money, newest first: where refund requests are looked up. */
  async listOrders(query: OrderQuery): Promise<Page<AdminOrder>> {
    const cursor = decodeCursor(query.cursor);
    const before = cursor ? new Date(String(cursor.k)) : null;
    const rows = await this.prisma.order.findMany({
      where: {
        status: query.status,
        priceStars: { gt: 0 },
        ...(cursor && before
          ? { OR: [{ createdAt: { lt: before } }, { createdAt: before, id: { lt: cursor.id } }] }
          : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
      include: {
        buyer: person,
        seller: person,
        dataset: { select: { title: true } },
        earning: { select: { status: true } },
      },
    });
    return toPage(
      rows,
      query.limit,
      (row) => ({ k: row.createdAt.toISOString(), id: row.id }),
      (row) => ({
        id: row.id,
        datasetId: row.datasetId,
        datasetTitle: row.dataset.title,
        status: row.status,
        priceStars: row.priceStars,
        feeStars: row.feeStars,
        netStars: row.netStars,
        createdAt: row.createdAt.toISOString(),
        expiresAt: row.expiresAt.toISOString(),
        paidAt: row.paidAt?.toISOString() ?? null,
        refundedAt: row.refundedAt?.toISOString() ?? null,
        refundReason: row.refundReason,
        buyer: { ...toSeller(row.buyer), telegramId: row.buyer.telegramId.toString() },
        seller: toSeller(row.seller),
        earningStatus: row.earning?.status ?? null,
      }),
    );
  }

  /** Accounts, newest first; `q` matches part of a name or username, or a whole Telegram id. */
  async listUsers(query: UserQuery): Promise<Page<AdminUser>> {
    const cursor = decodeCursor(query.cursor);
    const before = cursor ? new Date(String(cursor.k)) : null;
    const text = query.q ?? '';
    const contains = { contains: likeLiteral(text.replace(/^@/, '')), mode: 'insensitive' as const };
    const rows = await this.prisma.user.findMany({
      where: {
        ...(query.status ? { status: query.status } : {}),
        AND: [
          text
            ? {
                OR: [
                  { username: contains },
                  { firstName: contains },
                  { lastName: contains },
                  ...(/^\d{1,18}$/.test(text) ? [{ telegramId: BigInt(text) }] : []),
                ],
              }
            : {},
          cursor && before
            ? { OR: [{ createdAt: { lt: before } }, { createdAt: before, id: { lt: cursor.id } }] }
            : {},
        ],
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
      include: USER_COUNTS,
    });
    return toPage(rows, query.limit, (row) => ({ k: row.createdAt.toISOString(), id: row.id }), toAdminUser);
  }

  /**
   * Shuts an account out: it can no longer sign in, its sessions end, and its
   * listings leave the catalog. People who already bought from it keep their files.
   */
  async blockUser(admin: AuthUser, id: string, reason: string): Promise<AdminUser> {
    const user = await this.prisma.$transaction(async (tx) => {
      const current = await tx.user.findUnique({ where: { id } });
      if (!current) throw AppError.notFound('User');
      if (current.role === 'admin' || this.config.adminTelegramIds.has(current.telegramId)) {
        throw AppError.forbidden('An administrator cannot be blocked');
      }
      const changed = await tx.user.updateMany({
        where: { id, status: 'active' },
        data: { status: 'blocked' },
      });
      if (changed.count !== 1) throw AppError.conflict('The account is already blocked');

      await tx.session.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
      const unlisted = await tx.dataset.updateMany({
        where: { sellerId: id, status: 'published' },
        data: { status: 'unlisted' },
      });
      await this.audit.record(
        {
          actorId: admin.id,
          action: 'user.blocked',
          entityType: 'user',
          entityId: id,
          metadata: { reason, listingsUnlisted: unlisted.count },
        },
        tx,
      );
      return tx.user.findUniqueOrThrow({ where: { id }, include: USER_COUNTS });
    });
    return toAdminUser(user);
  }

  /** Lets the account sign in again. Its listings stay off the catalog until the seller relists them. */
  async unblockUser(admin: AuthUser, id: string): Promise<AdminUser> {
    const user = await this.prisma.$transaction(async (tx) => {
      const changed = await tx.user.updateMany({
        where: { id, status: 'blocked' },
        data: { status: 'active' },
      });
      if (changed.count !== 1) {
        const exists = await tx.user.findUnique({ where: { id }, select: { id: true } });
        throw exists ? AppError.conflict('The account is not blocked') : AppError.notFound('User');
      }
      await this.audit.record(
        { actorId: admin.id, action: 'user.unblocked', entityType: 'user', entityId: id },
        tx,
      );
      return tx.user.findUniqueOrThrow({ where: { id }, include: USER_COUNTS });
    });
    return toAdminUser(user);
  }

  async stats(): Promise<AdminStats> {
    const [users, datasetsPublished, datasetsPendingReview, paid] = await Promise.all([
      this.prisma.user.count(),
      this.prisma.dataset.count({ where: { status: 'published' } }),
      this.prisma.dataset.count({ where: { status: 'pending_review' } }),
      this.prisma.order.aggregate({
        where: { status: 'paid', priceStars: { gt: 0 } },
        _count: true,
        _sum: { priceStars: true, feeStars: true },
      }),
    ]);
    return {
      users,
      datasetsPublished,
      datasetsPendingReview,
      ordersPaid: paid._count,
      grossStars: paid._sum.priceStars ?? 0,
      feeStars: paid._sum.feeStars ?? 0,
    };
  }
}

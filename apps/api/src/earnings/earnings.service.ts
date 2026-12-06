import { Injectable } from '@nestjs/common';
import type { EarningsOverview, EarningStatus } from '@corpus/shared';
import type { AuthUser } from '../auth/auth.guard.js';
import { PrismaService } from '../prisma/prisma.service.js';

/** How many recent earnings the overview lists. */
const RECENT_LIMIT = 50;

@Injectable()
export class EarningsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * A held earning counts as available from the moment its hold ends, even if the
   * periodic job has not yet flipped its status.
   */
  private effectiveStatus(status: EarningStatus, availableAt: Date, now: Date): EarningStatus {
    return status === 'pending' && availableAt <= now ? 'available' : status;
  }

  async overview(user: AuthUser, now = new Date()): Promise<EarningsOverview> {
    const [recent, totals] = await Promise.all([
      this.prisma.earning.findMany({
        where: { sellerId: user.id },
        orderBy: { createdAt: 'desc' },
        take: RECENT_LIMIT,
        include: { dataset: { select: { title: true } } },
      }),
      // Totals cover every earning, not only the recent ones listed.
      Promise.all([
        this.sum(user.id, { status: 'pending', availableAt: { gt: now } }),
        this.sum(user.id, {
          OR: [{ status: 'available' }, { status: 'pending', availableAt: { lte: now } }],
        }),
        this.sum(user.id, { status: 'paid_out' }),
      ]),
    ]);
    const [pendingStars, availableStars, paidOutStars] = totals;

    return {
      summary: { pendingStars, availableStars, paidOutStars },
      items: recent.map((earning) => ({
        id: earning.id,
        datasetId: earning.datasetId,
        datasetTitle: earning.dataset.title,
        grossStars: earning.grossStars,
        feeStars: earning.feeStars,
        netStars: earning.netStars,
        status: this.effectiveStatus(earning.status, earning.availableAt, now),
        createdAt: earning.createdAt.toISOString(),
        availableAt: earning.availableAt.toISOString(),
      })),
    };
  }

  private async sum(
    sellerId: string,
    where: NonNullable<Parameters<PrismaService['earning']['aggregate']>[0]>['where'],
  ): Promise<number> {
    const result = await this.prisma.earning.aggregate({
      where: { AND: [{ sellerId }, where ?? {}] },
      _sum: { netStars: true },
    });
    return result._sum.netStars ?? 0;
  }

  /** Releases earnings whose hold has ended. Run periodically. */
  async releaseDue(now = new Date()): Promise<number> {
    const result = await this.prisma.earning.updateMany({
      where: { status: 'pending', availableAt: { lte: now } },
      data: { status: 'available' },
    });
    return result.count;
  }
}

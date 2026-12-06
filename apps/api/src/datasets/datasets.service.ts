import { Injectable, Logger } from '@nestjs/common';
import {
  type DatasetDetail,
  type datasetDraftSchema,
  type DatasetStatus,
  datasetSubmissionSchema,
  type DatasetSummary,
  type datasetUpdateSchema,
} from '@corpus/shared';
import type { z } from 'zod';
import type { AuthUser } from '../auth/auth.guard.js';
import { AuditService } from '../audit/audit.service.js';
import { AppError } from '../common/errors.js';
import { AppConfig } from '../config/app-config.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ObjectStorage } from '../storage/object-storage.js';
import {
  type DatasetAccess,
  datasetInclude,
  type DatasetWithRelations,
  toDetail,
  toSummary,
} from './dataset.mappers.js';

type DraftInput = z.output<typeof datasetDraftSchema>;
type UpdateInput = z.output<typeof datasetUpdateSchema>;

/** Statuses in which the seller may change the listing's content. */
const EDITABLE: readonly DatasetStatus[] = ['draft', 'rejected'];

@Injectable()
export class DatasetsService {
  private readonly logger = new Logger(DatasetsService.name);

  constructor(
    private readonly config: AppConfig,
    private readonly prisma: PrismaService,
    private readonly storage: ObjectStorage,
    private readonly audit: AuditService,
  ) {}

  private assertPrice(priceStars: number | undefined): void {
    if (priceStars !== undefined && priceStars > this.config.maxPriceStars) {
      throw AppError.validation(`Price cannot exceed ${this.config.maxPriceStars} Stars`);
    }
  }

  /** Loads a listing the user owns, or fails as if it did not exist. */
  async loadOwned(user: AuthUser, id: string): Promise<DatasetWithRelations> {
    const dataset = await this.prisma.dataset.findUnique({
      where: { id },
      include: datasetInclude,
    });
    // Same answer for "missing" and "not yours": ids of other sellers' drafts stay private.
    if (!dataset || dataset.sellerId !== user.id) throw AppError.notFound('Dataset');
    return dataset;
  }

  private ownerAccess(): DatasetAccess {
    return { isSeller: true, purchased: false, canDownload: true };
  }

  async create(user: AuthUser, input: DraftInput): Promise<DatasetDetail> {
    this.assertPrice(input.priceStars);
    const dataset = await this.prisma.dataset.create({
      data: { ...input, sellerId: user.id },
      include: datasetInclude,
    });
    return toDetail(dataset, this.ownerAccess());
  }

  async update(user: AuthUser, id: string, input: UpdateInput): Promise<DatasetDetail> {
    const current = await this.loadOwned(user, id);
    if (!EDITABLE.includes(current.status)) {
      throw AppError.conflict('Only drafts and rejected listings can be edited');
    }
    this.assertPrice(input.priceStars);
    const dataset = await this.prisma.dataset.update({
      where: { id },
      data: input,
      include: datasetInclude,
    });
    return toDetail(dataset, this.ownerAccess());
  }

  /** The one change allowed on a live listing. Open orders keep the price they were created with. */
  async setPrice(user: AuthUser, id: string, priceStars: number): Promise<DatasetDetail> {
    const current = await this.loadOwned(user, id);
    if (current.status === 'blocked' || current.status === 'pending_review') {
      throw AppError.conflict('The price cannot be changed in this status');
    }
    this.assertPrice(priceStars);
    if (priceStars > 0 && !this.hasReadyFile(current, 'sample')) {
      throw AppError.conflict('A paid dataset needs a sample file');
    }
    const dataset = await this.prisma.dataset.update({
      where: { id },
      data: { priceStars },
      include: datasetInclude,
    });
    return toDetail(dataset, this.ownerAccess());
  }

  async remove(user: AuthUser, id: string): Promise<void> {
    const current = await this.loadOwned(user, id);
    if (!EDITABLE.includes(current.status)) {
      throw AppError.conflict('Only drafts and rejected listings can be deleted');
    }
    if ((await this.prisma.order.count({ where: { datasetId: id } })) > 0) {
      throw AppError.conflict('This listing has orders and cannot be deleted');
    }
    await this.prisma.dataset.delete({ where: { id } });
    for (const file of current.files) {
      // The rows are gone; a leftover object is harmless and only logged.
      await this.storage.remove(file.storageKey).catch((error: unknown) => {
        this.logger.warn(`Could not remove ${file.storageKey}: ${String(error)}`);
      });
    }
  }

  private hasReadyFile(dataset: DatasetWithRelations, kind: 'data' | 'sample'): boolean {
    return dataset.files.some((file) => file.kind === kind && file.status === 'ready');
  }

  /** Sends a listing to moderation after checking that it is complete. */
  async submit(user: AuthUser, id: string): Promise<DatasetDetail> {
    const current = await this.loadOwned(user, id);
    if (!EDITABLE.includes(current.status)) {
      throw AppError.conflict('This listing has already been submitted');
    }

    const problems: Array<{ path: string; message: string }> = [];
    const completeness = datasetSubmissionSchema.safeParse(current);
    if (!completeness.success) {
      for (const issue of completeness.error.issues) {
        problems.push({ path: issue.path.join('.'), message: issue.message });
      }
    }
    if (!this.hasReadyFile(current, 'data')) {
      problems.push({ path: 'dataFile', message: 'Upload the dataset file' });
    }
    if (current.priceStars > 0 && !this.hasReadyFile(current, 'sample')) {
      problems.push({ path: 'sampleFile', message: 'A paid dataset needs a sample file' });
    }
    if (current.priceStars > this.config.maxPriceStars) {
      problems.push({
        path: 'priceStars',
        message: `Price cannot exceed ${this.config.maxPriceStars} Stars`,
      });
    }
    if (problems.length > 0) throw AppError.validation('The listing is incomplete', problems);

    return this.transition(user, current, ['draft', 'rejected'], 'pending_review', {
      rejectionReason: null,
    });
  }

  async unlist(user: AuthUser, id: string): Promise<DatasetDetail> {
    return this.transition(user, await this.loadOwned(user, id), ['published'], 'unlisted');
  }

  async relist(user: AuthUser, id: string): Promise<DatasetDetail> {
    return this.transition(user, await this.loadOwned(user, id), ['unlisted'], 'published');
  }

  /**
   * Moves a listing between statuses. The update is conditional on the current
   * status, so two competing changes cannot both succeed.
   */
  private async transition(
    user: AuthUser,
    current: DatasetWithRelations,
    from: DatasetStatus[],
    to: DatasetStatus,
    extra: { rejectionReason?: string | null } = {},
  ): Promise<DatasetDetail> {
    if (!from.includes(current.status)) {
      throw AppError.conflict(`A listing that is "${current.status}" cannot become "${to}"`);
    }
    const dataset = await this.prisma.$transaction(async (tx) => {
      const changed = await tx.dataset.updateMany({
        where: { id: current.id, status: { in: from } },
        data: { status: to, ...extra },
      });
      if (changed.count !== 1) throw AppError.conflict('The listing was changed by someone else');
      await this.audit.record(
        {
          actorId: user.id,
          action: `dataset.${to}`,
          entityType: 'dataset',
          entityId: current.id,
          metadata: { from: current.status },
        },
        tx,
      );
      return tx.dataset.findUniqueOrThrow({ where: { id: current.id }, include: datasetInclude });
    });
    return toDetail(dataset, this.ownerAccess());
  }

  async listMine(user: AuthUser): Promise<DatasetSummary[]> {
    const datasets = await this.prisma.dataset.findMany({
      where: { sellerId: user.id },
      orderBy: { createdAt: 'desc' },
      include: datasetInclude,
    });
    return datasets.map(toSummary);
  }

  /**
   * Who may see what:
   *   published            everyone
   *   unlisted, blocked    seller, admins, and buyers who already own it
   *   anything else        seller and admins
   */
  async getForViewer(viewer: AuthUser | null, id: string): Promise<DatasetDetail> {
    const { dataset, access } = await this.loadVisible(viewer, id);
    return toDetail(dataset, access);
  }

  async loadVisible(
    viewer: AuthUser | null,
    id: string,
  ): Promise<{ dataset: DatasetWithRelations; access: DatasetAccess }> {
    const dataset = await this.prisma.dataset.findUnique({
      where: { id },
      include: datasetInclude,
    });
    if (!dataset) throw AppError.notFound('Dataset');

    const isSeller = viewer?.id === dataset.sellerId;
    const isAdmin = viewer?.role === 'admin';
    const purchased = viewer
      ? (await this.prisma.purchase.count({
          where: { userId: viewer.id, datasetId: id, status: 'active' },
        })) > 0
      : false;

    const visible =
      dataset.status === 'published' ||
      isSeller ||
      isAdmin ||
      (purchased && (dataset.status === 'unlisted' || dataset.status === 'blocked'));
    if (!visible) throw AppError.notFound('Dataset');

    return {
      dataset,
      access: {
        isSeller,
        purchased,
        // A blocked listing stays in a buyer's library but its file is withheld.
        canDownload: isSeller || isAdmin || (purchased && dataset.status !== 'blocked'),
      },
    };
  }
}

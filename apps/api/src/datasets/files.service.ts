import { createHash, randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import type {
  DatasetFile as DatasetFileDto,
  DownloadLink,
  FileKind,
  fileUploadRequestSchema,
  FileUploadTicket,
} from '@corpus/shared';
import type { z } from 'zod';
import type { AuthUser } from '../auth/auth.guard.js';
import { AppError } from '../common/errors.js';
import { AppConfig } from '../config/app-config.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ObjectStorage } from '../storage/object-storage.js';
import { buildSamplePreview, PREVIEW_READ_BYTES } from '../storage/sample-preview.js';
import { toFileDto } from './dataset.mappers.js';
import { DatasetsService } from './datasets.service.js';

type UploadRequest = z.output<typeof fileUploadRequestSchema>;

@Injectable()
export class FilesService {
  private readonly logger = new Logger(FilesService.name);

  constructor(
    private readonly config: AppConfig,
    private readonly prisma: PrismaService,
    private readonly storage: ObjectStorage,
    private readonly datasets: DatasetsService,
  ) {}

  private async loadEditable(user: AuthUser, datasetId: string) {
    const dataset = await this.datasets.loadOwned(user, datasetId);
    if (dataset.status !== 'draft' && dataset.status !== 'rejected') {
      throw AppError.conflict('Files can be changed only on drafts and rejected listings');
    }
    return dataset;
  }

  /** Step 1 of an upload: reserve the file and hand out a signed URL for its bytes. */
  async requestUpload(
    user: AuthUser,
    datasetId: string,
    request: UploadRequest,
  ): Promise<FileUploadTicket> {
    const dataset = await this.loadEditable(user, datasetId);

    const limit =
      request.kind === 'sample' ? this.config.maxSampleFileBytes : this.config.maxDataFileBytes;
    if (request.sizeBytes > limit) {
      throw new AppError('payload_too_large', `A ${request.kind} file can be at most ${limit} bytes`);
    }

    const previous = dataset.files.find((file) => file.kind === request.kind);
    const id = randomUUID();
    const file = await this.prisma.$transaction(async (tx) => {
      if (previous) await tx.datasetFile.delete({ where: { id: previous.id } });
      return tx.datasetFile.create({
        data: {
          id,
          datasetId,
          kind: request.kind,
          status: 'pending',
          storageKey: `datasets/${datasetId}/${id}`,
          fileName: request.fileName,
          contentType: request.contentType,
          sizeBytes: BigInt(request.sizeBytes),
        },
      });
    });
    if (previous) await this.removeObject(previous.storageKey);

    const upload = await this.storage.createUploadTarget({
      key: file.storageKey,
      sizeBytes: request.sizeBytes,
    });
    return {
      file: toFileDto(file),
      upload: { ...upload, expiresAt: upload.expiresAt.toISOString() },
    };
  }

  /**
   * Step 2: the client reports that the bytes are in storage. Nothing the client
   * says is trusted — the stored object is measured and hashed here.
   */
  async completeUpload(user: AuthUser, datasetId: string, fileId: string): Promise<DatasetFileDto> {
    await this.loadEditable(user, datasetId);
    const file = await this.prisma.datasetFile.findFirst({ where: { id: fileId, datasetId } });
    if (!file) throw AppError.notFound('File');
    if (file.status === 'ready') return toFileDto(file);

    const stored = await this.storage.stat(file.storageKey);
    if (!stored) throw AppError.conflict('The file has not been uploaded yet');
    if (BigInt(stored.sizeBytes) !== file.sizeBytes) {
      await this.prisma.datasetFile.update({ where: { id: file.id }, data: { status: 'failed' } });
      throw AppError.conflict('The uploaded file does not match the declared size');
    }

    const sha256 = await this.hash(file.storageKey);
    let preview: Prisma.InputJsonValue | undefined;
    if (file.kind === 'sample') {
      const head = await this.readHead(file.storageKey, PREVIEW_READ_BYTES);
      preview =
        buildSamplePreview(file.fileName, head, stored.sizeBytes <= PREVIEW_READ_BYTES) ?? undefined;
    }

    const ready = await this.prisma.datasetFile.update({
      where: { id: file.id },
      data: { status: 'ready', sha256, ...(preview === undefined ? {} : { preview }) },
    });
    return toFileDto(ready);
  }

  async remove(user: AuthUser, datasetId: string, fileId: string): Promise<void> {
    await this.loadEditable(user, datasetId);
    const file = await this.prisma.datasetFile.findFirst({ where: { id: fileId, datasetId } });
    if (!file) throw AppError.notFound('File');
    await this.prisma.datasetFile.delete({ where: { id: file.id } });
    await this.removeObject(file.storageKey);
  }

  /**
   * Issues a short-lived download link. The sample is open to anyone who can see
   * the listing; the data file only to the seller, admins and buyers.
   */
  async createDownloadLink(
    user: AuthUser,
    datasetId: string,
    kind: FileKind,
  ): Promise<DownloadLink> {
    const { dataset, access } = await this.datasets.loadVisible(user, datasetId);
    if (kind === 'data' && !access.canDownload) {
      throw AppError.forbidden('Purchase this dataset to download it');
    }
    const file = dataset.files.find((candidate) => candidate.kind === kind);
    if (!file || file.status !== 'ready') throw AppError.notFound('File');

    const link = await this.storage.createDownloadUrl({
      key: file.storageKey,
      fileName: file.fileName,
    });
    if (kind === 'data') {
      await this.prisma.downloadEvent.create({
        data: { userId: user.id, datasetId, fileId: file.id },
      });
    }
    return {
      url: link.url,
      expiresAt: link.expiresAt.toISOString(),
      fileName: file.fileName,
      sizeBytes: Number(file.sizeBytes),
      sha256: file.sha256,
    };
  }

  private async hash(key: string): Promise<string> {
    const hash = createHash('sha256');
    for await (const chunk of this.storage.read(key)) hash.update(chunk as Buffer);
    return hash.digest('hex');
  }

  private async readHead(key: string, maxBytes: number): Promise<Buffer> {
    const chunks: Buffer[] = [];
    for await (const chunk of this.storage.read(key, maxBytes)) chunks.push(chunk as Buffer);
    return Buffer.concat(chunks);
  }

  private async removeObject(key: string): Promise<void> {
    await this.storage.remove(key).catch((error: unknown) => {
      this.logger.warn(`Could not remove ${key}: ${String(error)}`);
    });
  }
}

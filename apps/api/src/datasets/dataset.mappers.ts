import {
  type DatasetDetail,
  type DatasetFile as DatasetFileDto,
  type DatasetSummary,
  LICENSES,
  type License,
  MODALITIES,
  type Modality,
  samplePreviewSchema,
} from '@corpus/shared';
import type { Dataset, DatasetFile, User } from '../generated/prisma/client.js';
import { toSeller } from '../users/users.service.js';

export type DatasetWithRelations = Dataset & {
  seller: Pick<User, 'id' | 'firstName' | 'lastName' | 'username'>;
  files: DatasetFile[];
};

/** Prisma `include` that loads what the mappers below need. */
export const datasetInclude = {
  seller: { select: { id: true, firstName: true, lastName: true, username: true } },
  files: true,
} as const;

export interface DatasetAccess {
  isSeller: boolean;
  purchased: boolean;
  canDownload: boolean;
}

export function toFileDto(file: DatasetFile): DatasetFileDto {
  const preview = file.preview === null ? null : samplePreviewSchema.safeParse(file.preview);
  return {
    id: file.id,
    kind: file.kind,
    fileName: file.fileName,
    contentType: file.contentType,
    sizeBytes: Number(file.sizeBytes),
    sha256: file.sha256,
    status: file.status,
    preview: preview?.success ? preview.data : null,
  };
}

// Stored as plain strings; fall back rather than fail if a value was retired.
const asModality = (value: string): Modality =>
  (MODALITIES as readonly string[]).includes(value) ? (value as Modality) : 'other';
const asLicense = (value: string): License =>
  (LICENSES as readonly string[]).includes(value) ? (value as License) : 'custom';

export function toSummary(dataset: DatasetWithRelations): DatasetSummary {
  const dataFile = dataset.files.find((file) => file.kind === 'data' && file.status === 'ready');
  return {
    id: dataset.id,
    title: dataset.title,
    summary: dataset.summary,
    modality: asModality(dataset.modality),
    languages: dataset.languages,
    tags: dataset.tags,
    format: dataset.format,
    license: asLicense(dataset.license),
    priceStars: dataset.priceStars,
    salesCount: dataset.salesCount,
    rowsCount: dataset.rowsCount === null ? null : Number(dataset.rowsCount),
    sizeBytes: dataFile ? Number(dataFile.sizeBytes) : null,
    status: dataset.status,
    publishedAt: dataset.publishedAt?.toISOString() ?? null,
    seller: toSeller(dataset.seller),
  };
}

export function toDetail(dataset: DatasetWithRelations, access: DatasetAccess): DatasetDetail {
  const dataFile = dataset.files.find((file) => file.kind === 'data');
  const sampleFile = dataset.files.find((file) => file.kind === 'sample');
  return {
    ...toSummary(dataset),
    description: dataset.description,
    licenseNotes: dataset.licenseNotes,
    containsPersonalData: dataset.containsPersonalData,
    rightsConfirmed: dataset.rightsConfirmed,
    // The reason is addressed to the seller; other viewers do not see it.
    rejectionReason: access.isSeller || access.canDownload ? dataset.rejectionReason : null,
    dataFile: dataFile ? toFileDto(dataFile) : null,
    sampleFile: sampleFile ? toFileDto(sampleFile) : null,
    access,
    createdAt: dataset.createdAt.toISOString(),
    updatedAt: dataset.updatedAt.toISOString(),
  };
}

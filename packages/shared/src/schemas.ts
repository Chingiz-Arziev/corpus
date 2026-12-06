import { z } from 'zod';
import {
  API_ERROR_CODES,
  CATALOG_SORTS,
  DATASET_STATUSES,
  EARNING_STATUSES,
  FILE_KINDS,
  FILE_NAME_FORBIDDEN,
  FILE_STATUSES,
  LICENSES,
  LIMITS,
  MODALITIES,
  ORDER_STATUSES,
  TON_NETWORKS,
  USER_ROLES,
  USER_STATUSES,
} from './constants.js';

/* ───────────────────────────── primitives ───────────────────────────── */

export const idSchema = z.uuid();
const isoDate = z.iso.datetime();

/** ISO 639 language code, lowercase: "en", "ky", "yue". */
export const languageCodeSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z]{2,3}$/, 'Expected a 2–3 letter language code');

export const tagSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(2)
  .max(LIMITS.tagMax)
  .regex(/^[\p{L}\p{N}][\p{L}\p{N} _.+-]*$/u, 'Letters, digits, spaces and . _ + - only');

/** Removes duplicates while keeping the first occurrence of each value. */
function unique<T>(values: T[]): T[] {
  return [...new Set(values)];
}

/* ───────────────────────────── errors ───────────────────────────── */

export const apiErrorSchema = z.object({
  error: z.object({
    code: z.enum(API_ERROR_CODES),
    message: z.string(),
    details: z.unknown().optional(),
  }),
});
export type ApiErrorBody = z.infer<typeof apiErrorSchema>;

/* ───────────────────────────── config ───────────────────────────── */

export const publicConfigSchema = z.object({
  platformFeeBps: z.int().min(0).max(10_000),
  maxPriceStars: z.int().positive(),
  earningsHoldDays: z.int().min(0),
  maxDataFileBytes: z.int().positive(),
  maxSampleFileBytes: z.int().positive(),
  tonNetwork: z.enum(TON_NETWORKS),
  botUsername: z.string().nullable(),
  /** False until a bot token is configured; the Mini App then hides paid checkout. */
  paymentsEnabled: z.boolean(),
});
export type PublicConfig = z.infer<typeof publicConfigSchema>;

/* ───────────────────────────── users & auth ───────────────────────────── */

export const walletSchema = z.object({
  /** User-friendly, non-bounceable form: what wallets show to their owner. */
  address: z.string(),
  rawAddress: z.string(),
  network: z.enum(TON_NETWORKS),
  verifiedAt: isoDate,
});
export type Wallet = z.infer<typeof walletSchema>;

export const meSchema = z.object({
  id: idSchema,
  telegramId: z.string(),
  username: z.string().nullable(),
  firstName: z.string(),
  lastName: z.string().nullable(),
  photoUrl: z.string().nullable(),
  languageCode: z.string().nullable(),
  role: z.enum(USER_ROLES),
  wallet: walletSchema.nullable(),
  createdAt: isoDate,
});
export type Me = z.infer<typeof meSchema>;

export const telegramAuthRequestSchema = z.object({
  /** The raw `Telegram.WebApp.initData` string, exactly as Telegram supplied it. */
  initData: z.string().min(1).max(8192),
});
export type TelegramAuthRequest = z.infer<typeof telegramAuthRequestSchema>;

export const refreshRequestSchema = z.object({
  refreshToken: z.string().min(20).max(200),
});
export type RefreshRequest = z.infer<typeof refreshRequestSchema>;

export const authTokensSchema = z.object({
  accessToken: z.string(),
  refreshToken: z.string(),
  /** Lifetime of the access token, in seconds. */
  expiresIn: z.int().positive(),
});
export type AuthTokens = z.infer<typeof authTokensSchema>;

export const authResponseSchema = authTokensSchema.extend({ user: meSchema });
export type AuthResponse = z.infer<typeof authResponseSchema>;

/* ───────────────────────────── wallet ───────────────────────────── */

export const walletProofPayloadSchema = z.object({
  payload: z.string(),
  expiresAt: isoDate,
});
export type WalletProofPayload = z.infer<typeof walletProofPayloadSchema>;

/** Mirrors what TON Connect hands the app after a connect request with `tonProof`. */
export const walletVerifyRequestSchema = z.object({
  /** Raw address, "workchain:hex". */
  address: z.string().regex(/^-?\d+:[0-9a-fA-F]{64}$/),
  /** TON Connect chain id: "-239" mainnet, "-3" testnet. */
  chain: z.enum(['-239', '-3']),
  walletStateInit: z.string().min(1).max(20_000),
  publicKey: z
    .string()
    .regex(/^[0-9a-fA-F]{64}$/)
    .optional(),
  proof: z.object({
    /** The TON Connect spec sends a decimal string; SDKs expose a number. Accept both. */
    timestamp: z.union([z.int().positive(), z.string().regex(/^\d{1,16}$/)]),
    domain: z.object({
      lengthBytes: z.int().min(1).max(255),
      value: z.string().min(1).max(255),
    }),
    payload: z.string().min(1).max(256),
    signature: z.string().min(1).max(200),
  }),
});
export type WalletVerifyRequest = z.infer<typeof walletVerifyRequestSchema>;

/* ───────────────────────────── files ───────────────────────────── */

export const samplePreviewSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('table'),
    columns: z.array(z.string()),
    rows: z.array(z.array(z.string())),
    truncated: z.boolean(),
  }),
  z.object({
    kind: z.literal('text'),
    text: z.string(),
    truncated: z.boolean(),
  }),
]);
export type SamplePreview = z.infer<typeof samplePreviewSchema>;

export const datasetFileSchema = z.object({
  id: idSchema,
  kind: z.enum(FILE_KINDS),
  fileName: z.string(),
  contentType: z.string(),
  sizeBytes: z.int().nonnegative(),
  sha256: z.string().nullable(),
  status: z.enum(FILE_STATUSES),
  preview: samplePreviewSchema.nullable(),
});
export type DatasetFile = z.infer<typeof datasetFileSchema>;

export const fileUploadRequestSchema = z.object({
  kind: z.enum(FILE_KINDS),
  fileName: z
    .string()
    .trim()
    .min(1)
    .max(LIMITS.fileNameMax)
    .refine((name) => !FILE_NAME_FORBIDDEN.test(name), 'File name contains forbidden characters'),
  sizeBytes: z.int().positive(),
  contentType: z.string().trim().min(1).max(120).default('application/octet-stream'),
});
export type FileUploadRequest = z.input<typeof fileUploadRequestSchema>;

export const fileUploadTicketSchema = z.object({
  file: datasetFileSchema,
  upload: z.object({
    url: z.string(),
    method: z.literal('PUT'),
    headers: z.record(z.string(), z.string()),
    expiresAt: isoDate,
  }),
});
export type FileUploadTicket = z.infer<typeof fileUploadTicketSchema>;

export const downloadLinkSchema = z.object({
  url: z.string(),
  expiresAt: isoDate,
  fileName: z.string(),
  sizeBytes: z.int().nonnegative(),
  sha256: z.string().nullable(),
});
export type DownloadLink = z.infer<typeof downloadLinkSchema>;

/* ───────────────────────────── datasets ───────────────────────────── */

export const sellerSchema = z.object({
  id: idSchema,
  displayName: z.string(),
  username: z.string().nullable(),
});
export type Seller = z.infer<typeof sellerSchema>;

export const datasetSummarySchema = z.object({
  id: idSchema,
  title: z.string(),
  summary: z.string(),
  modality: z.enum(MODALITIES),
  languages: z.array(z.string()),
  tags: z.array(z.string()),
  format: z.string(),
  license: z.enum(LICENSES),
  priceStars: z.int().nonnegative(),
  salesCount: z.int().nonnegative(),
  rowsCount: z.int().nonnegative().nullable(),
  /** Size of the data file, when one has been uploaded. */
  sizeBytes: z.int().nonnegative().nullable(),
  status: z.enum(DATASET_STATUSES),
  publishedAt: isoDate.nullable(),
  seller: sellerSchema,
});
export type DatasetSummary = z.infer<typeof datasetSummarySchema>;

export const datasetDetailSchema = datasetSummarySchema.extend({
  description: z.string(),
  licenseNotes: z.string(),
  containsPersonalData: z.boolean(),
  rightsConfirmed: z.boolean(),
  rejectionReason: z.string().nullable(),
  dataFile: datasetFileSchema.nullable(),
  sampleFile: datasetFileSchema.nullable(),
  access: z.object({
    /** The viewer listed this dataset. */
    isSeller: z.boolean(),
    /** The viewer holds an active purchase. */
    purchased: z.boolean(),
    /** The viewer may request a download link for the data file. */
    canDownload: z.boolean(),
  }),
  createdAt: isoDate,
  updatedAt: isoDate,
});
export type DatasetDetail = z.infer<typeof datasetDetailSchema>;

const titleSchema = z.string().trim().min(LIMITS.titleMin).max(LIMITS.titleMax);

/**
 * What a seller may send while a listing is a draft. Only the title is required,
 * so a half-finished form can be saved; completeness is enforced on submit.
 */
export const datasetDraftSchema = z.object({
  title: titleSchema,
  summary: z.string().trim().max(LIMITS.summaryMax).optional(),
  description: z.string().trim().max(LIMITS.descriptionMax).optional(),
  modality: z.enum(MODALITIES).optional(),
  languages: z.array(languageCodeSchema).max(LIMITS.languagesMax).transform(unique).optional(),
  tags: z.array(tagSchema).max(LIMITS.tagsMax).transform(unique).optional(),
  format: z.string().trim().max(LIMITS.formatMax).optional(),
  license: z.enum(LICENSES).optional(),
  licenseNotes: z.string().trim().max(LIMITS.licenseNotesMax).optional(),
  priceStars: z.int().min(0).optional(),
  rowsCount: z.int().min(0).max(1_000_000_000_000).nullable().optional(),
  containsPersonalData: z.boolean().optional(),
  rightsConfirmed: z.boolean().optional(),
});
export type DatasetDraftInput = z.input<typeof datasetDraftSchema>;

export const datasetUpdateSchema = datasetDraftSchema.partial();
export type DatasetUpdateInput = z.input<typeof datasetUpdateSchema>;

/** The only thing a seller may change on a published listing. */
export const datasetPriceUpdateSchema = z.object({
  priceStars: z.int().min(0),
});
export type DatasetPriceUpdateInput = z.infer<typeof datasetPriceUpdateSchema>;

/**
 * Completeness rules applied to the stored listing when the seller submits it for
 * review. Kept here so the editor can show the same checklist the API enforces.
 */
export const datasetSubmissionSchema = z.object({
  title: titleSchema,
  summary: z.string().min(10).max(LIMITS.summaryMax),
  description: z.string().min(40).max(LIMITS.descriptionMax),
  modality: z.enum(MODALITIES),
  languages: z.array(languageCodeSchema).max(LIMITS.languagesMax),
  format: z.string().min(1).max(LIMITS.formatMax),
  license: z.enum(LICENSES),
  rightsConfirmed: z.literal(true, { error: 'Confirm that you hold the rights to this data' }),
});

export const catalogQuerySchema = z.object({
  q: z.string().trim().max(LIMITS.searchMax).optional(),
  modality: z.enum(MODALITIES).optional(),
  language: languageCodeSchema.optional(),
  license: z.enum(LICENSES).optional(),
  free: z.stringbool().optional(),
  sort: z.enum(CATALOG_SORTS).default('newest'),
  cursor: z.string().max(300).optional(),
  limit: z.coerce.number().int().min(1).max(LIMITS.pageSizeMax).default(LIMITS.pageSizeDefault),
});
export type CatalogQuery = z.input<typeof catalogQuerySchema>;

export function pageSchema<T extends z.ZodType>(item: T) {
  return z.object({ items: z.array(item), nextCursor: z.string().nullable() });
}
export type Page<T> = { items: T[]; nextCursor: string | null };

/* ───────────────────────────── orders & purchases ───────────────────────────── */

export const orderSchema = z.object({
  id: idSchema,
  datasetId: idSchema,
  status: z.enum(ORDER_STATUSES),
  priceStars: z.int().nonnegative(),
  createdAt: isoDate,
  expiresAt: isoDate,
  paidAt: isoDate.nullable(),
});
export type Order = z.infer<typeof orderSchema>;

export const createOrderRequestSchema = z.object({ datasetId: idSchema });
export type CreateOrderRequest = z.infer<typeof createOrderRequestSchema>;

export const createOrderResponseSchema = z.object({
  order: orderSchema,
  /** Telegram invoice link for paid datasets; null when the dataset is free. */
  invoiceLink: z.string().nullable(),
});
export type CreateOrderResponse = z.infer<typeof createOrderResponseSchema>;

export const purchaseSchema = z.object({
  id: idSchema,
  priceStars: z.int().nonnegative(),
  purchasedAt: isoDate,
  dataset: datasetSummarySchema,
});
export type Purchase = z.infer<typeof purchaseSchema>;

/* ───────────────────────────── earnings ───────────────────────────── */

export const earningSchema = z.object({
  id: idSchema,
  datasetId: idSchema,
  datasetTitle: z.string(),
  grossStars: z.int().nonnegative(),
  feeStars: z.int().nonnegative(),
  netStars: z.int().nonnegative(),
  status: z.enum(EARNING_STATUSES),
  createdAt: isoDate,
  availableAt: isoDate,
});
export type Earning = z.infer<typeof earningSchema>;

export const earningsOverviewSchema = z.object({
  summary: z.object({
    pendingStars: z.int().nonnegative(),
    availableStars: z.int().nonnegative(),
    paidOutStars: z.int().nonnegative(),
  }),
  items: z.array(earningSchema),
});
export type EarningsOverview = z.infer<typeof earningsOverviewSchema>;

/* ───────────────────────────── admin ───────────────────────────── */

export const adminDatasetQuerySchema = z.object({
  status: z.enum(DATASET_STATUSES).default('pending_review'),
  cursor: z.string().max(300).optional(),
  limit: z.coerce.number().int().min(1).max(LIMITS.pageSizeMax).default(LIMITS.pageSizeDefault),
});

export const moderationReasonSchema = z.object({
  reason: z.string().trim().min(3).max(LIMITS.reasonMax),
});
export type ModerationReason = z.infer<typeof moderationReasonSchema>;

export const adminOrderQuerySchema = z.object({
  status: z.enum(ORDER_STATUSES).default('paid'),
  cursor: z.string().max(300).optional(),
  limit: z.coerce.number().int().min(1).max(LIMITS.pageSizeMax).default(LIMITS.pageSizeDefault),
});

/** A paid-for order as an administrator sees it when handling a refund request. */
export const adminOrderSchema = orderSchema.extend({
  datasetTitle: z.string(),
  buyer: sellerSchema.extend({ telegramId: z.string() }),
  seller: sellerSchema,
  feeStars: z.int().nonnegative(),
  netStars: z.int().nonnegative(),
  refundedAt: isoDate.nullable(),
  refundReason: z.string().nullable(),
  /** Null when the order produced no earning (unpaid, or refunded as a duplicate). */
  earningStatus: z.enum(EARNING_STATUSES).nullable(),
});
export type AdminOrder = z.infer<typeof adminOrderSchema>;

export const adminUserQuerySchema = z.object({
  /** Part of a name or username, or a whole Telegram id. */
  q: z.string().trim().max(LIMITS.searchMax).optional(),
  status: z.enum(USER_STATUSES).optional(),
  cursor: z.string().max(300).optional(),
  limit: z.coerce.number().int().min(1).max(LIMITS.pageSizeMax).default(LIMITS.pageSizeDefault),
});

/** An account as an administrator sees it when deciding whether to block it. */
export const adminUserSchema = sellerSchema.extend({
  telegramId: z.string(),
  role: z.enum(USER_ROLES),
  status: z.enum(USER_STATUSES),
  createdAt: isoDate,
  /** Listings currently on sale. */
  datasetsPublished: z.int().nonnegative(),
});
export type AdminUser = z.infer<typeof adminUserSchema>;

export const adminStatsSchema = z.object({
  users: z.int().nonnegative(),
  datasetsPublished: z.int().nonnegative(),
  datasetsPendingReview: z.int().nonnegative(),
  ordersPaid: z.int().nonnegative(),
  grossStars: z.int().nonnegative(),
  feeStars: z.int().nonnegative(),
});
export type AdminStats = z.infer<typeof adminStatsSchema>;

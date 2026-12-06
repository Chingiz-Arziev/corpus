/**
 * Values shared by the API and the Mini App. The API is the source of truth for
 * anything configurable at runtime (fees, price cap); those arrive via GET /config.
 */

export const MODALITIES = [
  'text',
  'audio',
  'image',
  'video',
  'tabular',
  'multimodal',
  'other',
] as const;
export type Modality = (typeof MODALITIES)[number];

export const LICENSES = [
  'cc0',
  'cc_by',
  'cc_by_sa',
  'cc_by_nc',
  'ai_training',
  'research_only',
  'custom',
] as const;
export type License = (typeof LICENSES)[number];

export const DATASET_STATUSES = [
  'draft',
  'pending_review',
  'published',
  'rejected',
  'unlisted',
  'blocked',
] as const;
export type DatasetStatus = (typeof DATASET_STATUSES)[number];

export const FILE_KINDS = ['data', 'sample'] as const;
export type FileKind = (typeof FILE_KINDS)[number];

export const FILE_STATUSES = ['pending', 'ready', 'failed'] as const;
export type FileStatus = (typeof FILE_STATUSES)[number];

export const ORDER_STATUSES = ['pending', 'paid', 'expired', 'refunded'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const EARNING_STATUSES = ['pending', 'available', 'paid_out', 'reversed'] as const;
export type EarningStatus = (typeof EARNING_STATUSES)[number];

export const USER_ROLES = ['user', 'admin'] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const USER_STATUSES = ['active', 'blocked'] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

export const CATALOG_SORTS = ['newest', 'popular', 'price_asc', 'price_desc'] as const;
export type CatalogSort = (typeof CATALOG_SORTS)[number];

export const TON_NETWORKS = ['mainnet', 'testnet'] as const;
export type TonNetwork = (typeof TON_NETWORKS)[number];

/** TON Connect chain ids, as wallets report them. */
export const TON_CHAIN_IDS = { mainnet: '-239', testnet: '-3' } as const satisfies Record<
  TonNetwork,
  string
>;

export const LIMITS = {
  titleMin: 4,
  titleMax: 80,
  summaryMax: 160,
  descriptionMax: 5000,
  formatMax: 40,
  licenseNotesMax: 1000,
  tagsMax: 8,
  tagMax: 24,
  languagesMax: 20,
  reasonMax: 500,
  searchMax: 80,
  fileNameMax: 180,
  /** Samples are public and rendered inline, so they stay small. */
  sampleMaxBytes: 5 * 1024 * 1024,
  pageSizeDefault: 20,
  pageSizeMax: 50,
} as const;

/**
 * Path separators, characters Windows refuses, and control characters never
 * belong in a file name. The Mini App checks this before uploading and the API
 * checks it again.
 */
// eslint-disable-next-line no-control-regex -- control characters are exactly what this rejects
export const FILE_NAME_FORBIDDEN = /[\\/:*?"<>|\u0000-\u001f]/;

/** Sample formats the API can turn into an inline preview. */
export const PREVIEWABLE_EXTENSIONS = ['csv', 'tsv', 'json', 'jsonl', 'txt'] as const;

export const API_ERROR_CODES = [
  'validation_failed',
  'unauthorized',
  'forbidden',
  'not_found',
  'conflict',
  'rate_limited',
  'payload_too_large',
  'payment_unavailable',
  'internal_error',
] as const;
export type ApiErrorCode = (typeof API_ERROR_CODES)[number];

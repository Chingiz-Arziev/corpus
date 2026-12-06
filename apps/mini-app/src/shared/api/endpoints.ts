import type {
  AdminOrder,
  AdminStats,
  AdminUser,
  CatalogQuery,
  CreateOrderResponse,
  DatasetDetail,
  DatasetDraftInput,
  DatasetFile,
  DatasetStatus,
  DatasetSummary,
  DatasetUpdateInput,
  DownloadLink,
  EarningsOverview,
  FileKind,
  FileUploadRequest,
  FileUploadTicket,
  Me,
  Order,
  OrderStatus,
  Page,
  PublicConfig,
  Purchase,
  UserStatus,
  Wallet,
  WalletProofPayload,
  WalletVerifyRequest,
} from '@corpus/shared';
import { api } from './client';

/** The catalog query as it is written in a URL: every value a string or a number. */
type CatalogParams = Omit<CatalogQuery, 'limit'> & { limit?: number };

/** One function per API route, typed with the contracts shared with the server. */
export const endpoints = {
  config: () => api<PublicConfig>('/config', { auth: false }),
  me: () => api<Me>('/me'),

  catalog: (query: CatalogParams, signal?: AbortSignal) =>
    api<Page<DatasetSummary>>('/datasets', { query, signal }),
  dataset: (id: string) => api<DatasetDetail>(`/datasets/${id}`),

  myDatasets: () => api<DatasetSummary[]>('/me/datasets'),
  createDataset: (body: DatasetDraftInput) => api<DatasetDetail>('/datasets', { method: 'POST', body }),
  updateDataset: (id: string, body: DatasetUpdateInput) =>
    api<DatasetDetail>(`/datasets/${id}`, { method: 'PATCH', body }),
  setPrice: (id: string, priceStars: number) =>
    api<DatasetDetail>(`/datasets/${id}/price`, { method: 'PATCH', body: { priceStars } }),
  deleteDataset: (id: string) => api<void>(`/datasets/${id}`, { method: 'DELETE' }),
  submitDataset: (id: string) => api<DatasetDetail>(`/datasets/${id}/submit`, { method: 'POST' }),
  unlistDataset: (id: string) => api<DatasetDetail>(`/datasets/${id}/unlist`, { method: 'POST' }),
  relistDataset: (id: string) => api<DatasetDetail>(`/datasets/${id}/relist`, { method: 'POST' }),

  requestUpload: (id: string, body: FileUploadRequest) =>
    api<FileUploadTicket>(`/datasets/${id}/files`, { method: 'POST', body }),
  completeUpload: (id: string, fileId: string) =>
    api<DatasetFile>(`/datasets/${id}/files/${fileId}/complete`, { method: 'POST' }),
  deleteFile: (id: string, fileId: string) =>
    api<void>(`/datasets/${id}/files/${fileId}`, { method: 'DELETE' }),
  downloadLink: (id: string, kind: FileKind) =>
    api<DownloadLink>(`/datasets/${id}/download`, { method: 'POST', body: { kind } }),

  createOrder: (datasetId: string) =>
    api<CreateOrderResponse>('/orders', { method: 'POST', body: { datasetId } }),
  order: (id: string) => api<Order>(`/orders/${id}`),
  purchases: () => api<Purchase[]>('/me/purchases'),
  earnings: () => api<EarningsOverview>('/me/earnings'),

  walletProofPayload: () => api<WalletProofPayload>('/wallet/proof-payload', { method: 'POST' }),
  walletVerify: (body: WalletVerifyRequest) => api<Wallet>('/wallet/verify', { method: 'POST', body }),
  walletUnlink: () => api<void>('/wallet', { method: 'DELETE' }),

  adminStats: () => api<AdminStats>('/admin/stats'),
  adminDatasets: (status: DatasetStatus, cursor?: string) =>
    api<Page<DatasetSummary>>('/admin/datasets', { query: { status, cursor, limit: 50 } }),
  adminApprove: (id: string) => api<DatasetDetail>(`/admin/datasets/${id}/approve`, { method: 'POST' }),
  adminReject: (id: string, reason: string) =>
    api<DatasetDetail>(`/admin/datasets/${id}/reject`, { method: 'POST', body: { reason } }),
  adminBlock: (id: string, reason: string) =>
    api<DatasetDetail>(`/admin/datasets/${id}/block`, { method: 'POST', body: { reason } }),
  adminOrders: (status: OrderStatus, cursor?: string) =>
    api<Page<AdminOrder>>('/admin/orders', { query: { status, cursor, limit: 50 } }),
  adminRefund: (orderId: string, reason: string) =>
    api<Order>(`/admin/orders/${orderId}/refund`, { method: 'POST', body: { reason } }),
  adminUsers: (q: string, status: UserStatus | undefined) =>
    api<Page<AdminUser>>('/admin/users', { query: { q, status, limit: 50 } }),
  adminBlockUser: (id: string, reason: string) =>
    api<AdminUser>(`/admin/users/${id}/block`, { method: 'POST', body: { reason } }),
  adminUnblockUser: (id: string) => api<AdminUser>(`/admin/users/${id}/unblock`, { method: 'POST' }),
};

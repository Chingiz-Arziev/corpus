import type { ApiErrorBody, ApiErrorCode, AuthResponse, AuthTokens, Me } from '@corpus/shared';
import { initData } from '../telegram/telegram';

const API_ORIGIN = (import.meta.env.VITE_API_URL ?? '').replace(/\/$/, '');
export const API_BASE = `${API_ORIGIN}/api/v1`;

/** A failed API call, with the server's error code when there was a reply. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: ApiErrorCode | 'network_error';
  readonly details: unknown;

  constructor(status: number, code: ApiErrorCode | 'network_error', message: string, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const isApiError = (error: unknown, code?: ApiError['code']): error is ApiError =>
  error instanceof ApiError && (code === undefined || error.code === code);

// Tokens live in memory only. A reload signs in again with Telegram's launch data.
let tokens: AuthTokens | null = null;
let renewal: Promise<boolean> | null = null;

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  body?: unknown;
  query?: Record<string, string | number | boolean | null | undefined>;
  /** False for endpoints that work without a session. */
  auth?: boolean;
  signal?: AbortSignal;
}

function urlFor(path: string, query: RequestOptions['query']): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value));
  }
  const suffix = params.size > 0 ? `?${params}` : '';
  return `${API_BASE}${path}${suffix}`;
}

async function send(path: string, options: RequestOptions): Promise<Response> {
  const headers: Record<string, string> = { accept: 'application/json' };
  if (options.body !== undefined) headers['content-type'] = 'application/json';
  if (options.auth !== false && tokens) headers.authorization = `Bearer ${tokens.accessToken}`;
  try {
    return await fetch(urlFor(path, options.query), {
      method: options.method ?? 'GET',
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: options.signal,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new ApiError(0, 'network_error', 'Network error');
  }
}

async function parse<T>(response: Response): Promise<T> {
  if (response.status === 204) return undefined as T;
  const body = (await response.json().catch(() => null)) as unknown;
  if (response.ok) return body as T;
  const error = (body as ApiErrorBody | null)?.error;
  throw new ApiError(
    response.status,
    error?.code ?? 'internal_error',
    error?.message ?? `Request failed (${response.status})`,
    error?.details,
  );
}

export const hasSession = (): boolean => tokens !== null;

/** Signs in with Telegram's launch data. The server verifies the signature. */
export async function signIn(): Promise<Me> {
  if (!initData) throw new ApiError(401, 'unauthorized', 'Not opened from Telegram');
  const session = await parse<AuthResponse>(
    await send('/auth/telegram', { method: 'POST', body: { initData }, auth: false }),
  );
  tokens = session;
  return session.user;
}

/**
 * Gets a fresh access token: first with the refresh token, then, if that fails,
 * by signing in again. Concurrent callers share one attempt, because a refresh
 * token can be used only once.
 */
function renew(): Promise<boolean> {
  renewal ??= (async () => {
    try {
      if (tokens) {
        const response = await send('/auth/refresh', {
          method: 'POST',
          body: { refreshToken: tokens.refreshToken },
          auth: false,
        });
        if (response.ok) {
          tokens = await parse<AuthTokens>(response);
          return true;
        }
      }
      tokens = null;
      if (!initData) return false;
      await signIn();
      return true;
    } catch {
      return false;
    } finally {
      renewal = null;
    }
  })();
  return renewal;
}

/** Calls the API; on an expired session renews it once and repeats the call. */
export async function api<T>(path: string, options: RequestOptions = {}): Promise<T> {
  let response = await send(path, options);
  if (response.status === 401 && options.auth !== false && (await renew())) {
    response = await send(path, options);
  }
  return parse<T>(response);
}

/** Ends the session on the server and forgets the tokens. */
export async function signOut(): Promise<void> {
  const current = tokens;
  tokens = null;
  if (current) {
    await send('/auth/logout', { method: 'POST', body: { refreshToken: current.refreshToken }, auth: false }).catch(
      () => undefined,
    );
  }
}

/**
 * Sends a file to the address the API issued for it, reporting progress.
 * XMLHttpRequest is used because fetch cannot report upload progress.
 */
export function uploadTo(
  target: { url: string; method: string; headers: Record<string, string> },
  file: Blob,
  onProgress: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open(target.method, target.url);
    for (const [name, value] of Object.entries(target.headers)) request.setRequestHeader(name, value);
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(event.loaded / event.total);
    };
    request.onload = () => {
      if (request.status >= 200 && request.status < 300) resolve();
      else reject(new ApiError(request.status, request.status === 413 ? 'payload_too_large' : 'internal_error', 'Upload failed'));
    };
    request.onerror = () => reject(new ApiError(0, 'network_error', 'Network error'));
    request.onabort = () => reject(new DOMException('Upload cancelled', 'AbortError'));
    signal?.addEventListener('abort', () => request.abort(), { once: true });
    request.send(file);
  });
}

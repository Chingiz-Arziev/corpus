import type { Readable } from 'node:stream';

export interface UploadTarget {
  url: string;
  method: 'PUT';
  /** Headers the client must send with the upload, exactly as given. */
  headers: Record<string, string>;
  expiresAt: Date;
}

/**
 * Where dataset files live. Clients never send file bytes through the JSON API:
 * they receive a short-lived signed URL and talk to the storage directly.
 *
 * `LocalObjectStorage` keeps files on the server's disk and is enough for a
 * single-server deployment. An S3-compatible implementation of this class is the
 * next step for anything larger (see docs/roadmap.md).
 */
export abstract class ObjectStorage {
  /** A URL that accepts exactly `sizeBytes` bytes for `key`. */
  abstract createUploadTarget(input: { key: string; sizeBytes: number }): Promise<UploadTarget>;

  abstract createDownloadUrl(input: {
    key: string;
    fileName: string;
  }): Promise<{ url: string; expiresAt: Date }>;

  /** Null when nothing is stored under `key`. */
  abstract stat(key: string): Promise<{ sizeBytes: number } | null>;

  /** Reads the object, or its first `maxBytes` bytes. */
  abstract read(key: string, maxBytes?: number): Readable;

  /** Succeeds when the object is already gone. */
  abstract remove(key: string): Promise<void>;
}

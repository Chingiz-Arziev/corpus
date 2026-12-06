import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { type Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { AppError } from '../common/errors.js';
import { AppConfig } from '../config/app-config.js';
import { ObjectStorage, type UploadTarget } from './object-storage.js';

const ticketSchema = z.object({
  /** Action the link allows. */
  a: z.enum(['put', 'get']),
  /** Storage key. */
  k: z.string().regex(/^[a-z0-9][a-z0-9/_-]{0,200}$/),
  /** Expiry, Unix seconds. */
  e: z.number().int(),
  /** Exact upload size in bytes (put). */
  s: z.number().int().positive().optional(),
  /** File name offered to the browser (get). */
  n: z.string().max(200).optional(),
});
type Ticket = z.infer<typeof ticketSchema>;

/** Signals that the client sent more bytes than the link allows. */
class TooLargeError extends Error {}

/**
 * Files on local disk behind HMAC-signed, expiring links served by this API
 * (`/storage/local/:token`). A link names one key and one action, so it cannot be
 * reused for another file or turned from a download into an upload.
 */
@Injectable()
export class LocalObjectStorage extends ObjectStorage {
  private readonly root: string;

  constructor(private readonly config: AppConfig) {
    super();
    this.root = config.storageDir;
  }

  private sign(ticket: Ticket): string {
    const body = Buffer.from(JSON.stringify(ticket), 'utf8').toString('base64url');
    const mac = createHmac('sha256', this.config.storageSigningSecret)
      .update(body)
      .digest('base64url');
    return `${body}.${mac}`;
  }

  /** Returns the ticket, or throws when the link is forged, expired or for another action. */
  verify(token: string, action: Ticket['a']): Ticket {
    const [body, mac, ...rest] = token.split('.');
    if (!body || !mac || rest.length > 0) throw AppError.forbidden('Invalid storage link');

    const expected = createHmac('sha256', this.config.storageSigningSecret).update(body).digest();
    const received = Buffer.from(mac, 'base64url');
    if (received.length !== expected.length || !timingSafeEqual(received, expected)) {
      throw AppError.forbidden('Invalid storage link');
    }

    const ticket = ticketSchema.parse(JSON.parse(Buffer.from(body, 'base64url').toString('utf8')));
    if (ticket.a !== action) throw AppError.forbidden('Invalid storage link');
    if (ticket.e * 1000 <= Date.now()) throw AppError.forbidden('Storage link has expired');
    return ticket;
  }

  /** Absolute path for a key; refuses anything that would leave the storage root. */
  pathFor(key: string): string {
    const resolved = path.resolve(this.root, key);
    if (!resolved.startsWith(this.root + path.sep)) throw AppError.forbidden('Invalid storage key');
    return resolved;
  }

  private linkFor(ticket: Ticket): string {
    return `${this.config.publicApiUrl}/api/v1/storage/local/${this.sign(ticket)}`;
  }

  override createUploadTarget(input: { key: string; sizeBytes: number }): Promise<UploadTarget> {
    const expiresAt = new Date(Date.now() + this.config.uploadUrlTtlSeconds * 1000);
    return Promise.resolve({
      url: this.linkFor({
        a: 'put',
        k: input.key,
        e: Math.floor(expiresAt.getTime() / 1000),
        s: input.sizeBytes,
      }),
      method: 'PUT',
      // A fixed binary type keeps body parsers away from the stream, whatever the file is.
      headers: { 'Content-Type': 'application/octet-stream' },
      expiresAt,
    });
  }

  override createDownloadUrl(input: {
    key: string;
    fileName: string;
  }): Promise<{ url: string; expiresAt: Date }> {
    const expiresAt = new Date(Date.now() + this.config.downloadUrlTtlSeconds * 1000);
    return Promise.resolve({
      url: this.linkFor({
        a: 'get',
        k: input.key,
        e: Math.floor(expiresAt.getTime() / 1000),
        n: input.fileName,
      }),
      expiresAt,
    });
  }

  /**
   * Stores an upload. The bytes go to a temporary file and are moved into place
   * only when their count equals the size the link was issued for.
   */
  async receive(ticket: Ticket, body: Readable): Promise<void> {
    const limit = ticket.s;
    if (!limit) throw AppError.forbidden('Invalid storage link');

    const target = this.pathFor(ticket.k);
    const temporary = `${target}.${randomBytes(6).toString('hex')}.part`;
    await mkdir(path.dirname(target), { recursive: true });

    let received = 0;
    const counter = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        received += chunk.length;
        callback(received > limit ? new TooLargeError() : null, chunk);
      },
    });

    try {
      await pipeline(body, counter, createWriteStream(temporary));
      if (received !== limit) {
        throw AppError.validation(`Expected ${limit} bytes, received ${received}`);
      }
      await rename(temporary, target);
    } catch (error) {
      await rm(temporary, { force: true });
      if (error instanceof TooLargeError) {
        throw new AppError('payload_too_large', `Upload exceeds ${limit} bytes`);
      }
      throw error;
    }
  }

  override async stat(key: string): Promise<{ sizeBytes: number } | null> {
    try {
      const info = await stat(this.pathFor(key));
      return info.isFile() ? { sizeBytes: info.size } : null;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
  }

  override read(key: string, maxBytes?: number): Readable {
    return createReadStream(
      this.pathFor(key),
      maxBytes === undefined ? {} : { start: 0, end: maxBytes - 1 },
    );
  }

  override async remove(key: string): Promise<void> {
    await rm(this.pathFor(key), { force: true });
  }
}

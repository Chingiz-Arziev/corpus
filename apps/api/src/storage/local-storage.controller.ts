import { Controller, Get, HttpCode, Param, Put, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Public } from '../auth/auth.guard.js';
import { AppError } from '../common/errors.js';
import { LocalObjectStorage } from './local-object-storage.js';

/**
 * Endpoints behind the signed links issued by `LocalObjectStorage`. They carry no
 * session: the signature in the path is the authorisation.
 */
@Controller('storage/local')
@Public()
export class LocalStorageController {
  constructor(private readonly storage: LocalObjectStorage) {}

  @Put(':token')
  @HttpCode(204)
  async upload(@Param('token') token: string, @Req() request: Request): Promise<void> {
    const ticket = this.storage.verify(token, 'put');
    const declared = Number(request.headers['content-length']);
    if (Number.isFinite(declared) && ticket.s !== undefined && declared > ticket.s) {
      throw new AppError('payload_too_large', `Upload exceeds ${ticket.s} bytes`);
    }
    await this.storage.receive(ticket, request);
  }

  @Get(':token')
  async download(@Param('token') token: string, @Res() response: Response): Promise<void> {
    const ticket = this.storage.verify(token, 'get');
    if (!(await this.storage.stat(ticket.k))) throw AppError.notFound('File');

    // Always an attachment with a neutral type: uploaded content is never
    // rendered by the browser in this origin.
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Cache-Control', 'private, no-store');
    await new Promise<void>((resolve, reject) => {
      response.download(
        this.storage.pathFor(ticket.k),
        ticket.n ?? 'download',
        { headers: { 'Content-Type': 'application/octet-stream' } },
        (error) => (error && !response.headersSent ? reject(error) : resolve()),
      );
    });
  }
}

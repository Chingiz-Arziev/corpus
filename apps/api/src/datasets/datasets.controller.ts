import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  catalogQuerySchema,
  type DatasetDetail,
  datasetDraftSchema,
  type DatasetFile,
  datasetPriceUpdateSchema,
  type DatasetSummary,
  datasetUpdateSchema,
  type DownloadLink,
  FILE_KINDS,
  fileUploadRequestSchema,
  type FileUploadTicket,
  type Page,
} from '@corpus/shared';
import { z } from 'zod';
import { type AuthUser, CurrentUser, OptionalAuth, Viewer } from '../auth/auth.guard.js';
import { UUID_PARAM } from '../common/validation.js';
import { CatalogService } from './catalog.service.js';
import { DatasetsService } from './datasets.service.js';
import { FilesService } from './files.service.js';

const downloadRequestSchema = z.object({ kind: z.enum(FILE_KINDS).default('data') });

@Controller()
export class DatasetsController {
  constructor(
    private readonly datasets: DatasetsService,
    private readonly catalog: CatalogService,
    private readonly files: FilesService,
  ) {}

  /* ───────── catalog ───────── */

  @Get('datasets')
  @OptionalAuth()
  list(
    @Query({ schema: catalogQuerySchema }) query: z.output<typeof catalogQuerySchema>,
  ): Promise<Page<DatasetSummary>> {
    return this.catalog.list(query);
  }

  @Get('datasets/:id')
  @OptionalAuth()
  get(@Viewer() viewer: AuthUser | null, @Param('id', UUID_PARAM) id: string): Promise<DatasetDetail> {
    return this.datasets.getForViewer(viewer, id);
  }

  /* ───────── seller ───────── */

  @Get('me/datasets')
  mine(@CurrentUser() user: AuthUser): Promise<DatasetSummary[]> {
    return this.datasets.listMine(user);
  }

  @Post('datasets')
  create(
    @CurrentUser() user: AuthUser,
    @Body({ schema: datasetDraftSchema }) body: z.output<typeof datasetDraftSchema>,
  ): Promise<DatasetDetail> {
    return this.datasets.create(user, body);
  }

  @Patch('datasets/:id')
  update(
    @CurrentUser() user: AuthUser,
    @Param('id', UUID_PARAM) id: string,
    @Body({ schema: datasetUpdateSchema }) body: z.output<typeof datasetUpdateSchema>,
  ): Promise<DatasetDetail> {
    return this.datasets.update(user, id, body);
  }

  @Patch('datasets/:id/price')
  setPrice(
    @CurrentUser() user: AuthUser,
    @Param('id', UUID_PARAM) id: string,
    @Body({ schema: datasetPriceUpdateSchema }) body: z.output<typeof datasetPriceUpdateSchema>,
  ): Promise<DatasetDetail> {
    return this.datasets.setPrice(user, id, body.priceStars);
  }

  @Delete('datasets/:id')
  @HttpCode(204)
  async remove(@CurrentUser() user: AuthUser, @Param('id', UUID_PARAM) id: string): Promise<void> {
    await this.datasets.remove(user, id);
  }

  @Post('datasets/:id/submit')
  @HttpCode(200)
  submit(@CurrentUser() user: AuthUser, @Param('id', UUID_PARAM) id: string): Promise<DatasetDetail> {
    return this.datasets.submit(user, id);
  }

  @Post('datasets/:id/unlist')
  @HttpCode(200)
  unlist(@CurrentUser() user: AuthUser, @Param('id', UUID_PARAM) id: string): Promise<DatasetDetail> {
    return this.datasets.unlist(user, id);
  }

  @Post('datasets/:id/relist')
  @HttpCode(200)
  relist(@CurrentUser() user: AuthUser, @Param('id', UUID_PARAM) id: string): Promise<DatasetDetail> {
    return this.datasets.relist(user, id);
  }

  /* ───────── files ───────── */

  @Post('datasets/:id/files')
  requestUpload(
    @CurrentUser() user: AuthUser,
    @Param('id', UUID_PARAM) id: string,
    @Body({ schema: fileUploadRequestSchema }) body: z.output<typeof fileUploadRequestSchema>,
  ): Promise<FileUploadTicket> {
    return this.files.requestUpload(user, id, body);
  }

  @Post('datasets/:id/files/:fileId/complete')
  @HttpCode(200)
  completeUpload(
    @CurrentUser() user: AuthUser,
    @Param('id', UUID_PARAM) id: string,
    @Param('fileId', UUID_PARAM) fileId: string,
  ): Promise<DatasetFile> {
    return this.files.completeUpload(user, id, fileId);
  }

  @Delete('datasets/:id/files/:fileId')
  @HttpCode(204)
  async removeFile(
    @CurrentUser() user: AuthUser,
    @Param('id', UUID_PARAM) id: string,
    @Param('fileId', UUID_PARAM) fileId: string,
  ): Promise<void> {
    await this.files.remove(user, id, fileId);
  }

  @Post('datasets/:id/download')
  @HttpCode(200)
  download(
    @CurrentUser() user: AuthUser,
    @Param('id', UUID_PARAM) id: string,
    @Body({ schema: downloadRequestSchema }) body: z.output<typeof downloadRequestSchema>,
  ): Promise<DownloadLink> {
    return this.files.createDownloadLink(user, id, body.kind);
  }
}

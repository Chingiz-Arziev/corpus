import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import {
  adminDatasetQuerySchema,
  type AdminOrder,
  adminOrderQuerySchema,
  type AdminStats,
  type AdminUser,
  adminUserQuerySchema,
  type DatasetDetail,
  type DatasetSummary,
  type ModerationReason,
  moderationReasonSchema,
  type Order,
  type Page,
} from '@corpus/shared';
import type { z } from 'zod';
import { AdminOnly, type AuthUser, CurrentUser } from '../auth/auth.guard.js';
import { UUID_PARAM } from '../common/validation.js';
import { PaymentsService } from '../orders/payments.service.js';
import { AdminService } from './admin.service.js';

@Controller('admin')
@AdminOnly()
export class AdminController {
  constructor(
    private readonly admin: AdminService,
    private readonly payments: PaymentsService,
  ) {}

  @Get('stats')
  stats(): Promise<AdminStats> {
    return this.admin.stats();
  }

  @Get('datasets')
  datasets(
    @Query({ schema: adminDatasetQuerySchema }) query: z.output<typeof adminDatasetQuerySchema>,
  ): Promise<Page<DatasetSummary>> {
    return this.admin.listDatasets(query);
  }

  @Post('datasets/:id/approve')
  @HttpCode(200)
  approve(@CurrentUser() admin: AuthUser, @Param('id', UUID_PARAM) id: string): Promise<DatasetDetail> {
    return this.admin.approve(admin, id);
  }

  @Post('datasets/:id/reject')
  @HttpCode(200)
  reject(
    @CurrentUser() admin: AuthUser,
    @Param('id', UUID_PARAM) id: string,
    @Body({ schema: moderationReasonSchema }) body: ModerationReason,
  ): Promise<DatasetDetail> {
    return this.admin.reject(admin, id, body.reason);
  }

  @Post('datasets/:id/block')
  @HttpCode(200)
  block(
    @CurrentUser() admin: AuthUser,
    @Param('id', UUID_PARAM) id: string,
    @Body({ schema: moderationReasonSchema }) body: ModerationReason,
  ): Promise<DatasetDetail> {
    return this.admin.block(admin, id, body.reason);
  }

  @Get('orders')
  orders(
    @Query({ schema: adminOrderQuerySchema }) query: z.output<typeof adminOrderQuerySchema>,
  ): Promise<Page<AdminOrder>> {
    return this.admin.listOrders(query);
  }

  @Post('orders/:id/refund')
  @HttpCode(200)
  refund(
    @CurrentUser() admin: AuthUser,
    @Param('id', UUID_PARAM) id: string,
    @Body({ schema: moderationReasonSchema }) body: ModerationReason,
  ): Promise<Order> {
    return this.payments.refund(admin, id, body.reason);
  }

  @Get('users')
  users(
    @Query({ schema: adminUserQuerySchema }) query: z.output<typeof adminUserQuerySchema>,
  ): Promise<Page<AdminUser>> {
    return this.admin.listUsers(query);
  }

  @Post('users/:id/block')
  @HttpCode(200)
  blockUser(
    @CurrentUser() admin: AuthUser,
    @Param('id', UUID_PARAM) id: string,
    @Body({ schema: moderationReasonSchema }) body: ModerationReason,
  ): Promise<AdminUser> {
    return this.admin.blockUser(admin, id, body.reason);
  }

  @Post('users/:id/unblock')
  @HttpCode(200)
  unblockUser(@CurrentUser() admin: AuthUser, @Param('id', UUID_PARAM) id: string): Promise<AdminUser> {
    return this.admin.unblockUser(admin, id);
  }
}

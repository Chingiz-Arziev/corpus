import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import {
  type CreateOrderRequest,
  createOrderRequestSchema,
  type CreateOrderResponse,
  type Order,
  type Purchase,
} from '@corpus/shared';
import { type AuthUser, CurrentUser } from '../auth/auth.guard.js';
import { UUID_PARAM } from '../common/validation.js';
import { OrdersService } from './orders.service.js';

@Controller()
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}

  @Post('orders')
  create(
    @CurrentUser() user: AuthUser,
    @Body({ schema: createOrderRequestSchema }) body: CreateOrderRequest,
  ): Promise<CreateOrderResponse> {
    return this.orders.create(user, body.datasetId);
  }

  /** Polled by the Mini App after the invoice closes, until the order is paid. */
  @Get('orders/:id')
  get(@CurrentUser() user: AuthUser, @Param('id', UUID_PARAM) id: string): Promise<Order> {
    return this.orders.get(user, id);
  }

  @Get('me/purchases')
  purchases(@CurrentUser() user: AuthUser): Promise<Purchase[]> {
    return this.orders.listPurchases(user);
  }
}

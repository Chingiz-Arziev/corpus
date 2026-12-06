import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { AppConfig } from '../config/app-config.js';
import { OrdersService } from '../orders/orders.service.js';
import { EarningsService } from './earnings.service.js';

const INTERVAL_MS = 60_000;

/**
 * Periodic housekeeping: releases held earnings and expires unpaid orders. Both
 * are single conditional UPDATEs, so running them on several instances at once,
 * or twice in a row, is harmless.
 */
@Injectable()
export class MaintenanceService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MaintenanceService.name);
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly config: AppConfig,
    private readonly earnings: EarningsService,
    private readonly orders: OrdersService,
  ) {}

  onModuleInit(): void {
    if (this.config.nodeEnv === 'test') return; // tests call the methods directly
    this.timer = setInterval(() => void this.run(), INTERVAL_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async run(): Promise<void> {
    try {
      const released = await this.earnings.releaseDue();
      const expired = await this.orders.expireStale();
      if (released || expired) {
        this.logger.log(`Released ${released} earnings, expired ${expired} orders`);
      }
    } catch (error) {
      this.logger.error('Maintenance run failed', error instanceof Error ? error.stack : error);
    }
  }
}

import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AdminController } from './admin/admin.controller.js';
import { AdminService } from './admin/admin.service.js';
import { AppController } from './app.controller.js';
import { AuditService } from './audit/audit.service.js';
import { AuthController } from './auth/auth.controller.js';
import { AuthGuard } from './auth/auth.guard.js';
import { AuthService } from './auth/auth.service.js';
import { TokensService } from './auth/tokens.service.js';
import { HTTP_FETCH } from './common/http.js';
import { AppConfig } from './config/app-config.js';
import { ConfigModule } from './config/config.module.js';
import { CatalogService } from './datasets/catalog.service.js';
import { DatasetsController } from './datasets/datasets.controller.js';
import { DatasetsService } from './datasets/datasets.service.js';
import { FilesService } from './datasets/files.service.js';
import { EarningsService } from './earnings/earnings.service.js';
import { MaintenanceService } from './earnings/maintenance.service.js';
import { OrdersController } from './orders/orders.controller.js';
import { OrdersService } from './orders/orders.service.js';
import { PaymentsService } from './orders/payments.service.js';
import { PrismaService } from './prisma/prisma.service.js';
import { LocalObjectStorage } from './storage/local-object-storage.js';
import { LocalStorageController } from './storage/local-storage.controller.js';
import { ObjectStorage } from './storage/object-storage.js';
import { TelegramBotClient } from './telegram/bot-api.client.js';
import { BotService } from './telegram/bot.service.js';
import { TelegramController } from './telegram/telegram.controller.js';
import { UsersService } from './users/users.service.js';
import { TonCenterClient } from './wallet/ton-center.client.js';
import { WalletController } from './wallet/wallet.controller.js';
import { WalletService } from './wallet/wallet.service.js';

/**
 * One deployable application made of domain folders (auth, datasets, orders, …).
 * The domains share a database and call each other through services; splitting
 * them into separate deployments is not needed at this size.
 */
@Module({
  imports: [
    ConfigModule,
    ThrottlerModule.forRootAsync({
      inject: [AppConfig],
      useFactory: (config: AppConfig) => ({
        throttlers: [{ ttl: 60_000, limit: config.rateLimitPerMinute }],
        // Tests sign in dozens of users from one address.
        skipIf: () => config.nodeEnv === 'test',
      }),
    }),
  ],
  controllers: [
    AppController,
    AuthController,
    WalletController,
    DatasetsController,
    OrdersController,
    AdminController,
    TelegramController,
    LocalStorageController,
  ],
  providers: [
    { provide: HTTP_FETCH, useValue: (input: string, init?: RequestInit) => fetch(input, init) },
    // Order matters: rate limiting runs before authentication.
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: AuthGuard },
    PrismaService,
    AuditService,
    TokensService,
    AuthService,
    UsersService,
    TonCenterClient,
    WalletService,
    LocalObjectStorage,
    { provide: ObjectStorage, useExisting: LocalObjectStorage },
    DatasetsService,
    CatalogService,
    FilesService,
    TelegramBotClient,
    BotService,
    OrdersService,
    PaymentsService,
    EarningsService,
    MaintenanceService,
    AdminService,
  ],
})
export class AppModule {}

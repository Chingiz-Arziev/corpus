import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module.js';
import { configureApp } from './bootstrap.js';
import { AppConfig } from './config/app-config.js';

const app = await NestFactory.create<NestExpressApplication>(AppModule);
configureApp(app);

const config = app.get(AppConfig);
await app.listen(config.port);

const logger = new Logger('Bootstrap');
logger.log(`API listening on port ${config.port} (${config.nodeEnv}, TON ${config.ton.network})`);
if (!config.bot.apiEnabled) {
  logger.warn(
    'TELEGRAM_BOT_TOKEN is a stand-in: paid checkout and bot messages are disabled. ' +
      'Set a real token from @BotFather to enable them.',
  );
}

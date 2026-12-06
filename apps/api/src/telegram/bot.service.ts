import { Injectable, Logger } from '@nestjs/common';
import { AppConfig } from '../config/app-config.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { type InlineButton, TelegramBotClient } from './bot-api.client.js';
import { BOT_TEXTS, type BotLanguage, pickLanguage } from './bot-texts.js';

type Texts = (typeof BOT_TEXTS)[BotLanguage];

/** Outgoing bot messages: replies to commands and notifications about events. */
@Injectable()
export class BotService {
  private readonly logger = new Logger(BotService.name);

  constructor(
    private readonly config: AppConfig,
    private readonly prisma: PrismaService,
    private readonly client: TelegramBotClient,
  ) {}

  private openButton(language: BotLanguage): InlineButton | undefined {
    // Telegram rejects web_app buttons that are not HTTPS (e.g. http://localhost).
    if (!this.config.miniAppUrl.startsWith('https://')) return undefined;
    return { text: BOT_TEXTS[language].open, webAppUrl: this.config.miniAppUrl };
  }

  /**
   * Sends a notification to a user in their language. Never throws: a message
   * that cannot be delivered (the user blocked the bot, Telegram is down) must
   * not undo the payment or moderation decision that triggered it.
   */
  async notify(
    userId: string,
    compose: (texts: Texts) => string,
    options: { withOpenButton?: boolean } = {},
  ): Promise<void> {
    if (!this.client.enabled) return;
    try {
      const user = await this.prisma.user.findUnique({
        where: { id: userId },
        select: { telegramId: true, languageCode: true },
      });
      if (!user) return;
      const language = pickLanguage(user.languageCode);
      await this.client.sendMessage(
        user.telegramId,
        compose(BOT_TEXTS[language]),
        options.withOpenButton ? this.openButton(language) : undefined,
      );
    } catch (error) {
      this.logger.warn(`Notification to ${userId} failed: ${String(error)}`);
    }
  }

  /** Replies to /start, /terms, /support and /paysupport. Other text is ignored. */
  async handleCommand(chatId: number, text: string, languageCode: string | undefined): Promise<void> {
    const command = text.trim().split(/[\s@]/)[0]?.toLowerCase();
    const language = pickLanguage(languageCode);
    const texts = BOT_TEXTS[language];

    let reply: string | null = null;
    let button: InlineButton | undefined;
    switch (command) {
      case '/start':
        reply = texts.start;
        button = this.openButton(language);
        break;
      case '/terms':
        reply = texts.terms(this.config.termsUrl);
        break;
      case '/support':
        reply = texts.support(this.config.supportContact);
        break;
      case '/paysupport':
        reply = texts.paySupport(this.config.supportContact);
        break;
    }
    if (!reply) return;
    try {
      await this.client.sendMessage(BigInt(chatId), reply, button);
    } catch (error) {
      this.logger.warn(`Reply to ${command} failed: ${String(error)}`);
    }
  }
}

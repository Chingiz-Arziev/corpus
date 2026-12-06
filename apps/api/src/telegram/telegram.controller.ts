import { timingSafeEqual } from 'node:crypto';
import { Body, Controller, Headers, HttpCode, Logger, Post } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { z } from 'zod';
import { Public } from '../auth/auth.guard.js';
import { AppError } from '../common/errors.js';
import { AppConfig } from '../config/app-config.js';
import { PaymentsService } from '../orders/payments.service.js';
import { TelegramBotClient } from './bot-api.client.js';
import { BotService } from './bot.service.js';

const sender = z.object({ id: z.number().int(), language_code: z.string().optional() });

/** The parts of a Bot API Update this server acts on; everything else is ignored. */
const updateSchema = z.object({
  update_id: z.number().int(),
  pre_checkout_query: z
    .object({
      id: z.string(),
      from: sender,
      currency: z.string(),
      total_amount: z.number().int(),
      invoice_payload: z.string(),
    })
    .optional(),
  message: z
    .object({
      from: sender.optional(),
      chat: z.object({ id: z.number().int(), type: z.string() }),
      text: z.string().optional(),
      successful_payment: z
        .object({
          currency: z.string(),
          total_amount: z.number().int(),
          invoice_payload: z.string(),
          telegram_payment_charge_id: z.string(),
        })
        .optional(),
    })
    .optional(),
});

@Controller('telegram')
@Public()
@SkipThrottle()
export class TelegramController {
  private readonly logger = new Logger(TelegramController.name);

  constructor(
    private readonly config: AppConfig,
    private readonly payments: PaymentsService,
    private readonly client: TelegramBotClient,
    private readonly bot: BotService,
  ) {}

  /**
   * Receives updates from Telegram. The only proof that a request comes from
   * Telegram is the secret token set with setWebhook, so without a configured
   * secret this endpoint accepts nothing.
   */
  @Post('webhook')
  @HttpCode(200)
  async webhook(
    @Headers('x-telegram-bot-api-secret-token') secret: string | undefined,
    @Body() body: unknown,
  ): Promise<{ ok: true }> {
    this.assertSecret(secret);

    const parsed = updateSchema.safeParse(body);
    if (!parsed.success) return { ok: true };
    const update = parsed.data;

    if (update.pre_checkout_query) {
      const query = update.pre_checkout_query;
      let refusal: string | null;
      try {
        refusal = await this.payments.checkBeforeCharge({
          id: query.id,
          fromTelegramId: query.from.id,
          languageCode: query.from.language_code,
          currency: query.currency,
          totalAmount: query.total_amount,
          invoicePayload: query.invoice_payload,
        });
      } catch (error) {
        this.logger.error('Pre-checkout check failed', error instanceof Error ? error.stack : error);
        refusal = 'Temporary error. Please try again in a minute.';
      }
      await this.client.answerPreCheckoutQuery(query.id, refusal ?? undefined);
      return { ok: true };
    }

    const message = update.message;
    if (message?.successful_payment && message.from) {
      // An exception here answers 500, and Telegram redelivers the update: a
      // payment is never dropped because the database was briefly unavailable.
      await this.payments.fulfil({
        fromTelegramId: message.from.id,
        currency: message.successful_payment.currency,
        totalAmount: message.successful_payment.total_amount,
        invoicePayload: message.successful_payment.invoice_payload,
        telegramChargeId: message.successful_payment.telegram_payment_charge_id,
      });
      return { ok: true };
    }

    if (message?.text?.startsWith('/') && message.chat.type === 'private') {
      await this.bot.handleCommand(message.chat.id, message.text, message.from?.language_code);
    }
    return { ok: true };
  }

  private assertSecret(received: string | undefined): void {
    const expected = this.config.bot.webhookSecret;
    if (!expected || !received) throw AppError.forbidden('Webhook secret required');
    const a = Buffer.from(received);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      throw AppError.forbidden('Webhook secret mismatch');
    }
  }
}

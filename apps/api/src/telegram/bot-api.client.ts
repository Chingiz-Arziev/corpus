import { Inject, Injectable } from '@nestjs/common';
import { AppError } from '../common/errors.js';
import { type FetchLike, HTTP_FETCH } from '../common/http.js';
import { AppConfig } from '../config/app-config.js';

export class TelegramApiError extends Error {
  constructor(
    readonly method: string,
    readonly errorCode: number | undefined,
    readonly description: string,
  ) {
    super(`Telegram ${method} failed: ${description}`);
    this.name = 'TelegramApiError';
  }
}

interface TelegramReply<T> {
  ok: boolean;
  result?: T;
  description?: string;
  error_code?: number;
}

export interface InlineButton {
  text: string;
  /** Opens the Mini App. Telegram accepts only HTTPS URLs here. */
  webAppUrl: string;
}

/**
 * The handful of Bot API methods the marketplace uses, as documented at
 * https://core.telegram.org/bots/api. With a stand-in bot token (local
 * development) every call fails fast with `payment_unavailable` and nothing is
 * sent to Telegram.
 */
@Injectable()
export class TelegramBotClient {
  constructor(
    private readonly config: AppConfig,
    @Inject(HTTP_FETCH) private readonly fetch: FetchLike,
  ) {}

  get enabled(): boolean {
    return this.config.bot.apiEnabled;
  }

  private async call<T>(method: string, params: Record<string, unknown>): Promise<T> {
    if (!this.enabled) {
      throw new AppError('payment_unavailable', 'The Telegram bot is not configured on this server');
    }
    let response: Response;
    try {
      // The URL contains the bot token, so it must never reach a log or an error message.
      response = await this.fetch(`https://api.telegram.org/bot${this.config.bot.token}/${method}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(params),
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      throw new TelegramApiError(method, undefined, 'network error');
    }
    const reply = (await response.json().catch(() => null)) as TelegramReply<T> | null;
    if (!reply?.ok) {
      throw new TelegramApiError(
        method,
        reply?.error_code ?? response.status,
        reply?.description ?? 'no reply',
      );
    }
    return reply.result as T;
  }

  /** An invoice in Telegram Stars: currency XTR, empty provider token, exactly one price. */
  createStarsInvoiceLink(input: {
    title: string;
    description: string;
    payload: string;
    amountStars: number;
  }): Promise<string> {
    return this.call<string>('createInvoiceLink', {
      title: input.title,
      description: input.description,
      payload: input.payload,
      provider_token: '',
      currency: 'XTR',
      prices: [{ label: input.title, amount: input.amountStars }],
    });
  }

  /** Must reach Telegram within 10 seconds of the pre-checkout query. */
  answerPreCheckoutQuery(id: string, errorMessage?: string): Promise<true> {
    return this.call<true>(
      'answerPreCheckoutQuery',
      errorMessage === undefined
        ? { pre_checkout_query_id: id, ok: true }
        : { pre_checkout_query_id: id, ok: false, error_message: errorMessage },
    );
  }

  refundStarPayment(telegramUserId: bigint, telegramChargeId: string): Promise<true> {
    return this.call<true>('refundStarPayment', {
      user_id: Number(telegramUserId),
      telegram_payment_charge_id: telegramChargeId,
    });
  }

  sendMessage(chatId: bigint, text: string, button?: InlineButton): Promise<unknown> {
    return this.call('sendMessage', {
      chat_id: Number(chatId),
      text,
      link_preview_options: { is_disabled: true },
      ...(button
        ? {
            reply_markup: {
              inline_keyboard: [[{ text: button.text, web_app: { url: button.webAppUrl } }]],
            },
          }
        : {}),
    });
  }
}

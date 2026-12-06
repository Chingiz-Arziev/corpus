export type BotLanguage = 'en' | 'ru';

export const pickLanguage = (code: string | null | undefined): BotLanguage =>
  code?.toLowerCase().startsWith('ru') ? 'ru' : 'en';

interface Texts {
  start: string;
  open: string;
  terms: (termsUrl: string | null) => string;
  support: (contact: string | null) => string;
  paySupport: (contact: string | null) => string;
  purchased: (title: string) => string;
  sold: (title: string, netStars: number, holdDays: number) => string;
  approved: (title: string) => string;
  rejected: (title: string, reason: string) => string;
  blocked: (title: string, reason: string) => string;
  refunded: (title: string, stars: number) => string;
  checkout: {
    unavailable: string;
    expired: string;
    alreadyOwned: string;
    mismatch: string;
  };
}

/** Messages the bot sends. Kept apart from logic, one object per language. */
export const BOT_TEXTS: Record<BotLanguage, Texts> = {
  en: {
    start:
      'Corpus is a marketplace of datasets for AI.\n\nFind a dataset, pay with Stars and download it — or list your own data and get paid in TON.',
    open: 'Open Corpus',
    terms: (url) =>
      [
        'A purchase gives you the right to use the dataset under the licence shown on its page. Files may not be resold or republished unless that licence allows it.',
        'If a dataset does not match its description, ask for a refund with /paysupport while the seller’s payout is still on hold.',
        url ? `Full terms: ${url}` : null,
      ]
        .filter(Boolean)
        .join('\n\n'),
    support: (contact) =>
      contact ? `Questions about Corpus: ${contact}` : 'Support contact is not set up yet.',
    paySupport: (contact) =>
      contact
        ? `Payment problem or refund request? Write to ${contact} and include the dataset name and the date of purchase.`
        : 'Payment support contact is not set up yet.',
    purchased: (title) => `Payment received. “${title}” is in your purchases — open the app to download it.`,
    sold: (title, net, days) =>
      `“${title}” was purchased. ${net} Stars are on hold and become available in ${days} days.`,
    approved: (title) => `“${title}” passed review and is now in the catalog.`,
    rejected: (title, reason) => `“${title}” was not approved.\n\nReason: ${reason}\n\nYou can edit the listing and submit it again.`,
    blocked: (title, reason) => `“${title}” was removed from the catalog.\n\nReason: ${reason}`,
    refunded: (title, stars) => `Your purchase of “${title}” was refunded: ${stars} Stars returned.`,
    checkout: {
      unavailable: 'This dataset is no longer on sale.',
      expired: 'This order has expired. Open the dataset and tap Buy again.',
      alreadyOwned: 'You already own this dataset.',
      mismatch: 'The order could not be verified. Open the dataset and try again.',
    },
  },
  ru: {
    start:
      'Corpus — маркетплейс датасетов для ИИ.\n\nНайдите датасет, оплатите звёздами и скачайте — или выложите свои данные и получайте выплаты в TON.',
    open: 'Открыть Corpus',
    terms: (url) =>
      [
        'Покупка даёт право использовать датасет на условиях лицензии, указанной на его странице. Перепродавать и публиковать файлы нельзя, если лицензия этого не разрешает.',
        'Если датасет не соответствует описанию, запросите возврат командой /paysupport, пока выплата продавцу на удержании.',
        url ? `Полные условия: ${url}` : null,
      ]
        .filter(Boolean)
        .join('\n\n'),
    support: (contact) =>
      contact ? `Вопросы о Corpus: ${contact}` : 'Контакт поддержки пока не настроен.',
    paySupport: (contact) =>
      contact
        ? `Проблема с оплатой или нужен возврат? Напишите ${contact}, укажите название датасета и дату покупки.`
        : 'Контакт платёжной поддержки пока не настроен.',
    purchased: (title) => `Оплата получена. «${title}» в ваших покупках — откройте приложение, чтобы скачать.`,
    sold: (title, net, days) =>
      `«${title}» купили. ${net} звёзд на удержании, станут доступны через ${days} дн.`,
    approved: (title) => `«${title}» прошёл проверку и появился в каталоге.`,
    rejected: (title, reason) => `«${title}» не одобрен.\n\nПричина: ${reason}\n\nОбъявление можно исправить и отправить снова.`,
    blocked: (title, reason) => `«${title}» удалён из каталога.\n\nПричина: ${reason}`,
    refunded: (title, stars) => `Покупка «${title}» возвращена: ${stars} звёзд вернулись на баланс.`,
    checkout: {
      unavailable: 'Этот датасет больше не продаётся.',
      expired: 'Заказ устарел. Откройте датасет и нажмите «Купить» ещё раз.',
      alreadyOwned: 'Этот датасет у вас уже есть.',
      mismatch: 'Не удалось проверить заказ. Откройте датасет и попробуйте снова.',
    },
  },
};

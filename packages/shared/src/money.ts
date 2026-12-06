/**
 * Splits a sale between the platform and the seller. Stars are whole numbers, so
 * the fee is rounded down and the seller receives the remainder: the two parts
 * always add up to the price exactly.
 */
export function splitSale(priceStars: number, platformFeeBps: number) {
  if (!Number.isInteger(priceStars) || priceStars < 0) {
    throw new RangeError(`priceStars must be a non-negative integer, got ${priceStars}`);
  }
  if (!Number.isInteger(platformFeeBps) || platformFeeBps < 0 || platformFeeBps > 10_000) {
    throw new RangeError(`platformFeeBps must be an integer from 0 to 10000, got ${platformFeeBps}`);
  }
  const feeStars = Math.floor((priceStars * platformFeeBps) / 10_000);
  return { grossStars: priceStars, feeStars, netStars: priceStars - feeStars };
}

/** What Telegram credits a developer per Star, per Bot Developer Terms §6.2.4. */
export const USD_PER_STAR = 0.013;

/** Rough USD value of a Star amount for display; never used for settlement. */
export function starsToUsd(stars: number): number {
  return Math.round(stars * USD_PER_STAR * 100) / 100;
}

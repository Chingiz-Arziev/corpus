const BACKSLASH = String.fromCharCode(92);

/**
 * Makes user-typed text safe to use in a `contains` filter. PostgreSQL treats
 * `%` and `_` in a LIKE pattern as wildcards and Prisma passes them through, so
 * without this a search for "_" would match every row. A backslash in front of
 * a character makes PostgreSQL take it literally.
 */
export function likeLiteral(text: string): string {
  let literal = '';
  for (const character of text) {
    literal += character === '%' || character === '_' || character === BACKSLASH ? BACKSLASH + character : character;
  }
  return literal;
}

/** Injection token for the HTTP client, so tests can stand in for remote services. */
export const HTTP_FETCH = Symbol('HTTP_FETCH');

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

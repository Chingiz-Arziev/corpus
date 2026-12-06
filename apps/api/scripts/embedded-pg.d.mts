/** Types for embedded-pg.mjs, used by the test setup. */

export interface StartPostgresOptions {
  /** Names the data directory, so the dev and test databases never share one. */
  name: string;
  port: number;
  database: string;
  /** Delete the data directory first: every run starts from an empty database. */
  fresh?: boolean;
  /** Trade durability for speed (fsync off). For throwaway databases only. */
  fast?: boolean;
}

export interface RunningPostgres {
  url: string;
  port: number;
  dataDir: string;
  /** True when a server was already listening and has been reused. */
  reused: boolean;
  stop(): Promise<void>;
}

export function devHome(): string;
export function startPostgres(options: StartPostgresOptions): Promise<RunningPostgres>;

import type { Pool } from 'pg';
export type AccountName = 'owner' | 'one' | 'two' | 'worker' | 'stranger';
export interface RequestInfo { method: string; path: string; search: string; body: string; origin: string; signedIn: boolean }
export interface Stack {
  url: string;
  key: string;
  db: Pick<Pool, 'query'>;
  control: { hook: null | ((r: RequestInfo) => unknown); requests: RequestInfo[]; authDown?: boolean };
  log(): string;
  upgrade(): Promise<void>;
  tool(name: 'pg_dump' | 'pg_restore' | 'psql', args: string[]): string;
  dir: string;
  connect(database: string): Pool;
  stop(): Promise<void>;
}
export const ACCOUNTS: Record<AccountName, { id: string; email: string }>;
export const PASSWORD: string;
export function startStack(options?: { pilotOnly?: boolean; port?: number }): Promise<Stack>;

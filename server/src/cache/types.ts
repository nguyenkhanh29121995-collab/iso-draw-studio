/** Cache port: Redis in production, in-memory for tests. Values are strings (JSON). */
export interface Cache {
  /** which adapter (Admin → System status) */
  readonly kind?: 'redis' | 'memory';
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSeconds: number): Promise<void>;
  del(...keys: string[]): Promise<void>;
  /** increments and returns the counter; the TTL starts with the first increment */
  incr(key: string, ttlSeconds: number): Promise<number>;
  /** fire-and-forget broadcast to every app instance (including this one) */
  publish(channel: string, message: string): Promise<void>;
  /** listen on a channel; resolves to an unsubscribe function */
  subscribe(channel: string, onMessage: (message: string) => void): Promise<() => void>;
  /** v1.22: keys that start with `prefix` (small sets only: the server instances registry) */
  keys(prefix: string): Promise<string[]>;
  /** drop every key this app stored (after a backup restore the database is another one) */
  clear(): Promise<void>;
  ping(): Promise<boolean>;
  close(): Promise<void>;
}

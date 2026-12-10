import { createHash, randomBytes, scrypt as _scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(_scrypt) as (pw: string, salt: Buffer, len: number, opt: object) => Promise<Buffer>;
const N = 16384, r = 8, p = 1, LEN = 32;

/** scrypt$N$r$p$salt$hash (base64url) */
export async function hashPassword(pw: string): Promise<string> {
  const salt = randomBytes(16);
  const h = await scrypt(pw.normalize('NFKC'), salt, LEN, { N, r, p, maxmem: 64 * 1024 * 1024 });
  return ['scrypt', N, r, p, salt.toString('base64url'), h.toString('base64url')].join('$');
}
export async function verifyPassword(pw: string, stored: string): Promise<boolean> {
  const [alg, n, rr, pp, salt, hash] = stored.split('$');
  if (alg !== 'scrypt' || !salt || !hash) return false;
  const want = Buffer.from(hash, 'base64url');
  const got = await scrypt(pw.normalize('NFKC'), Buffer.from(salt, 'base64url'), want.length, { N: Number(n), r: Number(rr), p: Number(pp), maxmem: 64 * 1024 * 1024 });
  return got.length === want.length && timingSafeEqual(got, want);
}

export const newToken = (bytes = 32) => randomBytes(bytes).toString('base64url');
export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
export const newId = (prefix: string) => prefix + randomBytes(9).toString('base64url');

export const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;
export interface PasswordPolicy { minLength: number; mixedCase: boolean; digit: boolean; symbol: boolean }
export const DEFAULT_PASSWORD_POLICY: PasswordPolicy = { minLength: 8, mixedCase: false, digit: true, symbol: false };
/** What is wrong with a new password under the admin's rules (Admin → Security), or null.
 *  Always: a letter and at most 200 characters. */
export function passwordProblem(pw: unknown, policy: PasswordPolicy = DEFAULT_PASSWORD_POLICY): string | null {
  const min = Math.max(8, policy.minLength || 8);
  if (typeof pw !== 'string' || pw.length < min) return `Password must be at least ${min} characters`;
  if (pw.length > 200) return 'Password is too long';
  if (!/\p{L}/u.test(pw)) return 'Password must contain a letter';
  if (policy.digit && !/\d/.test(pw)) return 'Password must contain letters and numbers';
  if (policy.mixedCase && (!/\p{Lu}/u.test(pw) || !/\p{Ll}/u.test(pw))) return 'Password must contain upper-case and lower-case letters';
  if (policy.symbol && !/[^\p{L}\d\s]/u.test(pw)) return 'Password must contain a symbol (such as ! # @)';
  return null;
}

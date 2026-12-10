/** Durable session identity is authoritative; cache is only for non-security bookkeeping. */
export type AccessMode = 'public' | 'guest' | 'account';
export type SessionIdentity = { userId: string; expiresAt: number; email: string; disabled: boolean; groupLocked?: boolean; mustChangePassword: boolean };
export type SessionDenial = 'locked' | 'suspended' | 'revoked' | 'policy' | 'idle';
export function sessionDenial(s: SessionIdentity | null, mode: AccessMode, now: number, exemptGroupLock = false): SessionDenial | undefined {
  if (!s || s.expiresAt <= now) return 'revoked';
  if (s.disabled || (s.groupLocked && !exemptGroupLock)) return 'locked';
  if (mode === 'account' && s.email.endsWith('@guest.invalid')) return 'policy';
  return undefined;
}

/** A user-wide revocation reaches every device; a single-session revocation reaches only that cookie. */
export function matchesSession(target: { userId?: string; sh?: string }, current: { uid?: string; sh?: string }): boolean {
  return (!!target.userId && current.uid === target.userId) || (!!target.sh && current.sh === target.sh);
}

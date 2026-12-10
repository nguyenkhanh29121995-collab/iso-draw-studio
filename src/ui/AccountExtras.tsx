/** v1.22 pieces around the account: the "choose your own password" step after an administrator set a
 *  temporary one, the banner while an admin looks at someone's project, "Download my data", and the
 *  organisation's logo. */
import { useState } from 'react';
import { t } from '../i18n';
import * as C from '../state/cloud';
import { brandImage, passwordHint, useServerConfig } from '../state/config';
import { useEditor } from '../state/store';
import { Icon } from './Icon';

/** Shown over everything while the account must choose a new password; only signing out skips it. */
export function ForcedPassword() {
  const must = C.useCloud((s) => s.status === 'signedIn' && !!s.user?.mustChangePassword && !s.user.guest);
  const email = C.useCloud((s) => s.user?.email ?? '');
  const hint = passwordHint(useServerConfig((x) => x.password), t);
  const [cur, setCur] = useState(''), [next, setNext] = useState(''), [again, setAgain] = useState('');
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  if (!must) return null;
  const mismatch = again.length > 0 && again !== next;
  const go = async () => {
    setErr(''); setBusy(true);
    try { await C.changePasswordForced(cur, next); setCur(''); setNext(''); setAgain(''); useEditor.getState().notify(t('Password changed — welcome!')); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="scrim forced-pw">
      <form className="dlg" role="dialog" aria-modal="true" aria-label={t('Choose your own password')} onSubmit={(e) => { e.preventDefault(); if (!busy && !mismatch) void go(); }}>
        <header><b><Icon name="lock" size={16} /> {t('Choose your own password')}</b></header>
        <div className="dlg-b">
          <p className="muted small">{t('An administrator set a temporary password for {email}. Pick one only you know before you continue.', { email })}</p>
          <input type="email" value={email} autoComplete="username" readOnly hidden />
          <label className="field"><span>{t('Temporary password')}</span><input type="password" value={cur} onChange={(e) => setCur(e.target.value)} autoComplete="current-password" required autoFocus /></label>
          <label className="field"><span>{t('New password')}</span><input type="password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" required minLength={8} /></label>
          <label className="field"><span>{t('New password again')}</span><input type="password" value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="new-password" required minLength={8} aria-invalid={mismatch || undefined} /></label>
          <p className="muted small">{hint}</p>
          {mismatch && <p className="err small" role="alert">{t('The two new passwords are not the same')}</p>}
          {err && <p className="err" role="alert">{err}</p>}
        </div>
        <footer>
          <button type="button" className="link" onClick={() => void C.signOut()}>{t('Sign out')}</button>
          <span className="grow" />
          <button type="submit" className="btn primary" disabled={busy || !cur || next.length < 8 || next !== again}>{busy ? '…' : t('Save and continue')}</button>
        </footer>
      </form>
    </div>
  );
}

/** While an admin looks at someone else's project. */
export function InspectBanner() {
  const ins = useEditor((s) => s.inspecting), present = useEditor((s) => s.present);
  if (!ins || present) return null;
  return (
    <div className="ro-banner inspect-banner" role="status">
      <Icon name="eye" size={16} />
      <span className="ib-text">{t('Admin view of “{name}” by {owner} — read-only, nothing is saved here. This look is in the audit log.', { name: ins.name, owner: ins.owner })}</span>
      <span className="ib-acts">
        <button type="button" className="btn sm primary" onClick={() => void C.leaveInspection()}>{t('Back to my project')}</button>
        <button type="button" className="btn sm" onClick={() => useEditor.getState().set({ dialog: 'admin' })}>{t('Admin panel')}</button>
      </span>
    </div>
  );
}

/** Account → Download my data: everything the server keeps about me, as one JSON file. */
export function DownloadMyData() {
  const [busy, setBusy] = useState(false), [err, setErr] = useState('');
  return <>
    <button type="button" className="link small" disabled={busy} onClick={async () => {
      setBusy(true); setErr('');
      try {
        const blob = await C.myDataExport();
        const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `my-data-${new Date().toISOString().slice(0, 10)}.json`;
        document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
    }}>{busy ? '…' : t('Download my data')}</button>
    {err && <p className="err small" role="alert">{err}</p>}
  </>;
}

/** The organisation's logo (Admin → Appearance), or the built-in cube. */
export function BrandLogo({ size = 26 }: { size?: number }) {
  const src = brandImage(useServerConfig((s) => s.branding.logo));
  const app = useServerConfig((s) => s.branding.appName);
  if (src) return <img className="brand-img" src={src} alt={app} style={{ height: size, maxWidth: size * 4 }} />;
  return <svg width={size} height={size} viewBox="0 0 28 28" stroke="#2b2a27" strokeWidth="1.3" strokeLinejoin="round" aria-hidden="true"><path d="M14 3l9 5v11l-9 5-9-5V8z" fill="#b9e08d" /><path d="M5 8l9 5 9-5M14 13v11" fill="none" /></svg>;
}

/** Under the sign-in form: the organisation's note and its terms / privacy links. */
export function SignInNotes({ where }: { where: 'top' | 'bottom' }) {
  const b = useServerConfig((s) => s.branding);
  if (where === 'top') return <>
    {brandImage(b.logo) && <div className="signin-logo"><BrandLogo size={40} /></div>}
    {b.signInNote && <p className="signin-note">{b.signInNote}</p>}
  </>;
  if (!b.termsUrl && !b.privacyUrl) return null;
  return <p className="muted small signin-links">
    {t('By signing in you accept')} {b.termsUrl && <a href={b.termsUrl} target="_blank" rel="noreferrer">{t('the terms of use')}</a>}
    {b.termsUrl && b.privacyUrl && ' · '}{b.privacyUrl && <a href={b.privacyUrl} target="_blank" rel="noreferrer">{t('the privacy notice')}</a>}
  </p>;
}

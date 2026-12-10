/** Admin → Backup & restore. v1.23: both ways are streams — a download is saved by the browser as it
 *  comes from the database, a restore uploads the file as it is — so the size of the server does not matter. */
import { useState } from 'react';
import { t } from '../../i18n';
import * as C from '../../state/cloudAdmin';
import { fmtBytes, useLock } from './shared';
import { SubSec } from './AdminUsers';

interface Peek { createdAt?: number; counts?: Record<string, number> }
/** what a backup file says about itself in its first bytes (a .gz is unpacked just that far) */
async function peekBackup(file: File): Promise<Peek> {
  let head = new Uint8Array(await file.slice(0, 65536).arrayBuffer());
  if (head[0] === 0x1f && head[1] === 0x8b) {
    if (typeof DecompressionStream === 'undefined') return {};
    const parts: Uint8Array[] = [];
    let n = 0;
    const rd = file.slice(0, 1024 * 1024).stream().pipeThrough(new DecompressionStream('gzip')).getReader();
    try { while (n < 65536) { const { done, value } = await rd.read(); if (done) break; parts.push(value); n += value.length; } }
    catch { /* the slice ends inside the file: what came out is enough */ }
    void rd.cancel().catch(() => undefined);
    head = new Uint8Array(n); let o = 0;
    for (const p of parts) { head.set(p, o); o += p.length; }
  }
  const text = new TextDecoder().decode(head).replace(/^﻿/, '');
  if (!/^\s*\{\s*"format"\s*:\s*"isodraw-backup"/.test(text)) throw new Error(t('This file is not an Iso Draw Studio backup'));
  const at = /"createdAt"\s*:\s*(\d+)/.exec(text)?.[1];
  let counts: Record<string, number> | undefined;
  try { const m = /"counts"\s*:\s*(\{[^{}]*\})/.exec(text)?.[1]; if (m) counts = JSON.parse(m); } catch { counts = undefined; }
  return { createdAt: at ? Number(at) : undefined, counts };
}

/* ----------------------------------------------------- backup / restore */
export function BackupSection({ onRestored }: { onRestored(): void }) {
  const [busy, setBusy] = useState(''), [err, setErr] = useState(''), [note, setNote] = useState('');
  const [pending, setPending] = useState<{ file: File; peek: Peek } | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const lock = useLock();
  const download = () => lock(async () => {
    setBusy('dl'); setErr(''); setNote('');
    try {
      await C.adminBackupCheck();
      const a = document.createElement('a');
      a.href = C.adminBackupUrl(); a.download = '';
      document.body.appendChild(a); a.click(); a.remove();
      setNote(t('The backup is downloading — your browser saves it as it is written.'));
    } catch (e) { setErr((e as Error).message); } finally { setBusy(''); }
  });
  const pick = async (file: File) => {
    setErr(''); setNote('');
    try { setPending({ file, peek: await peekBackup(file) }); }
    catch (e) { setErr((e as Error).message); }
  };
  const restore = () => lock(async () => {
    if (!pending) return;
    setBusy('rs'); setErr(''); setProgress(0);
    try {
      const r = await C.adminRestoreFile(pending.file, (sent, total) => setProgress(total ? sent / total : null));
      setNote(`${t('Restored')}: ${r.users} ${t('accounts')}, ${r.projects} ${t('projects')}, ${r.versions} ${t('versions')}.`);
      setPending(null); onRestored();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(''); setProgress(null); }
  });
  const c = pending?.peek.counts;
  return (
    <>
      <SubSec title={t('Download a backup')} hint={t('Everything in one compressed file (.json.gz): accounts, projects, versions, pictures, share links, groups and settings — written straight from the database, so any size works.')} grid={false}>
        <p className="muted small">{t('The file contains password hashes and two-factor secrets — store it like a password.')}</p>
        <button type="button" className="btn primary" disabled={busy !== ''} onClick={() => void download()}>{busy === 'dl' ? '…' : t('Download backup')}</button>
      </SubSec>
      <SubSec title={t('Restore from a backup')} hint={t('Brings back accounts and projects from a file; existing items with the same id are overwritten, others are kept.')} grid={false}>
        <input type="file" accept=".json,.gz,application/json,application/gzip" disabled={busy !== ''} onChange={(e) => { const f = e.target.files?.[0]; if (f) void pick(f); e.target.value = ''; }} />
        {pending && <div className="restore-confirm">
          <p><b>{pending.file.name}</b> — {fmtBytes(pending.file.size)}
            {pending.peek.createdAt ? <> · {t('made {when}', { when: new Date(pending.peek.createdAt).toLocaleString() })}</> : null}
            {c ? <> · {c.users ?? 0} {t('accounts')}, {c.projects ?? 0} {t('projects')}, {c.versions ?? 0} {t('versions')}</> : null}</p>
          <p className="muted small">{t('This overwrites matching accounts, projects and settings on this server. Download a fresh backup first if unsure.')}</p>
          <div className="acts">
            <button type="button" className="btn danger" disabled={busy !== ''} onClick={() => void restore()}>
              {busy === 'rs' ? (progress !== null && progress < 1 ? t('Restoring… {p}%', { p: Math.floor(progress * 100) }) : t('Finishing…')) : t('Restore now')}</button>
            <button type="button" className="btn" disabled={busy !== ''} onClick={() => setPending(null)}>{t('Cancel')}</button>
          </div>
          {busy === 'rs' && progress !== null && <progress className="restore-progress" max={1} value={progress} aria-label={t('Restore progress')} />}
        </div>}
        <p className="muted small">{t('Files of any size, .json or .json.gz. Everything in the file is restored at once — or nothing, if the file has a problem.')}</p>
      </SubSec>
      {note && <p className="ok-note" role="status">{note}</p>}
      {err && <p className="err" role="alert">{err}</p>}
    </>
  );
}

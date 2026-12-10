import { Loading } from '../Loading';
import { useAdminTopic } from './useAdminLive';
import { useEscapeLayer } from '../escape';
/** Admin → System: live health of the server (database, cache, live editing, memory, activity),
 *  maintenance mode with a scheduled window, and a test email. */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { t } from '../../i18n';
import * as C from '../../state/cloudAdmin';
import { maintenanceActive } from '../../state/config';
import { untilText } from '../../state/maintenance';
import { Icon } from '../Icon';
import { SubSec } from './AdminUsers';
import { DateField } from '../DateField';
import { fmtBytes, useLock } from './shared';

const dur = (sec: number) => {
  const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60);
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m ${sec % 60}s`;
};
function Bars({ data, days, label }: { data: { day: string; n: number }[]; days: number; label: string }) {
  const by = new Map(data.map((d) => [d.day, d.n]));
  const list: { day: string; n: number }[] = [];
  for (let i = days - 1; i >= 0; i--) { const d = new Date(Date.now() - i * 86400e3).toISOString().slice(0, 10); list.push({ day: d, n: by.get(d) ?? 0 }); }
  const max = Math.max(1, ...list.map((x) => x.n)), total = list.reduce((a, x) => a + x.n, 0);
  return (
    <div className="hbars" role="img" aria-label={`${label}: ${total}`}>
      <div className="hbars-head"><b>{label}</b><span className="muted small">{t('{n} in {d} days', { n: total, d: days })}</span></div>
      <div className="hbars-cols">
        {list.map((x) => <span key={x.day} title={`${x.day}: ${x.n}`} style={{ height: `${Math.max(x.n ? 8 : 2, (x.n / max) * 100)}%` }} className={x.n ? '' : 'zero'} />)}
      </div>
    </div>
  );
}

export function HealthSection({ children }: { children?: ReactNode }) {
  const live = useAdminTopic('health', C.adminHealth);
  const h = live.data, err = live.error, at = live.at;
  const card = (ok: boolean | null, title: string, value: string, note?: string) => (
    <div className={'hcard' + (ok === false ? ' bad' : ok ? ' ok' : '')}>
      <span className="muted small">{title}</span><b>{value}</b>{note && <span className="muted small">{note}</span>}
    </div>
  );
  return (
    <div className="asec">
      <h3>{t('System status')}</h3>
      <div className="acts">
        <span className={'overview-live' + (live.status === 'live' ? '' : ' pending')}><i aria-hidden="true" />{live.status === 'live' ? t('Live') : live.status === 'fallback' ? 'Fallback' : t('Loading…')}</span>
        {at > 0 && <span className="muted small">{t('Checked at {time}', { time: new Date(at).toLocaleTimeString() })}</span>}
      </div>
      {err && <p className="err" role="alert">{err}</p>}
      {!h && !err && <Loading rows={4} />}
      <div className="system-health-grid">
        {h && <><section className="system-health-column admin-dashboard-card" data-admin-key="health">
        <div className="hgrid">
          {card(h.db.ok, t('Database'), h.db.ok ? `${h.db.ms} ms` : t('not answering'), 'PostgreSQL')}
          {card(h.cache.ok, t('Cache'), h.cache.ok ? `${h.cache.ms} ms` : t('not answering'), h.cache.kind === 'redis' ? 'Redis' : t('in memory (one server)'))}
          {card(h.mail === 'smtp' ? true : null, t('Email'), h.mail === 'smtp' ? 'SMTP' : t('server log only'), h.mail === 'smtp' ? t('emails are sent') : t('set SMTP_URL to send emails'))}
          {card(h.ai ? true : null, t('AI'), h.ai ? t('configured') : t('off'), h.ai ? undefined : 'AI_API_KEY')}
          {card(null, t('Live editing'), `${h.collab?.rooms ?? 0} ${t('rooms')} · ${h.collab?.editors ?? 0} ${t('editors')}`, `${h.presence?.connections ?? 0} ${t('connections')}`)}
          {card(null, t('Version'), h.version, `Node ${h.node}`)}
          {card(null, t('Uptime'), dur(h.uptimeSec))}
          {card(h.memory.rss < 1.5e9, t('Memory'), fmtBytes(h.memory.rss), `heap ${fmtBytes(h.memory.heapUsed)} / ${fmtBytes(h.memory.heapTotal)}`)}
        </div>
        <h4 className="sub-h">{t('Activity')}</h4>
        <div className="hgrid three">
          {card(null, t('Active in the last 24 h'), String(h.activity.activeUsers.d1))}
          {card(null, t('Active in the last 7 days'), String(h.activity.activeUsers.d7))}
          {card(null, t('Active in the last 30 days'), String(h.activity.activeUsers.d30), t('{n} accounts in total', { n: h.stats.users }))}
        </div>
        </section><section className="system-health-column admin-dashboard-card" data-admin-key="activity">
        <div className="hbars-grid">
          <Bars data={h.activity.signups} days={30} label={t('New accounts')} />
          <Bars data={h.activity.projectsCreated} days={30} label={t('New projects')} />
          <Bars data={h.clientErrors} days={14} label={t('Browser errors')} />
        </div>
        {h.activity.topStorage.length > 0 && <>
          <h4 className="sub-h">{t('Most storage used')}</h4>
          <div className="atable-wrap system-top-storage"><table className="atable compact">
            <thead><tr><th>{t('Person')}</th><th className="rt">{t('Projects')}</th><th className="rt">{t('Storage')}</th></tr></thead>
            <tbody>{h.activity.topStorage.map((u) => <tr key={u.userId}><td>{u.name}<div className="muted small">{u.email}</div></td><td className="rt">{u.projects}</td><td className="rt">{fmtBytes(u.bytes)}</td></tr>)}</tbody>
          </table></div>
        </>}
        </section></>}
        {children}
      </div>
    </div>
  );
}

/** Maintenance window (part of the settings form: saved with "Save changes") + the test email. */
export function MaintenanceSection({ form, patch, meEmail }: { form: C.AdminSettings; patch(fn: (n: C.AdminSettings) => void): void; meEmail: string }) {
  const m = form.maintenance;
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const i = setInterval(() => setNow(Date.now()), 30000); return () => clearInterval(i); }, []);
  const running = maintenanceActive({ ...m, active: false }, now);
  const state = !m.enabled ? t('Off') : running ? t('Running now — people can read but not save') : m.startsAt > now ? t('Planned — starts {when}', { when: untilText(m.startsAt - now) }) : t('Finished');
  const [to, setTo] = useState(''), [mail, setMail] = useState<{ ok: boolean; text: string } | null>(null), [busy, setBusy] = useState(false);
  const lock = useLock();
  const test = () => lock(async () => {
    setBusy(true); setMail(null);
    try {
      const r = await C.adminTestMail(to.trim() || undefined);
      setMail(r.ok ? { ok: true, text: r.kind === 'smtp' ? t('Sent through SMTP in {ms} ms — check the inbox (and the spam folder).', { ms: r.ms ?? 0 }) : t('No SMTP server is set: the email was written to the server log instead.') }
        : { ok: false, text: t('Sending failed: {error}', { error: r.error ?? '?' }) });
    } catch (e) { setMail({ ok: false, text: (e as Error).message }); } finally { setBusy(false); }
  });
  return (
    <>
      <SubSec title={t('Maintenance mode')} hint={t('For upgrades and database work: everyone can open and read diagrams, nobody but admins can save.')} grid={false}>
        <label className="ag-kid solo-flat">
          <input type="checkbox" className="pcheck" checked={m.enabled} onChange={(e) => patch((n) => { n.maintenance.enabled = e.target.checked; })} />
          <span className="ag-kid-main"><b>{t('Maintenance mode')}</b><small className="muted">{t('Before the start time everyone sees a banner with a countdown; during the window the app is read-only (admins keep working).')}</small></span>
        </label>
        <p className={'maint-state' + (running ? ' on' : '')} role="status"><Icon name="wrench" size={14} /> {state}</p>
        <p className="muted small">{t('During maintenance every button is locked for people who are not admins, Sign in included. Admins sign in at')} <code>{location.origin}/?signin</code></p>
        <div className="asub-body inner">
          <label className="afield span2"><span>{t('Message to show')}</span>
            <textarea rows={2} maxLength={300} value={m.message} placeholder={t('e.g. Upgrading to the new version — back by 22:00.')} onChange={(e) => patch((n) => { n.maintenance.message = e.target.value; })} /></label>
          <div className="afield"><span>{t('Starts (empty = right away)')}</span>
            <DateField value={m.startsAt} label={t('Starts')} placeholder={t('Right away')} onChange={(v) => patch((n) => { n.maintenance.startsAt = v; })} /></div>
          <div className="afield"><span>{t('Ends (empty = until turned off)')}</span>
            <DateField value={m.endsAt} label={t('Ends')} placeholder={t('Until turned off')} min={m.startsAt || undefined} onChange={(v) => patch((n) => { n.maintenance.endsAt = v; })} /></div>
        </div>
        {m.endsAt > 0 && m.startsAt > 0 && m.endsAt <= m.startsAt && <p className="err small">{t('The end must be after the start.')}</p>}
      </SubSec>
      <SubSec title={t('Test email')} hint={t('Check that password resets, invitations and verification emails get out.')} grid={false}>
        <div className="acts">
          <input className="admin-search inline" type="email" value={to} placeholder={meEmail || 'name@company.com'} aria-label={t('Send to')} onChange={(e) => setTo(e.target.value)} />
          <button type="button" className="btn sm primary" disabled={busy} onClick={() => void test()}><Icon name="mail" size={13} /> {busy ? '…' : t('Send a test email')}</button>
        </div>
        {mail && <p className={mail.ok ? 'ok-note' : 'err'} role="status">{mail.text}</p>}
      </SubSec>
    </>
  );
}

/** The admin panel's header switch: turn maintenance on now (for a while or until turned off) or
 *  off again, saved at once — without going through the Maintenance section and "Save changes". */
export function QuickMaintenance({ saved, onSaved }: { saved: C.AdminSettings; onSaved(s: C.AdminSettings): void }) {
  const m = saved.maintenance;
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const i = setInterval(() => setNow(Date.now()), 20000); return () => clearInterval(i); }, []);
  const running = maintenanceActive({ ...m, active: false }, now), planned = m.enabled && !running && m.startsAt > now;
  const [open, setOpen] = useState(false), [msg, setMsg] = useState(m.message), [mins, setMins] = useState(60);
  const [busy, setBusy] = useState(false), [err, setErr] = useState('');
  useEscapeLayer(open, () => { setOpen(false); (document.activeElement as HTMLElement | null)?.blur(); });
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node) && !(e.target as Element).closest?.('.paper-select-menu')) setOpen(false); };
    addEventListener('pointerdown', onDown, true);
    return () => { removeEventListener('pointerdown', onDown, true); };
  }, [open]);
  const lock = useLock();
  const save = (next: C.AdminSettings['maintenance']) => lock(async () => {
    setBusy(true); setErr('');
    try { onSaved(await C.adminSaveSettings({ ...saved, maintenance: next })); setOpen(false); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  });
  const hhmm = (ts: number) => new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const label = running ? (m.endsAt ? t('Maintenance until {time}', { time: hhmm(m.endsAt) }) : t('Maintenance on')) : planned ? t('Maintenance at {time}', { time: hhmm(m.startsAt) }) : t('Maintenance off');
  return (
    <div className="maint-quick" ref={box}>
      <button type="button" className={'btn sm' + (running ? ' maint-on' : planned ? ' maint-planned' : '')} aria-haspopup="dialog" aria-expanded={open}
        onClick={() => { setMsg(m.message); setErr(''); setOpen(!open); }}>
        <Icon name="wrench" size={14} /> {label}
      </button>
      {open && <div className="maint-pop" role="dialog" aria-label={t('Maintenance mode')}>
        {running || planned ? <>
          <p className="maint-pop-state"><b>{running ? t('Maintenance in progress') : t('Planned maintenance {when}', { when: untilText(m.startsAt - now) })}</b>
            <span className="muted small">{m.endsAt ? t('Ends at {time}', { time: new Date(m.endsAt).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' }) }) : t('Until turned off')}</span></p>
          {m.message && <p className="muted small">“{m.message}”</p>}
          <div className="acts">
            <button type="button" className="btn sm primary" disabled={busy} onClick={() => void save({ ...m, enabled: false })}>{busy ? '…' : running ? t('Turn maintenance off') : t('Cancel the planned maintenance')}</button>
            {running && <button type="button" className="btn sm" disabled={busy} onClick={() => void save({ ...m, endsAt: Math.max(m.endsAt || now, now) + 30 * 60e3 })}>{t('+30 min')}</button>}
          </div>
        </> : <>
          <p className="muted small">{t('Starts right away: everyone can still read diagrams, only admins can save.')}</p>
          <label className="afield"><span>{t('Message to show')}</span>
            <input value={msg} maxLength={300} placeholder={t('e.g. Upgrading to the new version — back by 22:00.')} onChange={(e) => setMsg(e.target.value)} /></label>
          <div className="afield"><span>{t('For')}</span>
            <div className="seg sm" role="radiogroup" aria-label={t('For')}>
              {[[30, t('30 min')], [60, t('1 hour')], [120, t('2 hours')], [0, t('Until turned off')]].map(([v, l]) => (
                <button key={v} type="button" role="radio" aria-checked={mins === v} className={mins === v ? 'on' : ''} onClick={() => setMins(v as number)}>{l}</button>))}
            </div>
          </div>
          <div className="acts"><button type="button" className="btn sm primary" disabled={busy} onClick={() => void save({ enabled: true, message: msg.trim(), startsAt: 0, endsAt: mins ? Date.now() + mins * 60e3 : 0 })}><Icon name="wrench" size={13} /> {busy ? '…' : t('Turn maintenance on now')}</button></div>
          <p className="muted small">{t('To plan it for later, use Maintenance & email.')}</p>
        </>}
        {err && <p className="err small">{err}</p>}
      </div>}
    </div>
  );
}

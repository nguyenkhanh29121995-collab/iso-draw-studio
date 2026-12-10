import { useAdminRevision } from './useAdminLive';
/** Admin → Messages (v1.22): one message to many people — everyone, a group, the staff or whoever was
 *  active lately — in the app (the bell) and / or by e-mail. The number of recipients is shown before
 *  anything is sent. */
import { useEffect, useState } from 'react';
import { t } from '../../i18n';
import * as C from '../../state/cloudAdmin';
import { Icon } from '../Icon';
import { Select } from '../Select';
import { useLock } from './shared';

export function BroadcastSection({ smtp }: { smtp: boolean }) {
  const [audience, setAudience] = useState<C.Audience>('all'), [groupId, setGroupId] = useState(''), [activeDays, setActiveDays] = useState(30);
  const [subject, setSubject] = useState(''), [message, setMessage] = useState(''), [link, setLink] = useState('');
  const [inApp, setInApp] = useState(true), [email, setEmail] = useState(false);
  const [groups, setGroups] = useState<C.AdminGroupSummary[]>([]);
  const [count, setCount] = useState<{ people: number; sample?: string[] } | null>(null);
  const [busy, setBusy] = useState(false), [err, setErr] = useState(''), [done, setDone] = useState('');
  const [confirming, setConfirming] = useState(false);
  const groupsRevision = useAdminRevision('groups');
  const audienceRevision = useAdminRevision('users','groups');
  useEffect(() => { if (audience !== 'group') return; let active = true; C.adminGroups().then(g => { if (active) setGroups(g); }).catch(() => { if (active) setGroups([]); }); return () => { active = false; }; }, [audience, groupsRevision]);
  // how many people get it, whenever the audience changes
  useEffect(() => {
    setCount(null); setConfirming(false);
    if (audience === 'group' && !groupId) return;
    let active = true;
    const h = setTimeout(() => { C.adminBroadcast({ audience, groupId: groupId || undefined, activeDays, dryRun: true }).then(r => { if (active) setCount(r); }).catch(() => { if (active) setCount(null); }); }, 150);
    return () => { active = false; clearTimeout(h); };
  }, [audience, groupId, activeDays, audienceRevision]);
  const lock = useLock();
  const send = () => lock(async () => {
    setBusy(true); setErr('');
    try {
      const r = await C.adminBroadcast({ audience, groupId: groupId || undefined, activeDays, subject: subject.trim(), message: message.trim(), link: link.trim() || undefined, inApp, email });
      setDone(email ? (r.mail === 'smtp' ? t('Sent to {n} people — the e-mails go out one by one in the background.', { n: r.people }) : t('Sent to {n} people in the app. No e-mail server is set, so the e-mails were written to the server log.', { n: r.people }))
        : t('Sent to {n} people in the app.', { n: r.people }));
      setSubject(''); setMessage(''); setLink(''); setConfirming(false);
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  });
  const ready = subject.trim() && message.trim() && (inApp || email) && (count?.people ?? 0) > 0;
  return (
    <div className="asec">
      <h3>{t('Messages to people')}</h3>
      <p className="muted small">{t('For news that is not a banner: a planned change, a new feature, a policy. It arrives in the bell at the top right and, if you like, by e-mail.')}</p>
      <div className="admin-pair admin-broadcast-grid"><section className="admin-dashboard-card admin-broadcast-fields">
        <label className="afield"><span>{t('To')}</span>
          <Select value={audience} aria-label={t('To')} onChange={(e) => setAudience(e.target.value as C.Audience)}>
            <option value="all">{t('Everyone with an account')}</option><option value="group">{t('A group')}</option>
            <option value="active">{t('People active lately')}</option><option value="staff">{t('Admins, auditors and support')}</option></Select></label>
        {audience === 'group' && <label className="afield"><span>{t('Group')}</span>
          <Select value={groupId} aria-label={t('Group')} onChange={(e) => setGroupId(e.target.value)}><option value="">{t('— pick a group —')}</option>{groups.map((g) => <option key={g.id} value={g.id}>{g.name} ({g.members})</option>)}</Select></label>}
        {audience === 'active' && <label className="afield"><span>{t('Active in the last … days')}</span>
          <input type="number" min={1} max={365} value={activeDays} onChange={(e) => setActiveDays(Math.max(1, Math.min(365, +e.target.value || 30)))} /></label>}
        <div className="afield"><span>{t('Recipients')}</span>
          <b className="recips">{count ? t('{n} people', { n: count.people }) : '…'}</b>
          {count?.sample?.length ? <small className="muted">{count.sample.join(', ')}{count.people > count.sample.length ? ', …' : ''}</small> : null}</div>
        </section><section className="admin-dashboard-card admin-broadcast-fields"><label className="afield span2"><span>{t('Subject')}</span><input value={subject} maxLength={140} placeholder={t('e.g. Upgrade on Saturday 22:00')} onChange={(e) => setSubject(e.target.value)} /></label>
        <label className="afield span2"><span>{t('Message')}</span><textarea rows={5} maxLength={4000} value={message} onChange={(e) => setMessage(e.target.value)} /></label>
        <label className="afield span2"><span>{t('Link (optional, https://…)')}</span><input value={link} placeholder="https://wiki.company.com/…" onChange={(e) => setLink(e.target.value)} /></label>
      </section></div>
      <div className="acts">
        <label className="au-feat"><input type="checkbox" className="pcheck" checked={inApp} onChange={(e) => setInApp(e.target.checked)} /><span>{t('In the app (the bell)')}</span></label>
        <label className="au-feat"><input type="checkbox" className="pcheck" checked={email} onChange={(e) => setEmail(e.target.checked)} /><span>{t('By e-mail')}{!smtp && <small className="muted"> · {t('no e-mail server: written to the server log')}</small>}</span></label>
      </div>
      {!confirming ? <div className="acts"><button type="button" className="btn primary" disabled={!ready || busy} onClick={() => setConfirming(true)}><Icon name="megaphone" size={14} /> {t('Send…')}</button></div>
        : <div className="restore-confirm">
          <p>{t('Send “{subject}” to {n} people{how}?', { subject: subject.trim(), n: count?.people ?? 0, how: inApp && email ? t(' in the app and by e-mail') : email ? t(' by e-mail') : t(' in the app') })}</p>
          <div className="acts"><button type="button" className="btn sm primary" disabled={busy} onClick={() => void send()}>{busy ? '…' : t('Yes, send it')}</button><button type="button" className="btn sm" onClick={() => setConfirming(false)}>{t('Cancel')}</button></div>
        </div>}
      {err && <p className="err" role="alert">{err}</p>}
      {done && <p className="ok-note" role="status"><Icon name="check" size={14} /> {done}</p>}
    </div>
  );
}

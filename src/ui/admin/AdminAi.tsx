import { useAdminRevision } from './useAdminLive';
/** Admin → AI usage & limits: how often each person may call the AI, which model the server uses,
 *  and who used how much this month (requests and tokens). */
import { useEffect, useState } from 'react';
import { t } from '../../i18n';
import * as C from '../../state/cloudAdmin';
import { Icon } from '../Icon';
import { SubSec } from './AdminUsers';
import { fmtAgo } from './shared';

const KIND: Record<string, string> = { diagram: 'Diagram generation', schema: 'Database assistant' };
const n = (x: number) => x.toLocaleString();

export function AiSection({ form, patch }: { form: C.AdminSettings; patch(fn: (n: C.AdminSettings) => void): void }) {
  const [data, setData] = useState<Awaited<ReturnType<typeof C.adminAi>> | null>(null);
  const [err, setErr] = useState('');
  const revision = useAdminRevision('ai');
  useEffect(() => { C.adminAi().then(setData).catch((e: Error) => setErr(e.message)); }, [revision]);
  const total = (data?.summary ?? []).reduce((a, r) => ({ req: a.req + r.requests, inp: a.inp + r.inputTokens, out: a.out + r.outputTokens }), { req: 0, inp: 0, out: 0 });
  const ai = form.ai;
  return (
    <div className="asec admin-ai-grid">
      <h3>{t('AI usage & limits')}</h3>
      {data && !data.configured && <p className="au-locked-note" role="note"><Icon name="spark" size={14} /> {t('AI is not configured on this server: set AI_API_KEY (and AI_PROVIDER) in .env.')}</p>}
      <SubSec title={t('Limits')} hint={t('Per person. Groups and people can get their own monthly cap (Users → Manage, Groups).')}>
        <label className="afield"><span>{t('Requests per person per hour')}</span>
          <input type="number" min={1} max={10000} value={ai.perHour} onChange={(e) => patch((x) => { x.ai.perHour = Math.max(1, +e.target.value || 1); })} /></label>
        <label className="afield"><span>{t('Requests per person per month')}</span>
          <input type="number" min={0} max={1000000} value={ai.perMonth} onChange={(e) => patch((x) => { x.ai.perMonth = Math.max(0, +e.target.value || 0); })} />
          <small className="muted">{t('0 = no monthly cap')}</small></label>
        <label className="afield"><span>{t('Model')}</span>
          <input value={ai.model} maxLength={100} placeholder={data?.envModel ?? t('the server default')} onChange={(e) => patch((x) => { x.ai.model = e.target.value; })} />
          <small className="muted">{t('Empty = AI_MODEL from .env')}{data?.provider ? ` · ${t('provider')}: ${data.provider}` : ''}</small></label>
      </SubSec>
      <section className="admin-dashboard-card admin-ai-report"><h4 className="sub-h">{t('This month')}</h4>
      {err && <p className="err" role="alert">{err}</p>}
      {data && <>
        <div className="hgrid three">
          <div className="hcard"><span className="muted small">{t('Requests')}</span><b>{n(total.req)}</b></div>
          <div className="hcard"><span className="muted small">{t('Input tokens')}</span><b>{n(total.inp)}</b></div>
          <div className="hcard"><span className="muted small">{t('Output tokens')}</span><b>{n(total.out)}</b></div>
        </div>
        <div className="atable-wrap"><table className="atable compact">
          <thead><tr><th>{t('Person')}</th><th className="rt">{t('Requests')}</th><th className="rt">{t('Input tokens')}</th><th className="rt">{t('Output tokens')}</th>{ai.perMonth > 0 && <th className="rt">{t('Of the monthly cap')}</th>}</tr></thead>
          <tbody>
            {data.summary.map((r) => (
              <tr key={r.userId ?? '-'}>
                <td>{r.name ?? t('(deleted account)')}<div className="muted small">{r.email ?? ''}</div></td>
                <td className="rt">{n(r.requests)}</td><td className="rt">{n(r.inputTokens)}</td><td className="rt">{n(r.outputTokens)}</td>
                {ai.perMonth > 0 && <td className="rt"><span className={'meter' + (r.requests >= ai.perMonth ? ' full' : '')}><i style={{ width: `${Math.min(100, (r.requests / ai.perMonth) * 100)}%` }} /></span> {Math.round((r.requests / ai.perMonth) * 100)}%</td>}
              </tr>
            ))}
          </tbody>
        </table>
        {!data.summary.length && <p className="muted small audit-empty">{t('Nobody used the AI this month.')}</p>}</div>
        <h4 className="sub-h">{t('Latest requests')}</h4>
        <div className="atable-wrap"><table className="atable compact">
          <thead><tr><th>{t('When')}</th><th>{t('Person')}</th><th>{t('What')}</th><th>{t('Model')}</th><th className="rt">{t('Tokens in · out')}</th></tr></thead>
          <tbody>
            {data.recent.map((r, i) => (
              <tr key={r.id ?? i} className={r.ok ? '' : 'dim'}>
                <td title={new Date(r.at).toLocaleString()}>{fmtAgo(r.at)}</td>
                <td>{r.email ?? '—'}</td>
                <td>{t(KIND[r.kind] ?? r.kind)}{!r.ok && <span className="tagchip">{t('failed')}</span>}</td>
                <td className="mono small">{r.model || '—'}</td>
                <td className="rt">{n(r.inputTokens)} · {n(r.outputTokens)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!data.recent.length && <p className="muted small audit-empty">{t('No AI requests yet.')}</p>}</div>
      </>}
      </section>
    </div>
  );
}

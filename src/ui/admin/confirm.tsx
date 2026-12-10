/** v1.28 (A1/A2): one confirmation dialog for the Admin panel, in the panel's own style (instead of the
 *  browser's window.confirm). `askChoice` resolves with the id of the button pressed, or null when the
 *  person cancels (Escape, the scrim, or the last "Cancel"-type button). */
import { useEffect, useRef, useState } from 'react';
import { t } from '../../i18n';
import { useEscapeLayer } from '../escape';

export interface Choice { id: string; label: string; tone?: 'primary' | 'danger' }
interface Request { title: string; body?: string; choices: Choice[]; resolve(id: string | null): void }

let show: ((r: Request | null) => void) | null = null;
let pending: Request | null = null;

export function askChoice(title: string, body: string | undefined, choices: Choice[]): Promise<string | null> {
  return new Promise((resolve) => {
    pending?.resolve(null);
    pending = { title, body, choices, resolve };
    if (show) show(pending); else { pending = null; resolve(window.confirm(body ? `${title}\n\n${body}` : title) ? choices[0].id : null); }
  });
}
/** yes / no: true when the first (confirming) button is pressed */
export async function confirmAction(title: string, body: string, ok: string, danger = false): Promise<boolean> {
  return (await askChoice(title, body, [{ id: 'ok', label: ok, tone: danger ? 'danger' : 'primary' }, { id: 'cancel', label: t('Cancel') }])) === 'ok';
}

export function ConfirmHost() {
  const [req, setReq] = useState<Request | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { show = setReq; return () => { show = null; pending?.resolve(null); pending = null; }; }, []);
  const finish = (id: string | null) => { const r = req; pending = null; setReq(null); r?.resolve(id === 'cancel' ? null : id); };
  useEscapeLayer(!!req, () => finish(null), 90);
  useEffect(() => { if (req) box.current?.querySelector<HTMLElement>('.btn.primary, .btn.danger, .btn')?.focus(); }, [req]);
  if (!req) return null;
  return <div className="admin-confirm-scrim" onPointerDown={(e) => { if (e.target === e.currentTarget) finish(null); }}>
    <div ref={box} className="admin-confirm" role="alertdialog" aria-modal="true" aria-labelledby="admin-confirm-title" aria-describedby={req.body ? 'admin-confirm-body' : undefined}>
      <h3 id="admin-confirm-title">{req.title}</h3>
      {req.body && <p id="admin-confirm-body">{req.body}</p>}
      <div className="acts">
        {req.choices.map((c) => <button key={c.id} type="button" className={'btn sm' + (c.tone ? ' ' + c.tone : '')} onClick={() => finish(c.id)}>{c.label}</button>)}
      </div>
    </div>
  </div>;
}

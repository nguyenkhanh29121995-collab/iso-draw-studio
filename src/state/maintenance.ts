/** Maintenance mode on the client: while the admin's maintenance window runs, the editor is
 *  read-only for everyone but admins (the server refuses their saves anyway, with 503). When it
 *  ends, the editor opens up again and anything that could not be saved is sent. */
import { t } from '../i18n';
import { maintenanceActive, useServerConfig } from './config';
import { scheduleSync, useCloud } from './cloud';
import { useEditor } from './store';

/** "in 2 h 5 min" for countdowns */
export function untilText(ms: number): string {
  const m = Math.max(1, Math.round(ms / 60000));
  if (m < 60) return t('in {n} min', { n: m });
  const h = Math.floor(m / 60), r = m % 60;
  if (h < 48) return r ? t('in {h} h {m} min', { h, m: r }) : t('in {h} h', { h });
  return t('in {n} days', { n: Math.round(h / 24) });
}

/** Should this person's editor be frozen right now? */
export function maintenanceFrozen(now = Date.now()): boolean {
  const m = useServerConfig.getState().maintenance;
  return maintenanceActive(m, now) && !useCloud.getState().user?.admin;
}

let forced = false;
function apply() {
  if (useCloud.getState().blocked) return;
  const frozen = maintenanceFrozen();
  const ed = useEditor.getState();
  if (frozen && (!ed.readOnly || !ed.readOnlyReason)) {
    // a view-only share stays view-only afterwards: only undo what maintenance did
    if (!ed.readOnly || ed.roomLocked) forced = true;
    useEditor.setState({ readOnly: true, readOnlyReason: t('Maintenance in progress — changes cannot be saved right now') });
  } else if (!frozen && ed.readOnlyReason) {
    const role = useCloud.getState().remote[ed.doc.id]?.role;
    useEditor.setState({ readOnly: ed.roomLocked || (forced ? role === 'view' || !!ed.inspecting : ed.readOnly), readOnlyReason: undefined });
    forced = false;
    if (useCloud.getState().sync === 'error') scheduleSync(500);
  }
}

let started = false;
export function startMaintenanceWatch() {
  if (started) return;
  started = true;
  apply();
  useServerConfig.subscribe((s, p) => { if (s.maintenance !== p.maintenance) apply(); });
  useCloud.subscribe((s, p) => { if (s.user?.admin !== p.user?.admin || s.blocked !== p.blocked) apply(); });
  // opening another project resets readOnly: freeze it again
  useEditor.subscribe((s, p) => { if (s.readOnly !== p.readOnly || s.doc.id !== p.doc.id) apply(); });
  // a planned window starts and ends by the clock
  setInterval(apply, 15_000);
}

/** Admin → Features → Sharing rules (v1.24): who people may add to their projects, who makes team
 *  projects, and the role new team projects give the group. The switches above decide what exists;
 *  these rules decide how it is used. Per group and per person, the switches can be turned off
 *  (Groups, Users → Manage). */
import { t } from '../../i18n';
import type * as C from '../../state/cloudAdmin';
import { Select } from '../Select';
import { SubSec } from './AdminUsers';

export function SharingRules({ form, patch }: { form: C.AdminSettings; patch(fn: (n: C.AdminSettings) => void): void }) {
  const s = form.sharing ?? { scope: 'anyone', teamCreators: 'members', teamDefaultRole: 'edit' };
  const set = (fn: (x: C.AdminSettings['sharing']) => void) => patch((n) => { n.sharing = { ...s, ...n.sharing }; fn(n.sharing); });
  const c = form.features.collaboration;
  return (
    <SubSec title={t('Sharing rules')} hint={t('How people share inside the organisation. Admins are never limited by these rules.')}>
      <label className="afield"><span>{t('Who can be added to a project')}</span>
        <Select value={s.scope} onChange={(e) => set((x) => { x.scope = e.target.value as 'anyone' | 'groups'; })} disabled={!c.shareUsers && !c.shareGroups}>
          <option value="anyone">{t('Anyone with an account on this server')}</option>
          <option value="groups">{t('Only people and groups the sharer belongs to')}</option>
        </Select>
        <small className="muted">{t('“Only … belongs to”: a person can add colleagues from their own groups, and those groups — nobody else.')}</small></label>
      <label className="afield"><span>{t('Who makes team projects')}</span>
        <Select value={s.teamCreators} onChange={(e) => set((x) => { x.teamCreators = e.target.value as 'members' | 'managers'; })} disabled={!c.groupProjects}>
          <option value="members">{t('Every member of the group')}</option>
          <option value="managers">{t('Only the managers of the group')}</option>
        </Select></label>
      <label className="afield"><span>{t('New team projects give the group')}</span>
        <Select value={s.teamDefaultRole} onChange={(e) => set((x) => { x.teamDefaultRole = e.target.value as 'view' | 'edit'; })} disabled={!c.groupProjects}>
          <option value="edit">{t('Can edit')}</option>
          <option value="view">{t('Can view')}</option>
        </Select>
        <small className="muted">{t('The owner or a group manager can change it per project in Share.')}</small></label>
    </SubSec>
  );
}

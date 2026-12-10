/** Account chip + sync status in the top bar — its own module so the dialogs behind it
 *  (account, share, versions, trash) load only when one is opened. */
import { useEffect } from 'react';
import { t } from '../i18n';
import * as C from '../state/cloud';
import { useEditor } from '../state/store';
import { Icon } from './Icon';

/** Account chip + sync status in the top bar. */
export function CloudChip() {
  const cloud = C.useCloud(), docId = useEditor((s) => s.doc.id), readOnly = useEditor((s) => s.readOnly), roReason = useEditor((s) => s.readOnlyReason);
  const set = useEditor((s) => s.set);
  useEffect(() => { if (cloud.sync === 'conflict') set({ dialog: 'conflict' }); }, [cloud.sync, set]);
  const label = t(C.syncLabel(cloud, docId));
  const cls = cloud.sync === 'error' || cloud.sync === 'conflict' ? 'bad' : cloud.sync === 'syncing' ? 'busy' : cloud.status === 'signedIn' ? 'ok' : '';
  return (
    <div className="cloud-chip">
      <button type="button" className={'sync ' + cls} title={cloud.lastError ?? label} onClick={() => (cloud.sync === 'error' ? void C.syncNow() : set({ dialog: cloud.status === 'signedIn' ? 'versions' : 'account' }))}>
        <Icon name={cloud.status === 'offline' ? 'folder' : 'cloud'} size={15} /><span className="hide-sm">{readOnly ? (roReason ? t('Maintenance') : t('View only')) : label}</span>
      </button>
      <button type="button" className="acct-b" title={cloud.user ? (cloud.user.guest ? t('Guest — create an account to open your projects anywhere') : cloud.user.email) : t('Sign in')} aria-label={cloud.user ? t('Account') : t('Sign in')} onClick={() => set({ dialog: 'account' })}>
        {cloud.user ? <span className="av">{cloud.user.guest ? 'G' : cloud.user.name.slice(0, 2).toUpperCase()}</span> : <span className="hide-sm">{cloud.status === 'offline' ? t('Offline') : t('Sign in')}</span>}
      </button>
    </div>
  );
}

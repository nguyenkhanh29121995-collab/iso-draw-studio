/** Cloud sync: the bridge to the live co-editing session (registered at import). */
import { t } from '../../i18n';
import { connectCloud } from '../../collab/registry';
import { cs, ed, revision, setRemote, synced, useCloud } from './core';

/* ------------------------------------------------- live co-editing (Yjs) */
/** The Yjs session (collab/provider.ts) reports through here; cloud.ts keeps the server bookkeeping. */
connectCloud({
  meta: (id) => cs().remote[id],
  base: (id) => synced.get(id) ?? null,
  revision,
  confirmed(id, doc) {
    const m = cs().remote[id];
    if (m) setRemote(id, { ...m, localUpdatedAt: doc.updatedAt, contentKey: revision(doc) });
    synced.set(id, doc);
  },
  status(state, serverVersion) {
    if (state === 'conflict') { useCloud.setState({ sync: 'conflict', conflict: { serverVersion: serverVersion ?? 0 } }); return; }
    if (cs().sync === 'conflict' && state !== 'synced') return;
    useCloud.setState(state === 'offline'
      ? { sync: 'local', lastError: t('Offline — your changes are kept here and sync when the connection is back') }
      : { sync: state, lastError: undefined, ...(state === 'synced' ? { conflict: undefined } : {}) });
  },
  notify: (text) => ed().notify(t(text))
});

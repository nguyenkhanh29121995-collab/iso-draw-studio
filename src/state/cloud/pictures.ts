/** Cloud sync: the blob store backends for pictures (registered at import). */
import { setBlobBackends } from '../../collab/blobs';
import { cs } from './core';
import { BASE, api } from './http';

/* ------------------------------------------------------------------ pictures */
/** Pictures live in the server's blob store (v1.15): read by key (public, cached for good), uploaded
 *  once by whoever adds them. Without a server these do nothing and pictures stay in this browser. */
setBlobBackends({
  async fetchRemote(key) {
    if (cs().status === 'offline' || cs().status === 'checking') return null;
    const res = await fetch(BASE + '/api/blobs/' + key, { credentials: BASE ? 'include' : 'same-origin' }).catch(() => null);
    if (!res?.ok) return null;
    const text = await res.text();
    return text.startsWith('data:image/') ? text : null;
  },
  async missingRemote(keys) {
    if (cs().status !== 'signedIn') throw new Error('not signed in');
    return (await api<{ missing: string[] }>('POST', '/api/blobs/missing', { keys })).missing;
  },
  async uploadRemote(key, dataUrl) { await api('PUT', '/api/blobs/' + key, { dataUrl }); }
});

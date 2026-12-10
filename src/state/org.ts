/** Organisation templates & shape libraries published by admins (Admin → Templates & libraries).
 *  The list follows the server's `orgAt` stamp in /api/config: when an admin changes something every
 *  open tab gets a config event, sees a new stamp and reloads the list — no F5. Asset data is fetched
 *  when first needed and cached per version. */
import { create } from 'zustand';
import { api, useCloud } from './cloud';
import { useServerConfig } from './config';
import type { DiagramPage, LibraryItem, DiagramDocument } from '../core/types';

export interface OrgAssetMeta { id: string; kind: 'template' | 'library'; name: string; description: string; updatedAt: number; bytes: number; items: number }
export interface OrgTemplateData { page: DiagramPage; assets?: DiagramDocument['assets'] }
export interface OrgLibraryData { items: LibraryItem[]; assets?: DiagramDocument['assets'] }

interface OrgState { assets: OrgAssetMeta[]; loadedAt: string | null; data: Record<string, { at: number; data: unknown }> }
export const useOrg = create<OrgState>(() => ({ assets: [], loadedAt: null, data: {} }));

let loading: Promise<void> | null = null;
export async function refreshOrgAssets(force = false) {
  const signedIn = useCloud.getState().status === 'signedIn';
  const stamp = useServerConfig.getState().orgAt ?? '0';
  if (!signedIn) { if (useOrg.getState().assets.length) useOrg.setState({ assets: [], loadedAt: null, data: {} }); return; }
  if (!force && useOrg.getState().loadedAt === stamp) return;
  if (loading) return loading;
  loading = (async () => {
    try {
      const r = await api<{ assets: OrgAssetMeta[] }>('GET', '/api/org/assets');
      // drop cached data of assets that changed or went away
      const keep: OrgState['data'] = {};
      for (const a of r.assets) { const d = useOrg.getState().data[a.id]; if (d && d.at === a.updatedAt) keep[a.id] = d; }
      useOrg.setState({ assets: r.assets, loadedAt: stamp, data: keep });
    } catch { /* offline: keep what we have */ } finally { loading = null; }
  })();
  return loading;
}

export async function orgAssetData<T>(id: string): Promise<T> {
  const meta = useOrg.getState().assets.find((a) => a.id === id);
  const hit = useOrg.getState().data[id];
  if (hit && meta && hit.at === meta.updatedAt) return hit.data as T;
  const r = await api<{ data: T; updatedAt: number }>('GET', '/api/org/assets/' + encodeURIComponent(id));
  useOrg.setState({ data: { ...useOrg.getState().data, [id]: { at: r.updatedAt, data: r.data } } });
  return r.data;
}

/** keep the list in step with sign-in and with the admin's changes */
export function startOrgSync() {
  void refreshOrgAssets();
  useServerConfig.subscribe((s, prev) => { if (s.orgAt !== prev.orgAt) void refreshOrgAssets(); });
  useCloud.subscribe((s, prev) => { if (s.status !== prev.status) void refreshOrgAssets(true); });
}

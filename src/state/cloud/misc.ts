/** Cloud sync: inspection, export logging, AI calls, invites and status helpers. */
import { t } from '../../i18n';
import { createDocument } from '../../core/model';
import { loadProject, restoreHistory } from '../persistence';
import type { CloudState } from './types';
import { cs, ed } from './core';
import { api, request } from './http';

export async function leaveInspection() {
  const back = ed().inspecting?.backTo;
  if (back) {
    try { const r = await loadProject(back); ed().setDoc(r.doc); restoreHistory(r.history, r.doc); return; } catch { /* gone: a blank one */ }
  }
  ed().setDoc(createDocument(t('Untitled diagram')));
}

/** the editor made a file (PNG, PDF, draw.io …) of a project on the server: it goes into the audit log */
export function reportExport(file: string) {
  const id = ed().doc.id;
  if (cs().status !== 'signedIn' || cs().user?.guest || !cs().remote[id]) return;
  const format = /\.([a-z0-9]+)$/i.exec(file)?.[1]?.toLowerCase() ?? 'file';
  void request('POST', `/api/projects/${encodeURIComponent(id)}/export-log`, { format, file: file.slice(0, 160) }).catch(() => undefined);
}

/** v1.36: personal diagram tokens — what an AI assistant connected through MCP uses to draw into
 *  this person's projects (Settings → AI assistants). The secret comes back once, when made. */
export interface MyToken { id: string; name: string; prefix: string; createdAt: number; expiresAt: number | null; lastUsedAt: number | null; revokedAt: number | null; expired: boolean }
export const myTokens = () => api<{ tokens: MyToken[]; enabled: boolean }>('GET', '/api/me/tokens');
export const createMyToken = (name: string, expiresInDays: number) => api<MyToken & { token: string }>('POST', '/api/me/tokens', { name, expiresInDays });
export const revokeMyToken = (id: string) => api<{ ok: true }>('DELETE', `/api/me/tokens/${encodeURIComponent(id)}`);

export async function aiDiagram(prompt: string): Promise<string> {
  const r = await api<{ mermaid: string }>('POST', '/api/ai/diagram', { prompt });
  return r.mermaid;
}
/** Database pages: the schema revised by the assistant (the whole DBML comes back). */
export async function aiDbml(prompt: string, dbml: string): Promise<string> {
  const r = await api<{ dbml: string }>('POST', '/api/ai/dbml', { prompt, dbml });
  return r.dbml;
}
export async function inviteByEmail(email: string, role: 'view' | 'edit', message?: string): Promise<'smtp' | 'console'> {
  const r = await api<{ delivery: 'smtp' | 'console' }>('POST', '/api/projects/' + ed().doc.id + '/invite', { email, role, message });
  return r.delivery;
}

/** Status line for the top bar. */
export function syncLabel(s: CloudState, docId: string): string {
  if (s.status === 'offline') return 'Local only';
  if (s.status !== 'signedIn') return 'Local · sign in to sync';
  const m = s.remote[docId];
  if (m?.role === 'view') return 'View only';
  return { idle: 'Cloud', syncing: 'Syncing…', synced: 'Synced', error: 'Sync failed', conflict: 'Conflict', local: 'Local' }[s.sync];
}
export const isViewOnly = () => !!ed().readOnly || cs().remote[ed().doc.id]?.role === 'view';

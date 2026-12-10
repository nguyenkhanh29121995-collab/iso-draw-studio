/** @mentions in comments: who can be mentioned (the people of a cloud project), finding mentions in
 *  a text, and telling the server so it can notify them (bell + optional email). Local-only
 *  projects have nobody to mention. */
import { create } from 'zustand';
import { api, useCloud } from './cloud';
import { useEditor } from './store';
import { t } from '../i18n';

export interface Person { id: string; name: string; email: string }
const usePeopleStore = create<{ docId: string | null; people: Person[]; at: number }>(() => ({ docId: null, people: [], at: 0 }));

const isCloudDoc = () => { const c = useCloud.getState(), id = useEditor.getState().doc.id; return c.status === 'signedIn' && !!c.remote[id]; };

/** People of the open project (cached for a minute). */
export async function loadPeople(): Promise<Person[]> {
  const id = useEditor.getState().doc.id, cur = usePeopleStore.getState();
  if (!isCloudDoc()) return [];
  if (cur.docId === id && Date.now() - cur.at < 60_000) return cur.people;
  try {
    const r = await api<{ people: Person[] }>('GET', `/api/projects/${encodeURIComponent(id)}/people`);
    usePeopleStore.setState({ docId: id, people: r.people, at: Date.now() });
    return r.people;
  } catch { return cur.docId === id ? cur.people : []; }
}
const NOBODY: Person[] = [];
/** People to suggest after "@": everyone of the project except me. */
export function usePeople(): Person[] {
  const people = usePeopleStore((s) => (s.docId === useEditor.getState().doc.id ? s.people : NOBODY));
  const me = useCloud((s) => s.user?.id);
  return people.filter((p) => p.id !== me);
}

/** "@Name" (the exact display name, longest first so "An Nguyen" wins over "An"). */
export function mentionedIn(text: string, people: Person[]): Person[] {
  const out: Person[] = [];
  for (const p of [...people].sort((a, b) => b.name.length - a.name.length)) {
    const re = new RegExp('(^|[\\s(])@' + p.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?=$|[\\s.,;:!?)])', 'i');
    if (re.test(text) && !out.includes(p)) out.push(p);
  }
  return out;
}

/** After a comment / reply is saved: notify the people it mentions (best effort). */
export async function sendMentions(text: string, commentId: string, previous = '') {
  if (!isCloudDoc() || !text.includes('@')) return;
  const people = await loadPeople();
  const me = useCloud.getState().user?.id;
  // an edited comment only notifies the people it newly mentions
  const before = new Set(mentionedIn(previous, people).map((p) => p.id));
  const ids = mentionedIn(text, people).map((p) => p.id).filter((id) => id !== me && !before.has(id));
  if (!ids.length) return;
  const s = useEditor.getState();
  try {
    const r = await api<{ notified: number }>('POST', `/api/projects/${encodeURIComponent(s.doc.id)}/mentions`, { userIds: ids, text: text.slice(0, 400), commentId, pageId: s.pageId });
    if (r.notified) s.notify(t('Notified {n} person(s)', { n: r.notified }));
  } catch { /* the comment itself is saved either way */ }
}

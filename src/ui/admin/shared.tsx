/** Pieces shared by the Admin panel's sections: formatting helpers, the feature tree and the
 *  single-flight save lock. */
import { useRef } from 'react';
import { t } from '../../i18n';
import type * as C from '../../state/cloudAdmin';

export const fmtBytes = (n: number) => n > 1e9 ? (n / 1e9).toFixed(2) + ' GB' : n > 1e6 ? (n / 1e6).toFixed(1) + ' MB' : n > 1e3 ? (n / 1e3).toFixed(0) + ' KB' : n + ' B';
export const fmtDate = (ts: number) => new Date(ts).toLocaleDateString();
export const fmtDateTime = (ts: number) => new Date(ts).toLocaleString();
/** "5 min ago", "3 h ago", "2 days ago" — falls back to the date after a month */
export function fmtAgo(ts: number | null | undefined, now = Date.now()): string {
  if (!ts) return '—';
  const s = Math.max(0, (now - ts) / 1000);
  if (s < 60) return t('just now');
  if (s < 3600) return t('{n} min ago', { n: Math.round(s / 60) });
  if (s < 86400) return t('{n} h ago', { n: Math.round(s / 3600) });
  if (s < 30 * 86400) return t('{n} days ago', { n: Math.round(s / 86400) });
  return fmtDate(ts);
}
/** Save a Blob as a download */
export function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
/** "Chrome 131 on Windows" from a user-agent string (best effort) */
export function browserOf(ua: string | null | undefined): string {
  if (!ua) return '—';
  const os = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '';
  const m = /(Edg|OPR|Chrome|Firefox|Version)\/(\d+)/.exec(ua);
  const name = m ? ({ Edg: 'Edge', OPR: 'Opera', Version: /Safari/.test(ua) ? 'Safari' : 'Browser' } as Record<string, string>)[m[1]] ?? m[1] : /node|curl|okhttp|python/i.test(ua) ? ua.split(/[ /]/)[0] : 'Browser';
  return [m ? `${name} ${m[2]}` : name, os].filter(Boolean).join(' · ');
}

export type Groups = C.AdminSettings['features'];
export type GroupKey = keyof Groups;
export interface ChildMeta { key: string; label: string; hint: string; env?: 'ai' | 'smtp' | 'oauth' }
export const TREE: { key: GroupKey; label: string; hint: string; children: ChildMeta[] }[] = [
  {
    key: 'account', label: 'Accounts & sign-in', hint: 'Who can get in, and how.', children: [
      { key: 'signup', label: 'Account sign-up', hint: 'New accounts — through the email form and through Google/GitHub. Off: only existing accounts can sign in.' },
      { key: 'guests', label: 'Guest accounts', hint: 'Visitors draw right away under an automatic guest account. Off: visitors keep their drawings only in their own browser until they sign in.' },
      { key: 'oauth', label: 'OAuth sign-in', hint: 'Google / Facebook / GitHub buttons.', env: 'oauth' },
      { key: 'passwordReset', label: 'Password reset', hint: 'The “forgot password” email flow.' },
      { key: 'passwordChange', label: 'Password change', hint: 'Changing the password from the Account dialog.' },
      { key: 'emailVerification', label: 'Email verification', hint: 'Verification mails; off means nobody is gated on it.', env: 'smtp' },
    ],
  },
  {
    key: 'collaboration', label: 'Sharing & collaboration', hint: 'Everything between people.', children: [
      { key: 'shareUsers', label: 'Share with people', hint: 'Add people with an account to a project as viewers, editors or managers. Off: nobody new can be added (people already added keep their access).' },
      { key: 'shareUserEdit', label: 'People and groups may edit', hint: 'Off: people and groups can only be given view access.' },
      { key: 'shareGroups', label: 'Share with groups', hint: 'Add a whole group to a project; people who join the group later get access too.' },
      { key: 'groupProjects', label: 'Team projects', hint: 'Projects that belong to a group: its managers own them, its members get access, and they stay when someone leaves.' },
      { key: 'projectManagers', label: 'Manage role', hint: 'People with Manage add and remove people and groups, make links and choose page editors — they cannot delete the project. Off: they act as editors.' },
      { key: 'pageLocks', label: 'Page editors', hint: 'Owners and managers choose who may edit a page; other editors see that page read-only. Off: the choices are kept but not enforced.' },
      { key: 'editorsShare', label: 'Editors may add people', hint: 'People with edit access may add others (up to edit). Off: only owners and managers share.' },
      { key: 'shareLinks', label: 'Share links', hint: 'View links anyone can open.' },
      { key: 'shareEditLinks', label: 'Edit links', hint: 'Links that grant editing; off forces every link to view-only.' },
      { key: 'invites', label: 'Email invites', hint: 'Send share links by email.', env: 'smtp' },
      { key: 'presence', label: 'Presence', hint: 'Live cursors and who is online.' },
      { key: 'coEditing', label: 'Live co-editing', hint: 'Edits merge live between editors (Yjs). Off: each browser saves whole documents and may see conflicts.' },
      { key: 'comments', label: 'Comments', hint: 'Comment pins and threads on the canvas.' },
      { key: 'activityFeed', label: 'Activity feed', hint: 'The recent-changes panel.' },
    ],
  },
  {
    key: 'history', label: 'Versions & data', hint: 'What the server keeps over time.', children: [
      { key: 'versions', label: 'Version history', hint: 'Named snapshots with restore.' },
      { key: 'autoSnapshots', label: 'Automatic snapshots', hint: 'A safety snapshot every few minutes of editing.' },
      { key: 'trash', label: 'Trash', hint: 'Moving projects to the trash; off means nothing can be deleted.' },
    ],
  },
  {
    key: 'editing', label: 'Drawing & editing', hint: 'Tools on the canvas.', children: [
      { key: 'templates', label: 'Templates', hint: 'The template gallery for new pages.' },
      { key: 'customShapes', label: 'Custom shapes', hint: 'SVG shape import and draw.io libraries.' },
      { key: 'scratchpad', label: 'Scratchpad', hint: 'The personal reusable-shapes tray.' },
      { key: 'autoLayout', label: 'Auto layout', hint: 'Hierarchical / tree / radial / grid layouts.' },
      { key: 'dataBindings', label: 'Data bindings', hint: 'Data snapshots bound to labels.' },
      { key: 'liveData', label: 'Live data sources', hint: 'Polling a JSON endpoint for fresh values.' },
    ],
  },
  {
    key: 'presentation', label: 'Presenting & animation', hint: 'Showing the diagram off.', children: [
      { key: 'present', label: 'Present mode', hint: 'The full-screen presentation view.' },
      { key: 'tour', label: 'Tours', hint: 'Camera fly-throughs with stops.' },
      { key: 'timeline', label: 'Animation timeline', hint: 'The keyframe animation editor.' },
      { key: 'simulation', label: 'Step simulation', hint: 'The simulation panel: steps, moving packets and calls, and playing them in Present mode.' },
      { key: 'connectorFlow', label: 'Connector animation', hint: 'Animated packets flowing along connectors.' },
      { key: 'shapeEffects', label: 'Shape effects', hint: 'Ambient float / pulse / spin effects on canvas shapes.' },
      { key: 'videoExport', label: 'Video export', hint: 'Recording tours and timelines as WebM.' },
    ],
  },
  {
    key: 'ai', label: 'AI', hint: 'Assistance from a language model.', children: [
      { key: 'diagramGeneration', label: 'AI diagram generation', hint: 'Draft a diagram from a description.', env: 'ai' },
      { key: 'schemaAssistant', label: 'AI database assistant', hint: 'Draft or change DBML code from a description (database pages).', env: 'ai' },
      { key: 'mcp', label: 'Claude Desktop (MCP)', hint: 'People connect Claude Desktop with a personal token; it edits diagrams with their rights, watched live in the AI activity panel.' },
    ],
  },
  {
    key: 'importExport', label: 'Import & export', hint: 'Files in and out.', children: [
      { key: 'importFiles', label: 'File import', hint: '.vsdx · .gliffy · .drawio · Mermaid · CSV · SQL · compose/K8s.' },
      { key: 'exportImages', label: 'Image export', hint: 'PNG / SVG / PDF.' },
      { key: 'exportHtml', label: 'HTML viewer export', hint: 'A self-contained interactive page.' },
      { key: 'exportDrawio', label: 'draw.io export', hint: 'A .drawio file other tools can open.' },
      { key: 'exportJson', label: 'JSON export', hint: 'The raw project document.' },
      { key: 'gitSync', label: 'Git sync', hint: 'Pull / push a database page\'s code from a GitHub or GitLab file (allowed hosts are set in Security).' },
    ],
  },
  {
    key: 'inspector', label: 'Inspector panels', hint: 'Tabs of the right-hand format panel.', children: [
      { key: 'styleTab', label: 'Style tab', hint: 'Colors, shape style and page settings (also the per-shape Details).' },
      { key: 'textTab', label: 'Text tab', hint: 'Typography and label options.' },
      { key: 'arrangeTab', label: 'Arrange tab', hint: 'Position, size, align and distribute.' },
      { key: 'dataTab', label: 'Data tab', hint: 'Data snapshots and live sources.' },
      { key: 'actionsTab', label: 'Actions tab', hint: 'Click/hover interactions and links.' },
      { key: 'animateTab', label: 'Animate tab', hint: 'Per-shape animation settings.' },
      { key: 'componentsTab', label: 'Components tab', hint: 'Reusable components.' },
      { key: 'issuesTab', label: 'Issues tab', hint: 'Diagram checks and warnings.' },
    ],
  },
  {
    key: 'interface', label: 'Interface & tools', hint: 'Parts of the app around the canvas.', children: [
      { key: 'mode3d', label: '3D mode', hint: 'The 2D/3D switch; off keeps everyone in 2D.' },
      { key: 'minimap', label: 'Minimap', hint: 'The overview map in the corner.' },
      { key: 'rulers', label: 'Rulers & guides', hint: 'Rulers with draggable guides.' },
      { key: 'commandPalette', label: 'Command palette', hint: 'The Ctrl+K quick-command box.' },
      { key: 'userGuide', label: 'User guide', hint: 'The built-in guide and practice drills.' },
    ],
  },
];

/** One save at a time: a second click is ignored until the first one has its answer. The ref
 *  works even before React re-renders the button as disabled (fast double clicks). */
export function useLock() {
  const held = useRef(false);
  return async (fn: () => Promise<void>) => {
    if (held.current) return;
    held.current = true;
    try { await fn(); } finally { held.current = false; }
  };
}

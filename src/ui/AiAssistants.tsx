/** v1.36 — AI assistants through MCP: the question asked before an assistant draws in this tab, and
 *  the Settings section (the local bridge switch, personal diagram tokens, how to connect). */
import { useEffect, useState } from 'react';
import { AI_BRIDGE_PORT } from '../core/io/ai-bridge-protocol';
import { t } from '../i18n';
import { useAiBridge } from '../state/aiBridge';
import { createMyToken, myTokens, revokeMyToken, useCloud, type MyToken } from '../state/cloud';
import { useServerConfig } from '../state/config';
import { useEditor } from '../state/store';
import { Icon } from './Icon';

/** Shown while an assistant waits to draw: nothing is added until the person says yes. */
export function AiBridgeHost() {
  const req = useAiBridge((s) => s.request);
  if (!req) return null;
  return <div className="ai-ask" role="alertdialog" aria-labelledby="ai-ask-title" aria-describedby="ai-ask-body">
    <b id="ai-ask-title"><Icon name="spark" size={15} /> {t('An AI assistant wants to draw here')}</b>
    <p id="ai-ask-body">{t('“{name}” — {blocks} block(s), {connectors} connector(s) — as a new page in this project.', { name: req.title, blocks: req.blocks, connectors: req.connectors })}</p>
    <div className="acts">
      <button type="button" className="btn sm primary" onClick={() => req.answer('once')}>{t('Allow')}</button>
      <button type="button" className="btn sm" onClick={() => req.answer('session')}>{t('Always allow in this tab')}</button>
      <button type="button" className="btn sm" onClick={() => req.answer('no')}>{t('Refuse')}</button>
    </div>
  </div>;
}

const copy = (text: string) => { void navigator.clipboard?.writeText(text).then(() => useEditor.getState().notify(t('Copied'))).catch(() => undefined); };
const MCP_PATH = '/path/to/iso-draw-studio/mcp/dist/isodraw-mcp.mjs';

function configFor(token?: string) {
  const env: Record<string, string> = token ? { ISODRAW_URL: location.origin, ISODRAW_TOKEN: token } : {};
  return JSON.stringify({ mcpServers: { 'iso-draw-studio': { command: 'node', args: [MCP_PATH], ...(token ? { env } : {}) } } }, null, 2);
}
const cliFor = (token?: string) => `claude mcp add iso-draw-studio${token ? ` -e ISODRAW_URL=${location.origin} -e ISODRAW_TOKEN=${token}` : ''} -- node ${MCP_PATH}`;

export function AiAssistantsSettings() {
  const feat = useServerConfig((s) => s.features);
  const s = useEditor((x) => x.settings);
  const status = useAiBridge((x) => x.status);
  const signedIn = useCloud((x) => x.status === 'signedIn'), guest = useCloud((x) => !!x.user?.guest);
  if (feat.aiAgents === false) return null;
  const set = (p: Partial<typeof s>) => useEditor.getState().setSettings(p);
  const statusText = { off: t('Off'), connecting: t('Connecting…'), connected: t('Connected to the MCP server'), waiting: t('Waiting for the MCP server on this computer…') }[status];
  return <section className="ai-settings" aria-labelledby="ai-settings-h">
    <h3 id="ai-settings-h">{t('AI assistants (MCP)')}</h3>
    <p className="muted small">{t('Let an AI assistant (Claude, Cursor…) draw diagrams from a description, for example in Vietnamese. The assistant decides the blocks and connectors; Iso Draw Studio lays them out and draws them in 2D/3D as a new page.')}</p>
    <label className="chk"><input type="checkbox" checked={!!s.aiBridge} onChange={(e) => set({ aiBridge: e.target.checked })} /><span>{t('Let AI assistants draw in this tab')}</span></label>
    {s.aiBridge && <div className="ai-bridge-row">
      <span className={'ai-dot ' + status} aria-hidden="true" /><span className="small">{statusText}</span>
      <label className="field sm ai-port"><span>{t('Port')}</span>
        <input type="number" min={1024} max={65535} defaultValue={s.aiBridgePort ?? AI_BRIDGE_PORT}
          onBlur={(e) => { const v = Math.round(Number(e.target.value)); set({ aiBridgePort: v >= 1024 && v <= 65535 ? v : undefined }); }} /></label>
    </div>}
    <details className="ai-howto">
      <summary>{t('Connect an assistant on this computer')}</summary>
      <p className="small">{t('Build the MCP server once (npm --prefix mcp install && npm --prefix mcp run build), then add it to your assistant. Claude Desktop — claude_desktop_config.json:')}</p>
      <pre className="code-sample">{configFor()}</pre>
      <p className="small">{t('Claude Code:')}</p>
      <pre className="code-sample">{cliFor()}</pre>
      <p className="muted small">{t('Replace the path with where the project is. Before the first drawing, this tab asks you to allow it.')}</p>
    </details>
    {signedIn && !guest && <MyTokens />}
  </section>;
}

function MyTokens() {
  const [list, setList] = useState<MyToken[] | null>(null);
  const [err, setErr] = useState('');
  const [name, setName] = useState('');
  const [days, setDays] = useState(90);
  const [fresh, setFresh] = useState<string>('');
  const load = () => { myTokens().then((r) => setList(r.tokens)).catch((e: Error) => setErr(e.message)); };
  useEffect(load, []);
  const live = (list ?? []).filter((x) => !x.revokedAt && !x.expired);
  const when = (ms: number | null) => (ms ? new Date(ms).toLocaleDateString() : '—');
  return <div className="ai-tokens">
    <h4>{t('Draw into cloud projects')}</h4>
    <p className="muted small">{t('A personal diagram token lets an assistant add pages to your cloud projects, even when no tab is open. It can only read and write your projects — nothing else — and stops working when you revoke it.')}</p>
    {err && <p className="err small" role="alert">{err}</p>}
    {fresh && <div className="ai-fresh" role="status">
      <b>{t('Copy the token now — it is shown only once.')}</b>
      <div className="row"><code>{fresh}</code><button type="button" className="btn sm" onClick={() => copy(fresh)}><Icon name="copy" size={14} /> {t('Copy')}</button></div>
      <pre className="code-sample">{configFor(fresh)}</pre>
      <div className="row"><button type="button" className="btn sm" onClick={() => copy(configFor(fresh))}>{t('Copy Claude Desktop config')}</button>
        <button type="button" className="btn sm" onClick={() => copy(cliFor(fresh))}>{t('Copy Claude Code command')}</button></div>
    </div>}
    {live.map((x) => <div key={x.id} className="prow ai-token">
      <span className="pmain"><b>{x.name}</b><span className="muted small">{x.prefix}… · {t('last used {when}', { when: when(x.lastUsedAt) })} · {t('expires {when}', { when: when(x.expiresAt) })}</span></span>
      <button type="button" className="btn sm danger" onClick={() => { revokeMyToken(x.id).then(() => { setFresh(''); load(); }).catch((e: Error) => setErr(e.message)); }}>{t('Revoke')}</button>
    </div>)}
    <form className="ai-new-token" onSubmit={(e) => {
      e.preventDefault(); setErr('');
      createMyToken(name.trim() || 'AI assistant', days).then((r) => { setFresh(r.token); setName(''); load(); }).catch((x: Error) => setErr(x.message));
    }}>
      <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder={t('Name, e.g. Claude Desktop')} aria-label={t('Token name')} />
      <select value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label={t('Valid for')}>
        {[30, 90, 365].map((d) => <option key={d} value={d}>{t('{n} days', { n: d })}</option>)}
      </select>
      <button type="submit" className="btn sm primary"><Icon name="plus" size={14} /> {t('New token')}</button>
    </form>
  </div>;
}

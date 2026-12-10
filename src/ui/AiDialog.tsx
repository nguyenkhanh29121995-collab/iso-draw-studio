/** "Generate diagram with AI": description → Mermaid on the server → new page. */
import { useState } from 'react';
import { t } from '../i18n';
import * as A from '../state/actions';
import * as C from '../state/cloud';
import { close, Modal } from './modal';
import { useEditor } from '../state/store';

const st = () => useEditor.getState();

const IDEAS = [
  'Hệ thống e-commerce: CDN, 2 API service, Redis cache, Postgres, hàng đợi gửi email',
  'Quy trình duyệt khoản vay: nộp hồ sơ, chấm điểm, thẩm định, quyết định, giải ngân',
  'CI/CD: git push, build, test, đẩy image, deploy staging rồi production'
];

export function AiDialog() {
  const enabled = C.useCloud((s) => s.ai);
  const signedIn = C.useCloud((s) => s.status === 'signedIn');
  const [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const go = async () => {
    setErr(''); setBusy(true);
    try {
      const mermaid = await C.aiDiagram(prompt);
      const n = await A.importText(mermaid);
      st().notify(t('AI generated {n} page(s) — results vary, run it again if it is not right yet', { n }));
      close();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  if (enabled === false) return (
    <Modal title={t('Generate diagram with AI')}>
      <p>{t('AI is not enabled on this server yet.')}</p>
      <p className="muted small">{t('Add this to the .env file next to docker-compose.yml:')}</p>
      <pre className="code-sample">{`AI_API_KEY=sk-...        # key Anthropic hoặc OpenAI
AI_PROVIDER=anthropic    # hoặc: openai
# AI_MODEL=...           # tuỳ chọn, ghi đè model mặc định`}</pre>
      <p className="muted small">{t('Then run docker compose up -d --build. The key stays on the server — the browser never sees it.')}</p>
    </Modal>
  );

  return (
    <Modal title={t('Generate diagram with AI')} wide foot={<>
      <span className="muted small">{signedIn ? t('The result becomes a new, fully editable page.') : t('Sign in first (guest works too).')}</span>
      <span className="grow" />
      <button type="button" className="btn" onClick={close}>{t('Cancel')}</button>
      <button type="button" className="btn primary" disabled={busy || prompt.trim().length < 4 || !signedIn} onClick={go}>{busy ? t('Generating…') : t('Generate')}</button>
    </>}>
      <label className="field"><span>{t('Describe the system or process to draw')}</span>
        <textarea rows={5} value={prompt} maxLength={2000} autoFocus spellCheck={false}
          placeholder={t('Example: a movie-ticket system with web, mobile, API gateway, booking service, payment service, Redis seat holds, Postgres, and an email-ticket queue…')}
          onChange={(e) => { setPrompt(e.target.value); setErr(''); }}
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && prompt.trim().length >= 4 && !busy) void go(); }} />
      </label>
      <div className="acts"><span className="muted small">{t('Ideas')}:</span>{IDEAS.map((x) => <button key={x} type="button" className="btn sm" onClick={() => setPrompt(x)}>{x.split(':')[0]}</button>)}</div>
      {err && <p className="err" role="alert">{err}</p>}
    </Modal>
  );
}

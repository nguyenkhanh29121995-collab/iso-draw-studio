/** v1.23: the Vietnamese words are split — i18n-vi.ts for the app, i18n-vi-admin.ts loaded with the
 *  Admin panel. A string the rest of the app uses must never live only in the admin part (it would show
 *  in English until someone opens the panel). Also: both load before use, and t() reads them. */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { VI } from '../../src/i18n-vi';
import { VI_ADMIN } from '../../src/i18n-vi-admin';

const files = (d: string, out: string[] = []) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) files(p, out); else if (/\.(ts|tsx)$/.test(f)) out.push(p); } return out; };
// (v1.39.3: the admin state moved to state/cloud/admin.ts, and the dictionaries to src/locales/ — a dictionary
// is not code that uses its words)
const isAdmin = (f: string) => /src[\\/]ui[\\/](AdminDialog\.tsx|admin[\\/])|src[\\/]state[\\/](cloudAdmin\.ts|cloud[\\/]admin\.ts)/.test(f);
const isDictionary = (f: string) => /i18n-vi|src[\\/]locales[\\/]/.test(f);
function literals(f: string, into: Set<string>) {
  const sf = ts.createSourceFile(f, readFileSync(f, 'utf8'), ts.ScriptTarget.Latest, true, f.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const visit = (n: ts.Node) => { if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) into.add(n.text); if (ts.isJsxText(n)) into.add(n.text.trim()); ts.forEachChild(n, visit); };
  visit(sf);
}

describe('Vietnamese dictionary split', () => {
  it('keeps every string the app uses outside the Admin panel in the app part', () => {
    const core = new Set<string>();
    for (const f of files('src')) if (!isDictionary(f) && !isAdmin(f)) literals(f, core);
    for (const f of files('server/src')) literals(f, core); // server messages are translated anywhere
    const misplaced = Object.keys(VI_ADMIN).filter((k) => core.has(k) && !(k in VI));
    expect(misplaced).toEqual([]);
  });
  it('has no word in both parts with different translations', () => {
    const clash = Object.keys(VI_ADMIN).filter((k) => k in VI && VI[k] !== VI_ADMIN[k]);
    expect(clash).toEqual([]);
  });
  it('loads the app part before use and the admin part with the panel', async () => {
    const i18n = await import('../../src/i18n');
    i18n.setLang('vi');
    await i18n.loadLanguage();
    expect(i18n.t('Present')).toBe(VI['Present']);
    const adminKey = Object.keys(VI_ADMIN).find((k) => !(k in VI))!;
    expect(i18n.t(adminKey)).toBe(adminKey);
    await i18n.loadAdminLanguage();
    expect(i18n.t(adminKey)).toBe(VI_ADMIN[adminKey]);
    i18n.setLang('en');
    expect(i18n.t('Present')).toBe('Present');
  });
});

/** Translation check, run in CI (`npm run i18n:check`, v1.33):
 *  1. every literal passed to t() / tr() / cmd() / cap() / t2() in src/ has a Vietnamese entry
 *     (admin screens may use the admin dictionary too);
 *  2. no key is translated two different ways in two dictionary files — the later file would
 *     silently replace the earlier wording everywhere (a short word like "Tip" shadowing another).
 *  Runs as a unit test (tests/core/i18n-complete.test.ts, so `npm test` and CI include it) and from the
 *  command line: `npm run i18n:check` prints the list. */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { VI } from '../src/i18n-vi';
import { VI_ADMIN } from '../src/i18n-vi-admin';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'src'); // (fileURLToPath: a drive letter on Windows)
const files = (d: string, out: string[] = []) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) files(p, out); else if (/\.(ts|tsx)$/.test(f) && !/i18n-vi/.test(f)) out.push(p); } return out; };
const isAdmin = (f: string) => /src[\\/]ui[\\/](AdminDialog\.tsx|admin[\\/])|src[\\/]state[\\/]cloudAdmin\.ts/.test(f);
const fns = new Set(['t', 'tr', 'cmd', 'cap', 't2']);

export function checkTranslations() {
  const missing = new Map<string, Set<string>>();
  for (const f of files(root)) {
    const sf = ts.createSourceFile(f, readFileSync(f, 'utf8'), ts.ScriptTarget.Latest, true, f.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const admin = isAdmin(f);
    const visit = (n: ts.Node) => {
      if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && fns.has(n.expression.text) && n.arguments.length) {
        const a = n.arguments[0], keys: string[] = [];
        if (ts.isStringLiteral(a) || ts.isNoSubstitutionTemplateLiteral(a)) keys.push(a.text);
        if (ts.isConditionalExpression(a)) for (const b of [a.whenTrue, a.whenFalse]) if (ts.isStringLiteral(b)) keys.push(b.text);
        for (const k of keys) if (/[A-Za-z]/.test(k) && !(k in VI) && !(admin && k in VI_ADMIN)) {
          if (!missing.has(k)) missing.set(k, new Set());
          missing.get(k)!.add(relative(root, f));
        }
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }

  // the same key, two different translations, in two dictionary files
  const dictFiles = readdirSync(root).filter((f) => /^i18n-vi.*\.ts$/.test(f) && !/admin/.test(f)).sort();
  const seen = new Map<string, { file: string; value: string }>();
  const clashes: string[] = [];
  for (const f of dictFiles) {
    const src = readFileSync(join(root, f), 'utf8');
    for (const m of src.matchAll(/^\s*'((?:[^'\\]|\\.)*)':\s*'((?:[^'\\]|\\.)*)',?\s*$/gm)) {
      const [, k, v] = m, prev = seen.get(k);
      if (prev && prev.value !== v && prev.file !== f) clashes.push(`${JSON.stringify(k)}: ${prev.file} "${prev.value}" ≠ ${f} "${v}"`);
      seen.set(k, { file: f, value: v });
    }
  }
  return { missing: [...missing].sort().map(([k, where]) => ({ key: k, where: [...where] })), clashes };
}

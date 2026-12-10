#!/usr/bin/env node
/**
 * v1.39.2 — files left over from another version.
 *
 * Unzipping a new release over an older folder replaces the files the two share but leaves the others.
 * A leftover file that nothing imports no longer breaks the build (tsconfig.app.json and
 * server/tsconfig.build.json compile from the entry points); this lists such files so they can be
 * tidied away. It never moves or deletes anything, and never fails the build.
 *
 * The list of files a release contains is release-files.txt (written when the release is packed).
 * Without it (a git checkout, a working copy) there is nothing to compare with and it says nothing.
 *
 *   node scripts/check-stale.mjs            list leftovers (runs before `npm run build`)
 *   node scripts/check-stale.mjs --move     move them to ../<folder>-leftovers/<date>/ (keeps their paths)
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const manifestPath = join(root, 'release-files.txt');
if (!existsSync(manifestPath)) process.exit(0);

const lines = readFileSync(manifestPath, 'utf8').split(/\r?\n/);
const version = (lines.find((l) => l.startsWith('# version ')) ?? '').slice(10).trim();
const known = new Set(lines.filter((l) => l && !l.startsWith('#')).map((l) => l.trim()));
// where a leftover can change what is built or run
const WATCH = ['src', 'server/src', 'server/migrations', 'mcp'];
const SKIP = new Set(['node_modules', 'dist', '.vite']);

const extra = [];
const walk = (dir) => {
  let names;
  try { names = readdirSync(dir); } catch { return; }
  for (const name of names) {
    if (SKIP.has(name)) continue;
    const full = join(dir, name);
    let st; try { st = statSync(full); } catch { continue; }
    if (st.isDirectory()) walk(full);
    else {
      const rel = relative(root, full).split(sep).join('/');
      if (!known.has(rel) && !/\.(log|tmp|swp)$|~$|^\.DS_Store$|^Thumbs\.db$/.test(name)) extra.push(rel);
    }
  }
};
for (const d of WATCH) walk(join(root, d));
if (!extra.length) process.exit(0);

const migrations = extra.filter((f) => f.startsWith('server/migrations/'));
const yellow = (s) => (process.stdout.isTTY ? `\x1b[33m${s}\x1b[0m` : s);

if (process.argv.includes('--move')) {
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  const dest = resolve(root, '..', `${basename(root)}-leftovers`, stamp);
  for (const f of extra) { const to = join(dest, f); mkdirSync(dirname(to), { recursive: true }); renameSync(join(root, f), to); }
  console.log(`Moved ${extra.length} file(s) that are not part of ${version || 'this release'} to ${dest}`);
  process.exit(0);
}

console.log(yellow(`\n⚠ ${extra.length} file(s) here are not part of ${version || 'this release'} — probably left over from an older version or another copy:`));
for (const f of extra.slice(0, 40)) console.log('   ' + f);
if (extra.length > 40) console.log(`   … and ${extra.length - 40} more`);
console.log('  They are not built unless something imports them. To tidy them away (moved, not deleted):');
console.log('    node scripts/check-stale.mjs --move');
if (migrations.length) console.log(yellow(`  Note: ${migrations.length} database migration(s) above are NOT from this release and WILL run when the server starts.\n  Keep them only if you wrote them yourself.`));
console.log('');

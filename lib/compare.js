// Scans two commits of a checked-out repo and reports only what the newer one added.
// Reads files straight from git's objects. `git archive` would obey the repo's own .gitattributes, and
// a pull request could use that to hide files. Never runs the repo's code.
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { scanEntries } from './scan.js';
import { wants } from './rules.js';

const SHA = /^[0-9a-f]{40,64}$/;
const RANK = { stop: 3, bug: 2, dev: 1 };
const esc = (s) => String(s).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
const prop = (s) => esc(s).replace(/:/g, '%3A').replace(/,/g, '%2C');

const run = (cwd, ...a) => spawnSync('git', a, { cwd, encoding: 'utf8', maxBuffer: 1e9 });
const must = (cwd, ...a) => { const r = run(cwd, ...a); if (r.status !== 0) throw new Error(`git ${a[0]} failed: ${r.stderr || r.error?.message}`); return r.stdout; };

function listFiles(cwd, sha) {
  if (!SHA.test(sha)) throw new Error(`Not a commit id: ${sha}`);
  return must(cwd, 'ls-tree', '-rlz', '--full-tree', sha).split('\0').filter(Boolean).map((l) => {
    const tab = l.indexOf('\t'), [mode, type, oid, size] = l.slice(0, tab).split(/ +/);
    return { mode, type, oid, size: Number(size) || 0, path: l.slice(tab + 1) };
  }).filter((f) => f.type === 'blob');
}

async function* read(cwd, files) {
  const need = (f) => (f.mode === '120000' ? f.size < 600_000 : wants(f.path, f.size));
  const ask = files.filter(need);
  if (ask.reduce((n, f) => n + f.size, 0) > 2e9) throw new Error('This repo is too big to check.');
  const p = spawn('git', ['cat-file', '--batch'], { cwd, stdio: ['pipe', 'pipe', 'ignore'] });
  try {
    p.stdin.on('error', () => {});
    p.stdin.end(ask.map((f) => f.oid + '\n').join(''));
    const src = p.stdout[Symbol.asyncIterator]();
    let buf = Buffer.alloc(0);
    const take = async (n) => {
      const parts = [buf]; let have = buf.length;
      while (have < n) { const c = await src.next(); if (c.done) throw new Error('git cat-file stopped early.'); parts.push(c.value); have += c.value.length; }
      const all = parts.length > 1 ? Buffer.concat(parts) : buf;
      buf = all.subarray(n); return all.subarray(0, n);
    };
    for (const f of files) {
      let text = null;
      if (need(f)) {
        const head = `${f.oid} blob ${f.size}\n`, got = (await take(head.length)).toString();
        if (got !== head) throw new Error(`git could not read ${f.path}`);
        text = (await take(f.size + 1)).subarray(0, f.size).toString();
      }
      yield f.mode === '120000' ? { path: f.path, type: '2', link: text || '', text: null } : { path: f.path, type: '0', link: '', text };
    }
  } finally { p.kill(); }
}

export const scanCommit = (cwd, files) => scanEntries(read(cwd, files), { full: true });

// Line numbers and file names move, so a finding is the same one if the rule, file and code match.
// It still counts as new if it got worse, such as a script moving from test/ into the app.
export function added(before, after, renamed = new Map()) {
  const left = new Map(), out = [];
  const key = (f, w, path) => [f.rule === 'pymaybe' ? 'pyimport' : f.rule, path, w.code].join('\0');
  const rank = (f) => RANK[f.level] || 0;
  for (const f of before.findings) for (const w of f.where) {
    const k = key(f, w, renamed.get(w.path) || w.path);
    if (!left.has(k)) left.set(k, []);
    left.get(k).push(rank(f));
  }
  for (const f of [...after.findings].sort((a, b) => rank(b) - rank(a))) for (const w of f.where) {
    const old = left.get(key(f, w, w.path)) || [], at = old.findIndex((r) => r >= rank(f));
    if (at < 0) out.push({ ...f, ...w }); else old.splice(at, 1);
  }
  return out;
}

function renames(cwd, base, head) {
  const t = must(cwd, 'diff', '--name-status', '-M', '-z', '--diff-filter=R', base, head).split('\0'), m = new Map();
  for (let i = 0; i + 2 < t.length; i += 3) m.set(t[i + 1], t[i + 2]);
  return m;
}

export function annotation(f) {
  const kind = f.level === 'stop' || f.level === 'bug' ? 'error' : f.level === 'dev' ? 'warning' : 'notice';
  return `::${kind} file=${prop(f.path)}${f.line ? `,line=${f.line}` : ''},title=${prop(f.title)}::${esc(`${f.why} ${f.fix}`)}`;
}

// The commit to compare with, or null for the first push of a branch.
function findBase(cwd, head, input, ev) {
  const have = (c) => run(cwd, 'rev-parse', '--verify', '--quiet', `${c}^{commit}`).stdout.trim();
  // The default checkout has one commit, so the base usually has to be fetched.
  const get = (c) => {
    if (c.startsWith('-')) throw new Error(`Not a commit: ${c}`);
    const here = have(c); if (here) return here;
    const depth = run(cwd, 'rev-parse', '--is-shallow-repository').stdout.trim() === 'true' ? ['--depth=1'] : [];
    const ok = run(cwd, 'fetch', '--no-tags', ...depth, 'origin', c).status === 0;
    const got = ok && (have(c) || (SHA.test(c) ? '' : have('FETCH_HEAD')));
    if (!got) throw new Error(`Can’t find ${c}. Add fetch-depth: 0 to actions/checkout.`);
    return got;
  };
  if (input) return get(input);
  if (ev.pull_request) {
    // GitHub checks out a test merge: its first parent is the exact main it was merged into.
    const parents = [...must(cwd, 'cat-file', '-p', head).split('\n\n')[0].matchAll(/^parent (\w+)$/gm)].map((m) => m[1]);
    if (parents.length === 2 && parents[1] === ev.pull_request.head?.sha) return get(parents[0]);
    const fork = run(cwd, 'merge-base', get(ev.pull_request.base.sha), head).stdout.trim();
    if (!fork) throw new Error('Can’t find where this branch started. Add fetch-depth: 0 to actions/checkout.');
    return fork;
  }
  if (ev.merge_group) return get(ev.merge_group.base_sha);
  if (ev.before) return /^0+$/.test(ev.before) ? null : get(ev.before);
  throw new Error('Set the base input: this event doesn’t say what to compare with.');
}

export async function main(env) {
  const cwd = env.GITHUB_WORKSPACE || process.cwd(), say = (s) => console.log(s);
  const head = must(cwd, 'rev-parse', 'HEAD').trim();
  const base = findBase(cwd, head, env.INPUT_BASE || '', env.GITHUB_EVENT_PATH ? JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8')) : {});
  if (!base) { say('::notice::First push of this branch, so there is nothing to compare with. Not checked.'); return 0; }
  if (base === head) throw new Error('The checked-out commit is the base, so nothing would be checked. Run this on pull_request, not pull_request_target.');
  const [old, now] = [listFiles(cwd, base), listFiles(cwd, head)];
  const news = added(await scanCommit(cwd, old), await scanCommit(cwd, now), renames(cwd, base, head));
  for (const f of news) say(annotation(f));
  const checked = (f) => f.mode !== '120000' && wants(f.path, 0), known = new Set(old.filter(checked).map((f) => f.oid));
  for (const f of now) if (checked(f) && !wants(f.path, f.size) && !known.has(f.oid)) say(`::warning file=${prop(f.path)},title=Not checked::This file is too big to check for Windows problems.`);
  const bad = news.filter((f) => f.level === 'stop' || f.level === 'bug').length;
  const line = bad ? `This change adds ${bad} thing${bad > 1 ? 's' : ''} that will break on Windows.` : 'No new Windows breakage found.';
  say(line);
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `${line}\n`);
  return bad ? 1 : 0;
}

export const start = () => main(process.env).then((c) => { process.exitCode = c; }, (e) => { console.log(`::error::${esc(e.message)}`); process.exitCode = 1; });

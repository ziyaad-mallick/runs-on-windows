// Scans two commits of the checked-out repo and reports only what the newer one added.
// Reads files through `git archive`; never runs the repo's code.
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { Readable } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { scanEntries } from './lib/scan.js';
import { untar } from './lib/tar.js';
import { wants } from './lib/rules.js';

const SHA = /^[0-9a-f]{40,64}$/;

export async function scanCommit(cwd, sha) {
  if (!SHA.test(sha)) throw new Error(`Not a commit id: ${sha}`);
  const p = spawn('git', ['archive', '--format=tar', sha], { cwd, stdio: ['ignore', 'pipe', 'inherit'] });
  const done = new Promise((ok, no) => { p.on('error', no); p.on('close', (c) => (c ? no(new Error(`git archive failed (${c})`)) : ok())); });
  const [r] = await Promise.all([scanEntries(untar(Readable.toWeb(p.stdout), { maxBytes: 2e9, wantBody: wants }), { keep: Infinity }), done]);
  return r;
}

// Line numbers move, so a finding is the same one if the rule, file and code match.
export function added(before, after) {
  const left = new Map(), key = (f, w) => [f.rule, w.path, w.code].join('\0');
  for (const f of before.findings) for (const w of f.where) left.set(key(f, w), (left.get(key(f, w)) || 0) + 1);
  const out = [];
  for (const f of after.findings) for (const w of f.where) {
    const n = left.get(key(f, w)) || 0;
    if (n) left.set(key(f, w), n - 1); else out.push({ ...f, ...w });
  }
  return out;
}

const esc = (s) => String(s).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
const prop = (s) => esc(s).replace(/:/g, '%3A').replace(/,/g, '%2C');
export function annotation(f) {
  const kind = f.level === 'stop' || f.level === 'bug' ? 'error' : f.level === 'dev' ? 'warning' : 'notice';
  return `::${kind} file=${prop(f.path)}${f.line ? `,line=${f.line}` : ''},title=${prop(f.title)}::${esc(`${f.why} ${f.fix}`)}`;
}

function pickBase(input, env) {
  if (input) return input;
  const ev = env.GITHUB_EVENT_PATH ? JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8')) : {};
  return ev.pull_request?.base?.sha || (/^0+$/.test(ev.before || '0') ? '' : ev.before);
}

async function main(env) {
  const cwd = env.GITHUB_WORKSPACE || process.cwd();
  const git = (...a) => spawnSync('git', a, { cwd, encoding: 'utf8' });
  const head = git('rev-parse', 'HEAD').stdout.trim(), want = pickBase(env.INPUT_BASE || '', env);
  if (!want) { console.log('Nothing to compare with, so nothing to check.'); return 0; }
  if (want.startsWith('-')) throw new Error(`Not a commit: ${want}`);
  const find = () => git('rev-parse', '--verify', '--quiet', `${want}^{commit}`).stdout.trim();
  // The default checkout has one commit, so the base usually has to be fetched.
  let base = find();
  if (!base) { git('fetch', '--no-tags', '--depth=1', 'origin', want); base = find() || (SHA.test(want) ? '' : git('rev-parse', 'FETCH_HEAD').stdout.trim()); }
  if (!base) throw new Error(`Can’t find ${want}. Add fetch-depth: 0 to actions/checkout.`);
  const [before, after] = await Promise.all([scanCommit(cwd, base), scanCommit(cwd, head)]);
  const news = added(before, after), bad = news.filter((f) => f.level === 'stop' || f.level === 'bug');
  for (const f of news) console.log(annotation(f));
  const line = bad.length ? `This change adds ${bad.length} thing${bad.length > 1 ? 's' : ''} that will break on Windows.` : 'No new Windows breakage found.';
  console.log(line);
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `${line}\n`);
  return bad.length ? 1 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  main(process.env).then((c) => { process.exitCode = c; }, (e) => { console.log(`::error::${esc(e.message)}`); process.exitCode = 1; });
}

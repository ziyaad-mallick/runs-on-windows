import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync, rmdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { annotation } from '../lib/compare.js';

const ACTION = fileURLToPath(new URL('../action.mjs', import.meta.url));
function repo(...commits) {
  const dir = mkdtempSync(join(tmpdir(), 'row-action-')), shas = [];
  const git = (...a) => { const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...a], { cwd: dir, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
  git('init', '-q');
  for (const files of commits) {
    for (const [p, t] of Object.entries(files)) { mkdirSync(dirname(join(dir, p)), { recursive: true }); writeFileSync(join(dir, p), t); }
    git('add', '-A'); git('commit', '-qm', 'x', '--allow-empty', '--no-verify'); shas.push(git('rev-parse', 'HEAD'));
  }
  return { dir, shas };
}
const run = (dir, base) => { const r = spawnSync(process.execPath, [ACTION], { cwd: dir, encoding: 'utf8', env: { ...process.env, GITHUB_WORKSPACE: dir, GITHUB_EVENT_PATH: '', GITHUB_STEP_SUMMARY: '', INPUT_BASE: base } }); rmSync(dir, { recursive: true, force: true }); return r; };
const OLD = "import fs from 'fs';\nfs.writeFileSync('/tmp/old', '');\n";

test('old problems pass, even when their line moves', () => {
  const { dir, shas } = repo({ 'src/a.js': OLD }, { 'src/a.js': '\n\n' + OLD, 'src/b.js': 'export {};\n' });
  const r = run(dir, shas[0]); assert.equal(r.status, 0, r.stdout); assert.match(r.stdout, /No new Windows breakage/);
});
test('a new problem fails and points at the line', () => {
  const { dir, shas } = repo({ 'src/a.js': OLD }, { 'src/a.js': OLD + "fs.writeFileSync('/tmp/new', '');\n" });
  const r = run(dir, shas[0]); assert.equal(r.status, 1); assert.match(r.stdout, /::error file=src\/a\.js,line=3,title=Writes to \/tmp::/); assert.doesNotMatch(r.stdout, /line=2/);
});
test('a second copy of the same line counts, past the usual 8 examples', () => {
  const l = "fs.writeFileSync('/tmp/x', '');\n", { dir, shas } = repo({ 'src/a.js': l.repeat(12) }, { 'src/a.js': l.repeat(13) });
  const r = run(dir, shas[0]); assert.equal(r.status, 1); assert.match(r.stdout, /adds 1 thing /);
});
test('contributor-only problems warn but pass', () => {
  const { dir, shas } = repo({ 'package.json': '{"name":"x","scripts":{}}' }, { 'package.json': '{"name":"x","scripts":{"clean":"rm -rf dist"}}' });
  const r = run(dir, shas[0]); assert.equal(r.status, 0, r.stdout); assert.match(r.stdout, /::warning file=package\.json/);
});
test('a base that isn’t there is an error, not a pass', () => {
  const { dir } = repo({ 'a.js': '' }); const r = run(dir, 'f'.repeat(40));
  assert.equal(r.status, 1); assert.match(r.stdout, /fetch-depth/);
});
test('an option in place of a commit is refused', () => { const { dir } = repo({ 'a.js': '' }); assert.equal(run(dir, '--output=x').status, 1); });
test('file names can’t inject workflow commands', () => {
  assert.equal(annotation({ level: 'bug', path: 'a\n::set-env,b:c', line: 1, title: 't', why: 'w\r\n::x', fix: 'f' }).split(/[\r\n]/).length, 1);
});

// Runs the action the way GitHub does: with an event file instead of a base input.
const onEvent = (dir, ev, env = {}) => { const f = join(dir, '.git', 'event.json'); writeFileSync(f, JSON.stringify(ev)); const r = spawnSync(process.execPath, [ACTION], { cwd: dir, encoding: 'utf8', timeout: 30000, env: { ...process.env, GITHUB_WORKSPACE: dir, GITHUB_EVENT_PATH: f, GITHUB_STEP_SUMMARY: '', INPUT_BASE: '', ...env } }); rmSync(dir, { recursive: true, force: true }); return r; };
const inRepo = (dir) => (...a) => { const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a], { cwd: dir, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
const BAD = "fs.writeFileSync('/tmp/new', '');\n";

for (const attr of ['* export-ignore', '*.js working-tree-encoding=UTF-16', '*.js -text diff=x export-subst'])
  test(`a pull request can’t hide files with .gitattributes: ${attr}`, () => {
    const { dir, shas } = repo({ 'src/a.js': 'let a;\n' }), git = inRepo(dir);
    for (const [p, t] of [['src/b.js', BAD], ['.gitattributes', attr + '\n']]) {
      writeFileSync(join(dir, p), t); const oid = git('hash-object', '-w', '--no-filters', p); git('update-index', '--add', '--cacheinfo', `100644,${oid},${p}`);
    }
    git('commit', '-qm', 'x');
    const r = run(dir, shas[0]); assert.equal(r.status, 1, r.stdout); assert.match(r.stdout, /src\/b\.js/);
  });

function branched() { // main moves on after the branch starts, and gains someone else's problem
  const { dir, shas: [start] } = repo({ 'a.js': 'let a;\n' }), git = inRepo(dir), save = (p, t) => { writeFileSync(join(dir, p), t); git('add', '-A'); git('commit', '-qm', p); return git('rev-parse', 'HEAD'); };
  git('checkout', '-qb', 'topic'); const topic = save('mine.js', 'let m;\n');
  git('checkout', '-q', '-B', 'trunk', start); const main = save('theirs.js', BAD);
  return { dir, git, start, topic, main };
}
test('test merge: main’s new problems aren’t blamed on the pull request', () => {
  const { dir, git, start, topic } = branched(); git('merge', '-q', '--no-ff', '-m', 'merge', 'topic');
  const r = onEvent(dir, { pull_request: { base: { sha: start }, head: { sha: topic } } }); assert.equal(r.status, 0, r.stdout);
});
test('branch checkout: problems main has since fixed aren’t blamed on it', () => {
  const { dir } = repo({ 'a.js': BAD }), git = inRepo(dir), save = (p, t) => { writeFileSync(join(dir, p), t); git('add', '-A'); git('commit', '-qm', p); return git('rev-parse', 'HEAD'); };
  git('checkout', '-qb', 'topic'); const topic = save('mine.js', 'let m;\n');
  git('checkout', '-q', '-B', 'trunk', 'HEAD~1'); const main = save('a.js', 'let a;\n'); git('checkout', '-q', '--detach', topic);
  const r = onEvent(dir, { pull_request: { base: { sha: main }, head: { sha: topic } } }); assert.equal(r.status, 0, r.stdout); assert.match(r.stdout, /No new Windows/);
});
test('pull_request_target’s default checkout is an error, not a pass', () => {
  const { dir, git, topic, main } = branched(); git('checkout', '-q', '--detach', main);
  const r = onEvent(dir, { pull_request: { base: { sha: main }, head: { sha: topic } } }); assert.equal(r.status, 1); assert.match(r.stdout, /pull_request_target/);
});
test('merge queue, first push and unknown events', () => {
  const a = repo({ 'a.js': 'let a;\n' }, { 'b.js': BAD }); assert.equal(onEvent(a.dir, { merge_group: { base_sha: a.shas[0] } }).status, 1);
  const b = repo({ 'b.js': BAD }), r = onEvent(b.dir, { before: '0'.repeat(40) }); assert.equal(r.status, 0); assert.match(r.stdout, /Not checked/);
  const c = repo({ 'b.js': BAD }); assert.equal(onEvent(c.dir, {}).status, 1);
});
test('renaming a file isn’t a new problem', () => {
  const { dir, shas } = repo({ 'src/a.js': OLD + 'let x = 1;\n'.repeat(20) }), git = inRepo(dir); git('mv', 'src/a.js', 'src/c.js'); git('commit', '-qm', 'mv');
  const r = run(dir, shas[0]); assert.equal(r.status, 0, r.stdout);
});
test('moving a script from tests into the app is one', () => {
  const { dir, shas } = repo({ 'scripts/a.js': OLD + 'let x = 1;\n'.repeat(20), 'src/z.js': '' }), git = inRepo(dir); git('mv', 'scripts/a.js', 'src/a.js'); git('commit', '-qm', 'mv');
  const r = run(dir, shas[0]); assert.equal(r.status, 1, r.stdout);
});
test('deleting some of 60 matches is not a new problem', () => {
  const l = (n, from) => Array.from({ length: n }, (_, i) => `fs.writeFileSync('/tmp/x${i + from}', '');\n`).join('');
  const { dir, shas } = repo({ 'a.js': l(60, 0) }, { 'a.js': l(55, 5) }); const r = run(dir, shas[0]); assert.equal(r.status, 0, r.stdout);
});
test('a new install script counts even after 60 bad scripts', () => {
  const s = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`x${i}`, 'rm -rf dist'])), j = (scripts) => JSON.stringify({ name: 'x', scripts });
  const { dir, shas } = repo({ 'package.json': j(s) }, { 'package.json': j({ ...s, postinstall: 'rm -rf y' }) }); const r = run(dir, shas[0]); assert.equal(r.status, 1, r.stdout);
});
test('removing the import that loaded a bad Python file isn’t a new problem', () => {
  const { dir, shas } = repo({ 'pkg/main.py': 'import pkg.lock\n', 'pkg/lock.py': 'import fcntl\n' }, { 'pkg/main.py': 'x = 1\n' });
  const r = run(dir, shas[0]); assert.equal(r.status, 0, r.stdout);
});
test('a changed file too big to check is reported', () => {
  const { dir, shas } = repo({ 'a.js': '' }, { 'big.js': '// x\n'.repeat(130_000), 'package.json': ' '.repeat(600_000) + '{}' }), { stdout } = run(dir, shas[0]);
  assert.match(stdout, /::warning file=big\.js,title=Not checked/); assert.match(stdout, /::warning file=package\.json,title=Not checked/);
});
test('a big file moved out of a skipped folder is reported too', () => {
  const { dir, shas } = repo({ 'docs/big.js': '// x\n'.repeat(130_000), 'src/old.js': '// y\n'.repeat(130_000) }), git = inRepo(dir);
  mkdirSync(join(dir, 'src'), { recursive: true }); git('mv', 'docs/big.js', 'src/big.js'); git('mv', 'src/old.js', 'src/new.js'); git('commit', '-qm', 'mv');
  const { stdout } = run(dir, shas[0]); assert.match(stdout, /file=src\/big\.js,title=Not checked/); assert.doesNotMatch(stdout, /new\.js/);
});
test('runs through a linked folder', () => {
  const { dir, shas } = repo({ 'a.js': '' }, { 'b.js': BAD }), link = dir + '-link';
  symlinkSync(dirname(ACTION), link, 'junction');
  const r = spawnSync(process.execPath, [join(link, 'action.mjs')], { cwd: dir, encoding: 'utf8', env: { ...process.env, GITHUB_WORKSPACE: dir, GITHUB_EVENT_PATH: '', GITHUB_STEP_SUMMARY: '', INPUT_BASE: shas[0] } });
  (process.platform === 'win32' ? rmdirSync : unlinkSync)(link); rmSync(dir, { recursive: true, force: true }); assert.equal(r.status, 1, r.stdout);
});

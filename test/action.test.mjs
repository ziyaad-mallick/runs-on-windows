import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { annotation } from '../action.mjs';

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

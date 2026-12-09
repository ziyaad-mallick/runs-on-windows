// Each scanner rule claims something breaks on Windows. These tests make it break, for real.
// They only mean anything on Windows, so they skip elsewhere.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const skip = process.platform !== 'win32' && 'needs Windows';
const dir = () => mkdtempSync(join(tmpdir(), 'row-'));
// The environment a fresh cmd or PowerShell window gets: PATH from the registry, no HOME.
// (Running from Git Bash would otherwise lend us its rm, cp and chmod.)
const realPath = () => spawnSync('powershell', ['-NoProfile', '-Command',
  "[Environment]::GetEnvironmentVariable('Path','Machine')+';'+[Environment]::GetEnvironmentVariable('Path','User')"], { encoding: 'utf8' }).stdout.trim();
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(path|home|shell|msystem)$/i.test(k)));
if (!skip) env.Path = realPath();

const script = (cmd) => {
  const cwd = dir();
  writeFileSync(join(cwd, 'package.json'), JSON.stringify({ name: 'x', version: '1.0.0', scripts: { t: cmd } }));
  writeFileSync(join(cwd, 'a.txt'), 'a');
  const r = spawnSync('npm run t --silent', { cwd, env, shell: true, encoding: 'utf8' });
  return { ...r, cwd };
};

test('control: an ordinary npm script works here', { skip }, () => assert.match(script('node -v').stdout, /^v\d/));
test('npm script: rm -rf fails', { skip }, () => assert.notEqual(script('rm -rf a.txt').status, 0));
test('npm script: cp fails', { skip }, () => assert.notEqual(script('cp a.txt b.txt').status, 0));
test('npm script: FOO=bar prefix fails', { skip }, () => assert.notEqual(script('FOO=bar node -v').status, 0));
test('npm script: ./x.sh fails', { skip }, () => assert.notEqual(script('./x.sh').status, 0));
test('npm script: chmod fails', { skip }, () => assert.notEqual(script('chmod +x a.txt').status, 0));
test('npm script: mkdir -p makes a folder called -p', { skip }, () => {
  const r = script('mkdir -p out'); assert.ok(existsSync(join(r.cwd, '-p')));
});
test('npm script: single quotes reach the program', { skip }, () => {
  assert.match(script(`node -p process.argv[1] 'hi'`).stdout, /'hi'/);
});
test('spawn("npm") without a shell is ENOENT', { skip }, () => {
  assert.equal(spawnSync('npm', ['-v'], { env }).error?.code, 'ENOENT');
});
test('HOME is not set', { skip }, () => {
  assert.equal(spawnSync(process.execPath, ['-p', 'process.env.HOME'], { env, encoding: 'utf8' }).stdout.trim(), 'undefined');
});
test('Python has no fcntl, pwd, grp, termios, resource', { skip }, () => {
  for (const m of ['fcntl', 'pwd', 'grp', 'termios', 'resource', 'pty'])
    assert.match(spawnSync('python', ['-I', '-c', `import ${m}`], { env, encoding: 'utf8' }).stderr, /ModuleNotFoundError/, m);
});
test('Python has no os.fork or os.getuid', { skip }, () => {
  const r = spawnSync('python', ['-I', '-c', 'import os;print(hasattr(os,"fork"),hasattr(os,"getuid"),hasattr(os,"setsid"))'], { env, encoding: 'utf8' });
  assert.equal(r.stdout.trim(), 'False False False');
});
test('process.getuid is not a function', { skip }, () => {
  const r = spawnSync(process.execPath, ['-e', 'process.getuid()'], { env, encoding: 'utf8' });
  assert.match(r.stderr, /TypeError: process\.getuid is not a function/);
});
test('URL.pathname from a file URL is not a path the file system opens', { skip }, () => {
  const u = spawnSync(process.execPath, ['--input-type=module', '-e', "import { pathToFileURL } from 'node:url'; console.log(pathToFileURL('C:/a/b.js').pathname)"], { env, encoding: 'utf8' });
  assert.equal(u.stdout.trim(), '/C:/a/b.js');
  const d = dir(); writeFileSync(join(d, 'a.txt'), 'a');
  const f = spawnSync(process.execPath, ['-e', `const fs = require('fs'), { pathToFileURL } = require('url'); try { fs.readFileSync(pathToFileURL(process.argv[1]).pathname); console.log('opened') } catch (e) { console.log(e.code) }`, join(d, 'a.txt')], { env, encoding: 'utf8' });
  assert.equal(f.stdout.trim(), 'ENOENT');
});
test('Python on Windows has no Unix-only signals, and asyncio has no add_signal_handler', { skip }, () => {
  const r = spawnSync('python', ['-I', '-c', [
    'import signal, asyncio',
    'print([hasattr(signal, n) for n in ("SIGALRM", "SIGKILL", "SIGHUP", "SIGUSR1", "SIGUSR2", "SIGCHLD", "SIGQUIT", "SIGPIPE", "alarm", "setitimer", "pause")].count(True), hasattr(signal, "SIGTERM"), hasattr(signal, "SIGINT"))',
    'try: asyncio.new_event_loop().add_signal_handler(signal.SIGINT, print)',
    'except NotImplementedError: print("NotImplementedError")'].join('\n')], { env, encoding: 'utf8' });
  assert.deepEqual(r.stdout.trim().split(/\r?\n/), ['0 True True', 'NotImplementedError']);
});
test('npm refuses a package whose "os" leaves out win32', { skip }, () => {
  const a = dir(), b = dir();
  writeFileSync(join(a, 'package.json'), JSON.stringify({ name: 'maconly', version: '1.0.0', os: ['darwin'] }));
  writeFileSync(join(b, 'package.json'), JSON.stringify({ name: 'y', version: '1.0.0' }));
  const tgz = execFileSync('cmd', ['/c', 'npm pack --silent'], { cwd: a, encoding: 'utf8' }).trim();
  const r = spawnSync(`npm i "${join(a, tgz)}" --offline`, { cwd: b, shell: true, encoding: 'utf8' });
  assert.match(r.stderr, /EBADPLATFORM/);
});
test('git cannot check out a file with a colon or a reserved name', { skip }, () => {
  for (const name of ['a:b.txt', 'aux.c', 'what?.md']) {
    const d = dir(), g = (...a) => spawnSync('git', a, { cwd: d, encoding: 'utf8', input: 'x' });
    g('init', '-q');
    const blob = g('hash-object', '-w', '--stdin').stdout.trim();
    const tree = spawnSync('git', ['mktree'], { cwd: d, encoding: 'utf8', input: `100644 blob ${blob}\t${name}\n` }).stdout.trim();
    const c = g('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit-tree', tree, '-m', 'x').stdout.trim();
    const r = g('checkout', c);
    assert.notEqual(r.status, 0, name);
    assert.match(r.stderr, /invalid path|unable to create|Invalid argument/i, name);
  }
});
test('Rust std::os::unix and std::os::fd don’t compile', { skip: skip || (spawnSync('rustc', ['-V']).error && 'needs rustc') }, () => {
  const d = dir();
  for (const m of ['std::os::unix::fs::PermissionsExt', 'std::os::fd::AsFd']) {
    writeFileSync(join(d, 'a.rs'), `pub use ${m};`);
    const r = spawnSync('rustc', ['--crate-type', 'lib', '--emit=metadata', '--out-dir', d, join(d, 'a.rs')], { encoding: 'utf8' });
    assert.notEqual(r.status, 0, m); assert.match(r.stderr, /E0432|E0433/, m);
  }
});

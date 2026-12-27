import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scanEntries, parseRepo } from '../lib/scan.js';
import { cmdBreaks, badName, wants } from '../lib/rules.js';
import { untar } from '../lib/tar.js';

const run = (files) => scanEntries((async function* () {
  for (const [path, text] of Object.entries(files)) yield { path, type: '0', text: wants(path, text.length) ? text : null };
})());
const rules = async (files) => (await run(files)).findings.map((f) => f.rule + ':' + f.level);

test('npm scripts', () => {
  for (const s of ['rm -rf dist', 'NODE_ENV=x node a', 'tsc && cp a b', 'mkdir -p out', './build.sh', 'a | grep b']) assert.ok(cmdBreaks(s), s);
  for (const s of ['tsc -p .', 'rimraf dist && tsc', 'cross-env A=b node x', 'node -e "rm; cp"', 'eslint "src/**" --fix', 'shx rm -rf x', 'npm run test', 'mkdir out']) assert.equal(cmdBreaks(s), null, s);
});
test('file names', () => {
  for (const s of ['a:b', 'src/aux.c', 'x/con', 'q?.md', 'end.', 'sp ']) assert.ok(badName(s), s);
  for (const s of ['src/auxiliary.c', 'console.js', '.env', 'a b.txt', 'common/x']) assert.ok(!badName(s), s);
});
test('postinstall is fatal, build scripts are not', async () => {
  assert.equal((await run({ 'package.json': '{"scripts":{"postinstall":"chmod +x a"}}', 'a.js': '' })).verdict, 'no');
  assert.equal((await run({ 'package.json': '{"scripts":{"clean":"rm -rf a"}}', 'a.js': '' })).verdict, 'clear');
});
test('bun brings its own shell', async () => assert.deepEqual(await rules({ 'bun.lock': '', 'package.json': '{"scripts":{"clean":"rm -rf a"}}', 'a.js': '' }), []));
test('os field', async () => {
  assert.deepEqual(await rules({ 'package.json': '{"name":"x","os":["darwin"]}' }), ['oslock:stop']);
  assert.deepEqual(await rules({ 'package.json': '{"name":"x-darwin-arm64","os":["darwin"]}' }), []);
  assert.deepEqual(await rules({ 'package.json': '{"name":"x","os":["!aix"]}' }), []);
});
test('python import is fatal only when something loads it', async () => {
  assert.deepEqual(await rules({ 'p/util.py': 'import fcntl\n', 'p/app.py': 'from p.util import x\n' }), ['pyimport:stop']);
  assert.deepEqual(await rules({ 'p/pf.py': 'import fcntl\n', 'p/app.py': 'import os\n' }), ['pymaybe:bug']);
  assert.deepEqual(await rules({ 'p/util.py': 'try:\n    import fcntl\nexcept ImportError:\n    fcntl = None\n' }), []);
});
test('spawn', async () => {
  const cp = `import { spawn } from 'child_process';\n`;
  assert.deepEqual(await rules({ 'src/a.js': cp + `spawn('npm', ['i'])` }), ['spawn:bug']);
  assert.deepEqual(await rules({ 'src/a.js': cp + `spawn('npm', ['i'], { shell: true })` }), []);
  assert.deepEqual(await rules({ 'src/a.js': `import spawn from 'nano-spawn';\nspawn('npm', ['i'])` }), []);
});
test('rust', async () => {
  assert.deepEqual(await rules({ 'src/a.rs': 'use std::os::unix::fs::X;' }), ['rustunix:stop']);
  assert.deepEqual(await rules({ 'src/a.rs': '#[cfg(unix)]\nuse std::os::unix::fs::X;' }), []);
  assert.deepEqual(await rules({ 'src/a.rs': 'use std::os::unix::fs::X;', 'src/lib.rs': '#[cfg(unix)]\nmod a;' }), []);
});
test('one side component does not condemn the whole repo', async () => {
  // deepseek-ai/deepseek-harness: a macOS-only package in a monorepo that also ships on Windows
  assert.deepEqual(await rules({ 'package.json': '{"private":true}', 'packages/cua-macos/package.json': '{"name":"cua-macos","os":["darwin"]}' }), []);
  // KunAgent/Kun: a Rust helper that Windows builds skip, in a Node project
  const rs = 'use std::os::unix::io::RawFd;';
  assert.deepEqual(await rules({ 'package.json': '{}', 'native/helper/src/ipc.rs': rs }), ['rustunix:bug']);
  assert.deepEqual(await rules({ 'pyproject.toml': '', 'dev/pod/src/lock.rs': rs }), ['rustunix:bug']);
  // Still fatal when Rust is the project, and in a Tauri app, where the Rust half is the app.
  assert.deepEqual(await rules({ 'Cargo.toml': '', 'package.json': '{}', 'crates/a/src/lib.rs': rs }), ['rustunix:stop']);
  assert.deepEqual(await rules({ 'package.json': '{}', 'src-tauri/src/lib.rs': rs }), ['rustunix:stop']);
});
test('python inside a triple-quoted string is text, not code', async () => {
  const app = { 'p/app.py': 'from p.util import x\n' };
  // NousResearch/hermes-agent: a script it sends to a Linux host over SSH
  assert.deepEqual(await rules({ ...app, 'p/util.py': "X = r\'\'\'\nimport fcntl\nos.fork()\n\'\'\'\n" }), []);
  assert.deepEqual(await rules({ ...app, 'p/util.py': '"""Doc."""\nimport fcntl\n' }), ['pyimport:stop']);
  assert.deepEqual(await rules({ ...app, 'p/util.py': `# don't use """ here\nq = "\'\'\'"\nimport fcntl\n` }), ['pyimport:stop']);
  assert.deepEqual(await rules({ ...app, 'p/util.py': 'import fcntl\nx = """never closed\n' }), ['pyimport:stop']);
  const r = await run({ ...app, 'p/util.py': '"""a\nb\n"""\nimport fcntl\n' });
  assert.equal(r.findings[0].where[0].line, 4);
});
test('review cases: what the fix must not hide', async () => {
  const app = { 'p/app.py': 'from p.util import x\n' }, js = { 'a.js': '' }, rs = 'use std::os::unix::io::RawFd;';
  // A Mac-only project is still a no, whatever it's called.
  assert.equal((await run({ ...js, 'package.json': '{"name":"mac-notifier","os":["darwin"]}' })).verdict, 'no');
  // Rust that the Python package has to compile is the project.
  assert.deepEqual(await rules({ 'pyproject.toml': 'build-backend = "maturin"', 'rust/src/lib.rs': rs }), ['rustunix:stop']);
  assert.deepEqual(await rules({ 'setup.py': 'RustExtension("p.core")', 'rust/src/lib.rs': rs }), ['rustunix:stop']);
  // Escaped quotes, quotes in comments, and quotes in short strings don't open or close a block.
  assert.deepEqual(await rules({ ...app, 'p/util.py': 'D = """a \\""" b"""\nimport fcntl\nE = """x"""\n' }), ['pyimport:stop']);
  assert.deepEqual(await rules({ ...app, 'p/util.py': '# no """ here\nimport fcntl\nE = """x"""\n' }), ['pyimport:stop']);
  assert.deepEqual(await rules({ ...app, 'p/util.py': `q = "'''"\nimport fcntl\nE = '''x'''\n` }), ['pyimport:stop']);
  assert.deepEqual(await rules({ ...app, 'p/util.py': `q = 'a\\\r\n"""'\r\nimport fcntl\r\nE = """x"""\r\n` }), ['pyimport:stop']);
  // An import inside a string doesn't count as loading the file.
  assert.deepEqual(await rules({ 'p/pf.py': 'import fcntl\n', 'p/app.py': 'X = """\nimport pf\n"""\n' }), ['pymaybe:bug']);
  const r = await run({ 'p/util.py': '"""d"""; os.fork()\n' });
  assert.equal(r.findings[0].where[0].code, '"""d"""; os.fork()');
});
test('silence in a language we can’t read is not a pass', async () => {
  const r = await run({ 'a.go': 'x', 'b.go': 'x', 'a.py': '' });
  assert.equal(r.verdict, 'unknown'); assert.equal(r.unread, 'Go');
});
test('repo input', () => {
  for (const s of ['a/b', 'https://github.com/a/b', 'github.com/a/b.git', 'https://github.com/a/b/tree/main?x=1']) assert.equal(parseRepo(s), 'a/b', s);
  for (const s of ['', 'a', '../..', 'a/..', 'a/b c', '<b>/x', 'http://evil.com/a/b']) assert.equal(parseRepo(s), null, s);
});
test('tar: long names, skipped bodies, chunk boundaries', async () => {
  const blk = (name, type, body) => {
    const h = Buffer.alloc(512); h.write(name.slice(0, 100)); h.write(body.length.toString(8).padStart(11, '0'), 124); h[156] = type.charCodeAt(0);
    return Buffer.concat([h, Buffer.from(body), Buffer.alloc((512 - (body.length % 512)) % 512)]);
  };
  const long = 'd/'.repeat(90) + 'é.js', rec = ` path=${long}\n`; let n = Buffer.byteLength(rec) + 3;
  const tar = Buffer.concat([blk('p', 'x', Buffer.from(n + rec)), blk('short', '0', 'hello'), blk('skip.bin', '0', 'z'.repeat(1500)), blk('last.js', '0', 'end'), Buffer.alloc(1024)]);
  const s = new ReadableStream({ start(c) { for (let i = 0; i < tar.length; i += 77) c.enqueue(new Uint8Array(tar.subarray(i, i + 77))); c.close(); } });
  const out = []; for await (const e of untar(s, { wantBody: (p) => p.endsWith('.js') })) out.push([e.path, e.text]);
  assert.deepEqual(out, [[long, 'hello'], ['skip.bin', null], ['last.js', 'end']]);
});
test('node process.getuid', async () => {
  assert.deepEqual(await rules({ 'src/a.js': 'const uid = process.getuid();' }), ['nodecall:bug']);
  assert.deepEqual(await rules({ 'src/a.js': 'const uid = process.getuid?.();' }), []);
  assert.deepEqual(await rules({ 'src/a.js': 'const uid = process.getuid && process.getuid();' }), []);
  assert.deepEqual(await rules({ 'src/a.js': "if (typeof process.getuid === 'function') {\n  uid = process.getuid();\n}" }), []);
  assert.deepEqual(await rules({ 'src/a.js': "if (process.platform !== 'win32') uid = process.getuid();" }), []);
  assert.deepEqual(await rules({ 'src/unix/a.js': 'process.setgid(0);' }), []);
  assert.deepEqual(await rules({ 'src/a.js': 'try {\n  log(process.getuid());\n} catch {}' }), []);
});
test('url pathname as a file path', async () => {
  assert.deepEqual(await rules({ 'src/a.mjs': "const __dirname = new URL('.', import.meta.url).pathname;" }), ['urlpath:bug']);
  assert.deepEqual(await rules({ 'src/a.ts': "const s = readFileSync(new URL('./a.txt', import.meta.url).pathname, 'utf8');" }), ['urlpath:bug']);
  assert.deepEqual(await rules({ 'src/a.mjs': "const __dirname = fileURLToPath(new URL('.', import.meta.url));" }), []);
  assert.deepEqual(await rules({ 'src/a.js': "fetch(new URL('./a.json', import.meta.url).pathname);" }), []);
  assert.deepEqual(await rules({ 'vite.config.ts': `define: { __dirname: "new URL('.', import.meta.url).pathname" },` }), []);
  assert.deepEqual(await rules({ 'src/a.ts': "Deno.readFileSync(new URL('./a', import.meta.url).pathname);" }), []);
});
test('python unix signals', async () => {
  assert.deepEqual(await rules({ 'p/a.py': 'import signal\nsignal.signal(signal.SIGPIPE, signal.SIG_DFL)\n' }), ['pysignal:bug']);
  assert.deepEqual(await rules({ 'p/a.py': 'os.kill(pid, signal.SIGKILL)\n' }), ['pysignal:bug']);
  assert.deepEqual(await rules({ 'p/a.py': 'loop.add_signal_handler(signal.SIGTERM, stop)\n' }), ['pysignal:bug']);
  assert.deepEqual(await rules({ 'p/a.py': 'os.kill(pid, signal.SIGTERM)\nsignal.signal(signal.SIGINT, h)\n' }), []);
  assert.deepEqual(await rules({ 'p/a.py': 'if hasattr(signal, "SIGPIPE"):\n    signal.signal(signal.SIGPIPE, signal.SIG_DFL)\n' }), []);
  assert.deepEqual(await rules({ 'p/a.py': 'try:\n    loop.add_signal_handler(signal.SIGTERM, stop)\nexcept NotImplementedError:\n    pass\n' }), []);
  assert.deepEqual(await rules({ 'p/a.py': 'if sys.platform != "win32":\n    signal.signal(signal.SIGHUP, h)\n' }), []);
  assert.deepEqual(await rules({ 'p/a.py': 'sig = getattr(signal, "SIGKILL", signal.SIGTERM)\n' }), []);
});

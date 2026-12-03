// Anyone can make a repo, so anyone can feed this scanner. None of these may stall it or leak into the output.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scanEntries } from '../lib/scan.js';
import { wants } from '../lib/rules.js';

const run = (files) => scanEntries((async function* () {
  for (const [path, text] of files) yield { path, type: '0', text: wants(path, text.length) ? text : null };
})());
const fill = (s, n = 599_000) => s.repeat(Math.ceil(n / s.length)).slice(0, n);

const FILES = {
  'backslashes in a script': ['package.json', JSON.stringify({ scripts: { a: '"' + '\\'.repeat(5000) } })],
  'escaped quotes': ['package.json', JSON.stringify({ scripts: { a: '\\"'.repeat(90_000) } })],
  'many scripts': ['package.json', JSON.stringify({ scripts: Object.fromEntries(Array.from({ length: 30_000 }, (_, i) => ['s' + i, 'rm a'])) })],
  'open cfg': ['a.rs', fill('#[cfg(unix')], 'open cfg lines': ['a.rs', fill('#[cfg(unix\n')], 'cfg lines': ['a.rs', fill('#[cfg(unix)]\n')],
  'rust uses': ['a.rs', fill('use std::os::fd;\n')],
  'os.fork': ['a.py', fill('os.fork(')], 'os.fork lines': ['a.py', fill('os.fork()\n')],
  'import lines': ['a.py', fill('import fcntl\n')], 'open import': ['a.py', fill('from a import (')], 'open import lines': ['a.py', fill('from a import (\n')],
  'spawn lines': ['a.js', 'child_process\n' + fill('spawn("npm")\n', 598_000)], 'spawn': ['a.js', 'child_process ' + fill('spawn("npm") ', 598_000)],
  'home lines': ['a.js', fill('join(process.env.HOME)\n')], 'tmp lines': ['a.js', fill('fs.writeFile("/tmp/a")\n')],
  'spaces': ['a.js', fill(' ')], 'short lines': ['a.py', fill('\n')],
};
for (const [name, file] of Object.entries(FILES)) {
  test(`fast on: ${name}`, async () => {
    const t = performance.now(); await run([file]); const ms = performance.now() - t;
    assert.ok(ms < 1500, `${Math.round(ms)} ms`);
  });
}
test('odd but valid package.json files don’t crash the scan', async () => {
  for (const t of ['null', '1', '[]', '{"os":[1]}', '{"os":"x"}', '{"scripts":null}', '{"scripts":{"a":1}}']) await run([['package.json', t]]);
});
test('no control characters, and nothing long, in the output', async () => {
  const r = await run([['a\n![x](y)@z.js', ''], ['b.js', 'child_process\nspawn("npm")\u001b]0;x\u0007\u202e' + 'y'.repeat(700)]]);
  const s = r.findings.flatMap((f) => f.where.flatMap((w) => [w.path, w.code || '']));
  assert.ok(s.length > 1);
  for (const x of s) { assert.doesNotMatch(x, /[\x00-\x1f\u202e]/); assert.ok(x.length <= 400); }
});
test('a file called constructor isn’t a language', async () => assert.equal((await run([['constructor', '']])).unread, null));
test('mostly Go stays “can’t tell”, whatever one script does', async () => {
  const go = Array.from({ length: 9 }, (_, i) => [`${i}.go`, '']);
  assert.equal((await run([...go, ['a.js', 'join(process.env.HOME)']])).verdict, 'unknown');
});
test('a deadline stops the scan', async () => {
  await assert.rejects(scanEntries((async function* () { yield { path: 'a', type: '0', text: null }; })(), { deadline: 1 }), { code: 'TIMEOUT' });
});

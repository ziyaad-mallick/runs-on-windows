// What breaks on Windows, and how to spot it without running anything.
// Levels: stop = you can't clone, install or start it. bug = a feature breaks for users.
// dev = only people working on the code hit it. note = worth knowing.
// Most of these are reproduced on a real Windows machine in test/facts.test.mjs.
// Repos are untrusted: rules run on one short line at a time, so a hostile file can't stall them.

export const RULES = {
  badname:  { level: 'stop', title: 'Git can’t check out this file', why: 'Windows doesn’t allow this file name, so git clone fails.', fix: 'Rename the file.' },
  oslock:   { level: 'stop', title: 'npm refuses to install it', why: 'The “os” field in package.json leaves out win32, so npm stops with EBADPLATFORM.', fix: 'Add "win32" to "os", or remove the field.' },
  hook:     { level: 'stop', title: 'npm install fails', why: 'npm runs install scripts with cmd.exe, which can’t run this command.', fix: 'Move it into a small Node script.' },
  pyimport: { level: 'stop', title: 'Python import crashes', why: 'This module doesn’t exist in Python on Windows, so importing the file raises ModuleNotFoundError.', fix: 'Import it inside a sys.platform check, with a Windows branch.' },
  rustunix: { level: 'stop', title: 'Rust build fails', why: 'std::os::unix doesn’t exist when compiling for Windows.', fix: 'Put it behind #[cfg(unix)] and add a Windows version.' },
  casing:   { level: 'bug', title: 'Two files become one', why: 'These names differ only by upper and lower case. Windows keeps one and loses the other.', fix: 'Rename one of them.' },
  script:   { level: 'dev', title: 'npm script fails', why: 'npm runs scripts with cmd.exe, which doesn’t understand this.', fix: 'Use a cross-platform tool such as shx or cross-env, or a Node script.' },
  spawn:    { level: 'bug', title: 'Can’t start npm or npx', why: 'On Windows these are .cmd files. Without shell: true, Node fails with ENOENT.', fix: 'Pass shell: true on Windows, or use cross-spawn.' },
  home:     { level: 'bug', title: 'Home folder is undefined', why: 'HOME isn’t set in a normal Windows terminal.', fix: 'Use os.homedir().' },
  nodecall: { level: 'bug', title: 'Node call doesn’t exist', why: 'process.getuid and its relatives only exist on Linux and macOS, so on Windows this line throws a TypeError.', fix: 'Check process.platform first, or call it as process.getuid?.().' },
  urlpath:  { level: 'bug', title: 'Wrong path from import.meta.url', why: 'On Windows, URL.pathname gives /C:/… with %20 for spaces, which the file system can’t open.', fix: 'Use fileURLToPath() from node:url, or import.meta.dirname.' },
  pymaybe:  { level: 'bug', title: 'Python file can’t load', why: 'It imports a module that Python doesn’t have on Windows. We didn’t see anything load this file at startup, so it may only break the feature that uses it.', fix: 'Import it inside a sys.platform check, with a Windows branch.' },
  pycall:   { level: 'bug', title: 'Python call doesn’t exist', why: 'This os function is missing on Windows, so the line raises AttributeError.', fix: 'Check with hasattr, or branch on sys.platform.' },
  pysignal: { level: 'bug', title: 'Unix-only signal', why: 'Python on Windows has no SIGKILL, SIGHUP, SIGALRM, SIGPIPE, SIGUSR1 or signal.alarm, so this line raises AttributeError. loop.add_signal_handler raises NotImplementedError.', fix: 'Branch on sys.platform, or use SIGTERM and SIGINT, which Windows has.' },
  tmp:      { level: 'bug', title: 'Writes to /tmp', why: 'Windows has no /tmp, so this path usually doesn’t exist.', fix: 'Ask the language for the temp folder: os.tmpdir() or tempfile.gettempdir().' },
  symlink:  { level: 'note', title: 'Symlinks become text files', why: 'Git on Windows writes a small text file instead, unless Developer Mode and core.symlinks are on.', fix: 'Copy the file, or generate it in the build.' },
  longpath: { level: 'note', title: 'Very long path', why: 'Windows stops at 260 characters by default, including the folder you clone into.', fix: 'Shorten the folder names.' },
  noci:     { level: 'note', title: 'Windows isn’t tested', why: 'None of the GitHub workflows run on Windows, so new breakage goes unnoticed.', fix: 'Add windows-latest to the test matrix.' },
};

const SKIP_DIR = /(^|\/)(node_modules|vendor|third[_-]?party|external|deps|dist|build|docs?|website|examples?|samples?|demos?|cookbooks?|templates?|proofs?|tests?|[\w-]*testkit|__tests__|spec|specs|e2e[\w-]*|fixtures?|testdata|benchmarks?|bench|evals?|\.github|\.devcontainer|docker|ci|infra|contrib)(\/|$)/i;
const TESTY = /(\.|_|-)(test|spec|bench|vitest)s?\.[a-z]+$|(^|\/)(test_[^/]*|conftest)\.py$|\.min\.js$|\.d\.ts$/i;
// Files that say in their name that they're for another system.
const POSIXY = /(unix|posix|linux|darwin|macos|osx|bsd|android|ios|wasm|wasi|sandbox|hyprland|niri|wayland|x11|gnome|(^|[\/_.-])(mac|nix|tty|pty)([\/_.-]|$))/i;
export const isCode = (p) => /\.(js|mjs|cjs|ts|mts|cts|tsx|jsx|py|rs)$/.test(p) && !SKIP_DIR.test(p) && !TESTY.test(p);
export const wants = (p, size) => size < 600_000 && (isCode(p) || p === 'pyproject.toml' || /(^|\/)(package\.json|\.npmrc)$/.test(p) && !SKIP_DIR.test(p) || /^\.github\/workflows\/[^/]+\.ya?ml$/.test(p));

// Maintainer tooling: real breakage, but only for contributors.
export const isTooling = (p) => /(^|\/)(scripts?|utils?\/[^/]*(release|publish|promote|build)|tools?|tooling|build-?tools|\.[a-z][^/]*|playgrounds?|quality|internal-?tools?)(\/|[^/]*$)/i.test(p.includes('/') ? p : '') && !/^(src|lib|bin)\//.test(p);

const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i;
export const badName = (p) => p.split('/').some((s) => /[<>:"|?*\\\x00-\x1f]/.test(s) || /[. ]$/.test(s) || RESERVED.test(s));

// Commands cmd.exe doesn't have. `mkdir -p` runs but makes a folder called "-p".
const UNIXCMD = /^(rm|cp|mv|chmod|touch|cat|ln|export|source|which|sed|grep|awk|test|\[|\.\/\S+|[A-Za-z0-9_\-/.]+\.sh|[A-Z_][A-Z0-9_]*=\S*)(\s|$)/;
export function cmdBreaks(script) {
  // Strip double-quoted text so separators inside arguments don't count.
  const parts = script.slice(0, 2000).replace(/"(?:\\.|[^"\\])*"/g, 'Q').split(/&&|\|\||[;|&]/);
  return parts.map((s) => s.trim()).find((s) => UNIXCMD.test(s) || /^mkdir\s+-p\b/.test(s)) ?? null;
}

const MAX_LINE = 1000, MAX_HITS = 50;
const commented = (l) => /^\s*(\/\/|#(?!\[)|\*|\/\*)/.test(l);
const GUARD_JS = /win32|macos|isMac|darwin|linux|isWindows|IS_WINDOWS|isWin\b|platform\(\)|process\.platform|getPlatform|USERPROFILE/;
const GUARD_PY = /sys\.platform|os\.name\b|platform\.system|IS_WINDOWS|is_windows|ON_WINDOWS/;
// A URL path handed to the file system rather than to fetch or a bundler.
const FS_USE = /__dirname|__filename|\b(?:fs|path)\.\w|\b(?:readFile|writeFile|readdir|exists|mkdir|stat|createReadStream|join|resolve|dirname)(?:Sync)?\(|\bcwd\s?:/;
const linesOf = (text) => text.split('\n').map((l) => (l.length > MAX_LINE ? '' : l));

const escaped = (s, i) => { let n = 0; while (s[i - 1 - n] === '\\') n++; return n % 2 === 1; };
// Blanks the inside of triple-quoted strings, keeping line numbers. An unclosed one is left alone.
export function dropTripleQuoted(text) {
  const next = /#|"""|'''|'|"/g; let out = '', from = 0, m;
  while ((m = next.exec(text))) {
    const q = m[0]; let i = m.index + q.length;
    if (q === '#') { i = text.indexOf('\n', i); if (i < 0) break; }
    else if (q.length === 3) {
      let end = text.indexOf(q, i);
      while (end >= 0 && escaped(text, end)) end = text.indexOf(q, end + 1);
      if (end < 0) break;
      out += text.slice(from, i) + text.slice(i, end).replace(/[^\n]+/g, ''); from = end; i = end + 3;
    } else { while (i < text.length && text[i] !== q && text[i] !== '\n') i += text[i] !== '\\' ? 1 : text[i + 1] === '\r' ? 3 : 2; i++; }
    next.lastIndex = i;
  }
  return out + text.slice(from);
}

export function scanFile(path, text, add, max = MAX_HITS) {
  const raw = linesOf(text), L = path.endsWith('.py') ? linesOf(dropTripleQuoted(text)) : raw, hits = {};
  const hit = (rule, i) => { hits[rule] = (hits[rule] || 0) + 1; if (hits[rule] <= max) add(rule, { path, line: i + 1, code: raw[i].trim() }); };
  const guarded = (i, g) => g.test(L.slice(Math.max(0, i - 20), i + 8).join('\n'));

  if (path.endsWith('.py')) {
    if (POSIXY.test(path)) return;
    // A file that checks the platform anywhere already knows about Windows.
    const aware = GUARD_PY.test(text);
    for (let i = 0; i < L.length; i++) {
      const l = L[i]; if (!l || commented(l)) continue;
      if (/^(?:import|from) (?:fcntl|pwd|grp|termios|resource|pty)\b(?!\.)/.test(l)) hit('pyimport', i);
      if (aware) continue;
      if (/\bos\.(?:fork|getuid|geteuid|setsid|getpgid|killpg)\(/.test(l) && !/hasattr/.test(L[i - 1] + l)) hit('pycall', i);
      if (/open\(\s?f?['"]\/tmp\//.test(l)) hit('tmp', i);
      if (/\bsignal\.(?:SIG(?:ALRM|KILL|HUP|USR1|USR2|CHLD|QUIT|PIPE)\b|alarm\(|setitimer\(|pause\()|\.add_signal_handler\(/.test(l)
        && !/hasattr|getattr/.test(L[i - 1] + l) && !/(^|\n)\s*try:/.test(L.slice(Math.max(0, i - 4), i).join('\n'))) hit('pysignal', i);
    }
    return;
  }
  const nodeSpawn = text.includes('child_process') && !text.includes('cross-spawn');
  const deno = text.includes('Deno.');
  for (let i = 0; i < L.length; i++) {
    const l = L[i]; if (!l || commented(l)) continue;
    if (nodeSpawn && /\b(?:spawn|execFile)(?:Sync)?\(/.test(l) && /\b(?:spawn|execFile)(?:Sync)?\(\s{0,40}['"](?:npm|npx|yarn|pnpm)['"]/.test(l + (L[i + 1] || ''))
      && !/shell\s?:/.test(L.slice(i, i + 8).join('\n')) && !guarded(i, GUARD_JS)) hit('spawn', i);
    if (/(?:(?:join|resolve)\(|\$\{)\s?process\.env\.HOME\b(?!\s?(?:\|\||\?\?))|process\.env\.HOME \+/.test(l)
      && !guarded(i, GUARD_JS) && !/if \(.*HOME/.test((L[i - 1] || '') + l)) hit('home', i);
    if (!POSIXY.test(path) && /\bprocess\.(?:get|set)(?:e?uid|e?gid|groups)\(|\bprocess\.initgroups\(/.test(l)
      && !/typeof process\.|process\.\w+\s?(?:&&|\?)/.test(L.slice(Math.max(0, i - 3), i + 1).join('\n'))
      && !/\btry\s?\{/.test(L.slice(Math.max(0, i - 15), i + 1).join('\n')) && !guarded(i, GUARD_JS)) hit('nodecall', i);
    if (!deno && /(?<!["'`])new URL\([^)]{0,200}import\.meta\.url\s?\)\.pathname\b/.test(l) && FS_USE.test(l) && !guarded(i, GUARD_JS)) hit('urlpath', i);
    if (!POSIXY.test(path) && /(?:\bfs\w{0,9}\.|\bpath\.|[^.\w]|^)(?:writeFile|mkdir|mkdtemp|createWriteStream|join|resolve)(?:Sync)?\(\s?['"`]\/tmp[\/'"`]/.test(l) && !guarded(i, GUARD_JS)) hit('tmp', i);
  }
}

// A missing Python module is only fatal if the file loads at startup: some other file imports it
// at the top level. Otherwise it may be a plugin that Windows never touches.
export function pyImported(path, pyImports) {
  return path.endsWith('__main__.py') || pyImports.has(path.replace(/(\/__init__)?\.py$/, '').split('/').pop());
}
export function pyImportNames(text) {
  const out = []; let open = false;
  const names = (s) => { for (const x of s.split(',')) out.push(x.trim().split(/\s/)[0].split('.').pop()); };
  for (const l of linesOf(text)) {
    if (open) { names(l.replace(/[()]|#.*/g, '')); if (l.includes(')')) open = false; continue; }
    const m = /^from ([\w.]+) import (.*)/.exec(l);
    if (m) { out.push(m[1].split('.').pop()); names(m[2].replace(/[()]|#.*/g, '')); open = m[2].includes('(') && !m[2].includes(')'); } 
    else if (l.startsWith('import ')) names(l.slice(7));
  }
  return out.filter((n) => /^\w{1,80}$/.test(n));
}

// Rust gates whole files from the parent: `#[cfg(unix)] mod foo;`. Returns those names,
// plus any ungated Unix-only imports in this file.
export function readRust(path, text, max = MAX_HITS) {
  const gated = [], uses = []; let attr = '', open = false;
  const skip = POSIXY.test(path) || text.includes('#![cfg(');
  linesOf(text).forEach((raw, i) => {
    const l = raw.trim(); if (!l || l.startsWith('//')) return;
    if (open || l.startsWith('#[')) {
      attr = (attr + l).slice(-2000); open = !/\]/.test(l);
      const rest = l.slice(l.lastIndexOf(']') + 1).trim();
      if (open || !rest) return;
      const m = /^(?:pub(?:\([^)]{0,50}\))? )?mod (\w{1,80});/.exec(rest); if (m && /cfg/.test(attr)) gated.push(m[1]);
      attr = ''; return;
    }
    const m = /^(?:pub(?:\([^)]{0,50}\))? )?mod (\w{1,80});/.exec(l);
    if (m && /cfg\(/.test(attr)) gated.push(m[1]);
    if (!skip && /^(?:pub )?use std::os::(?:unix|fd)\b/.test(raw) && !/cfg/.test(attr) && uses.length < max) uses.push({ path, line: i + 1, code: l });
    attr = '';
  });
  return { gated, uses };
}

export function scanPackage(path, text, add, max = MAX_HITS) {
  let pkg; try { pkg = JSON.parse(text); } catch { return; }
  if (!pkg || typeof pkg !== 'object') return;
  const at = (needle) => { const i = text.indexOf(needle); return { path, line: i < 0 ? 1 : text.slice(0, i).split('\n').length }; };
  const os = Array.isArray(pkg.os) ? pkg.os.filter((o) => typeof o === 'string') : [];
  // Per-platform binary packages (foo-darwin-arm64) are locked on purpose; private ones are never installed.
  const label = `${pkg.name} ${path}`.toLowerCase();
  const meant = pkg.private === true || os.some((o) => label.includes(o.replace('!', '')) || (o === 'darwin' && path.includes('/') && /(^|[^a-z])(mac|macos|osx)([^a-z]|$)/.test(label)));
  if (os.length && !meant && !os.includes('win32') && (os.includes('!win32') || !os.every((o) => o.startsWith('!')))) add('oslock', { ...at('"os"'), code: `"os": ${JSON.stringify(os)}` });
  if (!pkg.scripts || typeof pkg.scripts !== 'object') return;
  let n = 0;
  for (const [name, cmd] of Object.entries(pkg.scripts).slice(0, max * 10)) {
    if (typeof cmd !== 'string' || /(^|[:_-])(mac|macos|darwin|linux|unix|ios|docker|deploy|release|ci|publish)([:_-]|$)/i.test(name)) continue;
    if (!cmdBreaks(cmd) || ++n > max) continue;
    add(/^(preinstall|install|postinstall)$/.test(name) ? 'hook' : 'script', { ...at(`"${name}"`), code: `${name}: ${cmd}` });
  }
}

import { untar } from './tar.js';
import { RULES, wants, isCode, isTooling, badName, pyImported, pyImportNames, scanFile, dropTripleQuoted, readRust, scanPackage } from './rules.js';

const OTHER = new Map(Object.entries({ go: 'Go', c: 'C', h: 'C', cc: 'C++', cpp: 'C++', hpp: 'C++', swift: 'Swift', java: 'Java', kt: 'Kotlin', rb: 'Ruby', php: 'PHP', cs: 'C#', zig: 'Zig', sh: 'Shell', bash: 'Shell', zsh: 'Shell', lua: 'Lua', ex: 'Elixir', hs: 'Haskell', ml: 'OCaml', m: 'Objective-C', mm: 'Objective-C', dart: 'Dart', scala: 'Scala', nix: 'Nix' }));
const KEEP = 8; // examples kept per rule
const MAX_FILES = 150_000;
const fail = (code) => Object.assign(new Error(code), { code });
// No control or text-direction characters, and never long: this ends up in pages, terminals and pasted reports.
const tidy = (s, n) => String(s).replace(/[\x00-\x1f\x7f-\x9f\u200e\u200f\u2028-\u202e\u2066-\u2069]/g, ' ').slice(0, n);

// `full` keeps every finding, for comparing two commits. Pages only need a few examples of each.
export async function scanEntries(entries, { deadline = Infinity, full = false } = {}) {
  const keep = full ? Infinity : KEEP, perFile = full ? Infinity : undefined;
  const found = new Map();
  const add = (rule, where, base = RULES[rule].level) => {
    const level = (base === 'bug' || rule === 'pyimport' || rule === 'rustunix') && isTooling(where.path) ? 'dev' : base;
    const key = rule + level;
    const f = found.get(key) || { rule, ...RULES[rule], level, count: 0, where: [] };
    f.count++;
    if (f.where.length < keep) f.where.push({ path: tidy(where.path, 400), line: where.line, code: where.code && tidy(where.code, 160) });
    found.set(key, f);
  };
  // Some findings depend on the rest of the repo, so they wait until everything is read.
  const py = [], rust = [], npm = [], later = (list, x) => { if (full || list.length < 5000) list.push(x); };
  const pyImports = new Set(), gated = new Set(), lower = new Map(), other = new Map();
  let files = 0, read = 0, workflows = 0, winCI = false, ownShell = false, pyBuildsRust = false;
  for await (const e of entries) {
    if (Date.now() > deadline) throw fail('TIMEOUT');
    if (e.type === '5' || !e.path) continue;
    if (++files > MAX_FILES) throw fail('TOO_BIG');
    const p = e.path;
    if (badName(p)) add('badname', { path: p });
    const l = p.toLowerCase();
    if (lower.has(l) && lower.get(l) !== p) add('casing', { path: p, code: lower.get(l) });
    lower.set(l, p);
    if (e.type === '2') { add('symlink', { path: p, code: `points to ${e.link.slice(0, 200)}` }); continue; }
    if (p.length > 180) add('longpath', { path: p });
    if (/^(bun\.lockb?|\.yarnrc\.yml)$/.test(p)) ownShell = true;
    const lang = OTHER.get(p.slice(p.lastIndexOf('.') + 1));
    if (lang && !/(^|\/)(vendor|third_party|node_modules|testdata)\//.test(p)) other.set(lang, (other.get(lang) || 0) + 1);
    if (e.text == null) continue;
    if (p.startsWith('.github/workflows/')) { workflows++; if (/windows/i.test(e.text)) winCI = true; continue; }
    if (p.endsWith('.npmrc')) { if (/script-shell|shell-emulator\s?=\s?true/.test(e.text)) ownShell = true; continue; }
    if (p.endsWith('package.json')) { scanPackage(p, e.text, (rule, w) => (rule === 'oslock' ? add(rule, w) : later(npm, [rule, w])), perFile); continue; }
    if (/^(pyproject\.toml|setup\.py)$/.test(p) && /maturin|setuptools.rust|RustExtension/.test(e.text)) pyBuildsRust = true;
    if (!isCode(p)) continue;
    read++;
    if (p.endsWith('.rs')) { const r = readRust(p, e.text, perFile); r.gated.forEach((g) => gated.add(g)); r.uses.forEach((u) => later(rust, u)); continue; }
    if (p.endsWith('.py')) for (const n of pyImportNames(dropTripleQuoted(e.text))) if (pyImports.size < 200_000) pyImports.add(n);
    scanFile(p, e.text, (rule, w) => (rule === 'pyimport' ? later(py, w) : add(rule, w)), perFile);
  }
  for (const w of py) add(pyImported(w.path, pyImports) ? 'pyimport' : 'pymaybe', w);
  // A Rust helper inside a Node or Python project breaks one part, not the project. In a Tauri app it is the app.
  const rustIsMain = pyBuildsRust || lower.has('cargo.toml') || !['package.json', 'pyproject.toml', 'setup.py'].some((f) => lower.has(f));
  for (const w of rust) if (!w.path.split('/').some((x) => gated.has(x.replace(/\.rs$/, '')))) add('rustunix', w, rustIsMain || /(^|\/)src-tauri\//.test(w.path) ? 'stop' : 'bug');
  // Bun and Yarn 2+ bring their own shell; a custom script-shell opts out of cmd.exe.
  if (!ownShell) for (const [rule, w] of npm) add(rule, w);
  if (workflows && !winCI) add('noci', { path: '.github/workflows' });

  const order = Object.keys(RULES);
  const findings = [...found.values()].sort((a, b) => order.indexOf(a.rule) - order.indexOf(b.rule));
  const has = (level) => findings.some((f) => f.level === level);
  const [topLang, topCount] = [...other].sort((a, b) => b[1] - a[1])[0] || [null, 0];
  // If most of the code is in a language we can't read, the only thing we can be sure of is a failed clone.
  const blind = read === 0 || topCount > read;
  const verdict = found.has('badnamestop') ? 'no' : blind ? 'unknown' : has('stop') ? 'no' : has('bug') ? 'mostly' : 'clear';
  return { verdict, files, read, unread: blind ? topLang : null, windowsCI: winCI, findings };
}

const SLUG = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/;
export function parseRepo(input) {
  const s = String(input || '').trim().replace(/^(https?:\/\/)?(www\.)?github\.com\//i, '').replace(/[?#].*$/, '').split('/').slice(0, 2).join('/').replace(/\.git$/, '');
  return SLUG.test(s) && !/\/\.{1,2}$/.test(s) ? s : null;
}

export async function scanRepo(slug, { signal, maxBytes = 400e6, deadline } = {}) {
  const r = await fetch(`https://codeload.github.com/${slug}/tar.gz/HEAD`, { signal });
  if (r.status === 404) throw Object.assign(new Error('not found'), { code: 'NOT_FOUND' });
  if (!r.ok) throw Object.assign(new Error('GitHub ' + r.status), { code: 'GITHUB' });
  const tar = r.body.pipeThrough(new DecompressionStream('gzip'));
  const strip = async function* () {
    for await (const e of untar(tar, { maxBytes, wantBody: (p, s) => wants(p.slice(p.indexOf('/') + 1), s) })) { e.path = e.path.slice(e.path.indexOf('/') + 1).replace(/\/$/, ''); yield e; }
  };
  return { repo: slug, ...(await scanEntries(strip(), { deadline })) };
}

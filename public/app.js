const $ = (id) => document.getElementById(id);
const root = document.documentElement, out = $('out'), input = $('repo'), btn = document.querySelector('#ask button');
// Everything from a repo goes in as text, never as HTML.
// In the copied report it goes inside code spans, so file names can't add links, images or @mentions.
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids.filter((k) => k != null)); return n; };
const clean = (s) => s.trim().replace(/^(https?:\/\/)?(www\.)?github\.com\//i, '').replace(/[?#].*$/, '').replace(/^\/+/, '').split('/').slice(0, 2).join('/').replace(/\.git$/, '');
const fileUrl = (repo, w) => `https://github.com/${repo}/blob/HEAD/${w.path.split('/').map((x) => encodeURIComponent(x).replace(/[()]/g, escape)).join('/')}${w.line ? '#L' + w.line : ''}`;
const num = (n, one, many = one + 's') => `${n.toLocaleString('en')} ${n === 1 ? one : many}`;

const GROUPS = [['stop', 'Stops it working'], ['bug', 'Breaks for people using it'], ['dev', 'Breaks for people working on the code'], ['note', 'Worth knowing']];
function words(r) {
  const name = r.repo.split('/')[1], c = (l) => r.findings.filter((f) => f.level === l).length;
  if (r.verdict === 'no') return [':(', `${name} doesn’t run on Windows as it is.`];
  if (r.verdict === 'mostly') return ['Mostly', `${name} should start, but ${num(c('bug'), 'thing')} in it will break.`];
  if (r.verdict === 'unknown') return ['Can’t tell', `${name} is mostly ${r.unread || 'a language'}${r.unread ? ', which this doesn’t read yet.' : ' this doesn’t read yet.'}`];
  return ['Probably', `Nothing here should stop ${name} running on Windows.`];
}

function markdown(r) {
  const L = [`## Windows check: ${r.repo}`, '', words(r)[1], ''];
  for (const [lv, title] of GROUPS) {
    const fs = r.findings.filter((f) => f.level === lv); if (!fs.length) continue;
    L.push(`### ${title}`, '');
    for (const f of fs) {
      L.push(`**${f.title}** (${f.count}). ${f.why} ${f.fix}`, '');
      for (const w of f.where) L.push(`- [\`${w.path.replaceAll('`', "'")}${w.line ? ':' + w.line : ''}\`](${fileUrl(r.repo, w)})`);
      L.push('');
    }
  }
  L.push(`Found by reading the code, not running it: ${location.origin}/${r.repo}`);
  return L.join('\n');
}

function show(r) {
  const [big, said] = words(r);
  root.dataset.verdict = r.verdict;
  document.querySelector('meta[name=theme-color]').content = r.verdict === 'no' ? '#0063b1' : '#ffffff';
  document.title = `${r.repo}: does it run on Windows?`;
  const copy = el('button', { type: 'button', className: 'quiet', textContent: 'Copy report' });
  copy.onclick = async () => {
    try { await navigator.clipboard.writeText(markdown(r)); copy.textContent = 'Copied'; } catch { copy.textContent = 'Couldn’t copy'; }
    setTimeout(() => (copy.textContent = 'Copy report'), 1600);
  };
  out.replaceChildren(...[
    el('p', { className: 'answer' + (big.length > 8 ? ' long' : ''), textContent: big, ariaHidden: big === ':(' ? 'true' : null }),
    el('h2', { className: 'said', textContent: said }),
    el('p', { className: 'meta', textContent: `Read ${num(r.read, 'source file')} of ${num(r.files, 'file')} in the repo.` }),
    r.findings.length ? el('div', { className: 'acts' }, copy) : null,
    ...GROUPS.map(([lv, title]) => {
      const fs = r.findings.filter((f) => f.level === lv);
      return fs.length ? el('section', { className: 'group' }, el('h2', { textContent: title }), ...fs.map((f) => el('article', { className: 'item' },
        el('div', {}, el('h3', { textContent: f.title }), el('p', { textContent: f.why }), el('p', { textContent: f.fix })),
        el('ul', {}, ...f.where.slice(0, 5).map((w) => el('li', {},
          f.rule === 'noci' ? el('a', { href: `https://github.com/${r.repo}/tree/HEAD/.github/workflows`, textContent: w.path }) : el('a', { href: fileUrl(r.repo, w), textContent: w.path + (w.line ? ':' + w.line : '') }),
          w.code ? el('code', { textContent: w.code }) : null)),
        f.count > 5 ? el('li', { className: 'more', textContent: `and ${num(f.count - 5, 'more place', 'more places')}` }) : null))))
        : null;
    })].filter(Boolean));
}

let run = 0;
async function check(repo, push) {
  const me = ++run;
  root.dataset.asked = ''; delete root.dataset.verdict;
  input.value = repo; btn.disabled = true;
  if (push) history.pushState(null, '', '/' + repo);
  out.replaceChildren(el('p', { className: 'answer long', textContent: 'Reading' }), el('p', { className: 'said', textContent: `Going through every file in ${repo}.` }));
  try {
    const res = await fetch('/api/scan?repo=' + encodeURIComponent(repo));
    const data = await res.json().catch(() => ({ error: 'The check didn’t finish. Try again.' }));
    if (me !== run) return;
    if (data.error) out.replaceChildren(el('p', { className: 'answer long', textContent: 'No answer' }), el('p', { className: 'said', textContent: data.error }));
    else show(data);
  } catch { if (me === run) out.replaceChildren(el('p', { className: 'answer long', textContent: 'No answer' }), el('p', { className: 'said', textContent: 'You seem to be offline. Check your connection and try again.' })); }
  if (me === run) btn.disabled = false;
}

$('ask').addEventListener('submit', (e) => { e.preventDefault(); const r = clean(input.value); if (r) check(r, true); });
function route() {
  const r = clean(decodeURIComponent(location.pathname)) || clean(new URLSearchParams(location.search).get('repo') || '');
  if (r.includes('/')) return check(r, false);
  run++; delete root.dataset.asked; delete root.dataset.verdict; btn.disabled = false; input.value = ''; out.replaceChildren(); input.focus({ preventScroll: true });
}
addEventListener('popstate', route);
route();

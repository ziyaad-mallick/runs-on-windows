// Minimal streaming tar reader. Yields {path, type, link, size, text()} for each entry.
// Handles what `git archive` writes: ustar prefixes and pax headers for long names.
const dec = new TextDecoder();
const str = (b, o, n) => { const s = b.subarray(o, o + n); const z = s.indexOf(0); return dec.decode(z < 0 ? s : s.subarray(0, z)); };

export async function* untar(stream, { wantBody = () => true, maxBytes = 400e6 } = {}) {
  const reader = stream.getReader();
  let chunks = [], have = 0, total = 0, done = false;
  const fill = async (n) => {
    while (have < n && !done) {
      const r = await reader.read();
      if (r.done) { done = true; break; }
      chunks.push(r.value); have += r.value.length; total += r.value.length;
      if (total > maxBytes) { await reader.cancel().catch(() => {}); throw Object.assign(new Error('too big'), { code: 'TOO_BIG' }); }
    }
    return have >= n;
  };
  const take = (n, keep = true) => {
    const out = keep ? new Uint8Array(n) : null; let at = 0;
    while (at < n) {
      const c = chunks[0], k = Math.min(c.length, n - at);
      if (keep) out.set(c.subarray(0, k), at);
      at += k;
      if (k === c.length) chunks.shift(); else chunks[0] = c.subarray(k);
    }
    have -= n; return out;
  };
  const skip = async (n) => { while (n > 0) { if (!have && !(await fill(1))) return; const k = Math.min(n, have); take(k, false); n -= k; } };

  let pax = {};
  while (await fill(512)) {
    const h = take(512);
    if (h[0] === 0) continue;
    const size = parseInt(str(h, 124, 12).trim() || '0', 8) || 0;
    const type = String.fromCharCode(h[156] || 48);
    const prefix = str(h, 345, 155);
    let path = (prefix ? prefix + '/' : '') + str(h, 0, 100), link = str(h, 157, 100);
    const pad = (512 - (size % 512)) % 512;
    if (type === 'x' || type === 'g') {
      if (size > 64e3) throw Object.assign(new Error('odd header'), { code: 'TOO_BIG' });
      if (!(await fill(size))) return;
      const body = dec.decode(take(size)); await skip(pad);
      if (type === 'x') for (const m of body.matchAll(/(?:^|\n)\d+ (path|linkpath)=([^\n]*)/g)) pax[m[1]] = m[2];
      continue;
    }
    if (pax.path) path = pax.path;
    if (pax.linkpath) link = pax.linkpath;
    pax = {};
    const entry = { path, type, link, size, text: null };
    if (type === '0' && wantBody(path, size)) {
      if (!(await fill(size))) return;
      entry.text = dec.decode(take(size)); await skip(pad);
    } else await skip(size + pad);
    yield entry;
  }
}

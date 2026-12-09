// Best-effort limiter. State is per server instance, so it caps a single noisy client
// rather than guaranteeing a global ceiling. Cached answers never reach it (the CDN serves them).
export function makeLimiter({ perWindow = 10, windowMs = 60_000, maxKeys = 5000, maxActive = 8, now = Date.now } = {}) {
  const hits = new Map();
  let active = 0;
  return {
    // Returns null when allowed (and counts it), or the seconds to wait.
    take(key) {
      const t = now();
      if (hits.size > maxKeys) for (const [k, v] of hits) if (t - v.start >= windowMs) hits.delete(k);
      if (hits.size > maxKeys) return Math.ceil(windowMs / 1000); // table full of live clients: shed load
      let h = hits.get(key);
      if (!h || t - h.start >= windowMs) hits.set(key, (h = { start: t, n: 0 }));
      if (h.n >= perWindow) return Math.max(1, Math.ceil((h.start + windowMs - t) / 1000));
      h.n++;
      return null;
    },
    enter() { if (active >= maxActive) return false; active++; return true; },
    leave() { if (active > 0) active--; },
  };
}

// Vercel sets x-real-ip / x-forwarded-for itself; the last hop is the one it appended.
export function clientKey(request) {
  const real = request.headers.get('x-real-ip');
  if (real) return real.slice(0, 64);
  const xff = request.headers.get('x-forwarded-for');
  return xff ? xff.split(',').pop().trim().slice(0, 64) : 'unknown';
}

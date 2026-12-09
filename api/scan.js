import { scanRepo, parseRepo } from '../lib/scan.js';
import { makeLimiter, clientKey } from '../lib/limit.js';

const limiter = makeLimiter();

const ERR = {
  NOT_FOUND: [404, 'GitHub has no public repo with that name.'],
  TOO_BIG: [413, 'That repo is too big to read here.'],
  TIMEOUT: [504, 'Reading that repo took too long.'],
  GITHUB: [502, 'GitHub didn’t answer. Try again in a minute.'],
};

export async function GET(request) {
  const q = new URL(request.url).searchParams;
  const slug = parseRepo(q.get('repo'));
  // Extra parameters would only be there to dodge the cache.
  if (!slug || [...q].length !== 1) return Response.json({ error: 'Enter a GitHub repo, like owner/name.' }, { status: 400 });
  const wait = limiter.take(clientKey(request));
  if (wait !== null) return Response.json({ error: 'Too many scans from your connection. Try again in a minute.' }, { status: 429, headers: { 'retry-after': String(wait), 'cache-control': 'no-store' } });
  if (!limiter.enter()) return Response.json({ error: 'Busy right now. Try again in a minute.' }, { status: 503, headers: { 'retry-after': '30', 'cache-control': 'no-store' } });
  try {
    const result = await scanRepo(slug, { signal: AbortSignal.timeout(50_000), deadline: Date.now() + 45_000 });
    return Response.json(result, { headers: { 'cache-control': 'public, max-age=300, s-maxage=21600, stale-while-revalidate=86400' } });
  } catch (e) {
    const code = e.name === 'TimeoutError' || e.name === 'AbortError' ? 'TIMEOUT' : e.code;
    const [status, error] = ERR[code] || [500, 'Something went wrong reading that repo.'];
    if (status === 500) console.error(slug, e);
    return Response.json({ error }, { status, headers: { 'cache-control': 'public, s-maxage=60' } });
  } finally {
    limiter.leave();
  }
}

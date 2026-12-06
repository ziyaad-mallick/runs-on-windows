import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeLimiter, clientKey } from '../lib/limit.js';

test('one client is cut off after its quota, others are not, and the window resets', () => {
  let t = 0;
  const l = makeLimiter({ perWindow: 3, windowMs: 60_000, now: () => t });
  for (let i = 0; i < 3; i++) assert.equal(l.take('a'), null);
  assert.equal(l.take('a'), 60);
  assert.equal(l.take('b'), null);
  t = 30_000; assert.equal(l.take('a'), 30);
  t = 60_000; assert.equal(l.take('a'), null);
});
test('the key table stays bounded when every client is new', () => {
  let t = 0;
  const l = makeLimiter({ maxKeys: 10, windowMs: 1000, now: () => t });
  for (let i = 0; i < 11; i++) assert.equal(l.take('k' + i), null);
  assert.ok(l.take('fresh') > 0); // full of live clients: shed
  t = 5000; assert.equal(l.take('fresh'), null); // expired entries are swept
});
test('concurrent scans are capped and slots are released', () => {
  const l = makeLimiter({ maxActive: 2 });
  assert.ok(l.enter()); assert.ok(l.enter()); assert.equal(l.enter(), false);
  l.leave(); assert.ok(l.enter());
  l.leave(); l.leave(); l.leave(); // extra leaves never go negative
  assert.ok(l.enter()); assert.ok(l.enter()); assert.equal(l.enter(), false);
});
test('client key prefers x-real-ip, else the last forwarded hop', () => {
  const r = (h) => ({ headers: new Headers(h) });
  assert.equal(clientKey(r({ 'x-real-ip': '1.2.3.4', 'x-forwarded-for': '9.9.9.9' })), '1.2.3.4');
  assert.equal(clientKey(r({ 'x-forwarded-for': 'spoofed, 5.6.7.8' })), '5.6.7.8');
  assert.equal(clientKey(r({})), 'unknown');
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRateLimiter } from '../src/ratelimit.js';

test('allows up to the limit per window, then resets', () => {
  let t = 0;
  const allow = createRateLimiter({ limit: 2, windowMs: 1000, now: () => t });
  assert.equal(allow('a').allowed, true);
  assert.equal(allow('a').allowed, true);
  const third = allow('a');
  assert.equal(third.allowed, false);
  assert.equal(third.retryAfterSec, 1);
  assert.equal(allow('b').allowed, true, 'clients are counted separately');
  t = 1000;
  assert.equal(allow('a').allowed, true);
});

test('the table is bounded', () => {
  const allow = createRateLimiter({ limit: 1 });
  for (let i = 0; i < 10_002; i++) allow(`c${i}`);
  assert.equal(allow('c0').allowed, true, 'old windows were dropped');
});

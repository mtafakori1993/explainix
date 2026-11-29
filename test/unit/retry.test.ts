import { strict as assert } from 'node:assert';
import { describe, it } from 'mocha';
import {
  isRetryableStatus,
  parseRetryAfterMs,
  computeDelayMs,
  shouldRetry,
} from '../../src/utils/retry';

describe('retry helpers', () => {
  it('classifies retryable statuses', () => {
    assert.equal(isRetryableStatus(429), true);
    assert.equal(isRetryableStatus(500), true);
    assert.equal(isRetryableStatus(503), true);
    assert.equal(isRetryableStatus(408), true);
    assert.equal(isRetryableStatus(401), false);
    assert.equal(isRetryableStatus(403), false);
    assert.equal(isRetryableStatus(404), false);
  });

  it('parses Retry-After as seconds or HTTP date', () => {
    assert.equal(parseRetryAfterMs('2'), 2000);
    assert.equal(parseRetryAfterMs('0'), 0);
    assert.equal(parseRetryAfterMs(null), undefined);
    const soon = new Date(Date.now() + 5_000).toUTCString();
    const parsed = parseRetryAfterMs(soon);
    assert.ok(parsed !== undefined && parsed > 0 && parsed <= 5_000);
  });

  it('honors Retry-After over exponential backoff and caps the delay', () => {
    assert.equal(computeDelayMs(1, 30_000, 500), 30_000);
    assert.equal(computeDelayMs(1, 300_000, 500), 120_000); // hard cap
    const d = computeDelayMs(3, undefined, 500);
    assert.ok(d >= 1600 && d <= 2400, `backoff with jitter, got ${d}`);
    assert.equal(computeDelayMs(10, undefined, 500), 30_000); // max cap
  });

  it('stops retrying after maxRetries or non-retryable status', () => {
    assert.equal(shouldRetry(1, 2, 429), true);
    assert.equal(shouldRetry(2, 2, 500), true);
    assert.equal(shouldRetry(3, 2, 500), false);
    assert.equal(shouldRetry(1, 2, 401), false);
  });
});

import { strict as assert } from 'node:assert';
import { describe, it } from 'mocha';
import { pickNextReviewJob } from '../../src/queue/format';
import type { QueueJob } from '../../src/queue/types';

function job(overrides: Partial<QueueJob> & { id: string }): QueueJob {
  return {
    kind: 'selection',
    title: overrides.id,
    description: '',
    status: 'completed',
    submittedAt: 1,
    spec: { kind: 'selection' },
    reviewed: false,
    result: { rawText: 'r', commentText: 'c', meta: {} },
    ...overrides,
  } as QueueJob;
}

describe('pickNextReviewJob', () => {
  const a = job({ id: 'a' });
  const b = job({ id: 'b' });

  it('picks the newest unreviewed completed job', () => {
    assert.equal(pickNextReviewJob([a, b], {}), b);
  });

  it('prefers an explicit pending request over the newest result', () => {
    assert.equal(pickNextReviewJob([a, b], { pendingJobId: 'a' }), a);
  });

  it('never re-presents a dismissed result (cancel → auto-reopen loop regression)', () => {
    assert.equal(pickNextReviewJob([a, b], { presented: new Set(['b']) }), a);
    assert.equal(pickNextReviewJob([a], { presented: new Set(['a']) }), undefined);
  });

  it('an explicitly requested job wins even when already presented', () => {
    assert.equal(pickNextReviewJob([a], { pendingJobId: 'a', presented: new Set(['a']) }), a);
  });

  it('ignores pending ids that are not completed results', () => {
    const queued = job({ id: 'q', status: 'queued', result: undefined });
    assert.equal(pickNextReviewJob([queued, a], { pendingJobId: 'q' }), a);
  });

  it('skips reviewed jobs and jobs without results', () => {
    const reviewed = job({ id: 'r', reviewed: true });
    const noResult = job({ id: 'n', result: undefined });
    assert.equal(pickNextReviewJob([reviewed, noResult], {}), undefined);
  });
});

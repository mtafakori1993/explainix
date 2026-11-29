import { strict as assert } from 'node:assert';
import { describe, it } from 'mocha';
import { ProcessQueue, jobSignature, restoreQueue } from '../../src/queue/ProcessQueue';
import { estimateProgress, estimateRemainingMs, formatDurationMs, statusLabel } from '../../src/queue/format';
import type { JobSpec, QueueEvent } from '../../src/queue/types';

/** Deterministic clock + id factory so queue behavior is reproducible. */
function testDurations() {
  let clock = 1000;
  let ids = 0;
  return {
    now: () => clock,
    tick: (ms: number) => {
      clock += ms;
    },
    idFactory: () => `job-${++ids}`,
  };
}

const selSpec = (uri = 'file:///a.ts', startLine = 0): JobSpec => ({
  kind: 'selection',
  documentUri: uri,
  range: { startLine, startChar: 0, endLine: startLine + 5, endChar: 10 },
});

function collect(events: QueueEvent[]) {
  return (event: QueueEvent) => events.push(event);
}

describe('ProcessQueue', () => {
  it('starts the first job automatically and keeps later ones queued', () => {
    const d = testDurations();
    const q = new ProcessQueue(d);
    const events: QueueEvent[] = [];
    q.subscribe(collect(events));

    const a = q.enqueue(selSpec('file:///a.ts'), 'A', 'a');
    const b = q.enqueue(selSpec('file:///b.ts'), 'B', 'b');
    assert.equal(a.duplicate, false);
    assert.equal(b.duplicate, false);
    assert.equal(a.job.status, 'processing');
    assert.equal(b.job.status, 'queued');

    const snap = q.snapshot();
    assert.equal(snap.active, 1);
    assert.equal(snap.pending, 1);
    assert.equal(snap.jobs.find((j) => j.id === b.job.id)?.position, 1);
    assert.ok(events.some((e) => e.type === 'started' && e.job.id === a.job.id));
  });

  it('auto-starts the next queued job when the current one completes', () => {
    const d = testDurations();
    const q = new ProcessQueue(d);
    const a = q.enqueue(selSpec('file:///a.ts'), 'A', '').job;
    const b = q.enqueue(selSpec('file:///b.ts'), 'B', '').job;
    d.tick(5000);
    const done = q.complete(a.id, { rawText: 'x', commentText: 'x', meta: {} });
    assert.equal(done?.status, 'completed');
    assert.equal(done?.progress, 100);
    assert.equal(q.snapshot().jobs.find((j) => j.id === b.id)?.status, 'processing');
    // Rolling duration captured for queued ETA estimates.
    assert.equal(q.averageDurationMs(), 5000);
  });

  it('completing a job that is not processing is a no-op', () => {
    const d = testDurations();
    const q = new ProcessQueue(d);
    const a = q.enqueue(selSpec(), 'A', '').job;
    const b = q.enqueue(selSpec('file:///b.ts'), 'B', '').job;
    assert.equal(q.complete(b.id, { rawText: 'x', commentText: 'x', meta: {} }), undefined);
    assert.equal(q.snapshot().jobs.find((j) => j.id === b.id)?.status, 'queued');
    assert.equal(a.status, 'processing');
  });

  it('creates independent processes for identical active submissions', () => {
    const d = testDurations();
    const q = new ProcessQueue(d);
    const first = q.enqueue(selSpec('file:///same.ts', 3), 'A', '');
    const dupe = q.enqueue(selSpec('file:///same.ts', 3), 'A again', '');
    assert.equal(first.duplicate, false);
    assert.equal(dupe.duplicate, false);
    assert.notEqual(dupe.job.id, first.job.id);
    // A different selection in the same file is a distinct request.
    const other = q.enqueue(selSpec('file:///same.ts', 40), 'B', '');
    assert.equal(other.duplicate, false);
    // After completion, resubmission is allowed (regenerate-style).
    q.complete(first.job.id, { rawText: 'x', commentText: 'x', meta: {} });
    const again = q.enqueue(selSpec('file:///same.ts', 3), 'A', '');
    assert.equal(again.duplicate, false);
  });

  it('cancels queued jobs instantly and asks the executor to cancel processing ones', () => {
    const d = testDurations();
    const q = new ProcessQueue(d);
    const events: QueueEvent[] = [];
    q.subscribe(collect(events));
    const a = q.enqueue(selSpec(), 'A', '').job;
    const b = q.enqueue(selSpec('file:///b.ts'), 'B', '').job;

    assert.equal(q.cancel(b.id), true);
    assert.equal(q.snapshot().jobs.find((j) => j.id === b.id)?.status, 'cancelled');

    assert.equal(q.cancel(a.id), true);
    assert.ok(events.some((e) => e.type === 'cancelRequested' && e.job.id === a.id));
    // Still processing until the executor confirms.
    assert.equal(a.status, 'processing');
    d.tick(1000);
    q.finalizeCancel(a.id);
    assert.equal(q.snapshot().jobs.find((j) => j.id === a.id)?.status, 'cancelled');
  });

  it('retry re-queues failed jobs at the end and can restart them', () => {
    const d = testDurations();
    const q = new ProcessQueue(d);
    const a = q.enqueue(selSpec(), 'A', '').job;
    const b = q.enqueue(selSpec('file:///b.ts'), 'B', '').job;
    q.fail(a.id, 'boom');
    const snap = q.snapshot();
    assert.equal(snap.jobs.find((j) => j.id === a.id)?.status, 'failed');
    assert.equal(snap.jobs.find((j) => j.id === b.id)?.status, 'processing');
    d.tick(10);
    // While B is processing, the retried A waits at the queue head.
    const retried = q.retry(a.id);
    assert.equal(retried?.status, 'queued');
    assert.equal(q.snapshot().jobs.find((j) => j.id === b.id)?.status, 'processing');
    // When B finishes, A auto-starts.
    d.tick(5000);
    q.complete(b.id, { rawText: 'x', commentText: 'x', meta: {} });
    assert.equal(q.snapshot().jobs.find((j) => j.id === a.id)?.status, 'processing');
  });

  it('move reorders queued jobs within the queued block only', () => {
    const d = testDurations();
    const q = new ProcessQueue(d);
    const a = q.enqueue(selSpec(), 'A', '').job;
    const b = q.enqueue(selSpec('file:///b.ts'), 'B', '').job;
    const c = q.enqueue(selSpec('file:///c.ts'), 'C', '').job;
    // Queued order is [B, C]; moving C up one puts it first.
    assert.equal(q.move(c.id, -1), true);
    const order = () => q.snapshot().jobs.filter((j) => j.status === 'queued').map((j) => j.id);
    assert.deepEqual(order(), [c.id, b.id]);
    // Processing jobs can never be reordered.
    assert.equal(q.move(a.id, 1), false);
    // Out-of-range deltas clamp instead of throwing.
    assert.equal(q.move(b.id, -99), true); // clamps to the front → [B, C]
    assert.deepEqual(order(), [b.id, c.id]);
    assert.equal(q.move(c.id, 99), false); // already last → no change
    assert.deepEqual(order(), [b.id, c.id]);
  });

  it('cancelAll cancels queued jobs and requests cancellation of the active one', () => {
    const d = testDurations();
    const q = new ProcessQueue(d);
    const events: QueueEvent[] = [];
    q.subscribe(collect(events));
    const a = q.enqueue(selSpec(), 'A', '').job;
    q.enqueue(selSpec('file:///b.ts'), 'B', '');
    q.enqueue(selSpec('file:///c.ts'), 'C', '');
    const count = q.cancelAll();
    assert.equal(count, 3);
    const snap = q.snapshot();
    assert.equal(snap.pending, 0);
    assert.equal(snap.jobs.filter((j) => j.status === 'cancelled').length, 2);
    assert.ok(events.some((e) => e.type === 'cancelRequested' && e.job.id === a.id));
    // The active job stays processing until the executor confirms cancellation.
    assert.equal(snap.active, 1);
    d.tick(1000);
    q.finalizeCancel(a.id);
    assert.equal(q.snapshot().active, 0);
    assert.equal(q.snapshot().jobs.filter((j) => j.status === 'cancelled').length, 3);
  });

  it('keeps terminal history until each process is explicitly removed', () => {
    const d = testDurations();
    const q = new ProcessQueue(d);
    const a = q.enqueue(selSpec(), 'A', '').job;
    const b = q.enqueue(selSpec('file:///b.ts'), 'B', '').job;
    const c = q.enqueue(selSpec('file:///c.ts'), 'C', '').job;
    q.fail(a.id, 'boom');   // failed terminal; B auto-starts
    q.cancel(c.id);         // queued → cancelled
    assert.equal(q.clearCompleted(), 0);
    const snap = q.snapshot();
    assert.equal(snap.jobs.length, 3);
    assert.equal(snap.jobs.find((j) => j.id === b.id)?.status, 'processing');
    assert.equal(q.remove(a.id), true);
    assert.equal(q.remove(c.id), true);
    assert.equal(q.snapshot().jobs.length, 1);
  });

  it('setProgress clamps values and only updates processing jobs', () => {
    const d = testDurations();
    const q = new ProcessQueue(d);
    const a = q.enqueue(selSpec(), 'A', '').job;
    const b = q.enqueue(selSpec('file:///b.ts'), 'B', '').job;
    q.setProgress(a.id, 250, -5);
    const ja = q.snapshot().jobs.find((j) => j.id === a.id)!;
    assert.equal(ja.progress, 100);
    assert.equal(ja.etaMs, 0);
    q.setProgress(b.id, 50, 1000);
    assert.equal(q.snapshot().jobs.find((j) => j.id === b.id)?.progress, undefined);
  });

  it('serializes and restores: queued jobs resume, interrupted processing fails', () => {
    const d = testDurations();
    const q = new ProcessQueue(d);
    const a = q.enqueue(selSpec(), 'A', 'desc-a').job;
    q.enqueue(selSpec('file:///b.ts'), 'B', 'desc-b');
    q.complete(a.id, { rawText: 'raw', commentText: 'comment', meta: { title: 'A' } });

    const restored = restoreQueue(JSON.parse(JSON.stringify(q.serialize())));
    const jobs = restored.queue.snapshot().jobs;
    const ja = jobs.find((j) => j.title === 'A')!;
    const jb = jobs.find((j) => j.title === 'B')!;
    assert.equal(ja.status, 'completed');
    assert.equal(ja.result?.commentText, 'comment');
    // The B job was mid-flight in the serialized state → restored as failed.
    assert.equal(jb.status, 'failed');
    assert.ok(jb.error && jb.error.length > 0);
    assert.equal(restored.adjusted, 1);
  });

  it('restore tolerates corrupted payloads', () => {
    for (const bad of [undefined, null, 42, 'nope', [1], [{ kind: 'weird' }]]) {
      const restored = restoreQueue(bad);
      assert.ok(restored.queue);
    }
  });

  it('retains large process history without automatic trimming', () => {
    const d = testDurations();
    const q = new ProcessQueue({ ...d, maxHistory: 2 });
    const ids: string[] = [];
    for (let i = 0; i < 4; i++) {
      const { job } = q.enqueue(selSpec(`file:///f${i}.ts`), `F${i}`, '');
      ids.push(job.id);
      q.complete(job.id, { rawText: 'x', commentText: 'x', meta: {} });
    }
    const terminal = q.snapshot().jobs;
    assert.equal(terminal.length, 4);
    assert.ok(terminal.some((j) => j.id === ids[0]));
    assert.ok(terminal.some((j) => j.id === ids[3]));
  });

  it('persists and restores organization metadata', () => {
    const d = testDurations();
    const q = new ProcessQueue(d);
    const job = q.enqueue(selSpec(), 'Original', 'preview').job;
    q.rename(job.id, 'Renamed');
    q.togglePinned(job.id);
    q.toggleFavorite(job.id);
    const restored = restoreQueue(JSON.parse(JSON.stringify(q.serialize()))).queue.snapshot().jobs[0]!;
    assert.equal(restored.title, 'Renamed');
    assert.equal(restored.pinned, true);
    assert.equal(restored.favorite, true);
  });

  it('signatures distinguish kinds and documents', () => {
    assert.notEqual(jobSignature(selSpec('file:///a.ts')), jobSignature(selSpec('file:///b.ts')));
    assert.notEqual(
      jobSignature({ kind: 'file', documentUri: 'file:///a.ts' }),
      jobSignature(selSpec('file:///a.ts')),
    );
    assert.equal(jobSignature({ kind: 'project' }), jobSignature({ kind: 'project' }));
  });
});

describe('queue formatting helpers', () => {
  it('estimateProgress caps the streaming estimate', () => {
    assert.equal(estimateProgress(0, 3072), undefined);
    const p = estimateProgress(3000, 1000)!; // expected 3000 chars → 100 → capped
    assert.ok(p > 90 && p <= 92, `progress capped: ${p}`);
    assert.ok(estimateProgress(900, 1000)! < 92);
  });

  it('estimateRemainingMs stays undefined for meaningless estimates', () => {
    assert.equal(estimateRemainingMs(0, 1000, 5000), undefined);
    assert.equal(estimateRemainingMs(10, 1000, 100), undefined); // too little history
    assert.equal(estimateRemainingMs(10, 1000, 5000), undefined); // >10 min ETA
    assert.ok(estimateRemainingMs(900, 1000, 3000)! > 0);
  });

  it('formats durations and times in both languages', () => {
    assert.equal(formatDurationMs(65_000, 'en'), '1m 5s');
    assert.equal(formatDurationMs(65_000, 'fa'), '۱ دقیقه و ۵ ثانیه');
    assert.equal(formatDurationMs(2000, 'en'), '2s');
    assert.match(formatDurationMs(2000, 'fa'), /ثانیه/);
    assert.equal(statusLabel('queued', 'fa'), 'در صف');
    assert.equal(statusLabel('processing', 'en'), 'Processing');
    assert.equal(statusLabel('failed', 'fa'), 'ناموفق');
  });
});

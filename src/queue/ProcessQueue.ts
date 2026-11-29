/**
 * Process Queue — the real execution queue behind Explainix requests.
 *
 * Responsibilities:
 *  - accept submissions at any time (never blocks on a running request),
 *  - prevent duplicates while a request is queued or processing,
 *  - execute exactly one job at a time (the explain pipeline mutates
 *    documents and shares the preview panel — concurrency is unsafe),
 *  - auto-start the next queued job when the current one finishes,
 *  - cancel / retry / remove / reorder / cancel-all / clear operations,
 *  - serialize to and restore from JSON so the queue survives webview
 *    reloads and full window reloads.
 *
 * Pure module: no vscode import; time and ids are injectable for tests.
 */
import type {
  JobSpec,
  PersistedJob,
  ProcessQueueOptions,
  QueueEvent,
  QueueJob,
  QueueSnapshot,
} from './types';

const TERMINAL_STATUSES: ReadonlySet<string> = new Set(['completed', 'failed', 'cancelled']);

/** Stable signature used for duplicate detection of active jobs. */
export function jobSignature(spec: JobSpec): string {
  const range = spec.range
    ? `${spec.range.startLine}:${spec.range.startChar}-${spec.range.endLine}:${spec.range.endChar}`
    : '-';
  return `${spec.kind}|${spec.documentUri ?? ''}|${range}`;
}

export function isTerminal(status: QueueJob['status']): boolean {
  return TERMINAL_STATUSES.has(status);
}

export class ProcessQueue {
  private jobs: QueueJob[] = [];
  private readonly listeners = new Set<(event: QueueEvent) => void>();
  private readonly now: () => number;
  private readonly idFactory: () => string;
  /** Rolling durations (ms) of recent jobs — feeds queued-job ETA. */
  private recentDurations: number[] = [];

  constructor(options: ProcessQueueOptions = {}) {
    this.now = options.now ?? (() => Date.now());
    this.idFactory = options.idFactory ?? (() => `job-${Math.random().toString(36).slice(2)}-${this.now()}`);
  }

  subscribe(listener: (event: QueueEvent) => void): { dispose(): void } {
    this.listeners.add(listener);
    return { dispose: () => this.listeners.delete(listener) };
  }

  private emit(event: QueueEvent): void {
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {
        /* a broken listener must not corrupt queue state */
      }
    }
    if (event.type !== 'changed') {
      this.emit({ type: 'changed', snapshot: this.snapshot() });
    }
  }

  snapshot(): QueueSnapshot {
    let position = 0;
    const jobs = this.jobs.map((job) => {
      if (job.status === 'queued') {
        position += 1;
        return { ...job, position };
      }
      return { ...job };
    });
    return {
      jobs,
      active: jobs.filter((j) => j.status === 'processing').length,
      pending: jobs.filter((j) => j.status === 'queued').length,
    };
  }

  /** Average duration (ms) of recently finished jobs, when known. */
  averageDurationMs(): number | undefined {
    if (this.recentDurations.length === 0) {
      return undefined;
    }
    const sum = this.recentDurations.reduce((a, b) => a + b, 0);
    return Math.round(sum / this.recentDurations.length);
  }

  /**
   * Submits a request. Returns the (new or existing) job and whether it was
   * detected as a duplicate of an active (queued/processing) request.
   */
  enqueue(spec: JobSpec, title: string, description: string, submittedAt = this.now()): { job: QueueJob; duplicate: boolean } {
    // Each submission owns an independent workspace, even when its input is
    // identical to another process. This also makes retry/regenerate safe.
    const job: QueueJob = {
      id: this.nextId(),
      kind: spec.kind,
      title,
      description,
      status: 'queued',
      submittedAt,
      spec: { ...spec },
      reviewed: false,
    };
    this.jobs.push(job);
    this.pump();
    this.emit({ type: 'changed', snapshot: this.snapshot() });
    return { job, duplicate: false };
  }

  /** Starts the next queued job when nothing is processing. */
  private pump(): void {
    if (this.jobs.some((j) => j.status === 'processing')) {
      return;
    }
    const next = this.jobs.find((j) => j.status === 'queued');
    if (!next) {
      return;
    }
    next.status = 'processing';
    next.startedAt = this.now();
    next.progress = undefined;
    next.etaMs = undefined;
    next.error = undefined;
    this.emit({ type: 'started', job: next });
  }

  /** Cancels a queued job, or requests cancellation of a processing one. */
  cancel(id: string): boolean {
    const job = this.jobs.find((j) => j.id === id);
    if (!job) {
      return false;
    }
    if (job.status === 'queued') {
      job.status = 'cancelled';
      job.finishedAt = this.now();
      this.pump();
      this.emit({ type: 'changed', snapshot: this.snapshot() });
      return true;
    }
    if (job.status === 'processing') {
      this.emit({ type: 'cancelRequested', job });
      return true;
    }
    return false;
  }

  /** Called by the executor when cancellation actually took effect. */
  finalizeCancel(id: string): boolean {
    const job = this.jobs.find((j) => j.id === id);
    if (!job || job.status !== 'processing') {
      return false;
    }
    job.status = 'cancelled';
    job.finishedAt = this.now();
    job.progress = undefined;
    job.etaMs = undefined;
    this.recordDuration(job);
    this.pump();
    this.emit({ type: 'changed', snapshot: this.snapshot() });
    return true;
  }

  /** Re-queues a failed or cancelled job (kept spec, fresh attempt). */
  retry(id: string): QueueJob | undefined {
    const job = this.jobs.find((j) => j.id === id);
    if (!job || (job.status !== 'failed' && job.status !== 'cancelled')) {
      return undefined;
    }
    job.status = 'queued';
    job.error = undefined;
    job.progress = undefined;
    job.etaMs = undefined;
    job.startedAt = undefined;
    job.finishedAt = undefined;
    job.result = undefined;
    job.reviewed = false;
    // Move to the end of the queued block for fair ordering.
    this.jobs.splice(this.jobs.indexOf(job), 1);
    const lastQueued = this.jobs.map((j) => j.status).lastIndexOf('queued');
    this.jobs.splice(lastQueued + 1, 0, job);
    this.pump();
    this.emit({ type: 'changed', snapshot: this.snapshot() });
    return job;
  }

  /** Removes a terminal job from the list. */
  remove(id: string): boolean {
    const index = this.jobs.findIndex((j) => j.id === id && isTerminal(j.status));
    if (index < 0) {
      return false;
    }
    this.jobs.splice(index, 1);
    this.emit({ type: 'changed', snapshot: this.snapshot() });
    return true;
  }

  /** Reorders a queued job by `delta` positions within the queued block. */
  move(id: string, delta: number): boolean {
    const queuedIndexes = this.jobs.map((j, i) => (j.status === 'queued' ? i : -1)).filter((i) => i >= 0);
    const index = this.jobs.findIndex((j) => j.id === id && j.status === 'queued');
    if (index < 0) {
      return false;
    }
    const from = queuedIndexes.indexOf(index);
    const to = Math.max(0, Math.min(queuedIndexes.length - 1, from + delta));
    if (from === to) {
      return false;
    }
    const target = queuedIndexes[to];
    const [job] = this.jobs.splice(index, 1);
    // Removing the job shifted later indices down by one.
    const insertAt = index < target ? target - 1 : target;
    this.jobs.splice(insertAt, 0, job);
    this.emit({ type: 'changed', snapshot: this.snapshot() });
    return true;
  }

  /** Cancels every queued job and requests cancellation of the active one. */
  cancelAll(): number {
    let count = 0;
    for (const job of this.jobs) {
      if (job.status === 'queued') {
        job.status = 'cancelled';
        job.finishedAt = this.now();
        count += 1;
      } else if (job.status === 'processing') {
        this.emit({ type: 'cancelRequested', job });
        count += 1;
      }
    }
    this.pump();
    this.emit({ type: 'changed', snapshot: this.snapshot() });
    return count;
  }

  /** Removes all terminal jobs (completed, failed, cancelled). */
  clearCompleted(): number {
    // Kept as a compatibility no-op. History is permanent until explicit
    // per-process deletion; bulk clearing would violate that contract.
    return 0;
  }

  /** Live progress update from the executor (progress/ETA where known). */
  setProgress(id: string, progress?: number, etaMs?: number): void {
    const job = this.jobs.find((j) => j.id === id && j.status === 'processing');
    if (!job) {
      return;
    }
    if (progress !== undefined) {
      job.progress = Math.max(0, Math.min(100, progress));
    }
    if (etaMs !== undefined) {
      job.etaMs = Math.max(0, Math.round(etaMs));
    }
    this.emit({ type: 'changed', snapshot: this.snapshot() });
  }

  setQueuedEta(id: string, etaMs: number): void {
    const job = this.jobs.find((candidate) => candidate.id === id && candidate.status === 'queued');
    if (!job) return;
    const next = Math.max(0, Math.round(etaMs));
    if (job.etaMs === next) return;
    job.etaMs = next;
    this.emit({ type: 'changed', snapshot: this.snapshot() });
  }

  setQueuedEtas(etas: ReadonlyMap<string, number>): void {
    let changed = false;
    for (const [id, etaMs] of etas) {
      const job = this.jobs.find((candidate) => candidate.id === id && candidate.status === 'queued');
      if (!job) continue;
      const next = Math.max(0, Math.round(etaMs));
      if (job.etaMs !== next) {
        job.etaMs = next;
        changed = true;
      }
    }
    if (changed) this.emit({ type: 'changed', snapshot: this.snapshot() });
  }

  /** Marks a processing job completed with its result. */
  complete(id: string, result: QueueJob['result']): QueueJob | undefined {
    const job = this.jobs.find((j) => j.id === id && j.status === 'processing');
    if (!job) {
      return undefined;
    }
    job.status = 'completed';
    job.result = result;
    job.progress = 100;
    job.etaMs = undefined;
    job.finishedAt = this.now();
    this.recordDuration(job);
    this.pump();
    this.emit({ type: 'completed', job });
    return job;
  }

  /** Marks a processing job failed with an actionable error message. */
  fail(id: string, error: string): QueueJob | undefined {
    const job = this.jobs.find((j) => j.id === id && j.status === 'processing');
    if (!job) {
      return undefined;
    }
    job.status = 'failed';
    job.error = error;
    job.progress = undefined;
    job.etaMs = undefined;
    job.finishedAt = this.now();
    this.recordDuration(job);
    this.pump();
    this.emit({ type: 'failed', job });
    return job;
  }

  /** Marks a completed job's result as reviewed/archived. */
  markReviewed(id: string): void {
    const job = this.jobs.find((j) => j.id === id && j.status === 'completed');
    if (job) {
      job.reviewed = true;
      this.emit({ type: 'changed', snapshot: this.snapshot() });
    }
  }

  rename(id: string, title: string): boolean {
    const job = this.jobs.find((candidate) => candidate.id === id);
    if (!job || title.trim().length === 0) return false;
    job.title = title.trim();
    this.emit({ type: 'changed', snapshot: this.snapshot() });
    return true;
  }

  togglePinned(id: string): boolean {
    const job = this.jobs.find((candidate) => candidate.id === id);
    if (!job) return false;
    job.pinned = !job.pinned;
    this.emit({ type: 'changed', snapshot: this.snapshot() });
    return job.pinned;
  }

  toggleFavorite(id: string): boolean {
    const job = this.jobs.find((candidate) => candidate.id === id);
    if (!job) return false;
    job.favorite = !job.favorite;
    this.emit({ type: 'changed', snapshot: this.snapshot() });
    return job.favorite;
  }

  duplicate(id: string): QueueJob | undefined {
    const source = this.jobs.find((candidate) => candidate.id === id);
    if (!source) return undefined;
    const copy: QueueJob = {
      ...source,
      id: this.nextId(),
      status: 'queued',
      submittedAt: this.now(),
      startedAt: undefined,
      finishedAt: undefined,
      progress: undefined,
      etaMs: undefined,
      error: undefined,
      result: undefined,
      reviewed: false,
      pinned: false,
      favorite: false,
      spec: { ...source.spec },
    };
    this.jobs.push(copy);
    this.pump();
    this.emit({ type: 'changed', snapshot: this.snapshot() });
    return copy;
  }

  private recordDuration(job: QueueJob): void {
    if (job.startedAt !== undefined) {
      this.recentDurations.push(Math.max(250, job.finishedAt! - job.startedAt));
      if (this.recentDurations.length > 5) {
        this.recentDurations.shift();
      }
    }
  }

  private nextId(): string {
    let id = this.idFactory();
    while (this.jobs.some((job) => job.id === id)) {
      id = this.idFactory();
    }
    return id;
  }

  /** JSON-ready copy of the queue for persistence. */
  serialize(): PersistedJob[] {
    return this.jobs.map((job) => ({ ...job, spec: { ...job.spec } }));
  }

  /** Seeds restored jobs without starting anything — the controller calls startNext() once wired. */
  restoreJobs(jobs: QueueJob[]): void {
    const seen = new Set<string>();
    this.jobs = jobs.filter((job) => {
      if (!job.id || seen.has(job.id)) return false;
      seen.add(job.id);
      return true;
    });
  }

  /** Public hook to begin execution after restore/wiring is complete. */
  startNext(): void {
    this.pump();
  }
}

export interface RestoreResult {
  queue: ProcessQueue;
  jobs: QueueJob[];
  /** Number of jobs that were re-labeled (e.g. interrupted processing). */
  adjusted: number;
}

/**
 * Rebuilds a queue from persisted JSON. Validation is defensive: unknown
 * entries are dropped, a job that was mid-flight when the window reloaded
 * becomes `failed` with an actionable message, timestamps are sanity-checked.
 */
export function restoreQueue(json: unknown, options: ProcessQueueOptions & { submittedAtNow?: number } = {}): RestoreResult {
  const queue = new ProcessQueue(options);
  const adjustedNow = options.submittedAtNow ?? Date.now();
  const jobs: QueueJob[] = [];
  let adjusted = 0;
  if (!Array.isArray(json)) {
    return { queue, jobs, adjusted };
  }
  for (const entry of json) {
    const job = coerceJob(entry, adjustedNow);
    if (!job) {
      adjusted += 1;
      continue;
    }
    if (job.status === 'processing') {
      // A window reload killed the in-flight request — be explicit about it.
      job.status = 'failed';
      job.error = 'interrupted by reload — use Retry to run it again';
      job.progress = undefined;
      job.etaMs = undefined;
      job.startedAt = undefined;
      adjusted += 1;
    }
    jobs.push(job);
  }
  queue.restoreJobs(jobs);
  return { queue, jobs, adjusted };
}

/** "submittedAtNow" guards against clocks jumping backwards between sessions. */
function coerceJob(entry: unknown, now: number): QueueJob | undefined {
  if (typeof entry !== 'object' || entry === null) {
    return undefined;
  }
  const raw = entry as Record<string, unknown>;
  const specRaw = (typeof raw.spec === 'object' && raw.spec !== null ? raw.spec : {}) as Record<string, unknown>;
  const kind = raw.kind;
  if (kind !== 'selection' && kind !== 'file' && kind !== 'project') {
    return undefined;
  }
  const status: QueueJob['status'] =
    raw.status === 'queued' || raw.status === 'processing' || raw.status === 'completed' || raw.status === 'failed' || raw.status === 'cancelled'
      ? raw.status
      : 'failed';
  const submittedAt = typeof raw.submittedAt === 'number' && Number.isFinite(raw.submittedAt) && raw.submittedAt > 0 ? raw.submittedAt : now;
  const rangeRaw = (typeof specRaw.range === 'object' && specRaw.range !== null ? specRaw.range : undefined) as Record<string, unknown> | undefined;
  const spec: JobSpec = {
    kind,
    documentUri: typeof specRaw.documentUri === 'string' ? specRaw.documentUri : undefined,
    anchorText: typeof specRaw.anchorText === 'string' ? specRaw.anchorText : undefined,
    range:
      rangeRaw &&
      typeof rangeRaw.startLine === 'number' &&
      typeof rangeRaw.startChar === 'number' &&
      typeof rangeRaw.endLine === 'number' &&
      typeof rangeRaw.endChar === 'number'
        ? {
            startLine: rangeRaw.startLine,
            startChar: rangeRaw.startChar,
            endLine: rangeRaw.endLine,
            endChar: rangeRaw.endChar,
          }
        : undefined,
  };
  const resultRaw = (typeof raw.result === 'object' && raw.result !== null ? raw.result : undefined) as Record<string, unknown> | undefined;
  const result =
    resultRaw && typeof resultRaw.rawText === 'string' && typeof resultRaw.commentText === 'string'
      ? {
          rawText: resultRaw.rawText,
          commentText: resultRaw.commentText,
          model: typeof resultRaw.model === 'string' ? resultRaw.model : undefined,
          usage: undefined,
          meta: (typeof resultRaw.meta === 'object' && resultRaw.meta !== null ? resultRaw.meta : {}) as Record<string, unknown>,
        }
      : undefined;
  return {
    id: typeof raw.id === 'string' && raw.id.length > 0 ? raw.id : `restored-${now}-${Math.random().toString(36).slice(2)}`,
    kind,
    title: typeof raw.title === 'string' && raw.title.length > 0 ? raw.title : kind,
    description: typeof raw.description === 'string' ? raw.description : '',
    status,
    progress: status === 'completed' ? 100 : undefined,
    submittedAt,
    startedAt: typeof raw.startedAt === 'number' ? raw.startedAt : undefined,
    finishedAt: typeof raw.finishedAt === 'number' ? raw.finishedAt : undefined,
    error: typeof raw.error === 'string' ? raw.error : undefined,
    spec,
    result: status === 'completed' ? result : undefined,
    reviewed: raw.reviewed === true,
    pinned: raw.pinned === true,
    favorite: raw.favorite === true,
  };
}

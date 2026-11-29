/**
 * QueueController — VS Code glue for the Process Queue.
 *
 *  - owns the ProcessQueue (state) and the job executor (work),
 *  - persists the queue in globalState so it survives webview reloads and
 *    full window reloads (restored queued jobs resume; a job that was
 *    mid-flight during the reload becomes failed with a retry action),
 *  - runs one job at a time in the background (never blocks the UI),
 *  - routes streaming into the preview panel, buffering chunks while a
 *    review session owns the panel,
 *  - drives the review sessions (accept → insert / regenerate / cancel),
 *  - shows completion/failure notifications, the queued-submission notice,
 *    a status-bar badge with active+pending counts, and feeds the sidebar
 *    Process Manager.
 *
 * Secrets never enter the queue state: jobs persist only URIs, ranges,
 * titles and the user's own explanation text.
 */
import * as vscode from 'vscode';
import type { PreviewPanel } from '../ui/PreviewPanel';
import type { CancelLike } from '../providers/AIProvider';
import { readSettings } from '../settings';
import type { SecretManager } from '../security/SecretManager';
import { t } from '../utils/i18n';
import { logger } from '../utils/logger';
import { describeError, isCancellation } from '../commands/shared';
import { estimateProgress, estimateRemainingMs, pickNextReviewJob } from './format';
import {
  createJobExecutor,
  insertFileResult,
  insertSelectionResult,
  openProjectResult,
  type ExecutorHooks,
} from './executor';
import { ProcessQueue, restoreQueue } from './ProcessQueue';
import type {
  QueueSubmitRequest,
  QueueSubmitResult,
  QueueUiAction,
  QueueViewBridge,
  QueueEvent,
  QueueJob,
  QueueSnapshot,
} from './types';
import type { PreviewMeta } from '../ui/PreviewPanel';
import type { CommentLanguage, ExplanationDepth } from '../types';

const QUEUE_STATE_KEY = 'explainix.processQueue.v1';
const SAVE_DEBOUNCE_MS = 250;
const PROGRESS_THROTTLE_MS = 400;

export interface QueueControllerDeps {
  secrets: SecretManager;
  preview: PreviewPanel;
}

interface StreamingState {
  jobId: string;
  language: CommentLanguage;
  depth: ExplanationDepth;
  meta: Record<string, unknown>;
  /** Set while a review session owns the panel: chunks accumulate here. */
  buffered: string[] | undefined;
}

export class QueueController {
  private readonly queue: ProcessQueue;
  private readonly executor: ReturnType<typeof createJobExecutor>;
  private readonly running = new Map<string, vscode.CancellationTokenSource>();
  private readonly chunkStats = new Map<string, { chars: number; startedAt: number; lastPush: number }>();
  private readonly streaming = new Map<string, StreamingState>();
  private reviewSessionActive = false;
  private pendingReviewId: string | undefined;
  /** The job currently shown in the review panel (silences same-job "View" clicks). */
  private activeReviewJobId: string | undefined;
  /** Jobs already presented this session — a dismissed review is never auto-reopened. */
  private readonly presentedReviews = new Set<string>();
  private viewBridge: QueueViewBridge | undefined;
  private statusBar: vscode.StatusBarItem | undefined;
  private saveTimer: ReturnType<typeof setTimeout> | undefined;
  private disposed = false;

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly deps: QueueControllerDeps,
  ) {
    const restore = restoreQueue(context.globalState.get<unknown>(QUEUE_STATE_KEY));
    this.queue = restore.queue;
    this.executor = createJobExecutor({ secrets: deps.secrets }, this.hooks());
    this.queue.subscribe((event) => this.onQueueEvent(event));
    this.queue.startNext();
    logger.info(`process queue restored: ${restore.jobs.length} jobs (${restore.adjusted} adjusted)`);
  }

  /** Sidebar wiring. */
  attachView(bridge: QueueViewBridge): void {
    this.viewBridge = bridge;
    this.pushQueueToView();
  }

  /** Status-bar badge wiring. */
  attachStatusBar(item: vscode.StatusBarItem): void {
    this.statusBar = item;
    this.updateStatusBar(this.queue.snapshot());
  }

  dispose(): void {
    this.disposed = true;
    this.flushSave();
    for (const cts of this.running.values()) {
      cts.cancel();
      cts.dispose();
    }
    this.running.clear();
  }

  // -------------------------------------------------------------------------
  // Submission
  // -------------------------------------------------------------------------

  async submit(request: QueueSubmitRequest): Promise<QueueSubmitResult> {
    const language = readSettings().language;
    const { job, duplicate } = this.queue.enqueue(request.spec, request.title, request.description);
    void duplicate;
    const viewQueue = t('viewQueue', language);
    void vscode.window.showInformationMessage(t('queuedAdded', language), viewQueue).then((picked) => {
      if (picked === viewQueue) this.showProcesses();
    });
    return { job, duplicate };
  }

  // -------------------------------------------------------------------------
  // Queue events → execution / persistence / UI
  // -------------------------------------------------------------------------

  private onQueueEvent(event: QueueEvent): void {
    switch (event.type) {
      case 'started':
        void this.runJob(event.job);
        break;
      case 'cancelRequested': {
        const cts = this.running.get(event.job.id);
        cts?.cancel();
        break;
      }
      case 'completed':
        void this.onJobCompleted(event.job);
        break;
      case 'failed':
        void this.onJobFailed(event.job);
        break;
      default:
        break;
    }
    this.afterChange();
  }

  /** Shared post-event work: persist, badge, webview, queued ETAs. */
  private afterChange(): void {
    this.save();
    this.updateStatusBar(this.queue.snapshot());
    this.pushQueueToView();
    this.updateQueuedEtas();
  }

  private async runJob(job: QueueJob): Promise<void> {
    const cts = new vscode.CancellationTokenSource();
    this.running.set(job.id, cts);
    this.chunkStats.set(job.id, { chars: 0, startedAt: Date.now(), lastPush: 0 });
    try {
      const result = await this.executor({ job, token: cts.token as unknown as CancelLike });
      this.queue.complete(job.id, result);
    } catch (err) {
      const language = readSettings().language;
      if (isCancellation(err) || cts.token.isCancellationRequested) {
        this.queue.finalizeCancel(job.id);
        vscode.window.showInformationMessage(t('cancelled', language));
      } else {
        const message = describeError(err, language);
        const stream = this.streaming.get(job.id);
        if (stream && !stream.buffered) {
          this.deps.preview.setError(message, language);
        }
        this.queue.fail(job.id, message);
      }
    } finally {
      cts.dispose();
      this.running.delete(job.id);
      this.chunkStats.delete(job.id);
      this.streaming.delete(job.id);
      // The job is out of `running` now, so a review can start safely. This
      // also delivers a deferred "Open" and — crucially — pulls a finished
      // result into the panel right away, instead of leaving it stuck in the
      // streaming phase when the completion notification is ignored.
      this.deps.preview.setStopHandler(undefined);
      this.maybeAutoReview();
    }
  }

  private async onJobCompleted(job: QueueJob): Promise<void> {
    const language = readSettings().language;
    const view = t('jobView', language);
    const picked = await vscode.window.showInformationMessage(
      t('jobCompleted', language, { title: job.title }),
      view,
    );
    if (picked === view) {
      await this.openReview(job.id);
    }
    // Auto-review is driven by runJob's cleanup (maybeAutoReview), so an
    // ignored notification never leaves the panel stuck in the streaming phase.
  }

  private async onJobFailed(job: QueueJob): Promise<void> {
    const language = readSettings().language;
    const retry = t('retry', language);
    const picked = await vscode.window.showErrorMessage(
      t('jobFailed', language, { title: job.title, message: job.error ?? '' }),
      retry,
    );
    if (picked === retry) {
      this.handleUiAction('retry', job.id);
    }
  }

  // -------------------------------------------------------------------------
  // Streaming routing (panel live vs buffered behind a review session)
  // -------------------------------------------------------------------------

  private hooks(): ExecutorHooks {
    return {
      onStreamingStart: (jobId, language, depth, meta) => {
        const sessionOwnsPanel = this.reviewSessionActive;
        if (!sessionOwnsPanel) {
          this.deps.preview.beginStream(language, depth, meta);
          // The in-panel Stop button cancels the owning job's token, which
          // kills the in-flight request (abort / child-process kill).
          this.deps.preview.setStopHandler(() => this.running.get(jobId)?.cancel());
        }
        this.streaming.set(jobId, {
          jobId,
          language,
          depth,
          meta: meta as unknown as Record<string, unknown>,
          buffered: sessionOwnsPanel ? [] : undefined,
        });
      },
      onChunk: (jobId, text) => {
        const stats = this.chunkStats.get(jobId);
        if (stats) {
          stats.chars += text.length;
          this.pushProgress(jobId, stats);
        }
        const streaming = this.streaming.get(jobId);
        if (!streaming) {
          return;
        }
        if (streaming.buffered) {
          streaming.buffered.push(text);
        } else {
          this.deps.preview.appendChunk(text);
        }
      },
      onStreamingEnd: (jobId) => {
        // Buffered chunks are no longer needed: the job result holds the text.
        this.streaming.delete(jobId);
        this.deps.preview.setStopHandler(undefined);
      },
    };
  }

  private pushProgress(jobId: string, stats: { chars: number; startedAt: number; lastPush: number }): void {
    const now = Date.now();
    if (now - stats.lastPush < PROGRESS_THROTTLE_MS) {
      return;
    }
    stats.lastPush = now;
    const settings = readSettings();
    const progress = estimateProgress(stats.chars, settings.runtime.outputMaxTokens);
    const etaMs = estimateRemainingMs(stats.chars, settings.runtime.outputMaxTokens, now - stats.startedAt);
    this.queue.setProgress(jobId, progress, etaMs);
  }

  // -------------------------------------------------------------------------
  // Review sessions
  // -------------------------------------------------------------------------

  /** Opens the review panel for a completed job (accept → insert). */
  async openReview(jobId: string): Promise<void> {
    const language = readSettings().language;
    if (this.reviewSessionActive) {
      if (this.activeReviewJobId === jobId) {
        return; // this exact result is already on screen — no busy toast
      }
      vscode.window.showInformationMessage(t('queueReviewBusy', language));
      return;
    }
    if (this.running.size > 0) {
      // A generation is streaming into the panel; review once it settles.
      this.pendingReviewId = jobId;
      vscode.window.showInformationMessage(t('queueReviewPending', language));
      return;
    }
    const job = this.queue
      .snapshot()
      .jobs.find((j) => j.id === jobId && j.status === 'completed' && j.result);
    if (!job) {
      return;
    }
    // Mark presented BEFORE the session starts so a Cancel/close can never
    // trigger an immediate auto-reopen of the same result (frozen-panel bug).
    this.presentedReviews.add(job.id);
    if (job.spec.kind === 'project') {
      await openProjectResult(job, language);
      this.queue.markReviewed(job.id);
      this.maybeAutoReview();
      return;
    }
    const panel = this.deps.preview;
    const settings = readSettings();
    panel.finish(job.result!.rawText, job.result!.usage, settings.language, job.result!.meta as PreviewMeta);
    this.reviewSessionActive = true;
    this.activeReviewJobId = job.id;
    try {
      const action = await panel.waitAction();
      if (action.type === 'accept') {
        if (job.spec.kind === 'file') {
          await insertFileResult(job, action.text);
        } else {
          await insertSelectionResult(job, action.text);
        }
        this.queue.markReviewed(job.id);
      } else if (action.type === 'regenerate') {
        await this.submit({ spec: job.spec, title: job.title, description: job.description });
      }
      // 'cancel' (or closed panel): the result stays reviewable in the manager.
    } catch (err) {
      logger.error('review failed', err);
      vscode.window.showErrorMessage(describeError(err, language));
    } finally {
      this.reviewSessionActive = false;
      this.activeReviewJobId = undefined;
      this.flushPendingStream();
      this.maybeAutoReview();
    }
  }

  /** Opens the newest unseen completed job when the panel is free. */
  private maybeAutoReview(): void {
    if (this.reviewSessionActive || this.running.size > 0) {
      return;
    }
    const jobs = this.queue.snapshot().jobs;
    const next = pickNextReviewJob(jobs, { pendingJobId: this.pendingReviewId, presented: this.presentedReviews });
    this.pendingReviewId = undefined;
    if (next) {
      void this.openReview(next.id).catch((err) => logger.error('auto review failed', err));
    }
  }

  /** While a review owned the panel, a job streamed into a buffer — flush it. */
  private flushPendingStream(): void {
    const streaming = [...this.streaming.values()].find((state) => state.buffered);
    if (!streaming?.buffered || this.running.size === 0) {
      return;
    }
    const panel = this.deps.preview;
    panel.beginStream(streaming.language, streaming.depth, streaming.meta as PreviewMeta);
    for (const chunk of streaming.buffered) {
      panel.appendChunk(chunk);
    }
    streaming.buffered = undefined;
  }

  // -------------------------------------------------------------------------
  // UI actions from the Process Manager
  // -------------------------------------------------------------------------

  handleUiAction(action: QueueUiAction, id?: string): void {
    if (!id) {
      return;
    }
    switch (action) {
      case 'cancel':
        this.queue.cancel(id);
        break;
      case 'retry':
        this.retry(id);
        break;
      case 'remove':
        void this.remove(id);
        break;
      case 'up':
        this.queue.move(id, -1);
        break;
      case 'down':
        this.queue.move(id, 1);
        break;
      case 'view':
        void this.openReview(id);
        break;
      case 'rename':
        void this.rename(id);
        break;
      case 'duplicate':
        this.queue.duplicate(id);
        break;
      case 'pin':
        this.queue.togglePinned(id);
        break;
      case 'favorite':
        this.queue.toggleFavorite(id);
        break;
    }
  }

  private retry(id: string): void {
    const language = readSettings().language;
    const job = this.queue.retry(id);
    if (job) {
      vscode.window.showInformationMessage(t('queueRetryQueued', language));
    }
  }

  private async rename(id: string): Promise<void> {
    const job = this.queue.snapshot().jobs.find((candidate) => candidate.id === id);
    if (!job) return;
    const title = await vscode.window.showInputBox({ prompt: 'Rename process', value: job.title, valueSelection: [0, job.title.length] });
    if (title) this.queue.rename(id, title);
  }

  private async remove(id: string): Promise<void> {
    const job = this.queue.snapshot().jobs.find((candidate) => candidate.id === id);
    if (!job || !['completed', 'failed', 'cancelled'].includes(job.status)) return;
    const language = readSettings().language;
    const answer = await vscode.window.showWarningMessage(
      language === 'fa' ? `حذف دائمی «${job.title}»؟` : `Delete “${job.title}” permanently?`,
      { modal: true },
      language === 'fa' ? 'حذف' : 'Delete',
    );
    if (answer) this.queue.remove(id);
  }

  cancelAll(): void {
    const language = readSettings().language;
    this.queue.cancelAll();
    vscode.window.showInformationMessage(t('queueCancelledAll', language));
  }

  clearCompleted(): void {
    const language = readSettings().language;
    const removed = this.queue.clearCompleted();
    if (removed > 0) {
      vscode.window.showInformationMessage(t('queueCleared', language));
    }
  }

  /** Focuses the sidebar and reveals the Process Manager section. */
  showProcesses(): void {
    void vscode.commands.executeCommand('explainix.sidebar.focus');
    this.viewBridge?.revealQueue();
  }

  snapshotForView(): { snapshot: QueueSnapshot; language: CommentLanguage } {
    return { snapshot: this.queue.snapshot(), language: readSettings().language };
  }

  // -------------------------------------------------------------------------
  // Status bar badge (active + pending)
  // -------------------------------------------------------------------------

  private updateStatusBar(snapshot: QueueSnapshot): void {
    const item = this.statusBar;
    if (!item) {
      return;
    }
    const total = snapshot.active + snapshot.pending;
    if (total === 0) {
      item.hide();
      return;
    }
    item.text = snapshot.active > 0 ? `$(sync~spin) ${total}` : `$(checklist) ${total}`;
    const language = readSettings().language;
    item.tooltip = new vscode.MarkdownString(
      language === 'fa'
        ? `مدیریت پردازش‌ها — ${snapshot.active} در حال پردازش / ${snapshot.pending} در صف`
        : `Process Manager — ${snapshot.active} processing / ${snapshot.pending} queued`,
    );
    item.command = 'explainix.showProcesses';
    item.show();
  }

  /** ETA for queued jobs from the rolling average of finished jobs. */
  private updateQueuedEtas(): void {
    const avg = this.queue.averageDurationMs();
    if (avg === undefined) {
      return;
    }
    let position = 0;
    const etas = new Map<string, number>();
    for (const job of this.queue.snapshot().jobs) {
      if (job.status !== 'queued') {
        continue;
      }
      position += 1;
      const eta = position * avg;
      if (job.etaMs !== eta) etas.set(job.id, eta);
    }
    this.queue.setQueuedEtas(etas);
  }

  // -------------------------------------------------------------------------
  // Persistence
  // -------------------------------------------------------------------------

  private save(): void {
    if (this.disposed) {
      return;
    }
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
    }
    this.saveTimer = setTimeout(() => this.flushSave(), SAVE_DEBOUNCE_MS);
  }

  private flushSave(): void {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = undefined;
    }
    void this.context.globalState.update(QUEUE_STATE_KEY, this.queue.serialize()).then(undefined, (error: unknown) => {
      logger.error(`failed to persist process history: ${String(error)}`);
    });
  }

  private pushQueueToView(): void {
    const { snapshot, language } = this.snapshotForView();
    this.viewBridge?.postQueue(snapshot, language);
  }
}

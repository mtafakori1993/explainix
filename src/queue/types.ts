/**
 * Process Queue types — pure, VS Code–independent (unit-testable).
 *
 * The queue lets users submit several explain requests without waiting:
 * submissions land in a persistent queue that executes one request at a
 * time in the background, with live status/progress in the sidebar.
 */
import type { UsageInfo } from '../types';
import type { CommentLanguage } from '../types';

/** The three queueable Explainix workflows. */
export type JobKind = 'selection' | 'file' | 'project';

export type JobStatus = 'queued' | 'processing' | 'completed' | 'failed' | 'cancelled';

/** Minimal, serializable parameters needed to execute a request later. */
export interface JobSpec {
  kind: JobKind;
  /** Document URI (selection/file jobs); empty for project jobs. */
  documentUri?: string;
  /** Selection range at submission time (clamped again at execution). */
  range?: { startLine: number; startChar: number; endLine: number; endChar: number };
  /** First source line at submission — used for stale-detection hints. */
  anchorText?: string;
}

/** Outcome of a successful generation (serializable for persistence). */
export interface JobResult {
  /** Raw model output. */
  rawText: string;
  /** Serialized comment text (selection/file) or markdown (project). */
  commentText: string;
  model?: string;
  usage?: UsageInfo;
  /** PreviewMeta payload used to render the review panel. */
  meta: Record<string, unknown>;
}

/** One request tracked by the queue. */
export interface QueueJob {
  id: string;
  kind: JobKind;
  /** Short human title, e.g. "Method GetUser" or "File Overview — main.ts". */
  title: string;
  /** One-line description, e.g. "main.ts · L12–L40 · comprehensive". */
  description: string;
  status: JobStatus;
  /** 0–100 where available (streaming estimates); undefined = indeterminate. */
  progress?: number;
  /** Estimated remaining time in ms, where available. */
  etaMs?: number;
  submittedAt: number;
  startedAt?: number;
  finishedAt?: number;
  error?: string;
  spec: JobSpec;
  result?: JobResult;
  /** Completed result has been shown/inserted/archived in the panel. */
  reviewed: boolean;
  pinned?: boolean;
  favorite?: boolean;
  /** 1-based position within the queued block (computed in snapshots). */
  position?: number;
}

export interface QueueSnapshot {
  jobs: QueueJob[];
  active: number;
  pending: number;
}

export type QueueEvent =
  | { type: 'changed'; snapshot: QueueSnapshot }
  | { type: 'started'; job: QueueJob }
  | { type: 'completed'; job: QueueJob }
  | { type: 'failed'; job: QueueJob }
  | { type: 'cancelRequested'; job: QueueJob };

export interface ProcessQueueOptions {
  now?: () => number;
  idFactory?: () => string;
  /** Maximum number of terminal jobs kept in the list/history. */
  maxHistory?: number;
}

/** A QueueJob reduced to what can safely cross JSON/persistence boundaries. */
export type PersistedJob = QueueJob;

export const QUEUE_PERSIST_FORMAT_VERSION = 1;

/** Submission payload handed to the queue by the explain commands. */
export interface QueueSubmitRequest {
  spec: JobSpec;
  title: string;
  description: string;
}

export interface QueueSubmitResult {
  job: QueueJob;
  duplicate: boolean;
}

/** Submission surface of the Process Queue (implemented by QueueController). */
export interface QueueSubmitter {
  submit(request: QueueSubmitRequest): Promise<QueueSubmitResult>;
}

/** Actions the sidebar Process Manager can request. */
export type QueueUiAction = 'cancel' | 'retry' | 'remove' | 'up' | 'down' | 'view' | 'rename' | 'duplicate' | 'pin' | 'favorite';

/** Bridge implemented by the sidebar webview for queue updates. */
export interface QueueViewBridge {
  postQueue(snapshot: QueueSnapshot, language: CommentLanguage): void;
  revealQueue(): void;
}

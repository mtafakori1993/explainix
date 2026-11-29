/**
 * Pure helpers for the Process Queue UI: duration formatting, progress
 * estimation and status labels — shared by the controller and tests.
 */
import type { CommentLanguage } from '../types';
import type { JobStatus, QueueJob } from './types';

const CHAR_PER_TOKEN = 3;
/** Never advertise more than this while streaming (the tail is unpredictable). */
const MAX_STREAM_PROGRESS = 92;

/**
 * Estimated completion percentage from streamed characters vs the configured
 * output budget. Returns undefined before the first chunk arrives.
 */
export function estimateProgress(streamedChars: number, maxOutputTokens: number): number | undefined {
  if (streamedChars <= 0) {
    return undefined;
  }
  const expected = Math.max(1, maxOutputTokens * CHAR_PER_TOKEN);
  return Math.min(MAX_STREAM_PROGRESS, (streamedChars / expected) * 100);
}

/**
 * Estimated remaining time (ms) from the observed streaming rate.
 * Returns undefined when the estimate would be meaningless.
 */
export function estimateRemainingMs(
  streamedChars: number,
  maxOutputTokens: number,
  elapsedMs: number,
): number | undefined {
  if (streamedChars <= 0 || elapsedMs < 1500) {
    return undefined;
  }
  const expected = Math.max(1, maxOutputTokens * CHAR_PER_TOKEN);
  const remaining = expected - streamedChars;
  if (remaining <= 0) {
    return undefined;
  }
  const perCharMs = elapsedMs / streamedChars;
  const eta = remaining * perCharMs;
  // Sanity band: between 1s and 10 minutes.
  if (eta < 1000 || eta > 600_000) {
    return undefined;
  }
  return eta;
}

/** Compact localized duration, e.g. "1m 30s" / «۱ دقیقه و ۳۰ ثانیه». */
export function formatDurationMs(ms: number, language: CommentLanguage): string {
  const totalSeconds = Math.max(1, Math.round(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (language === 'fa') {
    if (minutes === 0) {
      return `${toPersianDigits(seconds)} ثانیه`;
    }
    if (seconds === 0) {
      return `${toPersianDigits(minutes)} دقیقه`;
    }
    return `${toPersianDigits(minutes)} دقیقه و ${toPersianDigits(seconds)} ثانیه`;
  }
  if (minutes === 0) {
    return `${seconds}s`;
  }
  if (seconds === 0) {
    return `${minutes}m`;
  }
  return `${minutes}m ${seconds}s`;
}

export function toPersianDigits(value: number | string): string {
  const digits = '۰۱۲۳۴۵۶۷۸۹';
  return String(value).replace(/[0-9]/g, (d) => digits[Number(d)]);
}

/** Localized wall-clock time, e.g. «۱۴:۰۵» / "14:05". */
export function formatTime(ts: number, language: CommentLanguage): string {
  const date = new Date(ts);
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return language === 'fa' ? toPersianDigits(`${hh}:${mm}`) : `${hh}:${mm}`;
}

/** Status labels for the manager UI. */
export function statusLabel(status: JobStatus, language: CommentLanguage): string {
  if (language === 'fa') {
    switch (status) {
      case 'queued':
        return 'در صف';
      case 'processing':
        return 'در حال پردازش';
      case 'completed':
        return 'تکمیل شد';
      case 'failed':
        return 'ناموفق';
      case 'cancelled':
        return 'لغو شد';
    }
  }
  switch (status) {
    case 'queued':
      return 'Queued';
    case 'processing':
      return 'Processing';
    case 'completed':
      return 'Completed';
    case 'failed':
      return 'Failed';
    case 'cancelled':
      return 'Cancelled';
  }
}

/**
 * Picks the next completed job to present for review.
 *
 * Loop-prevention contract (regression guard for the frozen-panel bug): a job
 * whose review the user already saw and dismissed (Cancel / close) is never
 * auto-reopened — `presented` records every job whose review session actually
 * started. An explicit pending request ("Open" clicked while another process
 * was running) always wins over the newest result.
 * Pure and VS Code–independent so the controller behavior stays testable.
 */
export function pickNextReviewJob(
  jobs: QueueJob[],
  options: { pendingJobId?: string; presented?: ReadonlySet<string> },
): QueueJob | undefined {
  const presented = options.presented ?? new Set<string>();
  const pending = options.pendingJobId
    ? jobs.find((j) => j.id === options.pendingJobId && j.status === 'completed' && j.result)
    : undefined;
  if (pending) {
    return pending;
  }
  return [...jobs]
    .reverse()
    .find((j) => j.status === 'completed' && !j.reviewed && j.result && !presented.has(j.id));
}

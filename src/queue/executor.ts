/**
 * Job executors for the Process Queue: the queueable versions of the
 * Explain Selection / Explain File / Explain Project workflows.
 *
 * Unlike the original interactive commands, executors run exactly one
 * attempt: no retry dialogs, no modal error prompts — failures are reported
 * back to the queue (status Failed + actionable message) and can be retried
 * from the Process Manager. Streaming chunks and streaming start are routed
 * through hooks so the controller can render them into the preview panel or
 * buffer them while a review session owns the panel.
 *
 * Result review (accept → insert / regenerate / cancel) is owned by the
 * controller via `reviewCompletedJob`; the insertion helpers live here.
 */
import * as vscode from 'vscode';
import { buildCodeFacts } from '../analysis/CodeAnalyzer';
import { ContextResolver } from '../analysis/ContextResolver';
import { WorkspaceAnalyzer } from '../analysis/WorkspaceAnalyzer';
import { createProvider, PROVIDER_DISPLAY_NAMES, type CancelLike } from '../providers/AIProvider';
import { getStyle, useDocStyle } from '../comments/LanguageRegistry';
import { formatCommentBlock } from '../comments/CommentFormatter';
import { CommentInserter } from '../comments/CommentInserter';
import { buildExplanationMessages } from '../prompts/explanationPrompt';
import { buildProjectMessages } from '../prompts/projectAnalysisPrompt';
import { parseStructuredExplanation } from '../explanation/parser';
import { serializeForComments } from '../explanation/serialize';
import { readSettings } from '../settings';
import type { SecretManager } from '../security/SecretManager';
import type { PreviewMeta } from '../ui/PreviewPanel';
import { t } from '../utils/i18n';
import { cleanupExplanation } from '../utils/markdown';
import { effectiveContextChars } from '../utils/modelCapabilities';
import { logger } from '../utils/logger';
import { KIND_LABELS, type CodeFacts, type CodeKind, type CommentLanguage, type ExplanationDepth, type ProjectSummary } from '../types';
import type { JobResult, JobSpec, QueueJob } from './types';

export interface ExplainJobDeps {
  secrets: SecretManager;
}

export interface ExecutorHooks {
  /** Called before generation begins so the panel can start streaming. */
  onStreamingStart(jobId: string, language: CommentLanguage, depth: ExplanationDepth, meta: PreviewMeta): void;
  /** Raw streamed chunk. */
  onChunk(jobId: string, text: string): void;
  /** Generation finished (success or failure) — streaming state may close. */
  onStreamingEnd(jobId: string): void;
}

export interface JobRunContext {
  job: QueueJob;
  token: CancelLike;
}

export type JobExecutor = (ctx: JobRunContext) => Promise<JobResult>;

/** Serialized subset of PreviewMeta stored inside a JobResult. */
type StoredMeta = Record<string, unknown>;

function asPreviewMeta(meta: StoredMeta | undefined): PreviewMeta {
  return (meta ?? {}) as PreviewMeta;
}

async function openDocumentOrThrow(documentUri: string, language: CommentLanguage): Promise<vscode.TextDocument> {
  try {
    return await vscode.workspace.openTextDocument(vscode.Uri.parse(documentUri));
  } catch {
    throw new Error(t('queueJobDocMissing', language));
  }
}

function clampRange(range: { startLine: number; startChar: number; endLine: number; endChar: number } | undefined, doc: vscode.TextDocument): { startLine: number; endLine: number } {
  const maxLine = Math.max(0, doc.lineCount - 1);
  const startLine = Math.max(0, Math.min(range?.startLine ?? 0, maxLine));
  const endLine = Math.max(startLine, Math.min(range?.endLine ?? startLine, maxLine));
  return { startLine, endLine };
}

async function editorForDocument(doc: vscode.TextDocument): Promise<vscode.TextEditor> {
  const open = vscode.window.visibleTextEditors.find((e) => e.document.uri.toString() === doc.uri.toString());
  if (open) {
    return open;
  }
  return vscode.window.showTextDocument(doc, { preview: true, preserveFocus: true });
}

async function assertProviderReady(deps: ExplainJobDeps, language: CommentLanguage): Promise<void> {
  const settings = readSettings();
  const provider = createProvider(settings.runtime, deps.secrets);
  if (!(await provider.isConfigured())) {
    throw new Error(
      t('providerNotConfigured', language, { provider: PROVIDER_DISPLAY_NAMES[settings.provider] }),
    );
  }
}

/** Common generation path shared by the selection and file executors. */
async function runExplanationJob(
  deps: ExplainJobDeps,
  hooks: ExecutorHooks,
  ctx: JobRunContext,
  doc: vscode.TextDocument,
  facts: CodeFacts,
  source: 'selection' | 'file',
): Promise<JobResult> {
  const settings = readSettings();
  const language: CommentLanguage = settings.language;
  const previewEnabled = settings.insertMode !== 'direct';
  const style = getStyle(doc.languageId, settings.job.fallbackLinePrefix);
  const useDoc = useDocStyle(style, settings.job.docStyle, facts.kind);

  const title = facts.name
    ? `${KIND_LABELS[language][facts.kind] ?? facts.kind} ${facts.name}`
    : (KIND_LABELS[language][facts.kind] ?? facts.kind);

  const previewMeta: PreviewMeta = {
    entityName: facts.name,
    entityType: KIND_LABELS[language][facts.kind] ?? facts.kind,
    languageName: facts.languageName,
    languageId: doc.languageId,
    title,
    indent: facts.indent,
    useDocStyle: useDoc,
    fallbackLinePrefix: settings.job.fallbackLinePrefix,
    docStyle: settings.job.docStyle,
    kind: facts.kind,
    anchorLine: facts.firstLineText,
    source,
  };

  const contextSettings = {
    ...settings.context,
    maxContextChars: effectiveContextChars(settings.context.maxContextChars, settings.model),
  };
  const resolver = new ContextResolver(
    new WorkspaceAnalyzer(contextSettings, settings.excludedGlobs),
    contextSettings,
  );
  const provider = createProvider(settings.runtime, deps.secrets);

  if (previewEnabled) {
    hooks.onStreamingStart(ctx.job.id, language, settings.depth, previewMeta);
  }
  logger.debug(`queue job ${ctx.job.id}: ${source} lines=${facts.startLine + 1}..${facts.endLine + 1}`);
  try {
    const bundle = await resolver.buildBundle(doc, facts);
    const messages = buildExplanationMessages(bundle, facts, { language, depth: settings.depth });
    const result = await provider.complete({
      messages,
      token: ctx.token,
      stream: settings.runtime.streaming,
      onChunk: (chunk) => {
        if (previewEnabled) {
          hooks.onChunk(ctx.job.id, chunk);
        } else {
          logger.debug(`chunk: ${chunk.length} chars`);
        }
      },
    });
    const commentText = serializeForComments(parseStructuredExplanation(result.text), language);
    return {
      rawText: result.text,
      commentText,
      model: result.model,
      usage: result.usage,
      meta: { ...previewMeta } as StoredMeta,
    };
  } finally {
    hooks.onStreamingEnd(ctx.job.id);
  }
}

/** Full-project architecture analysis (same as the Explain Project command). */
async function runProjectJob(deps: ExplainJobDeps, ctx: JobRunContext): Promise<JobResult> {
  const settings = readSettings();
  const language: CommentLanguage = settings.language;
  await assertProviderReady(deps, language);
  const folders = vscode.workspace.workspaceFolders;
  if (!folders || folders.length === 0) {
    throw new Error(t('noWorkspaceFolder', language));
  }
  const analyzer = new WorkspaceAnalyzer(settings.context, settings.excludedGlobs);
  const provider = createProvider(settings.runtime, deps.secrets);
  const summary: ProjectSummary = await analyzer.scanProject(settings.project);
  const messages = buildProjectMessages(summary, { language, depth: settings.depth });
  const result = await provider.complete({
    messages,
    token: ctx.token,
    stream: settings.runtime.streaming,
    onChunk: (chunk) => logger.debug(`project chunk: ${chunk.length} chars`),
  });
  const markdown = result.text.trim();
  if (markdown.length === 0) {
    throw new Error(t('malformedResponse', language));
  }
  return {
    rawText: markdown,
    commentText: markdown,
    model: result.model,
    usage: result.usage,
    meta: { source: 'project', folderName: folders[0].name } as StoredMeta,
  };
}

/** Creates the executor used by the QueueController. */
export function createJobExecutor(deps: ExplainJobDeps, hooks: ExecutorHooks): JobExecutor {
  return async (ctx: JobRunContext): Promise<JobResult> => {
    const spec: JobSpec = ctx.job.spec;
    const language = readSettings().language;
    if (spec.kind === 'project') {
      return runProjectJob(deps, ctx);
    }
    if (!spec.documentUri) {
      throw new Error(t('queueJobDocMissing', language));
    }
    await assertProviderReady(deps, language);
    const doc = await openDocumentOrThrow(spec.documentUri, language);
    const { startLine, endLine } = clampRange(spec.range, doc);
    const rawText = doc.getText(
      new vscode.Range(startLine, 0, endLine, doc.lineAt(endLine).range.end.character),
    );
    const caps = readSettings().selection;
    const limits = spec.kind === 'file'
      ? { maxSelectionLines: caps.maxSelectionLines * 4, maxSelectionChars: caps.maxSelectionChars * 2 }
      : caps;
    const fileFacts = buildCodeFacts(
      doc.languageId,
      rawText,
      startLine,
      endLine,
      doc.lineAt(startLine).text,
      limits,
    );
    const facts: CodeFacts =
      spec.kind === 'file'
        ? {
            ...fileFacts,
            kind: 'file' as CodeKind,
            name: doc.fileName.split(/[\\/]/).pop(),
            indent: '',
          }
        : fileFacts;
    return runExplanationJob(deps, hooks, ctx, doc, facts, spec.kind === 'file' ? 'file' : 'selection');
  };
}

// ---------------------------------------------------------------------------
// Review/insertion helpers (controller drives them after a job completes).
// ---------------------------------------------------------------------------

export interface ReviewOutcome {
  inserted: boolean;
}

/** Accept path for a selection job: format + insert above the (current) range. */
export async function insertSelectionResult(job: QueueJob, actionText: string | undefined): Promise<ReviewOutcome> {
  const settings = readSettings();
  const language: CommentLanguage = settings.language;
  const meta = asPreviewMeta(job.result?.meta);
  const doc = await openDocumentOrThrow(job.spec.documentUri ?? '', language);
  const editor = await editorForDocument(doc);
  const { startLine, endLine } = clampRange(job.spec.range, doc);
  const style = getStyle(doc.languageId, settings.job.fallbackLinePrefix);
  const useDoc = useDocStyle(style, settings.job.docStyle, (meta.kind ?? 'block') as CodeKind);

  const sourceText = actionText && actionText.trim().length > 0 ? actionText : (job.result?.commentText ?? '');
  let cleaned: string;
  try {
    cleaned = cleanupExplanation(sourceText, style);
  } catch {
    throw new Error(t('malformedResponse', language));
  }
  const block = formatCommentBlock({
    explanation: cleaned,
    title: meta.title ?? job.title,
    style,
    indent: meta.indent ?? '',
    useDocStyle: useDoc,
  });

  const inserter = new CommentInserter();
  const fullSelection = new vscode.Selection(
    startLine,
    0,
    endLine,
    doc.lineAt(endLine).range.end.character,
  );
  let report = await inserter.insert({
    editor,
    selection: fullSelection,
    commentBlock: block,
    expectedVersion: doc.version,
    expectedFirstLine: doc.lineAt(startLine).text,
    style,
  });
  if (report.outcome === 'duplicate' && report.existingBlock) {
    const pick = await vscode.window.showInformationMessage(
      t('duplicateExists', language),
      t('replace', language),
      t('cancel', language),
    );
    if (pick === t('replace', language) && report.existingBlock) {
      report = await inserter.replace({ editor, selection: fullSelection, commentBlock: block, expectedVersion: doc.version, expectedFirstLine: doc.lineAt(startLine).text, style }, report.existingBlock);
    } else {
      return { inserted: false };
    }
  }
  if (report.outcome === 'document_changed') {
    vscode.window.showWarningMessage(t('docChanged', language));
    return { inserted: false };
  }
  if (report.outcome === 'inserted') {
    vscode.window.showInformationMessage(t('insertedOk', language));
    return { inserted: true };
  }
  vscode.window.showErrorMessage(t('insertFailed', language, { message: 'applyEdit returned false' }));
  return { inserted: false };
}

/** Accept path for a file job: insert/replace the file-overview header. */
export async function insertFileResult(job: QueueJob, actionText: string | undefined): Promise<ReviewOutcome> {
  const settings = readSettings();
  const language: CommentLanguage = settings.language;
  const meta = asPreviewMeta(job.result?.meta);
  const doc = await openDocumentOrThrow(job.spec.documentUri ?? '', language);
  const style = getStyle(doc.languageId, settings.job.fallbackLinePrefix);
  const useDoc = useDocStyle(style, settings.job.docStyle, 'file');

  const sourceText = actionText && actionText.trim().length > 0 ? actionText : (job.result?.commentText ?? '');
  let cleaned: string;
  try {
    cleaned = cleanupExplanation(sourceText, style);
  } catch {
    throw new Error(t('malformedResponse', language));
  }
  const block = formatCommentBlock({
    explanation: cleaned,
    title: meta.title ?? job.title,
    style,
    indent: '',
    useDocStyle: useDoc,
  });
  const inserter = new CommentInserter();
  const headerReport = await inserter.insertFileHeader(doc, block, style);

  if (headerReport.outcome === 'duplicate' && headerReport.existingBlock) {
    const pick = await vscode.window.showInformationMessage(
      t('fileHeaderExists', language),
      t('replace', language),
      t('cancel', language),
    );
    if (pick !== t('replace', language) || !headerReport.existingBlock) {
      return { inserted: false };
    }
    const editor = await editorForDocument(doc);
    const replaced = await inserter.replace(
      {
        editor,
        selection: new vscode.Selection(0, 0, 0, 0),
        commentBlock: block,
        expectedVersion: doc.version,
        expectedFirstLine: doc.lineAt(0).text,
        style,
      },
      headerReport.existingBlock,
    );
    if (replaced.outcome === 'inserted') {
      vscode.window.showInformationMessage(t('insertedOk', language));
      return { inserted: true };
    }
    vscode.window.showWarningMessage(t('docChanged', language));
    return { inserted: false };
  }
  if (headerReport.outcome === 'inserted') {
    vscode.window.showInformationMessage(t('insertedOk', language));
    return { inserted: true };
  }
  if (headerReport.outcome === 'document_changed') {
    vscode.window.showWarningMessage(t('docChanged', language));
  } else if (headerReport.outcome === 'failed') {
    vscode.window.showErrorMessage(t('insertFailed', language, { message: 'applyEdit returned false' }));
  }
  return { inserted: false };
}

/** Completion path for a project job: open the architecture Markdown doc. */
export async function openProjectResult(job: QueueJob, language: CommentLanguage): Promise<void> {
  const folderName = (job.result?.meta as { folderName?: unknown } | undefined)?.folderName;
  const name = typeof folderName === 'string' ? folderName : 'project';
  const title =
    language === 'fa'
      ? `# Explainix — معماری پروژه: ${name}`
      : `# Explainix — Project Architecture: ${name}`;
  const doc = await vscode.workspace.openTextDocument({
    content: `${title}\n\n${job.result?.commentText ?? job.result?.rawText ?? ''}\n`,
    language: 'markdown',
  });
  await vscode.window.showTextDocument(doc, { viewColumn: vscode.ViewColumn.Beside, preview: true });
  vscode.window.showInformationMessage(t('projectDone', language));
}

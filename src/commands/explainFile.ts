import * as vscode from 'vscode';
import { ContextResolver } from '../analysis/ContextResolver';
import { WorkspaceAnalyzer } from '../analysis/WorkspaceAnalyzer';
import { buildCodeFacts } from '../analysis/CodeAnalyzer';
import { createProvider, type CancelLike } from '../providers/AIProvider';
import { getStyle, useDocStyle } from '../comments/LanguageRegistry';
import { formatCommentBlock } from '../comments/CommentFormatter';
import { CommentInserter } from '../comments/CommentInserter';
import { buildExplanationMessages } from '../prompts/explanationPrompt';
import { parseStructuredExplanation } from '../explanation/parser';
import { serializeForComments } from '../explanation/serialize';
import { readSettings, type AllSettings } from '../settings';
import { t } from '../utils/i18n';
import { cleanupExplanation } from '../utils/markdown';
import { effectiveContextChars } from '../utils/modelCapabilities';
import { logger } from '../utils/logger';
import { type ExplainDeps } from './explainSelection';
import type { PreviewMeta } from '../ui/PreviewPanel';
import { describeError, ensureProviderReady, isCancellation, isModelUnavailable, runExclusive } from './shared';
import { KIND_LABELS } from '../types';
import type { CodeFacts, CodeKind, CommentLanguage, SelectionSettings } from '../types';

/** Explains the whole file and inserts an overview comment at the top. */
export function createExplainFileCommand(deps: ExplainDeps): () => Promise<void> {
  return () => runExclusive(() => explainFile(deps));
}

function fileOverviewTitle(name: string): string {
  return name.length > 0 ? `File Overview — ${name}` : 'File Overview';
}

async function explainFile(deps: ExplainDeps): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    vscode.window.showInformationMessage(t('noActiveEditor'));
    return;
  }
  const provider = createProvider(readSettings().runtime, deps.secrets);
  if (!(await ensureProviderReady(readSettings(), deps.secrets))) {
    return;
  }

  const doc = editor.document;
  const settings: AllSettings = readSettings();
  const language: CommentLanguage = settings.language;

  const selSettings: SelectionSettings = {
    maxSelectionLines: settings.selection.maxSelectionLines * 4,
    maxSelectionChars: settings.selection.maxSelectionChars * 2,
  };
  const text = doc.getText();
  const fileFacts: CodeFacts = buildCodeFacts(
    doc.languageId,
    text,
    0,
    Math.max(0, doc.lineCount - 1),
    doc.lineAt(0).text,
    selSettings,
  );
  const facts: CodeFacts = {
    ...fileFacts,
    kind: 'file' as CodeKind,
    name: doc.fileName.split(/[\\/]/).pop(),
    indent: '',
  };

  const style = getStyle(doc.languageId, settings.job.fallbackLinePrefix);
  const useDoc = useDocStyle(style, settings.job.docStyle, 'file');
  // Model-aware context budget (small-context models get less code context).
  const contextSettings = {
    ...settings.context,
    maxContextChars: effectiveContextChars(settings.context.maxContextChars, settings.model),
  };
  const resolver = new ContextResolver(
    new WorkspaceAnalyzer(contextSettings, settings.excludedGlobs),
    contextSettings,
  );

  for (let guard = 0; guard < 8; guard++) {
    const cts = new vscode.CancellationTokenSource();
    let explanation: string | undefined;
    let failure: unknown;
    const previewEnabled = settings.insertMode !== 'direct';

    const previewMeta: PreviewMeta = {
      entityName: facts.name,
      entityType: KIND_LABELS[language]['file'] ?? 'file',
      languageName: facts.languageName,
      languageId: doc.languageId,
      title: fileOverviewTitle(facts.name ?? ''),
      indent: '',
      useDocStyle: useDoc,
      fallbackLinePrefix: settings.job.fallbackLinePrefix,
      docStyle: settings.job.docStyle,
      kind: 'file' as CodeKind,
      anchorLine: doc.lineAt(0).text,
      source: 'file',
    };

    if (previewEnabled) {
      deps.preview.beginStream(language, settings.depth, previewMeta);
    }
    deps.preview.setStopHandler(() => cts.cancel());
    logger.debug(`explainFile: ${doc.fileName} chars=${text.length}`);

    await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: t('generating', language), cancellable: true },
      async (_progress, progressToken) => {
        progressToken.onCancellationRequested(() => cts.cancel());
        try {
          const bundle = await resolver.buildBundle(doc, facts);
          const messages = buildExplanationMessages(bundle, facts, { language, depth: settings.depth });
          const result = await provider.complete({
            messages,
            token: cts.token as unknown as CancelLike,
            stream: settings.runtime.streaming,
            onChunk: previewEnabled
              ? (chunk) => deps.preview.appendChunk(chunk)
              : (chunk) => logger.debug(`chunk: ${chunk.length} chars`),
          });
          explanation = serializeForComments(parseStructuredExplanation(result.text), language);
          if (previewEnabled) {
            deps.preview.finish(result.text, result.usage, language, previewMeta);
          }
        } catch (err) {
          failure = err;
          if (previewEnabled) {
            deps.preview.setError(describeError(err, language), language);
          }
        } finally {
          deps.preview.setStopHandler(undefined);
          cts.dispose();
        }
      },
    );

    if (failure !== undefined || explanation === undefined) {
      if (isCancellation(failure)) {
        vscode.window.showInformationMessage(t('cancelled', language));
        return;
      }
      const actions = [t('retry', language)];
      if (isModelUnavailable(failure)) {
        actions.push(t('selectOtherModel', language));
      }
      const picked = await vscode.window.showErrorMessage(describeError(failure, language), ...actions);
      if (picked === t('selectOtherModel', language)) {
        await vscode.commands.executeCommand('explainix.selectModel');
        return;
      }
      if (picked) {
        continue;
      }
      return;
    }

    let actionText: string;
    if (previewEnabled) {
      const action = await deps.preview.waitAction();
      if (action.type === 'cancel') {
        return;
      }
      if (action.type === 'regenerate') {
        continue;
      }
      actionText = action.text;
    } else {
      actionText = explanation;
    }
    await insertFileOverview(deps, doc, style, useDoc, language, facts, actionText.trim().length > 0 ? actionText : (explanation ?? ''));
    return;
  }
}

async function insertFileOverview(
  deps: ExplainDeps,
  doc: vscode.TextDocument,
  style: ReturnType<typeof getStyle>,
  useDoc: boolean,
  language: CommentLanguage,
  facts: CodeFacts,
  sourceText: string,
): Promise<void> {
  let cleaned: string;
  try {
    cleaned = cleanupExplanation(sourceText, style);
  } catch {
    vscode.window.showErrorMessage(t('malformedResponse', language));
    return;
  }
  const block = formatCommentBlock({
    explanation: cleaned,
    title: fileOverviewTitle(facts.name ?? ''),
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
      return;
    }
    const request = {
      editor: vscode.window.activeTextEditor,
      selection: new vscode.Selection(0, 0, 0, 0),
      commentBlock: block,
      expectedVersion: doc.version,
      expectedFirstLine: doc.lineAt(0).text,
      style,
    };
    const editor = request.editor;
    if (!editor) {
      return;
    }
    const replaced = await inserter.replace({ ...request, editor }, headerReport.existingBlock);
    if (replaced.outcome === 'inserted') {
      vscode.window.showInformationMessage(t('insertedOk', language));
    } else {
      vscode.window.showWarningMessage(t('docChanged', language));
    }
    return;
  }
  if (headerReport.outcome === 'inserted') {
    vscode.window.showInformationMessage(t('insertedOk', language));
  } else if (headerReport.outcome === 'document_changed') {
    vscode.window.showWarningMessage(t('docChanged', language));
  } else if (headerReport.outcome === 'failed') {
    vscode.window.showErrorMessage(t('insertFailed', language, { message: 'applyEdit returned false' }));
  }
}

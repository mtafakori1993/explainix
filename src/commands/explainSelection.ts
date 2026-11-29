import * as vscode from 'vscode';
import { buildCodeFacts } from '../analysis/CodeAnalyzer';
import { ContextResolver } from '../analysis/ContextResolver';
import { WorkspaceAnalyzer } from '../analysis/WorkspaceAnalyzer';
import { createProvider, type CancelLike } from '../providers/AIProvider';
import { getStyle, useDocStyle } from '../comments/LanguageRegistry';
import { formatCommentBlock } from '../comments/CommentFormatter';
import { CommentInserter } from '../comments/CommentInserter';
import { buildExplanationMessages } from '../prompts/explanationPrompt';
import { parseStructuredExplanation } from '../explanation/parser';
import { serializeForComments } from '../explanation/serialize';
import { readSettings } from '../settings';
import type { SecretManager } from '../security/SecretManager';
import type { PreviewPanel, PreviewMeta } from '../ui/PreviewPanel';
import { t } from '../utils/i18n';
import { cleanupExplanation } from '../utils/markdown';
import { effectiveContextChars } from '../utils/modelCapabilities';
import { logger } from '../utils/logger';
import { describeError, ensureProviderReady, isCancellation, isModelUnavailable, makeTitle, runExclusive } from './shared';
import { KIND_LABELS } from '../types';
import type { CommentLanguage, UsageInfo } from '../types';

export interface ExplainDeps {
  secrets: SecretManager;
  preview: PreviewPanel;
}

/**
 * The core Ctrl+Enter workflow:
 * selection → analyze → staged context → provider → preview → insert above
 * the selection with WorkspaceEdit (one undoable step, selection preserved).
 */
export function createExplainSelectionCommand(deps: ExplainDeps): () => Promise<void> {
  return () => runExclusive(() => explainSelection(deps));
}

async function explainSelection(deps: ExplainDeps): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    vscode.window.showInformationMessage(t('noActiveEditor'));
    return;
  }
  let settings = readSettings();
  const provider = createProvider(settings.runtime, deps.secrets);
  if (!(await ensureProviderReady(settings, deps.secrets))) {
    return;
  }

  const doc = editor.document;
  const sel = editor.selection;
  if (sel.isEmpty) {
    vscode.window.showInformationMessage(t('selectFirst', settings.language));
    return;
  }

  // Expand to full lines so the inserted comments align with the code block.
  const startLine = sel.start.line;
  const endLine =
    sel.end.character === 0 && sel.end.line > sel.start.line ? sel.end.line - 1 : sel.end.line;
  const fullRange = new vscode.Range(startLine, 0, endLine, doc.lineAt(endLine).range.end.character);
  const rawText = doc.getText(fullRange);
  const facts = buildCodeFacts(
    doc.languageId,
    rawText,
    startLine,
    endLine,
    doc.lineAt(startLine).text,
    settings.selection,
  );
  if (facts.truncated) {
    void vscode.window.showInformationMessage(t('largeSelectionNotice', settings.language));
  }

  const style = getStyle(doc.languageId, settings.job.fallbackLinePrefix);
  const useDoc = useDocStyle(style, settings.job.docStyle, facts.kind);
  // Small-context models must not be handed the full configured context.
  const contextSettings = {
    ...settings.context,
    maxContextChars: effectiveContextChars(settings.context.maxContextChars, settings.model),
  };
  const resolver = new ContextResolver(
    new WorkspaceAnalyzer(contextSettings, settings.excludedGlobs),
    contextSettings,
  );
  const inserter = new CommentInserter();

  const fullSelection = () =>
    new vscode.Selection(
      startLine,
      0,
      endLine,
      doc.lineAt(Math.min(endLine, doc.lineCount - 1)).range.end.character,
    );

  for (let guard = 0; guard < 12; guard++) {
    settings = readSettings();
    const language: CommentLanguage = settings.language;
    const previewEnabled = settings.insertMode !== 'direct';
    const cts = new vscode.CancellationTokenSource();
    let explanation: string | undefined;
    let failure: unknown;
    let usage: UsageInfo | undefined;

    const previewMeta: PreviewMeta = {
      entityName: facts.name,
      entityType: KIND_LABELS[language][facts.kind] ?? facts.kind,
      languageName: facts.languageName,
      languageId: doc.languageId,
      title: makeTitle(facts, language),
      indent: facts.indent,
      useDocStyle: useDoc,
      fallbackLinePrefix: settings.job.fallbackLinePrefix,
      docStyle: settings.job.docStyle,
      kind: facts.kind,
      anchorLine: facts.firstLineText,
      source: 'selection',
    };

    if (previewEnabled) {
      deps.preview.beginStream(language, settings.depth, previewMeta);
    }
    deps.preview.setStopHandler(() => cts.cancel());
    logger.debug(`explainSelection: lines=${startLine + 1}..${endLine + 1} chars=${facts.originalCharCount}`);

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
          usage = result.usage;
          // Structured pipeline: raw model output is parsed into the structured
          // explanation; the serialized form feeds the comment formatter.
          explanation = serializeForComments(parseStructuredExplanation(result.text), language);
          if (previewEnabled) {
            deps.preview.finish(result.text, usage, language, previewMeta);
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
      // An unavailable model must never be silently swapped: offer switching
      // to another model explicitly.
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

    // Accept: format the (possibly edited) explanation and insert it.
    const sourceText = actionText.trim().length > 0 ? actionText : (explanation ?? '');
    let cleaned: string;
    try {
      cleaned = cleanupExplanation(sourceText, style);
    } catch {
      vscode.window.showErrorMessage(t('malformedResponse', language));
      continue;
    }
    const block = formatCommentBlock({
      explanation: cleaned,
      title: makeTitle(facts, language),
      style,
      indent: facts.indent,
      useDocStyle: useDoc,
    });

    const request = {
      editor,
      selection: fullSelection(),
      commentBlock: block,
      expectedVersion: doc.version,
      expectedFirstLine: doc.lineAt(startLine).text,
      style,
    };
    let report = await inserter.insert(request);
    if (report.outcome === 'duplicate' && report.existingBlock) {
      const pick = await vscode.window.showInformationMessage(
        t('duplicateExists', language),
        t('replace', language),
        t('cancel', language),
      );
      if (pick === t('replace', language) && report.existingBlock) {
        report = await inserter.replace(request, report.existingBlock);
      } else {
        return;
      }
    }
    if (report.outcome === 'document_changed') {
      const pick = await vscode.window.showWarningMessage(t('docChanged', language), t('retry', language));
      if (pick) {
        return explainSelection(deps); // restart with fresh state
      }
      return;
    }
    if (report.outcome === 'inserted') {
      vscode.window.showInformationMessage(t('insertedOk', language));
    } else if (report.outcome === 'failed') {
      vscode.window.showErrorMessage(t('insertFailed', language, { message: 'applyEdit returned false' }));
    }
    return;
  }
}

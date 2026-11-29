import * as vscode from 'vscode';
import { buildCodeFacts } from '../analysis/CodeAnalyzer';
import { readSettings } from '../settings';
import type { SecretManager } from '../security/SecretManager';
import type { PreviewPanel } from '../ui/PreviewPanel';
import { t } from '../utils/i18n';
import { ensureProviderReady, makeTitle, type QueueSubmitter } from './shared';
import type { JobSpec } from '../queue/types';

export interface ExplainDeps {
  secrets: SecretManager;
  preview: PreviewPanel;
}

/**
 * The core Ctrl+Enter workflow entry: selection → validation → Process Queue.
 * Requests no longer block on a running one — they are enqueued and executed
 * in the background (see src/queue). Execution-time logic lives in
 * src/queue/executor.ts; review/insertion is driven by the QueueController.
 */
export function createExplainSelectionCommand(deps: ExplainDeps, queue: QueueSubmitter): () => Promise<void> {
  return () => submitSelection(deps, queue);
}

async function submitSelection(deps: ExplainDeps, queue: QueueSubmitter): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    vscode.window.showInformationMessage(t('noActiveEditor'));
    return;
  }
  const settings = readSettings();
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

  const title = makeTitle(facts, settings.language);
  const fileName = doc.fileName.split(/[\\/]/).pop() ?? doc.fileName;
  const description = `${fileName} · L${startLine + 1}–L${endLine + 1} · ${settings.language === 'fa' ? 'فارسی' : 'English'} · ${settings.depth}`;

  const spec: JobSpec = {
    kind: 'selection',
    documentUri: doc.uri.toString(),
    range: { startLine, startChar: 0, endLine, endChar: doc.lineAt(endLine).range.end.character },
    anchorText: doc.lineAt(startLine).text,
  };
  await queue.submit({ spec, title, description });
}

import * as vscode from 'vscode';
import { readSettings } from '../settings';
import { t } from '../utils/i18n';
import { ensureProviderReady, type QueueSubmitter } from './shared';
import { type ExplainDeps } from './explainSelection';
import type { JobSpec } from '../queue/types';

/**
 * Explains the whole file: validated and enqueued into the Process Queue;
 * generation runs in the background and the file-overview header is inserted
 * after review (see src/queue).
 */
export function createExplainFileCommand(deps: ExplainDeps, queue: QueueSubmitter): () => Promise<void> {
  return () => submitFile(deps, queue);
}

async function submitFile(deps: ExplainDeps, queue: QueueSubmitter): Promise<void> {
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
  const name = doc.fileName.split(/[\\/]/).pop() ?? doc.fileName;
  const title = name.length > 0 ? `File Overview — ${name}` : 'File Overview';
  const description = `${doc.fileName} · ${settings.language === 'fa' ? 'فارسی' : 'English'} · ${settings.depth}`;

  const spec: JobSpec = {
    kind: 'file',
    documentUri: doc.uri.toString(),
    range: { startLine: 0, startChar: 0, endLine: Math.max(0, doc.lineCount - 1), endChar: 0 },
    anchorText: doc.lineAt(0).text,
  };
  await queue.submit({ spec, title, description });
}

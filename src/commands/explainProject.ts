import * as vscode from 'vscode';
import { readSettings } from '../settings';
import { t } from '../utils/i18n';
import { ensureProviderReady, type QueueSubmitter } from './shared';
import { type ExplainDeps } from './explainSelection';
import type { JobSpec } from '../queue/types';

/**
 * Explains the whole project: validated and enqueued into the Process Queue.
 * The background executor scans the workspace tree, manifests and entry
 * points, then the resulting architecture document is opened on completion.
 */
export function createExplainProjectCommand(deps: ExplainDeps, queue: QueueSubmitter): () => Promise<void> {
  return () => submitProject(deps, queue);
}

async function submitProject(deps: ExplainDeps, queue: QueueSubmitter): Promise<void> {
  const folders = vscode.workspace.workspaceFolders;
  if (!folders || folders.length === 0) {
    vscode.window.showInformationMessage(t('noWorkspaceFolder'));
    return;
  }
  const settings = readSettings();
  if (!(await ensureProviderReady(settings, deps.secrets))) {
    return;
  }
  const title =
    settings.language === 'fa'
      ? `معماری پروژه: ${folders[0].name}`
      : `Project Architecture — ${folders[0].name}`;
  const description = `${folders[0].uri.fsPath} · ${settings.language === 'fa' ? 'فارسی' : 'English'} · ${settings.depth}`;

  const spec: JobSpec = { kind: 'project' };
  await queue.submit({ spec, title, description });
}

import * as vscode from 'vscode';
import { WorkspaceAnalyzer } from '../analysis/WorkspaceAnalyzer';
import { createProvider, type CancelLike } from '../providers/AIProvider';
import { buildProjectMessages } from '../prompts/projectAnalysisPrompt';
import { readSettings } from '../settings';
import { t } from '../utils/i18n';
import { type ExplainDeps } from './explainSelection';
import { describeError, ensureProviderReady, isCancellation, runExclusive } from './shared';
import { logger } from '../utils/logger';
import type { ProjectSummary } from '../types';

/**
 * Explains the whole project: scans the workspace tree, manifests and entry
 * points, then writes the architecture explanation to a Markdown document.
 */
export function createExplainProjectCommand(deps: ExplainDeps): () => Promise<void> {
  return () => runExclusive(() => explainProject(deps));
}

async function explainProject(deps: ExplainDeps): Promise<void> {
  const folders = vscode.workspace.workspaceFolders;
  if (!folders || folders.length === 0) {
    vscode.window.showInformationMessage(t('noWorkspaceFolder'));
    return;
  }
  const settings = readSettings();
  const provider = createProvider(settings.runtime, deps.secrets);
  if (!(await ensureProviderReady(settings, deps.secrets))) {
    return;
  }
  const language = settings.language;
  const analyzer = new WorkspaceAnalyzer(settings.context, settings.excludedGlobs);

  const cts = new vscode.CancellationTokenSource();
  let markdown: string | undefined;
  let failure: unknown;

  await vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title: t('analyzingContext', language), cancellable: true },
    async (_progress, progressToken) => {
      progressToken.onCancellationRequested(() => cts.cancel());
      try {
        const summary: ProjectSummary = await analyzer.scanProject(settings.project);
        const messages = buildProjectMessages(summary, { language, depth: settings.depth });
        const result = await provider.complete({
          messages,
          token: cts.token as unknown as CancelLike,
          stream: settings.runtime.streaming,
          onChunk: (chunk) => logger.debug(`project chunk: ${chunk.length} chars`),
        });
        markdown = result.text.trim();
      } catch (err) {
        failure = err;
      } finally {
        cts.dispose();
      }
    },
  );

  if (failure !== undefined || markdown === undefined || markdown.length === 0) {
    if (isCancellation(failure)) {
      vscode.window.showInformationMessage(t('cancelled', language));
      return;
    }
    vscode.window.showErrorMessage(describeError(failure, language));
    return;
  }

  const title =
    language === 'fa'
      ? `# Explainix — معماری پروژه: ${folders[0].name}`
      : `# Explainix — Project Architecture: ${folders[0].name}`;
  const doc = await vscode.workspace.openTextDocument({
    content: `${title}\n\n${markdown}\n`,
    language: 'markdown',
  });
  await vscode.window.showTextDocument(doc, {
    viewColumn: vscode.ViewColumn.Beside,
    preview: true,
  });
  void deps;
  vscode.window.showInformationMessage(t('projectDone', language));
}

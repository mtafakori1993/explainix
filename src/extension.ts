import * as dns from 'node:dns';
import * as vscode from 'vscode';
import { logger } from './utils/logger';
import { readSettings } from './settings';
import { SecretManager } from './security/SecretManager';
import { createProvider, SECRET_KEY_BY_PROVIDER, PROVIDER_DISPLAY_NAMES } from './providers/AIProvider';
import { PreviewPanel } from './ui/PreviewPanel';
import { ExplainixView } from './ui/ExplainixView';
import { ExplainixStatusBar, pickDepth, pickLanguage, pickProvider } from './ui/LanguageSelector';
import { DecorationController } from './ui/DecorationController';
import { createExplainSelectionCommand, type ExplainDeps } from './commands/explainSelection';
import { createExplainFileCommand } from './commands/explainFile';
import { createExplainProjectCommand } from './commands/explainProject';
import { createCodexLoginCommand } from './commands/codexLogin';
import { setApiKeyFlow, testConnectionFlow } from './commands/shared';
import { syncModelAfterProviderSwitch } from './settings';
import { pickModel } from './ui/ModelSelector';
import { t } from './utils/i18n';
import { QueueController } from './queue/QueueController';

export interface ExplainixApi {
  secrets: SecretManager;
  queue: QueueController;
}

export function activate(context: vscode.ExtensionContext): ExplainixApi {
  // Node 18's fetch has no happy-eyeballs: when DNS answers AAAA first and the
  // machine's IPv6 route is broken, requests die with a bare "fetch failed".
  // Preferring IPv4 at the resolver level avoids that whole failure class.
  try {
    dns.setDefaultResultOrder('ipv4first');
    logger.info('DNS result order set to ipv4first');
  } catch {
    /* older runtimes — the IPv4 fallback in the HTTP client still covers this */
  }
  logger.init();
  logger.setLevel(readSettings().logLevel);
  logger.info('Explainix activating…');

  const secrets = new SecretManager(context);
  const preview = new PreviewPanel(context.extensionUri, {
    onAccept: () => undefined, // acceptance is resolved through waitAction()
    onCancel: () => undefined,
    onRegenerate: () => undefined,
    onDepthChange: async (depth) => {
      await vscode.workspace.getConfiguration('explainix').update('explanationDepth', depth, vscode.ConfigurationTarget.Global);
    },
    onLanguageChange: async (language) => {
      await vscode.workspace.getConfiguration('explainix').update('commentLanguage', language, vscode.ConfigurationTarget.Global);
    },
  });

  const statusBar = new ExplainixStatusBar();
  const decorations = new DecorationController();

  // Process Queue: background execution of explain requests with a persistent,
  // cancelable queue. Explain commands submit here instead of blocking.
  const queue = new QueueController(context, { secrets, preview });
  const deps: ExplainDeps = { secrets, preview };

  const view = new ExplainixView(context.extensionUri, secrets, queue);
  queue.attachView(view);

  // Process-manager badge in the status bar: active + pending request count.
  const queueStatusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 89);
  queueStatusBar.name = 'Explainix Process Manager';
  queue.attachStatusBar(queueStatusBar);

  const registrations: vscode.Disposable[] = [
    queueStatusBar,
    { dispose: () => queue.dispose() },
    vscode.commands.registerCommand('explainix.explainSelection', createExplainSelectionCommand(deps, queue)),
    vscode.commands.registerCommand('explainix.explainFile', createExplainFileCommand(deps, queue)),
    vscode.commands.registerCommand('explainix.explainProject', createExplainProjectCommand(deps, queue)),
    vscode.commands.registerCommand('explainix.showProcesses', () => queue.showProcesses()),
    vscode.commands.registerCommand('explainix.selectLanguage', async () => {
      const language = await pickLanguage();
      if (language) {
        const settings = readSettings();
        vscode.window.showInformationMessage(
          t('languageChanged', language, { language: language === 'fa' ? 'فارسی' : 'English' }),
        );
        logger.info(`commentLanguage=${settings.language}`);
      }
    }),
    vscode.commands.registerCommand('explainix.selectDepth', async () => {
      const depth = await pickDepth();
      if (depth) {
        vscode.window.showInformationMessage(t('depthChanged', readSettings().language, { depth }));
      }
    }),
    vscode.commands.registerCommand('explainix.selectProvider', async () => {
      const provider = await pickProvider();
      if (provider) {
        // Restore this provider's previously selected model into the
        // global mirror (explainix.model) so switching back and forth
        // never loses a per-provider model choice.
        await syncModelAfterProviderSwitch(provider);
        vscode.window.showInformationMessage(
          t('providerChanged', readSettings().language, { provider: PROVIDER_DISPLAY_NAMES[provider] }),
        );
        statusBar.refresh();
        view.refresh();
      }
    }),
    vscode.commands.registerCommand('explainix.selectModel', async () => {
      const settings = readSettings();
      const provider = createProvider(settings.runtime, deps.secrets);
      // Manual-entry examples: only for providers with a stable, officially
      // documented default. Codex CLI and OpenRouter get none — their model
      // sets are discovered dynamically and must not be hardcoded here.
      const example =
        settings.provider === 'openai' ? 'gpt-4o-mini' : settings.provider === 'zai' ? 'glm-4.6' : '';
      const model = await pickModel({ provider, providerId: settings.provider, exampleModelId: example });
      if (model) {
        vscode.window.showInformationMessage(
          t('modelSelected', readSettings().language, {
            provider: PROVIDER_DISPLAY_NAMES[settings.provider],
            model,
          }),
        );
        statusBar.refresh();
        view.refresh();
      }
    }),
    vscode.commands.registerCommand('explainix.testConnection', () => testConnectionFlow(deps.secrets)),
    vscode.commands.registerCommand('explainix.setApiKey', async () => {
      await setApiKeyFlow(secrets);
      view.refresh();
    }),
    vscode.commands.registerCommand('explainix.clearApiKey', async () => {
      const settings = readSettings();
      const provider = await pickProvider();
      const keyName = provider ? SECRET_KEY_BY_PROVIDER[provider] : SECRET_KEY_BY_PROVIDER[settings.provider];
      if (keyName) {
        await secrets.delete(keyName);
        vscode.window.showInformationMessage(t('apiKeyCleared', settings.language));
        logger.info(`API key cleared for provider=${provider ?? settings.provider} (value not logged)`);
      }
      view.refresh();
    }),
    vscode.commands.registerCommand('explainix.showOutput', () => logger.show()),
    vscode.commands.registerCommand('explainix.codexLogin', createCodexLoginCommand()),
    statusBar,
    decorations,
    preview,
  ];

  // Sidebar view registration.
  registrations.push(
    vscode.window.registerWebviewViewProvider('explainix.sidebar', {
      resolveWebviewView: (webviewView) => view.resolveWebviewView(webviewView),
    }),
  );

  // Live reaction to settings changes: language, depth, provider, model, log level.
  // Note: explainix.model takes effect immediately on read (it is the active
  // provider's model); per-provider preferences are written by the selection
  // UIs (Select AI Model / sidebar), so no write-back handler is needed here —
  // an async write-back racing config propagation could persist stale defaults.
  registrations.push(
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (!e.affectsConfiguration('explainix')) {
        return;
      }
      const settings = readSettings();
      logger.setLevel(settings.logLevel);
      logger.info(`settings changed: language=${settings.language} depth=${settings.depth} provider=${settings.provider} model=${settings.model}`);
      statusBar.refresh();
      view.refresh();
    }),
  );

  for (const d of registrations) {
    context.subscriptions.push(d);
  }
  statusBar.refresh();

  logger.info('Explainix activated.');
  return { secrets, queue };
}

export function deactivate(): void {
  logger.info('Explainix deactivated.');
}

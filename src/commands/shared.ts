import * as vscode from 'vscode';
import { PROVIDER_DISPLAY_NAMES, SECRET_KEY_BY_PROVIDER, ProviderError, type SecretReader } from '../providers/AIProvider';
import { pickProvider } from '../ui/LanguageSelector';
import { t } from '../utils/i18n';
import type { AllSettings } from '../settings';
import type { CodeFacts, CommentLanguage } from '../types';
import { KIND_LABELS } from '../types';
import { logger } from '../utils/logger';

/** Secret storage surface that can also write (satisfied by SecretManager). */
export interface SecretWriter extends SecretReader {
  set(key: string, value: string): Promise<void>;
}

let jobBusy = false;

export function isBusy(): boolean {
  return jobBusy;
}

export async function runExclusive<T>(fn: () => Promise<T>): Promise<T | undefined> {
  if (jobBusy) {
    const lang = (await import('../settings')).readSettings().language;
    vscode.window.showInformationMessage(t('busy', lang));
    return undefined;
  }
  jobBusy = true;
  try {
    return await fn();
  } finally {
    jobBusy = false;
  }
}

/** Builds the comment header title, e.g. "Method GetUser" / "تابع GetUser". */
export function makeTitle(facts: CodeFacts, language: CommentLanguage): string {
  const kind = KIND_LABELS[language][facts.kind] ?? facts.kind;
  return facts.name ? `${kind} ${facts.name}` : kind;
}

export function describeError(err: unknown, language: CommentLanguage): string {
  if (err instanceof ProviderError) {
    if (err.code === 'cancelled') {
      return t('cancelled', language);
    }
    if (err.code === 'malformed') {
      return t('malformedResponse', language);
    }
    if (err.code === 'model_unavailable') {
      // Already carries the model id and remediation hint.
      return err.message;
    }
    return t('requestFailed', language, { message: err.message });
  }
  const message = err instanceof Error ? err.message : String(err);
  logger.error('explain failed', err);
  return t('requestFailed', language, { message });
}

export function isCancellation(err: unknown): boolean {
  return err instanceof ProviderError && err.code === 'cancelled';
}

/** True when the configured model itself is unavailable on the provider/plan. */
export function isModelUnavailable(err: unknown): boolean {
  return err instanceof ProviderError && err.code === 'model_unavailable';
}

/**
 * "Test Connection": verifies authentication, connectivity and that the
 * selected model actually responds — with a tiny completion using the exact
 * selected model. Never switches models; failures are classified clearly.
 */
export async function testConnectionFlow(secrets: SecretWriter): Promise<void> {
  const settings = (await import('../settings')).readSettings();
  const language = settings.language;
  const { createProvider } = await import('../providers/AIProvider');
  const provider = createProvider(settings.runtime, secrets);

  if (provider.id !== 'codex-cli' && !(await provider.isConfigured())) {
    const choice = await vscode.window.showWarningMessage(
      t('providerNotConfigured', language, { provider: PROVIDER_DISPLAY_NAMES[settings.provider] }),
      t('chooseProvider', language),
    );
    if (choice) {
      await setApiKeyFlow(secrets);
    }
    return;
  }

  const started = Date.now();
  try {
    const result = await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title: t('testConnectionRunning', language, { provider: provider.displayName, model: provider.currentModel() }),
        cancellable: true,
      },
      async (_progress, token) => {
        const cts = new vscode.CancellationTokenSource();
        token.onCancellationRequested(() => cts.cancel());
        try {
          return await provider.complete({
            messages: [{ role: 'user', content: 'Reply with exactly: OK' }],
            temperature: 0,
            maxTokens: 16,
            token: cts.token as unknown as import('../providers/AIProvider').CancelLike,
            stream: settings.runtime.streaming,
          });
        } finally {
          cts.dispose();
        }
      },
    );
    const elapsed = ((Date.now() - started) / 1000).toFixed(1);
    const tokens = result.usage?.totalTokens !== undefined ? `${result.usage.totalTokens} tokens` : 'ok';
    vscode.window.showInformationMessage(
      t('testConnectionOk', language, {
        provider: provider.displayName,
        model: result.model || provider.currentModel(),
        tokens: `${tokens}, ${elapsed}s`,
      }),
    );
  } catch (err) {
    if (isCancellation(err)) {
      vscode.window.showInformationMessage(t('cancelled', language));
      return;
    }
    if (isModelUnavailable(err)) {
      const other = await vscode.window.showErrorMessage(
        t('testConnectionFailed', language, { message: describeError(err, language) }),
        t('selectOtherModel', language),
      );
      if (other) {
        await vscode.commands.executeCommand('explainix.selectModel');
      }
      return;
    }
    if (err instanceof ProviderError && err.code === 'auth') {
      const setKey = await vscode.window.showErrorMessage(
        t('testConnectionFailed', language, { message: describeError(err, language) }),
        t('chooseProvider', language),
      );
      if (setKey) {
        await setApiKeyFlow(secrets);
      }
      return;
    }
    vscode.window.showErrorMessage(t('testConnectionFailed', language, { message: describeError(err, language) }));
  }
}

/**
 * Ensures the active provider has credentials. If not, guides the user
 * through provider choice and secure key entry. Returns true when ready.
 */
export async function ensureProviderReady(settings: AllSettings, secrets: SecretWriter): Promise<boolean> {
  const { createProvider } = await import('../providers/AIProvider');
  const provider = createProvider(settings.runtime, secrets);
  if (await provider.isConfigured()) {
    return true;
  }
  const language = settings.language;
  const choice = await vscode.window.showWarningMessage(
    t('providerNotConfigured', language, { provider: PROVIDER_DISPLAY_NAMES[settings.provider] }),
    t('chooseProvider', language),
  );
  if (choice === undefined) {
    return false;
  }
  const picked = await pickProvider();
  if (!picked) {
    return false;
  }
  return setApiKeyFlow(secrets);
}

/** Guides the user through the Codex CLI browser login (no API key needed). */
async function handleCodexCliChoice(): Promise<boolean> {
  const language = (await import('../settings')).readSettings().language;
  const login = await vscode.window.showInformationMessage(t('codexNoApiKey', language), t('codexLoginNow', language));
  if (login) {
    await vscode.commands.executeCommand('explainix.codexLogin');
  }
  return false;
}

/** Provider-aware API key entry; the key goes only into SecretStorage. */
export async function setApiKeyFlow(secrets: SecretWriter): Promise<boolean> {
  const settings = (await import('../settings')).readSettings();
  let provider = settings.provider;
  if (provider === 'codex-cli') {
    return handleCodexCliChoice();
  }
  const picked = await pickProvider();
  if (picked) {
    provider = picked;
    if (provider === 'codex-cli') {
      return handleCodexCliChoice();
    }
  }
  const keyName = SECRET_KEY_BY_PROVIDER[provider];
  if (!keyName) {
    return false;
  }
  const key = await vscode.window.showInputBox({
    password: true,
    ignoreFocusOut: true,
    placeHolder: 'sk-… / zai-…',
    prompt: t('enterApiKey', settings.language, { provider: PROVIDER_DISPLAY_NAMES[provider] }),
  });
  if (!key || !key.trim()) {
    return false;
  }
  await secrets.set(keyName, key.trim());
  vscode.window.showInformationMessage(t('apiKeySaved', settings.language));
  logger.info(`API key updated for provider=${provider} (value not logged)`);
  return true;
}

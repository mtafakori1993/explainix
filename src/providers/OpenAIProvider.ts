/**
 * OpenAI-compatible provider.
 *
 * Authentication: standard `Authorization: Bearer <apiKey>` against any
 * OpenAI-compatible endpoint. The key is stored in VS Code SecretStorage.
 *
 * ChatGPT-subscription note: a ChatGPT (Plus/Pro) subscription does *not*
 * include access to the public OpenAI API. See CodexCliProvider for the
 * supported way to use a ChatGPT subscription, and README.md for details.
 */
import type { ModelInfo, ModelListResult, ProviderRuntimeSettings } from '../types';
import {
  ProviderError,
  SECRET_KEY_BY_PROVIDER,
  type AIProvider,
  type CancelLike,
  type CompletionOptions,
  type CompletionResult,
  type SecretReader,
} from './AIProvider';
import { buildChatBody, fetchModels, joinUrl, postChatCompletion } from './httpClient';

/** Models officially offered by the OpenAI API (static fallback list). */
export const OPENAI_CURATED_MODELS: ModelInfo[] = [
  { id: 'gpt-4o-mini', ownedBy: 'openai' },
  { id: 'gpt-4o', ownedBy: 'openai' },
  { id: 'gpt-4.1', ownedBy: 'openai' },
  { id: 'gpt-4.1-mini', ownedBy: 'openai' },
  { id: 'o4-mini', ownedBy: 'openai' },
];

/** Session-level set of models for which we already showed the fallback notice. */
const streamingFallbackNotified = new Set<string>();

export class OpenAIProvider implements AIProvider {
  readonly id = 'openai' as const;
  readonly displayName = 'OpenAI-compatible API';

  constructor(
    private readonly settings: ProviderRuntimeSettings,
    private readonly secrets: SecretReader,
  ) {}

  async isConfigured(): Promise<boolean> {
    const key = await this.secrets.get(SECRET_KEY_BY_PROVIDER.openai ?? '');
    return Boolean(key && key.trim().length > 0);
  }

  async statusText(): Promise<string> {
    const configured = await this.isConfigured();
    return `${this.displayName} — ${this.currentModel()}${configured ? '' : ' (no API key set)'}`;
  }

  currentModel(): string {
    return this.settings.openai.model;
  }

  curatedModels(): ModelInfo[] {
    return OPENAI_CURATED_MODELS;
  }

  async listModels(token: CancelLike): Promise<ModelListResult> {
    const key = await this.secrets.get(SECRET_KEY_BY_PROVIDER.openai ?? '');
    if (!key || !key.trim()) {
      return { models: this.curatedModels(), source: 'unavailable', notice: 'no API key configured — showing the curated OpenAI model list' };
    }
    try {
      const models = await fetchModels({
        url: joinUrl(this.settings.openai.baseUrl, '/models'),
        apiKey: key.trim(),
        timeoutMs: this.settings.openai.requestTimeoutMs,
        token,
        label: 'OpenAI',
      });
      return { models, source: 'dynamic' };
    } catch (err) {
      if (err instanceof ProviderError && err.code === 'auth') {
        throw err; // surface auth failures to the UI
      }
      const notice = err instanceof ProviderError ? err.message : String(err);
      return { models: this.curatedModels(), source: 'unavailable', notice };
    }
  }

  async complete(options: CompletionOptions): Promise<CompletionResult> {
    const key = await this.secrets.get(SECRET_KEY_BY_PROVIDER.openai ?? '');
    if (!key || !key.trim()) {
      throw new ProviderError(
        'not_configured',
        'No OpenAI API key configured. Use "Explainix: Set API Key".',
        undefined,
        false,
      );
    }
    const base = {
      url: joinUrl(this.settings.openai.baseUrl, '/chat/completions'),
      apiKey: key.trim(),
      model: this.settings.openai.model,
      timeoutMs: this.settings.openai.requestTimeoutMs,
      retries: this.settings.maxRetries,
      retryBaseDelayMs: this.settings.retryBaseDelayMs,
      token: options.token,
      label: 'OpenAI',
    };
    const body = (stream: boolean) => buildChatBody(this.settings.openai.model, options.messages, {
      stream,
      temperature: options.temperature ?? this.settings.temperature,
      maxTokens: options.maxTokens ?? this.settings.outputMaxTokens,
    });
    const requestedStream = Boolean(options.stream) && this.settings.streaming;
    try {
      const result = await postChatCompletion({ ...base, body: body(requestedStream), stream: requestedStream, onChunk: options.onChunk });
      return { text: result.text, model: result.model, usage: result.usage, streamed: result.streamed };
    } catch (err) {
      // Models/endpoints that reject streaming must still work: retry once
      // with the SAME model, without streaming. Never a model switch.
      if (requestedStream && isStreamUnsupportedError(err)) {
        notifyStreamingFallback(this.settings.openai.model);
        const result = await postChatCompletion({ ...base, body: body(false), stream: false, onChunk: undefined });
        return { text: result.text, model: result.model, usage: result.usage, streamed: false };
      }
      throw err;
    }
  }

  cancel(): void {
    // postChatCompletion honors the CancellationToken passed via options;
    // the UI cancels through that token, so nothing to do here.
  }
}

/** Detects endpoints/models that reject streaming requests. */
export function isStreamUnsupportedError(err: unknown): boolean {
  if (!(err instanceof ProviderError)) {
    return false;
  }
  if (err.code === 'malformed') {
    return true;
  }
  return err.status === 400 && /stream/i.test(err.message);
}

export function notifyStreamingFallback(model: string): void {
  if (streamingFallbackNotified.has(model)) {
    return;
  }
  streamingFallbackNotified.add(model);
  void import('vscode').then((vscode) =>
    vscode.window.showInformationMessage(
      `The model "${model}" (or its endpoint) does not support streaming — Explainix will use non-streaming requests for it.`,
    ),
  ).catch(() => undefined);
}


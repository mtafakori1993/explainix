/**
 * OpenRouter provider — https://openrouter.ai/api/v1
 *
 * Fully OpenAI-compatible endpoints:
 *   Model discovery:  GET  /models
 *   Chat completions: POST /chat/completions (streaming and non-streaming)
 *   Authentication:   Authorization: Bearer <OPENROUTER_API_KEY>
 *
 * The API key is stored only in VS Code SecretStorage and never appears in
 * logs, errors or frontend messages. Models — free (`:free` suffix) and paid
 * alike — are discovered live from `/models`, including display names,
 * per-token pricing and context limits. Model ids are passed through
 * verbatim; Explainix never rewrites or silently switches models.
 *
 * Optional attribution headers (`HTTP-Referer`, `X-Title`) identify Explainix
 * to OpenRouter's ranking; they carry no secrets.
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
import { isStreamUnsupportedError, notifyStreamingFallback } from './OpenAIProvider';

/** Official OpenRouter API base URL. */
export const OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1';

export class OpenRouterProvider implements AIProvider {
  readonly id = 'openrouter' as const;
  readonly displayName = 'OpenRouter';

  constructor(
    private readonly settings: ProviderRuntimeSettings,
    private readonly secrets: SecretReader,
  ) {}

  async isConfigured(): Promise<boolean> {
    const key = await this.secrets.get(SECRET_KEY_BY_PROVIDER.openrouter ?? '');
    return Boolean(key && key.trim().length > 0);
  }

  async statusText(): Promise<string> {
    const configured = await this.isConfigured();
    return `${this.displayName} — ${this.currentModel()}${configured ? '' : ' (no API key set)'}`;
  }

  currentModel(): string {
    return this.settings.openrouter.model;
  }

  curatedModels(): ModelInfo[] {
    // No static model list: OpenRouter publishes its catalog live and it
    // changes constantly, so the selector is always populated from /models.
    return [];
  }

  async listModels(token: CancelLike): Promise<ModelListResult> {
    const key = await this.secrets.get(SECRET_KEY_BY_PROVIDER.openrouter ?? '');
    if (!key || !key.trim()) {
      throw new ProviderError(
        'not_configured',
        'No OpenRouter API key configured. Use "Explainix: Set API Key" and choose OpenRouter.',
        undefined,
        false,
      );
    }
    // /models is public, but authenticating it verifies the key at the same
    // time — an invalid key surfaces as an auth error before any completion.
    const models = await fetchModels({
      url: joinUrl(this.settings.openrouter.baseUrl, '/models'),
      apiKey: key.trim(),
      timeoutMs: this.settings.openrouter.requestTimeoutMs,
      token,
      label: 'OpenRouter',
      extraHeaders: {
        'HTTP-Referer': 'https://github.com/mtafakori1993/explainix',
        'X-Title': 'Explainix',
      },
    });
    return { models, source: 'dynamic' };
  }

  async complete(options: CompletionOptions): Promise<CompletionResult> {
    const key = await this.secrets.get(SECRET_KEY_BY_PROVIDER.openrouter ?? '');
    if (!key || !key.trim()) {
      throw new ProviderError(
        'not_configured',
        'No OpenRouter API key configured. Use "Explainix: Set API Key" and choose OpenRouter.',
        undefined,
        false,
      );
    }
    if (!this.settings.openrouter.model) {
      throw new ProviderError(
        'not_configured',
        'No OpenRouter model selected. Use "Explainix: Select AI Model" to pick one of the discovered models.',
        undefined,
        false,
      );
    }
    const base = {
      url: joinUrl(this.settings.openrouter.baseUrl, '/chat/completions'),
      apiKey: key.trim(),
      model: this.settings.openrouter.model,
      timeoutMs: this.settings.openrouter.requestTimeoutMs,
      retries: this.settings.maxRetries,
      retryBaseDelayMs: this.settings.retryBaseDelayMs,
      token: options.token,
      label: 'OpenRouter',
      extraHeaders: {
        'HTTP-Referer': 'https://github.com/mtafakori1993/explainix',
        'X-Title': 'Explainix',
      },
    };
    const body = (stream: boolean) => buildChatBody(this.settings.openrouter.model, options.messages, {
      stream,
      temperature: options.temperature ?? this.settings.temperature,
      maxTokens: options.maxTokens ?? this.settings.outputMaxTokens,
    });
    const requestedStream = Boolean(options.stream) && this.settings.streaming;
    try {
      const result = await postChatCompletion({ ...base, body: body(requestedStream), stream: requestedStream, onChunk: options.onChunk });
      return { text: result.text, model: result.model, usage: result.usage, streamed: result.streamed };
    } catch (err) {
      // Models that reject streaming are retried once without streaming on
      // the SAME model — never a model switch.
      if (requestedStream && isStreamUnsupportedError(err)) {
        notifyStreamingFallback(this.settings.openrouter.model);
        const result = await postChatCompletion({ ...base, body: body(false), stream: false, onChunk: undefined });
        return { text: result.text, model: result.model, usage: result.usage, streamed: false };
      }
      throw err;
    }
  }

  cancel(): void {
    // Cancellation flows through the CancellationToken passed to complete().
  }
}

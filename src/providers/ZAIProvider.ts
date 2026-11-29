/**
 * Z.AI GLM Coding Plan provider.
 *
 * Uses the official GLM *Coding Plan* endpoint:
 *   International: https://api.z.ai/api/coding/paas/v4/chat/completions
 *   China mainland: https://open.bigmodel.cn/api/paas/v4  (set via settings)
 *
 * The Coding Plan endpoint is a distinct product from the general Z.AI
 * open platform; the default base URL therefore points at the coding path
 * and the plan's API key is stored in VS Code SecretStorage.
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

/** Official GLM Coding Plan base URL (distinct from the general open platform). */
export const ZAI_CODING_PLAN_BASE_URL = 'https://api.z.ai/api/coding/paas/v4';
/** Default Coding Plan model. */
export const ZAI_CODING_PLAN_DEFAULT_MODEL = 'glm-4.6';

/** Models included with the GLM Coding Plan (static fallback list). */
export const ZAI_CURATED_MODELS: ModelInfo[] = [
  { id: 'glm-4.6', ownedBy: 'z.ai' },
  { id: 'glm-4.5-air', ownedBy: 'z.ai' },
  { id: 'glm-4.5', ownedBy: 'z.ai' },
];

export class ZAIProvider implements AIProvider {
  readonly id = 'zai' as const;
  readonly displayName = 'Z.AI GLM Coding Plan';

  constructor(
    private readonly settings: ProviderRuntimeSettings,
    private readonly secrets: SecretReader,
  ) {}

  async isConfigured(): Promise<boolean> {
    const key = await this.secrets.get(SECRET_KEY_BY_PROVIDER.zai ?? '');
    return Boolean(key && key.trim().length > 0);
  }

  async statusText(): Promise<string> {
    const configured = await this.isConfigured();
    return `${this.displayName} — ${this.currentModel()}${configured ? '' : ' (no API key set)'}`;
  }

  currentModel(): string {
    return this.settings.zai.model;
  }

  curatedModels(): ModelInfo[] {
    return ZAI_CURATED_MODELS;
  }

  async listModels(token: CancelLike): Promise<ModelListResult> {
    const key = await this.secrets.get(SECRET_KEY_BY_PROVIDER.zai ?? '');
    if (!key || !key.trim()) {
      return { models: this.curatedModels(), source: 'unavailable', notice: 'no API key configured — showing the curated GLM Coding Plan model list' };
    }
    try {
      const models = await fetchModels({
        url: joinUrl(this.settings.zai.baseUrl, '/models'),
        apiKey: key.trim(),
        timeoutMs: this.settings.zai.requestTimeoutMs,
        token,
        label: 'Z.AI',
      });
      return { models, source: 'dynamic' };
    } catch (err) {
      if (err instanceof ProviderError && err.code === 'auth') {
        throw err; // surface auth failures to the UI
      }
      const notice = err instanceof ProviderError ? err.message : String(err);
      return {
        models: this.curatedModels(),
        source: err instanceof ProviderError && err.status === 404 ? 'curated' : 'unavailable',
        notice,
      };
    }
  }

  async complete(options: CompletionOptions): Promise<CompletionResult> {
    const key = await this.secrets.get(SECRET_KEY_BY_PROVIDER.zai ?? '');
    if (!key || !key.trim()) {
      throw new ProviderError(
        'not_configured',
        'No Z.AI API key configured. Use "Explainix: Set API Key" and choose Z.AI.',
        undefined,
        false,
      );
    }
    const base = {
      url: joinUrl(this.settings.zai.baseUrl, '/chat/completions'),
      apiKey: key.trim(),
      model: this.settings.zai.model,
      timeoutMs: this.settings.zai.requestTimeoutMs,
      retries: this.settings.maxRetries,
      retryBaseDelayMs: this.settings.retryBaseDelayMs,
      token: options.token,
      label: 'Z.AI',
    };
    const body = (stream: boolean) => buildChatBody(this.settings.zai.model, options.messages, {
      stream,
      temperature: options.temperature ?? this.settings.temperature,
      maxTokens: options.maxTokens ?? this.settings.outputMaxTokens,
    });
    const requestedStream = Boolean(options.stream) && this.settings.streaming;
    try {
      const result = await postChatCompletion({ ...base, body: body(requestedStream), stream: requestedStream, onChunk: options.onChunk });
      return { text: result.text, model: result.model, usage: result.usage, streamed: result.streamed };
    } catch (err) {
      if (requestedStream && isStreamUnsupportedError(err)) {
        notifyStreamingFallback(this.settings.zai.model);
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


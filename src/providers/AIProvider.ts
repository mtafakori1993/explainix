/**
 * Provider abstraction: authentication, model selection, prompt submission,
 * streaming, cancellation, error handling and token-usage reporting.
 *
 * This module and its implementations never import the vscode runtime
 * (types only), so the whole provider layer is unit-testable in plain Node.
 */
import type { CancellationToken } from 'vscode';
import type { ModelInfo, ModelListResult, ProviderId, ProviderRuntimeSettings, UsageInfo } from '../types';
import { OpenAIProvider } from './OpenAIProvider';
import { ZAIProvider } from './ZAIProvider';
import { OpenRouterProvider } from './OpenRouterProvider';
import { CodexCliProvider } from './CodexCliProvider';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

/**
 * Structural subset of vscode.CancellationToken so tests can pass plain stubs.
 */
export interface CancelLike {
  readonly isCancellationRequested: boolean;
  onCancellationRequested(cb: () => unknown): { dispose(): void };
}

export function toCancelLike(token: CancellationToken): CancelLike {
  return token as unknown as CancelLike;
}

export interface CompletionOptions {
  messages: ChatMessage[];
  temperature?: number;
  maxTokens?: number;
  stream?: boolean;
  token: CancelLike;
  onChunk?: (text: string) => void;
}

export interface CompletionResult {
  text: string;
  model: string;
  usage?: UsageInfo;
  streamed: boolean;
}

export type ProviderErrorCode =
  | 'auth'
  | 'rate_limit'
  | 'timeout'
  | 'cancelled'
  | 'malformed'
  | 'network'
  | 'server'
  | 'not_configured'
  | 'model_unavailable'
  | 'unknown';

export class ProviderError extends Error {
  readonly code: ProviderErrorCode;
  readonly status?: number;
  readonly retryable: boolean;

  constructor(code: ProviderErrorCode, message: string, status?: number, retryable = false) {
    super(message);
    this.name = 'ProviderError';
    this.code = code;
    this.status = status;
    this.retryable = retryable;
  }
}

/** Minimal secret access surface (satisfied by SecretManager and test stubs). */
export interface SecretReader {
  get(key: string): Promise<string | undefined>;
}

export interface AIProvider {
  readonly id: ProviderId;
  readonly displayName: string;
  isConfigured(): Promise<boolean>;
  statusText(): Promise<string>;
  /** The model used for requests right now. */
  currentModel(): string;
  /** Statically known models that are officially supported by this provider/plan. */
  curatedModels(): ModelInfo[];
  /**
   * Discovers available models when the provider supports it; falls back to
   * the curated list (source: 'curated' | 'unavailable') otherwise.
   */
  listModels(token: CancelLike): Promise<ModelListResult>;
  complete(options: CompletionOptions): Promise<CompletionResult>;
  /** Aborts the in-flight request, if any. */
  cancel(): void;
}

export const PROVIDER_DISPLAY_NAMES: Record<ProviderId, string> = {
  openai: 'OpenAI-compatible API',
  zai: 'Z.AI GLM Coding Plan',
  openrouter: 'OpenRouter',
  'codex-cli': 'ChatGPT (Codex CLI)',
};

export const SECRET_KEY_BY_PROVIDER: Partial<Record<ProviderId, string>> = {
  openai: 'explainix.openai.apiKey',
  zai: 'explainix.zai.apiKey',
  openrouter: 'explainix.openrouter.apiKey',
};

export function createProvider(settings: ProviderRuntimeSettings, secrets: SecretReader): AIProvider {
  switch (settings.provider) {
    case 'openai':
      return new OpenAIProvider(settings, secrets);
    case 'zai':
      return new ZAIProvider(settings, secrets);
    case 'openrouter':
      return new OpenRouterProvider(settings, secrets);
    case 'codex-cli':
      return new CodexCliProvider(settings);
    default: {
      const never: never = settings.provider;
      throw new ProviderError('unknown', `Unknown provider: ${String(never)}`);
    }
  }
}

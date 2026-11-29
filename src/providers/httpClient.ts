/**
 * Shared HTTP client for OpenAI-compatible chat-completions endpoints.
 * Features: bearer auth, timeout, cancellation, retries with Retry-After
 * support, SSE streaming, usage reporting, and strict response validation.
 *
 * Pure Node (uses global fetch, Node >= 18) — no vscode runtime import.
 */
import * as https from 'node:https';
import type { ModelInfo, ModelPricing, UsageInfo } from '../types';
import { computeDelayMs, parseRetryAfterMs, sleep } from '../utils/retry';
import { ProviderError, type CancelLike } from './AIProvider';

export interface ChatApiRequest {
  url: string;
  apiKey: string;
  model: string;
  body: Record<string, unknown>;
  timeoutMs: number;
  retries: number;
  retryBaseDelayMs: number;
  token: CancelLike;
  stream: boolean;
  onChunk?: (text: string) => void;
  /** Label used in error messages, e.g. "OpenAI". */
  label: string;
  /**
   * Optional non-secret headers (e.g. OpenRouter attribution headers).
   * Never used for credentials — auth always flows through `apiKey`.
   */
  extraHeaders?: Record<string, string>;
  /**
   * Optional PEM CA bundle for the IPv4-only TLS fallback. Internal seam for
   * tests and self-signed corporate endpoints; never persisted anywhere.
   */
  caPem?: string;
}

export interface ChatApiResult {
  text: string;
  model: string;
  usage?: UsageInfo;
  streamed: boolean;
}

export interface DeltaChunk {
  model?: string;
  usage?: UsageInfo;
  content?: string;
}

export function parseChunk(json: unknown): DeltaChunk | undefined {
  if (typeof json !== 'object' || json === null) {
    return undefined;
  }
  const obj = json as Record<string, unknown>;
  const choices = obj.choices;
  let content: string | undefined;
  if (Array.isArray(choices) && choices.length > 0) {
    const first = choices[0] as Record<string, unknown>;
    const delta = first.delta as Record<string, unknown> | undefined;
    const message = first.message as Record<string, unknown> | undefined;
    const deltaContent = delta && typeof delta.content === 'string' ? delta.content : undefined;
    const msgContent = message && typeof message.content === 'string' ? message.content : undefined;
    content = deltaContent ?? msgContent;
  }
  const usageRaw = obj.usage as Record<string, unknown> | undefined;
  const usage: UsageInfo | undefined = usageRaw
    ? {
        promptTokens: typeof usageRaw.prompt_tokens === 'number' ? usageRaw.prompt_tokens : undefined,
        completionTokens: typeof usageRaw.completion_tokens === 'number' ? usageRaw.completion_tokens : undefined,
        totalTokens: typeof usageRaw.total_tokens === 'number' ? usageRaw.total_tokens : undefined,
      }
    : undefined;
  return { model: typeof obj.model === 'string' ? obj.model : undefined, usage, content };
}

async function readSSE(
  body: ReadableStream<Uint8Array>,
  onChunk: (text: string) => void,
  token: CancelLike,
  collect: (chunk: DeltaChunk) => void,
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    for (;;) {
      if (token.isCancellationRequested) {
        throw new ProviderError('cancelled', 'Request cancelled');
      }
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      buffer += decoder.decode(value, { stream: true });
      let idx: number;
      while ((idx = buffer.indexOf('\n\n')) >= 0) {
        const rawEvent = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);
        for (const line of rawEvent.split('\n')) {
          const trimmed = line.trim();
          if (!trimmed.startsWith('data:')) {
            continue;
          }
          const data = trimmed.slice(5).trim();
          if (!data || data === '[DONE]') {
            continue;
          }
          let json: unknown;
          try {
            json = JSON.parse(data);
          } catch {
            throw new ProviderError('malformed', 'Stream contained invalid JSON');
          }
          const chunk = parseChunk(json);
          if (!chunk) {
            continue;
          }
          collect(chunk);
          if (chunk.content) {
            onChunk(chunk.content);
          }
        }
      }
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      /* stream already closed */
    }
  }
}

/**
 * Produces a human-readable reason from a Node fetch failure. The interesting
 * detail (DNS, unreachable route, refused, TLS interception) hides in
 * `error.cause`; a bare "fetch failed" tells the user nothing.
 */
export function describeNetworkCause(err: unknown): string {
  const direct = err instanceof Error ? err : undefined;
  const cause = (err as { cause?: unknown } | null | undefined)?.cause;
  const code =
    cause && typeof cause === 'object' && 'code' in cause
      ? String((cause as { code: unknown }).code)
      : undefined;
  const message =
    cause instanceof Error
      ? cause.message
      : typeof cause === 'string'
        ? cause
        : (direct?.message ?? String(err));
  const hints: string[] = [];
  if (code === 'ENOTFOUND' || /getaddrinfo|Enotfound/i.test(message)) {
    hints.push('DNS lookup failed — check the base URL and your internet connection');
  } else if (code === 'ENETUNREACH' || code === 'EHOSTUNREACH' || code === 'EAFNOSUPPORT') {
    hints.push('no network route — often a broken IPv6 connection; Explainix retries over IPv4 automatically');
  } else if (code === 'ECONNREFUSED') {
    hints.push('connection refused — a firewall or proxy may be blocking the endpoint');
  } else if (code === 'ETIMEDOUT' || code === 'UND_ERR_CONNECT_TIMEOUT') {
    hints.push('connection timed out — firewall/proxy or unstable network');
  } else if (code === 'ECONNRESET' || code === 'UND_ERR_SOCKET') {
    hints.push('connection reset — a proxy/firewall may be intercepting the connection');
  } else if (/CERT|SSL|TLS/i.test(code ?? '') || /certificate|self-signed/i.test(message)) {
    hints.push('TLS/certificate error — a corporate proxy may be re-signing traffic');
  }
  const reason = [code, message].filter(Boolean).join(' ');
  return hints.length > 0 ? `${reason} — ${hints.join('; ')}` : reason;
}

export async function postChatCompletion(req: ChatApiRequest): Promise<ChatApiResult> {
  const maxAttempts = Math.max(1, req.retries + 1);
  let attempt = 0;
  const isHttps = new URL(req.url).protocol === 'https:';

  for (;;) {
    attempt += 1;
    const controller = new AbortController();
    let timedOut = false;
    let cancelDisposer: { dispose(): void } | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const cleanup = (): void => {
      if (timer) {
        clearTimeout(timer);
        timer = undefined;
      }
      cancelDisposer?.dispose();
      cancelDisposer = undefined;
    };

    if (req.token.isCancellationRequested) {
      throw new ProviderError('cancelled', 'Request cancelled');
    }
    cancelDisposer = req.token.onCancellationRequested(() => controller.abort());

    timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, Math.max(1000, req.timeoutMs));

    let response: Response;
    try {
    response = await fetch(req.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${req.apiKey}`,
        Accept: req.stream ? 'text/event-stream' : 'application/json',
        ...(req.extraHeaders ?? {}),
      },
      body: JSON.stringify(req.body),
      signal: controller.signal,
    });
    } catch (err) {
      cleanup();
      if (req.token.isCancellationRequested) {
        throw new ProviderError('cancelled', 'Request cancelled');
      }
      if (timedOut) {
        throw new ProviderError('timeout', `${req.label} request timed out after ${req.timeoutMs} ms`);
      }
      const reason = describeNetworkCause(err);
      if (attempt < maxAttempts) {
        await sleep(computeDelayMs(attempt, undefined, req.retryBaseDelayMs));
        continue;
      }
      // All fetch attempts failed at the network level. Retry once over
      // IPv4-only direct TLS — this recovers the common "fetch failed" case
      // where the machine's IPv6 route is broken while DNS answers AAAA first.
      if (isHttps) {
        return await postViaNodeHttpsIpv4(req, reason);
      }
      throw new ProviderError('network', `${req.label} network error: ${reason}`);
    }

    if (!response.ok) {
      cleanup();
      let errText = '';
      try {
        errText = (await response.text()).slice(0, 400);
      } catch {
        errText = '';
      }
      const status = response.status;
      if (status === 401 || status === 403) {
        throw new ProviderError(
          'auth',
          `${req.label} authentication failed (HTTP ${status}). Check the API key and that it has access to "${req.model}".`,
          status,
          false,
        );
      }
      // Model availability problems must be explicit — Explainix never
      // silently switches models.
      const looksModelProblem =
        status === 404 ||
        (status === 400 && /model/i.test(errText) && /not[_ ]found|unknown|invalid|does not exist|unsupported/i.test(errText));
      if (looksModelProblem) {
        throw new ProviderError(
          'model_unavailable',
          `Model "${req.model}" is not available on ${req.label} (HTTP ${status})${errText ? `: ${errText}` : ''}. Pick another model with "Explainix: Select AI Model".`,
          status,
          false,
        );
      }
      const retryable = status === 429 || status === 408 || (status >= 500 && status <= 599);
      if (retryable && attempt < maxAttempts) {
        const retryAfterMs = parseRetryAfterMs(response.headers.get('retry-after'));
        await sleep(computeDelayMs(attempt, retryAfterMs, req.retryBaseDelayMs));
        continue;
      }
      const code = status === 429 ? 'rate_limit' : 'server';
      throw new ProviderError(
        code,
        `${req.label} request failed (HTTP ${status})${errText ? `: ${errText}` : ''}`,
        status,
        retryable,
      );
    }

    try {
      if (req.stream && response.body) {
        let acc = '';
        let model = req.model;
        let usage: UsageInfo | undefined;
        await readSSE(
          response.body,
          (text) => {
            acc += text;
            req.onChunk?.(text);
          },
          req.token,
          (chunk) => {
            if (chunk.model) {
              model = chunk.model;
            }
            if (chunk.usage) {
              usage = chunk.usage;
            }
          },
        );
        cleanup();
        if (req.token.isCancellationRequested) {
          throw new ProviderError('cancelled', 'Request cancelled');
        }
        if (!acc.trim()) {
          throw new ProviderError('malformed', `${req.label} returned an empty streamed response`);
        }
        return { text: acc, model, usage, streamed: true };
      }

      const raw = await response.text();
      cleanup();
      let json: unknown;
      try {
        json = JSON.parse(raw);
      } catch {
        throw new ProviderError('malformed', `${req.label} returned invalid JSON`);
      }
      const parsed = parseChunk(json);
      const content = parsed?.content;
      if (typeof content !== 'string' || !content.trim()) {
        throw new ProviderError('malformed', `${req.label} returned no content`);
      }
      return { text: content, model: parsed?.model ?? req.model, usage: parsed?.usage, streamed: false };
    } catch (err) {
      cleanup();
      if (req.token.isCancellationRequested && !(err instanceof ProviderError)) {
        throw new ProviderError('cancelled', 'Request cancelled');
      }
      throw err;
    }
  }
}

/** Joins a configurable base URL with a path, tolerating missing/extra slashes. */
export function joinUrl(baseUrl: string, path: string): string {
  const b = baseUrl.replace(/\/+$/, '');
  const p = path.startsWith('/') ? path : `/${path}`;
  return `${b}${p}`;
}

/**
 * Extracts optional model metadata (display name, context length, per-token
 * pricing) from a `/models` list entry. OpenRouter publishes all three;
 * plain OpenAI-compatible endpoints publish none — the result stays
 * undefined-safe.
 */
export function parseModelDetails(entry: Record<string, unknown>): Partial<ModelInfo> {
  const details: Partial<ModelInfo> = {};
  if (typeof entry.name === 'string' && entry.name.trim().length > 0) {
    details.name = entry.name.trim();
  }
  const contextLength = typeof entry.context_length === 'number' && entry.context_length > 0
    ? entry.context_length
    : readNestedNumber(entry.top_provider, 'context_length');
  if (contextLength !== undefined) {
    details.contextLength = contextLength;
  }
  const pricing = parseModelPricing(entry.pricing);
  if (pricing) {
    details.pricing = pricing;
  }
  return details;
}

function readNestedNumber(source: unknown, key: string): number | undefined {
  if (typeof source !== 'object' || source === null) {
    return undefined;
  }
  const value = (source as Record<string, unknown>)[key];
  return typeof value === 'number' && value > 0 ? value : undefined;
}

/** Parses `{ prompt, completion }` per-token price strings/numbers. */
export function parseModelPricing(raw: unknown): ModelPricing | undefined {
  if (typeof raw !== 'object' || raw === null) {
    return undefined;
  }
  const obj = raw as Record<string, unknown>;
  const prompt = asNumber(obj.prompt);
  const completion = asNumber(obj.completion);
  if (prompt === undefined || completion === undefined) {
    return undefined;
  }
  return { prompt, completion };
}

function asNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return undefined;
}

/**
 * Fetches the provider's model list (OpenAI-compatible `GET /models`).
 * Returns the model ids plus optional metadata when the provider publishes
 * it (e.g. OpenRouter names, prices and context limits).
 */
export async function fetchModels(opts: {
  url: string;
  apiKey: string;
  timeoutMs: number;
  token: CancelLike;
  label: string;
  extraHeaders?: Record<string, string>;
}): Promise<ModelInfo[]> {
  const controller = new AbortController();
  let timedOut = false;
  const disposer = opts.token.onCancellationRequested(() => controller.abort());
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, Math.max(1000, opts.timeoutMs));

  try {
    const response = await fetch(opts.url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${opts.apiKey}`,
        Accept: 'application/json',
        ...(opts.extraHeaders ?? {}),
      },
      signal: controller.signal,
    });
    if (!response.ok) {
      let errText = '';
      try {
        errText = (await response.text()).slice(0, 200);
      } catch {
        errText = '';
      }
      if (response.status === 401 || response.status === 403) {
        throw new ProviderError('auth', `${opts.label} authentication failed while listing models (HTTP ${response.status}).`, response.status, false);
      }
      throw new ProviderError('server', `${opts.label} model listing failed (HTTP ${response.status})${errText ? `: ${errText}` : ''}`, response.status, false);
    }
    const raw = await response.text();
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      throw new ProviderError('malformed', `${opts.label} returned invalid JSON while listing models`);
    }
    const data = (json as { data?: unknown })?.data;
    const models: ModelInfo[] = [];
    if (Array.isArray(data)) {
      for (const entry of data) {
        if (typeof entry === 'object' && entry !== null) {
          const obj = entry as Record<string, unknown>;
          const id = obj.id;
          const ownedBy = obj.owned_by;
          if (typeof id === 'string' && id.length > 0) {
            const model: ModelInfo = { id, ownedBy: typeof ownedBy === 'string' ? ownedBy : undefined };
            Object.assign(model, parseModelDetails(obj));
            models.push(model);
          }
        } else if (typeof entry === 'string' && entry.length > 0) {
          models.push({ id: entry });
        }
      }
    }
    if (models.length === 0) {
      throw new ProviderError('malformed', `${opts.label} returned an empty model list`);
    }
    return models;
  } catch (err) {
    if (opts.token.isCancellationRequested) {
      throw new ProviderError('cancelled', 'Request cancelled');
    }
    if (err instanceof ProviderError) {
      throw err;
    }
    if (timedOut) {
      throw new ProviderError('timeout', `${opts.label} model listing timed out after ${opts.timeoutMs} ms`);
    }
    throw new ProviderError('network', `${opts.label} model listing failed: ${describeNetworkCause(err)}`);
  } finally {
    clearTimeout(timer);
    disposer.dispose();
  }
}

/** Builds the OpenAI-compatible chat/completions request body. */
export function buildChatBody(
  model: string,
  messages: { role: string; content: string }[],
  options: { stream: boolean; temperature?: number; maxTokens?: number },
): Record<string, unknown> {
  const body: Record<string, unknown> = {
    model,
    messages,
    stream: options.stream,
  };
  if (typeof options.temperature === 'number') {
    body.temperature = options.temperature;
  }
  if (typeof options.maxTokens === 'number' && options.maxTokens > 0) {
    body.max_tokens = options.maxTokens;
  }
  if (options.stream) {
    // OpenAI-compatible servers ignore unknown fields; GLM supports it too.
    body.stream_options = { include_usage: true };
  }
  return body;
}

/**
 * IPv4-only direct TLS fallback (node:https with `family: 4`). Used when fetch
 * fails at the network level — most commonly on hosts whose IPv6 route is
 * broken while DNS still answers with AAAA records first ("fetch failed").
 */
export async function postViaNodeHttpsIpv4(
  req: ChatApiRequest,
  fetchFailureReason?: string,
): Promise<ChatApiResult> {
  const url = new URL(req.url);
  const payload = JSON.stringify(req.body);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${req.apiKey}`,
    Accept: req.stream ? 'text/event-stream' : 'application/json',
    'Content-Length': String(Buffer.byteLength(payload)),
    ...(req.extraHeaders ?? {}),
  };

  const classifyStatus = (status: number, errText: string): ProviderError => {
    if (status === 401 || status === 403) {
      return new ProviderError(
        'auth',
        `${req.label} authentication failed (HTTP ${status}). Check the API key and that it has access to "${req.model}".`,
        status,
        false,
      );
    }
    const code = status === 429 ? 'rate_limit' : 'server';
    return new ProviderError(
      code,
      `${req.label} request failed (HTTP ${status})${errText ? `: ${errText}` : ''}`,
      status,
      status === 429 || status === 408 || (status >= 500 && status <= 599),
    );
  };

  return await new Promise<ChatApiResult>((resolve, reject) => {
    const request = https.request(
      {
        hostname: url.hostname,
        port: url.port ? Number(url.port) : 443,
        path: `${url.pathname}${url.search}`,
        method: 'POST',
        headers,
        family: 4,
        servername: url.hostname,
        ...(req.caPem ? { ca: [req.caPem] } : {}),
      },
      (response) => {
        const status = response.statusCode ?? 0;
        if (status < 200 || status >= 300) {
          let errText = '';
          response.on('data', (chunk: Buffer) => {
            if (errText.length < 400) {
              errText += chunk.toString('utf8');
            }
          });
          response.on('end', () => reject(classifyStatus(status, errText)));
          response.resume();
          return;
        }

        if (req.stream && (response.headers['content-type'] ?? '').includes('text/event-stream')) {
          const body = new ReadableStream<Uint8Array>({
            start(controller) {
              response.on('data', (chunk: Buffer) => controller.enqueue(new Uint8Array(chunk)));
              response.on('end', () => controller.close());
              response.on('error', (err: Error) => controller.error(err));
            },
            cancel() {
              response.destroy();
            },
          });
          let acc = '';
          let model = req.model;
          let usage: UsageInfo | undefined;
          readSSE(body, (text) => {
            acc += text;
            req.onChunk?.(text);
          }, req.token, (chunk) => {
            if (chunk.model) {
              model = chunk.model;
            }
            if (chunk.usage) {
              usage = chunk.usage;
            }
          })
            .then(() => {
              if (req.token.isCancellationRequested) {
                reject(new ProviderError('cancelled', 'Request cancelled'));
              } else if (!acc.trim()) {
                reject(new ProviderError('malformed', `${req.label} returned an empty streamed response`));
              } else {
                resolve({ text: acc, model, usage, streamed: true });
              }
            })
            .catch(reject);
          return;
        }

        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => {
          try {
            const json: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
            const parsed = parseChunk(json);
            const content = parsed?.content;
            if (typeof content !== 'string' || !content.trim()) {
              reject(new ProviderError('malformed', `${req.label} returned no content`));
              return;
            }
            resolve({ text: content, model: parsed?.model ?? req.model, usage: parsed?.usage, streamed: false });
          } catch {
            reject(new ProviderError('malformed', `${req.label} returned invalid JSON`));
          }
        });
        response.on('error', (err: Error) =>
          reject(new ProviderError('network', `${req.label} IPv4 request failed: ${err.message}`)),
        );
      },
    );

    const disposer = req.token.onCancellationRequested(() => request.destroy());
    request.setTimeout(Math.max(1000, req.timeoutMs), () => {
      request.destroy(new Error(`IPv4 request timed out after ${req.timeoutMs} ms`));
    });
    request.on('error', (err: Error) => {
      disposer.dispose();
      if (req.token.isCancellationRequested) {
        reject(new ProviderError('cancelled', 'Request cancelled'));
        return;
      }
      const detail = describeNetworkCause({ cause: err });
      const context = fetchFailureReason ? ` (fetch also failed: ${fetchFailureReason})` : '';
      reject(new ProviderError('network', `${req.label} IPv4 request failed: ${detail}${context}`));
    });
    request.write(payload);
    request.end();
  });
}

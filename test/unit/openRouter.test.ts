import { strict as assert } from 'node:assert';
import { describe, it, after } from 'mocha';
import { createProvider, ProviderError, SECRET_KEY_BY_PROVIDER } from '../../src/providers/AIProvider';
import { OPENROUTER_BASE_URL, OpenRouterProvider } from '../../src/providers/OpenRouterProvider';
import { formatModelDetails, isFreeModel } from '../../src/utils/modelCapabilities';
import { parseModelDetails } from '../../src/providers/httpClient';
import { startProviderServer, makeToken, jsonCompletion, type TestServer } from './helpers/fakeProviderServer';
import type { ProviderRuntimeSettings } from '../../src/types';

function settings(baseUrl: string, model = ''): ProviderRuntimeSettings {
  return {
    provider: 'openrouter',
    model,
    streaming: true,
    temperature: 0.3,
    maxRetries: 0,
    retryBaseDelayMs: 10,
    outputMaxTokens: 512,
    openai: { baseUrl: 'http://unset', model: 'test-model', requestTimeoutMs: 10000 },
    zai: { baseUrl: 'http://unset', model: 'glm-4.6', requestTimeoutMs: 10000 },
    openrouter: { baseUrl, model, requestTimeoutMs: 10000 },
    codexCli: { path: 'codex', args: ['exec', '-'], model: '', requestTimeoutMs: 10000 },
  };
}

const stubSecrets = (key?: string) => ({ get: async (k: string) => (k === SECRET_KEY_BY_PROVIDER.openrouter ? key : undefined) });

describe('OpenRouter provider', function () {
  this.timeout(15000);
  const servers: TestServer[] = [];

  after(async () => {
    for (const s of servers) {
      await s.close();
    }
  });

  it('uses the official OpenRouter base URL contract', () => {
    assert.equal(OPENROUTER_BASE_URL, 'https://openrouter.ai/api/v1');
    assert.equal(new OpenRouterProvider(settings(OPENROUTER_BASE_URL), stubSecrets('k')).id, 'openrouter');
    const provider = createProvider(settings(OPENROUTER_BASE_URL), stubSecrets('k'));
    assert.equal(provider.displayName, 'OpenRouter');
    // No static model list: the catalog is discovered live.
    assert.equal(provider.curatedModels().length, 0);
  });

  it('rejects completion without a configured API key', async () => {
    const provider = createProvider(settings(OPENROUTER_BASE_URL), stubSecrets(undefined));
    assert.equal(await provider.isConfigured(), false);
    await assert.rejects(
      provider.complete({ messages: [], token: makeToken(), stream: false }),
      (err: unknown) => err instanceof ProviderError && err.code === 'not_configured',
    );
  });

  it('rejects completion without a selected model instead of hardcoding one', async () => {
    const provider = createProvider(settings(OPENROUTER_BASE_URL, ''), stubSecrets('sk-or-test'));
    await assert.rejects(
      provider.complete({ messages: [{ role: 'user', content: 'hi' }], token: makeToken(), stream: false }),
      (err: unknown) => err instanceof ProviderError && err.code === 'not_configured',
    );
  });

  it('discovers models with names, pricing and context limits from /models', async () => {
    let sawAuth = '';
    let sawAttribution = '';
    const s = await startProviderServer((req, res) => {
      sawAuth = String(req.headers.authorization ?? '');
      sawAttribution = String(req.headers['x-title'] ?? '');
      if (req.method === 'GET' && (req.url ?? '').endsWith('/models')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            data: [
              {
                id: 'deepseek/deepseek-chat-v1:free',
                name: 'DeepSeek Chat v1 (free)',
                context_length: 64000,
                pricing: { prompt: '0', completion: '0' },
              },
              {
                id: 'anthropic/claude-sonnet-4.5',
                name: 'Claude Sonnet 4.5',
                context_length: 200000,
                pricing: { prompt: '0.000003', completion: '0.000015' },
              },
              { id: 'plain-model' },
            ],
          }),
        );
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(jsonCompletion('ok'));
    });
    servers.push(s);
    const provider = createProvider(settings(s.url), stubSecrets('sk-or-test'));
    const list = await provider.listModels(makeToken());
    assert.equal(list.source, 'dynamic');
    assert.equal(sawAuth, 'Bearer sk-or-test');
    assert.ok(sawAttribution.length > 0, 'attribution header present (no secrets)');
    assert.equal(list.models.length, 3);
    const free = list.models[0]!;
    assert.equal(free.id, 'deepseek/deepseek-chat-v1:free', 'model ids preserved verbatim');
    assert.equal(free.name, 'DeepSeek Chat v1 (free)');
    assert.equal(free.contextLength, 64000);
    assert.equal(isFreeModel(free), true);
    assert.equal(formatModelDetails(free), 'free · 64k ctx');
    const paid = list.models[1]!;
    assert.equal(paid.contextLength, 200000);
    assert.equal(isFreeModel(paid), false);
    assert.equal(formatModelDetails(paid), '$3/M in · $15/M out · 200k ctx');
    // Plain OpenAI-style entries still parse.
    assert.equal(parseModelDetails({ id: 'plain-model' }).name, undefined);
  });

  it('surfaces auth failures from model discovery', async () => {
    const s = await startProviderServer((_req, res) => {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'No auth credentials found' } }));
    });
    servers.push(s);
    const provider = createProvider(settings(s.url), stubSecrets('bad-key'));
    await assert.rejects(
      provider.listModels(makeToken()),
      (err: unknown) => err instanceof ProviderError && err.code === 'auth',
    );
  });

  it('completes via POST /chat/completions with bearer auth, temperature and max_tokens', async () => {
    let body = '';
    let url = '';
    let auth = '';
    const s = await startProviderServer((req, res, b) => {
      url = String(req.url);
      auth = String(req.headers.authorization ?? '');
      body = b;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(jsonCompletion('// openrouter answer', 'anthropic/claude-sonnet-4.5'));
    });
    servers.push(s);
    const provider = createProvider(settings(s.url, 'anthropic/claude-sonnet-4.5'), stubSecrets('sk-or-test'));
    const result = await provider.complete({
      messages: [{ role: 'user', content: 'explain' }],
      token: makeToken(),
      stream: false,
      temperature: 0.1,
      maxTokens: 128,
    });
    assert.equal(result.text, '// openrouter answer');
    assert.equal(result.model, 'anthropic/claude-sonnet-4.5');
    assert.equal(url, '/chat/completions');
    assert.equal(auth, 'Bearer sk-or-test');
    const parsed = JSON.parse(body) as { model: string; temperature: number; max_tokens: number; stream: boolean };
    assert.equal(parsed.model, 'anthropic/claude-sonnet-4.5');
    assert.equal(parsed.temperature, 0.1);
    assert.equal(parsed.max_tokens, 128);
    assert.equal(parsed.stream, false);
  });

  it('streams SSE responses and falls back to non-streaming on the SAME model', async () => {
    const seen: boolean[] = [];
    let sawModel: string | undefined;
    const s = await startProviderServer((req, res, b) => {
      const parsed = JSON.parse(b) as { stream: boolean; model: string };
      seen.push(parsed.stream);
      sawModel = parsed.model;
      if (parsed.stream) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'streaming is not supported for this model' } }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(jsonCompletion('// non-streamed'));
    });
    servers.push(s);
    const provider = createProvider(settings(s.url, 'm'), stubSecrets('k'));
    const chunks: string[] = [];
    const result = await provider.complete({
      messages: [{ role: 'user', content: 'hi' }],
      token: makeToken(),
      stream: true,
      onChunk: (c) => chunks.push(c),
    });
    assert.equal(result.streamed, false);
    assert.deepEqual(seen, [true, false], 'one stream attempt, one non-streamed retry');
    assert.equal(sawModel, 'm', 'model never changes on stream fallback');
  });

  it('classifies unknown models as model_unavailable without retrying', async () => {
    let hits = 0;
    const s = await startProviderServer((_req, res) => {
      hits += 1;
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'No endpoints found matching model "nope/x"' } }));
    });
    servers.push(s);
    const provider = createProvider(settings(s.url, 'nope/x'), stubSecrets('k'));
    await assert.rejects(
      provider.complete({ messages: [{ role: 'user', content: 'hi' }], token: makeToken(), stream: false }),
      (err: unknown) => err instanceof ProviderError && err.code === 'model_unavailable',
    );
    assert.equal(hits, 1);
  });

  it('handles rate limits with the standard classification', async () => {
    const s = await startProviderServer((_req, res) => {
      res.writeHead(429, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'Rate limit exceeded' } }));
    });
    servers.push(s);
    const provider = createProvider(settings(s.url, 'm'), stubSecrets('k'));
    await assert.rejects(
      provider.complete({ messages: [{ role: 'user', content: 'hi' }], token: makeToken(), stream: false }),
      (err: unknown) => err instanceof ProviderError && err.code === 'rate_limit' && err.retryable,
    );
  });
});

import { strict as assert } from 'node:assert';
import { describe, it, after } from 'mocha';
import { joinUrl, buildChatBody, parseChunk } from '../../src/providers/httpClient';
import { extractCodexOutput } from '../../src/providers/CodexCliProvider';
import { createProvider, ProviderError } from '../../src/providers/AIProvider';
import { ZAI_CODING_PLAN_BASE_URL } from '../../src/providers/ZAIProvider';
import { startProviderServer, makeToken, jsonCompletion, type TestServer } from './helpers/fakeProviderServer';

function settings(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    provider: 'openai' as const,
    model: '',
    streaming: true,
    temperature: 0.3,
    maxRetries: 0,
    retryBaseDelayMs: 10,
    outputMaxTokens: 512,
    openai: { baseUrl: 'http://unset', model: 'test-model', requestTimeoutMs: 10000 },
    zai: { baseUrl: 'http://unset', model: 'glm-4.6', requestTimeoutMs: 10000 },
    openrouter: { baseUrl: 'http://unset', model: '', requestTimeoutMs: 10000 },
    codexCli: { path: 'codex', args: ['exec', '-'], model: '', requestTimeoutMs: 10000 },
    ...overrides,
  };
}

const stubSecrets = (key?: string) => ({ get: async (_k: string) => key });

describe('provider plumbing', () => {
  it('joinUrl tolerates slash variations', () => {
    assert.equal(joinUrl('https://api.example.com/v1', '/chat/completions'), 'https://api.example.com/v1/chat/completions');
    assert.equal(joinUrl('https://api.example.com/v1/', 'chat/completions'), 'https://api.example.com/v1/chat/completions');
  });

  it('buildChatBody includes stream options and token limits', () => {
    const body = buildChatBody('m', [{ role: 'user', content: 'hi' }], {
      stream: true,
      temperature: 0.2,
      maxTokens: 1000,
    });
    assert.equal(body.stream, true);
    assert.deepEqual(body.stream_options, { include_usage: true });
    assert.equal(body.max_tokens, 1000);
    assert.equal(body.temperature, 0.2);
  });

  it('parseChunk reads delta, message and usage', () => {
    const delta = parseChunk({ choices: [{ delta: { content: 'abc' } }], model: 'm' });
    assert.equal(delta?.content, 'abc');
    const msg = parseChunk({ choices: [{ message: { content: 'xyz' } }], usage: { total_tokens: 7 } });
    assert.equal(msg?.content, 'xyz');
    assert.equal(msg?.usage?.totalTokens, 7);
    assert.equal(parseChunk('nope'), undefined);
    assert.equal(parseChunk({ choices: [] })?.content, undefined);
  });
});

describe('extractCodexOutput', () => {
  it('passes plain stdout through', () => {
    assert.equal(extractCodexOutput('// explained\n// line2', false), '// explained\n// line2');
    assert.equal(extractCodexOutput('', false), '');
  });

  it('parses JSONL agent messages in --json mode', () => {
    const stdout = [
      '{"type":"item.started","item":{"type":"reasoning","text":"thinking"}}',
      '{"type":"item.completed","item":{"type":"agent_message","text":"// answer line 1"}}',
      '{"type":"item.completed","item":{"type":"agent_message","text":"// answer line 2"}}',
      'not json at all',
    ].join('\n');
    assert.equal(extractCodexOutput(stdout, true), '// answer line 1\n// answer line 2');
  });

  it('falls back to raw stdout when no agent events are found', () => {
    const stdout = '{"type":"turn.completed"}\nplain fallback text';
    assert.equal(extractCodexOutput(stdout, true), '{"type":"turn.completed"}\nplain fallback text');
  });
});

describe('OpenAI-compatible and Z.AI providers (fake server)', function () {
  this.timeout(15000);
  const servers: TestServer[] = [];

  after(async () => {
    for (const s of servers) {
      await s.close();
    }
  });

  it('OpenAIProvider posts bearer auth and returns completion', async () => {
    let sawAuth = '';
    const s = await startProviderServer((req, res, body) => {
      sawAuth = String(req.headers.authorization ?? '');
      const parsed = JSON.parse(body) as { model: string; messages: { role: string }[] };
      assert.equal(parsed.model, 'test-model');
      assert.equal(parsed.messages[0]!.role, 'system');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(jsonCompletion('// from fake openai'));
    });
    servers.push(s);
    const provider = createProvider(
      settings({ openai: { baseUrl: s.url, model: 'test-model', requestTimeoutMs: 10000 } }),
      stubSecrets('sk-test'),
    );
    const result = await provider.complete({
      messages: [{ role: 'system', content: 'sys' }, { role: 'user', content: 'code' }],
      token: makeToken(),
      stream: false,
    });
    assert.equal(result.text, '// from fake openai');
    assert.equal(sawAuth, 'Bearer sk-test');
    assert.equal(await provider.isConfigured(), true);
  });

  it('Z.AI provider defaults to the official Coding Plan endpoint shape', async () => {
    const provider = createProvider(
      settings({ provider: 'zai', zai: { baseUrl: ZAI_CODING_PLAN_BASE_URL, model: 'glm-4.6', requestTimeoutMs: 10000 } }),
      stubSecrets('zai-key'),
    );
    assert.equal(await provider.isConfigured(), true);
    // Endpoint path contract: coding plan base + /chat/completions
    assert.equal(`${ZAI_CODING_PLAN_BASE_URL}/chat/completions`, 'https://api.z.ai/api/coding/paas/v4/chat/completions');
  });

  it('raises not_configured when the secret key is missing', async () => {
    const provider = createProvider(settings(), stubSecrets(undefined));
    assert.equal(await provider.isConfigured(), false);
    await assert.rejects(
      provider.complete({ messages: [], token: makeToken(), stream: false }),
      (err: unknown) => err instanceof ProviderError && err.code === 'not_configured',
    );
  });

  it('discovers models dynamically when the endpoint supports it', async () => {
    const s = await startProviderServer((req, res) => {
      if (req.method === 'GET' && (req.url ?? '').endsWith('/models')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ data: [{ id: 'gpt-4o-mini', owned_by: 'openai' }, { id: 'gpt-4o' }] }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(jsonCompletion('ok'));
    });
    servers.push(s);
    const provider = createProvider(
      settings({ openai: { baseUrl: s.url, model: 'gpt-4o-mini', requestTimeoutMs: 10000 } }),
      stubSecrets('sk-test'),
    );
    const list = await provider.listModels(makeToken());
    assert.equal(list.source, 'dynamic');
    assert.deepEqual(list.models.map((m) => m.id), ['gpt-4o-mini', 'gpt-4o']);
    assert.equal(provider.currentModel(), 'gpt-4o-mini');
    assert.ok(provider.curatedModels().length >= 3);
  });

  it('falls back to the curated Coding Plan list when discovery is unsupported', async () => {
    const s = await startProviderServer((_req, res) => {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'not found' } }));
    });
    servers.push(s);
    const provider = createProvider(
      settings({ provider: 'zai', zai: { baseUrl: s.url, model: 'glm-4.6', requestTimeoutMs: 10000 } }),
      stubSecrets('zai-key'),
    );
    const list = await provider.listModels(makeToken());
    assert.equal(list.source, 'curated');
    assert.ok((list.notice ?? '').length > 0, 'a notice explains why discovery failed');
    assert.ok(list.models.some((m) => m.id === 'glm-4.6'), 'curated list contains glm-4.6');
  });

  it('surfaces auth failures from model discovery instead of hiding them', async () => {
    const s = await startProviderServer((_req, res) => {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'bad key' } }));
    });
    servers.push(s);
    const provider = createProvider(
      settings({ openai: { baseUrl: s.url, model: 'test-model', requestTimeoutMs: 10000 } }),
      stubSecrets('sk-bad'),
    );
    await assert.rejects(
      provider.listModels(makeToken()),
      (err: unknown) => err instanceof ProviderError && err.code === 'auth',
    );
  });

  it('classifies unknown models as model_unavailable without retrying or switching', async () => {
    let hits = 0;
    const s = await startProviderServer((_req, res) => {
      hits += 1;
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: "The model 'nope' does not exist" } }));
    });
    servers.push(s);
    const provider = createProvider(
      settings({ openai: { baseUrl: s.url, model: 'nope', requestTimeoutMs: 10000 } }),
      stubSecrets('sk-test'),
    );
    await assert.rejects(
      provider.complete({ messages: [{ role: 'user', content: 'hi' }], token: makeToken(), stream: false }),
      (err: unknown) => err instanceof ProviderError && err.code === 'model_unavailable',
    );
    assert.equal(hits, 1, 'no retry storm for model errors');
  });

  it('retries without streaming on the SAME model when streaming is unsupported', async () => {
    const seenStreams: boolean[] = [];
    const s = await startProviderServer((req, res, body) => {
      const parsed = JSON.parse(body) as { stream: boolean; model: string };
      seenStreams.push(parsed.stream);
      assert.equal(parsed.model, 'test-model', 'the model never changes');
      if (parsed.stream) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'streaming is not supported for this model' } }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(jsonCompletion('// non-streamed answer'));
    });
    servers.push(s);
    const provider = createProvider(
      settings({ openai: { baseUrl: s.url, model: 'test-model', requestTimeoutMs: 10000 } }),
      stubSecrets('sk-test'),
    );
    const result = await provider.complete({
      messages: [{ role: 'user', content: 'hi' }],
      token: makeToken(),
      stream: true,
    });
    assert.equal(result.streamed, false);
    assert.equal(result.text, '// non-streamed answer');
    assert.deepEqual(seenStreams, [true, false], 'one stream attempt, one non-streamed retry');
  });
});

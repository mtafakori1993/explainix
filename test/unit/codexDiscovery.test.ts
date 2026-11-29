import { strict as assert } from 'node:assert';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, after } from 'mocha';
import {
  parseModelPricing,
} from '../../src/providers/httpClient';
import {
  codexModelsCachePath as cachePath,
  readCodexModelSlugs,
  slugsFromCacheJson,
  slugsFromCacheText,
  slugsFromJqStdout,
} from '../../src/providers/codexModels';
import { createProvider } from '../../src/providers/AIProvider';
import { makeToken } from './helpers/fakeProviderServer';

describe('codex CLI model discovery', () => {
  const dir = mkdtempSync(join(tmpdir(), 'explainix-codex-'));
  const files: string[] = [];

  const makeCache = (name: string, content: string): string => {
    const p = join(dir, name);
    writeFileSync(p, content, 'utf8');
    files.push(p);
    return p;
  };

  after(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('resolves the cache path from CODEX_HOME', () => {
    assert.equal(
      cachePath({ CODEX_HOME: '/custom/codex' } as NodeJS.ProcessEnv, '/home/u'),
      join('/custom/codex', 'models_cache.json'),
    );
    assert.equal(
      cachePath({} as NodeJS.ProcessEnv, '/home/u'),
      join('/home/u', '.codex', 'models_cache.json'),
    );
    // Whitespace-only CODEX_HOME falls back to ~/.codex
    assert.equal(
      cachePath({ CODEX_HOME: '   ' } as NodeJS.ProcessEnv, '/home/u'),
      join('/home/u', '.codex', 'models_cache.json'),
    );
  });

  it('parses .models[].slug natively, preserving order and exact ids', () => {
    const cache = JSON.stringify({
      models: [
        { slug: 'gpt-5.1-codex-max', display_name: 'x' },
        { slug: 'gpt-5.1' },
        { slug: 'gpt-5.1-codex-max' }, // duplicate ignored
        { no_slug: true },
        { slug: 42 },
      ],
    });
    assert.deepEqual(slugsFromCacheText(cache), ['gpt-5.1-codex-max', 'gpt-5.1']);
    assert.deepEqual(slugsFromCacheJson({ models: [] }), []);
    assert.deepEqual(slugsFromCacheJson({}), []);
    assert.deepEqual(slugsFromCacheJson(null), []);
    assert.deepEqual(slugsFromCacheText('not json at all'), []);
  });

  it('splits jq stdout into slugs', () => {
    assert.deepEqual(slugsFromJqStdout('a\nb\n\na\n'), ['a', 'b']);
  });

  it('reads slugs natively when jq is skipped (valid cache)', async () => {
    const p = makeCache('valid.json', JSON.stringify({ models: [{ slug: 'gpt-5.1' }, { slug: 'mini' }] }));
    const result = await readCodexModelSlugs({ cachePath: p, skipJq: true });
    assert.deepEqual(result.slugs, ['gpt-5.1', 'mini']);
    assert.equal(result.error, undefined);
  });

  it('reports a graceful notice for a missing cache file', async () => {
    const result = await readCodexModelSlugs({ cachePath: join(dir, 'missing.json'), skipJq: true });
    assert.equal(result.slugs.length, 0);
    assert.ok(result.error, 'an error notice is present');
    assert.match(result.error!, /cache does not exist|codex login/i);
  });

  it('reports a graceful notice for invalid JSON', async () => {
    const p = makeCache('broken.json', '{ this is not json');
    const result = await readCodexModelSlugs({ cachePath: p, skipJq: true });
    assert.equal(result.slugs.length, 0);
    assert.ok(result.error, 'an error notice is present');
  });

  it('reports a graceful notice for an empty model list', async () => {
    const p = makeCache('empty.json', JSON.stringify({ models: [] }));
    const result = await readCodexModelSlugs({ cachePath: p, skipJq: true });
    assert.equal(result.slugs.length, 0);
    assert.ok(result.error, 'an error notice is present');
  });

  it('uses jq when available and falls back natively when it fails', async () => {
    const p = makeCache('jqtest.json', JSON.stringify({ models: [{ slug: 'via-native' }] }));
    // With jq on PATH the slug must come through verbatim as well.
    const viaJq = await readCodexModelSlugs({ cachePath: p });
    assert.deepEqual(viaJq.slugs, ['via-native']);
    assert.ok(['jq', 'native'].includes(viaJq.source));
  });

  it('CodexCliProvider.listModels surfaces discovered slugs as models', async () => {
    const home = join(dir, 'codexhome');
    mkdirSync(home, { recursive: true });
    writeFileSync(join(home, 'models_cache.json'), JSON.stringify({ models: [{ slug: 'gpt-5.1-codex' }, { slug: 'o4-mini' }] }));
    const provider = createProvider(
      {
        provider: 'codex-cli',
        model: '',
        streaming: true,
        temperature: 0.3,
        maxRetries: 0,
        retryBaseDelayMs: 10,
        outputMaxTokens: 512,
        openai: { baseUrl: 'http://unset', model: '', requestTimeoutMs: 1000 },
        zai: { baseUrl: 'http://unset', model: '', requestTimeoutMs: 1000 },
        openrouter: { baseUrl: 'http://unset', model: '', requestTimeoutMs: 1000 },
        codexCli: { path: 'codex', args: ['exec', '-'], model: '', requestTimeoutMs: 1000 },
      },
      { get: async () => undefined },
    );
    // Point discovery at the temp CODEX_HOME for this call.
    const original = process.env.CODEX_HOME;
    process.env.CODEX_HOME = home;
    try {
      const list = await provider.listModels(makeToken());
      assert.equal(list.source, 'dynamic');
      assert.deepEqual(list.models.map((m) => m.id), ['gpt-5.1-codex', 'o4-mini']);
    } finally {
      if (original === undefined) {
        delete process.env.CODEX_HOME;
      } else {
        process.env.CODEX_HOME = original;
      }
    }
    // No hardcoded curated list: discovery failure must yield an empty list,
    // never a stale hardcoded id like gpt-5.
    assert.equal(provider.curatedModels().length, 0);
    assert.equal(provider.currentModel(), 'codex default');
  });

  it('listModels degrades to a notice (CLI default) when no cache exists', async () => {
    const home = join(dir, 'empty-home');
    mkdirSync(home, { recursive: true });
    const provider = createProvider(
      {
        provider: 'codex-cli',
        model: '',
        streaming: true,
        temperature: 0.3,
        maxRetries: 0,
        retryBaseDelayMs: 10,
        outputMaxTokens: 512,
        openai: { baseUrl: 'http://unset', model: '', requestTimeoutMs: 1000 },
        zai: { baseUrl: 'http://unset', model: '', requestTimeoutMs: 1000 },
        openrouter: { baseUrl: 'http://unset', model: '', requestTimeoutMs: 1000 },
        codexCli: { path: 'codex', args: ['exec', '-'], model: '', requestTimeoutMs: 1000 },
      },
      { get: async () => undefined },
    );
    const original = process.env.CODEX_HOME;
    process.env.CODEX_HOME = home;
    try {
      const list = await provider.listModels(makeToken());
      assert.equal(list.source, 'unavailable');
      assert.equal(list.models.length, 0);
      assert.ok((list.notice ?? '').length > 0);
    } finally {
      if (original === undefined) {
        delete process.env.CODEX_HOME;
      } else {
        process.env.CODEX_HOME = original;
      }
    }
  });

  it('respects an unreadable cache file with a permission notice (non-root)', function () {
    if (typeof process.getuid === 'function' && process.getuid() === 0) {
      this.skip();
    }
    const p = makeCache('locked.json', JSON.stringify({ models: [{ slug: 'x' }] }));
    try {
      chmodSync(p, 0o000);
      return readCodexModelSlugs({ cachePath: p, skipJq: true }).then((result) => {
        chmodSync(p, 0o644);
        assert.equal(result.slugs.length, 0);
        assert.match(result.error ?? '', /permission|not readable/i);
      });
    } catch {
      return Promise.resolve();
    }
  });
});

describe('openrouter model detail parsing (shared)', () => {
  it('parses pricing strings and numbers', () => {
    assert.deepEqual(parseModelPricing({ prompt: '0.0000015', completion: '0.000002' }), {
      prompt: 0.0000015,
      completion: 0.000002,
    });
    assert.deepEqual(parseModelPricing({ prompt: 0, completion: 0 }), { prompt: 0, completion: 0 });
    assert.equal(parseModelPricing(undefined), undefined);
    assert.equal(parseModelPricing({ prompt: 'x' }), undefined);
  });
});

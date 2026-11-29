import { strict as assert } from 'node:assert';
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer as createHttpsServer, type Server as HttpsServer } from 'node:https';
import { describe, it, after } from 'mocha';
import { postChatCompletion, describeNetworkCause } from '../../src/providers/httpClient';
import { ProviderError } from '../../src/providers/AIProvider';
import { startProviderServer, makeToken, jsonCompletion, type TestServer } from './helpers/fakeProviderServer';

const BASE_REQ = {
  apiKey: 'test-key',
  model: 'test-model',
  retries: 0,
  retryBaseDelayMs: 10,
  timeoutMs: 10000,
  label: 'Fake',
};

/** Generates a throwaway self-signed certificate for the TLS fallback test. */
function generateSelfSignedCert(dir: string): Promise<{ certPem: string; keyPem: string }> {
  const certPath = join(dir, 'cert.pem');
  const keyPath = join(dir, 'key.pem');
  return new Promise((resolve, reject) => {
    execFile(
      'openssl',
      [
        'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-batch',
        '-keyout', keyPath, '-out', certPath, '-days', '2',
        '-addext', 'subjectAltName=IP:127.0.0.1,DNS:localhost',
      ],
      (err) => {
        if (err) {
          reject(err);
          return;
        }
        resolve({ certPem: readFileSync(certPath, 'utf8'), keyPem: readFileSync(keyPath, 'utf8') });
      },
    );
  });
}

function startHttpsServer(certPem: string, keyPem: string, body: string): Promise<{ url: string; close(): Promise<void> }> {
  return new Promise((resolve) => {
    const server: HttpsServer = createHttpsServer({ cert: certPem, key: keyPem }, (_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(body);
    });
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address !== null ? address.port : 0;
      resolve({
        url: `https://127.0.0.1:${port}`,
        close: () =>
          new Promise((done) => {
            server.closeAllConnections();
            server.close(() => done());
          }),
      });
    });
  });
}

describe('postChatCompletion against a local HTTP server', function () {
  this.timeout(20000);
  const servers: TestServer[] = [];
  const start = async (handler: Parameters<typeof startProviderServer>[0]) => {
    const s = await startProviderServer(handler);
    servers.push(s);
    return s;
  };

  after(async () => {
    for (const s of servers) {
      await s.close();
    }
  });

  it('returns text, model and usage for a plain JSON completion', async () => {
    const s = await start((req, res) => {
      assert.ok(req.url!.endsWith('/chat/completions'));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(jsonCompletion('// سلام، این یک توضیح است'));
    });
    const result = await postChatCompletion({
      ...BASE_REQ,
      url: `${s.url}/chat/completions`,
      body: { model: 'test-model', messages: [] },
      token: makeToken(),
      stream: false,
    });
    assert.equal(result.text, '// سلام، این یک توضیح است');
    assert.equal(result.model, 'fake-1');
    assert.equal(result.usage?.totalTokens, 15);
    assert.equal(result.streamed, false);
  });

  it('streams SSE chunks through onChunk and assembles the text', async () => {
    const s = await start((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      const parts = ['توضیح ', 'گام ', 'به گام'];
      let i = 0;
      const timer = setInterval(() => {
        if (i < parts.length) {
          res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: parts[i] } }] })}\n\n`);
          i++;
        } else {
          res.write('data: [DONE]\n\n');
          clearInterval(timer);
          res.end();
        }
      }, 10);
    });
    const chunks: string[] = [];
    const result = await postChatCompletion({
      ...BASE_REQ,
      url: `${s.url}/v1/chat`,
      body: {},
      token: makeToken(),
      stream: true,
      onChunk: (c) => chunks.push(c),
    });
    assert.equal(result.text, 'توضیح گام به گام');
    assert.equal(chunks.join(''), result.text);
    assert.equal(result.streamed, true);
  });

  it('classifies 401 as an auth error and does not retry', async () => {
    const s = await start((_req, res) => {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'bad key' } }));
    });
    await assert.rejects(
      postChatCompletion({ ...BASE_REQ, url: `${s.url}/chat/completions`, body: {}, token: makeToken(), stream: false }),
      (err: unknown) => err instanceof ProviderError && err.code === 'auth' && err.status === 401,
    );
    assert.ok(s.hits()[0]!.includes('x1'), `single hit: ${s.hits()}`);
  });

  it('retries 429 honoring Retry-After, then succeeds', async () => {
    const s = await start((_req, res, _body, hit) => {
      if (hit === 1) {
        res.writeHead(429, { 'Content-Type': 'application/json', 'Retry-After': '0' });
        res.end(JSON.stringify({ error: 'rate limited' }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(jsonCompletion('ok'));
    });
    const result = await postChatCompletion({
      ...BASE_REQ,
      retries: 2,
      url: `${s.url}/chat/completions`,
      body: {},
      token: makeToken(),
      stream: false,
    });
    assert.equal(result.text, 'ok');
    assert.ok(s.hits()[0]!.includes('x2'), `two hits: ${s.hits()}`);
  });

  it('detects malformed JSON and empty choices', async () => {
    const bad = await start((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('this is not json');
    });
    await assert.rejects(
      postChatCompletion({ ...BASE_REQ, url: `${bad.url}/x`, body: {}, token: makeToken(), stream: false }),
      (err: unknown) => err instanceof ProviderError && err.code === 'malformed',
    );

    const empty = await start((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ choices: [] }));
    });
    await assert.rejects(
      postChatCompletion({ ...BASE_REQ, url: `${empty.url}/x`, body: {}, token: makeToken(), stream: false }),
      (err: unknown) => err instanceof ProviderError && err.code === 'malformed',
    );
  });

  it('times out when the server stalls', async () => {
    const s = await start((_req, res) => {
      setTimeout(() => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{}');
      }, 2500);
    });
    await assert.rejects(
      postChatCompletion({ ...BASE_REQ, url: `${s.url}/x`, body: {}, token: makeToken(), stream: false, timeoutMs: 1000 }),
      (err: unknown) => err instanceof ProviderError && err.code === 'timeout',
    );
  });

  it('propagates cancellation during a stream', async () => {
    const s = await start((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      const timer = setInterval(() => {
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'x' } }] })}\n\n`);
      }, 30);
      res.on('close', () => clearInterval(timer));
    });
    const t = makeToken();
    setTimeout(() => t.cancel(), 250);
    await assert.rejects(
      postChatCompletion({ ...BASE_REQ, url: `${s.url}/x`, body: {}, token: t, stream: true }),
      (err: unknown) => err instanceof ProviderError && err.code === 'cancelled',
    );
  });

  it('surfaces the underlying cause code instead of a bare "fetch failed"', async () => {
    // Grab a port that is guaranteed to be free: bind, read it, release it.
    // Connecting then fails with ECONNREFUSED at the TCP level.
    const free = await start((_req, res) => {
      res.writeHead(200);
      res.end();
    });
    const port = Number(free.url.split(':').pop());
    await free.close();
    await assert.rejects(
      postChatCompletion({
        ...BASE_REQ,
        url: `http://127.0.0.1:${port}/chat/completions`,
        body: {},
        token: makeToken(),
        stream: false,
      }),
      (err: unknown) =>
        err instanceof ProviderError &&
        err.code === 'network' &&
        /ECONNREFUSED/i.test(err.message) &&
        !/fetch failed:?\s*$/.test(err.message.trim()),
    );
  });

  it('describeNetworkCause maps cause codes to actionable hints', () => {
    assert.ok(describeNetworkCause({ cause: { code: 'ENOTFOUND', message: 'getaddrinfo EAI_AGAIN x' } }).includes('DNS'));
    assert.ok(
      describeNetworkCause({ cause: { code: 'ENETUNREACH', message: 'connect ENETUNREACH' } }).includes('IPv4'),
    );
    assert.ok(
      describeNetworkCause({ cause: { code: 'DEPTH_ZERO_SELF_SIGNED_CERT', message: 'self signed certificate' } })
        .includes('proxy'),
    );
  });

  it('falls back to IPv4-only TLS when fetch rejects a self-signed certificate', async function () {
    // The fallback only handles https endpoints; a self-signed cert makes
    // fetch fail at the TLS layer, then the node:https retry (trusting the
    // provided CA) must succeed.
    let cert: { certPem: string; keyPem: string };
    const dir = mkdtempSync(join(tmpdir(), 'explainix-tls-'));
    try {
      cert = await generateSelfSignedCert(dir);
    } catch {
      this.skip(); // openssl unavailable in this environment
      return;
    }
    const server = await startHttpsServer(cert.certPem, cert.keyPem, jsonCompletion('via IPv4 fallback'));
    try {
      const result = await postChatCompletion({
        ...BASE_REQ,
        url: `${server.url}/chat/completions`,
        body: {},
        token: makeToken(),
        stream: false,
        caPem: cert.certPem,
      });
      assert.equal(result.text, 'via IPv4 fallback');
      assert.equal(result.streamed, false);
    } finally {
      await server.close();
    }
  });
});

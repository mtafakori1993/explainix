import { createServer, type IncomingMessage, type ServerResponse, type Server } from 'node:http';

export interface TestServer {
  url: string;
  close(): Promise<void>;
  hits(): string[];
}

export function startProviderServer(
  handler: (req: IncomingMessage, res: ServerResponse, body: string, hit: number) => void,
): Promise<TestServer> {
  return new Promise((resolve) => {
    const counts = new Map<string, number>();
    const server: Server = createServer((req, res) => {
      let data = '';
      req.on('data', (c: Buffer) => {
        data += c.toString('utf8');
      });
      req.on('end', () => {
        const key = `${req.method} ${req.url}`;
        const hit = (counts.get(key) ?? 0) + 1;
        counts.set(key, hit);
        handler(req, res, data, hit);
      });
    });
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address !== null ? address.port : 0;
      resolve({
        url: `http://127.0.0.1:${port}`,
        close: () =>
          new Promise((done) => {
            server.closeAllConnections();
            server.close(() => done());
          }),
        hits: () => Array.from(counts.entries()).map(([k, v]) => `${k} x${v}`),
      });
    });
  });
}

export function makeToken(cancelled = false): {
  isCancellationRequested: boolean;
  onCancellationRequested: (cb: () => void) => { dispose(): void };
  cancel(): void;
} {
  const listeners: (() => void)[] = [];
  return {
    isCancellationRequested: cancelled,
    onCancellationRequested(cb: () => void) {
      listeners.push(cb);
      return { dispose() {} };
    },
    cancel() {
      (this as { isCancellationRequested: boolean }).isCancellationRequested = true;
      for (const l of listeners) {
        l();
      }
    },
  };
}

export function jsonCompletion(content: string, model = 'fake-1'): string {
  return JSON.stringify({
    model,
    choices: [{ message: { role: 'assistant', content } }],
    usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
  });
}

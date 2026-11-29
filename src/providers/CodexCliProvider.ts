/**
 * ChatGPT-subscription provider via the official Codex CLI.
 *
 * Why this exists: a ChatGPT (Plus/Pro/Team) subscription does not include
 * access to the public OpenAI API, and Explainix will not reverse-engineer
 * private endpoints, reuse browser cookies, or bypass subscription limits.
 * The *supported* integration is the official, open-source Codex CLI:
 * the user installs it, signs in once with `codex login` (ChatGPT account),
 * and Explainix invokes the documented non-interactive `codex exec` mode,
 * passing the prompt on stdin and reading the response from stdout.
 *
 * Limitations (documented in README.md): streaming and token-usage
 * reporting depend on the CLI version; the binary must be installed and
 * logged in; timeouts and cancellation kill the child process.
 *
 * Model discovery reads the CLI's own cache (`$CODEX_HOME/models_cache.json`,
 * default `~/.codex/models_cache.json`) via `jq` with a native JSON-parsing
 * fallback. When discovery fails — or no model is selected — the CLI runs
 * with its own default model; Explainix never forces an unsupported model.
 */
import { spawn } from 'node:child_process';
import type { ModelInfo, ModelListResult, ProviderRuntimeSettings } from '../types';
import { codexModelsCachePath, readCodexModelSlugs } from './codexModels';
import { ProviderError, type AIProvider, type CancelLike, type CompletionOptions, type CompletionResult } from './AIProvider';

const MAX_CAPTURE_CHARS = 200_000;

function collectAgentText(node: unknown, depth = 0): string {
  if (depth > 6) {
    return '';
  }
  if (typeof node === 'string') {
    return node;
  }
  if (Array.isArray(node)) {
    return node.map((n) => collectAgentText(n, depth + 1)).filter(Boolean).join('');
  }
  if (typeof node === 'object' && node !== null) {
    const obj = node as Record<string, unknown>;
    const type = typeof obj.type === 'string' ? obj.type : '';
    const isAgentMessage = type.includes('agent_message');
    if (isAgentMessage) {
      const item = obj.item as Record<string, unknown> | undefined;
      const text =
        (typeof obj.text === 'string' && obj.text) ||
        (item && typeof item.text === 'string' && item.text) ||
        (typeof obj.message === 'string' && obj.message) ||
        '';
      if (text) {
        return text;
      }
    }
    for (const key of ['item', 'msg', 'message', 'data', 'payload']) {
      if (key in obj) {
        const nested = collectAgentText(obj[key], depth + 1);
        if (nested) {
          return nested;
        }
      }
    }
  }
  return '';
}

/**
 * Extracts the assistant text from Codex CLI stdout.
 * Plain mode: stdout is the answer.
 * JSONL mode (`--json`): each line is an event; agent-message events carry text.
 */
export function extractCodexOutput(stdout: string, jsonMode: boolean): string {
  const trimmed = stdout.trim();
  if (!trimmed) {
    return '';
  }
  if (!jsonMode) {
    return trimmed;
  }
  const parts: string[] = [];
  for (const line of trimmed.split('\n')) {
    const s = line.trim();
    if (!s.startsWith('{')) {
      continue;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(s);
    } catch {
      continue;
    }
    const text = collectAgentText(parsed);
    if (text) {
      parts.push(text);
    }
  }
  return parts.join('\n').trim() || trimmed;
}

export class CodexCliProvider implements AIProvider {
  readonly id = 'codex-cli' as const;
  readonly displayName = 'ChatGPT (Codex CLI)';

  private child: ReturnType<typeof spawn> | undefined;

  constructor(private readonly settings: ProviderRuntimeSettings) {}

  async isConfigured(): Promise<boolean> {
    // "Configured" means the CLI exists on PATH (or at the configured path).
    // Login state is validated by the CLI itself on first use.
    return new Promise((resolve) => {
      const probe = spawn(this.settings.codexCli.path, ['--version'], { stdio: 'ignore', windowsHide: true });
      let settled = false;
      const finish = (value: boolean): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      };
      const timer = setTimeout(() => {
        probe.kill('SIGTERM');
        finish(false);
      }, Math.min(10_000, Math.max(1_000, this.settings.codexCli.requestTimeoutMs)));
      probe.on('error', () => finish(false));
      probe.on('close', (code) => finish(code === 0));
    });
  }

  async statusText(): Promise<string> {
    const available = await this.isConfigured();
    const model = this.currentModel();
    return `${this.displayName} — ${model}${available ? '' : ' (Codex CLI not found on PATH)'}`;
  }

  currentModel(): string {
    // Empty string means "let the CLI use its default model".
    return this.settings.codexCli.model || 'codex default';
  }

  curatedModels(): ModelInfo[] {
    // No hardcoded Codex model ids: the set of valid models depends on the
    // signed-in account and CLI version, so it is always discovered from the
    // Codex CLI's own models cache (see listModels). An empty list plus the
    // CLI default model is the safe fallback.
    return [];
  }

  async listModels(token: CancelLike): Promise<ModelListResult> {
    token.onCancellationRequested(() => this.cancel());
    const cachePath = codexModelsCachePath();
    const result = await readCodexModelSlugs({ cachePath });
    if (result.slugs.length === 0) {
      return {
        models: [],
        source: 'unavailable',
        notice: result.error ?? 'no models found in the Codex CLI cache — the CLI will use its default model; you can also type a model id',
      };
    }
    // Slugs are passed through verbatim — never rewritten or filtered.
    return { models: result.slugs.map((slug) => ({ id: slug, ownedBy: 'openai' })), source: 'dynamic' };
  }

  cancel(): void {
    this.child?.kill('SIGTERM');
  }

  async complete(options: CompletionOptions): Promise<CompletionResult> {
    const prompt = options.messages.map((m) => m.content).join('\n\n');
    const args = [...this.settings.codexCli.args];
    if (this.settings.codexCli.model) {
      args.push('--model', this.settings.codexCli.model);
    }
    const jsonMode = args.includes('--json');

    return new Promise<CompletionResult>((resolve, reject) => {
      const child = spawn(this.settings.codexCli.path, args, {
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      });
      this.child = child;

      let stdout = '';
      let stderr = '';
      let settled = false;
      let tokenDisposer: { dispose(): void } | undefined;

      const finish = (fn: () => void): void => {
        if (settled) {
          return;
        }
        settled = true;
        tokenDisposer?.dispose();
        this.child = undefined;
        fn();
      };

      const timeout = setTimeout(() => {
        child.kill('SIGTERM');
        finish(() =>
          reject(
            new ProviderError(
              'timeout',
              `Codex CLI timed out after ${this.settings.codexCli.requestTimeoutMs} ms`,
            ),
          ),
        );
      }, Math.max(1000, this.settings.codexCli.requestTimeoutMs));

      tokenDisposer = options.token.onCancellationRequested(() => {
        child.kill('SIGTERM');
        finish(() => {
          clearTimeout(timeout);
          reject(new ProviderError('cancelled', 'Request cancelled'));
        });
      });

      child.stdout.on('data', (data: Buffer) => {
        if (stdout.length < MAX_CAPTURE_CHARS) {
          stdout += data.toString('utf8');
        }
      });
      child.stderr.on('data', (data: Buffer) => {
        if (stderr.length < MAX_CAPTURE_CHARS) {
          stderr += data.toString('utf8');
        }
      });

      child.on('error', (err) => {
        clearTimeout(timeout);
        finish(() =>
          reject(
            new ProviderError(
              'network',
              `Could not run Codex CLI ("${this.settings.codexCli.path}"): ${err.message}. Install it and sign in with "codex login", or pick another provider.`,
            ),
          ),
        );
      });

      child.on('close', (code) => {
        clearTimeout(timeout);
        if (options.token.isCancellationRequested) {
          finish(() => reject(new ProviderError('cancelled', 'Request cancelled')));
          return;
        }
        if (code !== 0) {
          const tail = stderr.trim().slice(-400) || `exit code ${code}`;
          finish(() => reject(new ProviderError('server', `Codex CLI failed: ${tail}`, code ?? undefined)));
          return;
        }
        const text = extractCodexOutput(stdout, jsonMode);
        if (!text) {
          finish(() => reject(new ProviderError('malformed', 'Codex CLI produced no output')));
          return;
        }
        finish(() => resolve({ text, model: this.settings.codexCli.model || 'codex', streamed: false }));
      });

      child.stdin.write(prompt);
      child.stdin.end();
    });
  }
}

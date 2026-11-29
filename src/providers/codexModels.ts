/**
 * Dynamic model discovery for the Codex CLI.
 *
 * The Codex CLI keeps a local cache of the models available to the signed-in
 * account at `<CODEX_HOME>/models_cache.json` (CODEX_HOME defaults to
 * `~/.codex`). Each entry carries a `slug` that can be passed to
 * `codex exec --model <slug>` unchanged — Explainix never rewrites ids.
 *
 * Discovery strategy:
 *   1. If `jq` is on PATH, use `jq -r '.models[].slug' <cache>` (fast, robust).
 *   2. Otherwise (or when jq fails) parse the JSON natively with JSON.parse.
 *
 * Every failure mode — missing cache file, invalid JSON, missing jq, empty
 * model list, unreadable file — is reported as a notice, never as a fatal
 * error: the Codex CLI can always fall back to its own default model.
 *
 * Pure Node module (no vscode import) so it is unit-testable in plain Node.
 */
import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

/** Shape of the relevant part of the Codex CLI models cache. */
export interface CodexModelsCache {
  models?: unknown;
}

export type CodexSlugSource = 'jq' | 'native';

export interface CodexSlugResult {
  slugs: string[];
  source: CodexSlugSource;
  /** Set when discovery failed; human-readable and actionable. */
  error?: string;
}

/**
 * Resolves the models cache location, honoring `CODEX_HOME`.
 * Default: `<homedir>/.codex/models_cache.json`.
 */
export function codexModelsCachePath(env: NodeJS.ProcessEnv = process.env, homedir: string = os.homedir()): string {
  const custom = (env.CODEX_HOME ?? '').trim();
  const home = custom.length > 0 ? custom : path.join(homedir, '.codex');
  return path.join(home, 'models_cache.json');
}

/**
 * Extracts model slugs from parsed cache JSON: `.models[].slug` entries that
 * are non-empty strings. Deduplicated, order preserved, slugs never modified.
 * Returns an empty array for any structurally unexpected content.
 */
export function slugsFromCacheJson(cache: unknown): string[] {
  if (typeof cache !== 'object' || cache === null) {
    return [];
  }
  const models = (cache as CodexModelsCache).models;
  if (!Array.isArray(models)) {
    return [];
  }
  const slugs: string[] = [];
  const seen = new Set<string>();
  for (const entry of models) {
    if (typeof entry !== 'object' || entry === null) {
      continue;
    }
    const slug = (entry as { slug?: unknown }).slug;
    if (typeof slug !== 'string') {
      continue;
    }
    const trimmed = slug.trim();
    if (trimmed.length === 0 || seen.has(trimmed)) {
      continue;
    }
    seen.add(trimmed);
    slugs.push(trimmed);
  }
  return slugs;
}

/** Parses raw cache text natively (JSON.parse) into slugs. */
export function slugsFromCacheText(text: string): string[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return [];
  }
  return slugsFromCacheJson(parsed);
}

/** Splits `jq -r` stdout (one slug per line) into slugs. */
export function slugsFromJqStdout(stdout: string): string[] {
  const slugs: string[] = [];
  const seen = new Set<string>();
  for (const line of stdout.split('\n')) {
    const slug = line.trim();
    if (slug.length === 0 || seen.has(slug)) {
      continue;
    }
    seen.add(slug);
    slugs.push(slug);
  }
  return slugs;
}

interface JqAttempt {
  ok: boolean;
  stdout: string;
  /** True when the jq executable itself could not be launched (ENOENT, …). */
  notFound: boolean;
  message?: string;
}

/** Runs `jq -r '.models[].slug' <file>` asynchronously. */
function runJq(cachePath: string, timeoutMs: number): Promise<JqAttempt> {
  return new Promise((resolve) => {
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn('jq', ['-r', '.models[].slug', cachePath], {
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
    } catch (err) {
      resolve({ ok: false, stdout: '', notFound: true, message: err instanceof Error ? err.message : String(err) });
      return;
    }
    let stdout = '';
    let stderr = '';
    let settled = false;
    const finish = (result: JqAttempt): void => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    const timer = setTimeout(() => {
      child.kill('SIGTERM');
      finish({ ok: false, stdout: '', notFound: false, message: 'jq timed out' });
    }, Math.max(1000, timeoutMs));
    child.stdout?.on('data', (data: Buffer) => {
      stdout += data.toString('utf8');
    });
    child.stderr?.on('data', (data: Buffer) => {
      stderr += data.toString('utf8');
    });
    child.on('error', (err: Error) => {
      finish({ ok: false, stdout: '', notFound: (err as NodeJS.ErrnoException).code === 'ENOENT', message: err.message });
    });
    child.on('close', (code) => {
      if (code === 0) {
        finish({ ok: true, stdout, notFound: false });
      } else {
        finish({
          ok: false,
          stdout: '',
          notFound: false,
          message: stderr.trim() || `jq exited with code ${code}`,
        });
      }
    });
  });
}

/** Maps fs error codes to short, actionable causes. */
function describeFsError(err: unknown): string {
  const code = (err as { code?: unknown } | null | undefined)?.code;
  if (code === 'ENOENT') {
    return 'the Codex CLI model cache does not exist yet — run any codex command once (e.g. "codex login") to create it';
  }
  if (code === 'EACCES' || code === 'EPERM') {
    return 'the Codex CLI model cache is not readable (permission denied)';
  }
  if (code === 'EISDIR') {
    return 'the Codex CLI model cache path is a directory, not a file';
  }
  return err instanceof Error ? err.message : String(err);
}

/**
 * Discovers model slugs from the Codex CLI cache:
 * jq first (when installed), native JSON parsing as fallback.
 * Never throws — failures are returned as `error` notices.
 */
export async function readCodexModelSlugs(opts: {
  cachePath: string;
  /** Timeout for the jq subprocess (defaults to 5s). */
  jqTimeoutMs?: number;
  /** Test seam: skip jq entirely and parse natively. */
  skipJq?: boolean;
}): Promise<CodexSlugResult> {
  if (!opts.skipJq) {
    const jq = await runJq(opts.cachePath, opts.jqTimeoutMs ?? 5000);
    if (jq.ok) {
      const slugs = slugsFromJqStdout(jq.stdout);
      return { slugs, source: 'jq' };
    }
    // jq missing or failed → fall through to native parsing.
  }

  let text: string;
  try {
    text = await fs.promises.readFile(opts.cachePath, 'utf8');
  } catch (err) {
    return { slugs: [], source: 'native', error: describeFsError(err) };
  }
  const slugs = slugsFromCacheText(text);
  if (slugs.length === 0) {
    return { slugs, source: 'native', error: 'the model cache exists but contains no usable model slugs (missing, invalid, or empty)' };
  }
  return { slugs, source: 'native' };
}

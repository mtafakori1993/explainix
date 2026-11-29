import * as vscode from 'vscode';
import type {
  CommentLanguage,
  ContextSettings,
  ExplainJobSettings,
  ExplanationDepth,
  InsertMode,
  ProviderId,
  ProviderRuntimeSettings,
  SelectionSettings,
} from './types';

export interface AllSettings {
  language: CommentLanguage;
  depth: ExplanationDepth;
  provider: ProviderId;
  /** Effective model of the active provider (mirrors explainix.model). */
  model: string;
  insertMode: InsertMode;
  runtime: ProviderRuntimeSettings;
  context: ContextSettings;
  selection: SelectionSettings;
  job: ExplainJobSettings;
  excludedGlobs: string[];
  project: { maxFiles: number; maxTreeEntries: number; maxFilePreviewLines: number };
  statusBar: boolean;
  logLevel: 'debug' | 'info' | 'warn' | 'error';
}

function num(cfg: vscode.WorkspaceConfiguration, key: string, def: number): number {
  const v = cfg.get(key, def);
  return typeof v === 'number' && Number.isFinite(v) ? v : def;
}

function str(cfg: vscode.WorkspaceConfiguration, key: string, def: string): string {
  const v = cfg.get(key, def);
  return typeof v === 'string' && v.length > 0 ? v : def;
}

function bool(cfg: vscode.WorkspaceConfiguration, key: string, def: boolean): boolean {
  const v = cfg.get(key, def);
  return typeof v === 'boolean' ? v : def;
}

export function readSettings(): AllSettings {
  const cfg = vscode.workspace.getConfiguration('explainix');
  const language = (cfg.get<CommentLanguage>('commentLanguage', 'fa') === 'en' ? 'en' : 'fa');
  const depth = (cfg.get<ExplanationDepth>('explanationDepth', 'comprehensive') ?? 'comprehensive') as ExplanationDepth;
  const provider = (cfg.get<ProviderId>('provider', 'openai') ?? 'openai') as ProviderId;
  const insertMode = (cfg.get<InsertMode>('insertMode', 'preview') === 'direct' ? 'direct' : 'preview');
  const excludedGlobs = cfg.get<string[]>('privacy.excludedGlobs', [
    '**/.env*',
    '**/*.pem',
    '**/*.key',
    '**/id_rsa*',
    '**/credentials*',
    '**/secrets*',
    '**/*.p12',
    '**/*.pfx',
  ]);

  const runtime: ProviderRuntimeSettings = {
    provider,
    model: '',
    streaming: bool(cfg, 'streaming', true),
    temperature: num(cfg, 'temperature', 0.3),
    maxRetries: num(cfg, 'maxRetries', 2),
    retryBaseDelayMs: num(cfg, 'retryBaseDelayMs', 500),
    outputMaxTokens: num(cfg, 'outputMaxTokens', 3072),
    openai: {
      baseUrl: str(cfg, 'openai.baseUrl', 'https://api.openai.com/v1'),
      model: str(cfg, 'openai.model', 'gpt-4o-mini'),
      requestTimeoutMs: num(cfg, 'openai.requestTimeoutMs', 120_000),
    },
    zai: {
      baseUrl: str(cfg, 'zai.baseUrl', 'https://api.z.ai/api/coding/paas/v4'),
      model: str(cfg, 'zai.model', 'glm-4.6'),
      requestTimeoutMs: num(cfg, 'zai.requestTimeoutMs', 120_000),
    },
    openrouter: {
      baseUrl: str(cfg, 'openrouter.baseUrl', 'https://openrouter.ai/api/v1'),
      // Empty default: OpenRouter's catalog is discovered live and the user
      // picks an explicit model — no hardcoded model defaults.
      model: cfg.get<string>('openrouter.model', ''),
      requestTimeoutMs: num(cfg, 'openrouter.requestTimeoutMs', 120_000),
    },
    codexCli: {
      path: str(cfg, 'codexCli.path', 'codex'),
      args: cfg.get<string[]>('codexCli.args', ['exec', '--skip-git-repo-check', '-']),
      model: cfg.get<string>('codexCli.model', ''),
      requestTimeoutMs: num(cfg, 'codexCli.requestTimeoutMs', 180_000),
    },
  };

  // Resolve the effective model for the ACTIVE provider. `explainix.model`
  // mirrors the active model; the per-provider setting is the durable
  // preference restored when switching back to that provider.
  const effectiveModel = resolveEffectiveModel(provider, cfg, {
    openai: runtime.openai.model,
    zai: runtime.zai.model,
    openrouter: runtime.openrouter.model,
    'codex-cli': runtime.codexCli.model,
  });
  runtime.model = effectiveModel;
  if (provider === 'openai') {
    runtime.openai.model = effectiveModel;
  } else if (provider === 'zai') {
    runtime.zai.model = effectiveModel;
  } else if (provider === 'openrouter') {
    runtime.openrouter.model = effectiveModel;
  } else {
    runtime.codexCli.model = effectiveModel;
  }

  const context: ContextSettings = {
    includeFileContext: bool(cfg, 'context.includeFileContext', true),
    includeRelatedFiles: bool(cfg, 'context.includeRelatedFiles', true),
    maxRelatedDefinitions: num(cfg, 'context.maxRelatedDefinitions', 6),
    maxContextChars: num(cfg, 'context.maxContextChars', 12_000),
    maxDefinitionLines: num(cfg, 'context.maxDefinitionLines', 40),
  };

  const selection: SelectionSettings = {
    maxSelectionLines: num(cfg, 'selection.maxSelectionLines', 800),
    maxSelectionChars: num(cfg, 'selection.maxSelectionChars', 24_000),
  };

  const job: ExplainJobSettings = {
    language,
    depth,
    docStyle: (cfg.get<'auto' | 'line' | 'doc'>('comments.docStyle', 'auto') ?? 'auto'),
    insertMode,
    fallbackLinePrefix: str(cfg, 'comments.fallbackLinePrefix', '//'),
  };

  return {
    language,
    depth,
    provider,
    model: effectiveModel,
    insertMode,
    runtime,
    context,
    selection,
    job,
    excludedGlobs,
    project: {
      maxFiles: num(cfg, 'project.maxFiles', 400),
      maxTreeEntries: num(cfg, 'project.maxTreeEntries', 250),
      maxFilePreviewLines: num(cfg, 'project.maxFilePreviewLines', 60),
    },
    statusBar: bool(cfg, 'statusBar.show', true),
    logLevel: (cfg.get<'debug' | 'info' | 'warn' | 'error'>('logLevel', 'info') ?? 'info'),
  };
}

/** The per-provider settings key that stores that provider's model. */
export function modelKeyFor(provider: ProviderId): string {
  switch (provider) {
    case 'openai':
      return 'openai.model';
    case 'zai':
      return 'zai.model';
    case 'openrouter':
      return 'openrouter.model';
    case 'codex-cli':
      return 'codexCli.model';
  }
}

/** Reads a provider's stored model preference from the configuration. */
export function modelOf(provider: ProviderId, cfg: vscode.WorkspaceConfiguration): string {
  const stored = cfg.get<string>(modelKeyFor(provider), '');
  return typeof stored === 'string' ? stored.trim() : '';
}

/**
 * Resolves the effective model for the active provider:
 * `explainix.model` (mirror of the active model) wins; otherwise the
 * per-provider preference; otherwise the provider default.
 */
export function resolveEffectiveModel(
  provider: ProviderId,
  cfg: vscode.WorkspaceConfiguration,
  defaults: Record<ProviderId, string>,
): string {
  const global = (cfg.get<string>('model', '') || '').trim();
  const perProvider = modelOf(provider, cfg);
  if (global) {
    return global;
  }
  if (perProvider) {
    return perProvider;
  }
  return defaults[provider] ?? '';
}

/**
 * In-memory per-provider model memory. `applyModelSelection` records the
 * choice here immediately, so `syncModelAfterProviderSwitch` never races the
 * async settings write-through; values persist for the session and are
 * seeded lazily from the configuration.
 */
const modelMemory = new Map<ProviderId, string>();

/**
 * Writes the selected model to BOTH `explainix.model` (the active mirror)
 * and the active provider's own setting, so each provider keeps its own
 * preference and switching providers restores it later.
 */
export async function applyModelSelection(provider: ProviderId, model: string): Promise<void> {
  modelMemory.set(provider, model);
  await updateSetting('model', model);
  await updateSetting(modelKeyFor(provider), model);
}

/**
 * After switching providers, re-mirrors `explainix.model` to the newly
 * active provider's own stored preference (previous choice is restored).
 */
export async function syncModelAfterProviderSwitch(provider: ProviderId): Promise<void> {
  const cfg = vscode.workspace.getConfiguration('explainix');
  const remembered = modelMemory.get(provider) ?? modelOf(provider, cfg);
  await updateSetting('model', remembered);
}

/** Updates a configuration value globally (user scope). */
export async function updateSetting(key: string, value: unknown): Promise<void> {
  await vscode.workspace.getConfiguration('explainix').update(key, value, vscode.ConfigurationTarget.Global);
}

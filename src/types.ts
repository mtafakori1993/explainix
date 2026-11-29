/**
 * Shared, VS Code–independent types used across Explainix.
 * Pure modules import these so they stay unit-testable without the vscode runtime.
 */

export type CommentLanguage = 'fa' | 'en';
export type ExplanationDepth = 'beginner' | 'intermediate' | 'advanced' | 'comprehensive';
export type InsertMode = 'preview' | 'direct';
export type DocStyleMode = 'auto' | 'line' | 'doc';
export type ProviderId = 'openai' | 'zai' | 'openrouter' | 'codex-cli';

export type CodeKind =
  | 'function'
  | 'method'
  | 'class'
  | 'struct'
  | 'interface'
  | 'enum'
  | 'query'
  | 'script'
  | 'block'
  | 'file';

export interface ProviderRuntimeSettings {
  provider: ProviderId;
  /** Effective model of the active provider (mirrors explainix.model). */
  model: string;
  streaming: boolean;
  temperature: number;
  maxRetries: number;
  retryBaseDelayMs: number;
  outputMaxTokens: number;
  openai: { baseUrl: string; model: string; requestTimeoutMs: number };
  zai: { baseUrl: string; model: string; requestTimeoutMs: number };
  openrouter: { baseUrl: string; model: string; requestTimeoutMs: number };
  codexCli: { path: string; args: string[]; model: string; requestTimeoutMs: number };
}

export interface ContextSettings {
  includeFileContext: boolean;
  includeRelatedFiles: boolean;
  maxRelatedDefinitions: number;
  maxContextChars: number;
  maxDefinitionLines: number;
}

export interface SelectionSettings {
  maxSelectionLines: number;
  maxSelectionChars: number;
}

export interface ExplainJobSettings {
  language: CommentLanguage;
  depth: ExplanationDepth;
  docStyle: DocStyleMode;
  insertMode: InsertMode;
  fallbackLinePrefix: string;
}

export interface CodeFacts {
  languageId: string;
  languageName: string;
  kind: CodeKind;
  name?: string;
  params: string[];
  /** Leading whitespace of the first selected line. */
  indent: string;
  /** Zero-based first selected line (inclusive). */
  startLine: number;
  /** Zero-based last selected line (inclusive). */
  endLine: number;
  /** Full-line selection text (possibly truncated for very large selections). */
  text: string;
  /** True when the text had to be truncated because of size limits. */
  truncated: boolean;
  originalCharCount: number;
  /** Text of the first selected line (used for change re-validation). */
  firstLineText: string;
}

export interface RelatedDefinition {
  name: string;
  relPath: string;
  languageName: string;
  preview: string;
}

export interface ContextBundle {
  fileName: string;
  relPath: string;
  languageName: string;
  imports: string[];
  filePreview: string;
  related: RelatedDefinition[];
  truncatedNote?: string;
}

export interface ProjectSummary {
  name: string;
  tree: string[];
  treeTruncated: boolean;
  languageCounts: Record<string, number>;
  manifests: { path: string; summary: string }[];
  entryPreviews: { path: string; preview: string }[];
}

export interface UsageInfo {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
}

/** Price per token in USD (as advertised by the provider, e.g. OpenRouter). */
export interface ModelPricing {
  prompt: number;
  completion: number;
}

/** A model offered by a provider (discovered or curated). */
export interface ModelInfo {
  id: string;
  ownedBy?: string;
  /** Human-readable display name, when the provider publishes one. */
  name?: string;
  /** Advertised context window in tokens, when known. */
  contextLength?: number;
  /** Advertised price per token, when known (free models report zeros). */
  pricing?: ModelPricing;
}

/** Where a model list came from. */
export type ModelSource =
  | 'dynamic'      // discovered live via the provider's model-list API
  | 'curated'      // officially supported static list
  | 'unavailable'; // discovery unsupported/failed → curated list + notice

export interface ModelListResult {
  models: ModelInfo[];
  source: ModelSource;
  /** Human-readable notice, e.g. "model discovery not supported (HTTP 404)". */
  notice?: string;
}

export const EXPLAINIX_MARKER = 'Explainix';

export const DUPLICATE_SCAN_LINES = 40;

/** Labels for code kinds, keyed by comment language. */
export const KIND_LABELS: Record<CommentLanguage, Record<CodeKind, string>> = {
  en: {
    function: 'Function',
    method: 'Method',
    class: 'Class',
    struct: 'Struct',
    interface: 'Interface',
    enum: 'Enum',
    query: 'SQL Query',
    script: 'Script',
    block: 'Code Block',
    file: 'File Overview',
  },
  fa: {
    function: 'تابع',
    method: 'متد',
    class: 'کلاس',
    struct: 'ساختار',
    interface: 'اینترفیس',
    enum: 'شمارش',
    query: 'کوئری SQL',
    script: 'اسکریپت',
    block: 'بلوک کد',
    file: 'مرور کلی فایل',
  },
};

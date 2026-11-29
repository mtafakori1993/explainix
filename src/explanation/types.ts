/**
 * Structured explanation model shared by the extension host and the webview.
 * Pure types + normalization — no vscode runtime import, unit-testable.
 */

/** One code snippet with its (optional) language hint for highlighting. */
export interface Snippet {
  code: string;
  language?: string;
}

/** A numbered "How it works" step. */
export interface ExplanationStep {
  title: string;
  description: string[];
  /** Optional syntax-highlighted snippet illustrating this step. */
  snippet?: Snippet;
  /** Optional progressive-disclosure technical details. */
  details?: string[];
}

/** One parameter / return value row of the Input & Output section. */
export interface ParamInfo {
  name: string;
  type?: string;
  description?: string;
}

/** Practical usage example (expandable section). */
export interface UsageExample {
  code: string;
  language?: string;
  description?: string;
}

/** Sections whose content is a list of insight strings. */
export interface InsightLists {
  insights: string[];
  edgeCases: string[];
  errorHandling: string[];
  executionFlow: string[];
  performance: string[];
  concurrency: string[];
  bestPractices: string[];
  tradeoffs: string[];
}

/**
 * Validated, render-ready explanation. Every field is guaranteed present
 * (arrays possibly empty) so the UI never has to defend itself.
 */
export interface StructuredExplanation extends InsightLists {
  entityName?: string;
  entityType?: string;
  language?: string;
  overview: string;
  concepts: string[];
  steps: ExplanationStep[];
  inputs: ParamInfo[];
  outputs: ParamInfo[];
  usageExample?: UsageExample;
  /** Original cleaned text (copy fallback / markdown fallback rendering). */
  raw: string;
  /** False when the model ignored the format and we render a safe fallback. */
  structured: boolean;
}

export function emptyExplanation(raw = ''): StructuredExplanation {
  return {
    overview: '',
    concepts: [],
    steps: [],
    inputs: [],
    outputs: [],
    insights: [],
    edgeCases: [],
    errorHandling: [],
    executionFlow: [],
    performance: [],
    concurrency: [],
    bestPractices: [],
    tradeoffs: [],
    usageExample: undefined,
    raw,
    structured: false,
  };
}

/** True when the explanation carries nothing renderable at all. */
export function isEmptyExplanation(ex: StructuredExplanation): boolean {
  return (
    !ex.structured &&
    ex.overview.trim() === '' &&
    ex.concepts.length === 0 &&
    ex.steps.length === 0 &&
    ex.inputs.length === 0 &&
    ex.outputs.length === 0 &&
    allListsEmpty(ex) &&
    !ex.usageExample &&
    ex.raw.trim() === ''
  );
}

export function allListsEmpty(ex: StructuredExplanation): boolean {
  return (
    ex.insights.length === 0 &&
    ex.edgeCases.length === 0 &&
    ex.errorHandling.length === 0 &&
    ex.executionFlow.length === 0 &&
    ex.performance.length === 0 &&
    ex.concurrency.length === 0 &&
    ex.bestPractices.length === 0 &&
    ex.tradeoffs.length === 0
  );
}

/** Extra render context derived from the analyzed selection (CodeFacts). */
export interface EntityMeta {
  entityName?: string;
  /** Localized entity kind label, e.g. "Method" / "متد". */
  entityType?: string;
  /** Human language name, e.g. "Go". */
  languageName?: string;
  /** VS Code language id used for snippet highlighting. */
  languageId?: string;
}

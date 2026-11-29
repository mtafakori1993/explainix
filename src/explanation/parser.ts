/**
 * Parses raw AI output into a validated StructuredExplanation.
 *
 * Tolerant by design: recognizes English and Persian section labels, strips
 * comment prefixes the model may have added, keeps small fenced snippets,
 * and degrades to a safe markdown/plain fallback when the format is ignored.
 * Pure module — unit-testable and reused by the webview for streaming renders.
 */
import { emptyExplanation, type ExplanationStep, type ParamInfo, type Snippet, type StructuredExplanation } from './types';

type SectionKey =
  | 'overview'
  | 'concepts'
  | 'step'
  | 'inputs'
  | 'outputs'
  | 'insights'
  | 'edgeCases'
  | 'errorHandling'
  | 'executionFlow'
  | 'performance'
  | 'concurrency'
  | 'bestPractices'
  | 'tradeoffs'
  | 'usageExample';

interface SectionRule {
  key: SectionKey;
  pattern: RegExp;
  /** Matches Persian-digit step numbers. */
  digits?: boolean;
}

const SECTIONS: SectionRule[] = [
  { key: 'overview', pattern: /^(?:OVERVIEW|SUMMARY)\s*[:：]|^مرور کلی\s*[:：]|^خلاصه\s*[:：]/i },
  { key: 'concepts', pattern: /^(?:CONCEPTS?|KEY CONCEPTS)\s*[:：]|^مفاهیم\s*[:：]/i },
  {
    key: 'step',
    digits: true,
    pattern: /^(?:STEP\s*|گام\s*|مرحله‌ی\s*|مرحله\s*)(\d+)\s*[:：.)\-–]?\s*/,
  },
  { key: 'inputs', pattern: /^(?:INPUTS?|PARAMETERS?|ARGS?)\s*[:：]|^ورودی‌?ها?\s*[:：]|^پارامترها?\s*[:：]|^آرگومان‌?ها?\s*[:：]/i },
  { key: 'outputs', pattern: /^(?:OUTPUTS?|RETURNS?)\s*[:：]|^خروجی‌?ها?\s*[:：]/i },
  { key: 'insights', pattern: /^(?:INSIGHTS?|GOOD TO KNOW|NOTES?)\s*[:：]|^نکته‌?ها?\s*[:：]|^نکات\s*[:：]/i },
  { key: 'edgeCases', pattern: /^(?:EDGE CASES?|LIMITATIONS?|WARNINGS?|CAVEATS?)\s*[:：]|^حالت‌?های? مرزی\s*[:：]|^هشدارها?\s*[:：]|^محدودیت‌?ها?\s*[:：]/i },
  { key: 'errorHandling', pattern: /^(?:ERROR HANDLING|ERRORS?|FAILURE MODES?)\s*[:：]|^مدیریت خطا\s*[:：]|^خطاها\s*[:：]/i },
  { key: 'executionFlow', pattern: /^(?:EXECUTION FLOW|FLOW|CONTROL FLOW)\s*[:：]|^جریان اجرا\s*[:：]|^ترتیب اجرا\s*[:：]/i },
  { key: 'performance', pattern: /^(?:PERFORMANCE|COMPLEXITY)\s*[:：]|^کارایی\s*[:：]|^عملکرد\s*[:：]|^پیچیدگی\s*[:：]/i },
  { key: 'concurrency', pattern: /^(?:CONCURRENCY|PARALLELISM|THREAD SAFETY)\s*[:：]|^همروندی\s*[:：]|^تزامن\s*[:：]/i },
  { key: 'bestPractices', pattern: /^(?:BEST PRACTICES?|RECOMMENDATIONS?|TIPS?)\s*[:：]|^بهترین رویه‌?ها?\s*[:：]|^توصیه‌?ها?\s*[:：]/i },
  { key: 'tradeoffs', pattern: /^(?:TRADE-?OFFS?|DESIGN DECISIONS?|ARCHITECTURE)\s*[:：]|^موازنه‌?های? طراحی\s*[:：]|^تصمیم‌?های? طراحی\s*[:：]/i },
  { key: 'usageExample', pattern: /^(?:USAGE EXAMPLE|EXAMPLE USAGE|EXAMPLE)\s*[:：]|^مثال کاربردی\s*[:：]|^مثال\s*[:：]|^نمونه\s*[:：]/i },
];

const LIST_PREFIX = /^\s*(?:[-*•·]|[۰-۹0-9]+\s*[.)]|[a-z][.)])\s*/i;
const COMMENT_PREFIX = /^\s*(?:\/\/\/|\/\/!|\/\/|#|--|;;|;|\*|\/\*\*?|\*\/|<!--)\s?/;
const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹';

/** Named HTML entities models most often emit when they HTML-escape output. */
const NAMED_ENTITIES: Record<string, string> = {
  quot: '"',
  apos: "'",
  lt: '<',
  gt: '>',
  nbsp: ' ',
  hellip: '…',
  mdash: '—',
  ndash: '–',
  laquo: '«',
  raquo: '»',
  bull: '•',
  middot: '·',
};

function fromCodePoint(cp: number, original: string): string {
  return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff && !Number.isNaN(String.fromCodePoint(cp))
    ? String.fromCodePoint(cp)
    : original;
}

/**
 * Decodes HTML entities from model output in a single pass.
 *
 * Some models HTML-escape their answers (e.g. `"-"` arrives as
 * `&quot;-&quot;`), which would otherwise be rendered literally after the
 * downstream HTML escaping. Decoding is safe: the render pipeline escapes
 * again for display, so resurrected `<`/`&` can never inject markup.
 * `&amp;` is decoded last so intentionally escaped text (like the literal
 * string `&quot;`) survives exactly one decode pass. Unknown entities are
 * left untouched.
 */
export function decodeHtmlEntities(text: string): string {
  if (!text || !text.includes('&')) {
    return text;
  }
  return text
    .replace(/&#x([0-9a-f]+);/gi, (m, hex: string) => fromCodePoint(parseInt(hex, 16), m))
    .replace(/&#(\d+);/g, (m, dec: string) => fromCodePoint(parseInt(dec, 10), m))
    .replace(/&([a-z]+);/gi, (m, name: string) => NAMED_ENTITIES[name.toLowerCase()] ?? m)
    .replace(/&amp;/g, '&');
}

function toAsciiDigits(s: string): string {
  return s.replace(/[۰-۹]/g, (d) => String(PERSIAN_DIGITS.indexOf(d)));
}

/** Strips leading comment prefixes so parser output is bare prose. */
function stripCommentPrefix(line: string): string {
  let out = line;
  for (let i = 0; i < 3; i++) {
    const stripped = out.replace(COMMENT_PREFIX, '');
    if (stripped === out) {
      break;
    }
    out = stripped;
  }
  return out.replace(/^[ \t]+/, '');
}

/** Removes GLM/Qwen reasoning tags. */
function stripThinking(raw: string): string {
  return raw
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<thinking>[\s\S]*?<\/thinking>/gi, '');
}

/** Unwraps one outer fence when the whole response is a single code block. */
function stripOuterFence(text: string): string {
  const m = text.match(/^\s*```[^\n]*\n([\s\S]*?)\n?```\s*$/);
  return m && m[1] !== undefined ? m[1] : text;
}

interface Line {
  kind: 'section' | 'text' | 'fence' | 'blank';
  key?: SectionKey;
  stepNumber?: number;
  stepTitle?: string;
  text?: string;
  fenceLang?: string;
}

function tokenize(raw: string): Line[] {
  const text = stripOuterFence(stripThinking(raw.replace(/\r\n/g, '\n'))).trim();
  const lines: Line[] = [];
  let inFence = false;
  let fenceLang = '';
  let fenceBuf: string[] = [];

  const flushFence = (): void => {
    if (inFence) {
      lines.push({ kind: 'fence', fenceLang, text: fenceBuf.join('\n') });
      inFence = false;
      fenceBuf = [];
      fenceLang = '';
    }
  };

  for (const rawLine of text.split('\n')) {
    const fenceMatch = rawLine.match(/^\s*```\s*(\S*)\s*$/);
    if (fenceMatch) {
      if (!inFence) {
        inFence = true;
        fenceLang = fenceMatch[1] ?? '';
      } else {
        flushFence();
      }
      continue;
    }
    if (inFence) {
      fenceBuf.push(rawLine);
      continue;
    }
    const cleaned = stripCommentPrefix(rawLine).replace(/[ \t]+$/, '');
    if (cleaned.trim() === '') {
      lines.push({ kind: 'blank' });
      continue;
    }
    const section = matchSection(cleaned);
    if (section) {
      lines.push(section);
      continue;
    }
    lines.push({ kind: 'text', text: cleaned });
  }
  flushFence();
  return lines;
}

function matchSection(line: string): Line | undefined {
  const ascii = toAsciiDigits(line);
  for (const rule of SECTIONS) {
    const probe = rule.digits ? ascii : line;
    const m = probe.match(rule.pattern);
    if (!m) {
      continue;
    }
    if (rule.key === 'step') {
      const num = Number(m[1] ?? m[2] ?? 0);
      const title = probe.slice(m[0].length).trim();
      return { kind: 'section', key: 'step', stepNumber: num, stepTitle: title };
    }
    // The label may carry inline content after the colon ("OVERVIEW: This …").
    return { kind: 'section', key: rule.key, text: probe.slice(m[0].length).trim() };
  }
  return undefined;
}

/** Parses "name | type | description" or "name: type" or plain prose rows. */
function parseParamRow(line: string): ParamInfo | undefined {
  const cleaned = line.replace(LIST_PREFIX, '').trim();
  if (!cleaned) {
    return undefined;
  }
  const parts = cleaned.split('|').map((p) => p.trim());
  if (parts.length >= 2 && parts[0]) {
    return { name: parts[0], type: parts[1] || undefined, description: parts.slice(2).join(' — ') || undefined };
  }
  const typed = cleaned.match(/^([A-Za-z_$][\w$]*(?:\[\])?)\s*[:：]\s*(.+)$/);
  if (typed) {
    const rest = (typed[2] ?? '').trim();
    const dash = rest.match(/^([\w.<>[\]| ,]{1,40}?)\s*[—–]\s+(.+)$/);
    if (dash) {
      return { name: typed[1] ?? '', type: dash[1]?.trim() || undefined, description: dash[2]?.trim() };
    }
    return { name: typed[1] ?? '', type: rest };
  }
  return { name: cleaned };
}

function isParamSection(key: SectionKey): boolean {
  return key === 'inputs' || key === 'outputs';
}

const MAX_ITEMS = 24;
const MAX_STEPS = 16;

/**
 * Main entry: raw model output → validated structured explanation.
 * Never throws; degrades to `structured: false` fallback rendering.
 */
export function parseStructuredExplanation(raw: string): StructuredExplanation {
  if (!raw || raw.trim() === '') {
    return emptyExplanation(raw);
  }
  // Models sometimes HTML-escape their output ("-" as &quot;-&quot;) —
  // decode once up front so sections, snippets, comments and the plain-text
  // fallback (ex.raw) all show real text.
  const text = decodeHtmlEntities(raw);
  const result = emptyExplanation(text);

  const lines = tokenize(text);
  let current: SectionKey | undefined;
  let lastStep: ExplanationStep | undefined;
  const overviewLines: string[] = [];
  let exampleDescription: string[] = [];
  let recognizedSections = 0;

  const pushInto = (list: string[], value: string): void => {
    const v = value.trim();
    if (v && list.length < MAX_ITEMS) {
      list.push(v);
    }
  };

  const attachText = (text: string): void => {
    const clean = text.trim();
    if (!clean) {
      return;
    }
    switch (current) {
      case 'overview':
      case undefined:
        overviewLines.push(clean);
        break;
      case 'concepts': {
        for (const c of clean.split(/[,،;]/)) {
          const v = c.replace(LIST_PREFIX, '').trim();
          if (v && result.concepts.length < MAX_ITEMS) {
            result.concepts.push(v.slice(0, 40));
          }
        }
        break;
      }
      case 'inputs':
      case 'outputs': {
        const row = parseParamRow(clean);
        if (row) {
          (current === 'inputs' ? result.inputs : result.outputs).push(row);
        }
        break;
      }
      case 'insights':
        pushInto(result.insights, clean);
        break;
      case 'edgeCases':
        pushInto(result.edgeCases, clean);
        break;
      case 'errorHandling':
        pushInto(result.errorHandling, clean);
        break;
      case 'executionFlow':
        pushInto(result.executionFlow, clean);
        break;
      case 'performance':
        pushInto(result.performance, clean);
        break;
      case 'concurrency':
        pushInto(result.concurrency, clean);
        break;
      case 'bestPractices':
        pushInto(result.bestPractices, clean);
        break;
      case 'tradeoffs':
        pushInto(result.tradeoffs, clean);
        break;
      case 'usageExample':
        exampleDescription.push(clean);
        break;
      default:
        break;
    }
  };

  for (const line of lines) {
    if (line.kind === 'blank') {
      continue;
    }
    if (line.kind === 'fence') {
      const snippet: Snippet = { code: (line.text ?? '').trim(), language: line.fenceLang || undefined };
      if (!snippet.code) {
        continue;
      }
      if (current === 'usageExample') {
        result.usageExample = {
          code: snippet.code,
          language: snippet.language,
          description: exampleDescription.join(' ') || undefined,
        };
      } else if (lastStep && !lastStep.snippet) {
        lastStep.snippet = snippet;
      }
      continue;
    }
    if (line.kind === 'section') {
      recognizedSections++;
      const key = line.key!;
      if (key === 'overview') {
        current = 'overview';
        if (line.text) {
          overviewLines.push(line.text);
        }
        continue;
      }
      if (key === 'concepts') {
        current = 'concepts';
        if (line.text) {
          attachText(line.text);
        }
        continue;
      }
      if (key === 'usageExample') {
        current = 'usageExample';
        exampleDescription = line.text ? [line.text] : [];
        continue;
      }
      if (key === 'step') {
        current = 'step';
        if (result.steps.length < MAX_STEPS) {
          lastStep = {
            title: line.stepTitle?.trim() || `Step ${line.stepNumber ?? result.steps.length + 1}`,
            description: [],
          };
          result.steps.push(lastStep);
        }
        continue;
      }
      current = key;
      if (line.text) {
        if (isParamSection(key)) {
          const row = parseParamRow(line.text);
          if (row) {
            (key === 'inputs' ? result.inputs : result.outputs).push(row);
          }
        } else {
          attachText(line.text);
        }
      }
      continue;
    }
    // Plain text line.
    const text = line.text ?? '';
    if (current === 'step' && lastStep) {
      const d = text.replace(LIST_PREFIX, '').trim();
      if (d && lastStep.description.length < 8) {
        lastStep.description.push(d);
      }
    } else {
      attachText(text);
    }
  }

  result.overview = overviewLines.join(' ').replace(/\s+/g, ' ').trim();
  result.structured = recognizedSections > 0;

  normalize(result);
  return result;
}

/**
 * Validation/normalization pass: fills safe fallbacks, clamps lengths and
 * guarantees the invariants the renderer relies on.
 */
export function normalize(ex: StructuredExplanation): void {
  ex.overview = ex.overview.slice(0, 2000);
  if (!ex.overview) {
    // Derive an overview from the first step or fall back to raw first line.
    const first = ex.steps[0]?.description[0] ?? ex.raw.split('\n').find((l) => l.trim()) ?? '';
    ex.overview = first.replace(LIST_PREFIX, '').slice(0, 400).trim();
  }
  for (const step of ex.steps) {
    step.title = (step.title || 'Step').slice(0, 120);
    step.description = step.description.filter((d) => d.trim()).slice(0, 8);
    if (step.snippet && step.snippet.code.split('\n').length > 40) {
      step.snippet = { ...step.snippet, code: step.snippet.code.split('\n').slice(0, 40).join('\n') };
    }
    if (step.details) {
      step.details = step.details.filter((d) => d.trim()).slice(0, 8);
      if (step.details.length === 0) {
        step.details = undefined;
      }
    }
  }
  ex.inputs = ex.inputs.slice(0, MAX_ITEMS).filter((p) => p.name.trim());
  ex.outputs = ex.outputs.slice(0, MAX_ITEMS).filter((p) => p.name.trim());
  ex.concepts = ex.concepts.slice(0, MAX_ITEMS);
  if (ex.usageExample) {
    if (ex.usageExample.code.split('\n').length > 60) {
      ex.usageExample = { ...ex.usageExample, code: ex.usageExample.code.split('\n').slice(0, 60).join('\n') };
    }
    if (!ex.usageExample.code.trim()) {
      ex.usageExample = undefined;
    }
  }
}

/**
 * Language-aware comment formatting: header marker, indentation preservation,
 * doc/line styles, Unicode/Persian-safe text handling. Pure module.
 */
import { EXPLAINIX_MARKER } from '../types';
import type { CommentStyle } from './LanguageRegistry';

export interface FormatInput {
  /** Cleaned, plain-text explanation (no comment prefixes). */
  explanation: string;
  /** Title such as "Method GetUser" / "تابع GetUser". */
  title: string;
  style: CommentStyle;
  /** Leading whitespace of the target line (spaces/tabs as-is). */
  indent: string;
  useDocStyle: boolean;
}

/** Builds the canonical Explainix header line content (without prefix). */
export function headerText(title: string): string {
  return `⚡ ${EXPLAINIX_MARKER} — ${title}`;
}

function normalizeBody(explanation: string): string[] {
  let lines = explanation.split(/\r?\n/).map((l) => l.replace(/[ \t]+$/g, ''));
  while (lines.length > 0 && lines[0].trim() === '') {
    lines = lines.slice(1);
  }
  while (lines.length > 0 && lines[lines.length - 1].trim() === '') {
    lines = lines.slice(0, -1);
  }
  return lines;
}

/**
 * Formats the complete comment block (including header and trailing newline).
 * Line styles: every line = indent + prefix + ' ' + text.
 * Doc blocks: `/**` … ` * text` … `*​/`.
 */
export function formatCommentBlock(input: FormatInput): string {
  const { explanation, title, style, indent, useDocStyle } = input;
  const body = normalizeBody(explanation);
  const lines: string[] = [];

  const docBlock = useDocStyle && Boolean(style.docBlockStart && style.docBlockEnd);
  const docLine = useDocStyle && !docBlock && Boolean(style.docLinePrefix);

  if (docBlock) {
    const start = style.docBlockStart ?? '/**';
    const end = style.docBlockEnd ?? ' */';
    lines.push(`${indent}${start}`);
    lines.push(`${indent} * ${headerText(title)}`);
    for (const l of body) {
      lines.push(l.trim() === '' ? `${indent} *` : `${indent} * ${l}`);
    }
    lines.push(`${indent}${end}`);
  } else {
    const prefix = docLine ? (style.docLinePrefix ?? style.linePrefix) : style.linePrefix;
    lines.push(`${indent}${prefix} ${headerText(title)}`);
    for (const l of body) {
      lines.push(l.trim() === '' ? `${indent}${prefix}` : `${indent}${prefix} ${l}`);
    }
  }
  return lines.join('\n') + '\n';
}

export interface ExistingBlock {
  startLine: number;
  endLine: number;
}

/**
 * Detects an existing Explainix comment block directly above `startLine`
 * (scanning upward through contiguous comment lines).
 * Returns its inclusive line range so callers can offer replacement.
 */
export function detectExistingExplainixBlock(
  docLines: string[],
  startLine: number,
  style: CommentStyle,
): ExistingBlock | null {
  let i = startLine - 1;
  if (i < 0 || !isCommentLineSafe(docLines[i] ?? '', style)) {
    return null;
  }
  const endLine = i;
  while (i >= 0 && isCommentLineSafe(docLines[i] ?? '', style)) {
    if ((docLines[i] ?? '').includes(EXPLAINIX_MARKER)) {
      return { startLine: i, endLine };
    }
    i--;
  }
  return null;
}

/**
 * Detects an Explainix block starting at `startLine` and running downward
 * through contiguous comment lines (used for file-overview headers).
 */
export function detectExplainixBlockStartingAt(
  docLines: string[],
  startLine: number,
  style: CommentStyle,
): ExistingBlock | null {
  let i = startLine;
  if (i >= docLines.length || !isCommentLineSafe(docLines[i] ?? '', style)) {
    return null;
  }
  const startLineIdx = i;
  let lastIdx = i;
  let found = false;
  while (i < docLines.length && isCommentLineSafe(docLines[i] ?? '', style)) {
    if ((docLines[i] ?? '').includes(EXPLAINIX_MARKER)) {
      found = true;
    }
    lastIdx = i;
    i++;
  }
  return found ? { startLine: startLineIdx, endLine: lastIdx } : null;
}

function isCommentLineSafe(line: string, style: CommentStyle): boolean {
  const trimmed = line.trim();
  if (trimmed === '') {
    return false;
  }
  const prefixes = [style.linePrefix, style.docLinePrefix].filter((p): p is string => Boolean(p && p.length > 0));
  return prefixes.some((p) => trimmed.startsWith(p)) || trimmed.startsWith('/*') || trimmed.startsWith('*');
}

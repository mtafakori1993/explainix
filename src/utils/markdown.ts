/**
 * Cleans raw AI output into safe, plain comment text.
 * Pure functions — unit tested without VS Code.
 */
import { EXPLAINIX_MARKER } from '../types';
import type { CommentStyle } from '../comments/LanguageRegistry';

export class MalformedResponseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MalformedResponseError';
  }
}

/** Removes GLM/Qwen-style reasoning tags and outer markdown code fences. */
export function stripFencesAndThinking(raw: string): string {
  let text = raw.replace(/\r\n/g, '\n');
  text = text.replace(/<think>[\s\S]*?<\/think>/gi, '');
  text = text.replace(/<thinking>[\s\S]*?<\/thinking>/gi, '');
  const fenceMatch = text.match(/^\s*```[^\n]*\n([\s\S]*?)\n?```\s*$/);
  if (fenceMatch && fenceMatch[1] !== undefined) {
    text = fenceMatch[1];
  }
  return text.trim();
}

/** Converts inline markdown (bold/backticks/headings) to plain comment text. */
export function stripInlineMarkdown(line: string): string {
  let out = line;
  out = out.replace(/^\s{0,4}#{1,6}\s+/, '');
  out = out.replace(/\*\*([^*]+)\*\*/g, '$1');
  out = out.replace(/__([^_]+)__/g, '$1');
  out = out.replace(/`([^`]+)`/g, '$1');
  return out;
}

function isCommentLine(trimmed: string, style?: CommentStyle): boolean {
  if (!style) {
    return false;
  }
  const prefixes: string[] = [style.linePrefix];
  if (style.docLinePrefix) {
    prefixes.push(style.docLinePrefix);
  }
  if (style.docBlockStart) {
    prefixes.push(style.docBlockStart);
  }
  return prefixes.some((p) => p.length > 0 && trimmed.startsWith(p));
}

/**
 * Removes one leading comment prefix (and doc-block continuation markers) so
 * `formatCommentBlock` can add exactly one prefix of its own. Without this,
 * models that answer with pre-prefixed lines would produce `// // text`.
 */
function stripStylePrefix(line: string, style: CommentStyle): string {
  let out = line.replace(/^[ \t]+/, '');
  const linePrefixes = [style.docLinePrefix, style.linePrefix].filter((p): p is string => Boolean(p));
  for (const prefix of linePrefixes) {
    if (out.startsWith(prefix)) {
      return out.slice(prefix.length).replace(/^[ \t]?/, '');
    }
  }
  if (style.docBlockStart) {
    if (out.startsWith(style.docBlockStart)) {
      return out.slice(style.docBlockStart.length).replace(/^[ \t]?/, '');
    }
    if (style.docBlockEnd && out.startsWith(style.docBlockEnd.trim())) {
      return '';
    }
    if (out.startsWith('*')) {
      return out.slice(1).replace(/^[ \t]?/, '');
    }
  }
  return out;
}

/**
 * Keeps only comment-looking lines when a style is known; drops conversational
 * pre/postamble ("Sure, here is…", "Let me know if…") and any header the model
 * produced for Explainix itself (the formatter adds a canonical header).
 * Comment prefixes are stripped so the formatter re-adds exactly one.
 */
export function extractCommentBody(text: string, style?: CommentStyle): string {
  const lines = text.split('\n').map(stripInlineMarkdown);
  const dropMarkers = (arr: string[]): string[] => arr.filter((l) => !l.includes(EXPLAINIX_MARKER));

  if (!style) {
    return dropMarkers(lines).join('\n').trim();
  }
  const firstIdx = lines.findIndex((l) => isCommentLine(l.trim(), style));
  if (firstIdx === -1) {
    // Model ignored the format and returned plain text; keep it (minus markers).
    return dropMarkers(lines).join('\n').trim();
  }
  // Scan forward: keep comment lines and blank lines between them; the first
  // non-comment, non-empty line ends the block (drops trailing chatter).
  let endIdx = lines.length;
  for (let i = firstIdx; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (trimmed.includes(EXPLAINIX_MARKER)) {
      continue;
    }
    if (isCommentLine(trimmed, style) || trimmed === '') {
      continue;
    }
    endIdx = i;
    break;
  }
  const body = dropMarkers(lines.slice(firstIdx, endIdx)).map((l) => stripStylePrefix(l, style));
  return body.join('\n').trim();
}

/**
 * Full cleanup pipeline: fences/thinking tags → comment body extraction →
 * blank-line normalization. Throws MalformedResponseError when nothing usable remains.
 */
export function cleanupExplanation(raw: string, style?: CommentStyle): string {
  const stripped = stripFencesAndThinking(raw);
  if (!stripped) {
    throw new MalformedResponseError('Empty AI response');
  }
  const body = extractCommentBody(stripped, style);
  if (!body) {
    throw new MalformedResponseError('AI response contained no usable comment text');
  }
  const normalized = body
    .split('\n')
    .map((l) => l.replace(/[ \t]+$/g, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (!normalized) {
    throw new MalformedResponseError('AI response was empty after cleanup');
  }
  return normalized;
}

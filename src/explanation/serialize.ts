/**
 * Serializes a StructuredExplanation back to plain text:
 *  - `serializeForComments`: compact, labeled lines that flow through the
 *    existing cleanup + formatCommentBlock pipeline into source comments.
 *  - `serializeForCopy`: slightly richer text used by "Copy explanation".
 * Pure module — unit-testable.
 */
import type { CommentLanguage } from '../types';
import type { StructuredExplanation } from './types';

const HEADER: Record<CommentLanguage, string> = { en: 'OVERVIEW', fa: 'مرور کلی' };
const CONCEPTS: Record<CommentLanguage, string> = { en: 'CONCEPTS', fa: 'مفاهیم' };
const STEPS: Record<CommentLanguage, string> = { en: 'HOW IT WORKS', fa: 'مراحل اجرا' };
const INPUTS: Record<CommentLanguage, string> = { en: 'INPUTS', fa: 'ورودی‌ها' };
const OUTPUTS: Record<CommentLanguage, string> = { en: 'OUTPUTS', fa: 'خروجی‌ها' };
const INSIGHTS: Record<CommentLanguage, string> = { en: 'GOOD TO KNOW', fa: 'نکته‌ها' };
const EDGE: Record<CommentLanguage, string> = { en: 'EDGE CASES', fa: 'حالت‌های مرزی' };
const ERRORS: Record<CommentLanguage, string> = { en: 'ERROR HANDLING', fa: 'مدیریت خطا' };
const FLOW: Record<CommentLanguage, string> = { en: 'EXECUTION FLOW', fa: 'جریان اجرا' };
const PERF: Record<CommentLanguage, string> = { en: 'PERFORMANCE', fa: 'کارایی' };
const CONC: Record<CommentLanguage, string> = { en: 'CONCURRENCY', fa: 'همروندی' };
const PRACT: Record<CommentLanguage, string> = { en: 'BEST PRACTICES', fa: 'بهترین رویه‌ها' };
const TRADE: Record<CommentLanguage, string> = { en: 'TRADE-OFFS', fa: 'موازنه‌های طراحی' };
const EXAMPLE: Record<CommentLanguage, string> = { en: 'EXAMPLE', fa: 'مثال کاربردی' };

function section(label: Record<CommentLanguage, string>, lang: CommentLanguage): string {
  return `${label[lang]}:`;
}

function list(lines: string[], heading: string, out: string[]): void {
  if (lines.length === 0) {
    return;
  }
  out.push(heading);
  for (const l of lines) {
    out.push(`- ${l}`);
  }
}

/**
 * Compact plain text matching the depth line budgets. Code snippets are
 * intentionally omitted: the code itself stays in the editor right below the
 * inserted comments, so duplicating it inside comments is pure noise.
 */
export function serializeForComments(ex: StructuredExplanation, language: CommentLanguage): string {
  if (!ex.structured) {
    // Fallback content: use the raw text so nothing the user read is lost.
    return ex.raw.trim() || ex.overview;
  }
  const out: string[] = [];
  if (ex.overview) {
    out.push(`${section(HEADER, language)} ${ex.overview}`);
  }
  if (ex.concepts.length > 0) {
    const joiner = language === 'fa' ? '، ' : ', ';
    out.push(`${section(CONCEPTS, language)} ${ex.concepts.join(joiner)}`);
  }
  if (ex.steps.length > 0) {
    out.push(section(STEPS, language));
    ex.steps.forEach((s, i) => {
      const desc = s.description.join(' ');
      out.push(`${i + 1}. ${s.title}${desc ? ` — ${desc}` : ''}`);
    });
  }
  if (ex.inputs.length > 0) {
    out.push(section(INPUTS, language));
    for (const p of ex.inputs) {
      const type = p.type ? `: ${p.type}` : '';
      const desc = p.description ? ` — ${p.description}` : '';
      out.push(`- ${p.name}${type}${desc}`);
    }
  }
  if (ex.outputs.length > 0) {
    out.push(section(OUTPUTS, language));
    for (const p of ex.outputs) {
      const type = p.type ? `: ${p.type}` : '';
      const desc = p.description ? ` — ${p.description}` : '';
      out.push(`- ${p.name}${type}${desc}`);
    }
  }
  list(ex.insights, section(INSIGHTS, language), out);
  list(ex.edgeCases, section(EDGE, language), out);
  list(ex.errorHandling, section(ERRORS, language), out);
  list(ex.executionFlow, section(FLOW, language), out);
  list(ex.performance, section(PERF, language), out);
  list(ex.concurrency, section(CONC, language), out);
  list(ex.bestPractices, section(PRACT, language), out);
  list(ex.tradeoffs, section(TRADE, language), out);
  if (ex.usageExample?.description) {
    list([ex.usageExample.description], section(EXAMPLE, language), out);
  }
  return out.join('\n');
}

/** Human-friendly text for the "Copy explanation" clipboard action. */
export function serializeForCopy(ex: StructuredExplanation, language: CommentLanguage): string {
  if (!ex.structured) {
    return ex.raw.trim() || ex.overview;
  }
  const out: string[] = [];
  if (ex.entityName) {
    const head = [ex.entityType, ex.entityName].filter(Boolean).join(' ');
    const langTail = ex.language ? ` (${ex.language})` : '';
    out.push(`${head}${langTail}`);
    out.push('');
  }
  out.push(serializeForComments(ex, language));
  return out.join('\n');
}

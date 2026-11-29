/**
 * Prompt for "Explain Project": produces a Markdown architecture document
 * in the selected comment language. Pure module.
 */
import type { CommentLanguage, ExplanationDepth, ProjectSummary } from '../types';

export interface ProjectPromptOptions {
  language: CommentLanguage;
  depth: ExplanationDepth;
}

const SYSTEM: Record<CommentLanguage, string> = {
  en: `You are "Explainix", a senior software architect and teacher. Produce a clear architecture explanation of the given project as a Markdown document.
Rules:
- Write everything in professional technical English; keep identifiers, file paths and API names unchanged.
- Base every statement on the provided file tree, manifests and code previews; mark guesses with "Assumption:".
- Structure: # title, then sections: Overview, Project structure, Languages and dependencies, Key entry points, How components interact, Data flow, How to navigate this codebase as a newcomer.
- Do not include secrets or file contents beyond what is provided.`,
  fa: `تو «Explainix» هستی: معمار ارشد نرم‌افزار و معلم. توضیح معماری پروژه‌ی داده‌شده را به‌صورت سند Markdown تولید کن.
قوانین:
- همه‌ی متن به فارسیِ روان و فنی باشد؛ نام شناسه‌ها، مسیر فایل‌ها و APIها بدون ترجمه حفظ شود.
- هر جمله بر پایه‌ی درخت فایل، manifestها و پیش‌نمایش کدهای داده‌شده باشد؛ حدس‌ها با «فرض:» مشخص شوند.
- ساختار سند: تیتر اصلی با «#»، سپس بخش‌های: مرور کلی، ساختار پروژه، زبان‌ها و وابستگی‌ها، نقاط ورود کلیدی، تعامل اجزا، جریان داده، راهنمای ورود برای تازه‌کارها.
- هیچ secret یا محتوای فایل خارج از داده‌های ارائه‌شده درج نکن.`,
};

function renderTree(summary: ProjectSummary): string {
  const shown = summary.tree.slice(0, 400);
  const note = summary.treeTruncated ? `\n(truncated to ${summary.tree.length} of more entries)` : '';
  return shown.join('\n') + note;
}

function renderLanguageCounts(counts: Record<string, number>): string {
  const entries = Object.entries(counts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([ext, n]) => `.${ext}: ${n} files`);
  return entries.join('\n');
}

export function buildProjectMessages(
  summary: ProjectSummary,
  options: ProjectPromptOptions,
): { role: 'system' | 'user'; content: string }[] {
  const langName = options.language === 'fa' ? 'فارسی' : 'English';
  const depthLine =
    options.language === 'fa'
      ? `سطح توضیح: ${options.depth}.`
      : `Explanation depth: ${options.depth}.`;

  const manifests =
    summary.manifests.length > 0
      ? summary.manifests.map((m) => `--- ${m.path} ---\n${m.summary}`).join('\n\n')
      : options.language === 'fa'
        ? '(manifestی یافت نشد)'
        : '(no manifests found)';

  const entries =
    summary.entryPreviews.length > 0
      ? summary.entryPreviews
          .map((e) => `--- ${e.path} (preview) ---\n${e.preview.slice(0, 4000)}`)
          .join('\n\n')
      : options.language === 'fa'
        ? '(نقطه‌ورود شناسایی نشد)'
        : '(no entry points identified)';

  const user = [
    options.language === 'fa' ? `پروژه: ${summary.name}` : `Project: ${summary.name}`,
    depthLine,
    '',
    options.language === 'fa' ? 'درخت فایل‌ها:' : 'File tree:',
    renderTree(summary),
    '',
    options.language === 'fa' ? 'آمار زبان‌ها (بر اساس پسوند):' : 'Language stats (by extension):',
    renderLanguageCounts(summary.languageCounts),
    '',
    options.language === 'fa' ? 'فایل‌های manifest:' : 'Manifests:',
    manifests,
    '',
    options.language === 'fa' ? 'نقاط ورود کلیدی:' : 'Key entry points:',
    entries,
    '',
    options.language === 'fa'
      ? `سند Markdown خروجی باید کاملاً به ${langName} نوشته شود.`
      : `The resulting Markdown document must be written entirely in ${langName}.`,
  ].join('\n');

  return [
    { role: 'system' as const, content: SYSTEM[options.language] },
    { role: 'user' as const, content: user },
  ];
}

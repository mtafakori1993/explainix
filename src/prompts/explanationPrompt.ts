/**
 * Builds the educational explanation prompts (what/why/how, depth, fa/en).
 * Pure module — unit tested without VS Code.
 */
import type {
  CodeFacts,
  CommentLanguage,
  ContextBundle,
  ExplanationDepth,
  RelatedDefinition,
} from '../types';

export interface ExplanationPromptOptions {
  language: CommentLanguage;
  depth: ExplanationDepth;
}

const DEPTH_RULES: Record<CommentLanguage, Record<ExplanationDepth, string>> = {
  en: {
    beginner:
      'DEPTH: beginner. Assume the reader knows only basic programming. Define every term before using it. Prefer short sentences. Keep the whole explanation under about 25 comment lines.',
    intermediate:
      'DEPTH: intermediate. The reader knows basic programming but not this codebase. Explain concepts briefly and focus on flow and intent. Keep it under about 35 comment lines.',
    advanced:
      'DEPTH: advanced. The reader is an experienced developer new to this codebase. Focus on architecture, invariants, edge cases and design rationale. Keep it under about 45 comment lines.',
    comprehensive:
      'DEPTH: comprehensive. Teach the code thoroughly: overview, purpose, concepts, parameters/variables, step-by-step flow, inputs/outputs, error handling, assumptions, edge cases, interactions and impact of changes. Keep it focused; avoid filler. Aim for at most about 60 comment lines.',
  },
  fa: {
    beginner:
      'سطح: مبتدی. فرض کن خواننده فقط برنامه‌نویسی پایه بلد است. هر اصطلاح را پیش از استفاده تعریف کن. جمله‌ها کوتاه باشند. کل توضیح حدوداً زیر ۲۵ خط کامنت بماند.',
    intermediate:
      'سطح: متوسط. خواننده برنامه‌نویسی پایه بلد است اما این کدبیس را نمی‌شناسد. مفاهیم را کوتاه توضیح بده و روی جریان اجرا و هدف کد تمرکز کن. حدوداً زیر ۳۵ خط کامنت.',
    advanced:
      'سطح: پیشرفته. خواننده توسعه‌دهنده‌ای باتجربه است که با این کدبیس آشنا نیست. روی معماری، وضعیت‌های مرزی و دلیل تصمیم‌های طراحی تمرکز کن. حدوداً زیر ۴۵ خط کامنت.',
    comprehensive:
      'سطح: جامع. کد را کامل درس بده: مرور کلی، هدف، مفاهیم، پارامترها و متغیرها، اجرای گام‌به‌گام، ورودی/خروجی، مدیریت خطا، فرض‌ها، حالت‌های مرزی، تعامل با اجزای دیگر و اثر تغییرها. بدون حاشیه. حداکثر حدوداً ۶۰ خط کامنت.',
  },
};

const LANGUAGE_RULES: Record<CommentLanguage, string> = {
  en: 'LANGUAGE: Write ALL explanatory prose in clear, professional technical English.\nPreserve programming identifiers exactly as written: function names, class names, variable names, keywords, package names and API names are never translated.',
  fa: 'LANGUAGE (فارسی): تمام متن توضیحات باید به فارسیِ روان، دقیق و فنی نوشته شود.\n۱. شناسه‌های برنامه‌نویسی (نام توابع، کلاس‌ها، متغیرها، کلیدواژه‌ها، پکیج‌ها و APIها) را دقیقاً به شکل اصلی و انگلیسی حفظ کن؛ هرگز آن‌ها را ترجمه یا تغییر نده.\n۲. از اصطلاحات فنی استاندارد فارسی استفاده کن و در صورت نیاز معادل انگلیسی را داخل پرانتز بیاور.\n۳. متن باید در ویرایشگر خوانا باشد؛ از شکلک و کاراکترهای تزئینی استفاده نکن.',
};

const OUTPUT_RULES: Record<CommentLanguage, string> = {
  en: `OUTPUT FORMAT (strict):
- Output ONLY the explanation text using the labeled sections below; it is parsed into a structured UI automatically.
- First line must start with "OVERVIEW:" followed by a one-sentence summary.
- Then "CONCEPTS:" with comma-separated concept names on ONE line (only real, visible concepts).
- Steps: "STEP 1: <short title>" then 1-3 plain description lines. Optionally one small fenced snippet (\`\`\`lang … \`\`\`, max ~12 lines) showing ONLY the essential lines for that step.
- "INPUTS:" then one line per parameter: "name | type | role". "OUTPUTS:" then "value | type | meaning".
- Include any of these sections ONLY when relevant: "INSIGHTS:", "EDGE CASES:", "ERROR HANDLING:", "EXECUTION FLOW:", "PERFORMANCE:", "CONCURRENCY:", "BEST PRACTICES:", "TRADE-OFFS:", and "EXAMPLE:" followed by ONE fenced practical example.
- Never render sections with no content; omit their labels entirely.
- Outside snippets: no markdown, no headings with "#", no bullet symbols like "-" or "*", no comment prefixes like "//".
- Do NOT repeat the whole code. No greeting, no closing sentence. Keep lines under ~100 characters.`,
  fa: `قالب خروجی (اجباری):
- فقط متن توضیح را با بخش‌های برچسب‌دار زیر بنویس؛ خروجی به‌صورت خودکار به یک رابط ساخت‌یافته تبدیل می‌شود.
- خط اول باید با «مرور کلی:» شروع شود و یک خلاصه‌ی یک‌جمله‌ای بیاورد.
- سپس «مفاهیم:» با نام مفاهیم مرتبط در «یک» خط و جدا شده با ویرگول (فقط مفاهیم واقعاً به‌کاررفته).
- گام‌ها: «گام ۱: <عنوان کوتاه>» و بعد ۱ تا ۳ خط توضیح ساده. در صورت نیاز یک اسنیپت کوچک داخل بلوک کد (\`\`\`… \`\`\`، حداکثر ~۱۲ خط) فقط با خطوط ضروری همان گام.
- «ورودی‌ها:» سپس برای هر پارامتر یک خط: «نام | نوع | نقش». «خروجی‌ها:» سپس «مقدار | نوع | معنی».
- هر یک از این بخش‌ها را فقط اگر مرتبط‌اند بیاور: «نکته‌ها:»، «حالت‌های مرزی:»، «مدیریت خطا:»، «جریان اجرا:»، «کارایی:»، «همروندی:»، «بهترین رویه‌ها:»، «موازنه‌های طراحی:» و «مثال کاربردی:» همراه با «یک» بلوک کد عملی.
- بخش خالی را هرگز رندر نکن؛ برچسب بخش‌های بدون محتوا را اصلاً ننویس.
- بیرون از بلوک‌های کد: هیچ Markdown، تیتر با «#»، علامت فهرست («-» یا «*») یا پیشوند کامنت («//») استفاده نکن.
- کل کد را تکرار نکن؛ سلام‌واحوال‌پرسی یا جمله‌ی پایانی اضافه نکن. هر خط زیر ~۱۰۰ کاراکتر باشد.`,
};

const HONESTY_RULES: Record<CommentLanguage, string> = {
  en: 'HONESTY RULES:\n- Explain the actual implementation; never invent behavior that is not visible in the provided code or context.\n- Distinguish facts (visible in code) from guesses. Prefix guesses with "Assumption:".\n- If the code is simple, be brief. If it is complex, be thorough.\n- If something important cannot be determined from the code, say so explicitly.',
  fa: 'قوانین صداقت:\n- رفتار واقعی کد را توضیح بده؛ هرگز رفتاری که از کد و زمینه‌ی داده‌شده قابل استنتاج نیست را از خود نساز.\n- واقعیت‌های مستند در کد را از حدس‌ها جدا کن. حدس‌ها را با برچسب «فرض:» شروع کن.\n- اگر کد ساده است، کوتاه توضیح بده؛ اگر پیچیده است، جامع توضیح بده.\n- اگر چیزی مهم از کد قابل تشخیص نیست، صریح بگو که نیاز به زمینه‌ی بیشتری دارد.',
};

/** The canonical question checklist Explainix must answer when relevant. */
export function questionChecklist(language: CommentLanguage): string {
  if (language === 'fa') {
    return [
      'چک‌لیست سؤال‌ها (هرکدام که مرتبط است را پاسخ بده):',
      '۱. این کد چه‌کار می‌کند؟',
      '۲. چرا وجود دارد و چه مشکلی را حل می‌کند؟',
      '۳. چه مفاهیم و الگوهای برنامه‌نویسی‌ای به کار رفته؟',
      '۴. هر پارامتر و هر متغیر مهم چه نقشی دارد و چرا از آن نوع داده استفاده شده؟',
      '۵. کد گام‌به‌گام چگونه اجرا می‌شود و اطلاعات چگونه جریان می‌یابد؟',
      '۶. ورودی‌ها و خروجی‌ها چیست؟',
      '۷. خطاها چگونه مدیریت می‌شوند؟',
      '۸. چه فرض‌هایی در پیاده‌سازی وجود دارد و حالت‌های مرزی مهم کدام‌اند؟',
      '۹. این کد چگونه با اجزای دیگر (کلاس‌ها، ماژول‌ها، پایگاه‌داده، سرویس‌ها) تعامل می‌کند؟',
      '۱۰. کدام تصمیم‌های طراحی مهم‌اند و اگر بخشی تغییر یا حذف شود چه می‌شود؟',
      '۱۱. پیش از مطالعه‌ی این کد، یک تازه‌کار چه چیزی باید بداند؟',
    ].join('\n');
  }
  return [
    'Question checklist (answer whichever apply):',
    '1. What does this code do?',
    '2. Why does it exist and what problem does it solve?',
    '3. Which programming concepts and patterns are used?',
    '4. What role does each parameter and important variable play, and why is its data type used?',
    '5. How does the code execute step by step, and how does information flow through it?',
    '6. What are the inputs and outputs?',
    '7. How are errors handled?',
    '8. What assumptions does the implementation make, and what are the important edge cases?',
    '9. How does this code interact with other components (classes, modules, databases, services)?',
    '10. Which design decisions matter, and what would happen if a part were changed or removed?',
    '11. What should a beginner understand before studying this code?',
  ].join('\n');
}

export function buildSystemPrompt(options: ExplanationPromptOptions): string {
  const { language, depth } = options;
  const role =
    language === 'fa'
      ? 'تو «Explainix» هستی: یک معلم برنامه‌نویسی خبره که کد را از مبانی توضیح می‌دهد و به توسعه‌دهنده کمک می‌کند کد را عمیقاً بفهمد.'
      : 'You are "Explainix": an expert programming tutor that explains code from the fundamentals so developers deeply understand it.';
  return [
    role,
    LANGUAGE_RULES[language],
    DEPTH_RULES[language][depth],
    OUTPUT_RULES[language],
    HONESTY_RULES[language],
  ].join('\n\n');
}

function renderRelated(related: RelatedDefinition[], language: CommentLanguage): string {
  if (related.length === 0) {
    return language === 'fa' ? 'تعریف مرتبطی در فضای کاری پیدا نشد.' : 'No related workspace definitions were found.';
  }
  const label = language === 'fa' ? 'تعریف‌های مرتبط از فضای کاری:' : 'Related workspace definitions:';
  const blocks = related.map(
    (r) => `  - ${r.name} (${r.relPath}, ${r.languageName}):\n${r.preview
      .split('\n')
      .map((l) => `    ${l}`)
      .join('\n')}`,
  );
  return [label, ...blocks].join('\n');
}

/** Builds the complete [system, user] message pair for one explanation. */
export function buildExplanationMessages(
  bundle: ContextBundle,
  facts: CodeFacts,
  options: ExplanationPromptOptions,
): { role: 'system' | 'user'; content: string }[] {
  const langName = options.language === 'fa' ? 'فارسی' : 'English';
  const header =
    options.language === 'fa'
      ? `فایل: ${bundle.relPath} (زبان: ${facts.languageName})`
      : `File: ${bundle.relPath} (Language: ${facts.languageName})`;

  const kindLine =
    options.language === 'fa'
      ? `نوع کد انتخاب‌شده: ${facts.kind}${facts.name ? `، نام: ${facts.name}` : ''}${
          facts.params.length > 0 ? `، پارامترها: ${facts.params.join(', ')}` : ''
        }`
      : `Selected code kind: ${facts.kind}${facts.name ? `, name: ${facts.name}` : ''}${
          facts.params.length > 0 ? `, parameters: ${facts.params.join(', ')}` : ''
        }`;

  const importsLabel = options.language === 'fa' ? 'واردشده‌ها (imports):' : 'Imports:';
  const imports =
    bundle.imports.length > 0
      ? `${importsLabel}\n  ${bundle.imports.map((i) => `- ${i}`).join('\n  ')}`
      : '';

  const sections = [
    header,
    kindLine,
    '',
    options.language === 'fa' ? 'کد انتخاب‌شده:' : 'Selected code:',
    `\`\`\`\n${facts.text}\n\`\`\``,
    '',
    imports,
    '',
    renderRelated(bundle.related, options.language),
    bundle.truncatedNote ? `(${bundle.truncatedNote})` : '',
    '',
    questionChecklist(options.language),
    '',
    options.language === 'fa'
      ? `زبان پاسخ: ${langName}. فقط متن توضیح را خروجی بده.`
      : `Answer language: ${langName}. Output the explanation text only.`,
  ];

  return [
    { role: 'system' as const, content: buildSystemPrompt(options) },
    { role: 'user' as const, content: sections.filter((s) => s !== '').join('\n') },
  ];
}

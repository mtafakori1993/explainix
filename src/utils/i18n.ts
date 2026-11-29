/**
 * Localized user-facing strings. Persian (fa) is the default comment language.
 * UI language follows `explainix.commentLanguage`.
 */
import type { CommentLanguage } from '../types';

export type MessageKey =
  | 'noActiveEditor'
  | 'noWorkspaceFolder'
  | 'selectFirst'
  | 'generating'
  | 'analyzingContext'
  | 'largeSelectionNotice'
  | 'providerNotConfigured'
  | 'chooseProvider'
  | 'enterApiKey'
  | 'apiKeySaved'
  | 'apiKeyCleared'
  | 'insertedOk'
  | 'duplicateExists'
  | 'replace'
  | 'insertAnyway'
  | 'cancel'
  | 'docChanged'
  | 'retry'
  | 'malformedResponse'
  | 'requestFailed'
  | 'cancelled'
  | 'insertFailed'
  | 'fileHeaderExists'
  | 'projectDone'
  | 'undoHint'
  | 'languageChanged'
  | 'depthChanged'
  | 'providerChanged'
  | 'statusTooltip'
  | 'codexNoApiKey'
  | 'codexLoginNow'
  | 'codexNotFound'
  | 'codexOpenTerminal'
  | 'codexLoginStarted'
  | 'selectModelTitle'
  | 'modelCurrent'
  | 'modelRefresh'
  | 'modelManualEntry'
  | 'modelManualPrompt'
  | 'modelManualNoExample'
  | 'modelInvalidId'
  | 'modelSelected'
  | 'modelsRefreshed'
  | 'modelsDiscoveryUnavailable'
  | 'modelsAuthFailed'
  | 'testConnectionRunning'
  | 'testConnectionOk'
  | 'testConnectionFailed'
  | 'modelUnavailable'
  | 'selectOtherModel'
  | 'queuedAdded'
  | 'viewQueue'
  | 'duplicateQueued'
  | 'jobCompleted'
  | 'jobFailed'
  | 'jobView'
  | 'queueCancelledAll'
  | 'queueCleared'
  | 'queueRetryQueued'
  | 'queueReviewBusy'
  | 'queueReviewPending'
  | 'queueJobDocMissing'
  | 'queueJobStale'
  | 'queueInterrupted';

type Dict = Record<MessageKey, string>;

const en: Dict = {
  noActiveEditor: 'Open a source file in the editor first.',
  noWorkspaceFolder: 'Open a workspace folder to use "Explain Project".',
  selectFirst:
    'Select a piece of code first (a function, class, or block), then press Ctrl+Enter and Explainix will insert an educational explanation above it. Your code is never modified.',
  generating: 'Explainix: generating explanation…',
  analyzingContext: 'Explainix: analyzing workspace context…',
  largeSelectionNotice:
    'Large selection: the code was truncated to the configured size limit, so the explanation will stay high-level.',
  providerNotConfigured:
    'No API credential is configured for the selected provider ({provider}).',
  chooseProvider: 'Choose an AI provider',
  enterApiKey: 'Paste the API key for {provider} (stored securely in VS Code SecretStorage, never in files or logs)',
  apiKeySaved: 'API key saved securely.',
  apiKeyCleared: 'API key removed.',
  insertedOk: 'Explainix comments inserted. Undo with Ctrl+Z if needed.',
  duplicateExists: 'An Explainix explanation already exists directly above this code.',
  replace: 'Replace existing explanation',
  insertAnyway: 'Insert anyway',
  cancel: 'Cancel',
  docChanged: 'The file changed while the explanation was being generated. Nothing was inserted.',
  retry: 'Retry',
  malformedResponse: 'The AI response was malformed and could not be used. Try again.',
  requestFailed: 'Request failed: {message}',
  cancelled: 'Explanation cancelled.',
  insertFailed: 'Could not insert comments: {message}',
  fileHeaderExists: 'This file already has an Explainix overview comment.',
  projectDone: 'Project explanation generated as a Markdown document.',
  undoHint: 'Undo with Ctrl+Z',
  languageChanged: 'Comment language set to {language}.',
  depthChanged: 'Explanation depth set to {depth}.',
  providerChanged: 'AI provider set to {provider}.',
  statusTooltip: 'Explainix\nComment language: {language}\nDepth: {depth}\nProvider: {provider}',
  codexNoApiKey: 'The Codex CLI provider signs in through your browser (codex login) — no API key needed.',
  codexLoginNow: 'Login now in browser',
  codexNotFound:
    'Codex CLI ("{path}") was not found. Install it with "npm install -g @openai/codex", then sign in with "codex login" (opens your browser for the ChatGPT subscription flow).',
  codexOpenTerminal: 'Open terminal with instructions',
  codexLoginStarted:
    'Codex login started in the terminal — your browser will open. Sign in with your ChatGPT account, then press Ctrl+Enter in Explainix again.',
  selectModelTitle: 'Model for {provider} — {model}',
  modelCurrent: 'current',
  modelRefresh: '$(refresh) Refresh model list',
  modelManualEntry: '$(pencil) Enter a model ID manually…',
  modelManualPrompt: 'Model ID for {provider} (e.g. {example})',
  modelManualNoExample: 'Type the exact model ID (copied from the provider)',
  modelInvalidId: 'Enter a valid model ID (no spaces or angle brackets).',
  modelSelected: 'Model for {provider} set to "{model}".',
  modelsRefreshed: 'Model list refreshed: {count} models ({source}).',
  modelsDiscoveryUnavailable: 'Model discovery unavailable: {notice} — showing the curated list; you can also type a model ID.',
  modelsAuthFailed: 'Authentication failed while loading models: {message}',
  testConnectionRunning: 'Testing {provider} with model "{model}"…',
  testConnectionOk: '✓ Connection OK — {provider} responded via "{model}" ({tokens}).',
  testConnectionFailed: '✗ Connection test failed: {message}',
  modelUnavailable: 'The selected model "{model}" is not available on this provider/plan.',
  selectOtherModel: 'Select another model',
  queuedAdded:
    'Your request was added to the processing queue. You can follow its status in the Process Manager.',
  viewQueue: 'View processing queue',
  duplicateQueued: 'This request is already queued or processing.',
  jobCompleted: 'Processing "{title}" completed.',
  jobFailed: 'Processing "{title}" failed: {message}',
  jobView: 'View',
  queueCancelledAll: 'All queued requests were cancelled.',
  queueCleared: 'Finished processes were cleared.',
  queueRetryQueued: 'The request was re-queued.',
  queueReviewBusy: 'A review is already open — finish it first (the result stays in the Process Manager).',
  queueReviewPending: 'Result received — it opens automatically when the current process finishes.',
  queueJobDocMissing: 'The document for this request is no longer available.',
  queueJobStale: 'The code changed since this request was submitted — the explanation may no longer align. Re-select and submit again if needed.',
  queueInterrupted: 'interrupted by reload — use Retry to run it again',
};

const fa: Dict = {
  noActiveEditor: 'ابتدا یک فایل سورس را در ویرایشگر باز کنید.',
  noWorkspaceFolder: 'برای استفاده از «توضیح پروژه» ابتدا یک پوشه‌ی پروژه را باز کنید.',
  selectFirst:
    'ابتدا بخشی از کد (یک تابع، کلاس یا بلوک) را انتخاب کنید و سپس Ctrl+Enter را فشار دهید تا Explainix توضیح آموزشی را بالای آن درج کند. کد شما هرگز تغییر نمی‌کند.',
  generating: 'Explainix: در حال تولید توضیح…',
  analyzingContext: 'Explainix: در حال تحلیل زمینه‌ی پروژه…',
  largeSelectionNotice:
    'انتخاب شما بزرگ است: کد تا سقف مجاز برش خورده، بنابراین توضیح در سطح کلی‌تری ارائه می‌شود.',
  providerNotConfigured: 'برای سرویس‌دهنده‌ی انتخاب‌شده ({provider}) هیچ کلید API تنظیم نشده است.',
  chooseProvider: 'یک سرویس‌دهنده‌ی هوش مصنوعی انتخاب کنید',
  enterApiKey: 'کلید API مربوط به {provider} را وارد کنید (به‌صورت امن در SecretStorage ذخیره می‌شود؛ هرگز در فایل یا لاگ نوشته نمی‌شود)',
  apiKeySaved: 'کلید API به‌صورت امن ذخیره شد.',
  apiKeyCleared: 'کلید API حذف شد.',
  insertedOk: 'کامنت‌های Explainix درج شد. در صورت نیاز با Ctrl+Z بازگردانید.',
  duplicateExists: 'برای این بخش از قبل توضیح Explainix وجود دارد.',
  replace: 'جایگزینی توضیح قبلی',
  insertAnyway: 'به‌هرحال درج کن',
  cancel: 'انصراف',
  docChanged: 'فایل در حین تولید توضیح تغییر کرد؛ هیچ چیزی درج نشد.',
  retry: 'تلاش دوباره',
  malformedResponse: 'پاسخ هوش مصنوعی نامعتبر بود و قابل استفاده نبود. دوباره تلاش کنید.',
  requestFailed: 'درخواست ناموفق بود: {message}',
  cancelled: 'تولید توضیح لغو شد.',
  insertFailed: 'درج کامنت‌ها ممکن نشد: {message}',
  fileHeaderExists: 'این فایل از قبل توضیح مرور Explainix را دارد.',
  projectDone: 'توضیح پروژه به‌صورت یک سند Markdown تولید شد.',
  undoHint: 'بازگردانی با Ctrl+Z',
  languageChanged: 'زبان کامنت‌ها روی {language} تنظیم شد.',
  depthChanged: 'سطح توضیح روی {depth} تنظیم شد.',
  providerChanged: 'سرویس‌دهنده روی {provider} تنظیم شد.',
  statusTooltip: 'Explainix\nزبان کامنت: {language}\nسطح توضیح: {depth}\nسرویس‌دهنده: {provider}',
  codexNoApiKey: 'سرویس‌دهنده‌ی Codex CLI از طریق مرورگر وارد می‌شود (codex login) — به کلید API نیازی نیست.',
  codexLoginNow: 'ورود در مرورگر',
  codexNotFound:
    'ابزار Codex CLI («{path}») پیدا نشد. ابتدا با «npm install -g @openai/codex» نصبش کنید و سپس «codex login» را اجرا کنید (مرورگر باز می‌شود).',
  codexOpenTerminal: 'باز کردن ترمینال با راهنما',
  codexLoginStarted:
    'ورود Codex در ترمینال اجرا شد — مرورگر باز می‌شود. با حساب ChatGPT خود وارد شوید و سپس دوباره در Explainix دستور را اجرا کنید.',
  selectModelTitle: 'مدل برای {provider} — {model}',
  modelCurrent: 'فعلی',
  modelRefresh: '$(refresh) به‌روزرسانی فهرست مدل‌ها',
  modelManualEntry: '$(pencil) وارد کردن شناسه مدل به‌صورت دستی…',
  modelManualPrompt: 'شناسه مدل برای {provider} (مثلاً {example})',
  modelManualNoExample: 'شناسه دقیق مدل را وارد کنید (کپی‌شده از سرویس‌دهنده)',
  modelInvalidId: 'شناسه مدل معتبر وارد کنید (بدون فاصله یا علامت <>).',
  modelSelected: 'مدل {provider} روی «{model}» تنظیم شد.',
  modelsRefreshed: 'فهرست مدل‌ها به‌روزرسانی شد: {count} مدل ({source}).',
  modelsDiscoveryUnavailable: 'کشف خودکار مدل در دسترس نیست: {notice} — فهرست پیشنهادی نمایش داده می‌شود؛ می‌توانید شناسه مدل را دستی وارد کنید.',
  modelsAuthFailed: 'احراز هویت هنگام دریافت مدل‌ها ناموفق بود: {message}',
  testConnectionRunning: 'در حال آزمایش {provider} با مدل «{model}»…',
  testConnectionOk: '✓ اتصال برقرار است — {provider} با مدل «{model}» پاسخ داد ({tokens}).',
  testConnectionFailed: '✗ آزمایش اتصال ناموفق بود: {message}',
  modelUnavailable: 'مدل انتخاب‌شده «{model}» روی این سرویس‌دهنده/اشتراک در دسترس نیست.',
  selectOtherModel: 'انتخاب مدل دیگر',
  queuedAdded:
    'درخواست شما به صف پردازش اضافه شد. می‌توانید وضعیت آن را در بخش مدیریت پردازش‌ها مشاهده کنید.',
  viewQueue: 'مشاهده صف پردازش',
  duplicateQueued: 'این درخواست از قبل در صف پردازش وجود دارد.',
  jobCompleted: 'پردازش «{title}» تکمیل شد.',
  jobFailed: 'پردازش «{title}» ناموفق بود: {message}',
  jobView: 'مشاهده',
  queueCancelledAll: 'تمام درخواست‌های در صف لغو شدند.',
  queueCleared: 'پردازش‌های پایان‌یافته پاک شدند.',
  queueRetryQueued: 'درخواست دوباره به صف اضافه شد.',
  queueReviewBusy: 'یک بازبینی از قبل باز است — ابتدا همان را تمام کنید (نتیجه در مدیریت پردازش‌ها می‌ماند).',
  queueReviewPending: 'نتیجه دریافت شد — پس از پایان پردازش فعلی به‌صورت خودکار باز می‌شود.',
  queueJobDocMissing: 'سند مربوط به این درخواست دیگر در دسترس نیست.',
  queueJobStale: 'کد از زمان ثبت این درخواست تغییر کرده است؛ ممکن است توضیح دیگر منطبق نباشد. در صورت نیاز دوباره انتخاب و ارسال کنید.',
  queueInterrupted: 'به دلیل بارگذاری مجدد قطع شد — برای اجرای دوباره از «تلاش دوباره» استفاده کنید',
};

const dictionaries: Record<CommentLanguage, Dict> = { en, fa };

export function t(key: MessageKey, language: CommentLanguage = 'fa', params?: Record<string, string>): string {
  const dict = dictionaries[language] ?? dictionaries.fa;
  let text = dict[key] ?? en[key] ?? key;
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      text = text.split(`{${k}}`).join(v);
    }
  }
  return text;
}

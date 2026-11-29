/**
 * Localized UI strings for the Code Explanation panel.
 * Persian (fa) is the default comment language. Pure module.
 */
import type { CommentLanguage } from '../../types';

export interface PanelLabels {
  title: string;
  copyExplanation: string;
  copied: string;
  close: string;
  languageLabel: string;
  depthLabel: string;
  depthBeginner: string;
  depthIntermediate: string;
  depthAdvanced: string;
  depthComprehensive: string;
  langPersian: string;
  langEnglish: string;
  tabExplanation: string;
  tabPreview: string;
  secOverview: string;
  secHowItWorks: string;
  secInputsOutputs: string;
  secGoodToKnow: string;
  secEdgeCases: string;
  secErrorHandling: string;
  secExecutionFlow: string;
  secPerformance: string;
  secConcurrency: string;
  secBestPractices: string;
  secTradeoffs: string;
  secUsageExample: string;
  stepDetails: string;
  params: string;
  returns: string;
  initialMessage: string;
  emptyMessage: string;
  generating: string;
  streaming: string;
  ready: string;
  errorTitle: string;
  retry: string;
  stop: string;
  insert: string;
  regenerate: string;
  cancel: string;
  tokens: string;
  previewNote: string;
  previewAnchor: string;
  copySnippet: string;
  codeLabel: string;
  entityFallback: string;
  typeFallback: string;
}

const en: PanelLabels = {
  title: 'Code Explanation',
  copyExplanation: 'Copy explanation',
  copied: 'Copied',
  close: 'Close',
  languageLabel: 'Comment language',
  depthLabel: 'Explanation depth',
  depthBeginner: 'Beginner',
  depthIntermediate: 'Intermediate',
  depthAdvanced: 'Advanced',
  depthComprehensive: 'Comprehensive',
  langPersian: 'Persian',
  langEnglish: 'English',
  tabExplanation: 'Explanation',
  tabPreview: 'Comment Preview',
  secOverview: 'Overview',
  secHowItWorks: 'How It Works',
  secInputsOutputs: 'Input & Output',
  secGoodToKnow: 'Good to Know',
  secEdgeCases: 'Edge Cases',
  secErrorHandling: 'Error Handling',
  secExecutionFlow: 'Execution Flow',
  secPerformance: 'Performance',
  secConcurrency: 'Concurrency',
  secBestPractices: 'Best Practices',
  secTradeoffs: 'Trade-offs',
  secUsageExample: 'Usage Example',
  stepDetails: 'Technical details',
  params: 'Parameters',
  returns: 'Returns',
  initialMessage: 'Ready to explain your selection. Generating starts automatically.',
  emptyMessage: 'No explanation is available for this selection. Try regenerating.',
  generating: 'Generating explanation…',
  streaming: 'Streaming…',
  ready: 'Ready',
  errorTitle: 'Generation failed',
  retry: 'Retry',
  stop: 'Stop',
  insert: 'Insert Comments',
  regenerate: 'Regenerate',
  cancel: 'Cancel',
  tokens: 'tokens',
  previewNote: 'Proposed comments — nothing is written to your file until you confirm.',
  previewAnchor: 'Insertion point — comments go directly above this line',
  copySnippet: 'Copy code',
  codeLabel: 'Code',
  entityFallback: 'Code Block',
  typeFallback: 'Selection',
};

const fa: PanelLabels = {
  title: 'توضیح کد',
  copyExplanation: 'کپی توضیح',
  copied: 'کپی شد',
  close: 'بستن',
  languageLabel: 'زبان کامنت‌ها',
  depthLabel: 'سطح توضیح',
  depthBeginner: 'مبتدی',
  depthIntermediate: 'متوسط',
  depthAdvanced: 'پیشرفته',
  depthComprehensive: 'جامع',
  langPersian: 'فارسی',
  langEnglish: 'انگلیسی',
  tabExplanation: 'توضیح',
  tabPreview: 'پیش‌نمایش کامنت',
  secOverview: 'مرور کلی',
  secHowItWorks: 'چگونه کار می‌کند',
  secInputsOutputs: 'ورودی و خروجی',
  secGoodToKnow: 'خواندنی‌ها',
  secEdgeCases: 'حالت‌های مرزی',
  secErrorHandling: 'مدیریت خطا',
  secExecutionFlow: 'جریان اجرا',
  secPerformance: 'کارایی',
  secConcurrency: 'همروندی',
  secBestPractices: 'بهترین رویه‌ها',
  secTradeoffs: 'موازنه‌های طراحی',
  secUsageExample: 'مثال کاربردی',
  stepDetails: 'جزئیات فنی',
  params: 'پارامترها',
  returns: 'مقادیر بازگشتی',
  initialMessage: 'آماده‌ی توضیح انتخاب شماست. تولید به‌صورت خودکار آغاز می‌شود.',
  emptyMessage: 'برای این انتخاب توضیحی موجود نیست. دوباره تولید کنید.',
  generating: 'در حال تولید توضیح…',
  streaming: 'در حال دریافت…',
  ready: 'آماده',
  errorTitle: 'تولید ناموفق بود',
  retry: 'تلاش دوباره',
  stop: 'توقف',
  insert: 'درج کامنت‌ها',
  regenerate: 'تولید دوباره',
  cancel: 'انصراف',
  tokens: 'توکن',
  previewNote: 'کامنت‌های پیشنهادی — تا زمان تأیید شما هیچ تغییری در فایل داده نمی‌شود.',
  previewAnchor: 'نقطه‌ی درج — کامنت‌ها بالای این خط قرار می‌گیرند',
  copySnippet: 'کپی کد',
  codeLabel: 'کد',
  entityFallback: 'بلوک کد',
  typeFallback: 'انتخاب',
};

export const PANEL_LABELS: Record<CommentLanguage, PanelLabels> = { en, fa };

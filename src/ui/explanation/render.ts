/**
 * DOM rendering for the Code Explanation panel content.
 * Pure string-based component rendering + a chrome updater; the webview entry
 * wires events via delegation so streaming re-renders stay cheap.
 */
import type { CommentLanguage } from '../../types';
import type { EntityMeta, StructuredExplanation } from '../../explanation/types';
import { isEmptyExplanation } from '../../explanation/types';
import { highlightToHtml } from './highlight';
import type { PanelLabels } from './labels';

export type ViewPhase = 'initial' | 'generating' | 'streaming' | 'ready' | 'error';
export type ActiveTab = 'explanation' | 'preview';

export interface ViewState {
  phase: ViewPhase;
  language: CommentLanguage;
  depth: string;
  meta: EntityMeta;
  explanation: StructuredExplanation | undefined;
  streamChars: number;
  errorMessage: string;
  usageText: string;
  tokenCount: number | undefined;
  previewBlock: string | null;
  previewLanguage: string | undefined;
  anchorLine: string | null;
  activeTab: ActiveTab;
  showErrorBanner: boolean;
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

export function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const ICONS: Record<string, string> = {
  sparkle:
    '<path d="M12 3l1.9 4.6L18.5 9.5l-4.6 1.9L12 16l-1.9-4.6L5.5 9.5l4.6-1.9L12 3z"/><path d="M19 14l.9 2.1L22 17l-2.1.9L19 20l-.9-2.1L16 17l2.1-.9L19 14z"/>',
  globe:
    '<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3a15 15 0 0 1 0 18a15 15 0 0 1 0-18z"/>',
  gauge: '<path d="M12 15l3.5-3.5"/><path d="M20.2 15.5a8.5 8.5 0 1 0-16.4 0"/><path d="M12 15.5h.01"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/>',
  check: '<path d="M4 12.5l5 5L20 6.5"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  chevron: '<path d="M6 9l6 6 6-6"/>',
  book: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V4H6.5A2.5 2.5 0 0 0 4 6.5v13z"/><path d="M20 17v3H6.5a2.5 2.5 0 0 1 0-5H20"/>',
  list: '<path d="M9 6h12M9 12h12M9 18h12"/><circle cx="4.5" cy="6" r="1"/><circle cx="4.5" cy="12" r="1"/><circle cx="4.5" cy="18" r="1"/>',
  io: '<path d="M7 4l-4 5 4 5"/><path d="M3 9h11"/><path d="M17 10l4 5-4 5"/><path d="M21 15H10"/>',
  bulb: '<path d="M9 18h6"/><path d="M10 21h4"/><path d="M12 3a6 6 0 0 0-3.3 11c.6.5 1 1.2 1.1 2h4.4c.1-.8.5-1.5 1.1-2A6 6 0 0 0 12 3z"/>',
  alert: '<path d="M12 4L2.5 20h19L12 4z"/><path d="M12 10v4"/><path d="M12 17h.01"/>',
  shield: '<path d="M12 3l7.5 3v5c0 5-3.2 8.4-7.5 10-4.3-1.6-7.5-5-7.5-10V6L12 3z"/><path d="M9 12l2 2 4-4"/>',
  flow: '<circle cx="5" cy="6" r="2"/><circle cx="19" cy="6" r="2"/><circle cx="12" cy="18" r="2"/><path d="M7 6h10"/><path d="M12 8v8" />',
  zap: '<path d="M13 2L4.5 13.5h6L11 22l8.5-11.5h-6L13 2z"/>',
  branch: '<circle cx="6" cy="5" r="2.2"/><circle cx="6" cy="19" r="2.2"/><circle cx="18" cy="9" r="2.2"/><path d="M6 7.2v9.6"/><path d="M18 11.2c0 3.3-3 4.3-6 4.6"/>',
  practices: '<path d="M12 3l7.5 3v5c0 5-3.2 8.4-7.5 10-4.3-1.6-7.5-5-7.5-10V6L12 3z"/><path d="M9 12l2 2 4-4"/>',
  scale: '<path d="M12 3v18"/><path d="M5 7l7-2 7 2"/><path d="M5 7l-2.8 6a3.2 3.2 0 0 0 5.6 0L5 7z"/><path d="M19 7l-2.8 6a3.2 3.2 0 0 0 5.6 0L19 7z"/>',
  code: '<path d="M8 8l-4 4 4 4"/><path d="M16 8l4 4-4 4"/>',
  fileCode:
    '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9l-6-6z"/><path d="M14 3v6h6"/><path d="M10 13l-2 2 2 2"/><path d="M14 13l2 2-2 2"/>',
  rotate: '<path d="M20 11a8 8 0 1 0-2.3 6.3"/><path d="M20 5v6h-6"/>',
  square: '<rect x="7" y="7" width="10" height="10" rx="1.5"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5"/><path d="M12 8h.01"/>',
  cornerDown: '<path d="M5 4v7a3 3 0 0 0 3 3h12"/><path d="M15 10l5 4-5 4"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.5-4.5"/>',
};

export function icon(name: keyof typeof ICONS | string, size = 16, extraClass = ''): string {
  const body = ICONS[name] ?? ICONS.info;
  const cls = extraClass ? `icon ${extraClass}` : 'icon';
  return (
    `<svg class="${cls}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" ` +
    `stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`
  );
}

/* ------------------------------------------------------------------ */
/* Small components                                                    */
/* ------------------------------------------------------------------ */

function codeBlock(
  code: string,
  languageId: string | undefined,
  languageLabel: string,
  copyTitle: string,
  copyAria: string,
): string {
  const html = highlightToHtml(code, languageId);
  const lines = code.split('\n').length;
  return (
    `<figure class="code" dir="ltr"><figcaption class="code-bar">` +
    `<span class="code-lang">${icon('code', 12)}<span>${esc(languageLabel)} · ${lines} L</span></span>` +
    `<button type="button" class="ibtn" data-action="copy" data-copy="${esc(code)}" ` +
    `title="${esc(copyTitle)}" aria-label="${esc(copyAria)}">${icon('copy', 13)}</button>` +
    `</figcaption><pre class="code-pre"><code>${html}</code></pre></figure>`
  );
}

function sectionShell(id: string, iconKey: string, title: string, body: string, extraClass = ''): string {
  return (
    `<section class="section ${extraClass}" aria-labelledby="sec-${id}">` +
    `<h2 class="sec-title" id="sec-${id}">${icon(iconKey)}<span>${esc(title)}</span></h2>${body}</section>`
  );
}

function bulletList(items: string[], tone: 'neutral' | 'warn' | 'info'): string {
  const cls = tone === 'neutral' ? 'ins-list' : `ins-list tone-${tone}`;
  return `<ul class="${cls}">${items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>`;
}

/** Wraps code-ish tokens (identifiers, types) in the overview with term style. */
function richText(text: string): string {
  const escaped = esc(text);
  return escaped.replace(
    /`([^`]+)`|\b((?:[A-Z][a-z0-9]+){2,}|[a-z]+(?:_[a-z0-9]+)+|[A-Za-z]+\(\)|\w+\.\w+)\b/g,
    (match, backticked, token) => {
      if (backticked) {
        // `escaped` is already HTML-escaped once — do not escape again.
        return `<code class="term">${backticked}</code>`;
      }
      if (token && token.length >= 4) {
        return `<code class="term">${token}</code>`;
      }
      return match;
    },
  );
}

function conceptBadges(concepts: string[]): string {
  if (concepts.length === 0) {
    return '';
  }
  return (
    `<div class="badges" role="list">${concepts
      .map((c) => `<span class="badge" role="listitem">${icon('tech-dot')}${esc(c)}</span>`)
      .join('')}</div>`
  );
}

// Tiny dot used inside badges (pure CSS circle via svg keeps stroke consistent).
ICONS['tech-dot'] = '<circle cx="6" cy="12" r="2.2" fill="currentColor" stroke="none"/>';

function entityHeader(meta: EntityMeta, labels: PanelLabels): string {
  const name = meta.entityName || labels.entityFallback;
  const bits = [meta.languageName, meta.entityType].filter(Boolean).join(' · ');
  return (
    `<div class="entity">` +
    `<span class="entity-icon">${icon('fileCode', 18)}</span>` +
    `<div class="entity-text">` +
    `<div class="entity-name" dir="ltr">${esc(name)}</div>` +
    (bits ? `<div class="entity-meta">${esc(bits)}</div>` : '') +
    `</div></div>`
  );
}

function overviewSection(ex: StructuredExplanation, labels: PanelLabels): string {
  const body =
    `<p class="overview">${richText(ex.overview)}</p>${conceptBadges(ex.concepts)}`;
  return sectionShell('overview', 'book', labels.secOverview, body);
}

function timelineSection(ex: StructuredExplanation, labels: PanelLabels, languageId: string | undefined): string {
  const items = ex.steps
    .map((step, i) => {
      const details = step.details && step.details.length > 0
        ? (
          `<details class="disclose step-details"><summary>${icon('chevron', 12, 'chev')}<span>${esc(labels.stepDetails)}</span></summary>` +
          `<div class="disclose-body">${bulletList(step.details, 'neutral')}</div></details>`
        )
        : '';
      const snippet = step.snippet
        ? codeBlock(
            step.snippet.code,
            step.snippet.language || languageId,
            step.snippet.language || metaLanguageLabel(languageId),
            labels.copySnippet,
            labels.copySnippet,
          )
        : '';
      const desc = step.description.map((d) => `<p class="step-desc">${richText(d)}</p>`).join('');
      return (
        `<li class="step">` +
        `<div class="step-rail"><span class="step-num" aria-hidden="true">${i + 1}</span><span class="step-line" aria-hidden="true"></span></div>` +
        `<div class="step-body"><h3 class="step-title">${esc(step.title)}</h3>${snippet}${desc}${details}</div>` +
        `</li>`
      );
    })
    .join('');
  return sectionShell('how', 'list', labels.secHowItWorks, `<ol class="timeline">${items}</ol>`);
}

function metaLanguageLabel(languageId: string | undefined): string {
  return languageId ?? 'text';
}

function ioSection(ex: StructuredExplanation, labels: PanelLabels): string {
  const rows = (params: typeof ex.inputs, empty: string): string => {
    if (params.length === 0) {
      return `<div class="io-empty">${esc(empty)}</div>`;
    }
    return params
      .map(
        (p) =>
          `<div class="io-row">` +
          `<code class="io-name" dir="ltr">${esc(p.name)}</code>` +
          (p.type ? `<code class="io-type" dir="ltr">${esc(p.type)}</code>` : '') +
          (p.description ? `<span class="io-desc">${esc(p.description)}</span>` : '') +
          `</div>`,
      )
      .join('');
  };
  const body =
    `<div class="io-group"><h3 class="io-sub">${esc(labels.params)}</h3>${rows(ex.inputs, '—')}</div>` +
    `<div class="io-group"><h3 class="io-sub">${esc(labels.returns)}</h3>${rows(ex.outputs, '—')}</div>`;
  return sectionShell('io', 'io', labels.secInputsOutputs, body);
}

function usageSection(ex: StructuredExplanation, labels: PanelLabels, languageId: string | undefined): string {
  const u = ex.usageExample;
  if (!u) {
    return '';
  }
  const inner =
    `<div class="disclose-body">` +
    (u.description ? `<p class="muted-p">${esc(u.description)}</p>` : '') +
    codeBlock(u.code, u.language || languageId, u.language || metaLanguageLabel(languageId), labels.copySnippet, labels.copySnippet) +
    `</div>`;
  return (
    `<section class="section" aria-labelledby="sec-usage">` +
    `<details class="disclose usage" open>` +
    `<summary id="sec-usage" class="sec-title as-summary">${icon('zap')}<span>${esc(labels.secUsageExample)}</span>${icon('chevron', 13, 'chev')}</summary>` +
    inner +
    `</details></section>`
  );
}

function insightSections(ex: StructuredExplanation, labels: PanelLabels): { side: string; main: string } {
  const side: string[] = [];
  const main: string[] = [];
  if (ex.insights.length > 0) {
    side.push(sectionShell('insights', 'bulb', labels.secGoodToKnow, bulletList(ex.insights, 'info'), 'tone-info-bg'));
  }
  if (ex.edgeCases.length > 0) {
    side.push(sectionShell('edge', 'alert', labels.secEdgeCases, bulletList(ex.edgeCases, 'warn'), 'tone-warn-bg'));
  }
  if (ex.errorHandling.length > 0) {
    main.push(sectionShell('errors', 'shield', labels.secErrorHandling, bulletList(ex.errorHandling, 'neutral')));
  }
  if (ex.executionFlow.length > 0) {
    main.push(sectionShell('flow', 'flow', labels.secExecutionFlow, bulletList(ex.executionFlow, 'neutral')));
  }
  if (ex.performance.length > 0) {
    main.push(sectionShell('perf', 'zap', labels.secPerformance, bulletList(ex.performance, 'neutral')));
  }
  if (ex.concurrency.length > 0) {
    main.push(sectionShell('conc', 'branch', labels.secConcurrency, bulletList(ex.concurrency, 'neutral')));
  }
  if (ex.bestPractices.length > 0) {
    main.push(sectionShell('pract', 'practices', labels.secBestPractices, bulletList(ex.bestPractices, 'neutral')));
  }
  if (ex.tradeoffs.length > 0) {
    main.push(sectionShell('trade', 'scale', labels.secTradeoffs, bulletList(ex.tradeoffs, 'neutral')));
  }
  return { side: side.join(''), main: main.join('') };
}

/* ------------------------------------------------------------------ */
/* Fallback rendering (markdown / plain)                               */
/* ------------------------------------------------------------------ */

function miniMarkdown(raw: string): string {
  const lines = raw.split('\n');
  const out: string[] = [];
  let inList = false;
  const inline = (s: string): string =>
    esc(s)
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/`([^`]+)`/g, '<code class="term">$1</code>');
  const closeList = (): void => {
    if (inList) {
      out.push('</ul>');
      inList = false;
    }
  };
  for (const line of lines) {
    const t = line.trim();
    if (t === '') {
      closeList();
      continue;
    }
    const heading = t.match(/^#{1,6}\s+(.+)$/);
    if (heading && heading[1]) {
      closeList();
      out.push(`<h3 class="md-h">${inline(heading[1])}</h3>`);
      continue;
    }
    const item = t.match(/^[-*•]\s+(.+)$/);
    if (item && item[1]) {
      if (!inList) {
        out.push('<ul class="ins-list">');
        inList = true;
      }
      out.push(`<li>${inline(item[1])}</li>`);
      continue;
    }
    closeList();
    out.push(`<p class="md-p">${inline(t)}</p>`);
  }
  closeList();
  return out.join('');
}

function fallbackView(ex: StructuredExplanation): string {
  const body = ex.raw.trim() ? miniMarkdown(ex.raw) : `<p class="md-p">${esc(ex.overview)}</p>`;
  return `<section class="section" aria-label="Explanation">${body}</section>`;
}

/* ------------------------------------------------------------------ */
/* Comment preview tab                                                 */
/* ------------------------------------------------------------------ */

function previewView(state: ViewState, labels: PanelLabels): string {
  if (!state.previewBlock) {
    return `<div class="empty"><div class="empty-icon">${icon('info', 20)}</div><p>${esc(labels.emptyMessage)}</p></div>`;
  }
  const lines = state.previewBlock.split('\n');
  const body = lines
    .map((l) => `<span class="diff-line"><span class="diff-gutter" aria-hidden="true">+</span><span class="diff-text">${esc(l) || ' '}</span></span>`)
    .join('');
  const anchor = state.anchorLine
    ? `<div class="pv-anchor"><span class="pv-anchor-label">${esc(labels.previewAnchor)}</span><code class="pv-anchor-line" dir="ltr">${esc(state.anchorLine)}</code></div>`
    : '';
  return (
    `<div class="pv">` +
    `<div class="pv-note">${icon('info', 13)}<span>${esc(labels.previewNote)}</span></div>` +
    `<figure class="code diff" dir="ltr"><figcaption class="code-bar">` +
    `<span class="code-lang">${icon('code', 12)}<span>${esc(labels.tabPreview)} · ${lines.length} L</span></span>` +
    `<button type="button" class="ibtn" data-action="copy" data-copy="${esc(state.previewBlock)}" ` +
    `title="${esc(labels.copySnippet)}" aria-label="${esc(labels.copySnippet)}">${icon('copy', 13)}</button>` +
    `</figcaption><pre class="code-pre"><code>${body}</code></pre></figure>${anchor}</div>`
  );
}

/* ------------------------------------------------------------------ */
/* States                                                              */
/* ------------------------------------------------------------------ */

function skeletonView(): string {
  return (
    `<div class="skeleton" aria-hidden="true">` +
    `<div class="sk-entity"><div class="sk sk-icon"></div><div><div class="sk sk-line" style="width:180px"></div><div class="sk sk-line sm" style="width:120px"></div></div></div>` +
    `<div class="sk sk-line" style="width:92%"></div><div class="sk sk-line" style="width:78%"></div>` +
    `<div class="sk sk-block"></div>` +
    `<div class="sk sk-line" style="width:85%"></div><div class="sk sk-line" style="width:64%"></div>` +
    `<div class="sk sk-block tall"></div></div>`
  );
}

function initialView(labels: PanelLabels): string {
  return (
    `<div class="empty"><div class="empty-icon accent">${icon('sparkle', 22)}</div>` +
    `<p>${esc(labels.initialMessage)}</p></div>`
  );
}

function emptyView(labels: PanelLabels): string {
  return (
    `<div class="empty"><div class="empty-icon">${icon('search', 20)}</div>` +
    `<p>${esc(labels.emptyMessage)}</p></div>`
  );
}

function errorView(message: string, labels: PanelLabels): string {
  return (
    `<div class="empty error-view"><div class="empty-icon danger">${icon('alert', 20)}</div>` +
    `<h2 class="err-title">${esc(labels.errorTitle)}</h2><p class="err-msg">${esc(message)}</p>` +
    `<button type="button" class="btn secondary" data-action="retry">${icon('rotate', 13)}<span>${esc(labels.retry)}</span></button></div>`
  );
}

function errorBanner(message: string): string {
  return (
    `<div class="banner warn" role="alert">${icon('alert', 14)}<span>${esc(message)}</span>` +
    `<button type="button" class="ibtn" data-action="dismiss-banner" aria-label="dismiss">×</button></div>`
  );
}

/* ------------------------------------------------------------------ */
/* Main content composition                                            */
/* ------------------------------------------------------------------ */

export function contentHtml(state: ViewState, labels: PanelLabels): string {
  if (state.activeTab === 'preview' && state.phase === 'ready') {
    return previewView(state, labels);
  }
  switch (state.phase) {
    case 'initial':
      return initialView(labels);
    case 'generating':
      return skeletonView();
    case 'error':
      return errorView(state.errorMessage, labels);
    case 'streaming':
    case 'ready':
      break;
    default:
      return '';
  }

  const ex = state.explanation;
  if (!ex || isEmptyExplanation(ex)) {
    return emptyView(labels);
  }

  const banner = state.showErrorBanner && state.errorMessage ? errorBanner(state.errorMessage) : '';
  if (!ex.structured) {
    return banner + fallbackView(ex);
  }

  const languageId = ex.usageExample?.language || state.meta.languageId;
  const insights = insightSections(ex, labels);
  const mainCol =
    entityHeader(state.meta, labels) +
    overviewSection(ex, labels) +
    (ex.steps.length > 0 ? timelineSection(ex, labels, state.meta.languageId) : '') +
    insights.main;
  const sideCol =
    (ex.inputs.length > 0 || ex.outputs.length > 0 ? ioSection(ex, labels) : '') +
    insights.side;
  const usage = usageSection(ex, labels, languageId);

  return (
    banner +
    `<div class="cols"><div class="col col-main">${mainCol}</div><div class="col col-side">${sideCol}</div></div>` +
    usage
  );
}

/* ------------------------------------------------------------------ */
/* Chrome (header/toolbar/tabs/footer) DOM updates                     */
/* ------------------------------------------------------------------ */

export interface ChromeEls {
  title: HTMLElement;
  copyBtn: HTMLButtonElement;
  closeBtn: HTMLButtonElement;
  langSelect: HTMLSelectElement;
  depthSelect: HTMLSelectElement;
  tabs: HTMLElement;
  tabButtons: HTMLButtonElement[];
  statusDot: HTMLElement;
  statusText: HTMLElement;
  tokenText: HTMLElement;
  stopBtn: HTMLButtonElement;
  insertBtn: HTMLButtonElement;
  regenBtn: HTMLButtonElement;
  cancelBtn: HTMLButtonElement;
  panel: HTMLElement;
}

function phaseStatus(state: ViewState, labels: PanelLabels): { cls: string; text: string } {
  switch (state.phase) {
    case 'generating':
      return { cls: 'busy', text: labels.generating };
    case 'streaming':
      return { cls: 'busy pulse', text: labels.streaming };
    case 'ready':
      return { cls: 'ok', text: labels.ready };
    case 'error':
      return { cls: 'bad', text: labels.errorTitle };
    default:
      return { cls: 'idle', text: '—' };
  }
}

export function depthLabel(depth: string, labels: PanelLabels): string {
  switch (depth) {
    case 'beginner':
      return labels.depthBeginner;
    case 'intermediate':
      return labels.depthIntermediate;
    case 'advanced':
      return labels.depthAdvanced;
    default:
      return labels.depthComprehensive;
  }
}

/** Applies labels + phase state to the static chrome. */
export function updateChrome(state: ViewState, labels: PanelLabels, els: ChromeEls): void {
  els.title.textContent = labels.title;
  els.copyBtn.title = labels.copyExplanation;
  els.copyBtn.setAttribute('aria-label', labels.copyExplanation);
  els.closeBtn.title = labels.close;
  els.closeBtn.setAttribute('aria-label', labels.close);
  els.panel.setAttribute('aria-label', labels.title);

  els.langSelect.setAttribute('aria-label', labels.languageLabel);
  els.langSelect.title = labels.languageLabel;
  const optFa = els.langSelect.querySelector('option[value="fa"]') as HTMLOptionElement | null;
  const optEn = els.langSelect.querySelector('option[value="en"]') as HTMLOptionElement | null;
  if (optFa) {
    optFa.textContent = labels.langPersian;
  }
  if (optEn) {
    optEn.textContent = labels.langEnglish;
  }
  if (els.langSelect.value !== state.language) {
    els.langSelect.value = state.language;
  }

  els.depthSelect.setAttribute('aria-label', labels.depthLabel);
  els.depthSelect.title = labels.depthLabel;
  const depthMap: Record<string, string> = {
    beginner: labels.depthBeginner,
    intermediate: labels.depthIntermediate,
    advanced: labels.depthAdvanced,
    comprehensive: labels.depthComprehensive,
  };
  for (const opt of Array.from(els.depthSelect.options)) {
    const label = depthMap[opt.value];
    if (label) {
      opt.textContent = label;
    }
  }
  if (els.depthSelect.value !== state.depth) {
    els.depthSelect.value = state.depth;
  }

  // Tabs
  const tabs: Array<[HTMLButtonElement, ActiveTab]> = [
    [els.tabButtons[0]!, 'explanation'],
    [els.tabButtons[1]!, 'preview'],
  ];
  const previewDisabled = !state.previewBlock;
  if (els.tabButtons[0] && els.tabButtons[0].textContent !== labels.tabExplanation) {
    els.tabButtons[0].textContent = labels.tabExplanation;
  }
  if (els.tabButtons[1] && els.tabButtons[1].textContent !== labels.tabPreview) {
    els.tabButtons[1].textContent = labels.tabPreview;
  }
  for (const [btn, id] of tabs) {
    if (!btn) {
      continue;
    }
    const selected = state.activeTab === id;
    btn.setAttribute('aria-selected', selected ? 'true' : 'false');
    btn.tabIndex = selected ? 0 : -1;
    btn.classList.toggle('active', selected);
    if (id === 'preview') {
      btn.disabled = previewDisabled;
      btn.title = previewDisabled ? labels.emptyMessage : '';
    }
  }

  // Status
  const status = phaseStatus(state, labels);
  els.statusDot.className = `dot ${status.cls}`;
  els.statusText.textContent = status.text;
  els.tokenText.textContent =
    state.phase === 'ready' && state.tokenCount !== undefined ? `${state.tokenCount} ${labels.tokens}` : '';

  // Buttons
  const busy = state.phase === 'generating' || state.phase === 'streaming';
  const hasResult = state.phase === 'ready' && !!state.explanation && !isEmptyExplanation(state.explanation);
  els.stopBtn.hidden = !busy;
  els.stopBtn.title = labels.stop;
  els.stopBtn.setAttribute('aria-label', labels.stop);
  els.insertBtn.hidden = busy;
  els.insertBtn.disabled = !hasResult;
  els.insertBtn.querySelector('span')!.textContent = labels.insert;
  els.regenBtn.hidden = busy;
  els.regenBtn.disabled = state.phase === 'initial';
  els.regenBtn.querySelector('span')!.textContent = labels.regenerate;
  els.cancelBtn.querySelector('span')!.textContent = labels.cancel;
}

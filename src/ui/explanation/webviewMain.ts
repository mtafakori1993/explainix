/**
 * Browser entry for the Code Explanation webview (bundled separately, IIFE).
 * Owns view state, the postMessage protocol, event delegation, keyboard
 * navigation and throttled streaming renders. Presentation only — parsing
 * and serialization logic lives in shared pure modules.
 */
import { parseStructuredExplanation } from '../../explanation/parser';
import { serializeForCopy } from '../../explanation/serialize';
import { isEmptyExplanation } from '../../explanation/types';
import { PANEL_LABELS, type PanelLabels } from './labels';
import {
  contentHtml,
  icon,
  updateChrome,
  type ActiveTab,
  type ChromeEls,
  type ViewState,
} from './render';

interface vscodeApi {
  postMessage(msg: unknown): void;
  getState(): unknown;
  setState(state: unknown): void;
}

declare function acquireVsCodeApi(): vscodeApi;

const STREAM_RENDER_INTERVAL_MS = 180;

const vscode = acquireVsCodeApi();

const state: ViewState = {
  phase: 'initial',
  language: 'en',
  depth: 'comprehensive',
  meta: {},
  explanation: undefined,
  streamChars: 0,
  errorMessage: '',
  usageText: '',
  tokenCount: undefined,
  previewBlock: null,
  previewLanguage: undefined,
  anchorLine: null,
  activeTab: 'explanation',
  showErrorBanner: false,
};

let streamBuf = '';
let renderTimer: ReturnType<typeof setTimeout> | null = null;
let pinnedToBottom = true;

const els: ChromeEls = {
  title: req('panel-title'),
  copyBtn: reqBtn('btn-copy'),
  closeBtn: reqBtn('btn-close'),
  langSelect: reqSel('sel-lang'),
  depthSelect: reqSel('sel-depth'),
  tabs: req('tabs'),
  tabButtons: [reqBtn('tab-explanation'), reqBtn('tab-preview')],
  statusDot: req('status-dot'),
  statusText: req('status-text'),
  tokenText: req('token-text'),
  stopBtn: reqBtn('btn-stop'),
  insertBtn: reqBtn('btn-insert'),
  regenBtn: reqBtn('btn-regen'),
  cancelBtn: reqBtn('btn-cancel'),
  panel: req('panel'),
};

const content = req('content') as HTMLElement;

function req(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) {
    throw new Error(`missing element #${id}`);
  }
  return el;
}
function reqBtn(id: string): HTMLButtonElement {
  return req(id) as HTMLButtonElement;
}
function reqSel(id: string): HTMLSelectElement {
  return req(id) as HTMLSelectElement;
}

function labels(): PanelLabels {
  return PANEL_LABELS[state.language];
}

/* ------------------------------------------------------------------ */
/* Rendering                                                           */
/* ------------------------------------------------------------------ */

function render(): void {
  const nearBottom = content.scrollHeight - content.scrollTop - content.clientHeight < 90;
  const html = contentHtml(state, labels());
  if (content.innerHTML !== html) {
    content.innerHTML = html;
  }
  updateChrome(state, labels(), els);
  if (state.phase === 'streaming' && pinnedToBottom && nearBottom) {
    content.scrollTop = content.scrollHeight;
  }
}

function scheduleStreamRender(): void {
  if (renderTimer) {
    return;
  }
  renderTimer = setTimeout(() => {
    renderTimer = null;
    if ((state.phase === 'streaming' || state.phase === 'generating') && streamBuf.length > 0) {
      state.explanation = parseStructuredExplanation(streamBuf);
      state.phase = 'streaming';
      render();
    }
  }, STREAM_RENDER_INTERVAL_MS);
}

/* ------------------------------------------------------------------ */
/* Clipboard                                                           */
/* ------------------------------------------------------------------ */

async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    return;
  } catch {
    // Fallback for webviews without clipboard permission.
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
    } catch {
      /* ignore */
    }
    ta.remove();
  }
}

function flashCopied(button: HTMLElement): void {
  const prev = button.innerHTML;
  button.innerHTML = icon('check', 13);
  button.classList.add('did');
  setTimeout(() => {
    button.innerHTML = prev;
    button.classList.remove('did');
  }, 1200);
}

/* ------------------------------------------------------------------ */
/* Messages                                                            */
/* ------------------------------------------------------------------ */

interface Incoming {
  type: string;
  [k: string]: unknown;
}

window.addEventListener('message', (e: MessageEvent) => {
  const m = e.data as Incoming;
  if (!m || typeof m.type !== 'string') {
    return;
  }
  switch (m.type) {
    case 'state': {
      if (typeof m.language === 'string' && (m.language === 'fa' || m.language === 'en')) {
        state.language = m.language;
        document.documentElement.setAttribute('dir', m.language === 'fa' ? 'rtl' : 'ltr');
      }
      if (typeof m.depth === 'string') {
        state.depth = m.depth;
      }
      render();
      break;
    }
    case 'streamingStart': {
      streamBuf = '';
      state.streamChars = 0;
      state.explanation = undefined;
      state.errorMessage = '';
      state.usageText = '';
      state.tokenCount = undefined;
      state.previewBlock = null;
      state.anchorLine = null;
      state.showErrorBanner = false;
      state.activeTab = 'explanation';
      state.phase = 'generating';
      if (m.keepPrevious === true && streamedPrevious) {
        // Regeneration: keep previous result visible until new content streams.
        state.explanation = streamedPrevious;
        state.phase = 'streaming';
        state.errorMessage = '';
      } else if (m.keepPrevious !== true) {
        streamedPrevious = undefined;
      }
      render();
      break;
    }
    case 'chunk': {
      if (typeof m.text === 'string' && m.text) {
        streamBuf += m.text;
        state.streamChars = streamBuf.length;
        scheduleStreamRender();
      }
      break;
    }
    case 'done': {
      const raw = typeof m.raw === 'string' ? m.raw : streamBuf;
      state.explanation = m.structured
        ? normalizeIncoming(m.structured)
        : parseStructuredExplanation(raw);
      state.usageText = typeof m.usage === 'string' ? m.usage : '';
      state.tokenCount = typeof m.tokens === 'number' ? m.tokens : undefined;
      state.previewBlock = typeof m.previewBlock === 'string' && m.previewBlock ? m.previewBlock : null;
      state.anchorLine = typeof m.anchorLine === 'string' && m.anchorLine ? m.anchorLine : null;
      state.previewLanguage = typeof m.previewLanguage === 'string' ? m.previewLanguage : undefined;
      state.errorMessage = '';
      state.showErrorBanner = false;
      streamedPrevious = state.explanation && !isEmptyExplanation(state.explanation) ? state.explanation : undefined;
      state.phase = 'ready';
      render();
      break;
    }
    case 'error': {
      const message = typeof m.message === 'string' ? m.message : 'error';
      streamBuf = '';
      if (streamedPrevious && state.explanation && !isEmptyExplanation(state.explanation)) {
        // Preserve the previous successful result; surface a banner instead.
        state.errorMessage = message;
        state.showErrorBanner = true;
        state.phase = 'ready';
        state.activeTab = 'explanation';
      } else {
        state.explanation = undefined;
        state.errorMessage = message;
        state.showErrorBanner = false;
        state.phase = 'error';
      }
      render();
      break;
    }
    default:
      break;
  }
});

let streamedPrevious: ViewState['explanation'];

function normalizeIncoming(value: unknown): ViewState['explanation'] {
  // Structured payloads come from the host parser; trust shape defensively.
  if (value && typeof value === 'object') {
    return value as ViewState['explanation'];
  }
  return undefined;
}

/* ------------------------------------------------------------------ */
/* Events                                                              */
/* ------------------------------------------------------------------ */

els.copyBtn.addEventListener('click', () => {
  const ex = state.explanation;
  if (!ex) {
    return;
  }
  void copyText(serializeForCopy(ex, state.language)).then(() => flashCopied(els.copyBtn));
});

els.closeBtn.addEventListener('click', () => vscode.postMessage({ type: 'close' }));

els.langSelect.addEventListener('change', () => {
  vscode.postMessage({ type: 'language', value: els.langSelect.value });
});

els.depthSelect.addEventListener('change', () => {
  vscode.postMessage({ type: 'depth', value: els.depthSelect.value });
});

els.stopBtn.addEventListener('click', () => vscode.postMessage({ type: 'stop' }));
els.insertBtn.addEventListener('click', () => vscode.postMessage({ type: 'accept' }));
els.regenBtn.addEventListener('click', () => vscode.postMessage({ type: 'regenerate' }));
els.cancelBtn.addEventListener('click', () => vscode.postMessage({ type: 'cancel' }));

// Tab interactions (click + roving arrow-key navigation).
const tabButtons = els.tabButtons;
function activateTab(tab: ActiveTab): void {
  if (tab === 'preview' && !state.previewBlock) {
    return;
  }
  state.activeTab = tab;
  render();
  const idx = tab === 'explanation' ? 0 : 1;
  tabButtons[idx]?.focus();
}

tabButtons.forEach((btn, i) => {
  btn.addEventListener('click', () => activateTab(i === 0 ? 'explanation' : 'preview'));
  btn.addEventListener('keydown', (e: KeyboardEvent) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft' || e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      activateTab(state.activeTab === 'explanation' ? 'preview' : 'explanation');
    }
  });
});

// Delegated content actions (copy buttons, retry, dismiss).
content.addEventListener('click', (e: MouseEvent) => {
  const target = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-action]');
  if (!target) {
    return;
  }
  const action = target.getAttribute('data-action');
  if (action === 'copy') {
    const text = target.getAttribute('data-copy') ?? '';
    void copyText(text).then(() => flashCopied(target));
  } else if (action === 'retry') {
    vscode.postMessage({ type: 'regenerate' });
  } else if (action === 'dismiss-banner') {
    state.showErrorBanner = false;
    render();
  }
});

// Keep streaming pinned only while the user is at the bottom.
content.addEventListener('scroll', () => {
  pinnedToBottom = content.scrollHeight - content.scrollTop - content.clientHeight < 90;
});

// Ctrl/Cmd+C copies the full explanation when no selection is active.
document.addEventListener('keydown', (e: KeyboardEvent) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c' && !window.getSelection()?.toString()) {
    const ex = state.explanation;
    if (ex) {
      void copyText(serializeForCopy(ex, state.language));
    }
  }
  if (e.key === 'Escape') {
    vscode.postMessage({ type: 'close' });
  }
});

/* ------------------------------------------------------------------ */
/* Bootstrap                                                           */
/* ------------------------------------------------------------------ */

function bootstrap(): void {
  const bootEl = document.getElementById('bootstrap');
  let boot: { language?: string; depth?: string; meta?: unknown } = {};
  if (bootEl?.textContent) {
    try {
      boot = JSON.parse(bootEl.textContent) as typeof boot;
    } catch {
      boot = {};
    }
  }
  if (boot.language === 'fa' || boot.language === 'en') {
    state.language = boot.language;
  }
  if (typeof boot.depth === 'string') {
    state.depth = boot.depth;
  }
  if (boot.meta && typeof boot.meta === 'object') {
    state.meta = boot.meta as ViewState['meta'];
  }
  document.documentElement.setAttribute('dir', state.language === 'fa' ? 'rtl' : 'ltr');
  // Mark the panel as script-initialized (a11y: no-JS fallback never flashes).
  els.panel.classList.add('ready');
  render();
  vscode.postMessage({ type: 'ready' });
}

bootstrap();

import * as vscode from 'vscode';
import type { ModelInfo, ModelSource, ProviderId, CommentLanguage } from '../types';
import { PROVIDER_DISPLAY_NAMES, createProvider, type CancelLike } from '../providers/AIProvider';
import { formatModelDetails } from '../utils/modelCapabilities';
import {
  applyModelSelection,
  readSettings,
  syncModelAfterProviderSwitch,
  updateSetting,
} from '../settings';
import type { SecretManager } from '../security/SecretManager';
import type {
  QueueSnapshot,
  QueueUiAction,
} from '../queue/types';

type ViewMessage =
  | { type: 'explainSelection' }
  | { type: 'explainFile' }
  | { type: 'explainProject' }
  | { type: 'setLanguage'; value: 'fa' | 'en' }
  | { type: 'setDepth'; value: string }
  | { type: 'setProvider'; value: string }
  | { type: 'setModel'; value: string }
  | { type: 'refreshModels' }
  | { type: 'testConnection' }
  | { type: 'openSettings' }
  | { type: 'setApiKey' }
  | { type: 'clearApiKey' }
  | { type: 'showOutput' }
  | { type: 'queueAction'; action: QueueUiAction; id: string }
  | { type: 'queueCancelAll' }

interface ViewState {
  language: string;
  depth: string;
  provider: string;
  providerLabel: string;
  model: string;
  providerConfigured: boolean;
}

/** What the webview needs from the queue controller (loosely coupled). */
export interface QueueBridge {
  snapshotForView(): { snapshot: QueueSnapshot; language: CommentLanguage };
  handleUiAction(action: QueueUiAction, id?: string): void;
  cancelAll(): void;
  showProcesses(): void;
}

const NOOP_CANCEL: CancelLike = {
  isCancellationRequested: false,
  onCancellationRequested: () => ({ dispose(): void {} }),
};

/** Model entry sent to the webview: id plus a pre-formatted display label. */
interface ViewModelEntry {
  id: string;
  label: string;
}

/** Builds the dropdown label: "id — Name · free · 200k ctx". */
function modelDropdownLabel(model: ModelInfo): string {
  const details = formatModelDetails(model);
  const name = model.name && model.name !== model.id ? ` — ${model.name}` : '';
  return `${model.id}${name}${details ? `  ·  ${details}` : ''}`;
}

/**
 * Sidebar webview: the dedicated Explainix configuration view.
 * Provider dropdown, model dropdown (discovered/curated + manual entry),
 * language and depth dropdowns, Refresh Models and Test Connection buttons,
 * explicit status states (auth failed / discovery unsupported), and the
 * Process Manager (queue list with live status/progress and actions).
 */
export class ExplainixView {
  private view: vscode.WebviewView | undefined;
  private readonly disposables: vscode.Disposable[] = [];

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly secrets: SecretManager,
    private readonly queue?: QueueBridge,
  ) {}

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    // A re-resolved view replaces any previous visibility subscription.
    for (const d of this.disposables.splice(0)) {
      d.dispose();
    }
    view.webview.options = { enableScripts: true, localResourceRoots: [this.extensionUri] };
    view.webview.onDidReceiveMessage((msg: ViewMessage) => void this.handleMessage(msg));
    view.webview.html = this.html();
    // Re-push state + models + queue every time the panel (provider settings)
    // is opened, so lists refresh automatically.
    this.disposables.push(
      view.onDidChangeVisibility(() => {
        if (view.visible) {
          this.refresh();
        }
      }),
    );
  }

  refresh(): void {
    void this.pushState();
  }

  /** Pushes a queue snapshot into the webview (called by the controller). */
  postQueue(snapshot: QueueSnapshot, language: CommentLanguage): void {
    void this.view?.webview.postMessage({ type: 'queue', snapshot, language });
  }

  /** Scrolls the Process Manager into view (notification deep-link). */
  revealQueue(): void {
    void this.view?.webview.postMessage({ type: 'revealQueue' });
  }

  private async pushState(): Promise<void> {
    if (!this.view) {
      return;
    }
    const settings = readSettings();
    const provider = createProvider(settings.runtime, this.secrets);
    const state: ViewState = {
      language: settings.language,
      depth: settings.depth,
      provider: settings.provider,
      providerLabel: PROVIDER_DISPLAY_NAMES[settings.provider],
      model: settings.model,
      providerConfigured: await provider.isConfigured(),
    };
    await this.view.webview.postMessage({ type: 'state', state });
    if (this.queue) {
      const { snapshot, language } = this.queue.snapshotForView();
      this.postQueue(snapshot, language);
    }
  }

  private async sendModels(): Promise<void> {
    if (!this.view) {
      return;
    }
    const settings = readSettings();
    const provider = createProvider(settings.runtime, this.secrets);
    try {
      const list = await provider.listModels(NOOP_CANCEL);
      await this.postModels(list.models.map(modelDropdownLabel), list.source, list.notice ?? '', provider.currentModel(), false);
    } catch (err) {
      // Auth failures are surfaced as an explicit status in the view.
      const message = err instanceof Error ? err.message : String(err);
      await this.postModels(provider.curatedModels().map(modelDropdownLabel), 'unavailable', message, provider.currentModel(), true);
    }
  }

  private async postModels(
    models: ViewModelEntry[] | string[],
    source: ModelSource,
    notice: string,
    current: string,
    authFailed: boolean,
  ): Promise<void> {
    if (!this.view) {
      return;
    }
    const entries: ViewModelEntry[] = models.map((m) => (typeof m === 'string' ? { id: m, label: m } : m));
    await this.view.webview.postMessage({ type: 'models', models: entries, source, notice, current, authFailed });
  }

  private async handleMessage(msg: ViewMessage): Promise<void> {
    switch (msg.type) {
      case 'explainSelection':
      case 'explainFile':
      case 'explainProject':
        await vscode.commands.executeCommand(`explainix.${msg.type}`);
        break;
      case 'setLanguage':
        await updateSetting('commentLanguage', msg.value);
        this.refresh();
        break;
      case 'setDepth':
        await updateSetting('explanationDepth', msg.value);
        this.refresh();
        break;
      case 'setProvider': {
        const valid: ProviderId[] = ['openai', 'zai', 'openrouter', 'codex-cli'];
        const value = valid.includes(msg.value as ProviderId) ? (msg.value as ProviderId) : 'openai';
        await updateSetting('provider', value);
        await syncModelAfterProviderSwitch(value);
        await this.sendModels();
        this.refresh();
        break;
      }
      case 'setModel': {
        const model = msg.value.trim();
        if (model.length > 0 && !/[\s<>]/.test(model)) {
          const provider = readSettings().provider;
          await applyModelSelection(provider, model);
          vscode.window.showInformationMessage(
            `Model for ${PROVIDER_DISPLAY_NAMES[provider]} set to "${model}".`,
          );
        }
        this.refresh();
        break;
      }
      case 'refreshModels':
        await this.sendModels();
        break;
      case 'testConnection':
        await vscode.commands.executeCommand('explainix.testConnection');
        break;
      case 'openSettings':
        await vscode.commands.executeCommand('workbench.action.openSettings', '@ext:mtafakori1993.explainix');
        break;
      case 'setApiKey':
        await vscode.commands.executeCommand('explainix.setApiKey');
        this.refresh();
        break;
      case 'clearApiKey':
        await vscode.commands.executeCommand('explainix.clearApiKey');
        this.refresh();
        break;
      case 'showOutput':
        await vscode.commands.executeCommand('explainix.showOutput');
        break;
      case 'queueAction':
        this.queue?.handleUiAction(msg.action, msg.id);
        break;
      case 'queueCancelAll':
        this.queue?.cancelAll();
        break;
      default:
        break;
    }
  }

  dispose(): void {
    for (const d of this.disposables) {
      d.dispose();
    }
    this.view = undefined;
  }

  html(): string {
    const nonce = Math.random().toString(36).slice(2);
    const cspSource = this.view?.webview.cspSource ?? '';
    const logoUri = this.view?.webview.asWebviewUri(
      vscode.Uri.joinPath(this.extensionUri, 'media', 'explainix.svg'),
    );
    return `<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src ${cspSource}; script-src 'nonce-${nonce}';">
<style>
  body { font-family: var(--vscode-font-family); color: var(--vscode-foreground); padding: 10px; }
  h3 { font-size: 13px; margin: 8px 0 4px; }
  .card { border: 1px solid var(--vscode-panel-border); padding: 10px; margin-bottom: 10px; }
  button { margin-top: 6px; background: var(--vscode-button-background); color: var(--vscode-button-foreground); border: none; padding: 5px 8px; cursor: pointer; }
  button.secondary { background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); }
  select, input { width: 100%; box-sizing: border-box; background: var(--vscode-dropdown-background); color: var(--vscode-dropdown-foreground); border: 1px solid var(--vscode-dropdown-border); padding: 4px; margin-top: 2px; }
  .muted { color: var(--vscode-descriptionForeground); font-size: 11px; }
  .ok { color: var(--vscode-testing-iconPassed, #2da44e); }
  .bad { color: var(--vscode-testing-iconFailed, #f85149); }
  .warn { color: var(--vscode-editorWarning-foreground, #d29922); }
  .brand { display: flex; align-items: center; gap: 8px; }
  .brand img { width: 24px; height: 24px; }
  .row { display: flex; gap: 6px; }
  .row > button { flex: 1; }
  .qhead { display: flex; align-items: center; gap: 6px; cursor: default; }
  .badge { min-width: 18px; padding: 1px 5px; border-radius: 9px; background: var(--vscode-badge-background); color: var(--vscode-badge-foreground); font-size: 11px; text-align: center; }
  .badge.zero { display: none; }
  .job { border: 1px solid var(--vscode-panel-border); padding: 6px 8px; margin-top: 6px; border-radius: 3px; }
  .job.selected { outline: 1px solid var(--vscode-focusBorder); background: var(--vscode-list-activeSelectionBackground); }
  .jobhead { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
  .jobtitle { font-weight: 600; font-size: 12px; }
  .chip { font-size: 10px; padding: 1px 6px; border-radius: 8px; border: 1px solid var(--vscode-panel-border); }
  .chip.queued { color: var(--vscode-descriptionForeground); }
  .chip.processing { color: var(--vscode-editorInfo-foreground, #3b9eea); }
  .chip.completed { color: var(--vscode-testing-iconPassed, #2da44e); }
  .chip.failed { color: var(--vscode-testing-iconFailed, #f85149); }
  .chip.cancelled { color: var(--vscode-editorWarning-foreground, #d29922); }
  .jobdesc { font-size: 11px; color: var(--vscode-descriptionForeground); margin-top: 2px; }
  .bar { height: 4px; background: var(--vscode-progressBar-background, rgba(127,127,127,.3)); margin-top: 5px; border-radius: 2px; overflow: hidden; }
  .bar > div { height: 100%; background: var(--vscode-progressBar-background, #3b9eea); transition: width .3s; }
  .jobmeta { font-size: 11px; color: var(--vscode-descriptionForeground); margin-top: 4px; display: flex; gap: 10px; flex-wrap: wrap; }
  .joberr { font-size: 11px; color: var(--vscode-testing-iconFailed, #f85149); margin-top: 4px; word-break: break-word; }
  .jobactions { display: flex; gap: 4px; margin-top: 5px; flex-wrap: wrap; }
  .jobactions button { margin-top: 0; padding: 2px 7px; font-size: 11px; }
  .qtoolbar { display: grid; grid-template-columns: 1fr auto; gap: 5px; margin: 6px 0; }
  .qtoolbar input, .qtoolbar select { margin: 0; min-width: 0; }
  .qstats { display: flex; gap: 6px; flex-wrap: wrap; color: var(--vscode-descriptionForeground); font-size: 11px; }
  .section-label { color: var(--vscode-descriptionForeground); font-size: 10px; text-transform: uppercase; letter-spacing: .04em; margin-top: 10px; }
  .status-dot { width: 7px; height: 7px; border-radius: 50%; display: inline-block; background: currentColor; }
  .processing .status-dot { animation: pulse 1.4s ease-in-out infinite; }
  @keyframes pulse { 50% { opacity: .35; } }
  @media (max-width: 280px) { .qtoolbar { grid-template-columns: 1fr; } .jobactions button { flex: 1; } }
  #queueList:empty::after { content: attr(data-empty); color: var(--vscode-descriptionForeground); font-size: 11px; display: block; padding: 4px 0; }
</style>
</head>
<body>
  <div class="card">
    <h3 class="brand"><img src="${logoUri}" alt="Explainix logo">Explainix</h3>
    <div id="providerLine" class="muted">…</div>
    <button id="btnSel">✨ Explain Selected Code (Ctrl+Enter)</button>
    <button id="btnFile" class="secondary">Explain Entire File</button>
    <button id="btnProject" class="secondary">Explain Project</button>
  </div>
  <div class="card">
    <h3>AI Provider</h3>
    <select id="provider">
      <option value="openai">OpenAI-compatible API</option>
      <option value="zai">Z.AI GLM Coding Plan</option>
      <option value="openrouter">OpenRouter</option>
      <option value="codex-cli">ChatGPT (Codex CLI)</option>
    </select>
    <div id="providerStatus" class="muted"></div>

    <h3>AI Model</h3>
    <select id="model"></select>
    <input id="manualModel" type="text" placeholder="…or type a model ID and press Enter" />
    <div id="modelStatus" class="muted"></div>
    <div class="row">
      <button id="btnRefresh" class="secondary">⟳ Refresh Models</button>
      <button id="btnTest">✓ Test Connection</button>
    </div>
  </div>
  <div class="card" id="queueCard">
    <h3 class="qhead"><span>⚙️</span> <span id="queueTitle">Process Manager / مدیریت پردازش‌ها</span> <span id="qBadge" class="badge zero">0</span></h3>
    <div class="qtoolbar"><input id="queueSearch" type="search" placeholder="Search processes" aria-label="Search processes"><select id="queueFilter" aria-label="Filter processes"><option value="all">All</option><option value="active">Active</option><option value="queued">Queued</option><option value="completed">Completed</option><option value="failed">Failed</option><option value="cancelled">Cancelled</option><option value="favorite">Favorites</option></select></div>
    <div id="queueStats" class="qstats"></div>
    <div id="queueList" data-empty=""></div>
    <div class="row">
      <button id="btnCancelAll" class="secondary">✕ Cancel All</button>
    </div>
  </div>
  <div class="card">
    <h3>Comment Language / زبان کامنت</h3>
    <select id="lang">
      <option value="fa">فارسی (Persian)</option>
      <option value="en">English</option>
    </select>
    <h3>Explanation Depth</h3>
    <select id="depth">
      <option value="beginner">Beginner</option>
      <option value="intermediate">Intermediate</option>
      <option value="advanced">Advanced</option>
      <option value="comprehensive">Comprehensive</option>
    </select>
  </div>
  <div class="card">
    <h3>Credentials</h3>
    <button id="btnKey" class="secondary">Set API Key</button>
    <button id="btnKeyClear" class="secondary">Clear API Key</button>
    <button id="btnSettings" class="secondary">Open Settings</button>
    <button id="btnLog" class="secondary">Show Output Log</button>
  </div>
<script nonce="${nonce}">
  const vscode = acquireVsCodeApi();
  const sel = (id) => document.getElementById(id);

  sel('btnSel').onclick = () => vscode.postMessage({ type: 'explainSelection' });
  sel('btnFile').onclick = () => vscode.postMessage({ type: 'explainFile' });
  sel('btnProject').onclick = () => vscode.postMessage({ type: 'explainProject' });
  sel('btnKey').onclick = () => vscode.postMessage({ type: 'setApiKey' });
  sel('btnKeyClear').onclick = () => vscode.postMessage({ type: 'clearApiKey' });
  sel('btnSettings').onclick = () => vscode.postMessage({ type: 'openSettings' });
  sel('btnLog').onclick = () => vscode.postMessage({ type: 'showOutput' });
  sel('btnRefresh').onclick = () => vscode.postMessage({ type: 'refreshModels' });
  sel('btnTest').onclick = () => vscode.postMessage({ type: 'testConnection' });
  sel('btnCancelAll').onclick = () => vscode.postMessage({ type: 'queueCancelAll' });
   let lastSnapshot = null;
   let selectedId = null;
   sel('queueSearch').oninput = () => renderQueue(lastSnapshot, lastSnapshotLanguage);
   sel('queueFilter').onchange = () => renderQueue(lastSnapshot, lastSnapshotLanguage);
   let lastSnapshotLanguage = 'en';

  sel('lang').onchange = (e) => vscode.postMessage({ type: 'setLanguage', value: e.target.value });
  sel('depth').onchange = (e) => vscode.postMessage({ type: 'setDepth', value: e.target.value });
  sel('provider').onchange = (e) => vscode.postMessage({ type: 'setProvider', value: e.target.value });
  sel('model').onchange = (e) => { if (e.target.value) vscode.postMessage({ type: 'setModel', value: e.target.value }); };
  sel('manualModel').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && sel('manualModel').value.trim()) {
      vscode.postMessage({ type: 'setModel', value: sel('manualModel').value.trim() });
      sel('manualModel').value = '';
    }
  });

  function fillModels(models, current) {
    const dropdown = sel('model');
    dropdown.innerHTML = '';
    const seen = new Set();
    for (const m of models || []) {
      if (seen.has(m.id)) continue;
      seen.add(m.id);
      const opt = document.createElement('option');
      opt.value = m.id;
      opt.textContent = m.label || m.id;
      if (m.id === current) { opt.selected = true; }
      dropdown.appendChild(opt);
    }
    if (current && !seen.has(current)) {
      const opt = document.createElement('option');
      opt.value = current;
      opt.textContent = current + '  (configured)';
      opt.selected = true;
      dropdown.insertBefore(opt, dropdown.firstChild);
    }
  }

  // ---- Process Manager (localized fa/en, RTL-aware) -----------------------
  const L = (fa) => fa
    ? {
        title: 'مدیریت پردازش‌ها',
        empty: 'صف پردازش خالی است.',
        cancelAll: 'لغو همه',
        clearCompleted: 'پاک‌سازی پایان‌یافته‌ها',
        status: { queued: 'در صف', processing: 'در حال پردازش', completed: 'تکمیل شد', failed: 'ناموفق', cancelled: 'لغو شد' },
        position: (n) => 'موقعیت در صف: ' + faNum(n),
        eta: (t) => 'حدود ' + t + ' باقی‌مانده',
        submitted: 'ثبت',
        view: 'مشاهده',
        retry: 'تلاش دوباره',
        cancel: 'لغو',
        remove: 'حذف',
        up: 'یک پله بالاتر',
        down: 'یک پله پایین‌تر',
        review: 'نمایش نتیجه',
      }
    : {
        title: 'Process Manager',
        empty: 'The processing queue is empty.',
        cancelAll: 'Cancel All',
        clearCompleted: 'Clear Completed',
        status: { queued: 'Queued', processing: 'Processing', completed: 'Completed', failed: 'Failed', cancelled: 'Cancelled' },
        position: (n) => 'Position ' + n + ' in queue',
        eta: (t) => '~' + t + ' remaining',
        submitted: 'submitted',
        view: 'View',
        retry: 'Retry',
        cancel: 'Cancel',
        remove: 'Remove',
        up: 'Move up',
        down: 'Move down',
        review: 'Show result',
      };
  const faNum = (v) => String(v).replace(/[0-9]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'[d]);
  const clock = (ts, fa) => {
    const d = new Date(ts);
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return fa ? faNum(hh + ':' + mm) : hh + ':' + mm;
  };
  const dur = (ms, fa) => {
    const s = Math.max(1, Math.round(ms / 1000));
    const m = Math.floor(s / 60), r = s % 60;
    if (fa) return m === 0 ? faNum(r) + ' ثانیه' : (r === 0 ? faNum(m) + ' دقیقه' : faNum(m) + ' دقیقه و ' + faNum(r) + ' ثانیه');
    return m === 0 ? s + 's' : (r === 0 ? m + 'm' : m + 'm ' + r + 's');
  };
  const esc = (text) => { const el = document.createElement('span'); el.textContent = text == null ? '' : String(text); return el; };

   function renderQueue(snapshot, lang) {
     if (!snapshot) return;
     lastSnapshot = snapshot; lastSnapshotLanguage = lang;
    const fa = lang === 'fa';
    const labels = L(fa);
    document.body.dir = fa ? 'rtl' : 'ltr';
    sel('queueTitle').textContent = labels.title;
    sel('btnCancelAll').textContent = '✕ ' + labels.cancelAll;
     const list = sel('queueList');
    list.dataset.empty = labels.empty;
    list.innerHTML = '';
    const total = (snapshot.active || 0) + (snapshot.pending || 0);
    const badge = sel('qBadge');
    badge.textContent = String(total);
    badge.classList.toggle('zero', total === 0);
     const query = (sel('queueSearch').value || '').trim().toLowerCase();
     const filter = sel('queueFilter').value;
     const jobs = (snapshot.jobs || []).filter((job) => {
       const matchesText = !query || (job.title + ' ' + job.description).toLowerCase().includes(query);
       const matchesFilter = filter === 'all' || (filter === 'active' && job.status === 'processing') || filter === job.status || (filter === 'favorite' && job.favorite);
       return matchesText && matchesFilter;
     });
     sel('queueStats').textContent = String(snapshot.active || 0) + ' active · ' + String(snapshot.pending || 0) + ' queued · ' + String((snapshot.jobs || []).filter((j) => j.status === 'completed').length) + ' completed';
     for (const job of jobs) {
      const box = document.createElement('div');
       box.className = 'job ' + job.status + (job.id === selectedId ? ' selected' : '');
       box.tabIndex = 0;
       box.setAttribute('role', 'button');
       box.setAttribute('aria-label', job.title);
       box.onclick = () => { selectedId = job.id; renderQueue(snapshot, lang); };
       box.onkeydown = (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); selectedId = job.id; renderQueue(snapshot, lang); } };
      const head = document.createElement('div');
      head.className = 'jobhead';
      const chip = document.createElement('span');
      chip.className = 'chip ' + job.status;
      chip.textContent = labels.status[job.status] || job.status;
      const title = document.createElement('span');
      title.className = 'jobtitle';
      title.textContent = job.title;
       const dot = document.createElement('span'); dot.className = 'status-dot'; dot.setAttribute('aria-hidden', 'true'); head.appendChild(dot);
       head.appendChild(chip);
      head.appendChild(title);
      box.appendChild(head);
      if (job.description) {
        const desc = document.createElement('div');
        desc.className = 'jobdesc';
        desc.textContent = job.description;
        box.appendChild(desc);
      }
      if (job.status === 'processing' && typeof job.progress === 'number') {
        const bar = document.createElement('div');
        bar.className = 'bar';
        const fill = document.createElement('div');
        fill.style.width = Math.max(2, Math.min(100, Math.round(job.progress))) + '%';
        bar.appendChild(fill);
        box.appendChild(bar);
      }
      const meta = document.createElement('div');
      meta.className = 'jobmeta';
      const bits = [];
      if (job.status === 'queued' && typeof job.position === 'number') { bits.push(labels.position(job.position)); }
      if (job.submittedAt) { bits.push(labels.submitted + ': ' + clock(job.submittedAt, fa)); }
      if (job.etaMs != null) { bits.push(labels.eta(dur(job.etaMs, fa))); }
      else if (job.status === 'completed' && job.startedAt && job.finishedAt) { bits.push(dur(job.finishedAt - job.startedAt, fa)); }
      meta.textContent = bits.join('  ·  ');
      box.appendChild(meta);
      if (job.error) {
        const err = document.createElement('div');
        err.className = 'joberr';
        err.textContent = job.error;
        box.appendChild(err);
      }
      const actions = document.createElement('div');
      actions.className = 'jobactions';
      const act = (label, kind, jobId) => {
        const b = document.createElement('button');
        b.className = 'secondary';
        b.textContent = label;
        b.title = label;
         b.setAttribute('aria-label', label); b.onclick = (event) => { event.stopPropagation(); vscode.postMessage({ type: 'queueAction', action: kind, id: jobId }); };
        return b;
      };
      if (job.status === 'queued') {
        actions.appendChild(act('↑', 'up', job.id));
        actions.appendChild(act('↓', 'down', job.id));
        actions.appendChild(act('✕ ' + labels.cancel, 'cancel', job.id));
      } else if (job.status === 'processing') {
        actions.appendChild(act('✕ ' + labels.cancel, 'cancel', job.id));
      } else if (job.status === 'completed') {
         actions.appendChild(act('Open', 'view', job.id));
         actions.appendChild(act('🗑 ' + labels.remove, 'remove', job.id));
      } else if (job.status === 'failed' || job.status === 'cancelled') {
        actions.appendChild(act('⟳ ' + labels.retry, 'retry', job.id));
        actions.appendChild(act('🗑 ' + labels.remove, 'remove', job.id));
      }
       actions.appendChild(act(job.pinned ? 'Unpin' : 'Pin', 'pin', job.id));
       actions.appendChild(act(job.favorite ? 'Unfavorite' : 'Favorite', 'favorite', job.id));
       actions.appendChild(act('Rename', 'rename', job.id));
       actions.appendChild(act('Duplicate', 'duplicate', job.id));
      if (actions.childElementCount > 0) { box.appendChild(actions); }
      list.appendChild(box);
    }
  }

  window.addEventListener('message', (e) => {
    const m = e.data;
    if (m.type === 'state') {
      sel('lang').value = m.state.language;
      sel('depth').value = m.state.depth;
      sel('provider').value = m.state.provider;
      sel('providerLine').textContent = m.state.providerLabel + ' — model: ' + m.state.model;
      sel('providerStatus').innerHTML = m.state.providerConfigured
        ? '<span class="ok">● credential configured</span>'
        : '<span class="bad">● no credential — use "Set API Key" (or codex login)</span>';
      document.body.dir = m.state.language === 'fa' ? 'rtl' : 'ltr';
      vscode.postMessage({ type: 'refreshModels' });
    } else if (m.type === 'models') {
      fillModels(m.models, m.current);
      const statusEl = sel('modelStatus');
      if (m.authFailed) {
        statusEl.innerHTML = '<span class="bad">● authentication failed while loading models</span>';
      } else if (m.source === 'dynamic') {
        statusEl.innerHTML = '<span class="ok">● models discovered from the provider (' + (m.models || []).length + ')</span>';
      } else if (m.source === 'curated') {
        statusEl.innerHTML = '<span class="warn">● curated model list (provider has no discovery endpoint)</span>';
      } else {
        statusEl.innerHTML = '<span class="warn">● discovery unavailable — curated list shown; you can type any model ID</span>';
      }
    } else if (m.type === 'queue') {
      renderQueue(m.snapshot, m.language);
    } else if (m.type === 'revealQueue') {
      sel('queueCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  });

  vscode.postMessage({ type: 'refreshModels' });
</script>
</body>
</html>`;
  }
}

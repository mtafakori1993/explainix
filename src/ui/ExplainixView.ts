import * as vscode from 'vscode';
import type { ModelInfo, ModelSource } from '../types';
import { PROVIDER_DISPLAY_NAMES, createProvider, type CancelLike } from '../providers/AIProvider';
import {
  applyModelSelection,
  readSettings,
  syncModelAfterProviderSwitch,
  updateSetting,
} from '../settings';
import type { SecretManager } from '../security/SecretManager';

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
  | { type: 'showOutput' };

interface ViewState {
  language: string;
  depth: string;
  provider: string;
  providerLabel: string;
  model: string;
  providerConfigured: boolean;
}

const NOOP_CANCEL: CancelLike = {
  isCancellationRequested: false,
  onCancellationRequested: () => ({ dispose(): void {} }),
};

/**
 * Sidebar webview: the dedicated Explainix configuration view.
 * Provider dropdown, model dropdown (discovered/curated + manual entry),
 * language and depth dropdowns, Refresh Models and Test Connection buttons,
 * and explicit status states (auth failed / discovery unsupported).
 */
export class ExplainixView {
  private view: vscode.WebviewView | undefined;
  private readonly disposables: vscode.Disposable[] = [];

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly secrets: SecretManager,
  ) {}

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    view.webview.options = { enableScripts: true, localResourceRoots: [this.extensionUri] };
    view.webview.onDidReceiveMessage((msg: ViewMessage) => void this.handleMessage(msg));
    view.webview.html = this.html();
  }

  refresh(): void {
    void this.pushState();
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
  }

  private async sendModels(): Promise<void> {
    if (!this.view) {
      return;
    }
    const settings = readSettings();
    const provider = createProvider(settings.runtime, this.secrets);
    try {
      const list = await provider.listModels(NOOP_CANCEL);
      await this.postModels(list.models, list.source, list.notice ?? '', provider.currentModel(), false);
    } catch (err) {
      // Auth failures are surfaced as an explicit status in the view.
      const message = err instanceof Error ? err.message : String(err);
      await this.postModels(provider.curatedModels(), 'unavailable', message, provider.currentModel(), true);
    }
  }

  private async postModels(
    models: ModelInfo[],
    source: ModelSource,
    notice: string,
    current: string,
    authFailed: boolean,
  ): Promise<void> {
    if (!this.view) {
      return;
    }
    await this.view.webview.postMessage({ type: 'models', models, source, notice, current, authFailed });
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
        const value = msg.value === 'zai' || msg.value === 'codex-cli' || msg.value === 'openai' ? msg.value : 'openai';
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
      opt.textContent = m.id + (m.ownedBy ? '  ·  ' + m.ownedBy : '');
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
    }
  });

  vscode.postMessage({ type: 'refreshModels' });
</script>
</body>
</html>`;
  }
}

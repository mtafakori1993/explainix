import * as vscode from 'vscode';
import { getStyle } from '../comments/LanguageRegistry';
import { formatCommentBlock } from '../comments/CommentFormatter';
import { parseStructuredExplanation } from '../explanation/parser';
import { serializeForComments } from '../explanation/serialize';
import { emptyExplanation, type EntityMeta, type StructuredExplanation } from '../explanation/types';
import type { CodeKind, CommentLanguage, ExplanationDepth, UsageInfo } from '../types';
import { t } from '../utils/i18n';
import { panelHtml } from './explanation/panelHtml';

export type PreviewAction =
  | { type: 'accept'; text: string }
  | { type: 'cancel' }
  | { type: 'regenerate' };

export interface PreviewCallbacks {
  onAccept(text: string): void;
  onCancel(): void;
  onRegenerate(): void;
  onDepthChange(depth: ExplanationDepth): void;
  onLanguageChange(language: CommentLanguage): void;
}

/** Render/insert context derived from the analyzed selection (CodeFacts). */
export interface PreviewMeta extends EntityMeta {
  /** Canonical comment title, e.g. "Method GetUser". */
  title?: string;
  indent?: string;
  useDocStyle?: boolean;
  fallbackLinePrefix?: string;
  docStyle?: 'auto' | 'line' | 'doc';
  kind?: CodeKind;
  /** First source line the comments will be inserted above. */
  anchorLine?: string;
  /** Which command owns this session (used for in-panel Retry). */
  source?: 'selection' | 'file';
}

const DEPTHS: ExplanationDepth[] = ['beginner', 'intermediate', 'advanced', 'comprehensive'];

/**
 * Single-instance "Code Explanation" webview panel: structured, streamed
 * explanation rendering with comment preview, stop/regenerate and the
 * accept/cancel decision — nothing is written to the file until accept.
 */
export class PreviewPanel {
  private panel: vscode.WebviewPanel | undefined;
  private pendingResolve: ((action: PreviewAction) => void) | undefined;
  private currentEditedText = '';
  private hasResult = false;
  /** Whether the current panel page has its script/shell rendered (fresh HTML). */
  private rendered = false;
  private meta: PreviewMeta = {};
  private structured: StructuredExplanation = emptyExplanation();
  private currentLanguage: CommentLanguage = 'fa';
  private currentDepth: ExplanationDepth = 'comprehensive';
  private expectRegeneration = false;
  private stopHandler: (() => void) | undefined;

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly callbacks: PreviewCallbacks,
  ) {}

  dispose(): void {
    this.panel?.dispose();
    this.panel = undefined;
  }

  /** Cancel hook wired to the in-flight CancellationTokenSource. */
  setStopHandler(handler: (() => void) | undefined): void {
    this.stopHandler = handler;
  }

  private ensurePanel(): vscode.WebviewPanel {
    if (this.panel) {
      return this.panel;
    }
    const panel = vscode.window.createWebviewPanel(
      'explainixPreview',
      'Explainix — Code Explanation',
      { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true },
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [this.extensionUri],
      },
    );
    const tabIcon = vscode.Uri.joinPath(this.extensionUri, 'media', 'explainix-icon.png');
    panel.iconPath = { light: tabIcon, dark: tabIcon };
    panel.onDidDispose(() => {
      this.panel = undefined;
      this.rendered = false;
      this.resolvePending({ type: 'cancel' });
    });
    panel.webview.onDidReceiveMessage((msg: unknown) => this.handleMessage(msg));
    this.panel = panel;
    this.rendered = false;
    return panel;
  }

  private resolvePending(action: PreviewAction): void {
    const resolve = this.pendingResolve;
    this.pendingResolve = undefined;
    resolve?.(action);
  }

  private handleMessage(msg: unknown): void {
    if (typeof msg !== 'object' || msg === null) {
      return;
    }
    const m = msg as Record<string, unknown>;
    switch (m.type) {
      case 'accept':
        this.currentEditedText = typeof m.text === 'string' && m.text ? m.text : this.currentEditedText;
        this.resolvePending({ type: 'accept', text: this.currentEditedText });
        break;
      case 'cancel':
        this.resolvePending({ type: 'cancel' });
        break;
      case 'close':
        this.resolvePending({ type: 'cancel' });
        this.panel?.dispose();
        break;
      case 'regenerate':
        this.expectRegeneration = true;
        if (this.pendingResolve) {
          this.resolvePending({ type: 'regenerate' });
        } else {
          // Retry from an error state: no decision is pending, restart the
          // owning command directly.
          this.restartSourceCommand();
        }
        break;
      case 'stop':
        this.stopHandler?.();
        break;
      case 'depth': {
        const value = m.value as ExplanationDepth;
        if (DEPTHS.includes(value)) {
          this.currentDepth = value;
          this.callbacks.onDepthChange(value);
          void this.pushState();
        }
        break;
      }
      case 'language': {
        const value = m.value as CommentLanguage;
        if (value === 'fa' || value === 'en') {
          this.currentLanguage = value;
          this.callbacks.onLanguageChange(value);
          void this.pushState();
        }
        break;
      }
      case 'ready':
        void this.pushState();
        break;
      case 'edit':
        // Legacy free-text editing channel (kept for compatibility).
        this.currentEditedText = typeof m.text === 'string' ? m.text : '';
        break;
      default:
        break;
    }
  }

  private restartSourceCommand(): void {
    const command = this.meta.source === 'file' ? 'explainix.explainFile' : 'explainix.explainSelection';
    void vscode.commands.executeCommand(command);
  }

  private pushState(): Thenable<unknown> {
    return this.panel
      ? this.panel.webview.postMessage({ type: 'state', language: this.currentLanguage, depth: this.currentDepth })
      : Promise.resolve();
  }

  private render(): void {
    const panel = this.panel;
    if (!panel) {
      return;
    }
    const nonce = Math.random().toString(36).slice(2);
    const toUri = (p: string): string =>
      panel.webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, ...p.split('/'))).toString();
    panel.webview.html = panelHtml(
      { language: this.currentLanguage, depth: this.currentDepth, meta: this.metaEntity() },
      {
        script: toUri('dist/webview/explanation.js'),
        logo: toUri('media/explainix.svg'),
        cspSource: panel.webview.cspSource,
      },
      nonce,
    );
    this.rendered = true;
  }

  private metaEntity(): EntityMeta {
    return {
      entityName: this.meta.entityName,
      entityType: this.meta.entityType,
      languageName: this.meta.languageName,
      languageId: this.meta.languageId,
    };
  }

  /** Shows/resets the panel and starts a new streaming session. */
  beginStream(language: CommentLanguage, depth: ExplanationDepth, meta?: PreviewMeta): void {
    this.currentLanguage = language;
    this.currentDepth = depth;
    if (meta) {
      this.meta = { ...this.meta, ...meta };
    }
    const panel = this.ensurePanel();
    const regeneration = this.expectRegeneration;
    this.expectRegeneration = false;
    if (!regeneration) {
      // Fresh session: reset webview state (initial / retry-after-error path).
      this.hasResult = false;
      this.currentEditedText = '';
      this.structured = emptyExplanation();
      this.render();
    }
    void panel.webview.postMessage({
      type: 'streamingStart',
      label: t('generating', language),
      keepPrevious: regeneration,
    });
    panel.reveal(vscode.ViewColumn.Beside, true);
  }

  appendChunk(text: string): void {
    void this.panel?.webview.postMessage({ type: 'chunk', text });
  }

  finish(rawText: string, usage?: UsageInfo, language: CommentLanguage = 'fa', meta?: PreviewMeta): void {
    if (meta) {
      this.meta = { ...this.meta, ...meta };
    }
    this.hasResult = true;
    this.structured = parseStructuredExplanation(rawText);
    const commentText = serializeForComments(this.structured, language);
    this.currentEditedText = commentText;

    let previewBlock: string | null = null;
    if (this.meta.languageId && this.meta.title) {
      try {
        const style = getStyle(this.meta.languageId, this.meta.fallbackLinePrefix ?? '//');
        previewBlock = formatCommentBlock({
          explanation: commentText,
          title: this.meta.title,
          style,
          indent: this.meta.indent ?? '',
          useDocStyle: this.meta.useDocStyle ?? false,
        });
      } catch {
        previewBlock = null;
      }
    }

    const usageText = usage?.totalTokens !== undefined ? `${usage.totalTokens}` : '';
    // Recreate the panel when it was closed: "Open" in the Process Manager must
    // always work, even after the user dismissed a previous result panel.
    const panel = this.ensurePanel();
    if (!this.rendered) {
      this.render();
    }
    panel.reveal(vscode.ViewColumn.Beside, true);
    void panel.webview.postMessage({
      type: 'done',
      raw: rawText,
      structured: this.structured,
      usage: usageText,
      tokens: usage?.totalTokens,
      previewBlock,
      anchorLine: this.meta.anchorLine,
      previewLanguage: this.meta.languageId,
    });
  }

  setError(message: string, language: CommentLanguage = 'fa'): void {
    void this.panel?.webview.postMessage({ type: 'error', message });
    void language;
  }

  /** Waits for the user's accept/cancel/regenerate decision. */
  waitAction(): Promise<PreviewAction> {
    // A closed panel can never deliver a decision (e.g. closed while
    // generating) — resolve immediately so the command never hangs.
    if (!this.panel) {
      return Promise.resolve({ type: 'cancel' });
    }
    return new Promise((resolve) => {
      this.pendingResolve = resolve;
    });
  }

  get editedText(): string | undefined {
    return this.hasResult ? this.currentEditedText : undefined;
  }
}

import * as vscode from 'vscode';
import type { CommentLanguage, ExplanationDepth, ProviderId } from '../types';
import { PROVIDER_DISPLAY_NAMES } from '../providers/AIProvider';
import { readSettings, updateSetting } from '../settings';
import { t } from '../utils/i18n';

const DEPTH_LABELS: Record<ExplanationDepth, string> = {
  beginner: 'Beginner / مبتدی',
  intermediate: 'Intermediate / متوسط',
  advanced: 'Advanced / پیشرفته',
  comprehensive: 'Comprehensive / جامع',
};

/** Quick pick for the comment language; persists globally, applies instantly. */
export async function pickLanguage(): Promise<CommentLanguage | undefined> {
  const current = readSettings().language;
  const items: (vscode.QuickPickItem & { value: CommentLanguage })[] = [
    { label: '🇮🇷 $(globe) فارسی (Persian)', description: current === 'fa' ? '✓' : undefined, value: 'fa' },
    { label: '🇬🇧 $(globe) English', description: current === 'en' ? '✓' : undefined, value: 'en' },
  ];
  const picked = await vscode.window.showQuickPick(items, {
    placeHolder: t('selectFirst').length > 0 ? 'Explainix: comment language / زبان کامنت‌ها' : '',
    ignoreFocusOut: true,
  });
  if (!picked) {
    return undefined;
  }
  await updateSetting('commentLanguage', picked.value);
  return picked.value;
}

export async function pickDepth(): Promise<ExplanationDepth | undefined> {
  const current = readSettings().depth;
  const items = (Object.keys(DEPTH_LABELS) as ExplanationDepth[]).map((d) => ({
    label: DEPTH_LABELS[d],
    description: current === d ? '✓' : undefined,
    value: d,
  }));
  const picked = await vscode.window.showQuickPick(items, {
    placeHolder: 'Explainix: explanation depth',
    ignoreFocusOut: true,
  });
  if (!picked) {
    return undefined;
  }
  await updateSetting('explanationDepth', picked.value);
  return picked.value;
}

export async function pickProvider(): Promise<ProviderId | undefined> {
  const current = readSettings().provider;
  const items = (Object.keys(PROVIDER_DISPLAY_NAMES) as ProviderId[]).map((p) => ({
    label: PROVIDER_DISPLAY_NAMES[p],
    description: current === p ? '✓' : undefined,
    value: p,
  }));
  const picked = await vscode.window.showQuickPick(items, {
    placeHolder: 'Explainix: AI provider',
    ignoreFocusOut: true,
  });
  if (!picked) {
    return undefined;
  }
  await updateSetting('provider', picked.value);
  return picked.value;
}

/** Status bar item showing the active comment language; click to change. */
export class ExplainixStatusBar {
  private item: vscode.StatusBarItem | undefined;

  constructor() {
    this.item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 90);
    this.item.name = 'Explainix';
    this.item.command = 'explainix.selectLanguage';
  }

  refresh(): void {
    if (!this.item) {
      return;
    }
    const settings = readSettings();
    if (!settings.statusBar) {
      this.item.hide();
      return;
    }
    const langTag = settings.language === 'fa' ? 'FA' : 'EN';
    this.item.text = `$(sparkle) Explainix · ${langTag}`;
    this.item.tooltip = new vscode.MarkdownString(
      t('statusTooltip', settings.language, {
        language: settings.language === 'fa' ? 'فارسی' : 'English',
        depth: settings.depth,
        provider: PROVIDER_DISPLAY_NAMES[settings.provider],
      }),
    );
    this.item.show();
  }

  dispose(): void {
    this.item?.dispose();
    this.item = undefined;
  }
}

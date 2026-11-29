import * as vscode from 'vscode';
import type { ModelListResult, ModelSource, ProviderId } from '../types';
import { isValidModelId } from '../utils/modelCapabilities';
import { applyModelSelection, readSettings } from '../settings';
import { t } from '../utils/i18n';
import type { AIProvider } from '../providers/AIProvider';

export interface PickModelContext {
  provider: AIProvider;
  providerId: ProviderId;
  exampleModelId: string;
}

const SOURCE_LABEL: Record<ModelSource, string> = {
  dynamic: 'discovered from the provider',
  curated: 'curated list (officially supported models)',
  unavailable: 'discovery unavailable — curated list, manual entry allowed',
};

/**
 * "Explainix: Select AI Model" — QuickPick showing the current provider and
 * model, available models for the active provider (discovered when the
 * provider supports it, curated otherwise), a manual-entry item and a
 * refresh item. Persists per-provider + the global mirror setting.
 */
export async function pickModel(ctx: PickModelContext): Promise<string | undefined> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const settings = readSettings();
    const current = ctx.provider.currentModel();

    let list: ModelListResult;
    try {
      list = await vscode.window.withProgress(
        {
          location: vscode.ProgressLocation.Notification,
          title: `Explainix: loading models for ${ctx.provider.displayName}…`,
          cancellable: true,
        },
        async (_progress, token) => ctx.provider.listModels(token),
      );
    } catch (err) {
      // listModels throws only on auth failures; surface them clearly.
      const message = err instanceof Error ? err.message : String(err);
      void vscode.window.showErrorMessage(t('modelsAuthFailed', settings.language, { message }));
      list = { models: [], source: 'unavailable', notice: 'authentication failed' };
    }

    type Item = vscode.QuickPickItem & { value?: string; action?: 'manual' | 'refresh' };
    const items: Item[] = [
      { label: t('modelRefresh', settings.language), action: 'refresh' },
      { label: t('modelManualEntry', settings.language), action: 'manual' },
      {
        label: '',
        kind: vscode.QuickPickItemKind.Separator,
      },
      {
        label: `$(circuit-board) ${ctx.provider.displayName}`,
        description: `${list.models.length} models · ${SOURCE_LABEL[list.source]}`,
        kind: vscode.QuickPickItemKind.Default,
      },
    ];
    for (const model of list.models) {
      const isCurrent = model.id === current || (ctx.providerId === 'codex-cli' && current === 'codex default' && model.id === settings.runtime.codexCli.model);
      items.push({
        label: `${isCurrent ? '✓ ' : '$(symbol-variable) '}${model.id}`,
        description: isCurrent ? t('modelCurrent', settings.language) : model.ownedBy,
        value: model.id,
      });
    }
    // Offer the currently configured id even when discovery omits it.
    if (settings.runtime.model && !list.models.some((m) => m.id === settings.runtime.model)) {
      items.push({
        label: `✓ ${settings.runtime.model}`,
        description: `${t('modelCurrent', settings.language)} (configured)`,
        value: settings.runtime.model,
      });
    }

    const picked = await vscode.window.showQuickPick(items, {
      title: t('selectModelTitle', settings.language, {
        provider: ctx.provider.displayName,
        model: current,
      }),
      placeHolder:
        list.notice && list.source !== 'dynamic'
          ? t('modelsDiscoveryUnavailable', settings.language, { notice: list.notice })
          : t('selectModelTitle', settings.language, { provider: ctx.provider.displayName, model: current }),
      ignoreFocusOut: true,
    });

    if (!picked) {
      return undefined;
    }
    if (picked.action === 'refresh') {
      continue; // loop re-fetches the list
    }
    if (picked.action === 'manual') {
      const manual = await vscode.window.showInputBox({
        title: t('modelManualPrompt', settings.language, {
          provider: ctx.provider.displayName,
          example: ctx.exampleModelId,
        }),
        placeHolder: ctx.exampleModelId,
        ignoreFocusOut: true,
        validateInput: (value) =>
          isValidModelId(value) ? undefined : t('modelInvalidId', settings.language),
      });
      if (manual && isValidModelId(manual)) {
        await applyModelSelection(settings.provider, manual.trim());
        return manual.trim();
      }
      continue; // back to the list
    }
    if (typeof picked.value === 'string' && isValidModelId(picked.value)) {
      await applyModelSelection(settings.provider, picked.value);
      return picked.value;
    }
  }
  return undefined;
}

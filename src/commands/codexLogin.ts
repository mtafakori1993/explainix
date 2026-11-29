import { spawn } from 'node:child_process';
import * as vscode from 'vscode';
import { readSettings } from '../settings';
import { t } from '../utils/i18n';
import { logger } from '../utils/logger';

function binaryExists(path: string): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = spawn(path, ['--version'], { stdio: 'ignore', windowsHide: true });
    probe.on('error', () => resolve(false));
    probe.on('close', (code) => resolve(code === 0));
  });
}

/**
 * "Explainix: Login to ChatGPT (Codex)" — starts the official browser-based
 * OAuth flow of the Codex CLI in the integrated terminal. This is the
 * supported way to use a ChatGPT subscription: no API keys, no private APIs.
 */
export function createCodexLoginCommand(): () => Promise<void> {
  return async () => {
    const bin = readSettings().runtime.codexCli.path;
    const exists = await binaryExists(bin);
    if (!exists) {
      const open = await vscode.window.showErrorMessage(
        t('codexNotFound', readSettings().language, { path: bin }),
        t('codexOpenTerminal', readSettings().language),
      );
      if (open) {
        const terminal = vscode.window.createTerminal({ name: 'Explainix — Codex' });
        terminal.show();
        terminal.sendText('# 1) install:  npm install -g @openai/codex     2) sign in (opens browser):  codex login');
      }
      return;
    }

    const terminal = vscode.window.createTerminal({ name: 'Explainix — Codex Login' });
    terminal.show();
    terminal.sendText(`${bin} login`);
    vscode.window.showInformationMessage(t('codexLoginStarted', readSettings().language));
    logger.info('codex login started in the integrated terminal');
  };
}

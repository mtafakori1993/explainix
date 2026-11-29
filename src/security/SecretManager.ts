import * as vscode from 'vscode';

/**
 * Thin wrapper around VS Code SecretStorage.
 * API keys never touch settings.json, source files, logs, or comments.
 */
export class SecretManager {
  private cache = new Map<string, string | undefined>();
  private readonly disposables: vscode.Disposable[] = [];

  constructor(private readonly context: vscode.ExtensionContext) {
    // Keep the cache honest if another window changes the secret.
    this.disposables.push(context.secrets.onDidChange((e) => {
      this.cache.delete(e.key);
    }));
  }

  private fullKey(key: string): string {
    return key;
  }

  async get(key: string): Promise<string | undefined> {
    if (this.cache.has(key)) {
      return this.cache.get(key);
    }
    const value = await this.context.secrets.get(this.fullKey(key));
    this.cache.set(key, value);
    return value;
  }

  async set(key: string, value: string): Promise<void> {
    await this.context.secrets.store(this.fullKey(key), value);
    this.cache.set(key, value);
  }

  async delete(key: string): Promise<void> {
    await this.context.secrets.delete(this.fullKey(key));
    this.cache.set(key, undefined);
  }

  dispose(): void {
    for (const d of this.disposables) {
      d.dispose();
    }
  }
}

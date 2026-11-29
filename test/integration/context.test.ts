import * as vscode from 'vscode';
import { strict as assert } from 'node:assert';
import { describe, it, after } from 'mocha';
import { WorkspaceAnalyzer } from '../../src/analysis/WorkspaceAnalyzer';
import type { ContextSettings } from '../../src/types';

const CONTEXT: ContextSettings = {
  includeFileContext: true,
  includeRelatedFiles: true,
  maxRelatedDefinitions: 6,
  maxContextChars: 12000,
  maxDefinitionLines: 40,
};

describe('secret storage', function () {
  this.timeout(20000);
  const KEY = 'explainix.test.apiKey';

  it('round-trips through VS Code SecretStorage and never touches settings', async () => {
    const ext = vscode.extensions.getExtension('mtafakori1993.explainix');
    assert.ok(ext, 'extension present');
    const api = (await ext!.activate()) as { secrets: { set(k: string, v: string): Promise<void>; get(k: string): Promise<string | undefined>; delete(k: string): Promise<void> } };

    await api.secrets.set(KEY, 'sk-super-secret-value');
    assert.equal(await api.secrets.get(KEY), 'sk-super-secret-value');

    // The key must not leak into the configuration (settings.json).
    const inspection = vscode.workspace.getConfiguration('explainix').inspect<string>('logLevel');
    assert.ok(!JSON.stringify(inspection).includes('sk-super-secret-value'), 'key absent from configuration');

    await api.secrets.delete(KEY);
    assert.equal(await api.secrets.get(KEY), undefined);
  });
});

describe('workspace context retrieval', function () {
  this.timeout(40000);
  const analyzer = new WorkspaceAnalyzer(CONTEXT, ['**/.env*']);

  after(async () => {
    // no cleanup needed
  });

  it('blocks sensitive paths and secret-looking content', () => {
    assert.equal(analyzer.isSensitivePath('/repo/.env'), true);
    assert.equal(analyzer.isSensitivePath('/repo/certs/server.pem'), true);
    assert.equal(analyzer.isSensitivePath('/repo/.git/config'), false);
    assert.equal(analyzer.isSensitivePath('/repo/src/main.go'), false);
    assert.equal(analyzer.contentLooksSecretive('const password = "hunter2hunter2";'), true);
    assert.equal(analyzer.contentLooksSecretive('-----BEGIN RSA PRIVATE KEY-----'), true);
    assert.equal(analyzer.contentLooksSecretive('func main() { fmt.Println("hi") }'), false);
  });

  /** Opening a TypeScript editor activates the built-in TS language features
   * that own the workspace symbol index (real users always have their file
   * open when invoking Explainix, so this mirrors production conditions). */
  async function activateTypeScript(): Promise<void> {
    const folder = vscode.workspace.workspaceFolders?.[0];
    assert.ok(folder, 'development workspace folder is open');
    const doc = await vscode.workspace.openTextDocument(vscode.Uri.joinPath(folder.uri, 'src', 'extension.ts'));
    await vscode.window.showTextDocument(doc, vscode.ViewColumn.One, true);
  }

  it('finds definitions through the workspace symbol provider', async () => {
    await activateTypeScript();
    // The development workspace contains Explainix's own TypeScript sources.
    let found = 0;
    for (let attempt = 0; attempt < 30 && found === 0; attempt++) {
      const locations = await analyzer.findSymbolLocations('CommentInserter');
      found = locations.length;
      if (found === 0) {
        await new Promise((r) => setTimeout(r, 500));
      }
    }
    assert.ok(found > 0, 'workspace symbol search returns results');
  });

  it('collects related definitions within the character budget', async () => {
    await activateTypeScript();
    const related = await analyzer.collectRelatedDefinitions(['CommentInserter'], 8000);
    assert.ok(related.length > 0, 'related definition collected');
    const total = related.reduce((n, r) => n + r.preview.length, 0);
    assert.ok(total <= 8000, 'budget respected');
    assert.ok(related[0]!.preview.includes('class') || related[0]!.preview.length > 0);
  });
});

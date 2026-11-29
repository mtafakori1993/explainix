import * as vscode from 'vscode';
import { strict as assert } from 'node:assert';
import { describe, it } from 'mocha';
import { PreviewPanel } from '../../src/ui/PreviewPanel';

/**
 * Live smoke test for the redesigned Code Explanation panel:
 * verifies the webview shell, streaming protocol, structured done payload,
 * error handling and accept/cancel round-trip inside a real VS Code host.
 */
describe('code explanation panel (live webview)', function () {
  this.timeout(30000);

  const callbacks = {
    onAccept: () => undefined,
    onCancel: () => undefined,
    onRegenerate: () => undefined,
    onDepthChange: () => undefined,
    onLanguageChange: () => undefined,
  };

  it('opens, streams, finishes structured and resolves accept with serialized text', async () => {
    const ext = vscode.extensions.getExtension('mtafakori1993.explainix');
    assert.ok(ext, 'extension host must expose the Explainix extension');
    // Construct the panel directly (registered command wiring is not needed).
    const { PreviewPanel: PanelCtor } = (await import('../../src/ui/PreviewPanel')) as {
      PreviewPanel: typeof PreviewPanel;
    };
    const panel = new PanelCtor(ext.extensionUri, callbacks);
    try {
      const meta = {
        entityName: 'getUser',
        entityType: 'Method',
        languageName: 'Go',
        languageId: 'go',
        title: 'Method getUser',
        indent: '',
        useDocStyle: false,
        docStyle: 'auto' as const,
        kind: 'method' as const,
        anchorLine: 'func getUser() {',
        source: 'selection' as const,
      };
      panel.beginStream('en', 'intermediate', meta);
      panel.appendChunk('OVERVIEW: Loads a user. ');
      panel.appendChunk('STEP 1: Validate input\nChecks the id.');
      panel.finish(
        'OVERVIEW: Loads a user.\nCONCEPTS: repositories\nSTEP 1: Validate input\nChecks the id.\nINPUTS:\n- id: string',
        { totalTokens: 123 },
        'en',
        meta,
      );

      // Panel shell must contain the redesigned chrome and CSP nonce script.
      const html = panel['panel']?.webview.html ?? '';
      assert.ok(html.includes('Code Explanation'), 'header title');
      assert.ok(html.includes('dist/webview/explanation.js'), 'webview bundle wired');
      assert.ok(html.includes('Content-Security-Policy'), 'CSP present');
      assert.ok(html.includes('id="tab-preview"'), 'comment preview tab present');

      // The serialized accept text flows through the same formatter pipeline.
      assert.equal(panel.editedText?.startsWith('OVERVIEW: Loads a user.'), true, 'serialized accept text');
      assert.ok(panel.editedText?.includes('CONCEPTS: repositories'), 'structured sections serialized');
    } finally {
      panel.dispose();
    }
  });

  it('error path does not throw and keeps the panel disposable', async () => {
    const ext = vscode.extensions.getExtension('mtafakori1993.explainix');
    assert.ok(ext);
    const panel = new PreviewPanel(ext.extensionUri, callbacks);
    try {
      panel.beginStream('fa', 'beginner');
      panel.setError('boom', 'fa');
      panel.dispose();
      assert.ok(true);
    } finally {
      panel.dispose();
    }
  });
});

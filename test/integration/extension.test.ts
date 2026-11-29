import * as vscode from 'vscode';
import { strict as assert } from 'node:assert';
import { describe, it } from 'mocha';

const ALL_COMMANDS = [
  'explainix.explainSelection',
  'explainix.explainFile',
  'explainix.explainProject',
  'explainix.selectLanguage',
  'explainix.selectDepth',
  'explainix.selectProvider',
  'explainix.selectModel',
  'explainix.testConnection',
  'explainix.codexLogin',
  'explainix.setApiKey',
  'explainix.clearApiKey',
  'explainix.showOutput',
];

describe('extension manifest and command registration', () => {
  it('registers all Explainix commands', async () => {
    const ext = vscode.extensions.getExtension('mtafakori1993.explainix');
    assert.ok(ext, 'extension is present');
    await ext!.activate();
    const commands = await vscode.commands.getCommands(true);
    for (const command of ALL_COMMANDS) {
      assert.ok(commands.includes(command), `missing command: ${command}`);
    }
  });

  it('binds Ctrl+Enter / Cmd+Enter to Explain Selected Code', () => {
    const ext = vscode.extensions.getExtension('mtafakori1993.explainix')!;
    const keybindings = ext.packageJSON.contributes.keybindings as { key: string; command: string; mac?: string }[];
    const binding = keybindings.find((k) => k.command === 'explainix.explainSelection');
    assert.ok(binding, 'keybinding for explainSelection exists');
    assert.equal(binding!.key, 'ctrl+enter');
    assert.equal(binding!.mac, 'cmd+enter');
  });

  it('defaults comment language to Persian and depth to comprehensive', () => {
    const ext = vscode.extensions.getExtension('mtafakori1993.explainix')!;
    const props = ext.packageJSON.contributes.configuration.properties;
    assert.equal(props['explainix.commentLanguage'].default, 'fa');
    assert.equal(props['explainix.explanationDepth'].default, 'comprehensive');
    const enumValues = props['explainix.commentLanguage'].enum as string[];
    assert.deepEqual(enumValues, ['fa', 'en']);
  });

  it('configures the Z.AI Coding Plan endpoint, not the general API', () => {
    const ext = vscode.extensions.getExtension('mtafakori1993.explainix')!;
    const props = ext.packageJSON.contributes.configuration.properties;
    assert.equal(props['explainix.zai.baseUrl'].default, 'https://api.z.ai/api/coding/paas/v4');
    assert.equal(props['explainix.zai.model'].default, 'glm-4.6');
  });

  it('exposes language selection in settings that apply without restart', () => {
    const cfg = vscode.workspace.getConfiguration('explainix');
    assert.ok(['fa', 'en'].includes(cfg.get<string>('commentLanguage', 'fa')));
    // Language enum has exactly fa/en so the picker can switch at runtime.
    const ext = vscode.extensions.getExtension('mtafakori1993.explainix')!;
    const props = ext.packageJSON.contributes.configuration.properties;
    assert.equal(props['explainix.commentLanguage'].type, 'string');
  });

  it('registers the model and connection commands', async () => {
    await vscode.extensions.getExtension('mtafakori1993.explainix')!.activate();
    const commands = await vscode.commands.getCommands(true);
    for (const command of ['explainix.selectModel', 'explainix.testConnection', 'explainix.codexLogin']) {
      assert.ok(commands.includes(command), `missing command: ${command}`);
    }
  });

  /** Polls briefly so async config write-through can settle (VS Code quirk). */
  async function expectModelValue(key: string, expected: string, message: string): Promise<void> {
    const cfg = vscode.workspace.getConfiguration('explainix');
    for (let attempt = 0; attempt < 20; attempt++) {
      if (cfg.get<string>(key, '') === expected) {
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const inspectModel = cfg.inspect<string>('model');
    const inspectZai = cfg.inspect<string>('zai.model');
    console.log(`DBG model key=${key} got=${cfg.get<string>(key, '')}`);
    console.log(`DBG inspect model: global=${JSON.stringify(inspectModel?.globalValue)} default=${JSON.stringify(inspectModel?.defaultValue)}`);
    console.log(`DBG inspect zai.model: global=${JSON.stringify(inspectZai?.globalValue)} default=${JSON.stringify(inspectZai?.defaultValue)}`);
    assert.equal(cfg.get<string>(key, ''), expected, message);
  }

  it('keeps per-provider model preferences and restores them on provider switch', async () => {
    const { applyModelSelection, syncModelAfterProviderSwitch, modelOf } = await import('../../src/settings');
    const cfg = vscode.workspace.getConfiguration('explainix');
    try {
      // Real flow: openai is active, the user picks a model for it.
      await cfg.update('provider', 'openai', vscode.ConfigurationTarget.Global);
      await applyModelSelection('openai', 'gpt-4o-int-test');
      // Then the user switches to the Z.AI Coding Plan and picks its model.
      await cfg.update('provider', 'zai', vscode.ConfigurationTarget.Global);
      await applyModelSelection('zai', 'glm-4.6-int-test');
      // Each provider keeps its own durable preference… (read via a fresh
      // configuration instance and polled — stale instances may lag behind
      // writes made through other instances.)
      await expectModelValue('openai.model', 'gpt-4o-int-test', 'openai model stored per provider');
      await expectModelValue('zai.model', 'glm-4.6-int-test', 'zai model stored per provider');
      assert.equal(modelOf('openai', vscode.workspace.getConfiguration('explainix')), 'gpt-4o-int-test');
      assert.equal(modelOf('zai', vscode.workspace.getConfiguration('explainix')), 'glm-4.6-int-test');
      // …and switching providers restores that provider's previous model.
      await syncModelAfterProviderSwitch('zai');
      await expectModelValue('model', 'glm-4.6-int-test', 'zai model restored on switch');
      await cfg.update('provider', 'openai', vscode.ConfigurationTarget.Global);
      await syncModelAfterProviderSwitch('openai');
      await expectModelValue('model', 'gpt-4o-int-test', 'openai model restored on switch back');
      // Let async config-change handlers settle before cleanup.
      await new Promise((resolve) => setTimeout(resolve, 100));
    } finally {
      await cfg.update('model', undefined, vscode.ConfigurationTarget.Global);
      await cfg.update('openai.model', undefined, vscode.ConfigurationTarget.Global);
      await cfg.update('zai.model', undefined, vscode.ConfigurationTarget.Global);
    }
  });

  it('readSettings resolves the effective model into the runtime', async () => {
    const { applyModelSelection, readSettings } = await import('../../src/settings');
    const cfg = vscode.workspace.getConfiguration('explainix');
    try {
      await cfg.update('provider', 'openai', vscode.ConfigurationTarget.Global);
      await applyModelSelection('openai', 'gpt-4o-int-test');
      let settings: ReturnType<typeof import('../../src/settings').readSettings> | undefined;
      for (let attempt = 0; attempt < 20 && settings?.model !== 'gpt-4o-int-test'; attempt++) {
        settings = readSettings();
        if (settings.model !== 'gpt-4o-int-test') {
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
      }
      assert.equal(settings!.model, 'gpt-4o-int-test');
      assert.equal(settings!.runtime.model, 'gpt-4o-int-test');
      assert.equal(settings!.runtime.openai.model, 'gpt-4o-int-test');
    } finally {
      await cfg.update('model', undefined, vscode.ConfigurationTarget.Global);
      await cfg.update('openai.model', undefined, vscode.ConfigurationTarget.Global);
      await cfg.update('provider', 'openai', vscode.ConfigurationTarget.Global);
    }
  });
});

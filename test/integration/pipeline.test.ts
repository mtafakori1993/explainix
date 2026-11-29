import * as vscode from 'vscode';
import { strict as assert } from 'node:assert';
import { describe, it, after } from 'mocha';
import { createProvider, type AIProvider } from '../../src/providers/AIProvider';
import type { ProviderRuntimeSettings } from '../../src/types';
import { startProviderServer, makeToken, jsonCompletion, type TestServer } from '../unit/helpers/fakeProviderServer';
import { cleanupExplanation } from '../../src/utils/markdown';
import { formatCommentBlock } from '../../src/comments/CommentFormatter';
import { getStyle, useDocStyle } from '../../src/comments/LanguageRegistry';
import { buildExplanationMessages } from '../../src/prompts/explanationPrompt';
import { CommentInserter } from '../../src/comments/CommentInserter';
import { buildCodeFacts } from '../../src/analysis/CodeAnalyzer';

const SERVERS: TestServer[] = [];

function settings(provider: 'openai' | 'zai', baseUrl: string, streaming: boolean): ProviderRuntimeSettings {
  return {
    provider,
    model: 'fake-model',
    streaming,
    temperature: 0.2,
    maxRetries: 1,
    retryBaseDelayMs: 10,
    outputMaxTokens: 512,
    openai: { baseUrl, model: 'fake-model', requestTimeoutMs: 15000 },
    zai: { baseUrl, model: 'glm-4.6', requestTimeoutMs: 15000 },
    openrouter: { baseUrl: 'https://openrouter.ai/api/v1', model: '', requestTimeoutMs: 15000 },
    codexCli: { path: 'codex', args: ['exec', '-'], model: '', requestTimeoutMs: 15000 },
  };
}

const STUB_SECRETS = { get: async () => 'fake-key' };

async function openEditor(language: string, content: string): Promise<vscode.TextEditor> {
  const doc = await vscode.workspace.openTextDocument({ language, content });
  return vscode.window.showTextDocument(doc, vscode.ViewColumn.One);
}

async function closeAll(): Promise<void> {
  while (vscode.window.visibleTextEditors.length > 0) {
    await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
  }
}

const GO_CODE = 'package users\n\nfunc GetUser(ctx context.Context, id string) (*User, error) {\n\treturn repo.Find(ctx, id)\n}\n';

describe('end-to-end pipeline: provider → cleanup → format → insert', function () {
  this.timeout(40000);

  after(async () => {
    for (const s of SERVERS.splice(0)) {
      await s.close();
    }
    await closeAll();
  });

  it('generates and inserts a Persian explanation (selection workflow)', async () => {
    const persianAnswer = [
      '// مرور کلی: این متد کاربر را با شناسه برمی‌گرداند.',
      '// ورودی‌ها: ctx برای کنترل لغو، id شناسه کاربر است.',
      '// خروجی: *User در صورت موفقیت و error در صورت خطا.',
    ].join('\n');
    const s = await startProviderServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(jsonCompletion(persianAnswer));
    });
    SERVERS.push(s);

    const provider: AIProvider = createProvider(settings('openai', s.url, false), STUB_SECRETS);
    const editor = await openEditor('go', GO_CODE);
    const selection = new vscode.Selection(2, 0, 4, 1);
    const caps = { maxSelectionLines: 800, maxSelectionChars: 24000 };
    const facts = buildCodeFacts(
      'go',
      editor.document.getText(selection),
      2,
      4,
      'func GetUser(ctx context.Context, id string) (*User, error) {',
      caps,
    );

    const style = getStyle('go');
    const useDoc = useDocStyle(style, 'auto', facts.kind);
    const bundle = {
      fileName: 'users.go', relPath: 'users.go', languageName: 'Go',
      imports: ['context'], filePreview: GO_CODE, related: [],
    };
    const messages = buildExplanationMessages(bundle, facts, { language: 'fa', depth: 'comprehensive' });
    assert.ok(messages[0].content.includes('فارسی'));

    const result = await provider.complete({ messages, token: makeToken(), stream: false });
    const cleaned = cleanupExplanation(result.text, style);
    const block = formatCommentBlock({
      explanation: cleaned, title: 'متد GetUser', style, indent: '', useDocStyle: useDoc,
    });
    const report = await new CommentInserter().insert({
      editor,
      selection,
      commentBlock: block,
      expectedVersion: editor.document.version,
      expectedFirstLine: 'func GetUser(ctx context.Context, id string) (*User, error) {',
      style,
    });
    assert.equal(report.outcome, 'inserted');

    const text = editor.document.getText();
    assert.ok(text.includes('// ⚡ Explainix — متد GetUser'), 'Persian header inserted');
    assert.ok(text.includes('مرور کلی: این متد کاربر را با شناسه برمی‌گرداند'), 'Persian body intact');
    assert.ok(text.includes('func GetUser(ctx context.Context, id string) (*User, error) {'), 'code intact');
    assert.equal(text.split('\n').filter((l) => l.includes('⚡ Explainix')).length, 1);

    // Give the editor time to close the undo unit before invoking undo.
    await new Promise((resolve) => setTimeout(resolve, 250));
    await vscode.commands.executeCommand('undo');
    assert.equal(editor.document.getText(), GO_CODE, 'undo restores original code');
    await closeAll();
  });

  it('generates and inserts an English explanation with streaming (SSE)', async () => {
    const s = await startProviderServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      const parts = ['// OVERVIEW: Finds a user. ', '// Inputs: ctx, id. ', '// Errors: wrapped.'];
      let i = 0;
      const timer = setInterval(() => {
        if (i < parts.length) {
          res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: parts[i] } }] })}\n\n`);
          i++;
        } else {
          res.write('data: [DONE]\n\n');
          clearInterval(timer);
          res.end();
        }
      }, 10);
    });
    SERVERS.push(s);

    const provider = createProvider(settings('zai', s.url, true), STUB_SECRETS);
    const editor = await openEditor(
      'typescript',
      'export function parseConfig(raw: string): Config {\n  return JSON.parse(raw) as Config;\n}\n',
    );
    const chunks: string[] = [];
    const result = await provider.complete({
      messages: [
        { role: 'system', content: 'Write English explanations.' },
        { role: 'user', content: 'Explain parseConfig.' },
      ],
      token: makeToken(),
      stream: true,
      onChunk: (c) => chunks.push(c),
    });
    assert.ok(chunks.length >= 3, 'streaming chunks delivered');
    const style = getStyle('typescript');
    const cleaned = cleanupExplanation(result.text, style);
    // The cleanup pipeline strips model comment prefixes; the formatter adds
    // exactly one, so the cleaned text must be bare prose here.
    assert.ok(!cleaned.startsWith('//'), cleaned);
    assert.ok(cleaned.includes('OVERVIEW'));

    const block = formatCommentBlock({
      explanation: cleaned, title: 'Function parseConfig', style, indent: '', useDocStyle: true,
    });
    const report = await new CommentInserter().insert({
      editor,
      selection: new vscode.Selection(0, 0, 2, 1),
      commentBlock: block,
      expectedVersion: editor.document.version,
      expectedFirstLine: 'export function parseConfig(raw: string): Config {',
      style,
    });
    assert.equal(report.outcome, 'inserted');
    const lines = editor.document.getText().split('\n');
    assert.equal(lines[0], '/**');
    assert.ok(lines[1].includes('⚡ Explainix — Function parseConfig'));
    await closeAll();
  });

  it('handles large selections safely (truncation at line boundaries)', async () => {
    const bigLines: string[] = ['package big', ''];
    for (let i = 0; i < 5000; i++) {
      bigLines.push(`func handler${i}() { ${'x'.repeat(20)} }`);
    }
    const bigText = bigLines.join('\n');
    const facts = buildCodeFacts('go', bigText, 0, bigLines.length - 1, bigLines[0], {
      maxSelectionLines: 800,
      maxSelectionChars: 24000,
    });
    assert.equal(facts.truncated, true);
    assert.ok(facts.text.length <= 24000);
    assert.ok(facts.text.split('\n').length <= 800);
    assert.ok(facts.text.endsWith('}'), 'cut lands on a line boundary');
    await closeAll();
  });
});

import * as vscode from 'vscode';
import { strict as assert } from 'node:assert';
import { describe, it, afterEach } from 'mocha';
import { formatCommentBlock } from '../../src/comments/CommentFormatter';
import { getStyle } from '../../src/comments/LanguageRegistry';
import { CommentInserter } from '../../src/comments/CommentInserter';

async function openEditor(language: string, content: string): Promise<vscode.TextEditor> {
  const doc = await vscode.workspace.openTextDocument({ language, content });
  return vscode.window.showTextDocument(doc, vscode.ViewColumn.One);
}

function selectionOf(editor: vscode.TextEditor, startLine: number, endLine: number): vscode.Selection {
  const doc = editor.document;
  return new vscode.Selection(startLine, 0, endLine, doc.lineAt(endLine).range.end.character);
}

function buildBlock(language: string, explanation: string, indent: string, kind: 'function' | 'block'): string {
  const style = getStyle(language);
  const useDoc = kind === 'function' && Boolean(style.docBlockStart || style.docLinePrefix);
  return formatCommentBlock({
    explanation,
    title: 'Function Demo',
    style,
    indent,
    useDocStyle: useDoc,
  });
}

describe('comment insertion (WorkspaceEdit)', function () {
  this.timeout(30000);

  afterEach(async () => {
    while (vscode.window.visibleTextEditors.length > 0) {
      await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
    }
  });

  it('inserts Go comments above the selection and keeps code unchanged', async () => {
    const original = 'package main\n\nfunc Demo() error {\n\treturn nil\n}\n';
    const editor = await openEditor('go', original);
    const block = buildBlock('go', 'توضیح گام یک\nتوضیح گام دو', '', 'block');
    const inserter = new CommentInserter();
    const report = await inserter.insert({
      editor,
      selection: selectionOf(editor, 2, 4),
      commentBlock: block,
      expectedVersion: editor.document.version,
      expectedFirstLine: 'func Demo() error {',
      style: getStyle('go'),
    });
    assert.equal(report.outcome, 'inserted');

    const text = editor.document.getText();
    const lines = text.split('\n');
    assert.equal(lines[0], 'package main', 'code above the selection untouched');
    assert.equal(lines[2], '// ⚡ Explainix — Function Demo', 'header at the selection start');
    assert.ok(lines[3].includes('توضیح گام یک'), 'Persian body inserted');
    assert.ok(text.includes('func Demo() error {'), 'code preserved');
    assert.ok(text.includes('\treturn nil'), 'body preserved');
    assert.equal(editor.selection.start.line, 2 + block.split('\n').length - 1, 'selection shifted, not destroyed');
    // The inserted 3-line block shifts the func from line 2 to line 5;
    // everything from the func onward must stay byte-identical.
    const originalLines = original.split('\n');
    const afterCode = lines.slice(5).join('\n');
    assert.equal(afterCode, originalLines.slice(2).join('\n'), 'executable code byte-identical after the inserted block');
  });

  it('supports undo via the standard VS Code undo command', async () => {
    const original = 'package main\n\nfunc Demo() error {\n\treturn nil\n}\n';
    const editor = await openEditor('go', original);
    const block = buildBlock('go', 'خط اول', '', 'block');
    const report = await new CommentInserter().insert({
      editor,
      selection: selectionOf(editor, 2, 4),
      commentBlock: block,
      expectedVersion: editor.document.version,
      expectedFirstLine: 'func Demo() error {',
      style: getStyle('go'),
    });
    assert.equal(report.outcome, 'inserted');
    assert.notEqual(editor.document.getText(), original);
    // Give the editor time to close the undo unit before invoking undo.
    await new Promise((resolve) => setTimeout(resolve, 250));
    await vscode.commands.executeCommand('undo');
    assert.equal(editor.document.getText(), original, 'undo restored the original text');
  });

  it('uses Python # comments with indentation inside classes', async () => {
    const original = 'class Service:\n    def run(self):\n        return 42\n';
    const editor = await openEditor('python', original);
    const block = buildBlock('python', 'این متد اجرا می‌شود', '    ', 'block');
    const report = await new CommentInserter().insert({
      editor,
      selection: selectionOf(editor, 1, 2),
      commentBlock: block,
      expectedVersion: editor.document.version,
      expectedFirstLine: '    def run(self):',
      style: getStyle('python'),
    });
    assert.equal(report.outcome, 'inserted');
    const lines = editor.document.getText().split('\n');
    assert.ok(lines[1].startsWith('    # ⚡ Explainix'), `indent preserved: ${lines[1]}`);
    assert.ok(editor.document.getText().includes('return 42'));
  });

  it('detects duplicates instead of inserting twice', async () => {
    const original = 'package main\n\nfunc Demo() error {\n\treturn nil\n}\n';
    const editor = await openEditor('go', original);
    const style = getStyle('go');
    const block = buildBlock('go', 'توضیح تکراری', '', 'block');
    const inserter = new CommentInserter();
    const req = {
      editor,
      selection: selectionOf(editor, 2, 4),
      commentBlock: block,
      expectedVersion: editor.document.version,
      expectedFirstLine: 'func Demo() error {',
      style,
    };
    assert.equal((await inserter.insert(req)).outcome, 'inserted');
    // After the first insertion (header + one body line) the func moved from
    // line 2 to line 4 — a real user would re-select the shifted code.
    const shifted = selectionOf(editor, 4, 6);
    const second = await inserter.insert({ ...req, selection: shifted, expectedVersion: editor.document.version });
    assert.equal(second.outcome, 'duplicate');
    assert.ok(second.existingBlock, 'existing block reported for replacement');
  });

  it('aborts safely when the document changed during generation', async () => {
    const original = 'package main\n\nfunc Demo() error {\n\treturn nil\n}\n';
    const editor = await openEditor('go', original);
    const versionBefore = editor.document.version;
    await editor.edit((builder) => builder.insert(new vscode.Position(0, 0), 'package main\n'));
    const block = buildBlock('go', 'توضیح', '', 'block');
    const report = await new CommentInserter().insert({
      editor,
      selection: selectionOf(editor, 3, 5),
      commentBlock: block,
      expectedVersion: versionBefore,
      expectedFirstLine: 'func Demo() error {',
      style: getStyle('go'),
    });
    assert.equal(report.outcome, 'document_changed');
    assert.ok(!editor.document.getText().includes('Explainix'), 'nothing inserted');
  });

  it('replaces an existing Explainix block with a regenerated one', async () => {
    const original = 'package main\n\nfunc Demo() error {\n\treturn nil\n}\n';
    const editor = await openEditor('go', original);
    const style = getStyle('go');
    const inserter = new CommentInserter();
    const first = buildBlock('go', 'نسخه اول', '', 'block');
    const req = {
      editor,
      selection: selectionOf(editor, 2, 4),
      commentBlock: first,
      expectedVersion: editor.document.version,
      expectedFirstLine: 'func Demo() error {',
      style,
    };
    assert.equal((await inserter.insert(req)).outcome, 'inserted');
    // Single-body-line block: the func moved from line 2 to line 4.
    const shifted = selectionOf(editor, 4, 6);
    const dup = await inserter.insert({ ...req, selection: shifted, expectedVersion: editor.document.version });
    assert.equal(dup.outcome, 'duplicate');
    const secondBlock = buildBlock('go', 'نسخه دوم بازتولیدشده', '', 'block');
    const replaced = await inserter.replace(
      { ...req, selection: shifted, expectedVersion: editor.document.version, commentBlock: secondBlock },
      dup.existingBlock!,
    );
    assert.equal(replaced.outcome, 'inserted');
    const text = editor.document.getText();
    assert.ok(text.includes('نسخه دوم بازتولیدشده'));
    assert.ok(!text.includes('نسخه اول'), 'old explanation removed');
    assert.equal(text.split('\n').filter((l) => l.includes('⚡ Explainix')).length, 1, 'single header');
  });

  it('inserts file-overview headers below the shebang and detects duplicates', async () => {
    const original = '#!/usr/bin/env bash\necho hello\n';
    const editor = await openEditor('shellscript', original);
    const block = buildBlock('shellscript', 'این اسکریپت سلام می‌گوید', '', 'block');
    const inserter = new CommentInserter();
    const first = await inserter.insertFileHeader(editor.document, block, getStyle('shellscript'));
    assert.equal(first.outcome, 'inserted');
    const lines = editor.document.getText().split('\n');
    assert.equal(lines[0], '#!/usr/bin/env bash');
    assert.ok(lines[1].includes('Explainix'), 'header inserted below shebang');

    const second = await inserter.insertFileHeader(editor.document, block, getStyle('shellscript'));
    assert.equal(second.outcome, 'duplicate');
  });
});

import * as vscode from 'vscode';

/**
 * Unobtrusive affordance over the current selection, built only on supported
 * editor APIs:
 *  - a ghost-text decoration (⚡ Explainix · Ctrl+Enter) after the first
 *    selected line, and
 *  - a native hover message with clickable command links above the selection.
 * True floating buttons are not supported by the stable VS Code API; the
 * hover + decoration pair is the officially supported mechanism.
 */
const GHOST_DECORATION = vscode.window.createTextEditorDecorationType({
  after: {
    contentText: '  ⚡ Explainix · Ctrl+Enter',
    color: new vscode.ThemeColor('editorGhostText.foreground'),
    fontStyle: 'italic',
    margin: '0 0 0 1ch',
  },
});

const SELECTION_DECORATION = vscode.window.createTextEditorDecorationType({
  border: '1px solid',
  borderColor: new vscode.ThemeColor('focusBorder'),
  borderRadius: '2px',
});

export class DecorationController implements vscode.Disposable {
  private readonly disposables: vscode.Disposable[] = [];

  constructor() {
    this.disposables.push(
      vscode.window.onDidChangeTextEditorSelection((e) => this.refresh(e.textEditor)),
      vscode.window.onDidChangeActiveTextEditor((editor) => {
        if (editor) {
          this.refresh(editor);
        }
      }),
    );
    const active = vscode.window.activeTextEditor;
    if (active) {
      this.refresh(active);
    }
  }

  refresh(editor: vscode.TextEditor): void {
    const selection = editor.selection;
    if (selection.isEmpty) {
      this.clear(editor);
      return;
    }

    const hover = new vscode.MarkdownString(
      '$(sparkles) **Explainix** — [Explain selection](command:explainix.explainSelection "Explain selection") · ' +
        '[Explain file](command:explainix.explainFile "Explain file")',
    );
    hover.isTrusted = true;

    const lineLength = editor.document.lineAt(selection.start.line).range.end.character;
    const anchor = new vscode.Range(
      selection.start.line,
      selection.start.character,
      selection.start.line,
      Math.min(lineLength, selection.start.character + 1),
    );
    editor.setDecorations(SELECTION_DECORATION, [selection]);
    editor.setDecorations(GHOST_DECORATION, [{ range: anchor, hoverMessage: hover }]);
  }

  clear(editor: vscode.TextEditor): void {
    editor.setDecorations(GHOST_DECORATION, []);
    editor.setDecorations(SELECTION_DECORATION, []);
  }

  dispose(): void {
    for (const d of this.disposables) {
      d.dispose();
    }
    for (const editor of vscode.window.visibleTextEditors) {
      this.clear(editor);
    }
  }
}

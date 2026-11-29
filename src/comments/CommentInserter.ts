/**
 * Safe comment insertion via the WorkspaceEdit API.
 * - validates the document version and the target line before editing
 * - detects and replaces existing Explainix blocks (duplicate protection)
 * - preserves the user's selection (shifted below the inserted comments)
 * - every insert is a single undoable WorkspaceEdit step
 */
import * as vscode from 'vscode';
import { DUPLICATE_SCAN_LINES } from '../types';
import {
  detectExistingExplainixBlock,
  detectExplainixBlockStartingAt,
  type ExistingBlock,
} from './CommentFormatter';
import type { CommentStyle } from './LanguageRegistry';
export type InsertOutcome = 'inserted' | 'duplicate' | 'document_changed' | 'failed';

export interface InsertRequest {
  editor: vscode.TextEditor;
  /** Full-line selection the comments belong to (start line is the anchor). */
  selection: vscode.Selection;
  commentBlock: string;
  /** Document version captured when generation started. */
  expectedVersion: number;
  /** Text of the first target line captured when generation started. */
  expectedFirstLine: string;
  style: CommentStyle;
}

export interface InsertReport {
  outcome: InsertOutcome;
  insertedRange?: vscode.Range;
  existingBlock?: ExistingBlock;
}

function docLinesOf(doc: vscode.TextDocument): string[] {
  return doc.getText().split(/\r?\n/);
}

export class CommentInserter {
  async insert(req: InsertRequest): Promise<InsertReport> {
    const { editor, selection, commentBlock, expectedVersion, expectedFirstLine, style } = req;
    const doc = editor.document;

    if (doc.version !== expectedVersion) {
      return { outcome: 'document_changed' };
    }
    const currentFirstLine = doc.lineAt(Math.min(selection.start.line, doc.lineCount - 1)).text;
    if (currentFirstLine.trim() !== expectedFirstLine.trim()) {
      return { outcome: 'document_changed' };
    }

    const scanLimit = Math.min(selection.start.line, DUPLICATE_SCAN_LINES);
    const sliceStart = selection.start.line - scanLimit;
    const existing = detectExistingExplainixBlock(
      docLinesOf(doc).slice(sliceStart, selection.start.line),
      selection.start.line - sliceStart,
      style,
    );
    if (existing) {
      return {
        outcome: 'duplicate',
        existingBlock: {
          startLine: existing.startLine + sliceStart,
          endLine: existing.endLine + sliceStart,
        },
      };
    }

    const edit = new vscode.WorkspaceEdit();
    edit.insert(doc.uri, new vscode.Position(selection.start.line, 0), commentBlock);
    const applied = await vscode.workspace.applyEdit(edit);
    if (!applied) {
      return { outcome: 'failed' };
    }

    this.restoreSelection(editor, selection, commentBlock);
    const endLine = selection.start.line + commentBlock.split('\n').length - 1;
    return {
      outcome: 'inserted',
      insertedRange: new vscode.Range(selection.start.line, 0, endLine, 0),
    };
  }

  /** Replaces an existing Explainix block (detected earlier) with a new one. */
  async replace(req: InsertRequest, existing: ExistingBlock): Promise<InsertReport> {
    const { editor, commentBlock, expectedVersion } = req;
    const doc = editor.document;
    if (doc.version !== expectedVersion) {
      return { outcome: 'document_changed' };
    }
    const edit = new vscode.WorkspaceEdit();
    edit.delete(
      doc.uri,
      new vscode.Range(existing.startLine, 0, existing.endLine, doc.lineAt(existing.endLine).range.end.character),
    );
    edit.insert(doc.uri, new vscode.Position(existing.startLine, 0), commentBlock);
    const applied = await vscode.workspace.applyEdit(edit);
    if (!applied) {
      return { outcome: 'failed' };
    }
    const delta = commentBlock.split('\n').length - (existing.endLine - existing.startLine + 1);
    const selection = req.selection;
    editor.selection = new vscode.Selection(
      selection.start.line + delta,
      selection.start.character,
      selection.end.line + delta,
      selection.end.character,
    );
    return {
      outcome: 'inserted',
      insertedRange: new vscode.Range(
        existing.startLine,
        0,
        existing.startLine + commentBlock.split('\n').length - 1,
        0,
      ),
    };
  }

  /**
   * File-overview insertion at the top of the document (below shebang/coding lines).
   * Detects an existing Explainix header and returns its range for replacement.
   */
  async insertFileHeader(
    doc: vscode.TextDocument,
    commentBlock: string,
    style: CommentStyle,
  ): Promise<InsertReport & { expectedVersion: number }> {
    const lines = docLinesOf(doc);
    let insertLine = 0;
    if (lines[0]?.startsWith('#!')) {
      insertLine = 1;
      if (lines[1]?.includes('coding:')) {
        insertLine = 2;
      }
    } else if (lines[0]?.includes('coding:')) {
      insertLine = 1;
    }

    const existing = detectExplainixBlockStartingAt(lines, insertLine, style);
    if (existing) {
      return { outcome: 'duplicate', existingBlock: existing, expectedVersion: doc.version };
    }

    const expectedVersion = doc.version;
    const edit = new vscode.WorkspaceEdit();
    edit.insert(doc.uri, new vscode.Position(insertLine, 0), commentBlock);
    const applied = await vscode.workspace.applyEdit(edit);
    if (!applied) {
      return { outcome: 'failed', expectedVersion };
    }
    return {
      outcome: 'inserted',
      insertedRange: new vscode.Range(insertLine, 0, insertLine + commentBlock.split('\n').length - 1, 0),
      expectedVersion,
    };
  }

  private restoreSelection(editor: vscode.TextEditor, selection: vscode.Selection, inserted: string): void {
    const lineDelta = inserted.split('\n').length - 1;
    const shifted = new vscode.Selection(
      selection.start.line + lineDelta,
      selection.start.character,
      selection.end.line + lineDelta,
      selection.end.character,
    );
    editor.selection = shifted;
    editor.revealRange(shifted, vscode.TextEditorRevealType.Default);
  }
}

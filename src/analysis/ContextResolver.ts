/**
 * Staged context resolution:
 *  1. Selected code (already analyzed)
 *  2. Unresolved identifiers in the selection
 *  3. Workspace symbol lookup for those identifiers
 *  4. Minimal previews of matched definitions (budget-capped)
 *
 * Never sends the whole project; never reads sensitive files.
 */
import * as vscode from 'vscode';
import type { CodeFacts, ContextBundle, ContextSettings } from '../types';
import { extractUnresolvedIdentifiers } from './CodeAnalyzer';
import { WorkspaceAnalyzer } from './WorkspaceAnalyzer';

export class ContextResolver {
  constructor(
    private readonly workspaceAnalyzer: WorkspaceAnalyzer,
    private readonly settings: ContextSettings,
  ) {}

  async buildBundle(doc: vscode.TextDocument, facts: CodeFacts): Promise<ContextBundle> {
    const fullText = doc.getText();
    const imports = this.settings.includeFileContext
      ? this.workspaceAnalyzer.extractDocumentImports(doc.languageId, fullText)
      : [];

    let filePreview = '';
    if (this.settings.includeFileContext) {
      const lines = fullText.split('\n');
      const maxFileChars = Math.max(2000, Math.floor(this.settings.maxContextChars / 2));
      if (lines.length > 400) {
        // Keep the head and tail around the selection for large files.
        const aroundStart = Math.max(0, facts.startLine - 40);
        const aroundEnd = Math.min(lines.length, facts.endLine + 40);
        const head = lines.slice(0, Math.min(60, aroundStart));
        const around = lines.slice(aroundStart, aroundEnd);
        const tail = lines.slice(Math.max(aroundEnd, lines.length - 30));
        filePreview = [...head, '/* … */', ...around, '/* … */', ...tail].join('\n');
      } else {
        filePreview = fullText;
      }
      if (filePreview.length > maxFileChars) {
        filePreview = filePreview.slice(0, maxFileChars);
      }
    }

    let related: ContextBundle['related'] = [];
    let truncatedNote: string | undefined;
    if (this.settings.includeRelatedFiles) {
      const unresolved = extractUnresolvedIdentifiers(facts.text, fullText);
      if (unresolved.length > 0) {
        const budget = Math.max(0, this.settings.maxContextChars - filePreview.length);
        related = await this.workspaceAnalyzer.collectRelatedDefinitions(unresolved, budget);
        if (unresolved.length > related.length) {
          truncatedNote = `Workspace context was limited to ${related.length} of ${unresolved.length} candidate symbols.`;
        }
      }
    }

    return {
      fileName: doc.fileName.split(/[\\/]/).pop() ?? doc.fileName,
      relPath: vscode.workspace.asRelativePath(doc.uri, false),
      languageName: facts.languageName,
      imports,
      filePreview,
      related,
      truncatedNote,
    };
  }
}

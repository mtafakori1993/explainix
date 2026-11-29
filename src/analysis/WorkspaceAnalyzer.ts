/**
 * Workspace-level context retrieval: symbol search, related definitions,
 * sensitive-file protection and project scanning for "Explain Project".
 * Respects workspace boundaries (only files inside workspace folders are read).
 */
import * as vscode from 'vscode';
import type { ContextSettings, ProjectSummary, RelatedDefinition } from '../types';
import { extractImports } from './CodeAnalyzer';
import { languageDisplayName } from '../comments/LanguageRegistry';

export interface SymbolLocation {
  name: string;
  uri: vscode.Uri;
  range: vscode.Range;
}

const DEFAULT_EXCLUDES = [
  '**/node_modules/**',
  '**/.git/**',
  '**/dist/**',
  '**/out/**',
  '**/build/**',
  '**/target/**',
  '**/vendor/**',
  '**/.vscode-test/**',
];

const MAX_FILE_CHARS = 60_000;

export class WorkspaceAnalyzer {
  constructor(
    private readonly contextSettings: ContextSettings,
    private readonly excludedGlobs: string[],
  ) {}

  private excludes(): string {
    return `{${[...DEFAULT_EXCLUDES, ...this.excludedGlobs].join(',')}}`;
  }

  /** Workspace-wide symbol search via the built-in symbol providers. */
  async findSymbolLocations(query: string): Promise<SymbolLocation[]> {
    try {
      const raw = (await vscode.commands.executeCommand(
        'vscode.executeWorkspaceSymbolProvider',
        query,
      )) as { name: string; location: vscode.Location }[] | undefined;
      if (!Array.isArray(raw)) {
        return [];
      }
      return raw
        .filter((s) => s.location && s.location.uri)
        .map((s) => ({ name: s.name, uri: s.location.uri, range: s.location.range }));
    } catch {
      return [];
    }
  }

  isSensitivePath(fsPath: string): boolean {
    const lower = fsPath.toLowerCase();
    const sensitiveNames = ['.env', '.pem', '.key', 'id_rsa', 'credentials', 'secrets', '.p12', '.pfx'];
    if (sensitiveNames.some((n) => lower.includes(n))) {
      return true;
    }
    return false;
  }

  /** Content-based secret detection (defense in depth beyond path checks). */
  contentLooksSecretive(text: string): boolean {
    if (/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(text)) {
      return true;
    }
    return /\b(password|passwd|secret|api[_-]?key|private[_-]?key|access[_-]?token)\b\s*[:=]\s*['"][^'"]{8,}/i.test(text);
  }

  async readFilePreview(uri: vscode.Uri, maxLines: number, maxChars: number): Promise<string | undefined> {
    if (this.isSensitivePath(uri.fsPath)) {
      return undefined;
    }
    try {
      const doc = await vscode.workspace.openTextDocument(uri);
      const text = doc.getText();
      if (this.contentLooksSecretive(text)) {
        return undefined;
      }
      if (text.length > MAX_FILE_CHARS) {
        return text.slice(0, maxChars);
      }
      const lines = text.split('\n');
      if (lines.length > maxLines) {
        return lines.slice(0, maxLines).join('\n').slice(0, maxChars);
      }
      return text.slice(0, maxChars);
    } catch {
      return undefined;
    }
  }

  /**
   * Staged retrieval: look up each unresolved symbol, take its first
   * non-sensitive definition, and preview it — until the budget is exhausted.
   */
  async collectRelatedDefinitions(names: string[], startCharBudget: number): Promise<RelatedDefinition[]> {
    const results: RelatedDefinition[] = [];
    let budget = startCharBudget;
    const uniqueNames = Array.from(new Set(names)).slice(0, Math.max(0, this.contextSettings.maxRelatedDefinitions));
    for (const name of uniqueNames) {
      if (budget <= 0 || results.length >= this.contextSettings.maxRelatedDefinitions) {
        break;
      }
      const locations = await this.findSymbolLocations(name);
      const location = locations.find((l) => !this.isSensitivePath(l.uri.fsPath));
      if (!location) {
        continue;
      }
      const preview = await this.previewDefinition(location, budget);
      if (!preview) {
        continue;
      }
      budget -= preview.length;
      results.push({
        name,
        relPath: this.relPathOf(location.uri),
        languageName: await this.languageNameOf(location.uri),
        preview,
      });
    }
    return results;
  }

  private relPathOf(uri: vscode.Uri): string {
    return vscode.workspace.asRelativePath(uri, false);
  }

  private async languageNameOf(uri: vscode.Uri): Promise<string> {
    try {
      const doc = await vscode.workspace.openTextDocument(uri);
      return languageDisplayName(doc.languageId);
    } catch {
      return 'Unknown';
    }
  }

  private async previewDefinition(location: SymbolLocation, budget: number): Promise<string | undefined> {
    try {
      const doc = await vscode.workspace.openTextDocument(location.uri);
      if (this.contentLooksSecretive(doc.getText().slice(0, 4000))) {
        return undefined;
      }
      const startLine = Math.max(0, location.range.start.line - 2);
      const endLine = Math.min(
        doc.lineCount - 1,
        startLine + Math.max(4, this.contextSettings.maxDefinitionLines),
      );
      const text = doc.getText(new vscode.Range(startLine, 0, endLine, doc.lineAt(endLine).range.end.character));
      return text.length > budget ? text.slice(0, budget) : text;
    } catch {
      return undefined;
    }
  }

  /** Imports of the given document (delegates to the pure analyzer). */
  extractDocumentImports(languageId: string, fileText: string): string[] {
    return extractImports(languageId, fileText);
  }

  /** Collects project structure for "Explain Project". */
  async scanProject(settings: {
    maxFiles: number;
    maxTreeEntries: number;
    maxFilePreviewLines: number;
  }): Promise<ProjectSummary> {
    const folders = vscode.workspace.workspaceFolders ?? [];
    const name = folders.length > 0 ? folders[0].name : 'workspace';
    const files = await vscode.workspace.findFiles('**/*', this.excludes(), settings.maxFiles);

    const languageCounts: Record<string, number> = {};
    const paths: string[] = [];
    for (const f of files) {
      paths.push(vscode.workspace.asRelativePath(f, false));
      const ext = f.path.split('.').pop()?.toLowerCase() ?? '';
      languageCounts[ext] = (languageCounts[ext] ?? 0) + 1;
    }
    paths.sort();
    const treeTruncated = paths.length > settings.maxTreeEntries;
    const tree = treeTruncated ? paths.slice(0, settings.maxTreeEntries) : paths;

    const manifests = await this.collectManifests(files);
    const entryPreviews = await this.collectEntryPreviews(tree, settings.maxFilePreviewLines);

    return { name, tree, treeTruncated, languageCounts, manifests, entryPreviews };
  }

  private async collectManifests(files: vscode.Uri[]): Promise<{ path: string; summary: string }[]> {
    const wanted: Record<string, (text: string) => string> = {
      'package.json': (t) => this.summarizePackageJson(t),
      'go.mod': (t) => this.firstLines(t, 6),
      'Cargo.toml': (t) => this.firstLines(t, 8),
      'pyproject.toml': (t) => this.firstLines(t, 10),
      'requirements.txt': (t) => this.firstLines(t, 10),
      'pom.xml': (t) => this.firstLines(t, 10),
    };
    const out: { path: string; summary: string }[] = [];
    const seenBases = new Set<string>();
    for (const uri of files) {
      const rel = vscode.workspace.asRelativePath(uri, false);
      const base = rel.split('/').pop() ?? '';
      const summarizer = wanted[base];
      if (!summarizer || seenBases.has(base) || this.isSensitivePath(uri.fsPath)) {
        continue;
      }
      const text = await this.readFilePreview(uri, 80, 4000);
      if (!text) {
        continue;
      }
      seenBases.add(base);
      out.push({ path: rel, summary: summarizer(text) });
    }
    return out.slice(0, 6);
  }

  private summarizePackageJson(text: string): string {
    try {
      const pkg = JSON.parse(text) as {
        name?: string;
        version?: string;
        main?: string;
        scripts?: Record<string, string>;
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      };
      const parts = [
        `name: ${pkg.name ?? '?'}`,
        `version: ${pkg.version ?? '?'}`,
        pkg.main ? `main: ${pkg.main}` : '',
        pkg.scripts ? `scripts: ${Object.keys(pkg.scripts).slice(0, 10).join(', ')}` : '',
        pkg.dependencies ? `dependencies: ${Object.keys(pkg.dependencies).length}` : '',
        pkg.devDependencies ? `devDependencies: ${Object.keys(pkg.devDependencies).length}` : '',
      ];
      return parts.filter(Boolean).join('\n');
    } catch {
      return this.firstLines(text, 10);
    }
  }

  private firstLines(text: string, n: number): string {
    return text.split('\n').slice(0, n).join('\n');
  }

  private async collectEntryPreviews(
    tree: string[],
    maxPreviewLines: number,
  ): Promise<{ path: string; preview: string }[]> {
    const entryPatterns = [
      /^main\.go$/,
      /^cmd\/[^/]+\/main\.go$/,
      /^(src\/)?index\.[tj]sx?$/,
      /^(src\/)?app\.[tj]sx?$/,
      /^main\.(py|rs|c|cpp)$/,
      /^app\.py$/,
      /^manage\.py$/,
      /^src\/main\.(java|kt|swift)$/,
    ];
    const folder = vscode.workspace.workspaceFolders?.[0];
    if (!folder) {
      return [];
    }
    const entries = tree.filter((p) => entryPatterns.some((re) => re.test(p))).slice(0, 5);
    const out: { path: string; preview: string }[] = [];
    for (const rel of entries) {
      const uri = vscode.Uri.joinPath(folder.uri, rel);
      const preview = await this.readFilePreview(uri, maxPreviewLines, 5000);
      if (preview) {
        out.push({ path: rel, preview });
      }
    }
    return out;
  }
}

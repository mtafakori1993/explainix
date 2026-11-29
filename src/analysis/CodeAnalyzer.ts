/**
 * Lightweight, language-aware code analysis of the selection.
 * Pure string logic — no vscode runtime import, fully unit-tested.
 */
import type { CodeFacts, CodeKind, SelectionSettings } from '../types';
import { languageDisplayName } from '../comments/LanguageRegistry';

interface KindRule {
  languages: string[];
  regex: RegExp;
  kind: CodeKind;
  nameGroup: number;
  paramsGroup?: number;
}

const KEYWORDS = new Set([
  'if', 'else', 'for', 'while', 'switch', 'case', 'return', 'func', 'fn', 'def', 'class', 'struct',
  'interface', 'enum', 'impl', 'trait', 'type', 'var', 'let', 'const', 'public', 'private', 'protected',
  'static', 'void', 'int', 'string', 'bool', 'float', 'double', 'async', 'await', 'new', 'try', 'catch',
  'throw', 'import', 'package', 'select', 'insert', 'update', 'delete', 'from', 'where', 'function',
  'export', 'module', 'namespace', 'using', 'require', 'then', 'end', 'do', 'lambda', 'with', 'as',
]);

const KIND_RULES: KindRule[] = [
  { languages: ['go'], regex: /^\s*func\s+\([^)]*\)\s*([A-Za-z_]\w*)\s*\(([^)]*)\)/, kind: 'method', nameGroup: 1, paramsGroup: 2 },
  { languages: ['go'], regex: /^\s*func\s+([A-Za-z_]\w*)\s*\(([^)]*)\)/, kind: 'function', nameGroup: 1, paramsGroup: 2 },
  { languages: ['go'], regex: /^\s*type\s+([A-Za-z_]\w*)\s+struct\b/, kind: 'struct', nameGroup: 1 },
  { languages: ['go'], regex: /^\s*type\s+([A-Za-z_]\w*)\s+interface\b/, kind: 'interface', nameGroup: 1 },
  { languages: ['python'], regex: /^\s*class\s+([A-Za-z_]\w*)/, kind: 'class', nameGroup: 1 },
  { languages: ['python'], regex: /^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(([^)]*)\)/, kind: 'function', nameGroup: 1, paramsGroup: 2 },
  { languages: ['javascript', 'typescript', 'javascriptreact', 'typescriptreact'], regex: /^\s*(?:export\s+)?(?:default\s+)?class\s+([A-Za-z_$][\w$]*)/, kind: 'class', nameGroup: 1 },
  { languages: ['javascript', 'typescript', 'javascriptreact', 'typescriptreact'], regex: /^\s*(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(([^)]*)\)/, kind: 'function', nameGroup: 1, paramsGroup: 2 },
  { languages: ['javascript', 'typescript', 'javascriptreact', 'typescriptreact'], regex: /^\s*(?:export\s+)?const\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s*)?\(([^)]*)\)\s*(?::[^=]+)?=>/, kind: 'function', nameGroup: 1, paramsGroup: 2 },
  { languages: ['rust'], regex: /^\s*(?:pub\s+)?(?:async\s+)?fn\s+([A-Za-z_]\w*)\s*(?:<[^>]*>)?\s*\(([^)]*)\)/, kind: 'function', nameGroup: 1, paramsGroup: 2 },
  { languages: ['rust'], regex: /^\s*(?:pub\s+)?struct\s+([A-Za-z_]\w*)/, kind: 'struct', nameGroup: 1 },
  { languages: ['rust'], regex: /^\s*(?:pub\s+)?trait\s+([A-Za-z_]\w*)/, kind: 'interface', nameGroup: 1 },
  { languages: ['ruby'], regex: /^\s*def\s+(?:self\.)?([A-Za-z_]\w*)/, kind: 'function', nameGroup: 1 },
  { languages: ['php'], regex: /^\s*(?:public|private|protected)?\s*function\s+([A-Za-z_]\w*)\s*\(([^)]*)\)/, kind: 'function', nameGroup: 1, paramsGroup: 2 },
  { languages: ['sql'], regex: /^\s*(select|insert|update|delete|create|alter|with)\b/i, kind: 'query', nameGroup: 1 },
  { languages: ['shellscript'], regex: /^\s*function\s+([A-Za-z_]\w*)/, kind: 'script', nameGroup: 1 },
  { languages: ['shellscript'], regex: /^\s*([A-Za-z_]\w*)\s*\(\)\s*\{/, kind: 'script', nameGroup: 1 },
  { languages: ['powershell'], regex: /^\s*function\s+([\w-]+)/, kind: 'script', nameGroup: 1 },
];

export function detectCodeKind(languageId: string, text: string): { kind: CodeKind; name?: string; params: string[] } {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? '';
  const rules = [...KIND_RULES, METHOD_WITH_BODY, TYPE_DECLARATION];
  for (const rule of rules) {
    if (!rule.languages.includes(languageId)) {
      continue;
    }
    const match = firstLine.match(rule.regex);
    if (match) {
      const name = match[rule.nameGroup];
      let params: string[] = [];
      if (rule.paramsGroup !== undefined && match[rule.paramsGroup] !== undefined) {
        params = match[rule.paramsGroup]
          .split(',')
          .map((p) => p.trim().split(/[:=]/)[0].trim().replace(/[*&`]/g, ''))
          .filter((p) => p.length > 0 && p !== 'self' && p !== '_')
          .slice(0, 12);
      }
      return { kind: rule.kind, name: name || undefined, params };
    }
  }
  return { kind: 'block', name: undefined, params: [] };
}

/** JVM/C-family method rule: matches qualified method declarations with a body brace. */
const METHOD_WITH_BODY: KindRule = {
  languages: ['java', 'csharp', 'kotlin', 'swift', 'scala', 'dart'],
  regex: /^\s*(?:@[\w.]+\s+)*(?:public|private|protected|internal|static|final|override|open|suspend)?[\w<>\[\],\s.&:?]*?([A-Za-z_]\w*)\s*\(([^)]*)\)\s*(?::[^{;]+)?\{/,
  kind: 'method',
  nameGroup: 1,
  paramsGroup: 2,
};

const TYPE_DECLARATION: KindRule = {
  languages: ['java', 'csharp', 'kotlin', 'swift', 'dart'],
  regex: /^\s*(?:@[\w.]+\s+)*(?:public|private|protected|internal|static|final|abstract|sealed|data|open)?\s*(?:class|interface|struct|enum(?:\s+class)?|record)\s+([A-Za-z_]\w*)/,
  kind: 'class',
  nameGroup: 1,
};

export function indentOf(lineText: string): string {
  const match = lineText.match(/^[ \t]*/);
  return match ? match[0] : '';
}

/**
 * Extracts identifiers referenced by the code that may need workspace lookup.
 * Heuristic and intentionally conservative: capitalized identifiers and
 * snake_case words that are not keywords and not defined in the same file.
 */
export function extractUnresolvedIdentifiers(code: string, fullFileText: string): string[] {
  const tokens = code.match(/[A-Za-z_][A-Za-z0-9_]{3,}/g) ?? [];
  const seen = new Set<string>();
  const found: string[] = [];
  for (const raw of tokens) {
    const token = raw.replace(/_+$/, '');
    if (seen.has(token) || KEYWORDS.has(token.toLowerCase())) {
      continue;
    }
    if (token.length < 5) {
      continue;
    }
    const isCapitalized = /^[A-Z]/.test(token);
    const isSnakeCase = token.includes('_') && token === token.toLowerCase();
    if (!isCapitalized && !isSnakeCase) {
      continue;
    }
    // Skip obvious method/property chains (only referenced via '.').
    const chainOnly = new RegExp(`\\.${token}\\b`).test(code) && !new RegExp(`(?<![.\\w])${token}\\b`).test(code);
    if (chainOnly) {
      continue;
    }
    if (definesSymbol(token, fullFileText)) {
      continue;
    }
    seen.add(token);
    found.push(token);
    if (found.length >= 8) {
      break;
    }
  }
  return found;
}

function definesSymbol(name: string, fileText: string): boolean {
  const patterns = [
    new RegExp(`(?:func|fn|def|function|class|struct|interface|type|trait|enum)\\s+${name}\\b`),
    new RegExp(`(?:const|let|var)\\s+${name}\\b`),
    new RegExp(`${name}\\s*[:=]\\s*(?:async\\s*)?(?:function|\\()`),
  ];
  return patterns.some((p) => p.test(fileText));
}

/** Builds CodeFacts from a full-line selection, enforcing size caps. */
export function buildCodeFacts(
  languageId: string,
  text: string,
  startLine: number,
  endLine: number,
  firstLineText: string,
  settings: SelectionSettings,
): CodeFacts {
  const lines = text.split('\n');
  let truncated = false;
  const originalCharCount = text.length;
  let currentText = text;

  if (lines.length > settings.maxSelectionLines) {
    lines.length = settings.maxSelectionLines;
    truncated = true;
    currentText = lines.join('\n');
  }
  if (currentText.length > settings.maxSelectionChars) {
    // Cut at a line boundary to keep every line valid.
    let cut = settings.maxSelectionChars;
    const lastNewline = currentText.lastIndexOf('\n', settings.maxSelectionChars);
    if (lastNewline > 0) {
      cut = lastNewline;
    }
    currentText = currentText.slice(0, cut);
    truncated = true;
  }

  const detected = detectCodeKind(languageId, currentText);
  return {
    languageId,
    languageName: languageDisplayName(languageId),
    kind: detected.kind,
    name: detected.name,
    params: detected.params,
    indent: indentOf(lines[0] ?? ''),
    startLine,
    endLine,
    text: currentText,
    truncated,
    originalCharCount,
    firstLineText,
  };
}

/** Detects import statements/sections for the languages Explainix supports. */
export function extractImports(languageId: string, fileText: string): string[] {
  const imports = new Set<string>();

  const addAll = (pattern: RegExp): void => {
    const globalRe = new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : pattern.flags + 'g');
    let m: RegExpExecArray | null;
    while ((m = globalRe.exec(fileText)) !== null) {
      const value = (m[1] ?? '').trim();
      if (value) {
        imports.add(value);
      }
      if (imports.size >= 30) {
        return;
      }
    }
  };

  switch (languageId) {
    case 'go': {
      const block = fileText.match(/import\s*\(([\s\S]*?)\)/);
      if (block && block[1] !== undefined) {
        for (const line of block[1].split('\n')) {
          const quoted = line.match(/"([^"]+)"/);
          if (quoted) {
            imports.add(quoted[1]);
          }
        }
      }
      addAll(/import\s+"([^"]+)"/g);
      break;
    }
    case 'python':
      addAll(/^\s*import\s+([\w.]+)/gm);
      addAll(/^\s*from\s+([\w.]+)\s+import/gm);
      break;
    case 'javascript':
    case 'typescript':
    case 'javascriptreact':
    case 'typescriptreact':
      addAll(/import\s+(?:[\w*{}\s,]+\s+from\s+)?['"]([^'"]+)['"]/g);
      addAll(/require\(\s*['"]([^'"]+)['"]\s*\)/g);
      break;
    case 'java':
    case 'kotlin':
    case 'scala':
    case 'dart':
      addAll(/^\s*import\s+([\w.]+)/gm);
      break;
    case 'c':
    case 'cpp':
      addAll(/#include\s*[<"]([^>"]+)[>"]/g);
      break;
    case 'rust':
      addAll(/^\s*use\s+([\w:{}]+)\b/gm);
      break;
    case 'csharp':
      addAll(/^\s*using\s+(?:static\s+)?([\w.]+)\s*;/gm);
      break;
    case 'php':
      addAll(/^\s*use\s+([\w\\]+)/gm);
      break;
    case 'ruby':
      addAll(/^\s*require(?:_relative)?\s+['"]([^'"]+)['"]/gm);
      break;
    case 'swift':
      addAll(/^\s*import\s+(\w+)/gm);
      break;
    default:
      break;
  }
  return Array.from(imports).slice(0, 30);
}

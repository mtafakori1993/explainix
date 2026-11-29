/**
 * Language-aware comment style registry. Pure module (no vscode runtime import).
 */
export interface CommentStyle {
  /** VS Code language id, or a synthetic id like 'fallback'. */
  id: string;
  /** Human-readable language name for prompts. */
  name: string;
  /** Plain line comment prefix, e.g. `//`, `#`, `--`. */
  linePrefix: string;
  /** Optional doc line prefix, e.g. `///` for Rust/Swift/C#. */
  docLinePrefix?: string;
  /** Optional doc block delimiters, e.g. `/**` … `*​/` for JSDoc. */
  docBlockStart?: string;
  docBlockEnd?: string;
}

function style(
  id: string,
  name: string,
  linePrefix: string,
  doc: { docLinePrefix?: string; docBlockStart?: string; docBlockEnd?: string } = {},
): CommentStyle {
  return { id, name, linePrefix, ...doc };
}

export const REGISTRY: Record<string, CommentStyle> = {
  go: style('go', 'Go', '//'),
  python: style('python', 'Python', '#'),
  javascript: style('javascript', 'JavaScript', '//', { docBlockStart: '/**', docBlockEnd: ' */' }),
  typescript: style('typescript', 'TypeScript', '//', { docBlockStart: '/**', docBlockEnd: ' */' }),
  javascriptreact: style('javascriptreact', 'JavaScript (JSX)', '//', { docBlockStart: '/**', docBlockEnd: ' */' }),
  typescriptreact: style('typescriptreact', 'TypeScript (TSX)', '//', { docBlockStart: '/**', docBlockEnd: ' */' }),
  java: style('java', 'Java', '//', { docBlockStart: '/**', docBlockEnd: ' */' }),
  c: style('c', 'C', '//', { docBlockStart: '/**', docBlockEnd: ' */' }),
  cpp: style('cpp', 'C++', '//', { docBlockStart: '/**', docBlockEnd: ' */' }),
  rust: style('rust', 'Rust', '//', { docLinePrefix: '///' }),
  csharp: style('csharp', 'C#', '//', { docLinePrefix: '///' }),
  php: style('php', 'PHP', '//', { docBlockStart: '/**', docBlockEnd: ' */' }),
  ruby: style('ruby', 'Ruby', '#'),
  kotlin: style('kotlin', 'Kotlin', '//', { docBlockStart: '/**', docBlockEnd: ' */' }),
  swift: style('swift', 'Swift', '//', { docBlockStart: '/**', docBlockEnd: ' */' }),
  sql: style('sql', 'SQL', '--'),
  shellscript: style('shellscript', 'Bash / Shell', '#'),
  powershell: style('powershell', 'PowerShell', '#'),
  scala: style('scala', 'Scala', '//', { docBlockStart: '/**', docBlockEnd: ' */' }),
  dart: style('dart', 'Dart', '//', { docBlockStart: '/**', docBlockEnd: ' */' }),
};

const LANGUAGE_NAME_FALLBACKS: Record<string, string> = {
  cpp: 'C++',
  csharp: 'C#',
  shellscript: 'Bash / Shell',
  javascriptreact: 'JavaScript (JSX)',
  typescriptreact: 'TypeScript (TSX)',
};

export function languageDisplayName(languageId: string): string {
  const known = REGISTRY[languageId];
  if (known) {
    return known.name;
  }
  if (LANGUAGE_NAME_FALLBACKS[languageId]) {
    return LANGUAGE_NAME_FALLBACKS[languageId];
  }
  return languageId.charAt(0).toUpperCase() + languageId.slice(1);
}

/** Returns the style for a language id, falling back to a configurable prefix. */
export function getStyle(languageId: string, fallbackLinePrefix = '//'): CommentStyle {
  const known = REGISTRY[languageId];
  if (known) {
    return known;
  }
  return style('fallback', languageDisplayName(languageId), fallbackLinePrefix || '//');
}

/**
 * Decides whether documentation comments should be used.
 * "auto": only for functions/classes and only when the language has doc syntax.
 * Python deliberately uses `#` comments: docstrings live inside the function
 * body and inserting them from above the selection would risk breaking syntax.
 */
export function useDocStyle(
  s: CommentStyle,
  mode: 'auto' | 'line' | 'doc',
  kind: 'function' | 'method' | 'class' | 'struct' | 'interface' | 'enum' | 'query' | 'script' | 'block' | 'file',
): boolean {
  if (mode === 'line') {
    return false;
  }
  const hasDoc = Boolean(s.docLinePrefix || s.docBlockStart);
  if (!hasDoc) {
    return false;
  }
  if (mode === 'doc') {
    return true;
  }
  return kind === 'function' || kind === 'method' || kind === 'class' || kind === 'struct' || kind === 'interface';
}

/**
 * Minimal dependency-free syntax highlighter for explanation snippets.
 * Covers the language families Explainix supports; unknown languages fall
 * back to a generic keyword set. Output is CSP-safe HTML.
 */

type Family = 'js' | 'py' | 'go' | 'rust' | 'clike' | 'sql' | 'sh' | 'generic';

const FAMILY_BY_ID: Record<string, Family> = {
  typescript: 'js',
  typescriptreact: 'js',
  javascript: 'js',
  javascriptreact: 'js',
  json: 'js',
  python: 'py',
  go: 'go',
  golang: 'go',
  rust: 'rust',
  java: 'clike',
  csharp: 'clike',
  kotlin: 'clike',
  scala: 'clike',
  swift: 'clike',
  dart: 'clike',
  c: 'clike',
  cpp: 'clike',
  php: 'clike',
  sql: 'sql',
  shellscript: 'sh',
  powershell: 'sh',
  ruby: 'py',
};

const KEYWORDS: Record<Family, string[]> = {
  js: [
    'async', 'await', 'break', 'case', 'catch', 'class', 'const', 'continue', 'debugger', 'default',
    'delete', 'do', 'else', 'enum', 'export', 'extends', 'false', 'finally', 'for', 'from', 'function',
    'get', 'if', 'implements', 'import', 'in', 'instanceof', 'interface', 'keyof', 'let', 'new', 'null',
    'of', 'private', 'protected', 'public', 'readonly', 'return', 'satisfies', 'set', 'static', 'super',
    'switch', 'this', 'throw', 'true', 'try', 'type', 'typeof', 'undefined', 'var', 'void', 'while', 'yield',
  ],
  py: [
    'and', 'as', 'assert', 'async', 'await', 'break', 'class', 'continue', 'def', 'del', 'elif', 'else',
    'except', 'False', 'finally', 'for', 'from', 'global', 'if', 'import', 'in', 'is', 'lambda', 'None',
    'nonlocal', 'not', 'or', 'pass', 'raise', 'return', 'self', 'True', 'try', 'while', 'with', 'yield',
  ],
  go: [
    'break', 'case', 'chan', 'const', 'continue', 'default', 'defer', 'else', 'fallthrough', 'for',
    'func', 'go', 'goto', 'if', 'import', 'interface', 'map', 'package', 'range', 'return', 'select',
    'struct', 'switch', 'type', 'var', 'nil', 'true', 'false', 'error', 'string', 'int', 'bool', 'byte',
  ],
  rust: [
    'as', 'async', 'await', 'break', 'const', 'continue', 'crate', 'dyn', 'else', 'enum', 'extern',
    'false', 'fn', 'for', 'if', 'impl', 'in', 'let', 'loop', 'match', 'mod', 'move', 'mut', 'pub', 'ref',
    'return', 'self', 'Self', 'static', 'struct', 'super', 'trait', 'true', 'type', 'unsafe', 'use',
    'where', 'while',
  ],
  clike: [
    'abstract', 'as', 'base', 'bool', 'break', 'byte', 'case', 'catch', 'char', 'class', 'const',
    'continue', 'decimal', 'default', 'delegate', 'do', 'double', 'else', 'enum', 'event', 'explicit',
    'extends', 'external', 'false', 'final', 'finally', 'float', 'for', 'foreach', 'fun', 'get', 'if',
    'implements', 'implicit', 'in', 'inline', 'int', 'interface', 'internal', 'is', 'lock', 'long', 'namespace',
    'new', 'null', 'object', 'open', 'operator', 'out', 'override', 'package', 'params', 'private',
    'protected', 'public', 'readonly', 'ref', 'return', 'sbyte', 'sealed', 'set', 'short', 'sizeof',
    'stackalloc', 'static', 'string', 'struct', 'super', 'switch', 'synchronized', 'this', 'throw', 'throws',
    'true', 'try', 'typeof', 'uint', 'ulong', 'unsafe', 'ushort', 'using', 'val', 'var', 'virtual', 'void',
    'volatile', 'when', 'where', 'while', 'with',
  ],
  sql: [
    'select', 'insert', 'update', 'delete', 'from', 'where', 'join', 'left', 'right', 'inner', 'outer',
    'full', 'on', 'group', 'by', 'order', 'having', 'limit', 'offset', 'create', 'alter', 'drop', 'table',
    'index', 'view', 'with', 'as', 'and', 'or', 'not', 'null', 'is', 'in', 'between', 'like', 'exists',
    'union', 'all', 'distinct', 'case', 'when', 'then', 'else', 'end', 'values', 'into', 'set', 'primary',
    'key', 'foreign', 'references', 'default', 'constraint', 'returning',
  ],
  sh: [
    'if', 'then', 'else', 'elif', 'fi', 'for', 'while', 'do', 'done', 'case', 'esac', 'function',
    'return', 'local', 'export', 'source', 'echo', 'exit', 'set', 'shift', 'trap', 'readonly', 'declare',
    'param', 'begin', 'end', 'try', 'catch', 'finally',
  ],
  generic: [
    'abstract', 'as', 'async', 'await', 'break', 'case', 'catch', 'class', 'const', 'continue', 'def',
    'default', 'do', 'else', 'enum', 'export', 'extends', 'false', 'final', 'finally', 'fn', 'for',
    'from', 'func', 'function', 'if', 'impl', 'implements', 'import', 'in', 'instanceof', 'interface',
    'let', 'match', 'new', 'null', 'package', 'private', 'protected', 'public', 'return', 'static',
    'struct', 'super', 'switch', 'this', 'throw', 'trait', 'true', 'try', 'type', 'typeof', 'use', 'var',
    'void', 'while', 'with', 'yield', 'self', 'nil', 'end', 'then', 'lambda',
  ],
};

/** Builds the combined token regex for a language family. */
function buildRegex(family: Family): RegExp {
  const kw = KEYWORDS[family].join('|');
  const comments =
    family === 'py' || family === 'sh'
      ? '#[^\\n]*'
      : family === 'sql'
        ? '--[^\\n]*|/\\*[\\s\\S]*?\\*/'
        : '//[^\\n]*|/\\*[\\s\\S]*?\\*/';
  const flags = family === 'sql' ? 'gmi' : 'gm';
  const source = [
    `(?<comment>${comments})`,
    `(?<string>'(?:\\\\.|[^'\\\\\\n])*'|"(?:\\\\.|[^"\\\\\\n])*"|\`(?:\\\\.|[^\`\\\\])*\`)`,
    `(?<number>\\b\\d[\\d_]*(?:\\.[\\d_]+)?(?:[eE][+-]?\\d+)?\\b)`,
    `(?<keyword>\\b(?:${kw})\\b)`,
    `(?<func>\\b[A-Za-z_$][\\w$]*(?=\\s*\\())`,
    `(?<type>\\b[A-Z][A-Za-z0-9_]*\\b)`,
  ].join('|');
  return new RegExp(source, flags);
}

const REGEX_CACHE = new Map<Family, RegExp>();

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function familyOf(languageId?: string): Family {
  return (languageId && FAMILY_BY_ID[languageId]) || 'generic';
}

/**
 * Highlights `code` into HTML with <span> tokens.
 * Never throws; on any failure the escaped plain code is returned.
 */
export function highlightToHtml(code: string, languageId?: string): string {
  try {
    const family = familyOf(languageId);
    let re = REGEX_CACHE.get(family);
    if (!re) {
      re = buildRegex(family);
      REGEX_CACHE.set(family, re);
    }
    const rx = new RegExp(re.source, re.flags);
    let out = '';
    let last = 0;
    let m: RegExpExecArray | null;
    while ((m = rx.exec(code)) !== null) {
      if (m.index > last) {
        out += escapeHtml(code.slice(last, m.index));
      }
      const kind = m.groups ? Object.entries(m.groups).find(([, v]) => v !== undefined)?.[0] : undefined;
      const cls = kind ? `tok-${kind}` : '';
      out += cls ? `<span class="${cls}">${escapeHtml(m[0])}</span>` : escapeHtml(m[0]);
      last = m.index + m[0].length;
      if (m[0].length === 0) {
        rx.lastIndex++;
      }
    }
    out += escapeHtml(code.slice(last));
    return out;
  } catch {
    return escapeHtml(code);
  }
}

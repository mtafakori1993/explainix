import { strict as assert } from 'node:assert';
import { describe, it } from 'mocha';
import { REGISTRY, getStyle, useDocStyle, languageDisplayName } from '../../src/comments/LanguageRegistry';
import { formatCommentBlock, detectExistingExplainixBlock, headerText } from '../../src/comments/CommentFormatter';

const SUPPORTED = [
  'go', 'python', 'javascript', 'typescript', 'java', 'c', 'cpp', 'rust',
  'csharp', 'php', 'ruby', 'kotlin', 'swift', 'sql', 'shellscript', 'powershell',
];

describe('LanguageRegistry', () => {
  it('covers all 16 first-release languages with correct prefixes', () => {
    const expected: Record<string, string> = {
      go: '//', python: '#', javascript: '//', typescript: '//', java: '//', c: '//',
      cpp: '//', rust: '//', csharp: '//', php: '//', ruby: '#', kotlin: '//',
      swift: '//', sql: '--', shellscript: '#', powershell: '#',
    };
    for (const id of SUPPORTED) {
      const style = getStyle(id);
      assert.equal(style.linePrefix, expected[id], `prefix for ${id}`);
      assert.ok(REGISTRY[id], `${id} registered`);
    }
  });

  it('gives doc styles to languages that support them', () => {
    assert.equal(getStyle('javascript').docBlockStart, '/**');
    assert.equal(getStyle('rust').docLinePrefix, '///');
    assert.equal(getStyle('csharp').docLinePrefix, '///');
    assert.equal(getStyle('python').docBlockStart, undefined);
    assert.equal(getStyle('sql').docBlockStart, undefined);
  });

  it('falls back to a configurable prefix for unknown languages', () => {
    const style = getStyle('some-weird-lang', '#!');
    assert.equal(style.linePrefix, '#!');
    assert.equal(style.id, 'fallback');
  });

  it('shows friendly display names', () => {
    assert.equal(languageDisplayName('cpp'), 'C++');
    assert.equal(languageDisplayName('csharp'), 'C#');
    assert.equal(languageDisplayName('shellscript'), 'Bash / Shell');
    assert.equal(languageDisplayName('go'), 'Go');
  });

  it('useDocStyle: auto only for functions/classes with doc syntax', () => {
    const ts = getStyle('typescript');
    assert.equal(useDocStyle(ts, 'auto', 'function'), true);
    assert.equal(useDocStyle(ts, 'auto', 'block'), false);
    assert.equal(useDocStyle(ts, 'line', 'function'), false);
    assert.equal(useDocStyle(ts, 'doc', 'block'), true);
    // Python uses line comments even for functions (docstrings need body access).
    assert.equal(useDocStyle(getStyle('python'), 'auto', 'function'), false);
    // Rust has /// so functions get doc comments.
    assert.equal(useDocStyle(getStyle('rust'), 'auto', 'function'), true);
  });
});

describe('CommentFormatter', () => {
  it('formats Go line comments preserving indentation and Persian text', () => {
    const go = getStyle('go');
    const block = formatCommentBlock({
      explanation: 'این تابع کاربر را برمی‌گرداند.\n\nاز GitHubIdentity برای احراز هویت استفاده می‌کند.',
      title: 'تابع GetUser',
      style: go,
      indent: '    ',
      useDocStyle: false,
    });
    const lines = block.split('\n');
    assert.ok(block.endsWith('\n'), 'trailing newline');
    assert.ok(lines[0].startsWith('    // ⚡ Explainix — تابع GetUser'), `header: ${lines[0]}`);
    assert.ok(lines[2].startsWith('    //'), `empty line keeps prefix: ${JSON.stringify(lines[2])}`);
    assert.ok(block.includes('GitHubIdentity'), 'identifier preserved');
    assert.ok(block.includes('برمی‌گرداند'), 'Persian preserved');
    for (const line of lines.filter((l) => l.length > 0)) {
      assert.ok(line.startsWith('    //'), `every line indented: ${line}`);
    }
  });

  it('formats JSDoc blocks for TypeScript functions', () => {
    const ts = getStyle('typescript');
    const block = formatCommentBlock({
      explanation: 'OVERVIEW: Parses the config.\nReturns a frozen object.',
      title: 'Function parseConfig',
      style: ts,
      indent: '',
      useDocStyle: true,
    });
    assert.ok(block.startsWith('/**\n'));
    assert.ok(block.includes(' * ⚡ Explainix — Function parseConfig'));
    assert.ok(block.includes(' * OVERVIEW: Parses the config.'));
    assert.ok(block.trimEnd().endsWith(' */'));
  });

  it('formats Rust /// doc comments', () => {
    const block = formatCommentBlock({
      explanation: 'Caches the result.',
      title: 'Function cache',
      style: getStyle('rust'),
      indent: '',
      useDocStyle: true,
    });
    assert.ok(block.startsWith('/// ⚡ Explainix — Function cache\n'));
    assert.ok(!block.includes('/**'));
  });

  it('formats SQL and PowerShell comments', () => {
    const block = formatCommentBlock({
      explanation: 'Joins orders.', title: 'SQL Query', style: getStyle('sql'), indent: '', useDocStyle: false,
    });
    assert.ok(block.trimEnd().split('\n').every((l) => l.startsWith('--')), block);
    const block2 = formatCommentBlock({
      explanation: 'Lists services.', title: 'Script Get-All', style: getStyle('powershell'), indent: '', useDocStyle: false,
    });
    assert.ok(block2.trimEnd().split('\n').every((l) => l.startsWith('#')), block2);
  });

  it('produces prefixed lines for every supported language', () => {
    for (const id of SUPPORTED) {
      const style = getStyle(id);
      const block = formatCommentBlock({
        explanation: 'Simple explanation خط دوم',
        title: 'Test',
        style,
        indent: '  ',
        useDocStyle: false,
      });
      const prefix = style.linePrefix;
      const body = block.trimEnd().split('\n');
      assert.ok(body.length >= 2, `${id} has header+body`);
      for (const line of body) {
        assert.ok(line.startsWith(`  ${prefix}`), `${id}: ${line}`);
      }
      assert.ok(block.includes('Simple explanation خط دوم'));
    }
  });

  it('detects existing Explainix blocks above the selection', () => {
    const go = getStyle('go');
    const docLines = [
      '// ⚡ Explainix — Function GetUser',
      '// توضیح اول',
      '// توضیح دوم',
      'func GetUser(id string) (*User, error) {',
      '}',
    ];
    const found = detectExistingExplainixBlock(docLines, 3, go);
    assert.ok(found, 'block detected');
    assert.equal(found!.startLine, 0);
    assert.equal(found!.endLine, 2);

    const notFound = detectExistingExplainixBlock(['// regular comment', 'func A() {}'], 1, go);
    assert.equal(notFound, null);
  });

  it('headerText always contains the Explainix marker', () => {
    assert.ok(headerText('تابع X').includes('Explainix'));
  });
});

import { strict as assert } from 'node:assert';
import { describe, it } from 'mocha';
import { cleanupExplanation, MalformedResponseError, stripFencesAndThinking } from '../../src/utils/markdown';
import { getStyle } from '../../src/comments/LanguageRegistry';
import { decodeHtmlEntities, parseStructuredExplanation } from '../../src/explanation/parser';

describe('decodeHtmlEntities (models that HTML-escape their output)', () => {
  it('decodes common named entities', () => {
    assert.equal(decodeHtmlEntities('&quot;-&quot;'), '"-"');
    assert.equal(decodeHtmlEntities('a &lt; b &gt; c'), 'a < b > c');
    assert.equal(decodeHtmlEntities('x &nbsp; y'), 'x   y');
    assert.equal(decodeHtmlEntities('&#39;quoted&#39;'), "'quoted'");
  });

  it('decodes numeric and hex character references', () => {
    assert.equal(decodeHtmlEntities('&#34;-&#34;'), '"-"');
    assert.equal(decodeHtmlEntities('&#x22;-&#x27;'), '"-\'');
  });

  it('decodes &amp; last so escaped text survives one pass', () => {
    // Model intentionally displayed the literal text &quot;
    assert.equal(decodeHtmlEntities('&amp;quot;'), '&quot;');
    assert.equal(decodeHtmlEntities('a &amp;&amp; b'), 'a && b');
  });

  it('leaves unknown entities and plain text untouched', () => {
    assert.equal(decodeHtmlEntities('&foobar; stays'), '&foobar; stays');
    assert.equal(decodeHtmlEntities('no entities here'), 'no entities here');
    assert.equal(decodeHtmlEntities(''), '');
    // Invalid code points stay as-is
    assert.equal(decodeHtmlEntities('&#zz;'), '&#zz;');
  });

  it('parser decodes escaped quotes in overview, snippets and fallback raw', () => {
    const ex = parseStructuredExplanation(
      'OVERVIEW: returns &quot;-&quot; when empty\nUSAGE EXAMPLE:\n```js\nx = a &lt; b;\n```',
    );
    assert.ok(ex.overview.includes('"-"'), `overview decoded: ${ex.overview}`);
    assert.equal(ex.raw.includes('&quot;'), false, 'fallback raw decoded');
    const snippet = ex.usageExample?.code ?? '';
    assert.ok(snippet.includes('a < b'), `snippet decoded: ${snippet}`);
  });

  it('parser strips escaped thinking tags after decoding', () => {
    const ex = parseStructuredExplanation('&lt;think&gt;reasoning&lt;/think&gt;\n// مرور کلی: آزمایش');
    assert.equal(ex.overview.includes('reasoning'), false);
    assert.ok(ex.overview.includes('آزمایش'));
  });
});

describe('cleanupExplanation (malformed AI responses)', () => {
  const go = getStyle('go');

  it('keeps plain comment-style output (prefixes stripped for the formatter)', () => {
    const raw = '// توضیح اول\n// توضیح دوم';
    assert.equal(cleanupExplanation(raw, go), 'توضیح اول\nتوضیح دوم');
  });

  it('strips markdown fences around the answer', () => {
    const raw = '```go\n// explained\n// more\n```';
    assert.equal(cleanupExplanation(raw, go), 'explained\nmore');
  });

  it('removes GLM thinking tags', () => {
    const raw = '<think>internal reasoning</think>\n// real answer';
    assert.equal(cleanupExplanation(raw, go), 'real answer');
  });

  it('drops conversational preamble and postamble', () => {
    const raw = 'Sure! Here is the explanation:\n// fact one\n// fact two\nLet me know if you need more!';
    assert.equal(cleanupExplanation(raw, go), 'fact one\nfact two');
  });

  it('removes model-generated Explainix headers (formatter adds its own)', () => {
    const raw = '// ⚡ Explainix — Function X\n// body line';
    assert.equal(cleanupExplanation(raw, go), 'body line');
  });

  it('converts inline markdown to plain text', () => {
    const raw = '// **bold** and `code` here';
    assert.equal(cleanupExplanation(raw, go), 'bold and code here');
  });

  it('normalizes trailing whitespace and blank runs', () => {
    const raw = '// a   \n\n\n\n// b  ';
    assert.equal(cleanupExplanation(raw, go), 'a\n\nb');
  });

  it('strips Rust /// doc prefixes without leaving slashes', () => {
    const rust = getStyle('rust');
    assert.equal(cleanupExplanation('/// cached here', rust), 'cached here');
  });

  it('keeps bare prose when the model returns no comment prefixes', () => {
    assert.equal(cleanupExplanation('plain prose line', go), 'plain prose line');
  });

  it('throws MalformedResponseError for empty or unusable output', () => {
    assert.throws(() => cleanupExplanation('', go), MalformedResponseError);
    assert.throws(() => cleanupExplanation('   \n  ', go), MalformedResponseError);
    assert.throws(() => cleanupExplanation('<think></think>', go), MalformedResponseError);
  });

  it('stripFencesAndThinking handles non-fenced content', () => {
    assert.equal(stripFencesAndThinking('plain'), 'plain');
    assert.equal(stripFencesAndThinking('<thinking>noise</thinking>result'), 'result');
  });
});

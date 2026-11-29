import { strict as assert } from 'node:assert';
import { describe, it } from 'mocha';
import { cleanupExplanation, MalformedResponseError, stripFencesAndThinking } from '../../src/utils/markdown';
import { getStyle } from '../../src/comments/LanguageRegistry';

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

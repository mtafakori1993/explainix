import { strict as assert } from 'node:assert';
import { describe, it } from 'mocha';
import { parseStructuredExplanation } from '../../src/explanation/parser';
import { serializeForComments, serializeForCopy } from '../../src/explanation/serialize';
import { isEmptyExplanation } from '../../src/explanation/types';

describe('structured explanation parser', () => {
  it('parses the full labeled English format', () => {
    const raw = [
      'OVERVIEW: Fetches a user by id through the repository layer.',
      'CONCEPTS: repository pattern, context cancellation',
      'STEP 1: Validate the context',
      'It checks that the context is not cancelled before querying.',
      '```go',
      'if err := ctx.Err(); err != nil {',
      '  return nil, err',
      '}',
      '```',
      'STEP 2: Query the repository',
      'Delegates the lookup to repo.Find and wraps errors.',
      'INPUTS:',
      'ctx | context.Context | cancellation signal',
      '- id: string',
      'OUTPUTS:',
      'user | *User | nil when not found',
      'INSIGHTS:',
      '- The repo interface makes testing easy.',
      'EDGE CASES:',
      '- Unknown ids return nil without an error.',
      'ERROR HANDLING:',
      '- Errors are wrapped with fmt.Errorf.',
      'EXAMPLE:',
      '```go',
      'u, err := srv.GetUser(ctx, "42")',
      '```',
    ].join('\n');
    const ex = parseStructuredExplanation(raw);
    assert.equal(ex.structured, true);
    assert.ok(ex.overview.startsWith('Fetches a user'));
    assert.deepEqual(ex.concepts, ['repository pattern', 'context cancellation']);
    assert.equal(ex.steps.length, 2);
    assert.equal(ex.steps[0]!.title, 'Validate the context');
    assert.ok(ex.steps[0]!.snippet?.code.includes('ctx.Err()'));
    assert.equal(ex.steps[0]!.snippet?.language, 'go');
    assert.equal(ex.inputs.length, 2);
    assert.equal(ex.inputs[0]!.name, 'ctx');
    assert.equal(ex.inputs[0]!.type, 'context.Context');
    assert.equal(ex.inputs[1]!.name, 'id');
    assert.equal(ex.outputs[0]!.type, '*User');
    assert.ok(ex.insights[0]!.includes('repo interface'));
    assert.ok(ex.edgeCases.length === 1);
    assert.ok(ex.errorHandling.length === 1);
    assert.ok(ex.usageExample?.code.includes('GetUser(ctx'));
  });

  it('parses Persian section labels and strips comment prefixes', () => {
    const raw = [
      '// مرور کلی: این متد کاربر را با شناسه برمی‌گرداند.',
      '// مفاهیم: لایه‌ی مخزن',
      '// گام ۱: بررسی زمینه',
      '// زمینه لغو نشده باشد.',
      '// ورودی‌ها:',
      '// id | string | شناسه کاربر',
      '// خروجی‌ها:',
      '// کاربر | *User',
      '// نکته‌ها:',
      '// - مخزن قابل تست است.',
    ].join('\n');
    const ex = parseStructuredExplanation(raw);
    assert.equal(ex.structured, true);
    assert.ok(ex.overview.includes('کاربر'));
    assert.deepEqual(ex.concepts, ['لایه‌ی مخزن']);
    assert.equal(ex.steps.length, 1);
    assert.equal(ex.inputs[0]!.name, 'id');
    assert.equal(ex.inputs[0]!.type, 'string');
    assert.ok(ex.insights.length === 1);
  });

  it('degrades to fallback when the model ignores the format', () => {
    const ex = parseStructuredExplanation('This function simply adds two numbers together.');
    assert.equal(ex.structured, false);
    assert.ok(ex.overview.includes('adds two numbers'));
    const ex2 = parseStructuredExplanation('# Title\n- point one\n- point two\n**bold**');
    assert.equal(ex2.structured, false);
    assert.ok(ex2.raw.includes('point one'));
  });

  it('handles streaming partials without throwing', () => {
    const ex = parseStructuredExplanation('OVERVIEW: Partial resp');
    assert.equal(ex.structured, true);
    assert.ok(ex.overview.includes('Partial'));
  });

  it('returns empty explanation for empty input', () => {
    const ex = parseStructuredExplanation('   ');
    assert.ok(isEmptyExplanation(ex));
  });

  it('never renders an empty overview when sections exist', () => {
    const ex = parseStructuredExplanation('STEP 1: Do the thing\nIt works.');
    assert.ok(ex.overview.length > 0);
  });
});

describe('structured explanation serializer', () => {
  it('emits OVERVIEW first and stable section headers (English)', () => {
    const ex = parseStructuredExplanation(
      [
        'OVERVIEW: Adds numbers.',
        'CONCEPTS: arithmetic',
        'STEP 1: Add',
        'Sums the inputs.',
        'INPUTS:',
        'a | number',
        'OUTPUTS:',
        'sum | number | result',
        'INSIGHTS:',
        '- Commutative.',
        '```js',
        'add(1, 2)',
        '```',
      ].join('\n'),
    );
    const text = serializeForComments(ex, 'en');
    assert.ok(text.startsWith('OVERVIEW: Adds numbers.'));
    assert.ok(text.includes('CONCEPTS: arithmetic'));
    assert.ok(text.includes('HOW IT WORKS:'));
    assert.ok(text.includes('1. Add — Sums the inputs.'));
    assert.ok(text.includes('INPUTS:'));
    assert.ok(text.includes('- a: number'));
    assert.ok(text.includes('OUTPUTS:'));
    assert.ok(text.includes('- sum: number — result'));
    assert.ok(text.includes('GOOD TO KNOW:'));
    // Code snippets must not leak into comment text.
    assert.ok(!text.includes('add(1, 2)'));
    assert.ok(!text.includes('```'));
  });

  it('keeps Persian headers for fa output', () => {
    const ex = parseStructuredExplanation('مرور کلی: جمع دو عدد.\nنکته‌ها:\n- ساده است.');
    const text = serializeForComments(ex, 'fa');
    assert.ok(text.startsWith('مرور کلی:'));
    assert.ok(text.includes('نکته‌ها:'));
  });

  it('falls back to raw text when unstructured', () => {
    const ex = parseStructuredExplanation('Just plain prose here.');
    assert.equal(serializeForComments(ex, 'en'), 'Just plain prose here.');
    assert.ok(serializeForCopy(ex, 'en').includes('Just plain prose'));
  });

  it('copy serializer prefixes the entity header', () => {
    const ex = parseStructuredExplanation('OVERVIEW: Adds.');
    const copy = serializeForCopy({ ...ex, entityName: 'add', entityType: 'Function', language: 'JS' }, 'en');
    assert.ok(copy.startsWith('Function add (JS)'));
  });

  it('serialized text survives the existing cleanup pipeline', () => {
    // Import the real pipeline to guarantee accept-path compatibility.
    const { cleanupExplanation } = require('../../src/utils/markdown');
    const { getStyle } = require('../../src/comments/LanguageRegistry');
    const ex = parseStructuredExplanation(
      'OVERVIEW: Adds numbers.\nINPUTS:\n- a: number\n- b: number\nحالت‌های مرزی:\n- NaN ورودی',
    );
    const text = serializeForComments(ex, 'en');
    const cleaned = cleanupExplanation(text, getStyle('go'));
    assert.ok(cleaned.includes('OVERVIEW: Adds numbers.'));
    assert.ok(cleaned.includes('- a: number'));
    assert.ok(cleaned.includes('EDGE CASES:'));
    assert.ok(cleaned.includes('- NaN ورودی'));
  });
});

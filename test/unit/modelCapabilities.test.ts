import { strict as assert } from 'node:assert';
import { describe, it } from 'mocha';
import { contextWindowTokens, effectiveContextChars, isValidModelId } from '../../src/utils/modelCapabilities';

describe('model capabilities (context budgeting)', () => {
  it('maps known model families to their context windows', () => {
    assert.equal(contextWindowTokens('glm-4.6'), 200_000);
    assert.equal(contextWindowTokens('glm-4.5-air'), 128_000);
    assert.equal(contextWindowTokens('gpt-4o-mini'), 128_000);
    assert.equal(contextWindowTokens('gpt-4.1'), 128_000);
    assert.equal(contextWindowTokens('o4-mini'), 200_000);
    assert.equal(contextWindowTokens('gpt-4'), 8_192);
    assert.equal(contextWindowTokens('gpt-3.5-turbo'), 16_385);
  });

  it('gives unknown models a conservative window', () => {
    assert.equal(contextWindowTokens('some-future-model'), 32_768);
    assert.equal(contextWindowTokens(''), 32_768);
  });

  it('caps the context character budget by model window', () => {
    // A tiny 8k model must receive far less than the configured budget.
    assert.ok(effectiveContextChars(24000, 'gpt-4') < 24000);
    assert.equal(effectiveContextChars(24000, 'gpt-4'), Math.floor(8192 * 3 * 0.6));
    // Large-window models keep the configured budget (never exceed it).
    assert.equal(effectiveContextChars(12000, 'glm-4.6'), 12000);
    assert.equal(effectiveContextChars(500000, 'gpt-4o'), Math.floor(128000 * 3 * 0.6));
    // A floor protects against absurdly small budgets.
    assert.ok(effectiveContextChars(10, 'gpt-4') >= 2000);
  });

  it('validates manually entered model ids', () => {
    assert.equal(isValidModelId('glm-4.6'), true);
    assert.equal(isValidModelId('my-org/custom-model-2'), true);
    assert.equal(isValidModelId(''), false);
    assert.equal(isValidModelId('has space'), false);
    assert.equal(isValidModelId('<script>'), false);
  });
});

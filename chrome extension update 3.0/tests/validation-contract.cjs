/**
 * ValidationModule export contract + sample rule checks.
 */
'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert');
const V = require('../js/validation.js');

describe('ValidationModule contract', () => {
  it('exports expected keys', () => {
    const keys = Object.keys(V).filter((k) => !['BASE_TRADING_FEE', 'RULES'].includes(k));
    for (const k of keys) {
      assert.strictEqual(typeof V[k], 'function', `${k} should be a function`);
    }
    assert.strictEqual(typeof V.BASE_TRADING_FEE, 'number');
    assert.strictEqual(typeof V.RULES, 'object');
  });

  it('validateCallbackRate rejects invalid step', () => {
    const r = V.validateCallbackRate(0.15);
    assert.strictEqual(r.valid, false);
  });

  it('validateLeverage clamps to rules', () => {
    const ok = V.validateLeverage(10, 125);
    assert.strictEqual(ok.valid, true);
  });
});

/**
 * Contract: every exported BinanceAPI member is callable (or class constructor).
 */
'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert');
const api = require('../js/binance-api.js');

describe('BinanceAPI public contract', () => {
  it('exports only functions and BinanceError constructor', () => {
    const keys = Object.keys(api).filter((k) => k !== 'BinanceError');
    for (const k of keys) {
      assert.strictEqual(
        typeof api[k],
        'function',
        `Expected api.${k} to be a function, got ${typeof api[k]}`
      );
    }
    assert.strictEqual(typeof api.BinanceError, 'function', 'BinanceError should be a class/constructor');
    const err = new api.BinanceError(-1013, 'filter');
    assert.strictEqual(err.code, -1013);
    assert.strictEqual(err.message, 'filter');
  });

  it('export count matches documented surface (adjust when API changes)', () => {
    const n = Object.keys(api).length;
    assert.ok(n >= 40, `Expected >= 40 public exports, got ${n}`);
  });
});

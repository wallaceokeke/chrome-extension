/**
 * Table-driven tests for pure pricing / fee helpers (no network).
 */
'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert');
const api = require('../js/binance-api.js');

describe('calculateEffectiveFee', () => {
  const cases = [
    [10, 0.1, 1],
    [1, 0.1, 0.1],
    [20, 0.05, 1]
  ];
  for (const [lev, base, expected] of cases) {
    it(`leverage ${lev} base ${base} => ${expected}`, () => {
      assert.strictEqual(api.calculateEffectiveFee(lev, base), expected);
    });
  }
});

describe('calculateLeverageAdjustedStopLoss', () => {
  it('divides ROI% by leverage', () => {
    assert.strictEqual(api.calculateLeverageAdjustedStopLoss(4, 10), 0.4);
    assert.strictEqual(api.calculateLeverageAdjustedStopLoss(10, 5), 2);
  });
});

describe('calculateStopPrice', () => {
  const entry = 100;
  it('LONG: stop below entry', () => {
    const pct = 2; // 2% adverse move
    const p = api.calculateStopPrice(entry, pct, true);
    assert.ok(p < entry);
    assert.ok(Math.abs(p - 98) < 0.0001);
  });
  it('SHORT: stop above entry', () => {
    const p = api.calculateStopPrice(entry, 2, false);
    assert.ok(p > entry);
    assert.ok(Math.abs(p - 102) < 0.0001);
  });
});

describe('calculateTakeProfitPrice (PNL% / leverage → price move)', () => {
  const entry = 10000;
  it('LONG TP above entry', () => {
    const tp = api.calculateTakeProfitPrice(entry, 10, 10, true);
    assert.ok(tp > entry);
  });
  it('SHORT TP below entry', () => {
    const tp = api.calculateTakeProfitPrice(entry, 10, 10, false);
    assert.ok(tp < entry);
  });
});

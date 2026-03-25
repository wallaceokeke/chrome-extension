/**
 * Validates every JSON in tests/fixtures/strategies/*.json through validateTradeConfig.
 * Keeps strategy exports aligned with js/validation.js rules.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { describe, it } = require('node:test');
const assert = require('node:assert');

const ValidationModule = require('../js/validation.js');
const { createMockBinanceValidation } = require('./helpers/mock-binance-validation.cjs');

const STRATEGIES_DIR = path.join(__dirname, 'fixtures', 'strategies');

function listStrategyFiles() {
  return fs
    .readdirSync(STRATEGIES_DIR)
    .filter((f) => f.endsWith('.json'))
    .sort();
}

const mockApi = createMockBinanceValidation();

describe('strategy fixture exports (validateTradeConfig)', () => {
  for (const file of listStrategyFiles()) {
    it(`validates: ${file}`, async () => {
      const raw = fs.readFileSync(path.join(STRATEGIES_DIR, file), 'utf8');
      const doc = JSON.parse(raw);
      assert.ok(doc.config, `${file}: missing config`);
      const r = await ValidationModule.validateTradeConfig(doc.config, mockApi);
      assert.strictEqual(r.valid, true, `${file}: ${JSON.stringify(r.errors)}`);
    });
  }
});

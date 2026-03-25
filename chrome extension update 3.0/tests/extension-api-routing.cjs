/**
 * CLI tests: load real extension Binance module in Node (no browser).
 * Run from extension folder: npm run test:extension
 *
 * Validates market routing (base URL, WS URL) matches configured marketType.
 * Extend with mocked fetch if you want signed-call tests later.
 */

'use strict';

const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert');

const api = require('../js/binance-api.js');

describe('BinanceAPI routing (extension js/binance-api.js)', () => {
  beforeEach(() => {
    api.configure({
      apiKey: 'dummy',
      secretKey: 'dummy',
      isTestnet: true,
      marketType: 'USD_FUTURES'
    });
  });

  it('USD_FUTURES testnet → fapi testnet REST + stream', () => {
    api.configure({ marketType: 'USD_FUTURES', isTestnet: true });
    assert.strictEqual(api.getBaseUrl(), 'https://testnet.binancefuture.com');
    assert.match(api.getWsUrl(), /stream\.binancefuture\.com/);
  });

  it('USD_FUTURES live → fapi live', () => {
    api.configure({ marketType: 'USD_FUTURES', isTestnet: false });
    assert.strictEqual(api.getBaseUrl(), 'https://fapi.binance.com');
    assert.match(api.getWsUrl(), /fstream\.binance\.com/);
  });

  it('COIN_FUTURES testnet → dapi testnet host', () => {
    api.configure({ marketType: 'COIN_FUTURES', isTestnet: true });
    assert.strictEqual(api.getBaseUrl(), 'https://testnet.binancefuture.com');
    assert.match(api.getWsUrl(), /dstream\.binancefuture\.com/);
  });

  it('COIN_FUTURES live → dapi.binance.com', () => {
    api.configure({ marketType: 'COIN_FUTURES', isTestnet: false });
    assert.strictEqual(api.getBaseUrl(), 'https://dapi.binance.com');
    assert.match(api.getWsUrl(), /dstream\.binance\.com/);
  });

  it('SPOT testnet → testnet.binance.vision', () => {
    api.configure({ marketType: 'SPOT', isTestnet: true });
    assert.strictEqual(api.getBaseUrl(), 'https://testnet.binance.vision');
    assert.match(api.getWsUrl(), /testnet\.binance\.vision/);
  });

  it('SPOT live → api.binance.com', () => {
    api.configure({ marketType: 'SPOT', isTestnet: false });
    assert.strictEqual(api.getBaseUrl(), 'https://api.binance.com');
    assert.match(api.getWsUrl(), /stream\.binance\.com/);
  });
});

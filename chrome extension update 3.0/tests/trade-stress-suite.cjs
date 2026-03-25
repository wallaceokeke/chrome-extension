/**
 * Trade stress suite — extended scenarios beyond execute-trade-scenarios + matrix.
 *
 * Add new cases here (mocked fetch only) when:
 * - Supporting a new market type or order path
 * - Hitting a Binance error that should be asserted (e.g. -1013)
 * - Guarding against symbol substring bugs (BTCUSDT vs BTCUSD_PERP)
 *
 * Full documentation: docs/EXTENSION_TESTING.md
 */
'use strict';

const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert');

const { jsonBody } = require('./helpers/mock-fetch.cjs');
const { installCoinFuturesExecuteMocks } = require('./helpers/fixture-fetch-mocks.cjs');

function reloadApi() {
  delete require.cache[require.resolve('../js/binance-api.js')];
  return require('../js/binance-api.js');
}

describe('stress: symbol substring safety (documentation)', () => {
  it('BTCUSDT must not be treated as BTCUSD_PERP — use explicit PERP suffix in mocks', () => {
    assert.strictEqual('BTCUSDT'.includes('BTCUSD_PERP'), false);
    assert.strictEqual('BTCUSD_PERP'.includes('BTCUSD_PERP'), true);
    assert.strictEqual('BTCUSDT'.includes('BTCUSD'), true, 'ambiguous substring — avoid for routing mocks');
  });
});

describe('stress: getOpenOrders hits correct product REST path', () => {
  beforeEach(() => {
    delete require.cache[require.resolve('../js/binance-api.js')];
  });

  it('records /fapi vs /dapi vs /api for open orders', async () => {
    const urls = [];
    const baseMock = async (url) => {
      const u = String(url);
      urls.push(u);
      if (u.includes('/time')) return jsonBody({ serverTime: Date.now() });
      if (u.includes('/openOrders')) return jsonBody([]);
      return jsonBody({ code: -1, msg: 'x' }, { ok: false, status: 400 });
    };
    const api = reloadApi();

    global.fetch = baseMock;
    api.configure({ apiKey: 'k', secretKey: 'secretsecretsecret', isTestnet: true, marketType: 'USD_FUTURES' });
    await api.getOpenOrders('BTCUSDT');
    assert.ok(urls.some((u) => u.includes('/fapi/v1/openOrders')), 'USD-M should use fapi openOrders');

    urls.length = 0;
    api.configure({ marketType: 'COIN_FUTURES', apiKey: 'k', secretKey: 'secretsecretsecret', isTestnet: true });
    await api.getOpenOrders('BTCUSD_PERP');
    assert.ok(urls.some((u) => u.includes('/dapi/v1/openOrders')), 'COIN-M should use dapi openOrders');

    urls.length = 0;
    global.fetch = async (url) => {
      const u = String(url);
      urls.push(u);
      if (u.includes('/api/v3/time')) return jsonBody({ serverTime: Date.now() });
      if (u.includes('/api/v3/openOrders')) return jsonBody([]);
      return jsonBody({ code: -1, msg: 'x' }, { ok: false, status: 400 });
    };
    api.configure({ marketType: 'SPOT', apiKey: 'k', secretKey: 'secretsecretsecret', isTestnet: true });
    await api.getOpenOrders('BTCUSDT');
    assert.ok(urls.some((u) => u.includes('/api/v3/openOrders')), 'Spot should use api v3 openOrders');
  });
});

describe('stress: executeTrade COIN_FUTURES (mocked)', () => {
  beforeEach(() => {
    delete require.cache[require.resolve('../js/binance-api.js')];
  });

  it('MARKET LONG + initial SL uses dapi order + dapi algoOrder', async () => {
    installCoinFuturesExecuteMocks();
    const saw = { dapiOrder: false, dapiAlgo: false };
    const prev = global.fetch;
    global.fetch = async (url, init) => {
      const u = String(url);
      if (u.includes('/dapi/v1/order')) saw.dapiOrder = true;
      if (u.includes('/dapi/v1/algoOrder')) saw.dapiAlgo = true;
      return prev(url, init);
    };

    const api = reloadApi();
    api.configure({ apiKey: 'k', secretKey: 'secretsecretsecret', isTestnet: true, marketType: 'COIN_FUTURES' });
    const result = await api.executeTrade({
      action: 'LONG',
      symbol: 'BTCUSD_PERP',
      notional: 50000,
      leverage: 10,
      marginType: 'ISOLATED',
      hedgeMode: true,
      orderType: 'MARKET',
      stopLoss: {
        enabled: true,
        initialStopLossEnabled: true,
        initialStopLoss: { type: 'percentage', value: 4 }
      },
      trailingStop: { enabled: false },
      takeProfit: { enabled: false }
    });

    assert.ok(result.entry, 'entry expected');
    assert.strictEqual(result.errors.length, 0);
    assert.ok(result.stopLossOrders.length >= 1, 'initial SL on COIN-M');
    assert.strictEqual(saw.dapiOrder, true, 'market entry should POST dapi order');
    assert.strictEqual(saw.dapiAlgo, true, 'SL should POST dapi algoOrder');
  });
});

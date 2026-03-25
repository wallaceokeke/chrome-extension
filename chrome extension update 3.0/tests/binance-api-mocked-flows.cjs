/**
 * Mocked HTTP: exercise async BinanceAPI methods without real keys or network.
 */
'use strict';

const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert');
const path = require('path');

const {
  jsonBody,
  mockFuturesAccount,
  mockCoinAccount,
  mockSpotAccount,
  mockExchangeInfoUsdM,
  mockExchangeInfoCoinM
} = require('./helpers/mock-fetch.cjs');

const apiPath = path.join(__dirname, '../js/binance-api.js');

function reloadApi() {
  delete require.cache[require.resolve('../js/binance-api.js')];
  return require('../js/binance-api.js');
}

function installDefaultUsdMocks() {
  global.fetch = async (url) => {
    const u = String(url);
    if (u.includes('/fapi/v1/exchangeInfo')) return jsonBody(mockExchangeInfoUsdM('BTCUSDT'));
    if (u.includes('/api/v3/exchangeInfo')) return jsonBody(mockExchangeInfoUsdM('BTCUSDT')); // wrong for USD but fallback
    if (u.includes('/dapi/v1/exchangeInfo')) return jsonBody(mockExchangeInfoCoinM());
    if (u.includes('/ticker/price')) {
      return jsonBody({ symbol: 'BTCUSDT', price: '50000' });
    }
    if (u.includes('/premiumIndex')) {
      return jsonBody({ symbol: 'BTCUSDT', markPrice: '50000' });
    }
    if (u.includes('/time')) return jsonBody({ serverTime: Date.now() });
    if (u.includes('/ping')) return jsonBody({});
    if (u.includes('/fapi/v2/account')) return jsonBody(mockFuturesAccount());
    if (u.includes('/dapi/v1/account')) return jsonBody(mockCoinAccount());
    if (u.includes('/api/v3/account')) return jsonBody(mockSpotAccount());
    if (u.includes('/leverage')) return jsonBody({ leverage: 10, symbol: 'BTCUSDT' });
    if (u.includes('/dapi/v1/leverage')) return jsonBody({ leverage: 10, symbol: 'BTCUSD_PERP' });
    if (u.includes('/multiAssetsMargin')) return jsonBody({});
    if (u.includes('/marginType')) return jsonBody({ symbol: 'BTCUSDT', marginType: 'ISOLATED' });
    if (u.includes('/dapi/v1/marginType')) return jsonBody({ symbol: 'BTCUSD_PERP', marginType: 'ISOLATED' });
    if (u.includes('/positionSide/dual')) return jsonBody({ dualSidePosition: true });
    if (u.includes('/openOrders')) return jsonBody([]);
    if (u.includes('/openAlgoOrders')) return jsonBody({ orders: [] });
    if (u.includes('/algoOrder') && u.includes('DELETE')) return jsonBody({ algoId: 1 });
    if (u.includes('/algoOrder') && (u.includes('POST') || !u.includes('signature'))) {
      /* POST body in query for Binance */
    }
    if (u.includes('/fapi/v1/order') || u.includes('/dapi/v1/order') || u.includes('/api/v3/order')) {
      return jsonBody({
        orderId: 999,
        symbol: u.includes('BTCUSD_PERP') ? 'BTCUSD_PERP' : 'BTCUSDT',
        status: 'FILLED',
        avgPrice: '50000',
        executedQty: '0.01',
        origQty: '0.01',
        cumQuote: '500',
        price: '50000',
        type: 'MARKET',
        side: 'BUY'
      });
    }
    if (u.includes('/dapi/v1/positionRisk')) return jsonBody([]);
    return jsonBody({ code: -1999, msg: `unmocked: ${u.slice(0, 160)}` }, { ok: false, status: 400 });
  };
}

describe('mocked: BinanceError on API error', () => {
  beforeEach(() => {
    installDefaultUsdMocks();
    global.fetch = async (url) => {
      const u = String(url);
      if (u.includes('/time')) return jsonBody({ serverTime: Date.now() });
      if (u.includes('/openOrders')) {
        return jsonBody({ code: -1013, msg: 'Filter failure' }, { ok: false, status: 400 });
      }
      return jsonBody({ code: -1999, msg: 'unexpected' }, { ok: false, status: 400 });
    };
  });

  it('propagates Binance code -1013', async () => {
    const api = reloadApi();
    api.configure({ apiKey: 'k', secretKey: 'secretsecretsecret', isTestnet: true, marketType: 'USD_FUTURES' });
    await assert.rejects(
      () => api.getOpenOrders('BTCUSDT'),
      (e) => e.code === -1013
    );
  });
});

describe('mocked: testConnection', () => {
  beforeEach(() => {
    installDefaultUsdMocks();
  });

  it('USD_FUTURES returns success', async () => {
    const api = reloadApi();
    api.configure({ apiKey: 'k', secretKey: 'secretsecretsecret', isTestnet: true, marketType: 'USD_FUTURES' });
    const r = await api.testConnection();
    assert.strictEqual(r.success, true);
  });

  it('SPOT returns success with balance', async () => {
    const api = reloadApi();
    api.configure({ apiKey: 'k', secretKey: 'secretsecretsecret', isTestnet: true, marketType: 'SPOT' });
    global.fetch = async (url) => {
      const u = String(url);
      if (u.includes('/api/v3/ping')) return jsonBody({});
      if (u.includes('/api/v3/time')) return jsonBody({ serverTime: Date.now() });
      if (u.includes('/api/v3/account')) return jsonBody(mockSpotAccount());
      return jsonBody({ code: -1, msg: u }, { ok: false, status: 400 });
    };
    const r = await api.testConnection();
    assert.strictEqual(r.success, true);
    assert.ok(r.balance);
  });
});

describe('mocked: validateSymbol + getPrice', () => {
  beforeEach(() => {
    installDefaultUsdMocks();
  });

  it('validates BTCUSDT on USD-M', async () => {
    const api = reloadApi();
    api.configure({ apiKey: 'k', secretKey: 'secretsecretsecret', isTestnet: true, marketType: 'USD_FUTURES' });
    const v = await api.validateSymbol('BTCUSDT');
    assert.strictEqual(v.valid, true);
    const p = await api.getPrice('BTCUSDT');
    assert.strictEqual(p.price, 50000);
  });
});

describe('mocked: setLeverage short-circuit on Spot', () => {
  it('returns message without fetch', async () => {
    const api = reloadApi();
    let called = false;
    global.fetch = async () => {
      called = true;
      return jsonBody({});
    };
    api.configure({ marketType: 'SPOT', apiKey: 'k', secretKey: 'secretsecretsecret', isTestnet: true });
    const r = await api.setLeverage('BTCUSDT', 10);
    assert.ok(r.msg.includes('Spot'));
    assert.strictEqual(called, false);
  });
});

describe('mocked: placeMarketOrder USD-M', () => {
  beforeEach(() => {
    installDefaultUsdMocks();
  });

  it('places market order and returns fill', async () => {
    const api = reloadApi();
    api.configure({ apiKey: 'k', secretKey: 'secretsecretsecret', isTestnet: true, marketType: 'USD_FUTURES' });
    const order = await api.placeMarketOrder({
      symbol: 'BTCUSDT',
      side: 'BUY',
      notional: 500,
      leverage: 10,
      marginType: 'ISOLATED',
      hedgeMode: true
    });
    assert.strictEqual(order.symbol, 'BTCUSDT');
    assert.strictEqual(parseFloat(order.price), 50000);
  });
});

describe('mocked: getPositions COIN-M', () => {
  beforeEach(() => {
    installDefaultUsdMocks();
  });

  it('calls dapi positionRisk', async () => {
    const api = reloadApi();
    api.configure({ apiKey: 'k', secretKey: 'secretsecretsecret', isTestnet: true, marketType: 'COIN_FUTURES' });
    let sawDapiRisk = false;
    const prev = global.fetch;
    global.fetch = async (url, init) => {
      if (String(url).includes('/dapi/v1/positionRisk')) sawDapiRisk = true;
      return prev(url, init);
    };
    const pos = await api.getPositions();
    assert.strictEqual(sawDapiRisk, true);
    assert.ok(Array.isArray(pos));
  });
});

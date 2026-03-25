/**
 * executeTrade scenario matrix — mocked fetch, no real orders.
 */
'use strict';

const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert');
const { jsonBody, mockExchangeInfoUsdM, mockFuturesAccount } = require('./helpers/mock-fetch.cjs');

function installFullUsdMocks() {
  global.fetch = async (url) => {
    const u = String(url);
    if (u.includes('/fapi/v1/exchangeInfo')) return jsonBody(mockExchangeInfoUsdM('BTCUSDT'));
    if (u.includes('/ticker/price')) return jsonBody({ symbol: 'BTCUSDT', price: '50000' });
    if (u.includes('/premiumIndex')) return jsonBody({ symbol: 'BTCUSDT', markPrice: '50000' });
    if (u.includes('/time')) return jsonBody({ serverTime: Date.now() });
    if (u.includes('/ping')) return jsonBody({});
    if (u.includes('/fapi/v2/account')) return jsonBody(mockFuturesAccount());
    if (u.includes('/leverage')) return jsonBody({ leverage: 10, symbol: 'BTCUSDT' });
    if (u.includes('/multiAssetsMargin')) return jsonBody({});
    if (u.includes('/positionSide/dual')) return jsonBody({ dualSidePosition: true });
    if (u.includes('/marginType')) return jsonBody({ symbol: 'BTCUSDT', marginType: 'ISOLATED' });
    if (u.includes('/fapi/v1/order') && !u.includes('algoOrder')) {
      return jsonBody({
        orderId: 1001,
        symbol: 'BTCUSDT',
        status: 'FILLED',
        avgPrice: '50000',
        executedQty: '0.02',
        origQty: '0.02',
        cumQuote: '1000',
        price: '50000',
        type: 'MARKET',
        side: 'BUY'
      });
    }
    if (u.includes('/fapi/v1/algoOrder')) {
      return jsonBody({ algoId: 777, symbol: 'BTCUSDT', algoType: 'CONDITIONAL' });
    }
    if (u.includes('/openOrders')) return jsonBody([]);
    if (u.includes('/openAlgoOrders')) return jsonBody({ orders: [] });
    return jsonBody({ code: -1999, msg: 'unmocked ' + u.slice(0, 100) }, { ok: false, status: 400 });
  };
}

function installFullUsdMocksShort() {
  global.fetch = async (url) => {
    const u = String(url);
    if (u.includes('/fapi/v1/exchangeInfo')) return jsonBody(mockExchangeInfoUsdM('BTCUSDT'));
    if (u.includes('/ticker/price')) return jsonBody({ symbol: 'BTCUSDT', price: '50000' });
    if (u.includes('/premiumIndex')) return jsonBody({ symbol: 'BTCUSDT', markPrice: '50000' });
    if (u.includes('/time')) return jsonBody({ serverTime: Date.now() });
    if (u.includes('/ping')) return jsonBody({});
    if (u.includes('/fapi/v2/account')) return jsonBody(mockFuturesAccount());
    if (u.includes('/leverage')) return jsonBody({ leverage: 10, symbol: 'BTCUSDT' });
    if (u.includes('/multiAssetsMargin')) return jsonBody({});
    if (u.includes('/positionSide/dual')) return jsonBody({ dualSidePosition: true });
    if (u.includes('/marginType')) return jsonBody({ symbol: 'BTCUSDT', marginType: 'ISOLATED' });
    if (u.includes('/fapi/v1/order') && !u.includes('algoOrder')) {
      return jsonBody({
        orderId: 1001,
        symbol: 'BTCUSDT',
        status: 'FILLED',
        avgPrice: '50000',
        executedQty: '0.02',
        origQty: '0.02',
        cumQuote: '1000',
        price: '50000',
        type: 'MARKET',
        side: 'SELL'
      });
    }
    if (u.includes('/fapi/v1/algoOrder')) {
      return jsonBody({ algoId: 777, symbol: 'BTCUSDT', algoType: 'CONDITIONAL' });
    }
    if (u.includes('/openOrders')) return jsonBody([]);
    if (u.includes('/openAlgoOrders')) return jsonBody({ orders: [] });
    return jsonBody({ code: -1999, msg: 'unmocked ' + u.slice(0, 100) }, { ok: false, status: 400 });
  };
}

function installSpotMocks() {
  global.fetch = async (url) => {
    const u = String(url);
    if (u.includes('/api/v3/exchangeInfo')) {
      return jsonBody({
        symbols: [
          {
            symbol: 'BTCUSDT',
            status: 'TRADING',
            baseAsset: 'BTC',
            quoteAsset: 'USDT',
            filters: [
              { filterType: 'PRICE_FILTER', tickSize: '0.01', minPrice: '0.01', maxPrice: '1000000' },
              { filterType: 'LOT_SIZE', stepSize: '0.00001', minQty: '0.00001', maxQty: '9000' },
              { filterType: 'NOTIONAL', minNotional: '5' }
            ]
          }
        ]
      });
    }
    if (u.includes('/ticker/price')) return jsonBody({ symbol: 'BTCUSDT', price: '50000' });
    if (u.includes('/time')) return jsonBody({ serverTime: Date.now() });
    if (u.includes('/api/v3/order')) {
      return jsonBody({
        orderId: 2002,
        symbol: 'BTCUSDT',
        status: 'FILLED',
        fills: [{ price: '50000', qty: '0.002' }],
        executedQty: '0.002',
        origQty: '0.002',
        cumQuote: '100'
      });
    }
    return jsonBody({ code: -1999, msg: 'unmocked ' + u.slice(0, 100) }, { ok: false, status: 400 });
  };
}

describe('executeTrade matrix (mocked)', () => {
  beforeEach(() => {
    delete require.cache[require.resolve('../js/binance-api.js')];
  });

  it('USD_FUTURES MARKET — protections off (entry only)', async () => {
    installFullUsdMocks();
    const api = require('../js/binance-api.js');
    api.configure({ apiKey: 'k', secretKey: 'secretsecretsecret', isTestnet: true, marketType: 'USD_FUTURES' });
    const result = await api.executeTrade({
      action: 'LONG',
      symbol: 'BTCUSDT',
      notional: 100,
      leverage: 10,
      marginType: 'ISOLATED',
      hedgeMode: true,
      orderType: 'MARKET',
      stopLoss: { enabled: false },
      trailingStop: { enabled: false },
      takeProfit: { enabled: false }
    });
    assert.ok(result.entry);
    assert.strictEqual(result.errors.length, 0);
  });

  it('USD_FUTURES MARKET — initial stop loss (algo order)', async () => {
    installFullUsdMocks();
    const api = require('../js/binance-api.js');
    api.configure({ apiKey: 'k', secretKey: 'secretsecretsecret', isTestnet: true, marketType: 'USD_FUTURES' });
    const result = await api.executeTrade({
      action: 'LONG',
      symbol: 'BTCUSDT',
      notional: 100,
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
    assert.ok(result.entry);
    assert.ok(result.stopLossOrders.length >= 1, 'expected initial SL algo');
  });

  it('USD_FUTURES MARKET SHORT — entry only (sell side)', async () => {
    installFullUsdMocksShort();
    const api = require('../js/binance-api.js');
    api.configure({ apiKey: 'k', secretKey: 'secretsecretsecret', isTestnet: true, marketType: 'USD_FUTURES' });
    const result = await api.executeTrade({
      action: 'SHORT',
      symbol: 'BTCUSDT',
      notional: 100,
      leverage: 10,
      marginType: 'ISOLATED',
      hedgeMode: true,
      orderType: 'MARKET',
      stopLoss: { enabled: false },
      trailingStop: { enabled: false },
      takeProfit: { enabled: false }
    });
    assert.ok(result.entry);
    assert.strictEqual(result.errors.length, 0);
    assert.strictEqual(result.calculations.isLong, false);
  });

  it('SPOT MARKET — entry + simple SL (spot order API)', async () => {
    installSpotMocks();
    const api = require('../js/binance-api.js');
    api.configure({ apiKey: 'k', secretKey: 'secretsecretsecret', isTestnet: true, marketType: 'SPOT' });
    global.fetch = async (url) => {
      const u = String(url);
      if (u.includes('/api/v3/exchangeInfo')) {
        return jsonBody({
          symbols: [
            {
              symbol: 'BTCUSDT',
              status: 'TRADING',
              baseAsset: 'BTC',
              quoteAsset: 'USDT',
              filters: [
                { filterType: 'PRICE_FILTER', tickSize: '0.01', minPrice: '0.01', maxPrice: '1000000' },
                { filterType: 'LOT_SIZE', stepSize: '0.00001', minQty: '0.00001', maxQty: '9000' },
                { filterType: 'NOTIONAL', minNotional: '5' }
              ]
            }
          ]
        });
      }
      if (u.includes('/ticker/price')) return jsonBody({ symbol: 'BTCUSDT', price: '50000' });
      if (u.includes('/time')) return jsonBody({ serverTime: Date.now() });
      if (u.includes('/api/v3/order')) {
        return jsonBody({
          orderId: 3003,
          symbol: 'BTCUSDT',
          status: 'FILLED',
          avgPrice: '50000',
          price: '50000',
          executedQty: '0.002',
          origQty: '0.002',
          cumQuote: '100',
          fills: [{ price: '50000' }]
        });
      }
      return jsonBody({ code: -1999, msg: u.slice(0, 80) }, { ok: false, status: 400 });
    };

    const result = await api.executeTrade({
      action: 'LONG',
      symbol: 'BTCUSDT',
      notional: 100,
      leverage: 1,
      marginType: 'ISOLATED',
      hedgeMode: false,
      orderType: 'MARKET',
      stopLoss: {
        enabled: true,
        initialStopLossEnabled: true,
        initialStopLoss: { type: 'percentage', value: 5 }
      },
      trailingStop: { enabled: false },
      takeProfit: { enabled: false }
    });
    assert.ok(result.entry);
    assert.ok(result.stopLossOrders.length >= 1);
  });
});

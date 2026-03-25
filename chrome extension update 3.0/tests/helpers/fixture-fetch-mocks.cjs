/**
 * Shared fetch mocks for executeTrade driven by exported trade configs (USD‑M / COIN‑M).
 */
'use strict';

const {
  jsonBody,
  mockExchangeInfoUsdM,
  mockFuturesAccount,
  mockExchangeInfoCoinM,
  mockCoinAccount
} = require('./mock-fetch.cjs');

function installUsdFuturesExecuteMocks({ shortEntry = false } = {}) {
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
    if (u.includes('/marginType')) return jsonBody({ symbol: 'BTCUSDT', marginType: 'ISOLATED' });
    if (u.includes('/positionSide/dual')) return jsonBody({ dualSidePosition: true });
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
        side: shortEntry ? 'SELL' : 'BUY'
      });
    }
    if (u.includes('/fapi/v1/algoOrder')) {
      return jsonBody({ algoId: 777, symbol: 'BTCUSDT', algoType: 'CONDITIONAL' });
    }
    if (u.includes('/openOrders')) return jsonBody([]);
    if (u.includes('/openAlgoOrders')) return jsonBody({ orders: [] });
    return jsonBody({ code: -1999, msg: `unmocked: ${u.slice(0, 100)}` }, { ok: false, status: 400 });
  };
}

function installCoinFuturesExecuteMocks() {
  global.fetch = async (url) => {
    const u = String(url);
    if (u.includes('/dapi/v1/exchangeInfo')) return jsonBody(mockExchangeInfoCoinM('BTCUSD_PERP'));
    if (u.includes('/dapi/v1/ticker/price')) return jsonBody({ symbol: 'BTCUSD_PERP', price: '50000' });
    if (u.includes('/dapi/v1/premiumIndex')) return jsonBody({ symbol: 'BTCUSD_PERP', markPrice: '50000' });
    if (u.includes('/dapi/v1/time')) return jsonBody({ serverTime: Date.now() });
    if (u.includes('/dapi/v1/ping')) return jsonBody({});
    if (u.includes('/dapi/v1/account')) return jsonBody(mockCoinAccount());
    if (u.includes('/dapi/v1/leverage')) return jsonBody({ leverage: 10, symbol: 'BTCUSD_PERP' });
    if (u.includes('/dapi/v1/marginType')) return jsonBody({ symbol: 'BTCUSD_PERP', marginType: 'ISOLATED' });
    if (u.includes('/dapi/v1/positionSide/dual')) return jsonBody({ dualSidePosition: true });
    if (u.includes('/dapi/v1/openOrders')) return jsonBody([]);
    if (u.includes('/dapi/v1/openAlgoOrders')) return jsonBody({ orders: [] });
    if (u.includes('/dapi/v1/order')) {
      return jsonBody({
        orderId: 88001,
        symbol: 'BTCUSD_PERP',
        status: 'FILLED',
        avgPrice: '50000',
        executedQty: '1',
        origQty: '1',
        cumQuote: '50000',
        price: '50000',
        type: 'MARKET',
        side: 'BUY'
      });
    }
    if (u.includes('/dapi/v1/algoOrder')) {
      return jsonBody({ algoId: 88002, symbol: 'BTCUSD_PERP', algoType: 'CONDITIONAL' });
    }
    return jsonBody({ code: -1999, msg: `unmocked: ${u.slice(0, 160)}` }, { ok: false, status: 400 });
  };
}

module.exports = {
  installUsdFuturesExecuteMocks,
  installCoinFuturesExecuteMocks
};

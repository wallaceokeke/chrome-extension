/**
 * Minimal fetch mock for Binance REST shapes used in tests.
 * Install before require('../js/binance-api.js') if you need a clean singleton.
 */

'use strict';

function jsonBody(data, { ok = true, status = 200 } = {}) {
  return {
    ok,
    status,
    json: async () => data,
    text: async () => JSON.stringify(data)
  };
}

/**
 * @param {Record<string, (url: string, init?: RequestInit) => Promise<ResponseLike>> | undefined} routes
 *   Keys are URL substrings (first match wins). Special key '*' fallback.
 */
function createMockFetch(routes = {}) {
  const fallback = routes['*'] || (() => jsonBody({ code: -1999, msg: `Unmocked URL in test` }, { ok: false, status: 400 }));

  return async function mockFetch(url, init) {
    const u = String(url);
    for (const [key, handler] of Object.entries(routes)) {
      if (key === '*') continue;
      if (u.includes(key)) {
        return handler(u, init);
      }
    }
    return fallback(u, init);
  };
}

/** Typical successful futures account */
function mockFuturesAccount() {
  return {
    totalWalletBalance: '10000',
    availableBalance: '10000',
    positions: []
  };
}

function mockCoinAccount() {
  return {
    totalWalletBalance: '1',
    availableBalance: '1',
    assets: []
  };
}

function mockSpotAccount() {
  return {
    balances: [{ asset: 'USDT', free: '10000', locked: '0' }]
  };
}

/** Minimal exchangeInfo one symbol — USD-M style */
function mockExchangeInfoUsdM(symbol = 'BTCUSDT') {
  return {
    symbols: [
      {
        symbol,
        status: 'TRADING',
        maxLeverage: 125,
        pricePrecision: 2,
        quantityPrecision: 3,
        filters: [
          { filterType: 'PRICE_FILTER', tickSize: '0.10', minPrice: '0.1', maxPrice: '1000000' },
          { filterType: 'LOT_SIZE', stepSize: '0.001', minQty: '0.001', maxQty: '10000' },
          { filterType: 'MIN_NOTIONAL', notional: '5' }
        ]
      }
    ]
  };
}

/** COIN-M perpetual symbol */
function mockExchangeInfoCoinM(symbol = 'BTCUSD_PERP') {
  return {
    symbols: [
      {
        symbol,
        contractStatus: 'TRADING',
        maxLeverage: 50,
        pricePrecision: 1,
        quantityPrecision: 0,
        filters: [
          { filterType: 'PRICE_FILTER', tickSize: '0.1', minPrice: '0.1', maxPrice: '1000000' },
          { filterType: 'LOT_SIZE', stepSize: '1', minQty: '1', maxQty: '1000000' },
          { filterType: 'MIN_NOTIONAL', notional: '5' }
        ]
      }
    ]
  };
}

module.exports = {
  jsonBody,
  createMockFetch,
  mockFuturesAccount,
  mockCoinAccount,
  mockSpotAccount,
  mockExchangeInfoUsdM,
  mockExchangeInfoCoinM
};

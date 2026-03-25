/**
 * Minimal Binance API stub for js/validation.js validateTradeConfig(symbol → exchange rules).
 */
'use strict';

function createMockBinanceValidation(overrides = {}) {
  const {
    minNotional = 5,
    maxLeverage = 125,
    symbolValid = true,
    failSymbol = null
  } = overrides;

  return {
    validateSymbol: async (sym) => {
      if (!symbolValid || (failSymbol != null && sym === failSymbol)) {
        return { valid: false, error: 'Symbol not found' };
      }
      return {
        valid: true,
        info: { symbol: sym, status: 'TRADING' },
        filters: {
          minNotional,
          price: { tickSize: 0.1, min: 0.1, max: 1e9 },
          lot: { stepSize: 0.001, min: 0.001, max: 1e9 }
        },
        maxLeverage,
        pricePrecision: 2,
        quantityPrecision: 3
      };
    }
  };
}

module.exports = { createMockBinanceValidation };

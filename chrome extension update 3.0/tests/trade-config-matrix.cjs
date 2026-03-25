/**
 * Export-shaped trade configs: validateTradeConfig + mocked executeTrade matrix.
 * Fixture mirrors real UI exports (see tests/fixtures/trade-config-export-v1.json).
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert');

const ValidationModule = require('../js/validation.js');
const { createMockBinanceValidation } = require('./helpers/mock-binance-validation.cjs');
const { installUsdFuturesExecuteMocks, installCoinFuturesExecuteMocks } = require('./helpers/fixture-fetch-mocks.cjs');

const FIXTURE_PATH = path.join(__dirname, 'fixtures', 'trade-config-export-v1.json');

function loadExportFixture() {
  const raw = fs.readFileSync(FIXTURE_PATH, 'utf8');
  return JSON.parse(raw);
}

function cloneConfig(exportRoot) {
  return JSON.parse(JSON.stringify(exportRoot.config));
}

/** Maps saved JSON to binance-api executeTrade params */
function configToExecuteTradeParams(cfg, action = 'LONG') {
  return {
    action,
    symbol: cfg.symbol,
    notional: cfg.notional,
    leverage: cfg.leverage,
    marginType: cfg.marginMode,
    hedgeMode: cfg.hedgeMode,
    orderType: cfg.orderType,
    limitPrice: cfg.limitPrice,
    timeInForce: cfg.timeInForce || 'GTC',
    stopLoss: cfg.stopLoss,
    trailingStop: cfg.trailingStop,
    takeProfit: cfg.takeProfit,
    slippage: cfg.slippage
  };
}

describe('trade config export fixture', () => {
  it('loads v1 fixture with expected shape', () => {
    const exp = loadExportFixture();
    assert.strictEqual(exp.version, '1.0');
    assert.ok(exp.config);
    assert.strictEqual(exp.config.marketType, 'USD_FUTURES');
    assert.strictEqual(exp.config.symbol, 'BTCUSDT');
    assert.strictEqual(exp.config.stopLoss.initialStopLoss.value, 5);
  });
});

describe('validateTradeConfig — export baseline and failure matrix', () => {
  const mockApi = createMockBinanceValidation();

  it('baseline export validates (25 USDT, 5% SL, 10x)', async () => {
    const cfg = cloneConfig(loadExportFixture());
    const r = await ValidationModule.validateTradeConfig(cfg, mockApi);
    assert.strictEqual(r.valid, true, JSON.stringify(r.errors));
    assert.strictEqual(r.errors.length, 0);
    assert.ok(r.calculations.effectiveFee != null);
  });

  const failCases = [
    {
      name: 'notional below exchange minimum',
      patch: (c) => {
        c.notional = 2;
      },
      expectField: 'notional'
    },
    {
      name: 'leverage above maxLeverage',
      patch: (c) => {
        c.leverage = 200;
      },
      expectField: 'leverage'
    },
    {
      name: 'slippage out of range',
      patch: (c) => {
        c.slippage = 6;
      },
      expectField: 'slippage'
    },
    {
      name: 'unknown symbol',
      patch: (c) => {
        c.symbol = 'INVALID';
      },
      expectField: 'symbol',
      useMock: () => createMockBinanceValidation({ failSymbol: 'INVALID' })
    },
    {
      name: 'market stop trigger below 0.5% when levels enabled',
      patch: (c) => {
        c.stopLoss.levelsEnabled = true;
        c.stopLoss.levels = [
          {
            trigger: { type: 'percentage', value: 0.3 },
            newStop: { type: 'percentage', value: 0.1 }
          }
        ];
      },
      expectField: 'stopLossLevel1'
    },
    {
      name: 'market stop trigger vs newStop gap under 0.5%',
      patch: (c) => {
        c.stopLoss.levelsEnabled = true;
        c.stopLoss.levels = [
          {
            trigger: { type: 'percentage', value: 2 },
            newStop: { type: 'percentage', value: 1.8 }
          }
        ];
      },
      expectField: 'stopLossLevel1'
    },
    {
      name: 'initial SL effective move too small at max leverage',
      patch: (c) => {
        c.leverage = 125;
        c.stopLoss.initialStopLoss = { type: 'percentage', value: 0.5 };
      },
      expectField: 'initialStopLoss'
    },
    {
      name: 'trailing callback not on 0.1% grid',
      patch: (c) => {
        c.trailingStop.enabled = true;
        c.trailingStop.levels = [
          {
            activation: { type: 'percentage', value: 1 },
            callback: { type: 'percentage', value: 0.15 }
          }
        ];
      },
      expectField: 'trailingStopLevel1'
    },
    {
      name: 'trailing vs market stop buffer under 0.5% (both enabled)',
      patch: (c) => {
        c.stopLoss.levelsEnabled = true;
        c.stopLoss.levels = [
          {
            trigger: { type: 'percentage', value: 2 },
            newStop: { type: 'percentage', value: 1 }
          }
        ];
        c.trailingStop.enabled = true;
        c.trailingStop.levels = [
          {
            activation: { type: 'percentage', value: 2.2 },
            callback: { type: 'percentage', value: 0.3 }
          }
        ];
      },
      expectField: 'trailingStop1_vs_marketStop1'
    },
    {
      name: 'take profit more than 3 levels',
      patch: (c) => {
        c.takeProfit.enabled = true;
        c.takeProfit.levels = [
          { target: { type: 'percentage', value: 1 }, closePct: 25 },
          { target: { type: 'percentage', value: 2 }, closePct: 25 },
          { target: { type: 'percentage', value: 3 }, closePct: 25 },
          { target: { type: 'percentage', value: 4 }, closePct: 25 }
        ];
      },
      expectField: 'takeProfitLevelall'
    }
  ];

  for (const tc of failCases) {
    it(`fails: ${tc.name}`, async () => {
      const cfg = cloneConfig(loadExportFixture());
      tc.patch(cfg);
      const api = tc.useMock ? tc.useMock() : mockApi;
      const r = await ValidationModule.validateTradeConfig(cfg, api);
      assert.strictEqual(r.valid, false);
      const fields = r.errors.map((e) => e.field);
      assert.ok(
        fields.some((f) => String(f).includes(tc.expectField)),
        `expected an error field containing "${tc.expectField}", got: ${JSON.stringify(r.errors)}`
      );
    });
  }
});

describe('executeTrade — params built from export config (mocked HTTP)', () => {
  beforeEach(() => {
    delete require.cache[require.resolve('../js/binance-api.js')];
  });

  it('USD_FUTURES LONG + fixture (initial SL + algo)', async () => {
    installUsdFuturesExecuteMocks();
    const api = require('../js/binance-api.js');
    api.configure({
      apiKey: 'k',
      secretKey: 'secretsecretsecret',
      isTestnet: true,
      marketType: 'USD_FUTURES'
    });
    const cfg = cloneConfig(loadExportFixture());
    const params = configToExecuteTradeParams(cfg, 'LONG');
    const result = await api.executeTrade(params);
    assert.ok(result.entry);
    assert.strictEqual(result.errors.length, 0);
    assert.ok(result.stopLossOrders.length >= 1);
  });

  it('USD_FUTURES SHORT + fixture (entry only — SL off)', async () => {
    installUsdFuturesExecuteMocks({ shortEntry: true });
    const api = require('../js/binance-api.js');
    api.configure({
      apiKey: 'k',
      secretKey: 'secretsecretsecret',
      isTestnet: true,
      marketType: 'USD_FUTURES'
    });
    const cfg = cloneConfig(loadExportFixture());
    cfg.stopLoss.enabled = false;
    cfg.stopLoss.initialStopLossEnabled = false;
    const params = configToExecuteTradeParams(cfg, 'SHORT');
    const result = await api.executeTrade(params);
    assert.ok(result.entry);
    assert.strictEqual(result.errors.length, 0);
    assert.strictEqual(result.calculations.isLong, false);
  });

  it('COIN_FUTURES LONG + adapted fixture (BTCUSD_PERP, notional for 1 contract)', async () => {
    installCoinFuturesExecuteMocks();
    const api = require('../js/binance-api.js');
    api.configure({
      apiKey: 'k',
      secretKey: 'secretsecretsecret',
      isTestnet: true,
      marketType: 'COIN_FUTURES'
    });
    const cfg = cloneConfig(loadExportFixture());
    cfg.symbol = 'BTCUSD_PERP';
    cfg.notional = 50000;
    const params = configToExecuteTradeParams(cfg, 'LONG');
    const result = await api.executeTrade(params);
    assert.ok(result.entry);
    assert.strictEqual(result.errors.length, 0);
    assert.ok(result.stopLossOrders.length >= 1);
  });
});

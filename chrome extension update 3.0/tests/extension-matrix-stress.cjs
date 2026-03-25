/**
 * Lightweight "stress matrix": many logical combinations, no browser.
 * Catches mistakes like Spot accidentally pointing at fapi.
 *
 * Run: npm run test:extension:matrix
 */

'use strict';

const api = require('../js/binance-api.js');

const MARKETS = ['USD_FUTURES', 'COIN_FUTURES', 'SPOT'];
const NETS = [true, false];

function assertInvariant(marketType, isTestnet, baseUrl, wsUrl) {
  const f = String(baseUrl);
  const w = String(wsUrl);

  if (marketType === 'SPOT') {
    if (f.includes('fapi.binance') || f.includes('testnet.binancefuture.com')) {
      throw new Error(`Spot must not use futures REST host: ${f}`);
    }
  }

  if (marketType === 'COIN_FUTURES' && !isTestnet) {
    if (!f.includes('dapi.binance.com')) {
      throw new Error(`COIN-M live must use dapi REST: got ${f}`);
    }
  }

  if (marketType === 'USD_FUTURES' && !isTestnet) {
    if (!f.includes('fapi.binance.com')) {
      throw new Error(`USD-M live must use fapi REST: got ${f}`);
    }
  }

  if (!w.startsWith('wss://')) {
    throw new Error(`WS must be wss: ${w}`);
  }
}

let failures = 0;
let passed = 0;

for (const marketType of MARKETS) {
  for (const isTestnet of NETS) {
    api.configure({
      apiKey: 'x',
      secretKey: 'y',
      isTestnet,
      marketType
    });
    try {
      assertInvariant(marketType, isTestnet, api.getBaseUrl(), api.getWsUrl());
      passed++;
      console.log(`OK  ${marketType} testnet=${isTestnet} → ${api.getBaseUrl()}`);
    } catch (e) {
      failures++;
      console.error(`FAIL ${marketType} testnet=${isTestnet}: ${e.message}`);
    }
  }
}

console.log(`\nMatrix: ${passed} passed, ${failures} failed`);
process.exit(failures > 0 ? 1 : 0);

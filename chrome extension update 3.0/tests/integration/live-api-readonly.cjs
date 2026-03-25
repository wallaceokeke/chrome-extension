/**
 * Optional LIVE / TESTNET Binance API smoke test (no browser).
 * Uses the same js/binance-api.js as the extension — hits real Binance network.
 *
 * READ-ONLY by default: only testConnection() (+ optional getPrice).
 * Does NOT place orders unless you set EXTENSION_LIVE_ALLOW_TRADE=1 (not implemented here — stay read-only).
 *
 * Usage (PowerShell):
 *   $env:EXTENSION_LIVE_API_TEST="1"
 *   $env:BINANCE_API_KEY="your_key"
 *   $env:BINANCE_API_SECRET="your_secret"
 *   $env:EXTENSION_MARKET_TYPE="USD_FUTURES"   # or SPOT, COIN_FUTURES
 *   $env:EXTENSION_USE_TESTNET="true"            # recommended: true
 *   node tests/integration/live-api-readonly.cjs
 *
 * Exit 0 on success, 1 on failure or missing env.
 */
'use strict';

function requireEnv(name) {
  const v = process.env[name];
  if (!v || !String(v).trim()) {
    console.error(`Missing env: ${name}`);
    process.exit(1);
  }
  return String(v).trim();
}

async function main() {
  if (process.env.EXTENSION_LIVE_API_TEST !== '1') {
    console.log('Skipped: set EXTENSION_LIVE_API_TEST=1 to run live API test.');
    console.log('See tests/integration/live-api-readonly.cjs header for env vars.');
    process.exit(0);
  }

  const apiKey = requireEnv('BINANCE_API_KEY');
  const secretKey = requireEnv('BINANCE_API_SECRET');
  const marketType = process.env.EXTENSION_MARKET_TYPE || 'USD_FUTURES';
  const isTestnet = process.env.EXTENSION_USE_TESTNET !== 'false';

  delete require.cache[require.resolve('../../js/binance-api.js')];
  const api = require('../../js/binance-api.js');

  api.configure({
    apiKey,
    secretKey,
    isTestnet,
    marketType
  });

  console.log('Live API test:', { marketType, isTestnet, baseUrl: api.getBaseUrl() });

  const conn = await api.testConnection();
  assertOk(conn.success === true, `testConnection failed: ${JSON.stringify(conn)}`);
  console.log('OK: testConnection', conn.success ? 'success' : conn);

  let sym = 'BTCUSDT';
  if (marketType === 'COIN_FUTURES') {
    sym = 'BTCUSD_PERP';
  }
  const price = await api.getPrice(sym);
  assertOk(price && Number.isFinite(price.price), `getPrice(${sym}) invalid: ${JSON.stringify(price)}`);
  console.log('OK: getPrice', sym, price.price);

  console.log('Live API read-only smoke: PASSED');
}

function assertOk(cond, msg) {
  if (!cond) {
    console.error('ASSERT:', msg);
    process.exit(1);
  }
}

main().catch((e) => {
  console.error('Live API test error:', e);
  process.exit(1);
});

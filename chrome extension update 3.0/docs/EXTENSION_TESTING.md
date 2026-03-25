# Extension testing: full breakdown and stress capabilities

This document describes **every automated test** in the Proffy Binance Chrome extension (`js/`, `popup.html`, `websocket.js`), **how to run them**, **what is and is not covered**, and **how to extend stress coverage** so real trades are less likely to fail due to routing mistakes, bad math, or fragile mocks.

---

## Quick commands

| Command | What it runs |
|--------|----------------|
| `npm run test:extension` | Routing smoke: `tests/extension-api-routing.cjs` only |
| `npm run test:extension:matrix` | Host matrix: Spot / USD‑M / COIN‑M × testnet / live (`tests/extension-matrix-stress.cjs`) |
| `npm run test:extension:stress` | Extended invariants + COIN‑M `executeTrade` stress (`tests/trade-stress-suite.cjs` only) |
| `npm run test:extension:config` | **Export-shaped configs:** `validateTradeConfig` + mocked `executeTrade` (`tests/trade-config-matrix.cjs`) |
| `npm run test:extension:strategies` | **12+ strategy JSON files** in `tests/fixtures/strategies/` — all must pass `validateTradeConfig` |
| `npm run test:extension:all` | Full Node suite + matrix (see script in `package.json`) |
| `npm run test:e2e` | Playwright: real Chrome + unpacked extension, DOM checks (`tests/e2e/extension-playwright.cjs`) |
| `npm run test:e2e:smoke` | Minimal Playwright load (`tests/e2e/extension-smoke.cjs`) |
| `npm run test:live:api` | Optional real API read-only (needs env + `EXTENSION_LIVE_API_TEST=1`) |

**Windows / Node test runner:** use `npm run …` (or `;` between commands in PowerShell). The full suite uses `node --test --test-concurrency=1` because parallel test files on some Windows setups can trigger an IPC deserialization error in Node’s test runner.

---

## Architecture: what protects “trades not failing”

Real order failures on Binance usually come from:

1. **Wrong product REST host** (e.g. Spot calls hitting `fapi`, or COIN‑M hitting `fapi` instead of `dapi`).
2. **Wrong symbol family** (USD‑M `BTCUSDT` vs COIN‑M `BTCUSD_PERP`) — substring checks like `includes('BTCUSD')` match **both** and are a common bug in mocks and conditionals.
3. **Filter / notional / step size** (`-1013` filter failure): quantity or price not aligned to `LOT_SIZE` / `PRICE_FILTER`.
4. **Time / signature** (`-1021`, `-1022`): clock drift or signing issues — the API retries once after re-sync on some codes.
5. **Validation**: callback rate increments, leverage bounds, min notional — covered in `js/validation.js` tests.

Automated tests **do not** replace mainnet paper trading or small live size validation. They **do** lock in routing, math, and mocked trade flows so regressions show up in CI before users hit Binance.

---

## Test inventory (file-by-file)

### `tests/extension-api-routing.cjs`

- **Purpose:** Assert `getBaseUrl()` and `getWsUrl()` for `USD_FUTURES`, `COIN_FUTURES`, `SPOT` × testnet / live.
- **Stress value:** Prevents catastrophic mis-wiring of REST vs WebSocket hosts.

### `tests/extension-matrix-stress.cjs`

- **Purpose:** Same invariants as routing tests, but iterated as a **matrix** (6 combinations) with console output. Fails the process if any invariant breaks.
- **Stress value:** Quick “sanity” script without the `node:test` harness.

### `tests/binance-api.contract.cjs`

- **Purpose:** Contract test: every `BinanceAPI` export is a function (except `BinanceError`), `BinanceError` is constructible, export count ≥ 40 (bump when API surface grows).
- **Stress value:** Catches accidental removal or non-function exports after refactors.

### `tests/binance-api-math.cjs`

- **Purpose:** Table-style tests for `calculateEffectiveFee`, `calculateLeverageAdjustedStopLoss`, `calculateStopPrice`, `calculateTakeProfitPrice` (LONG/SHORT).
- **Stress value:** Stops SL/TP price math regressions that would place stops on the wrong side of the market.

### `tests/binance-api-mocked-flows.cjs`

- **Purpose:** Mock `global.fetch` — exercises async paths without API keys:

  - Binance error propagation (`-1013` on `getOpenOrders`).
  - `testConnection` (USD‑M and Spot).
  - `validateSymbol` + `getPrice` (USD‑M).
  - `setLeverage` on Spot (no network).
  - `placeMarketOrder` USD‑M — **mock must distinguish `BTCUSDT` from `BTCUSD_PERP`** (use `includes('BTCUSD_PERP')`, not bare `BTCUSD`).
  - `getPositions` for COIN‑M → must hit `/dapi/v1/positionRisk`.

### `tests/execute-trade-scenarios.cjs`

- **Purpose:** Mocked **`executeTrade`** matrix:

  - USD‑M MARKET LONG, protections off (entry only).
  - USD‑M MARKET LONG + initial stop (futures algo).
  - USD‑M MARKET **SHORT** (entry only, sell side — `calculations.isLong === false`).
  - Spot MARKET + simple SL (spot order API).

### `tests/validation-contract.cjs`

- **Purpose:** `js/validation.js` export shape; sample rules (`validateCallbackRate` step, `validateLeverage`).

### `tests/trade-config-matrix.cjs` + `tests/fixtures/trade-config-export-v1.json`

- **Purpose:** Realistic **saved UI / export JSON** (same shape as `trade-config-*.json`): loads the fixture, runs **`validateTradeConfig`** with a stub `binanceApi.validateSymbol`, and asserts **many failure modes** users hit before trading:

  - Notional &lt; minimum, leverage above max, slippage out of range, unknown symbol.
  - Market stop levels: trigger &lt; 0.5% ROI, trigger/newStop gap &lt; 0.5%.
  - Initial SL effective move too small at **125×** (leverage-adjusted bounds).
  - Trailing callback not on **0.1%** grid; **trailing vs market stop** separation &lt; 0.5%.
  - Take profit: **more than 3 levels**.

- **Mocked `executeTrade`** from the same object: maps `marginMode` → `marginType`, runs USD‑M LONG (full fixture + algo SL), USD‑M SHORT (SL disabled), COIN‑M (`BTCUSD_PERP` + notional sized for contract step).

- **Helpers:** `tests/helpers/mock-binance-validation.cjs`, `tests/helpers/fixture-fetch-mocks.cjs` (shared with stress tests).

### `tests/trade-stress-suite.cjs`

- **Purpose:** **Central place to add more stress** — COIN‑M `executeTrade` (MARKET + initial SL, asserts `/dapi/v1/order` and `/dapi/v1/algoOrder`), symbol substring documentation test, **`getOpenOrders` URL routing** (`/fapi` vs `/dapi` vs `/api/v3`). USD‑M SHORT lives in `execute-trade-scenarios.cjs` to avoid Node’s test runner IPC quirks on Windows when too many heavy `executeTrade` cases stack in one file.

### `tests/helpers/mock-fetch.cjs`

- **Purpose:** Shared `jsonBody`, `createMockFetch`, and minimal account / `exchangeInfo` payloads for USD‑M and COIN‑M.

### `tests/e2e/extension-smoke.cjs`

- **Purpose:** Minimal browser check: load unpacked extension, open `popup.html`.

### `tests/e2e/extension-playwright.cjs`

- **Purpose:** **Full browser E2E** (default `npm run test:e2e`): asserts title, auth vs app visibility, `#tradeTab`, `#marketType`, `#symbol`.
- **Requires:** `playwright` + Chromium (`npx playwright install chromium`). Set `SKIP_E2E=1` to skip.

### `tests/integration/live-api-readonly.cjs`

- **Purpose:** Optional **real Binance** read-only smoke (`testConnection` + `getPrice`). Requires `EXTENSION_LIVE_API_TEST=1` and keys — see `docs/BROWSER_AND_LIVE_TESTING.md`.

---

**Manual + browser + live API overview:** `docs/BROWSER_AND_LIVE_TESTING.md`

### `tests/fixtures/strategies/*.json`

- **Purpose:** Ready-made **export-shaped** presets (USD‑M, Spot, COIN‑M, LIMIT, TP ladders, trailing, break-even/fee, min notional). Each file includes `strategyId` + `description` for clients.
- **Guarantee:** `npm run test:extension:strategies` runs `validateTradeConfig` on every JSON so rules in `js/validation.js` stay satisfied.

---

## Coverage gaps (intentional / next steps)

| Area | Status | Suggestion |
|------|--------|------------|
| Live Binance / real keys | Not in repo | Use testnet keys + small size for manual QA |
| WebSocket fill events | Limited unit coverage | Add mocked `websocket.js` tests if logic grows |
| `popup.js` UI | E2E smoke only | Extend Playwright flows for critical toggles |
| LIMIT / OTOCO / OTO Spot paths | Partial in `executeTrade` | Add scenarios mirroring production configs |
| All Binance error codes | Sample only (`-1013`) | Table-drive `BinanceError` codes used in retries |
| Load / performance | Not covered | Out of scope unless you add benchmarks |

---

## How to stress-test more (practical checklist)

1. **Add a row to `tests/trade-stress-suite.cjs`**  
   Copy an existing `describe` block, install mocks, `delete require.cache` for `binance-api.js`, `configure`, then call the API under test.

2. **Never use ambiguous symbol substring checks**  
   Prefer `symbol === 'BTCUSD_PERP'` or `u.includes('BTCUSD_PERP')` over `u.includes('BTCUSD')` when USD‑M symbols are also in play.

3. **Assert the HTTP path, not only the response body**  
   Wrap `fetch` and push `String(url)` into an array; `assert.ok(urls.some(u => u.includes('/dapi/v1/positionRisk')))`.

4. **Re-run full suite**  
   `npm run test:extension:all` after any change to `js/binance-api.js` or `js/validation.js`.

5. **New export presets**  
   Copy a user `trade-config-*.json` into `tests/fixtures/` (or extend `trade-config-export-v1.json`) and add a row in `tests/trade-config-matrix.cjs` so validation + execute paths stay aligned with the UI.

6. **E2E**  
   After UI changes to trade controls, run `npm run test:e2e` locally (optional in CI with Chrome + Playwright).

---

## Related source files

| File | Role |
|------|------|
| `js/binance-api.js` | REST, signing, `executeTrade`, product-specific endpoints |
| `js/validation.js` | User input and risk validation |
| `js/websocket.js` | User data stream, listen keys |
| `js/popup.js` | UI → `gatherTradeConfig`, `executeTrade` |
| `js/position-monitor.js` | Position / PnL monitoring |

---

## Revision

Update this document when you add new test files or change `npm` script names in `package.json`.

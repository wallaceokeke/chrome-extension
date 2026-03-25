# Browser testing and “live” checks (clear split)

This document separates **three different things** people often mix up:

| Layer | What it is | Real money? | Typical command |
|-------|------------|-------------|-------------------|
| **A. Node unit tests** | `js/binance-api.js` + mocks, no Chrome | No | `npm run test:extension:all` |
| **B. Browser E2E (Playwright)** | Real Chrome loads the **unpacked extension**; checks `popup.html` DOM | No | `npm run test:e2e` |
| **C. Live API smoke (optional)** | Node calls **real Binance** (testnet or mainnet) using your API keys — **read-only** | No orders in script* | See §3 |

\*The provided script only runs `testConnection` and `getPrice`. It does **not** submit trades. Trading only happens if **you** click Execute in the UI.

---

## 1. What to test “fully” — two sides (Testnet vs Live mainnet)

Use **the same checklist** for both; only the environment (keys + toggles) changes.

### 1.1 Always first: **Testnet / Paper trading**

- In the popup, use **Paper Trading** (testnet) and **testnet API keys**.
- Goal: prove routing (USD‑M / COIN‑M / Spot), SL/TP behaviour, and UI without mainnet risk.

### 1.2 After testnet passes: **Live mainnet** (small size)

- Switch to **live** keys and **live** endpoints only when testnet is stable.
- Use **minimum notional** and symbols you understand.

### 1.3 Manual checklist (both environments)

**Auth & shell**

- [ ] Extension loads (`chrome://extensions` → Load unpacked → `chrome extension update 3.0` folder).
- [ ] Popup opens; title **Profie**; either login screen **or** main app (if already logged in).
- [ ] Tabs: **Trade**, **Accounts**, **Setup** switch without errors.
- [ ] **Expand** / minimize; theme toggle; toasts dismiss (×) if shown.

**Market type (critical for API routing)**

- [ ] **USD_FUTURES** — symbol like `BTCUSDT`; connect / test connection succeeds.
- [ ] **COIN_FUTURES** — symbol like `BTCUSD_PERP`; confirm you are not accidentally on USD‑M routes (positions/orders use **dapi** in code).
- [ ] **SPOT** — leverage/hedge futures controls greyed; exit/sell-to-USDT flows as designed; no futures-only actions enabled.

**Trade flow (testnet first)**

- [ ] **Test connection** (or your connect flow) succeeds.
- [ ] Symbol validates; price loads.
- [ ] Small **MARKET** test (testnet): entry fills or fails with a clear Binance error (not a wrong-host error).
- [ ] If using **SL/TP**: confirm the right order types for that product (futures algo vs spot orders).

**WebSocket / monitor**

- [ ] User stream / position path matches selected product (no stuck “generic futures” behaviour).

Automated tests in the repo **do not** click “Execute” on mainnet for you — that stays a **manual** decision.

---

## 2. Automated testing — where to run

**Working directory** (must contain `manifest.json` and `package.json`):

`chrome extension update 3.0`

### 2.1 Node (no browser) — logic & mocks

```powershell
cd "path\to\chrome extension update 3.0"
npm install
npm run test:extension:all
```

See also: `docs/EXTENSION_TESTING.md`.

### 2.2 Browser E2E — real Chrome + unpacked extension

Install Playwright browser once:

```powershell
cd "path\to\chrome extension update 3.0"
npm install
npx playwright install chromium
```

Run:

```powershell
npm run test:e2e
```

Optional:

- `SKIP_E2E=1` — skip (e.g. CI without Chrome).
- `HEADLESS_E2E=1` — headless Chrome (may behave differently; default is headed on local dev).

What it checks: extension loads, `popup.html` opens, **Profie** title, auth or app visible, `#tradeTab`, `#marketType`, `#symbol` present.

### 2.3 Optional: real Binance API (Node, no browser)

**Read-only** smoke: connection + price. **Does not** place orders.

```powershell
$env:EXTENSION_LIVE_API_TEST="1"
$env:BINANCE_API_KEY="your_key"
$env:BINANCE_API_SECRET="your_secret"
$env:EXTENSION_MARKET_TYPE="USD_FUTURES"
$env:EXTENSION_USE_TESTNET="true"
node tests/integration/live-api-readonly.cjs
```

Use **`EXTENSION_USE_TESTNET="true"`** until you explicitly choose mainnet (`false`) and understand the risk.

---

## 3. Mapping “updates” to what you verify

| Update theme | Automated | Manual / browser |
|--------------|-----------|-------------------|
| Correct **REST host** per product (fapi / dapi / spot) | `test:extension:matrix`, routing tests | Switch market type; test connection |
| **COIN‑M** vs **USD‑M** symbol families | Mocked `executeTrade`, stress tests | `BTCUSD_PERP` on COIN‑M testnet |
| **Spot** UI / leverage | Config + validation tests | Greyed controls, spot-only exits |
| **Export JSON** configs | `npm run test:extension:config` | Import/export your JSON; small test trade |
| **Popup UI** (expand, toasts) | Playwright DOM checks | Click through UI |

---

## 4. Safety rules

1. Run **`npm run test:extension:all`** before releases (no keys).
2. Run **`npm run test:e2e`** on a machine with Chrome (no keys).
3. Use **testnet keys** for manual trading tests until behaviour is proven.
4. Treat **mainnet** as production: small size, and never commit API keys to git.

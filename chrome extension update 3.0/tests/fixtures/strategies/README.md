# Trade strategy exports (UI-shaped JSON)

Each file matches the **export format** (`version`, `extensionName`, `config`) used by the extension.  
They are built to pass **`validateTradeConfig`** with the shared mock API (see `tests/strategy-fixtures-validate.cjs`).

| File | Intent |
|------|--------|
| `01-usd-m-baseline-conservative.json` | Default USD‑M: isolated, hedge, 5% SL, 10× |
| `02-usd-m-scalping-tight.json` | Higher leverage, tighter % SL, small notional |
| `03-usd-m-swing-market-stops.json` | Lower leverage, wider SL + **market stop levels** (rules-safe gaps) |
| `04-usd-m-trailing-with-stops.json` | Initial SL + **trailing** + market stops (0.5%+ separation) |
| `05-usd-m-triple-take-profit.json` | Three TP levels, closes sum to 100% |
| `06-usd-m-breakeven-fee-protection.json` | Break-even + fee protection triggers (ROI mins for leverage) |
| `07-spot-spot-only.json` | **Spot**: leverage 1, hedge off, protective SL |
| `08-spot-dual-take-profit.json` | Spot + two TP levels |
| `09-coin-m-btc-perp.json` | **COIN‑M** `BTCUSD_PERP`, higher notional for contract step |
| `10-usd-m-limit-entry.json` | **LIMIT** order template + GTC |
| `11-usd-m-min-notional.json` | Edge **5 USDT** notional (min) |
| `12-usd-m-high-leverage-defensive.json` | 50× with SL sized so effective move stays in bounds |

Add new files here and run `npm run test:extension:strategies`.

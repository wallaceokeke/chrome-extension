<<<<<<< HEAD
# Proffy Backend - Vercel Deployment

Backend server for the Proffy Chrome Extension handling Stripe payments and Firebase data.

## Quick Deploy to Vercel

### 1. Prerequisites
- [Vercel account](https://vercel.com)
- [Stripe account](https://stripe.com)
- [Firebase project](https://console.firebase.google.com)

### 2. Setup Firebase

1. Go to [Firebase Console](https://console.firebase.google.com)
2. Create a new project or select existing
3. Enable **Firestore Database** (Native mode)
4. Go to **Project Settings > Service Accounts**
5. Click **Generate new private key**
6. Save the JSON file - you'll need these values:
   - `project_id` → `FIREBASE_PROJECT_ID`
   - `client_email` → `FIREBASE_CLIENT_EMAIL`
   - `private_key` → `FIREBASE_PRIVATE_KEY`

### 3. Setup Stripe

1. Go to [Stripe Dashboard](https://dashboard.stripe.com)
2. Get your **Secret Key** from Developers > API Keys
3. Create Products:
   - **Pro Plan**: $29/month subscription
   - **Premium Plan**: $79/month subscription
4. Copy the Price IDs (starts with `price_`)

### 4. Deploy to Vercel

#### Option A: One-Click Deploy
[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https://github.com/YOUR_REPO)

#### Option B: CLI Deploy
```bash
# Install Vercel CLI
npm i -g vercel

# Navigate to backend folder
cd backend

# Login and deploy
vercel login
vercel
```

### 5. Configure Environment Variables

In Vercel Dashboard → Your Project → Settings → Environment Variables, add:

| Variable | Value |
|----------|-------|
| `STRIPE_SECRET_KEY` | `sk_test_...` or `sk_live_...` |
| `STRIPE_WEBHOOK_SECRET` | `whsec_...` |
| `STRIPE_PRO_PRICE_ID` | `price_...` |
| `STRIPE_PREMIUM_PRICE_ID` | `price_...` |
| `FIREBASE_PROJECT_ID` | Your Firebase project ID |
| `FIREBASE_CLIENT_EMAIL` | Firebase service account email |
| `FIREBASE_PRIVATE_KEY` | Firebase private key (include `-----BEGIN...`) |
| `SUCCESS_URL` | `https://your-app.vercel.app/api/payment-success` |
| `CANCEL_URL` | `chrome-extension://your-extension-id/popup.html` |

### 6. Setup Stripe Webhook

1. Go to Stripe Dashboard → Developers → Webhooks
2. Add endpoint: `https://your-app.vercel.app/api/webhooks/stripe`
3. Select events to listen:
   - `checkout.session.completed`
   - `customer.subscription.created`
   - `customer.subscription.updated`
   - `customer.subscription.deleted`
   - `customer.subscription.paused`
   - `customer.subscription.resumed`
   - `invoice.payment_succeeded`
   - `invoice.payment_failed`
   - `customer.subscription.trial_will_end`
4. Copy the **Signing secret** → `STRIPE_WEBHOOK_SECRET`

### 7. Update Chrome Extension

In your extension's `js/payment.js`, update:

```javascript
const config = {
  demoMode: false,  // Set to false for production
  serverUrl: 'https://your-app.vercel.app/api',
  // ...
};
```

## API Endpoints

| Endpoint | Method | Description |
|----------|--------|-------------|
| `/api` | GET | Health check |
| `/api/create-checkout-session` | POST | Create Stripe checkout |
| `/api/create-portal-session` | POST | Create customer portal |
| `/api/verify-subscription` | POST | Verify subscription status |
| `/api/payment-success` | GET | Handle successful payment |
| `/api/cancel-subscription` | POST | Cancel subscription |
| `/api/webhooks/stripe` | POST | Stripe webhook handler |

## Testing

### Test with Stripe CLI

```bash
# Install Stripe CLI
# https://stripe.com/docs/stripe-cli

# Login
stripe login

# Forward webhooks to local
stripe listen --forward-to localhost:3000/api/webhooks/stripe

# Trigger test events
stripe trigger checkout.session.completed
stripe trigger invoice.payment_failed
```

### Test Cards
- Success: `4242 4242 4242 4242`
- Decline: `4000 0000 0000 0002`
- Requires Auth: `4000 0025 0000 3155`

## Firestore Structure

```
users/
  {userId}/
    email: string
    createdAt: timestamp
    subscription:
      status: 'none' | 'trialing' | 'active' | 'past_due' | 'cancelled' | 'paused'
      plan: 'pro' | 'premium' | null
      stripeCustomerId: string
      stripeSubscriptionId: string
      currentPeriodEnd: timestamp
      cancelAtPeriodEnd: boolean
    settings:
      maxLiveAccounts: number
      demoMode: boolean

subscription_logs/
  {logId}/
    userId: string
    event: string
    data: object
    timestamp: timestamp
```

## Troubleshooting

### "User not found" error
- Check if Firebase credentials are correct
- Verify the userId is being passed correctly

### Webhook signature failed
- Make sure `STRIPE_WEBHOOK_SECRET` is the signing secret from Stripe Dashboard
- For local testing, use the CLI's webhook secret

### CORS errors
- The `vercel.json` and `lib/cors.js` handle CORS
- Make sure your extension ID is correct in headers if restricting

## Support

For issues, check:
1. Vercel Function Logs (Vercel Dashboard → Your Project → Deployments → Functions)
2. Stripe Dashboard → Developers → Logs
3. Firebase Console → Firestore → Data
=======
# Binance Trade Executor Pro - Chrome Extension

A professional Chrome extension for **fast, secure trade execution** on Binance with advanced stop-loss, trailing stop, and take-profit features.

---

## 📋 Table of Contents

1. [Features Overview](#features-overview)
2. [Installation](#installation)
3. [Getting Your API Keys](#getting-your-api-keys)
4. [Using the Extension](#using-the-extension)
5. [Trade Parameters Explained](#trade-parameters-explained)
6. [Sample Trade Configurations](#sample-trade-configurations)
7. [Security Features](#security-features)
8. [Subscription Plans](#subscription-plans)
9. [Troubleshooting](#troubleshooting)
10. [Technical Specifications](#technical-specifications)

---

## 🚀 Features Overview

### Free Version (Paper Trading)
- Connect to **Binance Testnet** for risk-free practice
- Access all trading features with virtual funds
- Perfect for learning and testing strategies
- No credit card required

### Pro Version ($29.99/month)
- **Live trading** on real Binance account
- Up to **5 saved accounts** (switch between them easily)
- Sub-250ms execution speed via WebSocket
- Trade one account at a time

### Premium Version ($79.99/month)
- Everything in Pro, PLUS:
- **Multi-account trading** - Execute same trade on multiple accounts simultaneously
- Priority support

---

## 📥 Installation

### Step 1: Download the Extension

1. Download all extension files to a folder on your computer
2. Ensure you have the following structure:
   ```
   chrome extension update/
   ├── manifest.json
   ├── popup.html
   ├── background.js
   ├── payment-success.html
   ├── icons/
   │   └── binance.png
   ├── styles/
   │   └── popup.css
   └── js/
       ├── crypto.js
       ├── binance-api.js
       ├── websocket.js
       ├── validation.js
       ├── storage.js
       ├── payment.js
       └── popup.js
   ```

### Step 2: Add Icon File

Place your `binance.png` icon file (at least 128x128 pixels) in the `icons/` folder.

### Step 3: Load in Chrome

1. Open Chrome browser
2. Navigate to `chrome://extensions/`
3. Enable **"Developer mode"** (toggle in top-right corner)
4. Click **"Load unpacked"**
5. Select your extension folder
6. The extension icon will appear in your Chrome toolbar
7. Pin the extension for easy access

---

## 🔑 Getting Your API Keys

### For Paper Trading (FREE - Testnet)

1. Go to **[testnet.binancefuture.com](https://testnet.binancefuture.com)**
2. Click **"Log In with GitHub"** (or create account)
3. Once logged in, click on your profile icon (top-right)
4. Select **"API Management"**
5. Click **"Create API"**
6. Give it a label (e.g., "Trade Executor Pro")
7. Copy your **API Key** and **Secret Key**
8. Store them safely - **Secret Key is only shown once!**

**Sample Testnet API Key Format:**
```
API Key:    db619a1c8f2e45c7b3e9f2a8d4c6e1b7f5a3d9e2c4b6a8f0d2e4c6b8a0f2d4e6
Secret Key: 3f7a9b2c4d6e8f0a2c4e6f8a0b2d4f6a8c0e2f4a6b8d0f2a4c6e8b0d2f4a6c8e0
```

### For Live Trading (PRO - Requires Subscription)

1. Log in to **[binance.com](https://www.binance.com)**
2. Hover over profile icon → Click **"API Management"**
3. Click **"Create API"**
4. Select **"System generated"**
5. Enter a label (e.g., "Trade Executor Chrome")
6. Complete **2FA verification** (SMS/Email/Authenticator)
7. **IMPORTANT:** Edit API restrictions:
   - ✅ Enable **"Enable Futures"**
   - ✅ Enable **"Enable Spot & Margin Trading"** (if needed)
   - ⚠️ Consider **IP restriction** for security
   - ❌ Do NOT enable withdrawals (not needed)
8. Copy your **API Key** and **Secret Key**
9. Store them safely - **Secret Key is only shown once!**

**Sample Live API Key Format:**
```
API Key:    vmPUZE6mv9SD5VNHk4HlWFsOr6aKE2zvsw0MuIgwCIPy6utIco14y7Ju91duEh8A
Secret Key: NhqPtmdSJYdKjVHjA7PZj4Mge3R5YNiP1e3UZjInClVN65XAbvqqM6A7H5fATj0j
```

---

## 💻 Using the Extension

### Initial Setup

1. Click the extension icon in Chrome toolbar
2. Go to the **"Setup"** tab
3. Select **"Paper Trading"** or **"Live Trading"**
4. Enter your API Key and Secret Key
5. Click **"Save & Connect"**
6. Click **"Test Connection"** to verify

### Placing a Trade

#### Step 1: Configure Trade Settings

| Setting | Description | Sample Value |
|---------|-------------|--------------|
| Margin Mode | ISOLATED (safer) or CROSS (more capital efficient) | **ISOLATED** |
| Position Mode | ONE-WAY or HEDGE (allows long+short) | **HEDGE** |
| Market Type | FUTURES or SPOT | **FUTURES** |

#### Step 2: Enter Trade Parameters

| Field | Description | Sample Value |
|-------|-------------|--------------|
| Symbol | Trading pair (must be valid on Binance) | **BTCUSDT** |
| Notional | Total position value in USDT | **25** |
| Leverage | Multiplier (1x-125x) | **10** |
| Slippage % | Max acceptable price deviation | **0.1** |

#### Step 3: Configure Stop Loss (Optional but Recommended)

**Initial Stop Loss:**
| Field | Description | Sample Value |
|-------|-------------|--------------|
| Stop Loss % | Distance from entry price | **5** (5% from entry) |

**Market Stop Levels (Move stop when in profit):**
| Level | Trigger Profit % | New Stop Loss % |
|-------|-----------------|-----------------|
| Level 1 | 2% profit | 3% from trigger |
| Level 2 | 5% profit | 2% from trigger |
| Level 3 | 8% profit | 1% from trigger |

#### Step 4: Configure Trailing Stop (Optional)

| Level | Activation Profit % | Callback Rate % |
|-------|--------------------|--------------------|
| Level 1 | 1% | 2.0% |
| Level 2 | 4% | 1.5% |
| Level 3 | 8% | 1.0% |

**⚠️ IMPORTANT:** Callback Rate must be in **0.1% increments** only!
- ✅ Valid: 0.1, 0.2, 0.3, 0.5, 1.0, 1.5, 2.0
- ❌ Invalid: 0.15, 0.25, 0.33, 1.75

#### Step 5: Configure Take Profit (Optional)

| Level | Target Profit % | Close % |
|-------|----------------|---------|
| TP Level 1 | 3% | 50% |
| TP Level 2 | 5% | 100% |

#### Step 6: Execute Trade

- Click **🟢 BUY / LONG** to open a long position
- Click **🔴 SELL / SHORT** to open a short position
- Click **CLOSE ALL** to close all open positions

### Using Minimized Mode

1. Configure all your parameters
2. Click the **minimize button (−)** in the header
3. Only quick action buttons remain visible:
   - BUY / LONG
   - SELL / SHORT
   - CLOSE ALL
4. Click **▼ Expand** to return to full view

---

## 📖 Trade Parameters Explained

### Margin Mode

| Mode | Description | Use Case |
|------|-------------|----------|
| **ISOLATED** | Each position has its own margin. If liquidated, only that position's margin is lost. | Safer, recommended for beginners |
| **CROSS** | All positions share your account margin. Higher capital efficiency but if one position is liquidated, it can affect others. | Experienced traders |

### Position Mode (Hedge Mode)

| Mode | Description | Use Case |
|------|-------------|----------|
| **One-Way** | Only one position direction per symbol. New orders in opposite direction close existing position. | Simple trading |
| **Hedge** | Can hold both LONG and SHORT positions on same symbol simultaneously. | Hedging strategies |

### Leverage

Leverage multiplies your buying power and potential profits/losses.

**Example with $100 and 10x leverage:**
- Position size: $1,000
- Price up 5%: +$50 profit (50% gain on your $100)
- Price down 5%: -$50 loss (50% loss on your $100)

**Binance Leverage Limits by Position Size:**
| Position Size | Max Leverage |
|--------------|--------------|
| < $50,000 | 125x |
| $50,000 - $250,000 | 100x |
| $250,000 - $1,000,000 | 50x |
| > $1,000,000 | 20x |

### Callback Rate (Trailing Stop)

The percentage the price can pull back from its peak before the trailing stop triggers.

**Example:** 2% callback rate on a LONG position
- Entry: $100
- Peak reached: $110
- Trailing stop triggers at: $107.80 ($110 × 0.98)

**Binance Requirements:**
- Range: **0.1% to 5.0%**
- Increments: **0.1% only** (0.1, 0.2, 0.3... not 0.15 or 0.25)

### Notional Value

The total USDT value of your position.

**Formula:** Notional = Quantity × Entry Price

**Minimum Requirements (varies by symbol):**
| Symbol | Minimum Notional |
|--------|-----------------|
| BTCUSDT | 5 USDT |
| ETHUSDT | 5 USDT |
| Most pairs | 5-10 USDT |

### Reduce Only

When enabled, orders will **only reduce** your existing position. They will never:
- Open a new position
- Increase an existing position
- Open a position in the opposite direction

---

## 📊 Sample Trade Configurations

### Conservative Trade (Low Risk)

```
Symbol:       BTCUSDT
Notional:     50 USDT
Leverage:     5x
Margin Mode:  ISOLATED
Hedge Mode:   OFF

Stop Loss:
  Initial:    3%

Trailing Stop:
  Level 1:    Profit 2% → Callback 2%

Take Profit:
  Level 1:    Target 4% → Close 100%
```

### Moderate Trade (Balanced)

```
Symbol:       ETHUSDT
Notional:     100 USDT
Leverage:     10x
Margin Mode:  ISOLATED
Hedge Mode:   ON

Stop Loss:
  Initial:    5%
  Level 1:    Trigger 2% → New SL 3%
  Level 2:    Trigger 5% → New SL 2%

Trailing Stop:
  Level 1:    Profit 3% → Callback 1.5%
  Level 2:    Profit 6% → Callback 1.0%

Take Profit:
  Level 1:    Target 5% → Close 50%
  Level 2:    Target 8% → Close 100%
```

### Aggressive Trade (High Risk)

```
Symbol:       OMUSDT
Notional:     25 USDT
Leverage:     20x
Margin Mode:  ISOLATED
Hedge Mode:   ON

Stop Loss:
  Initial:    2%
  Level 1:    Trigger 1% → New SL 0.5%
  Level 2:    Trigger 3% → New SL 0.3%
  Level 3:    Trigger 5% → New SL 0.2%

Trailing Stop:
  Level 1:    Profit 0.5% → Callback 0.3%
  Level 2:    Profit 1.0% → Callback 0.2%
  Level 3:    Profit 2.0% → Callback 0.1%

Breakeven Protection: ON (Trigger at 4%)
Fee Protection:       ON (Trigger 8%, Protect 7%)

Take Profit:
  Level 1:    Target 3% → Close 25%
  Level 2:    Target 5% → Close 25%
  Level 3:    Target 8% → Close 50%
```

### Sample cURL/Webhook Format

```bash
curl -sk "https://YOUR_SERVER/webhook" \
  -X POST \
  -H "Content-Type: application/json" \
  -d '{
    "action": "LONG",
    "symbol": "OMUSDT",
    "notional": 25,
    "leverage": 10,
    "trailing_stop": {
      "enabled": true,
      "exchange_trailing": true,
      "callback_rate_pct": 0.2,
      "callback_levels": [
        { "profit_pct": 0.2, "callback_rate_pct": 0.2 },
        { "profit_pct": 0.3, "callback_rate_pct": 0.1 },
        { "profit_pct": 0.6, "callback_rate_pct": 0.2 }
      ],
      "breakeven_protection": {
        "enabled": false,
        "trigger_profit_pct": 4.0,
        "switch_to_fixed": false
      },
      "fee_protection": {
        "enabled": false,
        "trigger_profit_pct": 8.0,
        "protected_profit_pct": 7.0,
        "switch_to_fixed": false
      }
    }
  }'
```

### Close Position Example

```bash
curl -k -X POST "https://YOUR_SERVER/webhook" \
  -H "Content-Type: application/json" \
  -d '{
    "action": "CLOSE",
    "symbol": "BNBUSDT",
    "secret": "YOUR_SECRET"
  }'
```

---

## 🔒 Security Features

### Encryption Standards

| Feature | Implementation |
|---------|----------------|
| **Encryption Algorithm** | AES-256-GCM (Authenticated Encryption) |
| **Key Derivation** | PBKDF2-SHA512 with 600,000 iterations |
| **Salt** | 256-bit per-user unique salt |
| **IV (Nonce)** | 96-bit random per encryption |
| **Authentication Tag** | 128-bit GCM tag |

### How Your Keys Are Protected

1. **Never stored in plain text** - All API keys are encrypted before storage
2. **Per-user salt** - Each user's encryption is unique, preventing rainbow table attacks
3. **PBKDF2 key derivation** - 600,000 iterations makes brute-force attacks impractical
4. **Keys never exported** - Crypto keys stay in browser's secure memory
5. **No third-party transmission** - Keys are only sent to Binance API

### Security Best Practices

1. ✅ Use **IP restriction** on your Binance API keys
2. ✅ Only enable **necessary permissions** (Futures only, no withdrawals)
3. ✅ **Regularly rotate** your API keys (every 3 months)
4. ✅ Use a **strong, unique password** for Binance
5. ✅ Enable **2FA** on your Binance account
6. ❌ **Never share** your API keys or Secret keys
7. ❌ **Never screenshot** your Secret key

---

## 💳 Subscription Plans

### Free Plan
- ✅ Paper trading on Binance Testnet
- ✅ All trading features
- ✅ Unlimited paper trades
- ❌ No live trading

### Pro Plan - $29.99/month
- ✅ Live trading on Binance
- ✅ Up to 5 saved accounts
- ✅ Switch between accounts (one active at a time)
- ✅ Sub-250ms execution speed
- ✅ Email support

### Premium Plan - $79.99/month
- ✅ Everything in Pro
- ✅ **Multi-account trading** - Execute same trade across multiple accounts simultaneously
- ✅ Priority support

### Payment Processing

- Payments processed securely via **Stripe**
- Monthly billing, cancel anytime
- If payment fails, subscription ends immediately
- No refunds for partial months

---

## ❓ Troubleshooting

### "Invalid API Key" Error

| Cause | Solution |
|-------|----------|
| Incomplete key | Ensure you copied the FULL key |
| Wrong key type | Testnet keys for paper trading, Live keys for real trading |
| Missing permissions | Enable "Futures" permission in Binance API settings |
| Key expired/deleted | Create a new API key |

### "Symbol not found" Error

| Cause | Solution |
|-------|----------|
| Lowercase input | Use UPPERCASE (BTCUSDT not btcusdt) |
| Invalid pair | Verify symbol exists on Binance Futures |
| Typo | Double-check spelling |

### "Minimum notional" Error

| Cause | Solution |
|-------|----------|
| Trade too small | Increase notional to at least 5 USDT |
| Some symbols need more | Try 10 USDT for smaller coins |

### "Callback rate invalid" Error

| Cause | Solution |
|-------|----------|
| Wrong increment | Use 0.1% increments only (0.1, 0.2, 0.3...) |
| Example: 0.15% | Round to 0.1% or 0.2% |
| Example: 1.75% | Round to 1.7% or 1.8% |

### "Order type not supported" Error

| Cause | Solution |
|-------|----------|
| Testnet limitation | Some order types work differently on testnet |
| Position mode mismatch | Enable/disable Hedge Mode as needed |

### WebSocket Disconnects

| Cause | Solution |
|-------|----------|
| Internet issue | Check your connection |
| Binance maintenance | Wait a few minutes, retry |
| Extension conflict | Disable other extensions temporarily |

### Execution Delays

| Cause | Solution |
|-------|----------|
| Network latency | Use a faster internet connection |
| Too many parameters | Simplify stop loss/take profit levels |
| Binance overload | Retry during non-peak hours |

---

## 🔧 Technical Specifications

### Architecture

| Component | Technology |
|-----------|------------|
| Extension Standard | Chrome Manifest V3 |
| Background Process | Service Worker |
| Real-time Updates | WebSocket |
| Storage | Chrome Storage API (encrypted) |
| API Communication | REST + WebSocket |

### Execution Speed

- **Target:** Sub-250ms order execution
- **Method:** Direct WebSocket connection to Binance
- **Optimization:** Pre-validated parameters, no intermediate servers

### API Endpoints

| Environment | REST API | WebSocket |
|-------------|----------|-----------|
| **Testnet** | testnet.binancefuture.com | stream.binancefuture.com |
| **Live** | fapi.binance.com | fstream.binance.com |

### Supported Order Types

| Order Type | Description |
|------------|-------------|
| MARKET | Immediate execution at market price |
| STOP_MARKET | Market order triggered at stop price |
| TAKE_PROFIT_MARKET | Market order triggered at profit target |
| TRAILING_STOP_MARKET | Stop that follows price movement |

### File Structure

```
chrome extension update/
├── manifest.json           # Extension configuration
├── popup.html              # Main user interface (TAB 1: Trade, TAB 2: Setup)
├── background.js           # Service worker for background tasks
├── payment-success.html    # Payment confirmation page
├── README.md               # This documentation
├── icons/
│   └── binance.png        # Extension icon
├── styles/
│   └── popup.css          # UI styling (dark theme)
└── js/
    ├── crypto.js          # AES-256-GCM encryption module
    ├── binance-api.js     # Binance REST API integration
    ├── websocket.js       # WebSocket connection management
    ├── validation.js      # Input validation (Binance standards)
    ├── storage.js         # Encrypted credential storage
    ├── payment.js         # Stripe payment integration
    └── popup.js           # Main UI logic
```

---

## ✅ Requirements Compliance Checklist

| Requirement | Status | Implementation |
|-------------|--------|----------------|
| Fast execution (sub-250ms) | ✅ | WebSocket + optimized API calls |
| AES-256-GCM encryption | ✅ | crypto.js module |
| Per-user salt | ✅ | 256-bit unique salt per user |
| PBKDF2 key derivation | ✅ | 600,000 iterations with SHA-512 |
| Free (testnet) + Paid (live) | ✅ | Toggle in Setup tab |
| 2 tabs (Trade + Setup) | ✅ | popup.html header tabs |
| Minimize feature | ✅ | Quick action buttons only |
| Callback rate 0.1% increments | ✅ | validation.js enforces |
| Help icons for each field | ✅ | ? tooltips throughout UI |
| Stop loss always active | ✅ | Unless user disables it |
| Multiple stop loss levels | ✅ | Initial + market stop levels |
| Trailing stop with levels | ✅ | Multiple activation levels |
| Take profit levels | ✅ | Partial closes supported |
| Symbol validation | ✅ | Binance API verification |
| Leverage validation | ✅ | Per-symbol max check |
| Stripe payment | ✅ | payment.js (swappable) |
| 5 account limit | ✅ | storage.js MAX_ACCOUNTS |
| Risk disclaimer | ✅ | Required for live trading |
| Hedge mode toggle | ✅ | One-way or Hedge |
| Isolated/Cross margin | ✅ | Toggle in Trade tab |
| Futures/Spot toggle | ✅ | Toggle in Trade tab |

---

## ⚠️ Disclaimer

**RISK WARNING:** Trading cryptocurrencies involves substantial risk of loss and is not suitable for every investor. The valuation of cryptocurrencies may fluctuate, and you may lose some or all of your investment.

By using this extension, you acknowledge:
- You are **solely responsible** for your trading decisions
- **Past performance does not guarantee** future results
- We are **not liable** for any losses incurred
- You have read and understood Binance's terms of service

**USE AT YOUR OWN RISK.**

---

## 📞 Support

For issues and feature requests:
- Check the Troubleshooting section above
- Review Binance API documentation
- Contact support (Pro/Premium subscribers)

---

## 📄 License

MIT License - See LICENSE file for details

---

*Last Updated: January 2026*
>>>>>>> a5ce441 (fix: replace routes with rewrites in vercel.json)

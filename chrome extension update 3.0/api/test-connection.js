const corsMiddleware = require('../lib/cors');
const { authMiddleware } = require('../lib/auth');
const crypto = require('crypto');

// Endpoint configurations per type + market combination
// Each has an array of base URLs to try (fallbacks for geo-restricted regions / Vercel)
const ENDPOINTS = {
  testnet: {
    bases: ['https://testnet.binancefuture.com'],
    ping: '/fapi/v1/ping', time: '/fapi/v1/time', account: '/fapi/v2/account'
  },
  live: {
    bases: ['https://fapi.binance.com'],
    ping: '/fapi/v1/ping', time: '/fapi/v1/time', account: '/fapi/v2/account'
  },
  spot_testnet: {
    bases: ['https://testnet.binance.vision'],
    ping: '/api/v3/ping', time: '/api/v3/time', account: '/api/v3/account'
  },
  spot_live: {
    bases: ['https://api.binance.com', 'https://api1.binance.com', 'https://api2.binance.com', 'https://api3.binance.com'],
    ping: '/api/v3/ping', time: '/api/v3/time', account: '/api/v3/account'
  },
  coin_testnet: {
    bases: ['https://testnet.binancefuture.com'],
    ping: '/dapi/v1/ping', time: '/dapi/v1/time', account: '/dapi/v1/account'
  },
  coin_live: {
    bases: ['https://dapi.binance.com'],
    ping: '/dapi/v1/ping', time: '/dapi/v1/time', account: '/dapi/v1/account'
  }
};

/** fetch with a 7-second timeout (Vercel hobby = 10 s budget) */
async function fetchWithTimeout(url, options = {}, timeoutMs = 7000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    return res;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Try to ping Binance through the list of base URLs.
 * Returns the first base URL that responds with 200, or null.
 */
async function findReachableBase(bases, pingPath) {
  for (const base of bases) {
    try {
      const res = await fetchWithTimeout(`${base}${pingPath}`, {}, 4000);
      if (res.ok) return base;
    } catch (_) { /* try next */ }
  }
  return null;
}

/**
 * POST /api/test-connection
 * Body: { apiKey, secretKey, type: 'testnet'|'live', marketType?: 'USD_FUTURES'|'COIN_FUTURES'|'SPOT' }
 */
async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const { apiKey, secretKey, type, marketType } = req.body || {};

  if (!apiKey || !secretKey) {
    return res.status(400).json({ error: 'API Key and Secret Key are required' });
  }
  if (!['testnet', 'live'].includes(type)) {
    return res.status(400).json({ error: 'Type must be "testnet" or "live"' });
  }

  // Determine endpoint set
  let endpointKey;
  if (marketType === 'SPOT') {
    endpointKey = type === 'testnet' ? 'spot_testnet' : 'spot_live';
  } else if (marketType === 'COIN_FUTURES') {
    endpointKey = type === 'testnet' ? 'coin_testnet' : 'coin_live';
  } else {
    endpointKey = type; // USD-M Futures
  }

  const ep = ENDPOINTS[endpointKey];
  if (!ep) {
    return res.status(400).json({ error: 'Invalid endpoint configuration' });
  }

  const isSpot = marketType === 'SPOT';

  try {
    // Step 1: Find a reachable base URL (tries fallbacks)
    const baseUrl = await findReachableBase(ep.bases, ep.ping);
    if (!baseUrl) {
      return res.status(200).json({
        success: false,
        error: `Cannot reach Binance API (tried: ${ep.bases.join(', ')}). This server may be geo-restricted. Use the extension\'s direct test instead.`
      });
    }

    // Step 2: Get server time for timestamp synchronization
    const timeRes = await fetchWithTimeout(`${baseUrl}${ep.time}`);
    if (!timeRes.ok) {
      return res.status(200).json({ success: false, error: 'Cannot fetch Binance server time' });
    }
    const { serverTime } = await timeRes.json();
    const drift = Math.abs(Date.now() - serverTime);

    // Step 3: Build signed request to account endpoint
    const queryString = `timestamp=${serverTime}&recvWindow=10000`;
    const signature = crypto
      .createHmac('sha256', secretKey.trim())
      .update(queryString)
      .digest('hex');

    const accountRes = await fetchWithTimeout(
      `${baseUrl}${ep.account}?${queryString}&signature=${signature}`,
      { headers: { 'X-MBX-APIKEY': apiKey.trim() } }
    );
    const data = await accountRes.json();

    if (!accountRes.ok) {
      const code = data.code || 0;
      const msg = data.msg || 'Unknown error';
      if (code === -2015 || code === -2014) {
        return res.status(200).json({ success: false, error: 'Invalid API key or secret key' });
      }
      if (code === -1021) {
        return res.status(200).json({ success: false, error: `Timestamp sync issue (drift: ${drift}ms). Try again.` });
      }
      if (code === -2008) {
        return res.status(200).json({ success: false, error: 'Invalid API key. Check your key is correct.' });
      }
      return res.status(200).json({ success: false, error: `Binance error: ${msg} (${code})` });
    }

    // Success
    if (isSpot) {
      const usdtBal = data.balances?.find(b => b.asset === 'USDT');
      return res.status(200).json({
        success: true, balance: usdtBal?.free || '0',
        availableBalance: usdtBal?.free || '0', totalUnrealizedProfit: '0', drift
      });
    }
    return res.status(200).json({
      success: true,
      balance: data.totalWalletBalance || '0',
      availableBalance: data.availableBalance || '0',
      totalUnrealizedProfit: data.totalUnrealizedProfit || '0',
      drift
    });

  } catch (error) {
    console.error('Test connection error:', error);
    return res.status(200).json({ success: false, error: 'Connection failed: ' + error.message });
  }
}

module.exports = corsMiddleware(authMiddleware(handler));

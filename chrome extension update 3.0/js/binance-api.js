/**
 * Binance API Module
 * Handles all REST API interactions with Binance
 * Follows Binance best practices for order execution
 */

const BinanceAPI = (function() {
  'use strict';

  // API Endpoints
  const ENDPOINTS = {
    // USD-M Futures
    TESTNET: {
      REST: 'https://testnet.binancefuture.com',
      WS: 'wss://stream.binancefuture.com'
    },
    LIVE: {
      REST: 'https://fapi.binance.com',
      WS: 'wss://fstream.binance.com'
    },
    // Spot
    SPOT_TESTNET: {
      REST: 'https://testnet.binance.vision',
      WS: 'wss://testnet.binance.vision'
    },
    SPOT_LIVE: {
      REST: 'https://api.binance.com',
      WS: 'wss://stream.binance.com:9443'
    },
    // COIN-M Futures
    COIN_TESTNET: {
      REST: 'https://testnet.binancefuture.com',
      WS: 'wss://dstream.binancefuture.com'
    },
    COIN_LIVE: {
      REST: 'https://dapi.binance.com',
      WS: 'wss://dstream.binance.com'
    }
  };

  // State
  let currentConfig = {
    apiKey: null,
    secretKey: null,
    isTestnet: true,
    marketType: 'USD_FUTURES'
  };

  let exchangeInfo = null;
  let symbolsCache = {};
  
  // Time synchronization
  let timeOffset = 0;
  let lastTimeSync = 0;
  const TIME_SYNC_INTERVAL = 30000; // Sync every 30 seconds (was 60s - more frequent to avoid drift)

  // Error codes that indicate stale connection / timestamp issues
  const RETRIABLE_CODES = [
    -1021, // Timestamp for this request is outside of the recvWindow
    -1022, // Signature for this request is not valid
    -2015, // Invalid API-key, IP, or permissions for action
  ];

  /**
   * Force a fresh time sync (clears cached offset)
   */
  function forceTimeSync() {
    lastTimeSync = 0;
    timeOffset = 0;
  }

  /**
   * Configure the API client
   */
  function configure(config) {
    const prevIsTestnet = currentConfig.isTestnet;
    const prevMarketType = currentConfig.marketType;

    currentConfig = { 
      ...currentConfig, 
      ...config,
      // Trim API keys to prevent whitespace issues
      apiKey: config.apiKey ? config.apiKey.trim() : currentConfig.apiKey,
      secretKey: config.secretKey ? config.secretKey.trim() : currentConfig.secretKey
    };

    // Reset time sync when endpoint changes (different server = different clock)
    if (currentConfig.isTestnet !== prevIsTestnet || currentConfig.marketType !== prevMarketType) {
      timeOffset = 0;
      lastTimeSync = 0;
      exchangeInfo = null;
      symbolsCache = {};
    }
  }

  /**
   * Get the appropriate base URL
   */
  function getBaseUrl() {
    const mt = currentConfig.marketType;
    const isTest = currentConfig.isTestnet;
    if (mt === 'SPOT') {
      return isTest ? ENDPOINTS.SPOT_TESTNET.REST : ENDPOINTS.SPOT_LIVE.REST;
    }
    if (mt === 'COIN_FUTURES') {
      return isTest ? ENDPOINTS.COIN_TESTNET.REST : ENDPOINTS.COIN_LIVE.REST;
    }
    // Default: USD-M Futures
    return isTest ? ENDPOINTS.TESTNET.REST : ENDPOINTS.LIVE.REST;
  }

  /**
   * Get WebSocket URL
   */
  function getWsUrl() {
    const mt = currentConfig.marketType;
    const isTest = currentConfig.isTestnet;
    if (mt === 'SPOT') {
      return isTest ? ENDPOINTS.SPOT_TESTNET.WS : ENDPOINTS.SPOT_LIVE.WS;
    }
    if (mt === 'COIN_FUTURES') {
      return isTest ? ENDPOINTS.COIN_TESTNET.WS : ENDPOINTS.COIN_LIVE.WS;
    }
    return isTest ? ENDPOINTS.TESTNET.WS : ENDPOINTS.LIVE.WS;
  }

  /**
   * Generate HMAC SHA256 signature
   */
  async function generateSignature(queryString) {
    const encoder = new TextEncoder();
    // Trim the secret key to remove any accidental whitespace
    const secretKey = (currentConfig.secretKey || '').trim();
    
    const key = await crypto.subtle.importKey(
      'raw',
      encoder.encode(secretKey),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign']
    );
    
    const signature = await crypto.subtle.sign(
      'HMAC',
      key,
      encoder.encode(queryString)
    );
    
    return Array.from(new Uint8Array(signature))
      .map(b => b.toString(16).padStart(2, '0'))
      .join('');
  }

  /**
   * Make a signed API request
   * Automatically retries once on timestamp/signature errors with fresh time sync
   */
  async function signedRequest(method, endpoint, params = {}, _isRetry = false) {
    const timestamp = await getSyncedTimestamp();
    
    // Build query string manually to ensure consistent ordering
    // Convert all values to strings explicitly
    const allParams = {
      ...params,
      timestamp: timestamp.toString(),
      recvWindow: '60000'
    };
    
    // Create query string for signature (without signature parameter)
    const queryString = Object.keys(allParams)
      .map(key => `${encodeURIComponent(key)}=${encodeURIComponent(allParams[key])}`)
      .join('&');

    const signature = await generateSignature(queryString);
    const finalQueryString = `${queryString}&signature=${signature}`;

    const url = `${getBaseUrl()}${endpoint}?${finalQueryString}`;
    
    const options = {
      method,
      headers: {
        'X-MBX-APIKEY': currentConfig.apiKey,
        'Content-Type': 'application/x-www-form-urlencoded'
      }
    };

    try {
      const response = await fetch(url, options);
      const data = await response.json();
      
      if (!response.ok) {
        const error = new BinanceError(data.code, data.msg);
        
        // Auto-retry on timestamp/signature errors (once)
        if (!_isRetry && RETRIABLE_CODES.includes(data.code)) {
          console.warn(`[BinanceAPI] Retriable error (${data.code}: ${data.msg}), forcing time re-sync and retrying...`);
          forceTimeSync();
          await syncServerTime();
          return signedRequest(method, endpoint, params, true);
        }
        
        throw error;
      }
      
      return data;
    } catch (error) {
      if (error instanceof BinanceError) {
        throw error;
      }
      throw new Error(`Network error: ${error.message}`);
    }
  }

  /**
   * Make a public API request (no signature)
   */
  async function publicRequest(endpoint, params = {}) {
    const queryParams = new URLSearchParams(params);
    const url = `${getBaseUrl()}${endpoint}?${queryParams.toString()}`;
    
    try {
      const response = await fetch(url);
      const data = await response.json();
      
      if (!response.ok) {
        throw new BinanceError(data.code, data.msg);
      }
      
      return data;
    } catch (error) {
      if (error instanceof BinanceError) {
        throw error;
      }
      throw new Error(`Network error: ${error.message}`);
    }
  }

  /**
   * Sync time with Binance server
   */
  async function syncServerTime() {
    try {
      const localTime = Date.now();
      const mt = currentConfig.marketType;
      let endpoint;
      if (mt === 'SPOT') {
        endpoint = '/api/v3/time';
      } else if (mt === 'COIN_FUTURES') {
        endpoint = '/dapi/v1/time';
      } else {
        endpoint = '/fapi/v1/time';
      }
      const response = await publicRequest(endpoint);
      const serverTime = response.serverTime;
      
      timeOffset = serverTime - localTime;
      lastTimeSync = localTime;
      
      console.log(`Time synced with Binance server. Offset: ${timeOffset}ms`);
      return timeOffset;
    } catch (error) {
      console.error('Failed to sync server time:', error);
      return 0;
    }
  }

  /**
   * Get synchronized timestamp
   */
  async function getSyncedTimestamp() {
    // Sync if never synced or sync interval passed
    if (lastTimeSync === 0 || Date.now() - lastTimeSync > TIME_SYNC_INTERVAL) {
      await syncServerTime();
    }
    
    return Date.now() + timeOffset;
  }

  /**
   * Custom Binance Error class
   */
  class BinanceError extends Error {
    constructor(code, message) {
      super(message);
      this.code = code;
      this.name = 'BinanceError';
    }
  }

  /**
   * Test API connection
   * Adapts endpoints based on marketType: SPOT, COIN_FUTURES, or USD-M Futures (default)
   */
  async function testConnection() {
    const mt = currentConfig.marketType;
    const isSpot = mt === 'SPOT';
    const isCoin = mt === 'COIN_FUTURES';

    // Choose the correct endpoints for the active market type
    let pingEndpoint, timeEndpoint, accountEndpoint;
    if (isSpot) {
      pingEndpoint = '/api/v3/ping';
      timeEndpoint = '/api/v3/time';
      accountEndpoint = '/api/v3/account';
    } else if (isCoin) {
      pingEndpoint = '/dapi/v1/ping';
      timeEndpoint = '/dapi/v1/time';
      accountEndpoint = '/dapi/v1/account';
    } else {
      // USD-M Futures (default)
      pingEndpoint = '/fapi/v1/ping';
      timeEndpoint = '/fapi/v1/time';
      accountEndpoint = '/fapi/v2/account';
    }

    try {
      // Step 1: Ping to verify connectivity
      await publicRequest(pingEndpoint);

      // Step 2: Server time (also triggers time sync)
      await publicRequest(timeEndpoint);

      // Step 3: Account access (signed)
      const account = await signedRequest('GET', accountEndpoint);

      if (isSpot) {
        const usdtBalance = account.balances?.find(b => b.asset === 'USDT');
        return {
          success: true,
          balance: usdtBalance?.free || '0',
          availableBalance: usdtBalance?.free || '0'
        };
      }

      if (isCoin) {
        const bal = account.totalWalletBalance ?? account.availableBalance ?? account.totalMarginBalance ?? '0';
        const avail = account.availableBalance ?? bal;
        return {
          success: true,
          balance: String(bal),
          availableBalance: String(avail)
        };
      }

      return {
        success: true,
        balance: account.totalWalletBalance,
        availableBalance: account.availableBalance
      };
    } catch (error) {
      return {
        success: false,
        error: error.message
      };
    }
  }

  /**
   * Get exchange information
   */
  async function getExchangeInfo() {
    if (exchangeInfo) {
      return exchangeInfo;
    }
    
    const mt = currentConfig.marketType;
    let endpoint;
    if (mt === 'SPOT') {
      endpoint = '/api/v3/exchangeInfo';
    } else if (mt === 'COIN_FUTURES') {
      endpoint = '/dapi/v1/exchangeInfo';
    } else {
      endpoint = '/fapi/v1/exchangeInfo';
    }
    
    exchangeInfo = await publicRequest(endpoint);
    
    // Cache symbol info
    exchangeInfo.symbols.forEach(symbol => {
      symbolsCache[symbol.symbol] = symbol;
    });
    
    return exchangeInfo;
  }

  /**
   * Search trading symbols by prefix/substring query.
   * Returns up to 10 TRADING symbols matching the query for the active market type.
   */
  async function searchSymbols(query) {
    if (!query || query.length < 1) return [];
    await getExchangeInfo();

    const q = query.toUpperCase();
    const prefixMatches = [];
    const containsMatches = [];

    for (const [sym, info] of Object.entries(symbolsCache)) {
      const status = info.contractStatus || info.status;
      if (status !== 'TRADING') continue;
      if (sym.startsWith(q)) {
        prefixMatches.push({ symbol: sym, baseAsset: info.baseAsset || '', quoteAsset: info.quoteAsset || '' });
      } else if (sym.includes(q)) {
        containsMatches.push({ symbol: sym, baseAsset: info.baseAsset || '', quoteAsset: info.quoteAsset || '' });
      }
    }

    // Prefix matches first, then contains, capped at 10
    return [...prefixMatches, ...containsMatches].slice(0, 10);
  }

  /**
   * Validate trading symbol
   */
  async function validateSymbol(symbol) {
    await getExchangeInfo();
    
    const symbolInfo = symbolsCache[symbol.toUpperCase()];
    
    if (!symbolInfo) {
      return { valid: false, error: 'Symbol not found' };
    }
    
    // COIN-M futures use 'contractStatus'; USD-M and Spot use 'status'
    const tradingStatus = symbolInfo.contractStatus || symbolInfo.status;
    if (tradingStatus !== 'TRADING') {
      return { valid: false, error: 'Symbol not currently trading' };
    }
    
    return {
      valid: true,
      info: symbolInfo,
      filters: parseFilters(symbolInfo.filters),
      maxLeverage: symbolInfo.maxLeverage || 125,
      pricePrecision: symbolInfo.pricePrecision || 8,
      quantityPrecision: symbolInfo.quantityPrecision || 8
    };
  }

  /**
   * Parse symbol filters
   */
  function parseFilters(filters) {
    const parsed = {};
    
    filters.forEach(filter => {
      switch (filter.filterType) {
        case 'PRICE_FILTER':
          parsed.price = {
            min: parseFloat(filter.minPrice),
            max: parseFloat(filter.maxPrice),
            tickSize: parseFloat(filter.tickSize)
          };
          break;
        case 'LOT_SIZE':
          parsed.lot = {
            min: parseFloat(filter.minQty),
            max: parseFloat(filter.maxQty),
            stepSize: parseFloat(filter.stepSize)
          };
          break;
        case 'MIN_NOTIONAL':
          parsed.minNotional = parseFloat(filter.notional || filter.minNotional);
          break;
        case 'MARKET_LOT_SIZE':
          parsed.marketLot = {
            min: parseFloat(filter.minQty),
            max: parseFloat(filter.maxQty),
            stepSize: parseFloat(filter.stepSize)
          };
          break;
        case 'PERCENT_PRICE':
          parsed.percentPrice = {
            multiplierUp: parseFloat(filter.multiplierUp),
            multiplierDown: parseFloat(filter.multiplierDown)
          };
          break;
      }
    });
    
    return parsed;
  }

  /**
   * Get current price for a symbol
   */
  async function getPrice(symbol) {
    const mt = currentConfig.marketType;
    let endpoint;
    if (mt === 'SPOT') {
      endpoint = '/api/v3/ticker/price';
    } else if (mt === 'COIN_FUTURES') {
      endpoint = '/dapi/v1/ticker/price';
    } else {
      endpoint = '/fapi/v1/ticker/price';
    }
    
    const data = await publicRequest(endpoint, { symbol: symbol.toUpperCase() });
    return { price: parseFloat(Array.isArray(data) ? data[0].price : data.price) };
  }

  /**
   * Get mark price for a futures symbol (better for position monitoring)
   */
  async function getMarkPrice(symbol) {
    const mt = currentConfig.marketType;
    let endpoint;
    
    if (mt === 'SPOT') {
      // Spot doesn't have mark price, fall back to ticker price
      const data = await publicRequest('/api/v3/ticker/price', { symbol: symbol.toUpperCase() });
      const price = parseFloat(Array.isArray(data) ? data[0].price : data.price);
      return { markPrice: price, price: price };
    } else if (mt === 'COIN_FUTURES') {
      endpoint = '/dapi/v1/premiumIndex';
    } else {
      endpoint = '/fapi/v1/premiumIndex';
    }
    
    const data = await publicRequest(endpoint, { symbol: symbol.toUpperCase() });
    return {
      markPrice: parseFloat(data.markPrice),
      price: parseFloat(data.markPrice)
    };
  }

  /**
   * Set leverage for a symbol
   */
  async function setLeverage(symbol, leverage) {
    const mt = currentConfig.marketType;
    // Spot doesn't support leverage
    if (mt === 'SPOT') return { msg: 'Spot mode – leverage not applicable' };
    const endpoint = mt === 'COIN_FUTURES' ? '/dapi/v1/leverage' : '/fapi/v1/leverage';
    return signedRequest('POST', endpoint, {
      symbol: symbol.toUpperCase(),
      leverage: parseInt(leverage)
    });
  }

  /**
   * Set margin type (ISOLATED or CROSSED)
   * For ISOLATED: always disables Multi-Assets Mode first, then sets ISOLATED.
   * If error -4048 still fires, retries the disable + set once more.
   */
  async function setMarginType(symbol, marginType) {
    const mt = currentConfig.marketType;
    // Spot doesn't support margin type switching
    if (mt === 'SPOT') return { msg: 'Spot mode – margin type not applicable' };
    const endpoint = mt === 'COIN_FUTURES' ? '/dapi/v1/marginType' : '/fapi/v1/marginType';

    // Helper: disable Multi-Assets Mode (USD-M only)
    async function disableMultiAssets() {
      if (mt === 'COIN_FUTURES') return;
      try {
        await signedRequest('POST', '/fapi/v1/multiAssetsMargin', { multiAssetsMargin: false });
        console.log('[BinanceAPI] Multi-Assets Mode disabled');
      } catch (err) {
        // Already disabled / already in single-asset mode — safe to ignore
        // -4047: "No need to change asset mode"
        // -4171: "Adjusted asset mode is currently set and does not need to be adjusted repeatedly"
        // Also catch by message in case the code varies across Binance API versions
        const code = err.code || 0;
        const msg = (err.message || '').toLowerCase();
        if (code === -4047 || code === -4171 ||
            msg.includes('does not need to be adjusted') ||
            msg.includes('no need to change') ||
            msg.includes('currently set')) {
          console.log('[BinanceAPI] Multi-Assets Mode already disabled — continuing');
          return;
        }
        throw err;
      }
    }

    // If switching to ISOLATED, disable Multi-Assets Mode first
    if (marginType === 'ISOLATED') {
      await disableMultiAssets();
    }

    try {
      return await signedRequest('POST', endpoint, {
        symbol: symbol.toUpperCase(),
        marginType: marginType
      });
    } catch (error) {
      // -4046: margin type is already set to the requested value
      if (error.code === -4046) {
        return { msg: 'Margin type already set' };
      }
      // -4048: Multi-Assets mode still active – retry once: disable → set ISOLATED
      if (error.code === -4048 && marginType === 'ISOLATED') {
        console.warn('[BinanceAPI] Multi-Assets still active after first disable attempt – retrying...');
        await disableMultiAssets();
        try {
          return await signedRequest('POST', endpoint, {
            symbol: symbol.toUpperCase(),
            marginType: 'ISOLATED'
          });
        } catch (retryErr) {
          if (retryErr.code === -4046) {
            return { msg: 'Margin type already set' };
          }
          throw retryErr;
        }
      }
      throw error;
    }
  }

  /**
   * Set position mode (Hedge or One-Way)
   */
  async function setPositionMode(hedgeMode) {
    const mt = currentConfig.marketType;
    // Spot doesn't support position modes
    if (mt === 'SPOT') return { msg: 'Spot mode – position mode not applicable', success: true };
    const endpoint = mt === 'COIN_FUTURES' ? '/dapi/v1/positionSide/dual' : '/fapi/v1/positionSide/dual';
    try {
      const result = await signedRequest('POST', endpoint, {
        dualSidePosition: hedgeMode ? 'true' : 'false'
      });
      return { msg: 'Position mode updated successfully', success: true, result };
    } catch (error) {
      // Error -4059: Position mode is already set to desired value (OK)
      if (error.code === -4059) {
        return { msg: 'Position mode already set', success: true, skipped: true };
      }
      
      // Error -4067: Cannot change position mode with open orders (OK - continue with current mode)
      if (error.code === -4067) {
        console.warn('⚠️ Cannot change position mode: You have open orders. Using current position mode.');
        return { 
          msg: 'Cannot change position mode while you have open orders. Trade will use current mode.', 
          success: true, 
          skipped: true,
          warning: 'Cancel all open orders if you need to switch between One-Way and Hedge mode'
        };
      }
      
      // Other errors should still be thrown
      throw error;
    }
  }

  /**
   * Get current position mode
   * Returns true if Hedge Mode (dualSidePosition), false if One-Way Mode
   */
  async function getCurrentPositionMode() {
    const mt = currentConfig.marketType;
    // Spot doesn't support position modes
    if (mt === 'SPOT') return { hedgeMode: false, msg: 'Spot mode – position mode not applicable' };
    
    const endpoint = mt === 'COIN_FUTURES' ? '/dapi/v1/positionSide/dual' : '/fapi/v1/positionSide/dual';
    try {
      const result = await signedRequest('GET', endpoint, {});
      // Result format: { dualSidePosition: true/false }
      const hedgeMode = result.dualSidePosition === true || result.dualSidePosition === 'true';
      return { 
        hedgeMode, 
        msg: hedgeMode ? 'Hedge Mode enabled' : 'One-Way Mode enabled',
        raw: result
      };
    } catch (error) {
      console.error('❌ Error getting position mode:', error);
      // If we can't get current mode, assume One-Way mode (safer default)
      return { hedgeMode: false, msg: 'Could not determine position mode, assuming One-Way', error };
    }
  }

  /**
   * Ensure position mode is set correctly (check first, then change if needed)
   * This avoids error -4067 by only changing mode when necessary
   */
  async function ensurePositionMode(desiredHedgeMode) {
    const mt = currentConfig.marketType;
    // Spot doesn't support position modes
    if (mt === 'SPOT') return { msg: 'Spot mode – position mode not applicable', success: true };
    
    // Check current mode first
    const currentMode = await getCurrentPositionMode();
    
    // If already in desired mode, skip the change
    if (currentMode.hedgeMode === desiredHedgeMode) {
      console.log(`✅ Position mode already correct: ${desiredHedgeMode ? 'Hedge' : 'One-Way'} Mode`);
      return { msg: `Position mode already set to ${desiredHedgeMode ? 'Hedge' : 'One-Way'} Mode`, success: true, skipped: true };
    }
    
    // Need to change mode
    console.log(`🔄 Changing position mode from ${currentMode.hedgeMode ? 'Hedge' : 'One-Way'} to ${desiredHedgeMode ? 'Hedge' : 'One-Way'}`);
    return await setPositionMode(desiredHedgeMode);
  }

  /**
   * Futures only: use Binance's real Hedge vs One-Way mode when building order params.
   * If UI/import says Hedge but the account is One-Way (or vice versa), sending LONG/SHORT
   * causes: "Order's position side does not match user's setting".
   */
  async function getEffectiveHedgeModeForOrders(uiHedgeMode) {
    const mt = currentConfig.marketType;
    if (mt === 'SPOT') return false;
    const mode = await getCurrentPositionMode();
    if (mode.error) {
      return !!uiHedgeMode;
    }
    const exchangeHedge = mode.hedgeMode === true;
    if (!!uiHedgeMode !== !!exchangeHedge) {
      console.warn(
        `[BinanceAPI] UI hedgeMode (${!!uiHedgeMode}) ≠ exchange (${!!exchangeHedge}) — using exchange for positionSide`
      );
    }
    return exchangeHedge;
  }

  /**
   * Get the correct order endpoint based on market type
   */
  function getOrderEndpoint() {
    const mt = currentConfig.marketType;
    if (mt === 'COIN_FUTURES') return '/dapi/v1/order';
    if (mt === 'SPOT') return '/api/v3/order';
    return '/fapi/v1/order'; // USD_FUTURES default
  }

  /** Open orders list (GET) — per product */
  function getOpenOrdersEndpoint() {
    const mt = currentConfig.marketType;
    if (mt === 'SPOT') return '/api/v3/openOrders';
    if (mt === 'COIN_FUTURES') return '/dapi/v1/openOrders';
    return '/fapi/v1/openOrders';
  }

  /** DELETE all open orders for one symbol — per product */
  function getAllOpenOrdersCancelEndpoint() {
    const mt = currentConfig.marketType;
    if (mt === 'SPOT') return '/api/v3/openOrders';
    if (mt === 'COIN_FUTURES') return '/dapi/v1/allOpenOrders';
    return '/fapi/v1/allOpenOrders';
  }

  /** USD-M vs COIN-M futures algo (conditional) API prefix */
  function getFuturesAlgoPrefix() {
    return currentConfig.marketType === 'COIN_FUTURES' ? '/dapi/v1' : '/fapi/v1';
  }

  /**
   * Calculate quantity from notional value
   * Uses Math.ceil to ensure the resulting notional meets Binance's minimum
   */
  function calculateQuantity(notional, price, filters) {
    // ✅ VALIDATE INPUTS
    const notionalNum = parseFloat(notional);
    const priceNum = parseFloat(price);
    
    console.log('📊 calculateQuantity inputs:', {
      notional,
      notionalType: typeof notional,
      notionalNum,
      price,
      priceType: typeof price,
      priceNum,
      isValid: !isNaN(notionalNum) && !isNaN(priceNum) && notionalNum > 0 && priceNum > 0
    });
    
    if (!notionalNum || isNaN(notionalNum) || notionalNum <= 0) {
      throw new Error(`Invalid notional value: ${notional} (parsed as ${notionalNum})`);
    }
    
    if (!priceNum || isNaN(priceNum) || priceNum <= 0) {
      throw new Error(`Invalid price value: ${price} (parsed as ${priceNum})`);
    }
    
    let quantity = notionalNum / priceNum;
    
    console.log(`📊 Initial quantity: ${notionalNum} / ${priceNum} = ${quantity}`);
    
    // Round UP to step size so final notional stays >= requested notional
    if (filters && filters.lot) {
      const stepSize = filters.lot.stepSize;
      quantity = Math.ceil(quantity / stepSize) * stepSize;
      // Fix floating point: round to step-size precision
      const precision = Math.max(0, Math.ceil(-Math.log10(stepSize)));
      quantity = parseFloat(quantity.toFixed(precision));
      console.log(`📊 Rounded quantity (stepSize ${stepSize}): ${quantity}`);
    }
    
    if (isNaN(quantity) || quantity <= 0) {
      throw new Error(`Calculated quantity is invalid: ${quantity}`);
    }
    
    return quantity;
  }

  /**
   * Get precision from tick size
   */
  function getPrecisionFromTickSize(tickSize) {
    return Math.max(0, Math.ceil(-Math.log10(tickSize)));
  }

  /**
   * Helper function to extract numeric value from input data
   * Input can be: number, { type: 'percentage', value: number }, or { type: 'price', value: number }
   */
  function extractValue(input) {
    if (typeof input === 'number') {
      return input;
    }
    if (input && typeof input === 'object' && input.value !== undefined) {
      return parseFloat(input.value) || 0;
    }
    return parseFloat(input) || 0;
  }

  /**
   * Round quantity to step size (rounds UP to ensure minimum notional is met)
   * Uses epsilon tolerance to avoid IEEE 754 issues (e.g. 0.28/0.01 = 28.000000000000004)
   */
  function roundToStepSize(quantity, filters) {
    if (filters && filters.lot) {
      const stepSize = filters.lot.stepSize;
      const precision = Math.max(0, Math.ceil(-Math.log10(stepSize)));
      return parseFloat((Math.ceil(quantity / stepSize - 1e-9) * stepSize).toFixed(precision));
    }
    return quantity;
  }

  /**
   * Round quantity DOWN to step size (for protective orders: SL, TP, trailing stop)
   * Never exceeds the input quantity — prevents closing more than position size
   */
  function roundFloorToStepSize(quantity, filters) {
    if (filters && filters.lot) {
      const stepSize = filters.lot.stepSize;
      const precision = Math.max(0, Math.ceil(-Math.log10(stepSize)));
      return parseFloat((Math.floor(quantity / stepSize + 1e-9) * stepSize).toFixed(precision));
    }
    return quantity;
  }

  /**
   * Round price to tick size
   */
  function roundToTickSize(price, filters) {
    if (filters && filters.price) {
      const tickSize = filters.price.tickSize;
      const precision = getPrecisionFromTickSize(tickSize);
      return Math.round(price / tickSize) * tickSize;
    }
    return price;
  }

  /**
   * Place a market order
   */
  async function placeMarketOrder(params) {
    const {
      symbol,
      side,
      notional,
      leverage,
      marginType,
      hedgeMode,
      reduceOnly = false
    } = params;

    // Validate symbol
    const validation = await validateSymbol(symbol);
    if (!validation.valid) {
      throw new Error(validation.error);
    }

    // Get current price
    const priceData = await getPrice(symbol);
    const price = priceData.price;
    
    console.log('📊 placeMarketOrder - Price fetch:', {
      symbol,
      priceData,
      price,
      notional,
      side
    });

    // Position mode should be set via UI toggle, not during trades
    // This avoids error -4067 when limit orders are open

    // Set leverage
    await setLeverage(symbol, leverage);

    // Set margin type
    await setMarginType(symbol, marginType);

    // Calculate quantity
    const quantity = calculateQuantity(notional, price, validation.filters);

    // Build order params
    const orderParams = {
      symbol: symbol.toUpperCase(),
      side: side,
      type: 'MARKET',
      quantity: quantity.toFixed(validation.quantityPrecision || 8)
    };

    const isSpot = currentConfig.marketType === 'SPOT';
    const effectiveHedge = isSpot ? false : await getEffectiveHedgeModeForOrders(hedgeMode);

    // Spot orders do not accept futures-only params like positionSide/reduceOnly.
    if (!isSpot && effectiveHedge) {
      orderParams.positionSide = side === 'BUY' ? 'LONG' : 'SHORT';
    }

    if (!isSpot && reduceOnly) {
      orderParams.reduceOnly = 'true';
    }

    // Place order
    const order = await signedRequest('POST', getOrderEndpoint(), orderParams);
    
    console.log('📋 MARKET order response:', {
      orderId: order.orderId,
      status: order.status,
      avgPrice: order.avgPrice,
      executedQty: order.executedQty,
      cumQuote: order.cumQuote
    });
    
    // If order status is NEW, wait and query for fill details
    let finalOrder = order;
    if (order.status === 'NEW' || order.avgPrice === '0.00' || parseFloat(order.avgPrice) === 0) {
      console.log('⏳ Order status NEW or avgPrice 0, querying for fill details...');
      
      // Wait a moment for fill
      await new Promise(resolve => setTimeout(resolve, 500));
      
      // Query order to get actual fill price
      try {
        finalOrder = await signedRequest('GET', getOrderEndpoint(), {
          symbol: symbol.toUpperCase(),
          orderId: order.orderId
        });
        
        console.log('📋 Order query result:', {
          orderId: finalOrder.orderId,
          status: finalOrder.status,
          avgPrice: finalOrder.avgPrice,
          executedQty: finalOrder.executedQty,
          cumQuote: finalOrder.cumQuote
        });
      } catch (error) {
        console.error('⚠️ Failed to query order:', error.message);
        finalOrder = order; // Fall back to original
      }
    }
    
    // For MARKET orders, avgPrice may be 0 in initial response
    // Use cumQuote / executedQty for actual avg price, or fall back to current price
    let avgPrice = parseFloat(finalOrder.avgPrice);
    let executedQty = parseFloat(finalOrder.executedQty);
    
    // Calculate average price from cumulative quote if avgPrice is 0
    if ((!avgPrice || avgPrice === 0) && finalOrder.cumQuote && executedQty > 0) {
      avgPrice = parseFloat(finalOrder.cumQuote) / executedQty;
      console.log('✅ Calculated avgPrice from cumQuote:', avgPrice);
    }
    
    // If still no valid price, use the current market price we fetched earlier
    if (!avgPrice || avgPrice === 0) {
      avgPrice = price;
      console.log('⚠️ Using market price as fallback:', avgPrice);
    }
    
    // If executedQty is 0, use origQty (for immediate fills this should match)
    if (!executedQty || executedQty === 0) {
      executedQty = parseFloat(finalOrder.origQty) || quantity;
    }
    
    console.log('💰 Final entry price for calculations:', avgPrice);
    
    return {
      orderId: finalOrder.orderId,
      symbol: finalOrder.symbol,
      side: finalOrder.side,
      type: finalOrder.type,
      quantity: finalOrder.origQty,
      price: avgPrice,
      status: finalOrder.status,
      executedQty: executedQty,
      cumQuote: finalOrder.cumQuote,
      origQty: finalOrder.origQty
    };
  }

  /**
   * Place a limit order
   */
  async function placeLimitOrder(params) {
    const {
      symbol,
      side,
      notional,
      limitPrice,
      leverage,
      marginType,
      hedgeMode,
      timeInForce = 'GTC',
      reduceOnly = false
    } = params;

    // Validate symbol
    const validation = await validateSymbol(symbol);
    if (!validation.valid) {
      throw new Error(validation.error);
    }

    // Validate limit price
    if (!limitPrice || limitPrice <= 0) {
      throw new Error('Limit price is required and must be greater than 0');
    }

    // Position mode should be set via UI toggle, not during trades
    // This avoids error -4067 when limit orders are open

    // Set leverage
    await setLeverage(symbol, leverage);

    // Set margin type
    await setMarginType(symbol, marginType);

    // Round limit price to tick size
    const roundedPrice = roundToTickSize(limitPrice, validation.filters);
    const pricePrecision = getPrecisionFromTickSize(validation.filters.price.tickSize);

    // Calculate quantity from notional and limit price
    const quantity = calculateQuantity(notional, limitPrice, validation.filters);
    const roundedQuantity = roundToStepSize(quantity, validation.filters);

    // Build order params
    const orderParams = {
      symbol: symbol.toUpperCase(),
      side: side,
      type: 'LIMIT',
      timeInForce: timeInForce,
      quantity: roundedQuantity.toString(),
      price: roundedPrice.toFixed(pricePrecision)
    };

    const isSpot = currentConfig.marketType === 'SPOT';
    const effectiveHedge = isSpot ? false : await getEffectiveHedgeModeForOrders(hedgeMode);

    // Spot orders do not accept futures-only params like positionSide/reduceOnly.
    if (!isSpot && effectiveHedge) {
      orderParams.positionSide = side === 'BUY' ? 'LONG' : 'SHORT';
    }

    if (!isSpot && reduceOnly) {
      orderParams.reduceOnly = 'true';
    }

    console.log('📝 Placing LIMIT order:', {
      symbol: orderParams.symbol,
      side: orderParams.side,
      price: orderParams.price,
      quantity: orderParams.quantity,
      timeInForce: orderParams.timeInForce,
      positionSide: orderParams.positionSide
    });

    // Place order
    const order = await signedRequest('POST', getOrderEndpoint(), orderParams);
    
    console.log('✅ LIMIT order placed:', {
      orderId: order.orderId,
      status: order.status,
      price: order.price
    });

    return {
      orderId: order.orderId,
      symbol: order.symbol,
      side: order.side,
      type: order.type,
      status: order.status,
      price: roundedPrice,
      origQty: order.origQty,
      executedQty: order.executedQty || '0',
      timeInForce: order.timeInForce
    };
  }

  /**
   * Wait for a LIMIT order to fill so protective orders can be placed from actual fill data.
   */
  async function waitForLimitOrderFill(symbol, orderId, fallbackPrice, timeoutMs = 120000, pollMs = 1000) {
    const deadline = Date.now() + timeoutMs;
    let lastOrder = null;

    while (Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, pollMs));

      try {
        const order = await signedRequest('GET', getOrderEndpoint(), {
          symbol: symbol.toUpperCase(),
          orderId
        });

        lastOrder = order;

        if (order.status === 'FILLED') {
          const executedQty = parseFloat(order.executedQty) || 0;
          let entryPrice = parseFloat(order.avgPrice);

          if ((!entryPrice || entryPrice === 0) && order.cumQuote && executedQty > 0) {
            entryPrice = parseFloat(order.cumQuote) / executedQty;
          }

          if (!entryPrice || entryPrice === 0) {
            entryPrice = parseFloat(order.price) || fallbackPrice;
          }

          return {
            filled: true,
            order,
            entryPrice,
            executedQty: executedQty || parseFloat(order.origQty) || 0
          };
        }

        if (order.status === 'CANCELED' || order.status === 'EXPIRED' || order.status === 'REJECTED') {
          break;
        }
      } catch (error) {
        console.warn('⚠️ Failed to poll LIMIT order status:', error.message);
      }
    }

    return {
      filled: false,
      order: lastOrder
    };
  }

  /**
   * Place a stop loss order using Algo Order API
   */
  async function placeStopLoss(params) {
    const {
      symbol,
      side,
      quantity,
      stopPrice,
      hedgeMode,
      positionSide
    } = params;

    const validation = await validateSymbol(symbol);
    const roundedStopPrice = roundToTickSize(stopPrice, validation.filters);
    const pricePrecision = getPrecisionFromTickSize(validation.filters.price.tickSize);
    const roundedQuantity = roundFloorToStepSize(quantity, validation.filters);

    const orderParams = {
      algoType: 'CONDITIONAL',
      symbol: symbol.toUpperCase(),
      side: side,
      type: 'STOP_MARKET',
      triggerPrice: roundedStopPrice.toFixed(pricePrecision),
      workingType: 'CONTRACT_PRICE',
      timeInForce: 'GTC',
      quantity: roundedQuantity.toString()
    };

    const effectiveHedge = await getEffectiveHedgeModeForOrders(hedgeMode);
    // For hedge mode, specify positionSide, otherwise use BOTH for one-way mode
    if (effectiveHedge && positionSide) {
      orderParams.positionSide = positionSide;
    } else {
      orderParams.positionSide = 'BOTH';
    }

    const prefix = getFuturesAlgoPrefix();
    return signedRequest('POST', `${prefix}/algoOrder`, orderParams);
  }

  /**
   * Place a trailing stop order using Algo Order API
   * Uses activatePrice (NOT activationPrice) — that's the Algo API parameter name
   */
  async function placeTrailingStop(params) {
    const {
      symbol,
      side,
      quantity,
      callbackRate,
      activationPrice,
      hedgeMode,
      positionSide
    } = params;

    // Validate callback rate (must be 0.1% increments).
    // Use tolerant integer math to avoid floating-point modulo issues (e.g. 0.3 % 0.1).
    const callbackTimes10 = Math.round(callbackRate * 10);
    const isValidCallbackIncrement = Math.abs(callbackRate * 10 - callbackTimes10) < 0.0001;
    if (!isValidCallbackIncrement || callbackRate < 0.1 || callbackRate > 5) {
      throw new Error('Callback rate must be between 0.1% and 5% in 0.1% increments');
    }

    const validation = await validateSymbol(symbol);
    const pricePrecision = getPrecisionFromTickSize(validation.filters.price.tickSize);
    const roundedQuantity = roundFloorToStepSize(quantity, validation.filters);

    console.log(`[Trailing Stop Order] quantity=${quantity} → rounded=${roundedQuantity}, callbackRate=${callbackRate}, activationPrice=${activationPrice}`);

    const orderParams = {
      algoType: 'CONDITIONAL',
      symbol: symbol.toUpperCase(),
      side: side,
      type: 'TRAILING_STOP_MARKET',
      callbackRate: callbackRate.toFixed(1),
      workingType: 'CONTRACT_PRICE',
      quantity: roundedQuantity.toString()
    };

    const effectiveHedge = await getEffectiveHedgeModeForOrders(hedgeMode);
    // For hedge mode, specify positionSide, otherwise use BOTH for one-way mode
    if (effectiveHedge && positionSide) {
      orderParams.positionSide = positionSide;
    } else {
      orderParams.positionSide = 'BOTH';
    }

    // Algo API uses "activatePrice" (not "activationPrice")
    if (Number.isFinite(activationPrice) && activationPrice > 0) {
      const roundedActivationPrice = roundToTickSize(activationPrice, validation.filters);
      orderParams.activatePrice = roundedActivationPrice.toFixed(pricePrecision);
    }

    const prefix = getFuturesAlgoPrefix();
    return signedRequest('POST', `${prefix}/algoOrder`, orderParams);
  }

  /**
   * Place a take profit order using Algo Order API
   */
  async function placeTakeProfit(params) {
    const {
      symbol,
      side,
      quantity,
      price,
      hedgeMode,
      positionSide
    } = params;

    const validation = await validateSymbol(symbol);
    const roundedPrice = roundToTickSize(price, validation.filters);
    const pricePrecision = getPrecisionFromTickSize(validation.filters.price.tickSize);
    const roundedQuantity = roundFloorToStepSize(quantity, validation.filters);

    const orderParams = {
      algoType: 'CONDITIONAL',
      symbol: symbol.toUpperCase(),
      side: side,
      type: 'TAKE_PROFIT_MARKET',
      triggerPrice: roundedPrice.toFixed(pricePrecision),
      workingType: 'CONTRACT_PRICE',
      timeInForce: 'GTC',
      quantity: roundedQuantity.toString()
    };

    const effectiveHedge = await getEffectiveHedgeModeForOrders(hedgeMode);
    // For hedge mode, specify positionSide, otherwise use BOTH for one-way mode
    if (effectiveHedge && positionSide) {
      orderParams.positionSide = positionSide;
      // Note: In hedge mode, positionSide already indicates reduce-only behavior
    } else {
      orderParams.positionSide = 'BOTH';
      orderParams.reduceOnly = 'true';  // Only use reduceOnly in one-way mode
    }

    const prefix = getFuturesAlgoPrefix();
    return signedRequest('POST', `${prefix}/algoOrder`, orderParams);
  }

  // ========================================================================
  // SPOT PROTECTIVE ORDERS
  // Spot uses /api/v3/order with STOP_LOSS / TAKE_PROFIT types
  // and /api/v3/orderList/* for atomic multi-order placement (OCO, OTO, OTOCO)
  // ========================================================================

  /**
   * Place a Spot stop-loss order via POST /api/v3/order
   * type: STOP_LOSS (market execution) or STOP_LOSS_LIMIT
   */
  async function placeSpotStopLoss(params) {
    const {
      symbol,
      side,
      quantity,
      stopPrice,
      useLimit = false,
      limitPrice
    } = params;

    const validation = await validateSymbol(symbol);
    const roundedStopPrice = roundToTickSize(stopPrice, validation.filters);
    const pricePrecision = getPrecisionFromTickSize(validation.filters.price.tickSize);
    const roundedQuantity = roundFloorToStepSize(quantity, validation.filters);

    const orderParams = {
      symbol: symbol.toUpperCase(),
      side: side,
      type: useLimit ? 'STOP_LOSS_LIMIT' : 'STOP_LOSS',
      quantity: roundedQuantity.toString(),
      stopPrice: roundedStopPrice.toFixed(pricePrecision)
    };

    if (useLimit) {
      const roundedLimitPrice = roundToTickSize(limitPrice || stopPrice, validation.filters);
      orderParams.price = roundedLimitPrice.toFixed(pricePrecision);
      orderParams.timeInForce = 'GTC';
    }

    console.log('📝 Placing Spot STOP_LOSS order:', orderParams);
    return signedRequest('POST', getOrderEndpoint(), orderParams);
  }

  /**
   * Place a Spot take-profit order via POST /api/v3/order
   * type: TAKE_PROFIT (market execution) or TAKE_PROFIT_LIMIT
   */
  async function placeSpotTakeProfit(params) {
    const {
      symbol,
      side,
      quantity,
      stopPrice,
      useLimit = false,
      limitPrice
    } = params;

    const validation = await validateSymbol(symbol);
    const roundedStopPrice = roundToTickSize(stopPrice, validation.filters);
    const pricePrecision = getPrecisionFromTickSize(validation.filters.price.tickSize);
    const roundedQuantity = roundFloorToStepSize(quantity, validation.filters);

    const orderParams = {
      symbol: symbol.toUpperCase(),
      side: side,
      type: useLimit ? 'TAKE_PROFIT_LIMIT' : 'TAKE_PROFIT',
      quantity: roundedQuantity.toString(),
      stopPrice: roundedStopPrice.toFixed(pricePrecision)
    };

    if (useLimit) {
      const roundedLimitPrice = roundToTickSize(limitPrice || stopPrice, validation.filters);
      orderParams.price = roundedLimitPrice.toFixed(pricePrecision);
      orderParams.timeInForce = 'GTC';
    }

    console.log('📝 Placing Spot TAKE_PROFIT order:', orderParams);
    return signedRequest('POST', getOrderEndpoint(), orderParams);
  }

  /**
   * Place a Spot OCO (SL + TP as a linked pair — one cancels the other)
   * Used after a MARKET entry is filled when BOTH SL and TP are needed.
   * POST /api/v3/orderList/oco
   *
   * Price rules:
   *   SELL-side OCO: abovePrice (TP) > last price > belowStopPrice (SL)
   *   BUY-side OCO:  belowPrice (TP) < last price < aboveStopPrice (SL)
   */
  async function placeSpotOCO(params) {
    const {
      symbol,
      side,         // closeSide (SELL for longs, BUY for shorts)
      quantity,
      stopLossPrice,
      takeProfitPrice,
      isLong
    } = params;

    const validation = await validateSymbol(symbol);
    const pricePrecision = getPrecisionFromTickSize(validation.filters.price.tickSize);
    const roundedQuantity = roundFloorToStepSize(quantity, validation.filters);
    const roundedSL = roundToTickSize(stopLossPrice, validation.filters);
    const roundedTP = roundToTickSize(takeProfitPrice, validation.filters);

    // For a SELL-side OCO (closing a long): TP is above, SL is below
    // For a BUY-side OCO (closing a short): SL is above, TP is below
    const orderParams = {
      symbol: symbol.toUpperCase(),
      side: side,
      quantity: roundedQuantity.toString()
    };

    if (isLong) {
      // Closing a long → SELL side
      // above = TAKE_PROFIT (trigger above current price)
      // below = STOP_LOSS (trigger below current price)
      orderParams.aboveType = 'TAKE_PROFIT';
      orderParams.aboveStopPrice = roundedTP.toFixed(pricePrecision);
      orderParams.belowType = 'STOP_LOSS';
      orderParams.belowStopPrice = roundedSL.toFixed(pricePrecision);
    } else {
      // Closing a short → BUY side
      // above = STOP_LOSS (trigger above current price)
      // below = TAKE_PROFIT (trigger below current price)
      orderParams.aboveType = 'STOP_LOSS';
      orderParams.aboveStopPrice = roundedSL.toFixed(pricePrecision);
      orderParams.belowType = 'TAKE_PROFIT';
      orderParams.belowStopPrice = roundedTP.toFixed(pricePrecision);
    }

    console.log('📝 Placing Spot OCO (SL+TP):', orderParams);
    return signedRequest('POST', '/api/v3/orderList/oco', orderParams);
  }

  /**
   * Place a Spot OTOCO — atomic LIMIT entry + SL + TP in one API call.
   * POST /api/v3/orderList/otoco
   *
   * Working order = LIMIT entry (goes on book immediately).
   * When it fills, Binance auto-places the pending OCO pair (SL + TP).
   * No polling required — strictly better than the futures approach.
   */
  async function placeSpotOTOCO(params) {
    const {
      symbol,
      entrySide,        // BUY or SELL
      entryPrice,
      entryQuantity,
      timeInForce = 'GTC',
      closeSide,        // opposite of entrySide
      stopLossPrice,
      takeProfitPrice,
      isLong
    } = params;

    const validation = await validateSymbol(symbol);
    const pricePrecision = getPrecisionFromTickSize(validation.filters.price.tickSize);
    const roundedEntryPrice = roundToTickSize(entryPrice, validation.filters);
    const roundedSL = roundToTickSize(stopLossPrice, validation.filters);
    const roundedTP = roundToTickSize(takeProfitPrice, validation.filters);
    // Entry quantity rounds UP (to meet min notional); protective qty rounds DOWN
    const entryQtyStr = roundToStepSize(entryQuantity, validation.filters).toString();
    const closeQtyStr = roundFloorToStepSize(entryQuantity, validation.filters).toString();

    const orderParams = {
      symbol: symbol.toUpperCase(),
      workingType: 'LIMIT',
      workingSide: entrySide,
      workingPrice: roundedEntryPrice.toFixed(pricePrecision),
      workingQuantity: entryQtyStr,
      workingTimeInForce: timeInForce,
      pendingSide: closeSide,
      pendingQuantity: closeQtyStr
    };

    if (isLong) {
      // Entry is BUY.  Protective close is SELL.
      // above = TAKE_PROFIT (trigger above entry)
      // below = STOP_LOSS  (trigger below entry)
      orderParams.pendingAboveType = 'TAKE_PROFIT';
      orderParams.pendingAboveStopPrice = roundedTP.toFixed(pricePrecision);
      orderParams.pendingBelowType = 'STOP_LOSS';
      orderParams.pendingBelowStopPrice = roundedSL.toFixed(pricePrecision);
    } else {
      // Entry is SELL.  Protective close is BUY.
      // above = STOP_LOSS  (trigger above entry)
      // below = TAKE_PROFIT (trigger below entry)
      orderParams.pendingAboveType = 'STOP_LOSS';
      orderParams.pendingAboveStopPrice = roundedSL.toFixed(pricePrecision);
      orderParams.pendingBelowType = 'TAKE_PROFIT';
      orderParams.pendingBelowStopPrice = roundedTP.toFixed(pricePrecision);
    }

    console.log('📝 Placing Spot OTOCO (LIMIT + SL + TP):', orderParams);
    return signedRequest('POST', '/api/v3/orderList/otoco', orderParams);
  }

  /**
   * Place a Spot OTO — atomic LIMIT entry + one pending protective order.
   * POST /api/v3/orderList/oto
   *
   * Used when only SL *or* only TP is configured (but not both).
   */
  async function placeSpotOTO(params) {
    const {
      symbol,
      entrySide,
      entryPrice,
      entryQuantity,
      timeInForce = 'GTC',
      pendingSide,
      pendingType,       // 'STOP_LOSS' or 'TAKE_PROFIT'
      pendingStopPrice
    } = params;

    const validation = await validateSymbol(symbol);
    const pricePrecision = getPrecisionFromTickSize(validation.filters.price.tickSize);
    const roundedEntryPrice = roundToTickSize(entryPrice, validation.filters);
    const roundedPendingPrice = roundToTickSize(pendingStopPrice, validation.filters);
    const entryQtyStr = roundToStepSize(entryQuantity, validation.filters).toString();
    const closeQtyStr = roundFloorToStepSize(entryQuantity, validation.filters).toString();

    const orderParams = {
      symbol: symbol.toUpperCase(),
      workingType: 'LIMIT',
      workingSide: entrySide,
      workingPrice: roundedEntryPrice.toFixed(pricePrecision),
      workingQuantity: entryQtyStr,
      workingTimeInForce: timeInForce,
      pendingSide: pendingSide,
      pendingType: pendingType,
      pendingStopPrice: roundedPendingPrice.toFixed(pricePrecision),
      pendingQuantity: closeQtyStr
    };

    console.log('📝 Placing Spot OTO (LIMIT + protective):', orderParams);
    return signedRequest('POST', '/api/v3/orderList/oto', orderParams);
  }

  // cancelAllOrders is defined below (comprehensive version with Spot support)

  /**
   * Get all open positions
   * Spot has no positions concept — returns empty array
   */
  async function getPositions() {
    if (currentConfig.marketType === 'SPOT') {
      return [];
    }
    if (currentConfig.marketType === 'COIN_FUTURES') {
      const positions = await signedRequest('GET', '/dapi/v1/positionRisk');
      return (positions || []).filter(p => parseFloat(p.positionAmt) !== 0);
    }
    const account = await signedRequest('GET', '/fapi/v2/account');
    return account.positions.filter(p => parseFloat(p.positionAmt) !== 0);
  }

  /**
   * Get all open orders
   */
  async function getOpenOrders(symbol = null) {
    const params = symbol ? { symbol } : {};
    const endpoint = getOpenOrdersEndpoint();
    return await signedRequest('GET', endpoint, params);
  }

  /**
   * Get open Algo orders (Stop Market, Take Profit Market, Trailing Stop)
   * These are placed via /fapi/v1/algoOrder and need separate API to fetch
   */
  async function getOpenAlgoOrders(symbol = null) {
    try {
      const params = symbol ? { symbol: symbol.toUpperCase() } : {};
      const prefix = getFuturesAlgoPrefix();
      const response = await signedRequest('GET', `${prefix}/openAlgoOrders`, params);
      // Response contains { orders: [...] } or just array
      return response.orders || response || [];
    } catch (error) {
      console.log('Error fetching algo orders:', error.message);
      return [];
    }
  }

  /**
   * Cancel a single Algo order by algoId
   */
  async function cancelAlgoOrder(symbol, algoId) {
    const prefix = getFuturesAlgoPrefix();
    return signedRequest('DELETE', `${prefix}/algoOrder`, {
      symbol: symbol.toUpperCase(),
      algoId: algoId.toString()
    });
  }

  /**
   * Cancel all algo orders for a specific symbol and position side
   * Used for mutual order cancellation (when TP fills, cancel SL, and vice versa)
   */
  async function cancelAlgoOrdersBySymbolAndPosition(symbol, positionSide) {
    try {
      const algoOrders = await getOpenAlgoOrders(symbol);
      const results = [];
      
      // Filter orders matching this position side
      const ordersToCancel = algoOrders.filter(order => {
        if (order.symbol !== symbol) return false;
        if (order.positionSide === positionSide) return true;
        // One-way futures: algo orders often use BOTH
        return order.positionSide === 'BOTH';
      });
      
      console.log(`📛 Cancelling ${ordersToCancel.length} algo orders for ${symbol} ${positionSide}`);
      
      for (const order of ordersToCancel) {
        try {
          const result = await cancelAlgoOrder(order.symbol, order.algoId);
          results.push({ 
            success: true, 
            algoId: order.algoId, 
            algoType: order.algoType 
          });
          console.log(`✅ Cancelled ${order.algoType} order ${order.algoId}`);
        } catch (error) {
          results.push({ 
            success: false, 
            algoId: order.algoId, 
            error: error.message 
          });
          console.log(`❌ Failed to cancel order ${order.algoId}: ${error.message}`);
        }
      }
      
      return results;
    } catch (error) {
      console.error('Error in cancelAlgoOrdersBySymbolAndPosition:', error);
      return [];
    }
  }

  /**
   * Cancel all open orders for a symbol or all symbols
   * Includes both basic orders AND conditional/algo orders (Stop, TP, Trailing)
   */
  async function cancelAllOrders(symbol = null) {
    const results = [];
    const isSpot = currentConfig.marketType === 'SPOT';
    
    // Step 1: Get all open regular orders first
    const openOrders = await getOpenOrders(symbol);
    console.log('Regular orders found:', openOrders.length, openOrders);
    
    // Step 2: Get all open algo orders (Futures only — Spot doesn't have algo orders)
    const algoOrders = isSpot ? [] : await getOpenAlgoOrders(symbol);
    if (!isSpot) console.log('Algo orders found:', algoOrders.length, algoOrders);
    
    // Get unique symbols from orders
    let symbols = symbol ? [symbol] : [...new Set([
      ...openOrders.map(o => o.symbol),
      ...algoOrders.map(o => o.symbol)
    ])];
    
    // Also include symbols from positions (for orders we might have missed)
    // Spot has no positions — getPositions() returns [] for Spot
    if (!symbol) {
      try {
        const positions = await getPositions();
        for (const pos of positions) {
          if (!symbols.includes(pos.symbol)) {
            symbols.push(pos.symbol);
          }
        }
      } catch (e) {
        console.log('Could not fetch positions for symbols');
      }
    }
    
    // Step 3: Cancel all ALGO orders first (Futures only)
    if (!isSpot) {
      for (const algoOrder of algoOrders) {
        try {
          const result = await cancelAlgoOrder(algoOrder.symbol, algoOrder.algoId);
          results.push({ 
            symbol: algoOrder.symbol, 
            type: 'algo', 
            algoId: algoOrder.algoId,
            algoType: algoOrder.algoType,
            success: true, 
            result 
          });
          console.log('Cancelled algo order:', algoOrder.algoId, algoOrder.algoType);
        } catch (error) {
          results.push({ 
            symbol: algoOrder.symbol, 
            type: 'algo',
            algoId: algoOrder.algoId,
            success: false, 
            error: error.message 
          });
          console.log('Failed to cancel algo order:', algoOrder.algoId, error.message);
        }
      }
    }
    
    // Step 4: Try bulk cancel for regular orders for each symbol
    const bulkCancelEndpoint = getAllOpenOrdersCancelEndpoint();
    for (const sym of symbols) {
      try {
        const result = await signedRequest('DELETE', bulkCancelEndpoint, { symbol: sym });
        results.push({ symbol: sym, type: 'bulk-regular', success: true, result });
      } catch (error) {
        // -2011 means no orders - that's OK
        if (!error.message?.includes('-2011')) {
          results.push({ symbol: sym, type: 'bulk-regular', success: false, error: error.message });
        }
      }
    }
    
    // Step 5: Check if any regular orders remain and cancel individually
    const remainingOrders = await getOpenOrders(symbol);
    
    for (const order of remainingOrders) {
      try {
        const result = await signedRequest('DELETE', getOrderEndpoint(), { 
          symbol: order.symbol, 
          orderId: order.orderId 
        });
        results.push({ 
          symbol: order.symbol, 
          type: 'individual', 
          orderId: order.orderId,
          success: true, 
          result 
        });
      } catch (error) {
        results.push({ 
          symbol: order.symbol, 
          type: 'individual',
          orderId: order.orderId,
          success: false, 
          error: error.message 
        });
      }
    }
    
    return results;
  }

  /**
   * Cancel all limit orders (LIMIT, STOP, TAKE_PROFIT) for a specific position side
   * @param {string} positionSide - 'LONG' or 'SHORT'
   * @returns Cancellation results
   */
  async function cancelLimitOrdersByPositionSide(positionSide) {
    const results = {
      regularOrders: [],
      algoOrders: [],
      summary: { regularCanceled: 0, algoCanceled: 0, errors: 0 }
    };

    try {
      // Spot: no positionSide — map LONG → BUY-side orders, SHORT → SELL-side
      if (currentConfig.marketType === 'SPOT') {
        const allOrders = await getOpenOrders();
        const spotOrderSide = positionSide === 'LONG' ? 'BUY' : 'SELL';
        const spotTypes = ['LIMIT', 'STOP_LOSS_LIMIT', 'TAKE_PROFIT_LIMIT', 'STOP_LOSS', 'TAKE_PROFIT'];
        const filteredSpot = allOrders.filter(
          o => o.side === spotOrderSide && spotTypes.includes(o.type)
        );
        console.log(`Found ${filteredSpot.length} spot orders for ${spotOrderSide} side`);
        for (const order of filteredSpot) {
          try {
            const result = await signedRequest('DELETE', getOrderEndpoint(), {
              symbol: order.symbol,
              orderId: order.orderId
            });
            results.regularOrders.push({
              symbol: order.symbol,
              orderId: order.orderId,
              type: order.type,
              success: true,
              result
            });
            results.summary.regularCanceled++;
          } catch (error) {
            results.regularOrders.push({
              symbol: order.symbol,
              orderId: order.orderId,
              type: order.type,
              success: false,
              error: error.message
            });
            results.summary.errors++;
          }
        }
        return results;
      }

      // STEP 1: Get all open regular orders (LIMIT orders)
      const allOrders = await getOpenOrders();
      
      // Filter by position side and limit order types
      const filteredOrders = allOrders.filter(order => {
        const matchesPositionSide = order.positionSide === positionSide || 
                                     (order.positionSide === 'BOTH' && positionSide);
        const isLimitType = ['LIMIT', 'STOP', 'TAKE_PROFIT', 'STOP_MARKET', 'TAKE_PROFIT_MARKET'].includes(order.type);
        return matchesPositionSide && isLimitType;
      });

      console.log(`Found ${filteredOrders.length} limit orders for ${positionSide} positions`);

      // Cancel each filtered order
      for (const order of filteredOrders) {
        try {
          const result = await signedRequest('DELETE', getOrderEndpoint(), {
            symbol: order.symbol,
            orderId: order.orderId
          });
          results.regularOrders.push({
            symbol: order.symbol,
            orderId: order.orderId,
            type: order.type,
            success: true,
            result
          });
          results.summary.regularCanceled++;
        } catch (error) {
          results.regularOrders.push({
            symbol: order.symbol,
            orderId: order.orderId,
            type: order.type,
            success: false,
            error: error.message
          });
          results.summary.errors++;
        }
      }

      // STEP 2: Get all algo orders (Trailing Stops, Algo SL/TP) — Futures only
      if (currentConfig.marketType !== 'SPOT') {
        const allAlgoOrders = await getOpenAlgoOrders();
        
        // Filter algo orders by position side (one-way uses BOTH)
        const filteredAlgoOrders = allAlgoOrders.filter(order => {
          return order.positionSide === positionSide || order.positionSide === 'BOTH';
        });

        console.log(`Found ${filteredAlgoOrders.length} algo orders for ${positionSide} positions`);

        // Cancel each filtered algo order
        for (const algoOrder of filteredAlgoOrders) {
          try {
            const prefix = getFuturesAlgoPrefix();
            const result = await signedRequest('DELETE', `${prefix}/algoOrder`, {
              symbol: algoOrder.symbol,
              algoId: algoOrder.algoId.toString()
            });
            results.algoOrders.push({
              symbol: algoOrder.symbol,
              algoId: algoOrder.algoId,
              algoType: algoOrder.algoType,
              success: true,
              result
            });
            results.summary.algoCanceled++;
          } catch (error) {
            results.algoOrders.push({
              symbol: algoOrder.symbol,
              algoId: algoOrder.algoId,
              algoType: algoOrder.algoType,
              success: false,
              error: error.message
            });
            results.summary.errors++;
          }
        }
      }

    } catch (error) {
      console.error(`Error canceling ${positionSide} limit orders:`, error);
      results.summary.errors++;
    }

    return results;
  }

  /**
   * Close all positions, orders, and trailing stops
   * This is a complete cleanup function
   * In HEDGE mode: closes LONGs first, then SHORTs
   * Properly includes positionSide parameter required for hedge mode
   * Cancels BOTH regular orders AND algo orders (conditional orders)
   * CRITICAL: Closes positions FIRST for fastest execution, then cancels remaining orders
   */
  async function closeAllPositions() {
    const results = {
      positions: [],
      orders: [],
      algoOrders: [],
      summary: { positionsClosed: 0, ordersCanceled: 0, algoOrdersCanceled: 0, errors: 0 }
    };

    // STEP 1: Get all open positions and close them IMMEDIATELY (PRIORITY)
    const positions = await getPositions();
    
    // Separate LONG and SHORT positions
    const longPositions = positions.filter(p => parseFloat(p.positionAmt) > 0);
    const shortPositions = positions.filter(p => parseFloat(p.positionAmt) < 0);
    
    // Close LONG positions first (sell to close)
    for (const position of longPositions) {
      const quantity = Math.abs(parseFloat(position.positionAmt));
      
      try {
        const orderParams = {
          symbol: position.symbol,
          side: 'SELL',
          type: 'MARKET',
          quantity: quantity.toString()
        };
        
        // In Hedge mode: use positionSide (reduceOnly not allowed with positionSide)
        // In One-way mode: use reduceOnly
        if (position.positionSide && position.positionSide !== 'BOTH') {
          orderParams.positionSide = position.positionSide; // 'LONG'
        } else {
          orderParams.reduceOnly = 'true';
        }
        
        const result = await signedRequest('POST', getOrderEndpoint(), orderParams);
        results.positions.push({ 
          symbol: position.symbol, 
          side: 'LONG',
          success: true, 
          order: result 
        });
        results.summary.positionsClosed++;
      } catch (error) {
        results.positions.push({ 
          symbol: position.symbol, 
          side: 'LONG',
          success: false, 
          error: error.message 
        });
        results.summary.errors++;
      }
    }
    
    // Close SHORT positions (buy to close)
    for (const position of shortPositions) {
      const quantity = Math.abs(parseFloat(position.positionAmt));
      
      try {
        const orderParams = {
          symbol: position.symbol,
          side: 'BUY',
          type: 'MARKET',
          quantity: quantity.toString()
        };
        
        // In Hedge mode: use positionSide (reduceOnly not allowed with positionSide)
        // In One-way mode: use reduceOnly
        if (position.positionSide && position.positionSide !== 'BOTH') {
          orderParams.positionSide = position.positionSide; // 'SHORT'
        } else {
          orderParams.reduceOnly = 'true';
        }
        
        const result = await signedRequest('POST', getOrderEndpoint(), orderParams);
        results.positions.push({ 
          symbol: position.symbol, 
          side: 'SHORT',
          success: true, 
          order: result 
        });
        results.summary.positionsClosed++;
      } catch (error) {
        results.positions.push({ 
          symbol: position.symbol, 
          side: 'SHORT',
          success: false, 
          error: error.message 
        });
        results.summary.errors++;
      }
    }

    // STEP 2: Now cancel remaining open orders (stop losses, take profits, etc.)
    try {
      // Get count of regular orders before canceling
      const regularOrdersBefore = await getOpenOrders();
      console.log('Regular orders before cancel:', regularOrdersBefore.length, regularOrdersBefore);
      
      // Get count of algo orders before canceling
      const algoOrdersBefore = await getOpenAlgoOrders();
      console.log('Algo orders before cancel:', algoOrdersBefore.length, algoOrdersBefore);
      
      // Cancel all orders (both regular and algo)
      const orderResults = await cancelAllOrders();
      results.orders = orderResults;
      
      // Count successful cancellations by type
      const algoResults = orderResults.filter(r => r.type === 'algo');
      const regularResults = orderResults.filter(r => r.type !== 'algo');
      
      results.summary.algoOrdersCanceled = algoResults.filter(r => r.success).length;
      results.summary.ordersCanceled = regularResults.filter(r => r.success).length;
      results.summary.errors += orderResults.filter(r => !r.success).length;
      
      console.log('Order cancellation results:', {
        algoOrdersCanceled: results.summary.algoOrdersCanceled,
        regularOrdersCanceled: results.summary.ordersCanceled,
        errors: results.summary.errors
      });
    } catch (error) {
      console.error('Error canceling orders:', error);
    }

    return results;
  }

  /**
   * Calculate base trading fee with leverage impact
   * Base fee: 0.1% per trade, multiplied by leverage for effective fee on account
   * Example: 10x leverage = 0.1% * 10 = 1% effective fee on account
   */
  function calculateEffectiveFee(leverage, baseFee = 0.1) {
    return baseFee * leverage;
  }

  /**
   * Calculate leverage-adjusted stop loss percentage
   * The initial stop loss percentage must be divided by leverage for price movement
   * Example: With 10x leverage, 4% stop loss = 4% ÷ 10 = 0.4% price movement
   * Note: Uses Math.abs() to handle both positive and negative user inputs
   */
  function calculateLeverageAdjustedStopLoss(stopLossPct, leverage) {
    return Math.abs(stopLossPct) / leverage;
  }

  /**
   * Calculate stop price based on entry, percentage, and direction
   * For LONG: stop below entry, For SHORT: stop above entry
   * Note: Uses Math.abs() to handle both positive and negative user inputs
   */
  function calculateStopPrice(entryPrice, percentage, isLong) {
    const absPercentage = Math.abs(percentage);
    if (isLong) {
      // Long position: stop loss placed below entry
      return entryPrice * (1 - absPercentage / 100);
    } else {
      // Short position: stop loss placed above entry
      return entryPrice * (1 + absPercentage / 100);
    }
  }

  /**
   * Calculate take profit price based on entry, percentage, leverage, and direction
   * For LONG: TP above entry, For SHORT: TP below entry
   * Percentage is divided by leverage for actual price movement
   * Example: 2% TP with 10x leverage = 0.2% price movement
   * Note: Uses Math.abs() to handle both positive and negative user inputs
   */
  function calculateTakeProfitPrice(entryPrice, percentage, leverage, isLong) {
    const absPercentage = Math.abs(percentage);
    // Divide by leverage to get actual price movement percentage
    const leverageAdjustedPct = absPercentage / leverage;
    
    if (isLong) {
      // Long position: take profit placed above entry
      return entryPrice * (1 + leverageAdjustedPct / 100);
    } else {
      // Short position: take profit placed below entry
      return entryPrice * (1 - leverageAdjustedPct / 100);
    }
  }

  /**
   * Execute a complete trade with stop loss and take profit
   * 
   * Logic Implementation:
   * 1. Initial Stop Loss (4% default) - DIVIDED BY LEVERAGE for actual price stop
   *    - Entry $75,000 with 10x: effective 0.4% price move = stop at $74,700 for LONG
   * 
   * 2. Market Stop Levels (Dynamic Stop Loss Adjustment)
   *    - When profit reaches trigger %, move stop loss to new % from entry
   *    - Example: At 2% profit, move stop loss from 4% to 3%
   * 
   * 3. Trailing Stop Loss
   *    - Activation: When profit reaches activation % (e.g., 3%)
   *    - Callback Rate: Trails peak price by callback % (NOT affected by leverage)
   *    - If price reverses by callback %, position closes
   * 
   * 4. Breakeven Protection
   *    - When any Take Profit is hit, stop loss moves to entry price
   *    - Guarantees no loss on remaining position
   * 
   * 5. Fee Protection
   *    - Base fee 0.1%, with leverage: fee * leverage = effective % on account
   *    - 10x leverage = 1% effective fee impact
   * 
   * 6. Take Profit
   *    - Multiple levels with target % and close % of position
   */
  async function executeTrade(params) {
    const {
      action, // 'LONG' or 'SHORT'
      symbol,
      notional,
      leverage,
      marginType,
      hedgeMode,
      orderType = 'MARKET',
      limitPrice,
      timeInForce = 'GTC',
      stopLoss,
      trailingStop,
      takeProfit,
      slippage = 0.1
    } = params;

    const isLong = action === 'LONG';
    const isSpotMarket = currentConfig.marketType === 'SPOT';
    /** Spot has no leverage — never divide SL/TP % by futures leverage */
    const effectiveLeverage = isSpotMarket ? 1 : leverage;
    const side = isLong ? 'BUY' : 'SELL';
    const closeSide = isLong ? 'SELL' : 'BUY';
    const positionSide = isLong ? 'LONG' : 'SHORT';

    const results = {
      entry: null,
      stopLossOrders: [],
      trailingStopOrders: [],
      takeProfitOrders: [],
      marketStopLevels: [],
      breakevenProtection: null,
      feeProtection: null,
      calculations: {},
      errors: []
    };

    try {
      let entryPrice;
      let quantity;

      // Place entry order (MARKET or LIMIT based on orderType)
      if (orderType === 'LIMIT') {
        if (!limitPrice) {
          throw new Error('Limit price is required for LIMIT orders');
        }

        // --- Spot LIMIT: use OTOCO/OTO for atomic entry+protective orders ---
        if (isSpotMarket) {
          const validation = await validateSymbol(symbol);

          // Pre-calculate SL price (if configured)
          let spotSLPrice = null;
          if (stopLoss?.enabled && stopLoss.initialStopLossEnabled && stopLoss.initialStopLoss) {
            const isPrice = stopLoss.initialStopLoss.type === 'price';
            const inputVal = extractValue(stopLoss.initialStopLoss);
            if (isPrice) {
              spotSLPrice = inputVal;
            } else {
              const adjustedPct = calculateLeverageAdjustedStopLoss(inputVal, effectiveLeverage);
              spotSLPrice = calculateStopPrice(limitPrice, adjustedPct, isLong);
            }
          }

          // Pre-calculate first TP price (if configured — OTOCO supports only 1 TP level)
          let spotTPPrice = null;
          let spotTPQuantityRatio = 1; // fraction of position for this TP level
          const tpLevels = takeProfit?.enabled && takeProfit.levels?.length > 0 ? takeProfit.levels : [];
          if (tpLevels.length > 0) {
            const firstLevel = tpLevels[0];
            const targetData = firstLevel.target || firstLevel.targetPct;
            const isTargetPrice = targetData && targetData.type === 'price';
            const targetVal = extractValue(targetData);
            if (isTargetPrice) {
              spotTPPrice = targetVal;
            } else {
              spotTPPrice = calculateTakeProfitPrice(limitPrice, targetVal, effectiveLeverage, isLong);
            }
            spotTPQuantityRatio = (firstLevel.closePct || 100) / 100;
          }

          const entryQuantity = calculateQuantity(notional, limitPrice, validation.filters);

          if (spotSLPrice && spotTPPrice && tpLevels.length === 1 && Math.abs(spotTPQuantityRatio - 1) < 0.001) {
            // OTOCO: LIMIT entry + SL + TP atomically (one API call, no polling)
            console.log('📝 Spot LIMIT: Using OTOCO (entry + SL + TP atomically)');
            const otocoResult = await placeSpotOTOCO({
              symbol,
              entrySide: side,
              entryPrice: limitPrice,
              entryQuantity,
              timeInForce,
              closeSide,
              stopLossPrice: spotSLPrice,
              takeProfitPrice: spotTPPrice,
              isLong
            });

            // Parse OTOCO response
            const workingOrder = otocoResult.orderReports?.[0] || {};
            results.entry = {
              orderId: workingOrder.orderId,
              symbol: workingOrder.symbol,
              side: workingOrder.side,
              type: workingOrder.type,
              status: workingOrder.status,
              price: parseFloat(workingOrder.price) || limitPrice,
              origQty: workingOrder.origQty,
              executedQty: workingOrder.executedQty || '0',
              timeInForce: workingOrder.timeInForce,
              orderListId: otocoResult.orderListId
            };
            results.calculations = {
              entryPrice: limitPrice,
              quantity: entryQuantity,
              leverage: effectiveLeverage,
              effectiveFee: calculateEffectiveFee(effectiveLeverage),
              isLong
            };

            // The SL and TP are pending — they activate when the LIMIT fills
            if (otocoResult.orderReports?.[1]) {
              results.stopLossOrders.push({
                ...otocoResult.orderReports[1],
                type: 'initial',
                stopPrice: spotSLPrice,
                source: 'otoco_pending'
              });
            }
            if (otocoResult.orderReports?.[2]) {
              results.takeProfitOrders.push({
                ...otocoResult.orderReports[2],
                targetPrice: spotTPPrice,
                source: 'otoco_pending'
              });
            }

            results.spotAtomicOrder = true;
            return results;

          } else if (spotSLPrice && !spotTPPrice) {
            // OTO: LIMIT entry + SL only
            console.log('📝 Spot LIMIT: Using OTO (entry + SL)');
            const otoResult = await placeSpotOTO({
              symbol,
              entrySide: side,
              entryPrice: limitPrice,
              entryQuantity,
              timeInForce,
              pendingSide: closeSide,
              pendingType: 'STOP_LOSS',
              pendingStopPrice: spotSLPrice
            });

            const workingOrder = otoResult.orderReports?.[0] || {};
            results.entry = {
              orderId: workingOrder.orderId,
              symbol: workingOrder.symbol,
              side: workingOrder.side,
              type: workingOrder.type,
              status: workingOrder.status,
              price: parseFloat(workingOrder.price) || limitPrice,
              origQty: workingOrder.origQty,
              executedQty: workingOrder.executedQty || '0',
              timeInForce: workingOrder.timeInForce,
              orderListId: otoResult.orderListId
            };
            results.calculations = {
              entryPrice: limitPrice,
              quantity: entryQuantity,
              leverage: effectiveLeverage,
              effectiveFee: calculateEffectiveFee(effectiveLeverage),
              isLong
            };

            if (otoResult.orderReports?.[1]) {
              results.stopLossOrders.push({
                ...otoResult.orderReports[1],
                type: 'initial',
                stopPrice: spotSLPrice,
                source: 'oto_pending'
              });
            }

            results.spotAtomicOrder = true;
            return results;

          } else if (!spotSLPrice && spotTPPrice && tpLevels.length === 1 && Math.abs(spotTPQuantityRatio - 1) < 0.001) {
            // OTO: LIMIT entry + TP only
            console.log('📝 Spot LIMIT: Using OTO (entry + TP)');
            const otoResult = await placeSpotOTO({
              symbol,
              entrySide: side,
              entryPrice: limitPrice,
              entryQuantity,
              timeInForce,
              pendingSide: closeSide,
              pendingType: 'TAKE_PROFIT',
              pendingStopPrice: spotTPPrice
            });

            const workingOrder = otoResult.orderReports?.[0] || {};
            results.entry = {
              orderId: workingOrder.orderId,
              symbol: workingOrder.symbol,
              side: workingOrder.side,
              type: workingOrder.type,
              status: workingOrder.status,
              price: parseFloat(workingOrder.price) || limitPrice,
              origQty: workingOrder.origQty,
              executedQty: workingOrder.executedQty || '0',
              timeInForce: workingOrder.timeInForce,
              orderListId: otoResult.orderListId
            };
            results.calculations = {
              entryPrice: limitPrice,
              quantity: entryQuantity,
              leverage: effectiveLeverage,
              effectiveFee: calculateEffectiveFee(effectiveLeverage),
              isLong
            };

            if (otoResult.orderReports?.[1]) {
              results.takeProfitOrders.push({
                ...otoResult.orderReports[1],
                targetPrice: spotTPPrice,
                source: 'oto_pending'
              });
            }

            results.spotAtomicOrder = true;
            return results;
          }
          // else: Fall through to the standard LIMIT + poll + individual orders path
          // This handles: no protective orders, multiple TP levels, or partial close TP
          console.log('📝 Spot LIMIT: Using standard flow (LIMIT + wait + individual protective orders)');
        }

        results.entry = await placeLimitOrder({
          symbol,
          side,
          notional,
          limitPrice,
          leverage,
          marginType,
          hedgeMode,
          timeInForce
        });

        // Wait briefly for fill so we can place SL/TP/trailing for limit entries too.
        const fillInfo = await waitForLimitOrderFill(symbol, results.entry.orderId, limitPrice);

        if (!fillInfo.filled) {
          console.log('⏳ LIMIT order still pending fill; protective orders will be skipped for now.');

          results.pendingProtectiveOrders = true;
          results.calculations = {
            entryPrice: limitPrice,
            quantity: parseFloat(results.entry.origQty),
            leverage: effectiveLeverage,
            effectiveFee: calculateEffectiveFee(effectiveLeverage),
            isLong
          };

          if (fillInfo.order?.status) {
            results.entry.status = fillInfo.order.status;
          }

          return results;
        }

        results.entry = {
          ...results.entry,
          status: fillInfo.order?.status || 'FILLED',
          price: fillInfo.entryPrice,
          executedQty: String(fillInfo.executedQty)
        };

        entryPrice = fillInfo.entryPrice;
        quantity = fillInfo.executedQty;

        console.log('✅ LIMIT order filled; placing protective orders now.', {
          entryPrice,
          quantity
        });
      } else {
        // Default: MARKET order
        results.entry = await placeMarketOrder({
          symbol,
          side,
          notional,
          leverage,
          marginType,
          hedgeMode
        });

        entryPrice = parseFloat(results.entry.price);
        quantity = parseFloat(results.entry.executedQty);
      }
      
      // Continue with SL/TP placement (for MARKET or FILLED LIMIT)
      
      console.log('🎯 Entry filled - Using price for SL/TP calculations:', entryPrice);
      console.log('📊 Quantity:', quantity, '| Leverage (effective):', effectiveLeverage, '| Side:', side);
      
      // Validate we have valid entry price and quantity before placing conditional orders
      if (!entryPrice || entryPrice <= 0) {
        throw new Error(`Invalid entry price: ${entryPrice}. Cannot place stop loss/take profit orders.`);
      }
      
      if (!quantity || quantity <= 0) {
        // Try to get quantity from origQty as fallback
        quantity = parseFloat(results.entry.origQty) || parseFloat(results.entry.quantity);
        if (!quantity || quantity <= 0) {
          throw new Error(`Invalid quantity: ${quantity}. Cannot place stop loss/take profit orders.`);
        }
      }

      // Store calculation details for debugging/display
      results.calculations = {
        entryPrice,
        quantity,
        leverage,
        effectiveLeverage,
        effectiveFee: calculateEffectiveFee(effectiveLeverage),
        isLong
      };

      if (isSpotMarket) {
        console.log('📊 Spot market — using Spot order API for protective orders');
      }

      /** Spot MARKET + full SL + single full TP → one OCO (linked) so Binance accepts the pair */
      let usedSpotMarketOCO = false;
      if (isSpotMarket && orderType === 'MARKET') {
        const slReady = stopLoss?.enabled && stopLoss.initialStopLossEnabled && stopLoss.initialStopLoss;
        const tpReady = takeProfit?.enabled && takeProfit.levels?.length === 1 &&
          (takeProfit.levels[0].closePct || 100) >= 99.9;
        if (slReady && tpReady) {
          try {
            const isPriceSL = stopLoss.initialStopLoss.type === 'price';
            const inputSL = extractValue(stopLoss.initialStopLoss);
            let spotSLPrice;
            if (isPriceSL) {
              spotSLPrice = inputSL;
            } else {
              const adj = calculateLeverageAdjustedStopLoss(inputSL, effectiveLeverage);
              spotSLPrice = calculateStopPrice(entryPrice, adj, isLong);
            }
            const lvl = takeProfit.levels[0];
            const targetData = lvl.target || lvl.targetPct;
            const isTPPrice = targetData && targetData.type === 'price';
            const targetVal = extractValue(targetData);
            let spotTPPrice;
            if (isTPPrice) {
              spotTPPrice = targetVal;
            } else {
              spotTPPrice = calculateTakeProfitPrice(entryPrice, targetVal, effectiveLeverage, isLong);
            }
            const ocoRes = await placeSpotOCO({
              symbol,
              side: closeSide,
              quantity,
              stopLossPrice: spotSLPrice,
              takeProfitPrice: spotTPPrice,
              isLong
            });
            const reps = ocoRes.orderReports || [];
            if (reps[0]) {
              results.stopLossOrders.push({ ...reps[0], type: 'initial', stopPrice: spotSLPrice, source: 'spot_oco' });
            }
            if (reps[1]) {
              results.takeProfitOrders.push({ ...reps[1], targetPrice: spotTPPrice, source: 'spot_oco' });
            }
            usedSpotMarketOCO = true;
          } catch (e) {
            console.error('Spot OCO failed, falling back to individual orders:', e.message);
            results.errors.push({ type: 'spotOCO', error: e.message });
          }
        }
      }

      // ===== 1. INITIAL STOP LOSS =====
      // Initial stop loss percentage is divided by leverage for actual price stop
      // Example: 4% stop loss with 10x leverage = 0.4% price movement
      // OR if price type is selected, use exact price for stop loss
      if (!usedSpotMarketOCO && stopLoss && stopLoss.enabled && stopLoss.initialStopLossEnabled && stopLoss.initialStopLoss) {
        try {
          let stopPrice;
          let calculationDetails;
          
          // Check if user specified exact price or percentage
          const isPrice = stopLoss.initialStopLoss.type === 'price';
          const inputValue = extractValue(stopLoss.initialStopLoss);
          
          if (isPrice) {
            // User specified exact price - use it directly for the stop loss order
            stopPrice = inputValue;
            calculationDetails = {
              inputType: 'price',
              inputPrice: inputValue,
              stopPrice: stopPrice,
              source: 'user_price_input'
            };
            console.log('🎯 Initial Stop Loss: Using user-specified price:', stopPrice);
          } else {
            // User specified percentage - apply leverage adjustment
            const initialStopLossPct = inputValue;
            
            // Calculate leverage-adjusted stop loss percentage for PRICE movement
            const leverageAdjustedSL = calculateLeverageAdjustedStopLoss(
              initialStopLossPct,
              effectiveLeverage
            );
            
            stopPrice = calculateStopPrice(entryPrice, leverageAdjustedSL, isLong);
            calculationDetails = {
              inputType: 'percentage',
              inputPercentage: initialStopLossPct,
              leverageAdjustedPercentage: leverageAdjustedSL,
              stopPrice: stopPrice,
              source: 'user_percentage_input'
            };
            console.log('🎯 Initial Stop Loss: Calculated from percentage:', initialStopLossPct + '%', '→', stopPrice);
          }

          results.calculations.initialStopLoss = calculationDetails;

          const slOrder = isSpotMarket
            ? await placeSpotStopLoss({
                symbol,
                side: closeSide,
                quantity,
                stopPrice
              })
            : await placeStopLoss({
                symbol,
                side: closeSide,
                quantity,
                stopPrice,
                hedgeMode,
                positionSide
              });
          results.stopLossOrders.push({
            ...slOrder,
            type: 'initial',
            ...calculationDetails,
            source: 'user_input'
          });
        } catch (error) {
          results.errors.push({ type: 'initialStopLoss', error: error.message });
        }
      }

      // ===== 2. MARKET STOP LEVELS (Dynamic Stop Loss Adjustment) =====
      // These are triggers for adjusting stop loss as profit increases
      // When profit reaches triggerPct, the stop loss moves to newStopPct (locking in profit)
      // For LONG: new stop is ABOVE entry to lock profit
      // For SHORT: new stop is BELOW entry to lock profit
      // Note: Uses Math.abs() to handle both positive and negative user inputs
      if (!usedSpotMarketOCO && stopLoss && stopLoss.levelsEnabled && stopLoss.levels && stopLoss.levels.length > 0) {
        results.marketStopLevels = stopLoss.levels.map(level => {
          // Determine if trigger and newStop are price or percentage based
          const triggerData = level.trigger || level.triggerPct;
          const newStopData = level.newStop || level.newStopPct;
          
          const isTriggerPrice = triggerData && triggerData.type === 'price';
          const isNewStopPrice = newStopData && newStopData.type === 'price';
          
          const triggerValue = extractValue(triggerData);
          const newStopValue = extractValue(newStopData);
          
          // Calculate trigger price
          let triggerPrice;
          if (isTriggerPrice) {
            triggerPrice = triggerValue;
          } else {
            triggerPrice = calculateTakeProfitPrice(entryPrice, triggerValue, effectiveLeverage, isLong);
          }
          
          // Calculate new stop price
          let newStopPrice;
          if (isNewStopPrice) {
            newStopPrice = newStopValue;
          } else {
            const leverageAdjustedNewStop = calculateLeverageAdjustedStopLoss(newStopValue, effectiveLeverage);
            newStopPrice = calculateTakeProfitPrice(entryPrice, leverageAdjustedNewStop, effectiveLeverage, isLong);
          }

          return {
            triggerPct: isTriggerPrice ? null : Math.abs(triggerValue),
            triggerPrice,
            newStopPct: isNewStopPrice ? null : Math.abs(newStopValue),
            newStopPrice,
            status: 'pending' // Will be updated by position monitor
          };
        });
      }

      // ===== 3. TRAILING STOP LOSS =====
      // Activation: When profit reaches activationPct % or specific price
      // Callback Rate: Trails peak price by callbackRate % (NOT affected by leverage)
      // This is a PRICE percentage, not account percentage
      // Note: Uses Math.abs() to handle both positive and negative user inputs
      // Special Case: If profitPct is 0 or blank, trailing stop activates IMMEDIATELY
      // NOTE: Spot does NOT support TRAILING_STOP_MARKET — only available on Futures
      if (trailingStop && trailingStop.enabled && trailingStop.levels && trailingStop.levels.length > 0) {
        if (isSpotMarket) {
          console.warn('⚠️ Trailing stop is not supported on Spot. Skipping trailing stop levels.');
          results.errors.push({ type: 'trailingStop', error: 'Trailing stop is not supported on Spot market. Use Futures for trailing stop functionality.' });
        } else {
        for (const level of trailingStop.levels) {
          try {
            // Extract values - handle both old format and new format from popup
            const activationData = level.activation || level.profitPct;
            const callbackData = level.callback || level.callbackRate;
            
            const isActivationPrice = activationData && activationData.type === 'price';
            const isCallbackPrice = callbackData && callbackData.type === 'price';
            
            const activationValue = extractValue(activationData);
            const callbackValue = extractValue(callbackData);
            
            // Callback rate is the trailing distance - NOT adjusted by leverage
            // For price type, this would be an absolute price difference (less common)
            // For percentage type, this is the retracement % from peak
            const callbackRate = Math.abs(callbackValue);
            
            // Activation: Binance requires activation price (does not support 0% / immediate)
            // Minimum 0.1% activation profit enforced
            let activationPrice = null;
            const profitPct = Math.max(Math.abs(activationValue) || 0.1, 0.1);
            
            if (isActivationPrice) {
              // User specified exact activation price
              activationPrice = activationValue;
              console.log(`[Trailing Stop] Activation at exact price: ${activationPrice}`);
            } else {
              // Activation price is where trailing stop becomes active
              // This profit % IS divided by leverage for actual price movement
              // Example: 1% PNL with 10x leverage = 0.1% price movement
              activationPrice = calculateTakeProfitPrice(
                entryPrice,
                profitPct,
                leverage,
                isLong
              );
              
              const expectedPriceMovePct = profitPct / leverage;
              console.log(`[Trailing Stop] Activation at ${profitPct}% PNL (${expectedPriceMovePct.toFixed(2)}% price): ${entryPrice} → ${activationPrice.toFixed(8)}`);
            }

            results.calculations.trailingStop = results.calculations.trailingStop || [];
            results.calculations.trailingStop.push({
              activationProfitPct: profitPct,
              activationPrice: activationPrice,
              callbackRate: callbackRate,
              expectedPriceMovePct: `${(profitPct / leverage).toFixed(2)}%`,
              note: 'Activation profit % is PNL (ROI), divided by leverage for price movement. Callback rate is price-based, NOT leverage-adjusted'
            });

            const tsOrder = await placeTrailingStop({
              symbol,
              side: closeSide,
              quantity,
              callbackRate: callbackRate,
              activationPrice,
              hedgeMode,
              positionSide
            });
            results.trailingStopOrders.push({
              ...tsOrder,
              activationProfitPct: profitPct,
              callbackRate: callbackRate
            });
          } catch (error) {
            console.error(`❌ Trailing Stop Level failed:`, error.message, error.code || '');
            results.errors.push({ type: 'trailingStop', error: error.message });
          }
        }
        } // end else (non-Spot trailing stop)
      }

      // ===== 4. BREAKEVEN PROTECTION =====
      // When any Take Profit level is hit, stop loss moves to entry price
      // This is tracked in the position monitor, here we just record the config
      if (trailingStop && trailingStop.breakevenProtection && trailingStop.breakevenProtection.enabled) {
        const triggerData = trailingStop.breakevenProtection.trigger || trailingStop.breakevenProtection.triggerPct;
        const isTriggerPrice = triggerData && triggerData.type === 'price';
        const triggerValue = extractValue(triggerData);
        
        let breakevenTriggerPrice = null;
        if (isTriggerPrice) {
          breakevenTriggerPrice = triggerValue;
        } else if (triggerValue > 0) {
          breakevenTriggerPrice = calculateTakeProfitPrice(entryPrice, triggerValue, effectiveLeverage, isLong);
        }
        
        results.breakevenProtection = {
          enabled: true,
          triggerPct: isTriggerPrice ? null : (triggerValue || 'on_any_tp'),
          triggerPrice: breakevenTriggerPrice,
          breakevenPrice: entryPrice,
          status: 'pending'
        };
      }

      // ===== 5. FEE PROTECTION =====
      // Dynamic feature: When profit trigger is reached, stop loss moves to 0.15% ABOVE entry
      // This locks in minimum profit to cover fees (~0.1%) + buffer (0.05%)
      // Activation is handled by position-monitor.js, not at trade placement
      if (trailingStop && trailingStop.feeProtection && trailingStop.feeProtection.enabled) {
        const triggerData = trailingStop.feeProtection.trigger || trailingStop.feeProtection.triggerPct;
        const isTriggerPrice = triggerData && triggerData.type === 'price';
        const triggerValue = extractValue(triggerData);
        
        let feeProtectionTriggerPrice = null;
        if (isTriggerPrice) {
          feeProtectionTriggerPrice = triggerValue;
        } else if (triggerValue > 0) {
          feeProtectionTriggerPrice = calculateTakeProfitPrice(entryPrice, triggerValue, effectiveLeverage, isLong);
        }
        
        results.feeProtection = {
          enabled: true,
          triggerPct: isTriggerPrice ? null : triggerValue,
          triggerPrice: feeProtectionTriggerPrice,
          protectedPct: 0.15,
          note: 'When trigger profit is reached, stop loss moves to 0.15% above entry (profit side)',
          status: 'monitoring'
        };
      }

      // ===== 6. TAKE PROFIT =====
      // Multiple levels with target % or price and close % of position
      // These are price-based percentages from entry or exact prices
      // Note: Uses Math.abs() to handle both positive and negative user inputs
      if (!usedSpotMarketOCO && takeProfit && takeProfit.enabled && takeProfit.levels && takeProfit.levels.length > 0) {
        let remainingQuantity = quantity;
        
        for (const level of takeProfit.levels) {
          try {
            // Extract values - handle both old format and new format from popup
            const targetData = level.target || level.targetPct;
            const isTargetPrice = targetData && targetData.type === 'price';
            const targetValue = extractValue(targetData);
            const closePctValue = level.closePct || 0;
            
            // Calculate TP price
            let tpPrice;
            if (isTargetPrice) {
              tpPrice = targetValue;
            } else {
              // Calculate TP price with leverage adjustment - Math.abs in calculateTakeProfitPrice
              tpPrice = calculateTakeProfitPrice(entryPrice, targetValue, effectiveLeverage, isLong);
            }
            
            // Calculate quantity to close at this level (use Math.abs for closePct)
            const tpQuantity = quantity * (Math.abs(closePctValue) / 100);

            results.calculations.takeProfit = results.calculations.takeProfit || [];
            results.calculations.takeProfit.push({
              targetPct: isTargetPrice ? null : Math.abs(targetValue),
              targetPrice: tpPrice,
              closePct: Math.abs(closePctValue),
              closeQuantity: tpQuantity
            });

            const tpOrder = isSpotMarket
              ? await placeSpotTakeProfit({
                  symbol,
                  side: closeSide,
                  quantity: tpQuantity,
                  stopPrice: tpPrice,
                  useLimit: true,
                  limitPrice: tpPrice
                })
              : await placeTakeProfit({
                  symbol,
                  side: closeSide,
                  quantity: tpQuantity,
                  price: tpPrice,
                  hedgeMode,
                  positionSide
                });
            results.takeProfitOrders.push({
              ...tpOrder,
              level: takeProfit.levels.indexOf(level) + 1,
              targetPct: isTargetPrice ? null : Math.abs(targetValue),
              targetPrice: tpPrice,
              closePct: Math.abs(closePctValue),
              quantity: tpQuantity // Store actual quantity for position updates
            });
            
            console.log(`✅ TP Level ${takeProfit.levels.indexOf(level) + 1} placed: ${isTargetPrice ? 'Price ' + tpPrice.toFixed(8) : Math.abs(targetValue) + '% @ ' + tpPrice.toFixed(8)}`);
            
            remainingQuantity -= tpQuantity;
          } catch (error) {
            const levelNum = takeProfit.levels.indexOf(level) + 1;
            console.error(`❌ TP Level ${levelNum} FAILED:`, error.message);
            results.errors.push({ 
              type: 'takeProfit', 
              level: levelNum,
              error: error.message 
            });
          }
        }
      }

      if (usedSpotMarketOCO) {
        results.spotOCOProtective = true;
      }

      return results;
    } catch (error) {
      results.errors.push({ type: 'entry', error: error.message });
      throw error;
    }
  }

  /**
   * Update stop loss to a new price (used for market stop levels and breakeven)
   */
  async function updateStopLoss(params) {
    const {
      symbol,
      orderId,
      newStopPrice,
      quantity,
      side,
      hedgeMode,
      positionSide
    } = params;

    const isSpot = currentConfig.marketType === 'SPOT';

    // Cancel the existing stop loss order
    try {
      if (isSpot) {
        // Spot uses regular order cancel via DELETE /api/v3/order
        await signedRequest('DELETE', getOrderEndpoint(), {
          symbol: symbol.toUpperCase(),
          orderId: orderId
        });
      } else {
        const prefix = getFuturesAlgoPrefix();
        await signedRequest('DELETE', `${prefix}/algoOrder`, {
          symbol: symbol.toUpperCase(),
          algoId: orderId
        });
      }
    } catch (error) {
      // Order might already be cancelled or filled
      console.warn('Could not cancel existing stop loss:', error.message);
    }

    // Place new stop loss at the updated price
    if (isSpot) {
      return placeSpotStopLoss({
        symbol,
        side,
        quantity,
        stopPrice: newStopPrice
      });
    }
    return placeStopLoss({
      symbol,
      side,
      quantity,
      stopPrice: newStopPrice,
      hedgeMode,
      positionSide
    });
  }

  /**
   * Move stop loss to breakeven (entry price)
   */
  async function moveToBreakeven(params) {
    const {
      symbol,
      orderId,
      entryPrice,
      quantity,
      side,
      hedgeMode,
      positionSide
    } = params;

    return updateStopLoss({
      symbol,
      orderId,
      newStopPrice: entryPrice,
      quantity,
      side,
      hedgeMode,
      positionSide
    });
  }

  /**
   * Move stop loss to fee protection level (0.15% above entry for profit)
   * Locks in minimum profit to cover trading fees + small buffer
   */
  async function moveToFeeProtection(params) {
    const {
      symbol,
      orderId,
      entryPrice,
      leverage,
      quantity,
      side,
      isLong,
      hedgeMode,
      positionSide
    } = params;

    // Calculate 0.15% ABOVE entry (profit side) - FIXED PRICE PERCENTAGE, NOT LEVERAGE-ADJUSTED
    // This is a direct 0.15% price movement to cover fees, regardless of leverage
    const FEE_PROTECTION_PCT = 0.15; // 0.15% price movement above entry
    const newStopPrice = isLong 
      ? entryPrice * (1 + FEE_PROTECTION_PCT / 100)  // LONG: 0.15% above entry
      : entryPrice * (1 - FEE_PROTECTION_PCT / 100); // SHORT: 0.15% below entry
    
    console.log(`[Fee Protection] Moving stop to ${FEE_PROTECTION_PCT}% above entry: ${entryPrice} → ${newStopPrice.toFixed(8)}`);

    return updateStopLoss({
      symbol,
      orderId,
      newStopPrice,
      quantity,
      side,
      hedgeMode,
      positionSide
    });
  }

  /**
   * Spot: market-sell full free balance of the symbol's base asset (coin → USDT).
   */
  async function marketSellSpotBaseBalance(symbol) {
    if (currentConfig.marketType !== 'SPOT') {
      throw new Error('Sell-to-USDT is only available in Spot mode');
    }
    const validation = await validateSymbol(symbol);
    if (!validation.valid) {
      throw new Error(validation.error || 'Invalid symbol');
    }
    const symU = symbol.toUpperCase();
    await getExchangeInfo();
    const meta = symbolsCache[symU];
    const baseAsset = meta?.baseAsset;
    if (!baseAsset) {
      throw new Error('Could not resolve base asset for symbol');
    }
    const account = await signedRequest('GET', '/api/v3/account');
    const row = account.balances?.find(b => b.asset === baseAsset);
    const free = parseFloat(row?.free || 0);
    if (!free || free <= 0) {
      throw new Error(`No ${baseAsset} balance to sell`);
    }
    const qty = roundFloorToStepSize(free, validation.filters);
    if (!qty || qty <= 0) {
      throw new Error('Balance too small for min lot size');
    }
    const qStr = qty.toFixed(validation.quantityPrecision ?? 8);
    return signedRequest('POST', getOrderEndpoint(), {
      symbol: symU,
      side: 'SELL',
      type: 'MARKET',
      quantity: qStr
    });
  }

  // Public API
  return {
    configure,
    forceTimeSync,
    testConnection,
    getExchangeInfo,
    validateSymbol,
    searchSymbols,
    getPrice,
    getMarkPrice,
    setLeverage,
    setMarginType,
    setPositionMode,
    getCurrentPositionMode,
    ensurePositionMode,
    placeMarketOrder,
    placeLimitOrder,
    placeStopLoss,
    placeTrailingStop,
    placeTakeProfit,
    placeSpotStopLoss,
    placeSpotTakeProfit,
    placeSpotOCO,
    placeSpotOTOCO,
    placeSpotOTO,
    getOpenOrders,
    getOpenAlgoOrders,
    cancelAlgoOrder,
    cancelAlgoOrdersBySymbolAndPosition,
    cancelAllOrders,
    cancelLimitOrdersByPositionSide,
    getPositions,
    closeAllPositions,
    executeTrade,
    updateStopLoss,
    moveToBreakeven,
    moveToFeeProtection,
    calculateEffectiveFee,
    calculateLeverageAdjustedStopLoss,
    calculateStopPrice,
    calculateTakeProfitPrice,
    getBaseUrl,
    getWsUrl,
    marketSellSpotBaseBalance,
    BinanceError
  };
})();

// Export for use in other modules
if (typeof module !== 'undefined' && module.exports) {
  module.exports = BinanceAPI;
}

// Make BinanceAPI available globally for websocket.js
if (typeof window !== 'undefined') {
  window.BinanceAPI = BinanceAPI;
}

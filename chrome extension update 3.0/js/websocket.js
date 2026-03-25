/**
 * WebSocket Module for Real-time Trade Execution
 * Optimized for sub-250ms execution speed
 */

const WebSocketModule = (function() {
  'use strict';

  // State
  let ws = null;
  let userDataWs = null;
  let listenKey = null;
  let listenKeyInterval = null;
  let reconnectAttempts = 0;
  let maxReconnectAttempts = 5;
  let isConnected = false;
  let messageQueue = [];
  let callbacks = {
    onConnect: null,
    onDisconnect: null,
    onMessage: null,
    onOrderUpdate: null,
    onAccountUpdate: null,
    onError: null
  };

  // Configuration
  let config = {
    isTestnet: true,
    marketType: 'USD_FUTURES',
    apiKey: null,
    secretKey: null
  };

  /**
   * Get WebSocket base URL
   */
  function getWsBaseUrl() {
    if (config.marketType === 'SPOT') {
      return config.isTestnet 
        ? 'wss://testnet.binance.vision/ws'
        : 'wss://stream.binance.com:9443/ws';
    }
    if (config.marketType === 'COIN_FUTURES') {
      return config.isTestnet
        ? 'wss://dstream.binancefuture.com/ws'
        : 'wss://dstream.binance.com/ws';
    }
    // USD-M Futures (default)
    return config.isTestnet
      ? 'wss://stream.binancefuture.com/ws'
      : 'wss://fstream.binance.com/ws';
  }

  /**
   * Get REST API base URL for listen key
   */
  function getRestBaseUrl() {
    if (config.marketType === 'SPOT') {
      return config.isTestnet
        ? 'https://testnet.binance.vision'
        : 'https://api.binance.com';
    }
    if (config.marketType === 'COIN_FUTURES') {
      return config.isTestnet
        ? 'https://testnet.binancefuture.com'
        : 'https://dapi.binance.com';
    }
    // USD-M Futures (default)
    return config.isTestnet
      ? 'https://testnet.binancefuture.com'
      : 'https://fapi.binance.com';
  }

  /**
   * Configure the WebSocket module
   */
  function configure(options) {
    config = { ...config, ...options };
  }

  /**
   * Set callbacks
   */
  function setCallbacks(cbs) {
    callbacks = { ...callbacks, ...cbs };
  }

  /**
   * Create a listen key for user data stream
   */
  async function createListenKey() {
    let endpoint;
    if (config.marketType === 'SPOT') {
      endpoint = '/api/v3/userDataStream';
    } else if (config.marketType === 'COIN_FUTURES') {
      endpoint = '/dapi/v1/listenKey';
    } else {
      endpoint = '/fapi/v1/listenKey';
    }

    try {
      const response = await fetch(`${getRestBaseUrl()}${endpoint}`, {
        method: 'POST',
        headers: {
          'X-MBX-APIKEY': config.apiKey
        }
      });

      const data = await response.json();
      
      if (data.listenKey) {
        listenKey = data.listenKey;
        return listenKey;
      }
      
      throw new Error('Failed to create listen key');
    } catch (error) {
      console.error('Listen key creation error:', error);
      throw error;
    }
  }

  /**
   * Keep listen key alive (must be called every 30 minutes)
   */
  async function keepAliveListenKey() {
    if (!listenKey) return;

    let endpoint;
    if (config.marketType === 'SPOT') {
      endpoint = '/api/v3/userDataStream';
    } else if (config.marketType === 'COIN_FUTURES') {
      endpoint = '/dapi/v1/listenKey';
    } else {
      endpoint = '/fapi/v1/listenKey';
    }

    try {
      await fetch(`${getRestBaseUrl()}${endpoint}?listenKey=${listenKey}`, {
        method: 'PUT',
        headers: {
          'X-MBX-APIKEY': config.apiKey
        }
      });
    } catch (error) {
      console.error('Listen key keep-alive error:', error);
    }
  }

  /**
   * Connect to user data stream
   */
  async function connectUserDataStream() {
    try {
      // Create listen key
      await createListenKey();

      // Connect to WebSocket
      const wsUrl = `${getWsBaseUrl()}/${listenKey}`;
      userDataWs = new WebSocket(wsUrl);

      userDataWs.onopen = () => {
        console.log('User data stream connected');
        isConnected = true;
        reconnectAttempts = 0;
        
        // Start keep-alive interval (every 30 minutes)
        listenKeyInterval = setInterval(keepAliveListenKey, 30 * 60 * 1000);
        
        if (callbacks.onConnect) {
          callbacks.onConnect();
        }

        // Process queued messages
        while (messageQueue.length > 0) {
          const msg = messageQueue.shift();
          sendMessage(msg);
        }
      };

      userDataWs.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          handleUserDataMessage(data);
        } catch (error) {
          console.error('WebSocket message parse error:', error);
        }
      };

      userDataWs.onerror = (error) => {
        console.error('WebSocket error:', error);
        if (callbacks.onError) {
          callbacks.onError(error);
        }
      };

      userDataWs.onclose = (event) => {
        console.log('User data stream disconnected:', event.code, event.reason);
        isConnected = false;
        
        if (listenKeyInterval) {
          clearInterval(listenKeyInterval);
          listenKeyInterval = null;
        }

        if (callbacks.onDisconnect) {
          callbacks.onDisconnect();
        }

        // Attempt reconnection
        if (reconnectAttempts < maxReconnectAttempts) {
          reconnectAttempts++;
          const delay = Math.min(1000 * Math.pow(2, reconnectAttempts), 30000);
          console.log(`Reconnecting in ${delay}ms (attempt ${reconnectAttempts})`);
          setTimeout(connectUserDataStream, delay);
        }
      };
    } catch (error) {
      console.error('Failed to connect user data stream:', error);
      throw error;
    }
  }

  /**
   * Handle user data stream messages
   */
  function handleUserDataMessage(data) {
    switch (data.e) {
      case 'ORDER_TRADE_UPDATE':
        handleOrderUpdate(data);
        break;
      case 'ACCOUNT_UPDATE':
        handleAccountUpdate(data);
        break;
      case 'MARGIN_CALL':
        handleMarginCall(data);
        break;
      case 'ACCOUNT_CONFIG_UPDATE':
        handleAccountConfigUpdate(data);
        break;
      default:
        if (callbacks.onMessage) {
          callbacks.onMessage(data);
        }
    }
  }

  /**
   * Handle order updates
   */
  async function handleOrderUpdate(data) {
    const order = data.o;
    const update = {
      symbol: order.s,
      orderId: order.i,
      clientOrderId: order.c,
      side: order.S,
      type: order.o,
      originalType: order.ot || order.o,
      status: order.X,
      price: parseFloat(order.p),
      avgPrice: parseFloat(order.ap),
      quantity: parseFloat(order.q),
      executedQty: parseFloat(order.z),
      commission: parseFloat(order.n),
      commissionAsset: order.N,
      positionSide: order.ps,
      realizedProfit: parseFloat(order.rp),
      timestamp: data.E
    };

    console.log('Order Update:', update);
    console.log('Raw order data:', order);

    // MUTUAL ORDER CANCELLATION: When TP or SL fills, cancel the other
    if (update.status === 'FILLED') {
      console.log('🔍 Order FILLED - checking if it closes a position...');
      
      // Detect if this is a position closing order
      // SHORT position: BUY order closes it
      // LONG position: SELL order closes it
      const isClosingOrder = 
        (update.positionSide === 'SHORT' && update.side === 'BUY') ||
        (update.positionSide === 'LONG' && update.side === 'SELL');
      
      console.log(`Position Side: ${update.positionSide}, Order Side: ${update.side}, Is Closing: ${isClosingOrder}`);
      
      // Cancel sibling stops/TPs when a position-closing order fills (profit may be 0 on scratch)
      if (isClosingOrder) {
        console.log(`💰 Realized Profit: ${update.realizedProfit} | Avg Fill Price: ${update.avgPrice}`);
        console.log(`📊 Order Executed Quantity: ${update.executedQty} contracts`);
        
        // Check if position is FULLY closed or just PARTIALLY closed
        // Use PositionMonitor state to get accurate current position size
        try {
          if (window.PositionMonitor && window.PositionMonitor.getPositionState) {
            const positionKey = `${update.symbol}_${update.positionSide}`;
            const positionState = window.PositionMonitor.getPositionState(positionKey);
            
            if (positionState) {
              const trackedQuantity = Math.abs(positionState.quantity || 0);
              const closedQuantity = Math.abs(update.executedQty || 0);
              
              console.log(`📊 Tracked Position: ${trackedQuantity} | Order Closed: ${closedQuantity}`);
              
              // If order closed less than full position → partial close
              if (closedQuantity < trackedQuantity) {
                console.log(`📊 PARTIAL CLOSE for ${update.symbol} ${update.positionSide}`);
                console.log(`   Remaining: ${trackedQuantity - closedQuantity} contracts`);
                console.log(`   ℹ️ Keeping remaining SL and TP orders active`);
              } else {
                // Order closed full position or more → full close
                console.log(`🎯 POSITION FULLY CLOSED for ${update.symbol} ${update.positionSide}`);
                
                // Cancel all other algo orders for this symbol and position side
                if (window.BinanceAPI && window.BinanceAPI.cancelAlgoOrdersBySymbolAndPosition) {
                  const cancelResults = await window.BinanceAPI.cancelAlgoOrdersBySymbolAndPosition(
                    update.symbol, 
                    update.positionSide
                  );
                  console.log(`🧹 Cancelled ${cancelResults.filter(r => r.success).length} related orders`);
                }
              }
            } else {
              console.log(`⚠️ Position ${positionKey} not found in monitor - may already be closed`);
              
              // Fallback: Cancel all orders since position not tracked
              if (window.BinanceAPI && window.BinanceAPI.cancelAlgoOrdersBySymbolAndPosition) {
                const cancelResults = await window.BinanceAPI.cancelAlgoOrdersBySymbolAndPosition(
                  update.symbol, 
                  update.positionSide
                );
                console.log(`🧹 Cancelled ${cancelResults.filter(r => r.success).length} related orders`);
              }
            }
          } else {
            console.error('❌ PositionMonitor.getPositionState not available');
          }
        } catch (error) {
          console.error('Error checking position status:', error);
        }
      }
    }

    if (callbacks.onOrderUpdate) {
      callbacks.onOrderUpdate(update);
    }
  }

  /**
   * Handle account updates
   */
  function handleAccountUpdate(data) {
    const update = {
      eventTime: data.E,
      balances: data.a.B.map(b => ({
        asset: b.a,
        walletBalance: parseFloat(b.wb),
        crossWalletBalance: parseFloat(b.cw)
      })),
      positions: data.a.P.map(p => ({
        symbol: p.s,
        amount: parseFloat(p.pa),
        entryPrice: parseFloat(p.ep),
        unrealizedProfit: parseFloat(p.up),
        marginType: p.mt,
        positionSide: p.ps
      }))
    };

    console.log('Account Update:', update);

    if (callbacks.onAccountUpdate) {
      callbacks.onAccountUpdate(update);
    }
  }

  /**
   * Handle margin calls
   */
  function handleMarginCall(data) {
    console.warn('MARGIN CALL:', data);
    
    if (callbacks.onError) {
      callbacks.onError({
        type: 'MARGIN_CALL',
        data: data
      });
    }
  }

  /**
   * Handle account config updates
   */
  function handleAccountConfigUpdate(data) {
    console.log('Account Config Update:', data);
  }

  /**
   * Subscribe to a price stream
   */
  function subscribeToPriceStream(symbol, callback) {
    const stream = `${symbol.toLowerCase()}@aggTrade`;
    const wsUrl = `${getWsBaseUrl()}/${stream}`;
    
    const priceWs = new WebSocket(wsUrl);
    
    priceWs.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);
        callback({
          symbol: data.s,
          price: parseFloat(data.p),
          quantity: parseFloat(data.q),
          timestamp: data.T
        });
      } catch (error) {
        console.error('Price stream parse error:', error);
      }
    };

    return priceWs;
  }

  /**
   * Subscribe to mark price stream
   */
  function subscribeToMarkPrice(symbol, callback) {
    const stream = `${symbol.toLowerCase()}@markPrice@1s`;
    const wsUrl = `${getWsBaseUrl()}/${stream}`;
    
    const markPriceWs = new WebSocket(wsUrl);
    
    markPriceWs.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);
        callback({
          symbol: data.s,
          markPrice: parseFloat(data.p),
          indexPrice: parseFloat(data.i),
          fundingRate: parseFloat(data.r),
          nextFundingTime: data.T
        });
      } catch (error) {
        console.error('Mark price parse error:', error);
      }
    };

    return markPriceWs;
  }

  /**
   * Send a message through WebSocket
   */
  function sendMessage(message) {
    if (userDataWs && userDataWs.readyState === WebSocket.OPEN) {
      userDataWs.send(JSON.stringify(message));
    } else {
      messageQueue.push(message);
    }
  }

  /**
   * Disconnect all WebSocket connections
   */
  function disconnect() {
    if (userDataWs) {
      userDataWs.close();
      userDataWs = null;
    }

    if (listenKeyInterval) {
      clearInterval(listenKeyInterval);
      listenKeyInterval = null;
    }

    isConnected = false;
    listenKey = null;
    messageQueue = [];
  }

  /**
   * Check if connected
   */
  function getConnectionStatus() {
    return {
      isConnected,
      reconnectAttempts
    };
  }

  // Public API
  return {
    configure,
    setCallbacks,
    connectUserDataStream,
    disconnect,
    subscribeToPriceStream,
    subscribeToMarkPrice,
    sendMessage,
    getConnectionStatus
  };
})();

// Export for use in other modules
if (typeof module !== 'undefined' && module.exports) {
  module.exports = WebSocketModule;
}

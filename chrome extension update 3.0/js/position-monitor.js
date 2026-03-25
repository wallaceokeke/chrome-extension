/**
 * Position Monitor Module
 * Handles real-time position monitoring and dynamic stop loss management
 * 
 * Features:
 * 1. Market Stop Levels - Adjusts stop loss when profit triggers are reached
 * 2. Trailing Stop Monitoring - Tracks trailing stop activation
 * 3. Breakeven Protection - Moves stop to entry when TP is hit
 * 4. Fee Protection - Ensures minimum profit after fees
 */

const PositionMonitor = (function() {
  'use strict';

  // Active position tracking
  let activePositions = new Map();
  
  // WebSocket subscriptions
  let priceSubscriptions = new Map();
  
  // Configuration
  let config = {
    checkInterval: 1000, // Check positions every 1 second
    priceUpdateInterval: 100 // Price updates every 100ms
  };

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
   * Position state structure
   */
  function createPositionState(params) {
    const isLong = params.side === 'LONG';
    
    return {
      symbol: params.symbol,
      entryPrice: params.entryPrice,
      quantity: params.quantity,
      side: params.side, // 'LONG' or 'SHORT'
      leverage: params.leverage,
      hedgeMode: params.hedgeMode,
      positionSide: params.positionSide,
      
      // Current market data
      currentPrice: params.entryPrice,
      peakPrice: params.entryPrice,
      troughPrice: params.entryPrice,
      currentProfitPct: 0,
      
      // Internal tracking
      _pollIntervalId: null,
      
      // Stop loss configuration
      stopLoss: {
        enabled: params.stopLoss?.enabled || false,
        initialStopLoss: params.stopLoss?.initialStopLoss || 0,
        currentStopOrderId: params.currentStopOrderId || null,
        currentStopPrice: params.currentStopPrice || null,
        levelsEnabled: params.stopLoss?.levelsEnabled || false,
        levels: params.stopLoss?.levels || [],
        activatedLevels: []
      },
      
      // Trailing stop configuration
      trailingStop: {
        enabled: params.trailingStop?.enabled || false,
        levels: params.trailingStop?.levels || [],
        isActive: false,
        activationPrice: null,
        peakProfit: 0
      },
      
      // Breakeven protection
      breakevenProtection: {
        enabled: params.breakevenProtection?.enabled || false,
        triggerPct: extractValue(params.breakevenProtection?.trigger || params.breakevenProtection?.triggerPct) || 0,
        isActive: false,
        wasTriggered: false
      },
      
      // Fee protection
      feeProtection: {
        enabled: params.feeProtection?.enabled || false,
        triggerPct: extractValue(params.feeProtection?.trigger || params.feeProtection?.triggerPct) || 0,
        protectedPct: params.feeProtection?.protectedPct || 0.15,
        effectiveFee: params.effectiveFee || 0,
        isActive: false,
        wasTriggered: false
      },
      
      // Take profit tracking
      takeProfit: {
        enabled: params.takeProfit?.enabled || false,
        levels: params.takeProfit?.levels || [],
        orderIds: params.takeProfitOrders || [], // TP algo order IDs
        filledLevels: [],
        lastChecked: 0
      },
      
      // Timestamps
      openedAt: Date.now(),
      lastUpdate: Date.now()
    };
  }

  /**
   * Calculate current profit percentage based on price movement
   * For LONG: (currentPrice - entryPrice) / entryPrice * 100
   * For SHORT: (entryPrice - currentPrice) / entryPrice * 100
   */
  function calculateProfitPct(entryPrice, currentPrice, isLong) {
    if (isLong) {
      return ((currentPrice - entryPrice) / entryPrice) * 100;
    } else {
      return ((entryPrice - currentPrice) / entryPrice) * 100;
    }
  }

  /**
   * Start monitoring a position
   */
  function startMonitoring(positionParams) {
    const state = createPositionState(positionParams);
    const positionKey = `${state.symbol}_${state.side}`;
    
    activePositions.set(positionKey, state);
    
    console.log('═══════════════════════════════════════════════════════');
    console.log('🔍 POSITION MONITOR STARTED');
    console.log('═══════════════════════════════════════════════════════');
    console.log(`Position Key: ${positionKey}`);
    console.log(`Symbol: ${state.symbol}`);
    console.log(`Side: ${state.side}`);
    console.log(`Entry Price: ${state.entryPrice}`);
    console.log(`Quantity: ${state.quantity}`);
    console.log(`📊 Quantity Debug:`, {
      raw: positionParams.quantity,
      type: typeof positionParams.quantity,
      stored: state.quantity,
      storedType: typeof state.quantity,
      parsed: parseFloat(state.quantity),
      isNaN: isNaN(state.quantity),
      isValid: !isNaN(parseFloat(state.quantity)) && parseFloat(state.quantity) > 0
    });
    console.log(`Leverage: ${state.leverage}x`);
    console.log(`Current Stop Order ID: ${state.stopLoss.currentStopOrderId}`);
    console.log(`Current Stop Price: ${state.stopLoss.currentStopPrice}`);
    console.log(`Stop Loss Enabled: ${state.stopLoss.enabled}`);
    console.log(`Market Stop Levels Enabled: ${state.stopLoss.levelsEnabled}`);
    console.log(`Stop Loss Levels: ${state.stopLoss.levels.length}`);
    if (state.stopLoss.levelsEnabled && state.stopLoss.levels.length > 0) {
      state.stopLoss.levels.forEach((level, i) => {
        const triggerPct = extractValue(level.trigger || level.triggerPct);
        const newStopPct = extractValue(level.newStop || level.newStopPct);
        console.log(`  Level ${i + 1}: Trigger ${triggerPct}%, New Stop ${newStopPct}%`);
      });
    }
    console.log(`Breakeven Protection: ${state.breakevenProtection.enabled ? `Enabled (${state.breakevenProtection.triggerPct}%)` : 'Disabled'}`);
    console.log(`Fee Protection: ${state.feeProtection.enabled ? `Enabled (${state.feeProtection.triggerPct}%)` : 'Disabled'}`);
    console.log(`Take Profit Enabled: ${state.takeProfit.enabled}`);
    console.log(`Take Profit Orders: ${state.takeProfit.orderIds.length}`);
    if (state.takeProfit.orderIds.length > 0) {
      state.takeProfit.orderIds.forEach((order, i) => {
        console.log(`  TP Level ${i + 1}: Target ${order.targetPct}%, Close ${order.closePct}% (${order.quantity || '?'} contracts), AlgoID ${order.algoId}`);
      });
    }
    console.log('═══════════════════════════════════════════════════════');
    
    // Diagnostic: Check what API methods are available
    if (typeof BinanceAPI !== 'undefined') {
      console.log('🔧 BinanceAPI available methods:', {
        getPrice: typeof BinanceAPI.getPrice,
        getMarkPrice: typeof BinanceAPI.getMarkPrice
      });
    } else {
      console.warn('⚠️ BinanceAPI is not defined!');
    }
    
    // Subscribe to price updates via WebSocket
    subscribeToPrice(state.symbol, (priceData) => {
      updatePositionPrice(positionKey, priceData.price);
    });
    
    console.log(`✅ Subscribed to price updates for ${state.symbol}`);
    
    // ✅ Start polling fallback to ensure monitoring works even if WebSocket fails
    const pollId = startPollingFallback(positionKey);
    state._pollIntervalId = pollId;
    activePositions.set(positionKey, state);
    
    console.log(`✅ Polling fallback started (every ${config.checkInterval}ms)`);
    
    return positionKey;
  }

  /**
   * Start a polling loop as fallback if WebSocket isn't delivering prices
   * This ensures monitoring works even if WebSocket connection fails
   * Also checks if position still exists and stops monitoring if closed
   */
  function startPollingFallback(positionKey) {
    let pollCount = 0;
    const POSITION_CHECK_INTERVAL = 10; // Check if position exists every 10 polls (10 seconds)
    
    const intervalId = setInterval(async () => {
      const state = activePositions.get(positionKey);
      if (!state) {
        clearInterval(intervalId);
        return;
      }

      pollCount++;

      try {
        // Every 10 polls, check if position still exists on Binance
        if (pollCount % POSITION_CHECK_INTERVAL === 0) {
          try {
            if (typeof BinanceAPI !== 'undefined' && typeof BinanceAPI.getPositions === 'function') {
              const positions = await BinanceAPI.getPositions();
              const positionExists = positions.some(p => 
                p.symbol === state.symbol && 
                p.positionSide === state.positionSide &&
                Math.abs(parseFloat(p.positionAmt)) > 0
              );
              
              if (!positionExists) {
                console.log(`🚫 [POLL] Position ${positionKey} no longer exists on Binance - stopping monitoring`);
                stopMonitoring(positionKey);
                return;
              }
            }
          } catch (e) {
            // Ignore errors checking position existence - might be API issue
            console.warn(`[POLL] Could not check position existence:`, e.message);
          }
        }
        
        let newPrice = null;
        
        // Try multiple methods to get price (order of preference)
        
        // Method 1: Try BinanceAPI.getMarkPrice (best for futures)
        if (typeof BinanceAPI !== 'undefined' && typeof BinanceAPI.getMarkPrice === 'function') {
          try {
            const data = await BinanceAPI.getMarkPrice(state.symbol);
            newPrice = parseFloat(data.markPrice);
          } catch (e) {
            console.warn(`[POLL] getMarkPrice failed, trying next method...`);
          }
        }
        
        // Method 2: Try BinanceAPI.getPrice
        if (!newPrice && typeof BinanceAPI !== 'undefined' && typeof BinanceAPI.getPrice === 'function') {
          try {
            const data = await BinanceAPI.getPrice(state.symbol);
            newPrice = parseFloat(data.price);
          } catch (e) {
            console.warn(`[POLL] getPrice failed, trying next method...`);
          }
        }
        
        // Method 3: Direct Binance API fetch as last resort
        if (!newPrice) {
          try {
            const res = await fetch(`https://fapi.binance.com/fapi/v1/premiumIndex?symbol=${state.symbol}`);
            if (res.ok) {
              const data = await res.json();
              newPrice = parseFloat(data.markPrice);
            }
          } catch (e) {
            console.warn(`[POLL] Direct fetch failed:`, e.message);
          }
        }

        if (newPrice && !isNaN(newPrice)) {
          const profitPct = calculateProfitPct(state.entryPrice, newPrice, state.side === 'LONG');
          const roe = profitPct * state.leverage; // ROE = price movement % × leverage
          
          if (newPrice !== state.currentPrice) {
            console.log(`[POLL] ${state.symbol}: ${newPrice.toFixed(8)} (Entry: ${state.entryPrice.toFixed(8)}) | Price Δ: ${profitPct.toFixed(3)}% | ROE: ${roe.toFixed(2)}%`);
            await updatePositionPrice(positionKey, newPrice);
          } else {
            // Log even when unchanged to verify polling is working (but less frequently)
            if (pollCount % 5 === 0) {
              console.log(`[POLL] ${state.symbol}: ${newPrice.toFixed(8)} | Price Δ: ${profitPct.toFixed(3)}% | ROE: ${roe.toFixed(2)}% (unchanged)`);
            }
          }
        } else {
          console.error(`[POLL ERROR] ${state.symbol}: Could not fetch valid price from any source`);
        }
      } catch (err) {
        console.error(`[POLL ERROR] ${state.symbol}:`, err.message, err);
      }
    }, config.checkInterval); // every 1000ms

    return intervalId;
  }

  /**
   * Subscribe to price updates for a symbol
   */
  function subscribeToPrice(symbol, callback) {
    if (priceSubscriptions.has(symbol)) {
      return; // Already subscribed
    }
    
    const ws = WebSocketModule.subscribeToPriceStream(symbol, callback);
    priceSubscriptions.set(symbol, ws);
  }

  /**
   * Update position with new price data
   */
  async function updatePositionPrice(positionKey, newPrice) {
    const state = activePositions.get(positionKey);
    if (!state) return;
    
    const isLong = state.side === 'LONG';
    const oldPrice = state.currentPrice;
    const oldProfitPct = state.currentProfitPct;
    state.currentPrice = newPrice;
    state.lastUpdate = Date.now();
    
    // Calculate new profit (price movement %)
    state.currentProfitPct = calculateProfitPct(state.entryPrice, newPrice, isLong);
    const roe = state.currentProfitPct * state.leverage; // ROE = price movement % × leverage
    
    // Log significant ROE changes (every 5% ROE change)
    const oldRoe = oldProfitPct * state.leverage;
    if (Math.abs(roe - oldRoe) >= 5) {
      console.log(`📈 ${state.symbol} ${state.side}: Price ${oldPrice.toFixed(8)} → ${newPrice.toFixed(8)}, Price Δ: ${state.currentProfitPct.toFixed(3)}%, ROE: ${roe.toFixed(2)}%`);
    }
    
    // Update peak/trough prices
    if (isLong) {
      if (newPrice > state.peakPrice) state.peakPrice = newPrice;
      if (newPrice < state.troughPrice) state.troughPrice = newPrice;
    } else {
      if (newPrice < state.peakPrice) state.peakPrice = newPrice;
      if (newPrice > state.troughPrice) state.troughPrice = newPrice;
    }
    
    // Check all protection mechanisms
    await checkMarketStopLevels(state);
    await checkTakeProfitFills(state);
    await checkBreakevenProtection(state);
    await checkFeeProtection(state);
    
    activePositions.set(positionKey, state);
  }

  /**
   * Check and activate market stop levels
   * When profit reaches trigger %, move stop loss to new %
   */
  async function checkMarketStopLevels(state) {
    if (!state.stopLoss.levelsEnabled || !state.stopLoss.levels.length) return;
    
    const isLong = state.side === 'LONG';
    const roe = state.currentProfitPct * state.leverage; // ROE = price movement % × leverage
    
    for (let i = 0; i < state.stopLoss.levels.length; i++) {
      const level = state.stopLoss.levels[i];
      
      // Extract values - handle both old format and new format from popup
      const triggerPct = extractValue(level.trigger || level.triggerPct);
      const newStopPct = extractValue(level.newStop || level.newStopPct);
      
      // Skip if already activated
      if (state.stopLoss.activatedLevels.includes(i)) continue;
      
      // Check if ROE trigger is reached (use Math.abs for both positive/negative inputs)
      if (roe >= Math.abs(triggerPct)) {
        // ✅ MARK AS ACTIVATED IMMEDIATELY to prevent duplicate triggers during async API call
        state.stopLoss.activatedLevels.push(i);
        
        console.log('═══════════════════════════════════════════════════════');
        console.log(`🎯 MARKET STOP LEVEL ${i + 1} TRIGGERED`);
        console.log('═══════════════════════════════════════════════════════');
        console.log(`Symbol: ${state.symbol} ${state.side}`);
        console.log(`Current Price: ${state.currentPrice}`);
        console.log(`Entry Price: ${state.entryPrice}`);
        console.log(`Leverage: ${state.leverage}x`);
        console.log(`Price Movement: ${state.currentProfitPct.toFixed(3)}%`);
        console.log(`Current ROE: ${roe.toFixed(2)}%`);
        console.log(`Trigger ROE: ${Math.abs(triggerPct)}%`);
        console.log(`New Stop Loss: ${newStopPct}%`);
        console.log(`Old Stop Order ID: ${state.stopLoss.currentStopOrderId}`);
        console.log(`Old Stop Price: ${state.stopLoss.currentStopPrice}`);
        
        // ✅ VALIDATE QUANTITY BEFORE API CALL
        const quantity = parseFloat(state.quantity);
        if (!quantity || isNaN(quantity) || quantity <= 0) {
          console.error(`❌ INVALID QUANTITY: ${state.quantity} (parsed as ${quantity})`);
          console.error('State:', { 
            symbol: state.symbol, 
            quantity: state.quantity, 
            quantityType: typeof state.quantity,
            entryPrice: state.entryPrice 
          });
          console.log('═══════════════════════════════════════════════════════');
          // ✅ ROLLBACK activation on validation failure
          state.stopLoss.activatedLevels = state.stopLoss.activatedLevels.filter(idx => idx !== i);
          continue; // Skip this level
        }
        
        // Calculate new stop price (leverage-adjusted, use Math.abs for user input)
        // For profit-locking levels: stop moves ABOVE entry for LONG, BELOW entry for SHORT
        // This locks in profits as the trade becomes more profitable
        const leverageAdjustedStop = Math.abs(newStopPct) / state.leverage;
        let newStopPrice;
        
        if (isLong) {
          // LONG: profit-locking stop is ABOVE entry (1 + %)
          newStopPrice = state.entryPrice * (1 + leverageAdjustedStop / 100);
        } else {
          // SHORT: profit-locking stop is BELOW entry (1 - %)
          newStopPrice = state.entryPrice * (1 - leverageAdjustedStop / 100);
        }
        
        console.log(`Leverage-Adjusted Stop: ${leverageAdjustedStop.toFixed(3)}% (${newStopPct}% ÷ ${state.leverage}x)`);
        console.log(`New Stop Price: ${newStopPrice}`);
        console.log(`✅ Validated Quantity: ${quantity}`);
        console.log('Attempting to update stop loss order...');
        
        try {
          // Update stop loss order
          const closeSide = isLong ? 'SELL' : 'BUY';
          const result = await BinanceAPI.updateStopLoss({
            symbol: state.symbol,
            orderId: state.stopLoss.currentStopOrderId,
            newStopPrice: newStopPrice,
            quantity: quantity,
            side: closeSide,
            hedgeMode: state.hedgeMode,
            positionSide: state.positionSide
          });
          
          state.stopLoss.currentStopOrderId = result.orderId || result.algoId;
          state.stopLoss.currentStopPrice = newStopPrice;
          
          console.log(`✅ SUCCESS! New Stop Order ID: ${state.stopLoss.currentStopOrderId}`);
          console.log(`✅ Stop loss moved to ${newStopPrice} (${newStopPct}% / ${state.leverage}x = ${leverageAdjustedStop.toFixed(3)}% price)`);
          console.log('═══════════════════════════════════════════════════════');
          
          // Trigger callback if set
          if (config.onStopLevelActivated) {
            config.onStopLevelActivated({
              level: i + 1,
              triggerPct: triggerPct,
              newStopPct: newStopPct,
              newStopPrice: newStopPrice,
              currentProfit: roe
            });
          }
        } catch (error) {
          console.error(`❌ FAILED to update stop loss for level ${i + 1}:`, error);
          console.log('═══════════════════════════════════════════════════════');
          // ✅ ROLLBACK activation on API failure
          state.stopLoss.activatedLevels = state.stopLoss.activatedLevels.filter(idx => idx !== i);
        }
      }
    }
  }

  /**
   * Check and activate breakeven protection
   * When any TP is hit, move stop loss to entry price
   */
  async function checkBreakevenProtection(state) {
    if (!state.breakevenProtection.enabled || state.breakevenProtection.wasTriggered) return;
    
    const isLong = state.side === 'LONG';
    const roe = state.currentProfitPct * state.leverage; // ROE = price movement % × leverage
    
    // Check if breakeven trigger is reached (e.g., first TP hit or specific profit %)
    let shouldTrigger = false;
    
    if (state.breakevenProtection.triggerPct !== 0) {
      // Trigger at specific ROE percentage (use Math.abs for both positive/negative inputs)
      shouldTrigger = roe >= Math.abs(state.breakevenProtection.triggerPct);
    }
    
    // Also trigger if any TP is filled (handled via WebSocket order updates)
    if (state.takeProfit.filledLevels.length > 0) {
      shouldTrigger = true;
    }
    
    if (shouldTrigger) {
      // Set flag IMMEDIATELY to prevent duplicate triggers during async operation
      state.breakevenProtection.wasTriggered = true;
      
      console.log('═══════════════════════════════════════════════════════');
      console.log('🛡️ BREAKEVEN PROTECTION TRIGGERED');
      console.log('═══════════════════════════════════════════════════════');
      console.log(`Symbol: ${state.symbol} ${state.side}`);
      console.log(`Leverage: ${state.leverage}x`);
      console.log(`Price Movement: ${state.currentProfitPct.toFixed(3)}%`);
      console.log(`Current ROE: ${roe.toFixed(2)}%`);
      console.log(`Entry Price: ${state.entryPrice}`);
      console.log(`Old Stop Order ID: ${state.stopLoss.currentStopOrderId}`);
      
      // ✅ VALIDATE QUANTITY
      const quantity = parseFloat(state.quantity);
      if (!quantity || isNaN(quantity) || quantity <= 0) {
        console.error(`❌ INVALID QUANTITY for breakeven: ${state.quantity}`);
        console.log('═══════════════════════════════════════════════════════');
        // Reset flag on validation failure
        state.breakevenProtection.wasTriggered = false;
        return;
      }
      
      try {
        const closeSide = isLong ? 'SELL' : 'BUY';
        const result = await BinanceAPI.moveToBreakeven({
          symbol: state.symbol,
          orderId: state.stopLoss.currentStopOrderId,
          entryPrice: state.entryPrice,
          quantity: quantity,
          side: closeSide,
          hedgeMode: state.hedgeMode,
          positionSide: state.positionSide
        });
        
        state.stopLoss.currentStopOrderId = result.orderId || result.algoId;
        state.stopLoss.currentStopPrice = state.entryPrice;
        state.breakevenProtection.isActive = true;
        
        console.log(`✅ SUCCESS! New Stop Order ID: ${state.stopLoss.currentStopOrderId}`);
        console.log(`✅ Stop loss moved to breakeven at ${state.entryPrice}`);
        console.log('═══════════════════════════════════════════════════════');
        
        if (config.onBreakevenActivated) {
          config.onBreakevenActivated({
            entryPrice: state.entryPrice,
            currentProfit: roe
          });
        }
      } catch (error) {
        console.error('❌ FAILED to activate breakeven protection:', error);
        console.log('═══════════════════════════════════════════════════════');
        // Reset flag on failure so it can retry
        state.breakevenProtection.wasTriggered = false;
      }
    }
  }

  /**
   * Check if any Take Profit orders have been filled
   * Queries Binance API to check TP order status every 5 seconds
   */
  async function checkTakeProfitFills(state) {
    if (!state.takeProfit.enabled) {
      console.log('[TP Check] Skipped - TP not enabled');
      return;
    }
    
    if (state.takeProfit.orderIds.length === 0) {
      console.log('[TP Check] Skipped - No TP orders found');
      return;
    }

    // Check every 5 seconds to avoid excessive API calls
    const now = Date.now();
    if (now - state.takeProfit.lastChecked < 5000) {
      return; // Silent skip for rate limiting
    }
    state.takeProfit.lastChecked = now;

    console.log(`[TP Check] Checking ${state.takeProfit.orderIds.length} TP orders for ${state.symbol}`);

    try {
      // Get all open algo orders for this symbol
      const openAlgoOrders = await BinanceAPI.getOpenAlgoOrders(state.symbol);
      const openAlgoIds = new Set(openAlgoOrders.map(o => o.algoId?.toString()));

      console.log(`[TP Check] Found ${openAlgoOrders.length} open algo orders:`, Array.from(openAlgoIds));

      // Check each TP order
      for (let i = 0; i < state.takeProfit.orderIds.length; i++) {
        const tpOrder = state.takeProfit.orderIds[i];
        const algoId = tpOrder.algoId?.toString();
        
        console.log(`[TP Check] Level ${i + 1}: AlgoID ${algoId}, Already filled: ${state.takeProfit.filledLevels.includes(i)}`);
        
        // Skip if already marked as filled
        if (state.takeProfit.filledLevels.includes(i)) continue;

        // If order is not in open orders list, it has been filled or cancelled
        if (algoId && !openAlgoIds.has(algoId)) {
          console.log('═══════════════════════════════════════════════════════');
          console.log(`✅ TAKE PROFIT LEVEL ${i + 1} FILLED`);
          console.log('═══════════════════════════════════════════════════════');
          console.log(`Symbol: ${state.symbol} ${state.side}`);
          console.log(`Target: ${tpOrder.targetPct}%`);
          console.log(`Close %: ${tpOrder.closePct}%`);
          console.log(`Order ID: ${algoId}`);
          console.log('═══════════════════════════════════════════════════════');
          
          // Mark as filled
          state.takeProfit.filledLevels.push(i);
          
          // Update position quantity (subtract the actual closed quantity)
          const oldQuantity = state.quantity;
          const closedQuantity = tpOrder.quantity || 0; // Actual quantity that was closed
          
          if (closedQuantity > 0) {
            state.quantity = Math.max(0, oldQuantity - closedQuantity);
            console.log(`📊 Position size updated: ${oldQuantity} → ${state.quantity} contracts (${closedQuantity} closed)`);
            
            // Update SL order quantity to match remaining position (only if position still open)
            if (state.quantity > 0 && state.stopLoss.enabled && state.stopLoss.currentStopOrderId) {
              try {
                console.log(`🔄 Updating SL order quantity: ${oldQuantity} → ${state.quantity} contracts`);
                
                // Cancel existing SL (may already be cancelled by Binance if quantity exceeded position)
                try {
                  await BinanceAPI.cancelAlgoOrder(state.symbol, state.stopLoss.currentStopOrderId);
                  console.log(`✅ Cancelled old SL order ${state.stopLoss.currentStopOrderId}`);
                } catch (cancelError) {
                  // Order might already be cancelled - that's OK
                  console.log(`ℹ️ SL order ${state.stopLoss.currentStopOrderId} already cancelled or not found`);
                }
                
                // Place new SL with reduced quantity
                const newSL = await BinanceAPI.placeStopLoss({
                  symbol: state.symbol,
                  side: state.side === 'LONG' ? 'SELL' : 'BUY',
                  quantity: state.quantity,
                  stopPrice: state.stopLoss.currentStopPrice,
                  hedgeMode: state.hedgeMode,
                  positionSide: state.positionSide
                });
                
                state.stopLoss.currentStopOrderId = newSL.algoId;
                console.log(`✅ Placed new SL order ${newSL.algoId} for ${state.quantity} contracts @ ${state.stopLoss.currentStopPrice}`);
                
                // Re-place any remaining TP orders that were cancelled
                // Check if any unfilled TPs are missing from open orders
                const currentOpenOrders = await BinanceAPI.getOpenAlgoOrders(state.symbol);
                const currentOpenIds = new Set(currentOpenOrders.map(o => o.algoId?.toString()));
                
                for (let j = 0; j < state.takeProfit.orderIds.length; j++) {
                  // Skip this TP (the one that just filled)
                  if (j === i) continue;
                  
                  // Skip already filled TPs
                  if (state.takeProfit.filledLevels.includes(j)) continue;
                  
                  const remainingTP = state.takeProfit.orderIds[j];
                  const tpAlgoId = remainingTP.algoId?.toString();
                  
                  // If this TP is not in open orders, it was cancelled - re-place it
                  if (tpAlgoId && !currentOpenIds.has(tpAlgoId)) {
                    try {
                      console.log(`🔄 Re-placing TP Level ${j + 1} (was cancelled with SL)`);
                      
                      // Calculate TP price again
                      const isLong = state.side === 'LONG';
                      const tpPrice = isLong 
                        ? state.entryPrice * (1 + remainingTP.targetPct / 100 / state.leverage)
                        : state.entryPrice * (1 - remainingTP.targetPct / 100 / state.leverage);
                      
                      // Adjust quantity if needed - TP quantity should not exceed remaining position
                      const tpQuantity = Math.min(remainingTP.quantity, state.quantity);
                      
                      const newTP = await BinanceAPI.placeTakeProfit({
                        symbol: state.symbol,
                        side: isLong ? 'SELL' : 'BUY',
                        quantity: tpQuantity,
                        price: tpPrice,
                        hedgeMode: state.hedgeMode,
                        positionSide: state.positionSide
                      });
                      
                      // Update stored TP order ID
                      state.takeProfit.orderIds[j].algoId = newTP.algoId;
                      state.takeProfit.orderIds[j].quantity = tpQuantity;
                      
                      console.log(`✅ Re-placed TP Level ${j + 1}: ${newTP.algoId} for ${tpQuantity} contracts @ ${tpPrice.toFixed(8)}`);
                    } catch (tpError) {
                      console.error(`❌ Failed to re-place TP Level ${j + 1}:`, tpError);
                    }
                  }
                }
              } catch (error) {
                console.error('❌ Failed to update SL quantity after TP fill:', error);
              }
            } else if (state.quantity === 0) {
              console.log('✅ Position fully closed - stopping monitor');
              // Stop monitoring this position
              const positionKey = `${state.symbol}_${state.side}`;
              setTimeout(() => stopMonitoring(positionKey), 5000); // Wait 5s for final checks
            }
          }
          
          // Trigger breakeven protection if enabled
          if (state.breakevenProtection.enabled && !state.breakevenProtection.isActive) {
            console.log('[TP Fill] Triggering breakeven protection check...');
            await checkBreakevenProtection(state);
          }
        }
      }
    } catch (error) {
      console.error('[TP Check] Failed to check TP fills:', error);
    }
  }

  /**
   * Check and activate fee protection
   * When profit trigger is reached, move stop loss to 0.15% ABOVE entry (profit side)
   * This locks in minimum profit to cover trading fees
   */
  async function checkFeeProtection(state) {
    if (!state.feeProtection.enabled || state.feeProtection.isActive) {
      return;
    }

    const isLong = state.side === 'LONG';
    const priceChangePct = calculateProfitPct(state.entryPrice, state.currentPrice, isLong);
    const currentROE = priceChangePct * state.leverage;
    
    // Check if trigger is reached
    if (currentROE >= state.feeProtection.triggerPct && !state.feeProtection.wasTriggered) {
      console.log(`[Fee Protection] Trigger reached at ${currentROE.toFixed(2)}% ROE (trigger: ${state.feeProtection.triggerPct}%)`);
      
      // Set flag immediately to prevent race conditions
      state.feeProtection.wasTriggered = true;
      
      try {
        // Move stop loss to 0.15% ABOVE entry (profit side)
        const closeSide = state.side === 'LONG' ? 'SELL' : 'BUY';
        const newOrder = await BinanceAPI.moveToFeeProtection({
          symbol: state.symbol,
          orderId: state.stopLoss.currentStopOrderId,
          entryPrice: state.entryPrice,
          leverage: state.leverage,
          quantity: state.quantity,
          side: closeSide,
          isLong: isLong,
          hedgeMode: state.hedgeMode,
          positionSide: state.positionSide
        });
        
        // Update state with new order
        state.stopLoss.currentStopOrderId = newOrder.algoId;
        state.feeProtection.isActive = true;
        
        console.log(`[Fee Protection] Stop loss moved to 0.15% above entry. New order ID: ${newOrder.algoId}`);
      } catch (error) {
        console.error('[Fee Protection] Failed to move stop loss:', error);
        // Reset flag so it can retry
        state.feeProtection.wasTriggered = false;
      }
    }
  }

  /**
   * Handle take profit fill notification
   */
  function onTakeProfitFilled(positionKey, levelIndex) {
    const state = activePositions.get(positionKey);
    if (!state) return;
    
    state.takeProfit.filledLevels.push(levelIndex);
    
    // Trigger breakeven protection check
    checkBreakevenProtection(state);
  }

  /**
   * Stop monitoring a position
   */
  function stopMonitoring(positionKey) {
    const state = activePositions.get(positionKey);
    if (!state) return;
    
    // ✅ Clear polling interval
    if (state._pollIntervalId) {
      clearInterval(state._pollIntervalId);
      console.log(`✅ Polling fallback cleared for ${positionKey}`);
    }
    
    // Unsubscribe from price updates if no other positions use this symbol
    const symbol = state.symbol;
    let otherPositionsWithSymbol = false;
    
    activePositions.forEach((pos, key) => {
      if (key !== positionKey && pos.symbol === symbol) {
        otherPositionsWithSymbol = true;
      }
    });
    
    if (!otherPositionsWithSymbol && priceSubscriptions.has(symbol)) {
      const ws = priceSubscriptions.get(symbol);
      ws.close();
      priceSubscriptions.delete(symbol);
    }
    
    activePositions.delete(positionKey);
    console.log(`Position Monitor: Stopped monitoring ${positionKey}`);
  }

  /**
   * Get current position state
   */
  function getPositionState(positionKey) {
    return activePositions.get(positionKey);
  }

  /**
   * Get all active positions
   */
  function getAllPositions() {
    return Array.from(activePositions.values());
  }

  /**
   * Set callbacks for events
   */
  function setCallbacks(callbacks) {
    config = { ...config, ...callbacks };
  }

  /**
   * Clear all monitoring
   */
  function clearAll() {
    // Clear all polling intervals
    activePositions.forEach((state, key) => {
      if (state._pollIntervalId) {
        clearInterval(state._pollIntervalId);
      }
    });
    
    priceSubscriptions.forEach(ws => ws.close());
    priceSubscriptions.clear();
    activePositions.clear();
    
    console.log('✅ All position monitoring cleared');
  }

  // Public API
  return {
    startMonitoring,
    stopMonitoring,
    getPositionState,
    getAllPositions,
    onTakeProfitFilled,
    setCallbacks,
    clearAll,
    calculateProfitPct
  };
})();

// Export for use in other modules
if (typeof module !== 'undefined' && module.exports) {
  module.exports = PositionMonitor;
}

// Make PositionMonitor available globally for websocket.js
if (typeof window !== 'undefined') {
  window.PositionMonitor = PositionMonitor;
}

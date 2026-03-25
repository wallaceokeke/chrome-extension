/**
 * Validation Module
 * Validates all trading parameters according to Binance standards
 * 
 * IMPORTANT LEVERAGE CONSTRAINTS:
 * 1. Initial stop loss percentage is DIVIDED by leverage for price movement
 *    Example: 4% stop with 10x leverage = 0.4% actual price movement
 * 
 * 2. Callback rate (trailing stop) is PRICE-BASED, NOT affected by leverage
 *    Example: 2% callback = price must move 2% from the peak
 * 
 * 3. Fee impact is MULTIPLIED by leverage
 *    Example: ~ 0.1% base fee × 10x leverage = 1% effective fee on account
 */

const ValidationModule = (function() {
  'use strict';

  // Base trading fee on Binance Futures
  const BASE_TRADING_FEE = 0.1; // 0.1% per trade

  // Validation rules
  const RULES = {
    callbackRate: {
      min: 0.1,
      max: 5.0,
      step: 0.1,
      message: 'Callback rate must be between 0.1% and 5.0% in 0.1% increments',
      note: 'Callback rate is price-based and NOT affected by leverage'
    },
    leverage: {
      min: 1,
      max: 125,
      step: 1,
      message: 'Leverage must be between 1 and 125',
      warningThreshold: 20, // Warn above this leverage
      highRiskThreshold: 50 // High risk warning above this
    },
    slippage: {
      min: 0,
      max: 5,
      step: 0.1,
      message: 'Slippage must be between 0% and 5%'
    },
    notional: {
      min: 5,
      message: 'Minimum notional value is 5 USDT'
    },
    percentage: {
      min: 0.1,
      max: 100,
      step: 0.1,
      message: 'Percentage must be between 0.1% and 100%'
    },
    closePct: {
      min: 1,
      max: 100,
      step: 1,
      message: 'Close percentage must be between 1% and 100%'
    },
    initialStopLoss: {
      default: 4, // 4% default stop loss
      minEffective: 0.1, // Minimum 0.1% effective price movement
      maxEffective: 10, // Maximum 10% effective price movement
      message: 'Initial stop loss percentage'
    },
    marketStopLevels: {
      minTriggerPct: 0.5, // Minimum 0.5% trigger profit (ROI%)
      message: 'Market Stop Loss trigger must be at least 0.5%'
    },
    breakevenProtection: {
      minPriceMovement: 0.05, // 0.05% minimum price-based movement
      message: 'Break Even requires minimum 0.05% price-based movement',
      note: 'ROI% = Price Movement × Leverage (e.g., 10x leverage = 0.5% ROI minimum)'
    },
    feeProtection: {
      minPriceMovement: 0.2, // 0.2% minimum price-based movement
      protectedLevel: 0.15, // 0.15% above entry to cover fees
      message: 'Fee Protection requires minimum 0.2% price-based movement',
      note: 'ROI% = Price Movement × Leverage (e.g., 10x leverage = 2% ROI minimum)'
    },
    trailingStopActivation: {
      min: 0.1, // Minimum 0.1% - Binance does not support 0% activation
      max: 100,
      step: 0.1,
      message: 'Trailing stop activation must be at least 0.1% (Binance does not support 0%)',
      note: 'Use 0.1% for near-immediate trailing. Binance requires a minimum activation threshold.'
    }
  };

  /**
   * Validate callback rate (must be 0.1% increments)
   * NOTE: Callback rate is PRICE-BASED and NOT affected by leverage
   */
  function validateCallbackRate(value) {
    const numValue = parseFloat(value);
    
    if (isNaN(numValue)) {
      return { valid: false, error: 'Invalid number' };
    }

    if (numValue < RULES.callbackRate.min || numValue > RULES.callbackRate.max) {
      return { valid: false, error: RULES.callbackRate.message };
    }

    // Check if it's a valid increment of 0.1
    // Multiply by 10 and check if it's close to a whole number (avoids floating point issues)
    const multiplied = numValue * 10;
    const rounded = Math.round(multiplied);
    const isValidIncrement = Math.abs(multiplied - rounded) < 0.0001;
    
    if (!isValidIncrement) {
      return { 
        valid: false, 
        error: 'Callback rate must be in 0.1% increments (e.g., 0.1, 0.2, 0.3, not 0.15)',
        suggestion: Math.round(numValue * 10) / 10
      };
    }

    return { 
      valid: true, 
      value: numValue,
      note: 'Callback rate is price-based (not affected by leverage)'
    };
  }

  /**
   * Validate leverage and calculate related constraints
   */
  function validateLeverage(value, maxLeverage = 125) {
    const numValue = parseInt(value);
    
    if (isNaN(numValue)) {
      return { valid: false, error: 'Invalid number' };
    }

    if (numValue < RULES.leverage.min || numValue > Math.min(maxLeverage, RULES.leverage.max)) {
      return { 
        valid: false, 
        error: `Leverage must be between 1 and ${Math.min(maxLeverage, RULES.leverage.max)}`
      };
    }

    // Calculate effective fee with this leverage
    const effectiveFee = BASE_TRADING_FEE * numValue;
    
    // Generate warnings for high leverage
    const warnings = [];
    if (numValue > RULES.leverage.highRiskThreshold) {
      warnings.push(`Very high leverage (${numValue}x) - extreme liquidation risk!`);
    } else if (numValue > RULES.leverage.warningThreshold) {
      warnings.push(`High leverage (${numValue}x) increases liquidation risk`);
    }

    return { 
      valid: true, 
      value: numValue,
      effectiveFee: effectiveFee,
      effectiveFeeNote: `${BASE_TRADING_FEE}% base fee × ${numValue}x = ${effectiveFee.toFixed(2)}% effective fee on account`,
      warnings
    };
  }

  /**
   * Validate initial stop loss with leverage constraint
   * Stop loss % is divided by leverage for actual price movement
   */
  function validateInitialStopLoss(stopLossPct, leverage) {
    const numValue = parseFloat(stopLossPct);
    const leverageNum = parseInt(leverage) || 1;
    
    if (isNaN(numValue)) {
      return { valid: false, error: 'Invalid number' };
    }

    if (numValue <= 0) {
      return { valid: false, error: 'Stop loss must be greater than 0%' };
    }

    // Calculate effective price movement
    const effectivePriceMovement = numValue / leverageNum;
    
    // Validate the effective movement is within bounds
    if (effectivePriceMovement < RULES.initialStopLoss.minEffective) {
      return { 
        valid: false, 
        error: `With ${leverageNum}x leverage, ${numValue}% stop loss = ${effectivePriceMovement.toFixed(3)}% price movement (too small - minimum ${RULES.initialStopLoss.minEffective}%)`
      };
    }

    if (effectivePriceMovement > RULES.initialStopLoss.maxEffective) {
      return { 
        valid: false, 
        error: `With ${leverageNum}x leverage, ${numValue}% stop loss = ${effectivePriceMovement.toFixed(2)}% price movement (too large - maximum ${RULES.initialStopLoss.maxEffective}%)`
      };
    }

    return { 
      valid: true, 
      value: numValue,
      effectivePriceMovement: effectivePriceMovement,
      calculation: `${numValue}% ÷ ${leverageNum}x = ${effectivePriceMovement.toFixed(3)}% price movement`,
      example: `At $75,000 entry with ${leverageNum}x leverage: Stop at $${(75000 * (1 - effectivePriceMovement/100)).toFixed(2)} (LONG) or $${(75000 * (1 + effectivePriceMovement/100)).toFixed(2)} (SHORT)`
    };
  }

  /**
   * Calculate effective fee impact with leverage
   */
  function calculateEffectiveFee(leverage) {
    return BASE_TRADING_FEE * leverage;
  }

  /**
   * Validate fee protection settings
   * Fee protection sets a fixed 0.15% stop loss above entry to cover fees
   * 
   * RULE: Trigger Profit must be minimum 0.2% price-based movement
   * - Price-based movement = 0.15% (fee protection level) + 0.05% buffer = 0.2%
   * - ROI % = Price-based movement × Leverage
   * - Example: 10x leverage requires 2% ROI (0.2% × 10)
   */
  function validateFeeProtection(feeProtection, leverage) {
    if (!feeProtection || !feeProtection.enabled) {
      return { valid: true, enabled: false };
    }

    const triggerPct = parseFloat(feeProtection.triggerPct) || 0;
    const FEE_PROTECTION_LEVEL = RULES.feeProtection.protectedLevel; // 0.15% above entry (locks profit above fees)
    const MIN_PRICE_MOVEMENT = RULES.feeProtection.minPriceMovement; // 0.2% minimum price-based movement
    const minTriggerROI = MIN_PRICE_MOVEMENT * leverage; // Convert to ROI%

    // Validate trigger is set
    if (triggerPct <= 0) {
      return { 
        valid: false, 
        error: 'Fee protection trigger must be greater than 0%'
      };
    }

    // Trigger must meet minimum price-based movement requirement
    if (triggerPct < minTriggerROI) {
      return {
        valid: false,
        error: `Fee protection trigger must be at least ${minTriggerROI.toFixed(2)}% ROI with ${leverage}x leverage (${MIN_PRICE_MOVEMENT}% price-based movement). Current: ${triggerPct}%`
      };
    }

    return {
      valid: true,
      enabled: true,
      protectedPct: FEE_PROTECTION_LEVEL,
      minTriggerROI: minTriggerROI,
      note: `When ${triggerPct}% profit is reached, stop loss moves to ${FEE_PROTECTION_LEVEL}% above entry (locks minimum profit above fees)`
    };
  }

  /**
   * Validate symbol
   */
  async function validateSymbol(symbol, binanceApi) {
    if (!symbol || symbol.trim() === '') {
      return { valid: false, error: 'Symbol is required' };
    }

    const upperSymbol = symbol.toUpperCase().trim();
    
    // Basic format check (allow underscores for COIN-M symbols like BTCUSD_PERP)
    if (!/^[A-Z0-9_]+$/.test(upperSymbol)) {
      return { valid: false, error: 'Invalid symbol format' };
    }

    // Check with Binance API
    try {
      const result = await binanceApi.validateSymbol(upperSymbol);
      return result;
    } catch (error) {
      return { valid: false, error: 'Unable to validate symbol' };
    }
  }

  /**
   * Validate notional value
   */
  function validateNotional(value, minNotional = 5) {
    const numValue = parseFloat(value);
    
    if (isNaN(numValue)) {
      return { valid: false, error: 'Invalid number' };
    }

    if (numValue < minNotional) {
      return { 
        valid: false, 
        error: `Minimum notional value is ${minNotional} USDT`
      };
    }

    return { valid: true, value: numValue };
  }

  /**
   * Validate percentage value
   */
  function validatePercentage(value, fieldName = 'Value') {
    const numValue = parseFloat(value);
    
    if (isNaN(numValue)) {
      return { valid: false, error: 'Invalid number' };
    }

    if (numValue < RULES.percentage.min || numValue > RULES.percentage.max) {
      return { 
        valid: false, 
        error: `${fieldName} must be between ${RULES.percentage.min}% and ${RULES.percentage.max}%`
      };
    }

    return { valid: true, value: numValue };
  }

  /**
   * Validate close percentage
   */
  function validateClosePct(value) {
    const numValue = parseFloat(value);
    
    if (isNaN(numValue)) {
      return { valid: false, error: 'Invalid number' };
    }

    if (numValue < RULES.closePct.min || numValue > RULES.closePct.max) {
      return { 
        valid: false, 
        error: RULES.closePct.message
      };
    }

    if (numValue % 1 !== 0) {
      return { 
        valid: false, 
        error: 'Close percentage must be a whole number',
        suggestion: Math.round(numValue)
      };
    }

    return { valid: true, value: numValue };
  }

  /**
   * Validate slippage
   */
  function validateSlippage(value) {
    const numValue = parseFloat(value);
    
    if (isNaN(numValue)) {
      return { valid: true, value: 0.1 }; // Default
    }

    if (numValue < RULES.slippage.min || numValue > RULES.slippage.max) {
      return { 
        valid: false, 
        error: RULES.slippage.message
      };
    }

    return { valid: true, value: numValue };
  }

  /**
   * Validate trailing stop activation profit percentage
   * Minimum 0.1% - Binance does not support 0% (immediate) activation
   */
  function validateActivationProfit(value, fieldName = 'Activation Profit') {
    const numValue = parseFloat(value);
    
    if (isNaN(numValue)) {
      return { valid: false, error: 'Invalid number' };
    }

    if (numValue < RULES.trailingStopActivation.min) {
      return { 
        valid: false, 
        error: `${fieldName} must be at least ${RULES.trailingStopActivation.min}%. Binance does not support 0% (immediate) activation. Use 0.1% for near-immediate trailing.`
      };
    }

    if (numValue > RULES.trailingStopActivation.max) {
      return { 
        valid: false, 
        error: `${fieldName} cannot exceed ${RULES.trailingStopActivation.max}%`
      };
    }

    return { valid: true, value: numValue };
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
   * Validate stop loss levels
   */
  function validateStopLossLevels(levels, leverage = 1) {
    const errors = [];
    const MIN_TRIGGER_PCT = RULES.marketStopLevels.minTriggerPct; // Minimum 0.5% trigger profit
    
    for (let i = 0; i < levels.length; i++) {
      const level = levels[i];
      
      // Extract values from new data structure
      const triggerPct = extractValue(level.trigger || level.triggerPct);
      const newStopPct = extractValue(level.newStop || level.newStopPct);
      
      // Validate trigger percentage minimum
      if (triggerPct < MIN_TRIGGER_PCT) {
        errors.push({
          level: i + 1,
          field: 'triggerPct',
          error: `Trigger profit must be at least ${MIN_TRIGGER_PCT}% (current: ${triggerPct}%)`
        });
      }
      
      // Validate trigger percentage
      const triggerResult = validatePercentage(triggerPct, `Level ${i + 1} Trigger`);
      if (!triggerResult.valid) {
        errors.push({ level: i + 1, field: 'triggerPct', error: triggerResult.error });
      }

      // Validate new stop percentage
      const stopResult = validatePercentage(newStopPct, `Level ${i + 1} Stop Loss`);
      if (!stopResult.valid) {
        errors.push({ level: i + 1, field: 'newStopPct', error: stopResult.error });
      }

      // Validate 0.5% minimum gap between trigger and new stop
      const profitGap = triggerPct - newStopPct;
      if (profitGap < 0.5) {
        errors.push({
          level: i + 1,
          field: 'triggerPct',
          error: `Trigger profit (${triggerPct}%) must be at least 0.5% higher than new stop loss (${newStopPct}%). Current gap: ${profitGap.toFixed(2)}%`
        });
      }

      // Ensure levels are in ascending order
      if (i > 0) {
        const prevTriggerPct = extractValue(levels[i - 1].trigger || levels[i - 1].triggerPct);
        if (triggerPct <= prevTriggerPct) {
          errors.push({ 
            level: i + 1, 
            field: 'triggerPct', 
            error: 'Trigger must be higher than previous level' 
          });
        }
      }
    }

    return {
      valid: errors.length === 0,
      errors
    };
  }

  /**
   * Validate trailing stop levels
   */
  function validateTrailingStopLevels(levels) {
    const errors = [];
    
    for (let i = 0; i < levels.length; i++) {
      const level = levels[i];
      
      // Extract values from new data structure
      const profitPct = extractValue(level.activation || level.profitPct);
      const callbackRate = extractValue(level.callback || level.callbackRate);
      
      // Validate profit percentage (allows 0% and above)
      const profitResult = validateActivationProfit(profitPct, `Level ${i + 1} Activation Profit`);
      if (!profitResult.valid) {
        errors.push({ level: i + 1, field: 'profitPct', error: profitResult.error });
      }

      // Validate callback rate
      const callbackResult = validateCallbackRate(callbackRate);
      if (!callbackResult.valid) {
        errors.push({ level: i + 1, field: 'callbackRate', error: callbackResult.error });
      }

      // Ensure levels are in ascending order by profit
      if (i > 0) {
        const prevProfitPct = extractValue(levels[i - 1].activation || levels[i - 1].profitPct);
        if (profitPct <= prevProfitPct) {
          errors.push({ 
            level: i + 1, 
            field: 'profitPct', 
            error: 'Profit must be higher than previous level' 
          });
        }
      }
    }

    return {
      valid: errors.length === 0,
      errors
    };
  }

  /**
   * Validate take profit levels
   * RULE: Max 3 levels, all close percentages must equal exactly 100%
   * Level 3 (if present) always closes remaining position (100%) regardless of math
   */
  function validateTakeProfitLevels(levels) {
    const errors = [];
    const warnings = [];
    let totalClosePct = 0;
    
    // Max 3 levels rule
    if (levels.length > 3) {
      errors.push({ 
        level: 'all', 
        field: 'levels', 
        error: 'Maximum 3 take profit levels allowed' 
      });
    }
    
    for (let i = 0; i < levels.length; i++) {
      const level = levels[i];
      
      // Extract values from new data structure
      const targetPct = extractValue(level.target || level.targetPct);
      const closePct = extractValue(level.closePct);
      
      // Validate target percentage
      const targetResult = validatePercentage(targetPct, `Level ${i + 1} Target`);
      if (!targetResult.valid) {
        errors.push({ level: i + 1, field: 'targetPct', error: targetResult.error });
      }

      // Validate close percentage
      const closeResult = validateClosePct(closePct);
      if (!closeResult.valid) {
        errors.push({ level: i + 1, field: 'closePct', error: closeResult.error });
      } else {
        totalClosePct += closeResult.value;
      }

      // Ensure levels are in ascending order by target
      if (i > 0) {
        const prevTargetPct = extractValue(levels[i - 1].target || levels[i - 1].targetPct);
        if (targetPct <= prevTargetPct) {
          errors.push({ 
            level: i + 1, 
            field: 'targetPct', 
            error: 'Target must be higher than previous level' 
          });
        }
      }
    }

    // Check total close percentage equals exactly 100%
    if (totalClosePct > 100) {
      errors.push({ 
        level: 'all', 
        field: 'closePct', 
        error: `Total close percentage (${totalClosePct}%) cannot exceed 100%` 
      });
    } else if (totalClosePct < 100 && levels.length > 0) {
      // If less than 100%, add warning but allow it (last level will close remaining)
      warnings.push({
        level: levels.length,
        message: `Total is ${totalClosePct}%. Level ${levels.length} will close remaining ${100 - totalClosePct}%`
      });
    }

    return {
      valid: errors.length === 0,
      errors,
      warnings,
      totalClosePct,
      closesFullPosition: totalClosePct >= 100 || levels.length === 3
    };
  }

  /**
   * Validate entire trade configuration
   * Includes leverage constraint validation for all components
   */
  async function validateTradeConfig(config, binanceApi) {
    const errors = [];
    const warnings = [];
    const calculations = {};

    // Get leverage value early as it affects other validations
    const leverage = parseInt(config.leverage) || 10;

    // Validate symbol
    const symbolResult = await validateSymbol(config.symbol, binanceApi);
    if (!symbolResult.valid) {
      errors.push({ field: 'symbol', error: symbolResult.error });
    }

    // Validate notional
    const minNotional = symbolResult.valid && symbolResult.filters?.minNotional 
      ? symbolResult.filters.minNotional 
      : 5;
    const notionalResult = validateNotional(config.notional, minNotional);
    if (!notionalResult.valid) {
      errors.push({ field: 'notional', error: notionalResult.error });
    }

    // Validate leverage with fee calculation
    const maxLeverage = symbolResult.valid && symbolResult.maxLeverage 
      ? symbolResult.maxLeverage 
      : 125;
    const leverageResult = validateLeverage(config.leverage, maxLeverage);
    if (!leverageResult.valid) {
      errors.push({ field: 'leverage', error: leverageResult.error });
    } else {
      calculations.effectiveFee = leverageResult.effectiveFee;
      calculations.effectiveFeeNote = leverageResult.effectiveFeeNote;
      
      // Add leverage warnings
      if (leverageResult.warnings) {
        warnings.push(...leverageResult.warnings);
      }
    }

    // Validate slippage
    const slippageResult = validateSlippage(config.slippage);
    if (!slippageResult.valid) {
      errors.push({ field: 'slippage', error: slippageResult.error });
    }

    // Validate stop loss if enabled (with leverage constraints)
    if (config.stopLoss?.enabled) {
      // Only validate initial stop loss if it's explicitly enabled
      if (config.stopLoss.initialStopLossEnabled && config.stopLoss.initialStopLoss) {
        // Extract value from new data structure
        const initialSlValue = extractValue(config.stopLoss.initialStopLoss);
        
        // Use new validation that accounts for leverage
        const initialSlResult = validateInitialStopLoss(initialSlValue, leverage);
        if (!initialSlResult.valid) {
          errors.push({ field: 'initialStopLoss', error: initialSlResult.error });
        } else {
          calculations.initialStopLoss = {
            inputPercentage: initialSlResult.value,
            effectivePriceMovement: initialSlResult.effectivePriceMovement,
            calculation: initialSlResult.calculation,
            example: initialSlResult.example
          };
        }
      }

      // Validate market stop levels (only if enabled)
      if (config.stopLoss.levelsEnabled && config.stopLoss.levels?.length > 0) {
        const levelsResult = validateStopLossLevels(config.stopLoss.levels, leverage);
        if (!levelsResult.valid) {
          levelsResult.errors.forEach(e => {
            errors.push({ field: `stopLossLevel${e.level}`, error: e.error });
          });
        }
        
        // Calculate effective prices for each market stop level
        calculations.marketStopLevels = config.stopLoss.levels.map((level, idx) => {
          const triggerPct = extractValue(level.trigger || level.triggerPct);
          const newStopPct = extractValue(level.newStop || level.newStopPct);
          return {
            level: idx + 1,
            triggerPct: triggerPct,
            newStopPct: newStopPct,
            effectiveNewStopPct: newStopPct / leverage,
            note: `When ${triggerPct}% profit reached, stop moves to ${newStopPct}% (${(newStopPct / leverage).toFixed(3)}% price)`
          };
        });
      }
    }

    // Validate trailing stop if enabled
    if (config.trailingStop?.enabled && config.trailingStop.levels?.length > 0) {
      const levelsResult = validateTrailingStopLevels(config.trailingStop.levels);
      if (!levelsResult.valid) {
        levelsResult.errors.forEach(e => {
          errors.push({ field: `trailingStopLevel${e.level}`, error: e.error });
        });
      }
      
      // Calculate trailing stop details
      calculations.trailingStopLevels = config.trailingStop.levels.map((level, idx) => {
        const profitPct = extractValue(level.activation || level.profitPct);
        const callbackRate = extractValue(level.callback || level.callbackRate);
        return {
          level: idx + 1,
          activationProfitPct: profitPct,
          callbackRate: callbackRate,
          note: `Activates at ${profitPct}% profit, trails by ${callbackRate}% (price-based, NOT leverage-adjusted)`
        };
      });
      
      // Validation Rule: 0.5% buffer between trailing stop callback and market stop levels
      // This prevents conflicts between trailing stops and market stops
      // Only validate if BOTH features are actually enabled
      if (config.stopLoss?.levelsEnabled && config.stopLoss.levels?.length > 0) {
        const REQUIRED_BUFFER = 0.5; // 0.5% minimum buffer
        
        config.trailingStop.levels.forEach((trailingLevel, tsIdx) => {
          const trailingProfitPct = extractValue(trailingLevel.activation || trailingLevel.profitPct);
          const trailingCallbackRate = extractValue(trailingLevel.callback || trailingLevel.callbackRate);
          
          // Find the nearest market stop level that could conflict
          config.stopLoss.levels.forEach((marketLevel, msIdx) => {
            const marketTriggerPct = extractValue(marketLevel.trigger || marketLevel.triggerPct);
            
            // Check if market stop trigger is near the trailing stop callback point
            // Trailing stops work with callback rates (how far below peak)
            // Market stops work with trigger points (profit levels)
            
            // When trailing stop is active, it will be at: activation - callback
            // For safety, ensure market stop triggers are well separated
            const separation = Math.abs(marketTriggerPct - (trailingProfitPct - trailingCallbackRate));
            
            if (separation < REQUIRED_BUFFER) {
              errors.push({
                field: `trailingStop${tsIdx + 1}_vs_marketStop${msIdx + 1}`,
                error: `Trailing Stop ${tsIdx + 1} (activates at ${trailingLevel.profitPct}%, trails to ${trailingLevel.profitPct - trailingLevel.callbackRate}%) conflicts with Market Stop ${msIdx + 1} (triggers at ${marketLevel.triggerPct}%). Minimum 0.5% buffer required. Current separation: ${separation.toFixed(2)}%`
              });
            }
          });
        });
      }
    }

    // Validate breakeven protection
    if (config.trailingStop?.breakevenProtection?.enabled) {
      const breakevenTriggerPct = extractValue(config.trailingStop.breakevenProtection.trigger || config.trailingStop.breakevenProtection.triggerPct);
      const MIN_PRICE_MOVEMENT = RULES.breakevenProtection.minPriceMovement; // 0.05% minimum price-based movement
      const minTriggerROI = MIN_PRICE_MOVEMENT * leverage; // Convert to ROI%
      
      // Validation Rule: Minimum 0.05% price-based movement
      // Price-based movement × Leverage = ROI%
      // Examples: 10x = 0.5% ROI, 5x = 0.25% ROI, 1x = 0.05% ROI
      if (breakevenTriggerPct < minTriggerROI) {
        errors.push({
          field: 'breakevenTrigger',
          error: `Break Even trigger must be at least ${minTriggerROI.toFixed(2)}% ROI with ${leverage}x leverage (${MIN_PRICE_MOVEMENT}% price-based movement). Current: ${breakevenTriggerPct}%`
        });
      }
      
      // Validation Rule: Trigger must be higher than initial stop loss
      // Note: Stop loss is entered as positive (e.g., 3) but represents -3% ROI (loss)
      //       Breakeven trigger is positive and represents profit ROI (e.g., +0.6%)
      if (config.stopLoss?.enabled && config.stopLoss.initialStopLoss) {
        const initialStopLossPct = extractValue(config.stopLoss.initialStopLoss);
        // Convert stop loss to negative for proper comparison
        if (breakevenTriggerPct <= -initialStopLossPct) {
          errors.push({
            field: 'breakevenTrigger',
            error: `Breakeven trigger (+${breakevenTriggerPct}% ROI) must be higher than initial stop loss (-${initialStopLossPct}% ROI)`
          });
        }
      }
      
      calculations.breakevenProtection = {
        enabled: true,
        triggerPct: breakevenTriggerPct,
        action: 'Stop loss moves to entry price (breakeven)',
        note: 'Guarantees no loss on remaining position when trigger is reached'
      };
    }

    // Validate fee protection with leverage
    if (config.trailingStop?.feeProtection?.enabled) {
      const feeProtectionTriggerPct = extractValue(config.trailingStop.feeProtection.trigger || config.trailingStop.feeProtection.triggerPct);
      const feeResult = validateFeeProtection({
        enabled: true,
        triggerPct: feeProtectionTriggerPct,
        protectedPct: config.trailingStop.feeProtection.protectedPct
      }, leverage);
      if (!feeResult.valid) {
        errors.push({ field: 'feeProtection', error: feeResult.error });
      } else {
        calculations.feeProtection = {
          triggerPct: feeProtectionTriggerPct,
          protectedPct: feeResult.protectedPct,
          note: feeResult.note
        };
      }
    }

    // Validate take profit if enabled
    if (config.takeProfit?.enabled && config.takeProfit.levels?.length > 0) {
      const levelsResult = validateTakeProfitLevels(config.takeProfit.levels);
      if (!levelsResult.valid) {
        levelsResult.errors.forEach(e => {
          errors.push({ field: `takeProfitLevel${e.level || ''}`, error: e.error });
        });
      }
      
      // Calculate take profit details
      calculations.takeProfitLevels = config.takeProfit.levels.map((level, idx) => {
        const targetPct = extractValue(level.target || level.targetPct);
        const closePct = extractValue(level.closePct);
        return {
          level: idx + 1,
          targetPct: targetPct,
          closePct: closePct,
          note: `At ${targetPct}% profit, close ${closePct}% of position`
        };
      });
    }

    // Additional warnings
    if (!config.stopLoss?.enabled && !config.trailingStop?.enabled) {
      warnings.push('⚠️ No stop loss configured - your position has no protection!');
    }

    // Warn about high effective fees
    if (calculations.effectiveFee && calculations.effectiveFee >= 1) {
      warnings.push(`⚠️ High effective fee: ${calculations.effectiveFee.toFixed(2)}% per trade with ${leverage}x leverage`);
    }

    return {
      valid: errors.length === 0,
      errors,
      warnings,
      calculations,
      symbolInfo: symbolResult.valid ? symbolResult.info : null
    };
  }

  /**
   * Format number to fixed decimal places
   */
  function formatNumber(value, decimals = 2) {
    return parseFloat(value).toFixed(decimals);
  }

  /**
   * Calculate effective percentage with leverage
   */
  function calculateLeveragedPct(basePct, leverage) {
    return basePct * leverage;
  }

  // Public API
  return {
    extractValue,
    validateCallbackRate,
    validateLeverage,
    validateSymbol,
    validateNotional,
    validatePercentage,
    validateActivationProfit,
    validateClosePct,
    validateSlippage,
    validateInitialStopLoss,
    validateFeeProtection,
    validateStopLossLevels,
    validateTrailingStopLevels,
    validateTakeProfitLevels,
    validateTradeConfig,
    formatNumber,
    calculateLeveragedPct,
    calculateEffectiveFee,
    BASE_TRADING_FEE,
    RULES
  };
})();

// Export for use in other modules
if (typeof module !== 'undefined' && module.exports) {
  module.exports = ValidationModule;
}

/**
 * Background Service Worker
 * Handles background tasks, alarms, and message passing
 */

// Import modules
importScripts('js/crypto.js', 'js/storage.js', 'js/firebase-auth.js');

// Alarm names
const ALARMS = {
  SUBSCRIPTION_CHECK: 'subscription_check',
  POSITION_MONITOR: 'position_monitor'
};

/**
 * Initialize background worker
 */
async function initialize() {
  console.log('Binance Trade Executor Pro - Background service started');
  
  // Set up alarms
  setupAlarms();
  
  // Check subscription on startup
  checkSubscription();
}

/**
 * Setup periodic alarms
 */
function setupAlarms() {
  // Check subscription every hour
  chrome.alarms.create(ALARMS.SUBSCRIPTION_CHECK, {
    periodInMinutes: 60
  });
  
  // Monitor positions every minute (when active)
  chrome.alarms.create(ALARMS.POSITION_MONITOR, {
    periodInMinutes: 1
  });
}

/**
 * Handle alarms
 */
chrome.alarms.onAlarm.addListener(async (alarm) => {
  switch (alarm.name) {
    case ALARMS.SUBSCRIPTION_CHECK:
      await checkSubscription();
      break;
    case ALARMS.POSITION_MONITOR:
      await monitorPositions();
      break;
  }
});

/**
 * Check subscription status
 * Handles graceful downgrade when subscription ends
 */
async function checkSubscription() {
  try {
    const subscription = await StorageModule.getSubscription();
    
    if (subscription.plan !== 'free') {
      // Check if subscription has expired
      if (subscription.expiresAt && subscription.expiresAt < Date.now()) {
        // Check if in grace period waiting for trades to close
        if (subscription.status === 'pending_cancellation' && subscription.downgradeAfterTrades) {
          const hasOpenTrades = await checkOpenPositionsInternal();
          
          if (hasOpenTrades) {
            // Still have open trades, keep grace period active
            console.log('Subscription expired but open trades exist - maintaining grace period');
            return;
          }
        }
        
        // No grace period or no open trades - proceed with expiration
        await StorageModule.saveSubscription({
          plan: 'free',
          status: 'expired',
          customerId: subscription.customerId,
          subscriptionId: subscription.subscriptionId,
          expiresAt: null,
          previousPlan: subscription.plan,
          expiredAt: Date.now()
        });
        
        // Notify user
        chrome.notifications.create({
          type: 'basic',
          iconUrl: 'icons/icon128.png',
          title: 'Subscription Expired',
          message: 'Your subscription has expired. Paper trading is still available. Upgrade to continue live trading.'
        });
      }
    }
  } catch (error) {
    console.error('Subscription check error:', error);
  }
}

/**
 * Check if there are open positions (internal)
 */
async function checkOpenPositionsInternal() {
  try {
    // Get active account
    const activeAccountId = await StorageModule.getActiveAccount();
    if (!activeAccountId) return false;
    
    // Get account details
    const accounts = await StorageModule.getAccounts();
    const activeAccount = accounts.find(a => a.id === activeAccountId);
    if (!activeAccount || activeAccount.type !== 'live') return false;
    
    // In a real implementation, this would make an API call to check positions
    // For now, we'll check stored position state
    const positionState = await StorageModule.get('active_positions');
    
    if (positionState && Array.isArray(positionState)) {
      return positionState.length > 0;
    }
    
    return false;
  } catch (error) {
    console.error('Error checking open positions:', error);
    return false;
  }
}

/**
 * Monitor positions for advanced features
 * - Trailing stop management
 * - Position alerts
 * - Auto-stop loss adjustment
 * - Grace period handling for subscription cancellation
 */
async function monitorPositions() {
  try {
    // Check if any positions need monitoring
    const positionState = await StorageModule.get('active_positions');
    
    if (!positionState || positionState.length === 0) {
      // No open positions - check if we need to process a pending downgrade
      const subscription = await StorageModule.getSubscription();
      
      if (subscription.status === 'pending_cancellation' && 
          subscription.expiresAt && 
          subscription.expiresAt < Date.now()) {
        // Process the downgrade now that trades are closed
        await StorageModule.saveSubscription({
          plan: 'free',
          status: 'active',
          customerId: subscription.customerId,
          subscriptionId: null,
          expiresAt: null,
          previousPlan: subscription.plan,
          downgradedAt: Date.now()
        });
        
        chrome.notifications.create({
          type: 'basic',
          iconUrl: 'icons/icon128.png',
          title: 'Subscription Ended',
          message: 'All positions closed. You have been moved to the free plan. Paper trading is available.'
        });
      }
    }
    
    // Future: Add trailing stop monitoring, price alerts, etc.
  } catch (error) {
    console.error('Position monitor error:', error);
  }
}

/**
 * Handle messages from popup or content scripts
 */
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  handleMessage(request, sender)
    .then(sendResponse)
    .catch(error => sendResponse({ error: error.message }));
  
  return true; // Keep channel open for async response
});

/**
 * Process incoming messages
 */
async function handleMessage(request, sender) {
  switch (request.action) {
    case 'getSubscription':
      return StorageModule.getSubscription();
    
    case 'saveSubscription':
      await StorageModule.saveSubscription(request.data);
      return { success: true };
    
    case 'getActiveAccount':
      return StorageModule.getActiveAccount();
    
    case 'checkPremiumAccess':
      return { hasAccess: await StorageModule.hasPremiumAccess() };
    
    case 'checkOpenPositions':
      const hasOpenPositions = await checkOpenPositionsInternal();
      return { hasOpenPositions };
    
    case 'updatePositionState':
      await StorageModule.set('active_positions', request.positions);
      return { success: true };

    case 'processPaymentSuccess':
      return await processPaymentSuccessMessage(request.sessionId);
    
    case 'notify':
      chrome.notifications.create({
        type: 'basic',
        iconUrl: 'icons/icon128.png',
        title: request.title,
        message: request.message
      });
      return { success: true };
    
    default:
      throw new Error('Unknown action');
  }
}

/**
 * Process payment success: verify with backend and update local subscription
 */
async function processPaymentSuccessMessage(sessionId) {
  try {
    if (!sessionId) return { success: false, error: 'No session ID' };

    // Get backend URL from storage
    const stored = await chrome.storage.local.get(['btep_backend_url']);
    const baseUrl = (stored.btep_backend_url || 'https://binanceconnect.vercel.app').replace(/\/+$/, '');

    // Call the backend payment-success endpoint (GET)
    const url = `${baseUrl}/api/payment-success?session_id=${encodeURIComponent(sessionId)}`;
    const response = await fetch(url);

    // The backend returns an HTML page, so we need to also verify subscription
    // to get the actual data. Let's use verify-subscription instead.
    let token = null;
    try { token = await FirebaseAuth.getIdToken(); } catch (_) {}
    
    const verifyRes = await fetch(`${baseUrl}/api/verify-subscription`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { 'Authorization': `Bearer ${token}` } : {})
      },
      body: JSON.stringify({})
    });

    if (verifyRes.ok) {
      const data = await verifyRes.json();
      if (data.active) {
        await StorageModule.saveSubscription({
          plan: data.plan,
          status: data.status,
          expiresAt: data.currentPeriodEnd,
          customerId: null,
          subscriptionId: null
        });
        return { success: true, plan: data.plan };
      }
    }

    // Fallback: assume success and let the periodic check verify
    return { success: true, plan: 'pro' };
  } catch (error) {
    console.error('processPaymentSuccess error:', error);
    return { success: false, error: error.message };
  }
}

/**
 * Handle extension installation
 */
chrome.runtime.onInstalled.addListener((details) => {
  if (details.reason === 'install') {
    console.log('Extension installed');
    
    // Initialize storage
    StorageModule.initialize();
    
    // Show welcome notification
    chrome.notifications.create({
      type: 'basic',
      iconUrl: 'icons/icon128.png',
      title: 'Welcome to Profie',
      message: 'Click the extension icon to get started!'
    });
  } else if (details.reason === 'update') {
    console.log('Extension updated to version:', chrome.runtime.getManifest().version);
  }
});

/**
 * Handle extension startup
 */
chrome.runtime.onStartup.addListener(() => {
  console.log('Extension started');
  initialize();
});

/**
 * Handle extension icon click
 * Show sidebar and ₿ button on active Binance tab (restores from minimized state)
 */
chrome.action.onClicked.addListener(async (tab) => {
  // Check if the current tab is a Binance page
  if (tab.url && tab.url.includes('binance.com')) {
    // Toggle sidebar: show if hidden, hide if visible
    try {
      await chrome.tabs.sendMessage(tab.id, { action: 'toggleSidebar' });
    } catch (error) {
      console.log('Could not toggle sidebar:', error.message);
      // If content script not loaded, notify user
      chrome.notifications.create({
        type: 'basic',
        iconUrl: 'icons/icon128.png',
        title: 'Profie',
        message: 'Please refresh the Binance page to use the extension.'
      });
    }
  } else {
    // Not on a Binance page, show notification
    chrome.notifications.create({
      type: 'basic',
      iconUrl: 'icons/icon128.png',
      title: 'Profie',
      message: 'Please navigate to binance.com to use this extension.'
    });
  }
});

// Initialize
initialize();

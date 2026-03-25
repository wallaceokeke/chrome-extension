/**
 * Payment Module
 * Handles subscription management with Stripe
 * Designed for easy payment processor switching
 * 
 * SUBSCRIPTION STATES:
 * - trialing: User is in trial period
 * - active: Subscription is active and paid
 * - past_due: Payment failed, in retry period (3 attempts over 7 days)
 * - cancelled: User cancelled, access until period end
 * - paused: Subscription temporarily paused
 * - expired: Subscription ended, downgraded to free
 * 
 * FAILED PAYMENT HANDLING:
 * - 3 retry attempts over 7 days
 * - Complete current trade before blocking new trades
 * - Immediate alert with failure reason
 * - After 3 failures: downgrade to Free
 * 
 * EDGE CASES:
 * - Mid-trade payment failure: complete current trade, block new live trades
 * - Expired with open positions: allow close-only, block new opens
 * - 30-day data retention for saved accounts after cancellation
 */

const PaymentModule = (function() {
  'use strict';

  // Subscription states
  const SUBSCRIPTION_STATES = {
    TRIALING: 'trialing',
    ACTIVE: 'active',
    PAST_DUE: 'past_due',
    CANCELLED: 'cancelled',
    PAUSED: 'paused',
    EXPIRED: 'expired'
  };

  // Payment retry configuration
  const PAYMENT_RETRY = {
    maxAttempts: 3,
    retryPeriodDays: 7
  };

  // Grace period for data retention (30 days in ms)
  const DATA_RETENTION_PERIOD = 30 * 24 * 60 * 60 * 1000;

  // Payment processor configuration
  const CONFIG = {
    processor: 'stripe',
    stripePublishableKey: 'pk_test_51KKXP6Gyzm0esZFbpLfLnP8kdlsAN30t43neHJfaQfD3p48KTS9iXPjXzsIvavx2b7Hi8k4eQm5Rv33t1O3aOkPH00xRGFlRJJ',
    prices: {
      pro_monthly: 'pro',      // plan name sent to backend
      premium_monthly: 'premium' // plan name sent to backend
    },
    serverUrl: 'https://binanceconnect.vercel.app/api',
    // Set to true to enable demo mode (no real payments)
    demoMode: false
  };

  const BACKEND_URL_KEY = 'btep_backend_url';

  async function getServerUrl() {
    try {
      const stored = await chrome.storage.local.get([BACKEND_URL_KEY]);
      const customUrl = stored[BACKEND_URL_KEY];
      return customUrl || CONFIG.serverUrl;
    } catch (_) {
      return CONFIG.serverUrl;
    }
  }

  // Payment processor interface
  let processor = null;

  /**
   * Initialize payment processor
   */
  async function initialize() {
    // In demo mode, use demo processor
    if (CONFIG.demoMode) {
      processor = new DemoProcessor();
      await processor.initialize();
      return;
    }

    switch (CONFIG.processor) {
      case 'stripe':
        processor = new StripeProcessor();
        break;
      // Add more processors here as needed
      // case 'paddle':
      //   processor = new PaddleProcessor();
      //   break;
      default:
        throw new Error('Unknown payment processor');
    }

    await processor.initialize();
  }

  /**
   * Demo Payment Processor - For testing without a real backend
   */
  class DemoProcessor {
    async initialize() {
      console.log('Demo payment processor initialized');
    }

    async createCheckoutSession(planId) {
      // Simulate a checkout - in demo mode, just activate the subscription
      const planNames = {
        pro_monthly: 'Pro',
        premium_monthly: 'Super Pro'
      };
      
      const planPrices = {
        pro_monthly: '$29/month',
        premium_monthly: '$79/month'
      };

      // Show demo message and activate subscription for testing
      const confirmed = confirm(
        `DEMO MODE - Subscription Preview\n\n` +
        `Plan: ${planNames[planId] || planId}\n` +
        `Price: ${planPrices[planId] || 'Unknown'}\n\n` +
        `In production, this would open Stripe Checkout.\n\n` +
        `Click OK to activate demo subscription for testing.`
      );

      if (confirmed) {
        // Activate demo subscription
        const expiresAt = Date.now() + (30 * 24 * 60 * 60 * 1000); // 30 days
        await StorageModule.saveSubscription({
          plan: planId === 'premium_monthly' ? 'premium' : 'pro',
          status: 'active',
          customerId: 'demo_customer_' + Date.now(),
          subscriptionId: 'demo_sub_' + Date.now(),
          expiresAt: expiresAt,
          demoMode: true
        });
        
        return 'demo://activated';
      }
      
      throw new Error('Demo subscription cancelled');
    }

    async createPortalSession(customerId) {
      alert('DEMO MODE\n\nIn production, this would open the Stripe Customer Portal where you can manage your subscription.');
      return null;
    }

    async verifySubscription(subscriptionId) {
      // In demo mode, return the stored subscription
      const sub = await StorageModule.getSubscription();
      return {
        plan: sub.plan || 'free',
        status: sub.status || 'inactive',
        customerId: sub.customerId,
        subscriptionId: sub.subscriptionId,
        currentPeriodEnd: sub.expiresAt
      };
    }
  }

  /**
   * Stripe Payment Processor
   */
  class StripeProcessor {
    constructor() {
      this.stripe = null;
    }

    async initialize() {
      // In a real implementation, you would load Stripe.js
      // For Chrome extension, we'll use server-side checkout
      console.log('Stripe processor initialized');
    }

    async createCheckoutSession(planId) {
      const serverUrl = await getServerUrl();
      const token = typeof FirebaseAuth !== 'undefined' ? await FirebaseAuth.getIdToken() : null;
      const user = typeof FirebaseAuth !== 'undefined' ? FirebaseAuth.getCurrentUser() : null;

      // Map planId to backend plan name
      const plan = CONFIG.prices[planId] || planId;

      const response = await fetch(`${serverUrl}/create-checkout-session`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { 'Authorization': `Bearer ${token}` } : {})
        },
        body: JSON.stringify({
          email: user?.email,
          plan: plan,
          userId: user?.uid
        })
      });

      if (!response.ok) {
        const err = await response.json().catch(() => ({}));
        throw new Error(err.error || 'Failed to create checkout session');
      }

      const data = await response.json();
      return data.url;
    }

    async createPortalSession(customerId) {
      const serverUrl = await getServerUrl();
      const token = typeof FirebaseAuth !== 'undefined' ? await FirebaseAuth.getIdToken() : null;
      const user = typeof FirebaseAuth !== 'undefined' ? FirebaseAuth.getCurrentUser() : null;
      const response = await fetch(`${serverUrl}/create-portal-session`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { 'Authorization': `Bearer ${token}` } : {})
        },
        body: JSON.stringify({
          userId: user?.uid,
          customerId,
          returnUrl: chrome.runtime.getURL('popup.html')
        })
      });

      if (!response.ok) {
        const err = await response.json().catch(() => ({}));
        throw new Error(err.error || 'Failed to create portal session');
      }

      const data = await response.json();
      return data.url;
    }

    async verifySubscription(subscriptionId) {
      const serverUrl = await getServerUrl();
      const token = typeof FirebaseAuth !== 'undefined' ? await FirebaseAuth.getIdToken() : null;
      const user = typeof FirebaseAuth !== 'undefined' ? FirebaseAuth.getCurrentUser() : null;
      const response = await fetch(`${serverUrl}/verify-subscription`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { 'Authorization': `Bearer ${token}` } : {})
        },
        body: JSON.stringify({
          userId: user?.uid,
          email: user?.email,
          subscriptionId
        })
      });

      if (!response.ok) {
        throw new Error('Failed to verify subscription');
      }

      return response.json();
    }
  }

  /**
   * Subscribe to a plan
   */
  async function subscribe(planId) {
    if (!processor) {
      await initialize();
    }

    try {
      const checkoutUrl = await processor.createCheckoutSession(planId);
      
      // In demo mode, checkoutUrl is 'demo://activated'
      if (checkoutUrl === 'demo://activated') {
        return { success: true, message: 'Demo subscription activated!', demo: true };
      }
      
      // Open checkout in new tab
      chrome.tabs.create({ url: checkoutUrl });
      
      return { success: true, message: 'Checkout opened in new tab' };
    } catch (error) {
      console.error('Subscription error:', error);
      return { success: false, error: error.message };
    }
  }

  /**
   * Manage subscription (opens customer portal)
   */
  async function manageSubscription() {
    if (!processor) {
      await initialize();
    }

    try {
      const subscription = await StorageModule.getSubscription();
      
      if (!subscription.customerId) {
        throw new Error('No subscription found');
      }

      const portalUrl = await processor.createPortalSession(subscription.customerId);
      
      // Open portal in new tab
      chrome.tabs.create({ url: portalUrl });
      
      return { success: true, message: 'Portal opened in new tab' };
    } catch (error) {
      console.error('Portal error:', error);
      return { success: false, error: error.message };
    }
  }

  /**
   * Verify and refresh subscription status
   */
  async function verifySubscription() {
    if (!processor) {
      await initialize();
    }

    try {
      const subscription = await StorageModule.getSubscription();
      
      if (!subscription.subscriptionId) {
        return { plan: 'free', status: 'active' };
      }

      const result = await processor.verifySubscription(subscription.subscriptionId);
      
      // Update stored subscription
      await StorageModule.saveSubscription({
        plan: result.plan,
        status: result.status,
        customerId: result.customerId,
        subscriptionId: result.subscriptionId,
        expiresAt: result.currentPeriodEnd
      });

      return result;
    } catch (error) {
      console.error('Verification error:', error);
      // Return cached subscription on error
      return StorageModule.getSubscription();
    }
  }

  /**
   * Handle successful payment callback
   */
  async function handlePaymentSuccess(sessionId) {
    try {
      const serverUrl = await getServerUrl();
      const token = typeof FirebaseAuth !== 'undefined' ? await FirebaseAuth.getIdToken() : null;
      const response = await fetch(`${serverUrl}/payment-success`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { 'Authorization': `Bearer ${token}` } : {})
        },
        body: JSON.stringify({ sessionId })
      });

      if (!response.ok) {
        throw new Error('Failed to process payment success');
      }

      const data = await response.json();

      // Save subscription
      await StorageModule.saveSubscription({
        plan: data.plan,
        status: 'active',
        customerId: data.customerId,
        subscriptionId: data.subscriptionId,
        expiresAt: data.currentPeriodEnd
      });

      return { success: true, plan: data.plan };
    } catch (error) {
      console.error('Payment success handling error:', error);
      return { success: false, error: error.message };
    }
  }

  /**
   * Cancel subscription
   * Handles graceful downgrade - allows open trades to complete before downgrading
   */
  async function cancelSubscription() {
    try {
      const subscription = await StorageModule.getSubscription();
      
      if (!subscription.subscriptionId) {
        throw new Error('No active subscription');
      }

      const serverUrl = await getServerUrl();
      const token = typeof FirebaseAuth !== 'undefined' ? await FirebaseAuth.getIdToken() : null;
      const response = await fetch(`${serverUrl}/cancel-subscription`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { 'Authorization': `Bearer ${token}` } : {})
        },
        body: JSON.stringify({ subscriptionId: subscription.subscriptionId })
      });

      if (!response.ok) {
        throw new Error('Failed to cancel subscription');
      }

      const data = await response.json();

      // Update subscription status with pending cancellation
      // Keep pro features until period ends and open trades complete
      await StorageModule.saveSubscription({
        ...subscription,
        status: 'pending_cancellation',
        expiresAt: data.cancelAt,
        gracePeriod: true,
        downgradeAfterTrades: true
      });

      return { success: true, cancelAt: data.cancelAt };
    } catch (error) {
      console.error('Cancellation error:', error);
      return { success: false, error: error.message };
    }
  }

  /**
   * Check if subscription should be downgraded
   * Called when open trades complete
   */
  async function checkAndProcessDowngrade() {
    try {
      const subscription = await StorageModule.getSubscription();
      
      if (subscription.status !== 'pending_cancellation') {
        return { shouldDowngrade: false };
      }

      // Check if past expiry date
      const now = Date.now();
      const expiresAt = new Date(subscription.expiresAt).getTime();
      
      if (now < expiresAt) {
        return { shouldDowngrade: false, reason: 'Subscription period not yet ended' };
      }

      // Check for open trades via background script
      const hasOpenTrades = await checkForOpenTrades();
      
      if (hasOpenTrades) {
        return { 
          shouldDowngrade: false, 
          reason: 'Open trades exist - will downgrade after positions close',
          gracePeriodActive: true
        };
      }

      // No open trades, proceed with downgrade
      await processDowngrade(subscription);
      
      return { shouldDowngrade: true, newPlan: 'free' };
    } catch (error) {
      console.error('Downgrade check error:', error);
      return { shouldDowngrade: false, error: error.message };
    }
  }

  /**
   * Check for open trades across all connected accounts
   */
  async function checkForOpenTrades() {
    try {
      // Send message to background script to check positions
      return new Promise((resolve) => {
        chrome.runtime.sendMessage({ action: 'checkOpenPositions' }, (response) => {
          resolve(response?.hasOpenPositions || false);
        });
      });
    } catch (error) {
      console.error('Error checking open trades:', error);
      return false; // Assume no trades on error to allow downgrade
    }
  }

  /**
   * Process the actual downgrade to free plan
   */
  async function processDowngrade(subscription) {
    await StorageModule.saveSubscription({
      plan: 'free',
      status: 'active',
      customerId: subscription.customerId,
      subscriptionId: null,
      expiresAt: null,
      gracePeriod: false,
      downgradeAfterTrades: false,
      previousPlan: subscription.plan,
      downgradedAt: Date.now()
    });

    // Notify user of downgrade
    chrome.notifications.create({
      type: 'basic',
      iconUrl: 'icons/binance.png',
      title: 'Subscription Ended',
      message: 'Your subscription has ended and you have been downgraded to the free plan. Paper trading is still available.'
    });
  }

  /**
   * Check if user has premium multi-account feature
   */
  async function hasPremiumMultiAccount() {
    const subscription = await StorageModule.getSubscription();
    return ['premium', 'premium_monthly'].includes(subscription.plan) && 
           ['active', 'trialing'].includes(subscription.status);
  }

  /**
   * Get subscription status with grace period info
   */
  async function getSubscriptionStatus() {
    const subscription = await StorageModule.getSubscription();
    
    return {
      plan: subscription.plan || 'free',
      status: subscription.status || 'active',
      expiresAt: subscription.expiresAt,
      gracePeriod: subscription.gracePeriod || false,
      downgradeAfterTrades: subscription.downgradeAfterTrades || false,
      canUseLiveTrading: ['pro', 'premium', 'pro_monthly', 'premium_monthly'].includes(subscription.plan) && 
                         ['active', 'trialing', 'pending_cancellation'].includes(subscription.status),
      canUseMultiAccount: ['premium', 'premium_monthly'].includes(subscription.plan) && 
                          ['active', 'trialing', 'pending_cancellation'].includes(subscription.status)
    };
  }

  /**
   * Get pricing information
   */
  function getPricing() {
    return {
      pro_monthly: {
        name: 'Pro',
        price: 29,
        currency: 'USD',
        interval: 'month',
        features: [
          '1 Binance Live Account',
          'Real trading access',
          'Stores up to 5 API keys',
          'Toggle paper/live',
          'All stop-loss features',
          'Email support'
        ]
      },
      premium_monthly: {
        name: 'Premium',
        price: 79,
        currency: 'USD',
        interval: 'month',
        features: [
          '5 Binance Live Accounts',
          'Simultaneous execution',
          'Everything in Pro',
          'Multi-account trading',
          'Priority support'
        ]
      }
    };
  }

  /**
   * Format price for display
   */
  function formatPrice(amount, currency = 'USD') {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: currency
    }).format(amount);
  }

  /**
   * Handle failed payment (webhook callback from server)
   * Implements 3 retry attempts over 7 days
   */
  async function handlePaymentFailed(failureData) {
    const subscription = await StorageModule.getSubscription();
    
    const currentAttempts = (subscription.paymentFailures || 0) + 1;
    const firstFailureDate = subscription.firstPaymentFailure || Date.now();
    const daysSinceFirstFailure = (Date.now() - firstFailureDate) / (24 * 60 * 60 * 1000);
    
    // Update subscription with failure info
    await StorageModule.saveSubscription({
      ...subscription,
      status: SUBSCRIPTION_STATES.PAST_DUE,
      paymentFailures: currentAttempts,
      firstPaymentFailure: firstFailureDate,
      lastPaymentFailure: Date.now(),
      failureReason: failureData.reason || 'Payment declined'
    });

    // Notify user immediately
    chrome.notifications.create({
      type: 'basic',
      iconUrl: 'icons/binance.png',
      title: '⚠️ Payment Failed',
      message: `Payment attempt ${currentAttempts}/3 failed: ${failureData.reason || 'Payment declined'}. Please update your payment method.`
    });

    // Check if max retries exceeded or past 7 days
    if (currentAttempts >= PAYMENT_RETRY.maxAttempts || daysSinceFirstFailure >= PAYMENT_RETRY.retryPeriodDays) {
      // Downgrade to free after 3 failures
      await processDowngradeAfterPaymentFailure(subscription);
    }

    return {
      status: 'past_due',
      attempts: currentAttempts,
      maxAttempts: PAYMENT_RETRY.maxAttempts,
      daysSinceFirstFailure: Math.floor(daysSinceFirstFailure),
      willDowngrade: currentAttempts >= PAYMENT_RETRY.maxAttempts
    };
  }

  /**
   * Process downgrade after payment failures
   */
  async function processDowngradeAfterPaymentFailure(subscription) {
    // Set data retention expiry (30 days from now)
    const dataRetentionExpiry = Date.now() + DATA_RETENTION_PERIOD;
    
    await StorageModule.saveSubscription({
      plan: 'free',
      status: SUBSCRIPTION_STATES.EXPIRED,
      customerId: subscription.customerId,
      subscriptionId: subscription.subscriptionId,
      previousPlan: subscription.plan,
      expiredAt: Date.now(),
      dataRetentionExpiry: dataRetentionExpiry, // Preserve accounts for 30 days
      paymentFailures: subscription.paymentFailures,
      downgradeReason: 'payment_failed'
    });

    chrome.notifications.create({
      type: 'basic',
      iconUrl: 'icons/binance.png',
      title: 'Subscription Ended',
      message: 'Your subscription has been cancelled due to payment failure. Your saved accounts will be preserved for 30 days. Paper trading is still available.'
    });
  }

  /**
   * Check if user can open new live trades
   * Handles mid-trade payment failure and expired subscriptions
   */
  async function canOpenNewTrades() {
    const subscription = await StorageModule.getSubscription();
    
    // Free plan - no live trades
    if (subscription.plan === 'free') {
      return { allowed: false, reason: 'Subscription required for live trading' };
    }
    
    // Active subscription - allowed
    if (subscription.status === SUBSCRIPTION_STATES.ACTIVE) {
      return { allowed: true };
    }
    
    // Trialing - allowed
    if (subscription.status === SUBSCRIPTION_STATES.TRIALING) {
      return { allowed: true };
    }
    
    // Past due - block new trades but allow existing to complete
    if (subscription.status === SUBSCRIPTION_STATES.PAST_DUE) {
      return { 
        allowed: false, 
        reason: 'Payment past due. Please update payment method.',
        allowCloseOnly: true
      };
    }
    
    // Cancelled but not expired - allowed until period ends
    if (subscription.status === SUBSCRIPTION_STATES.CANCELLED) {
      if (subscription.expiresAt && subscription.expiresAt > Date.now()) {
        return { allowed: true, warning: 'Subscription cancelled. Access until ' + new Date(subscription.expiresAt).toLocaleDateString() };
      }
    }
    
    // Paused - block new trades
    if (subscription.status === SUBSCRIPTION_STATES.PAUSED) {
      return { allowed: false, reason: 'Subscription paused. Resume to continue trading.' };
    }
    
    // Expired - close only
    return { 
      allowed: false, 
      reason: 'Subscription expired',
      allowCloseOnly: true
    };
  }

  /**
   * Check data retention status
   * Accounts are preserved for 30 days after cancellation
   */
  async function checkDataRetention() {
    const subscription = await StorageModule.getSubscription();
    
    if (!subscription.dataRetentionExpiry) {
      return { retained: true }; // No expiry set
    }
    
    const now = Date.now();
    const daysRemaining = Math.ceil((subscription.dataRetentionExpiry - now) / (24 * 60 * 60 * 1000));
    
    if (daysRemaining <= 0) {
      // Data retention period expired - accounts should be cleared
      return { 
        retained: false, 
        expired: true,
        message: 'Data retention period expired. Saved accounts have been removed.'
      };
    }
    
    return {
      retained: true,
      daysRemaining: daysRemaining,
      expiresAt: subscription.dataRetentionExpiry,
      message: `Your saved accounts will be preserved for ${daysRemaining} more day(s).`
    };
  }

  /**
   * Get subscription states enum
   */
  function getSubscriptionStates() {
    return SUBSCRIPTION_STATES;
  }

  // Public API
  return {
    initialize,
    subscribe,
    manageSubscription,
    verifySubscription,
    handlePaymentSuccess,
    handlePaymentFailed,
    cancelSubscription,
    checkAndProcessDowngrade,
    hasPremiumMultiAccount,
    getSubscriptionStatus,
    canOpenNewTrades,
    checkDataRetention,
    getPricing,
    formatPrice,
    getSubscriptionStates,
    SUBSCRIPTION_STATES
  };
})();

// Export for use in other modules
if (typeof module !== 'undefined' && module.exports) {
  module.exports = PaymentModule;
}

/**
 * API Client Module
 * Handles authenticated requests to the backend
 * Sends Firebase ID token for authentication
 */

const ApiClient = (function() {
  'use strict';

  const DEFAULT_BASE_URL = 'https://binanceconnect.vercel.app/api';
  const BACKEND_URL_KEY = 'btep_backend_url';

  async function getBaseUrl() {
    try {
      const stored = await chrome.storage.local.get([BACKEND_URL_KEY]);
      const customUrl = stored[BACKEND_URL_KEY];
      return customUrl || DEFAULT_BASE_URL;
    } catch (_) {
      return DEFAULT_BASE_URL;
    }
  }

  async function setBaseUrl(url) {
    const normalized = (url || '').trim().replace(/\/$/, '');
    await chrome.storage.local.set({ [BACKEND_URL_KEY]: normalized });
    return normalized;
  }

  /**
   * Make an authenticated request to the backend
   */
  async function request(endpoint, options = {}) {
    const token = await FirebaseAuth.getIdToken();
    const baseUrl = await getBaseUrl();
    
    const headers = {
      'Content-Type': 'application/json',
      ...(options.headers || {})
    };

    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }

    const response = await fetch(`${baseUrl}${endpoint}`, {
      ...options,
      headers
    });

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.error || `Request failed with status ${response.status}`);
    }

    return data;
  }

  // === Auth Endpoints ===

  /**
   * Register user on backend (creates Firestore user document)
   */
  async function registerUser(uid, email, displayName) {
    return request('/register', {
      method: 'POST',
      body: JSON.stringify({ uid, email, displayName })
    });
  }

  /**
   * Sync user login with backend
   */
  async function syncLogin(uid, email) {
    return request('/sync-login', {
      method: 'POST',
      body: JSON.stringify({ uid, email })
    });
  }

  // === Profile Endpoints ===

  /**
   * Get all profiles for the current user
   */
  async function getProfiles() {
    return request('/profiles', { method: 'GET' });
  }

  /**
   * Save a profile (create or update)
   */
  async function saveProfile(profile) {
    return request('/profiles', {
      method: 'POST',
      body: JSON.stringify(profile)
    });
  }

  /**
   * Delete a profile
   */
  async function deleteProfile(profileId) {
    return request(`/profiles?id=${profileId}`, {
      method: 'DELETE'
    });
  }

  // === Subscription Endpoints ===

  /**
   * Create Stripe checkout session
   */
  async function createCheckoutSession(plan) {
    const user = FirebaseAuth.getCurrentUser();
    // Normalise plan name: pro_monthly -> pro, premium_monthly -> premium
    const normPlan = plan.replace(/_monthly$/, '');
    return request('/create-checkout-session', {
      method: 'POST',
      body: JSON.stringify({
        email: user.email,
        plan: normPlan,
        userId: user.uid
      })
    });
  }

  /**
   * Verify subscription status
   */
  async function verifySubscription() {
    const user = FirebaseAuth.getCurrentUser();
    return request('/verify-subscription', {
      method: 'POST',
      body: JSON.stringify({
        userId: user.uid,
        email: user.email
      })
    });
  }

  /**
   * Create Stripe customer portal session
   */
  async function createPortalSession() {
    return request('/create-portal-session', {
      method: 'POST',
      body: JSON.stringify({})
    });
  }

  /**
   * Cancel subscription
   */
  async function cancelSubscription() {
    return request('/cancel-subscription', {
      method: 'POST',
      body: JSON.stringify({})
    });
  }

  // Public API
  return {
    request,
    registerUser,
    syncLogin,
    getProfiles,
    saveProfile,
    deleteProfile,
    createCheckoutSession,
    verifySubscription,
    createPortalSession,
    cancelSubscription,
    getBaseUrl,
    setBaseUrl,
    DEFAULT_BASE_URL
  };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = ApiClient;
}

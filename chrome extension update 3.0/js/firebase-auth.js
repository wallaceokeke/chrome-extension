/**
 * Firebase Authentication Module
 * Uses Firebase Auth REST API (no SDK needed for Chrome Extension MV3)
 * Handles registration, login, token refresh, and session management
 */

const FirebaseAuth = (function() {
  'use strict';

  const API_KEY = 'AIzaSyA02GtQB3Cw7Kcpa-k66qOs-8u24ep0BYY';
  const PROJECT_ID = 'chromextension-c3c7a';
  const AUTH_BASE = 'https://identitytoolkit.googleapis.com/v1';
  const TOKEN_BASE = 'https://securetoken.googleapis.com/v1';

  // Storage keys
  const STORAGE_KEYS = {
    USER: 'btep_firebase_user',
    ID_TOKEN: 'btep_id_token',
    REFRESH_TOKEN: 'btep_refresh_token',
    TOKEN_EXPIRY: 'btep_token_expiry'
  };

  let currentUser = null;
  let idToken = null;
  let refreshToken = null;
  let tokenExpiry = 0;
  let authStateCallbacks = [];

  /**
   * Initialize - restore session from storage
   */
  async function initialize() {
    return new Promise((resolve) => {
      chrome.storage.local.get([
        STORAGE_KEYS.USER,
        STORAGE_KEYS.ID_TOKEN,
        STORAGE_KEYS.REFRESH_TOKEN,
        STORAGE_KEYS.TOKEN_EXPIRY
      ], async (result) => {
        currentUser = result[STORAGE_KEYS.USER] || null;
        idToken = result[STORAGE_KEYS.ID_TOKEN] || null;
        refreshToken = result[STORAGE_KEYS.REFRESH_TOKEN] || null;
        tokenExpiry = result[STORAGE_KEYS.TOKEN_EXPIRY] || 0;

        // If we have a refresh token, try to refresh the session
        if (refreshToken && currentUser) {
          try {
            // Check if token is expired or about to expire (5 min buffer)
            if (Date.now() >= tokenExpiry - 300000) {
              await refreshIdToken();
            }
            notifyAuthStateChange(currentUser);
          } catch (error) {
            console.error('Session restore failed:', error);
            await clearSession();
            notifyAuthStateChange(null);
          }
        } else {
          notifyAuthStateChange(null);
        }

        resolve(currentUser);
      });
    });
  }

  /**
   * Register a new user with email, password, and display name
   */
  async function register(email, password, displayName) {
    // Step 1: Create the account
    const signUpResponse = await fetch(`${AUTH_BASE}/accounts:signUp?key=${API_KEY}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email,
        password,
        returnSecureToken: true
      })
    });

    const signUpData = await signUpResponse.json();

    if (signUpData.error) {
      throw new Error(mapAuthError(signUpData.error.message));
    }

    // Step 2: Update profile with display name
    const updateResponse = await fetch(`${AUTH_BASE}/accounts:update?key=${API_KEY}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        idToken: signUpData.idToken,
        displayName,
        returnSecureToken: false
      })
    });

    const updateData = await updateResponse.json();
    if (updateData.error) {
      console.warn('Profile update failed:', updateData.error.message);
    }

    // Build user object
    const user = {
      uid: signUpData.localId,
      email: signUpData.email,
      displayName: displayName,
      emailVerified: false,
      createdAt: Date.now()
    };

    // Save session
    await saveSession(user, signUpData.idToken, signUpData.refreshToken, signUpData.expiresIn);

    // Send email verification
    try {
      await sendEmailVerification(signUpData.idToken);
    } catch (e) {
      console.warn('Email verification send failed:', e);
    }

    notifyAuthStateChange(user);
    return user;
  }

  /**
   * Sign in with email and password
   */
  async function login(email, password) {
    const response = await fetch(`${AUTH_BASE}/accounts:signInWithPassword?key=${API_KEY}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email,
        password,
        returnSecureToken: true
      })
    });

    const data = await response.json();

    if (data.error) {
      throw new Error(mapAuthError(data.error.message));
    }

    const user = {
      uid: data.localId,
      email: data.email,
      displayName: data.displayName || '',
      emailVerified: data.emailVerified || false,
      createdAt: Date.now()
    };

    await saveSession(user, data.idToken, data.refreshToken, data.expiresIn);
    notifyAuthStateChange(user);
    return user;
  }

  /**
   * Sign out
   */
  async function logout() {
    await clearSession();
    notifyAuthStateChange(null);
  }

  /**
   * Send email verification
   */
  async function sendEmailVerification(token) {
    const tkn = token || idToken;
    if (!tkn) throw new Error('Not authenticated');

    const response = await fetch(`${AUTH_BASE}/accounts:sendOobCode?key=${API_KEY}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        requestType: 'VERIFY_EMAIL',
        idToken: tkn
      })
    });

    const data = await response.json();
    if (data.error) {
      throw new Error(mapAuthError(data.error.message));
    }
    return true;
  }

  /**
   * Send password reset email
   */
  async function sendPasswordResetEmail(email) {
    const response = await fetch(`${AUTH_BASE}/accounts:sendOobCode?key=${API_KEY}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        requestType: 'PASSWORD_RESET',
        email
      })
    });

    const data = await response.json();
    if (data.error) {
      throw new Error(mapAuthError(data.error.message));
    }
    return true;
  }

  /**
   * Refresh the ID token using refresh token
   */
  async function refreshIdToken() {
    if (!refreshToken) throw new Error('No refresh token');

    const response = await fetch(`${TOKEN_BASE}/token?key=${API_KEY}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        grant_type: 'refresh_token',
        refresh_token: refreshToken
      })
    });

    const data = await response.json();

    if (data.error) {
      throw new Error('Session expired. Please log in again.');
    }

    idToken = data.id_token;
    refreshToken = data.refresh_token;
    tokenExpiry = Date.now() + (parseInt(data.expires_in) * 1000);

    await chrome.storage.local.set({
      [STORAGE_KEYS.ID_TOKEN]: idToken,
      [STORAGE_KEYS.REFRESH_TOKEN]: refreshToken,
      [STORAGE_KEYS.TOKEN_EXPIRY]: tokenExpiry
    });

    return idToken;
  }

  /**
   * Get a valid ID token (refreshes if needed)
   */
  async function getIdToken() {
    if (!idToken || !refreshToken) return null;

    // Refresh if expired or about to expire (5 min buffer)
    if (Date.now() >= tokenExpiry - 300000) {
      await refreshIdToken();
    }

    return idToken;
  }

  /**
   * Get current user
   */
  function getCurrentUser() {
    return currentUser;
  }

  /**
   * Check if user is logged in
   */
  function isLoggedIn() {
    return currentUser !== null && idToken !== null;
  }

  /**
   * Listen for auth state changes
   */
  function onAuthStateChanged(callback) {
    authStateCallbacks.push(callback);
    // Immediately call with current state
    callback(currentUser);
    // Return unsubscribe function
    return () => {
      authStateCallbacks = authStateCallbacks.filter(cb => cb !== callback);
    };
  }

  /**
   * Update user profile (display name)
   */
  async function updateProfile(displayName) {
    const token = await getIdToken();
    if (!token) throw new Error('Not authenticated');

    const response = await fetch(`${AUTH_BASE}/accounts:update?key=${API_KEY}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        idToken: token,
        displayName,
        returnSecureToken: false
      })
    });

    const data = await response.json();
    if (data.error) {
      throw new Error(mapAuthError(data.error.message));
    }

    currentUser.displayName = displayName;
    await chrome.storage.local.set({ [STORAGE_KEYS.USER]: currentUser });
    return currentUser;
  }

  /**
   * Change password
   */
  async function changePassword(newPassword) {
    const token = await getIdToken();
    if (!token) throw new Error('Not authenticated');

    const response = await fetch(`${AUTH_BASE}/accounts:update?key=${API_KEY}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        idToken: token,
        password: newPassword,
        returnSecureToken: true
      })
    });

    const data = await response.json();
    if (data.error) {
      throw new Error(mapAuthError(data.error.message));
    }

    // Update tokens after password change
    await saveSession(currentUser, data.idToken, data.refreshToken, data.expiresIn);
    return true;
  }

  // === Internal helpers ===

  async function saveSession(user, token, refresh, expiresIn) {
    currentUser = user;
    idToken = token;
    refreshToken = refresh;
    tokenExpiry = Date.now() + (parseInt(expiresIn) * 1000);

    await chrome.storage.local.set({
      [STORAGE_KEYS.USER]: user,
      [STORAGE_KEYS.ID_TOKEN]: token,
      [STORAGE_KEYS.REFRESH_TOKEN]: refresh,
      [STORAGE_KEYS.TOKEN_EXPIRY]: tokenExpiry
    });
  }

  async function clearSession() {
    currentUser = null;
    idToken = null;
    refreshToken = null;
    tokenExpiry = 0;

    await chrome.storage.local.remove([
      STORAGE_KEYS.USER,
      STORAGE_KEYS.ID_TOKEN,
      STORAGE_KEYS.REFRESH_TOKEN,
      STORAGE_KEYS.TOKEN_EXPIRY
    ]);
  }

  function notifyAuthStateChange(user) {
    authStateCallbacks.forEach(cb => {
      try { cb(user); } catch (e) { console.error('Auth callback error:', e); }
    });
  }

  function mapAuthError(errorCode) {
    const errors = {
      'EMAIL_EXISTS': 'This email is already registered. Please log in instead.',
      'EMAIL_NOT_FOUND': 'No account found with this email address.',
      'INVALID_PASSWORD': 'Incorrect password. Please try again.',
      'INVALID_EMAIL': 'Please enter a valid email address.',
      'WEAK_PASSWORD': 'Password must be at least 6 characters.',
      'USER_DISABLED': 'This account has been disabled. Contact support.',
      'TOO_MANY_ATTEMPTS_TRY_LATER': 'Too many failed attempts. Please try again later.',
      'OPERATION_NOT_ALLOWED': 'Email/password sign-in is not enabled.',
      'INVALID_LOGIN_CREDENTIALS': 'Invalid email or password. Please try again.'
    };
    return errors[errorCode] || `Authentication error: ${errorCode}`;
  }

  // Public API
  return {
    initialize,
    register,
    login,
    logout,
    sendEmailVerification,
    sendPasswordResetEmail,
    refreshIdToken,
    getIdToken,
    getCurrentUser,
    isLoggedIn,
    onAuthStateChanged,
    updateProfile,
    changePassword
  };
})();

// Export for service worker
if (typeof module !== 'undefined' && module.exports) {
  module.exports = FirebaseAuth;
}

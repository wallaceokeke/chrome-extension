/**
 * Storage Module
 * Handles secure storage of API keys and user settings
 */

const StorageModule = (function() {
  'use strict';

  /**
   * Safe access to chrome.storage.local
   * Returns null when extension context is invalidated (e.g., after update/reload)
   */
  function getStorage() {
    try {
      if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
        return chrome.storage.local;
      }
    } catch (e) { /* extension context invalidated */ }
    return null;
  }

  // Storage keys
  const KEYS = {
    MASTER_KEY: 'btep_master_key',
    USER_ID: 'btep_user_id',
    ACCOUNTS: 'btep_accounts',
    ACTIVE_ACCOUNT: 'btep_active_account',
    SETTINGS: 'btep_settings',
    SUBSCRIPTION: 'btep_subscription',
    TRADE_CONFIG: 'btep_trade_config'
  };

  // Maximum accounts
  const MAX_ACCOUNTS = 5;

  /**
   * Initialize storage with master key
   */
  async function initialize() {
    const storage = getStorage();
    if (!storage) return { masterKey: null, userId: null };
    return new Promise((resolve) => {
      storage.get([KEYS.MASTER_KEY, KEYS.USER_ID], async (result) => {
        let masterKey = result[KEYS.MASTER_KEY];
        let userId = result[KEYS.USER_ID];

        if (!masterKey) {
          masterKey = CryptoModule.generateMasterKey();
          await storage.set({ [KEYS.MASTER_KEY]: masterKey });
        }

        if (!userId) {
          userId = CryptoModule.generateUserId();
          await storage.set({ [KEYS.USER_ID]: userId });
        }

        resolve({ masterKey, userId });
      });
    });
  }

  /**
   * Get master key and user ID
   */
  async function getCredentials() {
    const storage = getStorage();
    if (!storage) return { masterKey: null, userId: null };
    return new Promise((resolve) => {
      storage.get([KEYS.MASTER_KEY, KEYS.USER_ID], (result) => {
        resolve({
          masterKey: result[KEYS.MASTER_KEY],
          userId: result[KEYS.USER_ID]
        });
      });
    });
  }

  /**
   * Save an account with encrypted API keys
   * @param {object} account
   * @param {string|null} uid - Firebase UID for per-user storage
   */
  async function saveAccount(account, uid = null) {
    const { masterKey, userId } = await getCredentials();
    const accountsKey = uid ? `btep_accounts_${uid}` : KEYS.ACCOUNTS;

    // Encrypt API key
    const encryptedApiKey = await CryptoModule.encrypt(
      account.apiKey,
      masterKey,
      userId
    );

    // Encrypt secret key
    const encryptedSecretKey = await CryptoModule.encrypt(
      account.secretKey,
      masterKey,
      userId
    );

    // Get existing accounts (pass uid so we read the right bucket)
    const accounts = await getAccountsRaw(accountsKey);
    
    // Check max accounts
    if (accounts.length >= MAX_ACCOUNTS) {
      throw new Error(`Maximum ${MAX_ACCOUNTS} accounts allowed`);
    }

    // Create account object
    const accountData = {
      id: account.id || `account_${Date.now()}`,
      name: account.name || `Account ${accounts.length + 1}`,
      type: account.type, // 'testnet' or 'live'
      apiKey: encryptedApiKey,
      secretKey: encryptedSecretKey,
      createdAt: account.createdAt || Date.now(),
      lastUsed: null,
      needsKeys: account.needsKeys || false,
      enabled: account.enabled !== false
    };

    // Check for duplicate
    const existingIndex = accounts.findIndex(a => a.id === accountData.id);
    if (existingIndex >= 0) {
      accounts[existingIndex] = accountData;
    } else {
      accounts.push(accountData);
    }

    // Save to storage
    const storage = getStorage();
    if (!storage) throw new Error('Extension context invalidated. Please reload the page.');
    await storage.set({ [accountsKey]: accounts });

    return accountData.id;
  }

  /**
   * Internal: get raw account array by storage key (includes encrypted fields)
   */
  function getAccountsRaw(key) {
    const storage = getStorage();
    if (!storage) return Promise.resolve([]);
    return new Promise((resolve) => {
      storage.get([key], (result) => {
        resolve(result[key] || []);
      });
    });
  }

  /**
   * Get all saved accounts (without decrypted keys)
   * @param {string|null} uid - Firebase UID for per-user storage
   */
  async function getAccounts(uid = null) {
    const accountsKey = uid ? `btep_accounts_${uid}` : KEYS.ACCOUNTS;
    const storage = getStorage();
    if (!storage) return [];
    return new Promise((resolve) => {
      storage.get([accountsKey], (result) => {
        const accounts = result[accountsKey] || [];
        // Return accounts without encrypted data for display
        resolve(accounts.map(a => ({
          id: a.id,
          name: a.name,
          type: a.type,
          enabled: a.enabled !== false, // Include enabled status
          createdAt: a.createdAt,
          lastUsed: a.lastUsed,
          needsKeys: a.needsKeys || false
        })));
      });
    });
  }

  /**
   * Get decrypted account credentials
   * @param {string} accountId
   * @param {string|null} uid - Firebase UID for per-user storage
   */
  async function getAccountCredentials(accountId, uid = null) {
    const { masterKey, userId } = await getCredentials();
    const accountsKey = uid ? `btep_accounts_${uid}` : KEYS.ACCOUNTS;

    const storage = getStorage();
    if (!storage) throw new Error('Extension context invalidated. Please reload the page.');
    return new Promise((resolve, reject) => {
      storage.get([accountsKey], async (result) => {
        const accounts = result[accountsKey] || [];
        const account = accounts.find(a => a.id === accountId);
        
        if (!account) {
          reject(new Error('Account not found'));
          return;
        }

        try {
          const apiKey = await CryptoModule.decrypt(account.apiKey, masterKey, userId);
          const secretKey = await CryptoModule.decrypt(account.secretKey, masterKey, userId);

          resolve({
            apiKey,
            secretKey,
            type: account.type,
            name: account.name
          });
        } catch (error) {
          reject(new Error('Failed to decrypt credentials'));
        }
      });
    });
  }

  /**
   * Delete an account
   * @param {string} accountId
   * @param {string|null} uid - Firebase UID for per-user storage
   */
  async function deleteAccount(accountId, uid = null) {
    const accountsKey = uid ? `btep_accounts_${uid}` : KEYS.ACCOUNTS;
    const activeKey = uid ? `btep_active_account_${uid}` : KEYS.ACTIVE_ACCOUNT;
    const storage = getStorage();
    if (!storage) return false;
    return new Promise((resolve) => {
      storage.get([accountsKey, activeKey], async (result) => {
        let accounts = result[accountsKey] || [];
        const activeAccount = result[activeKey];

        accounts = accounts.filter(a => a.id !== accountId);
        
        const updates = { [accountsKey]: accounts };
        
        // Clear active account if deleted
        if (activeAccount === accountId) {
          updates[activeKey] = null;
        }

        await storage.set(updates);
        resolve(true);
      });
    });
  }

  /**
   * Set active account
   * @param {string} accountId
   * @param {string|null} uid - Firebase UID for per-user storage
   */
  async function setActiveAccount(accountId, uid = null) {
    const accountsKey = uid ? `btep_accounts_${uid}` : KEYS.ACCOUNTS;
    const activeKey = uid ? `btep_active_account_${uid}` : KEYS.ACTIVE_ACCOUNT;
    const storage = getStorage();
    if (!storage) return false;
    return new Promise((resolve) => {
      storage.get([accountsKey], async (result) => {
        const accounts = result[accountsKey] || [];
        const accountIndex = accounts.findIndex(a => a.id === accountId);
        
        if (accountIndex >= 0) {
          accounts[accountIndex].lastUsed = Date.now();
          await storage.set({
            [activeKey]: accountId,
            [accountsKey]: accounts
          });
          resolve(true);
        } else {
          resolve(false);
        }
      });
    });
  }

  /**
   * Get active account
   * @param {string|null} uid - Firebase UID for per-user storage
   */
  async function getActiveAccount(uid = null) {
    const activeKey = uid ? `btep_active_account_${uid}` : KEYS.ACTIVE_ACCOUNT;
    const storage = getStorage();
    if (!storage) return null;
    return new Promise((resolve) => {
      storage.get([activeKey], (result) => {
        resolve(result[activeKey]);
      });
    });
  }

  /**
   * Save subscription info
   */
  async function saveSubscription(subscription) {
    const storage = getStorage();
    if (!storage) return;
    await storage.set({
      [KEYS.SUBSCRIPTION]: {
        plan: subscription.plan, // 'free', 'pro', 'premium'
        status: subscription.status, // 'active', 'cancelled', 'expired'
        customerId: subscription.customerId,
        subscriptionId: subscription.subscriptionId,
        expiresAt: subscription.expiresAt,
        updatedAt: Date.now()
      }
    });
  }

  /**
   * Get subscription info
   */
  async function getSubscription() {
    const storage = getStorage();
    if (!storage) return { plan: 'free', status: 'active' };
    return new Promise((resolve) => {
      storage.get([KEYS.SUBSCRIPTION], (result) => {
        resolve(result[KEYS.SUBSCRIPTION] || { plan: 'free', status: 'active' });
      });
    });
  }

  /**
   * Check if user has premium access
   */
  async function hasPremiumAccess() {
    const subscription = await getSubscription();
    
    if (subscription.plan === 'free') {
      return false;
    }

    if (subscription.status !== 'active') {
      return false;
    }

    if (subscription.expiresAt && subscription.expiresAt < Date.now()) {
      return false;
    }

    return true;
  }

  /**
   * Check if user has multi-account access
   */
  async function hasMultiAccountAccess() {
    const subscription = await getSubscription();
    return subscription.plan === 'premium' && subscription.status === 'active';
  }

  /**
   * Save trade configuration
   */
  async function saveTradeConfig(config) {
    const storage = getStorage();
    if (!storage) return;
    await storage.set({ [KEYS.TRADE_CONFIG]: config });
  }

  /**
   * Get trade configuration
   */
  async function getTradeConfig() {
    const storage = getStorage();
    if (!storage) return getDefaultTradeConfig();
    return new Promise((resolve) => {
      storage.get([KEYS.TRADE_CONFIG], (result) => {
        resolve(result[KEYS.TRADE_CONFIG] || getDefaultTradeConfig());
      });
    });
  }

  /**
   * Get default trade configuration
   */
  function getDefaultTradeConfig() {
    return {
      marginMode: 'ISOLATED',
      hedgeMode: true,
      marketType: 'USD_FUTURES',
      symbol: '',
      notional: 25,
      leverage: 10,
      slippage: 0.1,
      reduceOnly: false,
      stopLoss: {
        enabled: true,
        initialStopLoss: 5,
        levels: []
      },
      trailingStop: {
        enabled: false,
        levels: [
          { profitPct: 1, callbackRate: 2 }
        ],
        breakevenProtection: {
          enabled: false,
          triggerPct: 4
        },
        feeProtection: {
          enabled: false,
          stopLossPct: 0.15  // Fixed 0.15% price movement below entry (covers ~0.1% fees + buffer)
        }
      },
      takeProfit: {
        enabled: false,
        levels: [
          { targetPct: 5, closePct: 100 }
        ]
      }
    };
  }

  /**
   * Save general settings
   */
  async function saveSettings(settings) {
    const storage = getStorage();
    if (!storage) return;
    await storage.set({ [KEYS.SETTINGS]: settings });
  }

  /**
   * Get general settings
   */
  async function getSettings() {
    const storage = getStorage();
    if (!storage) return getDefaultSettings();
    return new Promise((resolve) => {
      storage.get([KEYS.SETTINGS], (result) => {
        resolve(result[KEYS.SETTINGS] || getDefaultSettings());
      });
    });
  }

  /**
   * Get default settings
   */
  function getDefaultSettings() {
    return {
      notifications: true,
      soundAlerts: true,
      confirmTrades: false,
      darkMode: true,
      minimizedByDefault: false
    };
  }

  /**
   * Generic get method for arbitrary keys
   */
  async function get(key) {
    const storage = getStorage();
    if (!storage) return null;
    return new Promise((resolve) => {
      storage.get([key], (result) => {
        resolve(result[key] || null);
      });
    });
  }

  /**
   * Generic set method for arbitrary keys
   */
  async function set(key, value) {
    const storage = getStorage();
    if (!storage) return;
    return new Promise((resolve) => {
      storage.set({ [key]: value }, resolve);
    });
  }

  /**
   * Update account metadata (enabled, name, etc.) without re-encrypting keys
   * @param {string} accountId
   * @param {object} updates - Fields to update (e.g. { enabled: true })
   * @param {string|null} uid - Firebase UID for per-user storage
   */
  async function updateAccountMetadata(accountId, updates, uid = null) {
    const accountsKey = uid ? `btep_accounts_${uid}` : KEYS.ACCOUNTS;
    const accounts = await getAccountsRaw(accountsKey);
    
    const index = accounts.findIndex(a => a.id === accountId);
    if (index === -1) {
      // Account not found in local storage - that's OK, it might only exist on backend
      return false;
    }
    
    // Merge updates (don't allow overwriting encrypted fields)
    const safeUpdates = { ...updates };
    delete safeUpdates.apiKey;
    delete safeUpdates.secretKey;
    delete safeUpdates.id;
    
    accounts[index] = { ...accounts[index], ...safeUpdates };
    const storage = getStorage();
    if (!storage) return false;
    await storage.set({ [accountsKey]: accounts });
    return true;
  }

  /**
   * Clear all data
   */
  async function clearAll() {
    const storage = getStorage();
    if (!storage) return;
    await storage.clear();
  }

  // Public API
  return {
    initialize,
    saveAccount,
    updateAccountMetadata,
    getAccounts,
    getAccountCredentials,
    deleteAccount,
    setActiveAccount,
    getActiveAccount,
    saveSubscription,
    getSubscription,
    hasPremiumAccess,
    hasMultiAccountAccess,
    saveTradeConfig,
    getTradeConfig,
    getDefaultTradeConfig,
    saveSettings,
    getSettings,
    getDefaultSettings,
    get,
    set,
    clearAll,
    MAX_ACCOUNTS
  };
})();

// Export for use in other modules
if (typeof module !== 'undefined' && module.exports) {
  module.exports = StorageModule;
}

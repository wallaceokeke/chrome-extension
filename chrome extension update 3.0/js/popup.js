/**
 * Main Popup Script
 * Handles UI interactions and coordinates all modules
 */

(function() {
  'use strict';

  // State
  let state = {
    isConnected: false,
    isMinimized: false,
    activeTab: 'trade',
    accountType: 'testnet',
    tradeConfig: null,
    subscription: null,
    user: null,
    profiles: [],          // All saved profiles (up to 5)
    activeProfileIds: [],   // Currently selected profile IDs for trading
    isPremium: false,
    accountBalances: {},
    isRefreshingBalances: false
  };

  /** Remember futures params when switching to Spot (greyed 0.0) */
  let lastFuturesLeverage = 10;
  let lastFuturesSlippage = 0.1;

  // DOM Elements cache
  const elements = {};

  /**
   * Initialize the popup
   */
  async function initialize() {
    // Apply saved theme before anything renders
    initTheme();

    // Initialize Firebase Auth first
    await FirebaseAuth.initialize();
    
    // Set up auth state listener
    FirebaseAuth.onAuthStateChanged(async (user) => {
      state.user = user;
      
      if (user) {
        // User is logged in - show main app
        showMainApp(user);
      } else {
        // User is not logged in - show auth screen
        showAuthScreen();
      }
    });
    
    // Attach auth event listeners immediately
    attachAuthEventListeners();
  }

  /**
   * Initialize theme from storage (light/dark)
   */
  function initTheme() {
    const saved = localStorage.getItem('btep_theme');
    const isLight = saved === 'light';
    document.body.classList.toggle('light-mode', isLight);
    const btn = document.getElementById('themeToggleBtn');
    if (btn) btn.textContent = isLight ? '☀️' : '🌙';
  }

  /**
   * Toggle between light and dark mode
   */
  function toggleTheme() {
    const isLight = document.body.classList.toggle('light-mode');
    localStorage.setItem('btep_theme', isLight ? 'light' : 'dark');
    const btn = document.getElementById('themeToggleBtn');
    if (btn) btn.textContent = isLight ? '☀️' : '🌙';
  }

  /**
   * Show the main app after login
   */
  async function showMainApp(user) {
    document.getElementById('authContainer').classList.add('hidden');
    document.getElementById('appContainer').classList.remove('hidden');
    
    // Cache DOM elements AFTER showing the app
    cacheElements();
    
    // Update user menu
    updateUserMenu(user);
    
    // Initialize storage
    await StorageModule.initialize();
    
    // Load saved configuration
    state.tradeConfig = await StorageModule.getTradeConfig();
    state.subscription = await StorageModule.getSubscription();
    
    // Verify subscription with backend
    try {
      const subStatus = await ApiClient.verifySubscription();
      if (subStatus) {
        state.subscription = {
          plan: subStatus.plan || 'free',
          status: subStatus.status || 'none',
          expiresAt: subStatus.currentPeriodEnd
        };
        await StorageModule.saveSubscription(state.subscription);
      }
    } catch (e) {
      console.warn('Subscription verification failed, using cached:', e);
    }
    
    state.isPremium = state.subscription?.plan === 'premium' && 
                      ['active', 'trialing'].includes(state.subscription?.status);
    
    // Load profiles from local storage (per-user, keyed by UID)
    state.profiles = await StorageModule.getAccounts(state.user?.uid);

    // Sync any profiles created on the web dashboard into local storage
    await syncProfilesFromServer();

    // Reload profiles after sync
    state.profiles = await StorageModule.getAccounts(state.user?.uid);
    state.activeProfileIds = await loadActiveProfileIds();
    
    // Load active account for trading
    const activeAccountId = await StorageModule.getActiveAccount(state.user?.uid);
    if (activeAccountId) {
      await loadAccount(activeAccountId);
    } else {
      // No active account — ensure status shows disconnected
      updateConnectionStatus(false);
    }
    
    // Populate UI
    try {
      populateTradeForm();
    } catch (e) { console.warn('[BTEP] populateTradeForm error:', e.message); }
    try {
      updateSubscriptionUI();
    } catch (e) { console.warn('[BTEP] updateSubscriptionUI error:', e.message); }
    try {
      renderProfiles();
    } catch (e) { console.warn('[BTEP] renderProfiles error:', e.message); }
    try {
      renderSetupProfiles();
    } catch (e) { console.warn('[BTEP] renderSetupProfiles error:', e.message); }
    try {
      renderActiveAccountSelection();
    } catch (e) { console.warn('[BTEP] renderActiveAccountSelection error:', e.message); }
    try {
      await loadSavedAccounts();
    } catch (e) { console.warn('[BTEP] loadSavedAccounts error:', e.message); }
    
    // Update account indicator based on active profiles
    try {
      updateAccountIndicator();
    } catch (e) { console.warn('[BTEP] updateAccountIndicator error:', e.message); }
    
    // Attach event listeners - MUST always run
    attachEventListeners();
    
    // Connect WebSocket if account is loaded
    if (state.isConnected) {
      connectWebSocket();
    }
  }

  /**
   * Show the auth screen
   */
  function showAuthScreen() {
    document.getElementById('authContainer').classList.remove('hidden');
    document.getElementById('appContainer').classList.add('hidden');
  }

  /**
   * Update user menu display
   */
  function updateUserMenu(user) {
    const displayName = document.getElementById('userDisplayName');
    const email = document.getElementById('userEmail');

    if (displayName) displayName.textContent = user.displayName || 'User';
    if (email) email.textContent = user.email || '';
  }

  /**
   * Load active profile IDs from storage
   */
  async function loadActiveProfileIds() {
    const stored = await StorageModule.get('btep_active_profile_ids');
    return stored || [];
  }

  /**
   * Sync profiles from Firestore (server) into local storage.
   * Profiles that exist on the server but not locally are added.
   * API keys are fetched and stored locally (encrypted).
   */
  async function syncProfilesFromServer() {
    if (!state.user) return;
    try {
      const token = await FirebaseAuth.getIdToken();
      if (!token) return;
      const stored = await chrome.storage.local.get(['btep_backend_url']);
      const baseUrl = (stored.btep_backend_url || 'https://binanceconnect.vercel.app').replace(/\/+$/, '');
      // Request includeKeys=true to get decrypted API keys from server
      const res = await fetch(`${baseUrl}/api/profiles?includeKeys=true`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (!res.ok) return;
      const data = await res.json();
      const serverProfiles = data.profiles || [];
      const localProfiles = await StorageModule.getAccounts(state.user?.uid);
      const localIds = new Set(localProfiles.map(p => p.id));
      
      // Add/update profiles from server
      for (const sp of serverProfiles) {
        if (!localIds.has(sp.id)) {
          // New profile from server - add locally
          await StorageModule.saveAccount({
            id: sp.id,
            name: sp.name,
            type: sp.type || 'testnet',
            apiKey: sp.apiKey || '',
            secretKey: sp.secretKey || '',
            enabled: sp.enabled !== false,
            createdAt: sp.createdAt || Date.now(),
            needsKeys: !sp.apiKey || !sp.secretKey
          }, state.user?.uid);
        } else if (sp.apiKey && sp.secretKey) {
          // Update existing profile with keys from server (if we have them)
          const localProfile = localProfiles.find(p => p.id === sp.id);
          if (localProfile?.needsKeys || localProfile?.enabled !== (sp.enabled !== false)) {
            await StorageModule.saveAccount({
              id: sp.id,
              name: sp.name,
              type: sp.type || 'testnet',
              apiKey: sp.apiKey,
              secretKey: sp.secretKey,
              enabled: sp.enabled !== false,
              createdAt: sp.createdAt || Date.now(),
              needsKeys: false
            }, state.user?.uid);
          }
        } else {
          // Sync enabled state even if keys haven't changed
          const localProfile = localProfiles.find(p => p.id === sp.id);
          if (localProfile && localProfile.enabled !== (sp.enabled !== false)) {
            await StorageModule.saveAccount({
              ...localProfile,
              enabled: sp.enabled !== false
            }, state.user?.uid);
          }
        }
      }
    } catch (e) {
      console.warn('[BTEP] Profile sync from server failed:', e.message);
    }
  }

  /**
   * Save active profile IDs to storage
   */
  async function saveActiveProfileIds(ids) {
    state.activeProfileIds = ids;
    await StorageModule.set('btep_active_profile_ids', ids);
  }

  /**
   * Cache DOM elements
   */
  function cacheElements() {
    console.log('[BTEP] Caching DOM elements...');
    
    // Header elements
    elements.tabs = document.querySelectorAll('.tab-btn');
    console.log('[BTEP] Found tabs:', elements.tabs.length, elements.tabs);
    
    elements.minimizeBtn = document.getElementById('minimizeBtn');
    elements.expandBtn = document.getElementById('expandBtn');
    elements.expandHeaderBtn = document.getElementById('expandHeaderBtn');
    elements.logoIcon = document.querySelector('.logo-icon');
    elements.spotExitRow = document.getElementById('spotExitRow');
    elements.spotSellToUsdtBtn = document.getElementById('spotSellToUsdtBtn');
    elements.connectionStatus = document.getElementById('connectionStatus');
    
    // Views
    elements.tradeTab = document.getElementById('tradeTab');
    elements.accountsTab = document.getElementById('accountsTab');
    elements.settingsTab = document.getElementById('settingsTab');
    elements.minimizedView = document.getElementById('minimizedView');
    elements.appContainer = document.getElementById('appContainer');
    
    // Account indicator
    elements.accountIndicator = document.getElementById('accountIndicator');
    
    // Toggle switches
    elements.marginModeToggles = document.querySelectorAll('[data-value="ISOLATED"], [data-value="CROSSED"]');
    elements.hedgeModeToggles = document.querySelectorAll('[data-value="true"], [data-value="false"]');
    elements.marketTypeToggles = document.querySelectorAll('[data-value="FUTURES"], [data-value="SPOT"]');
    
    // Hidden inputs for toggles
    elements.marginMode = document.getElementById('marginMode');
    elements.hedgeMode = document.getElementById('hedgeMode');
    elements.marketType = document.getElementById('marketType');
    elements.orderType = document.getElementById('orderType');
    
    // Limit order elements
    elements.limitPriceRow = document.getElementById('limitPriceRow');
    elements.limitPrice = document.getElementById('limitPrice');
    elements.limitTimeInForce = document.getElementById('limitTimeInForce');
    
    // Liquidation display
    elements.liquidationDisplay = document.getElementById('liquidationDisplay');
    elements.liquidationPct = document.getElementById('liquidationPct');
    
    // Form inputs
    elements.symbol = document.getElementById('symbol');
    elements.notional = document.getElementById('notional');
    elements.leverage = document.getElementById('leverage');
    elements.slippage = document.getElementById('slippage');
    elements.reduceOnly = document.getElementById('reduceOnly');
    
    // Stop loss elements
    elements.enableStopLoss = document.getElementById('enableStopLoss');
    elements.stopLossContent = document.getElementById('stopLossContent');
    elements.enableInitialStopLoss = document.getElementById('enableInitialStopLoss');
    elements.enableMarketStopLevels = document.getElementById('enableMarketStopLevels');
    elements.initialStopLoss = document.getElementById('initialStopLoss');
    elements.marketStopLevels = document.getElementById('marketStopLevels');
    elements.addMarketStopLevel = document.getElementById('addMarketStopLevel');
    elements.goodTillCancel = document.getElementById('goodTillCancel');
    elements.reduceOnlyStop = document.getElementById('reduceOnlyStop');
    elements.closeOnTrigger = document.getElementById('closeOnTrigger');
    
    // Trailing stop elements
    elements.enableTrailingStop = document.getElementById('enableTrailingStop');
    elements.trailingStopContent = document.getElementById('trailingStopContent');
    elements.trailingStopLevels = document.getElementById('trailingStopLevels');
    elements.addTrailingLevel = document.getElementById('addTrailingLevel');
    elements.breakevenProtection = document.getElementById('breakevenProtection');
    elements.breakevenFields = document.getElementById('breakevenFields');
    elements.breakevenTrigger = document.getElementById('breakevenTrigger');
    elements.feeProtection = document.getElementById('feeProtection');
    elements.feeProtectionFields = document.getElementById('feeProtectionFields');
    elements.feeProtectionTrigger = document.getElementById('feeProtectionTrigger');
    
    // Take profit elements
    elements.enableTakeProfit = document.getElementById('enableTakeProfit');
    elements.takeProfitContent = document.getElementById('takeProfitContent');
    elements.takeProfitLevels = document.getElementById('takeProfitLevels');
    elements.addTakeProfitLevel = document.getElementById('addTakeProfitLevel');
    
    // Action buttons
    elements.buyLongBtn = document.getElementById('buyLongBtn');
    elements.sellShortBtn = document.getElementById('sellShortBtn');
    elements.closeAllBtn = document.getElementById('closeAllBtn');
    elements.closeLimitLongBtn = document.getElementById('closeLimitLongBtn');
    elements.closeLimitShortBtn = document.getElementById('closeLimitShortBtn');
    elements.quickBuyBtn = document.getElementById('quickBuyBtn');
    elements.quickSellBtn = document.getElementById('quickSellBtn');
    elements.quickCloseBtn = document.getElementById('quickCloseBtn');
    
    // Settings elements
    elements.testnetToggle = document.getElementById('testnetToggle');
    elements.liveToggle = document.getElementById('liveToggle');
    elements.liveDisclaimer = document.getElementById('liveDisclaimer');
    elements.acceptDisclaimer = document.getElementById('acceptDisclaimer');
    elements.acceptRiskBtn = document.getElementById('acceptRiskBtn');
    elements.apiKey = document.getElementById('apiKey');
    elements.secretKey = document.getElementById('secretKey');
    elements.saveApiKeys = document.getElementById('saveApiKeys');
    elements.testConnection = document.getElementById('testConnection');
    elements.accountsList = document.getElementById('accountsList') || document.getElementById('activeAccountsList');
    
    // Subscription elements
    elements.subscriptionStatus = document.getElementById('subscriptionStatus');
    elements.subscribeMonthly = document.getElementById('subscribeMonthly');
    elements.subscribePremium = document.getElementById('subscribePremium');
    
    // Instruction tabs
    elements.instructionTabs = document.querySelectorAll('.instruction-tab');
    elements.instructionContents = document.querySelectorAll('.instruction-content');
    
    // Loading overlay
    elements.loadingOverlay = document.getElementById('loadingOverlay');
    
    // Toast container
    elements.toastContainer = document.getElementById('toastContainer');
    
    // Import/Export config
    elements.exportConfigBtn = document.getElementById('exportConfigBtn');
    elements.importConfigBtn = document.getElementById('importConfigBtn');
    elements.importConfigFile = document.getElementById('importConfigFile');
  }

  /**
   * Attach auth-related event listeners (before login)
   */
  function attachAuthEventListeners() {
    // Login form
    const loginBtn = document.getElementById('loginBtn');
    if (loginBtn) {
      loginBtn.addEventListener('click', handleLogin);
    }
    
    // Register form
    const registerBtn = document.getElementById('registerBtn');
    if (registerBtn) {
      registerBtn.addEventListener('click', handleRegister);
    }
    
    // Reset password
    const resetBtn = document.getElementById('resetBtn');
    if (resetBtn) {
      resetBtn.addEventListener('click', handleResetPassword);
    }
    
    // Form switching
    const showRegister = document.getElementById('showRegister');
    if (showRegister) {
      showRegister.addEventListener('click', (e) => {
        e.preventDefault();
        document.getElementById('loginForm').classList.add('hidden');
        document.getElementById('registerForm').classList.remove('hidden');
        document.getElementById('forgotPasswordForm').classList.add('hidden');
      });
    }
    
    const showLogin = document.getElementById('showLogin');
    if (showLogin) {
      showLogin.addEventListener('click', (e) => {
        e.preventDefault();
        document.getElementById('loginForm').classList.remove('hidden');
        document.getElementById('registerForm').classList.add('hidden');
        document.getElementById('forgotPasswordForm').classList.add('hidden');
      });
    }
    
    const showForgotPassword = document.getElementById('showForgotPassword');
    if (showForgotPassword) {
      showForgotPassword.addEventListener('click', (e) => {
        e.preventDefault();
        document.getElementById('loginForm').classList.add('hidden');
        document.getElementById('registerForm').classList.add('hidden');
        document.getElementById('forgotPasswordForm').classList.remove('hidden');
      });
    }
    
    const backToLogin = document.getElementById('backToLogin');
    if (backToLogin) {
      backToLogin.addEventListener('click', (e) => {
        e.preventDefault();
        document.getElementById('loginForm').classList.remove('hidden');
        document.getElementById('registerForm').classList.add('hidden');
        document.getElementById('forgotPasswordForm').classList.add('hidden');
      });
    }
    
    // Enter key support for auth forms
    document.getElementById('loginPassword')?.addEventListener('keypress', (e) => {
      if (e.key === 'Enter') handleLogin();
    });
    document.getElementById('registerConfirmPassword')?.addEventListener('keypress', (e) => {
      if (e.key === 'Enter') handleRegister();
    });
    document.getElementById('resetEmail')?.addEventListener('keypress', (e) => {
      if (e.key === 'Enter') handleResetPassword();
    });
  }

  /**
   * Handle login
   */
  async function handleLogin() {
    const email = document.getElementById('loginEmail').value.trim();
    const password = document.getElementById('loginPassword').value;
    const errorEl = document.getElementById('loginError');
    const btn = document.getElementById('loginBtn');
    
    if (!email || !password) {
      showAuthError(errorEl, 'Please enter email and password.');
      return;
    }
    
    btn.disabled = true;
    btn.textContent = 'Signing in...';
    errorEl.classList.add('hidden');
    
    try {
      const user = await FirebaseAuth.login(email, password);
      
      // Sync login with backend
      try {
        await ApiClient.syncLogin(user.uid, user.email);
      } catch (e) {
        console.warn('Backend sync failed:', e);
      }
    } catch (error) {
      showAuthError(errorEl, error.message);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Sign In';
    }
  }

  /**
   * Handle registration
   */
  async function handleRegister() {
    const username = document.getElementById('registerUsername').value.trim();
    const email = document.getElementById('registerEmail').value.trim();
    const password = document.getElementById('registerPassword').value;
    const confirmPassword = document.getElementById('registerConfirmPassword').value;
    const errorEl = document.getElementById('registerError');
    const btn = document.getElementById('registerBtn');
    
    if (!username || !email || !password || !confirmPassword) {
      showAuthError(errorEl, 'Please fill in all fields.');
      return;
    }
    
    if (password !== confirmPassword) {
      showAuthError(errorEl, 'Passwords do not match.');
      return;
    }
    
    if (password.length < 6) {
      showAuthError(errorEl, 'Password must be at least 6 characters.');
      return;
    }
    
    btn.disabled = true;
    btn.textContent = 'Creating account...';
    errorEl.classList.add('hidden');
    
    try {
      const user = await FirebaseAuth.register(email, password, username);
      
      // Register on backend (creates Firestore document)
      try {
        await ApiClient.registerUser(user.uid, user.email, user.displayName);
      } catch (e) {
        console.warn('Backend registration failed:', e);
      }
    } catch (error) {
      showAuthError(errorEl, error.message);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Create Account';
    }
  }

  /**
   * Handle password reset
   */
  async function handleResetPassword() {
    const email = document.getElementById('resetEmail').value.trim();
    const errorEl = document.getElementById('resetError');
    const successEl = document.getElementById('resetSuccess');
    const btn = document.getElementById('resetBtn');
    
    if (!email) {
      showAuthError(errorEl, 'Please enter your email.');
      return;
    }
    
    btn.disabled = true;
    btn.textContent = 'Sending...';
    errorEl.classList.add('hidden');
    successEl.classList.add('hidden');
    
    try {
      await FirebaseAuth.sendPasswordResetEmail(email);
      successEl.textContent = 'Reset link sent! Check your email.';
      successEl.classList.remove('hidden');
    } catch (error) {
      showAuthError(errorEl, error.message);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Send Reset Link';
    }
  }

  /**
   * Show auth error message
   */
  function showAuthError(el, message) {
    if (el) {
      el.textContent = message;
      el.classList.remove('hidden');
    }
  }

  /**
   * Attach event listeners
   */
  function attachEventListeners() {
    console.log('[BTEP] Attaching event listeners, tabs found:', elements.tabs ? elements.tabs.length : 0);
    
    // Theme toggle
    const themeToggleBtn = document.getElementById('themeToggleBtn');
    if (themeToggleBtn) themeToggleBtn.addEventListener('click', toggleTheme);

    // Tab switching
    if (elements.tabs && elements.tabs.length > 0) {
      elements.tabs.forEach(tab => {
        console.log('[BTEP] Attaching click to tab:', tab.dataset.tab);
        tab.addEventListener('click', () => {
          console.log('[BTEP] Tab clicked:', tab.dataset.tab);
          switchTab(tab.dataset.tab);
        });
      });
    } else {
      console.error('[BTEP] No tabs found! Check if .tab-btn elements exist in DOM');
    }
    
    // Close button
    if (elements.minimizeBtn) elements.minimizeBtn.addEventListener('click', toggleMinimize);
    if (elements.expandBtn) elements.expandBtn.addEventListener('click', toggleMinimize);
    if (elements.expandHeaderBtn) elements.expandHeaderBtn.addEventListener('click', toggleMinimize);
    if (elements.logoIcon) {
      elements.logoIcon.addEventListener('click', () => {
        if (state.isMinimized) toggleMinimize();
      });
    }
    
    // Toggle switches
    setupToggleListeners();
    
    // Collapsible sections
    document.querySelectorAll('.section-header[data-collapse]').forEach(header => {
      header.addEventListener('click', (e) => {
        if (!e.target.matches('input, label, span.help-icon')) {
          toggleSection(header.dataset.collapse);
        }
      });
    });

    // Initialize collapse arrow directions based on starting state
    document.querySelectorAll('.section-content').forEach(section => {
      const icon = section.previousElementSibling?.querySelector('.collapse-icon');
      if (icon) {
        icon.style.transform = section.classList.contains('collapsed') ? 'rotate(-90deg)' : 'rotate(0)';
      }
    });
    
    // Enable/Disable checkboxes
    if (elements.enableStopLoss) {
      elements.enableStopLoss.addEventListener('change', () => {
        toggleSectionContent('stopLossContent', elements.enableStopLoss.checked);
      });
    }
    
    // Initial Stop Loss and Market Stop Levels sub-enables
    if (elements.enableInitialStopLoss) {
      elements.enableInitialStopLoss.addEventListener('change', () => {
        const initialFields = document.getElementById('initialStopLossContent');
        if (initialFields) {
          initialFields.classList.toggle('hidden', !elements.enableInitialStopLoss.checked);
        }
      });
    }
    
    if (elements.enableMarketStopLevels) {
      elements.enableMarketStopLevels.addEventListener('change', () => {
        const marketFields = document.getElementById('marketStopLevelsContent');
        if (marketFields) {
          marketFields.classList.toggle('hidden', !elements.enableMarketStopLevels.checked);
        }
      });
    }
    
    if (elements.enableTrailingStop) {
      elements.enableTrailingStop.addEventListener('change', () => {
        toggleSectionContent('trailingStopContent', elements.enableTrailingStop.checked);
      });
    }
    
    if (elements.enableTakeProfit) {
      elements.enableTakeProfit.addEventListener('change', () => {
        toggleSectionContent('takeProfitContent', elements.enableTakeProfit.checked);
      });
    }
    
    // Protection options
    if (elements.breakevenProtection) {
      elements.breakevenProtection.addEventListener('change', () => {
        if (elements.breakevenFields) elements.breakevenFields.classList.toggle('hidden', !elements.breakevenProtection.checked);
      });
    }
    
    if (elements.feeProtection) {
      elements.feeProtection.addEventListener('change', () => {
        if (elements.feeProtectionFields) elements.feeProtectionFields.classList.toggle('hidden', !elements.feeProtection.checked);
      });
    }
    
    // Add level buttons
    if (elements.addMarketStopLevel) elements.addMarketStopLevel.addEventListener('click', addMarketStopLevel);
    if (elements.addTrailingLevel) elements.addTrailingLevel.addEventListener('click', addTrailingLevel);
    if (elements.addTakeProfitLevel) elements.addTakeProfitLevel.addEventListener('click', addTakeProfitLevel);

    // Delegated remove-button listeners — always reads data-level from the DOM at click time
    // so renumbering never breaks them, and Level 1 is handled automatically.
    if (elements.marketStopLevels) {
      elements.marketStopLevels.addEventListener('click', (e) => {
        const btn = e.target.closest('.remove-level-btn');
        if (!btn) return;
        const levelEl = btn.closest('.stop-level');
        if (!levelEl) return;
        const levelNum = parseInt(levelEl.dataset.level, 10);
        if (Number.isFinite(levelNum)) {
          removeLevel(elements.marketStopLevels, levelNum, '.stop-level');
        } else {
          levelEl.remove();
          renumberLevels(elements.marketStopLevels, '.stop-level');
        }
      });
    }
    if (elements.trailingStopLevels) {
      elements.trailingStopLevels.addEventListener('click', (e) => {
        const btn = e.target.closest('.remove-level-btn');
        if (!btn) return;
        const levelEl = btn.closest('.trailing-level');
        if (!levelEl) return;
        const levelNum = parseInt(levelEl.dataset.level, 10);
        if (Number.isFinite(levelNum)) {
          removeLevel(elements.trailingStopLevels, levelNum, '.trailing-level');
        } else {
          levelEl.remove();
          renumberLevels(elements.trailingStopLevels, '.trailing-level');
        }
      });
    }
    if (elements.takeProfitLevels) {
      elements.takeProfitLevels.addEventListener('click', (e) => {
        const btn = e.target.closest('.remove-level-btn');
        if (!btn) return;
        const levelEl = btn.closest('.tp-level');
        if (!levelEl) return;
        const levelNum = parseInt(levelEl.dataset.level, 10);
        if (Number.isFinite(levelNum)) {
          removeLevel(elements.takeProfitLevels, levelNum, '.tp-level');
        } else {
          levelEl.remove();
          renumberLevels(elements.takeProfitLevels, '.tp-level');
        }
      });
    }
    
    // Action buttons
    if (elements.buyLongBtn) elements.buyLongBtn.addEventListener('click', () => executeTrade('LONG'));
    if (elements.sellShortBtn) elements.sellShortBtn.addEventListener('click', () => executeTrade('SHORT'));
    if (elements.closeAllBtn) elements.closeAllBtn.addEventListener('click', closeAllPositions);
    if (elements.closeLimitLongBtn) elements.closeLimitLongBtn.addEventListener('click', () => closeLimitOrders('LONG'));
    if (elements.closeLimitShortBtn) elements.closeLimitShortBtn.addEventListener('click', () => closeLimitOrders('SHORT'));
    if (elements.spotSellToUsdtBtn) elements.spotSellToUsdtBtn.addEventListener('click', spotSellAllToUsdt);
    if (elements.quickBuyBtn) elements.quickBuyBtn.addEventListener('click', () => executeTrade('LONG'));
    if (elements.quickSellBtn) elements.quickSellBtn.addEventListener('click', () => executeTrade('SHORT'));
    if (elements.quickCloseBtn) elements.quickCloseBtn.addEventListener('click', closeAllPositions);
    
    // Account type toggle
    if (elements.testnetToggle) elements.testnetToggle.addEventListener('click', () => switchAccountType('testnet'));
    if (elements.liveToggle) elements.liveToggle.addEventListener('click', () => switchAccountType('live'));
    
    // Disclaimer checkbox enables/disables Accept Risk button
    if (elements.acceptDisclaimer) elements.acceptDisclaimer.addEventListener('change', () => {
      if (elements.acceptRiskBtn) {
        elements.acceptRiskBtn.disabled = !elements.acceptDisclaimer.checked;
      }
    });
    
    // Accept Risk button
    if (elements.acceptRiskBtn) {
      elements.acceptRiskBtn.addEventListener('click', handleAcceptRisk);
    }
    
    // Old API key form (keep for backwards compatibility, but deprecate)
    if (elements.saveApiKeys) {
      elements.saveApiKeys.addEventListener('click', saveApiKeys);
    }
    if (elements.testConnection) {
      elements.testConnection.addEventListener('click', testApiConnection);
    }

    // Setup Tab - Profile Creation Form
    const setupSaveProfileBtn = document.getElementById('setupSaveProfileBtn');
    if (setupSaveProfileBtn) {
      setupSaveProfileBtn.addEventListener('click', handleSetupSaveProfile);
      setupSaveProfileBtn.disabled = true; // Disabled until test passes
    }
    
    const setupTestConnectionBtn = document.getElementById('setupTestConnectionBtn');
    if (setupTestConnectionBtn) {
      setupTestConnectionBtn.addEventListener('click', handleSetupTestConnection);
    }

    // Reset test state when API key fields change
    ['setupProfileApiKey', 'setupProfileSecretKey'].forEach(id => {
      const el = document.getElementById(id);
      if (el) {
        el.addEventListener('input', () => {
          extensionConnectionTestPassed = false;
          updateSaveButtonState();
        });
      }
    });

    // Setup profile type toggle
    const setupProfileTestnetBtn = document.getElementById('setupProfileTestnetBtn');
    const setupProfileLiveBtn = document.getElementById('setupProfileLiveBtn');
    if (setupProfileTestnetBtn) {
      setupProfileTestnetBtn.addEventListener('click', () => {
        setupProfileTestnetBtn.classList.add('active');
        setupProfileLiveBtn.classList.remove('active');
        document.getElementById('setupProfileType').value = 'testnet';
      });
    }
    if (setupProfileLiveBtn) {
      setupProfileLiveBtn.addEventListener('click', () => {
        setupProfileLiveBtn.classList.add('active');
        setupProfileTestnetBtn.classList.remove('active');
        document.getElementById('setupProfileType').value = 'live';
      });
    }
    
    // Toggle visibility buttons
    document.querySelectorAll('.toggle-visibility').forEach(btn => {
      btn.addEventListener('click', () => toggleInputVisibility(btn.dataset.target));
    });
    
    // Subscription buttons
    if (elements.subscribeMonthly) elements.subscribeMonthly.addEventListener('click', () => subscribe('pro_monthly'));
    if (elements.subscribePremium) elements.subscribePremium.addEventListener('click', () => subscribe('premium_monthly'));
    
    // Instruction tabs
    if (elements.instructionTabs) {
      elements.instructionTabs.forEach(tab => {
        tab.addEventListener('click', () => switchInstructionTab(tab.dataset.instruction));
      });
    }
    
    // Import/Export config buttons
    if (elements.exportConfigBtn) elements.exportConfigBtn.addEventListener('click', exportConfiguration);
    if (elements.importConfigBtn) elements.importConfigBtn.addEventListener('click', () => elements.importConfigFile.click());
    if (elements.importConfigFile) elements.importConfigFile.addEventListener('change', importConfiguration);
    
    // Input validation + autocomplete
    if (elements.symbol) {
      setupSymbolAutocomplete();
      elements.symbol.addEventListener('blur', () => {
        // Delay hide so a click on a suggestion can fire first
        setTimeout(hideSymbolSuggestions, 200);
        validateSymbolInput();
      });
    }
    if (elements.leverage) elements.leverage.addEventListener('change', validateLeverageInput);
    
    // Callback rate validation
    document.addEventListener('change', (e) => {
      if (e.target.classList.contains('callback-rate')) {
        validateCallbackRateInput(e.target);
      }
      // Take profit close percentage validation
      if (e.target.classList.contains('tp-close-pct')) {
        updateTakeProfitTotal();
      }
    });
    
    // Callback rate formatting - ensure decimal format (1 -> 1.0)
    document.addEventListener('blur', (e) => {
      if (e.target.classList.contains('callback-rate')) {
        const value = parseFloat(e.target.value);
        if (!isNaN(value)) {
          // Only format values that are already valid 0.1 increments.
          // Invalid inputs like 0.15 should remain visible so the user sees
          // the exact value that failed validation instead of an auto-rounded one.
          const result = ValidationModule.validateCallbackRate(e.target.value);
          if (result.valid) {
            e.target.value = value.toFixed(1);
          }
          validateCallbackRateInput(e.target);
        }
      }
    }, true);
    
    // Order type toggle - show/hide limit price field
    setupOrderTypeToggle();
    
    // Leverage calculation display and liquidation update
    if (elements.leverage) {
      elements.leverage.addEventListener('input', () => {
        updateLeverageCalculations();
        updateLiquidationDisplay();
        updateMarginDisplay();
      });
    }
    
    // Notional change updates margin display
    if (elements.notional) elements.notional.addEventListener('input', updateMarginDisplay);
    
    // Initial displays update
    updateLiquidationDisplay();
    updateMarginDisplay();
    updateTakeProfitTotal();
    
    // Auto-save config on changes
    document.querySelectorAll('input, select').forEach(input => {
      input.addEventListener('change', debounce(saveCurrentConfig, 500));
    });
    
    // === Profile Management ===
    const saveProfileBtn = document.getElementById('saveProfileBtn');
    if (saveProfileBtn) saveProfileBtn.addEventListener('click', handleSaveProfile);
    
    const cancelEditProfileBtn = document.getElementById('cancelEditProfileBtn');
    if (cancelEditProfileBtn) cancelEditProfileBtn.addEventListener('click', cancelEditProfile);
    
    // Profile type toggle
    const profileTestnetBtn = document.getElementById('profileTestnetBtn');
    const profileLiveBtn = document.getElementById('profileLiveBtn');
    if (profileTestnetBtn) {
      profileTestnetBtn.addEventListener('click', () => {
        profileTestnetBtn.classList.add('active');
        profileLiveBtn.classList.remove('active');
        document.getElementById('profileType').value = 'testnet';
      });
    }
    if (profileLiveBtn) {
      profileLiveBtn.addEventListener('click', () => {
        profileLiveBtn.classList.add('active');
        profileTestnetBtn.classList.remove('active');
        document.getElementById('profileType').value = 'live';
      });
    }
    
    // Profile visibility toggles
    document.querySelectorAll('.input-with-toggle .toggle-visibility').forEach(btn => {
      btn.addEventListener('click', () => {
        const input = document.getElementById(btn.dataset.target);
        if (input) input.type = input.type === 'password' ? 'text' : 'password';
      });
    });
    
    // User menu
    const userMenuBtn = document.getElementById('userMenuBtn');
    const userDropdown = document.getElementById('userDropdown');
    if (userMenuBtn && userDropdown) {
      userMenuBtn.addEventListener('click', () => {
        userDropdown.classList.toggle('hidden');
      });
      document.addEventListener('click', (e) => {
        if (!e.target.closest('.user-menu')) {
          userDropdown.classList.add('hidden');
        }
      });
    }
    
    // Logout (dropdown)
    const logoutBtn = document.getElementById('logoutBtn');
    if (logoutBtn) {
      logoutBtn.addEventListener('click', async () => {
        await FirebaseAuth.logout();
      });
    }

    // Logout (header button)
    const signOutHeaderBtn = document.getElementById('signOutHeaderBtn');
    if (signOutHeaderBtn) {
      signOutHeaderBtn.addEventListener('click', async () => {
        await FirebaseAuth.logout();
      });
    }

    // Logout (trade tab button)
    const tradeLogoutBtn = document.getElementById('tradeLogoutBtn');
    if (tradeLogoutBtn) {
      tradeLogoutBtn.addEventListener('click', async () => {
        await FirebaseAuth.logout();
      });
    }
    
    // Manage subscription from user menu
    const manageSubBtn = document.getElementById('manageSubBtn');
    if (manageSubBtn) {
      manageSubBtn.addEventListener('click', () => {
        PaymentModule.manageSubscription();
      });
    }
    
    // Multi-account upgrade button
    const upgradeMultiBtn = document.getElementById('upgradeMultiBtn');
    if (upgradeMultiBtn) {
      upgradeMultiBtn.addEventListener('click', () => subscribe('premium_monthly'));
    }
    
    // Accept risk disclaimer in accounts tab
    const acceptDisclaimerAccounts = document.getElementById('acceptDisclaimerAccounts');
    if (acceptDisclaimerAccounts) {
      acceptDisclaimerAccounts.addEventListener('change', () => {
        const btn = document.getElementById('acceptRiskBtnAccounts');
        if (btn) btn.disabled = !acceptDisclaimerAccounts.checked;
      });
    }
    
    const acceptRiskBtnAccounts = document.getElementById('acceptRiskBtnAccounts');
    if (acceptRiskBtnAccounts) {
      acceptRiskBtnAccounts.addEventListener('click', async () => {
        const settings = await StorageModule.getSettings() || {};
        settings.disclaimerAccepted = true;
        settings.disclaimerAcceptedAt = Date.now();
        await StorageModule.saveSettings(settings);
        showToast('Risk disclaimer accepted. Live trading enabled.', 'success');
        document.getElementById('liveDisclaimerSection').classList.add('hidden');
      });
    }

    // Open Dashboard button
    const openDashboardBtn = document.getElementById('openDashboardBtn');
    if (openDashboardBtn) {
      openDashboardBtn.addEventListener('click', async () => {
        const stored = await chrome.storage.local.get(['btep_backend_url']);
        const baseUrl = (stored.btep_backend_url || 'https://binanceconnect.vercel.app').replace(/\/+$/, '');
        chrome.tabs.create({ url: `${baseUrl}/dashboard.html#profiles` });
      });
    }

    // Refresh Profiles button
    const refreshProfilesBtn = document.getElementById('refreshProfilesBtn');
    if (refreshProfilesBtn) {
      refreshProfilesBtn.addEventListener('click', async () => {
        refreshProfilesBtn.disabled = true;
        refreshProfilesBtn.innerHTML = '<span style="margin-right:6px">⏳</span> Refreshing...';
        try {
          await syncProfilesFromServer();
          state.profiles = await StorageModule.getAccounts(state.user?.uid);
          renderProfiles();
          renderSetupProfiles();
          renderActiveAccountSelection();
          updateAccountIndicator();
          showToast('Profiles refreshed!', 'success');
        } catch (e) {
          showToast('Failed to refresh profiles', 'error');
        } finally {
          refreshProfilesBtn.disabled = false;
          refreshProfilesBtn.innerHTML = '<span style="margin-right:6px">🔄</span> Refresh Profiles';
        }
      });
    }
  }

  // ========================================
  // PROFILE MANAGEMENT
  // ========================================

  /**
   * Render profiles list in the Accounts tab
   */
  function renderProfiles() {
    const container = document.getElementById('profilesList');
    if (!container) return;
    
    if (state.profiles.length === 0) {
      container.innerHTML = `
        <div class="empty-profiles">
          <p>No profiles yet. Add profiles from the Setup tab or web dashboard.</p>
        </div>
      `;
      return;
    }
    
    container.innerHTML = state.profiles.map(profile => {
      const isActive = state.activeProfileIds.includes(profile.id);
      const isTestnet = profile.type === 'testnet';
      const isEnabled = profile.enabled !== false;
      return `
        <div class="profile-card ${isActive ? 'active' : ''} ${!isEnabled ? 'profile-disabled' : ''}" data-profile-id="${profile.id}">
          <div class="profile-card-info">
            <div class="profile-card-icon ${profile.type}">
              ${isTestnet ? '🟡' : '🟢'}
            </div>
            <div class="profile-card-details">
              <div class="profile-card-name">${escapeHtml(profile.name)}</div>
              <div class="profile-card-meta">
                <span class="profile-type-badge ${profile.type}">${isTestnet ? 'Testnet' : 'Live'}</span>
                ${isActive ? '<span class="active-badge">Active</span>' : ''}
              </div>
            </div>
          </div>
          <div class="profile-card-actions">
            <label class="profile-toggle" title="${isEnabled ? 'Disable account' : 'Enable account'}">
              <input type="checkbox" class="profile-toggle-input" data-profile-id="${profile.id}" ${isEnabled ? 'checked' : ''}>
              <span class="profile-toggle-slider"></span>
            </label>
            <span class="profile-toggle-label">${isEnabled ? 'ON' : 'OFF'}</span>
          </div>
        </div>
      `;
    }).join('');

    // Attach toggle listeners
    container.querySelectorAll('.profile-toggle-input').forEach(input => {
      input.addEventListener('change', async (e) => {
        e.stopPropagation();
        const profileId = input.dataset.profileId;
        const enabled = input.checked;
        await toggleProfileEnabled(profileId, enabled);
      });
    });

    // Update connection status based on enabled profiles
    updateConnectionStatusFromProfiles();
    
    // Update account indicator based on enabled profiles
    updateAccountIndicator();
  }

  /**
   * Check if any profile is enabled and has API keys configured, then update connection status.
   * Only shows "Connected" when an active profile is loaded and verified via loadAccount().
   * Note: state.profiles don't contain raw API keys (stripped for security),
   * so we check enabled + !needsKeys as a proxy.
   */
  function updateConnectionStatusFromProfiles() {
    const hasReadyProfile = state.profiles.some(p => 
      p.enabled !== false && !p.needsKeys
    );
    // Only show connected if we also verified the connection in loadAccount
    if (!hasReadyProfile) {
      updateConnectionStatus(false);
    }
    // If hasReadyProfile is true, don't override — let loadAccount's testConnection result stand
  }

  /**
   * Toggle profile enabled/disabled state (syncs to backend)
   */
  async function toggleProfileEnabled(profileId, enabled) {
    try {
      // Update on backend
      await ApiClient.request('/profiles', {
        method: 'PATCH',
        body: JSON.stringify({ id: profileId, enabled })
      });

      // Update local state
      const profile = state.profiles.find(p => p.id === profileId);
      if (profile) {
        profile.enabled = enabled;
        // Update enabled state in local storage (don't re-encrypt keys)
        await StorageModule.updateAccountMetadata(profileId, { enabled }, state.user?.uid);
      }

      // If disabled, remove from active selection
      if (!enabled && state.activeProfileIds.includes(profileId)) {
        const newIds = state.activeProfileIds.filter(id => id !== profileId);
        await saveActiveProfileIds(newIds);
        if (newIds.length > 0) {
          await StorageModule.setActiveAccount(newIds[0], state.user?.uid);
          await loadAccount(newIds[0]);
        } else {
          // No profiles left — mark disconnected
          state.isConnected = false;
          updateConnectionStatus(false);
        }
      }

      // If re-enabled, re-configure BinanceAPI with fresh credentials and force time sync
      if (enabled) {
        try {
          // Add to activeProfileIds if not already tracked
          if (!state.activeProfileIds.includes(profileId)) {
            const newIds = [...state.activeProfileIds, profileId];
            await saveActiveProfileIds(newIds);
          }
          await StorageModule.setActiveAccount(profileId, state.user?.uid);
          await loadAccount(profileId);
          BinanceAPI.forceTimeSync();
        } catch (e) {
          console.warn('[BTEP] Failed to re-load account after enable:', e.message);
        }
      }

      renderProfiles();
      renderActiveAccountSelection();
      updateConnectionStatusFromProfiles();
      updateAccountIndicator();
      showToast(`Account ${enabled ? 'enabled' : 'disabled'}`, 'success');
    } catch (err) {
      console.error('[BTEP] Toggle profile error:', err);
      showToast('Failed to toggle account: ' + err.message, 'error');
      // Revert UI
      renderProfiles();
    }
  }

  /**
   * Render profiles mini-list in the Setup tab
   */
  function renderSetupProfiles() {
    const container = document.getElementById('setupProfilesList');
    const countEl = document.getElementById('setupProfileCount');
    
    if (countEl) {
      countEl.textContent = `(${state.profiles.length}/5)`;
    }
    
    if (!container) return;
    
    if (state.profiles.length === 0) {
      container.innerHTML = '<p class="empty-text">No profiles saved yet</p>';
      return;
    }
    
    container.innerHTML = state.profiles.map(profile => {
      const isTestnet = profile.type === 'testnet';
      return `
        <div class="profile-mini-item ${profile.type}">
          <span class="profile-mini-icon">${isTestnet ? '🟡' : '🟢'}</span>
          <span class="profile-mini-name">${escapeHtml(profile.name)}</span>
          <span class="profile-mini-type">${isTestnet ? 'Testnet' : 'Live'}</span>
        </div>
      `;
    }).join('');
  }

  /**
   * Handle Save Profile from Setup tab (calls backend API)
   */
  // Track whether extension connection test passed
  let extensionConnectionTestPassed = false;

  async function handleSetupSaveProfile() {
    const nameEl = document.getElementById('setupProfileName');
    const typeEl = document.getElementById('setupProfileType');
    const apiKeyEl = document.getElementById('setupProfileApiKey');
    const secretKeyEl = document.getElementById('setupProfileSecretKey');
    const errorEl = document.getElementById('setupProfileError');
    const successEl = document.getElementById('setupProfileSuccess');
    const btn = document.getElementById('setupSaveProfileBtn');
    
    const name = nameEl?.value.trim();
    const type = typeEl?.value || 'testnet';
    const apiKey = apiKeyEl?.value.trim();
    const secretKey = secretKeyEl?.value.trim();
    
    // Hide previous messages
    if (errorEl) errorEl.classList.add('hidden');
    if (successEl) successEl.classList.add('hidden');
    
    // Validation
    if (!name) {
      if (errorEl) { errorEl.textContent = 'Profile name is required'; errorEl.classList.remove('hidden'); }
      return;
    }
    if (!apiKey) {
      if (errorEl) { errorEl.textContent = 'API Key is required'; errorEl.classList.remove('hidden'); }
      return;
    }
    if (!secretKey) {
      if (errorEl) { errorEl.textContent = 'Secret Key is required'; errorEl.classList.remove('hidden'); }
      return;
    }
    if (!extensionConnectionTestPassed) {
      if (errorEl) { errorEl.textContent = 'You must test the connection first. Click "Test Connection".'; errorEl.classList.remove('hidden'); }
      return;
    }
    if (state.profiles.length >= 5) {
      if (errorEl) { errorEl.textContent = 'Maximum 5 profiles reached. Delete one first.'; errorEl.classList.remove('hidden'); }
      return;
    }
    
    // Check subscription for live trading
    if (type === 'live') {
      const plan = state.subscription?.plan || 'free';
      if (plan === 'free') {
        if (errorEl) { errorEl.textContent = 'Upgrade to Pro or Premium to use Live profiles'; errorEl.classList.remove('hidden'); }
        return;
      }
    }
    
    // Disable button and show loading
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Saving...';
    }
    
    try {
      // Call backend API to create profile
      const result = await ApiClient.saveProfile({ name, type, apiKey, secretKey });
      
      if (result.error) {
        throw new Error(result.error);
      }
      
      extensionConnectionTestPassed = false;
      
      // Sync profiles from server to get the new one
      await syncProfilesFromServer();
      state.profiles = await StorageModule.getAccounts(state.user?.uid);
      
      // Update UI
      renderProfiles();
      renderSetupProfiles();
      renderActiveAccountSelection();
      
      // Clear form
      if (nameEl) nameEl.value = '';
      if (apiKeyEl) apiKeyEl.value = '';
      if (secretKeyEl) secretKeyEl.value = '';
      
      // Reset type to testnet
      const testnetBtn = document.getElementById('setupProfileTestnetBtn');
      const liveBtn = document.getElementById('setupProfileLiveBtn');
      if (testnetBtn) testnetBtn.classList.add('active');
      if (liveBtn) liveBtn.classList.remove('active');
      if (typeEl) typeEl.value = 'testnet';
      
      // Reset save button state
      updateSaveButtonState();
      
      // Show success
      if (successEl) {
        successEl.textContent = 'Profile created successfully!';
        successEl.classList.remove('hidden');
        setTimeout(() => successEl.classList.add('hidden'), 3000);
      }
      
      showToast('Profile created successfully!', 'success');
      
    } catch (err) {
      console.error('[BTEP] Save profile error:', err);
      if (errorEl) {
        errorEl.textContent = err.message || 'Failed to save profile';
        errorEl.classList.remove('hidden');
      }
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = 'Save Profile';
      }
    }
  }

  /**
   * Update save button state based on test status
   */
  function updateSaveButtonState() {
    const btn = document.getElementById('setupSaveProfileBtn');
    const hint = document.getElementById('setupSaveHint');
    if (btn) {
      btn.disabled = !extensionConnectionTestPassed;
      btn.title = extensionConnectionTestPassed ? '' : 'Test connection first';
    }
    if (hint) {
      hint.textContent = extensionConnectionTestPassed ? '' : '⚠ Test connection before saving';
      hint.classList.toggle('hidden', extensionConnectionTestPassed);
    }
  }

  /**
   * Test connection with API keys from Setup tab
   */
  async function handleSetupTestConnection() {
    const typeEl = document.getElementById('setupProfileType');
    const apiKeyEl = document.getElementById('setupProfileApiKey');
    const secretKeyEl = document.getElementById('setupProfileSecretKey');
    const errorEl = document.getElementById('setupProfileError');
    const successEl = document.getElementById('setupProfileSuccess');
    const btn = document.getElementById('setupTestConnectionBtn');
    
    const type = typeEl?.value || 'testnet';
    const apiKey = apiKeyEl?.value.trim();
    const secretKey = secretKeyEl?.value.trim();
    const marketType = elements.marketType?.value || 'USD_FUTURES';
    
    // Hide previous messages
    if (errorEl) errorEl.classList.add('hidden');
    if (successEl) successEl.classList.add('hidden');
    
    if (!apiKey || !secretKey) {
      if (errorEl) { errorEl.textContent = 'Enter API Key and Secret Key to test'; errorEl.classList.remove('hidden'); }
      return;
    }
    
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Testing...';
    }
    
    extensionConnectionTestPassed = false;
    
    try {
      // Strategy: Try direct browser connection first (faster, no Vercel geo-restriction issues)
      // Fall back to backend if direct fails
      let result = null;

      // Attempt 1: Direct from browser using BinanceAPI module
      try {
        BinanceAPI.configure({
          apiKey,
          secretKey,
          isTestnet: type === 'testnet',
          marketType: marketType
        });
        const directResult = await BinanceAPI.testConnection();
        if (directResult.success) {
          result = directResult;
        }
      } catch (directErr) {
        console.warn('[BTEP] Direct connection test failed, trying backend:', directErr.message);
      }

      // Attempt 2: Via backend (if direct failed)
      if (!result || !result.success) {
        try {
          const backendResult = await ApiClient.request('/test-connection', {
            method: 'POST',
            body: JSON.stringify({ apiKey, secretKey, type, marketType })
          });
          if (backendResult.success) {
            result = backendResult;
          } else if (!result) {
            // Use backend error if we have no result at all
            result = backendResult;
          }
        } catch (backendErr) {
          console.warn('[BTEP] Backend connection test also failed:', backendErr.message);
          if (!result) {
            result = { success: false, error: backendErr.message || 'Connection test failed' };
          }
        }
      }

      if (result && result.success) {
        extensionConnectionTestPassed = true;
        updateSaveButtonState();
        if (successEl) {
          successEl.textContent = `✓ Connection successful! Balance: ${parseFloat(result.balance || 0).toFixed(2)} USDT`;
          successEl.classList.remove('hidden');
        }
        showToast('API connection verified!', 'success');
      } else {
        throw new Error((result && result.error) || 'Connection failed');
      }
    } catch (err) {
      console.error('[BTEP] Test connection error:', err);
      extensionConnectionTestPassed = false;
      updateSaveButtonState();
      if (errorEl) {
        errorEl.textContent = err.message || 'Connection test failed';
        errorEl.classList.remove('hidden');
      }
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = 'Test Connection';
      }
    }
  }

  /**
   * Render a single account item for the selection list
   */
  function renderAccountItem(profile, inputType) {
    const isEnabled = profile.enabled !== false;
    const balanceHtml = getAccountBalanceHtml(profile.id);
    if (profile.needsKeys) {
      return `
        <div class="active-account-item disabled" title="Connect API keys first" style="opacity:0.45;cursor:not-allowed;">
          <input type="${inputType}" name="activeProfile" value="${profile.id}" disabled>
          <div class="account-main">
            <span class="account-label">${escapeHtml(profile.name)}</span>
            <div class="account-balances">${balanceHtml}</div>
          </div>
          <span class="account-type">
            <span class="needs-keys-badge">⚠ Connect Keys</span>
          </span>
        </div>
      `;
    }
    if (!isEnabled) {
      return `
        <div class="active-account-item disabled" title="Account disabled – enable it in Accounts tab" style="opacity:0.45;cursor:not-allowed;">
          <input type="${inputType}" name="activeProfile" value="${profile.id}" disabled>
          <div class="account-main">
            <span class="account-label">${escapeHtml(profile.name)}</span>
            <div class="account-balances">${balanceHtml}</div>
          </div>
          <span class="account-type">
            <span class="profile-type-badge disabled-badge">OFF</span>
          </span>
        </div>
      `;
    }
    const isSelected = state.activeProfileIds.includes(profile.id);
    const typeLabel = profile.type === 'live' ? 'Live' : 'Testnet';
    return `
      <div class="active-account-item ${isSelected ? 'selected' : ''}" data-profile-id="${profile.id}">
        <input type="${inputType}" name="activeProfile" ${isSelected ? 'checked' : ''} value="${profile.id}">
        <div class="account-main">
          <span class="account-label">${escapeHtml(profile.name)}</span>
          <div class="account-balances">${balanceHtml}</div>
        </div>
        <span class="account-type">
          <span class="profile-type-badge ${profile.type}">${typeLabel}</span>
        </span>
      </div>
    `;
  }

  function formatBalanceValue(value) {
    const n = parseFloat(value);
    if (!Number.isFinite(n)) return '--';
    return n.toFixed(2);
  }

  function getAccountBalanceHtml(profileId) {
    if (state.isRefreshingBalances && !state.accountBalances[profileId]) {
      return '<span class="balance-chip">Spot: ...</span><span class="balance-chip">Futures: ...</span>';
    }

    const balance = state.accountBalances[profileId];
    if (!balance) {
      return '<span class="balance-chip">Spot: --</span><span class="balance-chip">Futures: --</span>';
    }

    if (balance.error) {
      return '<span class="balance-chip">Spot: --</span><span class="balance-chip">Futures: --</span>';
    }

    return `<span class="balance-chip">Spot: ${formatBalanceValue(balance.spot)} USDT</span><span class="balance-chip">Futures: ${formatBalanceValue(balance.futures)} USDT</span>`;
  }

  async function refreshAccountBalances() {
    if (state.isRefreshingBalances || !state.profiles || state.profiles.length === 0) return;
    state.isRefreshingBalances = true;

    try {
      const balances = { ...state.accountBalances };

      for (const profile of state.profiles) {
        if (!profile?.apiKey || !profile?.secretKey || profile.needsKeys) {
          balances[profile.id] = { error: true };
          continue;
        }

        const baseConfig = {
          apiKey: profile.apiKey,
          secretKey: profile.secretKey,
          isTestnet: profile.type === 'testnet'
        };

        BinanceAPI.configure({ ...baseConfig, marketType: 'SPOT' });
        const spotResult = await BinanceAPI.testConnection();

        BinanceAPI.configure({ ...baseConfig, marketType: 'USD_FUTURES' });
        const futuresResult = await BinanceAPI.testConnection();

        balances[profile.id] = {
          spot: spotResult.success ? parseFloat(spotResult.balance || 0) : null,
          futures: futuresResult.success ? parseFloat(futuresResult.balance || 0) : null,
          error: !(spotResult.success || futuresResult.success)
        };
      }

      state.accountBalances = balances;
      renderActiveAccountSelection();
    } catch (error) {
      console.warn('[BTEP] refreshAccountBalances failed:', error.message);
    } finally {
      state.isRefreshingBalances = false;

      // Restore configured active account after temporary balance checks.
      try {
        const activeAccountId = await StorageModule.getActiveAccount(state.user?.uid);
        if (activeAccountId) {
          await loadAccount(activeAccountId);
        }
      } catch (restoreErr) {
        console.warn('[BTEP] Failed to restore active account after balance refresh:', restoreErr.message);
      }

      renderActiveAccountSelection();
    }
  }

  /**
   * Render active account selection
   */
  function renderActiveAccountSelection() {
    const container = document.getElementById('activeAccountsList');
    const upgradeDiv = document.getElementById('multiAccountUpgrade');
    const infoEl = document.getElementById('accountSelectionInfo');
    
    if (!container) return;
    
    if (state.profiles.length === 0) {
      container.innerHTML = '<p class="text-muted" style="font-size:11px; text-align:center; padding:12px;">Add profiles above to select for trading.</p>';
      return;
    }
    
    const isPremium = state.isPremium;
    const inputType = isPremium ? 'checkbox' : 'radio';
    
    // Determine current trading mode based on selected accounts first, then enabled accounts
    let activeProfiles = state.profiles.filter(p => state.activeProfileIds.includes(p.id) && p.enabled !== false);
    
    // If no profiles selected, fall back to checking enabled profiles
    if (activeProfiles.length === 0) {
      activeProfiles = state.profiles.filter(p => p.enabled !== false);
    }
    
    const hasLiveSelected = activeProfiles.some(p => p.type === 'live');
    const currentMode = hasLiveSelected ? 'LIVE' : 'TESTNET';
    
    if (infoEl) {
      const modeNote = `<strong style="color: ${hasLiveSelected ? '#22c55e' : '#facc15'};">${currentMode}</strong> mode`;
      infoEl.innerHTML = isPremium 
        ? `Currently in ${modeNote}. Select up to 5 profiles (same type only).`
        : `Currently in ${modeNote}. Select one profile for trading.`;
    }
    
    // Separate and sort profiles by type
    const testnetProfiles = state.profiles.filter(p => p.type === 'testnet');
    const liveProfiles = state.profiles.filter(p => p.type === 'live');
    
    let html = '';
    
    // Show testnet section
    if (testnetProfiles.length > 0) {
      html += `<div class="profile-section-header" style="font-size:11px;font-weight:600;color:#facc15;margin:8px 0 4px;padding:4px 0;border-bottom:1px solid rgba(250,204,21,0.2);">🟡 TESTNET ACCOUNTS</div>`;
      html += testnetProfiles.map(profile => renderAccountItem(profile, inputType)).join('');
    }
    
    // Show live section
    if (liveProfiles.length > 0) {
      html += `<div class="profile-section-header" style="font-size:11px;font-weight:600;color:#22c55e;margin:12px 0 4px;padding:4px 0;border-bottom:1px solid rgba(34,197,94,0.2);">🟢 LIVE ACCOUNTS</div>`;
      html += liveProfiles.map(profile => renderAccountItem(profile, inputType)).join('');
    }
    
    container.innerHTML = html;
    
    // Show upgrade if not premium and has more than 1 profile
    if (upgradeDiv) {
      upgradeDiv.classList.toggle('hidden', isPremium || state.profiles.length <= 1);
    }
    
    // Attach selection listeners
    container.querySelectorAll('.active-account-item').forEach(item => {
      item.addEventListener('click', async (e) => {
        if (e.target.tagName === 'INPUT') return; // Let checkbox/radio handle itself
        const input = item.querySelector('input');
        if (input) {
          input.checked = !input.checked;
          input.dispatchEvent(new Event('change'));
        }
      });
      
      const input = item.querySelector('input');
      if (input) {
        input.addEventListener('change', async () => {
          await handleAccountSelection();
        });
      }
    });
  }

  /**
   * Update account indicator based on active profiles
   * Shows LIVE if any live accounts are selected/enabled, otherwise TESTNET
   */
  function updateAccountIndicator() {
    const badge = elements.accountIndicator?.querySelector('.account-badge');
    if (!badge) return;
    
    // First check SELECTED profiles for trading
    const selectedProfiles = state.profiles.filter(p => state.activeProfileIds.includes(p.id) && p.enabled !== false);
    let hasLiveAccount = selectedProfiles.some(p => p.type === 'live');
    let hasTestnetAccount = selectedProfiles.some(p => p.type === 'testnet');
    
    // If no profiles are selected, check ENABLED profiles
    if (selectedProfiles.length === 0) {
      const enabledProfiles = state.profiles.filter(p => p.enabled !== false);
      hasLiveAccount = enabledProfiles.some(p => p.type === 'live');
      hasTestnetAccount = enabledProfiles.some(p => p.type === 'testnet');
    }
    
    // Prioritize LIVE over TESTNET if both are present
    if (hasLiveAccount) {
      badge.className = 'account-badge live';
      badge.textContent = 'LIVE';
      state.accountType = 'live';
    } else if (hasTestnetAccount) {
      badge.className = 'account-badge testnet';
      badge.textContent = 'TESTNET';
      state.accountType = 'testnet';
    } else {
      // No accounts at all - default to show no account
      badge.className = 'account-badge testnet';
      badge.textContent = 'NO ACCOUNT';
      state.accountType = 'testnet';
    }
    
    // Update toggle buttons in Setup tab
    if (elements.testnetToggle && elements.liveToggle) {
      elements.testnetToggle.classList.toggle('active', state.accountType === 'testnet');
      elements.liveToggle.classList.toggle('active', state.accountType === 'live');
    }
  }

  /**
   * Handle account selection change
   * Enforces mutual exclusivity: either testnet OR live accounts, not both
   */
  async function handleAccountSelection() {
    const container = document.getElementById('activeAccountsList');
    const checkedInputs = container.querySelectorAll('input:checked');
    let selectedIds = Array.from(checkedInputs).map(input => input.value);
    
    // Determine the type of the newly selected account(s)
    const selectedProfiles = state.profiles.filter(p => selectedIds.includes(p.id));
    const hasNewLive = selectedProfiles.some(p => p.type === 'live');
    const hasNewTestnet = selectedProfiles.some(p => p.type === 'testnet');
    
    // Enforce mutual exclusivity: testnet OR live, not both
    if (hasNewLive && hasNewTestnet) {
      // Find which one was just clicked (the newest selection)
      const previousIds = state.activeProfileIds;
      const newlySelected = selectedIds.filter(id => !previousIds.includes(id));
      
      if (newlySelected.length > 0) {
        const newProfile = state.profiles.find(p => p.id === newlySelected[0]);
        if (newProfile) {
          if (newProfile.type === 'live') {
            // User selected a live account, remove all testnet selections
            selectedIds = selectedIds.filter(id => {
              const profile = state.profiles.find(p => p.id === id);
              return profile && profile.type === 'live';
            });
            showToast('Switched to LIVE mode - testnet accounts deselected', 'info');
          } else {
            // User selected a testnet account, remove all live selections
            selectedIds = selectedIds.filter(id => {
              const profile = state.profiles.find(p => p.id === id);
              return profile && profile.type === 'testnet';
            });
            showToast('Switched to TESTNET mode - live accounts deselected', 'info');
          }
        }
      }
    }
    
    // For free/pro users, only allow 1 selection
    if (!state.isPremium && selectedIds.length > 1) {
      showToast('Upgrade to Premium to trade on multiple accounts', 'warning');
      renderActiveAccountSelection();
      return;
    }
    
    // Premium allows up to 5
    if (selectedIds.length > 5) {
      showToast('Maximum 5 accounts allowed', 'warning');
      renderActiveAccountSelection();
      return;
    }
    
    await saveActiveProfileIds(selectedIds);
    
    // Set first selected as active for trading
    if (selectedIds.length > 0) {
      await StorageModule.setActiveAccount(selectedIds[0], state.user?.uid);
      await loadAccount(selectedIds[0]);
    }
    
    // Update the account indicator
    updateAccountIndicator();
    
    // Check if any live accounts selected (need subscription check)
    const hasLiveAccount = state.profiles.some(p => selectedIds.includes(p.id) && p.type === 'live');
    if (hasLiveAccount) {
      const hasAccess = await StorageModule.hasPremiumAccess();
      if (!hasAccess) {
        showToast('Live trading requires a Pro or Premium subscription', 'warning');
      }
      
      // Show disclaimer if not accepted
      const settings = await StorageModule.getSettings();
      if (!settings.disclaimerAccepted) {
        document.getElementById('liveDisclaimerSection')?.classList.remove('hidden');
      }
    } else {
      // Hide live disclaimer if no live accounts selected
      document.getElementById('liveDisclaimerSection')?.classList.add('hidden');
    }
    
    renderActiveAccountSelection();
    
    const modeText = hasLiveAccount ? 'LIVE' : 'TESTNET';
    showToast(`${selectedIds.length} account(s) selected for trading (${modeText})`, 'success');
  }

  /**
   * Handle save profile
   */
  async function handleSaveProfile() {
    const name = document.getElementById('profileName').value.trim();
    const type = document.getElementById('profileType').value;
    const apiKey = document.getElementById('profileApiKey').value.trim();
    const secretKey = document.getElementById('profileSecretKey').value.trim();
    const editId = document.getElementById('editProfileId').value;
    const errorEl = document.getElementById('profileFormError');
    
    if (!name) {
      showProfileError('Please enter a profile name.');
      return;
    }
    if (!apiKey || !secretKey) {
      showProfileError('Please enter both API Key and Secret Key.');
      return;
    }
    if (apiKey.length < 20 || secretKey.length < 20) {
      showProfileError('Invalid API key format.');
      return;
    }
    
    // Check max profiles
    if (!editId && state.profiles.length >= 5) {
      showProfileError('Maximum 5 profiles allowed. Delete one to add another.');
      return;
    }
    
    // Check live account requires subscription
    if (type === 'live') {
      const hasAccess = await StorageModule.hasPremiumAccess();
      if (!hasAccess) {
        showProfileError('Live trading requires a Pro or Premium subscription.');
        return;
      }
    }
    
    errorEl?.classList.add('hidden');
    
    try {
      // Test connection before saving
      BinanceAPI.configure({
        apiKey,
        secretKey,
        isTestnet: type === 'testnet',
        marketType: elements.marketType?.value || 'USD_FUTURES'
      });
      
      const testResult = await BinanceAPI.testConnection();
      if (!testResult.success) {
        showProfileError(`Connection failed: ${testResult.error}`);
        return;
      }
      
      // Save account (per-user, keyed by UID)
      const accountId = await StorageModule.saveAccount({
        id: editId || undefined,
        apiKey,
        secretKey,
        type,
        name
      }, state.user?.uid);

      // Sync profile (including API keys) to Firestore for backup
      if (state.user) {
        try {
          const token = await FirebaseAuth.getIdToken();
          const stored = await chrome.storage.local.get(['btep_backend_url']);
          const baseUrl = (stored.btep_backend_url || 'https://binanceconnect.vercel.app').replace(/\/api$/, '');
          await fetch(`${baseUrl}/api/profiles`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
            body: JSON.stringify({ id: editId || accountId, name, type, apiKey, secretKey })
          });
        } catch (syncErr) {
          console.warn('Profile sync to server failed (local save succeeded):', syncErr.message);
        }
      }

      showToast(editId ? 'Profile updated!' : 'Profile saved!', 'success');
      
      // Clear form
      clearProfileForm();
      
      // Reload profiles
      state.profiles = await StorageModule.getAccounts(state.user?.uid);
      renderProfiles();
      renderActiveAccountSelection();
      await loadSavedAccounts();
      
    } catch (error) {
      showProfileError(`Error: ${error.message}`);
    }
  }

  /**
   * Edit a profile - populate form with existing data
   */
  async function editProfile(profileId) {
    const profile = state.profiles.find(p => p.id === profileId);
    if (!profile) return;
    
    document.getElementById('profileFormTitle').textContent = 'Edit Profile';
    document.getElementById('profileName').value = profile.name;
    document.getElementById('profileType').value = profile.type;
    document.getElementById('editProfileId').value = profile.id;
    
    // Set type toggle
    const testnetBtn = document.getElementById('profileTestnetBtn');
    const liveBtn = document.getElementById('profileLiveBtn');
    testnetBtn.classList.toggle('active', profile.type === 'testnet');
    liveBtn.classList.toggle('active', profile.type === 'live');
    
    // API keys need to be re-entered for security
    document.getElementById('profileApiKey').value = '';
    document.getElementById('profileApiKey').placeholder = 'Re-enter API Key to update';
    document.getElementById('profileSecretKey').value = '';
    document.getElementById('profileSecretKey').placeholder = 'Re-enter Secret Key to update';
    
    document.getElementById('cancelEditProfileBtn').classList.remove('hidden');
    document.getElementById('saveProfileBtn').textContent = 'Update Profile';
    
    // Scroll to form
    document.querySelector('.profile-form-section')?.scrollIntoView({ behavior: 'smooth' });
  }

  /**
   * Cancel editing a profile
   */
  function cancelEditProfile() {
    clearProfileForm();
  }

  /**
   * Clear the profile form
   */
  function clearProfileForm() {
    document.getElementById('profileFormTitle').textContent = 'Add New Profile';
    document.getElementById('profileName').value = '';
    document.getElementById('profileApiKey').value = '';
    document.getElementById('profileApiKey').placeholder = 'Enter your API Key';
    document.getElementById('profileSecretKey').value = '';
    document.getElementById('profileSecretKey').placeholder = 'Enter your Secret Key';
    document.getElementById('profileType').value = 'testnet';
    document.getElementById('editProfileId').value = '';
    document.getElementById('cancelEditProfileBtn').classList.add('hidden');
    document.getElementById('saveProfileBtn').textContent = 'Save Profile';
    document.getElementById('profileFormError')?.classList.add('hidden');
    
    // Reset type toggle
    document.getElementById('profileTestnetBtn')?.classList.add('active');
    document.getElementById('profileLiveBtn')?.classList.remove('active');
  }

  /**
   * Delete a profile
   */
  async function deleteProfile(profileId) {
    if (!confirm('Delete this profile? This cannot be undone.')) return;
    
    await StorageModule.deleteAccount(profileId, state.user?.uid);

    // Sync delete to Firestore
    if (state.user) {
      try {
        const token = await FirebaseAuth.getIdToken();
        const stored = await chrome.storage.local.get(['btep_backend_url']);
        const baseUrl = (stored.btep_backend_url || 'https://binanceconnect.vercel.app').replace(/\/api$/, '');
        await fetch(`${baseUrl}/api/profiles?id=${encodeURIComponent(profileId)}`, {
          method: 'DELETE',
          headers: { 'Authorization': `Bearer ${token}` }
        });
      } catch (syncErr) {
        console.warn('Profile delete sync failed (local delete succeeded):', syncErr.message);
      }
    }
    
    // Remove from active selections
    state.activeProfileIds = state.activeProfileIds.filter(id => id !== profileId);
    await saveActiveProfileIds(state.activeProfileIds);
    
    // Reload
    state.profiles = await StorageModule.getAccounts(state.user?.uid);
    renderProfiles();
    renderActiveAccountSelection();
    await loadSavedAccounts();
    
    showToast('Profile deleted', 'success');
  }

  /**
   * Show profile form error
   */
  function showProfileError(msg) {
    const el = document.getElementById('profileFormError');
    if (el) {
      el.textContent = msg;
      el.classList.remove('hidden');
    }
  }

  /**
   * Escape HTML for safe rendering
   */
  function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
  }

  /**
   * Simple time ago display
   */
  function timeAgo(timestamp) {
    const diff = Date.now() - timestamp;
    const minutes = Math.floor(diff / 60000);
    if (minutes < 1) return 'just now';
    if (minutes < 60) return `${minutes}m ago`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours}h ago`;
    const days = Math.floor(hours / 24);
    return `${days}d ago`;
  }

  /**
   * Update margin display (Margin = Notional / Leverage)
   */
  function updateMarginDisplay() {
    const notional = parseFloat(elements.notional.value) || 0;
    const leverage = parseInt(elements.leverage.value) || 10;
    const margin = notional / leverage;
    
    const marginDisplay = document.getElementById('marginDisplay');
    if (marginDisplay) {
      marginDisplay.innerHTML = `<strong>Margin:</strong> ${margin.toFixed(8)} USDT`;
    }
  }

  /**
   * Setup toggle button listeners
   */
  function setupToggleListeners() {
    // Find all toggle switches
    document.querySelectorAll('.toggle-switch').forEach(toggleSwitch => {
      const options = toggleSwitch.querySelectorAll('.toggle-option');
      const hiddenInput = toggleSwitch.parentElement.querySelector('input[type="hidden"]');
      
      options.forEach(option => {
        option.addEventListener('click', () => {
          options.forEach(o => o.classList.remove('active'));
          option.classList.add('active');
          
          if (hiddenInput) {
            hiddenInput.value = option.dataset.value;
            hiddenInput.dispatchEvent(new Event('change'));

            // When margin mode toggle is clicked, immediately switch on Binance
            if (hiddenInput.id === 'marginMode') {
              switchMarginModeOnBinance(option.dataset.value);
            }
            
            // When hedge mode toggle is clicked, immediately switch position mode on Binance
            if (hiddenInput.id === 'hedgeMode') {
              switchPositionModeOnBinance(option.dataset.value === 'true');
            }

            // When market type toggle is clicked, reconfigure API so symbol cache resets
            if (hiddenInput.id === 'marketType') {
              BinanceAPI.configure({ marketType: option.dataset.value });
              hideSymbolSuggestions();
              applyTradeModeUI(option.dataset.value, { reconnectWs: true });
            }
          }
        });
      });
    });
  }

  /**
   * Spot vs futures: grey out leverage / margin / hedge; show 0.0 on disabled futures fields.
   */
  function applyTradeModeUI(marketType, opts = {}) {
    const reconnectWs = opts.reconnectWs === true;
    const mt = marketType || elements.marketType?.value || 'USD_FUTURES';
    const isSpot = mt === 'SPOT';
    document.body.classList.toggle('spot-trading-mode', isSpot);

    document.querySelectorAll('.futures-only-ctrl').forEach((el) => {
      el.classList.toggle('futures-controls-disabled', isSpot);
    });

    if (elements.spotExitRow) {
      elements.spotExitRow.classList.toggle('hidden', !isSpot);
    }

    const longLbl = document.querySelector('.close-limit-label-long');
    const shortLbl = document.querySelector('.close-limit-label-short');
    if (longLbl) {
      longLbl.textContent = isSpot ? 'Cancel BUY-side orders' : 'Cancel LONG limits';
    }
    if (shortLbl) {
      shortLbl.textContent = isSpot ? 'Cancel SELL-side orders' : 'Cancel SHORT limits';
    }

    if (!elements.leverage || !elements.slippage) return;

    if (isSpot) {
      const lev = parseFloat(elements.leverage.value);
      if (!elements.leverage.disabled && !Number.isNaN(lev) && lev > 0) {
        lastFuturesLeverage = lev;
      }
      const slip = parseFloat(elements.slippage.value);
      if (!elements.slippage.disabled && !Number.isNaN(slip) && slip > 0) {
        lastFuturesSlippage = slip;
      }
      elements.leverage.value = '0.0';
      elements.leverage.disabled = true;
      elements.slippage.value = '0.0';
      elements.slippage.disabled = true;
      if (elements.reduceOnly) {
        elements.reduceOnly.checked = false;
        elements.reduceOnly.disabled = true;
      }
    } else {
      elements.leverage.disabled = false;
      elements.slippage.disabled = false;
      if (elements.reduceOnly) elements.reduceOnly.disabled = false;
      const levVal = parseFloat(elements.leverage.value);
      if (!levVal || levVal <= 0 || elements.leverage.value === '0.0') {
        elements.leverage.value = String(lastFuturesLeverage);
      }
      const slipVal = parseFloat(elements.slippage.value);
      if (!slipVal || slipVal <= 0 || elements.slippage.value === '0.0') {
        elements.slippage.value = String(lastFuturesSlippage);
      }
    }

    updateLiquidationDisplay();

    if (reconnectWs) {
      const dot = elements.connectionStatus?.querySelector?.('.status-dot');
      if (state.user && dot?.classList.contains('online') && typeof WebSocketModule?.disconnect === 'function') {
        WebSocketModule.disconnect();
        connectWebSocket().catch(() => {});
      }
    }
  }

  /**
   * Immediately switch margin type on Binance when the user clicks Isolated / Cross.
   * For ISOLATED: first disables Multi-Assets Mode, then sets ISOLATED.
   * For CROSSED: sets CROSSED directly.
   */
  async function switchMarginModeOnBinance(marginType) {
    const symbol = (elements.symbol?.value || '').trim().toUpperCase();
    if (!symbol) {
      showToast('Enter a symbol before switching margin mode', 'warning');
      return;
    }

    const marketType = elements.marketType?.value || 'USD_FUTURES';
    if (marketType === 'SPOT') {
      // Spot doesn't support margin type switching
      return;
    }

    try {
      // Configure BinanceAPI with the active account credentials
      const activeAccountId = await StorageModule.getActiveAccount(state.user?.uid);
      if (!activeAccountId) {
        showToast('No active account selected', 'warning');
        return;
      }

      const credentials = await StorageModule.getAccountCredentials(activeAccountId, state.user?.uid);
      if (!credentials || !credentials.apiKey || !credentials.secretKey) {
        showToast('No API credentials found for active account', 'warning');
        return;
      }

      BinanceAPI.configure({
        apiKey: credentials.apiKey,
        secretKey: credentials.secretKey,
        isTestnet: credentials.type === 'testnet',
        marketType: marketType
      });
      BinanceAPI.forceTimeSync();

      const result = await BinanceAPI.setMarginType(symbol, marginType);

      showToast(`${marginType === 'ISOLATED' ? 'Isolated' : 'Cross'} margin`, 'success');
    } catch (err) {
      console.error('[BTEP] Failed to switch margin mode:', err);
      showToast(`Failed to switch margin mode: ${err.message || err}`, 'error');
    }
  }

  /**
   * Immediately switch position mode on Binance when the user clicks One-Way / Hedge.
   * This is done ONCE when toggled, not during every trade.
   * This avoids error -4067 when switching modes with open orders.
   */
  async function switchPositionModeOnBinance(hedgeMode) {
    const marketType = elements.marketType?.value || 'USD_FUTURES';
    if (marketType === 'SPOT') {
      // Spot doesn't support position modes
      return;
    }

    try {
      // Configure BinanceAPI with the active account credentials
      const activeAccountId = await StorageModule.getActiveAccount(state.user?.uid);
      if (!activeAccountId) {
        showToast('No active account selected', 'warning');
        return;
      }

      const credentials = await StorageModule.getAccountCredentials(activeAccountId, state.user?.uid);
      if (!credentials || !credentials.apiKey || !credentials.secretKey) {
        showToast('No API credentials found for active account', 'warning');
        return;
      }

      BinanceAPI.configure({
        apiKey: credentials.apiKey,
        secretKey: credentials.secretKey,
        isTestnet: credentials.type === 'testnet',
        marketType: marketType
      });
      BinanceAPI.forceTimeSync();

      const result = await BinanceAPI.setPositionMode(hedgeMode);

      if (result.warning) {
        showToast(result.warning, 'warning');
      } else {
        showToast(`${hedgeMode ? 'Hedge' : 'One-Way'} mode`, 'success');
      }
    } catch (err) {
      console.error('[BTEP] Failed to switch position mode:', err);
      showToast(`Failed to switch position mode: ${err.message || err}`, 'error');
    }
  }

  /**
   * Setup tooltips for help icons
   */
  function setupTooltips() {
    document.querySelectorAll('.help-icon').forEach(icon => {
      const tooltip = icon.dataset.tooltip;
      if (tooltip) {
        icon.title = tooltip;
      }
    });
  }

  /**
   * Setup order type toggle to show/hide limit price field
   */
  function setupOrderTypeToggle() {
    const orderTypeToggle = document.querySelector('#orderType')?.parentElement?.querySelector('.toggle-switch');
    if (!orderTypeToggle) return;
    
    const options = orderTypeToggle.querySelectorAll('.toggle-option');
    options.forEach(option => {
      option.addEventListener('click', () => {
        const isLimit = option.dataset.value === 'LIMIT';
        if (elements.limitPriceRow) {
          elements.limitPriceRow.classList.toggle('hidden', !isLimit);
        }
      });
    });
  }

  /**
   * Update liquidation display based on leverage
   * Liquidation % = 100% / leverage
   */
  function updateLiquidationDisplay() {
    const leverage = parseInt(elements.leverage.value) || 10;
    const liquidationPct = (100 / leverage).toFixed(2);
    
    if (elements.liquidationPct) {
      elements.liquidationPct.textContent = `${liquidationPct}%`;
    }
    
    // Update visual indicator based on risk level
    if (elements.liquidationDisplay) {
      elements.liquidationDisplay.classList.remove('low-risk', 'medium-risk', 'high-risk', 'extreme-risk');
      
      if (leverage <= 5) {
        elements.liquidationDisplay.classList.add('low-risk');
      } else if (leverage <= 20) {
        elements.liquidationDisplay.classList.add('medium-risk');
      } else if (leverage <= 50) {
        elements.liquidationDisplay.classList.add('high-risk');
      } else {
        elements.liquidationDisplay.classList.add('extreme-risk');
      }
    }
  }

  /**
   * Switch between tabs
   */
  function switchTab(tabName) {
    console.log('[BTEP] switchTab called with:', tabName);
    
    if (elements.tabs) {
      elements.tabs.forEach(tab => {
        tab.classList.toggle('active', tab.dataset.tab === tabName);
      });
    }
    
    if (elements.tradeTab) elements.tradeTab.classList.toggle('active', tabName === 'trade');
    if (elements.accountsTab) elements.accountsTab.classList.toggle('active', tabName === 'accounts');
    if (elements.settingsTab) elements.settingsTab.classList.toggle('active', tabName === 'settings');
    
    state.activeTab = tabName;
    
    // When switching to accounts tab, refresh profile data
    if (tabName === 'accounts') {
      renderProfiles();
      renderActiveAccountSelection();
      refreshAccountBalances();
    }
    
    // When switching to settings tab, refresh profile mini-list
    if (tabName === 'settings') {
      renderSetupProfiles();
    }
  }

  /**
   * Toggle minimize view
   */
  function toggleMinimize() {
    state.isMinimized = !state.isMinimized;
    
    if (elements.tradeTab) elements.tradeTab.classList.toggle('hidden', state.isMinimized);
    if (elements.minimizedView) elements.minimizedView.classList.toggle('hidden', !state.isMinimized);
    if (elements.minimizeBtn) elements.minimizeBtn.classList.toggle('hidden', state.isMinimized);
    if (elements.expandHeaderBtn) {
      elements.expandHeaderBtn.classList.toggle('hidden', !state.isMinimized);
    }
  }

  /**
   * Toggle collapsible section
   */
  function syncCollapseIcon(section) {
    const icon = section?.previousElementSibling?.querySelector('.collapse-icon');
    if (icon && section) {
      icon.style.transform = section.classList.contains('collapsed') ? 'rotate(-90deg)' : 'rotate(0)';
    }
  }

  /**
   * Toggle collapsible section
   */
  function toggleSection(sectionId) {
    const section = document.getElementById(sectionId);
    if (!section) return;
    section.classList.toggle('collapsed');
    syncCollapseIcon(section);
  }

  /**
   * Toggle section content based on checkbox
   */
  function toggleSectionContent(sectionId, show) {
    const section = document.getElementById(sectionId);
    if (!section) return;

    if (show) {
      section.classList.remove('collapsed');
    } else {
      section.classList.add('collapsed');
    }

    syncCollapseIcon(section);
  }

  /**
   * Default trading configuration
   * These values match the working example and provide reasonable defaults
   * for a new user to start trading immediately
   */
  const DEFAULT_CONFIG = {
    marginMode: 'ISOLATED',
    hedgeMode: true,
    marketType: 'USD_FUTURES',
    orderType: 'MARKET',
    limitPrice: null,
    timeInForce: 'GTC',
    symbol: 'BTCUSDT',
    notional: 100,                    // $100 USDT position
    leverage: 10,                      // 10x leverage
    slippage: 0.1,                     // 0.1% slippage
    reduceOnly: false,
    stopLoss: {
      enabled: true,
      initialStopLossEnabled: true,    // Initial stop loss enabled by default
      initialStopLoss: 4,              // 4% base stop loss (0.4% price with 10x)
      goodTillCancel: true,
      reduceOnly: true,
      closeOnTrigger: false,
      levelsEnabled: false,            // Market stop levels disabled by default
      levels: [
        { triggerPct: 2, newStopPct: 3 }  // At 2% profit, move SL to 3%
      ]
    },
    trailingStop: {
      enabled: true,
      levels: [
        { profitPct: 3, callbackRate: 2 }  // Activate at 3%, trail by 2%
      ],
      breakevenProtection: {
        enabled: true,
        triggerPct: 4                   // Or trigger at 4% profit
      },
      feeProtection: {
        enabled: false,
        triggerPct: 0.5,      // Trigger at 0.5% profit
        protectedPct: 0.15    // Lock profit at 0.15% above entry
      }
    },
    takeProfit: {
      enabled: true,
      levels: [
        { targetPct: 5, closePct: 100 }   // 5% profit, close 100%
      ]
    }
  };

  /**
   * Populate trade form with saved config or defaults
   */
  function populateTradeForm() {
    // Use saved config or defaults
    const config = state.tradeConfig || DEFAULT_CONFIG;
    
    // Set toggle values
    setToggleValue('marginMode', config.marginMode || DEFAULT_CONFIG.marginMode);
    setToggleValue('hedgeMode', (config.hedgeMode ?? DEFAULT_CONFIG.hedgeMode).toString());
    setToggleValue('marketType', config.marketType || DEFAULT_CONFIG.marketType);
    setToggleValue('orderType', config.orderType || DEFAULT_CONFIG.orderType);
    
    // Set form values with defaults
    elements.symbol.value = config.symbol || DEFAULT_CONFIG.symbol;
    elements.notional.value = config.notional || DEFAULT_CONFIG.notional;
    elements.leverage.value = config.leverage || DEFAULT_CONFIG.leverage;
    elements.slippage.value = config.slippage ?? DEFAULT_CONFIG.slippage;
    elements.reduceOnly.checked = config.reduceOnly || false;
    
    // Limit price + TIF (limit orders only)
    const popOt = config.orderType || DEFAULT_CONFIG.orderType;
    if (elements.limitPrice) {
      if (popOt === 'LIMIT' && config.limitPrice != null && config.limitPrice !== '') {
        elements.limitPrice.value = config.limitPrice;
      } else if (popOt === 'MARKET') {
        elements.limitPrice.value = '';
      }
    }
    if (elements.limitTimeInForce) {
      elements.limitTimeInForce.value = config.timeInForce || 'GTC';
    }
    if (elements.limitPriceRow) {
      elements.limitPriceRow.classList.toggle('hidden', popOt !== 'LIMIT');
    }
    
    // Stop loss with defaults
    elements.enableStopLoss.checked = config.stopLoss?.enabled ?? DEFAULT_CONFIG.stopLoss.enabled;
    elements.enableInitialStopLoss.checked = config.stopLoss?.initialStopLossEnabled ?? (config.stopLoss?.enabled ?? DEFAULT_CONFIG.stopLoss.enabled);
    {
      const raw = config.stopLoss?.initialStopLoss ?? DEFAULT_CONFIG.stopLoss.initialStopLoss;
      const v = extractImportedNumeric(raw);
      elements.initialStopLoss.value = v !== '' ? v : String(DEFAULT_CONFIG.stopLoss.initialStopLoss);
    }
    
    // Stop loss settings (Good Till Cancel, Reduce Only, Close on Trigger)
    if (elements.goodTillCancel) {
      elements.goodTillCancel.checked = config.stopLoss?.goodTillCancel ?? DEFAULT_CONFIG.stopLoss.goodTillCancel;
    }
    if (elements.reduceOnlyStop) {
      elements.reduceOnlyStop.checked = config.stopLoss?.reduceOnly ?? DEFAULT_CONFIG.stopLoss.reduceOnly;
    }
    if (elements.closeOnTrigger) {
      elements.closeOnTrigger.checked = config.stopLoss?.closeOnTrigger ?? DEFAULT_CONFIG.stopLoss.closeOnTrigger;
    }
    
    // Populate market stop levels
    elements.enableMarketStopLevels.checked = config.stopLoss?.levelsEnabled ?? DEFAULT_CONFIG.stopLoss.levelsEnabled;
    populateMarketStopLevels(
      normalizeMarketStopLevelsForForm(config.stopLoss?.levels || DEFAULT_CONFIG.stopLoss.levels)
    );
    
    // Trailing stop with defaults
    elements.enableTrailingStop.checked = config.trailingStop?.enabled ?? DEFAULT_CONFIG.trailingStop.enabled;
    
    // Populate trailing stop levels
    populateTrailingStopLevels(
      normalizeTrailingLevelsForForm(config.trailingStop?.levels || DEFAULT_CONFIG.trailingStop.levels)
    );
    
    // Breakeven protection
    const breakevenConfig = config.trailingStop?.breakevenProtection || DEFAULT_CONFIG.trailingStop.breakevenProtection;
    elements.breakevenProtection.checked = breakevenConfig.enabled;
    {
      const trig = breakevenConfig.triggerPct != null ? breakevenConfig.triggerPct : breakevenConfig.trigger;
      elements.breakevenTrigger.value = extractImportedNumeric(trig) || '';
    }
    
    // Fee protection with trigger
    const feeConfig = config.trailingStop?.feeProtection || DEFAULT_CONFIG.trailingStop.feeProtection;
    elements.feeProtection.checked = feeConfig.enabled;
    {
      const trig = feeConfig.triggerPct != null ? feeConfig.triggerPct : feeConfig.trigger;
      if (elements.feeProtectionTrigger) {
        elements.feeProtectionTrigger.value = extractImportedNumeric(trig) || '';
      }
    }
    
    // Take profit with defaults
    elements.enableTakeProfit.checked = config.takeProfit?.enabled ?? DEFAULT_CONFIG.takeProfit.enabled;
    
    // Populate take profit levels
    populateTakeProfitLevels(
      normalizeTakeProfitLevelsForForm(config.takeProfit?.levels || DEFAULT_CONFIG.takeProfit.levels)
    );
    
    // Update section visibility
    toggleSectionContent('stopLossContent', elements.enableStopLoss.checked);
    toggleSectionContent('trailingStopContent', elements.enableTrailingStop.checked);
    toggleSectionContent('takeProfitContent', elements.enableTakeProfit.checked);
    
    // Toggle initial stop loss content visibility
    const initialStopLossContent = document.getElementById('initialStopLossContent');
    if (initialStopLossContent) {
      initialStopLossContent.classList.toggle('hidden', !elements.enableInitialStopLoss.checked);
    }
    
    // Toggle market stop levels content visibility
    const marketStopLevelsContent = document.getElementById('marketStopLevelsContent');
    if (marketStopLevelsContent) {
      marketStopLevelsContent.classList.toggle('hidden', !elements.enableMarketStopLevels.checked);
    }
    
    elements.breakevenFields.classList.toggle('hidden', !elements.breakevenProtection.checked);
    elements.feeProtectionFields.classList.toggle('hidden', !elements.feeProtection.checked);
    
    updateLeverageCalculations();
    updateLiquidationDisplay();
    if (config.leverage) lastFuturesLeverage = parseFloat(config.leverage) || lastFuturesLeverage;
    if (config.slippage != null && !Number.isNaN(parseFloat(config.slippage))) {
      lastFuturesSlippage = parseFloat(config.slippage);
    }
    applyTradeModeUI(config.marketType || DEFAULT_CONFIG.marketType, { reconnectWs: false });
  }

  /**
   * Populate market stop levels from config
   */
  function populateMarketStopLevels(levels) {
    if (!levels || levels.length === 0) return;
    const container = elements.marketStopLevels;
    if (!container) return;
    
    // First, populate level 1 if it exists
    const firstLevel = container.querySelector('.stop-level[data-level="1"]');
    if (firstLevel && levels[0]) {
      firstLevel.querySelector('.trigger-pct').value = levels[0].triggerPct || '';
      firstLevel.querySelector('.new-stop-pct').value = levels[0].newStopPct || '';
    }
    
    // Add additional levels (2 and 3) if they exist in config
    for (let i = 1; i < levels.length && i < 3; i++) {
      addMarketStopLevel();
      const newLevelEl = container.querySelector(`.stop-level[data-level="${i + 1}"]`);
      if (newLevelEl && levels[i]) {
        newLevelEl.querySelector('.trigger-pct').value = levels[i].triggerPct || '';
        newLevelEl.querySelector('.new-stop-pct').value = levels[i].newStopPct || '';
      }
    }
  }

  /**
   * Populate trailing stop levels from config
   */
  function populateTrailingStopLevels(levels) {
    if (!levels || levels.length === 0) return;
    const container = elements.trailingStopLevels;
    if (!container) return;
    
    // First, populate level 1 if it exists
    const firstLevel = container.querySelector('.trailing-level[data-level="1"]');
    if (firstLevel && levels[0]) {
      firstLevel.querySelector('.profit-pct').value = levels[0].profitPct || '';
      firstLevel.querySelector('.callback-rate').value = levels[0].callbackRate || '';
    }
    
    // Add additional levels (2 and 3) if they exist in config
    for (let i = 1; i < levels.length && i < 3; i++) {
      addTrailingLevel();
      const newLevelEl = container.querySelector(`.trailing-level[data-level="${i + 1}"]`);
      if (newLevelEl && levels[i]) {
        newLevelEl.querySelector('.profit-pct').value = levels[i].profitPct || '';
        newLevelEl.querySelector('.callback-rate').value = levels[i].callbackRate || '';
      }
    }
  }

  /**
   * Populate take profit levels from config
   */
  function populateTakeProfitLevels(levels) {
    if (!levels || levels.length === 0) return;
    const container = elements.takeProfitLevels;
    if (!container) return;
    
    // First, populate level 1 if it exists
    const firstLevel = container.querySelector('.tp-level[data-level="1"]');
    if (firstLevel && levels[0]) {
      firstLevel.querySelector('.tp-target').value = levels[0].targetPct || '';
      firstLevel.querySelector('.tp-close-pct').value = levels[0].closePct || '';
    }
    
    // Add additional levels (2 and 3) if they exist in config
    for (let i = 1; i < levels.length && i < 3; i++) {
      addTakeProfitLevel();
      const newLevelEl = container.querySelector(`.tp-level[data-level="${i + 1}"]`);
      if (newLevelEl && levels[i]) {
        newLevelEl.querySelector('.tp-target').value = levels[i].targetPct || '';
        newLevelEl.querySelector('.tp-close-pct').value = levels[i].closePct || '';
      }
    }
    
    // Update total display
    updateTakeProfitTotal();
  }

  /**
   * Clear extra levels (keep only level 1) - used before importing config
   */
  function clearExtraLevels() {
    if (elements.marketStopLevels) {
      const stopLevels = elements.marketStopLevels.querySelectorAll('.stop-level:not([data-level="1"])');
      stopLevels.forEach(level => level.remove());
      const stopLevel1 = elements.marketStopLevels.querySelector('.stop-level[data-level="1"]');
      if (stopLevel1) {
        const t = stopLevel1.querySelector('.trigger-pct');
        const n = stopLevel1.querySelector('.new-stop-pct');
        if (t) t.value = '';
        if (n) n.value = '';
      }
    }
    if (elements.trailingStopLevels) {
      const trailingLevels = elements.trailingStopLevels.querySelectorAll('.trailing-level:not([data-level="1"])');
      trailingLevels.forEach(level => level.remove());
      const trailingLevel1 = elements.trailingStopLevels.querySelector('.trailing-level[data-level="1"]');
      if (trailingLevel1) {
        const p = trailingLevel1.querySelector('.profit-pct');
        const c = trailingLevel1.querySelector('.callback-rate');
        if (p) p.value = '';
        if (c) c.value = '';
      }
    }
    if (elements.takeProfitLevels) {
      const tpLevels = elements.takeProfitLevels.querySelectorAll('.tp-level:not([data-level="1"])');
      tpLevels.forEach(level => level.remove());
      const tpLevel1 = elements.takeProfitLevels.querySelector('.tp-level[data-level="1"]');
      if (tpLevel1) {
        const tgt = tpLevel1.querySelector('.tp-target');
        const cp = tpLevel1.querySelector('.tp-close-pct');
        if (tgt) tgt.value = '';
        if (cp) cp.value = '';
      }
    }
  }

  /**
   * Set toggle button value
   */
  function setToggleValue(inputId, value) {
    const hiddenInput = document.getElementById(inputId);
    if (hiddenInput) {
      hiddenInput.value = value;
      
      const toggleSwitch = hiddenInput.parentElement.querySelector('.toggle-switch');
      if (toggleSwitch) {
        toggleSwitch.querySelectorAll('.toggle-option').forEach(option => {
          option.classList.toggle('active', option.dataset.value === value);
        });
      }
    }
  }

  /**
   * Add market stop level
   */
  function addMarketStopLevel() {
    const container = elements.marketStopLevels;
    const levels = container.querySelectorAll('.stop-level');
    const newLevel = levels.length + 1;
    
    if (newLevel > 3) {
      showToast('Maximum 3 market stop levels allowed', 'warning');
      return;
    }
    
    const levelHtml = `
      <div class="stop-level" data-level="${newLevel}">
        <div class="level-header">
          <span>Level ${newLevel}</span>
          <button class="remove-level-btn" data-remove="${newLevel}">×</button>
        </div>
        <div class="form-row">
          <div class="form-group">
            <label class="market-stop-trigger-label">Trigger Profit %<span class="help-icon" data-tooltip="Triggers after price moves a set percentage.">?</span></label>
            <input type="number" class="input-field trigger-pct" placeholder="${newLevel * 2}" min="0.5" step="0.1" data-input-type="percentage">
          </div>
          <div class="form-group">
            <label class="market-stop-newstop-label">New Stop Loss %<span class="help-icon" data-tooltip="Specific price where the stop loss order activates.">?</span></label>
            <input type="number" class="input-field new-stop-pct" placeholder="${newLevel}" min="0.1" step="0.1" data-input-type="percentage">
          </div>
        </div>
        <div class="leverage-calc stop-calc"></div>
      </div>
    `;
    
    container.insertAdjacentHTML('beforeend', levelHtml);
    
    // Show remove buttons for all levels except first
    updateRemoveButtons(container, '.stop-level');
    // (remove listener handled by delegated listener on container)
  }

  /**
   * Add trailing stop level
   */
  function addTrailingLevel() {
    const container = elements.trailingStopLevels;
    const levels = container.querySelectorAll('.trailing-level');
    const newLevel = levels.length + 1;
    
    if (newLevel > 3) {
      showToast('Maximum 3 trailing stop levels allowed', 'warning');
      return;
    }
    
    const levelHtml = `
      <div class="trailing-level" data-level="${newLevel}">
        <div class="level-header">
          <span>Level ${newLevel}</span>
          <button class="remove-level-btn" data-remove="${newLevel}">×</button>
        </div>
        <div class="form-row">
          <div class="form-group">
            <label class="trailing-activation-label">Activation Profit % (PNL ROI%)<span class="help-icon" data-tooltip="Profit level that must be reached before trailing stop activates. Min 0.1%.">?</span></label>
            <input type="number" class="input-field profit-pct" placeholder="${Math.max(newLevel * 2, 0.1)}" min="0.1" step="0.1" data-input-type="percentage">
            <div class="leverage-calc profit-calc"></div>
          </div>
          <div class="form-group">
            <label class="trailing-callback-label">Callback Rate %<span class="help-icon" data-tooltip="Price based percent the price can move from the peak before a trailing stop triggers.">?</span></label>
            <input type="number" class="input-field callback-rate" placeholder="0.2" value="0.2" min="0.1" max="5" step="0.1" data-input-type="percentage">
            <div class="error-message callback-error"></div>
          </div>
        </div>
      </div>
    `;
    
    container.insertAdjacentHTML('beforeend', levelHtml);
    updateRemoveButtons(container, '.trailing-level');
    // (remove listener handled by delegated listener on container)

    setupTooltips();
    updateLeverageCalculations();
  }

  /**
   * Add take profit level
   */
  function addTakeProfitLevel() {
    const container = elements.takeProfitLevels;
    const levels = container.querySelectorAll('.tp-level');
    const newLevel = levels.length + 1;
    
    if (newLevel > 3) {
      showToast('Maximum 3 take profit levels allowed', 'warning');
      return;
    }
    
    // Calculate remaining percentage
    let usedPct = 0;
    container.querySelectorAll('.tp-close-pct').forEach(input => {
      usedPct += parseInt(input.value) || 0;
    });
    const remainingPct = Math.max(0, 100 - usedPct);
    
    const levelHtml = `
      <div class="tp-level" data-level="${newLevel}">
        <div class="level-header">
          <span>Take Profit ${newLevel}</span>
          <button class="remove-level-btn" data-remove="${newLevel}">×</button>
        </div>
        <div class="form-row">
          <div class="form-group">
            <label class="tp-target-label">Target Profit % (PNL ROI%)<span class="help-icon" data-tooltip="Triggers after price moves a set percentage.">?</span></label>
            <input type="number" class="input-field tp-target" placeholder="${newLevel * 5}" min="0.1" step="0.1" data-input-type="percentage">
            <div class="leverage-calc tp-calc"></div>
          </div>
          <div class="form-group">
            <label>Close %<span class="help-icon" data-tooltip="Percentage of position closed at Take Profit Trigger">?</span></label>
            <input type="number" class="input-field tp-close-pct" placeholder="${remainingPct}" value="${remainingPct}" min="1" max="100" step="1">
          </div>
        </div>
      </div>
    `;
    
    container.insertAdjacentHTML('beforeend', levelHtml);
    updateRemoveButtons(container, '.tp-level');
    // (remove listener handled by delegated listener on container)
    
    // Add change listener for TP percentage validation
    const newCloseInput = container.querySelector(`.tp-level[data-level="${newLevel}"] .tp-close-pct`);
    newCloseInput.addEventListener('change', updateTakeProfitTotal);
    
    updateLeverageCalculations();
    updateTakeProfitTotal();
  }

  /**
   * Update take profit total display and validate 100% rule
   */
  function updateTakeProfitTotal() {
    const container = elements.takeProfitLevels;
    const inputs = container.querySelectorAll('.tp-close-pct');
    let total = 0;
    
    inputs.forEach(input => {
      total += parseInt(input.value) || 0;
    });
    
    const totalDisplay = document.getElementById('tpTotalPct');
    const statusDisplay = document.getElementById('tpStatus');
    
    if (totalDisplay) {
      totalDisplay.textContent = `${total}%`;
      totalDisplay.style.color = total === 100 ? 'var(--accent-green)' : 'var(--accent-red)';
    }
    
    if (statusDisplay) {
      if (total === 100) {
        statusDisplay.textContent = '✓';
        statusDisplay.className = 'tp-status valid';
      } else if (total > 100) {
        statusDisplay.textContent = '⚠ Over 100%';
        statusDisplay.className = 'tp-status invalid';
      } else {
        statusDisplay.textContent = `${100 - total}% remaining`;
        statusDisplay.className = 'tp-status invalid';
      }
    }
  }

  /**
   * Remove a level
   */
  function removeLevel(container, level, selector) {
    const levelEl = container.querySelector(`${selector}[data-level="${level}"]`);
    if (levelEl) {
      levelEl.remove();
      renumberLevels(container, selector);
      if (selector === '.tp-level') {
        updateTakeProfitTotal();
      }
    }
  }

  /**
   * Renumber levels after removal
   */
  function renumberLevels(container, selector) {
    const levels = container.querySelectorAll(selector);
    levels.forEach((level, index) => {
      const newNum = index + 1;
      level.dataset.level = newNum;
      level.querySelector('.level-header span').textContent = selector === '.tp-level'
        ? `Take Profit ${newNum}`
        : `Level ${newNum}`;
      level.querySelector('.remove-level-btn').dataset.remove = newNum;
    });
    updateRemoveButtons(container, selector);
    if (selector === '.tp-level') {
      updateTakeProfitTotal();
    }
  }

  /**
   * Update remove buttons visibility
   */
  function updateRemoveButtons(container, selector) {
    const levels = container.querySelectorAll(selector);
    levels.forEach((level, index) => {
      const removeBtn = level.querySelector('.remove-level-btn');
      removeBtn.classList.toggle('hidden', levels.length === 1);
    });
  }

  /**
   * Symbol autocomplete setup
   */
  function setupSymbolAutocomplete() {
    const input = elements.symbol;
    const suggestionsEl = document.getElementById('symbolSuggestions');
    if (!input || !suggestionsEl) return;

    let debounceTimer = null;
    let activeIndex = -1;

    function getSuggestionItems() {
      return suggestionsEl.querySelectorAll('.symbol-suggestion-item');
    }

    function setActiveItem(index) {
      const items = getSuggestionItems();
      items.forEach(el => el.classList.remove('active'));
      if (index >= 0 && index < items.length) {
        items[index].classList.add('active');
        items[index].scrollIntoView({ block: 'nearest' });
      }
      activeIndex = index;
    }

    function selectSymbol(symbol) {
      input.value = symbol;
      hideSymbolSuggestions();
      // Clear any prior error and validate
      const errorEl = document.getElementById('symbolError');
      if (errorEl) { errorEl.textContent = ''; errorEl.classList.remove('show'); }
      input.classList.remove('error');
      validateSymbolInput();
    }

    function renderSuggestions(results) {
      suggestionsEl.innerHTML = '';
      activeIndex = -1;
      if (!results.length) {
        hideSymbolSuggestions();
        return;
      }
      results.forEach(item => {
        const div = document.createElement('div');
        div.className = 'symbol-suggestion-item';
        div.innerHTML =
          `<span class="symbol-suggestion-name">${item.symbol}</span>` +
          `<span class="symbol-suggestion-pair">${item.baseAsset}/${item.quoteAsset}</span>`;
        div.addEventListener('mousedown', (e) => {
          e.preventDefault(); // prevent blur before click fires
          selectSymbol(item.symbol);
        });
        suggestionsEl.appendChild(div);
      });
      suggestionsEl.classList.remove('hidden');
    }

    input.addEventListener('input', () => {
      // Auto-uppercase and strip slashes/spaces
      const pos = input.selectionStart;
      input.value = input.value.toUpperCase().replace(/[\/\s]+/g, '');
      try { input.setSelectionRange(pos, pos); } catch (_) {}

      const query = input.value.trim();
      clearTimeout(debounceTimer);

      if (!query) {
        hideSymbolSuggestions();
        return;
      }

      debounceTimer = setTimeout(async () => {
        try {
          const results = await BinanceAPI.searchSymbols(query);
          renderSuggestions(results);
        } catch (_) {
          hideSymbolSuggestions();
        }
      }, 220);
    });

    input.addEventListener('keydown', (e) => {
      const items = getSuggestionItems();
      if (suggestionsEl.classList.contains('hidden') || !items.length) return;

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveItem(Math.min(activeIndex + 1, items.length - 1));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveItem(Math.max(activeIndex - 1, 0));
      } else if (e.key === 'Enter') {
        if (activeIndex >= 0 && activeIndex < items.length) {
          e.preventDefault();
          const sym = items[activeIndex].querySelector('.symbol-suggestion-name').textContent;
          selectSymbol(sym);
        }
      } else if (e.key === 'Escape') {
        hideSymbolSuggestions();
      }
    });

    // When market type changes, clear the cache so a fresh fetch is done for the new market
    document.querySelectorAll('[data-value="FUTURES"],[data-value="SPOT"],[data-value="COIN_FUTURES"]').forEach(btn => {
      btn.addEventListener('click', () => {
        hideSymbolSuggestions();
      });
    });

    // Close on outside click
    document.addEventListener('click', (e) => {
      if (!input.contains(e.target) && !suggestionsEl.contains(e.target)) {
        hideSymbolSuggestions();
      }
    });
  }

  function hideSymbolSuggestions() {
    const suggestionsEl = document.getElementById('symbolSuggestions');
    if (suggestionsEl) {
      suggestionsEl.classList.add('hidden');
      suggestionsEl.innerHTML = '';
    }
  }

  /**
   * Validate symbol input
   */
  async function validateSymbolInput() {
    // Uppercase and strip slashes/spaces (handles e.g. DOGE/USDT → DOGEUSDT)
    const symbol = elements.symbol.value.replace(/[\/\s]+/g, '').trim().toUpperCase();
    const errorEl = document.getElementById('symbolError');
    
    if (!symbol) {
      elements.symbol.classList.remove('error');
      errorEl.classList.remove('show');
      return;
    }
    
    elements.symbol.value = symbol;
    
    try {
      const result = await BinanceAPI.validateSymbol(symbol);
      
      if (result.valid) {
        elements.symbol.classList.remove('error');
        errorEl.classList.remove('show');
      } else {
        elements.symbol.classList.add('error');
        errorEl.textContent = result.error;
        errorEl.classList.add('show');
      }
    } catch (error) {
      elements.symbol.classList.add('error');
      errorEl.textContent = 'Unable to validate symbol';
      errorEl.classList.add('show');
    }
  }

  /**
   * Validate leverage input
   */
  function validateLeverageInput() {
    const value = parseInt(elements.leverage.value);
    const errorEl = document.getElementById('leverageError');
    
    const result = ValidationModule.validateLeverage(value);
    
    if (!result.valid) {
      elements.leverage.classList.add('error');
      errorEl.textContent = result.error;
      errorEl.classList.add('show');
    } else {
      elements.leverage.classList.remove('error');
      errorEl.classList.remove('show');
    }
    
    updateLeverageCalculations();
  }

  /**
   * Validate callback rate input
   */
  function validateCallbackRateInput(input) {
    const rawValue = input.value.trim();
    const value = parseFloat(rawValue);
    const errorEl = input.parentElement.querySelector('.callback-error');

    // Optional levels may be intentionally left blank; don't show hard errors for empty values.
    if (rawValue === '') {
      input.classList.remove('error');
      errorEl.classList.remove('show');
      errorEl.textContent = '';
      return;
    }
    
    const result = ValidationModule.validateCallbackRate(value);
    
    if (!result.valid) {
      input.classList.add('error');
      errorEl.textContent = result.error;
      errorEl.classList.add('show');
    } else {
      // Format valid value to 1 decimal place
      input.value = value.toFixed(1);
      input.classList.remove('error');
      errorEl.classList.remove('show');
    }
  }

  /**
   * Update leverage calculations display
   * Shows how leverage affects stop loss, fees, and profit calculations
   * 
   * KEY LEVERAGE CONSTRAINTS:
   * 1. Initial Stop Loss: Divided by leverage for actual price movement
   *    Example: 4% SL with 10x = 0.4% price movement
   * 
   * 2. Callback Rate: NOT affected by leverage (price-based)
   *    Example: 2% callback = price must move 2% from the peak
   * 
   * 3. Fee Impact: Multiplied by leverage
   *    Example: ~ 0.1% base fee × 10x = 1% effective fee on account
   */
  function updateLeverageCalculations() {
    const leverage = parseInt(elements.leverage.value) || 1;
    const baseFee = 0.1; // 0.1% base trading fee
    const effectiveFee = baseFee * leverage;
    
    // Initial stop loss - DIVIDED by leverage for price movement
    const initialSl = parseFloat(elements.initialStopLoss.value);
    if (initialSl) {
      const calcEl = document.getElementById('initialStopCalc');
      if (calcEl) {
        const effectivePriceMove = (initialSl / leverage).toFixed(3);
        calcEl.innerHTML = `
          <div class="calc-line">Price movement: ${effectivePriceMove}% (${initialSl}% ÷ ${leverage}x)</div>
          <div class="calc-line">At $75,000: SL at $${(75000 * (1 - effectivePriceMove/100)).toFixed(2)} (LONG)</div>
        `;
      }
    }
    
    // Fee protection calculation
    const feeCalcEl = document.getElementById('feeCalc');
    if (feeCalcEl) {
      feeCalcEl.innerHTML = `
        <div class="calc-line">Effective fee: ${effectiveFee.toFixed(2)}% (${baseFee}% × ${leverage}x)</div>
      `;
    }
    
    // Trailing stop levels - callback rate is NOT affected by leverage
    document.querySelectorAll('.trailing-level').forEach(level => {
      const profitInput = level.querySelector('.profit-pct');
      const callbackInput = level.querySelector('.callback-rate');
      const calcEl = level.querySelector('.profit-calc');
      
      if (profitInput && calcEl) {
        const profitPct = parseFloat(profitInput.value);
        const callbackRate = parseFloat(callbackInput?.value) || 2;
        if (profitPct) {
          calcEl.innerHTML = `
            <div class="calc-line">Activates at ${profitPct}% profit</div>
            <div class="calc-line">Callback: ${callbackRate}% (price-based, not leverage-adjusted)</div>
          `;
        }
      }
    });
    
    // Take profit levels - show margin impact
    document.querySelectorAll('.tp-level').forEach(level => {
      const targetInput = level.querySelector('.tp-target');
      const calcEl = level.querySelector('.tp-calc');
      
      if (targetInput && calcEl) {
        const targetPct = parseFloat(targetInput.value);
        if (targetPct) {
          const marginReturn = (targetPct * leverage).toFixed(1);
          calcEl.innerHTML = `
            <div class="calc-line">Margin return: ${marginReturn}% (${targetPct}% × ${leverage}x)</div>
          `;
        }
      }
    });
    
    // Update market stop levels if they exist
    document.querySelectorAll('.stop-level').forEach(level => {
      const triggerInput = level.querySelector('.trigger-pct');
      const newStopInput = level.querySelector('.new-stop-pct');
      const calcEl = level.querySelector('.stop-calc');
      
      if (triggerInput && newStopInput && calcEl) {
        const triggerPct = parseFloat(triggerInput.value);
        const newStopPct = parseFloat(newStopInput.value);
        if (triggerPct && newStopPct) {
          const effectiveNewStop = (newStopPct / leverage).toFixed(3);
          calcEl.innerHTML = `
            <div class="calc-line">At ${triggerPct}% profit: SL moves to ${effectiveNewStop}% price move</div>
          `;
        }
      }
    });
  }

  /**
   * Save current configuration
   */
  async function saveCurrentConfig() {
    const config = gatherTradeConfig();
    await StorageModule.saveTradeConfig(config);
    state.tradeConfig = config;
  }

  /**
   * Export configuration to JSON file
   */
  function exportConfiguration() {
    try {
      const config = gatherTradeConfig();
      
      // Add metadata
      const exportData = {
        version: '1.0',
        exportedAt: new Date().toISOString(),
        extensionName: 'Trade Executor Pro',
        config: config
      };
      
      // Create blob and download
      const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      
      const a = document.createElement('a');
      a.href = url;
      a.download = `trade-config-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      
      showToast('Configuration exported successfully', 'success');
    } catch (error) {
      console.error('Export failed:', error);
      showToast('Failed to export configuration', 'error');
    }
  }

  /**
   * Strip UTF-8 BOM and trim — BOM breaks JSON.parse on some exported files (e.g. Notepad).
   */
  function normalizeJsonText(raw) {
    if (typeof raw !== 'string') return '';
    let t = raw.replace(/^\uFEFF/, '').trim();
    return t;
  }

  /**
   * Export wrapper is { version, config, ... }. Also accept a plain trade config object at root.
   */
  function resolveImportedTradeConfig(parsed) {
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('INVALID_ROOT');
    }
    if (parsed.config != null && typeof parsed.config === 'object' && !Array.isArray(parsed.config)) {
      return parsed.config;
    }
    const looksLikeConfig =
      parsed.marginMode != null ||
      parsed.marketType != null ||
      parsed.symbol != null ||
      parsed.notional != null ||
      parsed.stopLoss != null ||
      parsed.trailingStop != null ||
      parsed.takeProfit != null;
    if (looksLikeConfig) {
      return parsed;
    }
    throw new Error('MISSING_CONFIG');
  }

  function importConfigErrorMessage(error) {
    const code = error && error.message;
    if (code === 'INVALID_ROOT') {
      return 'Invalid file: expected a JSON object.';
    }
    if (code === 'MISSING_CONFIG') {
      return 'Invalid file: need export format with a "config" section, or a plain trade settings object.';
    }
    if (code === 'IMPORT_DOM_NOT_READY') {
      return 'Open the Trade tab and try import again.';
    }
    if (error instanceof SyntaxError) {
      const hint = (error.message || '').slice(0, 120);
      return hint ? `Invalid JSON: ${hint}` : 'Invalid JSON in file.';
    }
    if (code && code !== 'Invalid configuration file') {
      return `Import failed: ${code}`;
    }
    return 'Invalid file format or unreadable configuration.';
  }

  /**
   * Import configuration from JSON file
   */
  function importConfiguration(event) {
    const file = event.target.files[0];
    if (!file) return;
    
    const reader = new FileReader();
    
    reader.onload = async (e) => {
      try {
        const text = normalizeJsonText(e.target.result);
        if (!text) {
          throw new Error('EMPTY_FILE');
        }
        let importData;
        try {
          importData = JSON.parse(text);
        } catch (parseErr) {
          throw parseErr;
        }
        const config = resolveImportedTradeConfig(importData);
        
        // Apply configuration to form
        applyConfigToForm(config);
        
        // Save to storage
        await StorageModule.saveTradeConfig(config);
        state.tradeConfig = config;
        
        const sid =
          typeof importData.strategyId === 'string' && importData.strategyId.trim()
            ? importData.strategyId.trim()
            : null;
        showToast(
          sid ? `Configuration imported (${sid})` : 'Configuration imported successfully',
          'success'
        );
      } catch (error) {
        console.error('Import failed:', error);
        const msg =
          error && error.message === 'EMPTY_FILE'
            ? 'File is empty.'
            : importConfigErrorMessage(error);
        showToast(`Failed to import configuration: ${msg}`, 'error');
      }
      
      // Reset file input so same file can be imported again
      event.target.value = '';
    };
    
    reader.onerror = () => {
      showToast('Failed to read file', 'error');
      event.target.value = '';
    };
    
    reader.readAsText(file);
  }

  /**
   * Exported / saved configs use either a plain number or { type, value } for percentages.
   * Form inputs need a string number — assigning an object was showing "[object Object]".
   */
  function extractImportedNumeric(field) {
    if (field == null) return '';
    if (typeof field === 'number' && !Number.isNaN(field)) return String(field);
    if (typeof field === 'object' && field.value != null && !Number.isNaN(parseFloat(field.value))) {
      return String(field.value);
    }
    if (typeof field === 'string' && field.trim() !== '') return field;
    return '';
  }

  /** Shapes from gatherTradeConfig vs older flat keys — normalize for populate* helpers */
  function normalizeMarketStopLevelsForForm(levels) {
    if (!levels || !levels.length) return [];
    return levels.map((l) => ({
      triggerPct: extractImportedNumeric(l.triggerPct != null ? l.triggerPct : l.trigger),
      newStopPct: extractImportedNumeric(l.newStopPct != null ? l.newStopPct : l.newStop)
    }));
  }

  function normalizeTrailingLevelsForForm(levels) {
    if (!levels || !levels.length) return [];
    return levels.map((l) => ({
      profitPct: extractImportedNumeric(l.profitPct != null ? l.profitPct : l.activation),
      callbackRate: extractImportedNumeric(l.callbackRate != null ? l.callbackRate : l.callback)
    }));
  }

  function normalizeTakeProfitLevelsForForm(levels) {
    if (!levels || !levels.length) return [];
    return levels.map((l) => ({
      targetPct: extractImportedNumeric(l.targetPct != null ? l.targetPct : l.target),
      closePct: l.closePct != null && l.closePct !== '' ? parseFloat(l.closePct) : parseFloat(extractImportedNumeric(l.closePct)) || 0
    }));
  }

  /**
   * Apply configuration to form elements
   */
  function applyConfigToForm(config) {
    if (!elements.symbol || !elements.notional || !elements.enableStopLoss) {
      throw new Error('IMPORT_DOM_NOT_READY');
    }
    // Clear existing extra levels before importing (keep only level 1)
    clearExtraLevels();
    
    // Basic fields
    if (config.symbol) elements.symbol.value = config.symbol;
    if (config.notional != null) elements.notional.value = config.notional;
    if (config.leverage != null) elements.leverage.value = config.leverage;
    if (config.slippage != null) elements.slippage.value = config.slippage;
    if (config.reduceOnly !== undefined) elements.reduceOnly.checked = config.reduceOnly;
    
    // Set toggle values (margin mode, hedge mode, market type, order type)
    setToggleValue('marginMode', config.marginMode || 'ISOLATED');
    setToggleValue('hedgeMode', config.hedgeMode ? 'true' : 'false');
    setToggleValue('marketType', config.marketType || 'USD_FUTURES');
    if (config.orderType) setToggleValue('orderType', config.orderType);
    
    if (elements.limitTimeInForce && config.timeInForce) {
      elements.limitTimeInForce.value = config.timeInForce;
    }
    
    // Limit price + row visibility (match populateTradeForm)
    const ot = config.orderType || 'MARKET';
    if (elements.limitPrice) {
      if (ot === 'LIMIT' && config.limitPrice != null && config.limitPrice !== '') {
        elements.limitPrice.value = config.limitPrice;
      } else if (ot === 'MARKET') {
        elements.limitPrice.value = '';
      }
    }
    if (elements.limitPriceRow) {
      elements.limitPriceRow.classList.toggle('hidden', ot !== 'LIMIT');
    }
    
    // Stop Loss
    if (config.stopLoss) {
      elements.enableStopLoss.checked = config.stopLoss.enabled ?? false;
      const isl = extractImportedNumeric(config.stopLoss.initialStopLoss);
      if (isl !== '' && elements.initialStopLoss) elements.initialStopLoss.value = isl;
      if (elements.goodTillCancel) elements.goodTillCancel.checked = config.stopLoss.goodTillCancel ?? true;
      if (elements.reduceOnlyStop) elements.reduceOnlyStop.checked = config.stopLoss.reduceOnly ?? true;
      if (elements.closeOnTrigger) elements.closeOnTrigger.checked = config.stopLoss.closeOnTrigger ?? false;
      
      // Enable Initial Stop Loss checkbox based on saved state
      if (elements.enableInitialStopLoss) {
        elements.enableInitialStopLoss.checked = config.stopLoss.initialStopLossEnabled ?? true;
        const initialFields = document.getElementById('initialStopLossContent');
        if (initialFields) {
          initialFields.classList.toggle('hidden', !elements.enableInitialStopLoss.checked);
        }
      }

      if (elements.enableMarketStopLevels) {
        elements.enableMarketStopLevels.checked = config.stopLoss.levelsEnabled ?? false;
        const msc = document.getElementById('marketStopLevelsContent');
        if (msc) msc.classList.toggle('hidden', !elements.enableMarketStopLevels.checked);
      }
      
      if (config.stopLoss.levels && config.stopLoss.levels.length > 0) {
        populateMarketStopLevels(normalizeMarketStopLevelsForForm(config.stopLoss.levels));
      }
      toggleSectionContent('stopLossContent', config.stopLoss.enabled);
    }
    
    // Trailing Stop
    if (config.trailingStop && elements.enableTrailingStop) {
      elements.enableTrailingStop.checked = config.trailingStop.enabled ?? false;
      if (config.trailingStop.levels && config.trailingStop.levels.length > 0) {
        populateTrailingStopLevels(normalizeTrailingLevelsForForm(config.trailingStop.levels));
      }
      
      // Breakeven protection (export uses trigger: { type, value } or legacy triggerPct)
      if (config.trailingStop.breakevenProtection) {
        const bp = config.trailingStop.breakevenProtection;
        elements.breakevenProtection.checked = bp.enabled ?? false;
        const trig = bp.triggerPct != null ? bp.triggerPct : bp.trigger;
        if (elements.breakevenTrigger) {
          elements.breakevenTrigger.value = extractImportedNumeric(trig) || elements.breakevenTrigger.value;
        }
        if (elements.breakevenFields) {
          elements.breakevenFields.classList.toggle('hidden', !elements.breakevenProtection.checked);
        }
      }
      
      if (config.trailingStop.feeProtection) {
        const fp = config.trailingStop.feeProtection;
        elements.feeProtection.checked = fp.enabled ?? false;
        const trig = fp.triggerPct != null ? fp.triggerPct : fp.trigger;
        if (elements.feeProtectionTrigger) {
          elements.feeProtectionTrigger.value = extractImportedNumeric(trig) || '';
        }
        if (elements.feeProtectionFields) {
          elements.feeProtectionFields.classList.toggle('hidden', !elements.feeProtection.checked);
        }
      }
      
      toggleSectionContent('trailingStopContent', config.trailingStop.enabled);
    }
    
    // Take Profit
    if (config.takeProfit && elements.enableTakeProfit) {
      elements.enableTakeProfit.checked = config.takeProfit.enabled ?? false;
      if (config.takeProfit.levels && config.takeProfit.levels.length > 0) {
        populateTakeProfitLevels(normalizeTakeProfitLevelsForForm(config.takeProfit.levels));
      }
      toggleSectionContent('takeProfitContent', config.takeProfit.enabled);
    }
    
    // Update displays
    updateLeverageCalculations();
    updateLiquidationDisplay();
    updateMarginDisplay();
    updateTakeProfitTotal();
    if (config.leverage) lastFuturesLeverage = parseFloat(config.leverage) || lastFuturesLeverage;
    if (config.slippage != null && !Number.isNaN(parseFloat(config.slippage))) {
      lastFuturesSlippage = parseFloat(config.slippage);
    }
    applyTradeModeUI(config.marketType || 'USD_FUTURES', { reconnectWs: false });
  }

  /**
   * Set toggle button value
   */
  function setToggleValue(inputId, value) {
    const hiddenInput = document.getElementById(inputId);
    if (!hiddenInput) return;
    
    hiddenInput.value = value;
    
    const toggleSwitch = hiddenInput.parentElement?.querySelector('.toggle-switch');
    if (toggleSwitch) {
      const options = toggleSwitch.querySelectorAll('.toggle-option');
      options.forEach(option => {
        option.classList.toggle('active', option.dataset.value === String(value));
      });
    }
  }

  /**
   * Gather trade configuration from form
   */
  /**
   * Helper function to get the active input value (percentage or price)
   * Returns an object with { type: 'percentage'|'price', value: number }
   */
  function getActiveInputValue(pctInput, priceInput) {
    if (!pctInput) return { type: 'percentage', value: 0 };
    if (!priceInput || !pctInput.classList.contains('hidden')) {
      return { type: 'percentage', value: parseFloat(pctInput.value) || 0 };
    }
    return { type: 'price', value: parseFloat(priceInput.value) || 0 };
  }

  /**
   * Gather trade configuration from UI
   */
  function gatherTradeConfig() {
    // Get entry price for calculations
    const entryPrice = elements.orderType?.value === 'LIMIT' 
      ? parseFloat(elements.limitPrice?.value) || 0 
      : null; // Will be determined at market execution time
    
    // Get initial stop loss (percentage or price)
    const initialStopLossData = getActiveInputValue(
      elements.initialStopLoss, 
      elements.initialStopLossPrice
    );
    
    // Get breakeven trigger (percentage or price)
    const breakevenTriggerData = getActiveInputValue(
      elements.breakevenTrigger,
      elements.breakevenTriggerPrice
    );
    
    // Get fee protection trigger (percentage or price)
    const feeProtectionTriggerData = getActiveInputValue(
      elements.feeProtectionTrigger,
      elements.feeProtectionTriggerPrice
    );
    
    // Gather stop loss levels
    const stopLossLevels = [];
    document.querySelectorAll('.stop-level').forEach(level => {
      const triggerPct = level.querySelector('.trigger-pct');
      const triggerPrice = level.querySelector('.trigger-price');
      const newStopPct = level.querySelector('.new-stop-pct');
      const newStopPrice = level.querySelector('.new-stop-price');
      
      const triggerData = getActiveInputValue(triggerPct, triggerPrice);
      const newStopData = getActiveInputValue(newStopPct, newStopPrice);
      
      if (triggerData.value && newStopData.value) {
        stopLossLevels.push({ 
          trigger: triggerData,
          newStop: newStopData
        });
      }
    });
    
    // Gather trailing stop levels
    const trailingStopLevels = [];
    document.querySelectorAll('.trailing-level').forEach(level => {
      const profitPct = level.querySelector('.profit-pct');
      const profitPrice = level.querySelector('.profit-price');
      const callbackRate = level.querySelector('.callback-rate');
      const callbackPrice = level.querySelector('.callback-price');
      
      const activationData = getActiveInputValue(profitPct, profitPrice);
      const callbackData = getActiveInputValue(callbackRate, callbackPrice);
      
      if (activationData.value && callbackData.value) {
        trailingStopLevels.push({ 
          activation: activationData,
          callback: callbackData
        });
      }
    });
    
    // Gather take profit levels
    const takeProfitLevels = [];
    document.querySelectorAll('.tp-level').forEach(level => {
      const targetPct = level.querySelector('.tp-target');
      const targetPrice = level.querySelector('.tp-target-price');
      const closePct = level.querySelector('.tp-close-pct');
      
      const targetData = getActiveInputValue(targetPct, targetPrice);
      const closeValue = parseFloat(closePct?.value) || 0;
      
      if (targetData.value && closeValue) {
        takeProfitLevels.push({ 
          target: targetData,
          closePct: closeValue
        });
      }
    });
    
    return {
      marginMode: elements.marginMode.value,
      hedgeMode: elements.hedgeMode.value === 'true',
      marketType: elements.marketType.value,
      orderType: elements.orderType?.value || 'MARKET',
      limitPrice: entryPrice,
      timeInForce: elements.limitTimeInForce?.value || 'GTC',
      symbol: elements.symbol.value.trim().toUpperCase(),
      notional: parseFloat(elements.notional.value) || 0,
      leverage: elements.marketType?.value === 'SPOT'
        ? 1
        : (parseInt(elements.leverage.value, 10) || lastFuturesLeverage || 10),
      slippage: elements.marketType?.value === 'SPOT'
        ? (lastFuturesSlippage || 0.1)
        : (parseFloat(elements.slippage.value) || lastFuturesSlippage || 0.1),
      reduceOnly: elements.reduceOnly.checked,
      stopLoss: {
        enabled: elements.enableStopLoss.checked,
        initialStopLossEnabled: elements.enableInitialStopLoss.checked,
        initialStopLoss: initialStopLossData,
        goodTillCancel: elements.goodTillCancel?.checked ?? true,
        reduceOnly: elements.reduceOnlyStop?.checked ?? true,
        closeOnTrigger: elements.closeOnTrigger?.checked ?? false,
        levelsEnabled: elements.enableMarketStopLevels.checked,
        levels: stopLossLevels
      },
      trailingStop: {
        enabled: elements.enableTrailingStop.checked,
        levels: trailingStopLevels,
        breakevenProtection: {
          enabled: elements.breakevenProtection.checked,
          trigger: breakevenTriggerData
        },
        feeProtection: {
          enabled: elements.feeProtection.checked,
          trigger: feeProtectionTriggerData,
          protectedPct: 0.15  // Fixed 0.15% above entry to lock profit
        }
      },
      takeProfit: {
        enabled: elements.enableTakeProfit.checked,
        levels: takeProfitLevels
      }
    };
  }

  /**
   * Execute trade
   * Implements all the trading logic with proper leverage constraints:
   * 1. Initial Stop Loss: % divided by leverage for actual price movement
   * 2. Market Stop Levels: Dynamic stop loss adjustment when profit triggers reached
   * 3. Trailing Stop: Callback rate is price-based (NOT affected by leverage)
   * 4. Breakeven Protection: Move stop to entry when TP is hit
   * 5. Fee Protection: Account for leverage-multiplied fees
   * 6. Take Profit: Multiple levels with % of position to close
   */
  async function executeTrade(action) {
    // Gather and validate config
    const config = gatherTradeConfig();
    
    // Basic validation
    if (!config.symbol) {
      showToast('Please enter a symbol', 'error');
      elements.symbol.focus();
      return;
    }
    
    if (!config.notional || config.notional < 5) {
      showToast('Minimum notional is 5 USDT', 'error');
      elements.notional.focus();
      return;
    }
    
    // Show loading
    showLoading(true);
    
    try {
      // Validate full config with leverage constraints
      const validation = await ValidationModule.validateTradeConfig(config, BinanceAPI);
      
      if (!validation.valid) {
        showLoading(false);
        validation.errors.forEach(err => {
          showToast(`${err.field}: ${err.error}`, 'error');
        });
        return;
      }
      
      // Log warnings to console; only show critical ones as toasts
      validation.warnings.forEach(warning => {
        console.log('Trade warning:', warning);
      });
      
      // Show calculation details if available
      if (validation.calculations) {
        console.log('Trade Calculations:', validation.calculations);
      }
      
      // Multi-account execution for Premium users
      if (state.isPremium && state.activeProfileIds.length > 1) {
        await executeTradeMultiAccount(action, config);
      } else {
        await executeTradeOnAccount(action, config);
      }
      
    } catch (error) {
      showLoading(false);
      
      // Provide user-friendly messages for common Binance API errors
      const code = error.code;
      let userMsg = error.message;
      if (code === -2015) {
        userMsg = 'API key rejected (IP restriction or expired keys). Please re-connect your account in Setup.';
        updateConnectionStatus(false);
      } else if (code === -1021 || code === -1022) {
        userMsg = 'Signature/timestamp error. Retried automatically but still failed. Please try again.';
      }
      
      showToast(`Trade failed: ${userMsg}`, 'error');
    }
  }

  /**
   * Execute trade on multiple accounts simultaneously (Premium)
   */
  async function executeTradeMultiAccount(action, config) {
    const accounts = await StorageModule.getAccounts(state.user?.uid);
    const activeAccounts = accounts.filter(a => 
      state.activeProfileIds.includes(a.id) && a.enabled !== false
    );
    
    if (activeAccounts.length === 0) {
      showLoading(false);
      showToast('No active & enabled accounts selected', 'error');
      return;
    }
    
    showToast(`Executing on ${activeAccounts.length} accounts...`, 'info');
    
    // Force a global time sync before multi-account execution
    BinanceAPI.forceTimeSync();
    
    const results = await Promise.allSettled(activeAccounts.map(async (account) => {
      // Re-load fresh credentials from storage to avoid stale keys
      let freshAccount = account;
      try {
        const creds = await StorageModule.getAccountCredentials(account.id, state.user?.uid);
        if (creds && creds.apiKey && creds.secretKey) {
          freshAccount = { ...account, apiKey: creds.apiKey, secretKey: creds.secretKey, type: creds.type || account.type };
        }
      } catch (e) {
        console.warn(`[BTEP] Could not refresh credentials for ${account.name}:`, e.message);
      }

      // Create a temporary BinanceAPI instance for each account
      const apiInstance = Object.create(BinanceAPI);
      apiInstance.configure({
        apiKey: freshAccount.apiKey,
        secretKey: freshAccount.secretKey,
        isTestnet: freshAccount.type === 'testnet',
        marketType: config.marketType || 'USD_FUTURES'
      });
      
      return {
        accountName: account.name,
        accountId: account.id,
        result: await apiInstance.executeTrade({
          action,
          symbol: config.symbol,
          notional: config.notional,
          leverage: config.leverage,
          marginType: config.marginMode,
          hedgeMode: config.hedgeMode,
          orderType: config.orderType,
          limitPrice: config.limitPrice,
          timeInForce: config.timeInForce,
          stopLoss: config.stopLoss,
          trailingStop: config.trailingStop,
          takeProfit: config.takeProfit,
          slippage: config.slippage
        })
      };
    }));
    
    showLoading(false);
    
    let successCount = 0;
    let failCount = 0;
    
    results.forEach(r => {
      if (r.status === 'fulfilled' && r.value.result.entry) {
        successCount++;
        const entry = r.value.result.entry;
        showToast(`${r.value.accountName}: ${action} @ ${parseFloat(entry.price).toFixed(2)}`, 'success');
      } else {
        failCount++;
        const errorMsg = r.status === 'rejected' ? r.reason.message : 'Trade failed';
        showToast(`${r.status === 'fulfilled' ? r.value.accountName : 'Account'}: ${errorMsg}`, 'error');
      }
    });
    
    showToast(`Multi-account: ${successCount} success, ${failCount} failed`, successCount > 0 ? 'success' : 'error');
  }

  /**
   * Execute trade on the current single account
   */
  async function executeTradeOnAccount(action, config) {
    try {
      // Re-load credentials fresh from storage before every trade to avoid stale keys / config
      const activeAccountId = await StorageModule.getActiveAccount(state.user?.uid);
      if (activeAccountId) {
        const credentials = await StorageModule.getAccountCredentials(activeAccountId, state.user?.uid);
        if (credentials && credentials.apiKey && credentials.secretKey) {
          const isTestnet = credentials.type === 'testnet';
          BinanceAPI.configure({
            apiKey: credentials.apiKey,
            secretKey: credentials.secretKey,
            isTestnet,
            marketType: elements.marketType?.value || state.tradeConfig?.marketType || 'USD_FUTURES'
          });
          // Force a fresh time sync to prevent timestamp / HMAC errors
          BinanceAPI.forceTimeSync();
        }
      }

      // Execute trade
      const startTime = performance.now();
      
      const result = await BinanceAPI.executeTrade({
        action,
        symbol: config.symbol,
        notional: config.notional,
        leverage: config.leverage,
        marginType: config.marginMode,
        hedgeMode: config.hedgeMode,
        orderType: config.orderType,
        limitPrice: config.limitPrice,
        timeInForce: config.timeInForce,
        stopLoss: config.stopLoss,
        trailingStop: config.trailingStop,
        takeProfit: config.takeProfit,
        slippage: config.slippage
      });
      
      const executionTime = performance.now() - startTime;
      
      showLoading(false);
      
      if (result.entry) {
        const entryPrice = parseFloat(result.entry.price);
        
        // Single toast for trade result
        if (config.orderType === 'LIMIT') {
          showToast(
            `LIMIT ${result.entry.symbol} @ ${entryPrice.toFixed(2)}`,
            'success'
          );

          if (result.pendingProtectiveOrders) {
            showToast('Limit order is not filled yet. Stop Loss / Take Profit / Trailing were not placed yet.', 'warning');
          }
        } else {
          showToast(
            `${action} ${result.entry.symbol} @ ${entryPrice.toFixed(2)} (${executionTime.toFixed(0)}ms) — ${isTestnet ? 'TESTNET' : 'LIVE'} #${result.entry.orderId ?? 'n/a'} (${result.entry.status ?? 'n/a'})`,
            'success'
          );
        }

        if (result.spotAtomicOrder) {
          showToast('Spot order placed atomically — SL/TP will activate when LIMIT fills.', 'success');
        }

        if (result.spotProtectiveOrdersSkipped) {
          showToast('Spot entry placed. Stop Loss, Trailing Stop, and Take Profit algo orders are futures-only and were skipped.', 'info');
        }
        
        // Log calculation details for debugging
        if (result.calculations) {
          console.log('Entry Price:', entryPrice);
          console.log('Stop Loss Calculation:', result.calculations.initialStopLoss);
          console.log('Market Stop Levels:', result.marketStopLevels);
          console.log('Trailing Stop:', result.calculations.trailingStop);
          console.log('Breakeven Protection:', result.breakevenProtection);
          console.log('Fee Protection:', result.feeProtection);
          console.log('Take Profit:', result.calculations.takeProfit);
          console.log('Take Profit Orders:', result.takeProfitOrders);
        }
        
        // Skip monitoring when protections were deferred or the trade is Spot-only.
        if (config.marketType === 'SPOT' ||
            (config.orderType === 'LIMIT' && result.pendingProtectiveOrders) ||
            result.spotProtectiveOrdersSkipped ||
            result.spotAtomicOrder ||
            result.spotOCOProtective) {
          console.log('⏸️ Position monitoring skipped (Spot uses exchange lists / limit pending / atomic OCO)');
          return;
        }
        
        // Start position monitoring if market stop levels, breakeven, fee protection, or take profit is enabled
        if ((config.stopLoss?.levels?.length > 0) || 
            config.trailingStop?.breakevenProtection?.enabled ||
            config.trailingStop?.feeProtection?.enabled ||
            config.takeProfit?.enabled) {
          
          // Get stop loss order ID from result
          const stopLossOrderId = result.stopLossOrders?.[0]?.algoId || result.stopLossOrders?.[0]?.orderId;
          const stopLossPrice = result.calculations?.initialStopLoss?.stopPrice;
          
          // Calculate effective fee
          const effectiveFee = ValidationModule.calculateEffectiveFee(config.leverage);
          
          PositionMonitor.startMonitoring({
            symbol: config.symbol,
            entryPrice: entryPrice,
            quantity: parseFloat(result.entry.executedQty),
            side: action,
            leverage: config.leverage,
            hedgeMode: config.hedgeMode,
            positionSide: action === 'LONG' ? 'LONG' : 'SHORT',
            currentStopOrderId: stopLossOrderId,
            currentStopPrice: stopLossPrice,
            stopLoss: config.stopLoss,
            trailingStop: config.trailingStop,
            breakevenProtection: config.trailingStop?.breakevenProtection,
            feeProtection: {
              ...config.trailingStop?.feeProtection,
              effectiveFee: effectiveFee
            },
            takeProfit: config.takeProfit,
            takeProfitOrders: result.takeProfitOrders || [],
            effectiveFee: effectiveFee
          });
          
          // Set position monitor callbacks
          PositionMonitor.setCallbacks({
            onStopLevelActivated: (data) => {
              showToast(`Stop level ${data.level} activated! New stop at ${data.newStopPrice.toFixed(2)}`, 'info');
            },
            onBreakevenActivated: (data) => {
              showToast(`Breakeven protection activated! Stop moved to ${data.entryPrice.toFixed(2)}`, 'success');
            },
            onFeeProtectionActivated: (data) => {
              showToast(`Fee protection activated! Locked in ${data.protectedProfit.toFixed(2)}% profit`, 'success');
            }
          });
        }
      }
      
      if (result.errors.length > 0) {
        result.errors.forEach(err => {
          showToast(`${err.type}: ${err.error}`, 'warning');
        });
      }
      
    } catch (error) {
      showLoading(false);
      showToast(`Trade failed: ${error.message}`, 'error');
    }
  }

  /**
   * Close all positions, orders, and trailing stops
   */
  /**
   * Spot: market-sell entire free base-asset balance for the current symbol (→ USDT).
   */
  async function spotSellAllToUsdt() {
    const sym = (elements.symbol?.value || '').trim().toUpperCase();
    if (!sym) {
      showToast('Enter a symbol', 'error');
      return;
    }
    if (elements.marketType?.value !== 'SPOT') {
      showToast('Switch to Spot to use Sell coin → USDT', 'warning');
      return;
    }
    showLoading(true);
    try {
      const activeAccountId = await StorageModule.getActiveAccount(state.user?.uid);
      if (!activeAccountId) throw new Error('No active account selected');
      const credentials = await StorageModule.getAccountCredentials(activeAccountId, state.user?.uid);
      if (!credentials?.apiKey || !credentials?.secretKey) {
        throw new Error('No API credentials for active account');
      }
      BinanceAPI.configure({
        apiKey: credentials.apiKey,
        secretKey: credentials.secretKey,
        isTestnet: credentials.type === 'testnet',
        marketType: 'SPOT'
      });
      BinanceAPI.forceTimeSync();
      await BinanceAPI.marketSellSpotBaseBalance(sym);
      showLoading(false);
      showToast(`Sold ${sym} balance → USDT`, 'success');
    } catch (e) {
      showLoading(false);
      showToast(e.message || String(e), 'error');
    }
  }

  async function closeAllPositions() {
    showLoading(true);
    
    try {
      const results = await BinanceAPI.closeAllPositions();
      
      showLoading(false);
      
      const { summary } = results;
      
      // Single consolidated message
      if (summary.positionsClosed > 0 || summary.ordersCanceled > 0) {
        const parts = [];
        if (summary.positionsClosed > 0) parts.push(`${summary.positionsClosed} position(s)`);
        if (summary.ordersCanceled > 0) parts.push(`${summary.ordersCanceled} order(s)`);
        showToast(`Closed ${parts.join(', ')}`, 'success');
        if (summary.errors > 0) {
          showToast(`${summary.errors} failed`, 'warning');
        }
      } else {
        showToast('Nothing to close', 'info');
      }
      
    } catch (error) {
      showLoading(false);
      showToast(`Failed to close all: ${error.message}`, 'error');
    }
  }

  /**
   * Close limit orders for a specific position side (LONG or SHORT)
   * @param {string} positionSide - 'LONG' or 'SHORT'
   */
  async function closeLimitOrders(positionSide) {
    showLoading(true);
    
    try {
      const results = await BinanceAPI.cancelLimitOrdersByPositionSide(positionSide);
      
      showLoading(false);
      
      const { summary } = results;
      const totalCanceled = summary.regularCanceled + summary.algoCanceled;
      
      // Show summary of what was closed
      if (totalCanceled > 0) {
        let message = `Canceled ${totalCanceled} ${positionSide} order(s)`;
        if (summary.regularCanceled > 0 && summary.algoCanceled > 0) {
          message += ` (${summary.regularCanceled} limit, ${summary.algoCanceled} algo)`;
        }
        showToast(message, 'success');
      } else {
        showToast(`No ${positionSide} limit orders to cancel`, 'info');
      }
      
      if (summary.errors > 0) {
        showToast(`${summary.errors} operation(s) failed`, 'warning');
      }
      
    } catch (error) {
      showLoading(false);
      showToast(`Failed to cancel ${positionSide} limit orders: ${error.message}`, 'error');
    }
  }

  /**
   * Switch account type (testnet/live)
   */
  async function switchAccountType(type) {
    if (type === 'live') {
      const hasAccess = await StorageModule.hasPremiumAccess();
      
      if (!hasAccess) {
        showToast('Live trading requires a Pro subscription', 'warning');
        switchTab('settings');
        return;
      }
      
      // Show disclaimer and wait for Accept Risk button
      elements.liveDisclaimer.classList.remove('hidden');
      
      // Check if already accepted
      const settings = await StorageModule.getSettings();
      if (!settings.disclaimerAccepted) {
        showToast('Please read and accept the risk disclaimer', 'warning');
        return;
      }
    } else {
      elements.liveDisclaimer.classList.add('hidden');
    }
    
    elements.testnetToggle.classList.toggle('active', type === 'testnet');
    elements.liveToggle.classList.toggle('active', type === 'live');
    
    state.accountType = type;
    
    // Update account indicator
    const badge = elements.accountIndicator.querySelector('.account-badge');
    badge.className = `account-badge ${type === 'live' ? 'live' : 'testnet'}`;
    badge.textContent = type === 'live' ? 'LIVE' : 'TESTNET';
    
    // Reconfigure API
    BinanceAPI.configure({ isTestnet: type === 'testnet' });
    
    // Reconnect WebSocket if connected
    if (state.isConnected) {
      WebSocketModule.disconnect();
      connectWebSocket();
    }
  }

  /**
   * Handle Accept Risk button click
   */
  async function handleAcceptRisk() {
    if (!elements.acceptDisclaimer.checked) {
      showToast('Please check the acknowledgment box first', 'warning');
      return;
    }
    
    // Save disclaimer acceptance
    const settings = await StorageModule.getSettings() || {};
    settings.disclaimerAccepted = true;
    settings.disclaimerAcceptedAt = Date.now();
    await StorageModule.saveSettings(settings);
    
    showToast('Risk disclaimer accepted. Live trading enabled.', 'success');
    
    // Now enable live trading
    elements.testnetToggle.classList.remove('active');
    elements.liveToggle.classList.add('active');
    state.accountType = 'live';
    
    // Update account indicator
    const badge = elements.accountIndicator.querySelector('.account-badge');
    badge.className = 'account-badge live';
    badge.textContent = 'LIVE';
    
    // Reconfigure API for live
    BinanceAPI.configure({ isTestnet: false });
    
    // Reconnect WebSocket if connected
    if (state.isConnected) {
      WebSocketModule.disconnect();
      connectWebSocket();
    }
  }

  /**
   * Save API keys
   */
  async function saveApiKeys() {
    const apiKey = elements.apiKey.value.trim();
    const secretKey = elements.secretKey.value.trim();
    
    if (!apiKey || !secretKey) {
      showToast('Please enter both API Key and Secret Key', 'error');
      return;
    }
    
    // Validate key format
    if (apiKey.length < 20 || secretKey.length < 20) {
      showToast('Invalid API key format', 'error');
      return;
    }
    
    showLoading(true);
    
    try {
      // Test connection first
      BinanceAPI.configure({
        apiKey,
        secretKey,
        isTestnet: state.accountType === 'testnet',
        marketType: elements.marketType?.value || 'USD_FUTURES'
      });
      
      const testResult = await BinanceAPI.testConnection();
      
      if (!testResult.success) {
        throw new Error(testResult.error);
      }
      
      // Save account (per-user, keyed by UID)
      const accountId = await StorageModule.saveAccount({
        apiKey,
        secretKey,
        type: state.accountType,
        name: `${state.accountType === 'testnet' ? 'Testnet' : 'Live'} Account`
      }, state.user?.uid);
      
      await StorageModule.setActiveAccount(accountId, state.user?.uid);
      
      showLoading(false);
      showToast('API keys saved and connected!', 'success');
      
      // Clear inputs
      elements.apiKey.value = '';
      elements.secretKey.value = '';
      
      // Update UI
      updateConnectionStatus(true);
      await loadSavedAccounts();
      
      // Connect WebSocket
      connectWebSocket();
      
    } catch (error) {
      showLoading(false);
      showToast(`Connection failed: ${error.message}`, 'error');
    }
  }

  /**
   * Test API connection
   */
  async function testApiConnection() {
    const apiKey = elements.apiKey.value.trim();
    const secretKey = elements.secretKey.value.trim();
    
    if (!apiKey || !secretKey) {
      showToast('Please enter both API Key and Secret Key', 'error');
      return;
    }
    
    showLoading(true);
    
    try {
      BinanceAPI.configure({
        apiKey,
        secretKey,
        isTestnet: state.accountType === 'testnet',
        marketType: elements.marketType?.value || 'USD_FUTURES'
      });
      
      const result = await BinanceAPI.testConnection();
      
      showLoading(false);
      
      if (result.success) {
        showToast(`Connected! Balance: ${parseFloat(result.balance).toFixed(2)} USDT`, 'success');
      } else {
        showToast(`Connection failed: ${result.error}`, 'error');
      }
      
    } catch (error) {
      showLoading(false);
      showToast(`Connection failed: ${error.message}`, 'error');
    }
  }

  /**
   * Load account from storage
   */
  async function loadAccount(accountId) {
    try {
      const credentials = await StorageModule.getAccountCredentials(accountId, state.user?.uid);
      
      // Only mark as connected if the profile actually has API keys
      if (!credentials || !credentials.apiKey || !credentials.secretKey) {
        console.warn('[BTEP] Profile has no API keys — not connected');
        state.isConnected = false;
        updateConnectionStatus(false);
        return;
      }
      
      BinanceAPI.configure({
        apiKey: credentials.apiKey,
        secretKey: credentials.secretKey,
        isTestnet: credentials.type === 'testnet',
        marketType: elements.marketType?.value || state.tradeConfig?.marketType || 'USD_FUTURES'
      });
      
      // Force fresh time sync whenever we load/switch accounts
      BinanceAPI.forceTimeSync();
      
      // Verify the connection actually works before showing "Connected"
      try {
        await BinanceAPI.testConnection();
        state.accountType = credentials.type;
        state.isConnected = true;
        updateConnectionStatus(true);
      } catch (connErr) {
        console.warn('[BTEP] API connection test failed:', connErr.message);
        state.isConnected = false;
        updateConnectionStatus(false);
      }
      
      // Update account type UI
      elements.testnetToggle.classList.toggle('active', credentials.type === 'testnet');
      elements.liveToggle.classList.toggle('active', credentials.type === 'live');
      
      const badge = elements.accountIndicator.querySelector('.account-badge');
      badge.className = `account-badge ${credentials.type === 'live' ? 'live' : 'testnet'}`;
      badge.textContent = credentials.type === 'live' ? 'LIVE' : 'TESTNET';
      
    } catch (error) {
      console.error('Failed to load account:', error);
    }
  }

  /**
   * Load saved accounts list
   */
  async function loadSavedAccounts() {
    if (!elements.accountsList) {
      console.warn('[BTEP] accountsList element not found, skipping loadSavedAccounts');
      return;
    }
    const accounts = await StorageModule.getAccounts(state.user?.uid);
    const activeAccount = await StorageModule.getActiveAccount(state.user?.uid);
    
    elements.accountsList.innerHTML = '';
    
    if (accounts.length === 0) {
      elements.accountsList.innerHTML = '<div class="text-muted">No saved accounts</div>';
      return;
    }
    
    accounts.forEach(account => {
      const isActive = account.id === activeAccount;
      const html = `
        <div class="account-item ${isActive ? 'active' : ''}" data-id="${account.id}">
          <div class="account-info">
            <span class="account-type-badge ${account.type}">${account.type}</span>
            <span>${account.name}</span>
          </div>
          <div class="account-actions">
            ${!isActive ? `<button class="use-btn" data-action="use" data-id="${account.id}">Use</button>` : ''}
            <button class="delete-btn" data-action="delete" data-id="${account.id}">Delete</button>
          </div>
        </div>
      `;
      elements.accountsList.insertAdjacentHTML('beforeend', html);
    });
    
    // Add event listeners
    elements.accountsList.querySelectorAll('[data-action="use"]').forEach(btn => {
      btn.addEventListener('click', async () => {
        await StorageModule.setActiveAccount(btn.dataset.id, state.user?.uid);
        await loadAccount(btn.dataset.id);
        await loadSavedAccounts();
        showToast('Account switched', 'success');
      });
    });
    
    elements.accountsList.querySelectorAll('[data-action="delete"]').forEach(btn => {
      btn.addEventListener('click', async () => {
        if (confirm('Delete this account?')) {
          await StorageModule.deleteAccount(btn.dataset.id, state.user?.uid);
          await loadSavedAccounts();
          showToast('Account deleted', 'success');
        }
      });
    });
  }

  /**
   * Connect WebSocket
   */
  async function connectWebSocket() {
    try {
      const activeAccountId = await StorageModule.getActiveAccount(state.user?.uid);
      if (!activeAccountId) return;
      
      const credentials = await StorageModule.getAccountCredentials(activeAccountId, state.user?.uid);
      
      WebSocketModule.configure({
        isTestnet: credentials.type === 'testnet',
        marketType: elements.marketType?.value || 'USD_FUTURES',
        apiKey: credentials.apiKey,
        secretKey: credentials.secretKey
      });
      
      WebSocketModule.setCallbacks({
        onConnect: () => {
          updateConnectionStatus(true);
        },
        onDisconnect: () => {
          updateConnectionStatus(false);
        },
        onOrderUpdate: (update) => {
          console.log('Order update:', update);
          // Only show toast for final fill, not intermediate statuses
          if (update.status === 'FILLED') {
            showToast(`${update.symbol} ${update.side} filled @ ${update.avgPrice}`, 'success');
          }
        },
        onAccountUpdate: (update) => {
          console.log('Account update:', update);
        },
        onError: (error) => {
          console.error('WebSocket error:', error);
          showToast('Connection error', 'error');
        }
      });
      
      await WebSocketModule.connectUserDataStream();
      
    } catch (error) {
      console.error('WebSocket connection failed:', error);
    }
  }

  /**
   * Update connection status UI
   */
  function updateConnectionStatus(connected) {
    state.isConnected = connected;
    const statusEl = elements.connectionStatus;
    const dot = statusEl.querySelector('.status-dot');
    const text = statusEl.querySelector('.status-text');
    
    dot.classList.toggle('online', connected);
    dot.classList.toggle('offline', !connected);
    text.textContent = connected ? 'Connected' : 'Disconnected';
  }

  /**
   * Update subscription UI
   */
  function updateSubscriptionUI() {
    const subscription = state.subscription;
    const statusEl = elements.subscriptionStatus;
    
    const badge = statusEl.querySelector('.plan-badge');
    const text = statusEl.querySelector('p');
    
    switch (subscription.plan) {
      case 'pro':
        badge.className = 'plan-badge pro';
        badge.textContent = 'Pro Plan';
        text.textContent = 'You have access to live trading.';
        break;
      case 'premium':
        badge.className = 'plan-badge premium';
        badge.textContent = 'Premium Plan';
        text.textContent = 'You have full access including multi-account trading.';
        break;
      default:
        badge.className = 'plan-badge free';
        badge.textContent = 'Free Plan';
        text.textContent = 'You are on the free plan. Upgrade to access live trading.';
    }
  }

  /**
   * Subscribe to a plan
   */
  async function subscribe(planId) {
    try {
      const result = await PaymentModule.subscribe(planId);
      
      if (result.success) {
        showToast(result.message, 'success');
        
        // If demo mode subscription was activated, refresh the UI
        if (result.demo) {
          state.subscription = await StorageModule.getSubscription();
          updateSubscriptionUI();
        }
      } else {
        showToast(`Subscription failed: ${result.error}`, 'error');
      }
    } catch (error) {
      showToast(`Subscription failed: ${error.message}`, 'error');
    }
  }

  /**
   * Switch instruction tab
   */
  function switchInstructionTab(tab) {
    elements.instructionTabs.forEach(t => {
      t.classList.toggle('active', t.dataset.instruction === tab);
    });
    
    document.querySelectorAll('.instruction-content').forEach(content => {
      content.classList.remove('active');
    });
    
    const contentId = {
      'paper': 'paperInstructions',
      'live': 'liveInstructions',
      'params': 'paramsInstructions'
    }[tab];
    
    document.getElementById(contentId).classList.add('active');
  }

  /**
   * Toggle input visibility
   */
  function toggleInputVisibility(inputId) {
    const input = document.getElementById(inputId);
    input.type = input.type === 'password' ? 'text' : 'password';
  }

  /**
   * Show loading overlay
   */
  function showLoading(show) {
    elements.loadingOverlay.classList.toggle('hidden', !show);
  }

  /**
   * Show toast notification (max 3 visible, auto-removes oldest)
   */
  const MAX_TOASTS = 4;
  /** ms; 0 = stay until dismissed (errors / warnings) */
  const TOAST_DURATION_MS = {
    success: 5000,
    info: 6000,
    warning: 0,
    error: 0
  };

  function showToast(message, type = 'info') {
    const container = elements.toastContainer;
    if (!container) return;

    while (container.children.length >= MAX_TOASTS) {
      container.firstChild.remove();
    }

    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    const msg = document.createElement('span');
    msg.className = 'toast-msg';
    msg.textContent = message;
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'toast-close';
    closeBtn.setAttribute('aria-label', 'Dismiss');
    closeBtn.textContent = '×';
    toast.appendChild(msg);
    toast.appendChild(closeBtn);
    container.appendChild(toast);

    const removeToast = () => {
      toast.style.animation = 'fadeOut 0.25s ease';
      setTimeout(() => toast.remove(), 250);
    };
    closeBtn.addEventListener('click', removeToast);

    const dur = TOAST_DURATION_MS[type] ?? TOAST_DURATION_MS.info;
    if (dur > 0) {
      setTimeout(removeToast, dur);
    }
  }

  /**
   * Debounce function
   */
  function debounce(func, wait) {
    let timeout;
    return function executedFunction(...args) {
      const later = () => {
        clearTimeout(timeout);
        func(...args);
      };
      clearTimeout(timeout);
      timeout = setTimeout(later, wait);
    };
  }

  // Initialize on DOM ready
  document.addEventListener('DOMContentLoaded', initialize);
})();

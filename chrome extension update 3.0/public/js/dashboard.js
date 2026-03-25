/**
 * Dashboard page logic
 * Handles overview, profiles, subscription, Binance markets, settings
 */

let currentUser   = null;
let userData      = null;
let profilesData  = [];
let subData       = null;
let tickerInterval = null;

const BINANCE_TICKERS = ['BTCUSDT','ETHUSDT','BNBUSDT','SOLUSDT','XRPUSDT','ADAUSDT','DOGEUSDT','AVAXUSDT'];

// ── LOCAL KEY STORAGE (browser localStorage, never sent to server) ────────────

/**
 * Derive a 256-bit AES-GCM key from the user's UID using PBKDF2.
 * This ensures keys are bound to the logged-in user.
 */
async function deriveKey(uid) {
  if (!uid) throw new Error('UID is required for key derivation');
  try {
    const enc = new TextEncoder();
    const baseKey = await crypto.subtle.importKey(
      'raw', enc.encode(uid), 'PBKDF2', false, ['deriveKey']
    );
    return crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt: enc.encode('btep-web-v1'), iterations: 100000, hash: 'SHA-256' },
      baseKey,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
  } catch (err) {
    console.error('Key derivation failed:', err);
    throw new Error('Failed to derive encryption key: ' + err.message);
  }
}

async function encryptValue(uid, plaintext) {
  if (!plaintext) return '';
  try {
    const key = await deriveKey(uid);
    const iv  = crypto.getRandomValues(new Uint8Array(12));
    const enc = new TextEncoder();
    const buf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(plaintext));
    const combined = new Uint8Array(iv.byteLength + buf.byteLength);
    combined.set(iv, 0);
    combined.set(new Uint8Array(buf), iv.byteLength);
    return btoa(String.fromCharCode(...combined));
  } catch (err) {
    console.error('Encryption failed:', err);
    throw err;
  }
}

async function decryptValue(uid, ciphertext) {
  if (!ciphertext) return '';
  try {
    const key  = await deriveKey(uid);
    const data = Uint8Array.from(atob(ciphertext), c => c.charCodeAt(0));
    const iv   = data.slice(0, 12);
    const buf  = data.slice(12);
    const dec  = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, buf);
    return new TextDecoder().decode(dec);
  } catch { return ''; }
}

function profileStorageKey(uid, profileId) {
  return `btep_web_keys_${uid}_${profileId}`;
}

async function saveProfileKeys(uid, profileId, apiKey, secretKey) {
  const encApi    = await encryptValue(uid, apiKey);
  const encSecret = await encryptValue(uid, secretKey);
  localStorage.setItem(profileStorageKey(uid, profileId), JSON.stringify({ encApi, encSecret }));
}

async function loadProfileKeys(uid, profileId) {
  const raw = localStorage.getItem(profileStorageKey(uid, profileId));
  if (!raw) return { apiKey: '', secretKey: '' };
  try {
    const { encApi, encSecret } = JSON.parse(raw);
    const [apiKey, secretKey] = await Promise.all([
      decryptValue(uid, encApi),
      decryptValue(uid, encSecret)
    ]);
    return { apiKey, secretKey };
  } catch (err) {
    console.error('Failed to load profile keys:', err);
    return { apiKey: '', secretKey: '' };
  }
}

function removeProfileKeys(uid, profileId) {
  localStorage.removeItem(profileStorageKey(uid, profileId));
}

function hasProfileKeys(uid, profileId) {
  return !!localStorage.getItem(profileStorageKey(uid, profileId));
}

function toggleFieldVisibility(fieldId, btn) {
  const el = document.getElementById(fieldId);
  if (!el) return;
  if (el.type === 'password') { el.type = 'text'; btn.textContent = '🙈'; }
  else { el.type = 'password'; btn.textContent = '👁'; }
}

// ── INIT ──────────────────────────────────────────────────────────────────────

(async () => {
  try {
    await initFirebase();
    currentUser = await requireAuth('/login.html');
    await loadDashboard();
  } catch (err) {
    console.error('Dashboard init error:', err);
    showToast(err.message || 'Failed to load dashboard', 'error');
    document.getElementById('pageLoader').classList.add('hidden');
  }
})();

async function loadDashboard() {
  // Populate sidebar + topbar immediately
  updateUserUI(currentUser);

  // Load data in parallel
  const [subResult, profileResult] = await Promise.allSettled([
    loadSubscription(),
    loadProfiles()
  ]);

  renderOverview();
  document.getElementById('pageLoader').classList.add('hidden');

  // Nav
  initNav();

  // Admin link
  const tokenResult = await currentUser.getIdTokenResult();
  if (tokenResult.claims.admin) {
    addAdminNavLink();
  }
}

// ── UI HELPERS ────────────────────────────────────────────────────────────────

function updateUserUI(user) {
  const initials = avatarInitials(user.displayName, user.email);
  const name = user.displayName || user.email.split('@')[0];

  document.getElementById('sidebarAvatar').textContent = initials;
  document.getElementById('topbarAvatar').textContent  = initials;
  document.getElementById('sidebarName').textContent   = name;
  document.getElementById('greetName').textContent     = name;

  // Settings prefill
  document.getElementById('settingName').value  = user.displayName || '';
  document.getElementById('settingEmail').value = user.email || '';
}

function addAdminNavLink() {
  const nav = document.querySelector('.sidebar-nav');
  const label = document.createElement('div');
  label.className = 'nav-section-label';
  label.textContent = 'Admin';
  const item = document.createElement('a');
  item.href = '/admin.html';
  item.className = 'nav-item';
  item.innerHTML = `<svg class="nav-icon" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg> Admin Panel <span class="nav-badge" style="background:var(--danger)">Admin</span>`;
  nav.appendChild(label);
  nav.appendChild(item);
}

// ── NAV ───────────────────────────────────────────────────────────────────────

function initNav() {
  document.querySelectorAll('.nav-item[data-section]').forEach(item => {
    item.addEventListener('click', () => navigate(item.dataset.section));
  });
}

function navigate(sectionId) {
  document.querySelectorAll('.section').forEach(s => s.classList.remove('active'));
  document.querySelectorAll('.nav-item').forEach(i => i.classList.remove('active'));

  const section = document.getElementById(`section-${sectionId}`);
  if (section) section.classList.add('active');

  const navItem = document.querySelector(`.nav-item[data-section="${sectionId}"]`);
  if (navItem) navItem.classList.add('active');

  const titles = {
    overview: 'Overview', profiles: 'API Profiles', subscription: 'Subscription',
    binance: 'Binance Markets', settings: 'Settings'
  };
  document.getElementById('topbarTitle').textContent = titles[sectionId] || sectionId;

  // Lazy loads
  if (sectionId === 'binance') startBinanceTickers();
  else stopBinanceTickers();
}

// ── DATA LOADING ───────────────────────────────────────────────────────────────

async function loadSubscription() {
  try {
    const data = await apiCall('POST', '/verify-subscription', { userId: currentUser.uid, includeDetails: true });
    subData = data;

    const planText   = data.plan ? data.plan.charAt(0).toUpperCase() + data.plan.slice(1) : 'Free';
    const status     = data.status || 'none';

    document.getElementById('sidebarPlan').textContent    = `${planText} Plan`;
    document.getElementById('topbarPlan').innerHTML       = planBadge(data.plan, status);
    document.getElementById('statPlan').textContent       = planText;
    document.getElementById('statStatus').innerHTML       = statusBadge(status);
    document.getElementById('statLive').textContent       = data.maxLiveAccounts ?? 0;
    document.getElementById('statLiveLimit').textContent  = data.maxLiveAccounts ? `up to ${data.maxLiveAccounts}` : 'Upgrade to access';

    renderCurrentPlan(data);
    renderOverviewSub(data);
    return data;
  } catch (err) {
    console.warn('Subscription load error:', err);
  }
}

function renderCurrentPlan(data) {
  const el = document.getElementById('currentPlanInfo');
  const plan   = data?.plan || 'free';
  const status = data?.status || 'none';
  const isActive = ['active', 'trialing'].includes(status);
  const periodEnd = data?.currentPeriodEnd ? new Date(data.currentPeriodEnd).toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'}) : null;
  const startDate = data?.created ? new Date(data.created).toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'}) : null;
  const billingAmount = data?.billingAmount ? `$${data.billingAmount}` : null;
  const billingInterval = data?.billingInterval || 'month';
  const pm = data?.paymentMethod;
  const cardBrand = pm?.brand ? pm.brand.charAt(0).toUpperCase() + pm.brand.slice(1) : null;
  const cardLast4 = pm?.last4;
  const cardExp = pm?.expMonth && pm?.expYear ? `${String(pm.expMonth).padStart(2,'0')}/${pm.expYear}` : null;

  let detailsHtml = '';
  if (isActive && plan !== 'free') {
    detailsHtml = `
      <div class="subscription-details mt-4" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:16px;padding:16px;background:var(--bg-card);border-radius:8px;border:1px solid var(--border-color)">
        <div>
          <div class="text-sm text-muted mb-1">Billing Amount</div>
          <div style="font-size:1.1rem;font-weight:600;color:var(--primary)">${billingAmount}/${billingInterval}</div>
        </div>
        <div>
          <div class="text-sm text-muted mb-1">Payment Method</div>
          <div style="display:flex;align-items:center;gap:8px">
            ${cardBrand ? `<span style="font-weight:600">${cardBrand}</span>` : ''}
            ${cardLast4 ? `<span style="color:var(--text-secondary)">•••• ${cardLast4}</span>` : '<span class="text-muted">Not set</span>'}
            ${cardExp ? `<span class="text-muted" style="font-size:.8rem">(exp ${cardExp})</span>` : ''}
          </div>
        </div>
        <div>
          <div class="text-sm text-muted mb-1">Member Since</div>
          <div style="font-weight:600;color:var(--text-secondary)">${startDate || 'N/A'}</div>
        </div>
        <div>
          <div class="text-sm text-muted mb-1">Next Billing</div>
          <div style="font-weight:600;color:var(--text-secondary)">${periodEnd || 'N/A'}</div>
        </div>
      </div>
    `;
  }

  // Invoices section
  let invoicesHtml = '';
  if (data?.invoices && data.invoices.length > 0) {
    const invoiceRows = data.invoices.map(inv => {
      const invDate = new Date(inv.date).toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'});
      const invStatus = inv.status === 'paid' 
        ? '<span style="color:var(--success);font-size:.75rem;font-weight:600">PAID</span>' 
        : `<span style="color:var(--warning);font-size:.75rem;font-weight:600">${inv.status.toUpperCase()}</span>`;
      return `
        <tr style="border-bottom:1px solid var(--border-color)">
          <td style="padding:10px 0;color:var(--text-secondary)">${inv.number || inv.id.slice(-8)}</td>
          <td style="padding:10px 0;color:var(--text-muted)">${invDate}</td>
          <td style="padding:10px 0;font-weight:600">$${inv.amount.toFixed(2)}</td>
          <td style="padding:10px 0">${invStatus}</td>
          <td style="padding:10px 0;text-align:right">
            ${inv.pdfUrl ? `<a href="${inv.pdfUrl}" target="_blank" class="text-primary" style="font-size:.8rem;text-decoration:none">Download</a>` : ''}
            ${inv.hostedUrl ? `<a href="${inv.hostedUrl}" target="_blank" class="text-primary" style="font-size:.8rem;text-decoration:none;margin-left:8px">View</a>` : ''}
          </td>
        </tr>
      `;
    }).join('');
    
    invoicesHtml = `
      <div class="mt-4">
        <div style="font-weight:600;margin-bottom:12px;color:var(--text-primary)">Payment History</div>
        <div style="overflow-x:auto">
          <table style="width:100%;font-size:.85rem;border-collapse:collapse">
            <thead>
              <tr style="border-bottom:2px solid var(--border-color);text-align:left">
                <th style="padding:8px 0;color:var(--text-muted);font-weight:500">Invoice</th>
                <th style="padding:8px 0;color:var(--text-muted);font-weight:500">Date</th>
                <th style="padding:8px 0;color:var(--text-muted);font-weight:500">Amount</th>
                <th style="padding:8px 0;color:var(--text-muted);font-weight:500">Status</th>
                <th style="padding:8px 0;color:var(--text-muted);font-weight:500;text-align:right">Actions</th>
              </tr>
            </thead>
            <tbody>${invoiceRows}</tbody>
          </table>
        </div>
      </div>
    `;
  }

  el.innerHTML = `
    <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:12px">
      <div>
        <div style="display:flex;align-items:center;gap:10px;margin-bottom:6px">
          <span style="font-size:1.1rem;font-weight:700">${plan.charAt(0).toUpperCase()+plan.slice(1)} Plan</span>
          ${statusBadge(status)}
        </div>
        ${periodEnd ? `<div class="text-sm text-muted">Current period ends <strong style="color:var(--text-secondary)">${periodEnd}</strong></div>` : '<div class="text-sm text-muted">No active subscription</div>'}
        ${data?.cancelAtPeriodEnd ? `<div class="alert alert-warning mt-2" style="font-size:.8rem">⚠ Subscription cancels at period end</div>` : ''}
      </div>
      <div class="flex gap-2">
        ${isActive && plan !== 'premium' ? `<button class="btn btn-primary btn-sm" onclick="navigate('subscription')">Upgrade</button>` : ''}
        ${isActive ? `<button class="btn btn-secondary btn-sm" onclick="openBillingPortal()">Manage Billing</button>` : `<button class="btn btn-primary btn-sm" onclick="navigate('subscription')">Get Started</button>`}
      </div>
    </div>
    ${detailsHtml}
    ${invoicesHtml}
  `;
}

function renderOverviewSub(data) {
  const plan   = data?.plan || 'free';
  const status = data?.status || 'none';
  const isActive = ['active', 'trialing'].includes(status);
  document.getElementById('overviewSub').innerHTML = `
    <div style="display:flex;flex-direction:column;gap:10px;font-size:.85rem">
      <div class="flex justify-between"><span class="text-muted">Plan</span><span class="fw-600">${plan.charAt(0).toUpperCase()+plan.slice(1)}</span></div>
      <div class="flex justify-between"><span class="text-muted">Status</span>${statusBadge(status)}</div>
      <div class="flex justify-between"><span class="text-muted">Live Accounts</span><span class="fw-600">${data?.maxLiveAccounts ?? 0}</span></div>
      <div class="flex justify-between"><span class="text-muted">Multi-account</span><span class="fw-600">${plan === 'premium' ? '✓ Enabled' : '✕ Not available'}</span></div>
    </div>
    ${!isActive ? `<button class="btn btn-primary btn-sm btn-full mt-3" onclick="navigate('subscription')">Upgrade Now →</button>` : ''}`;
}

async function loadProfiles() {
  try {
    // Fetch profiles with decrypted keys from server
    const data = await apiCall('GET', '/profiles?includeKeys=true');
    profilesData = data.profiles || [];

    const count = profilesData.length;
    document.getElementById('profileCountBadge').textContent = count;
    document.getElementById('statProfiles').textContent = count;
    document.getElementById('profileCountText').textContent = count;

    const pct = Math.round((count / 5) * 100);
    document.getElementById('profileProgressBar').style.width = pct + '%';

    renderProfiles();
    renderOverviewProfiles();
    return profilesData;
  } catch (err) {
    console.warn('Profiles load error:', err);
    profilesData = [];
    renderProfiles();
  }
}

function renderProfiles() {
  const el = document.getElementById('profileList');
  const uid = currentUser?.uid;
  
  if (!profilesData.length) {
    el.innerHTML = `
      <div class="empty-state" style="padding:60px 20px">
        <div style="font-size:64px;margin-bottom:16px">🔑</div>
        <h3 style="margin-bottom:8px;color:var(--text-primary)">No API Profiles Yet</h3>
        <p style="color:var(--text-muted);margin-bottom:20px">Connect your Binance account to start trading</p>
        <button class="btn btn-primary" onclick="openAddProfile()">
          <svg width="16" height="16" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.5" style="margin-right:6px"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
          Add First Profile
        </button>
      </div>`;
    return;
  }

  el.innerHTML = profilesData.map(p => {
    const hasKeys = p.apiKey && p.secretKey;
    const typeColor = p.type === 'testnet' ? '#f0b90b' : '#10b981';
    const typeIcon = p.type === 'testnet' ? '🟡' : '🟢';
    const typeName = p.type === 'testnet' ? 'Testnet' : 'Live';
    
    // Mask API keys for display
    const maskedApiKey = maskKey(p.apiKey);
    const maskedSecretKey = maskKey(p.secretKey);
    
    return `
    <div class="profile-card">
      <div class="profile-card-header">
        <div style="display:flex;align-items:center;gap:12px">
          <div style="width:40px;height:40px;background:${typeColor}22;border-radius:10px;display:flex;align-items:center;justify-content:center;font-size:20px">${typeIcon}</div>
          <div>
            <div class="profile-card-name">${esc(p.name)}</div>
            <div class="profile-card-type">${typeName}</div>
          </div>
        </div>
        <div class="profile-card-actions">
          <button class="btn btn-ghost btn-icon" onclick="openEditProfile('${p.id}','${esc(p.name)}','${p.type}')" title="Edit Profile">
            <svg width="16" height="16" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
          </button>
          <button class="btn btn-ghost btn-icon" onclick="deleteProfile('${p.id}')" title="Delete Profile" style="color:var(--danger)">
            <svg width="16" height="16" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/></svg>
          </button>
        </div>
      </div>
      
      <div class="profile-card-body">
        ${hasKeys ? `
          <div class="profile-key-group">
            <div class="profile-key-label">
              <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0110 0v4"/></svg>
              API Key
            </div>
            <div class="profile-key-value-wrapper">
              <code class="profile-key-value" id="apiKey_${p.id}">${maskedApiKey}</code>
              <button class="profile-key-toggle" onclick="toggleKeyVisibility('${p.id}','apiKey','${esc(p.apiKey)}')" title="Show/Hide">
                <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
              </button>
              <button class="profile-key-toggle" onclick="copyToClipboard('${esc(p.apiKey)}','API Key')" title="Copy">
                <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1"/></svg>
              </button>
            </div>
          </div>
          
          <div class="profile-key-group">
            <div class="profile-key-label">
              <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"/><path d="M12 1v6m0 6v6m6.36-1.64l-4.24-4.24M10.89 10.89L6.65 6.65M23 12h-6M7 12H1m16.36 6.36l-4.24-4.24M10.89 13.11l-4.24 4.24"/></svg>
              Secret Key
            </div>
            <div class="profile-key-value-wrapper">
              <code class="profile-key-value" id="secretKey_${p.id}">${maskedSecretKey}</code>
              <button class="profile-key-toggle" onclick="toggleKeyVisibility('${p.id}','secretKey','${esc(p.secretKey)}')" title="Show/Hide">
                <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
              </button>
              <button class="profile-key-toggle" onclick="copyToClipboard('${esc(p.secretKey)}','Secret Key')" title="Copy">
                <svg width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1"/></svg>
              </button>
            </div>
          </div>
        ` : `
          <div class="profile-no-keys">
            <svg width="20" height="20" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
            <div>
              <div class="fw-600" style="font-size:0.95rem;margin-bottom:4px">No API Keys Set</div>
              <div class="text-sm text-muted">Click Edit to add your Binance API credentials</div>
            </div>
          </div>
        `}
      </div>
      
      <div class="profile-card-footer">
        <div class="text-xs text-muted">
          <svg width="12" height="12" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" style="display:inline;vertical-align:middle;margin-right:4px"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
          Added ${formatDate(p.createdAt)}
        </div>
        <div style="display:flex;align-items:center;gap:12px">
          ${hasKeys ? `
            <span class="badge badge-success" style="font-size:10px">
              <svg width="10" height="10" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="3" style="margin-right:3px"><polyline points="20 6 9 17 4 12"/></svg>
              Verified
            </span>
          ` : `
            <span class="badge" style="background:rgba(245,158,11,.15);color:#f59e0b;border:none;font-size:10px">
              ⚠ No Keys
            </span>
          `}
          <label class="profile-toggle" title="${p.enabled ? 'Disable' : 'Enable'} this account">
            <input type="checkbox" ${p.enabled ? 'checked' : ''} onchange="toggleProfileEnabled('${p.id}', this.checked)" ${!hasKeys ? 'disabled' : ''}>
            <span class="profile-toggle-slider"></span>
            <span class="profile-toggle-label">${p.enabled ? 'ON' : 'OFF'}</span>
          </label>
        </div>
      </div>
    </div>`;
  }).join('');
}

function maskKey(key) {
  if (!key || key.length < 16) return '••••••••••••••••';
  return key.substring(0, 8) + '••••••••••••' + key.substring(key.length - 4);
}

function toggleKeyVisibility(profileId, keyType, fullKey) {
  const el = document.getElementById(`${keyType}_${profileId}`);
  if (!el) return;
  
  if (el.textContent.includes('••••')) {
    el.textContent = fullKey;
  } else {
    el.textContent = maskKey(fullKey);
  }
}

function copyToClipboard(text, label) {
  navigator.clipboard.writeText(text).then(() => {
    showToast(`${label} copied to clipboard`, 'success');
  }).catch(err => {
    showToast('Failed to copy', 'error');
  });
}

function openAddProfile() {
  connectionTestPassed = false;
  document.getElementById('profileFormTitle').textContent = 'Add API Profile';
  document.getElementById('profileName').value = '';
  document.getElementById('profileApiKey').value = '';
  document.getElementById('profileApiKey').placeholder = 'Enter your Binance API Key';
  document.getElementById('profileSecretKey').value = '';
  document.getElementById('profileSecretKey').placeholder = 'Enter your Binance Secret Key';
  document.getElementById('editProfileId').value = '';
  document.getElementById('saveProfileBtn').disabled = true;
  document.getElementById('saveProfileBtn').innerHTML = '<svg width="16" height="16" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.5" style="margin-right:6px"><polyline points="20 6 9 17 4 12"/></svg>Save Profile';
  document.getElementById('connectionTestResult').classList.add('hidden');
  document.getElementById('saveHint').textContent = '⚠ You must test the connection before saving';
  document.getElementById('saveHint').classList.remove('hidden');
  setProfileType('testnet');
  document.getElementById('profileFormAlert').classList.add('hidden');
  navigate('profile-form');
  setTimeout(() => document.getElementById('profileName').focus(), 100);
}

async function openEditProfile(id, name, type) {
  connectionTestPassed = false;
  document.getElementById('profileFormTitle').textContent = 'Edit Profile';
  document.getElementById('profileName').value = name;
  document.getElementById('editProfileId').value = id;
  document.getElementById('saveProfileBtn').disabled = true;
  document.getElementById('saveProfileBtn').innerHTML = '<svg width="16" height="16" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.5" style="margin-right:6px"><polyline points="20 6 9 17 4 12"/></svg>Update Profile';
  document.getElementById('connectionTestResult').classList.add('hidden');
  document.getElementById('saveHint').textContent = '⚠ You must test the connection before saving';
  document.getElementById('saveHint').classList.remove('hidden');
  setProfileType(type);
  document.getElementById('profileFormAlert').classList.add('hidden');

  // Load existing keys from server
  const profile = profilesData.find(p => p.id === id);
  if (profile) {
    document.getElementById('profileApiKey').value = profile.apiKey || '';
    document.getElementById('profileApiKey').placeholder = profile.apiKey ? 'API Key is set — re-enter to change' : 'Enter your Binance API Key';
    document.getElementById('profileSecretKey').value = profile.secretKey || '';
    document.getElementById('profileSecretKey').placeholder = profile.secretKey ? 'Secret Key is set — re-enter to change' : 'Enter your Binance Secret Key';
  }

  navigate('profile-form');
  setTimeout(() => document.getElementById('profileName').focus(), 100);
}

function closeAddProfile() {
  navigate('profiles');
  // Clear sensitive fields
  document.getElementById('profileApiKey').value = '';
  document.getElementById('profileSecretKey').value = '';
}

function setProfileType(type) {
  document.getElementById('profileType').value = type;
  const testnetBtn = document.getElementById('typeTestnetBtn');
  const liveBtn = document.getElementById('typeLiveBtn');
  
  if (type === 'testnet') {
    testnetBtn.classList.add('active');
    liveBtn.classList.remove('active');
  } else {
    testnetBtn.classList.remove('active');
    liveBtn.classList.add('active');
  }
}

// Track whether connection test passed (reset when keys change)
let connectionTestPassed = false;

// Reset test state when any key field changes
document.addEventListener('DOMContentLoaded', () => {
  ['profileApiKey', 'profileSecretKey', 'profileType'].forEach(id => {
    const el = document.getElementById(id);
    if (el) {
      el.addEventListener('input', () => {
        connectionTestPassed = false;
        const saveBtn = document.getElementById('saveProfileBtn');
        const hint = document.getElementById('saveHint');
        const result = document.getElementById('connectionTestResult');
        if (saveBtn) { saveBtn.disabled = true; saveBtn.title = 'Test connection first'; }
        if (hint) { hint.textContent = '⚠ You must test the connection before saving'; hint.classList.remove('hidden'); }
        if (result) result.classList.add('hidden');
      });
    }
  });
});

async function testConnectionFromDashboard() {
  const type = document.getElementById('profileType').value;
  const apiKey = document.getElementById('profileApiKey').value.trim();
  const secretKey = document.getElementById('profileSecretKey').value.trim();
  const alertEl = document.getElementById('profileFormAlert');
  const btn = document.getElementById('testConnectionBtn');
  const resultEl = document.getElementById('connectionTestResult');
  const saveBtn = document.getElementById('saveProfileBtn');
  const hint = document.getElementById('saveHint');

  if (!apiKey) { alertEl.textContent = 'Enter API Key to test.'; alertEl.classList.remove('hidden'); return; }
  if (!secretKey) { alertEl.textContent = 'Enter Secret Key to test.'; alertEl.classList.remove('hidden'); return; }
  alertEl.classList.add('hidden');

  btn.disabled = true;
  const origHTML = btn.innerHTML;
  btn.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="margin-right:6px;animation:spin 1s linear infinite"><circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/></svg>Testing…';
  connectionTestPassed = false;

  try {
    const data = await apiCall('POST', '/test-connection', { apiKey, secretKey, type });

    if (data.success) {
      connectionTestPassed = true;
      resultEl.style.background = 'rgba(16,185,129,.12)';
      resultEl.style.color = '#10b981';
      resultEl.style.border = '1px solid rgba(16,185,129,.3)';
      resultEl.innerHTML = `✅ <strong>Connection successful!</strong> Balance: ${parseFloat(data.balance).toFixed(2)} USDT | Available: ${parseFloat(data.availableBalance).toFixed(2)} USDT`;
      resultEl.classList.remove('hidden');
      if (saveBtn) { saveBtn.disabled = false; saveBtn.title = ''; }
      if (hint) hint.classList.add('hidden');
      showToast('API connection verified!', 'success');
    } else {
      resultEl.style.background = 'rgba(239,68,68,.12)';
      resultEl.style.color = '#ef4444';
      resultEl.style.border = '1px solid rgba(239,68,68,.3)';
      resultEl.innerHTML = `❌ <strong>Connection failed:</strong> ${data.error}`;
      resultEl.classList.remove('hidden');
      if (saveBtn) { saveBtn.disabled = true; }
      if (hint) { hint.textContent = '❌ Fix the connection issues above before saving'; hint.classList.remove('hidden'); }
    }
  } catch (err) {
    resultEl.style.background = 'rgba(239,68,68,.12)';
    resultEl.style.color = '#ef4444';
    resultEl.style.border = '1px solid rgba(239,68,68,.3)';
    resultEl.innerHTML = `❌ <strong>Error:</strong> ${err.message}`;
    resultEl.classList.remove('hidden');
    if (saveBtn) { saveBtn.disabled = true; }
  } finally {
    btn.disabled = false;
    btn.innerHTML = origHTML;
  }
}

async function saveProfileFromDashboard() {
  const name      = document.getElementById('profileName').value.trim();
  const type      = document.getElementById('profileType').value;
  const editId    = document.getElementById('editProfileId').value;
  const apiKey    = document.getElementById('profileApiKey').value.trim();
  const secretKey = document.getElementById('profileSecretKey').value.trim();
  const alertEl   = document.getElementById('profileFormAlert');
  const btn       = document.getElementById('saveProfileBtn');

  if (!name) { alertEl.textContent = 'Profile name is required.'; alertEl.classList.remove('hidden'); return; }
  if (!apiKey)    { alertEl.textContent = 'API Key is required.'; alertEl.classList.remove('hidden'); return; }
  if (!secretKey) { alertEl.textContent = 'Secret Key is required.'; alertEl.classList.remove('hidden'); return; }
  if (!currentUser?.uid) { alertEl.textContent = 'User not logged in. Please refresh the page.'; alertEl.classList.remove('hidden'); return; }
  
  if (!connectionTestPassed) {
    alertEl.textContent = 'You must test the connection before saving. Click "Test Connection" first.';
    alertEl.classList.remove('hidden');
    return;
  }

  btn.disabled = true;
  const originalHTML = btn.innerHTML;
  btn.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="margin-right:6px;animation:spin 1s linear infinite"><circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/></svg>Saving…';
  alertEl.classList.add('hidden');

  try {
    if (editId) {
      await apiCall('POST', '/profiles', { id: editId, name, type, apiKey, secretKey });
    } else {
      if (profilesData.length >= 5) throw new Error('Maximum 5 profiles reached. Delete one first.');
      await apiCall('POST', '/profiles', { name, type, apiKey, secretKey });
    }

    connectionTestPassed = false;
    showToast(editId ? 'Profile updated successfully!' : 'Profile created successfully!', 'success', 4000);
    await loadProfiles();
    navigate('profiles');
    
    document.getElementById('profileApiKey').value = '';
    document.getElementById('profileSecretKey').value = '';
  } catch (err) {
    console.error('Save profile error:', err);
    alertEl.textContent = err.message || 'Failed to save profile';
    alertEl.classList.remove('hidden');
  } finally {
    btn.disabled = false;
    btn.innerHTML = originalHTML;
  }
}

function renderOverviewProfiles() {
  const el = document.getElementById('overviewProfiles');
  if (!profilesData.length) {
    el.innerHTML = `<div class="empty-state"><div class="empty-icon">🔑</div><p>No profiles — add one from the extension</p></div>`;
    return;
  }

  el.innerHTML = profilesData.slice(0, 3).map(p => `
    <div class="profile-item" style="margin-bottom:8px">
      <div class="profile-item-info">
        <div class="profile-type-dot ${p.type}"></div>
        <div>
          <div class="profile-name" style="font-size:.82rem">${esc(p.name)}</div>
          <div class="profile-meta">${p.type === 'testnet' ? '🟡 Testnet' : '🟢 Live'}</div>
        </div>
      </div>
      <span class="badge ${p.type === 'live' ? 'badge-success' : 'badge-warning'}">${p.type}</span>
    </div>`).join('') + (profilesData.length > 3 ? `<p class="text-sm text-muted mt-2">+${profilesData.length - 3} more</p>` : '');
}

function renderOverview() {
  const user = currentUser;
  document.getElementById('statMemberSince').textContent = user.metadata?.creationTime
    ? new Date(user.metadata.creationTime).toLocaleDateString('en-US',{month:'short',year:'numeric'})
    : '—';
}

async function deleteProfile(id) {
  if (!confirm('Delete this profile? This will also remove any stored API keys from this browser.')) return;
  try {
    await apiCall('DELETE', `/profiles?id=${id}`);
    // Remove locally stored keys
    if (currentUser?.uid) removeProfileKeys(currentUser.uid, id);
    showToast('Profile deleted', 'success');
    loadProfiles();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function toggleProfileEnabled(id, enabled) {
  try {
    await apiCall('PATCH', '/profiles', { id, enabled });
    // Update local data
    const profile = profilesData.find(p => p.id === id);
    if (profile) profile.enabled = enabled;
    showToast(`Account ${enabled ? 'enabled' : 'disabled'}`, 'success');
    renderProfiles();
    renderOverviewProfiles();
  } catch (err) {
    showToast(err.message || 'Failed to toggle', 'error');
    // Revert UI
    loadProfiles();
  }
}

// ── SUBSCRIPTION ──────────────────────────────────────────────────────────────

async function subscribe(plan) {
  try {
    showToast('Opening checkout…', 'info');
    const data = await apiCall('POST', '/create-checkout-session', {
      plan: plan,
      successUrl: window.location.origin + '/dashboard.html?subscribed=1&session_id={CHECKOUT_SESSION_ID}',
      cancelUrl: window.location.href
    });
    if (data.url) window.location.href = data.url;
    else showToast('Failed to create checkout session', 'error');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function openBillingPortal() {
  try {
    const data = await apiCall('POST', '/create-portal-session', {
      returnUrl: window.location.href
    });
    if (data.url) window.location.href = data.url;
    else showToast('Billing portal not available in demo mode', 'warning');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function cancelSubscription() {
  if (!confirm('Cancel your subscription? It will remain active until the end of the billing period.')) return;
  try {
    await apiCall('POST', '/cancel-subscription', {});
    showToast('Subscription cancelled', 'success');
    loadSubscription();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

// ── BINANCE TICKERS ───────────────────────────────────────────────────────────

async function loadTickers() {
  const grid = document.getElementById('tickerGrid');
  try {
    const promises = BINANCE_TICKERS.map(sym =>
      fetch(`https://api.binance.com/api/v3/ticker/24hr?symbol=${sym}`)
        .then(r => r.json())
        .catch(() => null)
    );
    const results = await Promise.all(promises);
    const valid = results.filter(Boolean);

    if (!valid.length) { grid.innerHTML = '<div class="empty-state"><p>Could not load prices. Check your internet connection.</p></div>'; return; }

    grid.innerHTML = valid.map(t => {
      const change = parseFloat(t.priceChangePercent);
      const price  = parseFloat(t.lastPrice);
      const cls    = change >= 0 ? 'up' : 'down';
      const sign   = change >= 0 ? '+' : '';
      const symbol = t.symbol.replace('USDT','');

      return `
        <div class="ticker-card">
          <div class="ticker-symbol">${symbol}<span style="font-size:.68rem;color:var(--text-muted)">/USDT</span></div>
          <div class="ticker-price">$${price.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:price >= 1 ? 2 : 6})}</div>
          <div class="ticker-change ${cls}">${sign}${change.toFixed(2)}%</div>
          <div class="text-sm text-muted">Vol: $${shortNum(parseFloat(t.quoteVolume))}</div>
        </div>`;
    }).join('');

    renderMarketSummary(valid);
  } catch (err) {
    grid.innerHTML = '<div class="empty-state"><p>Error loading market data.</p></div>';
  }
}

function renderMarketSummary(tickers) {
  const el = document.getElementById('marketSummary');
  const gainers = tickers.filter(t => parseFloat(t.priceChangePercent) >= 0).length;
  const losers  = tickers.length - gainers;
  const totalVol = tickers.reduce((s, t) => s + parseFloat(t.quoteVolume || 0), 0);

  el.innerHTML = `
    <div class="flex justify-between text-sm"><span class="text-muted">Gainers</span><span class="text-success fw-600">${gainers}</span></div>
    <div class="flex justify-between text-sm"><span class="text-muted">Losers</span><span class="text-danger fw-600">${losers}</span></div>
    <div class="flex justify-between text-sm"><span class="text-muted">Total 24h Volume</span><span class="fw-600">$${shortNum(totalVol)}</span></div>
    <div class="flex justify-between text-sm"><span class="text-muted">BTC Dominance</span><span class="fw-600" id="btcDominance">—</span></div>`;
}

function startBinanceTickers() {
  loadTickers();
  if (!tickerInterval) tickerInterval = setInterval(loadTickers, 10000);
}

function stopBinanceTickers() {
  if (tickerInterval) { clearInterval(tickerInterval); tickerInterval = null; }
}

// ── SETTINGS ──────────────────────────────────────────────────────────────────

async function saveProfile() {
  const name = document.getElementById('settingName').value.trim();
  if (!name) { showToast('Please enter a display name', 'error'); return; }
  try {
    await currentUser.updateProfile({ displayName: name });
    showToast('Profile updated!', 'success');
    updateUserUI(currentUser);
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function changePassword() {
  const pwd  = document.getElementById('settingNewPwd').value;
  const conf = document.getElementById('settingConfirmPwd').value;
  const alert = document.getElementById('pwdAlert');

  if (pwd !== conf) { alert.className='alert alert-danger'; alert.textContent='Passwords do not match'; alert.style.display='flex'; return; }
  if (pwd.length < 8) { alert.className='alert alert-danger'; alert.textContent='Password must be 8+ characters'; alert.style.display='flex'; return; }

  try {
    await currentUser.updatePassword(pwd);
    alert.className='alert alert-success';
    alert.textContent='Password updated!';
    alert.style.display='flex';
    document.getElementById('settingNewPwd').value = '';
    document.getElementById('settingConfirmPwd').value = '';
  } catch (err) {
    alert.className='alert alert-danger';
    alert.textContent = firebaseAuthError(err.code) || err.message;
    alert.style.display='flex';
  }
}

async function saveBackendUrl() {
  const url = document.getElementById('settingBackendUrl').value.trim();
  if (!url) return;
  sessionStorage.removeItem('btep_web_firebase_config');
  showToast('Backend URL saved', 'success');
}

async function testBackend() {
  const el = document.getElementById('backendStatus');
  el.style.display = 'flex';
  el.className = 'alert alert-info';
  el.textContent = 'Testing connection…';
  try {
    const res = await fetch('/api');
    if (res.ok) {
      el.className = 'alert alert-success';
      el.textContent = '✓ Backend is reachable and running';
    } else {
      el.className = 'alert alert-danger';
      el.textContent = `Backend returned status ${res.status}`;
    }
  } catch (err) {
    el.className = 'alert alert-danger';
    el.textContent = '✕ Cannot reach backend. Is the server running?';
  }
}

function deleteAccount() {
  document.getElementById('deleteAccountModal').classList.remove('hidden');
}

async function confirmDeleteAccount() {
  const val = document.getElementById('deleteConfirmInput').value;
  if (val !== 'DELETE') { showToast('Type DELETE to confirm', 'error'); return; }
  try {
    await currentUser.delete();
    window.location.href = '/login.html';
  } catch (err) {
    showToast(firebaseAuthError(err.code) || err.message, 'error');
    if (err.code === 'auth/requires-recent-login') {
      showToast('Please sign out and sign back in, then try again', 'warning');
    }
  }
}

// ── URL PARAMS ────────────────────────────────────────────────────────────────

window.addEventListener('load', () => {
  const params = new URLSearchParams(window.location.search);
  if (params.get('subscribed') === '1') {
    showToast('🎉 Subscription activated! Welcome aboard.', 'success', 5000);

    // Also handle session_id if Stripe passed it – trigger backend processing
    const sessionId = params.get('session_id');
    if (sessionId) {
      // Fire-and-forget: let backend process the checkout and update Firestore
      fetch(`/api/payment-success?session_id=${encodeURIComponent(sessionId)}`)
        .catch(() => {});
    }

    window.history.replaceState({}, '', '/dashboard.html');

    // Re-fetch subscription with retry (webhook may arrive slightly after redirect)
    let attempts = 0;
    const pollSub = async () => {
      attempts++;
      try {
        const data = await loadSubscription();
        if (data && ['active', 'trialing'].includes(data.status)) return; // done
      } catch (_) {}
      if (attempts < 6) setTimeout(pollSub, 2000); // retry every 2s up to ~12s
    };
    setTimeout(pollSub, 1500); // first attempt after 1.5s
  }
});

// ── UTILS ────────────────────────────────────────────────────────────────────

function esc(s) {
  return String(s || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

function shortNum(n) {
  if (n >= 1e9) return (n/1e9).toFixed(1) + 'B';
  if (n >= 1e6) return (n/1e6).toFixed(1) + 'M';
  if (n >= 1e3) return (n/1e3).toFixed(1) + 'K';
  return n.toFixed(0);
}

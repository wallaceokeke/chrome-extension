/**
 * Shared Firebase Auth utilities for web dashboard
 * Loaded before page-specific scripts
 */

const FIREBASE_CONFIG_KEY = 'btep_web_firebase_config';
const TOKEN_KEY = 'btep_id_token';
const API_BASE = '/api';

// ── Firebase init ────────────────────────────────────────────────────────────

async function initFirebase() {
  if (firebase.apps.length > 0) return;

  // Fetch public config from backend
  const config = await getFirebaseConfig();

  if (!config.apiKey) {
    throw new Error('Firebase Web API Key is not configured on the server. Add FIREBASE_WEB_API_KEY to your .env file.');
  }

  firebase.initializeApp(config);
}

async function getFirebaseConfig() {
  try {
    const cached = sessionStorage.getItem(FIREBASE_CONFIG_KEY);
    if (cached) return JSON.parse(cached);

    const res = await fetch(`${API_BASE}/config`);
    if (!res.ok) throw new Error('Config fetch failed');
    const cfg = await res.json();
    sessionStorage.setItem(FIREBASE_CONFIG_KEY, JSON.stringify(cfg));
    return cfg;
  } catch (err) {
    console.error('Firebase config error:', err);
    throw new Error('Cannot reach backend server. Is it running?');
  }
}

// ── Auth helpers ─────────────────────────────────────────────────────────────

async function requireAuth(redirectTo = '/login.html') {
  return new Promise((resolve) => {
    const unsub = firebase.auth().onAuthStateChanged(async (user) => {
      unsub();
      if (!user) {
        window.location.href = redirectTo;
        return;
      }
      resolve(user);
    });
  });
}

async function requireAdmin(redirectTo = '/dashboard.html') {
  const user = await requireAuth();
  const tokenResult = await user.getIdTokenResult(true);
  if (!tokenResult.claims.admin) {
    showToast('Admin access required.', 'error');
    setTimeout(() => { window.location.href = redirectTo; }, 1500);
    return null;
  }
  return user;
}

async function getIdToken(forceRefresh = false) {
  const user = firebase.auth().currentUser;
  if (!user) return null;
  return user.getIdToken(forceRefresh);
}

async function signOut() {
  await firebase.auth().signOut();
  sessionStorage.clear();
  window.location.href = '/login.html';
}

// ── API caller ───────────────────────────────────────────────────────────────

async function apiCall(method, path, body = null) {
  const token = await getIdToken();
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const opts = { method, headers };
  if (body && method !== 'GET') opts.body = JSON.stringify(body);

  const res = await fetch(`${API_BASE}${path}`, opts);
  const data = await res.json().catch(() => ({}));

  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

// ── Error messages ───────────────────────────────────────────────────────────

function firebaseAuthError(code) {
  const map = {
    'auth/user-not-found':        'No account found with this email.',
    'auth/wrong-password':        'Incorrect password. Please try again.',
    'auth/invalid-credential':    'Invalid credentials. Check your email and password.',
    'auth/email-already-in-use':  'This email is already registered.',
    'auth/weak-password':         'Password must be at least 6 characters.',
    'auth/invalid-email':         'Please enter a valid email address.',
    'auth/too-many-requests':     'Too many attempts. Please wait a moment and try again.',
    'auth/network-request-failed':'Network error. Check your connection.',
    'auth/user-disabled':         'This account has been disabled.',
    'auth/popup-closed-by-user':  'Sign-in popup closed. Please try again.',
    'auth/requires-recent-login': 'Please sign in again to continue.',
  };
  return map[code] || 'Something went wrong. Please try again.';
}

// ── Toast ────────────────────────────────────────────────────────────────────

function showToast(message, type = 'info', duration = 3500) {
  const container = document.getElementById('toastContainer');
  if (!container) return;

  const icons = {
    success: '✓',
    error:   '✕',
    warning: '⚠',
    info:    'ℹ',
  };

  const toast = document.createElement('div');
  toast.className = `toast ${type === 'error' ? 'error' : type}`;
  toast.innerHTML = `<strong>${icons[type] || 'ℹ'}</strong> ${message}`;
  container.appendChild(toast);

  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transition = 'opacity 0.3s';
    setTimeout(() => toast.remove(), 350);
  }, duration);
}

// ── Format helpers ───────────────────────────────────────────────────────────

function formatDate(ts) {
  if (!ts) return '—';
  const d = ts.toDate ? ts.toDate() : new Date(ts);
  return d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
}

function formatDateTime(ts) {
  if (!ts) return '—';
  const d = ts.toDate ? ts.toDate() : new Date(ts);
  return d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function formatCurrency(amount, currency = 'USD') {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(amount);
}

function timeAgo(ts) {
  if (!ts) return '—';
  const d = ts.toDate ? ts.toDate() : new Date(ts);
  const sec = Math.floor((Date.now() - d) / 1000);
  if (sec < 60)   return `${sec}s ago`;
  if (sec < 3600) return `${Math.floor(sec/60)}m ago`;
  if (sec < 86400) return `${Math.floor(sec/3600)}h ago`;
  return `${Math.floor(sec/86400)}d ago`;
}

function planBadge(plan, status) {
  if (!plan || plan === 'free' || status === 'none') return '<span class="badge badge-muted">Free</span>';
  if (status === 'active' || status === 'trialing') {
    if (plan === 'premium') return '<span class="badge badge-primary">Premium</span>';
    if (plan === 'pro')     return '<span class="badge badge-success">Pro</span>';
  }
  if (status === 'past_due') return '<span class="badge badge-warning">Past Due</span>';
  if (status === 'cancelled') return '<span class="badge badge-danger">Cancelled</span>';
  return `<span class="badge badge-muted">${plan}</span>`;
}

function statusBadge(status) {
  const map = {
    active:    'badge-success',
    trialing:  'badge-primary',
    past_due:  'badge-warning',
    cancelled: 'badge-danger',
    none:      'badge-muted',
    paused:    'badge-info',
  };
  return `<span class="badge ${map[status] || 'badge-muted'}">${status || 'none'}</span>`;
}

// ── Avatar initials ──────────────────────────────────────────────────────────

function avatarInitials(name, email) {
  if (name) {
    const parts = name.trim().split(' ');
    return parts.length >= 2
      ? (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
      : name.slice(0, 2).toUpperCase();
  }
  return (email || '?').slice(0, 2).toUpperCase();
}

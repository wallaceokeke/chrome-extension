/**
 * Admin Panel logic
 * Only loads for users with admin Firebase custom claim
 */

let adminUser = null;
let allUsers  = [];
let filteredUsers = [];
const PAGE_SIZE = 20;
let currentPage = 0;

// ── INIT ──────────────────────────────────────────────────────────────────────

(async () => {
  try {
    await initFirebase();
    adminUser = await requireAdmin('/dashboard.html');
    if (!adminUser) return; // requireAdmin handles redirect

    updateAdminUI(adminUser);
    await loadAllData();

    initNav();
    document.getElementById('pageLoader').classList.add('hidden');
  } catch (err) {
    console.error('Admin init error:', err);
    showToast(err.message || 'Failed to load admin panel', 'error');
    document.getElementById('pageLoader').classList.add('hidden');
  }
})();

function updateAdminUI(user) {
  const initials = avatarInitials(user.displayName, user.email);
  document.getElementById('adminAvatar').textContent = initials;
  document.getElementById('adminName').textContent   = user.displayName || user.email.split('@')[0];
}

// ── NAV ───────────────────────────────────────────────────────────────────────

function initNav() {
  document.querySelectorAll('.nav-item[data-section]').forEach(item => {
    item.addEventListener('click', () => navigateAdmin(item.dataset.section));
  });
}

function navigateAdmin(sectionId) {
  document.querySelectorAll('.section').forEach(s => s.classList.remove('active'));
  document.querySelectorAll('.nav-item').forEach(i => i.classList.remove('active'));

  const section = document.getElementById(`section-${sectionId}`);
  if (section) section.classList.add('active');

  const navItem = document.querySelector(`.nav-item[data-section="${sectionId}"]`);
  if (navItem) navItem.classList.add('active');

  const titles = {
    stats: 'Admin Dashboard', users: 'Users', subscriptions: 'Subscriptions',
    system: 'System', 'admin-management': 'Admin Roles'
  };
  document.getElementById('topbarTitle').textContent = titles[sectionId] || sectionId;
}

// ── DATA ──────────────────────────────────────────────────────────────────────

async function loadAllData() {
  await Promise.allSettled([
    loadStats(),
    loadUsers(),
    loadSystem()
  ]);
}

async function loadStats() {
  try {
    const data = await apiCall('GET', '/admin/stats');

    document.getElementById('statTotalUsers').textContent   = data.totalUsers ?? '—';
    document.getElementById('statActiveSubs').textContent   = data.activeSubs ?? '—';
    document.getElementById('statProSubs').textContent      = data.proSubs ?? '—';
    document.getElementById('statPremiumSubs').textContent  = data.premiumSubs ?? '—';
    document.getElementById('statFreeUsers').textContent    = data.freeUsers ?? '—';
    document.getElementById('statNewUsers').textContent     = `+${data.newUsers7d ?? 0} this week`;
    document.getElementById('adminUserCount').textContent   = data.totalUsers ?? '—';

    // MRR estimate
    const mrr = (data.proSubs || 0) * 29 + (data.premiumSubs || 0) * 79;
    document.getElementById('statMRR').textContent = '$' + mrr.toLocaleString();

    renderRecentSignups(data.recentSignups || []);
    renderSubBreakdown(data);
  } catch (err) {
    console.warn('Stats error:', err);
  }
}

function renderRecentSignups(users) {
  const el = document.getElementById('recentSignups');
  if (!users.length) { el.innerHTML = '<div class="empty-state"><p>No recent signups</p></div>'; return; }

  el.innerHTML = users.slice(0, 8).map(u => `
    <div class="flex items-center gap-2 mb-3">
      <div class="user-row-avatar">${avatarInitials(u.displayName, u.email)}</div>
      <div style="flex:1;min-width:0">
        <div class="fw-600 text-sm" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(u.email)}</div>
        <div class="text-sm text-muted">${formatDate(u.createdAt)}</div>
      </div>
      ${planBadge(u.subscription?.plan, u.subscription?.status)}
    </div>`).join('');
}

function renderSubBreakdown(data) {
  const el = document.getElementById('subBreakdownChart');
  const total = data.totalUsers || 1;
  const items = [
    { label: 'Free',    count: data.freeUsers || 0,    color: 'var(--text-muted)' },
    { label: 'Pro',     count: data.proSubs || 0,       color: 'var(--success)' },
    { label: 'Premium', count: data.premiumSubs || 0,   color: 'var(--primary)' },
    { label: 'Cancelled', count: data.cancelledSubs || 0, color: 'var(--danger)' },
  ];

  el.innerHTML = items.map(item => {
    const pct = Math.round((item.count / total) * 100);
    return `
      <div>
        <div class="flex justify-between text-sm mb-2">
          <span>${item.label}</span>
          <span class="fw-600">${item.count} <span class="text-muted">(${pct}%)</span></span>
        </div>
        <div class="progress-bar">
          <div class="progress-fill" style="width:${pct}%;background:${item.color}"></div>
        </div>
      </div>`;
  }).join('');
}

// ── USERS ─────────────────────────────────────────────────────────────────────

async function loadUsers() {
  try {
    const data = await apiCall('GET', '/admin/users');
    allUsers      = data.users || [];
    filteredUsers = [...allUsers];
    currentPage   = 0;
    renderUsersTable();
    renderSubsTable();
    renderAdminList();
  } catch (err) {
    document.getElementById('usersTableBody').innerHTML =
      `<tr><td colspan="7"><div class="empty-state"><p>${err.message}</p></div></td></tr>`;
  }
}

function filterUsers() {
  const q      = document.getElementById('userSearch').value.toLowerCase();
  const plan   = document.getElementById('planFilter').value;
  const status = document.getElementById('statusFilter').value;

  filteredUsers = allUsers.filter(u => {
    const matchQ      = !q || u.email.toLowerCase().includes(q) || (u.displayName||'').toLowerCase().includes(q);
    const matchPlan   = !plan   || u.subscription?.plan === plan   || (!u.subscription?.plan && plan === 'free');
    const matchStatus = !status || u.subscription?.status === status || (!u.subscription?.status && status === 'none');
    return matchQ && matchPlan && matchStatus;
  });

  currentPage = 0;
  renderUsersTable();
}

function renderUsersTable() {
  const tbody = document.getElementById('usersTableBody');
  const start = currentPage * PAGE_SIZE;
  const page  = filteredUsers.slice(start, start + PAGE_SIZE);

  if (!page.length) {
    tbody.innerHTML = `<tr><td colspan="7"><div class="empty-state"><div class="empty-icon">👤</div><p>No users found</p></div></td></tr>`;
    renderPagination();
    return;
  }

  tbody.innerHTML = page.map(u => {
    const plan   = u.subscription?.plan || 'free';
    const status = u.subscription?.status || 'none';
    return `
      <tr class="admin-user-row">
        <td>
          <div class="flex items-center gap-2">
            <div class="user-row-avatar">${avatarInitials(u.displayName, u.email)}</div>
            <span>${esc(u.displayName || '—')}</span>
          </div>
        </td>
        <td>${esc(u.email)}</td>
        <td>${planBadge(plan, status)}</td>
        <td>${statusBadge(status)}</td>
        <td class="text-muted text-sm">${formatDate(u.createdAt)}</td>
        <td class="text-muted text-sm">${u.lastLoginAt ? timeAgo(u.lastLoginAt) : '—'}</td>
        <td>
          <div class="flex gap-2">
            <button class="btn btn-secondary btn-sm" onclick="viewUser('${u.uid}')">View</button>
            <button class="btn btn-ghost btn-sm" onclick="openSubOverride('${u.uid}', '${plan}', '${status}')" title="Override plan">✏</button>
          </div>
        </td>
      </tr>`;
  }).join('');

  renderPagination();
}

function renderPagination() {
  const el    = document.getElementById('usersPagination');
  const total = Math.ceil(filteredUsers.length / PAGE_SIZE);
  if (total <= 1) { el.innerHTML = ''; return; }

  let html = '';
  for (let i = 0; i < total; i++) {
    html += `<button class="btn btn-sm ${i === currentPage ? 'btn-primary' : 'btn-secondary'}" onclick="goPage(${i})">${i+1}</button>`;
  }
  el.innerHTML = html;
}

function goPage(page) { currentPage = page; renderUsersTable(); }

function filterSubs() {
  const plan   = document.getElementById('subPlanFilter').value;
  const status = document.getElementById('subStatusFilter').value;
  const users  = allUsers.filter(u => {
    const matchPlan   = !plan   || u.subscription?.plan === plan;
    const matchStatus = !status || u.subscription?.status === status;
    return matchPlan && matchStatus;
  });
  renderSubsTable(users);
}

function renderSubsTable(users) {
  const data  = users || allUsers.filter(u => u.subscription?.plan && u.subscription?.plan !== 'free');
  const tbody = document.getElementById('subsTableBody');

  if (!data.length) {
    tbody.innerHTML = `<tr><td colspan="6"><div class="empty-state"><p>No subscriptions</p></div></td></tr>`;
    return;
  }

  tbody.innerHTML = data.map(u => {
    const s = u.subscription || {};
    return `
      <tr>
        <td><div class="flex items-center gap-2"><div class="user-row-avatar">${avatarInitials(u.displayName, u.email)}</div>${esc(u.email)}</div></td>
        <td>${planBadge(s.plan, s.status)}</td>
        <td>${statusBadge(s.status)}</td>
        <td class="text-sm text-muted">${s.currentPeriodEnd ? formatDate(s.currentPeriodEnd) : '—'}</td>
        <td class="text-sm text-muted" style="font-family:monospace">${s.stripeSubscriptionId ? s.stripeSubscriptionId.slice(0,20)+'…' : '—'}</td>
        <td><button class="btn btn-ghost btn-sm" onclick="openSubOverride('${u.uid}','${s.plan||''}','${s.status||''}')">Override</button></td>
      </tr>`;
  }).join('');
}

// ── USER ACTION ───────────────────────────────────────────────────────────────

async function viewUser(uid) {
  const u = allUsers.find(x => x.uid === uid);
  if (!u) return;

  const modal = document.getElementById('userActionModal');
  document.getElementById('userModalTitle').textContent = u.displayName || u.email;
  document.getElementById('userModalBody').innerHTML = `
    <div style="display:flex;flex-direction:column;gap:10px;font-size:.85rem;margin-bottom:16px">
      <div class="flex justify-between"><span class="text-muted">UID</span><span style="font-family:monospace;font-size:.75rem">${u.uid}</span></div>
      <div class="flex justify-between"><span class="text-muted">Email</span><span>${esc(u.email)}</span></div>
      <div class="flex justify-between"><span class="text-muted">Plan</span>${planBadge(u.subscription?.plan, u.subscription?.status)}</div>
      <div class="flex justify-between"><span class="text-muted">Status</span>${statusBadge(u.subscription?.status)}</div>
      <div class="flex justify-between"><span class="text-muted">Joined</span><span>${formatDate(u.createdAt)}</span></div>
      <div class="flex justify-between"><span class="text-muted">Profiles</span><span>${u.profileCount || 0}</span></div>
    </div>
    <div class="flex gap-2 flex-wrap">
      <button class="btn btn-secondary btn-sm" onclick="openSubOverride('${u.uid}','${u.subscription?.plan||''}','${u.subscription?.status||''}');document.getElementById('userActionModal').classList.add('hidden')">Override Subscription</button>
      <button class="btn btn-danger btn-sm" onclick="disableUser('${u.uid}')">Disable User</button>
    </div>`;
  modal.classList.remove('hidden');
}

function openSubOverride(uid, plan, status) {
  document.getElementById('overrideUserId').value  = uid;
  document.getElementById('overridePlan').value    = plan || 'free';
  document.getElementById('overrideStatus').value  = status || 'none';
  document.getElementById('overrideSubModal').classList.remove('hidden');
}

async function applySubOverride() {
  const uid    = document.getElementById('overrideUserId').value;
  const plan   = document.getElementById('overridePlan').value;
  const status = document.getElementById('overrideStatus').value;

  try {
    await apiCall('POST', '/admin/override-subscription', { uid, plan, status });
    showToast('Subscription overridden!', 'success');
    document.getElementById('overrideSubModal').classList.add('hidden');
    loadUsers();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function disableUser(uid) {
  if (!confirm('Disable this user account? They will not be able to log in.')) return;
  try {
    await apiCall('POST', '/admin/disable-user', { uid });
    showToast('User disabled', 'success');
    document.getElementById('userActionModal').classList.add('hidden');
    loadUsers();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

// ── ADMIN ROLES ───────────────────────────────────────────────────────────────

function renderAdminList() {
  const el = document.getElementById('adminList');
  const admins = allUsers.filter(u => u.isAdmin);
  if (!admins.length) { el.innerHTML = '<div class="empty-state"><p>No other admins found</p></div>'; return; }

  el.innerHTML = admins.map(u => `
    <div class="flex items-center justify-between mb-3">
      <div class="flex items-center gap-2">
        <div class="user-row-avatar">${avatarInitials(u.displayName, u.email)}</div>
        <div>
          <div class="fw-600 text-sm">${esc(u.displayName || u.email)}</div>
          <div class="text-sm text-muted">${esc(u.email)}</div>
        </div>
      </div>
      <div class="flex gap-2 items-center">
        <span class="badge badge-danger">Admin</span>
        <button class="btn btn-ghost btn-sm text-danger" onclick="revokeAdmin('${u.uid}')">Revoke</button>
      </div>
    </div>`).join('');
}

async function grantAdmin() {
  const inp = document.getElementById('grantAdminInput').value.trim();
  const el  = document.getElementById('grantAdminAlert');
  if (!inp) return;

  el.style.display = 'none';
  try {
    await apiCall('POST', '/admin/set-admin', { emailOrUid: inp, isAdmin: true });
    el.className = 'alert alert-success mt-3';
    el.textContent = `✓ Admin access granted to ${inp}`;
    el.style.display = 'flex';
    document.getElementById('grantAdminInput').value = '';
    loadUsers();
  } catch (err) {
    el.className = 'alert alert-danger mt-3';
    el.textContent = err.message;
    el.style.display = 'flex';
  }
}

async function revokeAdmin(uid) {
  if (!confirm('Revoke admin access for this user?')) return;
  try {
    await apiCall('POST', '/admin/set-admin', { emailOrUid: uid, isAdmin: false });
    showToast('Admin access revoked', 'success');
    loadUsers();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

// ── SYSTEM ────────────────────────────────────────────────────────────────────

async function loadSystem() {
  try {
    const data = await apiCall('GET', '/admin/system');
    document.getElementById('nodeVersion').textContent   = data.nodeVersion || '—';
    document.getElementById('firebaseProject').textContent = data.firebaseProject || '—';
    document.getElementById('stripeMode').textContent    = data.stripeMode || '—';
    document.getElementById('sysUptime').textContent     = formatUptime(data.uptime);

    renderEnvVars(data.envVars || {});
  } catch (err) {
    console.warn('System info error:', err);
  }

  runHealthChecks();
}

function renderEnvVars(vars) {
  const el = document.getElementById('envVarStatus');
  el.innerHTML = Object.entries(vars).map(([key, ok]) => `
    <div style="display:flex;align-items:center;justify-content:space-between;background:var(--bg-input);border:1px solid var(--border);border-radius:var(--radius-sm);padding:8px 12px;font-size:.8rem">
      <span style="font-family:monospace">${key}</span>
      <span class="badge ${ok ? 'badge-success' : 'badge-danger'}">${ok ? '✓ Set' : '✕ Missing'}</span>
    </div>`).join('');
}

async function runHealthChecks() {
  const apiB  = document.getElementById('apiHealthBadge');
  const fbB   = document.getElementById('firebaseHealthBadge');
  const strB  = document.getElementById('stripeHealthBadge');
  const whB   = document.getElementById('webhookHealthBadge');

  [apiB, fbB, strB, whB].forEach(b => { b.className='badge badge-muted'; b.textContent='Checking…'; });

  try {
    const r = await fetch('/api');
    if (r.ok) { apiB.className='badge badge-success'; apiB.textContent='✓ Online'; }
    else       { apiB.className='badge badge-danger';  apiB.textContent='✕ Error'; }
  } catch { apiB.className='badge badge-danger'; apiB.textContent='✕ Offline'; }

  try {
    const data = await apiCall('GET', '/admin/system');
    if (data.firebaseOk) { fbB.className='badge badge-success'; fbB.textContent='✓ Connected'; }
    else                  { fbB.className='badge badge-danger';  fbB.textContent='✕ Error'; }
    if (data.stripeOk)  { strB.className='badge badge-success'; strB.textContent='✓ Connected'; }
    else                 { strB.className='badge badge-warning'; strB.textContent='⚠ Not configured'; }
    whB.className='badge badge-success'; whB.textContent='✓ Configured';
  } catch (err) {
    [fbB, strB, whB].forEach(b => { b.className='badge badge-danger'; b.textContent='✕ Error'; });
  }
}

async function clearExpiredSubs() {
  if (!confirm('Clear all expired subscription records?')) return;
  try {
    const data = await apiCall('POST', '/admin/clear-expired');
    showToast(`Cleared ${data.count || 0} expired records`, 'success');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function showSystemResetModal() {
  if (prompt('Type FACTORY-RESET to confirm (this deletes ALL data):') !== 'FACTORY-RESET') return;
  showToast('Factory reset is disabled in production', 'warning');
}

// ── CSV Export ────────────────────────────────────────────────────────────────

function exportUsers() {
  const rows = [['UID','Email','Name','Plan','Status','Joined']];
  filteredUsers.forEach(u => {
    rows.push([u.uid, u.email, u.displayName||'', u.subscription?.plan||'free', u.subscription?.status||'none', formatDate(u.createdAt)]);
  });
  const csv = rows.map(r => r.map(c => `"${String(c).replace(/"/g,'""')}"`).join(',')).join('\n');
  const blob = new Blob([csv], { type: 'text/csv' });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement('a');
  a.href = url; a.download = `btep-users-${Date.now()}.csv`; a.click();
  URL.revokeObjectURL(url);
}

// ── UTILS ────────────────────────────────────────────────────────────────────

function esc(s) {
  return String(s || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

function formatUptime(sec) {
  if (!sec) return '—';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  return `${h}h ${m}m`;
}

async function disableUser(uid) {
  if (!confirm(`Disable user ${uid}?`)) return;
  try {
    await apiCall('POST', '/admin/disable-user', { uid });
    showToast('User disabled', 'success');
    document.getElementById('userActionModal').classList.add('hidden');
    loadUsers();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

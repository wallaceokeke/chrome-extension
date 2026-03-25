require('dotenv').config();
const express = require('express');
const path    = require('path');
const rawBodyMiddleware = require('raw-body');

const app = express();
const port = process.env.PORT || 3000;

// Handlers
const index = require('./api/index');
const checkout = require('./api/create-checkout-session');
const portal = require('./api/create-portal-session');
const verify = require('./api/verify-subscription');
const paymentSuccess = require('./api/payment-success');
const cancelSub = require('./api/cancel-subscription');
const webhook = require('./api/webhooks/stripe');
const register = require('./api/register');
const syncLogin = require('./api/sync-login');
const profiles = require('./api/profiles');
const testConnection = require('./api/test-connection');
const config = require('./api/config');
// Admin
const adminStats    = require('./api/admin/stats');
const adminUsers    = require('./api/admin/users');
const adminSetAdmin = require('./api/admin/set-admin');
const adminOverride = require('./api/admin/override-subscription');
const adminDisable  = require('./api/admin/disable-user');
const adminSystem   = require('./api/admin/system');
const adminClearExp = require('./api/admin/clear-expired');

// Serve built web UI from public/
app.use(express.static(path.join(__dirname, 'public')));

// Webhook first (raw stream needed for Stripe signature verification)
app.post('/api/webhooks/stripe', express.raw({type: 'application/json'}), webhook);

// JSON parser for other routes
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ limit: '2mb', extended: true }));

// Routes
app.get('/api', index);
app.get('/api/config', config);
app.post('/api/create-checkout-session', checkout);
app.post('/api/create-portal-session', portal);
app.post('/api/verify-subscription', verify);
app.get('/api/payment-success', paymentSuccess);
app.post('/api/cancel-subscription', cancelSub);
app.post('/api/register', register);
app.post('/api/sync-login', syncLogin);
app.get('/api/profiles', profiles);
app.post('/api/profiles', profiles);
app.patch('/api/profiles', profiles);
app.delete('/api/profiles', profiles);
app.post('/api/test-connection', testConnection);

// Admin routes
app.get('/api/admin/stats', adminStats);
app.get('/api/admin/users', adminUsers);
app.post('/api/admin/set-admin', adminSetAdmin);
app.post('/api/admin/override-subscription', adminOverride);
app.post('/api/admin/disable-user', adminDisable);
app.get('/api/admin/system', adminSystem);
app.post('/api/admin/clear-expired', adminClearExp);

// Redirect root → login
app.get('/', (req, res) => res.redirect('/login.html'));

// 404 handler
app.use((req, res) => {
  // For HTML page requests fall back to index; for API return JSON
  if (req.accepts('html') && !req.path.startsWith('/api')) {
    return res.redirect('/login.html');
  }
  res.status(404).json({ error: 'Not found' });
});

// Error handler
app.use((err, req, res, next) => {
  console.error('Server error:', err);
  res.status(500).json({ error: err.message || 'Internal server error' });
});

app.listen(port, () => {
  console.log(`✓ Local API running on http://localhost:${port}`);
  console.log(`✓ Test health: curl http://localhost:${port}/api`);
  console.log(`✓ No Vercel account required`);
});

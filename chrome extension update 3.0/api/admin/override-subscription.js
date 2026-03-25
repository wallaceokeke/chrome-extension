/**
 * POST /api/admin/override-subscription
 * Manually set a user's subscription plan/status — admin only
 * Body: { uid, plan, status }
 */
const corsMiddleware  = require('../../lib/cors');
const { authMiddleware, adminMiddleware } = require('../../lib/auth');
const { db } = require('../../lib/firebase');
const admin = require('firebase-admin');

async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const { uid, plan, status } = req.body || {};
  if (!uid) return res.status(400).json({ error: 'uid is required' });

  const validPlans   = ['free', 'pro', 'premium'];
  const validStatuses = ['active', 'trialing', 'cancelled', 'none', 'past_due', 'paused'];

  if (plan && !validPlans.includes(plan)) return res.status(400).json({ error: 'Invalid plan' });
  if (status && !validStatuses.includes(status)) return res.status(400).json({ error: 'Invalid status' });

  try {
    const maxLiveAccounts = plan === 'premium' ? 5 : plan === 'pro' ? 1 : 0;

    await db.collection('users').doc(uid).update({
      'subscription.plan':          plan || 'free',
      'subscription.status':        status || 'active',
      'settings.maxLiveAccounts':   maxLiveAccounts,
      'settings.demoMode':          !['active', 'trialing'].includes(status || 'active'),
      'subscription.overriddenBy':  req.user.uid,
      'subscription.overriddenAt':  admin.firestore.FieldValue.serverTimestamp()
    });

    // Log action
    await db.collection('admin_logs').add({
      action:      'override_subscription',
      targetUid:   uid,
      newPlan:     plan,
      newStatus:   status,
      performedBy: req.user.uid,
      timestamp:   admin.firestore.FieldValue.serverTimestamp()
    });

    res.status(200).json({ success: true, message: `Subscription overridden for ${uid}` });
  } catch (err) {
    console.error('Override subscription error:', err);
    res.status(500).json({ error: err.message });
  }
}

module.exports = (req, res) => corsMiddleware(authMiddleware(adminMiddleware(handler)))(req, res);

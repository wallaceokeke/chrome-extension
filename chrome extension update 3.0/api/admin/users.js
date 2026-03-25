/**
 * GET  /api/admin/users    — list all users
 * POST /api/admin/users    — (future: bulk actions)
 */
const corsMiddleware  = require('../../lib/cors');
const { authMiddleware, adminMiddleware } = require('../../lib/auth');
const { db } = require('../../lib/firebase');
const admin = require('firebase-admin');

async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });

  try {
    // Get all users from Firestore
    const snap = await db.collection('users').orderBy('createdAt', 'desc').get();

    // Also get Firebase Auth users for last login time & disabled status
    let authUsersMap = {};
    try {
      const listResult = await admin.auth().listUsers(1000);
      listResult.users.forEach(u => {
        authUsersMap[u.uid] = {
          disabled:    u.disabled,
          lastLoginAt: u.metadata?.lastSignInTime ? new Date(u.metadata.lastSignInTime).getTime() : null,
          isAdmin:     u.customClaims?.admin === true
        };
      });
    } catch (authErr) {
      console.warn('Could not list auth users:', authErr.message);
    }

    const users = snap.docs.map(d => {
      const data   = d.data();
      const auth   = authUsersMap[d.id] || {};
      const sub    = data.subscription || {};

      // Normalize createdAt to ISO string for JSON
      const createdAt = data.createdAt?.toDate ? data.createdAt.toDate().toISOString() : (data.createdAt || null);

      return {
        uid:         d.id,
        email:       data.email || '',
        displayName: data.displayName || null,
        createdAt,
        subscription: {
          plan:               sub.plan   || null,
          status:             sub.status || 'none',
          stripeCustomerId:   sub.stripeCustomerId || null,
          stripeSubscriptionId: sub.stripeSubscriptionId || null,
          currentPeriodEnd:   sub.currentPeriodEnd || null,
          cancelAtPeriodEnd:  sub.cancelAtPeriodEnd || false
        },
        profileCount: 0, // could query sub-collections if needed
        disabled:    auth.disabled || false,
        lastLoginAt: auth.lastLoginAt || null,
        isAdmin:     auth.isAdmin    || false
      };
    });

    res.status(200).json({ users, total: users.length });
  } catch (err) {
    console.error('Admin users error:', err);
    res.status(500).json({ error: err.message });
  }
}

module.exports = (req, res) => corsMiddleware(authMiddleware(adminMiddleware(handler)))(req, res);

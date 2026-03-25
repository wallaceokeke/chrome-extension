const corsMiddleware = require('../lib/cors');
const { authMiddleware } = require('../lib/auth');
const { getUser, createUser } = require('../lib/firebase');
const admin = require('firebase-admin');

/**
 * POST /api/sync-login
 * Sync login event - update last login, return user data & subscription status
 */
async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const { uid, email } = req.user;
    const db = admin.firestore();

    // Get or create user
    let user = await getUser(uid);
    
    if (!user) {
      // First time login (possibly registered via Auth but no Firestore doc)
      await createUser(uid, email);
      user = await getUser(uid);
    }

    // Update last login
    await db.collection('users').doc(uid).update({
      lastLoginAt: admin.firestore.FieldValue.serverTimestamp(),
      email: email // Keep email in sync
    });

    // Return user data with subscription info
    return res.status(200).json({
      user: {
        uid,
        email,
        username: user.username || user.displayName || email.split('@')[0],
        createdAt: user.createdAt,
        lastLoginAt: new Date().toISOString()
      },
      subscription: user.subscription || {
        status: 'none',
        plan: null
      },
      settings: user.settings || {
        maxLiveAccounts: 0,
        demoMode: true
      }
    });

  } catch (error) {
    console.error('Sync login error:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

module.exports = corsMiddleware(authMiddleware(handler));

/**
 * POST /api/admin/set-admin
 * Grant or revoke admin custom claim for a user
 * Body: { emailOrUid: string, isAdmin: boolean }
 */
const corsMiddleware  = require('../../lib/cors');
const { authMiddleware, adminMiddleware } = require('../../lib/auth');
const { db } = require('../../lib/firebase');
const admin = require('firebase-admin');

async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const { emailOrUid, isAdmin = true } = req.body || {};
  if (!emailOrUid) return res.status(400).json({ error: 'emailOrUid is required' });

  try {
    let uid;

    // Resolve by email or UID
    if (emailOrUid.includes('@')) {
      const userRecord = await admin.auth().getUserByEmail(emailOrUid);
      uid = userRecord.uid;
    } else {
      const userRecord = await admin.auth().getUser(emailOrUid);
      uid = userRecord.uid;
    }

    // Prevent self-demotion
    if (uid === req.user.uid && !isAdmin) {
      return res.status(400).json({ error: 'You cannot remove your own admin access' });
    }

    // Set custom claim
    await admin.auth().setCustomUserClaims(uid, { admin: Boolean(isAdmin) });

    // Log to Firestore
    await db.collection('admin_logs').add({
      action:      isAdmin ? 'grant_admin' : 'revoke_admin',
      targetUid:   uid,
      performedBy: req.user.uid,
      timestamp:   admin.firestore.FieldValue.serverTimestamp()
    });

    res.status(200).json({
      success: true,
      message: isAdmin
        ? `Admin access granted to ${emailOrUid}`
        : `Admin access revoked from ${emailOrUid}`
    });
  } catch (err) {
    console.error('Set admin error:', err);
    if (err.code === 'auth/user-not-found') {
      return res.status(404).json({ error: 'User not found' });
    }
    res.status(500).json({ error: err.message });
  }
}

module.exports = (req, res) => corsMiddleware(authMiddleware(adminMiddleware(handler)))(req, res);

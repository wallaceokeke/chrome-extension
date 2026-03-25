/**
 * POST /api/admin/disable-user
 * Enable or disable a Firebase Auth user — admin only
 * Body: { uid, disable? }  (disable defaults to true)
 */
const corsMiddleware  = require('../../lib/cors');
const { authMiddleware, adminMiddleware } = require('../../lib/auth');
const { db } = require('../../lib/firebase');
const admin = require('firebase-admin');

async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const { uid, disable = true } = req.body || {};
  if (!uid) return res.status(400).json({ error: 'uid is required' });

  if (uid === req.user.uid) {
    return res.status(400).json({ error: 'You cannot disable your own account' });
  }

  try {
    await admin.auth().updateUser(uid, { disabled: Boolean(disable) });

    await db.collection('admin_logs').add({
      action:      disable ? 'disable_user' : 'enable_user',
      targetUid:   uid,
      performedBy: req.user.uid,
      timestamp:   admin.firestore.FieldValue.serverTimestamp()
    });

    res.status(200).json({
      success: true,
      message: `User ${disable ? 'disabled' : 'enabled'}: ${uid}`
    });
  } catch (err) {
    console.error('Disable user error:', err);
    res.status(500).json({ error: err.message });
  }
}

module.exports = (req, res) => corsMiddleware(authMiddleware(adminMiddleware(handler)))(req, res);

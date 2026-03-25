/**
 * POST /api/admin/clear-expired
 * Clears expired/cancelled subscriptions older than 60 days — admin only
 */
const corsMiddleware  = require('../../lib/cors');
const { authMiddleware, adminMiddleware } = require('../../lib/auth');
const { db } = require('../../lib/firebase');
const admin = require('firebase-admin');

async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const sixtyDaysAgo = new Date(Date.now() - 60 * 24 * 60 * 60 * 1000);

  try {
    const snap = await db.collection('users')
      .where('subscription.status', 'in', ['cancelled', 'expired'])
      .get();

    let count = 0;
    const batch = db.batch();

    snap.docs.forEach(doc => {
      const sub = doc.data().subscription || {};
      const cancelledAt = sub.cancelledAt?.toDate ? sub.cancelledAt.toDate() : null;
      if (cancelledAt && cancelledAt < sixtyDaysAgo) {
        batch.update(doc.ref, {
          'subscription.status': 'none',
          'subscription.plan':   null,
          'subscription.stripeSubscriptionId': null,
          'subscription.cleaned': true,
          'subscription.cleanedAt': admin.firestore.FieldValue.serverTimestamp()
        });
        count++;
      }
    });

    if (count > 0) await batch.commit();

    await db.collection('admin_logs').add({
      action:      'clear_expired_subs',
      count,
      performedBy: req.user.uid,
      timestamp:   admin.firestore.FieldValue.serverTimestamp()
    });

    res.status(200).json({ success: true, count });
  } catch (err) {
    console.error('Clear expired error:', err);
    res.status(500).json({ error: err.message });
  }
}

module.exports = (req, res) => corsMiddleware(authMiddleware(adminMiddleware(handler)))(req, res);

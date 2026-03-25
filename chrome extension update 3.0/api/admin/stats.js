/**
 * GET /api/admin/stats
 * Platform-wide statistics — admin only
 */
const corsMiddleware  = require('../../lib/cors');
const { authMiddleware, adminMiddleware } = require('../../lib/auth');
const { db } = require('../../lib/firebase');

async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });

  try {
    const usersSnap = await db.collection('users').get();
    const users = usersSnap.docs.map(d => ({ id: d.id, ...d.data() }));

    const now     = Date.now();
    const week    = 7 * 24 * 60 * 60 * 1000;
    const weekAgo = now - week;

    let totalUsers   = users.length;
    let proSubs      = 0;
    let premiumSubs  = 0;
    let cancelledSubs = 0;
    let newUsers7d   = 0;
    const recentSignups = [];

    users.forEach(u => {
      const sub    = u.subscription || {};
      const plan   = sub.plan;
      const status = sub.status;
      const isActive = ['active', 'trialing'].includes(status);

      if (plan === 'pro'     && isActive) proSubs++;
      if (plan === 'premium' && isActive) premiumSubs++;
      if (status === 'cancelled') cancelledSubs++;

      // Check if created in last 7 days
      const createdAtTs = u.createdAt?.toMillis ? u.createdAt.toMillis() : (u.createdAt || 0);
      if (createdAtTs > weekAgo) {
        newUsers7d++;
        recentSignups.push({
          email:       u.email,
          displayName: u.displayName || null,
          createdAt:   u.createdAt,
          subscription: sub
        });
      }
    });

    const activeSubs = proSubs + premiumSubs;
    const freeUsers  = totalUsers - activeSubs;

    // Sort recent signups newest first
    recentSignups.sort((a, b) => {
      const ta = a.createdAt?.toMillis ? a.createdAt.toMillis() : 0;
      const tb = b.createdAt?.toMillis ? b.createdAt.toMillis() : 0;
      return tb - ta;
    });

    res.status(200).json({
      totalUsers,
      activeSubs,
      proSubs,
      premiumSubs,
      cancelledSubs,
      freeUsers,
      newUsers7d,
      recentSignups: recentSignups.slice(0, 10)
    });
  } catch (err) {
    console.error('Admin stats error:', err);
    res.status(500).json({ error: err.message });
  }
}

module.exports = (req, res) => corsMiddleware(authMiddleware(adminMiddleware(handler)))(req, res);

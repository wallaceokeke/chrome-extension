const corsMiddleware = require('../lib/cors');
const { createPortalSession } = require('../lib/stripe');
const { getUser } = require('../lib/firebase');
const { verifyToken } = require('../lib/auth');

async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    // Get userId from auth token or body
    let userId = req.body.userId;
    if (!userId) {
      try {
        const decoded = await verifyToken(req);
        userId = decoded?.uid;
      } catch (_) {}
    }

    if (!userId) {
      return res.status(400).json({ error: 'User ID is required' });
    }

    // Get user from Firebase
    const user = await getUser(userId);
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    if (!user.subscription?.stripeCustomerId) {
      return res.status(400).json({ error: 'No subscription found for this user' });
    }

    // Create portal session
    const returnUrl = req.body.returnUrl || process.env.CANCEL_URL;
    const session = await createPortalSession(user.subscription.stripeCustomerId, returnUrl);

    res.status(200).json({
      url: session.url
    });

  } catch (error) {
    console.error('Create portal session error:', error);
    res.status(500).json({ error: error.message });
  }
}

module.exports = corsMiddleware(handler);

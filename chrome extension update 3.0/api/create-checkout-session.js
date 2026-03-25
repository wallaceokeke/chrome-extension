const corsMiddleware = require('../lib/cors');
const { getOrCreateCustomer, createCheckoutSession } = require('../lib/stripe');
const { createUser, getUser, getUserByEmail } = require('../lib/firebase');
const { verifyToken } = require('../lib/auth');

// Normalise plan aliases coming from different clients
function normalisePlan(raw) {
  if (!raw) return null;
  const p = raw.toLowerCase().replace(/_monthly$/, '');
  if (p === 'pro') return 'pro';
  if (p === 'premium' || p === 'super_pro') return 'premium';
  return null;
}

async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    // Try to get userId from auth token first, then from body
    let authUserId = null;
    let authEmail = null;
    try {
      const decoded = await verifyToken(req);
      if (decoded) {
        authUserId = decoded.uid;
        authEmail = decoded.email;
      }
    } catch (_) { /* optional auth */ }

    const { email: bodyEmail, plan: rawPlan, userId: bodyUserId, successUrl, cancelUrl } = req.body;
    const email = bodyEmail || authEmail;
    const plan = normalisePlan(rawPlan);
    const requestedUserId = bodyUserId || authUserId;

    if (!email || !plan) {
      return res.status(400).json({ error: 'Email and plan are required' });
    }

    if (!['pro', 'premium'].includes(plan)) {
      return res.status(400).json({ error: 'Invalid plan. Must be "pro" or "premium"' });
    }

    // Generate userId if not provided
    const finalUserId = requestedUserId || `user_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;

    // Get or create user in Firebase
    let user = await getUserByEmail(email);
    if (!user) {
      await createUser(finalUserId, email);
      user = { id: finalUserId, email };
    }

    // Get or create Stripe customer
    const customer = await getOrCreateCustomer(email, user.id);

    // Create checkout session (forward optional URL overrides)
    const session = await createCheckoutSession(customer.id, plan, user.id, {
      successUrl: successUrl || undefined,
      cancelUrl: cancelUrl || undefined
    });

    res.status(200).json({
      sessionId: session.id,
      url: session.url,
      userId: user.id
    });

  } catch (error) {
    console.error('Create checkout session error:', error);
    res.status(500).json({ error: error.message });
  }
}

module.exports = corsMiddleware(handler);

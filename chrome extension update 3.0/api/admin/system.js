/**
 * GET /api/admin/system
 * Server health + environment status — admin only
 */
const corsMiddleware  = require('../../lib/cors');
const { authMiddleware, adminMiddleware } = require('../../lib/auth');
const { db } = require('../../lib/firebase');

async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });

  // Test Firebase
  let firebaseOk = false;
  try {
    await db.collection('_health').doc('ping').get();
    firebaseOk = true;
  } catch (_) {}

  // Test Stripe keys present
  const stripeKey = process.env.STRIPE_SECRET_KEY || '';
  const stripeOk  = stripeKey.length > 10;

  // Required env vars
  const envVars = {
    FIREBASE_PROJECT_ID:    !!process.env.FIREBASE_PROJECT_ID,
    FIREBASE_CLIENT_EMAIL:  !!process.env.FIREBASE_CLIENT_EMAIL,
    FIREBASE_PRIVATE_KEY:   !!process.env.FIREBASE_PRIVATE_KEY,
    FIREBASE_WEB_API_KEY:   !!process.env.FIREBASE_WEB_API_KEY,
    STRIPE_SECRET_KEY:      !!process.env.STRIPE_SECRET_KEY,
    STRIPE_WEBHOOK_SECRET:  !!process.env.STRIPE_WEBHOOK_SECRET,
    STRIPE_PRO_PRICE_ID:    !!process.env.STRIPE_PRO_PRICE_ID,
    STRIPE_PREMIUM_PRICE_ID: !!process.env.STRIPE_PREMIUM_PRICE_ID
  };

  res.status(200).json({
    nodeVersion:    process.version,
    firebaseProject: process.env.FIREBASE_PROJECT_ID || 'not set',
    stripeMode:     stripeKey.startsWith('sk_test') ? 'Test' : stripeKey.startsWith('sk_live') ? 'Live' : 'Not configured',
    uptime:         Math.floor(process.uptime()),
    firebaseOk,
    stripeOk,
    envVars
  });
}

module.exports = (req, res) => corsMiddleware(authMiddleware(adminMiddleware(handler)))(req, res);

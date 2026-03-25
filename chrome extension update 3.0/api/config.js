/**
 * GET /api/config
 * Returns public Firebase config + Stripe publishable key for the web dashboard
 */
function handler(req, res) {
  res.status(200).json({
    apiKey:     process.env.FIREBASE_WEB_API_KEY     || process.env.FIREBASE_API_KEY || '',
    authDomain: process.env.FIREBASE_AUTH_DOMAIN     || `${process.env.FIREBASE_PROJECT_ID}.firebaseapp.com`,
    projectId:  process.env.FIREBASE_PROJECT_ID      || '',
    storageBucket: process.env.FIREBASE_STORAGE_BUCKET || `${process.env.FIREBASE_PROJECT_ID}.appspot.com`,
    messagingSenderId: process.env.FIREBASE_MESSAGING_SENDER_ID || '',
    appId:      process.env.FIREBASE_WEB_APP_ID      || '',
    stripePublishableKey: process.env.STRIPE_PUBLISHABLE_KEY || ''
  });
}

module.exports = handler;

const admin = require('firebase-admin');

// Set gRPC environment variables for OpenSSL compatibility
// This fixes the "DECODER routines::unsupported" error on newer Node.js versions
process.env.GRPC_SSL_CIPHER_SUITES = 'HIGH+ECDSA';

// Initialize Firebase Admin SDK
if (!admin.apps.length) {
  let privateKey = process.env.FIREBASE_PRIVATE_KEY || '';
  
  // Remove surrounding quotes if present (from .env parsing)
  if ((privateKey.startsWith('"') && privateKey.endsWith('"')) ||
      (privateKey.startsWith("'") && privateKey.endsWith("'"))) {
    privateKey = privateKey.slice(1, -1);
  }
  
  // Handle both formats: with literal \n or already with newlines
  if (privateKey.includes('\\n')) {
    // Has escaped newlines - replace them
    privateKey = privateKey.replace(/\\n/g, '\n');
  }
  
  // Remove any trailing comma (common copy-paste error)
  privateKey = privateKey.replace(/,\s*$/, '');
  
  // Trim whitespace
  privateKey = privateKey.trim();
  
  // Validate the key format
  if (!privateKey.startsWith('-----BEGIN PRIVATE KEY-----') || 
      !privateKey.includes('-----END PRIVATE KEY-----')) {
    console.error('Invalid Firebase private key format. Key should start with "-----BEGIN PRIVATE KEY-----"');
    console.error('Key preview:', privateKey.substring(0, 50) + '...');
  }

  try {
    admin.initializeApp({
      credential: admin.credential.cert({
        projectId: process.env.FIREBASE_PROJECT_ID,
        clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
        privateKey: privateKey
      })
    });
    console.log('Firebase Admin initialized successfully');
  } catch (err) {
    console.error('Firebase initialization error:', err.message);
    throw err;
  }
}

const db = admin.firestore();

// User Functions
async function createUser(userId, email) {
  const userRef = db.collection('users').doc(userId);
  const userData = {
    email,
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
    subscription: {
      status: 'none',
      plan: null,
      stripeCustomerId: null,
      stripeSubscriptionId: null,
      currentPeriodEnd: null,
      cancelAtPeriodEnd: false
    },
    settings: {
      maxLiveAccounts: 0,
      demoMode: true
    }
  };
  
  await userRef.set(userData, { merge: true });
  return userData;
}

async function getUser(userId) {
  const userRef = db.collection('users').doc(userId);
  const doc = await userRef.get();
  return doc.exists ? doc.data() : null;
}

async function getUserByEmail(email) {
  const snapshot = await db.collection('users')
    .where('email', '==', email)
    .limit(1)
    .get();
  
  if (snapshot.empty) return null;
  return { id: snapshot.docs[0].id, ...snapshot.docs[0].data() };
}

async function getUserByStripeCustomerId(customerId) {
  const snapshot = await db.collection('users')
    .where('subscription.stripeCustomerId', '==', customerId)
    .limit(1)
    .get();
  
  if (snapshot.empty) return null;
  return { id: snapshot.docs[0].id, ...snapshot.docs[0].data() };
}

async function updateUserSubscription(userId, subscriptionData) {
  const userRef = db.collection('users').doc(userId);
  await userRef.update({
    'subscription.status': subscriptionData.status,
    'subscription.plan': subscriptionData.plan,
    'subscription.stripeCustomerId': subscriptionData.stripeCustomerId,
    'subscription.stripeSubscriptionId': subscriptionData.stripeSubscriptionId,
    'subscription.currentPeriodEnd': subscriptionData.currentPeriodEnd,
    'subscription.cancelAtPeriodEnd': subscriptionData.cancelAtPeriodEnd || false,
    'settings.maxLiveAccounts': subscriptionData.plan === 'premium' ? 5 : (subscriptionData.plan === 'pro' ? 1 : 0),
    'settings.demoMode': subscriptionData.status !== 'active' && subscriptionData.status !== 'trialing'
  });
}

async function recordPaymentFailure(userId, failureData) {
  const userRef = db.collection('users').doc(userId);
  await userRef.update({
    'subscription.status': 'past_due',
    'subscription.paymentFailure': {
      count: admin.firestore.FieldValue.increment(1),
      lastAttempt: admin.firestore.FieldValue.serverTimestamp(),
      reason: failureData.reason
    }
  });
}

async function cancelSubscription(userId) {
  const userRef = db.collection('users').doc(userId);
  await userRef.update({
    'subscription.status': 'cancelled',
    'subscription.cancelledAt': admin.firestore.FieldValue.serverTimestamp(),
    'subscription.dataRetentionEnds': new Date(Date.now() + 30 * 24 * 60 * 60 * 1000), // 30 days
    'settings.demoMode': true
  });
}

async function pauseSubscription(userId) {
  const userRef = db.collection('users').doc(userId);
  await userRef.update({
    'subscription.status': 'paused',
    'subscription.pausedAt': admin.firestore.FieldValue.serverTimestamp()
  });
}

// Subscription Log Functions
async function logSubscriptionEvent(userId, event) {
  await db.collection('subscription_logs').add({
    userId,
    event: event.type,
    data: event.data,
    timestamp: admin.firestore.FieldValue.serverTimestamp()
  });
}

module.exports = {
  db,
  createUser,
  getUser,
  getUserByEmail,
  getUserByStripeCustomerId,
  updateUserSubscription,
  recordPaymentFailure,
  cancelSubscription,
  pauseSubscription,
  logSubscriptionEvent
};

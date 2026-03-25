const admin = require('firebase-admin');

// Ensure Firebase Admin is initialized (from firebase.js)
require('./firebase');

/**
 * Verify Firebase ID token from Authorization header
 * Returns the decoded token (contains uid, email, etc.)
 */
async function verifyToken(req) {
  const authHeader = req.headers.authorization;
  
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    throw new Error('Missing or invalid Authorization header');
  }
  
  const idToken = authHeader.split('Bearer ')[1];
  
  if (!idToken) {
    throw new Error('No token provided');
  }
  
  try {
    const decodedToken = await admin.auth().verifyIdToken(idToken);
    return decodedToken;
  } catch (error) {
    console.error('Token verification failed:', error.message);
    throw new Error('Invalid or expired token');
  }
}

/**
 * Auth middleware - attaches user info to req.user
 * Usage: wrap your handler with authMiddleware
 */
function authMiddleware(handler) {
  return async (req, res) => {
    try {
      req.user = await verifyToken(req);
      return handler(req, res);
    } catch (error) {
      return res.status(401).json({ 
        error: 'Unauthorized', 
        message: error.message 
      });
    }
  };
}

/**
 * Admin middleware - ensures the auth user has admin custom claim
 * Must be used AFTER authMiddleware (requires req.user)
 */
function adminMiddleware(handler) {
  return async (req, res) => {
    try {
      if (!req.user) {
        return res.status(401).json({ error: 'Unauthorized' });
      }
      // Fetch fresh token result to check custom claims
      const userRecord = await admin.auth().getUser(req.user.uid);
      if (!userRecord.customClaims?.admin) {
        return res.status(403).json({ error: 'Forbidden: Admin access required' });
      }
      return handler(req, res);
    } catch (err) {
      return res.status(403).json({ error: err.message });
    }
  };
}

module.exports = { verifyToken, authMiddleware, adminMiddleware };

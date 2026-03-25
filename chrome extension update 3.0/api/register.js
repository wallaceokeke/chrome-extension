const corsMiddleware = require('../lib/cors');
const { authMiddleware } = require('../lib/auth');
const { createUser, getUser } = require('../lib/firebase');

/**
 * POST /api/register
 * Create user document in Firestore after Firebase Auth registration
 * Body: { username }
 */
async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const { uid, email } = req.user;
    const { username } = req.body || {};

    if (!username || username.trim().length < 2) {
      return res.status(400).json({ error: 'Username is required (min 2 characters)' });
    }

    // Check if user already exists
    const existing = await getUser(uid);
    if (existing) {
      return res.status(200).json({ 
        message: 'User already exists', 
        user: { uid, email, username: existing.username || username } 
      });
    }

    // Create user document
    await createUser(uid, email);

    // Update with username
    const admin = require('firebase-admin');
    const db = admin.firestore();
    await db.collection('users').doc(uid).update({
      username: username.trim(),
      displayName: username.trim()
    });

    return res.status(201).json({
      message: 'User registered successfully',
      user: { uid, email, username: username.trim() }
    });

  } catch (error) {
    console.error('Registration error:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

module.exports = corsMiddleware(authMiddleware(handler));

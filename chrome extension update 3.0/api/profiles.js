const corsMiddleware = require('../lib/cors');
const { authMiddleware } = require('../lib/auth');
const { getUser, db } = require('../lib/firebase');
const { encrypt, decrypt, maskApiKey } = require('../lib/encryption');
const admin = require('firebase-admin');

const MAX_PROFILES = 5;

/**
 * /api/profiles
 * GET    - List user's profiles (with masked API keys)
 * POST   - Create/update a profile (with API keys)
 * PATCH  - Toggle profile enabled/disabled
 * DELETE - Delete a profile (via query param ?id=xxx)
 */
async function handler(req, res) {
  const { uid } = req.user;

  switch (req.method) {
    case 'GET':
      return handleGet(req, res, uid);
    case 'POST':
      return handlePost(req, res, uid);
    case 'PATCH':
      return handlePatch(req, res, uid);
    case 'DELETE':
      return handleDelete(req, res, uid);
    default:
      return res.status(405).json({ error: 'Method not allowed' });
  }
}

/**
 * GET /api/profiles - List profiles with masked API keys
 * Query param: ?includeKeys=true to get decrypted keys (for extension sync)
 */
async function handleGet(req, res, uid) {
  try {
    const includeKeys = req.query?.includeKeys === 'true';
    const snapshot = await db.collection('users').doc(uid)
      .collection('profiles').orderBy('createdAt', 'desc').get();
    
    const profiles = snapshot.docs.map(doc => {
      const data = doc.data();
      const profile = {
        id: doc.id,
        name: data.name,
        type: data.type,
        enabled: data.enabled !== false, // default true for backward compat
        createdAt: data.createdAt,
        updatedAt: data.updatedAt,
        hasApiKey: !!data.apiKeyEncrypted,
        hasSecretKey: !!data.secretKeyEncrypted
      };
      
      if (includeKeys) {
        // Decrypt and return full keys (for extension sync only)
        profile.apiKey = decrypt(data.apiKeyEncrypted) || '';
        profile.secretKey = decrypt(data.secretKeyEncrypted) || '';
      } else {
        // Return masked keys for display
        const decryptedApiKey = decrypt(data.apiKeyEncrypted);
        profile.apiKeyMasked = maskApiKey(decryptedApiKey);
      }
      
      return profile;
    });

    return res.status(200).json({ profiles });
  } catch (error) {
    console.error('Get profiles error:', error);
    return res.status(500).json({ error: 'Failed to fetch profiles' });
  }
}

/**
 * POST /api/profiles - Create or update profile with API keys
 * Body: { id?, name, type, apiKey?, secretKey? }
 * API keys are encrypted before storage
 */
async function handlePost(req, res, uid) {
  try {
    const { id, name, type, apiKey, secretKey } = req.body || {};

    if (!name || name.trim().length < 1) {
      return res.status(400).json({ error: 'Profile name is required' });
    }

    if (!['testnet', 'live'].includes(type)) {
      return res.status(400).json({ error: 'Invalid profile type' });
    }

    // Check live account permission
    if (type === 'live') {
      const user = await getUser(uid);
      const status = user?.subscription?.status;
      if (!user || !['active', 'trialing'].includes(status)) {
        return res.status(403).json({ error: 'Live trading requires an active subscription' });
      }
    }

    const profilesRef = db.collection('users').doc(uid).collection('profiles');

    // Prepare profile data
    const profileData = {
      name: name.trim(),
      type,
      enabled: true,
      updatedAt: admin.firestore.FieldValue.serverTimestamp()
    };

    // Encrypt API keys if provided
    if (apiKey) {
      profileData.apiKeyEncrypted = encrypt(apiKey);
    }
    if (secretKey) {
      profileData.secretKeyEncrypted = encrypt(secretKey);
    }

    if (id) {
      // Update existing
      const docRef = profilesRef.doc(id);
      const doc = await docRef.get();
      
      if (!doc.exists) {
        return res.status(404).json({ error: 'Profile not found' });
      }

      await docRef.update(profileData);

      return res.status(200).json({ 
        message: 'Profile updated', 
        profile: { id, name: name.trim(), type, hasApiKey: !!apiKey, hasSecretKey: !!secretKey } 
      });
    } else {
      // Create new - check limit
      const countSnapshot = await profilesRef.get();
      if (countSnapshot.size >= MAX_PROFILES) {
        return res.status(400).json({ error: `Maximum ${MAX_PROFILES} profiles allowed` });
      }

      // Add creation timestamp
      profileData.createdAt = admin.firestore.FieldValue.serverTimestamp();
      
      const newRef = await profilesRef.add(profileData);

      return res.status(201).json({ 
        message: 'Profile created', 
        profile: { id: newRef.id, name: name.trim(), type, enabled: true, hasApiKey: !!apiKey, hasSecretKey: !!secretKey } 
      });
    }
  } catch (error) {
    console.error('Save profile error:', error.message, error.code || '');
    return res.status(500).json({ error: 'Failed to save profile', detail: error.message });
  }
}

/**
 * PATCH /api/profiles - Toggle profile enabled/disabled
 * Body: { id, enabled: true|false }
 */
async function handlePatch(req, res, uid) {
  try {
    const { id, enabled } = req.body || {};
    
    if (!id) {
      return res.status(400).json({ error: 'Profile ID is required' });
    }
    if (typeof enabled !== 'boolean') {
      return res.status(400).json({ error: 'enabled must be a boolean' });
    }
    
    const docRef = db.collection('users').doc(uid).collection('profiles').doc(id);
    const doc = await docRef.get();
    
    if (!doc.exists) {
      return res.status(404).json({ error: 'Profile not found' });
    }
    
    await docRef.update({
      enabled,
      updatedAt: admin.firestore.FieldValue.serverTimestamp()
    });
    
    return res.status(200).json({ message: `Profile ${enabled ? 'enabled' : 'disabled'}`, id, enabled });
  } catch (error) {
    console.error('Toggle profile error:', error);
    return res.status(500).json({ error: 'Failed to toggle profile' });
  }
}

/**
 * DELETE /api/profiles?id=xxx - Delete a profile
 */
async function handleDelete(req, res, uid) {
  try {
    const profileId = req.query?.id;
    
    if (!profileId) {
      return res.status(400).json({ error: 'Profile ID is required' });
    }

    const docRef = db.collection('users').doc(uid).collection('profiles').doc(profileId);
    const doc = await docRef.get();
    
    if (!doc.exists) {
      return res.status(404).json({ error: 'Profile not found' });
    }

    await docRef.delete();

    return res.status(200).json({ message: 'Profile deleted' });
  } catch (error) {
    console.error('Delete profile error:', error);
    return res.status(500).json({ error: 'Failed to delete profile' });
  }
}

module.exports = corsMiddleware(authMiddleware(handler));

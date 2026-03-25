/**
 * Encryption utilities for sensitive data storage
 * Uses AES-256-GCM for secure encryption
 */

const crypto = require('crypto');

// Encryption key derived from environment variable or Firebase project ID
const getEncryptionKey = () => {
  const secret = process.env.ENCRYPTION_SECRET || process.env.FIREBASE_PROJECT_ID || 'default-key';
  // Derive a 32-byte key using SHA-256
  return crypto.createHash('sha256').update(secret).digest();
};

/**
 * Encrypt a string value
 * @param {string} plaintext - The value to encrypt
 * @returns {string} - Base64 encoded encrypted value (iv:authTag:ciphertext)
 */
function encrypt(plaintext) {
  if (!plaintext) return '';
  
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  
  let encrypted = cipher.update(plaintext, 'utf8', 'base64');
  encrypted += cipher.final('base64');
  const authTag = cipher.getAuthTag();
  
  // Return as: iv:authTag:ciphertext (all base64)
  return `${iv.toString('base64')}:${authTag.toString('base64')}:${encrypted}`;
}

/**
 * Decrypt a string value
 * @param {string} encryptedValue - The encrypted value (iv:authTag:ciphertext format)
 * @returns {string} - Decrypted plaintext
 */
function decrypt(encryptedValue) {
  if (!encryptedValue || !encryptedValue.includes(':')) return '';
  
  try {
    const key = getEncryptionKey();
    const parts = encryptedValue.split(':');
    if (parts.length !== 3) return '';
    
    const iv = Buffer.from(parts[0], 'base64');
    const authTag = Buffer.from(parts[1], 'base64');
    const ciphertext = parts[2];
    
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(authTag);
    
    let decrypted = decipher.update(ciphertext, 'base64', 'utf8');
    decrypted += decipher.final('utf8');
    
    return decrypted;
  } catch (err) {
    console.error('Decryption error:', err.message);
    return '';
  }
}

/**
 * Mask an API key for display (show first 8 and last 4 characters)
 * @param {string} apiKey - The API key to mask
 * @returns {string} - Masked API key
 */
function maskApiKey(apiKey) {
  if (!apiKey || apiKey.length < 16) return '****';
  return `${apiKey.substring(0, 8)}...${apiKey.substring(apiKey.length - 4)}`;
}

module.exports = {
  encrypt,
  decrypt,
  maskApiKey
};

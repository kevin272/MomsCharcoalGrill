const crypto = require('crypto');

// Fallback values that used to be hard-coded in this repo (publicly known)
const KNOWN_DEFAULTS = [
  'your-super-secret-jwt-key-change-in-production',
  'your-session-secret-change-in-production',
];

const ephemeral = {};

/**
 * Read a required secret from the environment.
 * - In production a missing or publicly known secret is fatal.
 * - In development a random per-process secret is generated so the app still
 *   runs locally; tokens/sessions simply stop working after a restart.
 */
const getSecret = (name) => {
  const value = process.env[name];

  if (value && !KNOWN_DEFAULTS.includes(value)) {
    if (value.length < 32) {
      console.warn(`⚠️  ${name} is shorter than 32 characters. Use a longer random value.`);
    }
    return value;
  }

  if (process.env.NODE_ENV === 'production') {
    throw new Error(`${name} must be set to a private random value in production`);
  }

  if (!ephemeral[name]) {
    ephemeral[name] = crypto.randomBytes(48).toString('hex');
    console.warn(`⚠️  ${name} not set. Using a random development-only value.`);
  }
  return ephemeral[name];
};

module.exports = { getSecret };

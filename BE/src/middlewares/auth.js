const jwt = require('jsonwebtoken');
const rateLimit = require('express-rate-limit');
const Admin = require('../models/admin');
const { sendError } = require('../utils/response');
const { getSecret } = require('../utils/secrets');

const JWT_SECRET = getSecret('JWT_SECRET');
const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '8h';

/**
 * Generate JWT token for admin. `v` is the admin's tokenVersion; bumping it
 * (logout, password change/reset) invalidates every token issued before.
 */
const generateToken = (admin) => {
  return jwt.sign(
    { adminId: admin._id.toString(), v: admin.tokenVersion || 0 },
    JWT_SECRET,
    { expiresIn: JWT_EXPIRES_IN, algorithm: 'HS256' }
  );
};

/**
 * Verify JWT token middleware
 */
const authenticateToken = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization || '';
    const [scheme, token] = authHeader.split(' ');

    if (scheme !== 'Bearer' || !token) {
      return sendError(res, 401, 'Access token required');
    }

    const decoded = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] });
    const admin = await Admin.findById(decoded.adminId).select('-password');

    if (!admin || !admin.isActive) {
      return sendError(res, 401, 'Invalid token');
    }

    if ((decoded.v || 0) !== (admin.tokenVersion || 0)) {
      return sendError(res, 401, 'Token has been revoked');
    }

    if (admin.isLocked) {
      return sendError(res, 401, 'Account is temporarily locked');
    }

    req.admin = admin;
    next();
  } catch (error) {
    if (error.name === 'TokenExpiredError') {
      return sendError(res, 401, 'Token expired');
    }
    return sendError(res, 401, 'Invalid token');
  }
};

/**
 * Require authentication for any request that is not a read (GET/HEAD/OPTIONS).
 * Used for content routers whose GET endpoints power the public site.
 */
const requireAuthForWrites = (req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  return authenticateToken(req, res, next);
};

/**
 * Check if admin has specific permission
 */
const requirePermission = (permission) => {
  return (req, res, next) => {
    if (!req.admin) {
      return sendError(res, 401, 'Authentication required');
    }

    if (!req.admin.hasPermission(permission)) {
      return sendError(res, 403, `Permission denied: ${permission} required`);
    }

    next();
  };
};

/**
 * Check if admin has specific role
 */
const requireRole = (roles) => {
  const allowedRoles = Array.isArray(roles) ? roles : [roles];

  return (req, res, next) => {
    if (!req.admin) {
      return sendError(res, 401, 'Authentication required');
    }

    if (!allowedRoles.includes(req.admin.role)) {
      return sendError(res, 403, `Access denied: ${allowedRoles.join(' or ')} role required`);
    }

    next();
  };
};

const limiterResponse = (message) => (req, res) => sendError(res, 429, message);

/**
 * Per-IP rate limit for login attempts (cannot be bypassed by dropping cookies).
 */
const loginRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  handler: limiterResponse('Too many login attempts. Please try again later.'),
});

/**
 * Per-IP rate limit for public form submissions (contact form, checkout).
 */
const publicSubmitRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: limiterResponse('Too many requests. Please try again later.'),
});

module.exports = {
  generateToken,
  authenticateToken,
  requireAuthForWrites,
  requirePermission,
  requireRole,
  loginRateLimit,
  publicSubmitRateLimit,
};

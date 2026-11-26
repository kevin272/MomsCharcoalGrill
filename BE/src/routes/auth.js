const express = require('express');
const router = express.Router();
const Admin = require('../models/admin');
const { generateToken, authenticateToken, loginRateLimit } = require('../middlewares/auth');
const { sendResponse, sendError, validateRequiredFields } = require('../utils/response');

const MIN_PASSWORD_LENGTH = 10;

// Admin login
router.post('/login', loginRateLimit, async (req, res) => {
  try {
    const { username, password } = req.body || {};

    // Reject non-strings (e.g. {"$ne": null}) to rule out NoSQL operator injection
    if (typeof username !== 'string' || typeof password !== 'string' || !username.trim() || !password) {
      return sendError(res, 400, 'Username and password are required');
    }

    const login = username.trim().toLowerCase();
    const admin = await Admin.findOne({ $or: [{ username: login }, { email: login }] });

    // Same response for unknown user, deactivated account and wrong password
    if (!admin || !admin.isActive) {
      return sendError(res, 401, 'Invalid credentials');
    }

    try {
      await admin.comparePassword(password);
    } catch (error) {
      return sendError(res, 401, error.message);
    }

    const token = generateToken(admin);

    sendResponse(res, {
      token,
      admin: admin.toSafeObject(),
      expiresIn: process.env.JWT_EXPIRES_IN || '8h'
    }, 'Login successful');

  } catch (error) {
    sendError(res, 500, 'Login failed', error.message);
  }
});

// Get current admin profile
router.get('/profile', authenticateToken, async (req, res) => {
  try {
    sendResponse(res, req.admin.toSafeObject(), 'Profile retrieved successfully');
  } catch (error) {
    sendError(res, 500, 'Error fetching profile', error.message);
  }
});

// Update admin profile
router.put('/profile', authenticateToken, async (req, res) => {
  try {
    const { firstName, lastName, email } = req.body;
    const allowedUpdates = { firstName, lastName, email };
    
    // Remove undefined values
    Object.keys(allowedUpdates).forEach(key => {
      if (allowedUpdates[key] === undefined) {
        delete allowedUpdates[key];
      }
    });
    
    const updatedAdmin = await Admin.findByIdAndUpdate(
      req.admin._id,
      allowedUpdates,
      { new: true, runValidators: true }
    );
    
    sendResponse(res, updatedAdmin.toSafeObject(), 'Profile updated successfully');
  } catch (error) {
    sendError(res, 400, 'Error updating profile', error.message);
  }
});

// Change password
router.put('/change-password', authenticateToken, async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;
    
    const validation = validateRequiredFields(req.body, ['currentPassword', 'newPassword']);
    if (!validation.isValid) {
      return sendError(res, 400, 'Missing required fields', validation.missingFields);
    }
    
    if (typeof newPassword !== 'string' || newPassword.length < MIN_PASSWORD_LENGTH) {
      return sendError(res, 400, `New password must be at least ${MIN_PASSWORD_LENGTH} characters long`);
    }
    
    const admin = await Admin.findById(req.admin._id);
    
    // Verify current password
    try {
      await admin.comparePassword(currentPassword);
    } catch (error) {
      return sendError(res, 401, 'Current password is incorrect');
    }
    
    // Update password and revoke all existing tokens
    admin.password = newPassword;
    admin.tokenVersion = (admin.tokenVersion || 0) + 1;
    await admin.save();

    sendResponse(res, { token: generateToken(admin) }, 'Password changed successfully');
  } catch (error) {
    sendError(res, 500, 'Error changing password', error.message);
  }
});

// Logout (client-side token removal, but we can track it)
router.post('/logout', authenticateToken, async (req, res) => {
  try {
    // Revoke every token issued to this admin
    await Admin.updateOne({ _id: req.admin._id }, { $inc: { tokenVersion: 1 } });
    sendResponse(res, null, 'Logged out successfully');
  } catch (error) {
    sendError(res, 500, 'Error during logout', error.message);
  }
});

// Verify token (useful for frontend to check if token is still valid)
router.get('/verify', authenticateToken, async (req, res) => {
  try {
    sendResponse(res, {
      valid: true,
      admin: req.admin.toSafeObject()
    }, 'Token is valid');
  } catch (error) {
    sendError(res, 500, 'Error verifying token', error.message);
  }
});

module.exports = router;
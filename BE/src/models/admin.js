const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const AdminSchema = new mongoose.Schema({
  username: {
    type: String,
    required: true,
    unique: true,
    trim: true,
    minlength: 3,
    maxlength: 50
  },
  email: {
    type: String,
    required: true,
    unique: true,
    trim: true,
    lowercase: true
  },
  password: {
    type: String,
    required: true,
    minlength: 6
  },
  firstName: {
    type: String,
    required: true,
    trim: true
  },
  lastName: {
    type: String,
    required: true,
    trim: true
  },
  role: {
    type: String,
    enum: ['super-admin', 'admin', 'editor'],
    default: 'admin'
  },
  permissions: [{
    type: String,
    enum: [
      'manage-services',
      'manage-projects', 
      'manage-team',
      'manage-gallery',
      'manage-careers',
      'manage-contacts',
      'manage-admins',
      'manage-messages',
      'view-analytics'
    ]
  }],
  avatar: {
    type: String,
    default: 'default-admin-avatar.jpg'
  },
  isActive: {
    type: Boolean,
    default: true
  },
  lastLogin: {
    type: Date
  },
  loginAttempts: {
    type: Number,
    default: 0
  },
  lockUntil: {
    type: Date
  },
  // Incremented on logout / password change to revoke previously issued JWTs
  tokenVersion: {
    type: Number,
    default: 0
  },
  passwordResetToken: String,
  passwordResetExpires: Date,
  createdAt: {
    type: Date,
    default: Date.now
  },
  updatedAt: {
    type: Date,
    default: Date.now
  }
});

// Virtual for account lock status
AdminSchema.virtual('isLocked').get(function() {
  return !!(this.lockUntil && this.lockUntil > Date.now());
});

// Pre-save middleware to hash password
AdminSchema.pre('save', async function(next) {
  // Only hash the password if it has been modified (or is new)
  if (!this.isModified('password')) return next();
  
  try {
    // Hash password with cost of 12
    const salt = await bcrypt.genSalt(12);
    this.password = await bcrypt.hash(this.password, salt);
    this.updatedAt = Date.now();
    next();
  } catch (error) {
    next(error);
  }
});

// Method to compare password
AdminSchema.methods.comparePassword = async function(candidatePassword) {
  if (this.isLocked) {
    throw new Error('Too many failed attempts. Please try again later.');
  }
  
  const isMatch = await bcrypt.compare(candidatePassword, this.password);
  
  if (!isMatch) {
    this.loginAttempts += 1;
    
    // Lock account after 10 failed attempts for 15 minutes. Kept short so an
    // attacker can't lock the real admin out for long; per-IP rate limiting
    // on the login route does the main brute-force protection.
    if (this.loginAttempts >= 10) {
      this.loginAttempts = 0;
      this.lockUntil = Date.now() + 15 * 60 * 1000;
    }
    
    await this.save();
    throw new Error('Invalid credentials');
  }
  
  // Reset login attempts on successful login
  if (this.loginAttempts > 0) {
    this.loginAttempts = 0;
    this.lockUntil = undefined;
  }
  
  this.lastLogin = Date.now();
  await this.save();
  
  return true;
};

// Method to check permissions
AdminSchema.methods.hasPermission = function(permission) {
  if (this.role === 'super-admin') return true;
  return this.permissions.includes(permission);
};

// Method to get safe admin data (without password)
AdminSchema.methods.toSafeObject = function() {
  const adminObject = this.toObject();
  delete adminObject.password;
  delete adminObject.passwordResetToken;
  delete adminObject.passwordResetExpires;
  delete adminObject.loginAttempts;
  delete adminObject.lockUntil;
  delete adminObject.tokenVersion;
  return adminObject;
};

module.exports = mongoose.model('Admin', AdminSchema);
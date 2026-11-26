const mongoose = require('mongoose');
const Admin = require("../models/admin")
require('dotenv').config();

const bcrypt = require('bcryptjs');

// Passwords that were shipped in this repo and must never be used in production
const KNOWN_DEFAULT_PASSWORDS = ['admin123456'];

/**
 * Create the initial super admin from environment variables.
 * Requires SEED_ADMIN_USERNAME, SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD.
 * Nothing is created (and no credentials are logged) if they are missing.
 */
const createDefaultAdmin = async () => {
  try {
    const existingSuperAdmin = await Admin.findOne({ role: 'super-admin' });

    if (existingSuperAdmin) {
      for (const pw of KNOWN_DEFAULT_PASSWORDS) {
        if (await bcrypt.compare(pw, existingSuperAdmin.password)) {
          console.error(
            `🚨 SECURITY: super admin "${existingSuperAdmin.username}" still uses a ` +
            'publicly known default password. Change it immediately.'
          );
        }
      }
      return;
    }

    const {
      SEED_ADMIN_USERNAME: username,
      SEED_ADMIN_EMAIL: email,
      SEED_ADMIN_PASSWORD: password,
    } = process.env;

    if (!username || !email || !password) {
      console.warn(
        '⚠️  No super admin exists. Set SEED_ADMIN_USERNAME, SEED_ADMIN_EMAIL and ' +
        'SEED_ADMIN_PASSWORD to create one, then remove them from the environment.'
      );
      return;
    }

    if (password.length < 12 || KNOWN_DEFAULT_PASSWORDS.includes(password)) {
      console.error('❌ SEED_ADMIN_PASSWORD must be at least 12 characters and not a default password.');
      return;
    }

    const defaultAdmin = new Admin({
      username,
      email,
      password,
      firstName: 'Super',
      lastName: 'Admin',
      role: 'super-admin',
      permissions: [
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
    });

    await defaultAdmin.save();
    console.log(`✅ Super admin "${username}" created from environment variables.`);
  } catch (error) {
    console.error('❌ Error creating default admin:', error.message);
  }
};

/**
 * Seed admin data
 */
const seedAdmins = async () => {
  try {
    await createDefaultAdmin();
    
    // You can add more default admins here if needed
    // const editorAdmin = new Admin({...});
    
  } catch (error) {
    console.error('❌ Error seeding admin data:', error.message);
  }
};

// Run seeding if this file is executed directly
if (require.main === module) {
  mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/company_portfolio')
    .then(async () => {
      console.log('📦 Connected to MongoDB for seeding');
      await seedAdmins();
      process.exit(0);
    })
    .catch((error) => {
      console.error('❌ MongoDB connection error:', error);
      process.exit(1);
    });
}

module.exports = { seedAdmins, createDefaultAdmin };
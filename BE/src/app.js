const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const path = require('path');
const session = require('express-session');
const helmet = require('helmet');
require('dotenv').config();

// Import auth utilities
const { createDefaultAdmin } = require('./utils/seedAdmin');
const { getSecret } = require('./utils/secrets');
const { requireAuthForWrites, authenticateToken } = require('./middlewares/auth');


// Import routes
const categoryRoutes = require('./routes/menuCategories');
const itemRoutes = require('./routes/menuItems');
const orderRoutes = require('./routes/orders');
const sauceRoutes = require('./routes/sauces');
const cateringPackagesRoutes = require('./routes/cateringPackages');
const cateringOrderRoutes = require('./routes/cateringOrders');
const settingRoutes = require('./routes/settings');

const galleryRoutes = require('./routes/gallery');
const contactRoutes = require('./routes/contact');
const authRoutes = require('./routes/auth');
const adminRoutes = require('./routes/admin');
const menuAliasRoutes = require('./routes/menu'); 
const cateringOptionRoutes = require('./routes/CateringOption');
const bannerRoutes =  require('./routes/banner');
const menuSlidesRoutes = require('./routes/menuSlide');
const noticeRoutes = require('./routes/notice');



const app = express();

// Behind a reverse proxy (nginx / Render / Netlify) so req.ip is the real client IP
// for rate limiting. Set TRUST_PROXY to the number of proxy hops in front of the app.
app.set('trust proxy', Number(process.env.TRUST_PROXY ?? 1));
app.disable('x-powered-by');

app.use(helmet({
  // This is CRITICAL for your setup. 
  // Because your frontend (Netlify) is different from your backend, 
  // we must allow "Cross-Origin" resource loading for your /uploads images.
  crossOriginResourcePolicy: { policy: "cross-origin" },
}));

// ✅ FIXED: proper CORS handling
const allowedOrigins = [
  'https://mumscharcoalgrill.netlify.app',
  'http://localhost:5173',
  'https://mumscharcoalandgrill.com.au',
  'https://www.mumscharcoalandgrill.com.au'
];

const corsOptions = {
    origin: function (origin, callback) {
      if (!origin) return callback(null, true);
      if (allowedOrigins.includes(origin)) return callback(null, true);
      return callback(new Error(`CORS blocked for origin: ${origin}`));
    },
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Origin',
      'X-Requested-With',
      'Content-Type',
      'Accept',
      'Authorization',
    ],
    credentials: true,
};

app.use(cors(corsOptions));
app.options('*', cors(corsOptions));


app.use(session({
  secret: getSecret('SESSION_SECRET'),
  resave: false,
  saveUninitialized: false,
  cookie: {
    secure: process.env.NODE_ENV === 'production',
    httpOnly: true,
    sameSite: 'lax',
    maxAge: 15 * 60 * 1000 // 15 minutes
  }
}));

app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));

// In production, never leak internal error messages (DB errors, stack details)
// to clients on 5xx responses.
if (process.env.NODE_ENV === 'production') {
  app.use((req, res, next) => {
    const json = res.json.bind(res);
    res.json = (body) => {
      if (res.statusCode >= 500 && body && typeof body === 'object') {
        body = { success: false, error: 'ServerError', message: 'Something went wrong' };
      }
      return json(body);
    };
    next();
  });
}

// Serve uploaded files
app.use('/uploads', express.static(path.join(__dirname, '../uploads')));

// Routes
app.use('/api/auth', authRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/gallery', galleryRoutes);
app.use('/api/contact', contactRoutes);
// Content routers: public reads, admin-only writes
app.use('/api/menu', requireAuthForWrites, menuAliasRoutes);
app.use('/api/menu-slides', menuSlidesRoutes);
app.use('/api/menu-categories', requireAuthForWrites, categoryRoutes);
app.use('/api/menu-items', requireAuthForWrites, itemRoutes);
app.use('/api/sauces', requireAuthForWrites, sauceRoutes);
app.use('/api/orders', orderRoutes);
app.use('/api/catering-packages', requireAuthForWrites, cateringPackagesRoutes);
// Catering orders contain customer data: admin-only for reads too
app.use('/api/catering-orders', authenticateToken, cateringOrderRoutes);
app.use('/api/settings', requireAuthForWrites, settingRoutes);
app.use('/api/catering-options', requireAuthForWrites, cateringOptionRoutes);
app.use('/api/banners', requireAuthForWrites, bannerRoutes);
app.use('/api/notices', requireAuthForWrites, noticeRoutes);



// Health check endpoint
app.get('/api/health', (req, res) => {
  res.json({ status: 'OK', timestamp: new Date().toISOString() });
});

// Serve frontend React build in production
if (process.env.NODE_ENV === 'production') {
  app.use(express.static(path.join(__dirname, '../../FE/dist')));

  app.get('*', (req, res) => {
    res.sendFile(path.join(__dirname, '../../FE/dist', 'index.html'));
  });
}

// 404 handler
app.use((req, res) => {
  res.status(404).json({ error: 'Route not found' });
});

// Global error handler
// after all routes
app.use((err, req, res, next) => {
  console.error('💥 Error:', err.name, err.message);
  const status = 400 <= (err.status || 500) && (err.status || 500) < 600 ? (err.status || 500) : 500;
  const hide = status >= 500 && process.env.NODE_ENV === 'production';
  res.status(status).json({
    error: hide ? 'ServerError' : (err.name || 'ServerError'),
    message: hide ? 'Something went wrong' : (err.message || 'Something went wrong'),
    // include details only in dev:
    ...(process.env.NODE_ENV !== 'production' && { stack: err.stack })
  });
});


// MongoDB connection & server start
const PORT = process.env.PORT || 5000;
const URL = process.env.MONGODB_URI

mongoose.connect(URL, { useNewUrlParser: true, useUnifiedTopology: true }
)
  .then(() => {
    console.log('✅ Connected to MongoDB');

    // Create default admin account
    createDefaultAdmin();

    // Start server
    app.listen(PORT, () => {
      console.log(`🚀 Server running on ${process.env.NODE_ENV} at  http://localhost:${PORT}`);
      console.log(`📊 Health check: http://localhost:${PORT}/api/health`);
      console.log(`🔐 Admin login: http://localhost:${PORT}/api/auth/login`);
    });
  })
  .catch((error) => {
    console.error('❌ MongoDB connection error:', error);
    process.exit(1);
  });



module.exports = app;

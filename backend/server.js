const path = require('path');
const { randomBytes } = require('crypto');
const express = require('express');
const session = require('express-session');
const { initDatabase, DataError } = require('../database/database');
const { sendError } = require('./utils/response');
const SQLiteSessionStore = require('./utils/sessionStore');

const authRoutes = require('./routes/authRoutes');
const surplusRoutes = require('./routes/surplusRoutes');
const canteenRoutes = require('./routes/canteenRoutes');
const centreRoutes = require('./routes/centreRoutes');
const donationRoutes = require('./routes/donationRoutes');
const adminRoutes = require('./routes/adminRoutes');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const production = process.env.NODE_ENV === 'production';
const sessionSecret = process.env.SESSION_SECRET;
if (production && (!sessionSecret || sessionSecret.length < 32)) throw new Error('Set a strong SESSION_SECRET (at least 32 characters) before deployment.');
if (production) app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use((req,res,next) => {
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('X-Frame-Options','DENY');
  res.setHeader('Referrer-Policy','strict-origin-when-cross-origin');
  if (req.path.startsWith('/api/')) res.setHeader('Cache-Control','no-store');
  next();
});

app.use(express.json());
app.use(
  session({
    secret: sessionSecret || randomBytes(32).toString('hex'),
    ...(production ? {store:new SQLiteSessionStore()} : {}),
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      secure: production,
      sameSite: 'lax',
      maxAge: 24 * 60 * 60 * 1000,
    },
  })
);

// Hosted login throttling; bounded in-memory counters for the single demo instance.
const attempts = new Map();
app.use('/api/auth/login', (req,res,next) => {
  if (!production || req.method !== 'POST') return next();
  const now = Date.now();
  const key = req.ip;
  for (const [ip,entry] of attempts) if (entry.until <= now) attempts.delete(ip);
  let entry = attempts.get(key);
  if (!entry) {
    if (attempts.size >= 5000) return sendError(res,429,'RATE_LIMITED','Please try again later.');
    entry = {count:0,until:now+15*60*1000}; attempts.set(key,entry);
  }
  if (++entry.count > 30) {
    res.setHeader('Retry-After', String(Math.ceil((entry.until-now)/1000)));
    return sendError(res,429,'RATE_LIMITED','Too many login attempts; try again later.');
  }
  next();
});
app.get('/health', (req,res) => res.status(200).json({status:'ok'}));

// API routes
app.use('/api/auth', authRoutes);
app.use('/api/surplus', surplusRoutes);
app.use('/api/canteens', canteenRoutes);
app.use('/api/centres', centreRoutes);
app.use('/api/donations', donationRoutes);
app.use('/api/admin', adminRoutes);

// API 404 handler
app.use('/api', (req, res) => {
  return sendError(res, 404, 'NOT_FOUND', 'API endpoint not found.');
});

// Serve frontend static files
const frontendDir = path.join(__dirname, '..', 'frontend');
app.use(express.static(frontendDir));

// Central error-handling middleware
app.use((err, req, res, next) => {
  if (err instanceof DataError) {
    return sendError(res, err.status, err.code, err.message, err.fields);
  }
  if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
    return sendError(res, 400, 'VALIDATION_ERROR', 'Malformed JSON request body.');
  }
  console.error('[Server Error]', err);
  return sendError(res, 500, 'SERVER_ERROR', 'An unexpected server error occurred.');
});

if (require.main === module) {
  try {
    initDatabase();
    app.listen(PORT, '0.0.0.0', () => {
      console.log(`Food Waste Logistics server listening on http://localhost:${PORT}`);
    });
  } catch (err) {
    console.error('[Startup Error] Failed to initialise database:', err);
    process.exit(1);
  }
}

module.exports = app;


/**
 * Express application for the OSIA UIN Generator.
 *
 * - /v1/*  OSIA UIN Interface v2.0.0 (api/uin.yaml): BearerAuth, mandatory
 *          transactionId, strict schemas, { code, message } errors
 * - /*     legacy routes used by the web UI and earlier clients
 */

import express from 'express';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { getConfig } from './config.mjs';
import { testConnection } from './db.mjs';
import { createOsiaRouter } from './osia/router.mjs';
import crypto from 'crypto';

const app = express();

// Behind nginx: take the client address from X-Forwarded-For set by the
// loopback proxy, otherwise every client shares one rate-limit bucket.
app.set('trust proxy', process.env.UIN_TRUST_PROXY || 'loopback');
app.disable('x-powered-by');

/**
 * Sanitize a string for safe log output.
 * Strips control characters and newlines to prevent log injection (CWE-117).
 */
function sanitizeForLog(str) {
  if (typeof str !== 'string') return '';
  // eslint-disable-next-line no-control-regex
  return str.replace(/[\x00-\x1f\x7f]/g, '');
}


// Security headers (helmet)
app.use(helmet());

// Middleware - limit request body size to prevent DoS
app.use(express.json({ limit: '10kb' }));

// Rate limiting. /v1 responses use the OSIA { code, message } envelope.
function limitHandler(message) {
  return (req, res, next, options) => {
    if (req.path.startsWith('/v1/')) {
      return res.status(options.statusCode).json({ code: options.statusCode, message });
    }
    return res.status(options.statusCode).json({ error: 'Too many requests', message });
  };
}

const limiter = rateLimit({
  windowMs: 60 * 1000,
  max: parseInt(process.env.UIN_RATE_LIMIT_MAX || '100', 10),
  standardHeaders: true,
  legacyHeaders: false,
  handler: limitHandler('Rate limit exceeded. Please try again later.')
});
app.use(limiter);

// Stricter rate limit for generation endpoints
const generateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: parseInt(process.env.UIN_GENERATE_RATE_LIMIT_MAX || '30', 10),
  standardHeaders: true,
  legacyHeaders: false,
  handler: limitHandler('Generation rate limit exceeded. Please try again later.')
});

// CORS: explicit origin allowlist (config.corsOrigins). A matching Origin is
// reflected with Vary: Origin; any other origin gets no CORS headers, so the
// browser blocks the cross-origin read. '*' is only possible in dev/test.
app.use((req, res, next) => {
  const origins = getConfig().corsOrigins;
  if (origins.length === 0) return next();

  res.vary('Origin');
  const origin = req.get('origin');
  const allowed = origins.includes('*') ? '*' : (origin && origins.includes(origin) ? origin : null);
  if (allowed) {
    res.header('Access-Control-Allow-Origin', allowed);
    res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.header('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.header('Access-Control-Max-Age', '600');
    if (req.method === 'OPTIONS') return res.sendStatus(204);
  }
  next();
});

// Request logging middleware
app.use((req, res, next) => {
  const timestamp = new Date().toISOString();
  const method = sanitizeForLog(req.method);
  const path = sanitizeForLog(req.path);
  const ip = sanitizeForLog(req.ip);
  console.log(`[${timestamp}] ${method} ${path} - ${ip}`);
  next();
});

// OSIA UIN Interface v2.0.0
app.use('/v1', createOsiaRouter({ generateLimiter }));

// ═══════════════════════════════════════════════
// Liveness
// ═══════════════════════════════════════════════
//
// The unversioned pre-OSIA API (generate, pool, format, lookup, hash, crypto
// status) has been removed: it had no authentication, so anyone on the
// internet could revoke or retire pool records and derive sector tokens.
// Every operation is now served only under /v1 (api/uin.yaml), behind
// BearerAuth. This unauthenticated probe reports liveness and DB reachability
// only; it discloses no configuration.

app.get('/health', async (req, res) => {
  let dbOk = false;
  try { dbOk = await testConnection(); } catch (_) {}
  res.json({ status: dbOk ? 'healthy' : 'degraded', service: 'osia-uin-generator', api: '/v1' });
});

// ═══════════════════════════════════════════════
// Error Handlers
// ═══════════════════════════════════════════════

app.use((err, req, res, next) => {
  if (req.path.startsWith('/v1/')) {
    if (err.type === 'entity.parse.failed') {
      return res.status(400).json({ code: 400, message: 'Request body is not valid JSON' });
    }
    if (err.type === 'entity.too.large') {
      return res.status(400).json({ code: 400, message: 'Request body is too large' });
    }
    const ref = crypto.randomUUID();
    console.error(`[osia] unhandled ref=${ref}:`, err);
    return res.status(500).json({ code: 500, message: `Internal server error (ref ${ref})` });
  }
  if (err.type === 'entity.parse.failed' || err.type === 'entity.too.large') {
    return res.status(400).json({ success: false, error: 'Invalid request body', timestamp: new Date().toISOString() });
  }
  console.error('Unhandled error:', err);
  res.status(500).json({ success: false, error: 'Internal server error', timestamp: new Date().toISOString() });
});

app.use((req, res) => {
  res.status(404).json({ error: 'Not found', message: 'The requested endpoint does not exist', timestamp: new Date().toISOString() });
});

export { generateLimiter };
export default app;

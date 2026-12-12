'use strict';

/**
 * POST /api/client-log (routed via api/verify-school-access?action=client-log)
 * Hardened non-PII client telemetry beacon for login/startup failures,
 * watchdogs, permission-denied retries, and stale-client reloads.
 *
 * Security & abuse controls (v97.3):
 *   - No Firebase idToken required (pre-login failures must still be logged)
 *   - 4 KB JSON body size cap (HTTP 413)
 *   - Strict allowlists for stage & errorCode; schoolId format guard
 *   - Per-IP limit: 20 beacons / 15 min using SHA-256 IP hash (raw IP never stored)
 *   - Global daily cap: 500 client_errors docs / IST day (HTTP 429 once reached)
 *   - Rate-limit counters & client_errors docs include `expiresAt` for Firestore TTL
 */

const crypto = require('crypto');
const { getFirebaseAdmin, getDb } = require('./firebase-admin');

const ALLOWED_ROLES = new Set(['admin', 'teacher', 'parent', 'superadmin', 'unknown']);
const ALLOWED_STAGES = new Set([
  'stale_client',
  'verify_timeout',
  'login_verify',
  'tenant_listener',
  'tenant_fallback',
  'tenant_watchdog',
  'tenant_hydration',
  'tenant_retry_ok',
  'tenant_retry_fail',
  'firestore_terminated'
]);
const ALLOWED_ERROR_CODES = new Set([
  'permission-denied',
  'unauthenticated',
  'unavailable',
  'deadline-exceeded',
  'resource-exhausted',
  'failed-precondition',
  'client_terminated',
  'recovery_failed',
  'not-found',
  'cancelled',
  'aborted',
  'internal',
  'unknown',
  'abort_15s',
  'abort_30s',
  'fetch_error',
  'fallback_failed',
  '45s_no_usable_snapshot',
  '90s_retry_shown',
  'hydration_error',
  'snapshot_error',
  'network-request-failed',
  'network_error',
  'TypeError',
  'AbortError'
]);

const MAX_BODY_BYTES = 4096;
const IP_WINDOW_MS = 15 * 60 * 1000;
const IP_MAX_PER_WINDOW = 20;
const GLOBAL_DAILY_CAP = 500;
const TTL_MS = 30 * 24 * 60 * 60 * 1000;
const RATE_LIMIT_IP_TTL_MS = 24 * 60 * 60 * 1000;
const RATE_LIMIT_DAILY_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const SCHOOL_ID_PATTERN = /^(?:unknown|[a-z][a-z0-9_]{2,47})$/;

function isAllowedErrorCode(code) {
  if (!code || typeof code !== 'string') return false;
  if (ALLOWED_ERROR_CODES.has(code)) return true;
  if (/^http_[45]\d\d$/.test(code)) return true;
  if (/^version_mismatch_v\d{2,3}(?:\.\d+)?_to_v\d{2,3}(?:\.\d+)?$/.test(code)) return true;
  return false;
}

function applyCors(req, res) {
  const origin = req.headers.origin;
  if (origin && (origin === 'https://www.ctrlshifts.in' || origin === 'https://ctrlshifts.in' || origin.endsWith('.ctrlshifts.in') || origin.includes('localhost'))) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
}

function normalizeUserAgentFamily(input, headerUa) {
  const src = String(input || headerUa || '').trim();
  if (!src) return 'Other';
  if (/^[a-zA-Z0-9._\/ -]{1,32}$/.test(src) && !src.includes('Mozilla')) {
    return src.slice(0, 32);
  }
  const s = src.toLowerCase();
  let browser = 'Other';
  if (s.includes('edg/') || s.includes('edge')) browser = 'Edge';
  else if (s.includes('; wv)') || s.includes('wv)')) browser = 'AndroidWebView';
  else if (s.includes('firefox')) browser = 'Firefox';
  else if (s.includes('opr/') || s.includes('opera')) browser = 'Opera';
  else if (s.includes('chrome') || s.includes('crios')) browser = 'Chrome';
  else if (s.includes('safari')) browser = 'Safari';

  let os = 'Other';
  if (s.includes('android')) os = 'Android';
  else if (s.includes('iphone') || s.includes('ipad') || s.includes('ios')) os = 'iOS';
  else if (s.includes('windows')) os = 'Windows';
  else if (s.includes('mac os') || s.includes('macintosh')) os = 'macOS';
  else if (s.includes('linux')) os = 'Linux';

  return `${browser}/${os}`.slice(0, 32);
}

function sanitizeToken(val, maxLen, fallback) {
  const cleaned = String(val || '').trim().replace(/[^a-zA-Z0-9._:-]/g, '').slice(0, maxLen);
  return cleaned || fallback;
}

function getClientIp(req) {
  const fwd = req.headers && req.headers['x-forwarded-for'];
  if (fwd) return String(fwd).split(',')[0].trim();
  if (req.socket && req.socket.remoteAddress) return String(req.socket.remoteAddress).trim();
  return 'unknown';
}

function getIstDateKey(nowMs) {
  const ist = new Date(nowMs + 330 * 60 * 1000);
  return ist.toISOString().slice(0, 10);
}

module.exports = async function handler(req, res) {
  applyCors(req, res);
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method Not Allowed' });

  const contentLenHeader = req.headers && req.headers['content-length'];
  if (contentLenHeader !== undefined && Number(contentLenHeader) > MAX_BODY_BYTES) {
    return res.status(413).json({ error: 'Payload exceeds 4 KB limit.' });
  }

  let body;
  try {
    if (typeof req.body === 'string') {
      if (Buffer.byteLength(req.body, 'utf8') > MAX_BODY_BYTES) {
        return res.status(413).json({ error: 'Payload exceeds 4 KB limit.' });
      }
      body = JSON.parse(req.body);
    } else if (Buffer.isBuffer(req.body)) {
      if (req.body.length > MAX_BODY_BYTES) {
        return res.status(413).json({ error: 'Payload exceeds 4 KB limit.' });
      }
      body = JSON.parse(req.body.toString('utf8'));
    } else {
      body = req.body || {};
      if (Buffer.byteLength(JSON.stringify(body), 'utf8') > MAX_BODY_BYTES) {
        return res.status(413).json({ error: 'Payload exceeds 4 KB limit.' });
      }
    }
  } catch (e) {
    return res.status(400).json({ error: 'Invalid JSON payload.' });
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return res.status(400).json({ error: 'Invalid payload.' });
  }

  const stage = String(body.stage || '').trim();
  if (!ALLOWED_STAGES.has(stage)) {
    return res.status(400).json({ error: 'Invalid stage.' });
  }

  const rawError = String(body.errorCode || body.error || body.code || '').trim();
  if (!isAllowedErrorCode(rawError)) {
    return res.status(400).json({ error: 'Invalid errorCode.' });
  }

  const rawSchoolId = String(body.schoolId || 'unknown').trim();
  if (!SCHOOL_ID_PATTERN.test(rawSchoolId)) {
    return res.status(400).json({ error: 'Invalid schoolId.' });
  }

  const rawRole = String(body.role || 'unknown').trim().toLowerCase();
  const role = ALLOWED_ROLES.has(rawRole) ? rawRole : 'unknown';
  const appVersion = sanitizeToken(body.appVersion || body.APP_VERSION, 24, 'unknown');
  const userAgentFamily = normalizeUserAgentFamily(body.userAgentFamily, req.headers && req.headers['user-agent']);

  const nowMs = Date.now();
  const clientIp = getClientIp(req);
  const ipHash = crypto.createHash('sha256').update(clientIp).digest('hex');
  const istDate = getIstDateKey(nowMs);

  try {
    const admin = getFirebaseAdmin();
    const db = getDb();
    const ipRef = db.collection('client_log_rate_limits').doc(`ip_${ipHash}`);
    const dailyRef = db.collection('client_log_rate_limits').doc(`daily_${istDate}`);
    const errDocRef = db.collection('client_errors').doc();

    const txResult = await db.runTransaction(async (t) => {
      const ipSnap = await t.get(ipRef);
      const dailySnap = await t.get(dailyRef);

      const dailyData = dailySnap.exists ? (dailySnap.data() || {}) : {};
      const dailyCount = Number(dailyData.count) || 0;
      if (dailyCount >= GLOBAL_DAILY_CAP) {
        return { limited: 'global_daily_cap' };
      }

      const ipData = ipSnap.exists ? (ipSnap.data() || {}) : {};
      const windowStart = Number(ipData.windowStart) || 0;
      const withinWindow = windowStart > 0 && (nowMs - windowStart) < IP_WINDOW_MS;
      const ipCount = withinWindow ? (Number(ipData.count) || 0) : 0;
      if (ipCount >= IP_MAX_PER_WINDOW) {
        return { limited: 'ip_rate_limit' };
      }

      t.set(ipRef, {
        ipHash,
        windowStart: withinWindow ? windowStart : nowMs,
        count: ipCount + 1,
        expiresAt: admin.firestore.Timestamp.fromMillis(nowMs + RATE_LIMIT_IP_TTL_MS)
      }, { merge: true });

      t.set(dailyRef, {
        dateIst: istDate,
        count: dailyCount + 1,
        expiresAt: admin.firestore.Timestamp.fromMillis(nowMs + RATE_LIMIT_DAILY_TTL_MS)
      }, { merge: true });

      t.set(errDocRef, {
        schoolId: rawSchoolId,
        role,
        appVersion,
        stage,
        errorCode: rawError,
        userAgentFamily,
        createdAt: admin.firestore.FieldValue.serverTimestamp(),
        expiresAt: admin.firestore.Timestamp.fromMillis(nowMs + TTL_MS)
      });

      return { ok: true, id: errDocRef.id };
    });

    if (txResult && txResult.limited === 'global_daily_cap') {
      return res.status(429).json({ error: 'Daily client log quota exceeded.' });
    }
    if (txResult && txResult.limited === 'ip_rate_limit') {
      return res.status(429).json({ error: 'Too many client log requests. Please retry later.' });
    }

    return res.status(200).json({ success: true, id: txResult.id });
  } catch (err) {
    console.error('[client-log] Failed to record client error:', err.message);
    return res.status(500).json({ error: 'Failed to log error.' });
  }
};

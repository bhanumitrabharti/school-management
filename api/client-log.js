'use strict';

/**
 * POST /api/client-log
 * Lightweight non-PII client telemetry beacon for login/startup failures,
 * watchdogs, permission-denied errors, and stale-client reloads.
 * Writes strictly via Admin SDK to `client_errors` (with 30-day TTL field).
 */

const { getFirebaseAdmin, getDb } = require('./_lib/firebase-admin');

const ALLOWED_ROLES = new Set(['admin', 'teacher', 'parent', 'superadmin', 'unknown']);
const TTL_MS = 30 * 24 * 60 * 60 * 1000;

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
  // If caller already sent a clean short family token without UA parentheses, sanitize and keep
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

function sanitizeErrorCode(val) {
  // Strip emails, phone numbers, URLs/tokens, HTML tags
  let s = String(val || '').replace(/<[^>]*>/g, '');
  s = s.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[email]');
  s = s.replace(/\b\d{6,}\b/g, '[num]');
  s = s.replace(/[^a-zA-Z0-9._:\-\/ ]/g, ' ').replace(/\s+/g, ' ').trim();
  return s.slice(0, 80) || 'unknown';
}

module.exports = async function handler(req, res) {
  applyCors(req, res);
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method Not Allowed' });

  let body;
  try {
    body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
  } catch (e) {
    return res.status(400).json({ error: 'Invalid JSON payload.' });
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return res.status(400).json({ error: 'Invalid payload.' });
  }

  const stage = sanitizeToken(body.stage, 40, '');
  const rawError = body.errorCode || body.error || body.code || '';
  if (!stage && !rawError) {
    return res.status(400).json({ error: 'stage or errorCode is required.' });
  }

  const schoolId = sanitizeToken(body.schoolId, 64, 'unknown');
  const rawRole = String(body.role || 'unknown').trim().toLowerCase();
  const role = ALLOWED_ROLES.has(rawRole) ? rawRole : 'unknown';
  const appVersion = sanitizeToken(body.appVersion || body.APP_VERSION, 24, 'unknown');
  const errorCode = sanitizeErrorCode(rawError);
  const userAgentFamily = normalizeUserAgentFamily(body.userAgentFamily, req.headers['user-agent']);

  try {
    const admin = getFirebaseAdmin();
    const db = getDb();
    const docRef = await db.collection('client_errors').add({
      schoolId,
      role,
      appVersion,
      stage: stage || 'unknown',
      errorCode,
      userAgentFamily,
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
      expiresAt: admin.firestore.Timestamp.fromMillis(Date.now() + TTL_MS)
    });
    return res.status(200).json({ success: true, id: docRef.id });
  } catch (err) {
    console.error('[client-log] Failed to record client error:', err.message);
    return res.status(500).json({ error: 'Failed to log error.' });
  }
};

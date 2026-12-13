'use strict';

/**
 * POST /api/send-whatsapp
 * Sends a WhatsApp fee receipt via Meta Cloud API.
 *
 * SECURITY (SEC-05 + SEC-14):
 *   - Requires a valid Firebase ID token in the Authorization header.
 *     Frontend must call: fetch('/api/send-whatsapp', { headers: { 'Authorization': 'Bearer ' + idToken } ... })
 *     Get idToken via: firebase.auth().currentUser.getIdToken()
 *   - CORS restricted to ALLOWED_ORIGIN env var (default: https://www.ctrlshifts.in).
 *     Set ALLOWED_ORIGIN in Vercel project settings.
 *   - Requires FIREBASE_SERVICE_ACCOUNT env var (JSON content of service-account-key.json).
 *     Set in Vercel: Settings → Environment Variables → FIREBASE_SERVICE_ACCOUNT
 *
 * Steps to get permanent System User token:
 * 1. business.facebook.com → Settings → System Users
 * 2. Create System User → Add Assets → WhatsApp account
 * 3. Generate Token → never expires
 * 4. Update WHATSAPP_ACCESS_TOKEN in Vercel env vars
 */

const admin = require('firebase-admin');

// Lazy singleton — reused across warm serverless invocations
function getAdminApp() {
  if (!admin.apps.length) {
    const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
    if (raw) {
      admin.initializeApp({ credential: admin.credential.cert(JSON.parse(raw)) });
    } else if (process.env.FIRESTORE_EMULATOR_HOST || process.env.FIREBASE_AUTH_EMULATOR_HOST) {
      admin.initializeApp({ projectId: process.env.GCLOUD_PROJECT || 'ctrl-shift-solutions' });
    } else {
      throw new Error('FIREBASE_SERVICE_ACCOUNT env var is not set.');
    }
  }
  return admin.app();
}

function getAdminAuth() {
  getAdminApp();
  return admin.auth();
}

function getAdminDb() {
  getAdminApp();
  return admin.firestore();
}

// CORS helper — SEC-14: no wildcard; only configured production origin allowed
function applyCors(req, res) {
  const ALLOWED = [
    process.env.ALLOWED_ORIGIN || 'https://www.ctrlshifts.in',
    'https://ctrlshifts.in'
  ];
  const origin = req.headers.origin;
  if (origin && (ALLOWED.includes(origin) || /^https:\/\/[a-z0-9-]+\.ctrlshifts\.in$/i.test(origin) || /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/i.test(origin))) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');
}

// SEC-05: Verify Firebase ID token from Authorization: Bearer <token>
async function verifyFirebaseToken(req) {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) return null;
  const idToken = authHeader.slice(7);
  try {
    return await getAdminAuth().verifyIdToken(idToken);
  } catch (e) {
    return null;
  }
}

function normalizePhone(rawPhone) {
  let clean = String(rawPhone || '').replace(/\D/g, '');
  if (clean.length === 10) clean = '91' + clean;
  if (clean.length < 10 || clean.length > 15) return '';
  return clean;
}

function normClass(val) {
  return String(val || '').trim().toLowerCase().replace(/^class\s+/i, '').trim();
}

function normSection(val) {
  return String(val || '').trim().toLowerCase();
}

function getIstTodayStr(nowDate = new Date()) {
  return new Date(nowDate.getTime() + 330 * 60 * 1000).toISOString().slice(0, 10);
}

function formatDDMMYYYY(isoDate) {
  const parts = String(isoDate || '').split('-');
  if (parts.length !== 3) return String(isoDate || '');
  return `${parts[2]}-${parts[1]}-${parts[0]}`;
}

/**
 * Send today's daily homework WhatsApp summary (one message per unique parent phone,
 * deduping siblings). Does nothing unless homeworkEnabled, settings.whatsappHomework.enabled,
 * approved templateName, and Meta env credentials are all configured.
 */
async function sendHomeworkDailySummary(db, schoolId, options = {}) {
  const fetchFn = options.fetchFn || (typeof fetch === 'function' ? fetch : null);
  const waToken = options.waToken !== undefined ? options.waToken : process.env.WHATSAPP_ACCESS_TOKEN;
  const waPhoneId = options.waPhoneId !== undefined ? options.waPhoneId : process.env.WHATSAPP_PHONE_NUMBER_ID;
  const todayStr = options.dateStr || getIstTodayStr();

  const tenantSnap = await db.collection('tenant_data').doc(schoolId).get();
  if (!tenantSnap.exists) {
    return { success: false, status: 404, error: 'School record not found.', sent: 0, failed: 0 };
  }
  const tenantData = tenantSnap.data() || {};
  const settings = tenantData.settings || {};
  const waCfg = settings.whatsappHomework || {};

  if (settings.homeworkEnabled !== true || waCfg.enabled !== true || !String(waCfg.templateName || '').trim() || !waToken || !waPhoneId) {
    return {
      success: true,
      configured: false,
      sent: 0,
      failed: 0,
      skipped: 0,
      dedupedSiblings: 0,
      alreadySentToday: 0,
      message: 'WhatsApp not configured'
    };
  }

  const templateName = String(waCfg.templateName).trim();
  const templateLang = String(waCfg.templateLang || 'en').trim() || 'en';
  const portalUrl = String(waCfg.portalUrl || 'https://parents.ctrlshifts.in').trim();

  // 1. Load today's active homework items grouped by class::section
  const hwSnap = await db.collection('tenant_data').doc(schoolId).collection('homework')
    .where('status', '==', 'active')
    .get();
  const hwCountByClass = new Map();
  hwSnap.forEach(docSnap => {
    const d = docSnap.data() || {};
    if (String(d.assignedDate || '').slice(0, 10) !== todayStr) return;
    const key = `${normClass(d.class)}::${normSection(d.section || '')}`;
    hwCountByClass.set(key, (hwCountByClass.get(key) || 0) + 1);
  });

  if (hwCountByClass.size === 0) {
    return {
      success: true,
      configured: true,
      sent: 0,
      failed: 0,
      skippedNoHomework: 0,
      dedupedSiblings: 0,
      alreadySentToday: 0,
      date: todayStr,
      message: 'No homework posted for today.'
    };
  }

  // 2. Load active students (migrated subcollection or root array)
  let students = [];
  if (settings.studentsMigrated === true) {
    const stSnap = await db.collection('tenant_data').doc(schoolId).collection('students')
      .where('status', '==', 'Active')
      .get();
    stSnap.forEach(docSnap => students.push(docSnap.data() || {}));
  } else if (Array.isArray(tenantData.students)) {
    students = tenantData.students.filter(s => s && String(s.status || 'Active').trim().toLowerCase() === 'active');
  }

  // 3. Dedupe by normalized parent phone across siblings
  const recipientsByPhone = new Map();
  let skippedNoHomework = 0;
  let skippedNoPhone = 0;
  let dedupedSiblings = 0;

  for (const stu of students) {
    const clsKey = `${normClass(stu.class)}::${normSection(stu.section || '')}`;
    const hwCount = hwCountByClass.get(clsKey) || 0;
    if (hwCount === 0) {
      skippedNoHomework++;
      continue;
    }
    const cleanPhone = normalizePhone(stu.parentPhone || stu.phone || stu.whatsappNumber || stu.fatherPhone || '');
    if (!cleanPhone) {
      skippedNoPhone++;
      continue;
    }
    const firstName = String(stu.firstName || (stu.name ? String(stu.name).split(' ')[0] : 'Student')).trim() || 'Student';
    const classLabel = `Class ${String(stu.class || '').replace(/^class\s+/i, '').trim()}${stu.section ? '-' + stu.section : ''}`;

    if (recipientsByPhone.has(cleanPhone)) {
      const existing = recipientsByPhone.get(cleanPhone);
      if (!existing.names.includes(firstName)) existing.names.push(firstName);
      if (!existing.classLabels.includes(classLabel)) existing.classLabels.push(classLabel);
      existing.hwCount += hwCount;
      dedupedSiblings++;
    } else {
      recipientsByPhone.set(cleanPhone, {
        phone: cleanPhone,
        names: [firstName],
        classLabels: [classLabel],
        hwCount
      });
    }
  }

  // 4. Read today's dispatch log so a phone never receives duplicates
  const logRef = db.collection('tenant_data').doc(schoolId).collection('whatsapp_homework_logs').doc(todayStr);
  const logSnap = await logRef.get();
  const prevLog = logSnap.exists ? (logSnap.data() || {}) : {};
  const sentSet = new Set(Array.isArray(prevLog.phonesSent) ? prevLog.phonesSent : []);

  let sent = 0;
  let failed = 0;
  let alreadySentToday = 0;
  const dateDisplay = formatDDMMYYYY(todayStr);
  const apiUrl = `https://graph.facebook.com/v17.0/${waPhoneId}/messages`;

  for (const rec of recipientsByPhone.values()) {
    if (sentSet.has(rec.phone)) {
      alreadySentToday++;
      continue;
    }
    const childNames = rec.names.join(' & ');
    const classSummary = rec.classLabels.join(', ');
    try {
      const resp = await fetchFn(apiUrl, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${waToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: rec.phone,
          type: 'template',
          template: {
            name: templateName,
            language: { code: templateLang },
            components: [
              {
                type: 'body',
                parameters: [
                  { type: 'text', text: childNames },
                  { type: 'text', text: classSummary },
                  { type: 'text', text: dateDisplay },
                  { type: 'text', text: String(rec.hwCount) },
                  { type: 'text', text: portalUrl }
                ]
              }
            ]
          }
        })
      });
      if (resp && resp.ok) {
        sent++;
        sentSet.add(rec.phone);
      } else {
        failed++;
      }
    } catch (_) {
      failed++;
    }
  }

  await logRef.set({
    date: todayStr,
    templateName,
    sent: Number(prevLog.sent || 0) + sent,
    failed: Number(prevLog.failed || 0) + failed,
    skippedNoPhone: Number(prevLog.skippedNoPhone || 0) + skippedNoPhone,
    skippedNoHomework,
    dedupedSiblings,
    alreadySentToday,
    phonesSent: Array.from(sentSet),
    updatedAt: new Date().toISOString()
  }, { merge: true });

  return {
    success: true,
    configured: true,
    date: todayStr,
    sent,
    failed,
    skippedNoPhone,
    skippedNoHomework,
    dedupedSiblings,
    alreadySentToday
  };
}

async function handler(req, res) {
  applyCors(req, res);

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  const body = (req.body && typeof req.body === 'string') ? JSON.parse(req.body) : (req.body || {});
  const action = (req.query && req.query.action) || body.action || '';

  if (action === 'homework-daily') {
    if (req.method !== 'POST' && req.method !== 'GET') {
      return res.status(405).json({ error: 'Method Not Allowed' });
    }
    const cronSecret = process.env.CRON_SECRET;
    const authHeader = req.headers.authorization || '';
    const isCron = Boolean(cronSecret && authHeader === `Bearer ${cronSecret}`);

    let db;
    try {
      db = getAdminDb();
    } catch (e) {
      return res.status(500).json({ success: false, error: 'Database service unavailable.' });
    }

    if (isCron) {
      const targetSchoolId = (req.query && req.query.schoolId) || body.schoolId || '';
      if (targetSchoolId) {
        const result = await sendHomeworkDailySummary(db, String(targetSchoolId).trim());
        return res.status(result.status || 200).json(result);
      }
      // Sweep schools where homeworkEnabled === true & whatsappHomework.enabled === true
      const snap = await db.collection('tenant_data')
        .where('settings.homeworkEnabled', '==', true)
        .get();
      const summary = [];
      for (const docSnap of snap.docs) {
        const st = (docSnap.data() && docSnap.data().settings) || {};
        if (st.whatsappHomework && st.whatsappHomework.enabled === true) {
          summary.push({ schoolId: docSnap.id, ...(await sendHomeworkDailySummary(db, docSnap.id)) });
        }
      }
      return res.status(200).json({ success: true, results: summary });
    }

    const decoded = await verifyFirebaseToken(req);
    if (!decoded) {
      return res.status(401).json({ success: false, error: 'Unauthorized' });
    }
    const schoolId = String(body.schoolId || (req.query && req.query.schoolId) || '').trim();
    if (!schoolId) {
      return res.status(400).json({ success: false, error: 'schoolId is required.' });
    }
    const accessSnap = await db.collection('school_access').doc(decoded.uid).get();
    if (!accessSnap.exists || accessSnap.data().schoolId !== schoolId || accessSnap.data().role !== 'admin') {
      return res.status(403).json({ success: false, error: 'Forbidden: Only this school admin can dispatch WhatsApp homework summaries.' });
    }
    const result = await sendHomeworkDailySummary(db, schoolId);
    return res.status(result.status || 200).json(result);
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  // SEC-05: Reject unauthenticated requests
  const decoded = await verifyFirebaseToken(req);
  if (!decoded) {
    return res.status(401).json({ success: false, error: 'Unauthorized' });
  }

  try {
    if (!body || Object.keys(body).length === 0) {
      return res.status(400).json({ success: false, error: 'Request body is empty' });
    }

    const { type, phone, studentName, schoolName, amount, receiptNo, paymentMode } = body;
    if (!phone || !studentName || !amount) {
      return res.status(400).json({ success: false, error: 'Missing required parameters: phone, studentName, or amount.' });
    }

    // Clean and validate phone number
    let cleanPhone = phone.replace(/\D/g, '');
    if (cleanPhone.length === 0) {
      return res.status(400).json({ success: false, error: 'Invalid phone number format.' });
    }
    if (cleanPhone.length === 10) {
      cleanPhone = '91' + cleanPhone; // Default to India country code
    }

    // Load environment variables
    const token = process.env.WHATSAPP_ACCESS_TOKEN;
    const phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID;

    if (!token || !phoneId) {
      console.error('WhatsApp API config missing in environment.');
      return res.status(500).json({ success: false, error: 'WhatsApp credentials missing on server.' });
    }

    // Construct Hindi/English bilingual message
    const messageText =
      `Namaste! 🙏\n` +
      `Aapke bacche ${studentName} ki school fee jama ho gayi hai.\n\n` +
      `Jama ki gayi rashi (Amount): ₹${amount} via ${paymentMode || 'Cash'} ✅\n` +
      `Receipt No: ${receiptNo || '—'}\n\n` +
      `English: Dear Parent, we have received ₹${amount} via ${paymentMode || 'Cash'} for ${studentName}'s fee. Receipt No: ${receiptNo || '—'}.\n\n` +
      `Dhanyawad!\n\n` +
      `${schoolName || 'School'} 🏫`;

    // Make request to Meta WhatsApp Cloud API
    const url = `https://graph.facebook.com/v17.0/${phoneId}/messages`;
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: cleanPhone,
        type: 'text',
        text: {
          body: messageText
        }
      })
    });

    const data = await response.json();
    if (!response.ok) {
      console.error('Meta API response error:', data);
      return res.status(response.status).json({
        success: false,
        error: data.error?.message || 'Meta API request failed.',
        code: data.error?.code
      });
    }

    return res.status(200).json({ success: true, messageId: data.messages?.[0]?.id });
  } catch (error) {
    console.error('WhatsApp dispatch error:', error);
    return res.status(500).json({ success: false, error: error.message || 'Internal Server Error' });
  }
}

module.exports = handler;
module.exports.sendHomeworkDailySummary = sendHomeworkDailySummary;

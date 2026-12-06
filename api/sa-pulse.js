'use strict';

/**
 * GET /api/sa-pulse (CommonJS)
 * Server-side Super Admin "School Pulse" aggregator:
 * - Aggregates bounded per-school activity signals across usage_daily,
 *   fee_activity_logs (or fees_years fallback), students, attendance_months,
 *   exam_audit_log, and platform_health.
 * - Caches full dashboard results in-memory for 5 minutes (?refresh=1 bypasses).
 * - Optional ?schoolId=<id> returns full 30-day breakdown & last 10 fee logs for
 *   the read-only Super Admin school drill-down drawer.
 */

const { getFirebaseAdmin, getDb } = require('./_lib/firebase-admin');
const {
  getIstDateString,
  shiftIstDateString,
  parseAnyTimestampMs,
  maxTimestampMs,
  computeHealthStatus,
  computeWhatStopped,
  findDuplicateSchoolGroups
} = require('./_lib/pulse-utils');

const SUPER_ADMIN_UID = 'cq647u1GfCXISzf7XMw8pxH76I72';
const CACHE_TTL_MS = 5 * 60 * 1000;
const pulseCache = new Map();

function applyCors(req, res) {
  const allowed = [
    'https://www.ctrlshifts.in',
    'https://ctrlshifts.in',
    'http://localhost:3000',
    'http://localhost:3106'
  ];
  const origin = req.headers && req.headers.origin;
  if (origin && (allowed.includes(origin) || origin.endsWith('.ctrlshifts.in') || origin.includes('localhost'))) {
    res.setHeader('Access-Control-Allow-Origin', origin);
  } else {
    res.setHeader('Access-Control-Allow-Origin', '*');
  }
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, x-test-super-admin');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
}

function ensureResponseHelpers(res) {
  if (typeof res.status !== 'function') {
    res.status = function(code) {
      this.statusCode = code;
      return this;
    };
  }
  if (typeof res.json !== 'function') {
    res.json = function(data) {
      this.setHeader('Content-Type', 'application/json');
      this.end(JSON.stringify(data));
      return this;
    };
  }
}

async function verifySuperAdminRequest(req, adm) {
  const isProduction = process.env.VERCEL_ENV === 'production' || process.env.NODE_ENV === 'production';
  const isMock = !isProduction && process.env.MOCK_ONBOARDING_MODE === 'true';

  if (isMock && req.headers && req.headers['x-test-super-admin'] === 'true') {
    return true;
  }

  const authHeader = (req.headers && req.headers.authorization) || '';
  const token = authHeader.startsWith('Bearer ')
    ? authHeader.substring(7)
    : (req.body && req.body.idToken) || (req.query && req.query.idToken) || '';
  if (!token) return false;

  try {
    const decoded = await adm.auth().verifyIdToken(token);
    return !!(decoded && (decoded.uid === SUPER_ADMIN_UID || decoded.is_super_admin === true));
  } catch (err) {
    console.warn('[api/sa-pulse] Token verification failed:', err && err.message);
    return false;
  }
}

function isPositiveFeeEntry(entry) {
  if (!entry || entry.isVoided === true) return false;
  const act = String(entry.action || entry.type || '').toLowerCase();
  if (act.includes('void') || act.includes('revers') || act.includes('delete') || act.includes('cancel')) {
    return false;
  }
  const amt = Number(entry.amountPaid !== undefined ? entry.amountPaid : entry.amount);
  return !isNaN(amt) && amt > 0;
}

function getEntryAmount(entry) {
  if (!entry) return 0;
  const amt = Number(entry.amountPaid !== undefined ? entry.amountPaid : entry.amount);
  return isNaN(amt) ? 0 : amt;
}

async function computeSchoolPulse(db, adm, schoolDoc, platformHealthData, includeDetails, nowMs) {
  const schoolId = schoolDoc.school_id || schoolDoc.id;
  const todayStr = getIstDateString(nowMs);
  const start60Str = shiftIstDateString(todayStr, -59);
  const start30Str = shiftIstDateString(todayStr, -29);
  const start7Str = shiftIstDateString(todayStr, -6);
  const start30Iso = new Date(nowMs - 30 * 86400 * 1000).toISOString();
  const FieldPath = adm.firestore.FieldPath;

  const tenantRef = db.collection('tenant_data').doc(schoolId);

  // Build initial 30-day calendar skeleton (oldest -> newest)
  const dailyMap = new Map();
  const dailyKeys = [];
  for (let i = 29; i >= 0; i--) {
    const dStr = shiftIstDateString(todayStr, -i);
    dailyKeys.push(dStr);
    dailyMap.set(dStr, {
      date: dStr,
      logins_admin: 0,
      logins_teacher: 0,
      logins_parent: 0,
      logins_staff: 0,
      totalLogins: 0,
      feeCount: 0,
      feeAmount: 0
    });
  }

  // Run independent bounded reads in parallel
  const [
    usageSnap,
    feeLogSnap,
    studentCountSnap,
    studentLatestSnap,
    attMonthSnap,
    examAuditSnap
  ] = await Promise.all([
    tenantRef.collection('usage_daily')
      .where(FieldPath.documentId(), '>=', start60Str)
      .where(FieldPath.documentId(), '<=', todayStr)
      .get()
      .catch(() => null),
    tenantRef.collection('fee_activity_logs')
      .orderBy('timestamp', 'desc')
      .limit(100)
      .get()
      .catch(() => null),
    tenantRef.collection('students')
      .count()
      .get()
      .catch(() => null),
    tenantRef.collection('students')
      .orderBy('createdAt', 'desc')
      .limit(1)
      .get()
      .catch(() => null),
    tenantRef.collection('attendance_months')
      .orderBy(FieldPath.documentId(), 'desc')
      .limit(1)
      .get()
      .catch(() => null),
    tenantRef.collection('exam_audit_log')
      .orderBy('timestamp', 'desc')
      .limit(1)
      .get()
      .catch(async () => {
        try {
          return await tenantRef.collection('exam_audit_log').limit(5).get();
        } catch (_) {
          return null;
        }
      })
  ]);

  // 1. Parse usage_daily
  let logins7d = 0;
  let logins30d = 0;
  let logins60d = 0;
  const roleSplit7d = { admin: 0, teacher: 0, parent: 0, staff: 0 };
  const roleSplit30d = { admin: 0, teacher: 0, parent: 0, staff: 0 };
  let lastLoginMs = null;
  let lastLoginRole = null;

  if (usageSnap && !usageSnap.empty) {
    usageSnap.forEach(docSnap => {
      const d = docSnap.data() || {};
      const dateStr = docSnap.id;
      const a = Number(d.logins_admin || 0);
      const t = Number(d.logins_teacher || 0);
      const p = Number(d.logins_parent || 0);
      const st = Number(d.logins_staff || 0);
      const dayTotal = a + t + p + st;

      logins60d += dayTotal;
      if (dateStr >= start30Str) {
        logins30d += dayTotal;
        roleSplit30d.admin += a;
        roleSplit30d.teacher += t;
        roleSplit30d.parent += p;
        roleSplit30d.staff += st;
      }
      if (dateStr >= start7Str) {
        logins7d += dayTotal;
        roleSplit7d.admin += a;
        roleSplit7d.teacher += t;
        roleSplit7d.parent += p;
        roleSplit7d.staff += st;
      }
      if (dailyMap.has(dateStr)) {
        const slot = dailyMap.get(dateStr);
        slot.logins_admin = a;
        slot.logins_teacher = t;
        slot.logins_parent = p;
        slot.logins_staff = st;
        slot.totalLogins = dayTotal;
      }

      const seenMs = parseAnyTimestampMs(d.last_seen_at) || parseAnyTimestampMs(dateStr);
      if (seenMs !== null && (lastLoginMs === null || seenMs > lastLoginMs)) {
        lastLoginMs = seenMs;
        lastLoginRole = d.last_seen_role || null;
      }
    });
  }

  // 2. Parse fee_activity_logs (with fees_years fallback if empty)
  let feeRecords = [];
  if (feeLogSnap && !feeLogSnap.empty) {
    feeLogSnap.forEach(docSnap => {
      const d = docSnap.data() || {};
      feeRecords.push({
        id: docSnap.id,
        timestamp: d.timestamp || d.date || null,
        date: d.date || null,
        action: d.action || d.type || 'payment',
        type: d.type || '',
        isVoided: d.isVoided === true,
        amount: d.amount !== undefined ? d.amount : d.amountPaid,
        studentName: d.studentName || d.student || '',
        studentId: d.studentId || '',
        receiptNo: d.receiptNo || '',
        actor: d.actor || d.collectedBy || d.performedBy || 'Admin'
      });
    });
  } else {
    // Fallback to fees_years if fee_activity_logs has no docs
    const currentYear = todayStr.slice(0, 4);
    const prevYear = String(Number(currentYear) - 1);
    const tryYears = todayStr.slice(5, 7) === '01' ? [currentYear, prevYear] : [currentYear];
    for (const yr of tryYears) {
      try {
        const monthsSnap = await tenantRef.collection('fees_years').doc(yr).collection('months').get();
        if (monthsSnap && !monthsSnap.empty) {
          monthsSnap.forEach(mSnap => {
            const md = mSnap.data() || {};
            if (Array.isArray(md.transactions)) {
              for (const tx of md.transactions) {
                feeRecords.push({
                  id: tx.id || '',
                  timestamp: tx.timestamp || tx.createdAt || tx.date || null,
                  date: tx.date || null,
                  action: tx.isVoided ? 'void' : 'payment',
                  isVoided: tx.isVoided === true,
                  amount: tx.amountPaid !== undefined ? tx.amountPaid : tx.amount,
                  studentName: tx.studentName || '',
                  studentId: tx.studentId || '',
                  receiptNo: tx.receiptNo || '',
                  actor: tx.collectedBy || 'Admin'
                });
              }
            }
          });
        } else {
          const legSnap = await tenantRef.collection('fees_years').doc(yr).get();
          if (legSnap && legSnap.exists) {
            const ld = legSnap.data() || {};
            if (Array.isArray(ld.transactions)) {
              for (const tx of ld.transactions) {
                feeRecords.push({
                  id: tx.id || '',
                  timestamp: tx.timestamp || tx.createdAt || tx.date || null,
                  date: tx.date || null,
                  action: tx.isVoided ? 'void' : 'payment',
                  isVoided: tx.isVoided === true,
                  amount: tx.amountPaid !== undefined ? tx.amountPaid : tx.amount,
                  studentName: tx.studentName || '',
                  studentId: tx.studentId || '',
                  receiptNo: tx.receiptNo || '',
                  actor: tx.collectedBy || 'Admin'
                });
              }
            }
          }
        }
      } catch (_) {}
    }
    feeRecords.sort((a, b) => (parseAnyTimestampMs(b.timestamp || b.date) || 0) - (parseAnyTimestampMs(a.timestamp || a.date) || 0));
  }

  let fees7dCount = 0;
  let fees30dCount = 0;
  let fees7dAmount = 0;
  let fees30dAmount = 0;
  let lastFeeMs = null;

  for (const item of feeRecords) {
    const ms = parseAnyTimestampMs(item.timestamp || item.date);
    if (ms !== null && (lastFeeMs === null || ms > lastFeeMs)) {
      lastFeeMs = ms;
    }
    const itemDateStr = item.date && /^\d{4}-\d{2}-\d{2}$/.test(String(item.date))
      ? String(item.date)
      : (ms !== null ? getIstDateString(ms) : '');
    if (itemDateStr && isPositiveFeeEntry(item)) {
      const amt = getEntryAmount(item);
      if (itemDateStr >= start30Str && itemDateStr <= todayStr) {
        fees30dCount++;
        fees30dAmount += amt;
        if (dailyMap.has(itemDateStr)) {
          const slot = dailyMap.get(itemDateStr);
          slot.feeCount += 1;
          slot.feeAmount += amt;
        }
      }
      if (itemDateStr >= start7Str && itemDateStr <= todayStr) {
        fees7dCount++;
        fees7dAmount += amt;
      }
    }
  }

  // 3. Students total count & optional 30d admissions
  let studentsCount = studentCountSnap && studentCountSnap.data ? (studentCountSnap.data().count || 0) : 0;
  let admissions30d = null;
  let lastStudentMs = null;

  if (studentLatestSnap && !studentLatestSnap.empty) {
    const latestStudent = studentLatestSnap.docs[0].data() || {};
    if (latestStudent.createdAt) {
      lastStudentMs = parseAnyTimestampMs(latestStudent.createdAt);
      try {
        const recentCountSnap = await tenantRef.collection('students')
          .where('createdAt', '>=', start30Iso)
          .count()
          .get();
        admissions30d = recentCountSnap && recentCountSnap.data ? (recentCountSnap.data().count || 0) : 0;
      } catch (_) {
        admissions30d = null;
      }
    }
  }
  // Fallback to legacy root doc student count if subcollection returned 0 & root has unmigrated students
  if (studentsCount === 0) {
    try {
      const rootDoc = await tenantRef.get();
      if (rootDoc && rootDoc.exists) {
        const rd = rootDoc.data() || {};
        if (Array.isArray(rd.students) && rd.students.length > 0) {
          studentsCount = rd.students.length;
        }
      }
    } catch (_) {}
  }

  // 4. Attendance latest timestamp (handles both parent doc and v2 classes subcollection)
  let lastAttendanceMs = null;
  if (attMonthSnap && !attMonthSnap.empty) {
    const aDoc = attMonthSnap.docs[0];
    const ad = aDoc.data() || {};
    const recordDate = Array.isArray(ad.records) && ad.records.length > 0
      ? ad.records[ad.records.length - 1].date
      : null;
    lastAttendanceMs = maxTimestampMs([ad.updatedAt, ad.createdAt, recordDate, aDoc.id]);
  }
  if (lastAttendanceMs === null) {
    const currentYm = todayStr.slice(0, 7);
    try {
      const classesSnap = await tenantRef.collection('attendance_months').doc(currentYm).collection('classes').limit(5).get();
      if (classesSnap && !classesSnap.empty) {
        classesSnap.forEach(cSnap => {
          const cd = cSnap.data() || {};
          const recLast = Array.isArray(cd.records) && cd.records.length > 0
            ? cd.records[cd.records.length - 1].date
            : null;
          lastAttendanceMs = maxTimestampMs([lastAttendanceMs, cd.updatedAt, recLast, currentYm]);
        });
      }
    } catch (_) {}
  }

  // 5. Exam audit log latest timestamp
  let lastExamMs = null;
  if (examAuditSnap && !examAuditSnap.empty) {
    examAuditSnap.forEach(eSnap => {
      const ed = eSnap.data() || {};
      lastExamMs = maxTimestampMs([lastExamMs, ed.timestamp, ed.date, ed.createdAt]);
    });
  }

  // Build combined signal times and health verdict
  const lastActivityMs = maxTimestampMs([lastLoginMs, lastFeeMs, lastAttendanceMs, lastExamMs, lastStudentMs]);
  const rawSignals = {
    lastActivityAt: lastActivityMs ? new Date(lastActivityMs).toISOString() : null,
    lastLoginAt: lastLoginMs ? new Date(lastLoginMs).toISOString() : null,
    lastLoginRole,
    lastFeeAt: lastFeeMs ? new Date(lastFeeMs).toISOString() : null,
    lastAttendanceAt: lastAttendanceMs ? new Date(lastAttendanceMs).toISOString() : null,
    lastExamAt: lastExamMs ? new Date(lastExamMs).toISOString() : null,
    lastStudentAt: lastStudentMs ? new Date(lastStudentMs).toISOString() : null,
    logins7d,
    fees7dCount
  };

  const healthObj = computeHealthStatus(rawSignals, schoolDoc, nowMs);
  const whatStopped = computeWhatStopped(rawSignals, nowMs);

  // Storage health (from platform_health/{schoolId} — never fake '0 MB')
  const ph = platformHealthData || {};
  const storageKB = typeof ph.rootSizeKB === 'number' ? ph.rootSizeKB : null;

  // Admin/contact metadata from schools/{schoolId}
  const summaryItem = {
    school_id: schoolId,
    school_name: schoolDoc.school_name || schoolDoc.name || schoolId,
    subdomain: schoolDoc.subdomain || '',
    plan: schoolDoc.plan || '',
    status: schoolDoc.status || 'Active',
    is_test: schoolDoc.is_test === true,
    phone: schoolDoc.phone || schoolDoc.admin_phone || '',
    email: schoolDoc.email || schoolDoc.admin_email || '',
    admin_name: schoolDoc.admin_name || schoolDoc.principal_name || schoolDoc.contact_name || '',
    created_at: schoolDoc.created_at || null,
    health: healthObj.status,
    healthLabel: healthObj.label,
    healthRank: healthObj.sortRank,
    daysSinceLastActivity: healthObj.daysSinceLastActivity,
    lastActivityAt: healthObj.lastActivityAt,
    lastLoginAt: rawSignals.lastLoginAt,
    lastLoginRole: lastLoginRole,
    lastFeeAt: rawSignals.lastFeeAt,
    lastAttendanceAt: rawSignals.lastAttendanceAt,
    lastExamAt: rawSignals.lastExamAt,
    logins7d,
    logins30d,
    logins60d,
    roleSplit7d,
    roleSplit30d,
    fees7dCount,
    fees7dAmount,
    fees30dCount,
    fees30dAmount,
    studentsCount,
    admissions30d,
    whatStopped,
    storageKB,
    pctOf1MB: typeof ph.pctOf1MB === 'number' ? ph.pctOf1MB : null,
    storageVersion: ph.storageVersion || null,
    isMigrated: typeof ph.isMigrated === 'boolean' ? ph.isMigrated : null,
    storageCheckedAt: ph.checkedAt || null
  };

  // Merge latest computed pulse snapshot into platform_health/{schoolId}.pulse
  const pulseSnapshot = {
    health: summaryItem.health,
    daysSinceLastActivity: summaryItem.daysSinceLastActivity,
    lastActivityAt: summaryItem.lastActivityAt,
    logins7d,
    logins30d,
    fees7dCount,
    fees30dCount,
    fees30dAmount,
    studentsCount,
    admissions30d,
    whatStopped,
    computedAt: new Date(nowMs).toISOString()
  };

  db.collection('platform_health').doc(schoolId).set(
    { schoolId, schoolName: summaryItem.school_name, pulse: pulseSnapshot },
    { merge: true }
  ).catch(err => {
    console.warn('[api/sa-pulse] Failed to persist platform_health pulse for ' + schoolId + ':', err && err.message);
  });

  if (includeDetails) {
    summaryItem.daily30 = dailyKeys.map(k => dailyMap.get(k));
    summaryItem.recentFeeLogs = feeRecords.slice(0, 10);
  }

  return summaryItem;
}

module.exports = async function handler(req, res) {
  ensureResponseHelpers(res);
  applyCors(req, res);
  if (req.method === 'OPTIONS') return res.status(200).end();

  const adm = getFirebaseAdmin();
  const db = getDb();

  const authorized = await verifySuperAdminRequest(req, adm);
  if (!authorized) {
    return res.status(403).json({ error: 'Forbidden: Super Admin access required.' });
  }

  try {
    const query = req.query || {};
    const targetSchoolId = query.schoolId ? String(query.schoolId).trim() : '';
    const bypassCache = query.refresh === '1' || query.refresh === 'true';
    const cacheKey = targetSchoolId ? `school:${targetSchoolId}` : 'all';
    const nowMs = Date.now();

    if (!bypassCache && pulseCache.has(cacheKey)) {
      const entry = pulseCache.get(cacheKey);
      if (nowMs - entry.ts < CACHE_TTL_MS) {
        return res.status(200).json(Object.assign({}, entry.payload, { cached: true }));
      }
    }

    if (targetSchoolId) {
      const [sSnap, phSnap] = await Promise.all([
        db.collection('schools').doc(targetSchoolId).get(),
        db.collection('platform_health').doc(targetSchoolId).get().catch(() => null)
      ]);
      if (!sSnap.exists) {
        return res.status(404).json({ error: 'School not found.' });
      }
      const sData = Object.assign({ id: sSnap.id, school_id: sSnap.id }, sSnap.data() || {});
      const phData = phSnap && phSnap.exists ? phSnap.data() : null;
      const schoolPulse = await computeSchoolPulse(db, adm, sData, phData, true, nowMs);
      const payload = {
        success: true,
        cached: false,
        generatedAt: new Date(nowMs).toISOString(),
        school: schoolPulse
      };
      pulseCache.set(cacheKey, { ts: nowMs, payload });
      return res.status(200).json(payload);
    }

    // Load all registered schools & cached platform_health docs
    const [schoolsSnap, phCollSnap] = await Promise.all([
      db.collection('schools').get(),
      db.collection('platform_health').get().catch(() => null)
    ]);

    const phMap = new Map();
    if (phCollSnap && !phCollSnap.empty) {
      phCollSnap.forEach(docSnap => phMap.set(docSnap.id, docSnap.data() || {}));
    }

    const schoolDocs = [];
    schoolsSnap.forEach(docSnap => {
      const d = docSnap.data() || {};
      schoolDocs.push(Object.assign({ id: docSnap.id, school_id: d.school_id || docSnap.id }, d));
    });

    const results = await Promise.all(
      schoolDocs.map(sd => computeSchoolPulse(db, adm, sd, phMap.get(sd.school_id) || null, false, nowMs))
    );

    const summary = {
      total: results.length,
      nonTestTotal: results.filter(r => r.health !== 'test').length,
      active: results.filter(r => r.health === 'active').length,
      slowing: results.filter(r => r.health === 'slowing').length,
      at_risk: results.filter(r => r.health === 'at_risk').length,
      dormant: results.filter(r => r.health === 'dormant').length,
      test: results.filter(r => r.health === 'test').length
    };

    const duplicates = findDuplicateSchoolGroups(results);
    const callToday = results
      .filter(r => r.health === 'slowing' || r.health === 'at_risk')
      .sort((a, b) => (b.studentsCount || 0) - (a.studentsCount || 0));

    const payload = {
      success: true,
      cached: false,
      generatedAt: new Date(nowMs).toISOString(),
      summary,
      callToday,
      duplicates,
      schools: results
    };
    pulseCache.set('all', { ts: nowMs, payload });

    return res.status(200).json(payload);
  } catch (err) {
    console.error('[api/sa-pulse] Error computing pulse:', err);
    return res.status(500).json({ error: err.message || 'Internal Server Error' });
  }
};

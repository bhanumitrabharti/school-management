'use strict';

/**
 * GET /api/sa-pulse (CommonJS)
 * Server-side Super Admin "School Pulse" aggregator:
 * - Fee totals (7d / 30d) & daily fee strip come strictly from authoritative transactions
 *   in fees_years/{yr}/months/{mo} (current + previous IST months, handling Jan -> prev year)
 *   for restructured/v2 schools, and root tenant_data.fees for non-restructured/legacy schools.
 * - Counts ONLY valid net payments (type === 'payment', not voided, not reversal, not referenced
 *   by a reversal's originalTxnId / reversedTxnId).
 * - fee_activity_logs is used strictly for the drill-down "Last 10 Fee Activity Logs" with explicit
 *   kind ('Payment' / 'Charge added' / 'Void').
 * - Deduplicates same-tenant `schools` entries in health cards / totals and labels them
 *   "Same data — duplicate entry" in duplicates.
 */

const { getFirebaseAdmin, getDb } = require('./_lib/firebase-admin');
const {
  computeActivationStage,
  computeCallTodayEntry
} = require('../js/sa-sales-utils');
const {
  getIstDateString,
  shiftIstDateString,
  parseAnyTimestampMs,
  maxTimestampMs,
  computeHealthStatus,
  computeWhatStopped,
  classifyFeeLogKind,
  summarizeFeeTransactions,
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

function getWindowYearMonths(todayStr, start30Str) {
  const curYM = todayStr.slice(0, 7);
  const startYM = start30Str.slice(0, 7);
  const [y, m] = curYM.split('-').map(Number);
  const prevY = m === 1 ? y - 1 : y;
  const prevM = m === 1 ? 12 : m - 1;
  const prevYM = `${prevY}-${String(prevM).padStart(2, '0')}`;

  const yms = [curYM];
  if (!yms.includes(prevYM)) yms.push(prevYM);
  if (!yms.includes(startYM)) yms.push(startYM);
  return yms.map(ym => ({ ym, year: ym.slice(0, 4), month: ym.slice(5, 7) }));
}

async function loadAuthoritativeFeeTxns(tenantRef, tenantData, todayStr, start30Str) {
  const settings = (tenantData && tenantData.settings) || {};
  const isRestructured = (
    settings.restructured === true ||
    (tenantData && tenantData.restructured === true) ||
    Number(settings.storageVersion || 0) >= 2 ||
    Number((tenantData && tenantData.storageVersion) || 0) >= 2
  );

  const rootFees = (tenantData && Array.isArray(tenantData.fees)) ? tenantData.fees : [];
  if (!isRestructured) {
    // Non-restructured legacy schools keep authoritative fees in tenant_data/{id}.fees
    if (rootFees.length > 0) {
      return { txns: rootFees, isRestructured: false };
    }
  }

  // Restructured (or empty-root fallback): read authoritative month docs covering last 30 IST days
  const windowYMs = getWindowYearMonths(todayStr, start30Str);
  const yearsSeen = new Set();
  const txns = [];
  let anySubDocFound = false;

  const monthSnaps = await Promise.all(
    windowYMs.map(({ year, month }) => {
      yearsSeen.add(year);
      return tenantRef.collection('fees_years').doc(year).collection('months').doc(month).get().catch(() => null);
    })
  );

  monthSnaps.forEach(mSnap => {
    if (mSnap && mSnap.exists) {
      anySubDocFound = true;
      const d = mSnap.data() || {};
      if (Array.isArray(d.transactions)) {
        for (const t of d.transactions) txns.push(t);
      }
    }
  });

  // Backward-compatible un-sharded fees_years/{year} doc (if month docs absent)
  if (!anySubDocFound) {
    const yearSnaps = await Promise.all(
      Array.from(yearsSeen).map(yr => tenantRef.collection('fees_years').doc(yr).get().catch(() => null))
    );
    yearSnaps.forEach(ySnap => {
      if (ySnap && ySnap.exists) {
        anySubDocFound = true;
        const d = ySnap.data() || {};
        if (Array.isArray(d.transactions)) {
          for (const t of d.transactions) txns.push(t);
        }
      }
    });
  }

  // Fallback to root fees array if no subcollection docs existed
  if (!anySubDocFound && rootFees.length > 0) {
    return { txns: rootFees, isRestructured };
  }

  return { txns, isRestructured };
}

/**
 * When no payment transaction was found inside the current/previous month docs (e.g. SVM last paid 2+ months ago),
 * discover the most recent historical payment across fees_years/{yr}/months/{mo} (via listDocuments for phantom parents).
 */
async function findLatestHistoricalPaymentMs(tenantRef, tenantData, isRestructured, todayStr) {
  try {
    const fyRefs = await tenantRef.collection('fees_years').listDocuments();
    const validYears = fyRefs
      .map(r => r.id)
      .filter(id => /^\d{4}$/.test(id) && id >= '2020')
      .sort((a, b) => b.localeCompare(a));

    for (const yr of validYears) {
      const mRefs = await tenantRef.collection('fees_years').doc(yr).collection('months').listDocuments();
      const sortedMonths = mRefs.map(r => r.id).sort((a, b) => b.localeCompare(a));
      for (const mo of sortedMonths) {
        const mSnap = await tenantRef.collection('fees_years').doc(yr).collection('months').doc(mo).get().catch(() => null);
        if (mSnap && mSnap.exists) {
          const txns = (mSnap.data() && mSnap.data().transactions) || [];
          const summary = summarizeFeeTransactions(txns, todayStr);
          if (summary.lastFeeMs !== null) {
            return summary.lastFeeMs;
          }
        }
      }
      const yrDoc = await tenantRef.collection('fees_years').doc(yr).get().catch(() => null);
      if (yrDoc && yrDoc.exists) {
        const txns = (yrDoc.data() && yrDoc.data().transactions) || [];
        const summary = summarizeFeeTransactions(txns, todayStr);
        if (summary.lastFeeMs !== null) {
          return summary.lastFeeMs;
        }
      }
    }
  } catch (_) {}

  if (!isRestructured && tenantData && Array.isArray(tenantData.fees)) {
    const summary = summarizeFeeTransactions(tenantData.fees, todayStr);
    if (summary.lastFeeMs !== null) return summary.lastFeeMs;
  }
  return null;
}

async function computeTenantMetrics(db, adm, tenantId, platformHealthData, nowMs) {
  const todayStr = getIstDateString(nowMs);
  const start60Str = shiftIstDateString(todayStr, -59);
  const start30Str = shiftIstDateString(todayStr, -29);
  const start7Str = shiftIstDateString(todayStr, -6);
  const start30Iso = new Date(nowMs - 30 * 86400 * 1000).toISOString();
  const FieldPath = adm.firestore.FieldPath;

  const tenantRef = db.collection('tenant_data').doc(tenantId);

  const [
    tenantDocSnap,
    usageSnap,
    feeLogSnap,
    studentCountSnap,
    studentLatestSnap,
    attMonthRefs,
    examAuditSnap
  ] = await Promise.all([
    tenantRef.get().catch(() => null),
    tenantRef.collection('usage_daily')
      .where(FieldPath.documentId(), '>=', start60Str)
      .where(FieldPath.documentId(), '<=', todayStr)
      .get()
      .catch(() => null),
    tenantRef.collection('fee_activity_logs')
      .orderBy('timestamp', 'desc')
      .limit(10)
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
      .listDocuments()
      .catch(() => []),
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

  const tenantData = (tenantDocSnap && tenantDocSnap.exists) ? (tenantDocSnap.data() || {}) : {};

  // Build 30-day calendar skeleton (oldest -> newest)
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

  // 2. Authoritative Fee Collections from Transactions (NO log summing, NO 100-row cap)
  const { txns: authTxns, isRestructured } = await loadAuthoritativeFeeTxns(tenantRef, tenantData, todayStr, start30Str);
  const feeSummary = summarizeFeeTransactions(authTxns, todayStr);

  feeSummary.dailyFeesMap.forEach((vals, dStr) => {
    if (dailyMap.has(dStr)) {
      const slot = dailyMap.get(dStr);
      slot.feeCount = vals.count;
      slot.feeAmount = vals.amount;
    }
  });

  // Drill-down ONLY: recent 10 fee_activity_logs entries with derived kind
  const recentFeeLogs = [];
  let latestLogTsMs = null;
  if (feeLogSnap && !feeLogSnap.empty) {
    feeLogSnap.forEach(docSnap => {
      const d = docSnap.data() || {};
      const kind = classifyFeeLogKind(d);
      const tsMs = parseAnyTimestampMs(d.timestamp || d.date);
      if (tsMs !== null && (latestLogTsMs === null || tsMs > latestLogTsMs)) {
        latestLogTsMs = tsMs;
      }
      recentFeeLogs.push({
        id: docSnap.id,
        kind,
        timestamp: d.timestamp || d.date || null,
        date: d.date || null,
        feeHeadName: d.feeHeadName || '',
        action: d.action || d.type || kind,
        amount: d.amount !== undefined ? d.amount : d.amountPaid,
        studentName: d.studentName || d.student || '',
        studentId: d.studentId || '',
        receiptNo: d.receiptNo || '',
        actor: d.addedBy || d.actor || d.collectedBy || d.performedBy || 'Admin'
      });
    });
  }

  // lastFeeAt: most recent payment txn date (any month), fall back to latest log timestamp
  let lastFeeMs = feeSummary.lastFeeMs;
  if (lastFeeMs === null) {
    lastFeeMs = await findLatestHistoricalPaymentMs(tenantRef, tenantData, isRestructured, todayStr);
  }
  if (lastFeeMs === null && latestLogTsMs !== null) {
    lastFeeMs = latestLogTsMs;
  }

  // 3. Students count & optional 30d admissions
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
  if (studentsCount === 0 && Array.isArray(tenantData.students) && tenantData.students.length > 0) {
    studentsCount = tenantData.students.length;
  }

  // 4. Attendance latest timestamp (avoid descending documentId scan which Firestore rejects)
  let lastAttendanceMs = null;
  const sortedAttRefs = Array.isArray(attMonthRefs)
    ? attMonthRefs.slice().sort((a, b) => String(b.id).localeCompare(String(a.id)))
    : [];
  const latestAttRef = sortedAttRefs[0] || null;
  if (latestAttRef) {
    try {
      const aDoc = await latestAttRef.get().catch(() => null);
      if (aDoc && aDoc.exists) {
        const ad = aDoc.data() || {};
        const recordDate = Array.isArray(ad.records) && ad.records.length > 0
          ? ad.records[ad.records.length - 1].date
          : null;
        lastAttendanceMs = maxTimestampMs([ad.updatedAt, ad.createdAt, recordDate, aDoc.id]);
      }
      if (lastAttendanceMs === null) {
        const classesSnap = await latestAttRef.collection('classes').limit(5).get().catch(() => null);
        if (classesSnap && !classesSnap.empty) {
          classesSnap.forEach(cSnap => {
            const cd = cSnap.data() || {};
            const recLast = Array.isArray(cd.records) && cd.records.length > 0
              ? cd.records[cd.records.length - 1].date
              : null;
            lastAttendanceMs = maxTimestampMs([lastAttendanceMs, cd.updatedAt, cd.createdAt, recLast, latestAttRef.id]);
          });
        }
      }
      if (lastAttendanceMs === null) {
        lastAttendanceMs = maxTimestampMs([latestAttRef.id]);
      }
    } catch (_) {}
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
    fees7dCount: feeSummary.fees7dCount
  };

  const ph = platformHealthData || {};
  const storageKB = typeof ph.rootSizeKB === 'number' ? ph.rootSizeKB : null;
  const stSettings = (tenantData && tenantData.settings) || {};
  const tenantSettingsPhone = String(
    stSettings.phone ||
    stSettings.schoolPhone ||
    stSettings.mobile ||
    stSettings.contactPhone ||
    (stSettings.schoolInfo && stSettings.schoolInfo.phone) ||
    ''
  ).trim();

  return {
    tenantId,
    tenantSettingsPhone,
    rawSignals,
    logins7d,
    logins30d,
    logins60d,
    roleSplit7d,
    roleSplit30d,
    fees7dCount: feeSummary.fees7dCount,
    fees7dAmount: feeSummary.fees7dAmount,
    fees30dCount: feeSummary.fees30dCount,
    fees30dAmount: feeSummary.fees30dAmount,
    studentsCount,
    admissions30d,
    storageKB,
    pctOf1MB: typeof ph.pctOf1MB === 'number' ? ph.pctOf1MB : null,
    storageVersion: ph.storageVersion || null,
    isMigrated: typeof ph.isMigrated === 'boolean' ? ph.isMigrated : null,
    storageCheckedAt: ph.checkedAt || null,
    daily30: dailyKeys.map(k => dailyMap.get(k)),
    recentFeeLogs
  };
}

function projectSchoolPulse(schoolDoc, tenantMetrics, canonicalDocId, includeDetails, nowMs, subData, regInfo) {
  const healthObj = computeHealthStatus(tenantMetrics.rawSignals, schoolDoc, nowMs);
  const whatStopped = computeWhatStopped(tenantMetrics.rawSignals, nowMs);
  const schoolPhone = String(schoolDoc.phone || schoolDoc.admin_phone || schoolDoc.adminMobile || '').trim();
  const regPhone = String((regInfo && (regInfo.adminPhone || regInfo.adminMobile)) || '').trim();
  const settingsPhone = String((tenantMetrics && tenantMetrics.tenantSettingsPhone) || '').trim();
  const resolvedPhone = schoolPhone || regPhone || settingsPhone || '';
  const phoneSource = schoolPhone ? 'school' : (regPhone ? 'from registration' : (settingsPhone ? 'from tenant settings' : null));
  const regRefCode = schoolDoc.referral_code || (schoolDoc.referral_attribution && schoolDoc.referral_attribution.code) || null;
  const subRefCode = (subData && subData.referral_code) ? String(subData.referral_code).trim().toUpperCase() : null;
  const resolvedRefCode = subRefCode || regRefCode || null;
  const attributionSource = subRefCode
    ? (subData.attribution_source || (regRefCode && String(regRefCode).toUpperCase() === subRefCode ? 'registration' : 'manual'))
    : (regRefCode ? 'registration' : null);

  const item = {
    doc_id: schoolDoc.doc_id || schoolDoc.id,
    school_id: tenantMetrics.tenantId,
    isDuplicateAlias: (schoolDoc.doc_id || schoolDoc.id) !== canonicalDocId,
    canonical_doc_id: canonicalDocId,
    school_name: schoolDoc.school_name || schoolDoc.name || tenantMetrics.tenantId,
    subdomain: schoolDoc.subdomain || '',
    plan: schoolDoc.plan || '',
    status: schoolDoc.status || 'Active',
    is_test: schoolDoc.is_test === true,
    archived: schoolDoc.archived === true,
    phone: resolvedPhone,
    phone_source: phoneSource,
    email: schoolDoc.email || schoolDoc.admin_email || '',
    admin_name: schoolDoc.admin_name || schoolDoc.principal_name || schoolDoc.contact_name || (regInfo && regInfo.adminName) || '',
    created_at: schoolDoc.created_at || null,
    referral_code: resolvedRefCode,
    attribution_source: attributionSource,
    health: healthObj.status,
    healthLabel: healthObj.label,
    healthRank: healthObj.sortRank,
    daysSinceLastActivity: healthObj.daysSinceLastActivity,
    lastActivityAt: healthObj.lastActivityAt,
    lastLoginAt: tenantMetrics.rawSignals.lastLoginAt,
    lastLoginRole: tenantMetrics.rawSignals.lastLoginRole,
    lastFeeAt: tenantMetrics.rawSignals.lastFeeAt,
    lastAttendanceAt: tenantMetrics.rawSignals.lastAttendanceAt,
    lastExamAt: tenantMetrics.rawSignals.lastExamAt,
    logins7d: tenantMetrics.logins7d,
    logins30d: tenantMetrics.logins30d,
    logins60d: tenantMetrics.logins60d,
    roleSplit7d: tenantMetrics.roleSplit7d,
    roleSplit30d: tenantMetrics.roleSplit30d,
    fees7dCount: tenantMetrics.fees7dCount,
    fees7dAmount: tenantMetrics.fees7dAmount,
    fees30dCount: tenantMetrics.fees30dCount,
    fees30dAmount: tenantMetrics.fees30dAmount,
    studentsCount: tenantMetrics.studentsCount,
    admissions30d: tenantMetrics.admissions30d,
    whatStopped,
    storageKB: tenantMetrics.storageKB,
    pctOf1MB: tenantMetrics.pctOf1MB,
    storageVersion: tenantMetrics.storageVersion,
    isMigrated: tenantMetrics.isMigrated,
    storageCheckedAt: tenantMetrics.storageCheckedAt
  };

  const stageObj = computeActivationStage(item, subData || null, nowMs);
  item.stage = stageObj.stage;
  item.stageLabel = stageObj.label;
  item.stageColor = stageObj.color;
  item.stageRank = stageObj.rank;

  if (includeDetails) {
    item.daily30 = tenantMetrics.daily30;
    item.recentFeeLogs = tenantMetrics.recentFeeLogs;
  }

  return item;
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
      let sSnap = await db.collection('schools').doc(targetSchoolId).get();
      if (!sSnap.exists) {
        const altSnap = await db.collection('schools').where('school_id', '==', targetSchoolId).limit(1).get();
        if (!altSnap.empty) sSnap = altSnap.docs[0];
      }
      if (!sSnap.exists) {
        return res.status(404).json({ error: 'School not found.' });
      }
      const raw = sSnap.data() || {};
      const resolvedTenantId = raw.tenant_id || raw.tenantId || raw.school_id || sSnap.id;
      const sData = Object.assign({}, raw, { doc_id: sSnap.id, id: sSnap.id, school_id: resolvedTenantId });
      const phSnap = await db.collection('platform_health').doc(resolvedTenantId).get().catch(() => null);
      const subSnap = await db.collection('sa_subscriptions').doc(resolvedTenantId).get().catch(() => null);
      const phData = phSnap && phSnap.exists ? phSnap.data() : null;
      const subData = subSnap && subSnap.exists ? subSnap.data() : null;
      let regInfo = null;
      try {
        let rSnap = await db.collection('registrations').where('schoolId', '==', resolvedTenantId).limit(3).get();
        if (rSnap.empty && raw.subdomain) {
          rSnap = await db.collection('registrations').where('subdomain', '==', raw.subdomain).limit(3).get();
        }
        if (!rSnap.empty) {
          rSnap.forEach(docS => {
            const rd = docS.data() || {};
            if (!regInfo || (rd.status === 'provisioned' && regInfo.status !== 'provisioned')) {
              regInfo = rd;
            }
          });
        }
      } catch (_) {}
      const tMetrics = await computeTenantMetrics(db, adm, resolvedTenantId, phData, nowMs);
      const schoolPulse = projectSchoolPulse(sData, tMetrics, sSnap.id, true, nowMs, subData, regInfo);

      const payload = {
        success: true,
        cached: false,
        generatedAt: new Date(nowMs).toISOString(),
        school: schoolPulse
      };
      pulseCache.set(cacheKey, { ts: nowMs, payload });
      return res.status(200).json(payload);
    }

    // Load all schools, platform_health, sa_subscriptions & registrations (for read-only phone fallback)
    const [schoolsSnap, phCollSnap, subsCollSnap, regsCollSnap] = await Promise.all([
      db.collection('schools').get(),
      db.collection('platform_health').get().catch(() => null),
      db.collection('sa_subscriptions').get().catch(() => null),
      db.collection('registrations').get().catch(() => null)
    ]);

    const phMap = new Map();
    if (phCollSnap && !phCollSnap.empty) {
      phCollSnap.forEach(docSnap => phMap.set(docSnap.id, docSnap.data() || {}));
    }
    const subMap = new Map();
    if (subsCollSnap && !subsCollSnap.empty) {
      subsCollSnap.forEach(docSnap => subMap.set(docSnap.id, docSnap.data() || {}));
    }
    const regBySchoolOrSub = new Map();
    if (regsCollSnap && !regsCollSnap.empty) {
      regsCollSnap.forEach(docSnap => {
        const rd = docSnap.data() || {};
        const phoneCand = String(rd.adminPhone || rd.adminMobile || '').trim();
        if (!phoneCand && !rd.adminName) return;
        const keys = [];
        if (rd.schoolId) keys.push('id:' + rd.schoolId);
        if (rd.subdomain) keys.push('sub:' + String(rd.subdomain).toLowerCase());
        keys.forEach(k => {
          const prev = regBySchoolOrSub.get(k);
          if (!prev || (rd.status === 'provisioned' && prev.status !== 'provisioned')) {
            regBySchoolOrSub.set(k, rd);
          }
        });
      });
    }

    const schoolDocs = [];
    const canonicalDocByTenant = new Map();

    schoolsSnap.forEach(docSnap => {
      const d = docSnap.data() || {};
      const tenantId = d.tenant_id || d.tenantId || d.school_id || docSnap.id;
      const entry = Object.assign({}, d, { doc_id: docSnap.id, id: docSnap.id, school_id: tenantId });
      schoolDocs.push(entry);
      if (d.archived !== true) {
        if (!canonicalDocByTenant.has(tenantId) || docSnap.id === tenantId) {
          canonicalDocByTenant.set(tenantId, docSnap.id);
        }
      }
    });

    // Compute metrics ONCE per unique tenantId
    const uniqueTenants = Array.from(new Set(schoolDocs.map(s => s.school_id)));
    const tenantMetricsMap = new Map();
    await Promise.all(
      uniqueTenants.map(async tid => {
        const tm = await computeTenantMetrics(db, adm, tid, phMap.get(tid) || null, nowMs);
        tenantMetricsMap.set(tid, tm);
      })
    );

    const results = schoolDocs.map(sd => {
      const tm = tenantMetricsMap.get(sd.school_id);
      const canonicalDocId = canonicalDocByTenant.get(sd.school_id) || sd.doc_id;
      const regInfo = regBySchoolOrSub.get('id:' + sd.school_id) || (sd.subdomain ? regBySchoolOrSub.get('sub:' + String(sd.subdomain).toLowerCase()) : null) || null;
      return projectSchoolPulse(sd, tm, canonicalDocId, false, nowMs, subMap.get(sd.school_id) || null, regInfo);
    });

    // Persist platform_health/{tenantId}.pulse once per canonical non-archived tenant
    for (const r of results) {
      if (r.archived || r.isDuplicateAlias) continue;
      const pulseSnapshot = {
        health: r.health,
        daysSinceLastActivity: r.daysSinceLastActivity,
        lastActivityAt: r.lastActivityAt,
        logins7d: r.logins7d,
        logins30d: r.logins30d,
        fees7dCount: r.fees7dCount,
        fees30dCount: r.fees30dCount,
        fees30dAmount: r.fees30dAmount,
        studentsCount: r.studentsCount,
        admissions30d: r.admissions30d,
        whatStopped: r.whatStopped,
        computedAt: new Date(nowMs).toISOString()
      };
      db.collection('platform_health').doc(r.school_id).set(
        { schoolId: r.school_id, schoolName: r.school_name, pulse: pulseSnapshot },
        { merge: true }
      ).catch(() => {});
    }

    // Deduplicate same-tenant entries for health card counts & Call Today list
    const nonArchivedUnique = results.filter(r => !r.archived && !r.isDuplicateAlias);

    const nonTestUnique = nonArchivedUnique.filter(r => r.health !== 'test');
    const funnelCounts = {
      trial_created: 0,
      setup: 0,
      activated: 0,
      paid: 0,
      renewal_due: 0,
      lapsed: 0
    };
    nonTestUnique.forEach(r => {
      if (r.stage && funnelCounts[r.stage] !== undefined) funnelCounts[r.stage] += 1;
    });

    const summary = {
      total: nonArchivedUnique.length,
      nonTestTotal: nonTestUnique.length,
      active: nonArchivedUnique.filter(r => r.health === 'active').length,
      slowing: nonArchivedUnique.filter(r => r.health === 'slowing').length,
      at_risk: nonArchivedUnique.filter(r => r.health === 'at_risk').length,
      dormant: nonArchivedUnique.filter(r => r.health === 'dormant').length,
      test: nonArchivedUnique.filter(r => r.health === 'test').length,
      funnel: funnelCounts
    };

    const duplicates = findDuplicateSchoolGroups(results);
    const callToday = [];
    nonTestUnique.forEach(r => {
      const ct = computeCallTodayEntry(r, r, subMap.get(r.school_id) || null, nowMs);
      if (ct) {
        callToday.push(Object.assign({}, r, {
          callPriority: ct.priority,
          callBucket: ct.bucket,
          callReason: ct.reason
        }));
      }
    });
    callToday.sort((a, b) => {
      if (a.callPriority !== b.callPriority) return a.callPriority - b.callPriority;
      return (b.studentsCount || 0) - (a.studentsCount || 0);
    });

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

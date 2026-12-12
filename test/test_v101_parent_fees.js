'use strict';

/**
 * test/test_v101_parent_fees.js
 * Comprehensive Emulator + Playwright Suite for v101 Parent Portal B3 (Fees + UPI Proof + Admin Verification)
 *
 * Requires Auth (9099), Firestore (8085), and Storage (9199) emulators running.
 */

process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8085';
process.env.FIREBASE_AUTH_EMULATOR_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099';
process.env.FIREBASE_STORAGE_EMULATOR_HOST = process.env.FIREBASE_STORAGE_EMULATOR_HOST || '127.0.0.1:9199';
process.env.MOCK_PARENT_MODE = 'true';
process.env.NODE_ENV = 'test';

const fs = require('fs');
const path = require('path');
const http = require('http');
const express = require('express');
const bcrypt = require('bcryptjs');
const admin = require('firebase-admin');
const { initializeTestEnvironment, assertFails, assertSucceeds } = require('@firebase/rules-unit-testing');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const ARTIFACTS_DIR = 'C:/Users/bhanu/.gemini/antigravity/brain/06985d1a-3444-4a82-be77-f91f40399cc3';
const GW_SNAPSHOT_PATH = path.join(ARTIFACTS_DIR, 'scratch', 'greenwood_fee_snapshot.json');
const TEST_PORT = 3191;
const BASE_URL = `http://localhost:${TEST_PORT}`;

const PitthuFeeLedger = require('../js/fee-ledger-core');
const parentHandler = require('../api/parents');
const verifyHandler = require('../api/verify-school-access');
const { summarizeParentFees } = require('../api/_lib/parents/fees');

if (!admin.apps.length) {
  admin.initializeApp({
    projectId: 'ctrl-shift-solutions',
    storageBucket: 'ctrl-shift-solutions.firebasestorage.app'
  });
}
const db = admin.firestore();
const authAdmin = admin.auth();

const firestoreRules = fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8');
const SUPER_ADMIN_UID = 'cq647u1GfCXISzf7XMw8pxH76I72';

const SCHOOL_1 = 'v101_school_1';
const SCHOOL_2 = 'v101_school_2';
const SCHOOL_NO_UPI = 'v101_school_noupi';
const PARENT_EMAIL = 'parent.v101@example.com';

// Valid tiny 1x1 PNG buffer
const TINY_PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';

let passed = 0;
let failed = 0;

function assert(cond, msg) {
  if (cond) {
    console.log(`  PASS: ${msg}`);
    passed++;
  } else {
    console.error(`  FAIL: ${msg}`);
    failed++;
  }
}

function invokeParents(method, action, body = {}, headers = {}) {
  return new Promise((resolve) => {
    const req = {
      method,
      query: { action },
      body,
      headers: { 'content-type': 'application/json', ...headers },
      socket: { remoteAddress: '127.0.0.1' }
    };
    let statusCode = 200;
    const headersSent = {};
    let settled = false;
    const done = (payload) => {
      if (settled) return;
      settled = true;
      resolve({ status: statusCode, body: payload, headers: headersSent });
    };
    const res = {
      statusCode: 200,
      setHeader(k, v) { headersSent[k.toLowerCase()] = v; },
      status(code) { this.statusCode = code; statusCode = code; return this; },
      json(data) { done(data); return this; },
      end(data) {
        if (data) {
          try { done(JSON.parse(data)); return this; } catch (_) {}
        }
        done({});
        return this;
      }
    };
    Promise.resolve(parentHandler(req, res)).catch(err => {
      statusCode = 500;
      done({ error: err.message });
    });
  });
}

function parentHeaders(email, tokenOverride) {
  return {
    authorization: `Bearer ${tokenOverride || ('mock_id_token_:' + email)}`,
    'x-parent-email': email
  };
}

function startServer() {
  const app = express();
  app.use(express.json({ limit: '6mb' }));
  app.use(express.static(ROOT));
  app.all('/api/parents', parentHandler);
  app.all('/api/verify-school-access', verifyHandler);
  app.all('/api/client-log', verifyHandler);
  return new Promise(resolve => {
    const server = http.createServer(app);
    server.listen(TEST_PORT, '127.0.0.1', () => resolve(server));
  });
}

async function clearCollection(collRef) {
  const snap = await collRef.get().catch(() => null);
  if (!snap || snap.empty) return;
  for (const d of snap.docs) {
    await d.ref.delete().catch(() => {});
  }
}

async function seedTestFixtures() {
  const yr = String(new Date().getFullYear());
  const mo = String(new Date().getMonth() + 1).padStart(2, '0');
  const todayStr = new Date().toISOString().split('T')[0];
  const pastDueStr = '2026-01-10';
  const adminPassHash = bcrypt.hashSync('V101Admin#Pass', 10);
  const teacherPassHash = bcrypt.hashSync('V101Teacher#Pass', 10);

  await Promise.all([
    clearCollection(db.collection('parent_otp_sessions')),
    clearCollection(db.collection('parent_login_rate_limits'))
  ]);

  // Clean up old test docs
  for (const sId of [SCHOOL_1, SCHOOL_2, SCHOOL_NO_UPI]) {
    const ref = db.collection('tenant_data').doc(sId);
    await Promise.all([
      clearCollection(ref.collection('students')),
      clearCollection(ref.collection('teachers')),
      clearCollection(ref.collection('payment_submissions')),
      clearCollection(ref.collection('parent_payment_ratelimits')),
      clearCollection(ref.collection('fee_activity_logs')),
      clearCollection(ref.collection('counters')),
      clearCollection(ref.collection('notifications')),
      clearCollection(ref.collection('portal')),
      ref.collection('fees_years').doc(yr).collection('months').doc(mo).delete().catch(() => {}),
      ref.collection('fees_years').doc(yr).collection('months').doc('01').delete().catch(() => {})
    ]);
  }

  // Create Auth users for School 1 admin, teacher & super admin (for Playwright + API proof URL test)
  async function ensureAuthUser(uid, email, pwd) {
    try { await authAdmin.deleteUser(uid); } catch (_) {}
    await authAdmin.createUser({ uid, email, password: pwd });
  }
  await ensureAuthUser('v101_admin_1', 'admin1@v101.test', 'V101Admin#Pass');
  await ensureAuthUser('v101_teacher_1', 'teacher1@v101.test', 'V101Teacher#Pass');
  await ensureAuthUser(SUPER_ADMIN_UID, 'sa@v101.test', 'V101Super#Pass');

  await db.collection('school_access').doc('v101_admin_1').set({ schoolId: SCHOOL_1, role: 'admin', authType: 'password' });
  await db.collection('school_access').doc('v101_teacher_1').set({ schoolId: SCHOOL_1, role: 'teacher', teacherId: 'T_1' });

  // SCHOOL 1: fees ON + upiId SET + restructured v2
  await db.collection('schools').doc(SCHOOL_1).set({
    school_id: SCHOOL_1,
    school_name: 'Pitthu Model Academy',
    subdomain: 'v101s1',
    status: 'Active',
    storageVersion: 2,
    allowed_features: ['fees', 'students', 'teachers', 'attendance', 'exams', 'documents', 'accounts']
  });

  await db.collection('tenant_data').doc(SCHOOL_1).set({
    school_name: 'Pitthu Model Academy',
    settings: {
      schoolName: 'Pitthu Model Academy',
      schoolCode: 'PMA',
      adminUsername: 'pma_admin',
      credentialsIsolated: true,
      studentsMigrated: true,
      storageVersion: 2,
      restructured: true,
      feeLogMigrated: true,
      gracePeriodDays: 5,
      upiId: 'pmafees@icici',
      classes: ['Class 5', 'Class 8'],
      sections: { 'Class 5': ['A'], 'Class 8': ['B'] },
      feeHeads: [
        { id: 'fh_tuition', name: 'Tuition Fee', defaultAmount: 1500 },
        { id: 'fh_transport', name: 'Transport Fee', defaultAmount: 600 },
        { id: 'fh_fine', name: 'Late Fee', defaultAmount: 100 }
      ],
      parentPortal: {
        enabled: true,
        profile: true,
        attendance: true,
        timetable: true,
        exams: false,
        reportCards: false,
        notices: true,
        fees: true,
        feePayment: true
      }
    },
    students: [],
    teachers: [{
      id: 'T_1',
      firstName: 'Anita',
      lastName: 'Rao',
      email: 'teacher1@v101.test',
      status: 'Active'
    }],
    fees: []
  });

  await db.collection('tenant_data').doc(SCHOOL_1).collection('portal').doc('config').set({
    enabled: true,
    studentsMigrated: true,
    restructured: true,
    modules: { profile: true, attendance: true, timetable: true, notices: true, exams: false, reportCards: false, fees: true, feePayment: true },
    schoolName: 'Pitthu Model Academy'
  });

  await db.collection('tenant_data').doc(SCHOOL_1).collection('private').doc('credentials').set({
    adminUsername: 'pma_admin',
    adminPassword: adminPassHash,
    teachers: {
      T_1: {
        email: 'teacher1@v101.test',
        passwordHash: teacherPassHash
      }
    }
  });

  await db.collection('tenant_data').doc(SCHOOL_1).collection('teachers').doc('T_1').set({
    id: 'T_1',
    firstName: 'Anita',
    lastName: 'Rao',
    username: 'teacher1@v101.test',
    email: 'teacher1@v101.test',
    status: 'Active',
    passwordHash: teacherPassHash
  });

  // Linked child 1, child 2, and unlinked classmate
  const stuColl = db.collection('tenant_data').doc(SCHOOL_1).collection('students');
  await stuColl.doc('stu_c1').set({
    id: 'stu_c1',
    firstName: 'Aarav',
    lastName: 'Verma',
    name: 'Aarav Verma',
    class: 'Class 5',
    section: 'A',
    rollNumber: '12',
    admissionNumber: 'ADM101',
    parentEmail: PARENT_EMAIL,
    parentEmailNorm: PARENT_EMAIL,
    status: 'Active'
  });
  await stuColl.doc('stu_c2').set({
    id: 'stu_c2',
    firstName: 'Diya',
    lastName: 'Verma',
    name: 'Diya Verma',
    class: 'Class 8',
    section: 'B',
    rollNumber: '04',
    admissionNumber: 'ADM102',
    secondaryParentEmail: PARENT_EMAIL,
    secondaryParentEmailNorm: PARENT_EMAIL,
    status: 'Active'
  });
  await stuColl.doc('stu_other').set({
    id: 'stu_other',
    firstName: 'Rohan',
    lastName: 'Kumar',
    name: 'Rohan Kumar',
    class: 'Class 5',
    section: 'A',
    rollNumber: '19',
    admissionNumber: 'ADM199',
    parentEmail: 'other.parent@example.com',
    parentEmailNorm: 'other.parent@example.com',
    status: 'Active'
  });

  // Complex fee ledger in SCHOOL_1: due + overdue + extra charge + late fee + partial payment with discount + voided payment
  await db.collection('tenant_data').doc(SCHOOL_1).collection('fees_years').doc('2026').collection('months').doc('01').set({
    transactions: [
      { id: 'd_c1_jan', studentId: 'stu_c1', schoolId: SCHOOL_1, type: 'due', feeHeadId: 'fh_tuition', description: 'Tuition Fee - Jan 2026', amount: 1500, date: pastDueStr, dueDate: pastDueStr, billingPeriod: '2026-01' },
      { id: 'd_c1_fine', studentId: 'stu_c1', schoolId: SCHOOL_1, type: 'due', feeHeadId: 'fh_fine', description: 'Late Fee - Jan 2026', amount: 100, date: '2026-01-20', dueDate: '2026-01-20', billingPeriod: '2026-01' },
      { id: 'd_c2_jan', studentId: 'stu_c2', schoolId: SCHOOL_1, type: 'due', feeHeadId: 'fh_tuition', description: 'Tuition Fee - Jan 2026', amount: 2200, date: pastDueStr, dueDate: pastDueStr, billingPeriod: '2026-01' },
      { id: 'd_other', studentId: 'stu_other', schoolId: SCHOOL_1, type: 'due', feeHeadId: 'fh_tuition', description: 'Tuition Fee', amount: 1500, date: pastDueStr, billingPeriod: '2026-01' }
    ]
  });

  await db.collection('tenant_data').doc(SCHOOL_1).collection('fees_years').doc(yr).collection('months').doc(mo).set({
    transactions: [
      { id: 'd_c1_cur', studentId: 'stu_c1', schoolId: SCHOOL_1, type: 'due', feeHeadId: 'fh_transport', description: 'Transport Fee + Lab Charge', amount: 1000, date: todayStr, dueDate: todayStr, billingPeriod: `${yr}-${mo}` },
      { id: 'p_c1_part', studentId: 'stu_c1', schoolId: SCHOOL_1, type: 'payment', amount: 500, discount: 100, grossAmount: 600, mode: 'Cash', date: todayStr, timestamp: new Date().toISOString(), receiptNo: 'PMA/2026-27/000001', remarks: 'Partial payment' },
      { id: 'p_c1_void', studentId: 'stu_c1', schoolId: SCHOOL_1, type: 'payment', amount: 900, discount: 0, grossAmount: 900, mode: 'UPI', date: todayStr, receiptNo: 'PMA/2026-27/000002', isVoided: true, voidReason: 'Wrong entry' },
      { id: 'p_c1_rev', studentId: 'stu_c1', schoolId: SCHOOL_1, type: 'payment', amount: -900, discount: 0, grossAmount: -900, mode: 'Reversal', isReversal: true, originalTxnId: 'p_c1_void', date: todayStr }
    ]
  });

  await db.collection('tenant_data').doc(SCHOOL_1).collection('counters').doc('fee_receipts').set({ '2026-27': 2 });

  // SCHOOL 2: fees OFF by default (parentPortal only has enabled: true, no fees flag!)
  await db.collection('tenant_data').doc(SCHOOL_2).set({
    school_name: 'Default Off Convent',
    settings: {
      schoolName: 'Default Off Convent',
      studentsMigrated: true,
      parentPortal: { enabled: true }
    }
  });
  await db.collection('tenant_data').doc(SCHOOL_2).collection('students').doc('stu_s2').set({
    id: 'stu_s2',
    firstName: 'Aarav',
    lastName: 'Verma',
    class: 'Class 5',
    section: 'A',
    parentEmailNorm: PARENT_EMAIL,
    status: 'Active'
  });

  // SCHOOL 3: fees ON, upiId NOT set
  await db.collection('tenant_data').doc(SCHOOL_NO_UPI).set({
    school_name: 'No UPI School',
    settings: {
      schoolName: 'No UPI School',
      studentsMigrated: true,
      restructured: false,
      parentPortal: { enabled: true, fees: true },
      feeHeads: [{ id: 'fh_tuition', name: 'Tuition Fee', defaultAmount: 800 }]
    },
    fees: [
      { id: 'd_noupi_1', studentId: 'stu_noupi', type: 'due', feeHeadId: 'fh_tuition', amount: 800, date: todayStr, billingPeriod: `${yr}-${mo}` }
    ]
  });
  await db.collection('tenant_data').doc(SCHOOL_NO_UPI).collection('portal').doc('config').set({
    enabled: true,
    studentsMigrated: true,
    restructured: false,
    modules: { profile: true, attendance: true, timetable: true, notices: true, exams: false, reportCards: false, fees: true, feePayment: false }
  });
  await db.collection('tenant_data').doc(SCHOOL_NO_UPI).collection('students').doc('stu_noupi').set({
    id: 'stu_noupi',
    firstName: 'Aarav',
    lastName: 'Verma',
    class: 'Class 5',
    parentEmailNorm: PARENT_EMAIL,
    status: 'Active'
  });
}

async function runTests() {
  console.log('\n========================================================');
  console.log(' V101 PARENT PORTAL FEES & ADMIN VERIFICATION TEST SUITE ');
  console.log('========================================================\n');

  await seedTestFixtures();
  const server = await startServer();

  try {
    // 1. Toggle OFF by default
    console.log('--- 1. Feature Toggle OFF + Multi-school Context ---');
    const ctxResp = await invokeParents('POST', 'context', {}, parentHeaders(PARENT_EMAIL));
    assert(ctxResp.status === 200 && Array.isArray(ctxResp.body.schools) && ctxResp.body.schools.length === 3, 'Context returns all 3 linked schools');
    const s1Ctx = ctxResp.body.schools.find(s => s.schoolId === SCHOOL_1);
    const s2Ctx = ctxResp.body.schools.find(s => s.schoolId === SCHOOL_2);
    const s3Ctx = ctxResp.body.schools.find(s => s.schoolId === SCHOOL_NO_UPI);
    assert(s1Ctx && s1Ctx.toggles.fees === true && s1Ctx.hasUpiId === true, 'School 1 has fees ON and UPI enabled');
    assert(s2Ctx && s2Ctx.toggles.fees === false, 'School 2 defaults parentPortal.fees to OFF');
    assert(s3Ctx && s3Ctx.toggles.fees === true && s3Ctx.hasUpiId === false, 'School 3 has fees ON and UPI disabled');

    const offFeesResp = await invokeParents('POST', 'fees', { schoolId: SCHOOL_2, studentId: 'stu_s2' }, parentHeaders(PARENT_EMAIL));
    assert(offFeesResp.status === 403, `fees action returns 403 when toggle is OFF (got ${offFeesResp.status})`);
    const offSubResp = await invokeParents('POST', 'submit-payment', { schoolId: SCHOOL_2, studentId: 'stu_s2', amount: 100, utr: '123456789012', paidOn: '2026-04-01' }, parentHeaders(PARENT_EMAIL));
    assert(offSubResp.status === 403, `submit-payment returns 403 when toggle is OFF (got ${offSubResp.status})`);

    // 2. Greenwood Mandatory Parity Test across ALL Greenwood students
    console.log('\n--- 2. Mandatory Greenwood Full-School Parity (Portal == Admin) ---');
    assert(fs.existsSync(GW_SNAPSHOT_PATH), 'Greenwood read-only snapshot available for parity check');
    if (fs.existsSync(GW_SNAPSHOT_PATH)) {
      const gw = JSON.parse(fs.readFileSync(GW_SNAPSHOT_PATH, 'utf8'));
      const gwFees = [];
      const seenIds = new Set();
      const pushTxn = (t) => {
        if (!t || (t.id && seenIds.has(t.id))) return;
        if (t.id) seenIds.add(t.id);
        gwFees.push(t);
      };
      (gw.legacyFees || []).forEach(pushTxn);
      Object.values(gw.feesYears || {}).forEach(yrObj => {
        Object.values((yrObj && yrObj.months) || {}).forEach(moDoc => {
          if (Array.isArray(moDoc && moDoc.transactions)) moDoc.transactions.forEach(pushTxn);
        });
        if (Array.isArray(yrObj && yrObj.legacy && yrObj.legacy.transactions)) {
          yrObj.legacy.transactions.forEach(pushTxn);
        }
      });

      const todayIso = new Date().toISOString().split('T')[0];
      const schoolDataMock = { school_name: gw.school_name, settings: gw.settings, fees: gwFees };
      let mismatches = 0;
      const mismatchDetails = [];
      for (const stu of (gw.students || [])) {
        const adminStats = PitthuFeeLedger.getStudentFeeStats(stu, gw.students, gwFees, gw.settings, todayIso);
        const adminUnpaid = PitthuFeeLedger.getStudentUnpaidDues(stu.id, gwFees, gw.settings, todayIso);
        const adminOverdue = adminUnpaid.filter(d => d.isOverdue).reduce((s, d) => s + Number(d.remaining || 0), 0);
        const portal = summarizeParentFees(stu, 'svm_bokaro_001', schoolDataMock, gwFees, todayIso);

        if (
          Math.round(adminStats.outstanding) !== Math.round(portal.summary.totalDueNow) ||
          Math.round(adminStats.totalPaid) !== Math.round(portal.summary.totalPaidAllTime) ||
          Math.round(adminStats.totalDues) !== Math.round(portal.summary.totalDuesCharged) ||
          Math.round(adminOverdue) !== Math.round(portal.summary.overdue)
        ) {
          mismatches++;
          mismatchDetails.push({ studentId: stu.id, adminStats, portal: portal.summary });
        }
      }
      if (mismatchDetails.length > 0) console.error('Parity mismatches:', mismatchDetails.slice(0, 5));
      assert(gw.students.length === 166 && mismatches === 0, `Greenwood 166/166 students portal == admin totals (checked=${gw.students.length}, mismatches=${mismatches})`);
    }

    // 3. Parent Child Isolation & Calculation Check on SCHOOL_1
    console.log('\n--- 3. Child Isolation, Multi-Child, Voided/Discount Handling, & Receipt Match ---');
    const c1Resp = await invokeParents('POST', 'fees', { schoolId: SCHOOL_1, studentId: 'stu_c1' }, parentHeaders(PARENT_EMAIL));
    const c2Resp = await invokeParents('POST', 'fees', { schoolId: SCHOOL_1, studentId: 'stu_c2' }, parentHeaders(PARENT_EMAIL));
    const otherResp = await invokeParents('POST', 'fees', { schoolId: SCHOOL_1, studentId: 'stu_other' }, parentHeaders(PARENT_EMAIL));

    assert(c1Resp.status === 200 && c1Resp.body.summary.totalDueNow === 2000, `Child 1 totalDueNow = ₹2,000 (2600 charged - 500 paid - 100 discount, voided excluded; got ${c1Resp.body.summary && c1Resp.body.summary.totalDueNow})`);
    assert(c1Resp.body.summary.overdue === 1000, `Child 1 overdue = ₹1,000 (1500 Jan + 100 fine - 600 partial; got ${c1Resp.body.summary && c1Resp.body.summary.overdue})`);
    assert(c2Resp.status === 200 && c2Resp.body.summary.totalDueNow === 2200, `Child 2 totalDueNow = ₹2,200 (separate ledger; got ${c2Resp.body.summary && c2Resp.body.summary.totalDueNow})`);
    assert(otherResp.status === 403, `Parent blocked from accessing classmate stu_other (got ${otherResp.status})`);
    assert(c1Resp.body.upi.enabled === true && c1Resp.body.upi.upiId === 'pmafees@icici', 'UPI enabled when settings.upiId is configured');

    // No UPI School
    const noUpiFees = await invokeParents('POST', 'fees', { schoolId: SCHOOL_NO_UPI, studentId: 'stu_noupi' }, parentHeaders(PARENT_EMAIL));
    assert(noUpiFees.status === 200 && noUpiFees.body.upi.enabled === false, 'No-UPI school sets upi.enabled === false');
    const noUpiSubmit = await invokeParents('POST', 'submit-payment', { schoolId: SCHOOL_NO_UPI, studentId: 'stu_noupi', amount: 800, utr: 'NOUPITEST1234', paidOn: new Date().toISOString().split('T')[0] }, parentHeaders(PARENT_EMAIL));
    assert(noUpiSubmit.status === 400, `Submit payment blocked when upiId not set (got ${noUpiSubmit.status})`);

    // 4. Submission validations, Storage upload & ZERO ledger writes
    console.log('\n--- 4. Submission Validation, Storage Proof Upload & Zero Ledger Writes ---');
    const todayStr = new Date().toISOString().split('T')[0];
    const yr = String(new Date().getFullYear());
    const mo = String(new Date().getMonth() + 1).padStart(2, '0');
    const beforeCounterSnap = await db.doc(`tenant_data/${SCHOOL_1}/counters/fee_receipts`).get();
    const beforeMonthSnap = await db.doc(`tenant_data/${SCHOOL_1}/fees_years/${yr}/months/${mo}`).get();
    const beforeLogsSnap = await db.collection(`tenant_data/${SCHOOL_1}/fee_activity_logs`).get();

    // Oversized file (> 1MB)
    const bigBuf = Buffer.alloc(1024 * 1024 + 512, 0x41);
    const oversizeResp = await invokeParents('POST', 'submit-payment', {
      schoolId: SCHOOL_1, studentId: 'stu_c1', amount: 1000, utr: 'BIGFILE123456', paidOn: todayStr,
      proof: { fileName: 'huge.jpg', mimeType: 'image/jpeg', base64Data: bigBuf.toString('base64') }
    }, parentHeaders(PARENT_EMAIL));
    assert(oversizeResp.status === 400, `Oversized (>1MB) proof file rejected (${oversizeResp.status})`);

    // Excessive amount (> 2x due = > 4000)
    const overAmtResp = await invokeParents('POST', 'submit-payment', {
      schoolId: SCHOOL_1, studentId: 'stu_c1', amount: 4001, utr: 'OVERAMT12345', paidOn: todayStr
    }, parentHeaders(PARENT_EMAIL));
    assert(overAmtResp.status === 400, `Amount > 2x current due rejected (${overAmtResp.status})`);

    // Valid submission #1 with tiny PNG proof (for Reject flow)
    const subRejectResp = await invokeParents('POST', 'submit-payment', {
      schoolId: SCHOOL_1, studentId: 'stu_c1', amount: 500, utr: 'REJ123456789', paidOn: todayStr,
      proof: { fileName: 'proof1.png', mimeType: 'image/png', dataUrl: `data:image/png;base64,${TINY_PNG_B64}` }
    }, parentHeaders(PARENT_EMAIL));
    assert(subRejectResp.status === 200 && subRejectResp.body.submission && subRejectResp.body.submission.hasProof === true, 'Valid payment submission with PNG proof succeeded');
    const rejectSubId = subRejectResp.body.submission.id;

    // Duplicate UTR rejected
    const dupUtrResp = await invokeParents('POST', 'submit-payment', {
      schoolId: SCHOOL_1, studentId: 'stu_c1', amount: 500, utr: 'rej123456789', paidOn: todayStr
    }, parentHeaders(PARENT_EMAIL));
    assert(dupUtrResp.status === 409, `Duplicate UTR rejected with 409 (got ${dupUtrResp.status})`);

    // Verify Storage object created and ZERO ledger writes occurred
    const subDocSnap = await db.doc(`tenant_data/${SCHOOL_1}/payment_submissions/${rejectSubId}`).get();
    const subDoc = subDocSnap.data();
    const [proofExists] = await admin.storage().bucket('ctrl-shift-solutions.firebasestorage.app').file(subDoc.proofPath).exists();
    assert(proofExists === true, `Proof object stored in Storage at ${subDoc.proofPath}`);

    const afterCounterSnap = await db.doc(`tenant_data/${SCHOOL_1}/counters/fee_receipts`).get();
    const afterMonthSnap = await db.doc(`tenant_data/${SCHOOL_1}/fees_years/${yr}/months/${mo}`).get();
    const afterLogsSnap = await db.collection(`tenant_data/${SCHOOL_1}/fee_activity_logs`).get();
    assert(
      JSON.stringify(beforeCounterSnap.data()) === JSON.stringify(afterCounterSnap.data()) &&
      JSON.stringify(beforeMonthSnap.data()) === JSON.stringify(afterMonthSnap.data()) &&
      beforeLogsSnap.size === afterLogsSnap.size,
      'Parent submission performs ZERO writes to fees_years, counters, or fee_activity_logs'
    );

    // 5. Security Rules + Admin Proof URL auth checks
    console.log('\n--- 5. Firestore Security Rules & Proof URL Auth ---');
    const testEnv = await initializeTestEnvironment({
      projectId: 'ctrl-shift-solutions',
      firestore: { rules: firestoreRules, host: '127.0.0.1', port: 8085 }
    });
    const parentCtx = testEnv.authenticatedContext(`parent_${require('../api/_lib/parents/auth').hashString(PARENT_EMAIL).slice(0, 24)}`, { role: 'parent' });
    const teacherCtx = testEnv.authenticatedContext('v101_teacher_1', { role: 'teacher' });
    const adminCtx = testEnv.authenticatedContext('v101_admin_1', { role: 'admin' });
    const pDb = parentCtx.firestore();
    const tDb = teacherCtx.firestore();
    const aDb = adminCtx.firestore();

    await assertFails(pDb.doc(`tenant_data/${SCHOOL_1}/payment_submissions/${rejectSubId}`).get());
    await assertFails(pDb.doc(`tenant_data/${SCHOOL_1}/payment_submissions/${rejectSubId}`).set({ status: 'approved' }, { merge: true }));
    await assertFails(tDb.doc(`tenant_data/${SCHOOL_1}/payment_submissions/${rejectSubId}`).get());
    await assertFails(tDb.doc(`tenant_data/${SCHOOL_1}/payment_submissions/${rejectSubId}`).update({ status: 'approved' }));
    await assertFails(aDb.doc(`tenant_data/${SCHOOL_1}/payment_submissions/${rejectSubId}`).update({ amount: 1 }));
    await assertSucceeds(aDb.doc(`tenant_data/${SCHOOL_1}/payment_submissions/${rejectSubId}`).get());
    passCheck('Firestore rules enforce admin-only read/review-status update on payment_submissions (parent & teacher denied)');

    // Endpoint admin-proof-url checks
    const tProof = await invokeParents('POST', 'admin-proof-url', { schoolId: SCHOOL_1, submissionId: rejectSubId }, {
      authorization: `Bearer ${(await (async () => {
        const ct = await authAdmin.createCustomToken('v101_teacher_1');
        const r = await fetch(`http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake`, {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: ct, returnSecureToken: true })
        });
        return (await r.json()).idToken;
      })())}`
    });
    assert(tProof.status === 403, `Teacher rejected from admin-proof-url (got ${tProof.status})`);

    const saProof = await invokeParents('POST', 'admin-proof-url', { schoolId: SCHOOL_1, submissionId: rejectSubId }, {
      authorization: `Bearer ${(await (async () => {
        const ct = await authAdmin.createCustomToken(SUPER_ADMIN_UID);
        const r = await fetch(`http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake`, {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: ct, returnSecureToken: true })
        });
        return (await r.json()).idToken;
      })())}`
    });
    assert(saProof.status === 403, `Super Admin impersonator UID rejected from admin-proof-url (got ${saProof.status})`);

    const aIdTok = await (async () => {
      const ct = await authAdmin.createCustomToken('v101_admin_1');
      const r = await fetch(`http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: ct, returnSecureToken: true })
      });
      return (await r.json()).idToken;
    })();
    const aProof = await invokeParents('POST', 'admin-proof-url', { schoolId: SCHOOL_1, submissionId: rejectSubId }, {
      authorization: `Bearer ${aIdTok}`
    });
    assert(aProof.status === 200 && typeof aProof.body.url === 'string' && aProof.body.url.includes('payment_proofs'), 'School Admin receives proof preview URL (200)');

    // 6. Playwright E2E + Concurrency + Offline + Screenshots
    console.log('\n--- 6. Playwright E2E, Screenshots, Offline Block & Concurrent Approval ---');
    const browser = await chromium.launch({ headless: true });

    // A) Parent Portal Browser
    const pCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const pPage = await pCtx.newPage();
    pPage.on('pageerror', err => console.error('[pPage PAGEERROR]', err.message));
    pPage.on('console', msg => { if (msg.type() === 'error') console.error('[pPage CONSOLE]', msg.text()); });
    await pPage.goto(`${BASE_URL}/parents.html`);
    await pPage.waitForSelector('#input-email', { timeout: 10000 });

    const otpCode = '654321';
    const otpSalt = 's_test_v101';
    const otpHash = require('crypto').createHash('sha256').update(otpCode + otpSalt).digest('hex');

    await pPage.fill('#input-email', PARENT_EMAIL);
    await pPage.click('#btn-send-otp');
    await pPage.waitForSelector('#view-otp:not(.hidden)', { timeout: 10000 });
    const realOtpDoc = await db.collection('parent_otp_sessions').where('email', '==', PARENT_EMAIL).get();
    const docLatest = realOtpDoc.docs.map(d => d.data()).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0];
    assert(Boolean(docLatest && docLatest.sessionId), 'Playwright send-otp created OTP session');
    // Update its hash to known 654321 so we can enter 654321 in UI
    await db.collection('parent_otp_sessions').doc(docLatest.sessionId).update({ otpHash, salt: otpSalt });
    await pPage.fill('#input-otp', otpCode);
    await pPage.click('#btn-verify-otp');

    // Wait for School Select or Parent App Dashboard
    await pPage.waitForFunction(() => {
      const s = document.getElementById('view-school-select');
      const d = document.getElementById('view-parent-app');
      return (s && !s.classList.contains('hidden')) || (d && !d.classList.contains('hidden'));
    }, null, { timeout: 15000 });
    if (await pPage.locator('#view-school-select:not(.hidden)').count() > 0) {
      // Check School 2 (toggle OFF -> hides Fees card)
      await pPage.locator('#view-school-select .card', { hasText: 'Default Off Convent' }).click();
      await pPage.waitForSelector('#view-parent-app:not(.hidden)', { timeout: 10000 });
      await pPage.waitForTimeout(300);
      const offCount = await pPage.locator('.module-card', { hasText: 'Fees & Payments' }).count();
      assert(offCount === 0, 'Playwright Parent Dashboard hides Fees & Payments card when toggle is OFF');
      await pPage.click('#btn-switch-school');
      await pPage.waitForSelector('#view-school-select:not(.hidden)', { timeout: 5000 });

      // Check School 3 (fees ON, no upiId -> Pay via UPI card hidden)
      await pPage.locator('#view-school-select .card', { hasText: 'No UPI School' }).click();
      await pPage.waitForSelector('.module-card:has-text("Fees & Payments")', { timeout: 10000 });
      await pPage.locator('.module-card', { hasText: 'Fees & Payments' }).click();
      await pPage.waitForSelector('#parent-fees-kpi-grid', { timeout: 10000 });
      const noUpiCardCount = await pPage.locator('#parent-upi-pay-card').count();
      assert(noUpiCardCount === 0, 'Playwright Parent Fees hides Pay via UPI section when upiId is unset');
      await pPage.click('#btn-back-dashboard');
      await pPage.click('#btn-switch-school');
      await pPage.waitForSelector('#view-school-select:not(.hidden)', { timeout: 5000 });

      // Select School 1 (Pitthu Model Academy)
      await pPage.locator('#view-school-select .card', { hasText: 'Pitthu Model Academy' }).click();
    }
    await pPage.waitForSelector('.module-card:has-text("Fees & Payments")', { timeout: 15000 });
    await pPage.waitForTimeout(800);
    await pPage.screenshot({ path: path.join(ARTIFACTS_DIR, 'v101_parent_fees_card.png'), fullPage: false });
    passCheck('Playwright Parent Dashboard renders Fees & Payments card');

    // Open Fees module in Parent Portal
    await pPage.locator('.module-card', { hasText: 'Fees & Payments' }).click();
    await pPage.waitForSelector('#parent-upi-pay-card', { timeout: 10000 });
    const deepHref = await pPage.locator('#upi-deep-link').getAttribute('href');
    assert(deepHref && deepHref.startsWith('upi://pay?pa=pmafees%40icici&pn=Pitthu%20Model%20Academy&am=2000&cu=INR'), `UPI deep link format matches spec (${deepHref})`);
    const qrHasPixels = await pPage.evaluate(() => {
      const c = document.getElementById('upi-qr-canvas');
      return c && c.width > 50 && c.height > 50;
    });
    assert(qrHasPixels, 'Vendored QR canvas rendered UPI QR code');

    // Submit a payment proof via Parent Portal UI for later Admin Approve concurrency test
    await pPage.fill('#sub-amount', '1000');
    await pPage.fill('#sub-utr', '412345678901');
    await pPage.setInputFiles('#sub-proof-file', {
      name: 'upi_receipt.png',
      mimeType: 'image/png',
      buffer: Buffer.from(TINY_PNG_B64, 'base64')
    });
    await pPage.locator('#parent-upi-pay-card').scrollIntoViewIfNeeded();
    await pPage.screenshot({ path: path.join(ARTIFACTS_DIR, 'v101_parent_upi_pay.png'), fullPage: false });
    await pPage.click('#btn-submit-payment-proof');
    await pPage.waitForSelector('#parent-submissions-card:has-text("412345678901")', { timeout: 15000 });
    passCheck('Parent submitted UPI proof 412345678901 via UI');

    // View Receipt modal check
    await pPage.locator('.parent-view-receipt-btn').first().click();
    await pPage.waitForSelector('#modal-receipt-overlay:not(.hidden)', { timeout: 5000 });
    const rcptText = await pPage.locator('#modal-receipt-body').textContent();
    assert(rcptText && rcptText.includes('PMA/2026-27/000001') && rcptText.includes('FEE RECEIPT'), 'Parent View Receipt displays read-only receipt matching Admin ledger');
    await pPage.click('#btn-close-receipt-modal');

    // B) Admin Browser 1 & Admin Browser 2 (Concurrent Approval + Offline + Reject)
    async function openAdminBrowser() {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' });
      const page = await ctx.newPage();
      await page.goto(`${BASE_URL}/index.html?test_subdomain=v101s1&emulator_port=8085&auth_emulator_port=9099`, { waitUntil: 'load' });
      await page.waitForSelector('#admin-username', { timeout: 15000 });
      await page.fill('#admin-username', 'pma_admin');
      await page.fill('#admin-password', 'V101Admin#Pass');
      await page.click('#login-submit-btn');
      await page.waitForFunction(() => {
        const app = document.getElementById('app-layout');
        return app && !app.classList.contains('hidden') && !!(window.SchoolApp && window.SchoolApp.tenantInitialized && window.SchoolApp.currentUser);
      }, null, { timeout: 25000 });
      await page.click('.nav-item[data-page="fees"]');
      await page.waitForSelector('#btn-tab-requests', { timeout: 15000 });
      await page.click('#btn-tab-requests');
      await page.waitForSelector('#payment-requests-table', { timeout: 15000 });
      return { ctx, page };
    }

    const admin1 = await openAdminBrowser();
    await admin1.page.waitForFunction(() => {
      const l = document.getElementById('global-loader');
      return (!l || l.classList.contains('hidden'));
    }, null, { timeout: 10000 }).catch(() => {});
    await admin1.page.waitForTimeout(450);
    await admin1.page.screenshot({ path: path.join(ARTIFACTS_DIR, 'v101_admin_payment_requests.png'), fullPage: false });

    // Click View Proof -> verifies signed/emulator URL loads in modal
    await admin1.page.locator('tr:has-text("REJ123456789") .req-view-proof-btn').click();
    await admin1.page.waitForSelector('#modal-body img', { timeout: 10000 });
    const imgSrc = await admin1.page.locator('#modal-body img').getAttribute('src');
    assert(Boolean(imgSrc && imgSrc.includes('payment_proofs')), 'Admin Proof Preview modal displays uploaded screenshot');
    await admin1.page.evaluate(() => SchoolApp.closeModal());

    // Open Approve on 412345678901 -> check prefill -> Cancel stays pending
    await admin1.page.locator('tr:has-text("412345678901") .req-approve-btn').click();
    await admin1.page.waitForSelector('#pay-gross-amount', { timeout: 5000 });
    const preAmount = await admin1.page.inputValue('#pay-gross-amount');
    const preMode = await admin1.page.inputValue('#pay-mode');
    const preRemarks = await admin1.page.inputValue('#pay-remarks');
    assert(preAmount === '1000' && preMode === 'UPI' && preRemarks.includes('412345678901'), `Collect Fee prefilled accurately (amt=${preAmount}, mode=${preMode}, remarks=${preRemarks})`);
    await admin1.page.waitForTimeout(400);
    await admin1.page.screenshot({ path: path.join(ARTIFACTS_DIR, 'v101_admin_prefilled_collect_fee.png'), fullPage: false });
    await admin1.page.click('button:has-text("Cancel")');
    await admin1.page.waitForTimeout(300);

    // Offline approve attempt -> blocked & stays pending!
    await admin1.page.locator('tr:has-text("412345678901") .req-approve-btn').click();
    await admin1.page.waitForSelector('#collect-payment-save-btn', { timeout: 5000 });
    await admin1.ctx.setOffline(true);
    await admin1.page.evaluate(() => window.dispatchEvent(new Event('offline')));
    await admin1.page.click('#collect-payment-save-btn');
    await admin1.page.waitForTimeout(600);
    const offlineBlockedReason = await admin1.page.evaluate(() => window.SchoolApp && window.SchoolApp._lastFeeSaveBlockedReason);
    assert(offlineBlockedReason === 'offline', 'Offline approve blocked per v99.3 rule');
    await admin1.ctx.setOffline(false);
    await admin1.page.evaluate(() => window.dispatchEvent(new Event('online')));
    await admin1.page.evaluate(() => SchoolApp.closeModal());

    // Concurrent TWO-ADMIN approval on same submission 412345678901
    const admin2 = await openAdminBrowser();
    await Promise.all([
      admin1.page.locator('tr:has-text("412345678901") .req-approve-btn').click(),
      admin2.page.locator('tr:has-text("412345678901") .req-approve-btn').click()
    ]);
    await Promise.all([
      admin1.page.waitForSelector('#collect-payment-save-btn'),
      admin2.page.waitForSelector('#collect-payment-save-btn')
    ]);
    await Promise.all([
      admin1.page.click('#collect-payment-save-btn'),
      admin2.page.click('#collect-payment-save-btn')
    ]);
    await admin1.page.waitForTimeout(2500);
    await admin2.page.waitForTimeout(1000);

    // Check Firestore: EXACTLY 1 payment with UTR 412345678901 and counter = 3 (was 2)
    const afterApproveMonth = await db.doc(`tenant_data/${SCHOOL_1}/fees_years/${yr}/months/${mo}`).get();
    const afterApproveCounter = await db.doc(`tenant_data/${SCHOOL_1}/counters/fee_receipts`).get();
    const utrsAdded = (afterApproveMonth.data().transactions || []).filter(t => String(t.remarks || '').includes('412345678901'));
    assert(utrsAdded.length === 1 && afterApproveCounter.data()['2026-27'] === 3, `Concurrent two-admin approve produced EXACTLY 1 payment (count=${utrsAdded.length}) and serial 3`);

    // Close post-payment receipt modal on whichever admin won concurrent approval
    await admin1.page.evaluate(() => SchoolApp.closeModal());
    await admin2.page.evaluate(() => SchoolApp.closeModal());

    // Confirm second approve is blocked / Approved tab shows receiptNo
    await admin1.page.click('button.req-filter-btn[data-filter="approved"]');
    await admin1.page.waitForSelector('tr:has-text("412345678901")', { timeout: 5000 });
    const secondApproveCount = await admin1.page.locator('tr:has-text("412345678901") .req-approve-btn').count();
    assert(secondApproveCount === 0, 'Approved submission hides/disables Approve button (second approve blocked)');

    // Verify Reject flow with required reason on REJ123456789
    await admin1.page.click('button.req-filter-btn[data-filter="pending"]');
    await admin1.page.locator('tr:has-text("REJ123456789") .req-reject-btn').click();
    await admin1.page.waitForSelector('#confirm-reject-submission-btn', { timeout: 5000 });
    // Blank reason must stay open and not reject
    await admin1.page.click('#confirm-reject-submission-btn');
    await admin1.page.waitForTimeout(300);
    assert(await admin1.page.locator('#confirm-reject-submission-btn').isVisible(), 'Reject requires non-empty reason');
    await admin1.page.fill('#reject-submission-reason', 'UTR mismatch in bank statement');
    await admin1.page.click('#confirm-reject-submission-btn');
    await admin1.page.waitForTimeout(1000);

    // Parent refreshes Fees view to confirm Approved (receiptNo) and Rejected (reason) + screenshot
    await pPage.reload();
    await pPage.waitForSelector('.module-card:has-text("Fees & Payments")', { timeout: 15000 });
    await pPage.locator('.module-card', { hasText: 'Fees & Payments' }).click();
    await pPage.waitForSelector('#parent-submissions-card:has-text("Approved")', { timeout: 10000 });
    const subCardText = await pPage.locator('#parent-submissions-card').textContent();
    assert(subCardText.includes('PMA/2026-27/000003') && subCardText.includes('UTR mismatch in bank statement'), 'Parent sees Approved receiptNo and Rejected reason');
    await pPage.locator('#parent-submissions-card').scrollIntoViewIfNeeded();
    await pPage.screenshot({ path: path.join(ARTIFACTS_DIR, 'v101_parent_submission_status.png'), fullPage: false });

    // 7. Max 5 Pending per child + 10/hour rate limit check
    console.log('\n--- 7. Max Pending (5/child) & Hourly Rate Limit (10/hr) ---');
    // Reset rate limit counter slightly to test max 5 pending cleanly first on stu_c2 (currently 0 pending)
    for (let i = 1; i <= 5; i++) {
      const r = await invokeParents('POST', 'submit-payment', {
        schoolId: SCHOOL_1, studentId: 'stu_c2', amount: 100, utr: `LIMITP0000${i}`, paidOn: todayStr
      }, parentHeaders(PARENT_EMAIL));
      assert(r.status === 200, `stu_c2 pending submission ${i}/5 allowed`);
    }
    const r6 = await invokeParents('POST', 'submit-payment', {
      schoolId: SCHOOL_1, studentId: 'stu_c2', amount: 100, utr: 'LIMITP00006', paidOn: todayStr
    }, parentHeaders(PARENT_EMAIL));
    assert(r6.status === 400, `6th pending submission per child blocked with 400 (got ${r6.status})`);

    // Force rate limit to 10 entries -> 11th blocked with 429
    const rlRef = db.doc(`tenant_data/${SCHOOL_1}/parent_payment_ratelimits/${require('../api/_lib/parents/auth').hashString(PARENT_EMAIL)}`);
    await rlRef.set({ timestamps: Array(10).fill(Date.now()) });
    const rlResp = await invokeParents('POST', 'submit-payment', {
      schoolId: SCHOOL_1, studentId: 'stu_c1', amount: 100, utr: 'RATELIM99999', paidOn: todayStr
    }, parentHeaders(PARENT_EMAIL));
    assert(rlResp.status === 429, `11th submission in 1h blocked with 429 rate limit (got ${rlResp.status})`);

    // Accounts Day Book Posting Parity check
    const acctCheck = await admin1.page.evaluate(() => {
      if (!SchoolApp.modules || !SchoolApp.modules.accounts || typeof SchoolApp.modules.accounts.getDayBookVouchers !== 'function') {
        return { skipped: false, ok: false, reason: 'accounts module missing getDayBookVouchers' };
      }
      const today = new Date().toISOString().split('T')[0];
      const vouchers = SchoolApp.modules.accounts.getDayBookVouchers(today, today);
      const vParentUpi = vouchers.find(v => v.no === 'FEE-PMA/2026-27/000003');
      // Simulate manual UPI txn with identical amount 1000
      SchoolApp.store.fees.push({ id: 'manual_upi_sim', studentId: 'stu_c2', type: 'payment', amount: 1000, mode: 'UPI', date: today, receiptNo: 'MANUAL-TEST-1', remarks: 'Manual UPI test' });
      const vouchers2 = SchoolApp.modules.accounts.getDayBookVouchers(today, today);
      const vManual = vouchers2.find(v => v.no === 'FEE-MANUAL-TEST-1');
      SchoolApp.store.fees.pop();
      const match = vParentUpi && vManual &&
        JSON.stringify(vParentUpi.lines) === JSON.stringify(vManual.lines);
      return { ok: Boolean(match), vParentUpi: vParentUpi && vParentUpi.lines, vManual: vManual && vManual.lines };
    });
    assert(acctCheck.ok, `Accounts Day Book posting for approved parent UPI matches manual UPI identically (${JSON.stringify(acctCheck.vParentUpi)})`);

    // Super Admin Impersonation view-only check in UI
    await admin1.page.evaluate(() => {
      sessionStorage.setItem('isImpersonating', 'true');
      if (window.FeesModule && typeof window.FeesModule.render === 'function') window.FeesModule.render();
    });
    await admin1.page.waitForTimeout(300);
    const impApproveCount = await admin1.page.locator('.req-approve-btn').count();
    assert(impApproveCount === 0, 'Super Admin impersonation hides/disables Approve buttons on Payment Requests');
    await admin1.page.evaluate(() => sessionStorage.removeItem('isImpersonating'));

    // Teacher Role login check: cannot see or approve Payment Requests
    const teacherCtxUi = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
    const teacherPage = await teacherCtxUi.newPage();
    await teacherPage.goto(`${BASE_URL}/index.html?test_subdomain=v101s1&emulator_port=8085&auth_emulator_port=9099`, { waitUntil: 'load' });
    await teacherPage.waitForSelector('#admin-username', { timeout: 15000 });
    await teacherPage.click('button[data-role="teacher"]');
    await teacherPage.fill('#teacher-email', 'teacher1@v101.test');
    await teacherPage.fill('#teacher-password', 'V101Teacher#Pass');
    await teacherPage.click('#login-submit-btn');
    await teacherPage.waitForFunction(() => {
      const app = document.getElementById('app-layout');
      return app && !app.classList.contains('hidden') && !!(window.SchoolApp && window.SchoolApp.tenantInitialized && window.SchoolApp.currentUser);
    }, null, { timeout: 25000 });
    const teacherFeesTabVisible = await teacherPage.locator('.nav-item[data-page="fees"]').isVisible().catch(() => false);
    const teacherReqTabCount = await teacherPage.locator('#btn-tab-requests').count();
    assert(!teacherFeesTabVisible && teacherReqTabCount === 0, 'Teacher role cannot access Fee Payment Requests in UI');
    await teacherCtxUi.close();

    // Clean close
    await pCtx.close();
    await admin1.ctx.close();
    await admin2.ctx.close();
    await browser.close();
    await testEnv.cleanup();
  } finally {
    server.close();
  }

  console.log(`\nSUMMARY: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}

function passCheck(msg) {
  console.log(`  PASS: ${msg}`);
  passed++;
}

runTests().catch(err => {
  console.error('FATAL ERROR:', err);
  process.exit(1);
});

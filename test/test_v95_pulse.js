'use strict';

if (!process.env.FIRESTORE_EMULATOR_HOST) {
  console.error('\n❌ FATAL: Refusing to run test/test_v95_pulse.js without FIRESTORE_EMULATOR_HOST!');
  process.exit(1);
}
if (!process.env.FIREBASE_AUTH_EMULATOR_HOST) {
  process.env.FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:9099';
}

const { initializeTestEnvironment, assertFails, assertSucceeds } = require('@firebase/rules-unit-testing');
const firebase = require('firebase/compat/app');
require('firebase/compat/firestore');
const { chromium } = require('playwright');
const express = require('express');
const http = require('http');
const path = require('path');
const fs = require('fs');
const assert = require('assert');
const admin = require('firebase-admin');
const bcrypt = require('bcryptjs');

const {
  MOCK_SEED_IDS,
  DAY_MS,
  getIstDateString,
  shiftIstDateString,
  computeHealthStatus,
  computeWhatStopped,
  classifyFeeLogKind,
  summarizeFeeTransactions,
  findDuplicateSchoolGroups,
  filterMockRecovery,
  filterMockTickets,
  filterMockAuditLogs
} = require('../api/_lib/pulse-utils');

const ROOT = path.resolve(__dirname, '..');
const rulesContent = fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8');

if (!admin.apps.length) {
  const saPath = path.join(ROOT, 'service-account-key.json');
  if (fs.existsSync(saPath)) {
    admin.initializeApp({ credential: admin.credential.cert(require(saPath)) });
  } else {
    admin.initializeApp({ projectId: 'ctrl-shift-solutions' });
  }
}
const db = admin.firestore();

const TEST_PORT = 3495;
const TEST_SCHOOL = 'v95_pulse_test_school';
let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`  ✔ PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ✖ FAIL: ${name}`);
    console.error(`     ${err && err.stack ? err.stack : err}`);
    failed++;
  }
}

async function startServer() {
  const app = express();
  app.use(express.json());
  app.use(express.static(ROOT));
  app.post('/api/verify-school-access', require('../api/verify-school-access.js'));
  app.all('/api/client-log', require('../api/verify-school-access.js'));
  app.all('/api/sa-pulse', require('../api/sa-pulse.js'));
  app.all('/api/parents', require('../api/parents.js'));
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(TEST_PORT, () => resolve(server));
  });
}

async function seedBrowserSchool() {
  const nowDate = new Date();
  const curYr = String(nowDate.getFullYear());
  const curMo = String(nowDate.getMonth() + 1).padStart(2, '0');
  const curDay = nowDate.toISOString().slice(0, 10);
  const passHash = bcrypt.hashSync('V95Admin@123', 10);

  await db.collection('schools').doc(TEST_SCHOOL).set({
    school_id: TEST_SCHOOL,
    school_name: 'V95 Pulse Academy',
    subdomain: 'v95-test',
    plan: 'Pro',
    status: 'Active',
    phone: '+91 90000 11111',
    email: 'v95@pulse.test',
    storageVersion: 2,
    allowed_features: ['dashboard', 'admin', 'students', 'teachers', 'attendance', 'fees', 'fee_ledger', 'exams']
  });

  const tenantRef = db.collection('tenant_data').doc(TEST_SCHOOL);
  await tenantRef.collection('private').doc('credentials').set({
    adminUsername: 'v95admin',
    adminPassword: passHash,
    teachers: {},
    deletedTeachers: {}
  });

  const stu = {
    id: 'v95_s1',
    schoolId: TEST_SCHOOL,
    firstName: 'Ananya',
    lastName: 'Verma',
    class: 'Class 1',
    section: 'A',
    rollNumber: '1',
    status: 'Active',
    createdAt: new Date().toISOString()
  };
  await tenantRef.collection('students').doc(stu.id).set(stu);

  await tenantRef.collection('fees_years').doc(curYr).collection('months').doc(curMo).set({
    transactions: [
      {
        id: 'due_v95_1',
        type: 'due',
        studentId: stu.id,
        amount: 5000,
        grossAmount: 5000,
        discount: 0,
        date: curDay,
        timestamp: new Date().toISOString(),
        feeHeadId: 'fh_tuition',
        feeHeadName: 'Tuition Fee',
        description: 'Monthly Tuition Due'
      }
    ]
  });

  await tenantRef.collection('counters').doc('fee_receipts').set({
    '2026-27': 0
  });

  await tenantRef.set({
    storageVersion: 2,
    studentsMigrated: true,
    restructured: true,
    feeLogMigrated: true,
    settings: {
      schoolName: 'V95 Pulse Academy',
      academicYear: '2026-2027',
      storageVersion: 2,
      credentialsIsolated: true,
      studentsMigrated: true,
      restructured: true,
      feeLogMigrated: true,
      classes: ['Class 1'],
      feeHeads: [{ id: 'fh_tuition', name: 'Tuition Fee', defaultAmount: 5000 }],
      feeStructure: { 'Class 1': { fh_tuition: 5000 } }
    },
    students: [stu],
    teachers: [],
    fees: []
  });
}

(async () => {
  console.log('================================================================');
  console.log('   v95 SCHOOL PULSE TEST SUITE');
  console.log('================================================================');

  // Ensure sa-pulse mock SA header works in emulator test process
  process.env.MOCK_ONBOARDING_MODE = 'true';

  // ── GROUP 1: Firestore Rules for usage_daily ─────────────────────────────
  console.log('\n=== 1. Firestore Rules: usage_daily ===');
  const testEnv = await initializeTestEnvironment({
    projectId: 'ctrl-shift-solutions',
    firestore: {
      rules: rulesContent,
      host: '127.0.0.1',
      port: 8085
    }
  });
  await testEnv.clearFirestore();

  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const rdb = ctx.firestore();
    await rdb.doc('school_access/admin_s1').set({ schoolId: 'school_alpha', role: 'admin' });
    await rdb.doc('school_access/teacher_s1').set({ schoolId: 'school_alpha', role: 'teacher', teacherId: 'T1' });
    await rdb.doc('school_access/staff_s1').set({ schoolId: 'school_alpha', role: 'accountant' });
    await rdb.doc('school_access/admin_s2').set({ schoolId: 'school_beta', role: 'admin' });
    await rdb.doc('tenant_data/school_alpha').set({ settings: { schoolName: 'Alpha' } });
    await rdb.doc('tenant_data/school_beta').set({ settings: { schoolName: 'Beta' } });
    // Doc pre-populated with parent login via Admin SDK to verify subsequent admin update preserves logins_parent
    await rdb.doc('tenant_data/school_alpha/usage_daily/2026-11-28').set({
      logins_parent: 2,
      last_seen_at: new Date(),
      last_seen_role: 'parent'
    });
  });

  const inc1 = firebase.firestore.FieldValue.increment(1);
  const inc50 = firebase.firestore.FieldValue.increment(50);
  const srvTs = firebase.firestore.FieldValue.serverTimestamp();

  const adminS1 = testEnv.authenticatedContext('admin_s1').firestore();
  const teacherS1 = testEnv.authenticatedContext('teacher_s1').firestore();
  const staffS1 = testEnv.authenticatedContext('staff_s1').firestore();
  const adminS2 = testEnv.authenticatedContext('admin_s2').firestore();
  const saDb = testEnv.authenticatedContext('cq647u1GfCXISzf7XMw8pxH76I72').firestore();
  const strangerDb = testEnv.authenticatedContext('stranger_uid').firestore();

  const todayIst = getIstDateString();

  await test('1.1: Admin create + increment(1) on usage_daily succeeds', async () => {
    await assertSucceeds(
      adminS1.doc(`tenant_data/school_alpha/usage_daily/${todayIst}`).set({
        logins_admin: inc1,
        last_seen_at: srvTs,
        last_seen_role: 'admin'
      }, { merge: true })
    );
  });

  await test('1.2: Teacher update + increment(1) on same usage_daily doc succeeds', async () => {
    await assertSucceeds(
      teacherS1.doc(`tenant_data/school_alpha/usage_daily/${todayIst}`).set({
        logins_teacher: inc1,
        last_seen_at: srvTs,
        last_seen_role: 'teacher'
      }, { merge: true })
    );
  });

  await test('1.2b: Role mismatch (teacher->logins_admin, admin->logins_teacher) & client logins_parent DENIED', async () => {
    // Teacher tries to increment logins_admin (with either role label)
    await assertFails(
      teacherS1.doc(`tenant_data/school_alpha/usage_daily/${todayIst}`).set({
        logins_admin: inc1,
        last_seen_at: srvTs,
        last_seen_role: 'admin'
      }, { merge: true })
    );
    await assertFails(
      teacherS1.doc(`tenant_data/school_alpha/usage_daily/${todayIst}`).set({
        logins_admin: inc1,
        last_seen_at: srvTs,
        last_seen_role: 'teacher'
      }, { merge: true })
    );
    // Admin tries to increment logins_teacher
    await assertFails(
      adminS1.doc(`tenant_data/school_alpha/usage_daily/${todayIst}`).set({
        logins_teacher: inc1,
        last_seen_at: srvTs,
        last_seen_role: 'admin'
      }, { merge: true })
    );
    // Client attempts to write logins_parent (create & update)
    await assertFails(
      adminS1.doc('tenant_data/school_alpha/usage_daily/2026-11-29').set({
        logins_parent: inc1,
        last_seen_at: srvTs,
        last_seen_role: 'parent'
      }, { merge: true })
    );
    await assertFails(
      teacherS1.doc('tenant_data/school_alpha/usage_daily/2026-11-28').set({
        logins_parent: inc1,
        last_seen_at: srvTs,
        last_seen_role: 'parent'
      }, { merge: true })
    );
    // Staff role increments logins_staff (allowed) and fails logins_admin (denied)
    await assertSucceeds(
      staffS1.doc('tenant_data/school_alpha/usage_daily/2026-11-27').set({
        logins_staff: inc1,
        last_seen_at: srvTs,
        last_seen_role: 'staff'
      }, { merge: true })
    );
    await assertFails(
      staffS1.doc('tenant_data/school_alpha/usage_daily/2026-11-27').set({
        logins_admin: inc1,
        last_seen_at: srvTs,
        last_seen_role: 'admin'
      }, { merge: true })
    );
    // Admin updates existing doc that already has Admin SDK logins_parent=2
    await assertSucceeds(
      adminS1.doc('tenant_data/school_alpha/usage_daily/2026-11-28').set({
        logins_admin: inc1,
        last_seen_at: srvTs,
        last_seen_role: 'admin'
      }, { merge: true })
    );
  });

  await test('1.3: Setting logins_admin: 50 (create and update) is rejected', async () => {
    await assertFails(
      adminS1.doc('tenant_data/school_alpha/usage_daily/2026-12-01').set({
        logins_admin: 50,
        last_seen_at: srvTs,
        last_seen_role: 'admin'
      })
    );
    await assertFails(
      adminS1.doc(`tenant_data/school_alpha/usage_daily/${todayIst}`).set({
        logins_admin: inc50,
        last_seen_at: srvTs,
        last_seen_role: 'admin'
      }, { merge: true })
    );
  });

  await test('1.4: Unknown fields or invalid role rejected', async () => {
    await assertFails(
      adminS1.doc('tenant_data/school_alpha/usage_daily/2026-12-02').set({
        logins_admin: inc1,
        last_seen_at: srvTs,
        last_seen_role: 'admin',
        evil_field: true
      }, { merge: true })
    );
    await assertFails(
      adminS1.doc('tenant_data/school_alpha/usage_daily/2026-12-02').set({
        logins_admin: inc1,
        last_seen_at: srvTs,
        last_seen_role: 'hacker'
      }, { merge: true })
    );
  });

  await test('1.5: Cross-school write rejected', async () => {
    await assertFails(
      adminS2.doc('tenant_data/school_alpha/usage_daily/2026-12-03').set({
        logins_admin: inc1,
        last_seen_at: srvTs,
        last_seen_role: 'admin'
      }, { merge: true })
    );
  });

  await test('1.6: Delete rejected even for admin and super admin', async () => {
    await assertFails(adminS1.doc(`tenant_data/school_alpha/usage_daily/${todayIst}`).delete());
    await assertFails(saDb.doc(`tenant_data/school_alpha/usage_daily/${todayIst}`).delete());
  });

  await test('1.7: Non-member read & write rejected; Super Admin read allowed and SA write blocked', async () => {
    await assertFails(strangerDb.doc(`tenant_data/school_alpha/usage_daily/${todayIst}`).get());
    await assertFails(strangerDb.doc(`tenant_data/school_alpha/usage_daily/${todayIst}`).set({
      logins_admin: inc1, last_seen_at: srvTs, last_seen_role: 'admin'
    }, { merge: true }));
    await assertSucceeds(saDb.doc(`tenant_data/school_alpha/usage_daily/${todayIst}`).get());
    await assertFails(saDb.doc(`tenant_data/school_alpha/usage_daily/2026-12-04`).set({
      logins_admin: inc1, last_seen_at: srvTs, last_seen_role: 'admin'
    }, { merge: true }));
  });

  // ── GROUP 5: computeHealthStatus & pure utils ────────────────────────────
  console.log('\n=== 5. computeHealthStatus Boundary Cases ===');
  const fixedNow = Date.parse('2026-12-06T12:00:00.000Z');

  await test('5.1: Boundary classification 3d / 4d / 10d / 11d / 30d / 31d / never / is_test', async () => {
    assert.strictEqual(computeHealthStatus({ lastActivityAt: new Date(fixedNow - 3 * DAY_MS).toISOString() }, {}, fixedNow).status, 'active');
    assert.strictEqual(computeHealthStatus({ lastActivityAt: new Date(fixedNow - 4 * DAY_MS).toISOString() }, {}, fixedNow).status, 'slowing');
    assert.strictEqual(computeHealthStatus({ lastActivityAt: new Date(fixedNow - 10 * DAY_MS).toISOString() }, {}, fixedNow).status, 'slowing');
    assert.strictEqual(computeHealthStatus({ lastActivityAt: new Date(fixedNow - 11 * DAY_MS).toISOString() }, {}, fixedNow).status, 'at_risk');
    assert.strictEqual(computeHealthStatus({ lastActivityAt: new Date(fixedNow - 30 * DAY_MS).toISOString() }, {}, fixedNow).status, 'at_risk');
    assert.strictEqual(computeHealthStatus({ lastActivityAt: new Date(fixedNow - 31 * DAY_MS).toISOString() }, {}, fixedNow).status, 'dormant');
    assert.strictEqual(computeHealthStatus({}, {}, fixedNow).status, 'dormant');
    assert.strictEqual(computeHealthStatus({ lastActivityAt: new Date(fixedNow).toISOString() }, { is_test: true }, fixedNow).status, 'test');
  });

  await test('5.2: findDuplicateSchoolGroups (same_tenant vs same_metadata) & computeWhatStopped', async () => {
    const dups = findDuplicateSchoolGroups([
      { doc_id: 'gw_1', school_id: 'gw_tenant', school_name: 'Greenwood School', subdomain: 'greenwood', phone: '+91 98351 24680', email: 'gw@x.in' },
      { doc_id: 'gw_2', school_id: 'gw_tenant', school_name: 'Greenwood School', subdomain: 'svm-bokaro', phone: '+91 98351 24680', email: 'gw@x.in' },
      { doc_id: 's1', school_id: 'tenant_s1', school_name: 'Sunrise Academy', subdomain: 'sunrise1', phone: '+91 98765-43210', email: 'a@b.in' },
      { doc_id: 's2', school_id: 'tenant_s2', school_name: 'sunrise academy!', subdomain: 'sunrise2', phone: '1234567890', email: 'x@y.in' }
    ]);
    const sameTenant = dups.find(d => d.type === 'same_tenant');
    assert.ok(sameTenant, 'Should detect same-tenant duplicate');
    assert.strictEqual(sameTenant.reason, 'Same data — duplicate entry');
    const sameMeta = dups.find(d => d.type === 'same_metadata');
    assert.ok(sameMeta, 'Should detect same-name different-tenant duplicate');
    assert.ok(sameMeta.reason.includes('different data'));
    const reason = computeWhatStopped({ lastFeeAt: new Date(fixedNow - 6 * DAY_MS).toISOString(), fees7dCount: 0, logins7d: 2 }, fixedNow);
    assert.ok(reason.includes('Fee entries stopped'), 'Expected fee-stopped reason, got: ' + reason);
  });

  await test('5.3: summarizeFeeTransactions excludes charges, voided txns, reversals, and classifies logs', async () => {
    const curDay = '2026-12-06';
    const sumChargesOnly = summarizeFeeTransactions([
      { id: 'd1', type: 'due', amount: 2500, date: '2026-12-02' }
    ], curDay);
    assert.strictEqual(sumChargesOnly.fees30dCount, 0);
    assert.strictEqual(sumChargesOnly.fees30dAmount, 0);

    const sumMixed = summarizeFeeTransactions([
      { id: 'd1', type: 'due', amount: 5000, date: '2026-12-02' },
      { id: 'p1', type: 'payment', amount: 1800, grossAmount: 2000, discount: 200, date: '2026-12-03' },
      { id: 'p2', type: 'payment', amount: 900, isVoided: true, date: '2026-12-03' },
      { id: 'p3', type: 'payment', amount: 1100, date: '2026-11-20' },
      { id: 'r3', type: 'payment', amount: -1100, isReversal: true, originalTxnId: 'p3', date: '2026-11-25' }
    ], curDay);
    assert.strictEqual(sumMixed.fees30dCount, 1);
    assert.strictEqual(sumMixed.fees30dAmount, 1800);

    assert.strictEqual(classifyFeeLogKind({ feeHeadName: 'Payment (Cash)' }), 'Payment');
    assert.strictEqual(classifyFeeLogKind({ feeHeadName: 'Void / Reversal' }), 'Void');
    assert.strictEqual(classifyFeeLogKind({ feeHeadName: 'Monthly Tuition Fee - December 2026' }), 'Charge added');
  });

  // ── GROUP 7: MOCK_SEED_IDS Filter ────────────────────────────────────────
  console.log('\n=== 7. MOCK_SEED_IDS Filter ===');
  await test('7.1: Strips mock seed recovery, tickets, and audit logs while preserving real entries', async () => {
    const rec = filterMockRecovery([
      { id: 'rec_001', school_name: 'DAV' },
      { id: 'real_rec_99', school_name: 'Greenwood' }
    ]);
    assert.deepStrictEqual(rec.map(r => r.id), ['real_rec_99']);

    const tkt = filterMockTickets([
      { ticket_id: 'TKT-101' },
      { ticket_id: 'TKT-102' },
      { ticket_id: 'TKT-103' },
      { ticket_id: 'TKT-900', school_name: 'Real School' }
    ]);
    assert.deepStrictEqual(tkt.map(t => t.ticket_id), ['TKT-900']);

    const logs = filterMockAuditLogs([
      { school_id: 'svm_bokaro_001', timestamp: MOCK_SEED_IDS.auditTimestamps[0], action: 'fake' },
      { school_id: 'greenwood_001', timestamp: '2026-12-06 10:00', action: 'real' }
    ]);
    assert.strictEqual(logs.length, 1);
    assert.strictEqual(logs[0].action, 'real');
  });

  // ── GROUP 2, 3, 4 & 6: Server + Emulator + Playwright E2E ────────────────
  await testEnv.clearFirestore();
  await seedBrowserSchool();

  const server = await startServer();

  // Seed additional pulse schools for api/sa-pulse tests (restructured, 150-payment no-cap, charge-only, legacy, same-tenant duplicate)
  const curYr = todayIst.slice(0, 4);
  const curMo = todayIst.slice(5, 7);

  // 1) Active restructured school with 1 payment + 1 charge + 1 voided/reversed in fees_years
  await db.collection('schools').doc('school_pulse_api').set({
    school_id: 'school_pulse_api',
    school_name: 'Pulse API Model School',
    subdomain: 'pulse-api',
    plan: 'Premium',
    status: 'Active',
    phone: '9123456789',
    email: 'pulse@school.in',
    admin_name: 'Principal Meera'
  });
  await db.collection('tenant_data').doc('school_pulse_api').set({
    settings: { schoolName: 'Pulse API Model School', restructured: true, storageVersion: 2 }
  });
  const yesterdayIst = shiftIstDateString(todayIst, -1);
  await db.collection('tenant_data').doc('school_pulse_api').collection('usage_daily').doc(todayIst).set({
    logins_admin: 2,
    logins_teacher: 3,
    last_seen_at: admin.firestore.FieldValue.serverTimestamp(),
    last_seen_role: 'teacher'
  });
  await db.collection('tenant_data').doc('school_pulse_api').collection('usage_daily').doc(yesterdayIst).set({
    logins_parent: 4,
    last_seen_at: admin.firestore.FieldValue.serverTimestamp(),
    last_seen_role: 'parent'
  });
  await db.collection('tenant_data').doc('school_pulse_api').collection('fees_years').doc(curYr).collection('months').doc(curMo).set({
    transactions: [
      { id: 'due_charge_1', type: 'due', amount: 1600, date: todayIst, timestamp: new Date().toISOString() },
      { id: 'pay_ok_1', type: 'payment', amount: 2500, grossAmount: 2700, discount: 200, date: todayIst, timestamp: new Date().toISOString() },
      { id: 'pay_void_1', type: 'payment', amount: 900, isVoided: true, date: todayIst, timestamp: new Date().toISOString() },
      { id: 'rev_1', type: 'payment', amount: -900, isReversal: true, originalTxnId: 'pay_void_1', date: todayIst, timestamp: new Date().toISOString() }
    ]
  });
  await db.collection('tenant_data').doc('school_pulse_api').collection('fee_activity_logs').doc('flog_1').set({
    timestamp: new Date().toISOString(),
    feeHeadName: 'Payment (Cash)',
    amount: 2500,
    studentName: 'Kabir Das',
    receiptNo: 'PA/001',
    addedBy: 'Admin'
  });
  await db.collection('tenant_data').doc('school_pulse_api').collection('fee_activity_logs').doc('flog_charge').set({
    timestamp: new Date(Date.now() - 60000).toISOString(),
    feeHeadName: 'Tuition Fee',
    amount: 1600,
    studentName: 'Kabir Das',
    addedBy: 'Admin'
  });
  await db.collection('tenant_data').doc('school_pulse_api').collection('students').doc('ps_1').set({
    id: 'ps_1',
    schoolId: 'school_pulse_api',
    name: 'Kabir Das',
    createdAt: new Date().toISOString()
  });
  await db.collection('tenant_data').doc('school_pulse_api').collection('attendance_months').doc(todayIst.slice(0, 7)).set({
    updatedAt: new Date().toISOString(),
    records: [{ date: todayIst }]
  });
  await db.collection('platform_health').doc('school_pulse_api').set({
    schoolId: 'school_pulse_api',
    rootSizeKB: 128.4,
    pctOf1MB: 12.5,
    storageVersion: 2,
    isMigrated: true
  });

  // 2) Same-tenant alias doc pointing to school_pulse_api (must count once in summary!)
  await db.collection('schools').doc('school_pulse_api_alias').set({
    school_id: 'school_pulse_api',
    school_name: 'Pulse API Model School',
    subdomain: 'pulse-alias',
    plan: 'Premium',
    status: 'Active'
  });

  // 3) Charge-only month tenant (must return ₹0 / 0 txns despite charges & charge logs)
  await db.collection('schools').doc('school_charge_only').set({
    school_id: 'school_charge_only',
    school_name: 'Charge Only School',
    subdomain: 'charge-only',
    status: 'Active'
  });
  await db.collection('tenant_data').doc('school_charge_only').set({
    settings: { schoolName: 'Charge Only School', restructured: true, storageVersion: 2 }
  });
  await db.collection('tenant_data').doc('school_charge_only').collection('fees_years').doc(curYr).collection('months').doc(curMo).set({
    transactions: [
      { id: 'c1', type: 'due', amount: 5000, date: todayIst },
      { id: 'c2', type: 'due', amount: 3000, date: todayIst }
    ]
  });
  await db.collection('tenant_data').doc('school_charge_only').collection('fee_activity_logs').doc('cl_1').set({
    timestamp: new Date().toISOString(),
    feeHeadName: 'Monthly Tuition Fee - December 2026',
    amount: 5000,
    studentName: 'Test Student'
  });

  // 4) 150-payment school in last 30 days (verifies NO 100-row cap)
  await db.collection('schools').doc('school_150_pay').set({
    school_id: 'school_150_pay',
    school_name: 'High Volume School',
    subdomain: 'high-vol',
    status: 'Active'
  });
  await db.collection('tenant_data').doc('school_150_pay').set({
    settings: { schoolName: 'High Volume School', restructured: true, storageVersion: 2 }
  });
  const txns150 = [];
  for (let idx = 0; idx < 150; idx++) {
    txns150.push({ id: `p_${idx}`, type: 'payment', amount: 100, date: shiftIstDateString(todayIst, -(idx % 10)), timestamp: new Date().toISOString() });
  }
  await db.collection('tenant_data').doc('school_150_pay').collection('fees_years').doc(curYr).collection('months').doc(curMo).set({
    transactions: txns150
  });

  // 5) Legacy non-restructured school (root tenant_data.fees array)
  await db.collection('schools').doc('school_legacy_v1').set({
    school_id: 'school_legacy_v1',
    school_name: 'Legacy Non-Restructured School',
    subdomain: 'legacy-v1',
    status: 'Active'
  });
  await db.collection('tenant_data').doc('school_legacy_v1').set({
    settings: { schoolName: 'Legacy Non-Restructured School', restructured: false, storageVersion: 1 },
    fees: [
      { id: 'ld1', type: 'due', amount: 4000, date: todayIst },
      { id: 'lp1', type: 'payment', amount: 1750, date: todayIst },
      { id: 'lp2', type: 'payment', amount: 2250, date: shiftIstDateString(todayIst, -3) }
    ]
  });

  console.log('\n=== 6. api/sa-pulse.js Endpoint ===');
  await test('6.1: Returns 403 for non-SA / unauthenticated caller', async () => {
    const res = await fetch(`http://localhost:${TEST_PORT}/api/sa-pulse`);
    assert.strictEqual(res.status, 403);
  });

  await test('6.2: Returns 200, excludes charges/voids, handles 150 txns, legacy schools & same-tenant dedup', async () => {
    const res = await fetch(`http://localhost:${TEST_PORT}/api/sa-pulse?refresh=1`, {
      headers: { 'x-test-super-admin': 'true' }
    });
    assert.strictEqual(res.status, 200);
    const data = await res.json();
    assert.strictEqual(data.success, true);

    // 5 school docs across 4 unique tenants + TEST_SCHOOL = 5 unique tenants (vs 6 docs)
    const nonDupCount = data.schools.filter(s => !s.archived && !s.isDuplicateAlias).length;
    assert.strictEqual(data.summary.total, nonDupCount, 'Summary total must count duplicate same-tenant entries ONCE');
    const sameTenantDup = (data.duplicates || []).find(d => d.type === 'same_tenant' && d.tenantId === 'school_pulse_api');
    assert.ok(sameTenantDup && sameTenantDup.reason === 'Same data — duplicate entry', 'Must report Same data — duplicate entry');

    const hit = data.schools.find(s => s.doc_id === 'school_pulse_api');
    assert.ok(hit, 'Seeded pulse school must be present');
    assert.strictEqual(hit.health, 'active');
    assert.strictEqual(hit.logins7d, 9);
    assert.strictEqual(hit.fees30dAmount, 2500);
    assert.strictEqual(hit.fees30dCount, 1);
    assert.strictEqual(hit.studentsCount, 1);
    assert.strictEqual(hit.admissions30d, 1);
    assert.strictEqual(hit.storageKB, 128.4);

    // Charge-only school must be ₹0 / 0 txns
    const chHit = data.schools.find(s => s.school_id === 'school_charge_only');
    assert.strictEqual(chHit.fees30dCount, 0);
    assert.strictEqual(chHit.fees30dAmount, 0);

    // 150-payment school must count all 150 = 15000 (no 100-row cap)
    const p150 = data.schools.find(s => s.school_id === 'school_150_pay');
    assert.strictEqual(p150.fees30dCount, 150);
    assert.strictEqual(p150.fees30dAmount, 15000);

    // Legacy v1 school must read root fees array accurately
    const leg = data.schools.find(s => s.school_id === 'school_legacy_v1');
    assert.strictEqual(leg.fees30dCount, 2);
    assert.strictEqual(leg.fees30dAmount, 4000);

    // Drill-down check: daily30 and fee log kind labels
    const dRes = await fetch(`http://localhost:${TEST_PORT}/api/sa-pulse?schoolId=school_pulse_api&refresh=1`, {
      headers: { 'x-test-super-admin': 'true' }
    });
    assert.strictEqual(dRes.status, 200);
    const dData = await dRes.json();
    assert.strictEqual(dData.school.daily30.length, 30);
    assert.strictEqual(dData.school.recentFeeLogs.length, 2);
    assert.strictEqual(dData.school.recentFeeLogs[0].kind, 'Payment');
    assert.strictEqual(dData.school.recentFeeLogs[1].kind, 'Charge added');
  });

  console.log('\n=== 2, 3, 4. Client Tracking, Impersonation & Fee Resilience (Playwright) ===');
  const browser = await chromium.launch({ headless: true });

  try {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' });
    const page = await ctx.newPage();
    page.on('dialog', d => d.accept());

    // Group 2: Impersonation must NEVER write usage_daily even with debug flag enabled
    await page.goto(`http://localhost:${TEST_PORT}/index.html?test_subdomain=v95-test&emulator_port=8085&auth_emulator_port=9099`, { waitUntil: 'load', timeout: 30000 });
    await page.waitForFunction(() => !!(window.SchoolApp && window.firestore && window.db), { timeout: 15000 });

    await page.evaluate(async (sid) => {
      window.__DEBUG_USAGE_TRACKING__ = true;
      sessionStorage.setItem('isImpersonating', 'true');
      await window.SchoolApp.trackUsageDaily(sid, 'admin', { isFreshLogin: true });
      sessionStorage.removeItem('isImpersonating');
    }, TEST_SCHOOL);

    await test('2.1: Impersonation does NOT write usage_daily document', async () => {
      const snap = await db.collection('tenant_data').doc(TEST_SCHOOL).collection('usage_daily').get();
      assert.strictEqual(snap.size, 0, 'Expected 0 usage_daily docs during impersonation');
    });

    // Group 3: Tracking failure / slow write never slows login and resolves safely
    await test('3.1: Failing or hanging usage_daily write does NOT throw or delay login', async () => {
      const resOk = await page.evaluate(async (sid) => {
        window.__DEBUG_USAGE_TRACKING__ = true;
        const origSetDoc = window.firestore.setDoc;
        window.firestore.setDoc = function () {
          return Promise.reject(new Error('Simulated network error'));
        };
        const ok = await window.SchoolApp.trackUsageDaily(sid, 'admin', { isFreshLogin: true });
        window.firestore.setDoc = origSetDoc;
        return ok;
      }, TEST_SCHOOL);
      assert.strictEqual(resOk, false, 'Failed tracking should resolve false without throwing');

      // Now login via real UI while hanging setDoc for usage_daily by 10s; login must finish well under 10s
      await page.evaluate(() => {
        localStorage.setItem('debug_usage_tracking', 'true');
        const origSetDoc = window.firestore.setDoc;
        window.firestore.setDoc = function (ref, data, opts) {
          if (ref && ref.path && ref.path.indexOf('usage_daily') !== -1) {
            return new Promise((resolve) => setTimeout(() => resolve(), 10000));
          }
          return origSetDoc.apply(this, arguments);
        };
      });

      const t0 = Date.now();
      await page.click('button.login-tab[data-role="admin"]');
      await page.fill('#admin-username', 'v95admin');
      await page.fill('#admin-password', 'V95Admin@123');
      await page.click('#login-submit-btn');
      await page.waitForSelector('#app-layout:not(.hidden)', { timeout: 15000 });
      const elapsed = Date.now() - t0;
      console.log(`     Login with 10000ms delayed usage tracking completed in ${elapsed}ms`);
      assert.ok(elapsed < 7500, `Login should not await 10000ms tracking write (took ${elapsed}ms)`);
    });

    // Fresh clean login to verify real usage_daily write when debug flag is enabled
    await test('3.2: Real admin login writes usage_daily/{todayIst} with logins_admin == 1 when debug enabled', async () => {
      const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' });
      const p2 = await ctx2.newPage();
      await p2.goto(`http://localhost:${TEST_PORT}/index.html?test_subdomain=v95-test&emulator_port=8085&auth_emulator_port=9099`, { waitUntil: 'load', timeout: 30000 });
      await p2.waitForFunction(() => {
        const btn = document.getElementById('login-submit-btn');
        return btn && !btn.disabled && window.SchoolApp;
      }, { timeout: 15000 });
      await p2.evaluate(() => localStorage.setItem('debug_usage_tracking', 'true'));
      await p2.click('button.login-tab[data-role="admin"]');
      await p2.fill('#admin-username', 'v95admin');
      await p2.fill('#admin-password', 'V95Admin@123');
      await p2.click('#login-submit-btn');
      await p2.waitForSelector('#app-layout:not(.hidden)', { timeout: 15000 });

      // Poll up to 4s for async fire-and-forget write to land in emulator
      let docData = null;
      for (let i = 0; i < 20; i++) {
        const s = await db.collection('tenant_data').doc(TEST_SCHOOL).collection('usage_daily').doc(todayIst).get();
        if (s.exists) { docData = s.data(); break; }
        await new Promise(r => setTimeout(r, 200));
      }
      assert.ok(docData, 'usage_daily/{todayIst} doc must be written after admin login');
      assert.strictEqual(docData.logins_admin, 1);
      assert.strictEqual(docData.last_seen_role, 'admin');
      await ctx2.close();
    });

    // Group 4: doSave fee payment succeeds even if tracking is stubbed to throw synchronously
    await test('4.1: Fee payment doSave succeeds even when trackUsageDaily throws synchronously', async () => {
      await page.evaluate(() => {
        window.SchoolApp.trackUsageDaily = function () {
          throw new Error('Stubbed tracking crash');
        };
      });
      await page.click('.sidebar-nav a[data-page="fees"]');
      await page.waitForSelector('#page-fees:not(.hidden)', { timeout: 10000 });
      await page.waitForSelector('.fees-collect-btn[data-id="v95_s1"]', { timeout: 10000 });
      await page.click('.fees-collect-btn[data-id="v95_s1"]');
      await page.waitForSelector('#collect-payment-save-btn', { timeout: 5000 });
      await page.fill('#pay-gross-amount', '1000');
      await page.click('#collect-payment-save-btn');
      await page.waitForFunction(() => {
        return Array.from(document.querySelectorAll('#toast-container .toast-message'))
          .some(el => el.textContent.includes('recorded successfully'));
      }, { timeout: 10000 });

      const curYr = String(new Date().getFullYear());
      const curMo = String(new Date().getMonth() + 1).padStart(2, '0');
      const mSnap = await db.collection('tenant_data').doc(TEST_SCHOOL)
        .collection('fees_years').doc(curYr).collection('months').doc(curMo).get();
      const txns = (mSnap.exists && mSnap.data().transactions) || [];
      const paid = txns.find(t => t.type === 'payment' && Number(t.amount) === 1000);
      assert.ok(paid, 'Fee payment of 1000 must be saved in Firestore');
    });

    await ctx.close();
  } finally {
    await browser.close();
    server.close();
    await testEnv.cleanup();
  }

  console.log('\n================================================================');
  console.log(`   SUMMARY: ${passed} passed, ${failed} failed`);
  console.log('================================================================');
  process.exit(failed > 0 ? 1 : 0);
})();

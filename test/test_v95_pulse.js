'use strict';

if (!process.env.FIRESTORE_EMULATOR_HOST) {
  console.error('\n❌ FATAL: Refusing to run test/test_v95_pulse.js without FIRESTORE_EMULATOR_HOST!');
  process.exit(1);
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
    await rdb.doc('school_access/admin_s2').set({ schoolId: 'school_beta', role: 'admin' });
    await rdb.doc('tenant_data/school_alpha').set({ settings: { schoolName: 'Alpha' } });
    await rdb.doc('tenant_data/school_beta').set({ settings: { schoolName: 'Beta' } });
  });

  const inc1 = firebase.firestore.FieldValue.increment(1);
  const inc50 = firebase.firestore.FieldValue.increment(50);
  const srvTs = firebase.firestore.FieldValue.serverTimestamp();

  const adminS1 = testEnv.authenticatedContext('admin_s1').firestore();
  const teacherS1 = testEnv.authenticatedContext('teacher_s1').firestore();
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

  await test('5.2: findDuplicateSchoolGroups & computeWhatStopped', async () => {
    const dups = findDuplicateSchoolGroups([
      { school_id: 's1', school_name: 'Sunrise Academy', phone: '+91 98765-43210', email: 'a@b.in' },
      { school_id: 's2', school_name: 'sunrise academy!', phone: '1234567890', email: 'x@y.in' },
      { school_id: 's3', school_name: 'Unique Public School', phone: '9876543210', email: 'u@p.in' }
    ]);
    assert.ok(dups.length >= 2, 'Should detect normalized name & phone duplicates');
    const reason = computeWhatStopped({ lastFeeAt: new Date(fixedNow - 6 * DAY_MS).toISOString(), fees7dCount: 0, logins7d: 2 }, fixedNow);
    assert.ok(reason.includes('Fee entries stopped'), 'Expected fee-stopped reason, got: ' + reason);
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

  // Seed additional pulse school for api/sa-pulse tests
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
  await db.collection('tenant_data').doc('school_pulse_api').set({ settings: { schoolName: 'Pulse API Model School' } });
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
  await db.collection('tenant_data').doc('school_pulse_api').collection('fee_activity_logs').doc('flog_1').set({
    timestamp: new Date().toISOString(),
    action: 'payment',
    amount: 2500,
    studentName: 'Kabir Das',
    receiptNo: 'PA/001',
    actor: 'Admin'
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

  console.log('\n=== 6. api/sa-pulse.js Endpoint ===');
  await test('6.1: Returns 403 for non-SA / unauthenticated caller', async () => {
    const res = await fetch(`http://localhost:${TEST_PORT}/api/sa-pulse`);
    assert.strictEqual(res.status, 403);
  });

  await test('6.2: Returns 200 and accurate pulse summary + school drilldown for SA caller', async () => {
    const res = await fetch(`http://localhost:${TEST_PORT}/api/sa-pulse?refresh=1`, {
      headers: { 'x-test-super-admin': 'true' }
    });
    assert.strictEqual(res.status, 200);
    const data = await res.json();
    assert.strictEqual(data.success, true);
    assert.ok(data.summary && typeof data.summary.total === 'number', 'Summary must exist');
    assert.ok(Array.isArray(data.schools), 'schools array must exist');
    const hit = data.schools.find(s => s.school_id === 'school_pulse_api');
    assert.ok(hit, 'Seeded pulse school must be present');
    assert.strictEqual(hit.health, 'active');
    assert.strictEqual(hit.logins7d, 9);
    assert.strictEqual(hit.fees30dAmount, 2500);
    assert.strictEqual(hit.fees30dCount, 1);
    assert.strictEqual(hit.studentsCount, 1);
    assert.strictEqual(hit.admissions30d, 1);
    assert.strictEqual(hit.storageKB, 128.4);

    // Drill-down check
    const dRes = await fetch(`http://localhost:${TEST_PORT}/api/sa-pulse?schoolId=school_pulse_api&refresh=1`, {
      headers: { 'x-test-super-admin': 'true' }
    });
    assert.strictEqual(dRes.status, 200);
    const dData = await dRes.json();
    assert.strictEqual(dData.school.daily30.length, 30);
    assert.strictEqual(dData.school.recentFeeLogs.length, 1);
    assert.strictEqual(dData.school.recentFeeLogs[0].studentName, 'Kabir Das');
  });

  console.log('\n=== 2, 3, 4. Client Tracking, Impersonation & Fee Resilience (Playwright) ===');
  const browser = await chromium.launch({ headless: true });

  try {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' });
    const page = await ctx.newPage();
    page.on('dialog', d => d.accept());

    // Group 2: Impersonation must NEVER write usage_daily even with debug flag enabled
    await page.goto(`http://localhost:${TEST_PORT}/index.html?test_subdomain=v95-test&emulator_port=8085`, { waitUntil: 'load', timeout: 30000 });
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
      await p2.goto(`http://localhost:${TEST_PORT}/index.html?test_subdomain=v95-test&emulator_port=8085`, { waitUntil: 'load', timeout: 30000 });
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

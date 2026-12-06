'use strict';

if (!process.env.FIRESTORE_EMULATOR_HOST) {
  console.error('\n❌ FATAL: Refusing to run test/test_v96_sales.js without FIRESTORE_EMULATOR_HOST!');
  process.exit(1);
}

const { initializeTestEnvironment, assertFails, assertSucceeds } = require('@firebase/rules-unit-testing');
const firebase = require('firebase/compat/app');
require('firebase/compat/firestore');
const express = require('express');
const http = require('http');
const path = require('path');
const fs = require('fs');
const assert = require('assert');
const admin = require('firebase-admin');

const SaSalesUtils = require('../js/sa-sales-utils');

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

const TEST_PORT = 3496;
const DAY_MS = 86400 * 1000;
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

function startServer() {
  const app = express();
  app.use(express.json());
  app.all('/api/sa-pulse', require('../api/sa-pulse.js'));
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(TEST_PORT, () => resolve(server));
  });
}

function isoDaysAgo(baseMs, days) {
  return new Date(baseMs - days * DAY_MS).toISOString();
}

(async () => {
  console.log('================================================================');
  console.log('   v96 SALES PIPELINE TEST SUITE');
  console.log('================================================================');

  process.env.MOCK_ONBOARDING_MODE = 'true';

  // ── GROUP 1: Firestore Rules (SA-only CRM notes + sa_subscriptions + payments) ──
  console.log('\n=== 1. Firestore Rules: SA-only collections ===');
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
    await rdb.doc('demo_requests/lead_1').set({
      schoolName: 'Sunrise Public School',
      ownerName: 'Ramesh',
      phone: '9876543210',
      status: 'new'
    });
    await rdb.doc('demo_requests/lead_1/notes/n_seed').set({
      text: 'Initial inquiry',
      by: 'super_admin'
    });
    await rdb.doc('sa_subscriptions/school_alpha').set({
      tenantId: 'school_alpha',
      plan: 'growth',
      billing_cycle: 'monthly',
      price: 799,
      status: 'active',
      paid_until: '2027-01-06'
    });
    await rdb.doc('sa_subscriptions/school_alpha/payments/pay_seed').set({
      amount: 799,
      date: '2026-12-06',
      mode: 'UPI'
    });
  });

  const anonDb = testEnv.unauthenticatedContext().firestore();
  const adminS1 = testEnv.authenticatedContext('admin_s1').firestore();
  const teacherS1 = testEnv.authenticatedContext('teacher_s1').firestore();
  const saDb = testEnv.authenticatedContext('cq647u1GfCXISzf7XMw8pxH76I72').firestore();
  const srvTs = firebase.firestore.FieldValue.serverTimestamp();

  await test('1.1: Non-SA (anon, admin_s1, teacher_s1) denied read/write on sa_subscriptions/{tid}', async () => {
    await assertFails(anonDb.doc('sa_subscriptions/school_alpha').get());
    await assertFails(adminS1.doc('sa_subscriptions/school_alpha').get());
    await assertFails(teacherS1.doc('sa_subscriptions/school_alpha').get());
    await assertFails(adminS1.doc('sa_subscriptions/school_alpha').set({ plan: 'starter', price: 399 }, { merge: true }));
    await assertFails(teacherS1.doc('sa_subscriptions/school_alpha').delete());
  });

  await test('1.2: Non-SA (anon, admin_s1, teacher_s1) denied read/write on sa_subscriptions/{tid}/payments/{pid}', async () => {
    await assertFails(anonDb.doc('sa_subscriptions/school_alpha/payments/pay_seed').get());
    await assertFails(adminS1.doc('sa_subscriptions/school_alpha/payments/pay_seed').get());
    await assertFails(teacherS1.doc('sa_subscriptions/school_alpha/payments/pay_2').set({ amount: 1 }));
    await assertFails(adminS1.doc('sa_subscriptions/school_alpha/payments/pay_seed').delete());
  });

  await test('1.3: Non-SA (anon, admin_s1, teacher_s1) denied read/write on demo_requests/{id}/notes/{nid}', async () => {
    await assertFails(anonDb.doc('demo_requests/lead_1/notes/n_seed').get());
    await assertFails(adminS1.doc('demo_requests/lead_1/notes/n_seed').get());
    await assertFails(teacherS1.doc('demo_requests/lead_1/notes/n_2').set({ text: 'hack' }));
    await assertFails(adminS1.doc('demo_requests/lead_1/notes/n_2').set({ text: 'hack' }));
  });

  await test('1.4: Super Admin allowed read/write on sa_subscriptions, payments, and demo_requests/notes', async () => {
    const subSnap = await assertSucceeds(saDb.doc('sa_subscriptions/school_alpha').get());
    assert.strictEqual(subSnap.data().plan, 'growth');

    await assertSucceeds(saDb.doc('sa_subscriptions/school_beta').set({
      tenantId: 'school_beta',
      plan: 'starter',
      billing_cycle: 'yearly',
      price: 3999,
      status: 'active',
      paid_until: '2027-12-06',
      updated_at: srvTs
    }));

    const paySnap = await assertSucceeds(saDb.doc('sa_subscriptions/school_alpha/payments/pay_seed').get());
    assert.strictEqual(paySnap.data().amount, 799);

    await assertSucceeds(saDb.doc('sa_subscriptions/school_alpha/payments/pay_sa_2').set({
      amount: 799,
      date: '2026-12-06',
      mode: 'Bank Transfer',
      created_at: srvTs
    }));

    const noteSnap = await assertSucceeds(saDb.doc('demo_requests/lead_1/notes/n_seed').get());
    assert.strictEqual(noteSnap.data().text, 'Initial inquiry');

    await assertSucceeds(saDb.doc('demo_requests/lead_1/notes/n_sa_1').set({
      text: 'Called — spoke with Principal',
      created_at: srvTs,
      by: 'super_admin'
    }));
  });

  // ── GROUP 2: Activation Funnel Stage Boundaries ──
  console.log('\n=== 2. Activation Stage Boundaries ===');
  const fixedNowMs = Date.parse('2026-12-06T12:00:00+05:30');
  const todayIst = SaSalesUtils.getIstDateString(fixedNowMs);
  assert.strictEqual(todayIst, '2026-12-06');

  await test('2.1: studentsCount 9 -> Trial created; studentsCount 10 -> Set up', async () => {
    const s9 = SaSalesUtils.computeActivationStage({ studentsCount: 9 }, null, fixedNowMs);
    assert.strictEqual(s9.stage, 'trial_created');
    const s10 = SaSalesUtils.computeActivationStage({ studentsCount: 10 }, null, fixedNowMs);
    assert.strictEqual(s10.stage, 'setup');
  });

  await test('2.2: Activity 30d vs 31d boundary for fee payment and attendance', async () => {
    const fee30 = SaSalesUtils.computeActivationStage({
      studentsCount: 10,
      lastFeeAt: isoDaysAgo(fixedNowMs, 30)
    }, null, fixedNowMs);
    assert.strictEqual(fee30.stage, 'activated', 'Fee payment exactly 30d ago must be Activated');

    const fee31 = SaSalesUtils.computeActivationStage({
      studentsCount: 10,
      lastFeeAt: isoDaysAgo(fixedNowMs, 31)
    }, null, fixedNowMs);
    assert.strictEqual(fee31.stage, 'setup', 'Fee payment 31d ago must NOT be Activated');

    const att30 = SaSalesUtils.computeActivationStage({
      studentsCount: 3,
      lastAttendanceAt: isoDaysAgo(fixedNowMs, 30)
    }, null, fixedNowMs);
    assert.strictEqual(att30.stage, 'activated', 'Attendance 30d ago must be Activated');

    const att31 = SaSalesUtils.computeActivationStage({
      studentsCount: 3,
      lastAttendanceAt: isoDaysAgo(fixedNowMs, 31)
    }, null, fixedNowMs);
    assert.strictEqual(att31.stage, 'trial_created', 'Attendance 31d ago with <10 students reverts to Trial created');
  });

  await test('2.3: Paid / Renewal due / Lapsed boundaries (today, +15, +16, -1, cancelled)', async () => {
    const plus16 = SaSalesUtils.computeActivationStage({}, { plan: 'starter', status: 'active', paid_until: '2026-12-22' }, fixedNowMs);
    assert.strictEqual(plus16.stage, 'paid', 'paid_until = today + 16 -> Paid');

    const plus15 = SaSalesUtils.computeActivationStage({}, { plan: 'starter', status: 'active', paid_until: '2026-12-21' }, fixedNowMs);
    assert.strictEqual(plus15.stage, 'renewal_due', 'paid_until = today + 15 -> Renewal due');

    const onToday = SaSalesUtils.computeActivationStage({}, { plan: 'starter', status: 'active', paid_until: '2026-12-06' }, fixedNowMs);
    assert.strictEqual(onToday.stage, 'renewal_due', 'paid_until = today -> Renewal due');

    const minus1 = SaSalesUtils.computeActivationStage({}, { plan: 'starter', status: 'active', paid_until: '2026-12-05' }, fixedNowMs);
    assert.strictEqual(minus1.stage, 'lapsed', 'paid_until = today - 1 -> Lapsed');

    const cancelled = SaSalesUtils.computeActivationStage({}, { plan: 'growth', status: 'cancelled', paid_until: '2027-06-01' }, fixedNowMs);
    assert.strictEqual(cancelled.stage, 'lapsed', 'status = cancelled -> Lapsed');
  });

  // ── GROUP 3: extendPaidUntil & Plan Labels ──
  console.log('\n=== 3. Subscription Extensions & Plan Labels ===');
  await test('3.1: Yearly adds 12 calendar months; monthly adds 1 calendar month', async () => {
    const yr = SaSalesUtils.extendPaidUntil('', 'yearly', '2026-12-06');
    assert.strictEqual(yr.period_from, '2026-12-06');
    assert.strictEqual(yr.paid_until, '2027-12-06');

    const mo = SaSalesUtils.extendPaidUntil('', 'monthly', '2026-12-06');
    assert.strictEqual(mo.period_from, '2026-12-06');
    assert.strictEqual(mo.paid_until, '2027-01-06');

    // Extending an existing future paid_until builds on top of current paid_until
    const ext = SaSalesUtils.extendPaidUntil('2027-02-15', 'monthly', '2026-12-06');
    assert.strictEqual(ext.period_from, '2027-02-15');
    assert.strictEqual(ext.paid_until, '2027-03-15');

    // Clamps month-end (Jan 31 + 1 month -> Feb 28 in non-leap 2026)
    const clamp = SaSalesUtils.extendPaidUntil('', 'monthly', '2026-01-31');
    assert.strictEqual(clamp.paid_until, '2026-02-28');
  });

  await test('3.2: formatPlanDisplay preserves Legacy prefix without modifying school.plan', async () => {
    const legacy = SaSalesUtils.formatPlanDisplay({ plan: 'Premium' }, null);
    assert.strictEqual(legacy.text, 'Legacy: Premium');
    assert.strictEqual(legacy.isLegacy, true);

    const active = SaSalesUtils.formatPlanDisplay({ plan: 'Free Trial' }, { plan: 'growth', billing_cycle: 'yearly', price: 7999 });
    assert.strictEqual(active.text, 'Growth');
    assert.strictEqual(active.isLegacy, false);
  });

  // ── GROUP 4: MRR / ARR / Revenue Math ──
  console.log('\n=== 4. MRR / ARR & Revenue Math ===');
  await test('4.1: 1 monthly Growth (799) + 1 yearly Growth (7999) -> MRR 1465.58, ARR 17586.96', async () => {
    const subs = [
      { tenantId: 's_mo', schoolName: 'Monthly School', plan: 'growth', billing_cycle: 'monthly', price: 799, status: 'active', paid_until: '2026-12-20' },
      { tenantId: 's_yr', schoolName: 'Yearly School', plan: 'growth', billing_cycle: 'yearly', price: 7999, status: 'active', paid_until: '2027-11-01' },
      { tenantId: 's_over', schoolName: 'Overdue School', plan: 'starter', billing_cycle: 'monthly', price: 399, status: 'active', paid_until: '2026-12-01' },
      { tenantId: 's_test', schoolName: 'Internal Test', plan: 'enterprise', billing_cycle: 'monthly', price: 1499, status: 'active', paid_until: '2027-01-10' },
      { tenantId: 's_canc', schoolName: 'Cancelled School', plan: 'starter', billing_cycle: 'monthly', price: 399, status: 'cancelled', paid_until: '2027-01-10' }
    ];
    // Test exact two-sub MRR/ARR first
    const mTwo = SaSalesUtils.computeSubscriptionMetrics(subs.slice(0, 2), [], new Set(), fixedNowMs);
    assert.strictEqual(mTwo.mrr, 1465.58);
    assert.strictEqual(mTwo.arr, 17586.96);
    assert.strictEqual(mTwo.activePaidCount, 2);
    assert.strictEqual(mTwo.renewalsDue30.length, 1);
    assert.strictEqual(mTwo.renewalsDue30[0].tenantId, 's_mo');

    // Now test overdue detection, test-tenant exclusion, cancelled exclusion, collectedThisMonth
    const payments = [
      { tenantId: 's_mo', amount: 799, date: '2026-12-06' },
      { tenantId: 's_yr', amount: 7999, date: '2026-12-02' },
      { tenantId: 's_mo', amount: 799, date: '2026-11-06' }, // prior month
      { tenantId: 's_test', amount: 1499, date: '2026-12-06' } // excluded test school
    ];
    const mFull = SaSalesUtils.computeSubscriptionMetrics(subs, payments, new Set(['s_test']), fixedNowMs);
    assert.strictEqual(mFull.overdueCount, 1);
    assert.strictEqual(mFull.overdueAmount, 399);
    assert.strictEqual(mFull.collectedThisMonth, 8798);
    assert.strictEqual(mFull.collectedThisMonthCount, 2);
  });

  // ── GROUP 5: Follow-ups & Test-Lead Filtering ──
  console.log('\n=== 5. Follow-ups Sorting & Filtering ===');
  await test('5.1: Overdue + today sorted oldest-first; future/converted/lost & test leads excluded unless toggled', async () => {
    const leads = [
      { id: 'l_today', schoolName: 'Modern Public', ownerName: 'Amit', phone: '9876543211', status: 'contacted', next_followup_date: '2026-12-06' },
      { id: 'l_old2', schoolName: 'Bright Future', ownerName: 'Neha', phone: '9876543212', status: 'new', next_followup_date: '2026-12-04' },
      { id: 'l_old1', schoolName: 'Apex Convent', ownerName: 'Suresh', phone: '9876543213', status: 'demo_done', next_followup_date: '2026-12-02' },
      { id: 'l_future', schoolName: 'Tomorrow Academy', ownerName: 'Kiran', phone: '9876543214', status: 'new', next_followup_date: '2026-12-07' },
      { id: 'l_conv', schoolName: 'Converted High', ownerName: 'Raj', phone: '9876543215', status: 'converted', next_followup_date: '2026-12-01' },
      { id: 'l_lost', schoolName: 'Lost High', ownerName: 'Anil', phone: '9876543216', status: 'lost', next_followup_date: '2026-12-01' },
      { id: 'l_test1', schoolName: 'Test Demo School', ownerName: 'QA', phone: '9876543217', status: 'new', next_followup_date: '2026-12-01' },
      { id: 'l_test2', schoolName: 'Dummy Academy', ownerName: 'Bot', phone: '9999999999', status: 'new', next_followup_date: '2026-12-03' }
    ];

    const hidden = SaSalesUtils.filterAndSortFollowups(leads, '2026-12-06', false);
    assert.deepStrictEqual(hidden.map(l => l.id), ['l_old1', 'l_old2', 'l_today']);
    assert.strictEqual(hidden[0].isOverdue, true);
    assert.strictEqual(hidden[0].daysOverdue, 4);
    assert.strictEqual(hidden[2].isOverdue, false);

    const shown = SaSalesUtils.filterAndSortFollowups(leads, '2026-12-06', true);
    assert.deepStrictEqual(shown.map(l => l.id), ['l_test1', 'l_old1', 'l_test2', 'l_old2', 'l_today']);
  });

  // ── GROUP 6: Call Today & api/sa-pulse Integration + Zero tenant_data Writes ──
  console.log('\n=== 6. Call Today Reasons & api/sa-pulse Integration ===');
  await test('6.1: Call Today unit reasons (Payment overdue, Stopped using since, Never activated)', async () => {
    const overdue = SaSalesUtils.computeCallTodayEntry(
      { health: 'active' },
      { school_id: 's1' },
      { status: 'active', paid_until: '2026-12-01' },
      fixedNowMs
    );
    assert.ok(overdue && overdue.reason.startsWith('Payment overdue'));

    const stopped = SaSalesUtils.computeCallTodayEntry(
      { health: 'dormant', lastActivityAt: '2026-10-15T10:00:00Z' },
      { school_id: 's2' },
      null,
      fixedNowMs
    );
    assert.ok(stopped && stopped.reason === 'Stopped using since 2026-10-15');

    const neverStu = SaSalesUtils.computeCallTodayEntry(
      { health: 'dormant', studentsCount: 25, lastFeeAt: null, lastAttendanceAt: null },
      { school_id: 's3' },
      null,
      fixedNowMs
    );
    assert.ok(neverStu && neverStu.reason === '25 students uploaded, never used fees/attendance');

    const neverRecent = SaSalesUtils.computeCallTodayEntry(
      { health: 'dormant', studentsCount: 0 },
      { school_id: 's4', created_at: '2026-11-20T00:00:00Z' },
      null,
      fixedNowMs
    );
    assert.ok(neverRecent && neverRecent.reason.includes('never activated'));
  });

  // Seed fresh emulator docs for /api/sa-pulse test and verify ZERO tenant_data writes
  await testEnv.clearFirestore();
  const realTodayIst = SaSalesUtils.getIstDateString();
  const nowIso = new Date().toISOString();
  const future45Ymd = SaSalesUtils.getIstDateString(Date.now() + 45 * DAY_MS);
  const past5Ymd = SaSalesUtils.getIstDateString(Date.now() - 5 * DAY_MS);
  const stoppedIso = new Date(Date.now() - 45 * DAY_MS).toISOString();
  const created10dIso = new Date(Date.now() - 10 * DAY_MS).toISOString();
  const yrStr = realTodayIst.slice(0, 4);
  const moStr = realTodayIst.slice(5, 7);

  // 1) Paid tenant
  await db.collection('schools').doc('v96_paid_sch').set({
    school_id: 'v96_paid_sch',
    school_name: 'V96 Paid Convent',
    subdomain: 'v96-paid',
    plan: 'Legacy Gold',
    status: 'Active'
  });
  await db.collection('tenant_data').doc('v96_paid_sch').set({
    settings: { schoolName: 'V96 Paid Convent', storageVersion: 2, restructured: true }
  });
  await db.collection('tenant_data').doc('v96_paid_sch').collection('students').doc('st1').set({ id: 'st1', name: 'Aarav' });
  await db.collection('tenant_data').doc('v96_paid_sch').collection('usage_daily').doc(realTodayIst).set({
    logins_admin: 2,
    last_seen_at: nowIso,
    last_seen_role: 'admin'
  });
  await db.collection('sa_subscriptions').doc('v96_paid_sch').set({
    tenantId: 'v96_paid_sch',
    plan: 'growth',
    billing_cycle: 'monthly',
    price: 799,
    status: 'active',
    paid_until: future45Ymd
  });

  // Duplicate alias doc for same tenant v96_paid_sch (must NOT double count in funnel)
  await db.collection('schools').doc('v96_paid_alias').set({
    school_id: 'v96_paid_sch',
    school_name: 'V96 Paid Duplicate',
    subdomain: 'v96-paid-dup',
    plan: 'Legacy Gold',
    status: 'Active'
  });

  // 2) Overdue active tenant (stopped using + overdue)
  await db.collection('schools').doc('v96_overdue_sch').set({
    school_id: 'v96_overdue_sch',
    school_name: 'V96 Overdue Vidyalaya',
    subdomain: 'v96-overdue',
    plan: 'Basic',
    status: 'Active'
  });
  await db.collection('tenant_data').doc('v96_overdue_sch').set({
    settings: { schoolName: 'V96 Overdue Vidyalaya', storageVersion: 2, restructured: true }
  });
  await db.collection('sa_subscriptions').doc('v96_overdue_sch').set({
    tenantId: 'v96_overdue_sch',
    plan: 'starter',
    billing_cycle: 'monthly',
    price: 399,
    status: 'active',
    paid_until: past5Ymd
  });

  // 3) Dormant previously activated ("Stopped using since <date>")
  await db.collection('schools').doc('v96_stopped_sch').set({
    school_id: 'v96_stopped_sch',
    school_name: 'V96 Stopped School',
    subdomain: 'v96-stopped',
    plan: 'Free Trial',
    status: 'Active'
  });
  await db.collection('tenant_data').doc('v96_stopped_sch').set({
    settings: { schoolName: 'V96 Stopped School', storageVersion: 2, restructured: true }
  });
  await db.collection('tenant_data').doc('v96_stopped_sch').collection('attendance_months').doc(stoppedIso.slice(0, 7)).set({
    updatedAt: stoppedIso,
    records: []
  });

  // 4) Never activated (recent trial, 12 students, 0 fee/attendance)
  await db.collection('schools').doc('v96_never_sch').set({
    school_id: 'v96_never_sch',
    school_name: 'V96 Never Activated',
    subdomain: 'v96-never',
    plan: 'Free Trial',
    status: 'Active',
    created_at: created10dIso
  });
  await db.collection('tenant_data').doc('v96_never_sch').set({
    settings: { schoolName: 'V96 Never Activated', storageVersion: 2, restructured: true }
  });
  for (let i = 1; i <= 12; i++) {
    await db.collection('tenant_data').doc('v96_never_sch').collection('students').doc(`ns_${i}`).set({ id: `ns_${i}` });
  }

  // 5) Test school (excluded from funnel and Call Today)
  await db.collection('schools').doc('v96_test_sch').set({
    school_id: 'v96_test_sch',
    school_name: 'QA Test Academy',
    subdomain: 'v96-qa',
    is_test: true,
    status: 'Active'
  });
  await db.collection('tenant_data').doc('v96_test_sch').set({
    settings: { schoolName: 'QA Test Academy', storageVersion: 2 }
  });

  const beforeTenantSnap = await db.collection('tenant_data').doc('v96_paid_sch').get();
  const beforeTenantJson = JSON.stringify(beforeTenantSnap.data());

  const server = await startServer();
  try {
    await test('6.2: api/sa-pulse computes funnel on unique non-test tenants, projects Call Today, and makes ZERO tenant_data or school.plan writes', async () => {
      const res = await fetch(`http://localhost:${TEST_PORT}/api/sa-pulse?refresh=1`, {
        headers: { 'x-test-super-admin': 'true' }
      });
      assert.strictEqual(res.status, 200);
      const data = await res.json();
      assert.strictEqual(data.success, true);

      // Unique non-test tenants: paid, overdue, stopped, never = 4 (+ 1 test = 5 total)
      assert.strictEqual(data.summary.total, 5);
      assert.strictEqual(data.summary.nonTestTotal, 4);
      assert.strictEqual(data.summary.test, 1);
      assert.ok(data.summary.funnel, 'summary.funnel must be returned');
      assert.strictEqual(data.summary.funnel.paid, 1, 'v96_paid_sch must be Paid (alias deduped)');
      assert.strictEqual(data.summary.funnel.lapsed, 1, 'v96_overdue_sch must be Lapsed');
      assert.strictEqual(data.summary.funnel.setup, 1, 'v96_never_sch (12 students, 0 usage) must be Set up');
      assert.strictEqual(data.summary.funnel.trial_created, 1, 'v96_stopped_sch (no 30d usage, <10 students) must be Trial created');

      const ct = data.callToday || [];
      const stoppedCt = ct.find(c => c.school_id === 'v96_stopped_sch');
      const stoppedSch = (data.schools || []).find(s => s.school_id === 'v96_stopped_sch');
      assert.ok(ct.find(c => c.school_id === 'v96_overdue_sch' && String(c.callReason || '').includes('Payment overdue')), 'Overdue school must appear with Payment overdue');
      assert.ok(stoppedCt && String(stoppedCt.callReason || '').startsWith('Stopped using since '), 'Stopped school must appear with Stopped using since; got ct=' + JSON.stringify(stoppedCt) + ' sch=' + JSON.stringify(stoppedSch));
      assert.ok(ct.find(c => c.school_id === 'v96_never_sch' && String(c.callReason || '').includes('12 students uploaded, never used fees/attendance')), 'Never activated school must appear');
      assert.ok(!ct.find(c => c.school_id === 'v96_test_sch'), 'Test school must be excluded from Call Today');

      // Verify ZERO writes to tenant_data or schools.plan
      const afterTenantSnap = await db.collection('tenant_data').doc('v96_paid_sch').get();
      assert.strictEqual(JSON.stringify(afterTenantSnap.data()), beforeTenantJson, 'tenant_data must remain byte-for-byte untouched');
      const paidSchoolDoc = await db.collection('schools').doc('v96_paid_sch').get();
      assert.strictEqual(paidSchoolDoc.data().plan, 'Legacy Gold', 'schools.plan must remain untouched');
      const v96PaidUsage = await db.collection('tenant_data').doc('v96_paid_sch').collection('usage_daily').doc(realTodayIst).get();
      assert.strictEqual(v96PaidUsage.data().logins_admin, 2, 'usage_daily must remain untouched');
    });
  } finally {
    server.close();
    await testEnv.cleanup();
  }

  console.log('\n================================================================');
  console.log(`   SUMMARY: ${passed} passed, ${failed} failed`);
  console.log('================================================================');
  process.exit(failed > 0 ? 1 : 0);
})();

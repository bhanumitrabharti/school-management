'use strict';

if (!process.env.FIRESTORE_EMULATOR_HOST) {
  console.error('\n❌ FATAL: Refusing to run test/test_v97_partners.js without FIRESTORE_EMULATOR_HOST!');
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

const TEST_PORT = 3497;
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
  app.use(express.static(ROOT));
  app.all('/api/referral-manager', require('../api/referral-manager.js'));
  app.all('/api/sa-pulse', require('../api/sa-pulse.js'));
  app.post('/api/registration-start', require('../api/_lib/registration/start.js'));
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(TEST_PORT, () => resolve(server));
  });
}

(async () => {
  console.log('================================================================');
  console.log('   v97 PARTNER PROGRAM, COMMISSION LEDGER & v96 FIXES SUITE');
  console.log('================================================================');

  process.env.MOCK_ONBOARDING_MODE = 'true';

  // ── GROUP 1: Firestore Rules for sa_commissions & referral_codes ──
  console.log('\n=== 1. Firestore Rules: sa_commissions & referral_codes ===');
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
    await rdb.doc('referral_codes/SHARMABOOK').set({
      code: 'SHARMABOOK',
      type: 'partner',
      partner_name: 'Rajesh Sharma',
      business_name: 'Sharma Book Depot',
      commission_rate: 40,
      commission_months: null,
      active: true
    });
    await rdb.doc('sa_commissions/school_alpha_pay1').set({
      partner_code: 'SHARMABOOK',
      tenantId: 'school_alpha',
      payment_id: 'pay1',
      commission_amount: 3200,
      status: 'pending'
    });
  });

  const anonDb = testEnv.unauthenticatedContext().firestore();
  const adminS1 = testEnv.authenticatedContext('admin_s1').firestore();
  const teacherS1 = testEnv.authenticatedContext('teacher_s1').firestore();
  const saDb = testEnv.authenticatedContext('cq647u1GfCXISzf7XMw8pxH76I72').firestore();

  await test('1.1: Non-SA denied read/write on sa_commissions and referral_codes partner fields', async () => {
    await assertFails(anonDb.doc('sa_commissions/school_alpha_pay1').get());
    await assertFails(adminS1.doc('sa_commissions/school_alpha_pay1').get());
    await assertFails(teacherS1.doc('sa_commissions/school_alpha_pay1').set({ status: 'paid' }));
    await assertFails(adminS1.doc('sa_commissions/new_comm').set({ partner_code: 'SHARMABOOK', commission_amount: 500 }));
    await assertFails(anonDb.doc('referral_codes/SHARMABOOK').get());
    await assertFails(adminS1.doc('referral_codes/SHARMABOOK').set({ commission_rate: 90 }, { merge: true }));
    await assertFails(teacherS1.doc('referral_codes/HACKPARTNER').set({ type: 'partner', active: true }));
  });

  await test('1.2: Super Admin allowed read/write on sa_commissions and referral_codes', async () => {
    const cSnap = await assertSucceeds(saDb.doc('sa_commissions/school_alpha_pay1').get());
    assert.strictEqual(cSnap.data().commission_amount, 3200);
    await assertSucceeds(saDb.doc('sa_commissions/school_alpha_pay1').set({
      status: 'paid',
      paid_at: '2026-12-06',
      paid_reference: 'Paid via UPI on 6 Dec'
    }, { merge: true }));
    await assertSucceeds(saDb.doc('referral_codes/NEWPARTNER').set({
      code: 'NEWPARTNER',
      type: 'partner',
      partner_name: 'Anita',
      business_name: 'Anita Books',
      commission_rate: 40,
      active: true
    }));
  });

  // ── GROUP 2: Partner Code Auto-Suggest, API Create & Employee Backward Compat ──
  console.log('\n=== 2. Referral Manager API (Partner & Employee Codes) ===');
  const server = await startServer();

  try {
    await test('2.1: suggestPartnerCode generates unique <=12 uppercase A-Z0-9 codes', async () => {
      const c1 = SaSalesUtils.suggestPartnerCode('Sharma Book Depot', []);
      assert.strictEqual(c1, 'SHARMABOOKDE');
      assert.ok(c1.length <= 12 && /^[A-Z0-9]+$/.test(c1));
      const c2 = SaSalesUtils.suggestPartnerCode('Sharma Book Depot', ['SHARMABOOKDE']);
      assert.strictEqual(c2, 'SHARMABOOKD2');
      assert.ok(c2.length <= 12);
    });

    await test('2.2: /api/referral-manager creates partner, rejects bank/UPI/IFSC, and preserves employee codes', async () => {
      const unauth = await fetch(`http://localhost:${TEST_PORT}/api/referral-manager?action=list`);
      assert.strictEqual(unauth.status, 403);

      // Sensitive financial info must be rejected
      const badBank = await fetch(`http://localhost:${TEST_PORT}/api/referral-manager`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-test-super-admin': 'true' },
        body: JSON.stringify({
          action: 'create',
          type: 'partner',
          code: 'BADBANK1',
          business_name: 'Bank Test',
          upiId: 'test@upi'
        })
      });
      assert.strictEqual(badBank.status, 400);

      // Valid partner create
      const pRes = await fetch(`http://localhost:${TEST_PORT}/api/referral-manager`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-test-super-admin': 'true' },
        body: JSON.stringify({
          action: 'create',
          type: 'partner',
          code: 'VIDYABKS',
          partner_name: 'Suresh Verma',
          business_name: 'Vidya Book Store',
          town: 'Dhanbad',
          phone: '9876543210',
          commission_rate: 40,
          commission_months: 12
        })
      });
      assert.strictEqual(pRes.status, 200);
      const pJson = await pRes.json();
      assert.strictEqual(pJson.success, true);
      assert.strictEqual(pJson.code.type, 'partner');
      assert.strictEqual(pJson.code.commission_rate, 40);
      assert.strictEqual(pJson.code.commission_months, 12);

      // Inactive partner for server-side ignore test
      await db.collection('referral_codes').doc('OLDINACTIVE').set({
        code: 'OLDINACTIVE',
        type: 'partner',
        partner_name: 'Inactive',
        active: false
      });

      // Employee referral code still works unchanged
      const eRes = await fetch(`http://localhost:${TEST_PORT}/api/referral-manager`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-test-super-admin': 'true' },
        body: JSON.stringify({
          action: 'create',
          code: 'EMPRAVI01',
          employeeName: 'Ravi Kumar',
          employeeId: 'E01',
          department: 'Sales'
        })
      });
      assert.strictEqual(eRes.status, 200);
      const eJson = await eRes.json();
      assert.strictEqual(eJson.code.type, 'employee');
      assert.strictEqual(eJson.code.employeeName, 'Ravi Kumar');

      const repRes = await fetch(`http://localhost:${TEST_PORT}/api/referral-manager?action=employee_report`, {
        headers: { 'x-test-super-admin': 'true' }
      });
      assert.strictEqual(repRes.status, 200);
      const repJson = await repRes.json();
      assert.strictEqual(repJson.success, true);
    });

    // ── GROUP 3: Registration Server-side Validation + Client ?ref Capture & Prefill ──
    console.log('\n=== 3. ?ref Capture, Register Prefill & Server-Side Validation ===');
    await test('3.1: /api/registration-start accepts active partner code and ignores invalid/inactive codes', async () => {
      // Active partner code
      const okResp = await fetch(`http://localhost:${TEST_PORT}/api/registration-start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          schoolName: 'Partner Valid School',
          city: 'Dhanbad',
          state: 'Jharkhand',
          adminName: 'Anil Mehta',
          adminEmail: 'anil.v97@valid.test',
          adminPhone: '9876500111',
          adminUsername: 'anil_v97',
          adminPassword: 'Password@123',
          subdomain: 'v97valid',
          termsAccepted: true,
          referralCode: 'VIDYABKS'
        })
      });
      assert.strictEqual(okResp.status, 200);
      const okData = await okResp.json();
      const okReg = (await db.collection('registrations').doc(okData.regId).get()).data();
      assert.strictEqual(okReg.referralCode, 'VIDYABKS');
      assert.ok(okReg.referralAttribution && okReg.referralAttribution.type === 'partner');

      // Invalid code ignored server-side
      const invResp = await fetch(`http://localhost:${TEST_PORT}/api/registration-start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          schoolName: 'Partner Invalid School',
          city: 'Ranchi',
          state: 'Jharkhand',
          adminName: 'Kiran Verma',
          adminEmail: 'kiran.v97@inv.test',
          adminPhone: '9876500222',
          adminUsername: 'kiran_v97',
          adminPassword: 'Password@123',
          subdomain: 'v97inv',
          termsAccepted: true,
          referralCode: 'NOSUCHCODE99'
        })
      });
      assert.strictEqual(invResp.status, 200);
      const invData = await invResp.json();
      const invReg = (await db.collection('registrations').doc(invData.regId).get()).data();
      assert.strictEqual(invReg.referralCode, null, 'Invalid referral code must not be stored');
      assert.strictEqual(invReg.referralAttribution, null);

      // Inactive partner code ignored server-side
      const inactResp = await fetch(`http://localhost:${TEST_PORT}/api/registration-start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          schoolName: 'Partner Inactive School',
          city: 'Bokaro',
          state: 'Jharkhand',
          adminName: 'Suman Roy',
          adminEmail: 'suman.v97@inact.test',
          adminPhone: '9876500333',
          adminUsername: 'suman_v97',
          adminPassword: 'Password@123',
          subdomain: 'v97inact',
          termsAccepted: true,
          referralCode: 'OLDINACTIVE'
        })
      });
      assert.strictEqual(inactResp.status, 200);
      const inactData = await inactResp.json();
      const inactReg = (await db.collection('registrations').doc(inactData.regId).get()).data();
      assert.strictEqual(inactReg.referralCode, null, 'Inactive referral code must be ignored');
      assert.strictEqual(inactReg.referralAttribution, null);
    });

    await test('3.2: ?ref capture on landing.html stores localStorage (60d) and prefills #referralCode on register.html', async () => {
      const browser = await chromium.launch({ headless: true });
      const ctx = await browser.newContext({ serviceWorkers: 'block' });
      const page = await ctx.newPage();
      try {
        await page.goto(`http://localhost:${TEST_PORT}/landing.html?ref=VIDYABKS#demo`, { waitUntil: 'load', timeout: 20000 });
        const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('pitthu_ref') || 'null'));
        assert.ok(stored && stored.code === 'VIDYABKS' && typeof stored.ts === 'number');

        await page.goto(`http://localhost:${TEST_PORT}/register.html`, { waitUntil: 'load', timeout: 20000 });
        const prefilled = await page.inputValue('#referralCode');
        assert.strictEqual(prefilled, 'VIDYABKS', '#referralCode must prefill from stored 60d localStorage');

        // Confirm user can edit it
        await page.fill('#referralCode', 'CUSTOMEDIT');
        assert.strictEqual(await page.inputValue('#referralCode'), 'CUSTOMEDIT');
      } finally {
        await ctx.close();
        await browser.close();
      }
    });

    // ── GROUP 4: Commission Ledger Math, GST Excl., Window & Void Recovery ──
    console.log('\n=== 4. Commission Ledger & Payment Void Logic ===');
    const partnerRec = {
      code: 'SHARMABOOK',
      type: 'partner',
      partner_name: 'Rajesh Sharma',
      business_name: 'Sharma Book Depot',
      commission_rate: 40,
      commission_months: 12,
      active: true
    };

    await test('4.1: 40% of ₹7,999 yearly -> ₹3,200; gst_included ₹9,439 -> base ₹7,999 -> ₹3,200', async () => {
      const c1 = SaSalesUtils.computeCommissionRecord({
        tenantId: 'sch_1',
        schoolName: 'Model School',
        payment: { id: 'p_yr1', date: '2026-12-06', amount: 7999 },
        sub: { gst_included: false },
        partnerDoc: partnerRec,
        firstPaidDateYmd: '2026-12-06'
      });
      assert.strictEqual(c1.id, 'sch_1_p_yr1');
      assert.strictEqual(c1.payment_amount, 7999);
      assert.strictEqual(c1.commission_amount, 3200);
      assert.strictEqual(c1.status, 'pending');

      const cGst = SaSalesUtils.computeCommissionRecord({
        tenantId: 'sch_2',
        schoolName: 'GST School',
        payment: { id: 'p_gst', date: '2026-12-06', amount: 9439 },
        sub: { gst_included: true },
        partnerDoc: partnerRec,
        firstPaidDateYmd: '2026-12-06'
      });
      assert.strictEqual(cGst.payment_amount, 7999);
      assert.strictEqual(cGst.commission_amount, 3200);
    });

    await test('4.2: Idempotent doc id <tenantId>_<paymentId> & outside commission_months -> null', async () => {
      const firstId = SaSalesUtils.computeCommissionRecord({
        tenantId: 'sch_idem',
        schoolName: 'Idem School',
        payment: { id: 'pay_x', date: '2026-01-01', amount: 799 },
        sub: { gst_included: false },
        partnerDoc: partnerRec,
        firstPaidDateYmd: '2026-01-01'
      });
      assert.strictEqual(firstId.id, 'sch_idem_pay_x');

      // Re-run produces identical doc id
      const secondRun = SaSalesUtils.computeCommissionRecord({
        tenantId: 'sch_idem',
        schoolName: 'Idem School',
        payment: { id: 'pay_x', date: '2026-01-01', amount: 799 },
        sub: { gst_included: false },
        partnerDoc: partnerRec,
        firstPaidDateYmd: '2026-01-01'
      });
      assert.strictEqual(secondRun.id, firstId.id);

      // Month 13 (12 months window from 2026-01-01 ends before 2027-01-01) -> null
      const outside = SaSalesUtils.computeCommissionRecord({
        tenantId: 'sch_idem',
        schoolName: 'Idem School',
        payment: { id: 'pay_13', date: '2027-01-01', amount: 799 },
        sub: { gst_included: false },
        partnerDoc: partnerRec,
        firstPaidDateYmd: '2026-01-01'
      });
      assert.strictEqual(outside, null, 'Payment outside 12-month commission window must produce no commission');
    });

    await test('4.3: Payment void sets pending commission -> void, paid commission -> needs_recovery:true', async () => {
      const pendingVoid = SaSalesUtils.applyVoidToCommission({ status: 'pending', commission_amount: 3200 }, 'Duplicate entry', '2026-12-06T12:00:00Z');
      assert.strictEqual(pendingVoid.status, 'void');
      assert.strictEqual(pendingVoid.needs_recovery, false);

      const paidVoid = SaSalesUtils.applyVoidToCommission({ status: 'paid', commission_amount: 3200, paid_at: '2026-12-05' }, 'Cheque bounced', '2026-12-06T12:00:00Z');
      assert.strictEqual(paidVoid.status, 'paid');
      assert.strictEqual(paidVoid.needs_recovery, true);
      assert.strictEqual(paidVoid.void_reason, 'Cheque bounced');
    });

    await test('4.4: Payment void excludes from Collected-this-month and recomputes paid_until', async () => {
      const fixedNow = Date.parse('2026-12-06T12:00:00+05:30');
      const payments = [
        { id: 'p1', tenantId: 's1', date: '2026-12-06', amount: 399, billing_cycle: 'monthly', isVoided: false },
        { id: 'p2', tenantId: 's1', date: '2026-12-06', amount: 799, billing_cycle: 'monthly', isVoided: true, void_reason: 'Test' },
        { id: 'p3', tenantId: 's1', date: '2026-12-07', amount: 399, billing_cycle: 'monthly', isVoided: false }
      ];
      const metrics = SaSalesUtils.computeSubscriptionMetrics([], payments, new Set(), fixedNow);
      assert.strictEqual(metrics.collectedThisMonth, 798);
      assert.strictEqual(metrics.collectedThisMonthCount, 2);

      const recomp1 = SaSalesUtils.recomputePaidUntilFromPayments(payments, 'monthly');
      assert.strictEqual(recomp1.paid_until, '2027-02-06');

      // Void p3 too -> only p1 remains -> 2027-01-06
      payments[2].isVoided = true;
      const recomp2 = SaSalesUtils.recomputePaidUntilFromPayments(payments, 'monthly');
      assert.strictEqual(recomp2.paid_until, '2027-01-06');

      // Void p1 -> none remain -> ''
      payments[0].isVoided = true;
      const recomp3 = SaSalesUtils.recomputePaidUntilFromPayments(payments, 'monthly');
      assert.strictEqual(recomp3.paid_until, '');
    });

    // ── GROUP 5: Phone Fallback Order & Zero tenant_data Writes in api/sa-pulse.js ──
    console.log('\n=== 5. Phone Fallback Priority & Zero tenant_data Writes ===');
    await db.collection('schools').doc('v97_ph_school').set({
      school_id: 'v97_ph_school',
      school_name: 'School Phone Priority 1',
      subdomain: 'v97ph1',
      phone: '9000000001'
    });
    await db.collection('tenant_data').doc('v97_ph_school').set({
      settings: { phone: '9000000999' }
    });

    await db.collection('schools').doc('v97_ph_reg').set({
      school_id: 'v97_ph_reg',
      school_name: 'Reg Phone Priority 2',
      subdomain: 'v97ph2'
    });
    await db.collection('registrations').doc('reg_ph2').set({
      regId: 'reg_ph2',
      schoolId: 'v97_ph_reg',
      subdomain: 'v97ph2',
      adminPhone: '9000000002',
      status: 'provisioned'
    });
    await db.collection('tenant_data').doc('v97_ph_reg').set({
      settings: { phone: '9000000888' }
    });

    await db.collection('schools').doc('v97_ph_settings').set({
      school_id: 'v97_ph_settings',
      school_name: 'Settings Phone Priority 3',
      subdomain: 'v97ph3'
    });
    const settingsTenantBefore = { settings: { schoolName: 'Settings Phone Priority 3', phone: '9000000003' } };
    await db.collection('tenant_data').doc('v97_ph_settings').set(settingsTenantBefore);

    await test('5.1: Phone fallback resolves schools.phone -> registrations.adminPhone -> tenant_data.settings.phone with zero tenant_data writes', async () => {
      const pRes = await fetch(`http://localhost:${TEST_PORT}/api/sa-pulse?refresh=1`, {
        headers: { 'x-test-super-admin': 'true' }
      });
      assert.strictEqual(pRes.status, 200);
      const pJson = await pRes.json();

      const s1 = pJson.schools.find(s => s.school_id === 'v97_ph_school');
      assert.strictEqual(s1.phone, '9000000001');
      assert.strictEqual(s1.phone_source, 'school');

      const s2 = pJson.schools.find(s => s.school_id === 'v97_ph_reg');
      assert.strictEqual(s2.phone, '9000000002');
      assert.strictEqual(s2.phone_source, 'from registration');

      const s3 = pJson.schools.find(s => s.school_id === 'v97_ph_settings');
      assert.strictEqual(s3.phone, '9000000003');
      assert.strictEqual(s3.phone_source, 'from tenant settings');

      // Single-school drilldown also uses same fallback
      const dRes = await fetch(`http://localhost:${TEST_PORT}/api/sa-pulse?schoolId=v97_ph_reg&refresh=1`, {
        headers: { 'x-test-super-admin': 'true' }
      });
      assert.strictEqual(dRes.status, 200);
      const dJson = await dRes.json();
      assert.strictEqual(dJson.school.phone, '9000000002');
      assert.strictEqual(dJson.school.phone_source, 'from registration');

      // Confirm tenant_data completely untouched
      const afterSnap = await db.collection('tenant_data').doc('v97_ph_settings').get();
      assert.strictEqual(JSON.stringify(afterSnap.data()), JSON.stringify(settingsTenantBefore));
    });

    await test('5.2: vendored qrcode-generator renders QR matrix cleanly and builds WhatsApp statement', async () => {
      const qrcodeFn = require('../js/vendor-qrcode.min.js');
      const qr = qrcodeFn(0, 'M');
      qr.addData('https://www.ctrlshifts.in/register.html?ref=VIDYABKS');
      qr.make();
      assert.ok(qr.getModuleCount() >= 21, 'QR matrix must have >= 21 modules');

      const stmt = SaSalesUtils.buildPartnerWhatsAppStatement(
        partnerRec,
        { schoolsCount: 2, activatedCount: 2, paidCount: 1 },
        [
          { payment_amount: 7999, commission_amount: 3200, status: 'pending' },
          { payment_amount: 399, commission_amount: 160, status: 'paid' },
          { payment_amount: 399, commission_amount: 160, status: 'void' }
        ]
      );
      assert.ok(stmt.includes('SHARMABOOK'));
      assert.ok(stmt.includes('3,200') || stmt.includes('3200'));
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

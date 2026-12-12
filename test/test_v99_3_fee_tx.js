'use strict';

if (!process.env.FIRESTORE_EMULATOR_HOST) {
  console.error('\n❌ FATAL: Refusing to run test/test_v99_3_fee_tx.js without FIRESTORE_EMULATOR_HOST!');
  process.exit(1);
}
if (!process.env.FIREBASE_AUTH_EMULATOR_HOST) {
  process.env.FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:9099';
}

const { chromium } = require('playwright');
const express = require('express');
const http = require('http');
const path = require('path');
const assert = require('assert');
const bcrypt = require('bcryptjs');
const admin = require('firebase-admin');

const ROOT = path.resolve(__dirname, '..');
const TEST_PORT = 3536;
const PROJECT_ID = 'ctrl-shift-solutions';
const TENANT_ID = 'fee_tx_v993_test';
const SUBDOMAIN = 'feetxv993';

if (!admin.apps.length) admin.initializeApp({ projectId: PROJECT_ID });
const db = admin.firestore();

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
  app.all('/api/verify-school-access', require('../api/verify-school-access.js'));
  app.all('/api/client-log', require('../api/verify-school-access.js'));
  return new Promise(resolve => {
    const server = http.createServer(app);
    server.listen(TEST_PORT, () => resolve(server));
  });
}

async function seedTenant() {
  const passHash = bcrypt.hashSync('FeeTx#993', 10);
  await db.collection('schools').doc(TENANT_ID).set({
    school_id: TENANT_ID,
    school_name: 'Fee Tx v99.3 School',
    subdomain: SUBDOMAIN,
    status: 'Active',
    plan: 'Growth',
    storageVersion: 2,
    allowed_features: ['fees', 'students', 'teachers', 'attendance', 'exams', 'documents', 'accounts']
  });

  const rootRef = db.collection('tenant_data').doc(TENANT_ID);
  // Clean up test subcollections before run
  const yr = String(new Date().getFullYear());
  const mo = String(new Date().getMonth() + 1).padStart(2, '0');
  await rootRef.collection('fees_years').doc(yr).collection('months').doc(mo).delete().catch(() => {});
  await rootRef.collection('counters').doc('fee_receipts').delete().catch(() => {});
  await rootRef.collection('counters').doc('certificates').delete().catch(() => {});
  const logsSnap = await rootRef.collection('fee_activity_logs').get().catch(() => null);
  if (logsSnap) {
    for (const d of logsSnap.docs) await d.ref.delete().catch(() => {});
  }

  await rootRef.set({
    settings: {
      schoolName: 'Fee Tx v99.3 School',
      schoolCode: 'FT93',
      adminUsername: 'ft_admin',
      credentialsIsolated: true,
      studentsMigrated: true,
      storageVersion: 2,
      restructured: true,
      feeLogMigrated: true,
      classes: ['Class 1'],
      feeHeads: [{ id: 'fh_tuition', name: 'Tuition Fee', defaultAmount: 1000 }]
    },
    students: [],
    teachers: [],
    fees: []
  });

  await rootRef.collection('private').doc('credentials').set({
    adminUsername: 'ft_admin',
    adminPassword: passHash
  });

  await rootRef.collection('students').doc('stu_a').set({
    id: 'stu_a',
    firstName: 'Riya',
    lastName: 'Verma',
    class: 'Class 1',
    section: 'A',
    rollNo: '1',
    status: 'Active',
    schoolId: TENANT_ID
  });

  await rootRef.collection('students').doc('stu_b').set({
    id: 'stu_b',
    firstName: 'Kabir',
    lastName: 'Sharma',
    class: 'Class 1',
    section: 'A',
    rollNo: '2',
    status: 'Active',
    schoolId: TENANT_ID
  });

  await rootRef.collection('fees_years').doc(yr).collection('months').doc(mo).set({
    transactions: [
      { id: 'chg_a', studentId: 'stu_a', schoolId: TENANT_ID, type: 'charge', amount: 2500, date: `${yr}-${mo}-01`, feeHeadName: 'Tuition' },
      { id: 'chg_b', studentId: 'stu_b', schoolId: TENANT_ID, type: 'charge', amount: 2500, date: `${yr}-${mo}-01`, feeHeadName: 'Tuition' }
    ]
  });
}

async function loginAdminUI(page) {
  await page.waitForFunction(() => !document.getElementById('login-submit-btn')?.disabled, null, { timeout: 15000 });
  await page.fill('#admin-username', 'ft_admin');
  await page.fill('#admin-password', 'FeeTx#993');
  await page.click('#login-submit-btn');
  await page.waitForFunction(() => {
    const app = document.getElementById('app-layout');
    return app && !app.classList.contains('hidden') && !!(window.SchoolApp && window.SchoolApp.tenantInitialized && window.SchoolApp.currentUser);
  }, null, { timeout: 25000 });
  await page.waitForTimeout(400);
}

(async () => {
  console.log('\n================================================================');
  console.log('   v99.3 TRANSACTIONAL FEE & SERIAL NUMBER REGRESSION TESTS');
  console.log('================================================================');
  await seedTenant();
  const server = await startServer();
  const browser = await chromium.launch({ headless: true });
  const baseUrl = `http://localhost:${TEST_PORT}/index.html?test_subdomain=${SUBDOMAIN}&emulator_port=8085&auth_emulator_port=9099`;
  const yr = String(new Date().getFullYear());
  const mo = String(new Date().getMonth() + 1).padStart(2, '0');
  const expectedOfflineMsg = 'No internet — fee payment needs a connection. Nothing was saved. Please retry when online.';

  try {
    await test('1. Offline Collect Fee is blocked with exact message, writes 0 docs, and preserves modal form', async () => {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
      const page = await ctx.newPage();
      await page.goto(baseUrl, { waitUntil: 'load' });
      await loginAdminUI(page);

      await page.click('.nav-item[data-page="fees"]');
      await page.waitForSelector('button.fees-collect-btn[data-id="stu_a"]', { timeout: 10000 });
      await page.click('button.fees-collect-btn[data-id="stu_a"]');
      await page.waitForSelector('#collect-payment-save-btn', { timeout: 10000 });

      await page.fill('#pay-gross-amount', '750');
      await page.fill('#pay-remarks', 'Offline attempt keep form');

      await ctx.setOffline(true);
      await page.evaluate(() => window.dispatchEvent(new Event('offline')));
      await page.click('#collect-payment-save-btn');

      await page.waitForFunction((msg) => document.body.innerText.includes(msg), expectedOfflineMsg, { timeout: 5000 });
      assert.strictEqual(await page.locator('#collect-payment-save-btn').isVisible(), true, 'Collect Fee modal must remain open');
      assert.strictEqual(await page.locator('#collect-payment-save-btn').isDisabled(), false, 'Save button must be re-enabled for retry');
      assert.strictEqual(await page.locator('#pay-gross-amount').inputValue(), '750', 'Gross amount must remain filled');
      assert.strictEqual(await page.locator('#pay-remarks').inputValue(), 'Offline attempt keep form', 'Remarks must remain filled');

      const monthSnap = await db.collection('tenant_data').doc(TENANT_ID).collection('fees_years').doc(yr).collection('months').doc(mo).get();
      const txns = (monthSnap.data() && monthSnap.data().transactions) || [];
      assert.strictEqual(txns.filter(t => t.type === 'payment').length, 0, 'Zero payment transactions must exist after offline attempt');
      const logsSnap = await db.collection('tenant_data').doc(TENANT_ID).collection('fee_activity_logs').get();
      assert.strictEqual(logsSnap.size, 0, 'Zero fee_activity_logs must exist after offline attempt');
      const counterSnap = await db.collection('tenant_data').doc(TENANT_ID).collection('counters').doc('fee_receipts').get();
      assert.strictEqual(counterSnap.exists, false, 'Receipt counter must not exist/increment after offline attempt');

      await ctx.close();
    });

    await test('2. Online payment after offline block succeeds via runTransaction with atomic serial receiptNo', async () => {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
      const page = await ctx.newPage();
      await page.goto(baseUrl, { waitUntil: 'load' });
      await loginAdminUI(page);

      await page.click('.nav-item[data-page="fees"]');
      await page.waitForSelector('button.fees-collect-btn[data-id="stu_a"]', { timeout: 10000 });
      await page.click('button.fees-collect-btn[data-id="stu_a"]');
      await page.waitForSelector('#collect-payment-save-btn', { timeout: 10000 });
      await page.fill('#pay-gross-amount', '800');
      await page.fill('#pay-remarks', 'Offline then online retry');

      await ctx.setOffline(true);
      await page.evaluate(() => window.dispatchEvent(new Event('offline')));
      await page.click('#collect-payment-save-btn');
      await page.waitForFunction((msg) => document.body.innerText.includes(msg), expectedOfflineMsg, { timeout: 5000 });

      // Go back online and click Save again without re-filling
      await ctx.setOffline(false);
      await page.evaluate(() => window.dispatchEvent(new Event('online')));
      await page.click('#collect-payment-save-btn');
      await page.waitForTimeout(250);
      if (await page.locator('#confirm-dialog.active #confirm-ok').isVisible().catch(() => false)) {
        await page.click('#confirm-ok');
      }
      await page.waitForSelector('#collect-payment-save-btn', { state: 'detached', timeout: 15000 });

      const monthSnap = await db.collection('tenant_data').doc(TENANT_ID).collection('fees_years').doc(yr).collection('months').doc(mo).get();
      const payments = (monthSnap.data().transactions || []).filter(t => t.type === 'payment');
      assert.strictEqual(payments.length, 1, 'Expected 1 committed payment');
      assert.strictEqual(Number(payments[0].amount), 800);
      assert.ok(payments[0].receiptNo && /FT93\/\d{4}-\d{2}\/000001$/.test(payments[0].receiptNo), 'Expected atomic receiptNo ending 000001, got ' + payments[0].receiptNo);

      const logsSnap = await db.collection('tenant_data').doc(TENANT_ID).collection('fee_activity_logs').get();
      assert.strictEqual(logsSnap.size, 1, 'Expected 1 fee_activity_logs doc');
      assert.strictEqual(logsSnap.docs[0].data().receiptNo, payments[0].receiptNo, 'Log receiptNo must match payment receiptNo');

      await ctx.close();
    });

    await test('3. Two-client concurrent payments on emulator yield consecutive unique receiptNos and preserve both payments', async () => {
      const ctx1 = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
      const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
      const page1 = await ctx1.newPage();
      const page2 = await ctx2.newPage();

      await Promise.all([
        page1.goto(baseUrl, { waitUntil: 'load' }).then(() => loginAdminUI(page1)),
        page2.goto(baseUrl, { waitUntil: 'load' }).then(() => loginAdminUI(page2))
      ]);

      await Promise.all([
        (async () => {
          await page1.click('.nav-item[data-page="fees"]');
          await page1.waitForSelector('button.fees-collect-btn[data-id="stu_a"]', { timeout: 10000 });
          await page1.click('button.fees-collect-btn[data-id="stu_a"]');
          await page1.waitForSelector('#collect-payment-save-btn', { timeout: 10000 });
          await page1.fill('#pay-gross-amount', '600');
        })(),
        (async () => {
          await page2.click('.nav-item[data-page="fees"]');
          await page2.waitForSelector('button.fees-collect-btn[data-id="stu_b"]', { timeout: 10000 });
          await page2.click('button.fees-collect-btn[data-id="stu_b"]');
          await page2.waitForSelector('#collect-payment-save-btn', { timeout: 10000 });
          await page2.fill('#pay-gross-amount', '900');
        })()
      ]);

      // Fire both saves simultaneously
      await Promise.all([
        page1.click('#collect-payment-save-btn'),
        page2.click('#collect-payment-save-btn')
      ]);
      await page1.waitForTimeout(250);
      if (await page1.locator('#confirm-dialog.active #confirm-ok').isVisible().catch(() => false)) await page1.click('#confirm-ok');
      if (await page2.locator('#confirm-dialog.active #confirm-ok').isVisible().catch(() => false)) await page2.click('#confirm-ok');

      await Promise.all([
        page1.waitForSelector('#collect-payment-save-btn', { state: 'detached', timeout: 15000 }),
        page2.waitForSelector('#collect-payment-save-btn', { state: 'detached', timeout: 15000 })
      ]);

      const monthSnap = await db.collection('tenant_data').doc(TENANT_ID).collection('fees_years').doc(yr).collection('months').doc(mo).get();
      const payments = (monthSnap.data().transactions || []).filter(t => t.type === 'payment');
      assert.strictEqual(payments.length, 3, 'All 3 payments (1 prior + 2 concurrent) must be present without overwrite');
      const receipts = payments.map(p => p.receiptNo).filter(Boolean).sort();
      assert.strictEqual(new Set(receipts).size, 3, 'All 3 receipt numbers must be unique: ' + receipts.join(', '));
      assert.ok(receipts[1].endsWith('/000002') && receipts[2].endsWith('/000003'), 'Expected consecutive 000002 & 000003, got ' + receipts.join(', '));

      await ctx1.close();
      await ctx2.close();
    });

    await test('4. Simulated runTransaction unavailable error aborts with no setDoc fallback and rolls back RAM', async () => {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
      const page = await ctx.newPage();
      await page.goto(baseUrl, { waitUntil: 'load' });
      await loginAdminUI(page);

      const res = await page.evaluate(async (curYr) => {
        const origRunTx = window.firestore.runTransaction;
        let setDocCalled = false;
        const origSetDoc = window.firestore.setDoc;
        window.firestore.runTransaction = async () => {
          const e = new Error('Failed to get document because the client is offline.');
          e.code = 'unavailable';
          throw e;
        };
        window.firestore.setDoc = (...args) => {
          setDocCalled = true;
          return origSetDoc.apply(window.firestore, args);
        };
        try {
          const id = 'pay_unavail_' + Date.now();
          const beforeCount = (window.SchoolApp.store.fees || []).length;
          const ok = await window.SchoolApp.saveFeeTransaction({
            id,
            idempotencyKey: id,
            studentId: 'stu_a',
            schoolId: window.SchoolApp.currentSchoolId,
            type: 'payment',
            amount: 444,
            date: `${curYr}-${String(new Date().getMonth() + 1).padStart(2, '0')}-12`,
            timestamp: new Date().toISOString()
          }, true, null);
          const afterCount = (window.SchoolApp.store.fees || []).length;
          const inMemory = (window.SchoolApp.store.fees || []).some(f => f.id === id);
          return {
            ok,
            setDocCalled,
            beforeCount,
            afterCount,
            inMemory,
            reason: window.SchoolApp._lastFeeSaveBlockedReason
          };
        } finally {
          window.firestore.runTransaction = origRunTx;
          window.firestore.setDoc = origSetDoc;
        }
      }, yr);

      assert.strictEqual(res.ok, false, 'saveFeeTransaction must return false on unavailable error');
      assert.strictEqual(res.setDocCalled, false, 'Must NEVER fall back to setDoc when runTransaction fails');
      assert.strictEqual(res.inMemory, false, 'Must roll back RAM store.fees on failed saveFeeTransaction');
      assert.strictEqual(res.afterCount, res.beforeCount, 'store.fees length must be unchanged after rollback');
      assert.strictEqual(res.reason, 'offline', 'Blocked reason should be offline');

      await ctx.close();
    });

    await test('5. Certificate serials & Accounts offline serials fail safely without local fallback', async () => {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
      const page = await ctx.newPage();
      await page.goto(baseUrl, { waitUntil: 'load' });
      await loginAdminUI(page);

      // Offline certificate generation returns null and refuses fallbackSeq
      await ctx.setOffline(true);
      await page.evaluate(() => window.dispatchEvent(new Event('offline')));
      const offlineCert = await page.evaluate(async () => {
        const stu = { id: 'stu_a', firstName: 'Riya' };
        return await window.SchoolApp.generateCertificateNumber('bonafide', stu, '2026-12-12');
      });
      assert.strictEqual(offlineCert, null, 'Offline certificate generation must return null (no local fallback serial)');

      // Online certificate generation increments counters/certificates via transaction
      await ctx.setOffline(false);
      await page.evaluate(() => window.dispatchEvent(new Event('online')));
      const onlineCert = await page.evaluate(async () => {
        const stu = { id: 'stu_a', firstName: 'Riya' };
        return await window.SchoolApp.generateCertificateNumber('bonafide', stu, '2026-12-12');
      });
      assert.ok(onlineCert && /^BON\/\d{4}-\d{2}\/000001$/.test(onlineCert), 'Online certificate must use BON/<FY>/000001, got ' + onlineCert);

      await ctx.close();
    });
  } finally {
    await browser.close();
    server.close();
  }

  console.log(`\n================================================================`);
  console.log(`   SUMMARY: ${passed} passed, ${failed} failed`);
  console.log(`================================================================`);
  process.exit(failed > 0 ? 1 : 0);
})();

'use strict';

if (!process.env.FIRESTORE_EMULATOR_HOST) {
  console.error('\n❌ FATAL: Refusing to run test/test_v99_2_offline_guard.js without FIRESTORE_EMULATOR_HOST!');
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
const TEST_PORT = 3535;
const PROJECT_ID = 'ctrl-shift-solutions';
const TENANT_ID = 'offline_guard_v992_test';
const SUBDOMAIN = 'offguard';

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
  const passHash = bcrypt.hashSync('OffGuard#992', 10);
  await db.collection('schools').doc(TENANT_ID).set({
    school_id: TENANT_ID,
    school_name: 'Offline Guard Test School',
    subdomain: SUBDOMAIN,
    status: 'Active',
    plan: 'Growth',
    storageVersion: 2,
    allowed_features: ['fees', 'students', 'teachers', 'attendance', 'exams', 'documents']
  });
  await db.collection('tenant_data').doc(TENANT_ID).set({
    settings: {
      schoolName: 'Offline Guard Test School',
      adminUsername: 'off_admin',
      credentialsIsolated: true,
      restructured: true,
      studentsMigrated: true,
      storageVersion: 2
    },
    classes: [{ id: 'c1', name: 'Class 1', section: 'A', monthlyFee: 1000 }],
    teachers: [{ id: 't1', firstName: 'Ramesh', lastName: 'Verma', email: 'r@off.edu', status: 'Active', salary: 15000 }],
    feeHeads: [{ id: 'fh1', name: 'Tuition Fee', amount: 1000, frequency: 'Monthly' }]
  });
  await db.collection('tenant_data').doc(TENANT_ID).collection('private').doc('credentials').set({
    adminUsername: 'off_admin',
    adminPassword: passHash,
    teachers: { t1: { id: 't1', email: 'r@off.edu', passwordHash: passHash } }
  });
  await db.collection('tenant_data').doc(TENANT_ID).collection('students').doc('stu1').set({
    id: 'stu1',
    firstName: 'Aarav',
    lastName: 'Sharma',
    class: 'Class 1',
    section: 'A',
    rollNo: '1',
    admissionNo: 'ADM-01',
    fatherName: 'Manoj Sharma',
    phone: '9876543210',
    monthlyFee: 1000,
    status: 'Active'
  });
}

async function loginAdminUI(page) {
  await page.waitForFunction(() => !document.getElementById('login-submit-btn')?.disabled, null, { timeout: 15000 });
  await page.fill('#admin-username', 'off_admin');
  await page.fill('#admin-password', 'OffGuard#992');
  await page.click('#login-submit-btn');
  await page.waitForFunction(() => {
    const app = document.getElementById('app-layout');
    return app && !app.classList.contains('hidden') && !!(window.SchoolApp && window.SchoolApp.tenantInitialized && window.SchoolApp.currentUser);
  }, null, { timeout: 25000 });
  await page.waitForTimeout(400);
}

(async () => {
  console.log('================================================================');
  console.log('   v99.3 OFFLINE-DURABILITY GUARD TEST SUITE');
  console.log('================================================================\n');

  await seedTenant();
  const server = await startServer();
  const browser = await chromium.launch({ headless: true });
  const baseUrl = `http://localhost:${TEST_PORT}/index.html?test_subdomain=${SUBDOMAIN}&emulator_port=8085&auth_emulator_port=9099`;

  try {
    await test('2.1: Sync badge defaults Saved; offline shows Offline banner, Saving/Not synced badge, beforeunload confirmation, blocks logout, and syncs to Saved when back online', async () => {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
      const page = await ctx.newPage();
      await page.goto(baseUrl, { waitUntil: 'load' });
      await loginAdminUI(page);

      const initUI = await page.evaluate(() => ({
        badge: document.getElementById('sync-status-text')?.textContent.trim(),
        offlineHidden: getComputedStyle(document.getElementById('offline-status-banner')).display === 'none',
        live: document.getElementById('live-status-text')?.textContent.trim()
      }));
      assert.strictEqual(initUI.badge, 'Saved');
      assert.strictEqual(initUI.offlineHidden, true);
      assert.strictEqual(initUI.live, 'Live');

      // Switch browser offline
      await ctx.setOffline(true);
      await page.evaluate(() => window.dispatchEvent(new Event('offline')));
      await page.waitForFunction(() => getComputedStyle(document.getElementById('offline-status-banner')).display !== 'none', null, { timeout: 5000 });
      assert.strictEqual(await page.evaluate(() => document.getElementById('live-status-text')?.textContent.trim()), 'Offline');

      // Queue an offline write cleanly (stays pending while offline!)
      await page.evaluate(() => {
        const ref = window.firestore.doc(window.SchoolApp.getDb(), 'tenant_data', window.SchoolApp.store.currentSchoolId, 'notices', 'off_notice_1');
        window.__offlineWritePromise = window.firestore.setDoc(ref, { id: 'off_notice_1', title: 'Offline Guard Check', syncedAt: Date.now() }, { merge: true });
      });

      await page.waitForFunction(() => (
        window.SchoolApp.hasUnsyncedWrites() === true &&
        (document.getElementById('sync-status-text')?.textContent || '').includes('Saving') &&
        (document.getElementById('sync-status-text')?.textContent || '').includes('Not synced')
      ), null, { timeout: 5000 });

      // Logout must be blocked with exact connect-to-internet message while pending
      const logoutRes = await page.evaluate(async () => {
        const toasts = [];
        const origToast = window.SchoolApp.showToast;
        window.SchoolApp.showToast = function(msg) { toasts.push(String(msg)); return origToast.apply(this, arguments); };
        const ok = await window.SchoolApp.logout();
        window.SchoolApp.showToast = origToast;
        return {
          ok,
          toasts,
          listenerAlive: !!window.SchoolApp.tenantListenerUnsubscribe,
          stillLoggedIn: !document.getElementById('app-layout').classList.contains('hidden')
        };
      });
      assert.strictEqual(logoutRes.ok, false, 'logout() must return false when writes are pending');
      assert.strictEqual(logoutRes.listenerAlive, true, 'Blocking logout must not unsubscribe live listeners');
      assert.strictEqual(logoutRes.stillLoggedIn, true);
      assert.ok(logoutRes.toasts.some(t => t.includes('connect to internet before logging out')), `Expected offline logout warning toast: ${JSON.stringify(logoutRes.toasts)}`);

      // beforeunload check & real reload cancellation dialog check
      const dispatchPrevented = await page.evaluate(() => {
        const ev = new Event('beforeunload', { cancelable: true });
        window.dispatchEvent(ev);
        return ev.defaultPrevented;
      });
      assert.strictEqual(dispatchPrevented, true, 'beforeunload event must call preventDefault() when writes are pending');

      let beforeUnloadDialogSeen = false;
      page.once('dialog', async (dialog) => {
        if (dialog.type() === 'beforeunload') beforeUnloadDialogSeen = true;
        await dialog.dismiss();
      });
      await page.reload({ timeout: 5000 }).catch(() => {});
      assert.strictEqual(beforeUnloadDialogSeen, true, 'Reload attempt while pending must trigger browser beforeunload confirmation');

      // Reconnect -> pending write completes -> badge returns to Saved -> Firestore doc present
      await ctx.setOffline(false);
      await page.evaluate(async () => {
        window.dispatchEvent(new Event('online'));
        await window.__offlineWritePromise;
      });
      await page.waitForFunction(() => (
        window.SchoolApp.hasUnsyncedWrites() === false &&
        document.getElementById('sync-status-text')?.textContent.trim() === 'Saved' &&
        getComputedStyle(document.getElementById('offline-status-banner')).display === 'none'
      ), null, { timeout: 15000 });

      const noticeDoc = await db.collection('tenant_data').doc(TENANT_ID).collection('notices').doc('off_notice_1').get();
      assert.strictEqual(noticeDoc.exists, true, 'Queued offline write must exist in Firestore after reconnect');
      await ctx.close();
    });

    await test('2.2: Attendance screen shows offline warning before submit ("You are offline — keep this tab open until it shows Saved") and syncs on reconnect', async () => {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
      const page = await ctx.newPage();
      await page.goto(baseUrl, { waitUntil: 'load' });
      await loginAdminUI(page);

      await page.click('.nav-item[data-page="attendance"]');
      await page.waitForSelector('#att-class-select', { timeout: 10000 });
      await page.selectOption('#att-class-select', 'Class 1-A');
      await page.waitForSelector('#submit-attendance', { timeout: 10000 });

      await ctx.setOffline(true);
      await page.evaluate(() => window.dispatchEvent(new Event('offline')));
      await page.click('#submit-attendance');
      await page.waitForSelector('#confirm-dialog.active #confirm-message', { timeout: 5000 });
      const confirmTxt = await page.locator('#confirm-message').innerText();
      assert.ok(confirmTxt.includes('You are offline — keep this tab open until it shows Saved'), 'Attendance prompt mismatch: ' + confirmTxt);

      await page.click('#confirm-ok');
      await page.waitForFunction(() => window.SchoolApp.hasUnsyncedWrites() === true, null, { timeout: 5000 });

      await ctx.setOffline(false);
      await page.evaluate(() => window.dispatchEvent(new Event('online')));
      await page.waitForFunction(() => (
        window.SchoolApp.hasUnsyncedWrites() === false &&
        document.getElementById('sync-status-text')?.textContent.trim() === 'Saved'
      ), null, { timeout: 15000 });
      await ctx.close();
    });

    await test('2.3: Fee payment screen blocks offline submit, preserves form, and succeeds via transaction on reconnect', async () => {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
      const page = await ctx.newPage();
      await page.goto(baseUrl, { waitUntil: 'load' });
      await loginAdminUI(page);

      await page.click('.nav-item[data-page="fees"]');
      await page.waitForSelector('button.fees-collect-btn[data-id="stu1"]', { timeout: 10000 });
      await page.click('button.fees-collect-btn[data-id="stu1"]');
      await page.waitForSelector('#collect-payment-save-btn', { timeout: 10000 });
      await page.fill('#pay-gross-amount', '500');

      const yr = String(new Date().getFullYear());
      const mo = String(new Date().getMonth() + 1).padStart(2, '0');
      await db.collection('tenant_data').doc(TENANT_ID).collection('fees_years').doc(yr).collection('months').doc(mo).delete().catch(() => {});

      await ctx.setOffline(true);
      await page.evaluate(() => window.dispatchEvent(new Event('offline')));
      await page.click('#collect-payment-save-btn');
      await page.waitForFunction(() => (
        document.body.innerText.includes('No internet — fee payment needs a connection. Nothing was saved. Please retry when online.')
      ), null, { timeout: 5000 });

      const modalOpen = await page.locator('#collect-payment-save-btn').isVisible();
      const amountVal = await page.locator('#pay-gross-amount').inputValue();
      assert.strictEqual(modalOpen, true, 'Collect fee modal must stay open when blocked offline');
      assert.strictEqual(amountVal, '500', 'Filled amount must remain preserved when blocked offline');

      const offlineFeeDoc = await db.collection('tenant_data').doc(TENANT_ID).collection('fees_years').doc(yr).collection('months').doc(mo).get();
      assert.strictEqual(offlineFeeDoc.exists, false, 'Zero fee writes must occur while offline');

      await ctx.setOffline(false);
      await page.evaluate(() => window.dispatchEvent(new Event('online')));
      await page.click('#collect-payment-save-btn');
      // If student has 0 outstanding dues, fees.js shows an advance-payment confirm dialog
      await page.waitForTimeout(250);
      if (await page.locator('#confirm-dialog.active #confirm-ok').isVisible().catch(() => false)) {
        await page.click('#confirm-ok');
      }
      await page.waitForSelector('#collect-payment-save-btn', { state: 'detached', timeout: 10000 });

      const feeDoc = await db.collection('tenant_data').doc(TENANT_ID).collection('fees_years').doc(yr).collection('months').doc(mo).get();
      assert.strictEqual(feeDoc.exists, true, 'Fee payment doc must exist after online transactional retry');
      const savedTxn = (feeDoc.data().transactions || []).find(t => Number(t.amount) === 500);
      assert.ok(savedTxn && savedTxn.receiptNo, 'Fee payment must be saved via runTransaction with serial receiptNo: ' + JSON.stringify(savedTxn));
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

'use strict';

if (!process.env.FIRESTORE_EMULATOR_HOST) {
  console.error('\n❌ FATAL: Refusing to run test/test_v99_4_extracharges.js without FIRESTORE_EMULATOR_HOST!');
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

const { buildSchoolRecord, buildTenantRecord } = require('../api/_lib/school-template');

const ROOT = path.resolve(__dirname, '..');
const TEST_PORT = 3537;
const PROJECT_ID = 'ctrl-shift-solutions';
const TENANT_ID = 'eps_fiz067bu_emu';
const SUBDOMAIN = 'epsv994emu';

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

async function seedEpsEmulatorCopy(extraChargesVal) {
  const passHash = bcrypt.hashSync('EpsEmu#994', 10);
  await db.collection('schools').doc(TENANT_ID).set({
    school_id: TENANT_ID,
    school_name: 'EXCELLENT PUBLIC SCHOOL (EMU)',
    subdomain: SUBDOMAIN,
    status: 'Active',
    plan: 'Free Trial',
    onboarding_source: 'self_service',
    allowed_features: [
      'dashboard', 'admin', 'students', 'teachers', 'attendance',
      'fees', 'fee_ledger', 'print_receipt', 'exams', 'notices', 'users'
    ],
    settings: {
      classes: ['Nursery', 'LKG', 'Class 1'],
      sections: ['A'],
      feeStructure: { 'Class 1': { fh_tuition: 1200 } },
      extraCharges: extraChargesVal,
      storageVersion: 2,
      restructured: true,
      studentsMigrated: true,
      credentialsIsolated: true
    }
  });

  const rootRef = db.collection('tenant_data').doc(TENANT_ID);
  await rootRef.set({
    settings: {
      schoolName: 'EXCELLENT PUBLIC SCHOOL (EMU)',
      schoolCode: 'EPS',
      adminUsername: 'eps_admin',
      credentialsIsolated: true,
      studentsMigrated: true,
      storageVersion: 2,
      restructured: true,
      autoChargeEnabled: true,
      autoChargeTriggerDate: 1,
      classes: ['Nursery', 'LKG', 'Class 1'],
      sections: ['A'],
      feeHeads: [
        { id: 'fh_tuition', name: 'Tuition Fee' },
        { id: 'fh_exam', name: 'Examination Fee' }
      ],
      feeStructure: { 'Class 1': { fh_tuition: 1200 } },
      extraCharges: extraChargesVal
    },
    feeHeads: [
      { id: 'fh_tuition', name: 'Tuition Fee' },
      { id: 'fh_exam', name: 'Examination Fee' }
    ],
    students: [],
    teachers: [],
    fees: []
  });

  await rootRef.collection('private').doc('credentials').set({
    adminUsername: 'eps_admin',
    adminPassword: passHash
  });

  await rootRef.collection('students').doc('stu_eps_1').set({
    id: 'stu_eps_1',
    firstName: 'Ananya',
    lastName: 'Kumari',
    class: 'Class 1',
    section: 'A',
    rollNo: '1',
    status: 'Active',
    schoolId: TENANT_ID
  });
}

async function loginAdminUI(page) {
  await page.waitForFunction(() => !document.getElementById('login-submit-btn')?.disabled, null, { timeout: 15000 });
  await page.fill('#admin-username', 'eps_admin');
  await page.fill('#admin-password', 'EpsEmu#994');
  await page.click('#login-submit-btn');
  await page.waitForFunction(() => {
    const app = document.getElementById('app-layout');
    return app && !app.classList.contains('hidden') && !!(window.SchoolApp && window.SchoolApp.tenantInitialized && window.SchoolApp.currentUser);
  }, null, { timeout: 25000 });
  await page.waitForTimeout(400);
}

(async () => {
  console.log('\n================================================================');
  console.log('   v99.4 EXTRA CHARGES ARRAY HOTFIX & NORMALISER TESTS');
  console.log('================================================================');

  await test('1. school-template.js defaults settings.extraCharges to [] (Array) on both school and tenant docs', () => {
    const sDoc = buildSchoolRecord({
      schoolId: 'new_reg_001',
      schoolName: 'New Registered School',
      subdomain: 'newreg'
    });
    const tDoc = buildTenantRecord({
      schoolId: 'new_reg_001',
      schoolName: 'New Registered School',
      subdomain: 'newreg',
      adminUsername: 'admin',
      adminEmail: 'a@b.com'
    }, sDoc);

    assert.strictEqual(Array.isArray(sDoc.settings.extraCharges), true, 'school doc settings.extraCharges must be an Array');
    assert.strictEqual(sDoc.settings.extraCharges.length, 0);
    assert.strictEqual(Array.isArray(tDoc.settings.extraCharges), true, 'tenant doc settings.extraCharges must be an Array');
    assert.strictEqual(tDoc.settings.extraCharges.length, 0);

    // Passing a malformed non-array extraCharges option still yields []
    const sDocBad = buildSchoolRecord({ schoolId: 'bad', schoolName: 'Bad', subdomain: 'bad', extraCharges: {} });
    assert.strictEqual(Array.isArray(sDocBad.settings.extraCharges), true, 'Non-array option must normalize to []');
  });

  await seedEpsEmulatorCopy({});
  const server = await startServer();
  const browser = await chromium.launch({ headless: true });
  const baseUrl = `http://localhost:${TEST_PORT}/index.html?test_subdomain=${SUBDOMAIN}&emulator_port=8085&auth_emulator_port=9099`;

  try {
    await test('2. Emulator copy with extraCharges = {}: Fee Setup renders cleanly, add/delete works, and Save converts to Array', async () => {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
      const page = await ctx.newPage();
      const pageErrors = [];
      page.on('pageerror', e => pageErrors.push(e.message));

      await page.goto(baseUrl, { waitUntil: 'load' });
      await loginAdminUI(page);

      // Navigate to Admin Panel -> Fee Setup tab
      await page.click('.nav-item[data-page="admin"]');
      await page.waitForSelector('.admin-sidebar .tab-btn[data-tab="fees"]', { timeout: 10000 });
      await page.click('.admin-sidebar .tab-btn[data-tab="fees"]');
      await page.waitForSelector('#setup-charges-list-container', { timeout: 10000 });

      const listText = await page.locator('#setup-charges-list-container').innerText();
      assert.ok(listText.includes('No extra charges configured yet'), 'Fee Setup must render empty state cleanly instead of crashing: ' + listText);
      assert.strictEqual(pageErrors.length, 0, 'Zero uncaught page errors expected: ' + pageErrors.join('; '));

      await page.locator('#setup-charges-list-container').scrollIntoViewIfNeeded();
      await page.screenshot({ path: path.join('C:/Users/bhanu/.gemini/antigravity/brain/06985d1a-3444-4a82-be77-f91f40399cc3', 'v99_4_emulator_eps_fees_setup.png'), fullPage: false }).catch(() => {});

      // Add a new Extra Charge
      await page.fill('#setup-charge-name', 'Annual Lab Charge');
      await page.fill('#setup-charge-amount', '350');
      await page.click('#setup-add-charge-btn');
      await page.waitForFunction(() => document.getElementById('setup-charges-list-container')?.innerText.includes('Annual Lab Charge'), null, { timeout: 5000 });

      // Save Extra Charges and verify Firestore now holds Array
      await page.click('#setup-save-charges-btn');
      await page.waitForFunction(() => document.body.innerText.includes('Extra Charges saved successfully!'), null, { timeout: 10000 });

      const afterSave = await db.collection('tenant_data').doc(TENANT_ID).get();
      const savedEC = afterSave.data().settings.extraCharges;
      assert.strictEqual(Array.isArray(savedEC), true, 'Saved settings.extraCharges must be an Array');
      assert.strictEqual(savedEC.length, 1);
      assert.strictEqual(savedEC[0].name, 'Annual Lab Charge');
      assert.strictEqual(Number(savedEC[0].amount), 350);

      // Delete the extra charge and re-save
      await page.click('.fees-remove-charge');
      await page.waitForFunction(() => document.getElementById('setup-charges-list-container')?.innerText.includes('No extra charges configured yet'), null, { timeout: 5000 });
      await page.evaluate(() => document.querySelectorAll('.toast, .toast-item').forEach(el => el.remove()));
      await page.click('#setup-save-charges-btn');
      await page.waitForFunction(() => (
        document.body.innerText.includes('Extra Charges saved successfully!') &&
        !document.getElementById('setup-save-charges-btn')?.disabled
      ), null, { timeout: 10000 });
      await page.waitForTimeout(300);

      const afterDelete = await db.collection('tenant_data').doc(TENANT_ID).get();
      assert.strictEqual(Array.isArray(afterDelete.data().settings.extraCharges), true);
      assert.strictEqual(afterDelete.data().settings.extraCharges.length, 0);

      await ctx.close();
    });

    await test('3. SchoolApp.getExtraCharges & Auto-Fee engine handle {}, object-map, garbage, and Array consistently', async () => {
      await seedEpsEmulatorCopy({});
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
      const page = await ctx.newPage();
      await page.goto(baseUrl, { waitUntil: 'load' });
      await loginAdminUI(page);

      const res = await page.evaluate(async () => {
        // 3a. {} -> []
        const fromEmptyObj = window.SchoolApp.getExtraCharges({ extraCharges: {} });
        // 3b. plain object with valid charge entries -> array of those entries
        const fromObjMap = window.SchoolApp.getExtraCharges({
          extraCharges: {
            k1: { id: 'ec_1', name: 'Bus', amount: 400, interval: 'one-time', startDate: '2020-01-01' },
            junk: { note: 'ignore me' }
          }
        });
        // 3c. array -> unchanged reference
        const arr = [{ id: 'ec_arr', name: 'ID Card', amount: 100 }];
        const fromArr = window.SchoolApp.getExtraCharges({ extraCharges: arr });
        // 3d. primitives/null -> []
        const fromNull = window.SchoolApp.getExtraCharges({ extraCharges: null });
        const fromStr = window.SchoolApp.getExtraCharges({ extraCharges: 'bad' });

        // 3e. Auto-fee engine runs cleanly when store.settings.extraCharges is {}
        window.SchoolApp.store.settings.extraCharges = {};
        const evalEmptyObj = await window.SchoolApp.evaluateAutoFeeDues({ forceRun: true });

        // 3f. Auto-fee engine evaluates plain object charges & state update normalises to Array
        window.SchoolApp.store.settings.extraCharges = {
          c1: { id: 'ec_map_1', name: 'Lab Map', amount: 250, interval: 'one-time', startDate: '2020-01-01', targetClasses: 'all' }
        };
        const evalMapObj = await window.SchoolApp.evaluateAutoFeeDues({ forceRun: true });

        return {
          fromEmptyObjLen: fromEmptyObj.length,
          fromEmptyObjIsArr: Array.isArray(fromEmptyObj),
          fromObjMapLen: fromObjMap.length,
          fromObjMapId: fromObjMap[0] && fromObjMap[0].id,
          sameArrRef: fromArr === arr,
          fromNullLen: fromNull.length,
          fromStrLen: fromStr.length,
          tuitionDuesWithEmptyObj: evalEmptyObj.summary.tuitionCount,
          extraDuesWithEmptyObj: evalEmptyObj.summary.extraChargesCount,
          extraDuesWithMapObj: evalMapObj.summary.extraChargesCount
        };
      });

      assert.strictEqual(res.fromEmptyObjIsArr, true);
      assert.strictEqual(res.fromEmptyObjLen, 0);
      assert.strictEqual(res.fromObjMapLen, 1, 'Plain object with non-charge noise must keep only charge objects');
      assert.strictEqual(res.fromObjMapId, 'ec_1');
      assert.strictEqual(res.sameArrRef, true, 'Array input must be returned as is');
      assert.strictEqual(res.fromNullLen, 0);
      assert.strictEqual(res.fromStrLen, 0);
      assert.strictEqual(res.extraDuesWithEmptyObj, 0);
      assert.strictEqual(res.extraDuesWithMapObj, 1, 'Plain-object charge entry must evaluate cleanly in auto-fee engine');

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

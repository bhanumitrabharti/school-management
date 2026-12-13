'use strict';

if (!process.env.FIRESTORE_EMULATOR_HOST) {
  console.error('\n❌ FATAL: Refusing to run test/test_v91_polish.js without FIRESTORE_EMULATOR_HOST!');
  process.exit(1);
}

const { chromium } = require('playwright');
const express = require('express');
const http = require('http');
const path = require('path');
const fs = require('fs');
const assert = require('assert');
const admin = require('firebase-admin');
const bcrypt = require('bcryptjs');

const ROOT = path.resolve(__dirname, '..');
const saPath = path.join(ROOT, 'service-account-key.json');
if (!admin.apps.length) {
  if (fs.existsSync(saPath)) {
    admin.initializeApp({ credential: admin.credential.cert(require(saPath)) });
  } else {
    admin.initializeApp({ projectId: 'ctrl-shift-solutions' });
  }
}
const db = admin.firestore();

const TEST_SCHOOL = 'v91_test_tenant';
const TEST_PORT = 3491;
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
  app.post('/api/manage-credentials', require('../api/manage-credentials.js'));
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(TEST_PORT, () => resolve(server));
  });
}

async function seedTenant() {
  const passHash = bcrypt.hashSync('V91Admin@123', 10);
  await db.collection('schools').doc(TEST_SCHOOL).set({
    school_id: TEST_SCHOOL,
    school_name: 'V91 Test Academy',
    subdomain: 'v91-test',
    status: 'active',
    storageVersion: 2,
    allowed_features: ['admin', 'accounts', 'students', 'teachers', 'attendance', 'fees', 'exams', 'documents']
  });

  const tenantRef = db.collection('tenant_data').doc(TEST_SCHOOL);
  await tenantRef.collection('private').doc('credentials').set({
    adminUsername: 'v91admin',
    adminPassword: passHash,
    teachers: {},
    deletedTeachers: {}
  });

  const stu1 = {
    id: 'stu_v91_1',
    firstName: 'Aarav',
    lastName: 'Sharma',
    class: '5',
    section: 'A',
    rollNumber: '1',
    status: 'Active',
    parentPhone: '9876543210'
  };

  await tenantRef.collection('students').doc(stu1.id).set(stu1);

  const curYr = String(new Date().getFullYear());
  const sampleMonth = '04';
  const feeTxns = [
    {
      id: 'due_tuition_1',
      studentId: stu1.id,
      type: 'due',
      feeHeadId: 'fh_tuition',
      description: 'Tuition Fee - April',
      amount: 5000,
      date: `${curYr}-${sampleMonth}-01`,
      billingPeriod: `${curYr}-${sampleMonth}`
    },
    {
      id: 'pay_voided_1',
      studentId: stu1.id,
      type: 'payment',
      amount: 3550,
      discount: 0,
      mode: 'Cash',
      date: `${curYr}-${sampleMonth}-05`,
      isVoided: true,
      voidReason: 'Test voided payment',
      allocations: [{ feeHeadId: 'fh_tuition', amount: 3550 }]
    },
    {
      id: 'rev_voided_1',
      studentId: stu1.id,
      type: 'payment',
      amount: -3550,
      mode: 'Reversal',
      date: `${curYr}-${sampleMonth}-05`,
      isReversal: true,
      reversedTxnId: 'pay_voided_1'
    },
    {
      id: 'pay_valid_1',
      studentId: stu1.id,
      type: 'payment',
      amount: 400,
      discount: 0,
      mode: 'UPI',
      receiptNo: 'V91/26-27/000001',
      date: `${curYr}-${sampleMonth}-06`,
      allocations: [{ feeHeadId: 'fh_tuition', amount: 400 }]
    }
  ];

  await tenantRef.collection('fees_years').doc(curYr).collection('months').doc(sampleMonth).set({
    transactions: feeTxns
  });

  await tenantRef.collection('accounts_settings').doc('main').set({
    entityType: 'Trust',
    financialYearStartMonth: 4,
    hasFeeVouchers: false,
    bankAccounts: [],
    setupCompleted: true
  });

  await tenantRef.set({
    storageVersion: 2,
    studentsMigrated: true,
    restructured: true,
    feeLogMigrated: true,
    settings: {
      schoolName: 'V91 Test Academy',
      academicYear: '2026-2027',
      storageVersion: 2,
      credentialsIsolated: true,
      studentsMigrated: true,
      restructured: true,
      feeLogMigrated: true,
      classes: ['5'],
      subjects: ['Math'],
      logoStorageUrl: 'https://firebasestorage.googleapis.com/v0/b/mock/o/old_logo.png?alt=media',
      logoUrl: 'https://firebasestorage.googleapis.com/v0/b/mock/o/old_logo.png?alt=media',
      schoolLogo: 'https://firebasestorage.googleapis.com/v0/b/mock/o/old_logo.png?alt=media',
      principalSignatureStorageUrl: '',
      principalSignatureUrl: '',
      schoolInfo: {
        name: 'V91 Test Academy',
        logoStorageUrl: 'https://firebasestorage.googleapis.com/v0/b/mock/o/old_logo.png?alt=media',
        logoUrl: 'https://firebasestorage.googleapis.com/v0/b/mock/o/old_logo.png?alt=media',
        schoolLogo: 'https://firebasestorage.googleapis.com/v0/b/mock/o/old_logo.png?alt=media',
        principalSignatureStorageUrl: '',
        principalSignatureUrl: ''
      },
      feeHeads: [
        { id: 'fh_tuition', name: 'Tuition Fee', frequency: 'Monthly' }
      ],
      feeStructures: {
        '5': { fh_tuition: 5000 }
      }
    },
    teachers: [{ id: 't_admin', name: 'Admin', role: 'admin' }],
    students: [stu1],
    fees: feeTxns
  });
}

(async () => {
  console.log('================================================================');
  console.log('   v91 POLISH TEST SUITE (Save Queue, Statement, Fallbacks, FY, Impersonation, Logs)');
  console.log('================================================================');

  await seedTenant();
  const server = await startServer();
  const browser = await chromium.launch({ headless: true });

  // Create tiny valid PNG fixture in memory for signature test
  const pngTmpPath = path.join(ROOT, 'test', '_tmp_v91_sig.png');
  const tinyPngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFElEQVR42mNk+M9Qz0AEYBxVSF+FAAhKDveksOjmAAAAAElFTkSuQmCC';
  fs.writeFileSync(pngTmpPath, Buffer.from(tinyPngBase64, 'base64'));

  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' });
    const page = await context.newPage();
    page.on('dialog', d => d.accept());

    const authPortParam = process.env.FIREBASE_AUTH_EMULATOR_HOST ? `&auth_emulator_port=${process.env.FIREBASE_AUTH_EMULATOR_HOST.split(':').pop()}` : '';
    await page.goto(`http://localhost:${TEST_PORT}/index.html?test_subdomain=v91-test&emulator_port=8085${authPortParam}`, { waitUntil: 'load', timeout: 30000 });
    await page.waitForFunction(() => {
      const btn = document.getElementById('login-submit-btn');
      return btn && !btn.disabled && window.SchoolApp && window.SchoolApp.modules && window.SchoolApp.modules.fees && window.AccountsModule;
    }, { timeout: 15000 });

    await page.click('button.login-tab[data-role="admin"]');
    await page.fill('#admin-username', 'v91admin');
    await page.fill('#admin-password', 'V91Admin@123');
    await page.click('#login-submit-btn');
    await page.waitForSelector('#app-layout:not(.hidden)', { timeout: 15000 });

    // Load fees year for student fee tests
    const curYr = String(new Date().getFullYear());
    await page.evaluate(async (yr) => {
      await window.SchoolApp.loadFeesYear(yr);
    }, curYr);

    // 1. Save Queue Serialization: removeLogo -> immediately handleSignatureSelect + concurrent return values
    await test('1.1: Serialized SchoolApp.save(): removeLogo -> immediate handleSignatureSelect preserves signature and empty logo', async () => {
      await page.click('.sidebar-nav a[data-page="admin"]');
      await page.waitForSelector('#page-admin:not(.hidden)', { timeout: 10000 });
      await page.click('button.tab-btn[data-tab="settings"]');
      await page.waitForSelector('#tab-settings.active', { timeout: 5000 });

      await page.evaluate(() => {
        window.storageSDK = {
          ref: (st, p) => ({ path: p }),
          uploadBytes: async (r, blob) => ({ ref: r }),
          getDownloadURL: async (r) => `https://firebasestorage.googleapis.com/v0/b/ctrl-shift-solutions.firebasestorage.app/o/${encodeURIComponent(r.path)}?alt=media&token=v91-sig`,
          deleteObject: async () => {}
        };
        window.storage = {};
        window.confirm = () => true;
      });

      await page.setInputFiles('#settings-signature-upload', pngTmpPath);
      // Immediately clear signature first so state is known, or invoke removeLogo -> immediate handleSignatureSelect:
      // Reset back to seeded state with logo + empty signature, then trigger removeLogo + handleSignatureSelect concurrently
      await page.evaluate(async () => {
        // Wait for initial setInputFiles upload if it started
        while (window.SchoolApp._pendingSaveCount > 0) {
          await new Promise(r => setTimeout(r, 20));
        }
        window.SchoolApp.store.settings.logoStorageUrl = 'https://firebasestorage.googleapis.com/v0/b/mock/o/old_logo.png?alt=media';
        window.SchoolApp.store.settings.schoolInfo.logoStorageUrl = 'https://firebasestorage.googleapis.com/v0/b/mock/o/old_logo.png?alt=media';
        window.SchoolApp.store.settings.principalSignatureStorageUrl = '';
        window.SchoolApp.store.settings.principalSignatureUrl = '';
        window.SchoolApp.store.settings.schoolInfo.principalSignatureStorageUrl = '';
        window.SchoolApp.store.settings.schoolInfo.principalSignatureUrl = '';
        await window.SchoolApp.save(true);
      });

      // Fire removeLogo (do NOT await) then immediately fire handleSignatureSelect with the staged file
      await page.evaluate(() => {
        const input = document.getElementById('settings-signature-upload');
        // Fire both overlapping operations synchronously one after another
        window.__removeLogoPromise = window.removeLogo();
        window.__sigUploadPromise = window.handleSignatureSelect(input);
      });

      await page.waitForFunction(async () => {
        const s = window.SchoolApp && window.SchoolApp.store && window.SchoolApp.store.settings;
        const status = document.getElementById('signature-status-container');
        return (!window.SchoolApp._pendingSaveCount) &&
          status && status.innerText.includes('uploaded successfully') &&
          s && !s.logoStorageUrl && !!s.principalSignatureStorageUrl;
      }, { timeout: 15000 });

      await page.evaluate(async () => {
        await window.__removeLogoPromise;
        await window.__sigUploadPromise;
      });

      let fsData;
      for (let i = 0; i < 15; i++) {
        fsData = (await db.collection('tenant_data').doc(TEST_SCHOOL).get()).data() || {};
        if (fsData.settings && fsData.settings.principalSignatureStorageUrl && !fsData.settings.logoStorageUrl) break;
        await new Promise(r => setTimeout(r, 150));
      }
      assert.strictEqual(fsData.settings.logoStorageUrl || '', '', 'Firestore logoStorageUrl must remain empty');
      assert.strictEqual(fsData.settings.schoolInfo.logoStorageUrl || '', '', 'Firestore schoolInfo.logoStorageUrl must remain empty');
      assert.ok(fsData.settings.principalSignatureStorageUrl && fsData.settings.principalSignatureStorageUrl.includes('firebasestorage'), 'Firestore principalSignatureStorageUrl must persist');
    });

    await test('1.2: SchoolApp.save() queue returns per-caller boolean and second caller uses latest store', async () => {
      const res = await page.evaluate(async () => {
        window.SchoolApp.store.settings.testQueueA = 'from-first';
        const p1 = window.SchoolApp.save(true);
        window.SchoolApp.store.settings.testQueueB = 'from-second';
        const p2 = window.SchoolApp.save(true);
        // Third call with invalid missing context temporarily to verify per-caller false return
        const origPrep = window.SchoolApp.prepareSavePayload;
        let callIdx = 0;
        window.SchoolApp.prepareSavePayload = function(options, bypassLoader) {
          callIdx++;
          if (callIdx === 3) return { success: false };
          return origPrep.call(this, options, bypassLoader);
        };
        const p3 = window.SchoolApp.save(true);
        const results = await Promise.all([p1, p2, p3]);
        window.SchoolApp.prepareSavePayload = origPrep;
        return results;
      });
      assert.deepStrictEqual(res, [true, true, false], 'Queue must preserve exact true/false return per caller');
      const snap = (await db.collection('tenant_data').doc(TEST_SCHOOL).get()).data();
      assert.strictEqual(snap.settings.testQueueA, 'from-first');
      assert.strictEqual(snap.settings.testQueueB, 'from-second');
    });

    // 2. Fee Statement Bug
    await test('2.1: generateFeeStatement excludes isReversal entries so netDue equals getStudentPendingDuesByHead total', async () => {
      const cmp = await page.evaluate(() => {
        const feesMod = window.SchoolApp.modules.fees;
        const stmt = feesMod.generateFeeStatement('stu_v91_1');
        const headMap = feesMod.getStudentPendingDuesByHead('stu_v91_1');
        const headPendingTotal = Object.keys(headMap).reduce((sum, k) => sum + (headMap[k].pending || 0), 0);
        return {
          netDue: stmt.netDue,
          totalPaid: stmt.totalPaid,
          totalCharged: stmt.totalCharged,
          headPendingTotal
        };
      });
      // 5000 charged - 400 paid (3550 is voided, -3550 is reversal) = 4600
      assert.strictEqual(cmp.totalCharged, 5000);
      assert.strictEqual(cmp.totalPaid, 400, 'Voided payment & negative reversal must both be excluded');
      assert.strictEqual(cmp.netDue, 4600, 'Net due must be 4600, not overstated 8150');
      assert.strictEqual(cmp.netDue, cmp.headPendingTotal, 'generateFeeStatement netDue must match getStudentPendingDuesByHead total pending');
    });

    // 3. Fallback School Name
    await test('3.1: School name fallback uses "School" (not "Pitthu Academy" or "Pitthu School")', async () => {
      const check = await page.evaluate(() => {
        const savedSettings = JSON.parse(JSON.stringify(window.SchoolApp.store.settings));
        const savedMatched = window.SchoolApp.matchedSchool;
        window.SchoolApp.store.settings = { schoolInfo: {} };
        window.SchoolApp.store.schoolInfo = {};
        window.SchoolApp.matchedSchool = {};
        const stmtHtml = window.SchoolApp.modules.fees.generateStudentFeeStatementHTML('stu_v91_1');
        window.SchoolApp.store.settings = savedSettings;
        window.SchoolApp.matchedSchool = savedMatched;
        return { stmtHtml };
      });
      assert.strictEqual(check.stmtHtml.includes('Pitthu Academy'), false, 'Statement fallback must not say Pitthu Academy');
      assert.strictEqual(check.stmtHtml.includes('>School<'), true, 'Statement fallback should use School');

      const docsJs = fs.readFileSync(path.join(ROOT, 'js/documents.js'), 'utf8');
      assert.strictEqual(docsJs.includes('Pitthu School'), false, 'documents.js fallback must not say Pitthu School');
      assert.ok(docsJs.includes("|| 'School';"), 'documents.js fallback must use School');
    });

    // 4. AccountsModule.saveSettings currentFY fix
    await test('4.1: AccountsModule.saveSettings computes currentFY via getFinancialYear without ReferenceError', async () => {
      await page.click('.sidebar-nav a[data-page="accounts"]');
      await page.waitForSelector('#page-accounts:not(.hidden)', { timeout: 10000 });
      const fyRes = await page.evaluate(async () => {
        window.AccountsModule.settings = window.AccountsModule.settings || {};
        delete window.AccountsModule.settings.goLiveDate;
        window.AccountsModule.settings.financialYearStartMonth = 4;
        window.AccountsModule.settings.hasFeeVouchers = false;
        const toasts = [];
        const origToast = window.SchoolApp.showToast;
        window.SchoolApp.showToast = (msg, type) => { toasts.push({ msg, type }); };

        // Stub settings DOM elements matching disabled goLive input with empty goLiveDate
        const wrap = document.createElement('div');
        wrap.id = 'v91-test-acct-inputs';
        wrap.innerHTML =
          '<select id="settings-entity-type"><option value="Trust" selected>Trust</option></select>' +
          '<input id="settings-fy-month" value="4">' +
          '<input id="settings-golive-date" value="" disabled>' +
          '<input id="settings-fee-digital-acc" value="">' +
          '<input id="settings-fee-cash-acc" value="11100">';
        document.body.appendChild(wrap);
        try {
          const expectedFY = window.AccountsModule.getFinancialYear(null, 4);
          await window.AccountsModule.saveSettings();
          return {
            ok: true,
            toasts,
            expectedPrefix: expectedFY.split('-')[0] + '-04-01'
          };
        } catch (e) {
          return { ok: false, error: e && e.message, toasts };
        } finally {
          window.SchoolApp.showToast = origToast;
          wrap.remove();
        }
      });
      assert.strictEqual(fyRes.ok, true, `AccountsModule.saveSettings failed: ${fyRes.error}`);
      assert.ok(fyRes.toasts.some(t => t.type === 'success'), `Expected success toast, got ${JSON.stringify(fyRes.toasts)}`);
      const acctSnap = (await db.collection('tenant_data').doc(TEST_SCHOOL).collection('accounts_settings').doc('main').get()).data();
      assert.strictEqual(acctSnap.goLiveDate, fyRes.expectedPrefix);
    });

    // 5. Impersonation UX & Single Toast Guard
    await test('5.1: Impersonation mode disables Collect/Void/Bulk/Add Charge buttons and suppresses double toasts', async () => {
      await page.evaluate(() => {
        sessionStorage.setItem('isImpersonating', 'true');
      });
      await page.click('.sidebar-nav a[data-page="fees"]');
      await page.waitForSelector('#page-fees:not(.hidden)', { timeout: 10000 });
      await page.waitForSelector('.fees-collect-btn', { timeout: 8000 });

      const btnStates = await page.evaluate(() => {
        const bulk = document.getElementById('bulk-charge-fee-btn');
        const collect = document.querySelector('.fees-collect-btn');
        const charge = document.querySelector('.fees-charge-btn');
        return {
          bulkDisabled: !!(bulk && bulk.disabled),
          bulkTitle: bulk ? bulk.getAttribute('title') : '',
          collectDisabled: !!(collect && collect.disabled),
          collectTitle: collect ? collect.getAttribute('title') : '',
          chargeDisabled: !!(charge && charge.disabled),
          chargeTitle: charge ? charge.getAttribute('title') : ''
        };
      });
      assert.strictEqual(btnStates.bulkDisabled, true, '#bulk-charge-fee-btn must be disabled');
      assert.strictEqual(btnStates.bulkTitle, 'View-only in impersonation mode');
      assert.strictEqual(btnStates.collectDisabled, true, '.fees-collect-btn must be disabled');
      assert.strictEqual(btnStates.collectTitle, 'View-only in impersonation mode');
      assert.strictEqual(btnStates.chargeDisabled, true, '.fees-charge-btn must be disabled');
      assert.strictEqual(btnStates.chargeTitle, 'View-only in impersonation mode');

      // Open student financial profile directly and inspect profile buttons
      await page.evaluate(() => {
        window.SchoolApp.modules.fees.openStudentFinancialProfile('stu_v91_1');
      });
      await page.waitForSelector('#profile-collect-btn', { timeout: 5000 });
      const profileBtns = await page.evaluate(() => {
        const addBtn = document.getElementById('profile-add-charge-btn');
        const colBtn = document.getElementById('profile-collect-btn');
        const voidBtn = document.querySelector('.profile-void-txn-btn');
        return {
          addDisabled: !!(addBtn && addBtn.disabled),
          addTitle: addBtn ? addBtn.getAttribute('title') : '',
          colDisabled: !!(colBtn && colBtn.disabled),
          colTitle: colBtn ? colBtn.getAttribute('title') : '',
          voidDisabled: !!(voidBtn && voidBtn.disabled),
          voidTitle: voidBtn ? voidBtn.getAttribute('title') : ''
        };
      });
      assert.strictEqual(profileBtns.addDisabled, true, '#profile-add-charge-btn must be disabled');
      assert.strictEqual(profileBtns.addTitle, 'View-only in impersonation mode');
      assert.strictEqual(profileBtns.colDisabled, true, '#profile-collect-btn must be disabled');
      assert.strictEqual(profileBtns.colTitle, 'View-only in impersonation mode');
      assert.strictEqual(profileBtns.voidDisabled, true, '.profile-void-txn-btn must be disabled');
      assert.strictEqual(profileBtns.voidTitle, 'View-only in impersonation mode');

      // Close modal and verify voidFeeTransaction & saveFeeTransaction emit ONLY ONE toast when blocked by impersonation
      await page.evaluate(() => { window.SchoolApp.closeModal(); });
      const impToasts = await page.evaluate(async () => {
        const toasts = [];
        const origToast = window.SchoolApp.showToast;
        window.SchoolApp.showToast = (msg, type) => { toasts.push({ msg, type }); };
        const resVoid = await window.SchoolApp.modules.fees.voidFeeTransaction('pay_valid_1', 'stu_v91_1', 'Impersonation check');
        window.SchoolApp.showToast = origToast;
        return { resVoid, toasts };
      });
      assert.strictEqual(impToasts.resVoid, false);
      assert.strictEqual(impToasts.toasts.length, 1, `Expected 1 toast during impersonation void block, got ${JSON.stringify(impToasts.toasts)}`);

      // Now turn OFF impersonation and verify SEC-10 block emits ONLY ONE toast during payment/void save
      const sec10Toasts = await page.evaluate(async () => {
        sessionStorage.removeItem('isImpersonating');
        const toasts = [];
        const origToast = window.SchoolApp.showToast;
        window.SchoolApp.showToast = (msg, type) => { toasts.push({ msg, type }); };
        // Attempt void on a txn whose amount was mutated to NaN to trip SEC-10 inside saveFeeTransactions
        const target = window.SchoolApp.store.fees.find(f => f.id === 'pay_valid_1');
        const savedAmt = target.amount;
        target.amount = NaN;
        const ok = await window.SchoolApp.modules.fees.voidFeeTransaction('pay_valid_1', 'stu_v91_1', 'SEC10 single toast test');
        target.amount = savedAmt;
        target.isVoided = false;
        delete target.voidReason;
        window.SchoolApp.showToast = origToast;
        return { ok, toasts };
      });
      assert.strictEqual(sec10Toasts.ok, false);
      assert.strictEqual(sec10Toasts.toasts.length, 1, `Expected 1 toast when SEC-10 blocks reversal, got ${JSON.stringify(sec10Toasts.toasts)}`);
    });

    // 6. Activity Log Decoupling: Payment & Bulk Txn succeed even when fee_activity_logs write fails
    await test('6.1: Payment and bulk fee txns succeed in Firestore when fee_activity_logs write fails', async () => {
      const logResult = await page.evaluate(async (yr) => {
        const origSetDoc = window.firestore.setDoc;
        const origWriteBatch = window.firestore.writeBatch;
        let blockedSingleLog = false;
        let blockedBatchLog = false;

        window.firestore.setDoc = async function(ref, data, opts) {
          const p = ref && ref.path ? ref.path : '';
          if (p.includes('fee_activity_logs')) {
            blockedSingleLog = true;
            throw new Error('Forced fee_activity_logs failure');
          }
          return origSetDoc.call(this, ref, data, opts);
        };
        window.firestore.writeBatch = function(dbArg) {
          const b = origWriteBatch.call(this, dbArg);
          const origSet = b.set.bind(b);
          let hasLog = false;
          b.set = function(ref, data, opts) {
            const p = ref && ref.path ? ref.path : '';
            if (p.includes('fee_activity_logs')) hasLog = true;
            return origSet(ref, data, opts);
          };
          const origCommit = b.commit.bind(b);
          b.commit = async function() {
            if (hasLog) {
              blockedBatchLog = true;
              throw new Error('Forced batch fee_activity_logs failure');
            }
            return origCommit();
          };
          return b;
        };

        try {
          const payTxn = {
            id: 'pay_v91_decoupled',
            studentId: 'stu_v91_1',
            type: 'payment',
            amount: 600,
            discount: 0,
            mode: 'Cash',
            date: `${yr}-05-10`
          };
          const payLog = {
            id: 'log_v91_single',
            txnId: payTxn.id,
            studentId: 'stu_v91_1',
            amount: 600,
            feeHeadName: 'Payment (Cash)'
          };
          const okSingle = await window.SchoolApp.saveFeeTransaction(payTxn, true, payLog);

          const dueTxn = {
            id: 'due_v91_decoupled_bulk',
            studentId: 'stu_v91_1',
            type: 'due',
            feeHeadId: 'fh_tuition',
            description: 'May Tuition',
            amount: 1200,
            date: `${yr}-05-01`
          };
          const bulkLog = {
            id: 'log_v91_bulk',
            txnId: dueTxn.id,
            studentId: 'stu_v91_1',
            amount: 1200,
            feeHeadName: 'Tuition Fee'
          };
          const okBulk = await window.SchoolApp.saveFeeTransactions([dueTxn], true, [bulkLog]);

          return { okSingle, okBulk, blockedSingleLog, blockedBatchLog, assignedReceiptNo: payTxn.receiptNo || '' };
        } finally {
          window.firestore.setDoc = origSetDoc;
          window.firestore.writeBatch = origWriteBatch;
        }
      }, curYr);

      assert.strictEqual(logResult.blockedSingleLog, true, 'Single log write was intercepted');
      assert.strictEqual(logResult.blockedBatchLog, true, 'Bulk batch log write was intercepted');
      assert.strictEqual(logResult.okSingle, true, 'Payment must succeed despite log failure');
      assert.strictEqual(logResult.okBulk, true, 'Bulk txn must succeed despite log failure');
      assert.ok(logResult.assignedReceiptNo.length > 0, 'Receipt number must still be reserved');

      const monthSnap = await db.collection('tenant_data').doc(TEST_SCHOOL).collection('fees_years').doc(curYr).collection('months').doc('05').get();
      const txns = (monthSnap.data() && monthSnap.data().transactions) || [];
      assert.ok(txns.some(t => t.id === 'pay_v91_decoupled' && t.receiptNo), 'Committed payment must exist in month doc');
      assert.ok(txns.some(t => t.id === 'due_v91_decoupled_bulk'), 'Committed bulk due must exist in month doc');

      const logDoc1 = await db.collection('tenant_data').doc(TEST_SCHOOL).collection('fee_activity_logs').doc('log_v91_single').get();
      assert.strictEqual(logDoc1.exists, false, 'Forced-failed log doc should not exist in Firestore');
    });

    await test('1.3: Save queue 8s safety timeout unblocks hung save #1 while keeping _pendingSaveCount accurate', async () => {
      const timeoutRes = await page.evaluate(async () => {
        const origSetDoc = window.firestore.setDoc;
        const origSaveWithRetry = window.SchoolApp.saveWithRetry;
        let releaseHang;
        let setDocCallCount = 0;
        let secondStartedAt = 0;
        let pendingWhileHungAfterSecond = -1;

        // Bypass retry backoff so releaseHang failing returns false immediately
        window.SchoolApp.saveWithRetry = async function(fn) {
          try {
            await fn();
            return true;
          } catch (e) {
            return false;
          }
        };

        window.firestore.setDoc = function(ref, data, opts) {
          const p = ref && ref.path ? ref.path : '';
          if (p === 'tenant_data/v91_test_tenant') {
            setDocCallCount++;
            if (setDocCallCount === 1) {
              return new Promise((_, reject) => {
                releaseHang = () => reject(new Error('Simulated hung network timeout'));
              });
            }
            if (setDocCallCount === 2) {
              secondStartedAt = Date.now();
            }
          }
          return origSetDoc.call(this, ref, data, opts);
        };

        const t0 = Date.now();
        window.SchoolApp.store.settings.testTimeout1 = 'hung-save';
        const p1 = window.SchoolApp.save(true);
        await new Promise(r => setTimeout(r, 100));
        const countAfterFirst = window.SchoolApp._pendingSaveCount;

        window.SchoolApp.store.settings.testTimeout2 = 'second-after-8s';
        const p2 = window.SchoolApp.save(true);
        const countWithTwoQueued = window.SchoolApp._pendingSaveCount;

        // Wait for save #2 to complete after the ~8s queue timeout while save #1 is still hung
        const r2 = await p2;
        const elapsedBeforeSecondMs = secondStartedAt - t0;
        pendingWhileHungAfterSecond = window.SchoolApp._pendingSaveCount;

        // Now release save #1 with failure so each caller gets its own true/false
        releaseHang();
        const r1 = await p1;
        const finalPending = window.SchoolApp._pendingSaveCount;

        window.firestore.setDoc = origSetDoc;
        window.SchoolApp.saveWithRetry = origSaveWithRetry;

        return {
          r1,
          r2,
          countAfterFirst,
          countWithTwoQueued,
          pendingWhileHungAfterSecond,
          finalPending,
          elapsedBeforeSecondMs
        };
      });

      assert.strictEqual(timeoutRes.countAfterFirst, 1, '_pendingSaveCount must be 1 while save #1 hangs');
      assert.strictEqual(timeoutRes.countWithTwoQueued, 2, '_pendingSaveCount must be 2 with save #2 queued');
      assert.ok(timeoutRes.elapsedBeforeSecondMs >= 7800 && timeoutRes.elapsedBeforeSecondMs < 11000, `Save #2 should start after ~8s, got ${timeoutRes.elapsedBeforeSecondMs}ms`);
      assert.strictEqual(timeoutRes.r2, true, 'Save #2 must complete and return true despite hung save #1');
      assert.strictEqual(timeoutRes.pendingWhileHungAfterSecond, 1, '_pendingSaveCount must stay 1 until hung save #1 settles');
      assert.strictEqual(timeoutRes.r1, false, 'Hung save #1 must receive its own false result once released');
      assert.strictEqual(timeoutRes.finalPending, 0, '_pendingSaveCount must return to 0 after all saves settle');

      const snap = (await db.collection('tenant_data').doc(TEST_SCHOOL).get()).data();
      assert.strictEqual(snap.settings.testTimeout2, 'second-after-8s', 'Save #2 must write latest live store to Firestore');
    });

    await browser.close();
  } finally {
    server.close();
    if (fs.existsSync(pngTmpPath)) fs.unlinkSync(pngTmpPath);
  }

  console.log('\n================================================================');
  console.log(`v91 TEST SUMMARY: Total: ${passed + failed} | Passed: ${passed} | Failed: ${failed}`);
  console.log('================================================================');
  process.exit(failed > 0 ? 1 : 0);
})();

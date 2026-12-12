'use strict';

if (!process.env.FIRESTORE_EMULATOR_HOST) {
  console.error('\n❌ FATAL: Refusing to run test/test_v99_1_terminated.js without FIRESTORE_EMULATOR_HOST!');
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
const TEST_PORT = 3525;
const PROJECT_ID = 'ctrl-shift-solutions';
const TENANT_ID = 'ideal_emu_v991_test';
const SUBDOMAIN = 'idealemutest';

if (!admin.apps.length) {
  admin.initializeApp({ projectId: PROJECT_ID });
}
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
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(TEST_PORT, () => resolve(server));
  });
}

async function seedTenant() {
  // Clear emulator-only IP rate-limit docs from previous local test runs
  const rlSnap = await db.collection('client_log_rate_limits').limit(50).get();
  for (const d of rlSnap.docs) await d.ref.delete();

  const passHash = bcrypt.hashSync('EmuIdeal#991', 10);
  await db.collection('schools').doc(TENANT_ID).set({
    school_id: TENANT_ID,
    school_name: 'Ideal Emu Test School',
    subdomain: SUBDOMAIN,
    status: 'Active',
    plan: 'Growth',
    storageVersion: 2
  });
  await db.collection('tenant_data').doc(TENANT_ID).set({
    settings: {
      schoolName: 'Ideal Emu Test School',
      adminUsername: 'ideal_admin',
      credentialsIsolated: true,
      restructured: true,
      studentsMigrated: true,
      storageVersion: 2
    },
    classes: [{ id: 'c1', name: 'Class 1', section: 'A' }],
    teachers: [{ id: 't1', firstName: 'Ramesh', lastName: 'Verma', email: 'ramesh@ideal.edu', status: 'Active', salary: 15000, assignedClasses: [{ class: 'Class 1', section: 'A' }] }],
    examTerms: { term1: { id: 'term1', name: 'Term 1' } },
    examSubjects: { sub1: { id: 'sub1', name: 'Math', maxMarks: 100 } }
  });
  await db.collection('tenant_data').doc(TENANT_ID).collection('private').doc('credentials').set({
    adminUsername: 'ideal_admin',
    adminPassword: passHash,
    teachers: { t1: { id: 't1', email: 'ramesh@ideal.edu', passwordHash: passHash } }
  });
  await db.collection('tenant_data').doc(TENANT_ID).collection('students').doc('stu1').set({
    id: 'stu1', firstName: 'Aarav', lastName: 'Sharma', class: 'Class 1', section: 'A', rollNo: '1', status: 'Active'
  });
}

async function loginAdminUI(page) {
  await page.waitForFunction(() => !document.getElementById('login-submit-btn')?.disabled, null, { timeout: 15000 });
  const adminTab = page.locator('#tab-admin, [data-role="admin"]');
  if (await adminTab.count()) await adminTab.first().click().catch(() => {});
  await page.fill('#admin-username', 'ideal_admin');
  await page.fill('#admin-password', 'EmuIdeal#991');
  await page.click('#login-submit-btn');
  await page.waitForFunction(() => {
    const app = document.getElementById('app-layout');
    return app && !app.classList.contains('hidden') && !!(window.SchoolApp && window.SchoolApp.tenantInitialized && window.SchoolApp.currentUser);
  }, null, { timeout: 25000 });
  await page.waitForTimeout(300);
}

async function loginTeacherUI(page) {
  await page.waitForFunction(() => !document.getElementById('login-submit-btn')?.disabled, null, { timeout: 15000 });
  const teacherTab = page.locator('#role-teacher, [data-role="teacher"], button:has-text("Teacher")');
  if (await teacherTab.count()) await teacherTab.first().click().catch(() => {});
  await page.fill('#teacher-email', 'ramesh@ideal.edu');
  await page.fill('#teacher-password', 'EmuIdeal#991');
  await page.click('#login-submit-btn');
  await page.waitForFunction(() => {
    const app = document.getElementById('app-layout');
    return app && !app.classList.contains('hidden') && !!(window.SchoolApp && window.SchoolApp.tenantInitialized && window.SchoolApp.currentUser);
  }, null, { timeout: 25000 });
  await page.waitForTimeout(300);
}

async function verifyAllModuleWrites(page, tag) {
  const res = await page.evaluate(async (tagName) => {
    const app = window.SchoolApp;
    const fs = window.firestore;
    const sid = app.store.currentSchoolId;
    const out = {};

    if (app.store.students && app.store.students[0]) {
      app.store.students[0].lastName = 'Updated_' + tagName;
    }
    out.studentSave = await app.save(true);

    const attRef = fs.doc(app.getDb(), 'tenant_data', sid, 'attendance', '2026-12');
    await fs.setDoc(attRef, { month: '2026-12', tag: tagName }, { merge: true });
    out.attendanceSave = true;

    const rcpt = await app.generateFeeReceiptNumber('2026-12-12', sid);
    const feeRef = fs.doc(app.getDb(), 'tenant_data', sid, 'fees', '2026');
    await fs.setDoc(feeRef, { year: '2026', lastReceipt: rcpt || tagName }, { merge: true });
    out.feeSave = !!rcpt;

    const examRef = fs.doc(app.getDb(), 'tenant_data', sid, 'exam_marks', 'term1');
    await fs.setDoc(examRef, { termId: 'term1', tag: tagName }, { merge: true });
    out.examSave = true;

    app.store.settings.tagline = 'Tag_' + tagName;
    out.settingsSave = await app.save(true);

    app.store.notices = app.store.notices || [];
    app.store.notices.push({ id: 'n_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6), title: 'Notice ' + tagName, date: '2026-12-12', body: 'Body' });
    out.noticeSave = await app.save(true);

    if (app.store.teachers && app.store.teachers[0]) {
      app.store.teachers[0].lastName = 'Teacher_' + tagName;
    }
    out.teacherSave = await app.save(true);
    return out;
  }, tag);

  for (const [k, v] of Object.entries(res)) {
    assert.strictEqual(v, true, `${tag}: ${k} must succeed (got ${v})`);
  }
}

(async () => {
  console.log('================================================================');
  console.log('   v99.1 TERMINATED FIRESTORE CLIENT HOTFIX SUITE');
  console.log('================================================================\n');

  await seedTenant();
  const server = await startServer();
  const browser = await chromium.launch({ headless: true });
  const baseUrl = `http://localhost:${TEST_PORT}/index.html?test_subdomain=${SUBDOMAIN}&emulator_port=8085&auth_emulator_port=9099`;

  try {
    await test('1.1: /api/client-log accepts stage firestore_terminated with failed-precondition & recovery_failed', async () => {
      const r1 = await fetch(`http://localhost:${TEST_PORT}/api/client-log`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.91' },
        body: JSON.stringify({ schoolId: TENANT_ID, role: 'admin', appVersion: 'v99.1', stage: 'firestore_terminated', errorCode: 'failed-precondition' })
      });
      assert.strictEqual(r1.status, 200);
      const r2 = await fetch(`http://localhost:${TEST_PORT}/api/client-log`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.92' },
        body: JSON.stringify({ schoolId: TENANT_ID, role: 'admin', appVersion: 'v99.1', stage: 'firestore_terminated', errorCode: 'recovery_failed' })
      });
      assert.strictEqual(r2.status, 200);
    });

    await test('1.2: Case (a) login -> logout -> login creates a NEW live Firestore instance and all 7 module writes succeed (Admin & Teacher)', async () => {
      const ctx = await browser.newContext({ serviceWorkers: 'block' });
      const page = await ctx.newPage();
      await page.goto(baseUrl, { waitUntil: 'load' });
      await loginAdminUI(page);
      await page.evaluate(() => { window.__firstDbRef = window.SchoolApp.getDb(); });
      await page.evaluate(() => window.SchoolApp.logout({ force: true }));
      await page.waitForFunction(() => !document.getElementById('login-page')?.classList.contains('hidden'), null, { timeout: 15000 });

      const dbSwapCheck = await page.evaluate(() => {
        const cur = window.SchoolApp.getDb();
        return {
          isNewObj: cur !== window.__firstDbRef,
          terminated: !!cur._terminated
        };
      });
      assert.strictEqual(dbSwapCheck.isNewObj, true, 'logout() must assign a brand-new Firestore instance');
      assert.strictEqual(dbSwapCheck.terminated, false, 'New Firestore instance must not be terminated');

      await loginAdminUI(page);
      await verifyAllModuleWrites(page, 'caseA_admin');

      // Also test Teacher logout -> login -> write
      await page.evaluate(() => window.SchoolApp.logout({ force: true }));
      await page.waitForFunction(() => !document.getElementById('login-page')?.classList.contains('hidden'), null, { timeout: 15000 });
      await loginTeacherUI(page);
      const teacherSaveOk = await page.evaluate(async () => {
        return await window.SchoolApp.saveAttendanceRecord({
          class: 'Class 1',
          section: 'A',
          date: '2026-12-12',
          records: { stu1: 'Present' }
        }, true);
      });
      assert.strictEqual(teacherSaveOk, true);
      await ctx.close();
    });

    await test('1.3: Case (b) fail-closed Session not authorised & 500ms retry recovery both preserve live writes on re-login', async () => {
      // b1: fail-closed
      const ctx1 = await browser.newContext({ serviceWorkers: 'block' });
      const p1 = await ctx1.newPage();
      await p1.goto(baseUrl, { waitUntil: 'load' });
      await p1.waitForFunction(() => !document.getElementById('login-submit-btn')?.disabled, null, { timeout: 15000 });
      await p1.evaluate(async () => {
        const { signInAnonymously } = await import('https://www.gstatic.com/firebasejs/10.8.1/firebase-auth.js');
        await signInAnonymously(window.auth);
        await window.SchoolApp.initTenantStore('ideal_emu_v991_test', false).catch(() => {});
      });
      await loginAdminUI(p1);
      await verifyAllModuleWrites(p1, 'caseB1');
      await ctx1.close();

      // b2: 500ms retry recovery
      const ctx2 = await browser.newContext({ serviceWorkers: 'block' });
      const p2 = await ctx2.newPage();
      await p2.addInitScript(() => { window.__emuFailFirstTenantListen = true; });
      await p2.goto(baseUrl, { waitUntil: 'load' });
      await p2.waitForFunction(() => !document.getElementById('login-submit-btn')?.disabled && !!(window.firestore && window.firestore.onSnapshot), null, { timeout: 15000 });
      await p2.evaluate(() => {
        const origOnSnap = window.firestore.onSnapshot;
        window.firestore.onSnapshot = function(ref, opts, onNext, onErr) {
          const cbErr = typeof opts === 'function' ? onNext : onErr;
          if (ref && ref.path && ref.path.startsWith('tenant_data/') && !ref.path.includes('/', 12) && window.__emuFailFirstTenantListen) {
            window.__emuFailFirstTenantListen = false;
            setTimeout(() => cbErr({ code: 'permission-denied', message: 'Simulated transient 1st failure' }), 30);
            return () => {};
          }
          return origOnSnap.apply(this, arguments);
        };
      });
      await loginAdminUI(p2);
      await verifyAllModuleWrites(p2, 'caseB2');
      await ctx2.close();
    });

    await test('1.4: Case (c) two tabs open -> logout in Tab A -> all 7 writes succeed in Tab B and Tab A re-login works', async () => {
      const ctx = await browser.newContext({ serviceWorkers: 'block' });
      const tabA = await ctx.newPage();
      const tabB = await ctx.newPage();
      await tabA.goto(baseUrl, { waitUntil: 'load' });
      await loginAdminUI(tabA);
      await tabB.goto(baseUrl, { waitUntil: 'load' });
      await loginAdminUI(tabB);

      console.log('    [1.4] logging out tabA...');
      await tabA.evaluate(() => window.SchoolApp.logout({ force: true }));
      console.log('    [1.4] waiting login-page in tabA...');
      await tabA.waitForFunction(() => !document.getElementById('login-page')?.classList.contains('hidden'), null, { timeout: 15000 });
      await tabB.waitForTimeout(400);

      console.log('    [1.4] writing in tabB...');
      await verifyAllModuleWrites(tabB, 'caseC_tabB');
      console.log('    [1.4] re-logging in tabA...');
      await loginAdminUI(tabA);
      console.log('    [1.4] writing in tabA...');
      console.log('    [1.4] writing in tabA...');
      await verifyAllModuleWrites(tabA, 'caseC_tabA_relogin');
      console.log('    [1.4] closing ctx...');
      await ctx.close();
      console.log('    [1.4] done!');
    });

    await test('1.5: Forced client termination mid-session auto-recovers once, retries write, emits firestore_terminated beacon, and shows "Please refresh the page" if recovery fails', async () => {
      const ctx = await browser.newContext({ serviceWorkers: 'block' });
      const page = await ctx.newPage();
      page.on('console', m => { if (m.type() === 'error' || m.text().includes('Recovery')) console.log('    [1.5 console]', m.text()); });
      const rawTerminatedToasts = [];
      page.on('console', m => {
        if (m.text().includes('The client has already been terminated')) rawTerminatedToasts.push(m.text());
      });
      await page.goto(baseUrl, { waitUntil: 'load' });
      await loginAdminUI(page);
      console.log('    [1.5] logged in, testing forced termination steps...');

      // Force terminate window.db mid-session, capture stale docRef BEFORE recovery, verify SchoolApp.save + setDoc + writeBatch + runTransaction ALL self-heal!
      const recRes = await page.evaluate(async () => {
        const fs = window.firestore;
        const app = window.SchoolApp;
        const sid = app.store.currentSchoolId;
        const staleAttRef = fs.doc(app.getDb(), 'tenant_data', sid, 'attendance', '2026-12');
        const staleBatch = fs.writeBatch(app.getDb());
        staleBatch.set(fs.doc(app.getDb(), 'tenant_data', sid, 'students', 'stu1'), { lastTerminatedRecoveryCheck: 'ok' }, { merge: true });

        await fs.terminate(app.getDb());
        const afterTermFlag = window.db._terminated === true;

        // 1. Direct setDoc on stale ref -> auto-recovers & retries once
        await fs.setDoc(staleAttRef, { recoveredDirectSetDoc: true }, { merge: true });
        // 2. writeBatch.commit on stale batch -> auto-recovers & retries once (need fresh termination to prove batch recovery independently)
        await fs.terminate(app.getDb());
        await staleBatch.commit();
        // 3. SchoolApp.save(true) after termination -> recovers & succeeds
        await fs.terminate(app.getDb());
        app.store.settings.tagline = 'RecoveredSaveTag';
        const saveOk = await app.save(true);
        // 4. runTransaction (generateFeeReceiptNumber) after termination -> recovers & succeeds
        await fs.terminate(app.getDb());
        const rcpt = await app.generateFeeReceiptNumber('2026-12-12', sid);

        return { afterTermFlag, saveOk, rcpt, liveTerminated: app.getDb()._terminated };
      });
      assert.strictEqual(recRes.afterTermFlag, true);
      assert.strictEqual(recRes.saveOk, true);
      assert.ok(recRes.rcpt && recRes.rcpt.includes('/'), 'Recovered transaction must return receipt number');
      assert.strictEqual(recRes.liveTerminated, false);

      await page.waitForTimeout(500);
      const beaconSnap = await db.collection('client_errors')
        .where('stage', '==', 'firestore_terminated')
        .where('errorCode', '==', 'failed-precondition')
        .get();
      assert.ok(beaconSnap.size >= 1, 'Expected firestore_terminated beacon in client_errors');

      // Now simulate unrecoverable failure -> must show friendly "Please refresh the page" toast and NOT raw terminated error
      const failToast = await page.evaluate(async () => {
        const toasts = [];
        const origShowToast = window.SchoolApp.showToast;
        window.SchoolApp.showToast = function(msg, type) {
          toasts.push({ msg: String(msg), type });
          return origShowToast.apply(this, arguments);
        };
        const deadDb = window.SchoolApp.getDb();
        const deadRef = window.firestore.doc(deadDb, 'tenant_data', window.SchoolApp.store.currentSchoolId, 'attendance', '2026-12');
        await window.firestore.terminate(deadDb);
        window.SchoolApp.recoverFirestoreInstance = async function() { return deadDb; };
        window.firestore.createFirestoreInstance = function() { return deadDb; };
        let thrownMsg = '';
        try {
          await window.firestore.setDoc(deadRef, { shouldFail: true }, { merge: true });
        } catch (e) {
          thrownMsg = e && e.message;
        }
        return { toasts, thrownMsg };
      });
      assert.ok(failToast.thrownMsg.includes('Please refresh the page'), `Expected friendly error message, got: ${failToast.thrownMsg}`);
      assert.ok(failToast.toasts.some(t => t.msg.includes('Please refresh the page') && !t.msg.includes('already been terminated')), `Expected friendly toast: ${JSON.stringify(failToast.toasts)}`);
      await ctx.close();
    });

    await test('1.6: Case (d) session restore after page reload keeps live Firestore writes working', async () => {
      const ctx = await browser.newContext({ serviceWorkers: 'block' });
      const page = await ctx.newPage();
      await page.goto(baseUrl, { waitUntil: 'load' });
      await loginAdminUI(page);
      await page.reload({ waitUntil: 'load' });
      await page.waitForFunction(() => {
        const app = document.getElementById('app-layout');
        return app && !app.classList.contains('hidden') && !!(window.SchoolApp && window.SchoolApp.tenantInitialized && window.SchoolApp.currentUser);
      }, null, { timeout: 25000 });
      await verifyAllModuleWrites(page, 'caseD_restore');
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

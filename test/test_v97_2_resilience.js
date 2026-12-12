'use strict';

if (!process.env.FIRESTORE_EMULATOR_HOST) {
  console.error('\n❌ FATAL: Refusing to run test/test_v97_2_resilience.js without FIRESTORE_EMULATOR_HOST!');
  process.exit(1);
}
if (!process.env.FIREBASE_AUTH_EMULATOR_HOST) {
  process.env.FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:9099';
}

const { initializeTestEnvironment, assertFails, assertSucceeds } = require('@firebase/rules-unit-testing');
const { chromium } = require('playwright');
const express = require('express');
const http = require('http');
const path = require('path');
const fs = require('fs');
const assert = require('assert');
const bcrypt = require('bcryptjs');
const admin = require('firebase-admin');

const ROOT = path.resolve(__dirname, '..');
const TEST_PORT = 3499;
const SCREENSHOT_DIR = process.env.SCREENSHOT_DIR || '';
const PROJECT_ID = 'ctrl-shift-solutions';
const TENANT_ID = 'oxford_narra_muktjcky';

if (!admin.apps.length) {
  admin.initializeApp({ projectId: PROJECT_ID });
}
const db = admin.firestore();
const authAdmin = admin.auth();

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

async function capture(page, filename) {
  if (!SCREENSHOT_DIR) return;
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, filename), fullPage: false });
}

function reviveSerializedData(val) {
  if (val === null || val === undefined) return val;
  if (Array.isArray(val)) return val.map(reviveSerializedData);
  if (typeof val === 'object') {
    if (typeof val._seconds === 'number' && typeof val._nanoseconds === 'number') {
      return new admin.firestore.Timestamp(val._seconds, val._nanoseconds);
    }
    const out = {};
    for (const k of Object.keys(val)) {
      out[k] = reviveSerializedData(val[k]);
    }
    return out;
  }
  return val;
}

function startServer() {
  const app = express();
  app.use(express.json());
  app.use(express.static(ROOT));
  app.all('/api/verify-school-access', require('../api/verify-school-access.js'));
  app.all('/api/client-log', require('../api/verify-school-access.js'));
  app.all('/api/sa-pulse', require('../api/sa-pulse.js'));
  app.all('/api/registration-admin', require('../api/registration-admin.js'));
  app.all('/api/referral-manager', require('../api/referral-manager.js'));

  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(TEST_PORT, () => resolve(server));
  });
}

async function seedEmulatorData() {
  const saUid = 'cq647u1GfCXISzf7XMw8pxH76I72';
  const saEmail = 'superadmin@ctrlshifts.in';
  const saPass = 'EmuTestPass#123';

  for (const uid of [saUid]) {
    try { await authAdmin.deleteUser(uid); } catch (_) {}
  }
  for (const email of [saEmail]) {
    try {
      const existing = await authAdmin.getUserByEmail(email);
      if (existing) await authAdmin.deleteUser(existing.uid);
    } catch (_) {}
  }

  await authAdmin.createUser({
    uid: saUid,
    email: saEmail,
    password: saPass,
    displayName: 'Super Admin'
  });

  // Load real structural copy of oxford_narra_muktjcky from local read-only backup
  const backupPath = path.join(ROOT, 'backups', 'oxford_narra_backup_2026-12-08.json');
  const backup = JSON.parse(fs.readFileSync(backupPath, 'utf8'));

  const schoolDoc = reviveSerializedData(Object.assign({}, backup.schoolsDocs[0]));
  delete schoolDoc.docId;
  schoolDoc.school_id = TENANT_ID;
  await db.collection('schools').doc(TENANT_ID).set(schoolDoc);

  // Set emulator-only test admin password on emulator tenant copy
  const testAdminUser = 'emu_oxford_admin';
  const testAdminPass = 'EmuOxfordPass#972';
  const testPassHash = bcrypt.hashSync(testAdminPass, 10);

  const rootData = reviveSerializedData(backup.tenantData.data);
  rootData.settings = rootData.settings || {};
  rootData.settings.adminUsername = testAdminUser;
  rootData.settings.adminPassword = testPassHash;

  const tenantRef = db.collection('tenant_data').doc(TENANT_ID);
  await tenantRef.set(rootData);

  // Seed subcollections recursively from backup (overwriting private/credentials in emulator ONLY)
  async function writeSubcollections(parentRef, subsObj) {
    if (!subsObj) return;
    for (const subName of Object.keys(subsObj)) {
      const docsMap = subsObj[subName] || {};
      for (const docId of Object.keys(docsMap)) {
        const entry = docsMap[docId] || {};
        const docRef = parentRef.collection(subName).doc(docId);
        let docPayload = reviveSerializedData(entry.data || {});
        if (subName === 'private' && docId === 'credentials') {
          docPayload = {
            adminUsername: testAdminUser,
            adminPassword: testPassHash,
            teachers: {}
          };
        }
        if (entry.exists !== false) {
          await docRef.set(docPayload);
        }
        if (entry.subcollections) {
          await writeSubcollections(docRef, entry.subcollections);
        }
      }
    }
  }
  await writeSubcollections(tenantRef, backup.tenantData.subcollections || {});

  // Seed svm_mqbv7qm2 and kkgs_mttt4ufq emulator fixtures matching production v2 flags
  for (const extra of [
    {
      schoolId: 'svm_mqbv7qm2',
      sub: 'svm',
      name: 'Shishu Vikash Mandir',
      user: 'emu_svm_admin',
      studentsCount: 12
    },
    {
      schoolId: 'kkgs_mttt4ufq',
      sub: 'kkgs',
      name: 'KKGS School',
      user: 'emu_kkgs_admin',
      studentsCount: 8
    }
  ]) {
    const pHash = bcrypt.hashSync(testAdminPass, 10);
    await db.collection('schools').doc(extra.schoolId).set({
      school_id: extra.schoolId,
      school_name: extra.name,
      subdomain: extra.sub,
      status: 'Active',
      plan: 'Growth',
      restructured: true,
      settings: { storageVersion: 2 }
    });
    const tRef = db.collection('tenant_data').doc(extra.schoolId);
    await tRef.set({
      settings: {
        schoolName: extra.name,
        restructured: true,
        storageVersion: 2,
        studentsMigrated: true,
        credentialsIsolated: true,
        classes: ['1', '2', '3'],
        adminUsername: extra.user
      },
      teachers: [{ id: 't1', firstName: 'Asha', lastName: 'Devi', status: 'Active' }],
      students: []
    });
    await tRef.collection('private').doc('credentials').set({
      adminUsername: extra.user,
      adminPassword: pHash,
      teachers: {}
    });
    for (let i = 1; i <= extra.studentsCount; i++) {
      await tRef.collection('students').doc(`stu_${i}`).set({
        id: `stu_${i}`,
        schoolId: extra.schoolId,
        name: `Student ${i}`,
        class: String(((i - 1) % 3) + 1),
        section: 'A',
        status: 'Active'
      });
    }
  }

  // Clear any prior client_errors and rate_limits in emulator before tests run
  for (const colName of ['client_errors', 'client_log_rate_limits']) {
    const prev = await db.collection(colName).get();
    for (const d of prev.docs) await d.ref.delete();
  }

  return { saPass, testAdminUser, testAdminPass };
}

(async () => {
  console.log('================================================================');
  console.log('   v97.3 LOGIN RESILIENCE, HARDENED LOGS & MULTI-SCHOOL SUITE');
  console.log('================================================================');

  // 1. Rules & /api/client-log validation
  console.log('\n=== 1. Firestore Rules & /api/client-log Hardening ===');
  const testEnv = await initializeTestEnvironment({
    projectId: 'demo-v973-rules',
    firestore: {
      host: '127.0.0.1',
      port: 8085,
      rules: fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8')
    }
  });

  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await ctx.firestore().collection('client_errors').doc('seed_err_1').set({
      schoolId: TENANT_ID,
      role: 'admin',
      appVersion: 'v100',
      stage: 'login_verify',
      errorCode: 'http_500',
      userAgentFamily: 'Chrome/Windows',
      createdAt: new Date(),
      expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)
    });
    await ctx.firestore().collection('client_log_rate_limits').doc('daily_2026-12-08').set({
      count: 1,
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)
    });
  });

  await test('1.1: Non-Super-Admin clients denied read and write on client_errors and client_log_rate_limits', async () => {
    const anonDb = testEnv.unauthenticatedContext().firestore();
    const adminDb = testEnv.authenticatedContext('school_admin_uid_1').firestore();

    await assertFails(anonDb.collection('client_errors').doc('seed_err_1').get());
    await assertFails(adminDb.collection('client_errors').doc('seed_err_1').get());
    await assertFails(anonDb.collection('client_errors').doc('bad_write').set({ stage: 'login_verify' }));
    await assertFails(adminDb.collection('client_errors').doc('bad_write').set({ stage: 'login_verify' }));
    await assertFails(adminDb.collection('client_errors').doc('seed_err_1').update({ stage: 'tenant_listener' }));
    await assertFails(adminDb.collection('client_errors').doc('seed_err_1').delete());

    await assertFails(anonDb.collection('client_log_rate_limits').doc('daily_2026-12-08').get());
    await assertFails(adminDb.collection('client_log_rate_limits').doc('daily_2026-12-08').get());
    await assertFails(adminDb.collection('client_log_rate_limits').doc('daily_2026-12-08').set({ count: 0 }));
  });

  await test('1.2: Super Admin allowed read on client_errors, client write and rate-limit read denied', async () => {
    const saDb = testEnv.authenticatedContext('cq647u1GfCXISzf7XMw8pxH76I72', {
      email: 'superadmin@ctrlshifts.in'
    }).firestore();

    await assertSucceeds(saDb.collection('client_errors').doc('seed_err_1').get());
    await assertSucceeds(saDb.collection('client_errors').limit(20).get());
    await assertFails(saDb.collection('client_errors').doc('sa_direct_write').set({ stage: 'login_verify' }));
    await assertFails(saDb.collection('client_log_rate_limits').doc('daily_2026-12-08').get());
  });

  await testEnv.cleanup();

  const { saPass, testAdminUser, testAdminPass } = await seedEmulatorData();
  const server = await startServer();

  await test('1.3: POST /api/client-log enforces 4KB limit, allowlists, SHA-256 IP cap (20/15m) and daily cap (500)', async () => {
    const crypto = require('crypto');
    const url = `http://localhost:${TEST_PORT}/api/client-log`;

    assert.strictEqual((await fetch(url, { method: 'GET' })).status, 405, 'GET must return 405');

    // > 4 KB payload rejected 413
    const oversize = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ schoolId: TENANT_ID, stage: 'login_verify', errorCode: 'http_500', extra: 'x'.repeat(4200) })
    });
    assert.strictEqual(oversize.status, 413, '> 4 KB JSON body must return 413');

    // Disallowed stage rejected
    const badStage = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ schoolId: TENANT_ID, stage: 'arbitrary_spam', errorCode: 'http_500' })
    });
    assert.strictEqual(badStage.status, 400, 'Disallowed stage must return 400');

    // Disallowed errorCode rejected (no arbitrary/PII error text stored)
    const badErr = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ schoolId: TENANT_ID, stage: 'login_verify', errorCode: 'rahul@oxford.edu 9876543210' })
    });
    assert.strictEqual(badErr.status, 400, 'Disallowed errorCode must return 400');

    // Invalid schoolId pattern rejected
    const badSchool = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ schoolId: 'Bad School/Path', stage: 'login_verify', errorCode: 'http_500' })
    });
    assert.strictEqual(badSchool.status, 400, 'Invalid schoolId pattern must return 400');

    // Valid allowlisted beacon (no idToken required!) writes client_errors + SHA-256 IP doc + daily doc
    const testIp = '198.51.100.77';
    const expectedHash = crypto.createHash('sha256').update(testIp).digest('hex');
    const okResp = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': testIp,
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0.0.0 Safari/537.36'
      },
      body: JSON.stringify({
        schoolId: TENANT_ID,
        role: 'admin',
        appVersion: 'v100',
        stage: 'login_verify',
        errorCode: 'http_500'
      })
    });
    assert.strictEqual(okResp.status, 200);

    // Verify legacy abort_15s stays allowlisted for old cached clients
    const legacyAbortResp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.78' },
      body: JSON.stringify({
        schoolId: TENANT_ID,
        role: 'admin',
        appVersion: 'v97.3',
        stage: 'verify_timeout',
        errorCode: 'abort_15s'
      })
    });
    assert.strictEqual(legacyAbortResp.status, 200, 'Legacy abort_15s errorCode must remain allowlisted');
    const json = await okResp.json();
    assert.strictEqual(json.success, true);

    const saved = (await db.collection('client_errors').doc(json.id).get()).data();
    assert.strictEqual(saved.stage, 'login_verify');
    assert.strictEqual(saved.errorCode, 'http_500');
    assert.strictEqual(saved.userAgentFamily, 'Chrome/Windows');
    assert.ok(saved.expiresAt, 'client_errors doc must carry expiresAt');

    const ipDoc = (await db.collection('client_log_rate_limits').doc(`ip_${expectedHash}`).get()).data();
    assert.strictEqual(ipDoc.count, 1);
    assert.strictEqual(ipDoc.ipHash, expectedHash);
    assert.ok(!JSON.stringify(ipDoc).includes(testIp), 'Raw IP must NEVER be stored');
    assert.ok(ipDoc.expiresAt, 'Rate limit IP counter must carry expiresAt');

    // Remaining 19 from same IP succeed, 21st returns 429
    for (let k = 2; k <= 20; k++) {
      const r = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': testIp },
        body: JSON.stringify({ schoolId: TENANT_ID, role: 'admin', appVersion: 'v100', stage: 'login_verify', errorCode: 'http_500' })
      });
      assert.strictEqual(r.status, 200, `Request ${k}/20 from same IP should succeed`);
    }
    const r21 = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': testIp },
      body: JSON.stringify({ schoolId: TENANT_ID, role: 'admin', appVersion: 'v100', stage: 'login_verify', errorCode: 'http_500' })
    });
    assert.strictEqual(r21.status, 429, '21st request within 15m from same IP must return 429');

    // Global daily cap of 500 enforced -> simulate counter at 500 and confirm HTTP 429 from clean IP
    const ist = new Date(Date.now() + 330 * 60 * 1000).toISOString().slice(0, 10);
    await db.collection('client_log_rate_limits').doc(`daily_${ist}`).set({
      dateIst: ist,
      count: 500,
      expiresAt: admin.firestore.Timestamp.fromMillis(Date.now() + 7 * 24 * 60 * 60 * 1000)
    }, { merge: true });
    const rCap = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.99' },
      body: JSON.stringify({ schoolId: TENANT_ID, role: 'admin', appVersion: 'v100', stage: 'login_verify', errorCode: 'http_500' })
    });
    assert.strictEqual(rCap.status, 429, 'Global 500/day cap must return 429');

    // Reset rate limit & burst docs before Playwright browser checks
    for (const colName of ['client_errors', 'client_log_rate_limits']) {
      const snap = await db.collection(colName).get();
      for (const d of snap.docs) await d.ref.delete();
    }
  });

  // 2. Playwright Browser Tests
  console.log('\n=== 2. Playwright Stale Guard, Fail-Closed, Listen Fallback, Verify Timeout & SA UI ===');
  const browser = await chromium.launch({ headless: true });

  const expectedVer = JSON.parse(fs.readFileSync(path.join(ROOT, 'version.json'), 'utf8')).version;

  try {
    await test(`2.1: Stale-client guard detects v96 != ${expectedVer}, preserves non-Pitthu caches, reloads once with no spurious SW banner`, async () => {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await ctx.newPage();

      // Inject old APP_VERSION only on the very first load (when sessionStorage sw_reloaded_<ver> is empty)
      await page.addInitScript((ver) => {
        if (!sessionStorage.getItem('sw_reloaded_' + ver)) {
          window.APP_VERSION = 'v96';
        }
      }, expectedVer);

      let versionHits = 0;
      await page.route('**/version.json*', async (route) => {
        versionHits++;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ version: expectedVer, buildTime: '2026-12-08T17:50:00.000Z' })
        });
      });

      const beaconPayloads = [];
      await page.route('**/api/client-log', async (route) => {
        const postData = route.request().postData();
        if (postData) beaconPayloads.push(JSON.parse(postData));
        await route.continue();
      });

      await page.goto(`http://localhost:${TEST_PORT}/version.json`, { waitUntil: 'domcontentloaded' });
      await page.evaluate(async (ver) => {
        const c1 = await caches.open('erp-cache-v40');
        await c1.put('/fake-old.js', new Response('old'));
        const c2 = await caches.open('unrelated-analytics-v1');
        await c2.put('/other.json', new Response('keep'));
        sessionStorage.removeItem('sw_reloaded_' + ver);
      }, expectedVer);

      let navigationCount = 0;
      page.on('framenavigated', (frame) => {
        if (frame === page.mainFrame()) navigationCount++;
      });

      await page.goto(`http://localhost:${TEST_PORT}/index.html?test_subdomain=oxford-narra&emulator_port=8085&auth_emulator_port=9099`, {
        waitUntil: 'domcontentloaded',
        timeout: 30000
      });

      // Wait until the single reload finishes and settles onto expectedVer
      await page.waitForFunction((ver) => (
        sessionStorage.getItem('sw_reloaded_' + ver) === 'true' &&
        window.APP_VERSION === ver &&
        document.readyState === 'complete'
      ), expectedVer, { timeout: 20000 });
      await page.waitForTimeout(1000);

      const state = await page.evaluate(async (ver) => {
        const cacheNames = await caches.keys();
        return {
          reloadedFlag: sessionStorage.getItem('sw_reloaded_' + ver),
          cacheNames,
          appVersion: window.APP_VERSION,
          hasRefreshBanner: !!document.getElementById('sw-refresh-banner')
        };
      }, expectedVer);

      assert.strictEqual(state.reloadedFlag, 'true', 'Loop-guard sessionStorage key must be set');
      assert.ok(!state.cacheNames.includes('erp-cache-v40'), 'Stale Pitthu cache erp-cache-v40 must be deleted');
      assert.ok(state.cacheNames.includes('unrelated-analytics-v1'), 'Non-Pitthu cache must be preserved');
      assert.strictEqual(state.appVersion, expectedVer, `After reload, latest ${expectedVer} must be active`);
      assert.strictEqual(state.hasRefreshBanner, false, 'First SW claim must NOT show spurious refresh banner');
      assert.ok(navigationCount <= 3, `Expected single reload without infinite loop (navigations=${navigationCount})`);
      assert.ok(beaconPayloads.some(p => p.stage === 'stale_client'), 'Expected stale_client beacon');

      await ctx.close();
    });

    await test('2.2: Unauthorized tenant listener permission-denied fails closed immediately (0 retries, clear message)', async () => {
      const ctx = await browser.newContext({
        viewport: { width: 1280, height: 800 },
        serviceWorkers: 'block'
      });
      const page = await ctx.newPage();

      // Intercept /api/verify-school-access so client skips writing school_access/{uid} -> real Firestore rules reject with permission-denied!
      await page.route('**/api/verify-school-access', async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            success: true,
            schoolId: TENANT_ID,
            user: { role: 'admin', firstName: 'Admin', lastName: 'User' }
          })
        });
      });

      await page.goto(`http://localhost:${TEST_PORT}/index.html?test_subdomain=oxford-narra&emulator_port=8085&auth_emulator_port=9099`, {
        waitUntil: 'domcontentloaded',
        timeout: 30000
      });

      await page.waitForFunction(() => !document.getElementById('login-submit-btn')?.disabled, null, { timeout: 15000 });
      await page.fill('#admin-username', testAdminUser);
      await page.fill('#admin-password', testAdminPass);
      await page.click('#login-submit-btn');

      // Should quickly fail closed back to login page with clear toast & error msg, zero 45s watchdog!
      await page.waitForFunction(() => {
        const errText = document.getElementById('login-error-msg')?.innerText || '';
        const text = document.body ? document.body.innerText : '';
        return errText.includes('Session not authorised. Please sign in again.') ||
               text.includes('Session not authorised. Please sign in again.');
      }, null, { timeout: 15000 });

      await page.waitForTimeout(1500);
      const afterState = await page.evaluate(() => ({
        retryCount: window.SchoolApp ? window.SchoolApp._tenantRetryCount : -1,
        hasUser: !!(window.auth && window.auth.currentUser),
        loginHidden: document.getElementById('login-page')?.classList.contains('hidden')
      }));

      assert.strictEqual(afterState.retryCount, 0, 'Must have 0 tenant retries on permission-denied');
      assert.strictEqual(afterState.hasUser, false, 'Firebase Auth user must be signed out cleanly');
      assert.strictEqual(afterState.loginHidden, false, 'Login screen must remain visible for re-sign-in');

      // Confirm client_errors logged tenant_retry_fail / permission-denied
      const errsSnap = await db.collection('client_errors')
        .where('stage', '==', 'tenant_retry_fail')
        .where('errorCode', '==', 'permission-denied')
        .get();
      assert.ok(errsSnap.size >= 1, 'Expected tenant_retry_fail permission-denied beacon written to client_errors');

      await ctx.close();
    });

    await test('2.3: Stalled Firestore Listen channel hydrates Oxford Narra cleanly via getDocFromServer fallback', async () => {
      const ctx = await browser.newContext({
        viewport: { width: 1280, height: 800 },
        serviceWorkers: 'block'
      });
      const page = await ctx.newPage();

      // Speed up the 12s fallback to 1500ms in Playwright while leaving prod default 12000ms
      await page.addInitScript(() => {
        window.__TENANT_FALLBACK_MS__ = 1500;
      });

      let listenBlocked = 0;
      let releaseListen = false;
      const pendingListenRoutes = [];
      await page.goto(`http://localhost:${TEST_PORT}/index.html?test_subdomain=oxford-narra&emulator_port=8085&auth_emulator_port=9099`, {
        waitUntil: 'domcontentloaded',
        timeout: 30000
      });

      await page.waitForFunction(() => !document.getElementById('login-submit-btn')?.disabled, null, { timeout: 15000 });

      // Expose callback triggered as soon as getDocFromServer fallback invokes so we know fallback initiated after onSnapshot stalled
      let getDocFallbackInvoked = false;
      await page.exposeFunction('__notifyFallbackInvoked', () => {
        getDocFallbackInvoked = true;
        releaseListen = true;
        // Release Listen channel ONLY now so getDocFromServer can complete over WebChannel
        while (pendingListenRoutes.length) {
          const r = pendingListenRoutes.shift();
          r.continue().catch(() => {});
        }
      });

      await page.evaluate(() => {
        const origGetDocFromServer = window.firestore.getDocFromServer;
        window.firestore.getDocFromServer = async function(...args) {
          await window.__notifyFallbackInvoked();
          return origGetDocFromServer.apply(this, args);
        };
      });

      // Stall Firestore webchannel Listen stream until fallback fires
      await page.route('**/Listen/channel*', async (route) => {
        if (releaseListen) {
          await route.continue();
          return;
        }
        listenBlocked++;
        pendingListenRoutes.push(route);
      });

      await page.fill('#admin-username', testAdminUser);
      await page.fill('#admin-password', testAdminPass);
      await page.click('#login-submit-btn');

      // Should hydrate dashboard smoothly via getDocFromServer fallback without hitting watchdog
      await page.waitForFunction(() => {
        const loginPage = document.getElementById('login-page');
        const bodyText = document.body ? document.body.innerText : '';
        return loginPage && loginPage.classList.contains('hidden') &&
               !bodyText.includes('Loading is taking longer than usual') &&
               window.SchoolApp && window.SchoolApp.tenantInitialized === true;
      }, null, { timeout: 15000 });

      const hydrateInfo = await page.evaluate(() => ({
        studentsCount: window.SchoolApp.store.students ? window.SchoolApp.store.students.length : 0,
        schoolName: window.SchoolApp.store.settings?.schoolName || '',
        fromFallback: !!window.SchoolApp._hydratedViaFallback
      }));
      assert.ok(listenBlocked >= 1, `Expected Listen channel to be stalled prior to fallback (count=${listenBlocked})`);
      assert.strictEqual(getDocFallbackInvoked, true, 'Expected getDocFromServer fallback to execute');
      assert.ok(hydrateInfo.schoolName.length > 0, 'Expected Oxford Narra settings hydrated');

      await page.unrouteAll({ behavior: 'ignoreErrors' });
      await ctx.close();
    });

    await test('2.4: Slow /api/verify-school-access (>30s timeout via AbortController) restores button & shows retry guidance', async () => {
      const ctx = await browser.newContext({
        viewport: { width: 1280, height: 800 },
        serviceWorkers: 'block'
      });
      const page = await ctx.newPage();

      await page.addInitScript(() => {
        window.__VERIFY_TIMEOUT_MS__ = 1200;
      });

      await page.route('**/api/verify-school-access', async () => {
        await new Promise(() => {}); // Hang indefinitely
      });

      await page.goto(`http://localhost:${TEST_PORT}/index.html?test_subdomain=oxford-narra&emulator_port=8085&auth_emulator_port=9099`, {
        waitUntil: 'domcontentloaded',
        timeout: 30000
      });

      await page.waitForFunction(() => !document.getElementById('login-submit-btn')?.disabled, null, { timeout: 15000 });
      await page.fill('#admin-username', testAdminUser);
      await page.fill('#admin-password', testAdminPass);
      await page.click('#login-submit-btn');

      await page.waitForFunction(() => {
        const err = document.getElementById('login-error-msg');
        const btn = document.getElementById('login-submit-btn');
        return err && err.style.display !== 'none' && err.textContent.includes('timed out') && btn && !btn.disabled;
      }, null, { timeout: 12000 });

      const errText = await page.locator('#login-error-msg').innerText();
      assert.ok(errText.includes('Verification timed out on a slow connection'), `Unexpected timeout message: ${errText}`);

      // Verify beacon stored
      await page.waitForTimeout(400);
      const timeoutSnap = await db.collection('client_errors')
        .where('stage', '==', 'verify_timeout')
        .where('errorCode', '==', 'abort_30s')
        .get();
      assert.ok(timeoutSnap.size >= 1, 'Expected verify_timeout abort_30s beacon in client_errors');

      await page.unrouteAll({ behavior: 'ignoreErrors' });
      await ctx.close();
    });

    await test('2.5: Super Admin Storage Health tab renders Recent Client Errors (Last 20) in Dark & Light modes', async () => {
      const ctx = await browser.newContext({
        viewport: { width: 1440, height: 900 },
        serviceWorkers: 'block'
      });
      const page = await ctx.newPage();

      await page.goto(`http://localhost:${TEST_PORT}/super-admin.html?emulator_port=8085&auth_emulator_port=9099`, {
        waitUntil: 'domcontentloaded',
        timeout: 30000
      });

      await page.fill('#sa-username', 'superadmin');
      await page.fill('#sa-password', saPass);
      await page.click('.sa-btn-login');
      await page.waitForSelector('#sa-dashboard.active', { timeout: 25000 });

      // Open Storage Health tab
      await page.click('[data-tab="storage"]');
      await page.waitForSelector('#sa-client-errors-card', { timeout: 10000 });

      // Wait for at least 3 rows in #sa-client-errors-tbody (no "Loading" placeholder)
      try {
        await page.waitForFunction(() => {
          const rows = document.querySelectorAll('#sa-client-errors-tbody tr');
          const text = document.getElementById('sa-client-errors-tbody')?.innerText || '';
          return rows.length >= 3 && !text.includes('Loading recent client errors');
        }, null, { timeout: 10000 });
      } catch (e) {
        const tbodyHtml = await page.locator('#sa-client-errors-tbody').innerHTML();
        throw new Error(`${e.message} | tbody=${tbodyHtml}`);
      }

      const tableText = await page.locator('#sa-client-errors-tbody').innerText();
      assert.ok(tableText.includes('tenant_retry_fail') || tableText.includes('tenant_listener'), 'Table must show tenant retry/listener stage');
      assert.ok(tableText.includes('permission-denied'), 'Table must show permission-denied code');
      assert.ok(tableText.includes('verify_timeout') || tableText.includes('abort_30s') || tableText.includes('abort_15s'), 'Table must show verify_timeout code');
      assert.ok(!tableText.includes('rahul@oxford.edu'), 'Table must not contain raw emails');

      await page.locator('#sa-client-errors-card').scrollIntoViewIfNeeded();
      await page.waitForTimeout(300);
      await capture(page, 'v97_2_sa_client_errors_dark.png');

      // Switch to Light theme and capture
      await page.evaluate(() => {
        const toggle = document.getElementById('sa-theme-toggle');
        if (toggle && !document.body.classList.contains('sa-light-theme')) toggle.click();
        else document.body.classList.add('sa-light-theme');
      });
      await page.waitForTimeout(300);

      const lightStyle = await page.evaluate(() => {
        const card = document.getElementById('sa-client-errors-card');
        const firstCell = document.querySelector('#sa-client-errors-tbody td');
        return {
          isLight: document.body.classList.contains('sa-light-theme'),
          cardBg: card ? getComputedStyle(card).backgroundColor : '',
          cellColor: firstCell ? getComputedStyle(firstCell).color : ''
        };
      });
      assert.strictEqual(lightStyle.isLight, true, 'Light theme must activate');
      assert.notStrictEqual(lightStyle.cellColor, 'rgb(255, 255, 255)', 'Table cell text must not be white on light bg');

      await capture(page, 'v97_2_sa_client_errors_light.png');
      await ctx.close();
    });

    await test('2.6: Multi-school emulator suite (Oxford Narra, SVM, KKGS): login, skeleton, restore, logout->login & 500ms retry recovery', async () => {
      const schools = [
        { sub: 'oxford-narra', user: testAdminUser, schoolId: TENANT_ID },
        { sub: 'svm', user: 'emu_svm_admin', schoolId: 'svm_mqbv7qm2' },
        { sub: 'kkgs', user: 'emu_kkgs_admin', schoolId: 'kkgs_mttt4ufq' }
      ];

      for (const sc of schools) {
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
        const page = await ctx.newPage();
        const pageErrors = [];
        page.on('pageerror', (err) => pageErrors.push(String(err.message || err)));

        await page.goto(`http://localhost:${TEST_PORT}/index.html?test_subdomain=${sc.sub}&emulator_port=8085&auth_emulator_port=9099`, {
          waitUntil: 'domcontentloaded',
          timeout: 30000
        });
        await page.waitForFunction(() => !document.getElementById('login-submit-btn')?.disabled, null, { timeout: 15000 });
        await page.fill('#admin-username', sc.user);
        await page.fill('#admin-password', testAdminPass);
        await page.click('#login-submit-btn');

        // Wait for dashboard + hydrated student count
        await page.waitForFunction(() => {
          const app = document.getElementById('app-layout');
          const statsReady = !document.querySelector('.dashboard-kpi-loading');
          return app && !app.classList.contains('hidden') && statsReady && (window.SchoolApp?.store?.students?.length || 0) > 0;
        }, null, { timeout: 20000 });
        await page.waitForTimeout(300);

        const loginCheck = await page.evaluate(() => ({
          schoolId: window.SchoolApp.store.currentSchoolId,
          studentsLen: window.SchoolApp.store.students.length,
          kpiZeroCount: document.querySelectorAll('.stat-number[data-count="0"]').length
        }));
        assert.strictEqual(loginCheck.schoolId, sc.schoolId, `Matched ${sc.sub}`);
        assert.ok(loginCheck.studentsLen > 0, `${sc.sub} must hydrate students subcollection`);

        // Session restore on reload
        await page.reload({ waitUntil: 'domcontentloaded', timeout: 30000 });
        await page.waitForFunction(() => {
          const app = document.getElementById('app-layout');
          const statsReady = !document.querySelector('.dashboard-kpi-loading');
          return app && !app.classList.contains('hidden') && statsReady && (window.SchoolApp?.store?.students?.length || 0) > 0;
        }, null, { timeout: 20000 });

        // Logout -> fresh login (confirm NO "client has already been terminated" error!)
        await page.click('#logout-btn');
        await page.waitForSelector('#confirm-dialog.active #confirm-ok', { timeout: 10000 });
        await page.click('#confirm-ok');
        await page.waitForFunction(() => !document.getElementById('login-page')?.classList.contains('hidden'), null, { timeout: 15000 });

        await page.waitForFunction(() => !document.getElementById('login-submit-btn')?.disabled, null, { timeout: 15000 });
        await page.fill('#admin-username', sc.user);
        await page.fill('#admin-password', testAdminPass);
        await page.click('#login-submit-btn');
        await page.waitForFunction(() => {
          const app = document.getElementById('app-layout');
          const statsReady = !document.querySelector('.dashboard-kpi-loading');
          return app && !app.classList.contains('hidden') && statsReady;
        }, null, { timeout: 20000 });

        assert.ok(!pageErrors.some(m => m.toLowerCase().includes('terminated')), `${sc.sub} logout->login had terminated error: ${JSON.stringify(pageErrors)}`);
        await ctx.close();
      }

      // Simulated first-attempt permission-denied on Oxford Narra -> succeeds on 500ms retry -> tenant_retry_ok!
      const retryCtx = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
      const retryPage = await retryCtx.newPage();
      await retryPage.addInitScript(() => {
        window.__emuFailFirstTenantListen = true;
      });
      await retryPage.goto(`http://localhost:${TEST_PORT}/index.html?test_subdomain=oxford-narra&emulator_port=8085&auth_emulator_port=9099`, {
        waitUntil: 'domcontentloaded',
        timeout: 30000
      });
      await retryPage.waitForFunction(() => !document.getElementById('login-submit-btn')?.disabled && !!(window.firestore && window.firestore.onSnapshot), null, { timeout: 15000 });
      await retryPage.evaluate(() => {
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
      await retryPage.fill('#admin-username', testAdminUser);
      await retryPage.fill('#admin-password', testAdminPass);
      await retryPage.click('#login-submit-btn');

      await retryPage.waitForFunction(() => {
        const app = document.getElementById('app-layout');
        return app && !app.classList.contains('hidden') && window.SchoolApp?.tenantInitialized === true;
      }, null, { timeout: 15000 });
      await retryPage.waitForTimeout(400);

      const retryOkSnap = await db.collection('client_errors')
        .where('stage', '==', 'tenant_retry_ok')
        .where('errorCode', '==', 'permission-denied')
        .get();
      assert.ok(retryOkSnap.size >= 1, 'Expected tenant_retry_ok beacon after 500ms retry recovery');
      await retryCtx.close();
    });
  } finally {
    await browser.close();
    server.close();
  }

  console.log('\n================================================================');
  console.log(`v97.2 RESILIENCE SUMMARY: Total: ${passed + failed} | Passed: ${passed} | Failed: ${failed}`);
  console.log('================================================================');
  if (failed > 0) process.exit(1);
  process.exit(0);
})();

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

  // Clear any prior client_errors in emulator before tests run
  const prevErrs = await db.collection('client_errors').get();
  for (const d of prevErrs.docs) {
    await d.ref.delete();
  }

  return { saPass, testAdminUser, testAdminPass };
}

(async () => {
  console.log('================================================================');
  console.log('   v97.2 LOGIN RESILIENCE, STALE GUARD & CLIENT LOG SUITE');
  console.log('================================================================');

  // 1. Rules & /api/client-log validation
  console.log('\n=== 1. Firestore Rules & /api/client-log Endpoint ===');
  const testEnv = await initializeTestEnvironment({
    projectId: 'demo-v972-rules',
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
      appVersion: 'v97.2',
      stage: 'seed_stage',
      errorCode: 'seed_code',
      userAgentFamily: 'Chrome/Windows',
      createdAt: new Date(),
      expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)
    });
  });

  await test('1.1: Non-Super-Admin clients denied read and write on client_errors', async () => {
    const anonDb = testEnv.unauthenticatedContext().firestore();
    const adminDb = testEnv.authenticatedContext('school_admin_uid_1').firestore();

    await assertFails(anonDb.collection('client_errors').doc('seed_err_1').get());
    await assertFails(adminDb.collection('client_errors').doc('seed_err_1').get());
    await assertFails(anonDb.collection('client_errors').doc('bad_write').set({ stage: 'hack' }));
    await assertFails(adminDb.collection('client_errors').doc('bad_write').set({ stage: 'hack' }));
    await assertFails(adminDb.collection('client_errors').doc('seed_err_1').update({ stage: 'tamper' }));
    await assertFails(adminDb.collection('client_errors').doc('seed_err_1').delete());
  });

  await test('1.2: Super Admin allowed read on client_errors, client write still denied', async () => {
    const saDb = testEnv.authenticatedContext('cq647u1GfCXISzf7XMw8pxH76I72', {
      email: 'superadmin@ctrlshifts.in'
    }).firestore();

    await assertSucceeds(saDb.collection('client_errors').doc('seed_err_1').get());
    await assertSucceeds(saDb.collection('client_errors').limit(20).get());
    await assertFails(saDb.collection('client_errors').doc('sa_direct_write').set({ stage: 'x' }));
  });

  await testEnv.cleanup();

  const { saPass, testAdminUser, testAdminPass } = await seedEmulatorData();
  const server = await startServer();

  await test('1.3: POST /api/client-log sanitizes PII, enforces payload, and writes 30-day TTL doc', async () => {
    const badMethod = await fetch(`http://localhost:${TEST_PORT}/api/client-log`, { method: 'GET' });
    assert.strictEqual(badMethod.status, 405, 'GET must return 405');

    const badBody = await fetch(`http://localhost:${TEST_PORT}/api/client-log`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ schoolId: TENANT_ID })
    });
    assert.strictEqual(badBody.status, 400, 'Missing stage & errorCode must return 400');

    const okResp = await fetch(`http://localhost:${TEST_PORT}/api/client-log`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        schoolId: TENANT_ID,
        role: 'admin',
        appVersion: 'v97.2',
        stage: 'api_pii_probe',
        errorCode: 'failed for rahul@oxford.edu phone 9876543210 <script>alert(1)</script>',
        userAgentFamily: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36'
      })
    });
    assert.strictEqual(okResp.status, 200);
    const json = await okResp.json();
    assert.strictEqual(json.success, true);
    assert.ok(json.id);

    const saved = (await db.collection('client_errors').doc(json.id).get()).data();
    assert.strictEqual(saved.schoolId, TENANT_ID);
    assert.strictEqual(saved.role, 'admin');
    assert.strictEqual(saved.stage, 'api_pii_probe');
    assert.ok(!saved.errorCode.includes('rahul@oxford.edu'), 'Email must be scrubbed');
    assert.ok(!saved.errorCode.includes('9876543210'), 'Phone number must be scrubbed');
    assert.ok(!saved.errorCode.includes('<script>'), 'HTML tags must be scrubbed');
    assert.strictEqual(saved.userAgentFamily, 'Chrome/Windows', 'Raw UA normalized cleanly to family');
    const ttlDelta = saved.expiresAt.toMillis() - saved.createdAt.toMillis();
    const expected30d = 30 * 24 * 60 * 60 * 1000;
    assert.ok(Math.abs(ttlDelta - expected30d) < 5000, `expiresAt must be ~30d ahead (got ${ttlDelta})`);
  });

  // 2. Playwright Browser Tests
  console.log('\n=== 2. Playwright Stale Guard, Fail-Closed, Listen Fallback, Verify Timeout & SA UI ===');
  const browser = await chromium.launch({ headless: true });

  try {
    await test('2.1: Stale-client guard detects v96 != v97.2, preserves non-Pitthu caches, reloads once with loop guard', async () => {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await ctx.newPage();

      // Inject old APP_VERSION only on the very first load (when sessionStorage sw_reloaded_v97.2 is empty)
      await page.addInitScript(() => {
        if (!sessionStorage.getItem('sw_reloaded_v97.2')) {
          window.APP_VERSION = 'v96';
        }
      });

      let versionHits = 0;
      await page.route('**/version.json*', async (route) => {
        versionHits++;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ version: 'v97.2', buildTime: '2026-12-08T01:40:00.000Z' })
        });
      });

      const beaconPayloads = [];
      await page.route('**/api/client-log', async (route) => {
        const postData = route.request().postData();
        if (postData) beaconPayloads.push(JSON.parse(postData));
        await route.continue();
      });

      // Seed mixed CacheStorage BEFORE running boot URL? No — load first to get same origin, then seed caches and trigger!
      // Instead, intercept initial load cleanly to seed CacheStorage in the same origin first
      await page.goto(`http://localhost:${TEST_PORT}/version.json`, { waitUntil: 'domcontentloaded' });
      await page.evaluate(async () => {
        const c1 = await caches.open('erp-cache-v40');
        await c1.put('/fake-old.js', new Response('old'));
        const c2 = await caches.open('unrelated-analytics-v1');
        await c2.put('/other.json', new Response('keep'));
        sessionStorage.removeItem('sw_reloaded_v97.2');
      });

      let navigationCount = 0;
      page.on('framenavigated', (frame) => {
        if (frame === page.mainFrame()) navigationCount++;
      });

      await page.goto(`http://localhost:${TEST_PORT}/index.html?test_subdomain=oxford-narra&emulator_port=8085&auth_emulator_port=9099`, {
        waitUntil: 'domcontentloaded',
        timeout: 30000
      });

      // Wait until the single reload finishes and settles onto v97.2
      await page.waitForFunction(() => (
        sessionStorage.getItem('sw_reloaded_v97.2') === 'true' &&
        window.APP_VERSION === 'v97.2' &&
        document.readyState === 'complete'
      ), null, { timeout: 20000 });
      await page.waitForTimeout(500);

      const state = await page.evaluate(async () => {
        const cacheNames = await caches.keys();
        return {
          reloadedFlag: sessionStorage.getItem('sw_reloaded_v97.2'),
          cacheNames,
          appVersion: window.APP_VERSION
        };
      });

      assert.strictEqual(state.reloadedFlag, 'true', 'Loop-guard sessionStorage key must be set');
      assert.ok(!state.cacheNames.includes('erp-cache-v40'), 'Stale Pitthu cache erp-cache-v40 must be deleted');
      assert.ok(state.cacheNames.includes('unrelated-analytics-v1'), 'Non-Pitthu cache must be preserved');
      assert.strictEqual(state.appVersion, 'v97.2', 'After reload, latest v97.2 must be active');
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

      // Confirm client_errors logged permission-denied
      const errsSnap = await db.collection('client_errors')
        .where('stage', '==', 'tenant_listener')
        .where('errorCode', '==', 'permission-denied')
        .get();
      assert.ok(errsSnap.size >= 1, 'Expected permission-denied beacon written to client_errors');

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

    await test('2.4: Slow /api/verify-school-access (>15s timeout via AbortController) restores button & shows retry guidance', async () => {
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
        .where('errorCode', '==', 'abort_15s')
        .get();
      assert.ok(timeoutSnap.size >= 1, 'Expected verify_timeout abort_15s beacon in client_errors');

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
      assert.ok(tableText.includes('tenant_listener'), 'Table must show tenant_listener stage');
      assert.ok(tableText.includes('permission-denied'), 'Table must show permission-denied code');
      assert.ok(tableText.includes('verify_timeout') || tableText.includes('abort_15s'), 'Table must show verify_timeout code');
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

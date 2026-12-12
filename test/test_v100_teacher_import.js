'use strict';

if (!process.env.FIRESTORE_EMULATOR_HOST) {
  console.error('\n❌ FATAL: Refusing to run test/test_v100_teacher_import.js without FIRESTORE_EMULATOR_HOST!');
  process.exit(1);
}
if (!process.env.FIREBASE_AUTH_EMULATOR_HOST) {
  process.env.FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:9099';
}

const { chromium } = require('playwright');
const express = require('express');
const http = require('http');
const path = require('path');
const fs = require('fs');
const assert = require('assert');
const bcrypt = require('bcryptjs');
const admin = require('firebase-admin');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const TEST_PORT = 3538;
const PROJECT_ID = 'ctrl-shift-solutions';
const TENANT_ID = 'v100_teacher_import_iso';
const SUBDOMAIN = 'v100iso';
const LEGACY_TENANT_ID = 'v100_teacher_import_legacy';
const LEGACY_SUBDOMAIN = 'v100legacy';
const ARTIFACT_DIR = 'C:/Users/bhanu/.gemini/antigravity/brain/06985d1a-3444-4a82-be77-f91f40399cc3';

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
  app.use(express.json({ limit: '2mb' }));
  app.use(express.static(ROOT));
  app.all('/api/verify-school-access', require('../api/verify-school-access.js'));
  app.all('/api/manage-credentials', require('../api/manage-credentials.js'));
  app.all('/api/client-log', require('../api/verify-school-access.js'));
  return new Promise(resolve => {
    const server = http.createServer(app);
    server.listen(TEST_PORT, () => resolve(server));
  });
}

async function seedTenants() {
  const adminHash = bcrypt.hashSync('ImportAdmin#100', 10);
  const existingTeacherHash = bcrypt.hashSync('ExistingTch#100', 10);

  // 1. StorageVersion 2 + credentialsIsolated = true tenant
  await db.collection('schools').doc(TENANT_ID).set({
    school_id: TENANT_ID,
    school_name: 'V100 Teacher Import Test School',
    subdomain: SUBDOMAIN,
    status: 'Active',
    plan: 'Growth',
    storageVersion: 2,
    allowed_features: ['dashboard', 'admin', 'students', 'teachers', 'attendance', 'fees', 'exams', 'notices', 'users']
  });

  const existingTeacher = {
    id: 'tch_existing_1',
    firstName: 'Meera',
    lastName: 'Nair',
    email: 'meera.existing@v100test.in',
    phone: '9800000001',
    subject: 'English, Mathematics',
    qualification: 'M.A, B.Ed',
    joiningDate: '2025-04-01',
    status: 'Active',
    assignedClasses: [{ class: 'Class 1', section: 'A' }],
    classTeacherOf: [{ class: 'Class 1', section: 'A' }],
    subjectTeacherOf: [{ class: 'Class 1', section: 'A', subject: 'English' }]
  };

  await db.collection('tenant_data').doc(TENANT_ID).set({
    settings: {
      schoolName: 'V100 Teacher Import Test School',
      adminUsername: 'v100_admin',
      credentialsIsolated: true,
      restructured: true,
      studentsMigrated: true,
      storageVersion: 2,
      classes: ['Nursery', 'Class 1', 'Class 2', 'Class 5', 'Class 6'],
      sections: { 'Nursery': ['A'], 'Class 1': ['A'], 'Class 2': ['A', 'B'], 'Class 5': ['A'], 'Class 6': ['A'] },
      subjects: ['Hindi', 'English', 'Mathematics', 'Science', 'Social Science', 'Computer Science', 'Art']
    },
    teachers: [existingTeacher],
    students: [{ id: 'stu_keep_1', firstName: 'Rohan', class: 'Class 1', section: 'A', status: 'Active' }],
    fees: [],
    attendance: []
  });

  await db.collection('tenant_data').doc(TENANT_ID).collection('private').doc('credentials').set({
    adminUsername: 'v100_admin',
    adminPassword: adminHash,
    teachers: {
      tch_existing_1: {
        username: 'meera.existing@v100test.in',
        email: 'meera.existing@v100test.in',
        passwordHash: existingTeacherHash
      }
    }
  });

  // 2. Legacy (storageVersion: 1, credentialsIsolated: false) tenant
  await db.collection('schools').doc(LEGACY_TENANT_ID).set({
    school_id: LEGACY_TENANT_ID,
    school_name: 'V100 Legacy School',
    subdomain: LEGACY_SUBDOMAIN,
    status: 'Active',
    plan: 'Starter',
    storageVersion: 1,
    allowed_features: ['dashboard', 'admin', 'students', 'teachers', 'attendance', 'fees']
  });

  await db.collection('tenant_data').doc(LEGACY_TENANT_ID).set({
    settings: {
      schoolName: 'V100 Legacy School',
      adminUsername: 'leg_admin',
      adminPassword: adminHash,
      credentialsIsolated: false,
      restructured: false,
      storageVersion: 1,
      classes: ['Class 1', 'Class 2'],
      sections: ['A'],
      subjects: ['English', 'Mathematics']
    },
    teachers: [],
    students: [],
    fees: [],
    attendance: [],
    notifications: []
  });
}

async function loginUI(page, username, password, role = 'admin') {
  await page.waitForFunction(() => !document.getElementById('login-submit-btn')?.disabled, null, { timeout: 15000 });
  if (role === 'teacher') {
    await page.click('.login-tab[data-role="teacher"]');
    await page.fill('#teacher-email', username);
    await page.fill('#teacher-password', password);
  } else {
    await page.click('.login-tab[data-role="admin"]');
    await page.fill('#admin-username', username);
    await page.fill('#admin-password', password);
  }
  await page.click('#login-submit-btn');
  await page.waitForFunction(() => {
    const app = document.getElementById('app-layout');
    return app && !app.classList.contains('hidden') && !!(window.SchoolApp && window.SchoolApp.tenantInitialized && window.SchoolApp.currentUser);
  }, null, { timeout: 25000 });
  await page.waitForTimeout(400);
}

(async () => {
  console.log('\n================================================================');
  console.log('   v100 BULK TEACHER EXCEL IMPORT TEST SUITE');
  console.log('================================================================');
  await seedTenants();
  const server = await startServer();
  const browser = await chromium.launch({ headless: true });
  const isoUrl = `http://localhost:${TEST_PORT}/index.html?test_subdomain=${SUBDOMAIN}&emulator_port=8085&auth_emulator_port=9099`;
  const legUrl = `http://localhost:${TEST_PORT}/index.html?test_subdomain=${LEGACY_SUBDOMAIN}&emulator_port=8085&auth_emulator_port=9099`;

  const capturedLogins = [];

  try {
    await test('1. Template download includes school-specific classes, sections & subjects in Instructions sheet', async () => {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, acceptDownloads: true, serviceWorkers: 'block' });
      const page = await ctx.newPage();
      await page.goto(isoUrl, { waitUntil: 'load' });
      await loginUI(page, 'v100_admin', 'ImportAdmin#100');

      await page.click('.nav-item[data-page="teachers"]');
      await page.waitForSelector('#teacher-import-btn', { timeout: 10000 });
      await page.click('#teacher-import-btn');
      await page.waitForSelector('#teacher-import-download-tpl-btn', { timeout: 10000 });

      const [download] = await Promise.all([
        page.waitForEvent('download'),
        page.click('#teacher-import-download-tpl-btn')
      ]);
      const dlPath = await download.path();
      const buf = fs.readFileSync(dlPath);
      const parsed = await page.evaluate((b64) => {
        const bin = atob(b64);
        const arr = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
        const wb = window.XLSX.read(arr, { type: 'array' });
        return {
          sheets: wb.SheetNames,
          teachersAoa: window.XLSX.utils.sheet_to_json(wb.Sheets['Teachers'], { header: 1 }),
          instrAoa: window.XLSX.utils.sheet_to_json(wb.Sheets['Instructions'], { header: 1 })
        };
      }, buf.toString('base64'));

      assert.deepStrictEqual(parsed.sheets, ['Teachers', 'Instructions']);
      assert.strictEqual(parsed.teachersAoa.length, 2, 'Header + 1 example row');
      const instrFlat = JSON.stringify(parsed.instrAoa);
      assert.ok(instrFlat.includes('Class 5'), 'Instructions must include school class Class 5');
      assert.ok(instrFlat.includes('Computer Science'), 'Instructions must include school subject Computer Science');
      assert.ok(instrFlat.includes('A, B'), 'Instructions must include sections A, B');

      await ctx.close();
    });

    await test('2. 12-row fixture (9 ready, 1 warning, 2 errors -> 10 created), shape parity, bcrypt hashes & no plaintext, untouched existing records, audit log & login sheet', async () => {
      const beforeRoot = (await db.collection('tenant_data').doc(TENANT_ID).get()).data();
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, acceptDownloads: true, serviceWorkers: 'block' });
      const page = await ctx.newPage();
      await page.goto(isoUrl, { waitUntil: 'load' });
      await loginUI(page, 'v100_admin', 'ImportAdmin#100');

      await page.click('.nav-item[data-page="teachers"]');
      await page.waitForSelector('#teacher-import-btn', { timeout: 10000 });
      await page.click('#teacher-import-btn');
      await page.waitForSelector('#teacher-import-file-input', { timeout: 10000 });

      // Build 12-row Excel file in browser SheetJS:
      // 9 clean valid rows (rows 1-9)
      // Row 10: duplicate email of existing teacher meera.existing@v100test.in -> Error
      // Row 11: bad phone '12345' -> Error
      // Row 12: valid fields, unknown class 'Class 99: English' -> Warning (mapping skipped, teacher still imported!)
      const fixtureB64 = await page.evaluate(() => {
        const headers = ['First Name*', 'Last Name', 'Email*', 'Phone*', 'Subjects', 'Qualification*', 'Class-Subject Mapping', 'Class Teacher Of', 'Joining Date', 'Status'];
        const rows = [headers];
        for (let i = 1; i <= 9; i++) {
          rows.push([
            `Teacher${i}`,
            `Last${i}`,
            `t${i}.v100@example.com`,
            `981000000${i}`,
            i === 1 ? 'Maths, English' : 'English',
            'M.Sc, B.Ed',
            i === 1 ? 'Class 5: English, Maths | Class 6: English' : 'Class 2: English',
            i === 2 ? 'Class 2-A' : '',
            '10-04-2026',
            'Active'
          ]);
        }
        // Row 10: Duplicate email against existing teacher
        rows.push(['Dup', 'Email', 'meera.existing@v100test.in', '9820000010', 'English', 'B.Ed', 'Class 1: English', '', '10-04-2026', 'Active']);
        // Row 11: Invalid 5-digit phone
        rows.push(['Bad', 'Phone', 'badphone.v100@example.com', '12345', 'English', 'B.Ed', 'Class 1: English', '', '10-04-2026', 'Active']);
        // Row 12: Unknown class in mapping -> Warning, still imported
        rows.push(['Warn', 'Class', 'warnclass.v100@example.com', '9820000012', 'English', 'B.Ed', 'Class 99: English', '', '10-04-2026', 'Active']);

        const ws = window.XLSX.utils.aoa_to_sheet(rows);
        const wb = window.XLSX.utils.book_new();
        window.XLSX.utils.book_append_sheet(wb, ws, 'Teachers');
        return window.XLSX.write(wb, { type: 'base64', bookType: 'xlsx' });
      });

      const tmpXlsx = path.join(ROOT, 'test', '_tmp_v100_12rows.xlsx');
      fs.writeFileSync(tmpXlsx, Buffer.from(fixtureB64, 'base64'));
      try {
        await page.setInputFiles('#teacher-import-file-input', tmpXlsx);
        await page.waitForSelector('#teacher-import-summary-line', { timeout: 10000 });
      } finally {
        fs.unlinkSync(tmpXlsx);
      }

      const summaryTxt = await page.locator('#teacher-import-summary-line').innerText();
      assert.ok(summaryTxt.includes('9 ready, 1 with warnings, 2 will be skipped'), 'Summary mismatch: ' + summaryTxt);
      const importBtnTxt = await page.locator('#teacher-import-confirm-btn').innerText();
      assert.ok(importBtnTxt.includes('Import 10 teachers'), 'Button count mismatch: ' + importBtnTxt);

      // Verify Error Report download works
      const [errDl] = await Promise.all([
        page.waitForEvent('download'),
        page.click('#teacher-import-error-report-btn')
      ]);
      assert.ok(errDl.suggestedFilename().includes('teacher_import_errors_'));

      // Screenshot preview modal
      await page.screenshot({ path: path.join(ARTIFACT_DIR, 'v100_test_preview_12rows.png'), fullPage: false }).catch(() => {});

      // Confirm import
      await page.click('#teacher-import-confirm-btn');
      await page.waitForSelector('#teacher-import-result-panel', { timeout: 30000 });

      const resultTxt = await page.locator('#teacher-import-result-panel').innerText();
      assert.ok(resultTxt.includes('Share each password privately'), 'Missing security notice');

      // Verify Login Sheet download & extract passwords for Test 3
      const [loginDl] = await Promise.all([
        page.waitForEvent('download'),
        page.click('#teacher-download-logins-btn')
      ]);
      const loginBuf = fs.readFileSync(await loginDl.path());
      const loginSheetRows = await page.evaluate((b64) => {
        const bin = atob(b64);
        const arr = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
        const wb = window.XLSX.read(arr, { type: 'array' });
        return window.XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]]);
      }, loginBuf.toString('base64'));

      assert.strictEqual(loginSheetRows.length, 10, 'Login sheet must have 10 generated accounts');
      loginSheetRows.forEach(r => {
        assert.ok(r['Temporary Password'] && String(r['Temporary Password']).length >= 10, 'Strong temporary password expected');
        capturedLogins.push({ username: r['Username'], password: r['Temporary Password'], name: r['Name'] });
      });

      // Verify Firestore root + private/credentials + notifications + untouched fields
      const afterRoot = (await db.collection('tenant_data').doc(TENANT_ID).get()).data();
      assert.strictEqual(afterRoot.teachers.length, 11, '1 existing + 10 imported teachers = 11 total');
      assert.deepStrictEqual(afterRoot.teachers[0], beforeRoot.teachers[0], 'Existing teacher must be completely untouched');
      assert.deepStrictEqual(afterRoot.students, beforeRoot.students, 'Students must be untouched');
      assert.deepStrictEqual(afterRoot.settings, beforeRoot.settings, 'Settings must be untouched');

      // Check field parity & shorthand Maths -> Mathematics on Teacher1
      const t1 = afterRoot.teachers.find(t => t.email === 't1.v100@example.com');
      assert.ok(t1, 'Teacher1 created');
      assert.strictEqual(t1.password, undefined, 'Isolated school must NOT store password on root teacher');
      assert.strictEqual(t1.joiningDate, '2026-04-10', 'DD-MM-YYYY normalized to YYYY-MM-DD');
      assert.ok(t1.subject.includes('Mathematics'), 'Maths shorthand normalized to Mathematics: ' + t1.subject);
      assert.strictEqual(t1.subjectTeacherOf.some(st => st.class === 'Class 5' && st.subject === 'Mathematics'), true);

      // Verify warnclass teacher skipped unknown Class 99 mapping
      const warnT = afterRoot.teachers.find(t => t.email === 'warnclass.v100@example.com');
      assert.ok(warnT, 'Warning-row teacher created');
      assert.strictEqual(warnT.assignedClasses.length, 0, 'Unknown Class 99 mapping must be skipped');

      // Verify NO plaintext password anywhere in Firestore root or private/credentials
      const credData = (await db.collection('tenant_data').doc(TENANT_ID).collection('private').doc('credentials').get()).data();
      const fullDump = JSON.stringify({ root: afterRoot, creds: credData });
      for (const c of capturedLogins) {
        assert.strictEqual(fullDump.includes(c.password), false, 'Plaintext password MUST NOT exist anywhere in Firestore');
      }
      assert.ok(credData.teachers[t1.id] && credData.teachers[t1.id].passwordHash.startsWith('$2'), 'Bcrypt hash required in private/credentials');

      // Verify 1 audit notification saved (storageVersion 2 -> subcollection)
      const notifsSnap = await db.collection('tenant_data').doc(TENANT_ID).collection('notifications').get();
      const auditDoc = notifsSnap.docs.find(d => (d.data().message || '').includes('Bulk import: 10 teachers by'));
      assert.ok(auditDoc, 'Audit notification must exist in notifications subcollection');

      await ctx.close();
    });

    await test('3. Every imported teacher can log in with the returned temporary password', async () => {
      assert.strictEqual(capturedLogins.length, 10);
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
      const page = await ctx.newPage();
      await page.goto(isoUrl, { waitUntil: 'load' });
      await page.waitForFunction(() => !document.getElementById('login-submit-btn')?.disabled, null, { timeout: 15000 });

      const results = await page.evaluate(async ({ creds, sid }) => {
        const authMod = await import('https://www.gstatic.com/firebasejs/10.8.1/firebase-auth.js');
        if (!window.auth.currentUser) {
          await authMod.signInAnonymously(window.auth);
        }
        const idToken = await window.auth.currentUser.getIdToken(true);
        const out = [];
        for (const c of creds) {
          const resp = await fetch('/api/verify-school-access', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ idToken, schoolId: sid, role: 'teacher', email: c.username, password: c.password })
          });
          const body = await resp.json().catch(() => ({}));
          out.push({ email: c.username, status: resp.status, success: !!body.success, err: body.error || null });
        }
        return out;
      }, { creds: capturedLogins, sid: TENANT_ID });

      for (const r of results) {
        assert.strictEqual(r.status, 200, 'Login failed for ' + r.email + ': ' + JSON.stringify(r));
        assert.strictEqual(r.success, true);
      }

      // Full dashboard UI login as the first imported teacher
      await loginUI(page, capturedLogins[0].username, capturedLogins[0].password, 'teacher');
      await ctx.close();
    });

    await test('4. Legacy (storageVersion 1, non-isolated) school bulk import succeeds with bcrypt hash & root notification', async () => {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
      const page = await ctx.newPage();
      await page.goto(legUrl, { waitUntil: 'load' });
      await loginUI(page, 'leg_admin', 'ImportAdmin#100');

      await page.click('.nav-item[data-page="teachers"]');
      await page.waitForSelector('#teacher-import-btn', { timeout: 10000 });
      await page.evaluate(() => {
        window.TeacherImportUtils.handleTeacherImportRows([{
          'First Name*': 'Legacy',
          'Last Name': 'Teacher',
          'Email*': 'legacy.t1@example.com',
          'Phone*': '9830000001',
          'Subjects': 'English',
          'Qualification*': 'B.A, B.Ed',
          'Class-Subject Mapping': 'Class 1: English',
          'Status': 'Active'
        }], 'legacy.xlsx');
      });
      await page.waitForSelector('#teacher-import-confirm-btn', { timeout: 5000 });
      await page.click('#teacher-import-confirm-btn');
      await page.waitForSelector('#teacher-import-result-panel', { timeout: 20000 });

      const legDoc = (await db.collection('tenant_data').doc(LEGACY_TENANT_ID).get()).data();
      assert.strictEqual(legDoc.teachers.length, 1);
      assert.ok(legDoc.teachers[0].password && legDoc.teachers[0].password.startsWith('$2'), 'Legacy root doc stores bcrypt hash');
      assert.ok((legDoc.notifications || []).some(n => (n.message || '').includes('Bulk import: 1 teachers by')), 'Legacy root notifications includes audit log');
      await ctx.close();
    });

    await test('5. Offline block -> zero writes; Teacher role & Impersonation -> hidden button and server 403 rejection', async () => {
      // 5a. Offline block
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
      const page = await ctx.newPage();
      await page.goto(isoUrl, { waitUntil: 'load' });
      await loginUI(page, 'v100_admin', 'ImportAdmin#100');
      await page.click('.nav-item[data-page="teachers"]');
      await page.waitForSelector('#teacher-import-btn', { timeout: 10000 });

      await page.evaluate(() => {
        window.TeacherImportUtils.handleTeacherImportRows([{
          'First Name*': 'Offline', 'Email*': 'off.t@example.com', 'Phone*': '9840000001', 'Qualification*': 'B.Ed'
        }], 'off.xlsx');
      });
      await page.waitForSelector('#teacher-import-confirm-btn', { timeout: 5000 });
      await ctx.setOffline(true);
      await page.evaluate(() => window.dispatchEvent(new Event('offline')));
      await page.click('#teacher-import-confirm-btn');
      await page.waitForFunction(() => document.body.innerText.includes('No internet — import needs a connection. Nothing was saved.'), null, { timeout: 5000 });
      await page.evaluate(() => window.SchoolApp.closeModal());
      await page.waitForSelector('#modal-overlay.active', { state: 'detached', timeout: 5000 }).catch(() => {});

      // 5b. Impersonation UI check + server 403 check
      await ctx.setOffline(false);
      await page.evaluate(() => window.dispatchEvent(new Event('online')));
      const adminToken = await page.evaluate(() => window.SchoolApp.getFreshAuthToken());
      const impResp = await fetch(`http://localhost:${TEST_PORT}/api/manage-credentials`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          idToken: adminToken, schoolId: TENANT_ID, action: 'bulk-add-teachers', isImpersonating: true,
          teachers: [{ firstName: 'Imp', email: 'imp@example.com', phone: '9840000002', qualification: 'B.Ed' }]
        })
      });
      assert.strictEqual(impResp.status, 403, 'Impersonation flag must return HTTP 403');

      await page.evaluate(() => { sessionStorage.setItem('isImpersonating', 'true'); window.SchoolApp.navigate('teachers'); });
      await page.waitForTimeout(300);
      assert.strictEqual(await page.locator('#teacher-import-btn').count(), 0, 'Impersonation must hide #teacher-import-btn');
      await ctx.close();

      // 5c. Teacher login -> no import button AND server rejects 403
      const tCtx = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
      const tPage = await tCtx.newPage();
      await tPage.goto(isoUrl, { waitUntil: 'load' });
      await loginUI(tPage, 'meera.existing@v100test.in', 'ExistingTch#100', 'teacher');
      assert.strictEqual(await tPage.locator('#teacher-import-btn').count(), 0, 'Teacher role must NOT see #teacher-import-btn');
      const teacherToken = await tPage.evaluate(() => window.SchoolApp.getFreshAuthToken());
      const tResp = await fetch(`http://localhost:${TEST_PORT}/api/manage-credentials`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          idToken: teacherToken, schoolId: TENANT_ID, action: 'bulk-add-teachers',
          teachers: [{ firstName: 'Hack', email: 'hack@example.com', phone: '9840000003', qualification: 'B.Ed' }]
        })
      });
      assert.strictEqual(tResp.status, 403, 'Teacher token must be rejected with HTTP 403');
      await tCtx.close();

      // Verify zero teachers written by offline/impersonation/teacher tests
      const afterDoc = (await db.collection('tenant_data').doc(TENANT_ID).get()).data();
      assert.strictEqual(afterDoc.teachers.length, 11);
    });

    await test('6. 201-row limit rejection and 200-row batch import completion', async () => {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
      const page = await ctx.newPage();
      await page.goto(isoUrl, { waitUntil: 'load' });
      await loginUI(page, 'v100_admin', 'ImportAdmin#100');
      await page.click('.nav-item[data-page="teachers"]');
      await page.waitForSelector('#teacher-import-btn', { timeout: 10000 });

      // 201 rows rejected cleanly
      await page.evaluate(() => {
        const rows201 = [];
        for (let i = 1; i <= 201; i++) {
          rows201.push({ 'First Name*': 'Bulk' + i, 'Email*': `b201_${i}@example.com`, 'Phone*': String(9700000000 + i), 'Qualification*': 'B.Ed' });
        }
        window.TeacherImportUtils.handleTeacherImportRows(rows201, '201rows.xlsx');
      });
      await page.waitForFunction(() => document.body.innerText.includes('Maximum 200 rows allowed per import'), null, { timeout: 5000 });

      // 200 rows complete cleanly across 20 batches of 10
      await page.evaluate(() => {
        const rows200 = [];
        for (let i = 1; i <= 200; i++) {
          rows200.push({
            'First Name*': 'Bulk' + i,
            'Last Name': 'Staff',
            'Email*': `bulk200_${i}@example.com`,
            'Phone*': String(9600000000 + i),
            'Subjects': 'English',
            'Qualification*': 'B.Ed',
            'Class-Subject Mapping': 'Class 1: English',
            'Joining Date': '01-04-2026',
            'Status': 'Active'
          });
        }
        window.TeacherImportUtils.handleTeacherImportRows(rows200, '200rows.xlsx');
      });
      await page.waitForSelector('#teacher-import-confirm-btn', { timeout: 10000 });
      assert.ok((await page.locator('#teacher-import-confirm-btn').innerText()).includes('Import 200 teachers'));
      await page.click('#teacher-import-confirm-btn');
      await page.waitForSelector('#teacher-import-result-panel', { timeout: 90000 });

      const finalDoc = (await db.collection('tenant_data').doc(TENANT_ID).get()).data();
      assert.strictEqual(finalDoc.teachers.length, 211, '11 prior + 200 bulk imported = 211');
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

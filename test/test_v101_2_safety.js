'use strict';

if (!process.env.FIRESTORE_EMULATOR_HOST) {
  console.error('\nFATAL: Refusing to run test/test_v101_2_safety.js without FIRESTORE_EMULATOR_HOST!');
  process.exit(1);
}
if (!process.env.FIREBASE_AUTH_EMULATOR_HOST) {
  process.env.FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:9099';
}

const { initializeTestEnvironment, assertFails, assertSucceeds } = require('@firebase/rules-unit-testing');
const admin = require('firebase-admin');
const bcrypt = require('bcryptjs');
const express = require('express');
const http = require('http');
const path = require('path');
const fs = require('fs');
const assert = require('assert');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const rulesContent = fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8');

if (!admin.apps.length) {
  admin.initializeApp({ projectId: 'ctrl-shift-solutions' });
}
const db = admin.firestore();
const authAdmin = admin.auth();

const TEST_PORT = 3532;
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
  app.post('/api/verify-school-access', require('../api/verify-school-access.js'));
  app.post('/api/manage-credentials', require('../api/manage-credentials.js'));
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(TEST_PORT, () => resolve(server));
  });
}

async function mintIdToken(uid, email) {
  try { await authAdmin.deleteUser(uid); } catch (_) {}
  await authAdmin.createUser({ uid, email });
  const customToken = await authAdmin.createCustomToken(uid);
  const res = await fetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: customToken, returnSecureToken: true })
  });
  const data = await res.json();
  return data.idToken;
}

(async () => {
  console.log('================================================================');
  console.log('   v101.2 SAFETY: RECYCLED TEACHER ACCESS & LOGO FALLBACK SUITE');
  console.log('================================================================');

  const testEnv = await initializeTestEnvironment({
    projectId: 'ctrl-shift-solutions',
    firestore: { rules: rulesContent, host: '127.0.0.1', port: 8085 }
  });
  await testEnv.clearFirestore();

  const SCHOOL_ID = 'v1012_safety_school';
  const LEGACY_ID = 'v1012_legacy_school';
  const SUBDOMAIN = 'v1012safety';
  const TEACHER_PASS = 'TeachPass@1012';
  const teacherHash = bcrypt.hashSync(TEACHER_PASS, 10);
  const adminHash = bcrypt.hashSync('AdminPass@1012', 10);

  const ADMIN_UID = 'v1012_admin_uid';
  const T1_UID = 'v1012_t1_uid';
  const T2_UID = 'v1012_t2_uid';
  const INACTIVE_UID = 'v1012_inactive_uid';

  const adminToken = await mintIdToken(ADMIN_UID, 'admin@v1012.test');
  const t1Token = await mintIdToken(T1_UID, 't1@v1012.test');
  const t2Token = await mintIdToken(T2_UID, 't2@v1012.test');
  const inactiveToken = await mintIdToken(INACTIVE_UID, 'inactive@v1012.test');

  const storageSvgUrl = 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" fill="#1e3a8a"/><text x="12" y="48" fill="#fff" font-size="20">LOGO</text></svg>');
  const legacyLogoUrl = 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" fill="#dc2626"/><text x="12" y="48" fill="#fff" font-size="16">OLD</text></svg>');

  await db.doc(`schools/${SCHOOL_ID}`).set({
    school_id: SCHOOL_ID,
    school_name: 'V101.2 Safety Academy',
    subdomain: SUBDOMAIN,
    status: 'Active',
    plan: 'Premium'
  });
  await db.doc(`tenant_data/${SCHOOL_ID}`).set({
    settings: {
      schoolName: 'V101.2 Safety Academy',
      credentialsIsolated: true,
      storageVersion: 2,
      restructured: true,
      studentsMigrated: true,
      logoStorageUrl: storageSvgUrl,
      // Deliberately NO logoUrl / schoolLogo on root or schoolInfo!
      schoolInfo: { name: 'V101.2 Safety Academy', address: 'Bokaro', phone: '9876543210' },
      classes: [{ name: '1', sections: ['A'] }],
      feeHeads: [{ id: 'fh_tuition', name: 'Tuition Fee', amount: 1000 }],
      feeStructure: { '1': { tuition: 1000 } }
    },
    teachers: [
      { id: 'tch_1', firstName: 'Recycled', lastName: 'One', email: 't1@v1012.test', status: 'Active', assignedClasses: [{ class: '1', section: 'A' }] },
      { id: 'tch_2', firstName: 'Active', lastName: 'Two', email: 't2@v1012.test', status: 'Active', assignedClasses: [{ class: '1', section: 'A' }] },
      { id: 'tch_inact', firstName: 'Paused', lastName: 'Three', email: 'inactive@v1012.test', status: 'Inactive', assignedClasses: [{ class: '1', section: 'A' }] }
    ],
    trash: [],
    examTerms: { term_1: { id: 'term_1', name: 'Term 1', status: 'published', session: '2026-27' } },
    examSubjects: { term_1: { '1': { subjects: [{ id: 'sub_eng', name: 'English', fullMarks: 100, passMarks: 33 }] } } },
    examMarks: { term_1: { '1': { 'A': { stu_1: { marks: { sub_eng: { obtained: 85, fullMarks: 100 } }, total: 85, maxTotal: 100, percentage: 85, grade: 'A1', result: 'Pass' } } } } },
    reportCardConfig: { school: { logo: true, signature: false }, academic: { grade: true } }
  });
  await db.doc(`tenant_data/${SCHOOL_ID}/private/credentials`).set({
    adminUsername: 'admin1012',
    adminPassword: adminHash,
    teachers: {
      tch_1: { username: 't1@v1012.test', email: 't1@v1012.test', passwordHash: teacherHash },
      tch_2: { username: 't2@v1012.test', email: 't2@v1012.test', passwordHash: teacherHash },
      tch_inact: { username: 'inactive@v1012.test', email: 'inactive@v1012.test', passwordHash: teacherHash }
    },
    deletedTeachers: {}
  });
  await db.doc(`tenant_data/${SCHOOL_ID}/students/stu_1`).set({
    id: 'stu_1',
    schoolId: SCHOOL_ID,
    firstName: 'Aarav',
    lastName: 'Verma',
    class: '1',
    section: 'A',
    rollNumber: '1',
    admissionNo: 'ADM101',
    status: 'Active'
  });

  // Legacy school with trashed teacher (no credentialsIsolated)
  await db.doc(`tenant_data/${LEGACY_ID}`).set({
    settings: { schoolName: 'Legacy School', credentialsIsolated: false },
    teachers: [
      { id: 'leg_act', firstName: 'Legacy', lastName: 'Active', email: 'legact@v1012.test', password: teacherHash, status: 'Active' }
    ],
    trash: [
      { id: 'leg_del', type: 'teacher', name: 'Legacy Deleted', deletedAt: new Date().toISOString(), data: { id: 'leg_del', email: 'legdel@v1012.test', password: teacherHash, status: 'Active' } }
    ]
  });

  // Seed admin school_access for manage-credentials calls
  await db.doc(`school_access/${ADMIN_UID}`).set({ schoolId: SCHOOL_ID, role: 'admin' });

  const server = await startServer();

  try {
    console.log('\n=== PART 1: Recycled & Inactive Teacher Auth + Open-Session Revocation ===');

    await test('1.1: Active teacher logs in and open session can read/write before recycle bin move', async () => {
      const r = await fetch(`http://localhost:${TEST_PORT}/api/verify-school-access`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: t1Token, schoolId: SCHOOL_ID, role: 'teacher', email: 't1@v1012.test', password: TEACHER_PASS })
      });
      assert.strictEqual(r.status, 200);
      const saDoc = await db.doc(`school_access/${T1_UID}`).get();
      assert.strictEqual(saDoc.exists, true);
      assert.strictEqual(saDoc.data().teacherId, 'tch_1');

      const t1Ctx = testEnv.authenticatedContext(T1_UID);
      await assertSucceeds(t1Ctx.firestore().doc(`tenant_data/${SCHOOL_ID}`).get());
      await assertSucceeds(t1Ctx.firestore().doc(`tenant_data/${SCHOOL_ID}/attendance_months/2026-12`).set({ ok: true }));
    });

    await test('1.2: Inactive teacher rejected (right & wrong password) with exact message and no password hint', async () => {
      for (const pwd of [TEACHER_PASS, 'WrongPwd999']) {
        const r = await fetch(`http://localhost:${TEST_PORT}/api/verify-school-access`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ idToken: inactiveToken, schoolId: SCHOOL_ID, role: 'teacher', email: 'inactive@v1012.test', password: pwd })
        });
        assert.strictEqual(r.status, 403);
        const body = await r.json();
        assert.strictEqual(body.error, 'This account is inactive. Contact the school admin.');
      }
      assert.strictEqual((await db.doc(`school_access/${INACTIVE_UID}`).get()).exists, false);
    });

    await test('1.3: Moving teacher to Recycle Bin removes private/credentials.teachers[tid], revokes school_access, blocks open session & login', async () => {
      // Also sign in t2 (active) to ensure t2 stays unaffected
      const r2 = await fetch(`http://localhost:${TEST_PORT}/api/verify-school-access`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: t2Token, schoolId: SCHOOL_ID, role: 'teacher', email: 't2@v1012.test', password: TEACHER_PASS })
      });
      assert.strictEqual(r2.status, 200);

      // Delete t1 via /api/manage-credentials
      const delRes = await fetch(`http://localhost:${TEST_PORT}/api/manage-credentials`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: adminToken, schoolId: SCHOOL_ID, action: 'delete-teacher', teacherId: 'tch_1' })
      });
      assert.strictEqual(delRes.status, 200);
      const delBody = await delRes.json();
      assert.strictEqual(delBody.revokedCount, 1);

      // Check Firestore: active key gone, hash preserved in deletedTeachers, school_access deleted
      const credSnap = await db.doc(`tenant_data/${SCHOOL_ID}/private/credentials`).get();
      assert.strictEqual(Boolean(credSnap.data().teachers.tch_1), false, 'teachers.tch_1 must be deleted (no merge bug)');
      assert.strictEqual(credSnap.data().deletedTeachers.tch_1.passwordHash, teacherHash, 'passwordHash must be preserved in deletedTeachers');
      assert.strictEqual((await db.doc(`school_access/${T1_UID}`).get()).exists, false, 'school_access for deleted teacher must be revoked');

      // Open session of t1 immediately denied by rules!
      const t1Ctx = testEnv.authenticatedContext(T1_UID);
      await assertFails(t1Ctx.firestore().doc(`tenant_data/${SCHOOL_ID}`).get());
      await assertFails(t1Ctx.firestore().doc(`tenant_data/${SCHOOL_ID}/attendance_months/2026-12`).set({ hacked: true }));

      // Recycled teacher login rejected (right & wrong password) with exact message
      for (const pwd of [TEACHER_PASS, 'WrongPwd999']) {
        const vr = await fetch(`http://localhost:${TEST_PORT}/api/verify-school-access`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ idToken: t1Token, schoolId: SCHOOL_ID, role: 'teacher', email: 't1@v1012.test', password: pwd })
        });
        assert.strictEqual(vr.status, 403);
        assert.strictEqual((await vr.json()).error, 'This account is inactive. Contact the school admin.');
      }

      // Legacy non-isolated trashed teacher also rejected with exact message
      const legRes = await fetch(`http://localhost:${TEST_PORT}/api/verify-school-access`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: t1Token, schoolId: LEGACY_ID, role: 'teacher', email: 'legdel@v1012.test', password: TEACHER_PASS })
      });
      assert.strictEqual(legRes.status, 403);
      assert.strictEqual((await legRes.json()).error, 'This account is inactive. Contact the school admin.');

      // Active teacher t2 remains completely unaffected
      const t2Ctx = testEnv.authenticatedContext(T2_UID);
      await assertSucceeds(t2Ctx.firestore().doc(`tenant_data/${SCHOOL_ID}`).get());
    });

    await test('1.4: Restoring teacher from Recycle Bin works with SAME password; revoke-teacher-access revokes Inactive teacher open session', async () => {
      const restRes = await fetch(`http://localhost:${TEST_PORT}/api/manage-credentials`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: adminToken, schoolId: SCHOOL_ID, action: 'restore-teacher', teacherId: 'tch_1' })
      });
      assert.strictEqual(restRes.status, 200);

      const credSnap = await db.doc(`tenant_data/${SCHOOL_ID}/private/credentials`).get();
      assert.strictEqual(Boolean(credSnap.data().deletedTeachers.tch_1), false, 'deletedTeachers.tch_1 cleared on restore');
      assert.strictEqual(credSnap.data().teachers.tch_1.passwordHash, teacherHash, 'original hash restored');

      // Log in with SAME original password
      const rLogin = await fetch(`http://localhost:${TEST_PORT}/api/verify-school-access`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: t1Token, schoolId: SCHOOL_ID, role: 'teacher', email: 't1@v1012.test', password: TEACHER_PASS })
      });
      assert.strictEqual(rLogin.status, 200);

      // Now revoke active t2 via revoke-teacher-access (Inactive status flow)
      const revRes = await fetch(`http://localhost:${TEST_PORT}/api/manage-credentials`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: adminToken, schoolId: SCHOOL_ID, action: 'revoke-teacher-access', teacherId: 'tch_2' })
      });
      assert.strictEqual(revRes.status, 200);
      assert.strictEqual((await revRes.json()).revokedCount, 1);
      const t2Ctx = testEnv.authenticatedContext(T2_UID);
      await assertFails(t2Ctx.firestore().doc(`tenant_data/${SCHOOL_ID}`).get());
    });

    await test('1.5: Field-level delete/restore preserves admin hash, 9 other teachers, unknown keys, and handles special-char IDs (deep-diff)', async () => {
      const DIFF_ID = 'v1012_diff_school';
      const DIFF_ADMIN_UID = 'v1012_diff_admin_uid';
      const diffAdminToken = await mintIdToken(DIFF_ADMIN_UID, 'diffadmin@v1012.test');
      await db.doc(`school_access/${DIFF_ADMIN_UID}`).set({ schoolId: DIFF_ID, role: 'admin' });

      const specialId = 'tch.dot+10_sp';
      const tenTeachers = [];
      const credTeachers = {};
      for (let i = 1; i <= 10; i++) {
        const tid = (i === 10) ? specialId : `tch_num_${i}`;
        const email = `t${i}@diff1012.test`;
        tenTeachers.push({ id: tid, firstName: 'T' + i, lastName: 'User', email, status: 'Active' });
        credTeachers[tid] = { username: email, email, passwordHash: bcrypt.hashSync(`Pass${i}@1012`, 8) };
      }

      const initialCredDoc = {
        adminUsername: 'diffadmin',
        adminPassword: adminHash,
        teachers: credTeachers,
        deletedTeachers: { legacy_deleted_kept: { username: 'old@diff.test', email: 'old@diff.test', passwordHash: 'oldhash' } },
        customAuditNote: 'preserve-me-v1013',
        nestedUnknown: { rotatedAt: '2026-12-01', nestedArray: [1, 2, 3] }
      };

      await db.doc(`tenant_data/${DIFF_ID}`).set({
        settings: { schoolName: 'Diff School', credentialsIsolated: true },
        teachers: tenTeachers,
        trash: []
      });
      await db.doc(`tenant_data/${DIFF_ID}/private/credentials`).set(JSON.parse(JSON.stringify(initialCredDoc)));

      const beforeSnap = (await db.doc(`tenant_data/${DIFF_ID}/private/credentials`).get()).data();

      // Delete special-char teacher #10
      const dRes = await fetch(`http://localhost:${TEST_PORT}/api/manage-credentials`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: diffAdminToken, schoolId: DIFF_ID, action: 'delete-teacher', teacherId: specialId })
      });
      assert.strictEqual(dRes.status, 200);

      const afterDeleteSnap = (await db.doc(`tenant_data/${DIFF_ID}/private/credentials`).get()).data();
      // Deep-diff: ONLY teachers[specialId] removed and deletedTeachers[specialId] added
      assert.strictEqual(afterDeleteSnap.adminUsername, beforeSnap.adminUsername);
      assert.strictEqual(afterDeleteSnap.adminPassword, beforeSnap.adminPassword);
      assert.strictEqual(afterDeleteSnap.customAuditNote, beforeSnap.customAuditNote);
      assert.deepStrictEqual(afterDeleteSnap.nestedUnknown, beforeSnap.nestedUnknown);
      assert.strictEqual(Object.prototype.hasOwnProperty.call(afterDeleteSnap.teachers, specialId), false);
      assert.deepStrictEqual(afterDeleteSnap.deletedTeachers[specialId], beforeSnap.teachers[specialId]);
      assert.deepStrictEqual(afterDeleteSnap.deletedTeachers.legacy_deleted_kept, beforeSnap.deletedTeachers.legacy_deleted_kept);
      for (let i = 1; i <= 9; i++) {
        assert.deepStrictEqual(afterDeleteSnap.teachers[`tch_num_${i}`], beforeSnap.teachers[`tch_num_${i}`]);
      }

      // Restore special-char teacher #10
      const rRes = await fetch(`http://localhost:${TEST_PORT}/api/manage-credentials`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: diffAdminToken, schoolId: DIFF_ID, action: 'restore-teacher', teacherId: specialId })
      });
      assert.strictEqual(rRes.status, 200);

      const afterRestoreSnap = (await db.doc(`tenant_data/${DIFF_ID}/private/credentials`).get()).data();
      assert.deepStrictEqual(afterRestoreSnap, beforeSnap, 'Deep-diff after delete+restore must restore exact original private/credentials state');
    });

    console.log('\n=== PART 2: Printables Logo Fallback Without Legacy logoUrl / schoolLogo ===');

    await test('2.1: Report Card (V1 & V2), Fee Receipt, Statement, ID Card & Certificates render logoStorageUrl when legacy logoUrl is removed', async () => {
      const browser = await chromium.launch({ headless: true });
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
      const page = await ctx.newPage();

      try {
        await page.goto(`http://localhost:${TEST_PORT}/index.html?test_subdomain=${SUBDOMAIN}&emulator_port=8085&auth_emulator_port=9099`, { waitUntil: 'load', timeout: 30000 });
        await page.waitForFunction(() => !document.getElementById('login-submit-btn')?.disabled && window.SchoolApp && window.SchoolApp.modules && window.SchoolApp.modules.exams && window.SchoolApp.modules.fees && window.PitthuFeeLedger, null, { timeout: 20000 });

        await page.click('.login-tab[data-role="admin"]');
        await page.fill('#admin-username', 'admin1012');
        await page.fill('#admin-password', 'AdminPass@1012');
        await page.click('#login-submit-btn');

        await page.waitForFunction(() => window.SchoolApp && window.SchoolApp.tenantInitialized === true && (window.SchoolApp.store.students || []).length > 0, null, { timeout: 25000 });

        const checkResult = await page.evaluate(({ expectedStorageUrl, oldLegacyUrl }) => {
          const settings = Object.assign({}, window.SchoolApp.store.settings);
          delete settings.logoUrl;
          delete settings.schoolLogo;
          if (settings.schoolInfo) {
            delete settings.schoolInfo.logoUrl;
            delete settings.schoolInfo.schoolLogo;
          }
          window.SchoolApp.store.settings = settings;

          const student = window.SchoolApp.store.students[0];
          const term = window.SchoolApp.store.examTerms.term_1;
          const subjects = window.SchoolApp.store.examSubjects.term_1['1'].subjects;
          const marksEntry = window.SchoolApp.store.examMarks.term_1['1']['A'].stu_1;
          const cfg = window.SchoolApp.store.reportCardConfig;

          const v2Html = window.ExamCalculationEngine.generateSingleStudentCardHTMLV2(student, false, marksEntry, null, term, subjects, cfg, settings, window.SchoolApp.store);
          const v1Html = window.generateSingleStudentCardHTML(student, false, marksEntry, null, term, subjects);
          const receiptHtml = window.PitthuFeeLedger.generateFeeReceiptHTML({
            id: 'txn_test_1',
            receiptNo: 'RCP-001',
            amount: 1000,
            mode: 'Cash',
            date: '2026-12-13',
            studentId: student.id
          }, student, 0, false, settings, window.SchoolApp.store.currentSchoolId);
          const stmtHtml = (window.generateStudentFeeStatementHTML || window.SchoolApp.generateStudentFeeStatementHTML)(student.id);

          // Also check priority when BOTH legacy logoUrl and logoStorageUrl exist
          const bothSettings = Object.assign({}, settings, { logoUrl: oldLegacyUrl, logoStorageUrl: expectedStorageUrl });
          const resolvedBoth = window.SchoolApp.getLogoUrl(bothSettings);

          return {
            resolvedNoLegacy: window.SchoolApp.getLogoUrl(settings),
            resolvedBoth,
            v2HasLogo: v2Html.includes(expectedStorageUrl),
            v1HasLogo: v1Html.includes(expectedStorageUrl),
            receiptHasLogo: receiptHtml.includes(expectedStorageUrl),
            stmtHasLogo: stmtHtml.includes(expectedStorageUrl)
          };
        }, { expectedStorageUrl: storageSvgUrl, oldLegacyUrl: legacyLogoUrl });

        assert.strictEqual(checkResult.resolvedNoLegacy, storageSvgUrl, 'getLogoUrl must return logoStorageUrl without legacy fields');
        assert.strictEqual(checkResult.resolvedBoth, storageSvgUrl, 'getLogoUrl must prefer logoStorageUrl over legacy logoUrl');
        assert.strictEqual(checkResult.v2HasLogo, true, 'V2 report card HTML must include logoStorageUrl');
        assert.strictEqual(checkResult.v1HasLogo, true, 'V1 report card HTML must include logoStorageUrl');
        assert.strictEqual(checkResult.receiptHasLogo, true, 'Fee receipt HTML must include logoStorageUrl');
        assert.strictEqual(checkResult.stmtHasLogo, true, 'Fee statement HTML must include logoStorageUrl');

        // Also navigate to Documents page and render Admit Card, Certificate (Bonafide), and ID Card previews without legacy logoUrl
        await page.click('.nav-item[data-page="documents"]');
        await page.waitForSelector('#card-admit-card', { timeout: 10000 });

        await page.evaluate(() => { window.DocumentsModule.selectWorkflow('admit-card'); });
        await page.waitForTimeout(400);
        await page.evaluate(() => { if (typeof window.DocumentsModule.renderAdmitCardsPreview === 'function') window.DocumentsModule.renderAdmitCardsPreview(); });
        const admitHasLogo = await page.evaluate((u) => Array.from(document.querySelectorAll('#documents-workspace img, #page-documents img')).some(img => img.src === u), storageSvgUrl);
        assert.strictEqual(admitHasLogo, true, 'Admit card preview must render logoStorageUrl without legacy logoUrl');

        await page.evaluate(() => { window.DocumentsModule.selectWorkflow('bonafide'); });
        await page.waitForTimeout(300);
        const certHtmlCheck = await page.evaluate((u) => {
          const st = window.SchoolApp.store.students[0];
          const bHtml = window.DocumentsModule.buildBonafideHTML(st, false);
          const cHtml = window.DocumentsModule.buildCharacterHTML(st, false);
          const tHtml = window.DocumentsModule.buildTCHTML(st, false);
          return bHtml.includes(u) && cHtml.includes(u) && tHtml.includes(u);
        }, storageSvgUrl);
        assert.strictEqual(certHtmlCheck, true, 'Bonafide, Character, and TC certificates must render logoStorageUrl without legacy logoUrl');

        await page.evaluate(() => { window.DocumentsModule.selectWorkflow('id-standard'); });
        await page.waitForTimeout(400);
        const idCardHasLogo = await page.evaluate((u) => Array.from(document.querySelectorAll('#documents-workspace img, #page-documents img')).some(img => img.src === u), storageSvgUrl);
        assert.strictEqual(idCardHasLogo, true, 'ID Card preview must render logoStorageUrl without legacy logoUrl');
      } finally {
        await ctx.close();
        await browser.close();
      }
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

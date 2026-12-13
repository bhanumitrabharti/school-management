'use strict';

/**
 * test/test_v102_homework.js
 * Comprehensive Emulator + Playwright Suite for v102 Homework Module
 * (Firestore/Storage Rules, Parent Portal Read-Only View, Teacher/Admin UI,
 *  Copy for WhatsApp, Offline Guard, and Daily WhatsApp Dispatch Deduplication)
 *
 * Requires Auth (9099), Firestore (8085), and Storage (9199) emulators running.
 */

process.env.FIRESTORE_EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8085';
process.env.FIREBASE_AUTH_EMULATOR_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099';
process.env.FIREBASE_STORAGE_EMULATOR_HOST = process.env.FIREBASE_STORAGE_EMULATOR_HOST || '127.0.0.1:9199';
process.env.MOCK_PARENT_MODE = 'true';
process.env.NODE_ENV = 'test';

const fs = require('fs');
const path = require('path');
const http = require('http');
const express = require('express');
const bcrypt = require('bcryptjs');
const admin = require('firebase-admin');
const { initializeTestEnvironment, assertFails, assertSucceeds } = require('@firebase/rules-unit-testing');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const ARTIFACTS_DIR = 'C:/Users/bhanu/.gemini/antigravity/brain/06985d1a-3444-4a82-be77-f91f40399cc3';
const TEST_PORT = 3192;
const BASE_URL = `http://localhost:${TEST_PORT}`;

const parentHandler = require('../api/parents');
const verifyHandler = require('../api/verify-school-access');
const whatsappHandler = require('../api/send-whatsapp');

if (!admin.apps.length) {
  admin.initializeApp({
    projectId: 'ctrl-shift-solutions',
    storageBucket: 'ctrl-shift-solutions.firebasestorage.app'
  });
}
const db = admin.firestore();
const authAdmin = admin.auth();
const storageBucket = admin.storage().bucket('ctrl-shift-solutions.firebasestorage.app');

const firestoreRules = fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8');
const storageRules = fs.readFileSync(path.join(ROOT, 'storage.rules'), 'utf8');
const SUPER_ADMIN_UID = 'cq647u1GfCXISzf7XMw8pxH76I72';

const SCHOOL_ON = 'v102_school_on';
const SCHOOL_OFF = 'v102_school_off';
const PARENT_EMAIL = 'parent.v102@example.com';
const PARENT_UID = 'parent_' + require('crypto').createHash('sha256').update(PARENT_EMAIL).digest('hex').slice(0, 24);

// Valid tiny 16x16 PNG-like / 1x1 PNG buffer
const TINY_PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';

let passed = 0;
let failed = 0;

function assert(cond, msg) {
  if (cond) {
    console.log(`  PASS: ${msg}`);
    passed++;
  } else {
    console.error(`  FAIL: ${msg}`);
    failed++;
  }
}

function getDateOffsetIST(days) {
  const istNow = new Date(Date.now() + 330 * 60000);
  istNow.setUTCDate(istNow.getUTCDate() + days);
  return istNow.toISOString().slice(0, 10);
}

async function callParentApi(action, method = 'GET', body = {}, headers = {}) {
  return new Promise((resolve) => {
    const req = {
      method,
      query: { action },
      body,
      headers: { 'content-type': 'application/json', ...headers },
      socket: { remoteAddress: '127.0.0.1' }
    };
    let statusCode = 200;
    const headersSent = {};
    let settled = false;
    const done = (payload) => {
      if (settled) return;
      settled = true;
      resolve({ status: statusCode, body: payload, headers: headersSent });
    };
    const res = {
      statusCode: 200,
      setHeader(k, v) { headersSent[k.toLowerCase()] = v; },
      status(code) { this.statusCode = code; statusCode = code; return this; },
      json(data) { done(data); return this; },
      end(data) {
        if (data) {
          try { done(JSON.parse(data)); return this; } catch (_) {}
        }
        done({});
        return this;
      }
    };
    Promise.resolve(parentHandler(req, res)).catch(err => {
      statusCode = 500;
      done({ error: err.message });
    });
  });
}

async function callVerifyApi(body) {
  return new Promise((resolve) => {
    const req = {
      method: 'POST',
      query: {},
      body,
      headers: { 'content-type': 'application/json' },
      socket: { remoteAddress: '127.0.0.1' }
    };
    let statusCode = 200;
    let settled = false;
    const done = (payload) => {
      if (settled) return;
      settled = true;
      resolve({ status: statusCode, body: payload });
    };
    const res = {
      statusCode: 200,
      setHeader() {},
      status(code) { this.statusCode = code; statusCode = code; return this; },
      json(data) { done(data); return this; },
      end(data) { done(data ? JSON.parse(data) : {}); return this; }
    };
    Promise.resolve(verifyHandler(req, res)).catch(err => {
      statusCode = 500;
      done({ error: err.message });
    });
  });
}

function parentHeaders(email) {
  return {
    authorization: `Bearer mock_id_token_:${email}`,
    'x-parent-email': email
  };
}

function startServer() {
  const app = express();
  app.use(express.json({ limit: '6mb' }));
  app.use(express.static(ROOT));
  app.all('/api/parents', parentHandler);
  app.all('/api/verify-school-access', verifyHandler);
  app.all('/api/send-whatsapp', whatsappHandler);
  app.all('/api/client-log', (req, res) => res.status(200).json({ ok: true }));
  return new Promise(resolve => {
    const server = http.createServer(app);
    server.listen(TEST_PORT, '127.0.0.1', () => resolve(server));
  });
}

async function clearCollection(collRef) {
  const snap = await collRef.get().catch(() => null);
  if (!snap || snap.empty) return;
  for (const d of snap.docs) {
    await d.ref.delete().catch(() => {});
  }
}

async function seedFixtures() {
  const adminPassHash = bcrypt.hashSync('V102Admin#Pass', 10);
  const teacherPassHash = bcrypt.hashSync('V102Teacher#Pass', 10);
  const todayStr = getDateOffsetIST(0);
  const yesterdayStr = getDateOffsetIST(-1);
  const oldStr = getDateOffsetIST(-16);
  const tomorrowStr = getDateOffsetIST(1);

  await Promise.all([
    clearCollection(db.collection('parent_otp_sessions')),
    clearCollection(db.collection('parent_login_rate_limits')),
    clearCollection(db.collection('login_rate_limits'))
  ]);

  for (const sId of [SCHOOL_ON, SCHOOL_OFF]) {
    const ref = db.collection('tenant_data').doc(sId);
    await Promise.all([
      clearCollection(ref.collection('students')),
      clearCollection(ref.collection('teachers')),
      clearCollection(ref.collection('homework')),
      clearCollection(ref.collection('homework_markers')),
      clearCollection(ref.collection('whatsapp_homework_logs')),
      clearCollection(ref.collection('portal'))
    ]);
  }

  async function ensureAuthUser(uid, email, pwd) {
    try { await authAdmin.deleteUser(uid); } catch (_) {}
    await authAdmin.createUser({ uid, email, password: pwd });
  }
  await ensureAuthUser('v102_admin_on', 'admin.on@v102.test', 'V102Admin#Pass');
  await ensureAuthUser('v102_teacher_1', 'teacher1@v102.test', 'V102Teacher#Pass');
  await ensureAuthUser('v102_teacher_2', 'teacher2@v102.test', 'V102Teacher#Pass');
  await ensureAuthUser('v102_admin_off', 'admin.off@v102.test', 'V102Admin#Pass');
  await ensureAuthUser(SUPER_ADMIN_UID, 'superadmin.v102@test.local', 'SuperAdmin#123');
  try {
    const existingParent = await authAdmin.getUserByEmail(PARENT_EMAIL);
    await authAdmin.deleteUser(existingParent.uid);
  } catch (_) {}
  try { await authAdmin.deleteUser('v102_parent_uid'); } catch (_) {}
  try { await authAdmin.deleteUser(PARENT_UID); } catch (_) {}

  // SCHOOLS registry
  await db.collection('schools').doc(SCHOOL_ON).set({
    school_id: SCHOOL_ON,
    school_name: 'Greenwood V102 Test Academy',
    schoolName: 'Greenwood V102 Test Academy',
    subdomain: 'v102on',
    status: 'Active',
    storageVersion: 2,
    allowed_features: ['dashboard', 'students', 'fees', 'attendance', 'exams', 'documents', 'teachers', 'notices', 'settings', 'timetable'],
    features: ['dashboard', 'students', 'fees', 'attendance', 'exams', 'documents', 'teachers', 'notices', 'settings', 'timetable']
  });
  await db.collection('schools').doc(SCHOOL_OFF).set({
    school_id: SCHOOL_OFF,
    school_name: 'Locked Homework School',
    schoolName: 'Locked Homework School',
    subdomain: 'v102off',
    status: 'Active',
    storageVersion: 2,
    allowed_features: ['dashboard', 'students', 'fees', 'attendance', 'exams', 'documents', 'teachers', 'notices', 'settings', 'timetable'],
    features: ['dashboard', 'students', 'fees', 'attendance', 'exams', 'documents', 'teachers', 'notices', 'settings', 'timetable']
  });

  // Upload seed attachment for parent portal test
  const seedAttPath = `tenant_uploads/${SCHOOL_ON}/homework/hw_seed_5a_today/worksheet.png`;
  await storageBucket.file(seedAttPath).save(Buffer.from(TINY_PNG_B64, 'base64'), {
    contentType: 'image/png'
  });

  // TENANT 1 (Homework ENABLED)
  await db.collection('tenant_data').doc(SCHOOL_ON).set({
    storageVersion: 2,
    settings: {
      schoolName: 'Greenwood V102 Test Academy',
      adminUsername: 'v102_admin',
      restructured: true,
      studentsMigrated: true,
      credentialsIsolated: true,
      homeworkEnabled: true,
      parentPortal: { enabled: true, attendance: true, timetable: true, notices: true, fees: true, homework: true },
      whatsappHomework: { enabled: false, templateName: '', sendTime: '17:00' },
      classes: [
        { name: 'Class 4', sections: ['A'] },
        { name: 'Class 5', sections: ['A'] },
        { name: 'Class 6', sections: ['A'] }
      ],
      subjects: [
        { name: 'Mathematics' },
        { name: 'Science' },
        { name: 'English' },
        { name: 'Hindi' }
      ]
    },
    teachers: [
      {
        id: 'tch_1',
        firstName: 'Ravi',
        lastName: 'Sharma',
        email: 'teacher1@v102.test',
        phone: '9988776601',
        status: 'Active',
        classTeacherOf: [{ class: 'Class 4', section: 'A' }],
        subjectTeacherOf: [
          { class: 'Class 5', section: 'A', subject: 'Mathematics' },
          { class: 'Class 5', section: 'A', subject: 'Science' }
        ]
      },
      {
        id: 'tch_2',
        firstName: 'Meera',
        lastName: 'Verma',
        email: 'teacher2@v102.test',
        phone: '9988776602',
        status: 'Active',
        classTeacherOf: [],
        subjectTeacherOf: [
          { class: 'Class 6', section: 'A', subject: 'English' }
        ]
      }
    ],
    users: { admin: { username: 'v102_admin' } }
  });

  await db.doc(`tenant_data/${SCHOOL_ON}/portal/config`).set({
    enabled: true,
    studentsMigrated: true,
    modules: { attendance: true, timetable: true, notices: true, exams: true, fees: true, homework: true }
  });

  await db.doc(`tenant_data/${SCHOOL_ON}/private/credentials`).set({
    adminUsername: 'v102_admin',
    adminPassword: adminPassHash,
    teachers: {
      tch_1: { email: 'teacher1@v102.test', passwordHash: teacherPassHash },
      tch_2: { email: 'teacher2@v102.test', passwordHash: teacherPassHash }
    }
  });

  // Teachers: tch_1 is CT of Class 4-A and teaches Mathematics/Science in Class 5-A
  await db.doc(`tenant_data/${SCHOOL_ON}/teachers/tch_1`).set({
    id: 'tch_1',
    firstName: 'Ravi',
    lastName: 'Sharma',
    email: 'teacher1@v102.test',
    phone: '9988776601',
    status: 'Active',
    classTeacherOf: [{ class: 'Class 4', section: 'A' }],
    subjectTeacherOf: [
      { class: 'Class 5', section: 'A', subject: 'Mathematics' },
      { class: 'Class 5', section: 'A', subject: 'Science' }
    ]
  });
  await db.doc(`tenant_data/${SCHOOL_ON}/teachers/tch_2`).set({
    id: 'tch_2',
    firstName: 'Meera',
    lastName: 'Verma',
    email: 'teacher2@v102.test',
    phone: '9988776602',
    status: 'Active',
    classTeacherOf: [],
    subjectTeacherOf: [
      { class: 'Class 6', section: 'A', subject: 'English' }
    ]
  });

  // Students: Aarav (Class 5-A) & Ananya (Class 6-A) share parent email + phone (siblings for dedup test!)
  await db.doc(`tenant_data/${SCHOOL_ON}/students/stu_5a_1`).set({
    id: 'stu_5a_1',
    admissionNo: 'GW-501',
    firstName: 'Aarav',
    lastName: 'Kumar',
    class: 'Class 5',
    section: 'A',
    rollNo: '1',
    status: 'Active',
    parentEmail: PARENT_EMAIL,
    parentEmailNorm: PARENT_EMAIL,
    fatherPhone: '9876543210'
  });
  await db.doc(`tenant_data/${SCHOOL_ON}/students/stu_6a_1`).set({
    id: 'stu_6a_1',
    admissionNo: 'GW-601',
    firstName: 'Ananya',
    lastName: 'Kumar',
    class: 'Class 6',
    section: 'A',
    rollNo: '2',
    status: 'Active',
    parentEmail: PARENT_EMAIL,
    parentEmailNorm: PARENT_EMAIL,
    fatherPhone: '9876543210'
  });
  await db.doc(`tenant_data/${SCHOOL_ON}/students/stu_5a_nophone`).set({
    id: 'stu_5a_nophone',
    admissionNo: 'GW-502',
    firstName: 'Kabir',
    lastName: 'Singh',
    class: 'Class 5',
    section: 'A',
    rollNo: '3',
    status: 'Active'
  });

  // Homework seed docs for Parent Portal & Admin filters
  await db.doc(`tenant_data/${SCHOOL_ON}/homework/hw_seed_5a_today`).set({
    class: 'Class 5',
    section: 'A',
    subjectId: 'mathematics',
    subjectName: 'Mathematics',
    title: 'Fractions Ex 4.2 Q1-Q5',
    description: 'Solve in fair notebook with neat steps.',
    assignedDate: todayStr,
    dueDate: tomorrowStr,
    attachments: [
      { path: seedAttPath, name: 'worksheet.png', type: 'image/png', size: 120 },
      // Suspicious path traversal entry -> API MUST NOT sign it
      { path: `tenant_uploads/${SCHOOL_ON}/secret/bank.pdf`, name: 'bank.pdf', type: 'application/pdf', size: 100 }
    ],
    createdBy: 'tch_1',
    createdByRole: 'teacher',
    createdByName: 'Ravi Sharma',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    status: 'active'
  });
  await db.doc(`tenant_data/${SCHOOL_ON}/homework/hw_seed_5a_yest`).set({
    class: 'Class 5',
    section: 'A',
    subjectId: 'science',
    subjectName: 'Science',
    title: 'Draw Leaf Parts Diagram',
    description: 'Label petiole, lamina, and midrib.',
    assignedDate: yesterdayStr,
    dueDate: todayStr,
    attachments: [],
    createdBy: 'tch_1',
    createdByRole: 'teacher',
    createdByName: 'Ravi Sharma',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    status: 'active'
  });
  await db.doc(`tenant_data/${SCHOOL_ON}/homework/hw_seed_5a_deleted`).set({
    class: 'Class 5',
    section: 'A',
    subjectId: 'science',
    subjectName: 'Science',
    title: 'Deleted Soft Homework',
    description: 'Should never appear in parent portal',
    assignedDate: todayStr,
    dueDate: tomorrowStr,
    attachments: [],
    createdBy: 'tch_1',
    createdByRole: 'teacher',
    createdByName: 'Ravi Sharma',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    status: 'deleted'
  });
  await db.doc(`tenant_data/${SCHOOL_ON}/homework/hw_seed_5a_old`).set({
    class: 'Class 5',
    section: 'A',
    subjectId: 'mathematics',
    subjectName: 'Mathematics',
    title: 'Old Homework 16 Days Ago',
    description: 'Outside 14-day parent portal window',
    assignedDate: oldStr,
    dueDate: oldStr,
    attachments: [],
    createdBy: 'tch_1',
    createdByRole: 'teacher',
    createdByName: 'Ravi Sharma',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    status: 'active'
  });
  await db.doc(`tenant_data/${SCHOOL_ON}/homework/hw_seed_6a_today`).set({
    class: 'Class 6',
    section: 'A',
    subjectId: 'english',
    subjectName: 'English',
    title: 'Paragraph Writing on Rainy Day',
    description: '120 words minimum.',
    assignedDate: todayStr,
    dueDate: tomorrowStr,
    attachments: [],
    createdBy: 'tch_2',
    createdByRole: 'teacher',
    createdByName: 'Meera Verma',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    status: 'active'
  });
  await db.doc(`tenant_data/${SCHOOL_ON}/homework_markers/class_5__a`).set({
    class: 'Class 5',
    section: 'A',
    subjectName: 'Mathematics',
    latestPostedAt: new Date().toISOString(),
    latestAssignedDate: todayStr,
    latestTitle: 'Fractions Ex 4.2 Q1-Q5'
  });

  // TENANT 2 (Homework DISABLED — default OFF)
  await db.collection('tenant_data').doc(SCHOOL_OFF).set({
    storageVersion: 2,
    settings: {
      schoolName: 'Locked Homework School',
      adminUsername: 'off_admin',
      restructured: true,
      studentsMigrated: true,
      credentialsIsolated: true,
      homeworkEnabled: false,
      parentPortal: { enabled: true, attendance: true, fees: true, homework: false },
      classes: [{ name: 'Class 5', sections: ['A'] }],
      subjects: [{ name: 'Mathematics' }]
    },
    users: { admin: { username: 'off_admin' } }
  });
  await db.doc(`tenant_data/${SCHOOL_OFF}/portal/config`).set({
    enabled: true,
    studentsMigrated: true,
    modules: { attendance: true, fees: true, homework: false }
  });
  await db.doc(`tenant_data/${SCHOOL_OFF}/private/credentials`).set({
    adminUsername: 'off_admin',
    adminPassword: adminPassHash
  });
  await db.doc(`tenant_data/${SCHOOL_OFF}/students/stu_off_1`).set({
    id: 'stu_off_1',
    firstName: 'Rohan',
    lastName: 'Das',
    class: 'Class 5',
    section: 'A',
    status: 'Active',
    parentEmail: PARENT_EMAIL,
    parentEmailNorm: PARENT_EMAIL
  });

  // Seed school_access docs directly + test verify-school-access writing mappings
  await db.doc('school_access/v102_admin_on').set({ schoolId: SCHOOL_ON, role: 'admin', active: true });
  await db.doc('school_access/v102_admin_off').set({ schoolId: SCHOOL_OFF, role: 'admin', active: true });
  await db.doc(`school_access/${PARENT_UID}`).set({ schoolId: SCHOOL_ON, role: 'parent', active: true });
}

async function getEmulatorIdToken(email, password) {
  const resp = await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake-api-key', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password, returnSecureToken: true })
  });
  const data = await resp.json();
  if (!resp.ok || !data.idToken) {
    throw new Error(`Emulator sign-in failed for ${email}: ${JSON.stringify(data)}`);
  }
  return data.idToken;
}

async function runTests() {
  console.log('\n============================================================');
  console.log('TEST SUITE: v102 HOMEWORK MODULE (EMULATOR + PLAYWRIGHT)');
  console.log('============================================================');

  await seedFixtures();
  const server = await startServer();

  const testEnv = await initializeTestEnvironment({
    projectId: 'ctrl-shift-solutions',
    firestore: { host: '127.0.0.1', port: 8085, rules: firestoreRules },
    storage: { host: '127.0.0.1', port: 9199, rules: storageRules }
  });

  try {
    // ---------------------------------------------------------
    // PART 1: Verify School Access Mapping + Toggle OFF Checks
    // ---------------------------------------------------------
    console.log('\n[Part 1] verify-school-access mapping & Toggle OFF (403)');
    const t1Token = await getEmulatorIdToken('teacher1@v102.test', 'V102Teacher#Pass');
    const verifyT1 = await callVerifyApi({
      idToken: t1Token,
      schoolId: SCHOOL_ON,
      role: 'teacher',
      email: 'teacher1@v102.test',
      password: 'V102Teacher#Pass'
    });
    assert(verifyT1.status === 200 && verifyT1.body.success === true, `Teacher 1 verify-school-access succeeded (${JSON.stringify(verifyT1)})`);

    const saT1 = (await db.doc('school_access/v102_teacher_1').get()).data();
    assert(
      saT1 &&
      Array.isArray(saT1.homeworkClassTeacherKeys) && saT1.homeworkClassTeacherKeys.includes('4::a') &&
      Array.isArray(saT1.homeworkSubjectKeys) && saT1.homeworkSubjectKeys.includes('5::a::mathematics'),
      `school_access populated Teacher 1 homework keys (${JSON.stringify(saT1 && saT1.homeworkSubjectKeys)})`
    );

    const t2Token = await getEmulatorIdToken('teacher2@v102.test', 'V102Teacher#Pass');
    const verifyT2 = await callVerifyApi({
      idToken: t2Token,
      schoolId: SCHOOL_ON,
      role: 'teacher',
      email: 'teacher2@v102.test',
      password: 'V102Teacher#Pass'
    });
    assert(verifyT2.status === 200, 'Teacher 2 verify-school-access succeeded');

    const apiOffRes = await callParentApi('homework', 'POST', { schoolId: SCHOOL_OFF, studentId: 'stu_off_1' }, parentHeaders(PARENT_EMAIL));
    assert(apiOffRes.status === 403, `Parent API homework returns 403 when toggle OFF (got ${apiOffRes.status})`);

    // ---------------------------------------------------------
    // PART 2: Firestore & Storage Security Rules Tests
    // ---------------------------------------------------------
    console.log('\n[Part 2] Firestore & Storage Security Rules');
    const teacher1Db = testEnv.authenticatedContext('v102_teacher_1').firestore();
    const teacher2Db = testEnv.authenticatedContext('v102_teacher_2').firestore();
    const adminDb = testEnv.authenticatedContext('v102_admin_on').firestore();
    const offAdminDb = testEnv.authenticatedContext('v102_admin_off').firestore();
    const parentDb = testEnv.authenticatedContext(PARENT_UID).firestore();
    const superDb = testEnv.authenticatedContext(SUPER_ADMIN_UID).firestore();

    const baseDoc = {
      class: 'Class 5',
      section: 'A',
      subjectName: 'Mathematics',
      title: 'Rules Test HW',
      description: 'Exercise 1',
      assignedDate: getDateOffsetIST(0),
      dueDate: getDateOffsetIST(1),
      attachments: [],
      createdBy: 'tch_1',
      status: 'active'
    };

    await assertSucceeds(teacher1Db.doc(`tenant_data/${SCHOOL_ON}/homework/hw_rule_ok`).set(baseDoc));
    console.log('  PASS: Teacher 1 can create Class 5-A Mathematics homework');
    passed++;

    await assertSucceeds(teacher1Db.doc(`tenant_data/${SCHOOL_ON}/homework/hw_rule_ct`).set({
      ...baseDoc,
      class: 'Class 4',
      section: 'A',
      subjectName: 'Hindi'
    }));
    console.log('  PASS: Teacher 1 can create Class 4-A any subject (classTeacherOf)');
    passed++;

    await assertFails(teacher1Db.doc(`tenant_data/${SCHOOL_ON}/homework/hw_rule_bad_sub`).set({
      ...baseDoc,
      subjectName: 'Hindi'
    }));
    console.log('  PASS: Teacher 1 DENIED creating Class 5-A Hindi (not mapped)');
    passed++;

    await assertFails(teacher2Db.doc(`tenant_data/${SCHOOL_ON}/homework/hw_rule_t2`).set(baseDoc));
    console.log('  PASS: Teacher 2 DENIED creating Class 5-A Mathematics');
    passed++;

    await assertFails(teacher1Db.doc(`tenant_data/${SCHOOL_ON}/homework/hw_rule_toolong`).set({
      ...baseDoc,
      description: 'x'.repeat(2001)
    }));
    console.log('  PASS: Rules reject description > 2000 chars');
    passed++;

    await assertFails(teacher1Db.doc(`tenant_data/${SCHOOL_ON}/homework/hw_rule_toomanyatt`).set({
      ...baseDoc,
      attachments: [{ path: 'a' }, { path: 'b' }, { path: 'c' }, { path: 'd' }]
    }));
    console.log('  PASS: Rules reject > 3 attachments');
    passed++;

    await assertFails(teacher1Db.doc(`tenant_data/${SCHOOL_ON}/homework/hw_rule_ok`).delete());
    console.log('  PASS: Teacher hard delete rejected (must soft delete)');
    passed++;

    await assertSucceeds(teacher1Db.doc(`tenant_data/${SCHOOL_ON}/homework/hw_rule_ok`).update({ status: 'deleted' }));
    console.log('  PASS: Teacher soft delete (status=deleted) succeeds');
    passed++;

    await assertFails(parentDb.doc(`tenant_data/${SCHOOL_ON}/homework/hw_seed_5a_today`).get());
    await assertFails(parentDb.doc(`tenant_data/${SCHOOL_ON}/homework/hw_parent_write`).set(baseDoc));
    console.log('  PASS: Parent direct Firestore read & write denied');
    passed++;

    await assertFails(offAdminDb.doc(`tenant_data/${SCHOOL_OFF}/homework/hw_off_try`).set(baseDoc));
    console.log('  PASS: Homework write denied by rules when homeworkEnabled is OFF');
    passed++;

    await assertSucceeds(adminDb.doc(`tenant_data/${SCHOOL_ON}/homework/hw_admin_ok`).set({
      ...baseDoc, class: 'Class 6', section: 'A', subjectName: 'Hindi', createdBy: 'admin'
    }));
    await assertSucceeds(superDb.doc(`tenant_data/${SCHOOL_ON}/homework/hw_admin_ok`).get());
    console.log('  PASS: Admin can write any class & Super Admin can read homework');
    passed++;

    // Storage rules
    const teacher1Stg = testEnv.authenticatedContext('v102_teacher_1').storage();
    const offAdminStg = testEnv.authenticatedContext('v102_admin_off').storage();
    const parentStg = testEnv.authenticatedContext(PARENT_UID).storage();

    await assertSucceeds(
      teacher1Stg.ref(`tenant_uploads/${SCHOOL_ON}/homework/hw_rule_ok/note.png`)
        .put(Buffer.from(TINY_PNG_B64, 'base64'), { contentType: 'image/png' }).then(() => true)
    );
    console.log('  PASS: Storage rules allow teacher PNG upload <= 2MB when toggle ON');
    passed++;

    await assertFails(
      teacher1Stg.ref(`tenant_uploads/${SCHOOL_ON}/homework/hw_rule_ok/malware.exe`)
        .put(Buffer.from('bad'), { contentType: 'application/octet-stream' }).then(() => true)
    );
    console.log('  PASS: Storage rules reject non-jpg/png/pdf file types');
    passed++;

    await assertFails(
      teacher1Stg.ref(`tenant_uploads/${SCHOOL_ON}/homework/hw_rule_ok/huge.pdf`)
        .put(Buffer.alloc(2 * 1024 * 1024 + 512), { contentType: 'application/pdf' }).then(() => true)
    );
    console.log('  PASS: Storage rules reject > 2 MB files');
    passed++;

    await assertFails(
      offAdminStg.ref(`tenant_uploads/${SCHOOL_OFF}/homework/hw_1/note.png`)
        .put(Buffer.from(TINY_PNG_B64, 'base64'), { contentType: 'image/png' }).then(() => true)
    );
    console.log('  PASS: Storage rules reject upload when homeworkEnabled is OFF');
    passed++;

    await assertFails(
      parentStg.ref(`tenant_uploads/${SCHOOL_ON}/homework/hw_seed_5a_today/worksheet.png`).getDownloadURL()
    );
    console.log('  PASS: Parent direct Storage access denied');
    passed++;

    // Clean up temporary rule-test docs so UI tests have clean seed state
    await db.doc(`tenant_data/${SCHOOL_ON}/homework/hw_rule_ok`).delete().catch(() => {});
    await db.doc(`tenant_data/${SCHOOL_ON}/homework/hw_rule_ct`).delete().catch(() => {});
    await db.doc(`tenant_data/${SCHOOL_ON}/homework/hw_admin_ok`).delete().catch(() => {});

    // ---------------------------------------------------------
    // PART 3: Parent Portal API (Scope, Multi-Child, Soft-Delete, Signed URLs)
    // ---------------------------------------------------------
    console.log('\n[Part 3] Parent Portal API Homework Scope, Multi-Child & Signed URLs');
    const c1Hw = await callParentApi('homework', 'POST', { schoolId: SCHOOL_ON, studentId: 'stu_5a_1' }, parentHeaders(PARENT_EMAIL));
    assert(c1Hw.status === 200 && c1Hw.body.todayCount === 1 && c1Hw.body.totalCount === 2, `Child 1 (5-A) sees today=1, total=2 (got ${JSON.stringify({ s: c1Hw.status, t: c1Hw.body.todayCount, tot: c1Hw.body.totalCount })})`);
    const hwSeedItem = (c1Hw.body.items || []).find(i => i.id === 'hw_seed_5a_today');
    assert(
      hwSeedItem &&
      hwSeedItem.attachments[0] &&
      String(hwSeedItem.attachments[0].url || '').includes('worksheet.png') &&
      hwSeedItem.attachments[1] &&
      hwSeedItem.attachments[1].url === null,
      'Parent receives signed URL for homework attachment & blocks path traversal attachment'
    );
    const hasDeleted = (c1Hw.body.items || []).some(i => i.id === 'hw_seed_5a_deleted');
    const hasOld = (c1Hw.body.items || []).some(i => i.id === 'hw_seed_5a_old');
    const hasOtherClass = (c1Hw.body.items || []).some(i => i.class === 'Class 6');
    assert(!hasDeleted && !hasOld && !hasOtherClass, 'Soft-deleted, >14d old, and other class homework hidden from Child 1');

    const c2Hw = await callParentApi('homework', 'POST', { schoolId: SCHOOL_ON, studentId: 'stu_6a_1' }, parentHeaders(PARENT_EMAIL));
    assert(c2Hw.status === 200 && c2Hw.body.totalCount === 1 && c2Hw.body.items[0].subjectName === 'English', 'Multi-child: Child 2 (6-A) sees only Class 6-A English homework');

    // ---------------------------------------------------------
    // PART 4: WhatsApp Daily Summary Dispatch (Unconfigured vs Mocked + Dedupe)
    // ---------------------------------------------------------
    console.log('\n[Part 4] WhatsApp Daily Summary Dispatch (Unconfigured + Sibling Dedupe)');
    const waOff = await whatsappHandler.sendHomeworkDailySummary(db, SCHOOL_ON);
    assert(waOff.configured === false && waOff.sent === 0, 'WhatsApp daily summary does nothing when unconfigured');

    // Enable mocked config cleanly just for API unit call
    await db.doc(`tenant_data/${SCHOOL_ON}`).update({
      'settings.whatsappHomework': {
        enabled: true,
        templateName: 'daily_homework_summary',
        templateLang: 'en'
      }
    });
    const fetchCalls = [];
    const mockFetch = async (url, opts) => {
      fetchCalls.push({ url, body: JSON.parse(opts.body) });
      return { ok: true, status: 200, json: async () => ({ messages: [{ id: 'wamid.test_' + fetchCalls.length }] }) };
    };
    const waOn = await whatsappHandler.sendHomeworkDailySummary(db, SCHOOL_ON, {
      waToken: 'test_token',
      waPhoneId: '123456',
      fetchFn: mockFetch
    });
    // Both stu_5a_1 and stu_6a_1 share 9876543210 AND both 5-A & 6-A have active homework today -> MUST dedupe to 1 message!
    assert(
      waOn.success === true && waOn.sent === 1 && waOn.dedupedSiblings === 1 && waOn.skippedNoPhone === 1 && fetchCalls.length === 1,
      `WhatsApp summary sent=1 (siblings deduped=1, skippedNoPhone=1), Meta template=${fetchCalls[0] && fetchCalls[0].body && fetchCalls[0].body.template && fetchCalls[0].body.template.name}, waOn=${JSON.stringify(waOn)}`
    );

    const waRepeat = await whatsappHandler.sendHomeworkDailySummary(db, SCHOOL_ON, {
      waToken: 'test_token',
      waPhoneId: '123456',
      fetchFn: mockFetch
    });
    assert(waRepeat.alreadySentToday >= 1 && waRepeat.sent === 0 && fetchCalls.length === 1, `Same-day duplicate WhatsApp dispatch prevented (${JSON.stringify(waRepeat)})`);

    // Reset whatsappHomework back to unconfigured before UI test
    await db.doc(`tenant_data/${SCHOOL_ON}`).update({
      'settings.whatsappHomework': { enabled: false, templateName: '', sendTime: '17:00' }
    });

    // ---------------------------------------------------------
    // PART 5: Playwright End-to-End UI Tests
    // ---------------------------------------------------------
    console.log('\n[Part 5] Playwright UI Tests (ERP Toggle OFF, Teacher Flow, Admin Filters, WhatsApp Copy, Parent Portal)');
    const browser = await chromium.launch({ headless: true });

    // 5A: Toggle OFF ERP & Parent Portal checks
    const offCtx = await browser.newContext({ viewport: { width: 1280, height: 850 }, serviceWorkers: 'block' });
    const offPage = await offCtx.newPage();
    await offPage.goto(`${BASE_URL}/index.html?test_subdomain=v102off&emulator_port=8085&auth_emulator_port=9099`, { waitUntil: 'load' });
    await offPage.waitForSelector('#admin-username', { timeout: 15000 });
    await offPage.fill('#admin-username', 'off_admin');
    await offPage.fill('#admin-password', 'V102Admin#Pass');
    await offPage.click('#login-submit-btn');
    await offPage.waitForFunction(() => !!(window.SchoolApp && window.SchoolApp.tenantInitialized && window.SchoolApp.currentUser), null, { timeout: 20000 });
    const navHwHiddenOff = await offPage.evaluate(() => {
      const el = document.getElementById('nav-homework');
      return !el || el.classList.contains('hidden') || getComputedStyle(el).display === 'none';
    });
    assert(navHwHiddenOff, 'ERP #nav-homework is hidden when settings.homeworkEnabled is false');
    await offCtx.close();

    // 5B: Parent Portal UI (Toggle OFF school hides card + ON school Home Card + "New" Badge + Read-Only Grouped View + Multi-child)
    const pCtx = await browser.newContext({ viewport: { width: 420, height: 820 }, serviceWorkers: 'block' });
    const pPage = await pCtx.newPage();
    pPage.on('pageerror', err => console.error('[pPage PAGEERROR]', err.message));
    pPage.on('console', msg => { if (msg.type() === 'error') console.error('[pPage CONSOLE]', msg.text()); });
    pPage.on('response', async res => {
      if (res.status() >= 400) {
        let txt = '';
        try { txt = await res.text(); } catch (_) {}
        console.error('[pPage HTTP]', res.status(), res.url(), txt);
      }
    });
    await pPage.goto(`${BASE_URL}/parents.html`, { waitUntil: 'load' });
    await pPage.waitForSelector('#input-email', { timeout: 10000 });
    const otpCode = '654321';
    const otpSalt = 's_test_v102';
    const otpHash = require('crypto').createHash('sha256').update(otpCode + otpSalt).digest('hex');
    await pPage.fill('#input-email', PARENT_EMAIL);
    await pPage.click('#btn-send-otp');
    await pPage.waitForSelector('#view-otp:not(.hidden)', { timeout: 10000 });
    const realOtpDoc = await db.collection('parent_otp_sessions').where('email', '==', PARENT_EMAIL).get();
    const docLatest = realOtpDoc.docs.map(d => d.data()).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0];
    await db.collection('parent_otp_sessions').doc(docLatest.sessionId).update({ otpHash, salt: otpSalt });
    await pPage.fill('#input-otp', otpCode);
    await pPage.click('#btn-verify-otp');

    await pPage.waitForFunction(() => {
      const s = document.getElementById('view-school-select');
      const d = document.getElementById('view-parent-app');
      return (s && !s.classList.contains('hidden')) || (d && !d.classList.contains('hidden'));
    }, null, { timeout: 15000 });

    if (await pPage.locator('#view-school-select:not(.hidden)').count() > 0) {
      // First check Toggle OFF school hides Homework card
      await pPage.locator('#view-school-select .card', { hasText: 'Locked Homework School' }).click();
      await pPage.waitForSelector('#view-parent-app:not(.hidden)', { timeout: 10000 });
      await pPage.waitForTimeout(300);
      const offHwCardCount = await pPage.locator('.module-card', { hasText: 'Homework' }).count();
      assert(offHwCardCount === 0, 'Parent Portal hides Homework card when toggle is OFF');
      await pPage.click('#btn-switch-school');
      await pPage.waitForSelector('#view-school-select:not(.hidden)', { timeout: 5000 });
      // Select School ON
      await pPage.locator('#view-school-select .card', { hasText: 'Greenwood V102 Test Academy' }).click();
    }

    await pPage.waitForSelector('#card-summary-homework', { timeout: 15000 });
    await pPage.waitForFunction(() => {
      const el = document.getElementById('card-summary-homework');
      return el && el.textContent.includes('1 homework');
    }, null, { timeout: 10000 });
    const hasNewBadge = await pPage.locator('#card-summary-homework:has-text("New")').count();
    assert(hasNewBadge === 1, 'Parent home Homework card shows today count & "New" unread indicator');
    await pPage.locator('.module-card', { hasText: 'Homework' }).scrollIntoViewIfNeeded();
    await pPage.screenshot({ path: path.join(ARTIFACTS_DIR, 'v102_parent_home_card.png'), fullPage: false });

    await pPage.locator('.module-card', { hasText: 'Homework' }).click();
    await pPage.waitForSelector('#homework-content-container:has-text("Fractions Ex 4.2")', { timeout: 10000 });
    const hasUploadOrTick = await pPage.evaluate(() => {
      const c = document.getElementById('homework-content-container');
      return c.querySelectorAll('input[type="file"], input[type="checkbox"]').length;
    });
    assert(hasUploadOrTick === 0, 'Parent Portal Homework view is strictly read-only (0 upload/checkbox controls)');
    await pPage.waitForTimeout(300);
    await pPage.screenshot({ path: path.join(ARTIFACTS_DIR, 'v102_parent_homework_view.png'), fullPage: false });
    await pCtx.close();

    // 5C: Teacher UI (Dashboard KPI, Pre-filtered Form, Offline Block, Create w/ Image, Edit, Soft Delete)
    const tCtx = await browser.newContext({ viewport: { width: 1280, height: 880 }, serviceWorkers: 'block' });
    const tPage = await tCtx.newPage();
    tPage.on('pageerror', err => console.error('[tPage PAGEERROR]', err.message));
    tPage.on('console', msg => { if (msg.type() === 'error' || msg.text().includes('[Homework]') || msg.text().includes('[StorageUtils]')) console.error('[tPage CONSOLE]', msg.type(), msg.text()); });
    await tPage.goto(`${BASE_URL}/index.html?test_subdomain=v102on&emulator_port=8085&auth_emulator_port=9099&storage_emulator_port=9199`, { waitUntil: 'load' });
    await tPage.waitForSelector('.login-tab[data-role="teacher"]', { timeout: 15000 });
    await tPage.click('.login-tab[data-role="teacher"]');
    await tPage.fill('#teacher-email', 'teacher1@v102.test');
    await tPage.fill('#teacher-password', 'V102Teacher#Pass');
    await tPage.click('#login-submit-btn');
    await tPage.waitForFunction(() => !!(window.SchoolApp && window.SchoolApp.tenantInitialized && window.SchoolApp.currentUser && window.SchoolApp.isTeacher()), null, { timeout: 25000 });
    await tPage.waitForSelector('#teacher-hw-today-card .stat-number', { timeout: 10000 });
    await tPage.waitForFunction(() => {
      const el = document.querySelector('#teacher-hw-today-card .stat-number');
      return el && el.textContent.trim() === '1';
    }, null, { timeout: 10000 });
    passCheck('Teacher dashboard "Homework given today" KPI renders accurate count (1)');

    await tPage.click('#nav-homework');
    await tPage.waitForSelector('#hw-give-form', { timeout: 10000 });
    const csOptions = await tPage.$$eval('#hw-class-sec option', opts => opts.map(o => o.value));
    assert(!csOptions.includes('6::a') && csOptions.includes('5::a') && csOptions.includes('4::a'), `Teacher form pre-filtered to own mapping only (${JSON.stringify(csOptions)})`);

    // Offline create block
    await tPage.selectOption('#hw-class-sec', '5::a');
    await tPage.selectOption('#hw-subject', 'Mathematics');
    await tPage.fill('#hw-title', 'Offline Blocked Task');
    await tCtx.setOffline(true);
    await tPage.evaluate(() => window.dispatchEvent(new Event('offline')));
    await tPage.click('#hw-submit-btn');
    await tPage.waitForTimeout(500);
    const offlineToast = await tPage.evaluate(() => {
      const toastHtml = (document.getElementById('toast-container') || {}).innerText || '';
      const notifs = (window.SchoolApp && window.SchoolApp.store && window.SchoolApp.store.notifications || []).slice(0, 3).map(n => n.message);
      return toastHtml.includes('No internet') || notifs.some(m => m.includes('No internet'));
    });
    assert(offlineToast, 'Offline homework submit blocked with offline warning');
    await tCtx.setOffline(false);
    await tPage.evaluate(() => window.dispatchEvent(new Event('online')));

    // Online create with PNG image attachment
    await tPage.fill('#hw-title', 'Triangles Congruence Ex 7.1');
    await tPage.fill('#hw-desc', 'Do Q1 to Q4 with figures.');
    await tPage.setInputFiles('#hw-files-input', {
      name: 'diagram.png',
      mimeType: 'image/png',
      buffer: Buffer.from(TINY_PNG_B64, 'base64')
    });
    await tPage.waitForTimeout(200);
    await tPage.click('#hw-submit-btn');
    await tPage.waitForSelector('#hw-list-card:has-text("Triangles Congruence Ex 7.1")', { timeout: 15000 });
    passCheck('Teacher created new homework with compressed PNG attachment');

    // Edit the created homework
    await tPage.locator('#hw-list-card .card:has-text("Triangles Congruence Ex 7.1") .hw-edit-btn').first().click();
    await tPage.waitForSelector('#hw-title', { timeout: 5000 });
    await tPage.fill('#hw-title', 'Triangles Congruence Ex 7.1 UPDATED');
    await tPage.click('#hw-submit-btn');
    await tPage.waitForSelector('#hw-list-card:has-text("Triangles Congruence Ex 7.1 UPDATED")', { timeout: 10000 });
    passCheck('Teacher edited homework successfully');

    // Soft-delete via in-page confirm dialog
    await tPage.locator('#hw-list-card .card:has-text("Triangles Congruence Ex 7.1 UPDATED") .hw-delete-btn').first().click();
    await tPage.waitForSelector('#confirm-dialog.show #confirm-ok, #confirm-ok', { timeout: 5000 });
    await tPage.click('#confirm-ok');
    await tPage.waitForFunction(() => !document.getElementById('hw-list-card').innerText.includes('Triangles Congruence Ex 7.1 UPDATED'), null, { timeout: 10000 });
    passCheck('Teacher soft-deleted homework via in-page confirm dialog');
    await tCtx.close();

    // 5D: Admin UI (All classes + filters + Copy for WhatsApp group + WhatsApp not configured)
    const aCtx = await browser.newContext({ viewport: { width: 1280, height: 880 }, serviceWorkers: 'block' });
    const aPage = await aCtx.newPage();
    aPage.on('pageerror', err => console.error('[aPage PAGEERROR]', err.message));
    aPage.on('console', msg => { if (msg.type() === 'error') console.error('[aPage CONSOLE]', msg.text()); });
    await aPage.goto(`${BASE_URL}/index.html?test_subdomain=v102on&emulator_port=8085&auth_emulator_port=9099`, { waitUntil: 'load' });
    await aPage.waitForSelector('#admin-username', { timeout: 15000 });
    await aPage.fill('#admin-username', 'v102_admin');
    await aPage.fill('#admin-password', 'V102Admin#Pass');
    await aPage.click('#login-submit-btn');
    await aPage.waitForFunction(() => !!(window.SchoolApp && window.SchoolApp.tenantInitialized && window.SchoolApp.currentUser), null, { timeout: 25000 });

    await aPage.click('#nav-homework');
    await aPage.waitForSelector('#hw-list-card:has-text("Fractions Ex 4.2")', { timeout: 10000 });
    const adminSees6A = await aPage.locator('#hw-list-card:has-text("Paragraph Writing on Rainy Day")').count();
    assert(adminSees6A === 1, 'Admin Homework list shows all classes including Class 6-A');

    // Admin Filters (Class / Subject / Teacher / Range)
    await aPage.selectOption('#hw-filter-subject', 'English');
    await aPage.waitForFunction(() => document.getElementById('hw-list-card').innerText.includes('Homework List (1)'), null, { timeout: 5000 });
    await aPage.selectOption('#hw-filter-subject', '');
    await aPage.click('.hw-range-btn[data-range="week"]');
    await aPage.waitForFunction(() => document.getElementById('hw-list-card').innerText.includes('Draw Leaf Parts Diagram'), null, { timeout: 5000 });
    await aPage.click('.hw-range-btn[data-range="today"]');
    await aPage.waitForFunction(() => document.getElementById('hw-list-card').innerText.includes('Homework List (2)'), null, { timeout: 5000 });
    passCheck('Admin filters (subject + date range) filter homework accurately');

    // Copy for WhatsApp group
    await aPage.selectOption('#hw-wa-copy-class', '5::a');
    await aPage.click('#hw-btn-copy-whatsapp');
    await aPage.waitForSelector('#hw-wa-preview-box', { timeout: 5000 });
    const waText = await aPage.inputValue('#hw-wa-preview-box');
    assert(
      waText.includes('Greenwood V102 Test Academy') &&
      waText.includes('Class 5') &&
      waText.includes('Mathematics') &&
      waText.includes('Attachment in Pitthu Parent Portal') &&
      !waText.includes('Aarav') && !waText.includes('9876543210'),
      `Copy for WhatsApp group generates clean text with attachment note & zero PII (${waText.replace(/\n/g, ' | ')})`
    );
    const notCfgVisible = await aPage.locator('#hw-wa-not-configured').count();
    assert(notCfgVisible === 1, 'Admin sees "WhatsApp not configured" indicator when unconfigured');
    await aCtx.close();

    await browser.close();
  } finally {
    await testEnv.cleanup();
    server.close();
  }

  console.log(`\nSUMMARY: ${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

function passCheck(msg) {
  console.log(`  PASS: ${msg}`);
  passed++;
}

runTests().catch(err => {
  console.error('FATAL:', err);
  process.exit(1);
});

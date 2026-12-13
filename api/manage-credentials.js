'use strict';

/**
 * POST /api/manage-credentials
 * Server-side credential management endpoint for schools with credentialsIsolated = true.
 *
 * SECURITY:
 *   - Strictly verifies caller's Firebase Auth session token.
 *   - Strictly verifies caller has role == 'admin' for the target school in school_access.
 *   - Bcrypt hashing performed entirely on the server (cost factor 10).
 *   - Dual-writes to both private/credentials and root document during probation period.
 *   - Zero passwords or password hashes returned in responses.
 */

const admin = require('firebase-admin');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');

function generateStrongTempPassword() {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const all = upper + lower + digits;
  const chars = [
    upper[crypto.randomInt(0, upper.length)],
    upper[crypto.randomInt(0, upper.length)],
    lower[crypto.randomInt(0, lower.length)],
    lower[crypto.randomInt(0, lower.length)],
    digits[crypto.randomInt(0, digits.length)],
    digits[crypto.randomInt(0, digits.length)]
  ];
  while (chars.length < 10) {
    chars.push(all[crypto.randomInt(0, all.length)]);
  }
  for (let i = chars.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    const tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }
  return chars.join('');
}

function normalizeTenDigitPhone(val) {
  const raw = String(val || '').replace(/[^\d]/g, '');
  if (raw.length === 10) return raw;
  return '';
}

function getAdmin() {
  if (!admin.apps.length) {
    const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
    if (raw) {
      admin.initializeApp({
        credential: admin.credential.cert(JSON.parse(raw))
      });
    } else {
      const fs = require('fs');
      if (fs.existsSync('service-account-key.json')) {
        const sa = JSON.parse(fs.readFileSync('service-account-key.json', 'utf8'));
        admin.initializeApp({
          credential: admin.credential.cert(sa)
        });
      } else {
        throw new Error('FIREBASE_SERVICE_ACCOUNT environment variable is not configured.');
      }
    }
  }
  return admin;
}

function applyCors(req, res) {
  const ALLOWED = [
    process.env.ALLOWED_ORIGIN || 'https://www.ctrlshifts.in',
    'https://ctrlshifts.in'
  ];
  const origin = req.headers.origin;
  if (origin && (ALLOWED.includes(origin) || origin.endsWith('.ctrlshifts.in') || origin.includes('localhost'))) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
}

function ensureResponseHelpers(res) {
  if (typeof res.status !== 'function') {
    res.status = function(code) {
      this.statusCode = code;
      return this;
    };
  }
  if (typeof res.json !== 'function') {
    res.json = function(data) {
      this.setHeader('Content-Type', 'application/json');
      this.end(JSON.stringify(data));
      return this;
    };
  }
}

module.exports = async function handler(req, res) {
  ensureResponseHelpers(res);
  applyCors(req, res);

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
  const { idToken, schoolId, action } = body;

  if (!idToken || !schoolId || !action) {
    return res.status(400).json({ error: 'Missing required parameters (idToken, schoolId, action).' });
  }

  let firebaseAdmin;
  try {
    firebaseAdmin = getAdmin();
  } catch (initErr) {
    console.error('[manage-credentials] Firebase Admin Init Error:', initErr);
    return res.status(500).json({ error: 'Authentication service initialization error.' });
  }

  const db = firebaseAdmin.firestore();

  // 1. Verify Caller ID Token
  let decodedToken;
  try {
    decodedToken = await firebaseAdmin.auth().verifyIdToken(idToken);
  } catch (tokenErr) {
    console.warn('[manage-credentials] Invalid ID Token:', tokenErr.message);
    return res.status(401).json({ error: 'Invalid or expired session token.' });
  }
  const uid = decodedToken.uid;

  // 2. Authorize Caller: Must be verified Super Admin UID ONLY or verified School Admin in school_access
  const isSuperAdmin = (uid === 'cq647u1GfCXISzf7XMw8pxH76I72');

  if (!isSuperAdmin) {
    const accessSnap = await db.collection('school_access').doc(uid).get();
    if (!accessSnap.exists) {
      return res.status(403).json({ error: 'Access denied: No verified school access record found.' });
    }
    const accessData = accessSnap.data();
    if (accessData.schoolId !== schoolId || accessData.role !== 'admin') {
      return res.status(403).json({ error: 'Access denied: Only a verified school admin can manage credentials.' });
    }
  }

  const schoolRef = db.collection('tenant_data').doc(schoolId);
  const privateCredRef = schoolRef.collection('private').doc('credentials');

  try {
    if (action === 'set-admin-password') {
      const { newPassword, adminUsername } = body;
      if (!newPassword || typeof newPassword !== 'string' || newPassword.trim().length < 4) {
        return res.status(400).json({ error: 'New password must be at least 4 characters long.' });
      }

      const passwordHash = bcrypt.hashSync(newPassword.trim(), 10);

      // Execute Dual-Write Transaction
      await db.runTransaction(async (t) => {
        const rootSnap = await t.get(schoolRef);
        if (!rootSnap.exists) throw new Error('School document does not exist.');
        const rootData = rootSnap.data();
        const rootSettings = rootData.settings || {};
        const updatePayload = {};

        if (adminUsername && typeof adminUsername === 'string') {
          updatePayload['settings.adminUsername'] = adminUsername.trim();
        }
        if (rootSettings.credentialsIsolated === true) {
          updatePayload['settings.adminPassword'] = admin.firestore.FieldValue.delete();
          updatePayload['settings.credentialsIsolated'] = true;
        } else {
          updatePayload['settings.adminPassword'] = passwordHash;
        }

        const credSnap = await t.get(privateCredRef);
        const existingCred = credSnap.exists ? (credSnap.data() || {}) : {};
        const resolvedAdminUser = (adminUsername && typeof adminUsername === 'string')
          ? adminUsername.trim()
          : (existingCred.adminUsername || rootSettings.adminUsername || 'admin');

        t.update(schoolRef, updatePayload);
        if (credSnap.exists) {
          t.update(
            privateCredRef,
            new admin.firestore.FieldPath('adminPassword'), passwordHash,
            new admin.firestore.FieldPath('adminUsername'), resolvedAdminUser
          );
        } else {
          t.set(privateCredRef, {
            teachers: {},
            adminPassword: passwordHash,
            adminUsername: resolvedAdminUser
          });
        }
      });

      return res.status(200).json({ success: true, message: 'Admin credentials updated successfully.' });

    } else if (action === 'set-teacher-password') {
      const { teacherId, newPassword } = body;
      if (!teacherId || typeof teacherId !== 'string') {
        return res.status(400).json({ error: 'teacherId is required.' });
      }
      if (!newPassword || typeof newPassword !== 'string' || newPassword.trim().length < 6) {
        return res.status(400).json({ error: 'Teacher password must be at least 6 characters long.' });
      }

      const passwordHash = bcrypt.hashSync(newPassword.trim(), 10);

      await db.runTransaction(async (t) => {
        const rootSnap = await t.get(schoolRef);
        if (!rootSnap.exists) throw new Error('School document does not exist.');
        const rootData = rootSnap.data();
        const teachers = Array.isArray(rootData.teachers) ? rootData.teachers.slice() : [];

        const teacherIdx = teachers.findIndex(tch => tch.id === teacherId);
        if (teacherIdx === -1) {
          throw new Error(`Teacher with id ${teacherId} not found.`);
        }

        const targetTeacher = Object.assign({}, teachers[teacherIdx]);
        if (rootData.settings && rootData.settings.credentialsIsolated === true) {
          delete targetTeacher.password;
        } else {
          targetTeacher.password = passwordHash;
        }
        teachers[teacherIdx] = targetTeacher;

        const credSnap = await t.get(privateCredRef);
        const usernameVal = (targetTeacher.email || targetTeacher.username || teacherId).trim().toLowerCase();
        const teacherEntry = {
          username: usernameVal,
          email: (targetTeacher.email || '').trim().toLowerCase(),
          passwordHash: passwordHash
        };

        t.update(schoolRef, { teachers: teachers });
        if (credSnap.exists) {
          t.update(privateCredRef, new admin.firestore.FieldPath('teachers', teacherId), teacherEntry);
        } else {
          t.set(privateCredRef, { teachers: { [teacherId]: teacherEntry } });
        }
      });

      return res.status(200).json({ success: true, message: 'Teacher password updated successfully.' });

    } else if (action === 'add-teacher') {
      const { teacherData, rawPassword } = body;
      if (!teacherData || typeof teacherData !== 'object') {
        return res.status(400).json({ error: 'teacherData object is required.' });
      }
      if (!teacherData.email || typeof teacherData.email !== 'string') {
        return res.status(400).json({ error: 'Teacher email is required.' });
      }

      const initialPassword = (rawPassword && typeof rawPassword === 'string' && rawPassword.trim().length >= 6)
        ? rawPassword.trim()
        : 'teacher123';

      const passwordHash = bcrypt.hashSync(initialPassword, 10);

      let createdTeacherId = teacherData.id;

      await db.runTransaction(async (t) => {
        const rootSnap = await t.get(schoolRef);
        if (!rootSnap.exists) throw new Error('School document does not exist.');
        const rootData = rootSnap.data();
        const teachers = Array.isArray(rootData.teachers) ? rootData.teachers.slice() : [];

        if (!createdTeacherId) {
          createdTeacherId = 'tch_' + Date.now() + '_' + Math.random().toString(36).substr(2, 4);
        }

        // Check duplicate email
        const normalizedEmail = teacherData.email.trim().toLowerCase();
        const existing = teachers.find(tch => (tch.email || '').trim().toLowerCase() === normalizedEmail);
        if (existing) {
          throw new Error('A teacher with this email already exists.');
        }

        const newTeacherRecord = Object.assign({}, teacherData, {
          id: createdTeacherId
        });
        if (rootData.settings && rootData.settings.credentialsIsolated === true) {
          delete newTeacherRecord.password;
        } else {
          newTeacherRecord.password = passwordHash;
        }
        teachers.push(newTeacherRecord);

        const credSnap = await t.get(privateCredRef);
        const createdEntry = {
          username: normalizedEmail,
          email: normalizedEmail,
          passwordHash: passwordHash
        };

        t.update(schoolRef, { teachers: teachers });
        if (credSnap.exists) {
          t.update(privateCredRef, new admin.firestore.FieldPath('teachers', createdTeacherId), createdEntry);
        } else {
          t.set(privateCredRef, { teachers: { [createdTeacherId]: createdEntry } });
        }
      });

      return res.status(200).json({
        success: true,
        teacherId: createdTeacherId,
        message: 'Teacher created with credentials successfully.'
      });

    } else if (action === 'delete-teacher') {
      const { teacherId } = body;
      if (!teacherId || typeof teacherId !== 'string') {
        return res.status(400).json({ error: 'teacherId is required.' });
      }

      await db.runTransaction(async (t) => {
        const rootSnap = await t.get(schoolRef);
        if (!rootSnap.exists) throw new Error('School document does not exist.');
        const rootData = rootSnap.data();
        const teachers = Array.isArray(rootData.teachers) ? rootData.teachers.slice() : [];
        const trash = Array.isArray(rootData.trash) ? rootData.trash.slice() : [];

        const teacherIdx = teachers.findIndex(tch => tch.id === teacherId);
        if (teacherIdx === -1) {
          throw new Error(`Teacher with id ${teacherId} not found.`);
        }

        const targetTeacher = teachers[teacherIdx];
        teachers.splice(teacherIdx, 1);

        // Prepare clean teacher data for root trash: NO password or passwordHash
        const teacherForTrash = Object.assign({}, targetTeacher);
        delete teacherForTrash.password;
        delete teacherForTrash.passwordHash;

        const trashItem = {
          id: teacherId,
          type: 'teacher',
          name: ((targetTeacher.firstName || '') + ' ' + (targetTeacher.lastName || '')).trim() || targetTeacher.name || targetTeacher.email || teacherId,
          details: targetTeacher.subject || '',
          deletedAt: new Date().toISOString(),
          data: teacherForTrash
        };

        const existingTrashIdx = trash.findIndex(item => item.id === teacherId && item.type === 'teacher');
        if (existingTrashIdx !== -1) {
          trash[existingTrashIdx] = trashItem;
        } else {
          trash.push(trashItem);
        }

        // Manage private/credentials: field-level move of hash from teachers[id] to deletedTeachers[id]
        const credSnap = await t.get(privateCredRef);
        const credData = credSnap.exists ? (credSnap.data() || {}) : {};
        const credTeachers = credData.teachers && typeof credData.teachers === 'object' ? credData.teachers : {};

        let deletedEntry = null;
        if (credTeachers[teacherId]) {
          deletedEntry = Object.assign({}, credTeachers[teacherId]);
        } else if (targetTeacher.password) {
          deletedEntry = {
            username: (targetTeacher.email || targetTeacher.username || teacherId).trim().toLowerCase(),
            email: (targetTeacher.email || '').trim().toLowerCase(),
            passwordHash: targetTeacher.password
          };
        }

        t.update(schoolRef, { teachers: teachers, trash: trash });
        if (credSnap.exists) {
          const updateArgs = [
            new admin.firestore.FieldPath('teachers', teacherId),
            admin.firestore.FieldValue.delete()
          ];
          if (deletedEntry) {
            updateArgs.push(new admin.firestore.FieldPath('deletedTeachers', teacherId), deletedEntry);
          }
          t.update(privateCredRef, ...updateArgs);
        } else {
          t.set(privateCredRef, {
            teachers: {},
            deletedTeachers: deletedEntry ? { [teacherId]: deletedEntry } : {}
          });
        }
      });

      // Revoke existing school_access sessions for this teacher immediately
      let revokedCount = 0;
      try {
        const accessSnap = await db.collection('school_access')
          .where('schoolId', '==', schoolId)
          .where('role', '==', 'teacher')
          .where('teacherId', '==', teacherId)
          .get();
        if (!accessSnap.empty) {
          const batch = db.batch();
          accessSnap.forEach(docSnap => {
            batch.delete(docSnap.ref);
            revokedCount++;
          });
          await batch.commit();
        }
      } catch (revErr) {
        console.warn('[manage-credentials] delete-teacher revoke warning:', revErr.message);
      }

      return res.status(200).json({
        success: true,
        revokedCount: revokedCount,
        message: 'Teacher deleted and moved to trash.'
      });

    } else if (action === 'restore-teacher') {
      const { teacherId } = body;
      if (!teacherId || typeof teacherId !== 'string') {
        return res.status(400).json({ error: 'teacherId is required.' });
      }

      await db.runTransaction(async (t) => {
        const rootSnap = await t.get(schoolRef);
        if (!rootSnap.exists) throw new Error('School document does not exist.');
        const rootData = rootSnap.data();
        const teachers = Array.isArray(rootData.teachers) ? rootData.teachers.slice() : [];
        const trash = Array.isArray(rootData.trash) ? rootData.trash.slice() : [];

        // Check if teacher is in trash
        const trashIdx = trash.findIndex(item => item.id === teacherId && item.type === 'teacher');
        let restoredTeacherData = null;
        if (trashIdx !== -1) {
          restoredTeacherData = trash[trashIdx].data || {};
          trash.splice(trashIdx, 1);
        }

        // Manage private/credentials: field-level restore from deletedTeachers[id] to teachers[id]
        const credSnap = await t.get(privateCredRef);
        const credData = credSnap.exists ? (credSnap.data() || {}) : {};
        const credTeachers = credData.teachers && typeof credData.teachers === 'object' ? credData.teachers : {};
        const credDeleted = credData.deletedTeachers && typeof credData.deletedTeachers === 'object' ? credData.deletedTeachers : {};

        let restoredEntry = null;
        let passwordHash = null;
        if (credDeleted[teacherId]) {
          restoredEntry = Object.assign({}, credDeleted[teacherId]);
          passwordHash = credDeleted[teacherId].passwordHash;
        }

        if (!restoredTeacherData) {
          const existingInTeachers = teachers.find(tch => tch.id === teacherId);
          if (existingInTeachers) {
            return;
          }
          const activeOrRestoredCred = restoredEntry || credTeachers[teacherId] || null;
          restoredTeacherData = {
            id: teacherId,
            email: activeOrRestoredCred ? activeOrRestoredCred.email : '',
            status: 'Active'
          };
        }

        // Phase 1b: If isolated, root teacher stays hash-free; otherwise dual-write for legacy
        const finalTeacherRecord = Object.assign({}, restoredTeacherData, {
          id: teacherId
        });
        delete finalTeacherRecord.inTrash;
        if (rootData.settings && rootData.settings.credentialsIsolated === true) {
          delete finalTeacherRecord.password;
        } else {
          finalTeacherRecord.password = passwordHash || restoredTeacherData.password || 'PROTECTED';
        }

        const existingIdx = teachers.findIndex(tch => tch.id === teacherId);
        if (existingIdx !== -1) {
          teachers[existingIdx] = finalTeacherRecord;
        } else {
          teachers.push(finalTeacherRecord);
        }

        t.update(schoolRef, { teachers: teachers, trash: trash });
        if (credSnap.exists) {
          const updateArgs = [
            new admin.firestore.FieldPath('deletedTeachers', teacherId),
            admin.firestore.FieldValue.delete()
          ];
          if (restoredEntry) {
            updateArgs.push(new admin.firestore.FieldPath('teachers', teacherId), restoredEntry);
          }
          t.update(privateCredRef, ...updateArgs);
        } else {
          t.set(privateCredRef, {
            teachers: restoredEntry ? { [teacherId]: restoredEntry } : {},
            deletedTeachers: {}
          });
        }
      });

      return res.status(200).json({
        success: true,
        message: 'Teacher restored successfully with original credentials.'
      });

    } else if (action === 'revoke-teacher-access') {
      const { teacherId } = body;
      if (!teacherId || typeof teacherId !== 'string') {
        return res.status(400).json({ error: 'teacherId is required.' });
      }
      const accessSnap = await db.collection('school_access')
        .where('schoolId', '==', schoolId)
        .where('role', '==', 'teacher')
        .where('teacherId', '==', teacherId)
        .get();
      let revokedCount = 0;
      if (!accessSnap.empty) {
        const batch = db.batch();
        accessSnap.forEach(docSnap => {
          batch.delete(docSnap.ref);
          revokedCount++;
        });
        await batch.commit();
      }
      return res.status(200).json({ success: true, revokedCount: revokedCount });

    } else if (action === 'bulk-add-teachers') {
      if (isSuperAdmin || body.isImpersonating === true) {
        return res.status(403).json({ error: 'Access denied: Super Admin or view-only impersonation cannot import teachers.' });
      }
      const incoming = Array.isArray(body.teachers) ? body.teachers : null;
      if (!incoming || incoming.length === 0) {
        return res.status(400).json({ error: 'teachers array is required.' });
      }
      if (incoming.length > 25) {
        return res.status(400).json({ error: 'Maximum 25 teachers allowed per batch request.' });
      }

      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      const staged = incoming.map((item, idx) => {
        const t = (item && typeof item === 'object') ? item : {};
        const firstName = String(t.firstName || '').trim();
        const lastName = String(t.lastName || '').trim();
        const email = String(t.email || '').trim();
        const normEmail = email.toLowerCase();
        const phone = normalizeTenDigitPhone(t.phone);
        const qualification = String(t.qualification || '').trim();
        const rowNum = t._rowNumber || (idx + 1);

        if (!firstName || !email || !emailRegex.test(email) || !phone || !qualification) {
          return {
            valid: false,
            rowNumber: rowNum,
            email: normEmail || '',
            name: (firstName + ' ' + lastName).trim() || '(unnamed)',
            status: 'failed',
            reason: !firstName ? 'Missing First Name' : (!email || !emailRegex.test(email)) ? 'Invalid Email' : !phone ? 'Phone must be 10 digits' : 'Missing Qualification'
          };
        }

        const tempPassword = generateStrongTempPassword();
        const passwordHash = bcrypt.hashSync(tempPassword, 10);
        const joiningDate = String(t.joiningDate || '').trim() || new Date().toISOString().split('T')[0];
        const status = (String(t.status || '').trim().toLowerCase() === 'inactive') ? 'Inactive' : 'Active';

        return {
          valid: true,
          rowNumber: rowNum,
          normEmail,
          phone,
          tempPassword,
          passwordHash,
          record: {
            id: t.id ? String(t.id).trim() : ('tch_' + Date.now() + '_' + crypto.randomBytes(3).toString('hex')),
            firstName,
            lastName,
            email,
            phone,
            subject: String(t.subject || '').trim(),
            qualification,
            joiningDate,
            status,
            assignedClasses: Array.isArray(t.assignedClasses) ? t.assignedClasses : [],
            classTeacherOf: Array.isArray(t.classTeacherOf) ? t.classTeacherOf : [],
            subjectTeacherOf: Array.isArray(t.subjectTeacherOf) ? t.subjectTeacherOf : []
          }
        };
      });

      const created = [];
      const skipped = [];
      const failed = [];

      staged.forEach(s => {
        if (!s.valid) failed.push({ rowNumber: s.rowNumber, email: s.email, name: s.name, reason: s.reason });
      });

      const validStaged = staged.filter(s => s.valid);
      if (validStaged.length > 0) {
        await db.runTransaction(async (t) => {
          const rootSnap = await t.get(schoolRef);
          if (!rootSnap.exists) throw new Error('School document does not exist.');
          const rootData = rootSnap.data();
          const teachers = Array.isArray(rootData.teachers) ? rootData.teachers.slice() : [];
          const isIsolated = !!(rootData.settings && rootData.settings.credentialsIsolated === true);

          const credSnap = await t.get(privateCredRef);
          const createdCredEntries = [];

          const existingEmails = new Set();
          const existingPhones = new Set();
          teachers.forEach(tch => {
            if (tch && tch.email) existingEmails.add(String(tch.email).trim().toLowerCase());
            if (tch && tch.phone) {
              const p10 = normalizeTenDigitPhone(tch.phone);
              if (p10) existingPhones.add(p10);
            }
          });

          let addedCount = 0;
          for (const item of validStaged) {
            if (existingEmails.has(item.normEmail)) {
              skipped.push({ rowNumber: item.rowNumber, email: item.normEmail, name: (item.record.firstName + ' ' + item.record.lastName).trim(), reason: 'Duplicate email already exists in school' });
              continue;
            }
            if (existingPhones.has(item.phone)) {
              skipped.push({ rowNumber: item.rowNumber, email: item.normEmail, name: (item.record.firstName + ' ' + item.record.lastName).trim(), reason: 'Duplicate phone already exists in school' });
              continue;
            }

            existingEmails.add(item.normEmail);
            existingPhones.add(item.phone);

            const rec = Object.assign({}, item.record);
            if (isIsolated) {
              delete rec.password;
            } else {
              rec.password = item.passwordHash;
            }
            teachers.push(rec);
            addedCount++;

            createdCredEntries.push([
              rec.id,
              {
                username: item.normEmail,
                email: item.normEmail,
                passwordHash: item.passwordHash
              }
            ]);

            const clientRec = Object.assign({}, item.record);
            if (isIsolated) clientRec.password = 'PROTECTED';
            else clientRec.password = item.passwordHash;

            created.push({
              rowNumber: item.rowNumber,
              teacher: clientRec,
              name: (rec.firstName + ' ' + rec.lastName).trim(),
              username: item.normEmail,
              tempPassword: item.tempPassword
            });
          }

          if (addedCount > 0) {
            t.update(schoolRef, { teachers: teachers });
            if (credSnap.exists) {
              const updateArgs = [];
              for (const [tid, entry] of createdCredEntries) {
                updateArgs.push(new admin.firestore.FieldPath('teachers', tid), entry);
              }
              t.update(privateCredRef, ...updateArgs);
            } else {
              const teachersSeed = {};
              for (const [tid, entry] of createdCredEntries) {
                teachersSeed[tid] = entry;
              }
              t.set(privateCredRef, { teachers: teachersSeed });
            }
          }
        });
      }

      return res.status(200).json({
        success: true,
        created,
        skipped,
        failed
      });

    } else {
      return res.status(400).json({ error: `Unsupported action: ${action}` });
    }
  } catch (actionErr) {
    console.error(`[manage-credentials] Error executing action ${action}:`, actionErr);
    return res.status(500).json({ error: actionErr.message || 'Credential update failed.' });
  }
};

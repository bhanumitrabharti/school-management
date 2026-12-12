'use strict';

const crypto = require('crypto');
const { getFirebaseAdmin, getDb } = require('../firebase-admin');
const { authenticateParentRequest, hashString } = require('./auth');
const PitthuFeeLedger = require('../../../js/fee-ledger-core');

const MAX_PROOF_BYTES = 1024 * 1024; // 1 MB
const MAX_PENDING_PER_CHILD = 5;
const RATE_LIMIT_MAX_PER_HOUR = 10;
const RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000;

function getBucketName() {
  return process.env.FIREBASE_STORAGE_BUCKET || 'ctrl-shift-solutions.firebasestorage.app';
}

/**
 * Load all fee transactions for a school matching the Admin app's exact sources:
 * root `fees` array merged with `fees_years/{yr}/months/{mo}` and un-sharded `fees_years/{yr}`.
 */
async function loadSchoolFeesTransactions(db, schoolId, schoolData) {
  const byId = new Map();
  const ordered = [];

  const upsert = (t) => {
    if (!t || typeof t !== 'object') return;
    if (t.id) {
      if (byId.has(t.id)) {
        const idx = ordered.findIndex(x => x && x.id === t.id);
        if (idx !== -1) ordered[idx] = t;
      } else {
        ordered.push(t);
      }
      byId.set(t.id, t);
    } else {
      ordered.push(t);
    }
  };

  if (Array.isArray(schoolData && schoolData.fees)) {
    schoolData.fees.forEach(upsert);
  }

  // Discover all fee year folders (handles virtual parent docs with months subcollection)
  const yearsSet = new Set();
  const currentYr = new Date().getFullYear();
  yearsSet.add(String(currentYr));
  yearsSet.add(String(currentYr - 1));

  try {
    const yearRefs = await db.collection('tenant_data').doc(schoolId).collection('fees_years').listDocuments();
    yearRefs.forEach(ref => {
      if (ref && ref.id) yearsSet.add(String(ref.id));
    });
  } catch (_) {}

  for (const yr of yearsSet) {
    const yrRef = db.collection('tenant_data').doc(schoolId).collection('fees_years').doc(yr);
    try {
      const monthsSnap = await yrRef.collection('months').get();
      if (monthsSnap && !monthsSnap.empty) {
        monthsSnap.forEach(docSnap => {
          const data = docSnap.data() || {};
          if (Array.isArray(data.transactions)) {
            data.transactions.forEach(upsert);
          }
        });
        continue;
      }
    } catch (_) {}

    try {
      const legacyYrSnap = await yrRef.get();
      if (legacyYrSnap && legacyYrSnap.exists) {
        const legData = legacyYrSnap.data() || {};
        if (Array.isArray(legData.transactions)) {
          legData.transactions.forEach(upsert);
        }
      }
    } catch (_) {}
  }

  return ordered;
}

function buildHeadNameMap(settings) {
  const heads = PitthuFeeLedger.getActiveFeeHeads(settings, (settings && settings.feeHeads) || [], true);
  const map = new Map();
  heads.forEach(h => {
    if (h && h.id) map.set(h.id, h.name || h.id);
  });
  return map;
}

function summarizeParentFees(student, schoolId, schoolData, allFeesList, todayStr) {
  const settings = (schoolData && schoolData.settings) || {};
  const studentId = student.id;
  const studentFees = (allFeesList || []).filter(f => f && f.studentId === studentId);

  const studentObj = Object.assign({}, student, {
    name: student.name || ((student.firstName || '') + ' ' + (student.lastName || '')).trim()
  });

  const stats = PitthuFeeLedger.getStudentFeeStats(studentObj, [studentObj], studentFees, settings, todayStr);
  const unpaidDues = PitthuFeeLedger.getStudentUnpaidDues(studentId, studentFees, settings, todayStr);
  const ledger = PitthuFeeLedger.getStudentLedger(studentId, studentFees, settings, todayStr, studentObj);
  const headMap = buildHeadNameMap(settings);

  const totalDueNow = Number(stats.outstanding || 0);
  const overdue = unpaidDues
    .filter(d => d.isOverdue)
    .reduce((sum, d) => sum + Number(d.remaining || 0), 0);

  const sessionRange = PitthuFeeLedger.getSessionDateRange(settings, todayStr);
  const paidThisSession = studentFees
    .filter(f => {
      if (!f || f.type !== 'payment' || f.isVoided || f.isReversal) return false;
      const d = String(f.date || (f.timestamp ? String(f.timestamp).slice(0, 10) : ''));
      if (!d) return false;
      return d >= sessionRange.startDate && d <= sessionRange.endDate;
    })
    .reduce((sum, p) => sum + Number(p.amount || 0), 0);

  const dueList = unpaidDues.map(d => ({
    id: d.id,
    feeHeadId: d.feeHeadId,
    feeHeadName: headMap.get(d.feeHeadId) || d.description || 'Charge',
    description: d.description || headMap.get(d.feeHeadId) || 'Charge',
    amount: Number(d.amount || 0),
    remaining: Number(d.remaining || 0),
    feeMonth: d.feeMonth || '',
    feeMonthFormatted: d.feeMonthFormatted || '',
    billingDate: d.billingDate || '',
    dueDate: d.dueDate || '',
    isOverdue: !!d.isOverdue,
    isPartiallyPaid: !!d.isPartiallyPaid
  }));

  const recentPayments = (ledger.transactions || [])
    .filter(t => t && t.type === 'payment' && !t.isReversal)
    .slice()
    .sort((a, b) => {
      const da = String(b.timestamp || b.date || '');
      const db = String(a.timestamp || a.date || '');
      return da.localeCompare(db);
    })
    .slice(0, 20)
    .map(t => ({
      id: t.id,
      date: t.date || '',
      timestamp: t.timestamp || null,
      receiptNo: PitthuFeeLedger.getReceiptNumber(t, settings, schoolId),
      amount: Number(t.amount || 0),
      discount: Number(t.discount || 0),
      grossAmount: Number(t.grossAmount || (Number(t.amount || 0) + Number(t.discount || 0))),
      mode: t.mode || 'Cash',
      remarks: t.remarks || '',
      isVoided: !!t.isVoided,
      voidReason: t.voidReason || null,
      allocations: t.allocations || null,
      balanceAfter: t.balance,
      receiptHTML: PitthuFeeLedger.generateFeeReceiptHTML(t, studentObj, t.balance, true, settings, schoolId)
    }));

  return {
    summary: {
      totalDueNow,
      overdue,
      paidThisSession,
      totalPaidAllTime: Number(stats.totalPaid || 0),
      totalDuesCharged: Number(stats.totalDues || 0),
      totalDiscount: Number(stats.totalDiscount || 0),
      balance: totalDueNow,
      sessionRange
    },
    dueList,
    recentPayments
  };
}

function validateProofPayload(proof) {
  if (!proof) return { ok: true, buffer: null };
  const allowedMimes = {
    'image/jpeg': '.jpg',
    'image/jpg': '.jpg',
    'image/png': '.png',
    'application/pdf': '.pdf'
  };

  let mimeType = String(proof.mimeType || '').trim().toLowerCase();
  let rawB64 = String(proof.base64Data || proof.dataUrl || '').trim();
  const dataUrlMatch = rawB64.match(/^data:([^;]+);base64,(.+)$/i);
  if (dataUrlMatch) {
    if (!mimeType) mimeType = String(dataUrlMatch[1] || '').toLowerCase();
    rawB64 = dataUrlMatch[2];
  }

  if (mimeType === 'image/jpg') mimeType = 'image/jpeg';
  const ext = allowedMimes[mimeType];
  if (!ext) {
    return { ok: false, error: 'Unsupported proof file type. Allowed: JPG, PNG, PDF.' };
  }

  if (!rawB64) {
    return { ok: false, error: 'Uploaded proof file is empty.' };
  }

  let buffer;
  try {
    buffer = Buffer.from(rawB64, 'base64');
  } catch (_) {
    return { ok: false, error: 'Invalid base64 encoding for proof file.' };
  }

  if (!buffer || buffer.length === 0) {
    return { ok: false, error: 'Uploaded proof file is empty.' };
  }
  if (buffer.length > MAX_PROOF_BYTES) {
    return { ok: false, error: 'Proof file exceeds maximum size of 1 MB.' };
  }

  // Magic-byte verification
  if (mimeType === 'image/jpeg' && !(buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff)) {
    return { ok: false, error: 'File content does not match JPEG image format.' };
  }
  if (mimeType === 'image/png' && !(buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47)) {
    return { ok: false, error: 'File content does not match PNG image format.' };
  }
  if (mimeType === 'application/pdf' && buffer.slice(0, 4).toString('ascii') !== '%PDF') {
    return { ok: false, error: 'File content does not match PDF document format.' };
  }

  return { ok: true, buffer, mimeType, ext };
}

/**
 * GET/POST /api/parents?action=fees
 * Read-only fees summary, itemized unpaid dues, last 20 payments + receipts, UPI settings, and submission statuses.
 */
async function handleFees(req, res) {
  const auth = await authenticateParentRequest(req, res, 'fees');
  if (!auth.authorized) return;

  const { schoolId, studentId, student, portalConfig } = auth;
  const db = getDb();

  try {
    const schoolSnap = await db.collection('tenant_data').doc(schoolId).get();
    if (!schoolSnap.exists) {
      return res.status(404).json({ error: 'School record not found.' });
    }
    const schoolData = schoolSnap.data() || {};
    const settings = schoolData.settings || {};
    const allFeesList = await loadSchoolFeesTransactions(db, schoolId, schoolData);
    const todayStr = new Date().toISOString().split('T')[0];

    const computed = summarizeParentFees(student, schoolId, schoolData, allFeesList, todayStr);

    // Fetch existing submissions for this child (without needing composite index)
    let submissions = [];
    try {
      const subSnap = await db.collection('tenant_data').doc(schoolId)
        .collection('payment_submissions')
        .where('studentId', '==', studentId)
        .get();
      subSnap.forEach(docSnap => {
        const d = docSnap.data() || {};
        submissions.push({
          id: docSnap.id,
          studentId: d.studentId,
          amount: Number(d.amount || 0),
          utr: d.utr || '',
          paidOn: d.paidOn || '',
          hasProof: Boolean(d.proofPath),
          proofFileName: d.proofFileName || '',
          status: d.status || 'pending',
          createdAt: d.createdAt || '',
          reviewedAt: d.reviewedAt || null,
          rejectReason: d.rejectReason || null,
          txnId: d.txnId || null,
          receiptNo: d.receiptNo || null
        });
      });
      submissions.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    } catch (subErr) {
      console.warn('[api/parents/fees] payment_submissions read warning:', subErr && subErr.message);
    }

    const upiId = String(settings.upiId || (settings.schoolInfo && settings.schoolInfo.upiId) || '').trim();
    const schoolName = settings.schoolName || (settings.schoolInfo && settings.schoolInfo.name) || schoolData.school_name || portalConfig.schoolName || schoolId;
    const admNo = student.admissionNumber || student.admissionNo || student.scholarNumber || student.rollNumber || student.id;
    const childFirstName = (student.firstName || (student.name ? String(student.name).split(/\s+/)[0] : '') || 'Student').trim();

    return res.status(200).json({
      success: true,
      schoolId,
      schoolName,
      studentId,
      student: {
        id: studentId,
        name: student.name || `${student.firstName || ''} ${student.lastName || ''}`.trim(),
        firstName: childFirstName,
        class: student.class || '',
        section: student.section || '',
        admissionNumber: admNo
      },
      summary: computed.summary,
      dueList: computed.dueList,
      recentPayments: computed.recentPayments,
      upi: {
        enabled: Boolean(upiId),
        upiId: upiId,
        schoolName,
        defaultNote: `${admNo} ${childFirstName}`.trim()
      },
      submissions
    });
  } catch (err) {
    console.error('[api/parents/fees] handleFees error:', err);
    return res.status(500).json({ error: 'Unable to load student fee details at the moment.' });
  }
}

/**
 * POST /api/parents?action=submit-payment
 * Submits UPI payment proof & UTR to `tenant_data/{schoolId}/payment_submissions/{id}`.
 * NEVER writes to fees_years, counters, fee_activity_logs, or accounts.
 */
async function handleSubmitPayment(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  const auth = await authenticateParentRequest(req, res, 'fees');
  if (!auth.authorized) return;

  const { schoolId, studentId, student, emailNorm } = auth;
  const adminSdk = getFirebaseAdmin();
  const db = getDb();
  const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});

  // 1. Validate inputs
  const amountRaw = Number(body.amount);
  const amount = Math.round(amountRaw * 100) / 100;
  if (!Number.isFinite(amount) || amount <= 0) {
    return res.status(400).json({ error: 'Please enter a valid payment amount greater than 0.' });
  }

  const utrRaw = String(body.utr || '').trim().toUpperCase();
  if (!/^[A-Z0-9]{6,22}$/.test(utrRaw)) {
    return res.status(400).json({ error: 'UTR / Transaction ID must be 6 to 22 alphanumeric characters.' });
  }

  const paidOn = String(body.paidOn || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(paidOn)) {
    return res.status(400).json({ error: 'Please enter a valid payment date (YYYY-MM-DD).' });
  }
  const paidDateObj = new Date(paidOn + 'T00:00:00Z');
  if (isNaN(paidDateObj.getTime())) {
    return res.status(400).json({ error: 'Invalid payment date.' });
  }
  const maxFutureMs = Date.now() + (36 * 60 * 60 * 1000);
  if (paidDateObj.getTime() > maxFutureMs) {
    return res.status(400).json({ error: 'Payment date cannot be in the future.' });
  }

  const proofCheck = validateProofPayload(body.proof || null);
  if (!proofCheck.ok) {
    return res.status(400).json({ error: proofCheck.error });
  }

  try {
    // 2. Assert school has UPI enabled and verify amount <= 2x current due
    const schoolSnap = await db.collection('tenant_data').doc(schoolId).get();
    if (!schoolSnap.exists) {
      return res.status(404).json({ error: 'School record not found.' });
    }
    const schoolData = schoolSnap.data() || {};
    const settings = schoolData.settings || {};
    const upiId = String(settings.upiId || (settings.schoolInfo && settings.schoolInfo.upiId) || '').trim();
    if (!upiId) {
      return res.status(400).json({ error: 'UPI payment is not configured for this school.' });
    }

    const allFeesList = await loadSchoolFeesTransactions(db, schoolId, schoolData);
    const studentFees = allFeesList.filter(f => f && f.studentId === studentId);
    const stats = PitthuFeeLedger.getStudentFeeStats(student, [student], studentFees, settings);
    const currentDue = Number(stats.outstanding || 0);

    if (currentDue <= 0) {
      return res.status(400).json({ error: 'No outstanding fees due for this student.' });
    }
    if (amount > currentDue * 2) {
      return res.status(400).json({
        error: `Submitted amount (₹${amount.toLocaleString('en-IN')}) exceeds the maximum limit of 2x current due (₹${(currentDue * 2).toLocaleString('en-IN')}).`
      });
    }

    // 3. Per-parent hourly rate limit (10 submissions / hour)
    const rateRef = db.collection('tenant_data').doc(schoolId)
      .collection('parent_payment_ratelimits').doc(hashString(emailNorm));
    const nowMs = Date.now();
    const rateAllowed = await db.runTransaction(async (tx) => {
      const snap = await tx.get(rateRef);
      const data = snap.exists ? (snap.data() || {}) : {};
      const timestamps = Array.isArray(data.timestamps)
        ? data.timestamps.filter(ts => typeof ts === 'number' && (nowMs - ts) < RATE_LIMIT_WINDOW_MS)
        : [];
      if (timestamps.length >= RATE_LIMIT_MAX_PER_HOUR) {
        return false;
      }
      timestamps.push(nowMs);
      tx.set(rateRef, {
        timestamps,
        updatedAt: new Date(nowMs).toISOString()
      });
      return true;
    });

    if (!rateAllowed) {
      return res.status(429).json({ error: 'Too many payment submissions. Maximum 10 submissions per hour allowed.' });
    }

    // 4. Generate submissionId and upload proof file (if present) using Admin SDK
    const submissionId = 'psub_' + crypto.randomUUID().replace(/-/g, '').slice(0, 16);
    let proofPath = null;
    let proofToken = null;
    let proofFileName = null;

    if (proofCheck.buffer) {
      proofPath = `tenant_uploads/${schoolId}/payment_proofs/${submissionId}${proofCheck.ext}`;
      proofToken = crypto.randomUUID();
      proofFileName = String((body.proof && body.proof.fileName) || `proof${proofCheck.ext}`).replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80);
      const bucket = adminSdk.storage().bucket(getBucketName());
      await bucket.file(proofPath).save(proofCheck.buffer, {
        resumable: false,
        metadata: {
          contentType: proofCheck.mimeType,
          metadata: {
            firebaseStorageDownloadTokens: proofToken,
            schoolId,
            studentId,
            submissionId
          }
        }
      });
    }

    // 5. Atomic check (duplicate UTR + max 5 pending per child) & create submission
    const collRef = db.collection('tenant_data').doc(schoolId).collection('payment_submissions');
    const subRef = collRef.doc(submissionId);
    const nowIso = new Date().toISOString();
    const studentName = (student.name || `${student.firstName || ''} ${student.lastName || ''}`.trim() || 'Student').trim();
    const classSec = `${student.class || ''}${student.section ? '-' + student.section : ''}`;

    try {
      await db.runTransaction(async (tx) => {
        const dupSnap = await tx.get(collRef.where('utr', '==', utrRaw));
        let hasActiveDup = false;
        dupSnap.forEach(docSnap => {
          const st = docSnap.data() && docSnap.data().status;
          if (st === 'pending' || st === 'approved') {
            hasActiveDup = true;
          }
        });
        if (hasActiveDup) {
          const err = new Error('DUPLICATE_UTR');
          err.httpStatus = 409;
          throw err;
        }

        const pendSnap = await tx.get(
          collRef.where('studentId', '==', studentId).where('status', '==', 'pending')
        );
        if (pendSnap.size >= MAX_PENDING_PER_CHILD) {
          const err = new Error('MAX_PENDING_REACHED');
          err.httpStatus = 400;
          throw err;
        }

        tx.set(subRef, {
          id: submissionId,
          schoolId,
          studentId,
          studentName,
          className: classSec,
          parentEmail: emailNorm,
          parentUid: `parent_${hashString(emailNorm).slice(0, 24)}`,
          amount,
          utr: utrRaw,
          paidOn,
          proofPath,
          proofMimeType: proofCheck.mimeType || null,
          proofFileName: proofFileName || null,
          proofToken: proofToken || null,
          status: 'pending',
          createdAt: nowIso,
          reviewedBy: null,
          reviewedAt: null,
          rejectReason: null,
          txnId: null,
          receiptNo: null
        });
      });
    } catch (txErr) {
      // Cleanup uploaded Storage file if Firestore transaction rejected
      if (proofPath) {
        try {
          await adminSdk.storage().bucket(getBucketName()).file(proofPath).delete({ ignoreNotFound: true });
        } catch (_) {}
      }
      if (txErr && txErr.message === 'DUPLICATE_UTR') {
        return res.status(409).json({ error: 'This UTR / Transaction ID has already been submitted for verification.' });
      }
      if (txErr && txErr.message === 'MAX_PENDING_REACHED') {
        return res.status(400).json({ error: `Maximum ${MAX_PENDING_PER_CHILD} pending submissions allowed per child. Please wait for verification.` });
      }
      throw txErr;
    }

    // 6. Best-effort admin in-app notification
    try {
      const notifId = `notif_${submissionId}`;
      await db.collection('tenant_data').doc(schoolId).collection('notifications').doc(notifId).set({
        id: notifId,
        type: 'payment_submission',
        title: 'New UPI Payment Submission',
        message: `${studentName} (${classSec}) submitted ₹${amount.toLocaleString('en-IN')} via UPI (UTR: ${utrRaw}).`,
        studentId,
        submissionId,
        timestamp: nowIso,
        read: false
      });
    } catch (notifErr) {
      console.warn('[api/parents/fees] Notification write warning:', notifErr && notifErr.message);
    }

    return res.status(200).json({
      success: true,
      submission: {
        id: submissionId,
        studentId,
        amount,
        utr: utrRaw,
        paidOn,
        hasProof: Boolean(proofPath),
        proofFileName: proofFileName || null,
        status: 'pending',
        createdAt: nowIso
      }
    });
  } catch (err) {
    console.error('[api/parents/fees] handleSubmitPayment error:', err);
    return res.status(500).json({ error: 'Failed to submit payment proof. Please try again.' });
  }
}

/**
 * POST /api/parents?action=admin-proof-url
 * Verifies a school ADMIN Firebase ID Token (never teacher, parent, or impersonator)
 * and returns a signed URL (or emulator download URL) for the submission's payment proof.
 */
async function handleAdminProofUrl(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  const adminSdk = getFirebaseAdmin();
  const db = getDb();
  const authHeader = req.headers && req.headers.authorization;
  const idToken = authHeader && authHeader.startsWith('Bearer ') ? authHeader.substring(7) : null;
  if (!idToken) {
    return res.status(401).json({ error: 'Authentication required.' });
  }

  let decoded;
  try {
    decoded = await adminSdk.auth().verifyIdToken(idToken);
  } catch (_) {
    return res.status(401).json({ error: 'Invalid or expired admin session.' });
  }

  if (!decoded || !decoded.uid || String(decoded.uid).startsWith('parent_')) {
    return res.status(403).json({ error: 'Forbidden: School admin access required.' });
  }

  const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
  const schoolId = String(body.schoolId || '').trim();
  const submissionId = String(body.submissionId || '').trim();
  if (!schoolId || !submissionId) {
    return res.status(400).json({ error: 'schoolId and submissionId are required.' });
  }

  // Strictly require school_access/{uid}.role === 'admin' (blocks teachers & SA UID)
  const accessSnap = await db.collection('school_access').doc(decoded.uid).get();
  if (!accessSnap.exists) {
    return res.status(403).json({ error: 'Forbidden: School admin access record not found.' });
  }
  const accessData = accessSnap.data() || {};
  if (accessData.schoolId !== schoolId || accessData.role !== 'admin') {
    return res.status(403).json({ error: 'Forbidden: Only this school\'s admin can view payment proofs.' });
  }

  const subSnap = await db.collection('tenant_data').doc(schoolId).collection('payment_submissions').doc(submissionId).get();
  if (!subSnap.exists) {
    return res.status(404).json({ error: 'Submission not found.' });
  }
  const subData = subSnap.data() || {};
  if (!subData.proofPath) {
    return res.status(404).json({ error: 'No proof attachment was uploaded for this submission.' });
  }

  const bucketName = getBucketName();
  const storageEmulatorHost = process.env.FIREBASE_STORAGE_EMULATOR_HOST;

  if (storageEmulatorHost) {
    const cleanHost = String(storageEmulatorHost).replace(/^https?:\/\//, '');
    const tokenParam = subData.proofToken ? `&token=${encodeURIComponent(subData.proofToken)}` : '';
    const url = `http://${cleanHost}/v0/b/${bucketName}/o/${encodeURIComponent(subData.proofPath)}?alt=media${tokenParam}`;
    return res.status(200).json({
      success: true,
      url,
      mimeType: subData.proofMimeType || 'image/jpeg',
      fileName: subData.proofFileName || 'proof'
    });
  }

  try {
    const bucket = adminSdk.storage().bucket(bucketName);
    const [signedUrl] = await bucket.file(subData.proofPath).getSignedUrl({
      version: 'v4',
      action: 'read',
      expires: Date.now() + 15 * 60 * 1000
    });
    return res.status(200).json({
      success: true,
      url: signedUrl,
      mimeType: subData.proofMimeType || 'image/jpeg',
      fileName: subData.proofFileName || 'proof'
    });
  } catch (signErr) {
    console.error('[api/parents/fees] Signed URL error:', signErr);
    return res.status(500).json({ error: 'Unable to generate temporary preview URL.' });
  }
}

module.exports = {
  handleFees,
  handleSubmitPayment,
  handleAdminProofUrl,
  summarizeParentFees,
  loadSchoolFeesTransactions
};

'use strict';

const { getFirebaseAdmin, getDb } = require('../firebase-admin');
const { authenticateParentRequest } = require('./auth');

function getBucketName() {
  return process.env.FIREBASE_STORAGE_BUCKET || 'ctrl-shift-solutions.firebasestorage.app';
}

function getIstTodayStr(nowDate = new Date()) {
  return new Date(nowDate.getTime() + 330 * 60 * 1000).toISOString().slice(0, 10);
}

function getIstOffsetDateStr(daysOffset, nowDate = new Date()) {
  const istMs = nowDate.getTime() + 330 * 60 * 1000 + daysOffset * 86400000;
  return new Date(istMs).toISOString().slice(0, 10);
}

function normClass(val) {
  return String(val || '').trim().toLowerCase().replace(/^class\s+/i, '').trim();
}

function normSection(val) {
  return String(val || '').trim().toLowerCase();
}

async function signAttachmentUrl(adminSdk, schoolId, att) {
  const cleanPath = String((att && att.path) || '').trim();
  if (!cleanPath || !cleanPath.startsWith(`tenant_uploads/${schoolId}/homework/`)) return null;

  const bucketName = getBucketName();
  const storageEmulatorHost = process.env.FIREBASE_STORAGE_EMULATOR_HOST;
  if (storageEmulatorHost) {
    const cleanHost = String(storageEmulatorHost).replace(/^https?:\/\//, '');
    const tokenParam = att.token ? `&token=${encodeURIComponent(att.token)}` : '';
    return `http://${cleanHost}/v0/b/${bucketName}/o/${encodeURIComponent(cleanPath)}?alt=media${tokenParam}`;
  }

  try {
    const bucket = adminSdk.storage().bucket(bucketName);
    const [signedUrl] = await bucket.file(cleanPath).getSignedUrl({
      version: 'v4',
      action: 'read',
      expires: Date.now() + 15 * 60 * 1000
    });
    return signedUrl;
  } catch (err) {
    console.warn('[api/parents/homework] Signed URL generation failed:', err && err.message);
    return null;
  }
}

/**
 * GET /api/parents?action=homework&schoolId=...&studentId=...
 * Read-only view of current + last 14 days active homework for the authenticated parent's linked child.
 */
async function handleHomework(req, res) {
  const authResult = await authenticateParentRequest(req, res, null);
  if (!authResult.authorized) return;

  const { schoolId, student } = authResult;
  const db = getDb();
  const adminSdk = getFirebaseAdmin();

  try {
    const tenantSnap = await db.collection('tenant_data').doc(schoolId).get();
    if (!tenantSnap.exists) {
      return res.status(404).json({ error: 'School record not found.' });
    }
    const settings = (tenantSnap.data() && tenantSnap.data().settings) || {};
    const portalSettings = settings.parentPortal || {};

    // Strictly enforce feature toggle server-side (default OFF)
    const hwEnabled = settings.homeworkEnabled === true && portalSettings.homework !== false;
    if (!hwEnabled) {
      return res.status(403).json({ error: 'The Homework module is currently disabled by the school administration.' });
    }

    const childClassNorm = normClass(student.class);
    const childSecNorm = normSection(student.section || '');
    const todayStr = getIstTodayStr();
    const minDateStr = getIstOffsetDateStr(-14);

    const hwSnap = await db.collection('tenant_data').doc(schoolId).collection('homework')
      .where('status', '==', 'active')
      .get();

    const matchingDocs = [];
    hwSnap.forEach(docSnap => {
      const d = docSnap.data() || {};
      if (normClass(d.class) !== childClassNorm) return;
      if (normSection(d.section || '') !== childSecNorm) return;
      const assignedDate = String(d.assignedDate || '').slice(0, 10);
      if (!assignedDate || assignedDate < minDateStr || assignedDate > todayStr) return;
      matchingDocs.push({ id: docSnap.id, ...d, assignedDate });
    });

    matchingDocs.sort((a, b) => {
      if (b.assignedDate !== a.assignedDate) return b.assignedDate.localeCompare(a.assignedDate);
      const ca = String(a.createdAt || '');
      const cb = String(b.createdAt || '');
      if (cb !== ca) return cb.localeCompare(ca);
      return String(a.subjectName || '').localeCompare(String(b.subjectName || ''));
    });

    // Sign attachment URLs ONLY for this child's matching homework
    const items = await Promise.all(matchingDocs.map(async (hw) => {
      const rawAtts = Array.isArray(hw.attachments) ? hw.attachments : [];
      const attachments = await Promise.all(rawAtts.slice(0, 3).map(async (att) => {
        const url = await signAttachmentUrl(adminSdk, schoolId, att);
        return {
          name: String(att.name || 'Attachment'),
          type: String(att.type || ''),
          size: Number(att.size || 0),
          url: url || null
        };
      }));
      return {
        id: hw.id,
        class: hw.class || student.class,
        section: hw.section || student.section || '',
        subjectId: hw.subjectId || '',
        subjectName: hw.subjectName || 'General',
        title: hw.title || '',
        description: hw.description || '',
        assignedDate: hw.assignedDate,
        dueDate: String(hw.dueDate || '').slice(0, 10),
        teacherName: hw.createdByName || '',
        attachments,
        createdAt: hw.createdAt || '',
        updatedAt: hw.updatedAt || ''
      };
    }));

    // Group by assignedDate descending, then subjectName ascending (preserve sort order)
    const groupMap = new Map();
    for (const item of items) {
      if (!groupMap.has(item.assignedDate)) {
        groupMap.set(item.assignedDate, []);
      }
      groupMap.get(item.assignedDate).push(item);
    }
    const groups = Array.from(groupMap.entries()).map(([date, list]) => ({
      date,
      items: list
    }));

    const todayCount = items.filter(x => x.assignedDate === todayStr).length;

    // Lightweight per-class latest marker for unread notification badge (no per-parent fan-out)
    let latestPostedAt = items.length > 0 ? (items[0].updatedAt || items[0].createdAt || items[0].assignedDate) : '';
    let latestTitle = items.length > 0 ? items[0].title : '';
    try {
      const markerKey = `${childClassNorm}__${childSecNorm}`.replace(/[^a-z0-9_-]/g, '_');
      const markerSnap = await db.collection('tenant_data').doc(schoolId).collection('homework_markers').doc(markerKey).get();
      if (markerSnap.exists) {
        const md = markerSnap.data() || {};
        if (md.latestPostedAt && String(md.latestPostedAt) >= String(latestPostedAt)) {
          latestPostedAt = String(md.latestPostedAt);
          if (md.latestTitle) latestTitle = String(md.latestTitle);
        }
      }
    } catch (_) {}

    return res.status(200).json({
      success: true,
      todayDate: todayStr,
      minDate: minDateStr,
      todayCount,
      totalCount: items.length,
      latestPostedAt,
      latestTitle,
      groups,
      items
    });
  } catch (err) {
    console.error('[api/parents/homework] Error:', err);
    return res.status(500).json({ error: 'Unable to load homework at the moment.' });
  }
}

module.exports = {
  handleHomework,
  signAttachmentUrl
};

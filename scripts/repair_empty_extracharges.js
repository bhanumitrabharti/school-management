'use strict';

/**
 * Optional one-shot repair for settings.extraCharges where it is an exact empty plain object {}.
 * Usage:
 *   node scripts/repair_empty_extracharges.js           (dry-run, read-only, default)
 *   node scripts/repair_empty_extracharges.js --apply   (takes JSON backup + SHA-256, then targeted field update)
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const admin = require('firebase-admin');

const saPath = path.resolve(__dirname, '..', 'service-account-key.json');
if (!admin.apps.length) {
  if (fs.existsSync(saPath)) {
    admin.initializeApp({ credential: admin.credential.cert(require(saPath)) });
  } else {
    admin.initializeApp({ projectId: 'ctrl-shift-solutions' });
  }
}

const db = admin.firestore();
const APPLY = process.argv.includes('--apply');

function isExactEmptyObject(val) {
  return Boolean(val && typeof val === 'object' && !Array.isArray(val) && Object.keys(val).length === 0);
}

(async () => {
  console.log('=== settings.extraCharges Empty-Object Repair ===');
  console.log('Mode:', APPLY ? 'APPLY (WITH BACKUP)' : 'DRY-RUN (READ-ONLY)');

  const schoolsSnap = await db.collection('schools').get();
  const candidates = [];

  for (const sDoc of schoolsSnap.docs) {
    const sid = sDoc.id;
    const sData = sDoc.data() || {};
    const tDoc = await db.collection('tenant_data').doc(sid).get();
    const tData = tDoc.exists ? (tDoc.data() || {}) : null;

    const sEmptyObj = !!(sData.settings && isExactEmptyObject(sData.settings.extraCharges));
    const tEmptyObj = !!(tData && tData.settings && isExactEmptyObject(tData.settings.extraCharges));

    if (sEmptyObj || tEmptyObj) {
      candidates.push({
        schoolId: sid,
        schoolName: sData.school_name || (tData && tData.settings && tData.settings.schoolName) || '',
        repairTenantDoc: tEmptyObj,
        repairSchoolDoc: sEmptyObj,
        schoolData: sData,
        tenantData: tData
      });
    }
  }

  console.log(`\nMatched ${candidates.length} school(s) with exact empty object settings.extraCharges = {}:\n`);
  for (const c of candidates) {
    console.log(` - ${c.schoolId} (${c.schoolName}): tenant_data=${c.repairTenantDoc}, schools=${c.repairSchoolDoc}`);
  }

  if (!APPLY || candidates.length === 0) {
    if (!APPLY) console.log('\nDry-run complete. Re-run with --apply only after founder approval.');
    return;
  }

  const backupDir = path.resolve(__dirname, 'backups');
  fs.mkdirSync(backupDir, { recursive: true });
  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  const backupFile = path.join(backupDir, `extracharges_repair_backup_${ts}.json`);

  const backupPayload = candidates.map(c => ({
    schoolId: c.schoolId,
    schoolsDoc: c.schoolData,
    tenantRootDoc: c.tenantData
  }));
  const backupJson = JSON.stringify(backupPayload, null, 2);
  fs.writeFileSync(backupFile, backupJson, 'utf8');
  const sha256 = crypto.createHash('sha256').update(backupJson).digest('hex');
  console.log(`\nBackup saved: ${backupFile}`);
  console.log(`Backup SHA-256: ${sha256}`);

  for (const c of candidates) {
    if (c.repairTenantDoc) {
      await db.collection('tenant_data').doc(c.schoolId).update({ 'settings.extraCharges': [] });
    }
    if (c.repairSchoolDoc) {
      await db.collection('schools').doc(c.schoolId).update({ 'settings.extraCharges': [] });
    }
    console.log(`Updated ${c.schoolId}: tenant_data=${c.repairTenantDoc}, schools=${c.repairSchoolDoc}`);
  }

  console.log('\nRepair complete.');
})().catch(err => {
  console.error('Fatal error:', err);
  process.exit(1);
});

'use strict';

/**
 * /api/referral-manager (CommonJS)
 * Super Admin endpoints to manage referral codes and generate employee-wise reports.
 */
const { getFirebaseAdmin, getDb } = require('./_lib/firebase-admin');

function applyCors(req, res) {
  const allowed = [
    'https://www.ctrlshifts.in',
    'https://ctrlshifts.in',
    'http://localhost:3000',
    'http://localhost:3106'
  ];
  const origin = req.headers.origin;
  if (origin && (allowed.includes(origin) || origin.endsWith('.ctrlshifts.in') || origin.includes('localhost'))) {
    res.setHeader('Access-Control-Allow-Origin', origin);
  } else {
    res.setHeader('Access-Control-Allow-Origin', '*');
  }
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, x-test-super-admin');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
}

module.exports = async function handler(req, res) {
  applyCors(req, res);
  if (req.method === 'OPTIONS') return res.status(200).end();

  const adm = getFirebaseAdmin();
  const db = getDb();

  // F5: Production Guard on Mock Mode
  const isProduction = process.env.VERCEL_ENV === 'production' || process.env.NODE_ENV === 'production';
  const isMock = !isProduction && process.env.MOCK_ONBOARDING_MODE === 'true';

  // Verify Super Admin token
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.substring(7) : (req.body && req.body.idToken);

  let isVerifiedSuperAdmin = false;
  if (token) {
    try {
      const decoded = await adm.auth().verifyIdToken(token);
      if (decoded.uid === 'cq647u1GfCXISzf7XMw8pxH76I72' || decoded.is_super_admin === true) {
        isVerifiedSuperAdmin = true;
      }
    } catch (e) {
      console.warn('[referral-manager] Token verify error:', e.message);
    }
  }

  // F5: Fallback ONLY for test runner in non-production mock mode
  if (isMock && req.headers['x-test-super-admin'] === 'true') {
    isVerifiedSuperAdmin = true;
  }

  if (!isVerifiedSuperAdmin) {
    return res.status(403).json({ error: 'Unauthorized. Super Admin privilege required.' });
  }

  const action = req.query.action || (req.body && req.body.action) || 'list';

  try {
    if (action === 'list') {
      const snap = await db.collection('referral_codes').get();
      const codes = [];
      snap.forEach(doc => {
        codes.push({ id: doc.id, ...doc.data() });
      });
      return res.status(200).json({ success: true, codes: codes });
    }

    if (action === 'create') {
      const forbiddenKeys = ['bankAccount', 'bank_account', 'accountNumber', 'account_number', 'ifsc', 'ifscCode', 'ifsc_code', 'cardNumber', 'card_number', 'cvv', 'upiId', 'upi_id'];
      for (const fk of forbiddenKeys) {
        if (req.body && req.body[fk] !== undefined && String(req.body[fk]).trim() !== '') {
          return res.status(400).json({ error: 'Bank/IFSC/card/UPI details must not be stored.' });
        }
      }

      const rawType = String(req.body.type || 'employee').trim().toLowerCase();
      const recType = rawType === 'partner' ? 'partner' : 'employee';
      const rawCode = (req.body.code || '').trim().toUpperCase();
      const code = recType === 'partner'
        ? rawCode.replace(/[^A-Z0-9]/g, '')
        : rawCode.replace(/[^A-Z0-9_-]/g, '');
      const notes = (req.body.notes || '').trim();

      if (recType === 'partner') {
        if (!code || code.length < 3 || code.length > 12) {
          return res.status(400).json({ error: 'Partner code must be 3 to 12 alphanumeric characters (A-Z, 0-9).' });
        }
      } else if (!code || code.length < 3 || code.length > 24) {
        return res.status(400).json({ error: 'Referral code must be 3 to 24 characters (A-Z, 0-9, _, -).' });
      }

      const existingDoc = await db.collection('referral_codes').doc(code).get();
      if (existingDoc.exists) {
        return res.status(409).json({ error: `Referral code "${code}" already exists.` });
      }

      const nowIso = new Date().toISOString();
      let record;

      if (recType === 'partner') {
        const partnerName = String(req.body.partner_name || req.body.partnerName || '').trim();
        const businessName = String(req.body.business_name || req.body.businessName || '').trim();
        const town = String(req.body.town || '').trim();
        const phone = String(req.body.phone || '').trim();
        const rateRaw = req.body.commission_rate !== undefined && req.body.commission_rate !== '' ? Number(req.body.commission_rate) : 40;
        const commissionRate = (!isNaN(rateRaw) && rateRaw >= 0 && rateRaw <= 100) ? rateRaw : 40;
        const rawMonths = req.body.commission_months;
        const parsedMonths = (rawMonths === null || rawMonths === undefined || rawMonths === '') ? null : parseInt(rawMonths, 10);
        const commissionMonths = (parsedMonths && !isNaN(parsedMonths) && parsedMonths > 0) ? parsedMonths : null;

        if (!partnerName && !businessName) {
          return res.status(400).json({ error: 'Partner name or business name is required.' });
        }

        record = {
          code: code,
          type: 'partner',
          partner_name: partnerName,
          business_name: businessName,
          employeeName: businessName || partnerName,
          town: town,
          phone: phone,
          commission_rate: commissionRate,
          commission_months: commissionMonths,
          notes: notes,
          active: true,
          usesCount: 0,
          created_at: nowIso,
          createdAt: nowIso,
          updatedAt: nowIso
        };
      } else {
        const employeeName = (req.body.employeeName || '').trim();
        const employeeId = (req.body.employeeId || '').trim();
        const department = (req.body.department || '').trim();

        if (!employeeName) {
          return res.status(400).json({ error: 'Employee name is required.' });
        }

        record = {
          code: code,
          type: 'employee',
          employeeName: employeeName,
          employeeId: employeeId,
          department: department,
          notes: notes,
          active: true,
          usesCount: 0,
          createdAt: nowIso,
          updatedAt: nowIso
        };
      }

      await db.collection('referral_codes').doc(code).set(record);
      return res.status(200).json({ success: true, code: record });
    }

    if (action === 'update_partner' || action === 'update') {
      const forbiddenKeys = ['bankAccount', 'bank_account', 'accountNumber', 'account_number', 'ifsc', 'ifscCode', 'ifsc_code', 'cardNumber', 'card_number', 'cvv', 'upiId', 'upi_id'];
      for (const fk of forbiddenKeys) {
        if (req.body && req.body[fk] !== undefined && String(req.body[fk]).trim() !== '') {
          return res.status(400).json({ error: 'Bank/IFSC/card/UPI details must not be stored.' });
        }
      }
      const code = (req.body.code || '').trim().toUpperCase();
      if (!code) return res.status(400).json({ error: 'Partner code is required.' });
      const refDoc = db.collection('referral_codes').doc(code);
      const snap = await refDoc.get();
      if (!snap.exists) return res.status(404).json({ error: `Code "${code}" not found.` });

      const rateRaw = req.body.commission_rate !== undefined && req.body.commission_rate !== '' ? Number(req.body.commission_rate) : (snap.data().commission_rate !== undefined ? snap.data().commission_rate : 40);
      const commissionRate = (!isNaN(rateRaw) && rateRaw >= 0 && rateRaw <= 100) ? rateRaw : 40;
      const rawMonths = req.body.commission_months;
      const commissionMonths = (rawMonths === null || rawMonths === '') ? null : (rawMonths !== undefined ? (parseInt(rawMonths, 10) > 0 ? parseInt(rawMonths, 10) : null) : (snap.data().commission_months || null));
      const partnerName = req.body.partner_name !== undefined ? String(req.body.partner_name).trim() : (snap.data().partner_name || '');
      const businessName = req.body.business_name !== undefined ? String(req.body.business_name).trim() : (snap.data().business_name || '');

      const patch = {
        partner_name: partnerName,
        business_name: businessName,
        employeeName: businessName || partnerName || snap.data().employeeName || code,
        town: req.body.town !== undefined ? String(req.body.town).trim() : (snap.data().town || ''),
        phone: req.body.phone !== undefined ? String(req.body.phone).trim() : (snap.data().phone || ''),
        commission_rate: commissionRate,
        commission_months: commissionMonths,
        notes: req.body.notes !== undefined ? String(req.body.notes).trim() : (snap.data().notes || ''),
        updatedAt: new Date().toISOString()
      };
      await refDoc.update(patch);
      return res.status(200).json({ success: true, code: { id: code, ...snap.data(), ...patch } });
    }

    if (action === 'toggle') {
      const code = (req.body.code || '').trim().toUpperCase();
      const active = req.body.active === true;

      await db.collection('referral_codes').doc(code).update({
        active: active,
        updatedAt: new Date().toISOString()
      });
      return res.status(200).json({ success: true, message: `Code ${code} active set to ${active}` });
    }

    if (action === 'employee_report') {
      // Aggregate registrations by referral code
      const regSnap = await db.collection('registrations').get();
      const empStats = {};

      regSnap.forEach(d => {
        const r = d.data();
        const code = r.referralCode || 'ORGANIC';
        const empName = (r.referralAttribution && r.referralAttribution.employeeName) || (code === 'ORGANIC' ? 'Self / Direct' : code);

        if (!empStats[code]) {
          empStats[code] = {
            code: code,
            employeeName: empName,
            totalStarted: 0,
            verified: 0,
            provisioned: 0,
            possibleDuplicates: 0,
            registrations: []
          };
        }

        empStats[code].totalStarted++;
        if (r.status === 'verified' || r.status === 'provisioned') empStats[code].verified++;
        if (r.status === 'provisioned') empStats[code].provisioned++;
        if (r.possibleDuplicate) empStats[code].possibleDuplicates++;

        empStats[code].registrations.push({
          regId: r.regId,
          schoolName: r.schoolName,
          subdomain: r.subdomain,
          city: r.city,
          status: r.status,
          createdAt: r.createdAt
        });
      });

      return res.status(200).json({
        success: true,
        report: Object.values(empStats)
      });
    }

    return res.status(400).json({ error: `Unknown action: ${action}` });

  } catch (err) {
    console.error('[referral-manager] Error:', err);
    return res.status(500).json({ error: 'Server error processing referral management request.' });
  }
};

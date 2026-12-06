'use strict';

/**
 * POST /api/registration-start (CommonJS)
 * Initiates self-service school onboarding: validates inputs, reserves subdomain,
 * generates 6-digit OTP, stores hashed record, and dispatches verification email.
 */
const {
  suggestAdminUsername,
  validateAdminUsername,
  validateSubdomain,
  validateSchoolName,
  validatePersonName,
  validateCity,
  validateState,
  validateEmail,
  validatePhone,
  generateOtp,
  hashOtp,
  hashPassword,
  hashIp,
  maskEmail,
  normalizeSchoolName
} = require('../validation');
const { sendOtpEmail } = require('../email');
const { sendTelegramAlert } = require('../telegram');
const { getFirebaseAdmin, getDb } = require('../firebase-admin');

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
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
}

module.exports = async function handler(req, res) {
  applyCors(req, res);
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const body = req.body || {};
  // F5: Production Guard on Mock Mode
  const isProduction = process.env.VERCEL_ENV === 'production' || process.env.NODE_ENV === 'production';
  const isMock = !isProduction && process.env.MOCK_ONBOARDING_MODE === 'true';

  // 1. Strict Input Sanitization & Validation (Defense in Depth against XSS / injection)
  const rawSchoolName = typeof body.schoolName === 'string' ? body.schoolName : '';
  const rawCity = typeof body.city === 'string' ? body.city : '';
  const rawState = typeof body.state === 'string' ? body.state : '';
  const rawAdminName = typeof body.adminName === 'string' ? body.adminName : '';
  const rawAdminEmail = typeof body.adminEmail === 'string' ? body.adminEmail : '';
  const rawAdminPhone = typeof body.adminPhone === 'string' ? body.adminPhone : '';
  const rawUsername = typeof body.adminUsername === 'string' ? body.adminUsername : '';
  const adminPassword = typeof body.adminPassword === 'string' ? body.adminPassword : '';
  const subdomain = (body.subdomain || '').trim().toLowerCase();
  const referralCode = (body.referralCode || '').trim().toUpperCase();
  const termsAccepted = body.termsAccepted === true || body.termsAccepted === 'true';
  const marketingConsent = body.marketingConsent === true || body.marketingConsent === 'true';

  // O1: Optional plan selection (informational only; all plans receive full features)
  const ALLOWED_PLANS = new Set(['starter', 'growth', 'enterprise']);
  const rawPlan = typeof body.requestedPlan === 'string' ? body.requestedPlan.trim().toLowerCase() : '';
  const requestedPlan = ALLOWED_PLANS.has(rawPlan) ? rawPlan : null;

  // Validate schoolName
  const schoolVal = validateSchoolName(rawSchoolName);
  if (!schoolVal.valid) {
    return res.status(400).json({ error: schoolVal.error });
  }
  const schoolName = schoolVal.name;

  // Validate city
  const cityVal = validateCity(rawCity);
  if (!cityVal.valid) {
    return res.status(400).json({ error: cityVal.error });
  }
  const city = cityVal.city;

  // Validate state
  const stateVal = validateState(rawState);
  if (!stateVal.valid) {
    return res.status(400).json({ error: stateVal.error });
  }
  const state = stateVal.state;

  // Validate adminName (require valid characters if provided, fallback to default if omitted)
  let candidateAdminName = rawAdminName.trim();
  if (body.adminName !== undefined && candidateAdminName.length === 0) {
    return res.status(400).json({ error: 'Administrator full name is required.' });
  }
  if (!candidateAdminName) {
    candidateAdminName = 'School Administrator';
  }
  const adminNameVal = validatePersonName(candidateAdminName);
  if (!adminNameVal.valid) {
    return res.status(400).json({ error: adminNameVal.error });
  }
  const adminName = adminNameVal.name;

  // Validate adminEmail
  const emailVal = validateEmail(rawAdminEmail);
  if (!emailVal.valid) {
    return res.status(400).json({ error: emailVal.error });
  }
  const adminEmail = emailVal.email;

  // Validate adminPhone
  const phoneVal = validatePhone(rawAdminPhone);
  if (!phoneVal.valid) {
    return res.status(400).json({ error: phoneVal.error });
  }
  const adminPhone = phoneVal.phone;

  // Validate password
  if (!adminPassword || adminPassword.length < 8) {
    return res.status(400).json({ error: 'Password must be at least 8 characters.' });
  }

  // Validate terms acceptance
  if (!termsAccepted) {
    return res.status(400).json({ error: 'You must agree to the Terms of Service and Privacy Policy.' });
  }

  // 2. D2 Username Validation
  const usernameVal = validateAdminUsername(rawUsername || suggestAdminUsername(schoolName));
  if (!usernameVal.valid) {
    return res.status(400).json({ error: usernameVal.error });
  }
  const adminUsername = usernameVal.username;

  // 3. C3 Subdomain Validation
  const subVal = validateSubdomain(subdomain);
  if (!subVal.valid) {
    return res.status(400).json({ error: subVal.error });
  }

  // Extract client IP (trimmed first IP from x-forwarded-for or socket)
  const rawXff = req.headers['x-forwarded-for'];
  const clientIp = typeof rawXff === 'string' && rawXff.trim()
    ? rawXff.split(',')[0].trim()
    : (req.socket && req.socket.remoteAddress ? req.socket.remoteAddress.trim() : '127.0.0.1');
  const hashedClientIp = hashIp(clientIp);

  // C10: Validate required environment variables in production
  if (!isMock) {
    if (!process.env.SMTP_HOST || !process.env.SMTP_USER || !process.env.SMTP_PASS) {
      console.error('[registration-start] SMTP credentials missing in environment.');
      return res.status(503).json({
        error: 'Registration temporarily unavailable. Please contact connect@ctrlshifts.in.'
      });
    }
  }

  // F4: Cloudflare Turnstile Verification (Fail-Closed)
  if (!isMock) {
    if (!process.env.TURNSTILE_SECRET_KEY) {
      console.error('[registration-start] TURNSTILE_SECRET_KEY missing in production environment.');
      return res.status(503).json({
        error: 'Security verification service unavailable. Please contact support.'
      });
    }

    const turnstileToken = body.turnstileToken || body['cf-turnstile-response'];
    if (!turnstileToken) {
      return res.status(400).json({ error: 'Security verification failed. Please complete the captcha.' });
    }

    let verifyJson;
    try {
      const verifyResp = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          secret: process.env.TURNSTILE_SECRET_KEY,
          response: turnstileToken,
          remoteip: clientIp
        }),
        signal: AbortSignal.timeout(5000)
      });
      verifyJson = await verifyResp.json();
    } catch (tErr) {
      console.error('[registration-start] Turnstile siteverify error or timeout:', tErr.message);
      return res.status(503).json({
        error: 'Security verification service temporarily unavailable. Please try again.'
      });
    }

    if (!verifyJson || !verifyJson.success) {
      const errorCodes = (verifyJson && verifyJson['error-codes']) || [];
      console.error('[registration-start] Turnstile verification failed. Error codes:', errorCodes);

      if (errorCodes.includes('invalid-input-secret')) {
        console.error('[registration-start] CRITICAL: TURNSTILE_SECRET_KEY is invalid according to Cloudflare siteverify!');
        return res.status(503).json({ error: 'Service configuration error, please contact us.' });
      }
      if (errorCodes.includes('timeout-or-duplicate')) {
        return res.status(400).json({ error: 'Verification expired, please complete it again.' });
      }
      return res.status(400).json({ error: 'Security verification failed. Please try again.' });
    }
  }

  const db = getDb();
  const now = new Date();
  const nowIso = now.toISOString();

  // 4. Rate Limiting (D5: 5 starts/hour per IP, 3 starts/hour per email)
  if (!isMock) {
    const oneHourAgo = new Date(now.getTime() - 60 * 60 * 1000).toISOString();
    try {
      const ipRlDoc = await db.collection('registration_rate_limits').doc(`ip_${hashedClientIp}`).get();
      if (ipRlDoc.exists) {
        const data = ipRlDoc.data();
        const recent = (data.timestamps || []).filter(ts => ts > oneHourAgo);
        if (recent.length >= 5) {
          return res.status(429).json({
            error: 'Too many registration attempts from your network. Please try again after an hour.'
          });
        }
      }

      const emailRlDoc = await db.collection('registration_rate_limits').doc(`email_${Buffer.from(adminEmail).toString('hex')}`).get();
      if (emailRlDoc.exists) {
        const data = emailRlDoc.data();
        const recent = (data.timestamps || []).filter(ts => ts > oneHourAgo);
        if (recent.length >= 3) {
          return res.status(429).json({
            error: 'Too many registration attempts for this email. Please check your inbox or try again after an hour.'
          });
        }
      }
    } catch (rlErr) {
      console.warn('[registration-start] Rate limit check warning:', rlErr.message);
    }
  }

  // 5. D3 Duplicate Email Check
  try {
    // Check in existing schools
    const schoolEmailSnap = await db.collection('schools')
      .where('email', '==', adminEmail)
      .limit(1)
      .get();

    if (!schoolEmailSnap.empty) {
      const matchedSchool = schoolEmailSnap.docs[0].data();
      const erpUrl = `https://${matchedSchool.subdomain}.ctrlshifts.in`;
      return res.status(409).json({
        error: `This email is already registered. Please log in at ${erpUrl}, or contact us.`
      });
    }

    // Check in existing active/provisioned registrations
    const regEmailSnap = await db.collection('registrations')
      .where('adminEmail', '==', adminEmail)
      .where('status', 'in', ['pending_verification', 'pending_otp', 'verified', 'provisioned'])
      .limit(1)
      .get();

    if (!regEmailSnap.empty) {
      const matchedReg = regEmailSnap.docs[0].data();
      const erpUrl = `https://${matchedReg.subdomain}.ctrlshifts.in`;
      return res.status(409).json({
        error: `This email is already registered. Please log in at ${erpUrl}, or contact us.`
      });
    }
  } catch (dupErr) {
    console.error('[registration-start] Duplicate check error:', dupErr);
  }

  // 6. Subdomain Collision & Reservation Check (C3)
  try {
    const schoolSubSnap = await db.collection('schools')
      .where('subdomain', '==', subdomain)
      .limit(1)
      .get();

    if (!schoolSubSnap.empty) {
      return res.status(409).json({
        error: `The subdomain "${subdomain}.ctrlshifts.in" is already registered. Please choose another.`
      });
    }

    const reservationDoc = await db.collection('subdomain_reservations').doc(subdomain).get();
    if (reservationDoc.exists) {
      const resData = reservationDoc.data();
      if (resData.expiresAt > nowIso && resData.status !== 'released') {
        // If it's a pending registration for the SAME email within window, we can re-use
        if (resData.adminEmail !== adminEmail) {
          return res.status(409).json({
            error: `The subdomain "${subdomain}.ctrlshifts.in" is temporarily reserved. Please choose another.`
          });
        }
      }
    }
  } catch (subErr) {
    console.error('[registration-start] Subdomain reservation check error:', subErr);
  }

  // 7. D3 Possible Duplicate School Check (Same Name + Same City)
  let possibleDuplicate = false;
  let matchingSchoolId = null;
  try {
    const normReqName = normalizeSchoolName(schoolName);
    const normReqCity = city.toLowerCase();

    const allSchoolsSnap = await db.collection('schools').get();
    for (const doc of allSchoolsSnap.docs) {
      const sData = doc.data();
      const sNormName = normalizeSchoolName(sData.school_name || '');
      const sAddress = (sData.address || '').toLowerCase();
      if (sNormName === normReqName && sAddress.includes(normReqCity)) {
        possibleDuplicate = true;
        matchingSchoolId = sData.school_id || doc.id;
        console.warn(`[registration-start] Possible duplicate school detected: ${schoolName} matches ${matchingSchoolId}`);
        break;
      }
    }
  } catch (pErr) {
    console.warn('[registration-start] Possible duplicate detection error:', pErr.message);
  }

  // 8. Referral Code Lookup (if provided)
  let referralAttribution = null;
  if (referralCode) {
    try {
      const refDoc = await db.collection('referral_codes').doc(referralCode).get();
      if (refDoc.exists && refDoc.data().active !== false) {
        const rData = refDoc.data();
        referralAttribution = {
          code: referralCode,
          employeeName: rData.employeeName || 'Staff Member',
          employeeId: rData.employeeId || '',
          department: rData.department || '',
          type: rData.type || 'employee'
        };
      } else {
        console.warn(`[registration-start] Referral code ${referralCode} invalid or inactive.`);
      }
    } catch (refErr) {
      console.warn('[registration-start] Referral lookup error:', refErr.message);
    }
  }

  // 9. Generate OTP and Expiry (D5: 10 minutes, crypto RNG, hashed storage)
  const otp = generateOtp();
  const otpSalt = `salt_${Date.now()}_${Math.random()}`;
  const otpHash = hashOtp(otp, otpSalt);
  const otpExpiresAt = new Date(now.getTime() + 10 * 60 * 1000).toISOString();

  // Generate unique registration ID
  const regId = `reg_${now.getTime()}_${Math.random().toString(36).substring(2, 8)}`;

  // 10. Reserve Subdomain
  const reservationExpiry = new Date(now.getTime() + 20 * 60 * 1000).toISOString();
  await db.collection('subdomain_reservations').doc(subdomain).set({
    subdomain: subdomain,
    regId: regId,
    adminEmail: adminEmail,
    status: 'reserved',
    reservedAt: nowIso,
    expiresAt: reservationExpiry
  });

  // 11. Store Registration Document
  const registrationRecord = {
    regId: regId,
    schoolName: schoolName,
    normalizedSchoolName: normalizeSchoolName(schoolName),
    city: city,
    normalizedCity: city.toLowerCase(),
    state: state,
    subdomain: subdomain,
    adminName: adminName,
    adminEmail: adminEmail,
    adminPhone: adminPhone,
    adminMobile: adminPhone,
    adminUsername: adminUsername,
    adminPasswordHash: hashPassword(adminPassword),
    referralCode: referralAttribution ? referralAttribution.code : null,
    referralAttribution: referralAttribution,
    requestedPlan: requestedPlan,
    otpHash: otpHash,
    otpSalt: otpSalt,
    otpExpiresAt: otpExpiresAt,
    otpAttempts: 0,
    otpResendCount: 1,
    otpLastSentAt: nowIso,
    status: 'pending_verification',
    possibleDuplicate: possibleDuplicate,
    matchingSchoolId: matchingSchoolId,
    termsAccepted: true,
    termsAcceptedAt: nowIso,
    marketingConsent: marketingConsent,
    marketingConsentAt: marketingConsent ? nowIso : null,
    ipHash: hashedClientIp,
    funnel: [
      { step: 'start', at: nowIso },
      { step: 'otp_sent', at: nowIso }
    ],
    createdAt: nowIso,
    updatedAt: nowIso,
    schoolId: null,
    provisionedAt: null
  };

  await db.collection('registrations').doc(regId).set(registrationRecord);

  // 12. Update Rate Limit Collections
  try {
    await db.collection('registration_rate_limits').doc(`ip_${hashedClientIp}`).set({
      timestamps: getFirebaseAdmin().firestore.FieldValue.arrayUnion(nowIso)
    }, { merge: true });

    await db.collection('registration_rate_limits').doc(`email_${Buffer.from(adminEmail).toString('hex')}`).set({
      timestamps: getFirebaseAdmin().firestore.FieldValue.arrayUnion(nowIso)
    }, { merge: true });
  } catch (rlSetErr) {
    console.warn('[registration-start] Rate limit record update warning:', rlSetErr.message);
  }

  // 13. Dispatch Email
  try {
    await sendOtpEmail({
      email: adminEmail,
      otp: otp,
      schoolName: schoolName
    });
  } catch (emailErr) {
    console.error('[registration-start] Email dispatch failed:', emailErr);
    return res.status(503).json({
      error: 'Could not send verification email. Please check the email address or contact support.'
    });
  }

  // 14. Telegram Alert (C8)
  const tgMsg = `🔔 *New School Registration Started*
🏫 *School:* ${schoolName}
🌐 *Subdomain:* ${subdomain}.ctrlshifts.in
📍 *Location:* ${city}, ${state}
👤 *Admin User:* \`${adminUsername}\`
📧 *Email:* ${maskEmail(adminEmail)}
🏷️ *Referral:* ${referralAttribution ? `${referralAttribution.employeeName} (${referralAttribution.code})` : 'Organic'}
⚠️ *Duplicate Alert:* ${possibleDuplicate ? `YES (matches ${matchingSchoolId})` : 'No'}`;
  sendTelegramAlert(tgMsg).catch(() => {});

  return res.status(200).json({
    success: true,
    regId: regId,
    subdomain: subdomain,
    adminUsername: adminUsername,
    maskedEmail: maskEmail(adminEmail),
    otpExpiresAt: otpExpiresAt,
    resendCooldownSeconds: 60
  });
};

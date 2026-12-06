'use strict';

/**
 * Pure utilities for Super Admin "School Pulse" health classification,
 * duplicate detection, IST date helpers, and mock seed filtering.
 * Shared between api/sa-pulse.js and unit tests.
 */

const IST_OFFSET_MS = 330 * 60 * 1000;
const DAY_MS = 86400 * 1000;

const MOCK_SEED_IDS = {
  schools: ['svm_bokaro_001', 'dav_ranchi_002', 'dps_dhanbad_003'],
  recovery: ['rec_001', 'rec_002', 'rec_003'],
  tickets: ['TKT-101', 'TKT-102', 'TKT-103'],
  auditTimestamps: [
    '2026-06-08 16:45',
    '2026-06-08 14:15',
    '2026-06-08 11:00',
    '2026-06-07 12:10',
    '2026-06-06 09:30',
    '2026-06-05 14:22',
    '2026-06-06 10:15',
    '2026-06-05 10:00'
  ]
};

function getIstDateString(ms) {
  const t = typeof ms === 'number' && !isNaN(ms) ? ms : Date.now();
  return new Date(t + IST_OFFSET_MS).toISOString().slice(0, 10);
}

function shiftIstDateString(dateStr, deltaDays) {
  const parts = String(dateStr || getIstDateString()).split('-').map(Number);
  if (parts.length !== 3 || parts.some(isNaN)) return getIstDateString(Date.now() + deltaDays * DAY_MS);
  const utcMid = Date.UTC(parts[0], parts[1] - 1, parts[2]) + deltaDays * DAY_MS;
  return new Date(utcMid).toISOString().slice(0, 10);
}

function parseAnyTimestampMs(val) {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'number') return !isNaN(val) && val > 0 ? val : null;
  if (val instanceof Date) {
    const t = val.getTime();
    return isNaN(t) ? null : t;
  }
  if (typeof val === 'object') {
    if (typeof val.toMillis === 'function') {
      const t = val.toMillis();
      return typeof t === 'number' && !isNaN(t) ? t : null;
    }
    if (typeof val._seconds === 'number') return val._seconds * 1000;
    if (typeof val.seconds === 'number') return val.seconds * 1000;
    return null;
  }
  if (typeof val === 'string') {
    const s = val.trim();
    if (!s) return null;
    // Plain YYYY-MM-DD treated as midday IST to avoid timezone boundary wobble
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
      const parsedDay = Date.parse(s + 'T12:00:00+05:30');
      return isNaN(parsedDay) ? null : parsedDay;
    }
    // Plain YYYY-MM (attendance month fallback): use 1st of month
    if (/^\d{4}-\d{2}$/.test(s)) {
      const parsedMo = Date.parse(s + '-01T12:00:00+05:30');
      return isNaN(parsedMo) ? null : parsedMo;
    }
    const ms = Date.parse(s);
    return isNaN(ms) ? null : ms;
  }
  return null;
}

function maxTimestampMs(values) {
  let maxMs = null;
  for (const v of (values || [])) {
    const ms = parseAnyTimestampMs(v);
    if (ms !== null && (maxMs === null || ms > maxMs)) {
      maxMs = ms;
    }
  }
  return maxMs;
}

/**
 * Classifies school health status purely from real activity signals and school flags:
 * - is_test === true  -> 'test'
 * - <= 3 days         -> 'active'
 * - 4..10 days        -> 'slowing'
 * - 11..30 days       -> 'at_risk'
 * - > 30 days / never -> 'dormant'
 */
function computeHealthStatus(pulse, school, nowMs) {
  const refNow = typeof nowMs === 'number' && !isNaN(nowMs) ? nowMs : Date.now();
  const isTest = !!(school && school.is_test === true);

  const signalTimes = [];
  if (pulse) {
    if (pulse.lastActivityAt) signalTimes.push(pulse.lastActivityAt);
    if (pulse.lastLoginAt) signalTimes.push(pulse.lastLoginAt);
    if (pulse.lastFeeAt) signalTimes.push(pulse.lastFeeAt);
    if (pulse.lastAttendanceAt) signalTimes.push(pulse.lastAttendanceAt);
    if (pulse.lastExamAt) signalTimes.push(pulse.lastExamAt);
    if (pulse.lastStudentAt) signalTimes.push(pulse.lastStudentAt);
  }
  const latestMs = maxTimestampMs(signalTimes);
  let daysSince = null;
  if (latestMs !== null) {
    const diff = refNow - latestMs;
    daysSince = diff <= 0 ? 0 : Math.floor(diff / DAY_MS);
  }

  if (isTest) {
    return {
      status: 'test',
      label: 'Test / Internal',
      daysSinceLastActivity: daysSince,
      lastActivityAt: latestMs ? new Date(latestMs).toISOString() : null,
      sortRank: 4
    };
  }

  if (daysSince === null || daysSince > 30) {
    return {
      status: 'dormant',
      label: 'Dormant',
      daysSinceLastActivity: daysSince,
      lastActivityAt: latestMs ? new Date(latestMs).toISOString() : null,
      sortRank: 3
    };
  }

  if (daysSince <= 3) {
    return {
      status: 'active',
      label: 'Active',
      daysSinceLastActivity: daysSince,
      lastActivityAt: new Date(latestMs).toISOString(),
      sortRank: 0
    };
  }

  if (daysSince <= 10) {
    return {
      status: 'slowing',
      label: 'Slowing',
      daysSinceLastActivity: daysSince,
      lastActivityAt: new Date(latestMs).toISOString(),
      sortRank: 1
    };
  }

  return {
    status: 'at_risk',
    label: 'At-risk',
    daysSinceLastActivity: daysSince,
    lastActivityAt: new Date(latestMs).toISOString(),
    sortRank: 2
  };
}

function daysAgoLabel(ms, nowMs) {
  if (ms === null || ms === undefined) return null;
  const d = Math.max(0, Math.floor(((nowMs || Date.now()) - ms) / DAY_MS));
  if (d === 0) return 'today';
  if (d === 1) return '1d ago';
  return `${d}d ago`;
}

function computeWhatStopped(signals, nowMs) {
  const refNow = typeof nowMs === 'number' && !isNaN(nowMs) ? nowMs : Date.now();
  const s = signals || {};
  const loginMs = parseAnyTimestampMs(s.lastLoginAt);
  const feeMs = parseAnyTimestampMs(s.lastFeeAt);
  const attMs = parseAnyTimestampMs(s.lastAttendanceAt);
  const examMs = parseAnyTimestampMs(s.lastExamAt);
  const latestMs = maxTimestampMs([loginMs, feeMs, attMs, examMs, s.lastStudentAt]);

  if (latestMs === null) {
    return 'Never logged in or recorded activity';
  }
  const latestDays = Math.max(0, Math.floor((refNow - latestMs) / DAY_MS));
  if (s.fees7dCount === 0 && feeMs !== null) {
    const fDays = Math.max(0, Math.floor((refNow - feeMs) / DAY_MS));
    if (fDays >= 4) {
      return `Fee entries stopped (last ${fDays}d ago)`;
    }
  }
  if ((s.logins7d || 0) === 0 && loginMs !== null) {
    const lDays = Math.max(0, Math.floor((refNow - loginMs) / DAY_MS));
    if (lDays >= 4) {
      return `Logins dropped to 0 (last ${lDays}d ago)`;
    }
  }
  if (attMs !== null) {
    const aDays = Math.max(0, Math.floor((refNow - attMs) / DAY_MS));
    if (aDays >= 11 && latestDays >= 11) {
      return `Attendance & daily activity idle (${latestDays}d ago)`;
    }
  }
  if (latestDays <= 3) {
    return 'Active across core modules';
  }
  return `No activity for ${latestDays}d`;
}

function normalizeSchoolName(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .trim();
}

function normalizePhoneDigits(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits.length < 7) return '';
  return digits.length > 10 ? digits.slice(-10) : digits;
}

/**
 * Classifies fee_activity_logs entry kind:
 * - 'Payment' if feeHeadName starts with 'Payment ('
 * - 'Void' if feeHeadName is 'Void / Reversal' or void/reversal action
 * - 'Charge added' otherwise
 */
function classifyFeeLogKind(log) {
  const head = String((log && (log.feeHeadName || log.action || log.type)) || '');
  if (head.startsWith('Payment (')) return 'Payment';
  if (head === 'Void / Reversal' || head.toLowerCase().includes('void') || head.toLowerCase().includes('revers')) {
    return 'Void';
  }
  return 'Charge added';
}

/**
 * Computes authoritative fee payment metrics from raw fee transactions (month docs or legacy array).
 * - Excludes charges/dues (type !== 'payment')
 * - Excludes voided txns (isVoided === true) and reversal txns (isReversal === true)
 * - Excludes any payment referenced by a reversal txn's originalTxnId or reversedTxnId
 * - Uses net paid amount (t.amount; falls back to grossAmount - discount)
 * - Filters strictly by IST YYYY-MM-DD in last 7d / 30d windows
 */
function summarizeFeeTransactions(txns, todayStr) {
  const tDateStr = todayStr || getIstDateString();
  const start30Str = shiftIstDateString(tDateStr, -29);
  const start7Str = shiftIstDateString(tDateStr, -6);

  const reversedIds = new Set();
  const list = Array.isArray(txns) ? txns : [];

  for (const t of list) {
    if (!t) continue;
    const isRev = t.isReversal === true || t.mode === 'Reversal' || t.type === 'reversal' || Number(t.amount) < 0;
    if (isRev) {
      if (t.originalTxnId) reversedIds.add(String(t.originalTxnId).trim());
      if (t.reversedTxnId) reversedIds.add(String(t.reversedTxnId).trim());
    }
  }

  let fees7dCount = 0;
  let fees7dAmount = 0;
  let fees30dCount = 0;
  let fees30dAmount = 0;
  let lastFeeAt = null;
  let lastFeeMs = null;
  const dailyFeesMap = new Map();

  for (const t of list) {
    if (!t || t.type !== 'payment') continue;
    if (t.isVoided === true || t.isReversal === true || t.mode === 'Reversal') continue;
    if (t.id && reversedIds.has(String(t.id).trim())) continue;

    let netAmt = Number(t.amount);
    if (t.amount === undefined || t.amount === null || isNaN(netAmt)) {
      netAmt = Number(t.grossAmount || 0) - Number(t.discount || 0);
    }
    if (!isFinite(netAmt) || netAmt <= 0) continue;

    let dt = '';
    if (t.date && /^\d{4}-\d{2}-\d{2}/.test(String(t.date))) {
      dt = String(t.date).slice(0, 10);
    } else {
      const tsMs = parseAnyTimestampMs(t.timestamp || t.createdAt);
      if (tsMs !== null) dt = getIstDateString(tsMs);
    }
    const txnMs = parseAnyTimestampMs(t.timestamp || t.createdAt || dt);
    if (txnMs !== null && (lastFeeMs === null || txnMs > lastFeeMs)) {
      lastFeeMs = txnMs;
      lastFeeAt = dt || new Date(txnMs).toISOString().slice(0, 10);
    }
    if (!dt) continue;

    if (dt >= start30Str && dt <= tDateStr) {
      fees30dCount += 1;
      fees30dAmount += netAmt;
      const cur = dailyFeesMap.get(dt) || { count: 0, amount: 0 };
      cur.count += 1;
      cur.amount += netAmt;
      dailyFeesMap.set(dt, cur);
    }
    if (dt >= start7Str && dt <= tDateStr) {
      fees7dCount += 1;
      fees7dAmount += netAmt;
    }
  }

  return {
    fees7dCount,
    fees7dAmount,
    fees30dCount,
    fees30dAmount,
    lastFeeAt,
    lastFeeMs,
    dailyFeesMap
  };
}

function findDuplicateSchoolGroups(schools) {
  const list = Array.isArray(schools) ? schools : [];
  const byTenant = new Map();
  const byName = new Map();
  const byPhone = new Map();
  const byEmail = new Map();

  for (let i = 0; i < list.length; i++) {
    const s = list[i];
    if (!s || s.archived === true) continue;
    const entryId = s.doc_id || s.id || s.school_id;
    const tenantId = s.tenant_id || s.school_id || entryId;
    if (!entryId || !tenantId) continue;
    const sName = s.school_name || s.name || tenantId;
    const label = s.subdomain ? `${sName} (${s.subdomain})` : `${sName} [${entryId}]`;

    if (!byTenant.has(tenantId)) byTenant.set(tenantId, []);
    byTenant.get(tenantId).push({ entryId, tenantId, school_name: sName, label });

    const nKey = normalizeSchoolName(sName);
    if (nKey && nKey.length >= 4) {
      if (!byName.has(nKey)) byName.set(nKey, []);
      byName.get(nKey).push({ entryId, tenantId, school_name: sName, label });
    }
    const pKey = normalizePhoneDigits(s.phone || s.admin_phone || '');
    if (pKey) {
      if (!byPhone.has(pKey)) byPhone.set(pKey, []);
      byPhone.get(pKey).push({ entryId, tenantId, school_name: sName, label });
    }
    const eKey = String(s.email || s.admin_email || '').trim().toLowerCase();
    if (eKey && eKey.includes('@')) {
      if (!byEmail.has(eKey)) byEmail.set(eKey, []);
      byEmail.get(eKey).push({ entryId, tenantId, school_name: sName, label });
    }
  }

  const groups = [];
  const seenPairs = new Set();

  // 1. Same tenant_data doc referenced by multiple schools entries
  for (const [tenantId, items] of byTenant.entries()) {
    if (items.length < 2) continue;
    const ids = items.map(i => i.entryId).sort();
    seenPairs.add(ids.join('|'));
    groups.push({
      type: 'same_tenant',
      reason: 'Same data — duplicate entry',
      matchKey: tenantId,
      tenantId,
      schoolIds: ids,
      schoolNames: items.map(i => i.label)
    });
  }

  // 2. Distinct tenants sharing metadata
  function addDistinctTenantGroups(map, reason) {
    for (const [key, items] of map.entries()) {
      const distinctTenants = new Set(items.map(i => i.tenantId));
      if (distinctTenants.size < 2) continue;
      const ids = items.map(i => i.entryId).sort();
      const dedupKey = ids.join('|');
      if (seenPairs.has(dedupKey)) continue;
      seenPairs.add(dedupKey);
      groups.push({
        type: 'same_metadata',
        reason,
        matchKey: key,
        schoolIds: ids,
        schoolNames: items.map(i => i.label)
      });
    }
  }

  addDistinctTenantGroups(byName, 'Same name, different data');
  addDistinctTenantGroups(byPhone, 'Same phone, different data');
  addDistinctTenantGroups(byEmail, 'Same email, different data');

  return groups;
}

function filterMockRecovery(list) {
  const blocked = new Set(MOCK_SEED_IDS.recovery);
  return (Array.isArray(list) ? list : []).filter(item => item && !blocked.has(item.id));
}

function filterMockTickets(list) {
  const blocked = new Set(MOCK_SEED_IDS.tickets);
  return (Array.isArray(list) ? list : []).filter(item => item && !blocked.has(item.ticket_id));
}

function filterMockAuditLogs(list) {
  const blockedSchools = new Set(MOCK_SEED_IDS.schools);
  const blockedTs = new Set(MOCK_SEED_IDS.auditTimestamps);
  return (Array.isArray(list) ? list : []).filter(item => {
    if (!item) return false;
    if (blockedSchools.has(item.school_id) && blockedTs.has(item.timestamp)) return false;
    return true;
  });
}

module.exports = {
  MOCK_SEED_IDS,
  IST_OFFSET_MS,
  DAY_MS,
  getIstDateString,
  shiftIstDateString,
  parseAnyTimestampMs,
  maxTimestampMs,
  computeHealthStatus,
  computeWhatStopped,
  normalizeSchoolName,
  normalizePhoneDigits,
  classifyFeeLogKind,
  summarizeFeeTransactions,
  findDuplicateSchoolGroups,
  filterMockRecovery,
  filterMockTickets,
  filterMockAuditLogs
};

(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.SaSalesUtils = factory();
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var IST_OFFSET_MS = 330 * 60 * 1000;
  var DAY_MS = 86400 * 1000;

  var PLAN_PRESETS = {
    starter:    { key: 'starter',    label: 'Starter',    monthly: 399,  yearly: 3999 },
    growth:     { key: 'growth',     label: 'Growth',     monthly: 799,  yearly: 7999 },
    enterprise: { key: 'enterprise', label: 'Enterprise', monthly: 1499, yearly: 14999 },
    free_trial: { key: 'free_trial', label: 'Free Trial', monthly: 0,    yearly: 0 },
    custom:     { key: 'custom',     label: 'Custom',     monthly: 0,    yearly: 0 }
  };

  var FUNNEL_STAGES = [
    { key: 'trial_created', label: 'Trial created', color: '#94a3b8' },
    { key: 'setup',         label: 'Set up',        color: '#60a5fa' },
    { key: 'activated',     label: 'Activated',     color: '#34d399' },
    { key: 'paid',          label: 'Paid',          color: '#22c55e' },
    { key: 'renewal_due',   label: 'Renewal due',   color: '#facc15' },
    { key: 'lapsed',        label: 'Lapsed',        color: '#f87171' }
  ];

  function getIstDateString(ms) {
    var t = typeof ms === 'number' && !isNaN(ms) ? ms : Date.now();
    return new Date(t + IST_OFFSET_MS).toISOString().slice(0, 10);
  }

  function parseDateYmdUtcMs(ymd) {
    if (!ymd || typeof ymd !== 'string') return null;
    var m = ymd.trim().slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return null;
    return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  }

  function diffDaysYmd(targetYmd, baseYmd) {
    var tMs = parseDateYmdUtcMs(targetYmd);
    var bMs = parseDateYmdUtcMs(baseYmd);
    if (tMs === null || bMs === null) return null;
    return Math.round((tMs - bMs) / DAY_MS);
  }

  function addCalendarMonths(baseYmd, monthsToAdd) {
    var m = String(baseYmd || getIstDateString()).slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return getIstDateString();
    var yr = Number(m[1]);
    var mo = Number(m[2]) - 1;
    var day = Number(m[3]);
    var targetTotalMonths = yr * 12 + mo + Number(monthsToAdd || 1);
    var newYr = Math.floor(targetTotalMonths / 12);
    var newMo = targetTotalMonths % 12;
    var maxDaysInMonth = new Date(Date.UTC(newYr, newMo + 1, 0)).getUTCDate();
    var clampedDay = Math.min(day, maxDaysInMonth);
    return newYr + '-' + String(newMo + 1).padStart(2, '0') + '-' + String(clampedDay).padStart(2, '0');
  }

  function extendPaidUntil(currentPaidUntil, billingCycle, paymentDateStr) {
    var payDate = (paymentDateStr && /^\d{4}-\d{2}-\d{2}/.test(String(paymentDateStr)))
      ? String(paymentDateStr).slice(0, 10)
      : getIstDateString();
    var cur = (currentPaidUntil && /^\d{4}-\d{2}-\d{2}/.test(String(currentPaidUntil)))
      ? String(currentPaidUntil).slice(0, 10)
      : '';
    var startDate = (cur && cur >= payDate) ? cur : payDate;
    var months = (billingCycle === 'yearly') ? 12 : 1;
    var endDate = addCalendarMonths(startDate, months);
    return {
      period_from: startDate,
      period_to: endDate,
      paid_until: endDate
    };
  }

  function parseAnyDateMs(val) {
    if (val === null || val === undefined || val === '') return null;
    if (typeof val === 'number') return !isNaN(val) && val > 0 ? val : null;
    if (val instanceof Date) return isNaN(val.getTime()) ? null : val.getTime();
    if (typeof val === 'object') {
      if (typeof val.toMillis === 'function') return val.toMillis();
      if (typeof val._seconds === 'number') return val._seconds * 1000;
      if (typeof val.seconds === 'number') return val.seconds * 1000;
      return null;
    }
    var s = String(val).trim();
    if (!s) return null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return Date.parse(s + 'T12:00:00+05:30');
    var parsed = Date.parse(s);
    return isNaN(parsed) ? null : parsed;
  }

  function daysSinceIso(val, nowMs) {
    var ms = parseAnyDateMs(val);
    if (ms === null) return null;
    var ref = typeof nowMs === 'number' && !isNaN(nowMs) ? nowMs : Date.now();
    var d = Math.floor((ref - ms) / DAY_MS);
    return d < 0 ? 0 : d;
  }

  /**
   * Auto-computes activation funnel stage for a school tenant:
   *  - Trial created -> Set up (students >= 10) -> Activated (fee payment or attendance in last 30d)
   *    -> Paid (active subscription, > 15d remaining) -> Renewal due (paid_until within 15d) / Lapsed.
   */
  function computeActivationStage(pulse, sub, nowMs) {
    var refNow = typeof nowMs === 'number' && !isNaN(nowMs) ? nowMs : Date.now();
    var todayYmd = getIstDateString(refNow);
    var p = pulse || {};

    if (sub && sub.plan !== 'free_trial' && (sub.status === 'active' || sub.status === 'overdue' || sub.status === 'cancelled')) {
      if (sub.status === 'cancelled' || sub.status === 'overdue') {
        return { stage: 'lapsed', label: 'Lapsed', color: '#f87171', rank: 5 };
      }
      var paidUntil = sub.paid_until ? String(sub.paid_until).slice(0, 10) : '';
      if (paidUntil) {
        var diff = diffDaysYmd(paidUntil, todayYmd);
        if (diff !== null) {
          if (diff < 0) return { stage: 'lapsed', label: 'Lapsed', color: '#f87171', rank: 5 };
          if (diff <= 15) return { stage: 'renewal_due', label: 'Renewal due', color: '#facc15', rank: 4 };
          return { stage: 'paid', label: 'Paid', color: '#22c55e', rank: 3 };
        }
      }
      return { stage: 'paid', label: 'Paid', color: '#22c55e', rank: 3 };
    }

    var feeDays = daysSinceIso(p.lastFeeAt, refNow);
    var attDays = daysSinceIso(p.lastAttendanceAt, refNow);
    var hasRecentPayment = (Number(p.fees30dCount || 0) > 0) || (feeDays !== null && feeDays <= 30);
    var hasRecentAttendance = (attDays !== null && attDays <= 30);

    if (hasRecentPayment || hasRecentAttendance) {
      return { stage: 'activated', label: 'Activated', color: '#34d399', rank: 2 };
    }
    if (Number(p.studentsCount || 0) >= 10) {
      return { stage: 'setup', label: 'Set up', color: '#60a5fa', rank: 1 };
    }
    return { stage: 'trial_created', label: 'Trial created', color: '#94a3b8', rank: 0 };
  }

  function isSubscriptionOverdue(sub, todayYmd) {
    if (!sub) return false;
    if (sub.status === 'overdue') return true;
    if (sub.status === 'active' && sub.paid_until) {
      return String(sub.paid_until).slice(0, 10) < (todayYmd || getIstDateString());
    }
    return false;
  }

  /**
   * Computes Call Today inclusion + clear actionable reason for a unique school tenant:
   * - Payment overdue (paid_until < today && status === 'active') -> "Payment overdue"
   * - Slowing / At-risk -> whatStopped / slowing reason
   * - Dormant previously activated -> "Stopped using since <YYYY-MM-DD>"
   * - Never activated (dormant/never created <= 90d OR students >= 10 with no fee/attendance)
   *     -> "<N> students uploaded, never used fees/attendance" or "Never activated"
   */
  function computeCallTodayEntry(pulse, school, sub, nowMs) {
    var refNow = typeof nowMs === 'number' && !isNaN(nowMs) ? nowMs : Date.now();
    var todayYmd = getIstDateString(refNow);
    var p = pulse || {};
    var s = school || {};
    if (s.is_test === true || p.is_test === true || p.health === 'test') return null;

    if (isSubscriptionOverdue(sub, todayYmd)) {
      return {
        priority: 0,
        bucket: 'overdue',
        reason: 'Payment overdue' + (sub && sub.paid_until ? (' (due ' + String(sub.paid_until).slice(0, 10) + ')') : '')
      };
    }

    var stuCount = Number(p.studentsCount || 0);
    var hasAnyCoreUsage = !!(p.lastFeeAt || p.lastAttendanceAt);
    var health = p.health || 'dormant';

    if (health === 'slowing' || health === 'at_risk') {
      return {
        priority: 1,
        bucket: health,
        reason: p.whatStopped || (health === 'slowing' ? 'Activity slowing' : 'At-risk of churn')
      };
    }

    if (stuCount >= 10 && !hasAnyCoreUsage) {
      return {
        priority: 2,
        bucket: 'never_activated',
        reason: stuCount + ' students uploaded, never used fees/attendance'
      };
    }

    if (health === 'dormant') {
      var anyPriorActivity = !!(p.lastActivityAt || p.lastLoginAt || p.lastFeeAt || p.lastAttendanceAt || p.lastExamAt);
      if (anyPriorActivity) {
        var sinceIso = p.lastActivityAt || p.lastFeeAt || p.lastAttendanceAt || p.lastLoginAt || p.lastExamAt;
        var sinceYmd = sinceIso ? String(sinceIso).slice(0, 10) : '';
        return {
          priority: 3,
          bucket: 'stopped',
          reason: sinceYmd ? ('Stopped using since ' + sinceYmd) : 'Stopped using'
        };
      }
      var createdDays = daysSinceIso(s.created_at || p.created_at, refNow);
      if (createdDays !== null && createdDays <= 90) {
        return {
          priority: 4,
          bucket: 'never_activated',
          reason: 'Created ' + createdDays + 'd ago, never activated'
        };
      }
    }

    return null;
  }

  function computeSubscriptionMetrics(subsList, paymentsList, testTenantSet, nowMs) {
    var refNow = typeof nowMs === 'number' && !isNaN(nowMs) ? nowMs : Date.now();
    var todayYmd = getIstDateString(refNow);
    var curYm = todayYmd.slice(0, 7);
    var in30Ymd = getIstDateString(refNow + 30 * DAY_MS);
    var testSet = testTenantSet || new Set();

    var mrr = 0;
    var activePaidCount = 0;
    var overdueCount = 0;
    var overdueAmount = 0;
    var renewalsDue30 = [];

    (subsList || []).forEach(function (sub) {
      if (!sub || !sub.tenantId || testSet.has(sub.tenantId)) return;
      var price = Number(sub.price || 0);
      if (isNaN(price) || price < 0) price = 0;

      if (sub.status === 'active') {
        activePaidCount += 1;
        mrr += (sub.billing_cycle === 'yearly') ? (price / 12) : price;
        var paidUntil = sub.paid_until ? String(sub.paid_until).slice(0, 10) : '';
        if (paidUntil && paidUntil < todayYmd) {
          overdueCount += 1;
          overdueAmount += price;
        } else if (paidUntil && paidUntil >= todayYmd && paidUntil <= in30Ymd) {
          renewalsDue30.push({
            tenantId: sub.tenantId,
            schoolName: sub.schoolName || sub.tenantId,
            plan: sub.plan || 'custom',
            billing_cycle: sub.billing_cycle || 'monthly',
            price: price,
            paid_until: paidUntil
          });
        }
      } else if (sub.status === 'overdue') {
        overdueCount += 1;
        overdueAmount += price;
      }
    });

    renewalsDue30.sort(function (a, b) {
      return a.paid_until.localeCompare(b.paid_until);
    });

    var collectedThisMonth = 0;
    var collectedThisMonthCount = 0;
    (paymentsList || []).forEach(function (pay) {
      if (!pay || pay.isVoided === true) return;
      if (pay.tenantId && testSet.has(pay.tenantId)) return;
      var dt = pay.date ? String(pay.date).slice(0, 7) : '';
      if (dt === curYm) {
        var amt = Number(pay.amount || 0);
        if (!isNaN(amt) && amt > 0) {
          collectedThisMonth += amt;
          collectedThisMonthCount += 1;
        }
      }
    });

    var roundedMrr = Math.round(mrr * 100) / 100;
    var roundedArr = Math.round(roundedMrr * 12 * 100) / 100;

    return {
      mrr: roundedMrr,
      arr: roundedArr,
      activePaidCount: activePaidCount,
      collectedThisMonth: Math.round(collectedThisMonth * 100) / 100,
      collectedThisMonthCount: collectedThisMonthCount,
      overdueCount: overdueCount,
      overdueAmount: Math.round(overdueAmount * 100) / 100,
      renewalsDue30: renewalsDue30
    };
  }

  function isObviousTestLead(lead) {
    if (!lead) return false;
    var school = String(lead.schoolName || '').toLowerCase();
    var owner = String(lead.ownerName || '').toLowerCase();
    var digits = String(lead.phone || '').replace(/\D/g, '');
    if (school.indexOf('test') !== -1 || owner.indexOf('test') !== -1) return true;
    if (digits === '9999999999' || digits.endsWith('9999999999')) return true;
    return false;
  }

  function filterAndSortFollowups(leads, todayYmd, includeTestLeads) {
    var tDate = (todayYmd && /^\d{4}-\d{2}-\d{2}/.test(todayYmd))
      ? String(todayYmd).slice(0, 10)
      : getIstDateString();
    var out = [];
    (leads || []).forEach(function (lead) {
      if (!lead) return;
      if (!includeTestLeads && isObviousTestLead(lead)) return;
      var status = String(lead.status || 'new').toLowerCase();
      if (status === 'converted' || status === 'lost') return;
      var fDate = lead.next_followup_date ? String(lead.next_followup_date).slice(0, 10) : '';
      if (!fDate || !/^\d{4}-\d{2}-\d{2}$/.test(fDate)) return;
      if (fDate <= tDate) {
        var isOverdue = fDate < tDate;
        var daysOverdue = isOverdue ? Math.max(1, diffDaysYmd(tDate, fDate) || 1) : 0;
        out.push(Object.assign({}, lead, {
          next_followup_date: fDate,
          isOverdue: isOverdue,
          daysOverdue: daysOverdue
        }));
      }
    });
    // Oldest follow-up date first
    out.sort(function (a, b) {
      var cmp = a.next_followup_date.localeCompare(b.next_followup_date);
      if (cmp !== 0) return cmp;
      return String(a.schoolName || '').localeCompare(String(b.schoolName || ''));
    });
    return out;
  }

  function formatPlanDisplay(school, sub) {
    if (sub && sub.plan) {
      var preset = PLAN_PRESETS[sub.plan];
      var lbl = preset ? preset.label : sub.plan;
      return {
        text: lbl,
        isLegacy: false,
        cycle: sub.billing_cycle || '',
        price: Number(sub.price || 0)
      };
    }
    var oldPlan = school && school.plan ? String(school.plan).trim() : '';
    return {
      text: oldPlan ? ('Legacy: ' + oldPlan) : '—',
      isLegacy: !!oldPlan,
      cycle: '',
      price: null
    };
  }

  function suggestPartnerCode(businessName, existingCodes) {
    var existingSet = new Set();
    if (Array.isArray(existingCodes)) {
      existingCodes.forEach(function (c) {
        if (c) existingSet.add(String(c).trim().toUpperCase());
      });
    } else if (existingCodes && typeof existingCodes.has === 'function') {
      existingCodes.forEach(function (c) {
        if (c) existingSet.add(String(c).trim().toUpperCase());
      });
    }
    var cleaned = String(businessName || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!cleaned) cleaned = 'PARTNER';
    var base = cleaned.slice(0, 12);
    while (base.length < 3) base += '0';
    if (!existingSet.has(base)) return base;
    for (var n = 2; n < 1000; n++) {
      var suffix = String(n);
      var candidate = cleaned.slice(0, Math.max(1, 12 - suffix.length)) + suffix;
      while (candidate.length < 3) candidate += '0';
      if (!existingSet.has(candidate)) return candidate;
    }
    return base;
  }

  function recomputePaidUntilFromPayments(paymentsList, defaultCycle) {
    var active = (paymentsList || []).filter(function (p) {
      return p && p.isVoided !== true && Number(p.amount || 0) > 0;
    }).slice();
    active.sort(function (a, b) {
      var da = String(a.date || '').slice(0, 10);
      var db = String(b.date || '').slice(0, 10);
      if (da !== db) return da.localeCompare(db);
      var ca = String(a.created_at || '');
      var cb = String(b.created_at || '');
      if (ca !== cb) return ca.localeCompare(cb);
      return String(a.id || '').localeCompare(String(b.id || ''));
    });

    var paidUntil = '';
    var totalAmount = 0;
    active.forEach(function (p) {
      totalAmount += Number(p.amount || 0);
      var cyc = p.billing_cycle || defaultCycle || 'monthly';
      var res = extendPaidUntil(paidUntil, cyc, p.date);
      paidUntil = res.paid_until;
    });

    return {
      paid_until: paidUntil,
      activeCount: active.length,
      totalAmount: Math.round(totalAmount * 100) / 100
    };
  }

  function computeCommissionBaseAmount(amount, gstIncluded) {
    var amt = Number(amount || 0);
    if (isNaN(amt) || amt <= 0) return 0;
    if (gstIncluded === true) {
      return Math.round(amt / 1.18);
    }
    return Math.round(amt * 100) / 100;
  }

  function isWithinCommissionWindow(firstPaidDateYmd, paymentDateYmd, commissionMonths) {
    if (commissionMonths === null || commissionMonths === undefined || commissionMonths === '') return true;
    var monthsNum = Number(commissionMonths);
    if (isNaN(monthsNum) || monthsNum <= 0) return true;
    var firstYmd = String(firstPaidDateYmd || '').slice(0, 10);
    var payYmd = String(paymentDateYmd || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(firstYmd) || !/^\d{4}-\d{2}-\d{2}$/.test(payYmd)) return true;
    if (payYmd < firstYmd) return true;
    var cutoffYmd = addCalendarMonths(firstYmd, monthsNum);
    return payYmd < cutoffYmd;
  }

  function computeCommissionRecord(opts) {
    var o = opts || {};
    var tenantId = o.tenantId ? String(o.tenantId).trim() : '';
    var payment = o.payment;
    var sub = o.sub || null;
    var partner = o.partnerDoc || null;
    if (!tenantId || !payment || !payment.id) return null;
    if (payment.isVoided === true || Number(payment.amount || 0) <= 0) return null;
    if (!partner || partner.type !== 'partner' || partner.active === false) return null;

    var payDate = (payment.date && /^\d{4}-\d{2}-\d{2}/.test(String(payment.date)))
      ? String(payment.date).slice(0, 10)
      : getIstDateString();
    var firstPaid = (o.firstPaidDateYmd && /^\d{4}-\d{2}-\d{2}/.test(String(o.firstPaidDateYmd)))
      ? String(o.firstPaidDateYmd).slice(0, 10)
      : payDate;

    if (!isWithinCommissionWindow(firstPaid, payDate, partner.commission_months)) {
      return null;
    }

    var gstInc = !!(sub && sub.gst_included);
    var baseAmt = computeCommissionBaseAmount(payment.amount, gstInc);
    var rate = (partner.commission_rate !== undefined && partner.commission_rate !== null && partner.commission_rate !== '')
      ? Number(partner.commission_rate)
      : 40;
    if (isNaN(rate) || rate < 0) rate = 40;
    var commAmt = Math.round(baseAmt * (rate / 100));

    return {
      id: tenantId + '_' + payment.id,
      partner_code: String(partner.code || '').trim().toUpperCase(),
      partner_name: partner.partner_name || partner.business_name || partner.employeeName || '',
      tenantId: tenantId,
      school_name: o.schoolName || tenantId,
      payment_id: payment.id,
      payment_date: payDate,
      payment_amount: baseAmt,
      raw_amount: Number(payment.amount || 0),
      gst_included: gstInc,
      rate: rate,
      commission_amount: commAmt,
      status: 'pending',
      needs_recovery: false,
      paid_at: null,
      paid_reference: '',
      created_at: o.createdAtIso || new Date().toISOString()
    };
  }

  function applyVoidToCommission(commDoc, voidReason, voidedAtIso) {
    if (!commDoc) return null;
    var ts = voidedAtIso || new Date().toISOString();
    var reason = String(voidReason || '').trim() || 'Payment voided';
    if (commDoc.status === 'paid') {
      return {
        status: 'paid',
        needs_recovery: true,
        voided_at: ts,
        void_reason: reason
      };
    }
    return {
      status: 'void',
      needs_recovery: false,
      voided_at: ts,
      void_reason: reason
    };
  }

  function computePartnerSummaryStats(partnersList, leadsList, uniqueSchoolsList, subsByTenantId, commissionsList) {
    var byCode = {};
    var subsMap = subsByTenantId || {};
    (partnersList || []).forEach(function (p) {
      if (!p || !p.code) return;
      var code = String(p.code).trim().toUpperCase();
      byCode[code] = {
        partner: p,
        code: code,
        leadsCount: 0,
        schoolsCount: 0,
        activatedCount: 0,
        paidCount: 0,
        pendingAmount: 0,
        paidAmount: 0,
        recoveryCount: 0,
        recoveryAmount: 0,
        totalPaymentsBase: 0,
        lastActivityAt: p.created_at || p.createdAt || null
      };
    });

    function bumpLast(bucket, isoVal) {
      if (!isoVal) return;
      var s = String(isoVal);
      if (!bucket.lastActivityAt || s > bucket.lastActivityAt) {
        bucket.lastActivityAt = s;
      }
    }

    (leadsList || []).forEach(function (l) {
      if (!l || !l.ref_code || isObviousTestLead(l)) return;
      var c = String(l.ref_code).trim().toUpperCase();
      if (!byCode[c]) return;
      byCode[c].leadsCount += 1;
      bumpLast(byCode[c], l.createdAt || l.next_followup_date);
    });

    (uniqueSchoolsList || []).forEach(function (s) {
      if (!s || s.is_test === true || s.archived === true) return;
      var tid = s.school_id || s.doc_id;
      var sub = tid ? subsMap[tid] : null;
      var effCode = ((sub && sub.referral_code) || s.referral_code || (s.referral_attribution && s.referral_attribution.code) || '').trim().toUpperCase();
      if (!effCode || !byCode[effCode]) return;
      var b = byCode[effCode];
      b.schoolsCount += 1;
      var stg = s.stage || computeActivationStage(s, sub).stage;
      if (stg === 'activated' || stg === 'paid' || stg === 'renewal_due' || stg === 'lapsed') {
        b.activatedCount += 1;
      }
      if (stg === 'paid' || stg === 'renewal_due') {
        b.paidCount += 1;
      }
      bumpLast(b, s.lastActivityAt || s.created_at);
    });

    var totalPendingCommission = 0;
    var partnersWithPendingSet = new Set();
    var pendingByCode = {};
    (commissionsList || []).forEach(function (cm) {
      if (!cm || !cm.partner_code) return;
      var c = String(cm.partner_code).trim().toUpperCase();
      var b = byCode[c];
      var amt = Math.round(Number(cm.commission_amount || 0));
      var baseAmt = Number(cm.payment_amount || 0);
      if (b) bumpLast(b, cm.paid_at || cm.created_at || cm.payment_date);
      if (cm.status === 'pending') {
        totalPendingCommission += amt;
        partnersWithPendingSet.add(c);
        pendingByCode[c] = (pendingByCode[c] || 0) + amt;
        if (b) {
          b.pendingAmount += amt;
          b.totalPaymentsBase += baseAmt;
        }
      } else if (cm.status === 'paid') {
        if (b) {
          b.paidAmount += amt;
          b.totalPaymentsBase += baseAmt;
          if (cm.needs_recovery) {
            b.recoveryCount += 1;
            b.recoveryAmount += amt;
          }
        }
      }
    });

    return {
      byCode: byCode,
      totalPendingCommission: Math.round(totalPendingCommission),
      partnersWithPendingCount: partnersWithPendingSet.size
    };
  }

  function buildPartnerWhatsAppStatement(partner, stats, ledgerRows) {
    var p = partner || {};
    var st = stats || {};
    var lines = (ledgerRows || []).filter(function (r) { return r && r.status !== 'void'; });
    var totalEarned = lines.reduce(function (s, r) { return s + Number(r.commission_amount || 0); }, 0);
    var totalPaid = lines.filter(function (r) { return r.status === 'paid'; }).reduce(function (s, r) { return s + Number(r.commission_amount || 0); }, 0);
    var balance = Math.max(0, totalEarned - totalPaid);
    var paymentsSum = lines.reduce(function (s, r) { return s + Number(r.payment_amount || 0); }, 0);

    return [
      'Pitthu School ERP - Partner Commission Statement',
      'Partner: ' + (p.business_name || p.partner_name || p.code) + (p.partner_name && p.business_name ? (' (' + p.partner_name + ')') : ''),
      'Code: ' + (p.code || ''),
      'Referred Schools: ' + Number(st.schoolsCount || 0) + ' (Activated: ' + Number(st.activatedCount || 0) + ', Paid: ' + Number(st.paidCount || 0) + ')',
      'Eligible Subscription Payments: ₹' + Math.round(paymentsSum).toLocaleString('en-IN'),
      'Total Commission (' + (p.commission_rate !== undefined && p.commission_rate !== null ? p.commission_rate : 40) + '%): ₹' + Math.round(totalEarned).toLocaleString('en-IN'),
      'Paid So Far: ₹' + Math.round(totalPaid).toLocaleString('en-IN'),
      'Balance Pending: ₹' + Math.round(balance).toLocaleString('en-IN')
    ].join('\n');
  }

  return {
    PLAN_PRESETS: PLAN_PRESETS,
    FUNNEL_STAGES: FUNNEL_STAGES,
    getIstDateString: getIstDateString,
    diffDaysYmd: diffDaysYmd,
    addCalendarMonths: addCalendarMonths,
    extendPaidUntil: extendPaidUntil,
    recomputePaidUntilFromPayments: recomputePaidUntilFromPayments,
    computeActivationStage: computeActivationStage,
    isSubscriptionOverdue: isSubscriptionOverdue,
    computeCallTodayEntry: computeCallTodayEntry,
    computeSubscriptionMetrics: computeSubscriptionMetrics,
    isObviousTestLead: isObviousTestLead,
    filterAndSortFollowups: filterAndSortFollowups,
    formatPlanDisplay: formatPlanDisplay,
    suggestPartnerCode: suggestPartnerCode,
    computeCommissionBaseAmount: computeCommissionBaseAmount,
    isWithinCommissionWindow: isWithinCommissionWindow,
    computeCommissionRecord: computeCommissionRecord,
    applyVoidToCommission: applyVoidToCommission,
    computePartnerSummaryStats: computePartnerSummaryStats,
    buildPartnerWhatsAppStatement: buildPartnerWhatsAppStatement
  };
}));

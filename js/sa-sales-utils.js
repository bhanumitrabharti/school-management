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
      if (!pay) return;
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

  return {
    PLAN_PRESETS: PLAN_PRESETS,
    FUNNEL_STAGES: FUNNEL_STAGES,
    getIstDateString: getIstDateString,
    diffDaysYmd: diffDaysYmd,
    addCalendarMonths: addCalendarMonths,
    extendPaidUntil: extendPaidUntil,
    computeActivationStage: computeActivationStage,
    isSubscriptionOverdue: isSubscriptionOverdue,
    computeCallTodayEntry: computeCallTodayEntry,
    computeSubscriptionMetrics: computeSubscriptionMetrics,
    isObviousTestLead: isObviousTestLead,
    filterAndSortFollowups: filterAndSortFollowups,
    formatPlanDisplay: formatPlanDisplay
  };
}));

(function(root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.PitthuFeeLedger = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function() {
  'use strict';

  function escapeHTML(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatDate(dateStr) {
    if (!dateStr) return '—';
    var months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    var d = new Date(dateStr);
    if (isNaN(d.getTime())) return String(dateStr);
    return d.getDate() + ' ' + months[d.getMonth()] + ' ' + d.getFullYear();
  }

  function formatFeeMonth(monthKey) {
    if (!monthKey) return '';
    var str = String(monthKey).trim();
    if (str.indexOf('-') === 4) {
      var parts = str.split('-');
      var mIdx = parseInt(parts[1], 10) - 1;
      var monthNames = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
      if (mIdx >= 0 && mIdx < 12) {
        return monthNames[mIdx] + ' ' + parts[0];
      }
    }
    return str;
  }

  function getSchoolCode(settings, schoolId) {
    settings = settings || {};
    schoolId = schoolId || '';
    if (settings.schoolCode && String(settings.schoolCode).trim() !== '') {
      return String(settings.schoolCode).trim().toUpperCase();
    }
    if (settings.code && String(settings.code).trim() !== '') {
      return String(settings.code).trim().toUpperCase();
    }
    var name = settings.schoolName || (settings.schoolInfo && settings.schoolInfo.name) || '';
    if (name) {
      var words = name.trim().split(/\s+/).filter(Boolean);
      if (words.length >= 2) {
        var initials = words.map(function(w) { return w[0]; }).join('').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
        if (initials.length >= 2 && initials.length <= 6) return initials;
      }
    }
    var cleanId = String(schoolId).split('_')[0].replace(/[^A-Za-z0-9]/g, '').toUpperCase();
    return cleanId || 'SCH';
  }

  function getReceiptNumber(txn, settings, schoolId) {
    if (txn && txn.receiptNo) return txn.receiptNo;
    settings = settings || {};
    schoolId = schoolId || (txn && txn.schoolId) || '';
    var schoolCode = getSchoolCode(settings, schoolId);
    var idPart = (txn && txn.id) ? String(txn.id).replace(/[^A-Za-z0-9]/g, '').slice(-8).toUpperCase() : '00000000';
    return 'RCP-' + schoolCode + '-' + idPart;
  }

  function numberToIndianWords(num) {
    if (num === null || num === undefined || isNaN(num)) return '';
    num = Number(num);
    if (num === 0) return 'Rupees Zero Only';

    var a = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten',
      'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
    var b = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

    function convertTwoDigits(n) {
      if (n < 20) return a[n];
      var tens = Math.floor(n / 10);
      var unit = n % 10;
      return b[tens] + (unit ? ' ' + a[unit] : '');
    }

    function convertThreeDigits(n) {
      var str = '';
      var hundreds = Math.floor(n / 100);
      var rem = n % 100;
      if (hundreds > 0) {
        str += a[hundreds] + ' Hundred';
        if (rem > 0) str += ' ';
      }
      if (rem > 0) {
        str += convertTwoDigits(rem);
      }
      return str;
    }

    var integerPart = Math.floor(Math.abs(num));
    var paisePart = Math.round((Math.abs(num) - integerPart) * 100);

    var remaining = integerPart;
    var parts = [];

    var crores = Math.floor(remaining / 10000000);
    if (crores > 0) {
      parts.push(convertThreeDigits(crores) + ' Crore');
      remaining %= 10000000;
    }

    var lakhs = Math.floor(remaining / 100000);
    if (lakhs > 0) {
      parts.push(convertTwoDigits(lakhs) + ' Lakh');
      remaining %= 100000;
    }

    var thousands = Math.floor(remaining / 1000);
    if (thousands > 0) {
      parts.push(convertTwoDigits(thousands) + ' Thousand');
      remaining %= 1000;
    }

    if (remaining > 0) {
      parts.push(convertThreeDigits(remaining));
    }

    var result = 'Rupees ' + parts.join(' ');
    if (paisePart > 0) {
      result += ' and ' + convertTwoDigits(paisePart) + ' Paise';
    }
    result += ' Only';
    return result;
  }

  function getFeeDueMetadata(due) {
    if (!due) return { billingDate: '', dueDate: '', feeMonth: '', feeMonthFormatted: '' };
    var bDate = due.billingDate || due.date || '';
    var dDate = due.dueDate || due.date || bDate;
    var monthKey = due.feeMonth || due.billingPeriod || (bDate ? String(bDate).substring(0, 7) : '');
    return {
      billingDate: bDate,
      dueDate: dDate,
      feeMonth: monthKey,
      feeMonthFormatted: formatFeeMonth(monthKey)
    };
  }

  function getActiveFeeHeads(settings, storeFeeHeads, includeOrphans) {
    var s = settings || {};
    var officialHeads = JSON.parse(JSON.stringify(s.feeHeads || storeFeeHeads || []));
    var officialMap = new Map();
    officialHeads.forEach(function(h) {
      if (h && h.id) officialMap.set(h.id, h);
    });

    var heads = officialHeads.slice();

    if (s && s.feeStructure) {
      var keys = new Set();
      Object.values(s.feeStructure).forEach(function(clsFees) {
        if (clsFees && typeof clsFees === 'object') {
          Object.keys(clsFees).forEach(function(k) {
            keys.add(k);
          });
        }
      });

      keys.forEach(function(k) {
        var headId = k;
        if (k === 'tuition') headId = 'fh_tuition';
        else if (k === 'transport') headId = 'fh_transport';
        else if (k === 'exam') headId = 'fh_exam';
        else if (k === 'fine') headId = 'fh_fine';
        else if (k === 'annual') headId = 'fh_annual';
        else if (String(k).indexOf('fh_') !== 0) {
          headId = 'fh_' + k;
        }

        var official = officialMap.get(headId) || officialMap.get(k);
        var exists = heads.some(function(h) { return h.id === headId; });

        if (!exists) {
          if (official) {
            heads.push(official);
          } else {
            heads.push({
              id: headId,
              name: k.charAt(0).toUpperCase() + k.slice(1),
              isOrphan: true
            });
          }
        }
      });
    }

    if (includeOrphans === true) {
      return heads;
    }
    return heads.filter(function(h) { return !h.isOrphan; });
  }

  function getUncoveredTuitionMonths(tuitionCharges) {
    if (!tuitionCharges || !tuitionCharges.length) return '';

    var sorted = tuitionCharges.slice().sort(function(a, b) {
      return new Date(a.date) - new Date(b.date);
    });

    var monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

    var labels = [];
    sorted.forEach(function(d) {
      if (!d.date) return;
      var dt = new Date(d.date);
      if (isNaN(dt.getTime())) return;
      var lbl = monthNames[dt.getMonth()] + ' ' + dt.getFullYear();
      if (labels.indexOf(lbl) === -1) {
        labels.push(lbl);
      }
    });

    if (labels.length === 0) return '';
    if (labels.length === 1 || labels[0] === labels[labels.length - 1]) return labels[0];
    return labels[0] + ' \u2013 ' + labels[labels.length - 1];
  }

  function calculateMonthsOverdue(dues, payments) {
    var tuitionDues = (dues || []).filter(function(d) {
      return d.feeHeadId === 'fh_tuition';
    }).sort(function(a, b) {
      return new Date(a.date) - new Date(b.date);
    });

    if (!tuitionDues.length) return 0;

    var totalTuitionCharged = tuitionDues.reduce(function(sum, d) {
      return sum + (Number(d.amount) || 0);
    }, 0);
    var totalPaid = (payments || []).reduce(function(sum, p) {
      return sum + (Number(p.amount) || 0);
    }, 0);

    if (totalPaid >= totalTuitionCharged) return 0;

    var remaining = totalTuitionCharged - totalPaid;
    var avgMonthlyCharge = totalTuitionCharged / tuitionDues.length;
    if (avgMonthlyCharge <= 0) return 0;
    return Math.floor(remaining / avgMonthlyCharge);
  }

  function _dedupeNonVoidDues(records) {
    var seenDueKeys = new Set();
    var dues = [];
    (records || []).forEach(function(f) {
      if (!f || f.type !== 'due') return;
      var amt = parseFloat(f.amount || 0);
      if (amt <= 0 || f.isVoided || f.isReversal) return;
      var bp = f.billingPeriod || (f.date ? String(f.date).substring(0, 7) : '');
      var head = f.feeHeadId || 'fh_tuition';
      var key = head + '::' + bp;
      if (bp && seenDueKeys.has(key)) return;
      if (bp) seenDueKeys.add(key);
      dues.push(f);
    });
    return dues;
  }

  function getStudentUnpaidDues(studentId, feesList, settings, customTodayStr) {
    var todayStr = customTodayStr || new Date().toISOString().split('T')[0];
    var s = settings || {};
    var graceDays = parseInt(s.gracePeriodDays, 10);
    if (isNaN(graceDays) || graceDays < 0) graceDays = 0;

    var allTxns = Array.isArray(feesList) ? feesList.filter(function(f) {
      return f && f.studentId === studentId && !f.isVoided && !f.isReversal;
    }) : [];

    var dues = [];
    var payments = [];

    allTxns.forEach(function(t) {
      if (t.type === 'due') {
        var meta = getFeeDueMetadata(t);
        dues.push({
          id: t.id,
          feeHeadId: t.feeHeadId || 'custom',
          description: t.description || 'Charge',
          amount: Number(t.amount || 0),
          remaining: Number(t.amount || 0),
          billingDate: meta.billingDate,
          dueDate: meta.dueDate,
          feeMonth: meta.feeMonth,
          feeMonthFormatted: meta.feeMonthFormatted,
          rawTxn: t
        });
      } else if (t.type === 'payment') {
        payments.push(t);
      }
    });

    dues.sort(function(a, b) {
      return String(a.dueDate || a.billingDate).localeCompare(String(b.dueDate || b.billingDate));
    });

    payments.forEach(function(p) {
      if (Array.isArray(p.allocations) && p.allocations.length > 0) {
        p.allocations.forEach(function(alloc) {
          var allocAmt = Number(alloc.amount || 0);
          if (alloc.dueId) {
            var targetDue = dues.find(function(d) { return d.id === alloc.dueId; });
            if (targetDue && targetDue.remaining > 0) {
              var deduct = Math.min(targetDue.remaining, allocAmt);
              targetDue.remaining -= deduct;
              allocAmt -= deduct;
            }
          }
          if (allocAmt > 0) {
            for (var i = 0; i < dues.length; i++) {
              if (allocAmt <= 0) break;
              if (dues[i].remaining > 0 && (!alloc.feeHeadId || dues[i].feeHeadId === alloc.feeHeadId)) {
                var dDeduct = Math.min(dues[i].remaining, allocAmt);
                dues[i].remaining -= dDeduct;
                allocAmt -= dDeduct;
              }
            }
          }
        });
      } else {
        var unallocatedAmt = Number(p.amount || 0) + Number(p.discount || 0);
        for (var i = 0; i < dues.length; i++) {
          if (unallocatedAmt <= 0) break;
          if (dues[i].remaining > 0) {
            var deduct = Math.min(dues[i].remaining, unallocatedAmt);
            dues[i].remaining -= deduct;
            unallocatedAmt -= deduct;
          }
        }
      }
    });

    var unpaidDues = [];
    dues.forEach(function(d) {
      if (d.remaining > 0) {
        var dTime = new Date(d.dueDate || d.billingDate).getTime();
        var overdueDeadlineStr = d.dueDate || d.billingDate;
        if (!isNaN(dTime)) {
          var deadlineMs = dTime + (graceDays * 86400000);
          overdueDeadlineStr = new Date(deadlineMs).toISOString().split('T')[0];
        }
        var isOverdue = todayStr > overdueDeadlineStr;
        unpaidDues.push(Object.assign({}, d, {
          isPartiallyPaid: d.remaining < d.amount,
          isOverdue: isOverdue,
          overdueDeadline: overdueDeadlineStr
        }));
      }
    });

    return unpaidDues;
  }

  function generateFeeStatement(studentOrId, studentsList, feesList, settings, customTodayStr) {
    var student = null;
    var sId = '';
    if (studentOrId && typeof studentOrId === 'object') {
      student = Object.assign({}, studentOrId);
      sId = student.id;
    } else {
      sId = studentOrId;
      var found = (studentsList || []).find(function(s) { return s && s.id === sId; });
      if (found) student = Object.assign({}, found);
    }
    if (!student) return null;

    if (!student.name) {
      student.name = ((student.firstName || '') + ' ' + (student.lastName || '')).trim();
    }

    var allRecords = (feesList || []).filter(function(f) {
      return f && f.studentId === sId;
    });

    var dues = _dedupeNonVoidDues(allRecords);
    var payments = allRecords.filter(function(f) { return f.type === 'payment' && !f.isVoided && !f.isReversal; });

    var totalCharged = dues.reduce(function(sum, d) { return sum + (Number(d.amount) || 0); }, 0);
    var totalPaid = payments.reduce(function(sum, p) { return sum + (Number(p.amount) || 0); }, 0);
    var totalDiscount = payments.reduce(function(sum, p) { return sum + (Number(p.discount) || 0); }, 0);
    var netDue = Math.max(0, totalCharged - (totalPaid + totalDiscount));

    var today = customTodayStr ? new Date(customTodayStr) : new Date();
    if (isNaN(today.getTime())) today = new Date();
    var currentMonthStart = today.getFullYear() + '-' + String(today.getMonth() + 1).padStart(2, '0') + '-01';

    var currentMonthCharges = dues.filter(function(d) { return String(d.date || '') >= currentMonthStart; });
    var priorCharges = dues.filter(function(d) { return String(d.date || '') < currentMonthStart; });

    var priorChargesTotal = priorCharges.reduce(function(sum, d) { return sum + (Number(d.amount) || 0); }, 0);

    var feeHeadsList = getActiveFeeHeads(settings, (settings && settings.feeHeads) || [], false);
    var currentMonthGrouped = {};
    currentMonthCharges.forEach(function(d) {
      var fh = feeHeadsList.find(function(h) { return h.id === d.feeHeadId; });
      var headName = fh ? fh.name : (d.description || 'Custom Charge');
      if (!currentMonthGrouped[headName]) currentMonthGrouped[headName] = 0;
      currentMonthGrouped[headName] += Number(d.amount) || 0;
    });

    var tuitionCharges = dues.filter(function(d) { return d.feeHeadId === 'fh_tuition'; });
    var tuitionMonths = getUncoveredTuitionMonths(tuitionCharges);

    var sortedPayments = payments.slice().sort(function(a, b) {
      return new Date(b.date) - new Date(a.date);
    });
    var lastPaymentDate = sortedPayments.length > 0 ? sortedPayments[0].date : null;
    var monthsOverdue = calculateMonthsOverdue(dues, payments);

    return {
      student: student,
      rollNumber: student.rollNumber || student.rollNo || '',
      currentMonthGrouped: currentMonthGrouped,
      currentMonthTotal: Object.values(currentMonthGrouped).reduce(function(a, b) { return a + b; }, 0),
      priorChargesTotal: priorChargesTotal,
      totalCharged: totalCharged,
      totalDues: totalCharged,
      totalPaid: totalPaid,
      totalDiscount: totalDiscount,
      netDue: netDue,
      outstanding: netDue,
      lastPaymentDate: lastPaymentDate,
      monthsOverdue: monthsOverdue,
      tuitionMonths: tuitionMonths
    };
  }

  function getStudentFeeStats(studentOrId, studentsList, feesList, settings, customTodayStr) {
    var stmt = generateFeeStatement(studentOrId, studentsList, feesList, settings, customTodayStr);
    if (!stmt) {
      return { totalDues: 0, totalPaid: 0, totalDiscount: 0, outstanding: 0 };
    }
    return {
      totalDues: stmt.totalCharged,
      totalPaid: stmt.totalPaid,
      totalDiscount: stmt.totalDiscount || 0,
      outstanding: stmt.netDue
    };
  }

  function getStudentLedger(studentId, feesList, settings, customTodayStr, studentObj) {
    var studentFees = (feesList || []).filter(function(f) {
      return f && f.studentId === studentId;
    });

    studentFees.sort(function(a, b) {
      return new Date(a.date || a.timestamp || 0) - new Date(b.date || b.timestamp || 0);
    });

    var seenDueKeys = new Set();
    var filteredFees = [];
    studentFees.forEach(function(f) {
      if (f.type === 'due') {
        var amt = parseFloat(f.amount || 0);
        if (amt <= 0) return;
        var bp = f.billingPeriod || (f.date ? String(f.date).substring(0, 7) : '');
        var head = f.feeHeadId || 'fh_tuition';
        var key = head + '::' + bp;
        if (bp && seenDueKeys.has(key)) return;
        if (bp) seenDueKeys.add(key);
      }
      filteredFees.push(f);
    });

    var activeHeads = getActiveFeeHeads(settings, (settings && settings.feeHeads) || [], false);
    var runningBalance = 0;
    var transactions = filteredFees.map(function(t) {
      var amt = parseFloat(t.amount || 0);
      var disc = parseFloat(t.discount || 0);
      if (t.type === 'due') {
        if (!t.isVoided) runningBalance += amt;
      } else {
        if (!t.isVoided) runningBalance -= (amt + disc);
      }

      var headName = '';
      if (t.type === 'due') {
        var fh = activeHeads.find(function(x) { return x.id === t.feeHeadId; });
        headName = fh ? fh.name : 'Custom Charge';
      }

      var desc = t.description;
      if (!desc) {
        if (t.type === 'due') {
          desc = headName;
        } else {
          var pDesc = 'Payment (' + (t.mode || 'Cash') + ')';
          if (disc > 0) {
            pDesc += ' [\u20B9' + disc.toLocaleString('en-IN') + ' disc]';
          }
          if (Array.isArray(t.allocations) && t.allocations.length > 0) {
            var allocStr = t.allocations.map(function(a) {
              return (a.feeHeadName || a.feeHeadId) + ': \u20B9' + Number(a.amount).toLocaleString('en-IN');
            }).join(', ');
            pDesc += ' (' + allocStr + ')';
          }
          desc = pDesc;
        }
      }

      var isAuto = t.type === 'due' && (
        (t.billingPeriod && t.billingPeriod !== 'manual' && t.billingPeriod !== 'custom') ||
        !!t.originatingDueId ||
        !!t.extraChargeId ||
        (desc && (desc.indexOf('Monthly') !== -1 || desc.indexOf('Late Fee') !== -1))
      );

      return {
        id: t.id,
        date: t.date,
        timestamp: t.timestamp || null,
        type: t.type,
        subType: t.subType || null,
        receiptNo: t.receiptNo || null,
        isVoided: !!t.isVoided,
        isReversal: !!t.isReversal,
        isAuto: isAuto,
        voidReason: t.voidReason || null,
        voidedAt: t.voidedAt || null,
        voidedBy: t.voidedBy || null,
        originalTxnId: t.originalTxnId || null,
        feeHeadId: t.feeHeadId || null,
        amount: amt,
        discount: disc,
        discountType: t.discountType || null,
        discountValue: t.discountValue || 0,
        grossAmount: parseFloat(t.grossAmount || (amt + disc)),
        allocations: t.allocations || null,
        description: desc,
        mode: t.mode,
        remarks: t.remarks,
        balance: Math.max(0, runningBalance)
      };
    });

    var sObj = studentObj || { id: studentId };
    var stats = getStudentFeeStats(sObj, studentObj ? [studentObj] : [sObj], feesList, settings, customTodayStr);

    return {
      transactions: transactions,
      totalDues: stats.totalDues,
      totalPaid: stats.totalPaid,
      totalDiscount: stats.totalDiscount || 0,
      outstanding: stats.outstanding
    };
  }

  function getSessionDateRange(settings, customTodayStr) {
    var s = settings || {};
    var sm = parseInt(s.financialYearStartMonth, 10);
    if (isNaN(sm) || sm < 1 || sm > 12) sm = 4;
    var ref = customTodayStr ? new Date(customTodayStr) : new Date();
    if (isNaN(ref.getTime())) ref = new Date();
    var y = ref.getFullYear();
    var m = ref.getMonth() + 1;
    var startYear = (m >= sm) ? y : (y - 1);
    var endYear = startYear + 1;
    var startMonth = String(sm).padStart(2, '0');
    var endMonthNum = sm === 1 ? 12 : (sm - 1);
    var endMonth = String(endMonthNum).padStart(2, '0');
    var endY = sm === 1 ? startYear : endYear;
    var lastDay = new Date(endY, endMonthNum, 0).getDate();
    return {
      startDate: startYear + '-' + startMonth + '-01',
      endDate: endY + '-' + endMonth + '-' + String(lastDay).padStart(2, '0')
    };
  }

  function generateFeeReceiptHTML(txn, student, currentBalance, isDuplicate, settings, schoolId) {
    settings = settings || {};
    var schoolInfo = settings.schoolInfo || {};

    var schoolName = settings.schoolName || schoolInfo.name || '';
    var schoolAddress = settings.address || schoolInfo.address || '';
    var schoolPhone = settings.phone || schoolInfo.phone || '';
    var schoolEmail = settings.email || schoolInfo.email || '';
    var logoUrl = (typeof window !== 'undefined' && window.SchoolApp && typeof window.SchoolApp.getLogoUrl === 'function') ? window.SchoolApp.getLogoUrl(settings) : (settings.logoStorageUrl || settings.logoUrl || settings.schoolLogo || schoolInfo.logoStorageUrl || schoolInfo.logoUrl || schoolInfo.schoolLogo || '');
    var sigUrl = settings.principalSignatureStorageUrl || settings.signatureStorageUrl || settings.signatureUrl || settings.principalSignatureUrl || schoolInfo.principalSignatureStorageUrl || schoolInfo.signatureUrl || '';
    var primaryColor = (settings.branding && settings.branding.primaryColor) || '#1E3A8A';

    var receiptNo = getReceiptNumber(txn, settings, schoolId);

    var studentName = 'N/A';
    if (student) {
      studentName = student.name || ((student.firstName || '') + ' ' + (student.lastName || '')).trim() || 'N/A';
    }
    var classSec = student ? ('Class ' + (student.class || '-') + (student.section ? ' - ' + student.section : '')) : 'N/A';
    var rollNo = student ? (student.rollNumber || student.rollNo || '—') : '—';
    var admNo = student ? (student.admissionNumber || student.admissionNo || student.scholarNumber || student.rollNumber || '—') : '—';

    var payDate = txn.date ? formatDate(txn.date) : formatDate(new Date().toISOString().split('T')[0]);
    if (txn.timestamp) {
      try {
        var timeStr = new Date(txn.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        payDate += ' ' + timeStr;
      } catch (e) {}
    }

    var amount = Number(txn.amount || 0);
    var mode = txn.mode || 'Cash';
    var remarks = txn.remarks || 'Fee Payment';

    var html = '';
    html += '<div style="max-width:680px; margin:0 auto; padding:24px; border:2px solid ' + primaryColor + '; border-radius:10px; background:#ffffff; font-family:Inter, Arial, sans-serif; color:#1e293b; box-sizing:border-box;">';

    if (txn.isVoided) {
      html += '<div style="background:#fee2e2; border:2px solid #ef4444; color:#b91c1c; font-weight:800; text-align:center; padding:10px; margin-bottom:14px; border-radius:6px; font-size:15px; text-transform:uppercase; letter-spacing:1px;">⚠️ VOIDED / CANCELLED RECEIPT (Reason: ' + escapeHTML(txn.voidReason || 'Admin reversal') + ')</div>';
    }

    html += '  <div style="display:flex; align-items:center; justify-content:space-between; border-bottom:2px solid ' + primaryColor + '; padding-bottom:14px; margin-bottom:16px;">';
    html += '    <div style="display:flex; align-items:center; gap:14px;">';
    if (logoUrl) {
      html += '      <img src="' + escapeHTML(logoUrl) + '" alt="Logo" style="max-height:64px; max-width:64px; object-fit:contain; border-radius:6px;" />';
    } else {
      html += '      <div style="width:52px; height:52px; border-radius:8px; background:' + primaryColor + '; color:#fff; display:flex; align-items:center; justify-content:center; font-weight:700; font-size:22px; font-family:\'Poppins\',sans-serif;">' + escapeHTML(schoolName.charAt(0)) + '</div>';
    }
    html += '      <div>';
    html += '        <h1 style="margin:0; font-size:22px; font-weight:800; color:' + primaryColor + '; font-family:\'Poppins\', sans-serif; text-transform:uppercase; letter-spacing:0.5px;">' + escapeHTML(schoolName) + '</h1>';
    if (schoolAddress) html += '        <p style="margin:2px 0 0 0; font-size:12px; color:#64748b;">' + escapeHTML(schoolAddress) + '</p>';
    if (schoolPhone || schoolEmail) {
      var contactParts = [];
      if (schoolPhone) contactParts.push('Ph: ' + escapeHTML(schoolPhone));
      if (schoolEmail) contactParts.push('Email: ' + escapeHTML(schoolEmail));
      html += '        <p style="margin:2px 0 0 0; font-size:11px; color:#64748b;">' + contactParts.join(' | ') + '</p>';
    }
    html += '      </div>';
    html += '    </div>';

    html += '    <div style="text-align:right;">';
    html += '      <div style="background:' + primaryColor + '; color:#ffffff; padding:6px 14px; border-radius:6px; font-size:13px; font-weight:700; font-family:\'Poppins\',sans-serif; letter-spacing:1px; display:inline-block;">FEE RECEIPT</div>';
    html += '      <div style="margin-top:6px; font-size:11px; color:#64748b; font-weight:600;">' + (isDuplicate ? 'Duplicate Copy' : 'Original Copy') + '</div>';
    html += '    </div>';
    html += '  </div>';

    html += '  <div style="display:grid; grid-template-columns: 1fr 1fr; gap:12px; background:#f8fafc; padding:12px 16px; border-radius:8px; border:1px solid #e2e8f0; margin-bottom:16px; font-size:12px;">';
    html += '    <div>';
    html += '      <div style="margin-bottom:4px;"><strong style="color:#475569;">Receipt No:</strong> <span style="font-weight:700; color:' + primaryColor + ';">' + escapeHTML(receiptNo) + '</span></div>';
    html += '      <div style="margin-bottom:4px;"><strong style="color:#475569;">Date & Time:</strong> <span>' + escapeHTML(payDate) + '</span></div>';
    html += '      <div><strong style="color:#475569;">Payment Mode:</strong> <span style="font-weight:600; text-transform:uppercase; color:#059669;">' + escapeHTML(mode) + '</span></div>';
    html += '    </div>';
    html += '    <div>';
    html += '      <div style="margin-bottom:4px;"><strong style="color:#475569;">Student Name:</strong> <span style="font-weight:700; color:#0f172a;">' + escapeHTML(studentName) + '</span></div>';
    html += '      <div style="margin-bottom:4px;"><strong style="color:#475569;">Class & Sec:</strong> <span>' + escapeHTML(classSec) + '</span></div>';
    html += '      <div style="margin-bottom:4px;"><strong style="color:#475569;">Roll No:</strong> <span>' + escapeHTML(rollNo) + '</span></div>';
    html += '      <div><strong style="color:#475569;">Admission No:</strong> <span>' + escapeHTML(admNo) + '</span></div>';
    html += '    </div>';
    html += '  </div>';

    html += '  <table style="width:100%; border-collapse:collapse; margin-bottom:16px; font-size:13px;">';
    html += '    <thead>';
    html += '      <tr style="background:' + primaryColor + '; color:#ffffff;">';
    html += '        <th style="padding:8px 12px; text-align:left; font-weight:600; border-top-left-radius:6px;">Particulars / Description</th>';
    html += '        <th style="padding:8px 12px; text-align:left; font-weight:600;">Remarks</th>';
    html += '        <th style="padding:8px 12px; text-align:right; font-weight:600; border-top-right-radius:6px;">Amount (\u20B9)</th>';
    html += '      </tr>';
    html += '    </thead>';
    html += '    <tbody>';

    var discountAmt = Number(txn.discount || 0);
    var hasAllocations = Array.isArray(txn.allocations) && txn.allocations.length > 0;

    if (hasAllocations) {
      txn.allocations.forEach(function(a) {
        var allocHeadName = escapeHTML(a.feeHeadName || a.feeHeadId || 'Fee Head');
        var allocPeriodStr = formatFeeMonth(a.feeMonth || a.billingPeriod);
        if (allocPeriodStr && allocHeadName.indexOf(allocPeriodStr) === -1) {
          allocHeadName += ' <span style="font-size:11px; color:#64748b; font-weight:normal;">(' + escapeHTML(allocPeriodStr) + ')</span>';
        }
        html += '      <tr style="border-bottom:1px solid #e2e8f0;">';
        html += '        <td style="padding:8px 12px; font-weight:500;">' + allocHeadName + '</td>';
        html += '        <td style="padding:8px 12px; color:#64748b;">' + escapeHTML(remarks) + '</td>';
        html += '        <td style="padding:8px 12px; text-align:right; font-weight:600; color:#0f172a;">\u20B9' + Number(a.amount || 0).toLocaleString('en-IN') + '.00</td>';
        html += '      </tr>';
      });
    } else {
      var displayGross = discountAmt > 0 ? (amount + discountAmt) : amount;
      html += '      <tr style="border-bottom:1px solid #e2e8f0;">';
      html += '        <td style="padding:10px 12px; font-weight:500;">School Fee Payment</td>';
      html += '        <td style="padding:10px 12px; color:#64748b;">' + escapeHTML(remarks) + '</td>';
      html += '        <td style="padding:10px 12px; text-align:right; font-weight:700; color:#0f172a;">\u20B9' + displayGross.toLocaleString('en-IN') + '.00</td>';
      html += '      </tr>';
    }

    if (discountAmt > 0) {
      var grossAmt = Number(txn.grossAmount || (amount + discountAmt));
      if (hasAllocations) {
        html += '      <tr style="background:#fafafa; font-size:12px; border-bottom:1px solid #e2e8f0;">';
        html += '        <td colspan="2" style="padding:6px 12px; text-align:right; color:#64748b; font-weight:600;">Gross Due Settled:</td>';
        html += '        <td style="padding:6px 12px; text-align:right; font-weight:600; color:#334155;">\u20B9' + grossAmt.toLocaleString('en-IN') + '.00</td>';
        html += '      </tr>';
      }
      var discLabel = 'Discount / Concession';
      if (txn.discountType === 'percentage' && txn.discountValue) {
        discLabel += ' (' + txn.discountValue + '%)';
      }
      html += '      <tr style="background:#fff1f2; font-size:12px; border-bottom:1px solid #e2e8f0; color:#e11d48;">';
      html += '        <td colspan="2" style="padding:6px 12px; text-align:right; font-weight:600;">' + discLabel + ':</td>';
      html += '        <td style="padding:6px 12px; text-align:right; font-weight:700;">-\u20B9' + discountAmt.toLocaleString('en-IN') + '.00</td>';
      html += '      </tr>';
    }

    html += '      <tr style="background:#f1f5f9; font-weight:700;">';
    html += '        <td colspan="2" style="padding:10px 12px; text-align:right; font-size:13px; color:#334155;">TOTAL RECEIVED:</td>';
    html += '        <td style="padding:10px 12px; text-align:right; font-size:14px; color:' + primaryColor + ';">\u20B9' + amount.toLocaleString('en-IN') + '.00</td>';
    html += '      </tr>';
    if (currentBalance !== undefined && currentBalance !== null) {
      var balColor = currentBalance > 0 ? '#d97706' : '#059669';
      var balText = currentBalance > 0 ? ('\u20B9' + currentBalance.toLocaleString('en-IN') + '.00 Due') : 'Cleared (\u20B90)';
      html += '      <tr style="background:#fafafa; font-size:12px;">';
      html += '        <td colspan="2" style="padding:8px 12px; text-align:right; color:#64748b; font-weight:600;">Remaining Balance:</td>';
      html += '        <td style="padding:8px 12px; text-align:right; font-weight:700; color:' + balColor + ';">' + balText + '</td>';
      html += '      </tr>';
    }
    html += '    </tbody>';
    html += '  </table>';

    var inWords = numberToIndianWords(amount);
    if (inWords) {
      html += '  <div style="margin-bottom:16px; padding:8px 12px; background:#f8fafc; border-radius:6px; border:1px solid #e2e8f0; font-size:12px; color:#334155;">';
      html += '    <strong>Amount in Words:</strong> <span style="font-style:italic; font-weight:600;">' + escapeHTML(inWords) + '</span>';
      html += '  </div>';
    }

    html += '  <div style="display:flex; justify-content:space-between; align-items:flex-end; margin-top:28px; padding-top:12px;">';
    html += '    <div style="font-size:11px; color:#94a3b8;">';
    html += '      <div>Txn Ref: ' + escapeHTML(txn.id || 'N/A') + '</div>';
    html += '      <div>This is a computer generated digital fee receipt.</div>';
    html += '    </div>';
    html += '    <div style="text-align:center;">';
    if (sigUrl) {
      html += '      <img src="' + escapeHTML(sigUrl) + '" alt="Signature" style="max-height:44px; max-width:140px; object-fit:contain; display:block; margin:0 auto 4px auto;" />';
    }
    html += '      <div style="width:160px; border-bottom:1.5px dashed #94a3b8; margin:0 auto 4px auto;"></div>';
    html += '      <div style="font-size:11px; font-weight:600; color:#475569;">Principal / Authorized Signatory</div>';
    html += '    </div>';
    html += '  </div>';

    html += '</div>';

    return html;
  }

  return {
    escapeHTML: escapeHTML,
    formatDate: formatDate,
    formatFeeMonth: formatFeeMonth,
    getSchoolCode: getSchoolCode,
    getReceiptNumber: getReceiptNumber,
    numberToIndianWords: numberToIndianWords,
    getFeeDueMetadata: getFeeDueMetadata,
    getActiveFeeHeads: getActiveFeeHeads,
    getUncoveredTuitionMonths: getUncoveredTuitionMonths,
    calculateMonthsOverdue: calculateMonthsOverdue,
    getStudentUnpaidDues: getStudentUnpaidDues,
    generateFeeStatement: generateFeeStatement,
    getStudentFeeStats: getStudentFeeStats,
    getStudentLedger: getStudentLedger,
    getSessionDateRange: getSessionDateRange,
    generateFeeReceiptHTML: generateFeeReceiptHTML
  };
});

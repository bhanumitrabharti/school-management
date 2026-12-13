/**
 * js/parents.js
 * Pitthu Parent Portal — Lightweight Client Controller
 * Version: v102
 *
 * Handles:
 *   - Turnstile verification
 *   - Email OTP request & verification
 *   - Firebase custom token authentication
 *   - Real-time parent context loading
 *   - Multi-school & multi-child navigation (sibling switcher)
 *   - Dynamic school feature module toggles (cards only for enabled modules)
 *   - Lazy module views: Attendance, Timetable, Notices, Exams & Results
 */

import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.8.1/firebase-app.js';
import { getAuth, signInWithCustomToken, onAuthStateChanged, signOut, connectAuthEmulator } from 'https://www.gstatic.com/firebasejs/10.8.1/firebase-auth.js';

// Firebase Client Configuration
const firebaseConfig = {
  apiKey: "AIzaSyAPKi-0EjMjsA9q60rwEHeI2T9HTWPGklo",
  authDomain: "ctrl-shift-solutions.firebaseapp.com",
  projectId: "ctrl-shift-solutions",
  storageBucket: "ctrl-shift-solutions.firebasestorage.app",
  messagingSenderId: "148856611397",
  appId: "1:148856611397:web:0f41ab3bc09e99eb03108c"
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
if (typeof location !== 'undefined' && (location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
  try {
    connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  } catch (_) {}
}

// Application State
const state = {
  email: '',
  sessionId: '',
  resendCooldownSeconds: 60,
  resendTimerId: null,
  schools: [],
  activeSchoolId: null,
  activeStudentId: null,
  activeModule: null, // null = home, 'attendance' | 'timetable' | 'notices' | 'exams'
  turnstileWidgetId: null,
  turnstileToken: '',
  attendanceMonth: null,
  timetableDay: null,
  examTermId: null
};

// --- Context Caching (C3: Parent Portal Quick Open) ---
const PARENT_CONTEXT_CACHE_KEY = 'paathshala_parent_context_v1';

function sanitizeContextForCache(schools) {
  if (!Array.isArray(schools)) return [];
  return schools.map(s => ({
    schoolId: s.schoolId,
    schoolName: s.schoolName,
    toggles: s.toggles || {},
    hasUpiId: Boolean(s.hasUpiId),
    portalSettings: {
      theme: s.portalSettings && s.portalSettings.theme,
      branding: s.portalSettings && s.portalSettings.branding,
      modules: s.portalSettings && s.portalSettings.modules
    },
    students: (s.students || []).map(stu => ({
      id: stu.id,
      name: stu.name,
      class: stu.class,
      section: stu.section,
      rollNumber: stu.rollNumber,
      admissionNumber: stu.admissionNumber,
      photoUrl: stu.photoUrl
    }))
  }));
}

function saveCachedContext(schools, selectedSchoolId) {
  try {
    const cleanSchools = sanitizeContextForCache(schools);
    const payload = {
      schools: cleanSchools,
      selectedSchoolId: selectedSchoolId || (cleanSchools[0] && cleanSchools[0].schoolId),
      timestamp: Date.now()
    };
    localStorage.setItem(PARENT_CONTEXT_CACHE_KEY, JSON.stringify(payload));
  } catch (e) {
    console.warn('[Parents] Failed to save context cache:', e);
  }
}

function clearCachedContext() {
  try {
    localStorage.removeItem(PARENT_CONTEXT_CACHE_KEY);
  } catch (_) {}
}

// DOM Elements
const elements = {
  viewEmail: document.getElementById('view-email'),
  viewOtp: document.getElementById('view-otp'),
  viewSchoolSelect: document.getElementById('view-school-select'),
  viewParentApp: document.getElementById('view-parent-app'),
  sectionHomeDashboard: document.getElementById('section-home-dashboard'),
  sectionModuleSubview: document.getElementById('section-module-subview'),
  
  formEmail: document.getElementById('form-email'),
  inputEmail: document.getElementById('input-email'),
  btnSendOtp: document.getElementById('btn-send-otp'),
  emailAlert: document.getElementById('email-alert'),
  
  formOtp: document.getElementById('form-otp'),
  inputOtp: document.getElementById('input-otp'),
  btnVerifyOtp: document.getElementById('btn-verify-otp'),
  btnResendOtp: document.getElementById('btn-resend-otp'),
  resendCountdown: document.getElementById('resend-countdown'),
  otpSentEmail: document.getElementById('otp-sent-email'),
  otpAlert: document.getElementById('otp-alert'),
  linkChangeEmail: document.getElementById('link-change-email'),
  
  schoolsList: document.getElementById('schools-list'),
  activeSchoolName: document.getElementById('active-school-name'),
  btnSwitchSchool: document.getElementById('btn-switch-school'),
  childPills: document.getElementById('child-pills'),
  
  studentName: document.getElementById('student-name'),
  studentSchoolDisplay: document.getElementById('student-school-display'),
  tagClassSec: document.getElementById('tag-class-sec'),
  tagRoll: document.getElementById('tag-roll'),
  tagAdm: document.getElementById('tag-adm'),
  avatarBox: document.getElementById('student-avatar-box'),
  avatarFallback: document.getElementById('student-avatar-fallback'),
  avatarImg: document.getElementById('student-avatar-img'),
  modulesContainer: document.getElementById('modules-container'),

  btnBackDashboard: document.getElementById('btn-back-dashboard'),
  subviewHeaderTitle: document.getElementById('subview-header-title'),
  
  subviewAttendance: document.getElementById('subview-attendance'),
  attendanceMonthSelect: document.getElementById('attendance-month-select'),
  attendanceStatusBadge: document.getElementById('attendance-status-badge'),
  attKpiPct: document.getElementById('att-kpi-pct'),
  attKpiTotal: document.getElementById('att-kpi-total'),
  attKpiPresent: document.getElementById('att-kpi-present'),
  attKpiAbsent: document.getElementById('att-kpi-absent'),
  attKpiLate: document.getElementById('att-kpi-late'),
  attendanceContentContainer: document.getElementById('attendance-content-container'),
  
  subviewTimetable: document.getElementById('subview-timetable'),
  timetableDayPills: document.getElementById('timetable-day-pills'),
  timetableContentContainer: document.getElementById('timetable-content-container'),
  
  subviewNotices: document.getElementById('subview-notices'),
  noticesContentContainer: document.getElementById('notices-content-container'),
  modalNoticeOverlay: document.getElementById('modal-notice-overlay'),
  modalNoticeTitle: document.getElementById('modal-notice-title'),
  modalNoticeDate: document.getElementById('modal-notice-date'),
  modalNoticePriority: document.getElementById('modal-notice-priority'),
  modalNoticeMessage: document.getElementById('modal-notice-message'),
  btnCloseNoticeModal: document.getElementById('btn-close-notice-modal'),
  btnCloseNoticeModal2: document.getElementById('btn-close-notice-modal-2'),

  subviewExams: document.getElementById('subview-exams'),
  examTermSelect: document.getElementById('exam-term-select'),
  examResultsContainer: document.getElementById('exam-results-container'),

  subviewFees: document.getElementById('subview-fees'),
  feesContentContainer: document.getElementById('fees-content-container'),
  subviewHomework: document.getElementById('subview-homework'),
  homeworkContentContainer: document.getElementById('homework-content-container'),
  modalReceiptOverlay: document.getElementById('modal-receipt-overlay'),
  modalReceiptBody: document.getElementById('modal-receipt-body'),
  btnCloseReceiptModal: document.getElementById('btn-close-receipt-modal'),
  btnCloseReceiptModal2: document.getElementById('btn-close-receipt-modal-2'),
  btnPrintReceiptModal: document.getElementById('btn-print-receipt-modal'),
  
  btnThemeToggle: document.getElementById('btn-theme-toggle'),
  themeIcon: document.getElementById('theme-icon'),
  btnLogout: document.getElementById('btn-logout'),
  brandLink: document.getElementById('brand-link')
};

// --- Theme Management ---
function initTheme() {
  const saved = localStorage.getItem('paathshala_parent_theme');
  const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  const theme = saved || (prefersDark ? 'dark' : 'light');
  document.documentElement.setAttribute('data-theme', theme);
  updateThemeIcon(theme);
}

function toggleTheme() {
  const current = document.documentElement.getAttribute('data-theme') || 'light';
  const next = current === 'dark' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  localStorage.setItem('paathshala_parent_theme', next);
  updateThemeIcon(next);
}

function updateThemeIcon(theme) {
  if (elements.themeIcon) {
    elements.themeIcon.textContent = theme === 'dark' ? 'light_mode' : 'dark_mode';
  }
}

// --- Navigation / Views ---
function showView(viewName) {
  [elements.viewEmail, elements.viewOtp, elements.viewSchoolSelect, elements.viewParentApp].forEach(el => {
    if (el) el.classList.add('hidden');
  });

  if (viewName === 'email') elements.viewEmail.classList.remove('hidden');
  if (viewName === 'otp') elements.viewOtp.classList.remove('hidden');
  if (viewName === 'school-select') elements.viewSchoolSelect.classList.remove('hidden');
  if (viewName === 'dashboard' || viewName === 'parent-app') {
    elements.viewParentApp.classList.remove('hidden');
    elements.btnLogout.classList.remove('hidden');
  } else {
    elements.btnLogout.classList.add('hidden');
  }
}

function showAlert(alertEl, message, type = 'danger') {
  if (!alertEl) return;
  alertEl.className = `alert alert-${type}`;
  alertEl.innerHTML = `<span class="material-icons-round" style="font-size:18px;">${type === 'danger' ? 'error' : (type === 'success' ? 'check_circle' : 'info')}</span><span>${escapeHTML(message)}</span>`;
  alertEl.classList.remove('hidden');
}

function hideAlert(alertEl) {
  if (alertEl) alertEl.classList.add('hidden');
}

function escapeHTML(str) {
  return String(str || '').replace(/[&<>'"]/g, tag => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    "'": '&#39;',
    '"': '&quot;'
  }[tag] || tag));
}

function formatNoticeDate(rawDate) {
  if (!rawDate) return '';
  try {
    const d = new Date(rawDate.includes('T') ? rawDate : rawDate + 'T00:00:00');
    if (isNaN(d.getTime())) return rawDate;
    return new Intl.DateTimeFormat('en-IN', {
      day: 'numeric',
      month: 'short',
      year: 'numeric'
    }).format(d).replace('Sept', 'Sep');
  } catch (_) {
    return rawDate;
  }
}

export function getPeriodTimeStr(pNum, dayName, settings = {}) {
  const p = parseInt(pNum, 10);
  if (isNaN(p) || p <= 0) return '';

  if (settings.periodTimes && (settings.periodTimes[pNum] || settings.periodTimes[String(pNum)])) {
    const pt = settings.periodTimes[pNum] || settings.periodTimes[String(pNum)];
    if (typeof pt === 'string') return pt;
    if (pt && pt.start && pt.end) return `${pt.start} - ${pt.end}`;
  }

  const isSaturday = String(dayName || '').toLowerCase().startsWith('sat');
  const startTime = isSaturday ? (settings.satStartTime || "08:00") : (settings.startTime || (settings.startHour ? `${String(settings.startHour).padStart(2, '0')}:00` : "08:00"));
  const endTime = isSaturday ? (settings.satEndTime || "12:30") : (settings.endTime || "14:00");
  const totalPeriods = parseInt(isSaturday ? (settings.satTotalPeriods || 6) : (settings.totalPeriods || 8), 10) || 8;
  const lunchAfter = parseInt(isSaturday ? (settings.satLunchAfterPeriod || 0) : (settings.lunchAfterPeriod !== undefined ? settings.lunchAfterPeriod : 4), 10);
  const lunchDur = parseInt(isSaturday ? (settings.satLunchDuration !== undefined ? settings.satLunchDuration : (settings.lunchDuration || 0)) : (settings.lunchDuration !== undefined ? settings.lunchDuration : 30), 10);

  function timeToMin(timeStr) {
    const parts = String(timeStr || "08:00").split(':');
    const hours = parseInt(parts[0], 10) || 0;
    const minutes = parseInt(parts[1], 10) || 0;
    return hours * 60 + minutes;
  }

  const startMin = timeToMin(startTime);
  const endMin = timeToMin(endTime);
  const effectiveLunchDur = (lunchAfter > 0 && lunchAfter < totalPeriods && !isNaN(lunchDur)) ? lunchDur : 0;
  const totalAvailMin = endMin - startMin;
  const totalTeachingMin = totalAvailMin - effectiveLunchDur;
  const periodDur = Math.floor(totalTeachingMin / totalPeriods);
  const remainder = totalTeachingMin % totalPeriods;

  let currentMin = startMin;
  let pStart = startMin;
  let pEnd = startMin;

  for (let i = 1; i <= totalPeriods; i++) {
    let currentPeriodDur = periodDur;
    if (i === totalPeriods) {
      currentPeriodDur += remainder;
    }
    const startOfPeriod = currentMin;
    const endOfPeriod = currentMin + currentPeriodDur;
    if (i === p) {
      pStart = startOfPeriod;
      pEnd = endOfPeriod;
      break;
    }
    currentMin = endOfPeriod;
    if (lunchAfter > 0 && i === lunchAfter && !isNaN(lunchDur)) {
      currentMin += lunchDur;
    }
  }

  function formatTime(totalMinutes) {
    const hours = Math.floor(totalMinutes / 60) % 24;
    const minutes = totalMinutes % 60;
    const ampm = hours >= 12 ? 'PM' : 'AM';
    let dispHours = hours % 12;
    if (dispHours === 0) dispHours = 12;
    const dispMinStr = minutes < 10 ? '0' + minutes : minutes;
    const dispHourStr = dispHours < 10 ? '0' + dispHours : dispHours;
    return `${dispHourStr}:${dispMinStr} ${ampm}`;
  }

  return `${formatTime(pStart)} - ${formatTime(pEnd)}`;
}

async function loadDashboardSummaries(student, school) {
  const toggles = school.toggles || {};
  const studentId = student.id;

  // 1. Attendance Summary
  if (toggles.attendance !== false) {
    (async () => {
      const summaryEl = document.getElementById('card-summary-attendance');
      if (!summaryEl) return;
      try {
        const att = await callParentApi('attendance');
        if (state.activeStudentId !== studentId) return;
        if (Number(att.totalDays) === 0) {
          summaryEl.innerHTML = `<span style="color:var(--muted);"><span class="material-icons-round" style="font-size:14px;vertical-align:-2px;margin-right:2px;">info</span>No attendance recorded this month</span>`;
        } else {
          const color = att.percentage >= 75 ? 'var(--green)' : (att.percentage >= 60 ? 'var(--amber)' : 'var(--red)');
          summaryEl.innerHTML = `<span>This month: <strong style="color:${color}">${att.percentage}%</strong> (${att.presentDays}/${att.totalDays} days present)</span>`;
        }
      } catch (_) {
        summaryEl.innerHTML = `<span style="color:var(--muted);opacity:0.7;">Attendance summary unavailable</span>`;
      }
    })();
  }

  // 2. Timetable Summary (Today's 1st period)
  if (toggles.timetable !== false) {
    (async () => {
      const summaryEl = document.getElementById('card-summary-timetable');
      if (!summaryEl) return;
      try {
        const tt = await callParentApi('timetable');
        if (state.activeStudentId !== studentId) return;
        const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
        const todayIndex = new Date().getDay();
        const todayName = (todayIndex >= 1 && todayIndex <= 6) ? days[todayIndex - 1] : 'Monday';
        const schedule = tt.schedule || {};
        const todayPeriods = schedule[todayName] || {};
        const pKeys = Object.keys(todayPeriods).sort((a, b) => Number(a) - Number(b));

        if (todayIndex === 0) {
          summaryEl.innerHTML = `<span style="color:var(--muted);"><span class="material-icons-round" style="font-size:14px;vertical-align:-2px;margin-right:2px;">wb_sunny</span>Sunday: School closed</span>`;
        } else if (pKeys.length === 0) {
          summaryEl.innerHTML = `<span style="color:var(--muted);">No classes scheduled for today (${todayName})</span>`;
        } else {
          const firstP = todayPeriods[pKeys[0]];
          const sub = (typeof firstP === 'object' && firstP ? firstP.subject : firstP) || '—';
          const timeStr = getPeriodTimeStr(pKeys[0], todayName, tt.settings || {});
          summaryEl.innerHTML = `<span>Today's 1st period: <strong>${escapeHTML(sub)}</strong>${timeStr ? ` <span style="color:var(--muted);font-size:0.75rem;">(${escapeHTML(timeStr)})</span>` : ''}</span>`;
        }
      } catch (_) {
        summaryEl.innerHTML = `<span style="color:var(--muted);opacity:0.7;">Timetable summary unavailable</span>`;
      }
    })();
  }

  // 3. Notices Summary (Latest notice title)
  if (toggles.notices !== false) {
    (async () => {
      const summaryEl = document.getElementById('card-summary-notices');
      if (!summaryEl) return;
      try {
        const res = await callParentApi('notices');
        if (state.activeStudentId !== studentId) return;
        const notices = res.notices || [];
        if (notices.length === 0) {
          summaryEl.innerHTML = `<span style="color:var(--muted);">No active circulars</span>`;
        } else {
          const latest = notices[0];
          summaryEl.innerHTML = `<span>Latest: <strong>${escapeHTML(latest.title || 'Notice')}</strong></span>`;
        }
      } catch (_) {
        summaryEl.innerHTML = `<span style="color:var(--muted);opacity:0.7;">Notices summary unavailable</span>`;
      }
    })();
  }

  // 4. Exams Summary (Latest visible term)
  if (toggles.exams === true) {
    (async () => {
      const summaryEl = document.getElementById('card-summary-exams');
      if (!summaryEl) return;
      try {
        const res = await callParentApi('exams');
        if (state.activeStudentId !== studentId) return;
        const terms = res.terms || [];
        if (terms.length === 0) {
          summaryEl.innerHTML = `<span style="color:var(--muted);">No terms published yet</span>`;
        } else {
          const latestTerm = terms[terms.length - 1];
          summaryEl.innerHTML = `<span>Latest Term: <strong>${escapeHTML(latestTerm.name || latestTerm.shortName || 'Term')}</strong></span>`;
        }
      } catch (_) {
        summaryEl.innerHTML = `<span style="color:var(--muted);opacity:0.7;">Exams summary unavailable</span>`;
      }
    })();
  }

  // 5. Fees Summary
  if (toggles.fees === true) {
    (async () => {
      const summaryEl = document.getElementById('card-summary-fees');
      if (!summaryEl) return;
      try {
        const feeData = await callParentApi('fees');
        if (state.activeStudentId !== studentId) return;
        const due = Number((feeData.summary && feeData.summary.totalDueNow) || 0);
        const overdue = Number((feeData.summary && feeData.summary.overdue) || 0);
        if (due <= 0) {
          summaryEl.innerHTML = `<span style="color:var(--green);font-weight:600;"><span class="material-icons-round" style="font-size:14px;vertical-align:-2px;margin-right:3px;">check_circle</span>No pending dues</span>`;
        } else {
          const overHtml = overdue > 0 ? ` <span style="color:var(--red);font-size:0.75rem;">(₹${overdue.toLocaleString('en-IN')} overdue)</span>` : '';
          summaryEl.innerHTML = `<span>Due now: <strong style="color:var(--amber);">₹${due.toLocaleString('en-IN')}</strong>${overHtml}</span>`;
        }
      } catch (_) {
        summaryEl.innerHTML = `<span style="color:var(--muted);opacity:0.7;">Fee summary unavailable</span>`;
      }
    })();
  }

  // 6. Homework Summary (today's count + unread "New" portal indicator)
  if (toggles.homework === true) {
    (async () => {
      const summaryEl = document.getElementById('card-summary-homework');
      if (!summaryEl) return;
      try {
        const hwData = await callParentApi('homework');
        if (state.activeStudentId !== studentId) return;
        const todayCount = Number(hwData.todayCount || 0);
        const totalCount = Number(hwData.totalCount || 0);
        let isNew = false;
        if (hwData.latestPostedAt) {
          try {
            const seenKey = `pitthu_hw_seen_${state.activeSchoolId}_${studentId}`;
            const lastSeen = localStorage.getItem(seenKey) || '';
            isNew = String(hwData.latestPostedAt) > String(lastSeen);
          } catch (_) {}
        }
        const newBadge = isNew
          ? ` <span id="parent-hw-new-badge" class="badge badge-info" style="margin-left:6px;">New</span>`
          : '';
        if (todayCount > 0) {
          summaryEl.innerHTML = `<span>Today: <strong style="color:var(--primary);">${todayCount} homework</strong>${newBadge}</span>`;
        } else if (totalCount > 0) {
          summaryEl.innerHTML = `<span>No homework today (${totalCount} in last 14 days)${newBadge}</span>`;
        } else {
          summaryEl.innerHTML = `<span style="color:var(--muted);">No homework in last 14 days</span>`;
        }
      } catch (_) {
        summaryEl.innerHTML = `<span style="color:var(--muted);opacity:0.7;">Homework unavailable</span>`;
      }
    })();
  }
}

// --- Turnstile Setup ---
function setupTurnstile() {
  const container = document.getElementById('turnstile-widget');
  if (!container) return;

  // Turnstile must not block a signed-in reopen or dashboard view
  if (state.schools && state.schools.length > 0 && elements.viewParentApp && !elements.viewParentApp.classList.contains('hidden')) {
    return;
  }

  if (state.turnstileWidgetId !== null) return;

  if (!window.turnstile) {
    if (!state._turnstileRetryCount) state._turnstileRetryCount = 0;
    if (state._turnstileRetryCount < 30) {
      state._turnstileRetryCount++;
      setTimeout(setupTurnstile, 200);
    }
    return;
  }

  const isLocalhost = window.__FORCE_PROD_MODE__ ? false : (location.hostname === 'localhost' || location.hostname === '127.0.0.1');
  let sitekey = window.TURNSTILE_SITE_KEY;
  if (isLocalhost) {
    sitekey = '1x00000000000000000000AA';
  }

  if (!sitekey) {
    console.warn('[Parents] Turnstile site key missing.');
    return;
  }

  try {
    state.turnstileWidgetId = window.turnstile.render('#turnstile-widget', {
      sitekey: sitekey,
      theme: document.documentElement.getAttribute('data-theme') || 'auto',
      callback: function(token) {
        state.turnstileToken = token;
        hideAlert(elements.emailAlert);
      },
      'expired-callback': function() {
        state.turnstileToken = '';
      },
      'error-callback': function() {
        state.turnstileToken = '';
      }
    });
  } catch (e) {
    console.warn('[Parents] Turnstile render warning:', e);
  }
}

window.onloadTurnstileCallback = setupTurnstile;

// --- Timer Utilities ---
function startResendCountdown(seconds) {
  clearInterval(state.resendTimerId);
  state.resendCooldownSeconds = seconds;
  elements.btnResendOtp.disabled = true;
  elements.resendCountdown.textContent = `(${state.resendCooldownSeconds}s)`;

  state.resendTimerId = setInterval(() => {
    state.resendCooldownSeconds--;
    if (state.resendCooldownSeconds <= 0) {
      clearInterval(state.resendTimerId);
      elements.btnResendOtp.disabled = false;
      elements.resendCountdown.textContent = '';
    } else {
      elements.resendCountdown.textContent = `(${state.resendCooldownSeconds}s)`;
    }
  }, 1000);
}

// --- API Helpers ---
async function callParentApi(action, params = {}) {
  if (typeof auth.authStateReady === 'function') {
    try { await auth.authStateReady(); } catch (_) {}
  }
  const user = auth.currentUser;
  let idToken = '';
  if (user) {
    try {
      idToken = await user.getIdToken();
    } catch (_) {}
  }

  const payload = {
    schoolId: state.activeSchoolId,
    studentId: state.activeStudentId,
    ...params
  };

  const resp = await fetch(`/api/parents?action=${encodeURIComponent(action)}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${idToken}`,
      'x-parent-email': state.email || (user ? user.email : '')
    },
    body: JSON.stringify(payload)
  });

  if (resp.status === 401) {
    clearCachedContext();
    showView('email');
    setupTurnstile();
    showAlert(elements.emailAlert, 'Session expired. Please request a new verification code.');
    try { await signOut(auth); } catch (_) {}
    throw new Error('Session expired (401)');
  }

  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(data.error || `Request failed (${resp.status})`);
  }
  return data;
}

// --- Auth Handlers ---
async function handleSendOtp(e) {
  if (e) e.preventDefault();
  hideAlert(elements.emailAlert);

  const email = (elements.inputEmail.value || '').trim();
  if (!email || !email.includes('@')) {
    showAlert(elements.emailAlert, 'Please enter a valid email address.');
    return;
  }

  const isLocalhost = window.__FORCE_PROD_MODE__ ? false : (location.hostname === 'localhost' || location.hostname === '127.0.0.1');
  if (!state.turnstileToken && !isLocalhost) {
    showAlert(elements.emailAlert, 'Please complete the security check.');
    return;
  }

  state.email = email;
  elements.btnSendOtp.disabled = true;
  elements.btnSendOtp.innerHTML = '<span>Sending code...</span>';

  try {
    const resp = await fetch('/api/parents?action=send-otp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: email,
        turnstileToken: state.turnstileToken || (isLocalhost ? 'mock-client-token' : '')
      })
    });

    let data;
    try {
      data = await resp.json();
    } catch (parseErr) {
      data = {};
    }

    if (!resp.ok) {
      throw new Error(data.error || ('Failed to send verification code (' + resp.status + ').'));
    }

    state.sessionId = data.sessionId;
    elements.otpSentEmail.textContent = email;
    elements.inputOtp.value = '';
    showView('otp');
    startResendCountdown(data.resendCooldownSeconds || 60);
  } catch (err) {
    showAlert(elements.emailAlert, err.message || 'Failed to send verification code. Please try again.');
    if (window.turnstile && state.turnstileWidgetId !== null) {
      try {
        window.turnstile.reset(state.turnstileWidgetId);
        state.turnstileToken = '';
      } catch (rstErr) {
        // ignore
      }
    }
  } finally {
    elements.btnSendOtp.disabled = false;
    elements.btnSendOtp.innerHTML = '<span>Send Verification Code</span><span class="material-icons-round" style="font-size:18px;">arrow_forward</span>';
  }
}

async function handleVerifyOtp(e) {
  if (e) e.preventDefault();
  hideAlert(elements.otpAlert);

  const otp = (elements.inputOtp.value || '').trim();
  if (!otp || otp.length !== 6) {
    showAlert(elements.otpAlert, 'Please enter the complete 6-digit code.');
    return;
  }

  elements.btnVerifyOtp.disabled = true;
  elements.btnVerifyOtp.innerHTML = '<span>Verifying...</span>';

  try {
    const resp = await fetch('/api/parents?action=verify-otp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: state.sessionId,
        otp: otp
      })
    });

    let data;
    try {
      data = await resp.json();
    } catch (parseErr) {
      data = {};
    }

    if (!resp.ok) {
      throw new Error(data.error || ('Verification failed. Please check your code. (' + resp.status + ')'));
    }

    if (data.notFound) {
      showAlert(elements.otpAlert, data.message || 'No student records associated with this email.', 'info');
      return;
    }

    if (!data.customToken) {
      throw new Error('Authentication token missing from server response.');
    }

    // Mark fresh OTP sign-in so context loader tracks parent usage once
    state._freshOtpLogin = true;

    // Sign in to Firebase Auth with custom token
    await signInWithCustomToken(auth, data.customToken);
  } catch (err) {
    showAlert(elements.otpAlert, err.message || 'Verification failed. Please try again.');
  } finally {
    elements.btnVerifyOtp.disabled = false;
    elements.btnVerifyOtp.innerHTML = '<span>Verify & Log In</span><span class="material-icons-round" style="font-size:18px;">check</span>';
  }
}

async function fetchContextAndLoad() {
  const user = auth.currentUser;
  if (!user) return;

  try {
    const idToken = await user.getIdToken();
    const resp = await fetch('/api/parents?action=context', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${idToken}`,
        'x-parent-email': state.email || user.email || ''
      }
    });

    if (resp.status === 401) {
      clearCachedContext();
      showView('email');
      setupTurnstile();
      showAlert(elements.emailAlert, 'Session expired or invalid. Please request a new code.');
      await signOut(auth);
      return;
    }

    const data = await resp.json();

    if (!resp.ok) {
      throw new Error(data.error || 'Failed to load student records.');
    }

    state.schools = data.schools || [];

    if (state.schools.length === 0) {
      clearCachedContext();
      showView('email');
      setupTurnstile();
      showAlert(elements.emailAlert, 'No active student records found for your account. Please check with your school administrator.', 'info');
      await signOut(auth);
      return;
    }

    // Persist latest context to cache (C3)
    saveCachedContext(state.schools, state.activeSchoolId);

    // Best-effort fire-and-forget daily login tracking (non-blocking)
    try {
      const host = (window.location && window.location.hostname) || '';
      const search = (window.location && window.location.search) || '';
      const isLocalOrEmu = host === 'localhost' || host === '127.0.0.1' || !!window.__FIRESTORE_EMULATOR_PORT__ || search.indexOf('emulator_port=') !== -1;
      const debugTracking = window.__DEBUG_USAGE_TRACKING__ === true || (typeof localStorage !== 'undefined' && localStorage.getItem('debug_usage_tracking') === 'true');
      const istDate = new Date(Date.now() + 330 * 60 * 1000).toISOString().slice(0, 10);
      const trackKey = 'parent_usage_tracked_' + istDate;
      const isFresh = !!state._freshOtpLogin;
      state._freshOtpLogin = false;
      const alreadyTracked = typeof sessionStorage !== 'undefined' && sessionStorage.getItem(trackKey) === '1';
      if ((!isLocalOrEmu || debugTracking) && (isFresh || !alreadyTracked)) {
        if (typeof sessionStorage !== 'undefined') {
          try { sessionStorage.setItem(trackKey, '1'); } catch (_) {}
        }
        fetch('/api/parents?action=track-usage', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${idToken}`,
            'x-parent-email': state.email || user.email || ''
          },
          body: JSON.stringify({})
        }).catch(function(e) { console.warn('[Parents] usage track skipped:', e && e.message); });
      }
    } catch (trackErr) {
      console.warn('[Parents] usage track error:', trackErr && trackErr.message);
    }

    // Auto-select school if only 1, otherwise prompt selection
    if (state.schools.length === 1) {
      selectSchool(state.schools[0].schoolId);
    } else {
      if (!state.activeSchoolId) {
        renderSchoolSelection();
        showView('school-select');
      } else {
        selectSchool(state.activeSchoolId);
      }
    }
  } catch (err) {
    console.error('[Parents] Context loading error:', err);
    if (!state.schools || state.schools.length === 0) {
      clearCachedContext();
      showView('email');
      setupTurnstile();
      showAlert(elements.emailAlert, 'Session expired or invalid. Please request a new code.');
      await signOut(auth);
    }
  }
}

function renderSchoolSelection() {
  elements.schoolsList.innerHTML = '';
  state.schools.forEach(school => {
    const card = document.createElement('div');
    card.className = 'card';
    card.style.padding = '20px';
    card.style.cursor = 'pointer';
    card.style.transition = 'all 0.15s';
    card.style.display = 'flex';
    card.style.alignItems = 'center';
    card.style.gap = '14px';

    card.innerHTML = `
      <div style="width:48px;height:48px;border-radius:8px;background:var(--primary-light);color:var(--primary);display:flex;align-items:center;justify-content:center;font-size:24px;flex-shrink:0;">
        ${school.logoUrl ? `<img src="${escapeHTML(school.logoUrl)}" style="width:100%;height:100%;object-fit:contain;border-radius:8px;">` : `<span class="material-icons-round">school</span>`}
      </div>
      <div style="flex:1;">
        <h3 style="font-size:1.05rem;font-weight:700;">${escapeHTML(school.schoolName)}</h3>
        <p style="font-size:0.84rem;color:var(--muted);">${school.students.length} child(ren) enrolled</p>
      </div>
      <span class="material-icons-round" style="color:var(--primary);">arrow_forward_ios</span>
    `;

    card.addEventListener('click', () => selectSchool(school.schoolId));
    elements.schoolsList.appendChild(card);
  });
}

function selectSchool(schoolId) {
  state.activeSchoolId = schoolId;
  const school = state.schools.find(s => s.schoolId === schoolId);
  if (!school) return;

  saveCachedContext(state.schools, schoolId);

  elements.activeSchoolName.textContent = school.schoolName;

  if (state.schools.length > 1) {
    elements.btnSwitchSchool.classList.remove('hidden');
  } else {
    elements.btnSwitchSchool.classList.add('hidden');
  }

  // Select first child by default if current selection is invalid
  const hasChild = school.students.some(st => st.id === state.activeStudentId);
  if (!hasChild && school.students.length > 0) {
    state.activeStudentId = school.students[0].id;
  }

  renderChildSwitcher(school);
  if (state.activeModule) {
    openModuleView(state.activeModule, true);
  } else {
    renderStudentDashboard(school);
  }
  showView('parent-app');
}

function renderChildSwitcher(school) {
  elements.childPills.innerHTML = '';
  if (school.students.length <= 1) {
    elements.childPills.parentElement.classList.add('hidden');
    return;
  }

  elements.childPills.parentElement.classList.remove('hidden');
  school.students.forEach(student => {
    const pill = document.createElement('button');
    pill.type = 'button';
    pill.className = `child-pill ${student.id === state.activeStudentId ? 'active' : ''}`;
    pill.innerHTML = `
      <span class="material-icons-round" style="font-size:16px;">face</span>
      <span>${escapeHTML(student.name)}</span>
    `;
    pill.addEventListener('click', () => {
      state.activeStudentId = student.id;
      renderChildSwitcher(school);
      if (state.activeModule) {
        openModuleView(state.activeModule, true);
      } else {
        renderStudentDashboard(school);
      }
    });
    elements.childPills.appendChild(pill);
  });
}

// --- Home Dashboard Rendering ---
function renderStudentDashboard(school) {
  state.activeModule = null;
  elements.sectionHomeDashboard.classList.remove('hidden');
  elements.sectionModuleSubview.classList.add('hidden');

  const student = school.students.find(s => s.id === state.activeStudentId) || school.students[0];
  if (!student) return;

  elements.studentName.textContent = student.name;
  elements.studentSchoolDisplay.textContent = school.schoolName;
  elements.tagClassSec.innerHTML = `<span class="material-icons-round" style="font-size:14px;">class</span> Class ${escapeHTML(student.class)}${student.section ? ` - ${escapeHTML(student.section)}` : ''}`;
  elements.tagRoll.innerHTML = `<span class="material-icons-round" style="font-size:14px;">numbers</span> Roll #${escapeHTML(student.rollNumber || '—')}`;
  elements.tagAdm.innerHTML = `<span class="material-icons-round" style="font-size:14px;">badge</span> Adm #${escapeHTML(student.admissionNumber || '—')}`;

  if (student.photoUrl) {
    elements.avatarImg.src = student.photoUrl;
    elements.avatarImg.classList.remove('hidden');
    elements.avatarFallback.classList.add('hidden');
  } else {
    elements.avatarImg.classList.add('hidden');
    elements.avatarFallback.classList.remove('hidden');
  }

  // Render ONLY Enabled Module Cards (per Step 5 requirement)
  const toggles = school.toggles || {};
  const modulesDef = [
    {
      key: 'attendance',
      name: 'Attendance Record',
      icon: 'event_available',
      desc: 'View monthly attendance percentage, daily punch logs, and present/absent summary.',
      active: toggles.attendance !== false
    },
    {
      key: 'timetable',
      name: 'Class Timetable',
      icon: 'calendar_month',
      desc: 'Weekly lecture schedule with period timings and assigned subject teachers.',
      active: toggles.timetable !== false
    },
    {
      key: 'notices',
      name: 'Notices & Circulars',
      icon: 'campaign',
      desc: 'Official school circulars, holiday announcements, and event updates.',
      active: toggles.notices !== false
    },
    {
      key: 'exams',
      name: 'Exams & Results',
      icon: 'fact_check',
      desc: 'Subject marks, overall percentage, grades, division, and class ranking.',
      active: toggles.exams === true
    },
    {
      key: 'fees',
      name: 'Fees & Payments',
      icon: 'account_balance_wallet',
      desc: 'View fee dues, payment history, receipts, and submit UPI payment proof.',
      active: toggles.fees === true
    },
    {
      key: 'homework',
      name: 'Homework',
      icon: 'menu_book',
      desc: 'Daily subject homework, due dates, and teacher attachments (last 14 days).',
      active: toggles.homework === true
    }
  ];

  elements.modulesContainer.innerHTML = '';
  const enabledModules = modulesDef.filter(m => m.active);

  if (enabledModules.length === 0) {
    elements.modulesContainer.innerHTML = `
      <div class="state-container" style="grid-column: 1 / -1;">
        <span class="material-icons-round">lock</span>
        <h4>No Academic Modules Enabled</h4>
        <p>The school administration has not enabled any modules for the parent portal yet.</p>
      </div>
    `;
    return;
  }

  enabledModules.forEach(mod => {
    const card = document.createElement('div');
    card.className = 'module-card';
    card.innerHTML = `
      <div class="module-header">
        <div class="module-icon">
          <span class="material-icons-round">${mod.icon}</span>
        </div>
        <div class="module-info">
          <h3>${escapeHTML(mod.name)}</h3>
          <p>${escapeHTML(mod.desc)}</p>
        </div>
      </div>
      <div class="module-summary" id="card-summary-${mod.key}" style="margin:8px 0 10px 0;padding:6px 10px;background:var(--surface-subtle);border-radius:6px;font-size:0.82rem;color:var(--ink-secondary);min-height:28px;display:flex;align-items:center;">
        <span class="summary-loading" style="font-size:0.75rem;color:var(--muted);opacity:0.7;">Loading summary...</span>
      </div>
      <div style="margin-top:auto;display:flex;justify-content:space-between;align-items:center;padding-top:10px;border-top:1px solid var(--border);">
        <span style="font-size:0.8rem;font-weight:700;color:var(--primary);display:inline-flex;align-items:center;gap:4px;">
          <span>View Details</span>
          <span class="material-icons-round" style="font-size:16px;">arrow_forward</span>
        </span>
      </div>
    `;

    card.addEventListener('click', () => openModuleView(mod.key));
    elements.modulesContainer.appendChild(card);
  });

  // Load one-line summary per enabled module lazily
  loadDashboardSummaries(student, school);
}

// --- Subview Navigation ---
function openModuleView(moduleKey, forceReload = false) {
  state.activeModule = moduleKey;
  elements.sectionHomeDashboard.classList.add('hidden');
  elements.sectionModuleSubview.classList.remove('hidden');

  // Hide all subview content containers
  [
    elements.subviewAttendance,
    elements.subviewTimetable,
    elements.subviewNotices,
    elements.subviewExams,
    elements.subviewFees,
    elements.subviewHomework
  ].forEach(el => { if (el) el.classList.add('hidden'); });

  const titles = {
    attendance: '📅 Attendance Record',
    timetable: '🗓️ Class Timetable',
    notices: '📢 Notices & Circulars',
    exams: '📊 Examination Results',
    fees: '💰 Fees & UPI Payments',
    homework: '📚 Daily Homework'
  };
  elements.subviewHeaderTitle.textContent = titles[moduleKey] || 'Module Details';

  if (moduleKey === 'attendance') {
    elements.subviewAttendance.classList.remove('hidden');
    loadAttendanceView(forceReload);
  } else if (moduleKey === 'timetable') {
    elements.subviewTimetable.classList.remove('hidden');
    loadTimetableView(forceReload);
  } else if (moduleKey === 'notices') {
    elements.subviewNotices.classList.remove('hidden');
    loadNoticesView(forceReload);
  } else if (moduleKey === 'exams') {
    elements.subviewExams.classList.remove('hidden');
    loadExamsView(forceReload);
  } else if (moduleKey === 'fees') {
    if (elements.subviewFees) elements.subviewFees.classList.remove('hidden');
    loadFeesView(forceReload);
  } else if (moduleKey === 'homework') {
    if (elements.subviewHomework) elements.subviewHomework.classList.remove('hidden');
    loadHomeworkView(forceReload);
  }
}

// --- SUBVIEW 1: Attendance Loader ---
async function loadAttendanceView(forceReload = false) {
  const container = elements.attendanceContentContainer;
  container.innerHTML = '<div class="state-container"><span class="material-icons-round">sync</span><h4>Loading Attendance...</h4></div>';

  try {
    const data = await callParentApi('attendance', { month: state.attendanceMonth || undefined });
    
    // Update KPI grid
    const totalDays = Number(data.totalDays) || 0;
    const pct = Number(data.percentage) || 0;

    if (totalDays === 0) {
      elements.attKpiPct.textContent = '—';
      elements.attKpiPct.style.color = 'var(--muted)';
      elements.attendanceStatusBadge.innerHTML = '<span class="badge badge-secondary">No attendance recorded</span>';
    } else {
      elements.attKpiPct.textContent = `${pct}%`;
      elements.attKpiPct.style.color = pct >= 75 ? 'var(--green)' : (pct >= 60 ? 'var(--amber)' : 'var(--red)');
      const badgeType = pct >= 75 ? 'badge-success' : 'badge-danger';
      const badgeText = pct >= 75 ? 'Meets Requirement (≥75%)' : 'Attendance Shortage (<75%)';
      elements.attendanceStatusBadge.innerHTML = `<span class="badge ${badgeType}">${badgeText}</span>`;
    }

    elements.attKpiTotal.textContent = totalDays;
    elements.attKpiPresent.textContent = data.presentDays || 0;
    elements.attKpiAbsent.textContent = data.absentDays || 0;
    elements.attKpiLate.textContent = data.lateDays || 0;

    // Month Selector Options
    const avail = data.availableMonths || [data.month];
    elements.attendanceMonthSelect.innerHTML = avail.map(m => {
      const [y, mm] = m.split('-');
      const d = new Date(Number(y), Number(mm) - 1, 1);
      const label = d.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
      return `<option value="${m}" ${m === data.month ? 'selected' : ''}>${label}</option>`;
    }).join('');

    state.attendanceMonth = data.month;

    // Daily records table
    if (!data.daily || data.daily.length === 0) {
      container.innerHTML = `
        <div class="state-container">
          <span class="material-icons-round">event_busy</span>
          <h4>No Attendance Recorded</h4>
          <p>No daily attendance logs exist for this month.</p>
        </div>
      `;
      return;
    }

    let tableHtml = `
      <div class="data-table-container">
        <table class="data-table">
          <thead>
            <tr>
              <th>Date</th>
              <th>Day</th>
              <th class="center">Status</th>
            </tr>
          </thead>
          <tbody>
    `;

    data.daily.forEach(d => {
      const dt = new Date(d.date + 'T00:00:00');
      const dayName = dt.toLocaleDateString('en-US', { weekday: 'short' });
      const formattedDate = dt.toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' });
      
      let badgeClass = 'badge-secondary';
      let statusLabel = 'Absent';
      if (d.status === 'present') {
        badgeClass = 'badge-success';
        statusLabel = 'Present';
      } else if (d.status === 'late') {
        badgeClass = 'badge-warning';
        statusLabel = 'Late';
      } else {
        badgeClass = 'badge-danger';
        statusLabel = 'Absent';
      }

      tableHtml += `
        <tr>
          <td><strong>${formattedDate}</strong></td>
          <td style="color:var(--muted);">${dayName}</td>
          <td class="center"><span class="badge ${badgeClass}">${statusLabel}</span></td>
        </tr>
      `;
    });

    tableHtml += `</tbody></table></div>`;
    container.innerHTML = tableHtml;
  } catch (err) {
    container.innerHTML = `
      <div class="state-container">
        <span class="material-icons-round" style="color:var(--red);">error_outline</span>
        <h4>Failed to Load Attendance</h4>
        <p>${escapeHTML(err.message)}</p>
      </div>
    `;
  }
}

// --- SUBVIEW 2: Timetable Loader ---
async function loadTimetableView(forceReload = false) {
  const container = elements.timetableContentContainer;
  container.innerHTML = '<div class="state-container"><span class="material-icons-round">sync</span><h4>Loading Timetable...</h4></div>';

  try {
    const data = await callParentApi('timetable');
    const schedule = data.schedule || {};
    const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

    // Determine default day (today if Mon-Sat, else Monday)
    const todayIndex = new Date().getDay(); // 0 is Sunday, 1 is Monday
    const todayName = (todayIndex >= 1 && todayIndex <= 6) ? days[todayIndex - 1] : 'Monday';
    if (!state.timetableDay || !days.includes(state.timetableDay)) {
      state.timetableDay = todayName;
    }

    // Render Day Pills
    elements.timetableDayPills.innerHTML = '';
    days.forEach(day => {
      const isToday = (day === todayName);
      const pill = document.createElement('button');
      pill.type = 'button';
      pill.className = `day-pill ${day === state.timetableDay ? 'active' : ''}`;
      pill.innerHTML = `${day} ${isToday ? '<span style="font-size:10px;background:rgba(255,255,255,0.3);padding:2px 4px;border-radius:4px;margin-left:4px;">Today</span>' : ''}`;
      pill.addEventListener('click', () => {
        state.timetableDay = day;
        renderDaySchedule(schedule[day] || {}, day, data.settings || {});
        // Update active class on pills
        document.querySelectorAll('.day-pill').forEach(p => p.classList.remove('active'));
        pill.classList.add('active');
      });
      elements.timetableDayPills.appendChild(pill);
    });

    renderDaySchedule(schedule[state.timetableDay] || {}, state.timetableDay, data.settings || {});
  } catch (err) {
    container.innerHTML = `
      <div class="state-container">
        <span class="material-icons-round" style="color:var(--red);">error_outline</span>
        <h4>Failed to Load Timetable</h4>
        <p>${escapeHTML(err.message)}</p>
      </div>
    `;
  }
}

function renderDaySchedule(dayPeriods, dayName, settings) {
  const container = elements.timetableContentContainer;
  const periodKeys = Object.keys(dayPeriods).sort((a, b) => Number(a) - Number(b));

  if (periodKeys.length === 0) {
    container.innerHTML = `
      <div class="state-container">
        <span class="material-icons-round">free_breakfast</span>
        <h4>No Classes Scheduled</h4>
        <p>There are no timetable periods configured for ${escapeHTML(dayName)}.</p>
      </div>
    `;
    return;
  }

  let tableHtml = `
    <div class="data-table-container">
      <table class="data-table">
        <thead>
          <tr>
            <th style="width:140px;">Period</th>
            <th>Subject</th>
            <th>Teacher</th>
          </tr>
        </thead>
        <tbody>
  `;

  periodKeys.forEach(pNum => {
    const p = dayPeriods[pNum];
    const subject = (typeof p === 'object' && p ? p.subject : p) || '—';
    const teacher = (typeof p === 'object' && p ? p.teacherName : '') || '—';

    const timeStr = getPeriodTimeStr(pNum, dayName, settings);
    tableHtml += `
      <tr>
        <td>
          <strong>Period ${escapeHTML(pNum)}</strong>
          ${timeStr ? `<div style="font-size:0.75rem;color:var(--muted);margin-top:2px;">${escapeHTML(timeStr)}</div>` : ''}
        </td>
        <td><strong style="color:var(--primary);">${escapeHTML(subject)}</strong></td>
        <td style="color:var(--ink-secondary);">${escapeHTML(teacher)}</td>
      </tr>
    `;
  });

  tableHtml += `</tbody></table></div>`;
  container.innerHTML = tableHtml;
}

// --- SUBVIEW 3: Notices Loader ---
async function loadNoticesView(forceReload = false) {
  const container = elements.noticesContentContainer;
  container.innerHTML = '<div class="state-container"><span class="material-icons-round">sync</span><h4>Loading Notices...</h4></div>';

  try {
    const data = await callParentApi('notices');
    const notices = data.notices || [];

    if (notices.length === 0) {
      container.innerHTML = `
        <div class="state-container">
          <span class="material-icons-round">campaign</span>
          <h4>No Announcements Published</h4>
          <p>There are no active school notices for parents at this time.</p>
        </div>
      `;
      return;
    }

    container.innerHTML = '';
    notices.forEach(notice => {
      const isUrgent = (notice.priority === 'Urgent');
      const card = document.createElement('div');
      card.className = 'notice-item';
      card.innerHTML = `
        <div class="notice-item-header">
          <div style="display:flex;align-items:center;gap:8px;">
            <span class="badge ${isUrgent ? 'badge-danger' : 'badge-info'}">${escapeHTML(notice.priority)}</span>
            <span class="notice-item-title">${escapeHTML(notice.title)}</span>
          </div>
          <span class="notice-item-date">${escapeHTML(formatNoticeDate(notice.date))}</span>
        </div>
        <div class="notice-item-body">${escapeHTML(notice.message || '')}</div>
        <div style="display:flex;justify-content:flex-end;">
          <span style="font-size:0.78rem;font-weight:700;color:var(--primary);">Read Full Circular &rarr;</span>
        </div>
      `;

      card.addEventListener('click', () => {
        elements.modalNoticeTitle.textContent = notice.title;
        elements.modalNoticeDate.textContent = notice.date ? `Published: ${formatNoticeDate(notice.date)}` : '';
        elements.modalNoticePriority.textContent = notice.priority;
        elements.modalNoticePriority.className = `badge ${isUrgent ? 'badge-danger' : 'badge-info'}`;
        elements.modalNoticeMessage.textContent = notice.message;
        elements.modalNoticeOverlay.classList.remove('hidden');
      });

      container.appendChild(card);
    });
  } catch (err) {
    container.innerHTML = `
      <div class="state-container">
        <span class="material-icons-round" style="color:var(--red);">error_outline</span>
        <h4>Failed to Load Notices</h4>
        <p>${escapeHTML(err.message)}</p>
      </div>
    `;
  }
}

// --- SUBVIEW 4: Exams & Results Loader ---
async function loadExamsView(forceReload = false) {
  const container = elements.examResultsContainer;
  container.innerHTML = '<div class="state-container"><span class="material-icons-round">sync</span><h4>Loading Exam Terms...</h4></div>';

  try {
    const data = await callParentApi('exams');
    const terms = data.terms || [];

    if (terms.length === 0) {
      elements.examTermSelect.innerHTML = '<option value="">No terms published</option>';
      container.innerHTML = `
        <div class="state-container">
          <span class="material-icons-round">fact_check</span>
          <h4>No Examination Results Published</h4>
          <p>The school has not published results for any examination terms yet.</p>
        </div>
      `;
      return;
    }

    elements.examTermSelect.innerHTML = terms.map(t => {
      return `<option value="${escapeHTML(t.id)}" ${t.id === state.examTermId ? 'selected' : ''}>${escapeHTML(t.name)}${t.isFinal ? ' (Final)' : ''}</option>`;
    }).join('');

    if (!state.examTermId || !terms.some(t => t.id === state.examTermId)) {
      state.examTermId = terms[0].id;
    }

    loadTermResult(state.examTermId);
  } catch (err) {
    container.innerHTML = `
      <div class="state-container">
        <span class="material-icons-round" style="color:var(--red);">error_outline</span>
        <h4>Failed to Load Examination Terms</h4>
        <p>${escapeHTML(err.message)}</p>
      </div>
    `;
  }
}

async function loadTermResult(termId) {
  const container = elements.examResultsContainer;
  container.innerHTML = '<div class="state-container"><span class="material-icons-round">sync</span><h4>Calculating Results...</h4></div>';

  try {
    const data = await callParentApi('exam-result', { termId });

    if (!data.hasResult) {
      container.innerHTML = `
        <div class="state-container">
          <span class="material-icons-round">pending_actions</span>
          <h4>Results Incomplete</h4>
          <p>${escapeHTML(data.message || 'Marks for this term are still being recorded.')}</p>
        </div>
      `;
      return;
    }

    const sm = data.summary || {};
    const subjects = data.subjects || [];
    const isPass = (sm.result === 'PASS');
    const isFail = (sm.result === 'FAIL');

    let html = `
      <!-- Result KPI Summary -->
      <div class="stats-grid" style="margin-bottom:20px;">
        <div class="stat-card">
          <div class="stat-label">Total Score</div>
          <div class="stat-value" style="color:var(--primary);">${escapeHTML(sm.totalObtained)} / ${escapeHTML(sm.maxTotal)}</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Percentage</div>
          <div class="stat-value" style="color:${isPass ? 'var(--green)' : (isFail ? 'var(--red)' : 'var(--amber)')};">${escapeHTML(sm.displayPercentage)}</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Grade</div>
          <div class="stat-value">${escapeHTML(sm.grade)}</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Division</div>
          <div class="stat-value" style="font-size:1.1rem;margin-top:6px;">${escapeHTML(sm.division)}</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Final Result</div>
          <div class="stat-value" style="color:${isPass ? 'var(--green)' : (isFail ? 'var(--red)' : 'var(--amber)')};font-size:1.25rem;margin-top:4px;">
            ${escapeHTML(sm.result)}
          </div>
        </div>
        ${sm.rank !== null ? `
        <div class="stat-card">
          <div class="stat-label">Class Rank</div>
          <div class="stat-value" style="color:var(--accent);">#${escapeHTML(sm.rank)}</div>
        </div>` : ''}
      </div>

      <!-- Subject Marks Table -->
      <div class="data-table-container">
        <table class="data-table">
          <thead>
            <tr>
              <th>Subject</th>
              <th class="center">Full Marks</th>
              <th class="center">Pass Marks</th>
              <th class="center">Marks Obtained</th>
              <th class="center">Grade</th>
              <th class="center">Status</th>
            </tr>
          </thead>
          <tbody>
    `;

    subjects.forEach(sub => {
      let statusBadge = `<span class="badge badge-success">Pass</span>`;
      if (sub.isNotEntered || sub.obtained === '—') {
        statusBadge = `<span class="badge" style="background:var(--surface-muted);color:var(--ink-muted);">Not entered</span>`;
      } else if (sub.isExempted) {
        statusBadge = `<span class="badge badge-info">Exempted</span>`;
      } else if (!sub.isPass) {
        statusBadge = `<span class="badge badge-danger">${sub.isAbsent ? 'Absent' : 'Fail'}</span>`;
      }

      const obtColor = (sub.isNotEntered || sub.obtained === '—') ? 'var(--ink-muted)' : (sub.isPass ? 'var(--ink)' : 'var(--red)');

      html += `
        <tr>
          <td>
            <strong>${escapeHTML(sub.name)}</strong>
            ${sub.isOptional ? '<span class="tag" style="margin-left:6px;font-size:10px;">Optional</span>' : ''}
          </td>
          <td class="center">${escapeHTML(sub.fullMarks)}</td>
          <td class="center">${escapeHTML(sub.passMarks)}</td>
          <td class="center"><strong style="font-size:1rem;color:${obtColor};">${escapeHTML(sub.obtained)}</strong></td>
          <td class="center"><strong>${escapeHTML(sub.grade)}</strong></td>
          <td class="center">${statusBadge}</td>
        </tr>
      `;
    });

    html += `</tbody></table></div>`;
    container.innerHTML = html;
  } catch (err) {
    container.innerHTML = `
      <div class="state-container">
        <span class="material-icons-round" style="color:var(--red);">error_outline</span>
        <h4>Failed to Calculate Result</h4>
        <p>${escapeHTML(err.message)}</p>
      </div>
    `;
  }
}

// --- SUBVIEW 5: Fees & UPI Payment Proof ---
async function preparePaymentProofFile(file) {
  if (!file) return null;
  const maxBytes = 1024 * 1024;
  const allowed = ['image/jpeg', 'image/jpg', 'image/png', 'application/pdf'];
  const type = String(file.type || '').toLowerCase();

  if (!allowed.includes(type)) {
    throw new Error('Only JPG, PNG, or PDF files are allowed.');
  }

  if (type === 'application/pdf') {
    if (file.size > maxBytes) {
      throw new Error('PDF file exceeds 1 MB limit.');
    }
    const dataUrl = await new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result);
      r.onerror = () => reject(new Error('Failed to read PDF file.'));
      r.readAsDataURL(file);
    });
    return { fileName: file.name, mimeType: 'application/pdf', dataUrl };
  }

  // Image: compress client-side to <= 1 MB if needed (or resize down to max 1280px)
  const dataUrl = await new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(new Error('Failed to read image file.'));
    r.readAsDataURL(file);
  });

  if (file.size <= 850 * 1024) {
    return {
      fileName: file.name,
      mimeType: type === 'image/jpg' ? 'image/jpeg' : type,
      dataUrl
    };
  }

  const img = await new Promise((resolve, reject) => {
    const im = new Image();
    im.onload = () => resolve(im);
    im.onerror = () => reject(new Error('Invalid image file.'));
    im.src = dataUrl;
  });

  const maxDim = 1280;
  let w = img.width;
  let h = img.height;
  if (w > maxDim || h > maxDim) {
    const scale = Math.min(maxDim / w, maxDim / h);
    w = Math.max(1, Math.round(w * scale));
    h = Math.max(1, Math.round(h * scale));
  }

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, 0, 0, w, h);

  let compressed = canvas.toDataURL('image/jpeg', 0.78);
  if (Math.ceil((compressed.split(',')[1] || '').length * 0.75) > maxBytes) {
    compressed = canvas.toDataURL('image/jpeg', 0.55);
  }
  if (Math.ceil((compressed.split(',')[1] || '').length * 0.75) > maxBytes) {
    throw new Error('Image could not be compressed below 1 MB.');
  }

  return { fileName: file.name.replace(/\.[^.]+$/, '.jpg'), mimeType: 'image/jpeg', dataUrl: compressed };
}

function buildUpiUri(upi, amount) {
  const pa = encodeURIComponent(upi.upiId || '');
  const pn = encodeURIComponent(upi.schoolName || 'School');
  const am = encodeURIComponent(Number(amount || 0).toFixed(2).replace(/\.00$/, ''));
  const tn = encodeURIComponent(upi.defaultNote || 'School Fee');
  return `upi://pay?pa=${pa}&pn=${pn}&am=${am}&cu=INR&tn=${tn}`;
}

function renderUpiQrCanvas(canvas, uri) {
  if (!canvas || typeof window.qrcode !== 'function' || !uri) return;
  try {
    const qr = window.qrcode(0, 'M');
    qr.addData(uri);
    qr.make();
    const count = qr.getModuleCount();
    const cell = 5;
    const margin = 12;
    const size = count * cell + margin * 2;
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = '#0f172a';
    for (let r = 0; r < count; r++) {
      for (let c = 0; c < count; c++) {
        if (qr.isDark(r, c)) {
          ctx.fillRect(margin + c * cell, margin + r * cell, cell, cell);
        }
      }
    }
  } catch (e) {
    console.warn('[Parents Fees] QR render failed:', e);
  }
}

async function loadFeesView() {
  const container = elements.feesContentContainer;
  if (!container) return;
  container.innerHTML = '<div class="state-container"><span class="material-icons-round">sync</span><h4>Loading Fee Ledger...</h4></div>';

  try {
    const data = await callParentApi('fees');
    const summary = data.summary || {};
    const dueList = Array.isArray(data.dueList) ? data.dueList : [];
    const recentPayments = Array.isArray(data.recentPayments) ? data.recentPayments : [];
    const submissions = Array.isArray(data.submissions) ? data.submissions : [];
    const upi = data.upi || { enabled: false };

    const totalDue = Number(summary.totalDueNow || 0);
    const overdue = Number(summary.overdue || 0);
    const paidSession = Number(summary.paidThisSession || 0);
    const balance = Number(summary.balance || 0);

    let html = `
      <div class="stats-grid" id="parent-fees-kpi-grid" style="margin-bottom:20px;">
        <div class="stat-card">
          <div class="stat-label">Total Due Now</div>
          <div class="stat-value" id="fee-kpi-due" style="color:${totalDue > 0 ? 'var(--amber)' : 'var(--green)'};">₹${totalDue.toLocaleString('en-IN')}</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Overdue</div>
          <div class="stat-value" id="fee-kpi-overdue" style="color:${overdue > 0 ? 'var(--red)' : 'var(--ink)'};">₹${overdue.toLocaleString('en-IN')}</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Paid This Session</div>
          <div class="stat-value" id="fee-kpi-paid-session" style="color:var(--green);">₹${paidSession.toLocaleString('en-IN')}</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Net Balance</div>
          <div class="stat-value" id="fee-kpi-balance">₹${balance.toLocaleString('en-IN')}</div>
        </div>
      </div>
    `;

    // Due List Table
    html += `<div class="card" style="margin-bottom:20px;padding:18px;">`;
    html += `<h3 style="margin:0 0 12px 0;font-size:1rem;">Pending Fee Dues (${dueList.length})</h3>`;
    if (dueList.length === 0) {
      html += `<div style="padding:14px;background:var(--surface-subtle);border-radius:8px;color:var(--green);font-weight:600;display:flex;align-items:center;gap:8px;"><span class="material-icons-round">check_circle</span> All fee dues are cleared for this student.</div>`;
    } else {
      html += `<div style="overflow-x:auto;"><table class="data-table" style="width:100%;border-collapse:collapse;"><thead><tr><th>Fee Head</th><th>Month / Description</th><th>Due Date</th><th class="right">Remaining</th><th>Status</th></tr></thead><tbody>`;
      dueList.forEach(d => {
        const badge = d.isOverdue
          ? '<span class="badge badge-danger">Overdue</span>'
          : (d.isPartiallyPaid ? '<span class="badge badge-warning">Partial</span>' : '<span class="badge badge-info">Due</span>');
        html += `<tr>
          <td><strong>${escapeHTML(d.feeHeadName)}</strong></td>
          <td>${escapeHTML(d.feeMonthFormatted || d.description)}</td>
          <td>${escapeHTML(d.dueDate || '—')}</td>
          <td class="right"><strong>₹${Number(d.remaining || 0).toLocaleString('en-IN')}</strong></td>
          <td>${badge}</td>
        </tr>`;
      });
      html += `</tbody></table></div>`;
    }
    html += `</div>`;

    // Pay via UPI + Submit Proof Card (ONLY when settings.upiId is configured)
    if (upi.enabled && upi.upiId) {
      const todayIso = new Date().toISOString().split('T')[0];
      const maxAllowed = Math.max(0, totalDue * 2);
      const defPayAmt = totalDue > 0 ? totalDue : 0;

      html += `<div class="card" id="parent-upi-pay-card" style="margin-bottom:20px;padding:18px;border:1px solid var(--border);">`;
      html += `<h3 style="margin:0 0 6px 0;font-size:1rem;">Pay via UPI & Submit Proof</h3>`;
      html += `<p style="margin:0 0 14px 0;font-size:0.85rem;color:var(--ink-secondary);padding:8px 12px;background:var(--surface-subtle);border-radius:8px;border-left:3px solid var(--primary);">
        Pay to <strong id="parent-upi-id-text">${escapeHTML(upi.upiId)}</strong> only. After paying, submit the UTR / transaction ID below.
      </p>`;

      if (totalDue <= 0) {
        html += `<div style="font-size:0.88rem;color:var(--muted);">No pending balance to pay right now.</div>`;
      } else {
        const initUri = buildUpiUri(upi, defPayAmt);
        html += `
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:18px;align-items:start;">
            <div style="padding:14px;background:var(--surface-subtle);border-radius:10px;text-align:center;">
              <canvas id="upi-qr-canvas" style="border-radius:8px;background:#fff;box-shadow:0 2px 8px rgba(0,0,0,0.08);"></canvas>
              <div style="margin-top:10px;">
                <label class="form-label" style="font-size:0.8rem;display:block;margin-bottom:4px;">Pay Amount (₹) (max ₹${maxAllowed.toLocaleString('en-IN')})</label>
                <input type="number" id="upi-pay-amount" class="form-input" value="${defPayAmt}" min="1" max="${maxAllowed}" step="1" style="text-align:center;font-weight:700;max-width:180px;margin:0 auto 10px auto;">
              </div>
              <a id="upi-deep-link" href="${escapeHTML(initUri)}" class="btn btn-primary btn-sm" style="display:inline-flex;align-items:center;gap:6px;text-decoration:none;">
                <span class="material-icons-round" style="font-size:16px;">qr_code_2</span> Pay with UPI App
              </a>
            </div>
            <form id="form-submit-payment-proof" style="display:flex;flex-direction:column;gap:10px;">
              <div>
                <label class="form-label" style="font-size:0.82rem;">Amount Paid (₹) *</label>
                <input type="number" id="sub-amount" class="form-input" value="${defPayAmt}" min="1" max="${maxAllowed}" step="1" required>
              </div>
              <div>
                <label class="form-label" style="font-size:0.82rem;">UTR / UPI Transaction ID * (12 digits)</label>
                <input type="text" id="sub-utr" class="form-input" placeholder="e.g. 412345678901" minlength="6" maxlength="22" required style="text-transform:uppercase;">
                <div id="sub-utr-warn" class="hidden" style="font-size:0.75rem;color:var(--amber);margin-top:3px;">UPI UTR numbers are usually 12 digits (6–22 alphanumeric accepted).</div>
              </div>
              <div>
                <label class="form-label" style="font-size:0.82rem;">Payment Date *</label>
                <input type="date" id="sub-paid-on" class="form-input" value="${todayIso}" max="${todayIso}" required>
              </div>
              <div>
                <label class="form-label" style="font-size:0.82rem;">Screenshot / Receipt (JPG, PNG or PDF, max 1 MB)</label>
                <input type="file" id="sub-proof-file" class="form-input" accept=".jpg,.jpeg,.png,.pdf,image/jpeg,image/png,application/pdf">
              </div>
              <div id="sub-proof-alert" class="hidden" style="padding:8px 10px;border-radius:6px;font-size:0.82rem;"></div>
              <button type="submit" id="btn-submit-payment-proof" class="btn btn-primary" style="display:inline-flex;align-items:center;justify-content:center;gap:6px;">
                <span class="material-icons-round" style="font-size:16px;">upload_file</span> Submit Payment Proof
              </button>
            </form>
          </div>
        `;
      }
      html += `</div>`;
    }

    // Submission Status List
    html += `<div class="card" id="parent-submissions-card" style="margin-bottom:20px;padding:18px;">`;
    html += `<h3 style="margin:0 0 12px 0;font-size:1rem;">Submitted Payment Proofs (${submissions.length})</h3>`;
    if (submissions.length === 0) {
      html += `<div style="font-size:0.86rem;color:var(--muted);">No online payment proofs submitted yet.</div>`;
    } else {
      html += `<div style="overflow-x:auto;"><table class="data-table" style="width:100%;border-collapse:collapse;"><thead><tr><th>Paid On</th><th class="right">Amount</th><th>UTR / Ref</th><th>Status</th><th>Details / Receipt</th></tr></thead><tbody>`;
      submissions.forEach(sub => {
        let stBadge = '<span class="badge badge-warning">Pending verification</span>';
        let details = 'Awaiting admin review';
        if (sub.status === 'approved') {
          stBadge = '<span class="badge badge-success">Approved</span>';
          details = sub.receiptNo ? `Receipt: <strong>${escapeHTML(sub.receiptNo)}</strong>` : 'Verified & recorded';
        } else if (sub.status === 'rejected') {
          stBadge = '<span class="badge badge-danger">Rejected</span>';
          details = escapeHTML(sub.rejectReason || 'Rejected by school admin');
        }
        html += `<tr>
          <td>${escapeHTML(sub.paidOn || '—')}</td>
          <td class="right"><strong>₹${Number(sub.amount || 0).toLocaleString('en-IN')}</strong></td>
          <td><code>${escapeHTML(sub.utr || '—')}</code></td>
          <td>${stBadge}</td>
          <td style="font-size:0.82rem;">${details}</td>
        </tr>`;
      });
      html += `</tbody></table></div>`;
    }
    html += `</div>`;

    // Recent Payments (Last 20) + View Receipt
    html += `<div class="card" id="parent-recent-payments-card" style="padding:18px;">`;
    html += `<h3 style="margin:0 0 12px 0;font-size:1rem;">Recent Fee Payments (Last ${recentPayments.length})</h3>`;
    if (recentPayments.length === 0) {
      html += `<div style="font-size:0.86rem;color:var(--muted);">No fee payments recorded yet.</div>`;
    } else {
      html += `<div style="overflow-x:auto;"><table class="data-table" style="width:100%;border-collapse:collapse;"><thead><tr><th>Date</th><th>Receipt No</th><th class="right">Amount</th><th>Mode</th><th>Action</th></tr></thead><tbody>`;
      recentPayments.forEach((p, idx) => {
        const voidTag = p.isVoided ? ' <span class="badge badge-danger" style="font-size:10px;">VOIDED</span>' : '';
        html += `<tr>
          <td>${escapeHTML(p.date || '—')}</td>
          <td><strong>${escapeHTML(p.receiptNo || '—')}</strong>${voidTag}</td>
          <td class="right"><strong>₹${Number(p.amount || 0).toLocaleString('en-IN')}</strong></td>
          <td>${escapeHTML(p.mode || 'Cash')}</td>
          <td><button type="button" class="btn btn-secondary btn-xs parent-view-receipt-btn" data-pidx="${idx}">View Receipt</button></td>
        </tr>`;
      });
      html += `</tbody></table></div>`;
    }
    html += `</div>`;

    container.innerHTML = html;

    // Bind QR + deep link + UTR warning + submit handler
    if (upi.enabled && upi.upiId && totalDue > 0) {
      const qrCanvas = document.getElementById('upi-qr-canvas');
      const amtEl = document.getElementById('upi-pay-amount');
      const deepLinkEl = document.getElementById('upi-deep-link');
      const subAmtEl = document.getElementById('sub-amount');
      const subUtrEl = document.getElementById('sub-utr');
      const subUtrWarn = document.getElementById('sub-utr-warn');
      const formEl = document.getElementById('form-submit-payment-proof');

      const syncAmount = (val) => {
        const num = Number(val) || 0;
        const uri = buildUpiUri(upi, num > 0 ? num : totalDue);
        if (deepLinkEl) deepLinkEl.href = uri;
        renderUpiQrCanvas(qrCanvas, uri);
      };
      syncAmount(totalDue);

      if (amtEl) {
        amtEl.addEventListener('input', () => {
          if (subAmtEl) subAmtEl.value = amtEl.value;
          syncAmount(amtEl.value);
        });
      }
      if (subUtrEl && subUtrWarn) {
        subUtrEl.addEventListener('input', () => {
          const val = String(subUtrEl.value || '').trim();
          if (val.length > 0 && !/^\d{12}$/.test(val)) {
            subUtrWarn.classList.remove('hidden');
          } else {
            subUtrWarn.classList.add('hidden');
          }
        });
      }

      if (formEl) {
        formEl.addEventListener('submit', async (ev) => {
          ev.preventDefault();
          const btn = document.getElementById('btn-submit-payment-proof');
          const alertEl = document.getElementById('sub-proof-alert');
          const showSubAlert = (msg, isOk) => {
            if (!alertEl) return;
            alertEl.textContent = msg;
            alertEl.classList.remove('hidden');
            alertEl.style.background = isOk ? 'rgba(16,185,129,0.12)' : 'rgba(239,68,68,0.12)';
            alertEl.style.color = isOk ? 'var(--green)' : 'var(--red)';
          };
          if (alertEl) alertEl.classList.add('hidden');

          const amt = Number(subAmtEl ? subAmtEl.value : 0);
          const utr = String(subUtrEl ? subUtrEl.value : '').trim().toUpperCase();
          const paidOn = document.getElementById('sub-paid-on')?.value || '';
          const fileInput = document.getElementById('sub-proof-file');
          const file = fileInput && fileInput.files && fileInput.files[0];

          if (btn) btn.disabled = true;
          try {
            let proof = null;
            if (file) {
              proof = await preparePaymentProofFile(file);
            }
            await callParentApi('submit-payment', { amount: amt, utr, paidOn, proof });
            showSubAlert('Payment proof submitted for verification!', true);
            await loadFeesView();
          } catch (subErr) {
            showSubAlert(subErr.message || 'Submission failed.', false);
          } finally {
            if (btn) btn.disabled = false;
          }
        });
      }
    }

    // Bind "View Receipt" buttons
    container.querySelectorAll('.parent-view-receipt-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = parseInt(btn.getAttribute('data-pidx'), 10);
        const pay = recentPayments[idx];
        if (!pay || !elements.modalReceiptOverlay || !elements.modalReceiptBody) return;
        elements.modalReceiptBody.innerHTML = pay.receiptHTML || '<p>Receipt unavailable.</p>';
        elements.modalReceiptOverlay.classList.remove('hidden');
      });
    });
  } catch (err) {
    container.innerHTML = `
      <div class="state-container">
        <span class="material-icons-round" style="color:var(--red);">error_outline</span>
        <h4>Failed to Load Fees</h4>
        <p>${escapeHTML(err.message)}</p>
      </div>
    `;
  }
}

// --- Event Listeners Setup ---
function setupListeners() {
  elements.btnThemeToggle.addEventListener('click', toggleTheme);

  elements.formEmail.addEventListener('submit', handleSendOtp);
  elements.formOtp.addEventListener('submit', handleVerifyOtp);

  elements.btnResendOtp.addEventListener('click', handleSendOtp);

  elements.linkChangeEmail.addEventListener('click', (e) => {
    e.preventDefault();
    clearInterval(state.resendTimerId);
    showView('email');
  });

  elements.btnSwitchSchool.addEventListener('click', () => {
    renderSchoolSelection();
    showView('school-select');
  });

  elements.btnLogout.addEventListener('click', async () => {
    clearCachedContext();
    try {
      await signOut(auth);
    } catch (_) {}
    state.schools = [];
    state.activeSchoolId = null;
    state.activeStudentId = null;
    state.activeModule = null;
    state.email = '';
    elements.inputEmail.value = '';
    elements.inputOtp.value = '';
    showView('email');
    setupTurnstile();
  });

  elements.btnBackDashboard.addEventListener('click', () => {
    const school = state.schools.find(s => s.schoolId === state.activeSchoolId);
    if (school) renderStudentDashboard(school);
  });

  elements.attendanceMonthSelect.addEventListener('change', (e) => {
    state.attendanceMonth = e.target.value;
    loadAttendanceView(true);
  });

  elements.examTermSelect.addEventListener('change', (e) => {
    state.examTermId = e.target.value;
    loadTermResult(state.examTermId);
  });

  // Notice modal close handlers
  elements.btnCloseNoticeModal.addEventListener('click', () => {
    elements.modalNoticeOverlay.classList.add('hidden');
  });
  elements.btnCloseNoticeModal2.addEventListener('click', () => {
    elements.modalNoticeOverlay.classList.add('hidden');
  });
  elements.modalNoticeOverlay.addEventListener('click', (e) => {
    if (e.target === elements.modalNoticeOverlay) {
      elements.modalNoticeOverlay.classList.add('hidden');
    }
  });

  // Receipt modal close/print handlers
  if (elements.btnCloseReceiptModal) {
    elements.btnCloseReceiptModal.addEventListener('click', () => {
      elements.modalReceiptOverlay.classList.add('hidden');
    });
  }
  if (elements.btnCloseReceiptModal2) {
    elements.btnCloseReceiptModal2.addEventListener('click', () => {
      elements.modalReceiptOverlay.classList.add('hidden');
    });
  }
  if (elements.modalReceiptOverlay) {
    elements.modalReceiptOverlay.addEventListener('click', (e) => {
      if (e.target === elements.modalReceiptOverlay) {
        elements.modalReceiptOverlay.classList.add('hidden');
      }
    });
  }
  if (elements.btnPrintReceiptModal) {
    elements.btnPrintReceiptModal.addEventListener('click', () => {
      const content = elements.modalReceiptBody ? elements.modalReceiptBody.innerHTML : '';
      if (!content) return;
      const w = window.open('', '_blank');
      if (w) {
        w.document.write(`<!DOCTYPE html><html><head><title>Fee Receipt</title></head><body style="margin:20px;background:#fff;">${content}<script>window.onload=function(){window.print();}<\/script></body></html>`);
        w.document.close();
      }
    });
  }

  // Auth State Listener
  onAuthStateChanged(auth, user => {
    if (user) {
      fetchContextAndLoad();
    } else {
      clearCachedContext();
      showView('email');
      setupTurnstile();
    }
  });
}

// --- SUBVIEW 6: Homework Loader (Read-Only) ---
async function loadHomeworkView() {
  const container = elements.homeworkContentContainer;
  if (!container) return;
  container.innerHTML = '<div class="state-container"><span class="material-icons-round">sync</span><h4>Loading Homework...</h4></div>';

  try {
    const data = await callParentApi('homework');
    if (data.latestPostedAt && state.activeSchoolId && state.activeStudentId) {
      try {
        localStorage.setItem(`pitthu_hw_seen_${state.activeSchoolId}_${state.activeStudentId}`, String(data.latestPostedAt));
      } catch (_) {}
    }

    const groups = Array.isArray(data.groups) ? data.groups : [];
    if (groups.length === 0) {
      container.innerHTML = `
        <div class="state-container">
          <span class="material-icons-round">menu_book</span>
          <h4>No Homework Assigned</h4>
          <p>No active homework has been posted for your child's class in the last 14 days.</p>
        </div>
      `;
      return;
    }

    const todayStr = data.todayDate || new Date().toISOString().slice(0, 10);
    const formatDateNice = (iso) => {
      const p = String(iso || '').split('-');
      return p.length === 3 ? `${p[2]}-${p[1]}-${p[0]}` : String(iso || '');
    };

    let html = `<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:14px;">
      <span class="badge badge-info">Showing today &amp; last 14 days (${Number(data.totalCount || 0)} total)</span>
      <span class="badge badge-success">Today: ${Number(data.todayCount || 0)}</span>
    </div>`;

    groups.forEach(group => {
      const dateLabel = group.date === todayStr ? `Today (${formatDateNice(group.date)})` : formatDateNice(group.date);
      html += `<div style="margin-bottom:20px;">
        <h4 style="font-size:0.95rem;font-weight:800;color:var(--ink);margin:0 0 10px 0;padding-bottom:6px;border-bottom:1px solid var(--border);display:flex;align-items:center;gap:6px;">
          <span class="material-icons-round" style="font-size:18px;color:var(--primary);">calendar_today</span>
          <span>${escapeHTML(dateLabel)}</span>
        </h4>
        <div style="display:flex;flex-direction:column;gap:12px;">`;

      (group.items || []).forEach(hw => {
        const isDueToday = hw.dueDate === todayStr;
        const isOverdue = Boolean(hw.dueDate && hw.dueDate < todayStr);
        const dueBadgeClass = isOverdue ? 'badge-danger' : (isDueToday ? 'badge-warning' : 'badge-success');
        const duePrefix = isDueToday ? 'Due Today: ' : (isOverdue ? 'Due Date: ' : 'Due: ');
        const atts = Array.isArray(hw.attachments) ? hw.attachments : [];

        html += `<div class="card" style="padding:16px;">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:8px;margin-bottom:8px;">
            <span class="badge badge-info">${escapeHTML(hw.subjectName || 'Subject')}</span>
            <span class="badge ${dueBadgeClass}">${escapeHTML(duePrefix + formatDateNice(hw.dueDate))}</span>
          </div>
          <h4 style="font-size:1.02rem;font-weight:700;color:var(--ink);margin:0 0 6px 0;">${escapeHTML(hw.title || '')}</h4>
          ${hw.description ? `<p style="font-size:0.88rem;color:var(--ink-secondary);line-height:1.5;white-space:pre-wrap;margin:0 0 8px 0;">${escapeHTML(hw.description)}</p>` : ''}
          ${atts.length > 0 ? `<div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:8px;">
            ${atts.map(att => {
              const icon = att.type === 'application/pdf' ? 'picture_as_pdf' : 'image';
              return att.url
                ? `<a href="${escapeHTML(att.url)}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm" style="text-decoration:none;display:inline-flex;align-items:center;gap:5px;"><span class="material-icons-round" style="font-size:16px;">${icon}</span><span>${escapeHTML(att.name || 'Attachment')}</span></a>`
                : `<span class="badge badge-secondary">${escapeHTML(att.name || 'Attachment')}</span>`;
            }).join('')}
          </div>` : ''}
          ${hw.teacherName ? `<div style="margin-top:10px;font-size:0.76rem;color:var(--muted);">Assigned by: ${escapeHTML(hw.teacherName)}</div>` : ''}
        </div>`;
      });

      html += `</div></div>`;
    });

    container.innerHTML = html;
  } catch (err) {
    container.innerHTML = `<div class="state-container"><span class="material-icons-round" style="color:var(--red);">error_outline</span><h4>Could not load homework</h4><p>${escapeHTML(err && err.message || 'Please try again later.')}</p></div>`;
  }
}
window._pitthuLoadHomeworkView = loadHomeworkView;

// --- Initialization ---
document.addEventListener('DOMContentLoaded', () => {
  initTheme();
  setupListeners();

  // Quick Open (C3): restore context from cache immediately (0 ms perceived latency)
  let renderedFromCache = false;
  try {
    const cachedStr = localStorage.getItem(PARENT_CONTEXT_CACHE_KEY);
    if (cachedStr) {
      const cached = JSON.parse(cachedStr);
      if (cached && Array.isArray(cached.schools) && cached.schools.length > 0) {
        state.schools = cached.schools;
        const targetSchoolId = cached.selectedSchoolId || cached.schools[0].schoolId;
        if (cached.schools.length === 1 || targetSchoolId) {
          selectSchool(targetSchoolId);
        } else {
          renderSchoolSelection();
          showView('school-select');
        }
        renderedFromCache = true;
      }
    }
  } catch (e) {
    console.warn('[Parents] Error restoring cached context:', e);
  }

  // Turnstile must not block a signed-in reopen
  if (!renderedFromCache) {
    setupTurnstile();
  }
});

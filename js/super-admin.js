/**
 * ===================================================
 *  SUPER ADMIN PORTAL — JavaScript Controller
 *  CTRL Shift Solutions — SaaS Control Center
 * ===================================================
 */

import { initializeApp } from "https://www.gstatic.com/firebasejs/10.8.1/firebase-app.js";
import { getFirestore, connectFirestoreEmulator, doc, getDoc, setDoc, updateDoc, addDoc, collection, getDocs, onSnapshot, deleteDoc, query, orderBy, limit, writeBatch, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.8.1/firebase-firestore.js";
import { getAuth, signInWithEmailAndPassword, signOut, setPersistence, browserSessionPersistence, connectAuthEmulator } from "https://www.gstatic.com/firebasejs/10.8.1/firebase-auth.js";

const firebaseConfig = {
  apiKey: "AIzaSyAPKi-0EjMjsA9q60rwEHeI2T9HTWPGklo",
  authDomain: "ctrl-shift-solutions.firebaseapp.com",
  projectId: "ctrl-shift-solutions",
  storageBucket: "ctrl-shift-solutions.firebasestorage.app",
  messagingSenderId: "958349968165",
  appId: "1:958349968165:web:e11daa979fcff8f6f0d0cc"
};
const app = initializeApp(firebaseConfig);
const db = getFirestore(app);
const auth = getAuth(app);

// Local testing emulator hooks
const urlParams = (typeof window !== 'undefined' && window.location) ? new URLSearchParams(window.location.search) : null;
const emulatorPort = (urlParams && urlParams.get('emulator_port')) || (typeof window !== 'undefined' && window.__EMULATOR_PORT__);
if (emulatorPort) {
  if (typeof window !== 'undefined') window.__EMULATOR_PORT__ = emulatorPort;
  try {
    connectFirestoreEmulator(db, '127.0.0.1', parseInt(emulatorPort, 10));
    console.log('[Firebase SA] Connected to local Firestore emulator on 127.0.0.1:' + emulatorPort);
  } catch (e) {
    console.warn('[Firebase SA] Emulator connection warning:', e);
  }
}
const authEmulatorPort = (urlParams && urlParams.get('auth_emulator_port')) || (typeof window !== 'undefined' && window.__AUTH_EMULATOR_PORT__);
if (authEmulatorPort) {
  if (typeof window !== 'undefined') window.__AUTH_EMULATOR_PORT__ = authEmulatorPort;
  try {
    connectAuthEmulator(auth, 'http://127.0.0.1:' + authEmulatorPort, { disableWarnings: true });
    console.log('[Firebase SA] Connected to local Auth emulator on 127.0.0.1:' + authEmulatorPort);
  } catch (e) {
    console.warn('[Firebase SA] Auth emulator connection warning:', e);
  }
}

window.saAuth = auth;

(function () {
    'use strict';

    // ─── Collapsible Form States ────────────────────────
    var formClasses = [];
    var formSections = {};
    var formFeeStructure = {};
    var formFeeHeads = ["tuition", "transport", "exam"];
    var formExtraCharges = [];
    var currentAdminPasswordHash = '';
    var currentEditRequestId = 0;
    var currentEditingSchoolId = null;

    function getCurrentAcademicYear(referenceDate) {
        var d = referenceDate ? new Date(referenceDate) : new Date();
        var year = d.getFullYear();
        var month = d.getMonth(); // 0 = Jan, 3 = April
        var startYear = month >= 3 ? year : year - 1;
        return startYear + '-' + (startYear + 1);
    }

    function normalizeExtraCharges(raw) {
        if (window.SchoolApp && typeof window.SchoolApp.getExtraCharges === 'function') {
            return window.SchoolApp.getExtraCharges({ extraCharges: raw });
        }
        if (Array.isArray(raw)) return raw;
        if (raw && typeof raw === 'object') {
            return Object.keys(raw).map(function(k) { return raw[k]; }).filter(function(v) {
                return v && typeof v === 'object' && !Array.isArray(v) && (v.id !== undefined || v.amount !== undefined);
            });
        }
        return [];
    }

    var currentEditingTenantData = null;

    // ─── Constants ──────────────────────────────────────
    var STORAGE_KEY = 'shishuvikash_data';
    var SESSION_KEY = 'sa_session';
    // SECURITY (C-2): Plaintext password removed from source.
    // SHA-256 hash stored here as fallback. Password must be changed via Firebase Console
    // by setting sa_data/sa_auth → { username: "superadmin", hash: "<sha256_of_new_password>" }
    var _SA_USERNAME = 'superadmin';
    var _SA_FALLBACK_HASH = 'f998b3b4cc8195419a2992902c42dc11cc9ac431d9a8468a0af82ff6b12792ec';

    // F8: Super Admin Firebase Auth account.
    // Authenticates directly with user-entered password via Firebase Auth.
    // Hardcoded password removed permanently (C3/D3 remediation).
    var _SA_FIREBASE_EMAIL = 'superadmin@ctrlshifts.in';
    var SUPER_ADMIN_UID = 'cq647u1GfCXISzf7XMw8pxH76I72';
    window.SUPER_ADMIN_UID = SUPER_ADMIN_UID;

    // Expose cache and functions on window
    window.saCache = {
        schools: [],
        recovery_trash: [],
        support_tickets: [],
        audit_logs: []
    };

    window.saSubsCache = {
        byTenantId: {},
        list: [],
        payments: [],
        loaded: false
    };

    window.saPartnersCache = {
        list: [],
        allCodes: [],
        byCode: {},
        loaded: false
    };

    window.saCommissionsCache = {
        list: [],
        byId: {},
        loaded: false
    };

    var currentPartnerDrawerCode = null;

    var saLeadsState = {
        search: '',
        status: 'all',
        source: 'all',
        serviceType: 'all',
        overdueOnly: false,
        showTest: false
    };

    var isDataLoaded = false;
    var schoolsUnsub = null;
    var trashUnsub = null;
    var ticketsUnsub = null;
    var logsUnsub = null;
    var subsUnsub = null;
    var partnersUnsub = null;
    var commissionsUnsub = null;

    function cleanupSuperAdminListeners() {
        if (schoolsUnsub) { schoolsUnsub(); schoolsUnsub = null; }
        if (trashUnsub) { trashUnsub(); trashUnsub = null; }
        if (ticketsUnsub) { ticketsUnsub(); ticketsUnsub = null; }
        if (logsUnsub) { logsUnsub(); logsUnsub = null; }
        if (subsUnsub) { subsUnsub(); subsUnsub = null; }
        if (partnersUnsub) { partnersUnsub(); partnersUnsub = null; }
        if (commissionsUnsub) { commissionsUnsub(); commissionsUnsub = null; }
    }

    function initPartnersAndCommissionsListeners() {
        if (!auth.currentUser || auth.currentUser.uid !== SUPER_ADMIN_UID) return;
        if (!partnersUnsub) {
            try {
                partnersUnsub = onSnapshot(collection(db, 'referral_codes'), function (snapshot) {
                    var all = [];
                    var partners = [];
                    var byCode = {};
                    snapshot.forEach(function (dSnap) {
                        var rec = Object.assign({ id: dSnap.id, code: dSnap.id }, dSnap.data() || {});
                        all.push(rec);
                        if (rec.type === 'partner') {
                            partners.push(rec);
                            byCode[String(rec.code).toUpperCase()] = rec;
                        }
                    });
                    window.saPartnersCache.allCodes = all;
                    window.saPartnersCache.list = partners;
                    window.saPartnersCache.byCode = byCode;
                    window.saPartnersCache.loaded = true;
                    renderDashboard();
                    var activeNav = document.querySelector('.sa-nav-item.active');
                    var tabId = activeNav && activeNav.getAttribute('data-tab');
                    if (tabId === 'partners') renderPartnersTab();
                    if (tabId === 'leads') renderLeadsTab();
                    if (currentPartnerDrawerCode) renderPartnerDrawerBody(currentPartnerDrawerCode);
                }, function (err) {
                    console.warn('[SA Partners] onSnapshot warning:', err && err.message);
                });
            } catch (e) {
                console.warn('[SA Partners] init warning:', e && e.message);
            }
        }
        if (!commissionsUnsub) {
            try {
                commissionsUnsub = onSnapshot(collection(db, 'sa_commissions'), function (snapshot) {
                    var list = [];
                    var byId = {};
                    snapshot.forEach(function (dSnap) {
                        var cm = Object.assign({ id: dSnap.id }, dSnap.data() || {});
                        list.push(cm);
                        byId[dSnap.id] = cm;
                    });
                    list.sort(function (a, b) {
                        return String(b.payment_date || b.created_at || '').localeCompare(String(a.payment_date || a.created_at || ''));
                    });
                    window.saCommissionsCache.list = list;
                    window.saCommissionsCache.byId = byId;
                    window.saCommissionsCache.loaded = true;
                    renderDashboard();
                    var activeNav = document.querySelector('.sa-nav-item.active');
                    var tabId = activeNav && activeNav.getAttribute('data-tab');
                    if (tabId === 'partners') renderPartnersTab();
                    if (currentPartnerDrawerCode) renderPartnerDrawerBody(currentPartnerDrawerCode);
                }, function (err) {
                    console.warn('[SA Commissions] onSnapshot warning:', err && err.message);
                });
            } catch (e) {
                console.warn('[SA Commissions] init warning:', e && e.message);
            }
        }
    }

    function initSubscriptionsListener() {
        if (subsUnsub) return;
        if (!auth.currentUser || auth.currentUser.uid !== SUPER_ADMIN_UID) return;
        try {
            var subsCol = collection(db, 'sa_subscriptions');
            subsUnsub = onSnapshot(subsCol, async function (snapshot) {
                var byTenant = {};
                var list = [];
                var tenantIds = [];
                snapshot.forEach(function (docSnap) {
                    var d = Object.assign({ tenantId: docSnap.id }, docSnap.data() || {});
                    byTenant[docSnap.id] = d;
                    list.push(d);
                    tenantIds.push(docSnap.id);
                });
                window.saSubsCache.byTenantId = byTenant;
                window.saSubsCache.list = list;
                window.saSubsCache.loaded = true;

                // Load payments per subscribed tenant (never reads tenant_data)
                try {
                    var payGroups = await Promise.all(tenantIds.map(function (tid) {
                        return getDocs(collection(db, 'sa_subscriptions', tid, 'payments')).then(function (pSnap) {
                            var arr = [];
                            pSnap.forEach(function (pDoc) {
                                arr.push(Object.assign({ id: pDoc.id, tenantId: tid }, pDoc.data() || {}));
                            });
                            return arr;
                        }).catch(function () { return []; });
                    }));
                    var flatPayments = [];
                    payGroups.forEach(function (a) { flatPayments = flatPayments.concat(a); });
                    window.saSubsCache.payments = flatPayments;
                } catch (_) {}

                renderDashboard();
                var activeNav = document.querySelector('.sa-nav-item.active');
                if (activeNav && activeNav.getAttribute('data-tab') === 'billing') {
                    renderBillingTab();
                }
            }, function (err) {
                console.warn('[SA Subs] onSnapshot warning:', err && err.message);
            });
        } catch (err) {
            console.warn('[SA Subs] initSubscriptionsListener warning:', err && err.message);
        }
    }

    function triggerSaTabRender() {
        const activeTab = document.querySelector('.sa-nav-item.active');
        if (!activeTab) return;
        const tabId = activeTab.getAttribute('data-tab');
        if (tabId === 'dashboard') {
            renderDashboard();
        } else if (tabId === 'schools') {
            renderSchoolsTab();
        } else if (tabId === 'leads') {
            renderLeadsTab();
        } else if (tabId === 'partners') {
            renderPartnersTab();
        } else if (tabId === 'tickets') {
            renderTicketsTab();
        } else if (tabId === 'recovery') {
            renderRecoveryTab();
        } else if (tabId === 'logs') {
            renderLogsTab();
        }
    }

    async function ensureDataLoaded() {
        if (isDataLoaded) return;
        
        cleanupSuperAdminListeners();

        return new Promise((resolve, reject) => {
            let loadedCount = 0;
            const totalToLoad = 4;
            function checkResolve() {
                loadedCount++;
                if (loadedCount === totalToLoad) {
                    isDataLoaded = true;
                    resolve();
                }
            }

            if (!window.saConnectionEventsBound) {
                window.saConnectionEventsBound = true;
                window.addEventListener('online', function() {
                    updateSaConnectionIndicator(true);
                });
                window.addEventListener('offline', function() {
                    updateSaConnectionIndicator(true);
                });
            }

            function updateSaConnectionIndicator(fromCache) {
                const indicator = document.getElementById('live-indicator');
                const dot = indicator ? indicator.querySelector('.live-dot') : null;
                const text = document.getElementById('live-status-text');
                if (!indicator || !dot || !text) return;
                const isOnline = navigator.onLine;
                if (isOnline && !fromCache) {
                    indicator.style.color = '#10B981';
                    indicator.style.backgroundColor = 'rgba(16, 185, 129, 0.08)';
                    indicator.style.borderColor = 'rgba(16, 185, 129, 0.15)';
                    dot.style.backgroundColor = '#10B981';
                    dot.style.boxShadow = '0 0 6px #10B981';
                    dot.style.animation = 'pulse-dot 1.8s infinite';
                    text.textContent = 'Live';
                } else {
                    indicator.style.color = '#F59E0B';
                    indicator.style.backgroundColor = 'rgba(245, 158, 11, 0.08)';
                    indicator.style.borderColor = 'rgba(245, 158, 11, 0.15)';
                    dot.style.backgroundColor = '#F59E0B';
                    dot.style.boxShadow = '0 0 6px #F59E0B';
                    dot.style.animation = 'pulse-dot-warning 1.8s infinite';
                    text.textContent = 'Reconnecting...';
                }
            }

            const schoolsCol = collection(db, 'schools');
            schoolsUnsub = onSnapshot(schoolsCol, { includeMetadataChanges: true }, async (snapshot) => {
                updateSaConnectionIndicator(snapshot.metadata.fromCache);
                
                let schoolsList = [];
                snapshot.forEach((docSnap) => {
                    schoolsList.push(Object.assign({ doc_id: docSnap.id }, docSnap.data()));
                });

                if (schoolsList.length === 0) {
                    schoolsList = [];
                }
                window.saCache.schools = schoolsList;
                
                if (loadedCount >= totalToLoad) {
                    triggerSaTabRender();
                }

                if (loadedCount < totalToLoad) checkResolve();
            }, (error) => {
                console.error("Schools sync error:", error);
                updateSaConnectionIndicator(true);
                if (loadedCount < totalToLoad) checkResolve();
            });

            const trashDocRef = doc(db, 'sa_data', 'recovery_trash');
            trashUnsub = onSnapshot(trashDocRef, { includeMetadataChanges: true }, async (docSnap) => {
                updateSaConnectionIndicator(docSnap.metadata.fromCache);

                if (docSnap.exists()) {
                    window.saCache.recovery_trash = docSnap.data().trash || [];
                } else {
                    window.saCache.recovery_trash = [];
                }

                if (loadedCount >= totalToLoad) {
                    triggerSaTabRender();
                }
                if (loadedCount < totalToLoad) checkResolve();
            }, (error) => {
                console.error("Trash sync error:", error);
                updateSaConnectionIndicator(true);
                if (loadedCount < totalToLoad) checkResolve();
            });

            const ticketsDocRef = doc(db, 'sa_data', 'support_tickets');
            ticketsUnsub = onSnapshot(ticketsDocRef, { includeMetadataChanges: true }, async (docSnap) => {
                updateSaConnectionIndicator(docSnap.metadata.fromCache);

                if (docSnap.exists()) {
                    window.saCache.support_tickets = docSnap.data().tickets || [];
                } else {
                    window.saCache.support_tickets = [];
                }

                if (loadedCount >= totalToLoad) {
                    triggerSaTabRender();
                }
                if (loadedCount < totalToLoad) checkResolve();
            }, (error) => {
                console.error("Tickets sync error:", error);
                updateSaConnectionIndicator(true);
                if (loadedCount < totalToLoad) checkResolve();
            });

            const logsDocRef = doc(db, 'sa_data', 'audit_logs');
            logsUnsub = onSnapshot(logsDocRef, { includeMetadataChanges: true }, async (docSnap) => {
                updateSaConnectionIndicator(docSnap.metadata.fromCache);

                if (docSnap.exists()) {
                    window.saCache.audit_logs = docSnap.data().logs || [];
                } else {
                    window.saCache.audit_logs = [];
                }

                if (loadedCount >= totalToLoad) {
                    triggerSaTabRender();
                }
                if (loadedCount < totalToLoad) checkResolve();
            }, (error) => {
                console.error("Logs sync error:", error);
                updateSaConnectionIndicator(true);
                if (loadedCount < totalToLoad) checkResolve();
            });
        });
    }

    // Expose globally so dashboard can call it
    window.ensureDataLoaded = ensureDataLoaded;

    // ─── Filter & Pulse State ───────────────────────────
    var state = {
        searchQuery: '',
        statusFilter: 'all', // kept for compatibility; healthFilter drives School Pulse filtering
        healthFilter: 'all', // 'all', 'active', 'slowing', 'at_risk', 'dormant'
        stageFilter: 'all',  // 'all' or funnel stage key
        showTestSchools: false,
        sortBy: 'lastActivity',
        sortDir: 'desc'
    };

    window.saPulseCache = {
        loaded: false,
        loading: false,
        error: null,
        summary: null,
        callToday: [],
        duplicates: [],
        bySchoolId: {},
        generatedAt: null
    };

    var MOCK_SEED_IDS = {
        schools: ['svm_bokaro_001', 'dav_ranchi_002', 'dps_dhanbad_003'],
        recovery: ['rec_001', 'rec_002', 'rec_003'],
        tickets: ['TKT-101', 'TKT-102', 'TKT-103'],
        auditTimestamps: [
            '2026-06-08 16:45', '2026-06-08 14:15', '2026-06-08 11:00',
            '2026-06-07 12:10', '2026-06-06 09:30', '2026-06-05 14:22',
            '2026-06-06 10:15', '2026-06-05 10:00'
        ]
    };

    function filterMockRecoveryRecords(list) {
        return (list || []).filter(function (item) {
            return item && MOCK_SEED_IDS.recovery.indexOf(item.id) === -1;
        });
    }

    function filterMockSupportTickets(list) {
        return (list || []).filter(function (item) {
            return item && MOCK_SEED_IDS.tickets.indexOf(item.ticket_id) === -1;
        });
    }

    function filterMockAuditLogEntries(list) {
        return (list || []).filter(function (item) {
            if (!item) return false;
            if (MOCK_SEED_IDS.schools.indexOf(item.school_id) !== -1 && MOCK_SEED_IDS.auditTimestamps.indexOf(item.timestamp) !== -1) {
                return false;
            }
            return true;
        });
    }

    // Feature key → human-readable label map
    var FEATURE_LABELS = {
        dashboard:     'Dashboard',
        students:      'Students & Admissions',
        teachers:      'Teachers & Staff',
        attendance:    'Attendance Tracking',
        fees:          'Fees & Payments',
        fee_ledger:    'Fee Ledger & Transactions',
        print_receipt: 'Print Receipt',
        timetable:     'Timetable & Scheduling',
        exams:         'Exams & Results',
        notices:       'Notice Board',
        promotion:     'Class Promotion',
        users:         'User Management',
        recovery:      'Recovery Center',
        help:          'Help & Support'
    };

    // All toggleable module keys (the 12 core modules)
    var MODULE_KEYS = [
        'students', 'teachers', 'attendance', 'fees',
        'fee_ledger', 'print_receipt', 'timetable', 'exams',
        'notices', 'promotion', 'users', 'recovery'
    ];

    // Mock seeds removed — pulse & real sa_data collections drive all dashboard views
    async function fetchPulseData(forceRefresh) {
        if (window.saPulseCache.loading && !forceRefresh) return window.saPulseCache;
        window.saPulseCache.loading = true;
        window.saPulseCache.error = null;
        try {
            var token = await getSuperAdminIdToken();
            var url = '/api/sa-pulse' + (forceRefresh ? '?refresh=1' : '');
            var res = await fetch(url, {
                headers: token ? { 'Authorization': 'Bearer ' + token } : {}
            });
            var data = await res.json().catch(function () { return {}; });
            if (!res.ok || !data.success) {
                throw new Error(data.error || ('Failed to load pulse (' + res.status + ')'));
            }
            var map = {};
            (data.schools || []).forEach(function (item) {
                if (!item) return;
                if (item.doc_id) map[item.doc_id] = item;
                if (item.school_id && (!item.isDuplicateAlias || !map[item.school_id])) {
                    map[item.school_id] = item;
                }
            });
            window.saPulseCache.bySchoolId = map;
            window.saPulseCache.summary = data.summary || null;
            window.saPulseCache.callToday = data.callToday || [];
            window.saPulseCache.duplicates = data.duplicates || [];
            window.saPulseCache.generatedAt = data.generatedAt || new Date().toISOString();
            window.saPulseCache.loaded = true;
            if (forceRefresh) {
                showToast('School Pulse refreshed.', 'success');
            }
        } catch (err) {
            window.saPulseCache.error = err.message || 'Pulse fetch error';
            console.warn('[SA Pulse] fetchPulseData failed:', window.saPulseCache.error);
            if (forceRefresh) {
                showToast('Could not refresh pulse: ' + window.saPulseCache.error, 'error');
            }
        } finally {
            window.saPulseCache.loading = false;
            renderDashboard();
        }
        return window.saPulseCache;
    }

    function getSchoolPulse(school) {
        if (!school) return null;
        var map = window.saPulseCache && window.saPulseCache.bySchoolId;
        if (!map) return null;
        return (school.doc_id && map[school.doc_id]) || (school.school_id && map[school.school_id]) || null;
    }

    function getEffectiveHealth(school) {
        if (school && school.is_test === true) return 'test';
        var p = getSchoolPulse(school);
        if (p && p.health) return p.health;
        return 'dormant';
    }

    function getHealthBadgeHtml(health) {
        switch (health) {
            case 'active':
                return '<span class="sa-health-pill sa-health-active">&#x1F7E2; Active</span>';
            case 'slowing':
                return '<span class="sa-health-pill sa-health-slowing">&#x1F7E1; Slowing</span>';
            case 'at_risk':
                return '<span class="sa-health-pill sa-health-at_risk">&#x1F7E0; At-risk</span>';
            case 'test':
                return '<span class="sa-health-pill sa-health-test">&#x26AA; Test</span>';
            default:
                return '<span class="sa-health-pill sa-health-dormant">&#x1F534; Dormant</span>';
        }
    }

    function formatDaysAgoText(days, isoStr) {
        if (days === null || days === undefined) {
            if (!isoStr) return 'Never';
            var diff = Math.max(0, Math.floor((Date.now() - new Date(isoStr).getTime()) / 86400000));
            if (isNaN(diff)) return 'Never';
            days = diff;
        }
        if (days === 0) return 'Today';
        if (days === 1) return '1d ago';
        return days + 'd ago';
    }

    function formatRupeesCompact(amount) {
        var n = Math.round(Number(amount || 0));
        if (!n || isNaN(n)) return '&#8377;0';
        try {
            return '&#8377;' + n.toLocaleString('en-IN');
        } catch (_) {
            return '&#8377;' + n;
        }
    }

    function formatStorageCell(school, p) {
        if (p && typeof p.storageKB === 'number') {
            return p.storageKB.toFixed(1) + ' KB';
        }
        if (school && school.storage_used && school.storage_used !== '0 MB') {
            return escapeHTML(school.storage_used);
        }
        return '—';
    }

    async function toggleSchoolTestFlag(schoolOrDocId) {
        var data = loadData();
        var school = (data.schools || []).find(function (s) {
            return s && (s.doc_id === schoolOrDocId || s.school_id === schoolOrDocId);
        });
        if (!school) return;
        var docId = school.doc_id || school.school_id;
        var nextVal = !(school.is_test === true);
        try {
            await updateDoc(doc(db, 'schools', docId), { is_test: nextVal });
            school.is_test = nextVal;
            saveData(data);
            showToast(school.school_name + (nextVal ? ' marked as Test/Internal.' : ' unmarked as Test/Internal.'), 'info');
            await fetchPulseData(true);
        } catch (err) {
            console.error('[SA Pulse] Failed to toggle is_test:', err);
            showToast('Failed to update test school flag.', 'error');
        }
    }

    var currentDrawerSchoolId = null;

    function closeSchoolPulseDrawer() {
        var overlay = document.getElementById('sa-pulse-drawer-overlay');
        if (overlay) overlay.classList.remove('active');
        currentDrawerSchoolId = null;
    }

    async function openSchoolPulseDrawer(schoolId) {
        var overlay = document.getElementById('sa-pulse-drawer-overlay');
        var bodyEl = document.getElementById('sa-drawer-body');
        var nameEl = document.getElementById('sa-drawer-school-name');
        var pillEl = document.getElementById('sa-drawer-health-pill');
        var subEl = document.getElementById('sa-drawer-subtitle');
        if (!overlay || !bodyEl) return;

        currentDrawerSchoolId = schoolId;
        var data = loadData();
        var school = (data.schools || []).find(function (s) {
            return s && (s.doc_id === schoolId || s.school_id === schoolId);
        }) || { school_id: schoolId, school_name: schoolId };
        var cachedPulse = getSchoolPulse(school) || {};
        var health = getEffectiveHealth(school);

        if (nameEl) nameEl.textContent = school.school_name || schoolId;
        if (pillEl) {
            pillEl.className = 'sa-health-pill sa-health-' + health;
            pillEl.innerHTML = health === 'active' ? '&#x1F7E2; Active' :
                health === 'slowing' ? '&#x1F7E1; Slowing' :
                health === 'at_risk' ? '&#x1F7E0; At-risk' :
                health === 'test' ? '&#x26AA; Test' : '&#x1F534; Dormant';
        }
        if (subEl) {
            var pSrc = school.phone_source || cachedPulse.phone_source;
            var dispPhone = school.phone || cachedPulse.phone || '';
            var phoneHtml = escapeHTML(school.subdomain ? school.subdomain + '.ctrlshifts.in' : schoolId);
            if (dispPhone) {
                phoneHtml += ' &bull; <span class="sa-phone-selectable">' + escapeHTML(dispPhone) + '</span>';
                if (pSrc && pSrc !== 'school') {
                    phoneHtml += ' <span style="font-size:10.5px;opacity:0.65;">(' + escapeHTML(pSrc) + ')</span>';
                }
            }
            if (school.email) phoneHtml += ' &bull; ' + escapeHTML(school.email);
            subEl.innerHTML = phoneHtml;
        }
        bodyEl.innerHTML = '<div style="text-align:center;padding:36px;color:rgba(148,163,184,0.85);">Loading 30-day activity strip &amp; fee logs...</div>';
        overlay.classList.add('active');

        try {
            var token = await getSuperAdminIdToken();
            var res = await fetch('/api/sa-pulse?schoolId=' + encodeURIComponent(schoolId), {
                headers: token ? { 'Authorization': 'Bearer ' + token } : {}
            });
            var payload = await res.json().catch(function () { return {}; });
            if (!res.ok || !payload.success || !payload.school) {
                throw new Error(payload.error || 'Could not load school drill-down');
            }
            if (currentDrawerSchoolId !== schoolId) return;
            var d = payload.school;
            window.saPulseCache.bySchoolId[schoolId] = d;
            renderPulseDrawerBody(d);
        } catch (err) {
            if (currentDrawerSchoolId !== schoolId) return;
            bodyEl.innerHTML = '<div style="padding:18px;border-radius:10px;background:rgba(239,68,68,0.12);border:1px solid rgba(239,68,68,0.3);color:#fca5a5;">' +
                escapeHTML(err.message || 'Failed to load drill-down details.') + '</div>';
        }
    }

    function renderPulseDrawerBody(d) {
        var bodyEl = document.getElementById('sa-drawer-body');
        if (!bodyEl || !d) return;

        var daily30 = d.daily30 || [];
        var maxLogins = Math.max(1, daily30.reduce(function (m, x) { return Math.max(m, x.totalLogins || 0); }, 0));
        var maxFees = Math.max(1, daily30.reduce(function (m, x) { return Math.max(m, x.feeCount || 0); }, 0));

        var loginBarsHtml = daily30.map(function (day) {
            var h = day.totalLogins > 0 ? Math.max(16, Math.round((day.totalLogins / maxLogins) * 100)) : 8;
            var bg = day.totalLogins > 0 ? '#34d399' : 'rgba(148,163,184,0.2)';
            return '<div class="sa-strip-bar" style="height:' + h + '%;background:' + bg + ';" title="' + escapeAttr(day.date + ': ' + day.totalLogins + ' logins') + '"></div>';
        }).join('');

        var feeBarsHtml = daily30.map(function (day) {
            var h = day.feeCount > 0 ? Math.max(16, Math.round((day.feeCount / maxFees) * 100)) : 8;
            var bg = day.feeCount > 0 ? '#60a5fa' : 'rgba(148,163,184,0.2)';
            return '<div class="sa-strip-bar" style="height:' + h + '%;background:' + bg + ';" title="' + escapeAttr(day.date + ': ' + day.feeCount + ' fee entries') + '"></div>';
        }).join('');

        var rs30 = d.roleSplit30d || { admin: 0, teacher: 0, parent: 0, staff: 0 };
        var rs7 = d.roleSplit7d || { admin: 0, teacher: 0, parent: 0, staff: 0 };

        var tenantId = d.school_id;
        var sub = (window.saSubsCache && window.saSubsCache.byTenantId && window.saSubsCache.byTenantId[tenantId]) || null;
        var stageObj = (window.SaSalesUtils && window.SaSalesUtils.computeActivationStage(d, sub)) || { stage: 'trial_created', label: 'Trial created', color: '#94a3b8' };
        var planInfo = (window.SaSalesUtils && window.SaSalesUtils.formatPlanDisplay(d, sub)) || { text: d.plan || '—' };
        var todayIst = window.SaSalesUtils ? window.SaSalesUtils.getIstDateString() : new Date().toISOString().slice(0, 10);
        var curPlan = (sub && sub.plan) || 'free_trial';
        var curCycle = (sub && sub.billing_cycle) || 'monthly';
        var curPrice = (sub && sub.price !== undefined && sub.price !== null) ? sub.price : (window.SaSalesUtils && window.SaSalesUtils.PLAN_PRESETS[curPlan] ? window.SaSalesUtils.PLAN_PRESETS[curPlan][curCycle] : 0);
        var curStatus = (sub && sub.status) || 'trial';
        var curGst = !!(sub && sub.gst_included);
        var curPaidUntil = (sub && sub.paid_until) || '';
        var curStartDate = (sub && sub.start_date) || todayIst;
        var curTrialEnds = (sub && sub.trial_ends_at) || '';
        var regRefCode = String(d.referral_code || '').trim().toUpperCase();
        var curRefCode = String((sub && sub.referral_code) || regRefCode || '').trim().toUpperCase();
        var curNotes = (sub && sub.notes) || '';

        var partnerList = (window.saPartnersCache && window.saPartnersCache.list) || [];
        var refOptions = ['<option value="">— None —</option>'];
        var seenRefCodes = new Set();
        partnerList.forEach(function (pt) {
            var c = String(pt.code || '').toUpperCase();
            if (!c) return;
            seenRefCodes.add(c);
            var lbl = c + ' — ' + (pt.business_name || pt.partner_name || c) + (pt.active === false ? ' [Inactive]' : '');
            refOptions.push('<option value="' + escapeAttr(c) + '"' + (curRefCode === c ? ' selected' : '') + '>' + escapeHTML(lbl) + '</option>');
        });
        if (curRefCode && !seenRefCodes.has(curRefCode)) {
            refOptions.push('<option value="' + escapeAttr(curRefCode) + '" selected>' + escapeHTML(curRefCode + ' (Existing / Code)') + '</option>');
        }

        var logsHtml = '';
        var logs = d.recentFeeLogs || [];
        if (logs.length === 0) {
            logsHtml = '<div style="padding:14px;font-size:12.5px;color:rgba(148,163,184,0.8);background:rgba(255,255,255,0.02);border-radius:8px;">No recent fee activity logs found.</div>';
        } else {
            logsHtml = logs.map(function (l) {
                var amtText = l.amount ? ('&#8377;' + Number(l.amount).toLocaleString('en-IN')) : '—';
                var whenText = l.date || (l.timestamp ? String(l.timestamp).slice(0, 16).replace('T', ' ') : '—');
                var kind = l.kind || (String(l.feeHeadName || '').indexOf('Payment (') === 0 ? 'Payment' : (l.feeHeadName === 'Void / Reversal' ? 'Void' : 'Charge added'));
                var kindBg = kind === 'Payment' ? 'rgba(16,185,129,0.16)' : (kind === 'Void' ? 'rgba(239,68,68,0.16)' : 'rgba(245,158,11,0.16)');
                var kindCol = kind === 'Payment' ? '#34d399' : (kind === 'Void' ? '#f87171' : '#fbbf24');
                var amtCol = kind === 'Payment' ? '#34d399' : (kind === 'Void' ? '#f87171' : 'rgba(226,232,240,0.75)');
                return '<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;padding:8px 10px;border-bottom:1px solid rgba(255,255,255,0.06);font-size:12.5px;">' +
                    '<div>' +
                        '<div style="font-weight:600;display:flex;align-items:center;gap:6px;flex-wrap:wrap;">' +
                            '<span style="font-size:10.5px;font-weight:700;padding:2px 7px;border-radius:999px;background:' + kindBg + ';color:' + kindCol + ';">' + escapeHTML(kind) + '</span>' +
                            '<span>' + escapeHTML(l.studentName || l.feeHeadName || 'Fee entry') + '</span>' +
                            (l.receiptNo ? '<span style="opacity:0.65;font-size:11px;">#' + escapeHTML(String(l.receiptNo)) + '</span>' : '') +
                        '</div>' +
                        '<div style="font-size:11px;opacity:0.65;">' + escapeHTML(whenText) + (l.feeHeadName ? ' &bull; ' + escapeHTML(l.feeHeadName) : '') + ' &bull; ' + escapeHTML(l.actor || 'Admin') + '</div>' +
                    '</div>' +
                    '<strong style="color:' + amtCol + ';white-space:nowrap;">' + amtText + '</strong>' +
                '</div>';
            }).join('');
        }

        bodyEl.innerHTML = '' +
            '<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;padding:12px 14px;border-radius:10px;background:rgba(255,255,255,0.03);border:1px solid rgba(255,255,255,0.08);">' +
                '<div>' +
                    '<div style="display:flex;align-items:center;gap:8px;margin-bottom:4px;flex-wrap:wrap;">' +
                        '<span class="sa-stage-pill" style="color:' + escapeAttr(stageObj.color) + ';background:rgba(255,255,255,0.04);">Stage: ' + escapeHTML(stageObj.label) + '</span>' +
                        '<span style="font-size:11.5px;opacity:0.8;">Plan: <strong>' + escapeHTML(planInfo.text) + '</strong></span>' +
                        getPartnerBadgeHtml(curRefCode, true) +
                    '</div>' +
                    '<div style="font-size:13px;font-weight:600;">' + escapeHTML(d.whatStopped || '—') + '</div>' +
                '</div>' +
                '<button type="button" class="sa-btn sa-btn-secondary sa-btn-xs" id="sa-drawer-toggle-test" data-school-id="' + escapeAttr(d.doc_id || d.school_id) + '">' +
                    (d.is_test ? 'Unmark Test/Internal' : 'Mark Test/Internal') +
                '</button>' +
            '</div>' +
            '<div style="display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;">' +
                '<div class="sa-call-card"><div style="font-size:11px;opacity:0.65;">Students</div><strong style="font-size:16px;">' + (d.studentsCount || 0) + '</strong>' + (d.admissions30d !== null && d.admissions30d !== undefined ? '<span style="font-size:11px;color:#34d399;">+' + d.admissions30d + ' (30d)</span>' : '') + '</div>' +
                '<div class="sa-call-card"><div style="font-size:11px;opacity:0.65;">Logins (7d / 30d)</div><strong style="font-size:16px;">' + (d.logins7d || 0) + ' / ' + (d.logins30d || 0) + '</strong></div>' +
                '<div class="sa-call-card"><div style="font-size:11px;opacity:0.65;">Fees (30d)</div><strong style="font-size:16px;">' + formatRupeesCompact(d.fees30dAmount) + '</strong><span style="font-size:11px;opacity:0.7;">' + (d.fees30dCount || 0) + ' txns</span></div>' +
                '<div class="sa-call-card"><div style="font-size:11px;opacity:0.65;">Root Storage</div><strong style="font-size:16px;">' + formatStorageCell(d, d) + '</strong></div>' +
            '</div>' +
            '<div id="sa-drawer-sub-section" style="padding:14px;border-radius:12px;border:1px solid rgba(59,130,246,0.28);background:rgba(59,130,246,0.05);">' +
                '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;gap:8px;flex-wrap:wrap;">' +
                    '<strong style="font-size:13.5px;display:flex;align-items:center;gap:6px;"><span class="material-icons-round" style="font-size:17px;color:#60a5fa;">subscriptions</span> Subscription &amp; Payments (SA Only)</strong>' +
                    '<span style="font-size:11px;opacity:0.7;">Tenant: ' + escapeHTML(tenantId) + '</span>' +
                '</div>' +
                '<div class="sa-crm-grid">' +
                    '<div class="sa-crm-field"><label>Plan</label><select id="sa-sub-plan">' +
                        '<option value="starter"' + (curPlan === 'starter' ? ' selected' : '') + '>Starter (&#8377;399/mo | &#8377;3,999/yr)</option>' +
                        '<option value="growth"' + (curPlan === 'growth' ? ' selected' : '') + '>Growth (&#8377;799/mo | &#8377;7,999/yr)</option>' +
                        '<option value="enterprise"' + (curPlan === 'enterprise' ? ' selected' : '') + '>Enterprise (&#8377;1,499/mo | &#8377;14,999/yr)</option>' +
                        '<option value="free_trial"' + (curPlan === 'free_trial' ? ' selected' : '') + '>Free Trial</option>' +
                        '<option value="custom"' + (curPlan === 'custom' ? ' selected' : '') + '>Custom</option>' +
                    '</select></div>' +
                    '<div class="sa-crm-field"><label>Billing Cycle</label><select id="sa-sub-cycle">' +
                        '<option value="monthly"' + (curCycle === 'monthly' ? ' selected' : '') + '>Monthly</option>' +
                        '<option value="yearly"' + (curCycle === 'yearly' ? ' selected' : '') + '>Yearly</option>' +
                    '</select></div>' +
                    '<div class="sa-crm-field"><label>Price (&#8377;, excl. GST)</label><input type="number" id="sa-sub-price" min="0" value="' + escapeAttr(String(curPrice)) + '"></div>' +
                    '<div class="sa-crm-field"><label>Status</label><select id="sa-sub-status">' +
                        '<option value="trial"' + (curStatus === 'trial' ? ' selected' : '') + '>Trial</option>' +
                        '<option value="active"' + (curStatus === 'active' ? ' selected' : '') + '>Active</option>' +
                        '<option value="overdue"' + (curStatus === 'overdue' ? ' selected' : '') + '>Overdue</option>' +
                        '<option value="cancelled"' + (curStatus === 'cancelled' ? ' selected' : '') + '>Cancelled</option>' +
                    '</select></div>' +
                    '<div class="sa-crm-field"><label>Start Date</label><input type="date" id="sa-sub-start-date" value="' + escapeAttr(curStartDate) + '"></div>' +
                    '<div class="sa-crm-field"><label>Paid Until</label><input type="date" id="sa-sub-paid-until" value="' + escapeAttr(curPaidUntil) + '"></div>' +
                    '<div class="sa-crm-field"><label>Trial Ends At</label><input type="date" id="sa-sub-trial-ends" value="' + escapeAttr(curTrialEnds) + '"></div>' +
                    '<div class="sa-crm-field"><label>Referral / Partner Code</label><select id="sa-sub-referral" data-reg-code="' + escapeAttr(regRefCode) + '">' + refOptions.join('') + '</select></div>' +
                '</div>' +
                '<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-top:10px;">' +
                    '<label style="font-size:12px;display:inline-flex;align-items:center;gap:6px;cursor:pointer;"><input type="checkbox" id="sa-sub-gst"' + (curGst ? ' checked' : '') + '> GST Included</label>' +
                    '<button type="button" class="sa-btn sa-btn-primary sa-btn-xs" id="sa-sub-save-btn" data-tenant-id="' + escapeAttr(tenantId) + '" data-school-name="' + escapeAttr(d.school_name || tenantId) + '">Save Subscription</button>' +
                '</div>' +
                '<div class="sa-crm-field" style="margin-top:8px;"><label>Subscription Notes</label><input type="text" id="sa-sub-notes" value="' + escapeAttr(curNotes) + '" placeholder="Internal billing notes..."></div>' +
                '<div style="margin-top:12px;padding-top:10px;border-top:1px solid rgba(255,255,255,0.08);">' +
                    '<div style="font-size:12px;font-weight:700;margin-bottom:8px;">Record Subscription Payment (Auto-extends Paid Until)</div>' +
                    '<div class="sa-crm-grid">' +
                        '<div class="sa-crm-field"><label>Payment Date</label><input type="date" id="sa-pay-date" value="' + escapeAttr(todayIst) + '"></div>' +
                        '<div class="sa-crm-field"><label>Amount (&#8377;)</label><input type="number" id="sa-pay-amount" min="1" value="' + escapeAttr(String(curPrice || '')) + '"></div>' +
                        '<div class="sa-crm-field"><label>Mode</label><select id="sa-pay-mode">' +
                            '<option value="upi">UPI</option><option value="bank">Bank</option><option value="cash">Cash</option><option value="cheque">Cheque</option><option value="other">Other</option>' +
                        '</select></div>' +
                        '<div class="sa-crm-field"><label>Reference (free text)</label><input type="text" id="sa-pay-ref" placeholder="UTR / Receipt / Note"></div>' +
                    '</div>' +
                    '<div style="display:flex;justify-content:flex-end;margin-top:8px;">' +
                        '<button type="button" class="sa-btn sa-btn-secondary sa-btn-xs" id="sa-sub-record-pay-btn" data-tenant-id="' + escapeAttr(tenantId) + '" data-school-name="' + escapeAttr(d.school_name || tenantId) + '" style="background:rgba(16,185,129,0.16);color:#34d399;border-color:rgba(16,185,129,0.35);">+ Record Payment</button>' +
                    '</div>' +
                '</div>' +
                '<div style="margin-top:10px;">' +
                    '<div style="font-size:11.5px;font-weight:700;margin-bottom:4px;opacity:0.8;">Payment History</div>' +
                    '<div id="sa-sub-payments-list" style="font-size:12px;opacity:0.75;">Loading payments...</div>' +
                '</div>' +
            '</div>' +
            '<div>' +
                '<div style="font-size:12.5px;font-weight:700;margin-bottom:8px;">Role-wise Logins (7d / 30d)</div>' +
                '<div style="display:flex;gap:8px;flex-wrap:wrap;font-size:12px;">' +
                    '<span class="sa-feature-pill">Admin: <strong>' + rs7.admin + ' / ' + rs30.admin + '</strong></span>' +
                    '<span class="sa-feature-pill">Teacher: <strong>' + rs7.teacher + ' / ' + rs30.teacher + '</strong></span>' +
                    '<span class="sa-feature-pill">Parent: <strong>' + rs7.parent + ' / ' + rs30.parent + '</strong></span>' +
                    '<span class="sa-feature-pill">Staff: <strong>' + rs7.staff + ' / ' + rs30.staff + '</strong></span>' +
                '</div>' +
            '</div>' +
            '<div>' +
                '<div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:6px;"><strong>Logins / Day (Last 30 IST days)</strong><span style="opacity:0.65;">Last login: ' + escapeHTML(d.lastLoginAt ? d.lastLoginAt.slice(0, 10) : 'Never') + '</span></div>' +
                '<div class="sa-strip-grid">' + loginBarsHtml + '</div>' +
            '</div>' +
            '<div>' +
                '<div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:6px;"><strong>Fee Entries / Day (Last 30 IST days)</strong><span style="opacity:0.65;">Last fee: ' + escapeHTML(d.lastFeeAt ? d.lastFeeAt.slice(0, 10) : 'Never') + '</span></div>' +
                '<div class="sa-strip-grid">' + feeBarsHtml + '</div>' +
            '</div>' +
            '<div>' +
                '<div style="font-size:12.5px;font-weight:700;margin-bottom:8px;">Last 10 Fee Activity Logs</div>' +
                '<div style="border:1px solid rgba(255,255,255,0.08);border-radius:10px;overflow:hidden;">' + logsHtml + '</div>' +
            '</div>';

        wirePulseDrawerSubscriptionHandlers(tenantId);
        loadSubscriptionPaymentsList(tenantId);
    }

    function wirePulseDrawerSubscriptionHandlers(tenantId) {
        var planEl = document.getElementById('sa-sub-plan');
        var cycleEl = document.getElementById('sa-sub-cycle');
        var priceEl = document.getElementById('sa-sub-price');
        var payAmtEl = document.getElementById('sa-pay-amount');
        var saveBtn = document.getElementById('sa-sub-save-btn');
        var recPayBtn = document.getElementById('sa-sub-record-pay-btn');

        function applyPresetPrice() {
            if (!window.SaSalesUtils || !planEl || !cycleEl || !priceEl) return;
            var preset = window.SaSalesUtils.PLAN_PRESETS[planEl.value];
            if (preset && (planEl.value === 'starter' || planEl.value === 'growth' || planEl.value === 'enterprise' || planEl.value === 'free_trial')) {
                var val = preset[cycleEl.value] || 0;
                priceEl.value = val;
                if (payAmtEl) payAmtEl.value = val || '';
            }
        }
        if (planEl) planEl.addEventListener('change', applyPresetPrice);
        if (cycleEl) cycleEl.addEventListener('change', applyPresetPrice);

        if (saveBtn) {
            saveBtn.addEventListener('click', async function () {
                await saveSubscriptionForTenant(tenantId, saveBtn.getAttribute('data-school-name') || tenantId);
            });
        }
        if (recPayBtn) {
            recPayBtn.addEventListener('click', async function () {
                await recordSubscriptionPayment(tenantId, recPayBtn.getAttribute('data-school-name') || tenantId);
            });
        }
    }

    async function loadSubscriptionPaymentsList(tenantId) {
        var box = document.getElementById('sa-sub-payments-list');
        if (!box || !tenantId) return;
        try {
            var pSnap = await getDocs(query(collection(db, 'sa_subscriptions', tenantId, 'payments'), orderBy('date', 'desc')));
            var items = [];
            pSnap.forEach(function (docSnap) {
                items.push(Object.assign({ id: docSnap.id, tenantId: tenantId }, docSnap.data() || {}));
            });
            // Keep saSubsCache.payments in sync for this tenant
            if (window.saSubsCache && Array.isArray(window.saSubsCache.payments)) {
                window.saSubsCache.payments = window.saSubsCache.payments.filter(function (p) { return p.tenantId !== tenantId; }).concat(items);
                renderDashboard();
            }
            if (items.length === 0) {
                box.innerHTML = '<div style="opacity:0.65;">No subscription payments recorded yet.</div>';
                return;
            }
            var activeTotal = items.reduce(function (s, p) {
                return s + (p.isVoided ? 0 : Number(p.amount || 0));
            }, 0);
            var headerHtml = '<div style="font-size:11.5px;color:#34d399;margin-bottom:6px;font-weight:600;">Active Paid Total: &#8377;' + activeTotal.toLocaleString('en-IN') + '</div>';
            box.innerHTML = headerHtml + items.map(function (p) {
                var isVoided = p.isVoided === true;
                var pid = escapeAttr(p.id);
                var amtColor = isVoided ? '#94a3b8' : '#34d399';
                var strikeStyle = isVoided ? 'text-decoration:line-through;opacity:0.6;' : '';
                return '<div class="sa-pay-row" data-payment-id="' + pid + '" style="padding:7px 8px;border-bottom:1px solid rgba(255,255,255,0.06);">' +
                    '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">' +
                        '<div style="' + strikeStyle + '"><strong>' + escapeHTML(p.date || '—') + '</strong> &bull; ' + escapeHTML(String(p.mode || 'other').toUpperCase()) +
                        (p.period_from && p.period_to ? ' <span style="opacity:0.7;">(' + escapeHTML(p.period_from) + ' &rarr; ' + escapeHTML(p.period_to) + ')</span>' : '') +
                        (p.reference ? ' &bull; <span style="opacity:0.75;">' + escapeHTML(p.reference) + '</span>' : '') + '</div>' +
                        '<div style="display:flex;align-items:center;gap:8px;">' +
                            '<strong style="color:' + amtColor + ';white-space:nowrap;' + strikeStyle + '">&#8377;' + Number(p.amount || 0).toLocaleString('en-IN') + '</strong>' +
                            (isVoided
                                ? '<span class="sa-voided-badge">Voided' + (p.void_reason ? (': ' + escapeHTML(p.void_reason)) : '') + '</span>'
                                : '<button type="button" class="sa-btn sa-btn-secondary sa-btn-xs sa-btn-void-pay" data-payment-id="' + pid + '" data-tenant-id="' + escapeAttr(tenantId) + '" style="color:#fca5a5;border-color:rgba(239,68,68,0.35);padding:2px 8px;font-size:11px;">Void</button>') +
                        '</div>' +
                    '</div>' +
                    (!isVoided ? '<div class="sa-void-inline-form" id="sa-void-form-' + pid + '" style="display:none;margin-top:6px;gap:6px;align-items:center;flex-wrap:wrap;">' +
                        '<input type="text" class="sa-void-reason-input" id="sa-void-reason-' + pid + '" placeholder="Required reason for voiding..." style="flex:1;min-width:160px;padding:5px 8px;border-radius:6px;border:1px solid rgba(239,68,68,0.4);background:rgba(15,23,42,0.8);color:#fff;font-size:12px;">' +
                        '<button type="button" class="sa-btn sa-btn-danger sa-btn-xs sa-btn-void-confirm" data-payment-id="' + pid + '" data-tenant-id="' + escapeAttr(tenantId) + '">Confirm Void</button>' +
                        '<button type="button" class="sa-btn sa-btn-secondary sa-btn-xs sa-btn-void-cancel" data-payment-id="' + pid + '">Cancel</button>' +
                    '</div>' : '') +
                '</div>';
            }).join('');

            box.querySelectorAll('.sa-btn-void-pay').forEach(function (btn) {
                btn.addEventListener('click', function () {
                    var pid = btn.getAttribute('data-payment-id');
                    var formEl = document.getElementById('sa-void-form-' + pid);
                    if (formEl) {
                        formEl.style.display = 'flex';
                        var inp = document.getElementById('sa-void-reason-' + pid);
                        if (inp) inp.focus();
                    }
                });
            });
            box.querySelectorAll('.sa-btn-void-cancel').forEach(function (btn) {
                btn.addEventListener('click', function () {
                    var pid = btn.getAttribute('data-payment-id');
                    var formEl = document.getElementById('sa-void-form-' + pid);
                    if (formEl) formEl.style.display = 'none';
                });
            });
            box.querySelectorAll('.sa-btn-void-confirm').forEach(function (btn) {
                btn.addEventListener('click', async function () {
                    var pid = btn.getAttribute('data-payment-id');
                    var tid = btn.getAttribute('data-tenant-id');
                    var inp = document.getElementById('sa-void-reason-' + pid);
                    var reason = inp ? inp.value.trim() : '';
                    if (!reason) {
                        showToast('Void reason is required.', 'error');
                        if (inp) inp.focus();
                        return;
                    }
                    await voidSubscriptionPayment(tid, pid, reason);
                });
            });
        } catch (err) {
            box.innerHTML = '<div style="color:#fca5a5;">Could not load payments: ' + escapeHTML(err.message || '') + '</div>';
        }
    }

    async function voidSubscriptionPayment(tenantId, paymentId, voidReason) {
        if (!tenantId || !paymentId || !voidReason) return;
        var nowIso = new Date().toISOString();
        try {
            await setDoc(doc(db, 'sa_subscriptions', tenantId, 'payments', paymentId), {
                isVoided: true,
                voided_at: nowIso,
                void_reason: String(voidReason).trim()
            }, { merge: true });

            var pSnap = await getDocs(collection(db, 'sa_subscriptions', tenantId, 'payments'));
            var allPays = [];
            pSnap.forEach(function (d) { allPays.push(Object.assign({ id: d.id }, d.data() || {})); });

            var curSub = (window.saSubsCache && window.saSubsCache.byTenantId && window.saSubsCache.byTenantId[tenantId]) || {};
            var recomp = window.SaSalesUtils
                ? window.SaSalesUtils.recomputePaidUntilFromPayments(allPays, curSub.billing_cycle || 'monthly')
                : { paid_until: '' };

            var subUpdate = { paid_until: recomp.paid_until, updated_at: nowIso };
            if (recomp.activeCount === 0 && curSub.status === 'active') {
                subUpdate.status = (curSub.plan === 'free_trial') ? 'trial' : 'overdue';
            }
            await setDoc(doc(db, 'sa_subscriptions', tenantId), subUpdate, { merge: true });

            if (window.saSubsCache && window.saSubsCache.byTenantId && window.saSubsCache.byTenantId[tenantId]) {
                Object.assign(window.saSubsCache.byTenantId[tenantId], subUpdate);
            }
            var paidUntilEl = document.getElementById('sa-sub-paid-until');
            if (paidUntilEl) paidUntilEl.value = recomp.paid_until || '';
            var statusEl = document.getElementById('sa-sub-status');
            if (statusEl && subUpdate.status) statusEl.value = subUpdate.status;

            // Update linked commission doc if exists
            var commId = tenantId + '_' + paymentId;
            try {
                var cSnap = await getDoc(doc(db, 'sa_commissions', commId));
                if (cSnap.exists()) {
                    var cPatch = window.SaSalesUtils
                        ? window.SaSalesUtils.applyVoidToCommission(cSnap.data(), voidReason, nowIso)
                        : { status: (cSnap.data().status === 'paid' ? 'paid' : 'void'), needs_recovery: cSnap.data().status === 'paid', voided_at: nowIso, void_reason: voidReason };
                    await setDoc(doc(db, 'sa_commissions', commId), cPatch, { merge: true });
                }
            } catch (cErr) {
                console.warn('[SA Comm] Void sync warning:', cErr && cErr.message);
            }

            showToast('Payment voided and paid_until recomputed.', 'success');
            await loadSubscriptionPaymentsList(tenantId);
            fetchPulseData(true);
        } catch (err) {
            console.error('[SA Subs] Void failed:', err);
            showToast('Failed to void payment: ' + (err.message || err), 'error');
        }
    }

    async function saveSubscriptionForTenant(tenantId, schoolName) {
        var planEl = document.getElementById('sa-sub-plan');
        var cycleEl = document.getElementById('sa-sub-cycle');
        var priceEl = document.getElementById('sa-sub-price');
        var gstEl = document.getElementById('sa-sub-gst');
        var statusEl = document.getElementById('sa-sub-status');
        var startEl = document.getElementById('sa-sub-start-date');
        var paidUntilEl = document.getElementById('sa-sub-paid-until');
        var trialEl = document.getElementById('sa-sub-trial-ends');
        var refEl = document.getElementById('sa-sub-referral');
        var notesEl = document.getElementById('sa-sub-notes');
        if (!planEl) return;

        var refCodeVal = refEl ? refEl.value.trim().toUpperCase() : '';
        var regCodeAttr = refEl ? String(refEl.getAttribute('data-reg-code') || '').trim().toUpperCase() : '';
        var attrSource = refCodeVal ? ((regCodeAttr && regCodeAttr === refCodeVal) ? 'registration' : 'manual') : '';

        var payload = {
            tenantId: tenantId,
            schoolName: schoolName || tenantId,
            plan: planEl.value,
            billing_cycle: cycleEl ? cycleEl.value : 'monthly',
            price: Number(priceEl && priceEl.value ? priceEl.value : 0),
            gst_included: !!(gstEl && gstEl.checked),
            status: statusEl ? statusEl.value : 'trial',
            start_date: startEl ? startEl.value : '',
            paid_until: paidUntilEl ? paidUntilEl.value : '',
            trial_ends_at: trialEl ? trialEl.value : '',
            referral_code: refCodeVal,
            attribution_source: attrSource,
            notes: notesEl ? notesEl.value.trim() : '',
            updated_at: new Date().toISOString()
        };
        try {
            await setDoc(doc(db, 'sa_subscriptions', tenantId), payload, { merge: true });
            window.saSubsCache.byTenantId[tenantId] = Object.assign({}, window.saSubsCache.byTenantId[tenantId] || {}, payload);
            showToast('Subscription saved for ' + (schoolName || tenantId), 'success');
            fetchPulseData(true);
        } catch (err) {
            console.error('[SA Subs] Save failed:', err);
            showToast('Failed to save subscription: ' + (err.message || err), 'error');
        }
    }

    async function recordSubscriptionPayment(tenantId, schoolName) {
        var payDateEl = document.getElementById('sa-pay-date');
        var payAmtEl = document.getElementById('sa-pay-amount');
        var payModeEl = document.getElementById('sa-pay-mode');
        var payRefEl = document.getElementById('sa-pay-ref');
        var planEl = document.getElementById('sa-sub-plan');
        var cycleEl = document.getElementById('sa-sub-cycle');
        var priceEl = document.getElementById('sa-sub-price');
        var paidUntilEl = document.getElementById('sa-sub-paid-until');
        var statusEl = document.getElementById('sa-sub-status');
        var gstEl = document.getElementById('sa-sub-gst');
        var refEl = document.getElementById('sa-sub-referral');
        var notesEl = document.getElementById('sa-sub-notes');
        var startEl = document.getElementById('sa-sub-start-date');

        var payDate = (payDateEl && payDateEl.value) || (window.SaSalesUtils ? window.SaSalesUtils.getIstDateString() : new Date().toISOString().slice(0, 10));
        var payAmt = Number(payAmtEl && payAmtEl.value ? payAmtEl.value : 0);
        if (!payAmt || payAmt <= 0 || isNaN(payAmt)) {
            showToast('Enter a valid payment amount.', 'error');
            return;
        }
        var cycle = cycleEl ? cycleEl.value : 'monthly';
        var curPaidUntil = paidUntilEl ? paidUntilEl.value : '';
        var ext = window.SaSalesUtils
            ? window.SaSalesUtils.extendPaidUntil(curPaidUntil, cycle, payDate)
            : { period_from: payDate, period_to: payDate, paid_until: payDate };

        var curStatus = statusEl ? statusEl.value : 'active';
        var nextStatus = (curStatus === 'cancelled') ? 'cancelled' : 'active';
        var refCodeVal = refEl ? refEl.value.trim().toUpperCase() : '';
        var regCodeAttr = refEl ? String(refEl.getAttribute('data-reg-code') || '').trim().toUpperCase() : '';
        var attrSource = refCodeVal ? ((regCodeAttr && regCodeAttr === refCodeVal) ? 'registration' : 'manual') : '';
        var payRecord = {
            date: payDate,
            amount: payAmt,
            mode: payModeEl ? payModeEl.value : 'upi',
            billing_cycle: cycle,
            reference: payRefEl ? payRefEl.value.trim() : '',
            period_from: ext.period_from,
            period_to: ext.period_to,
            isVoided: false,
            created_at: new Date().toISOString()
        };

        var subPayload = {
            tenantId: tenantId,
            schoolName: schoolName || tenantId,
            plan: planEl ? planEl.value : 'starter',
            billing_cycle: cycle,
            price: Number(priceEl && priceEl.value ? priceEl.value : payAmt),
            gst_included: !!(gstEl && gstEl.checked),
            status: nextStatus,
            start_date: (startEl && startEl.value) || ext.period_from,
            paid_until: ext.paid_until,
            referral_code: refCodeVal,
            attribution_source: attrSource,
            notes: notesEl ? notesEl.value.trim() : '',
            updated_at: new Date().toISOString()
        };

        try {
            var payDocRef = await addDoc(collection(db, 'sa_subscriptions', tenantId, 'payments'), payRecord);
            await setDoc(doc(db, 'sa_subscriptions', tenantId), subPayload, { merge: true });

            // Automatically record idempotent partner commission if attributed to an active partner
            if (refCodeVal && window.saPartnersCache && window.saPartnersCache.byCode && window.saPartnersCache.byCode[refCodeVal]) {
                var partnerDoc = window.saPartnersCache.byCode[refCodeVal];
                if (partnerDoc && partnerDoc.type === 'partner' && partnerDoc.active !== false) {
                    var allPaysSnap = await getDocs(collection(db, 'sa_subscriptions', tenantId, 'payments'));
                    var firstPaidDateYmd = payDate;
                    allPaysSnap.forEach(function (ps) {
                        var pd = ps.data() || {};
                        if (pd.isVoided !== true && pd.date && String(pd.date).slice(0, 10) < firstPaidDateYmd) {
                            firstPaidDateYmd = String(pd.date).slice(0, 10);
                        }
                    });
                    var commRec = window.SaSalesUtils
                        ? window.SaSalesUtils.computeCommissionRecord({
                            tenantId: tenantId,
                            schoolName: schoolName || tenantId,
                            payment: Object.assign({ id: payDocRef.id }, payRecord),
                            sub: subPayload,
                            partnerDoc: partnerDoc,
                            firstPaidDateYmd: firstPaidDateYmd
                        })
                        : null;
                    if (commRec) {
                        var cRef = doc(db, 'sa_commissions', commRec.id);
                        var existingComm = await getDoc(cRef);
                        if (!existingComm.exists()) {
                            await setDoc(cRef, commRec);
                        }
                    }
                }
            }

            if (paidUntilEl) paidUntilEl.value = ext.paid_until;
            if (statusEl) statusEl.value = nextStatus;
            if (payRefEl) payRefEl.value = '';
            showToast('Payment recorded! Paid until ' + ext.paid_until, 'success');
            await loadSubscriptionPaymentsList(tenantId);
            fetchPulseData(true);
        } catch (err) {
            console.error('[SA Subs] Payment record failed:', err);
            showToast('Failed to record payment: ' + (err.message || err), 'error');
        }
    }


    // ─── Data Layer ─────────────────────────────────────

    /**
     * Load the entire app data from memory cache.
     */
    function loadData() {
        return {
            schools: window.saCache.schools,
            recovery_trash: window.saCache.recovery_trash,
            support_tickets: window.saCache.support_tickets,
            audit_logs: window.saCache.audit_logs
        };
    }

    /** Persist the data synchronously to memory cache. */
    function saveData(data) {
        window.saCache.schools = data.schools || [];
        window.saCache.recovery_trash = data.recovery_trash || [];
        window.saCache.support_tickets = data.support_tickets || [];
        window.saCache.audit_logs = data.audit_logs || [];
    }


    // ─── DOM References ─────────────────────────────────

    var loginPage      = document.getElementById('sa-login-page');
    var dashboard      = document.getElementById('sa-dashboard');
    var loginForm      = document.getElementById('sa-login-form');
    var loginError     = document.getElementById('sa-login-error');
    var loginErrorMsg  = document.getElementById('sa-login-error-msg');
    var usernameInput  = document.getElementById('sa-username');
    var passwordInput  = document.getElementById('sa-password');
    var pwToggle       = document.getElementById('sa-pw-toggle');
    var metricsGrid    = document.getElementById('sa-metrics-grid');
    var schoolsTbody   = document.getElementById('sa-schools-tbody');
    var btnAddSchool   = document.getElementById('sa-btn-add-school');
    var btnLogout      = document.getElementById('sa-btn-logout');
    var modalOverlay   = document.getElementById('sa-modal-overlay');
    var modalTitleText = document.getElementById('sa-modal-title-text');
    var modalClose     = document.getElementById('sa-modal-close');
    var modalCancel    = document.getElementById('sa-modal-cancel');
    var modalSave      = document.getElementById('sa-modal-save');
    var schoolForm     = document.getElementById('sa-school-form');
    var toastContainer = document.getElementById('sa-toast-container');

    // Sidebar & Tab Pages References
    var sidebarNav     = document.querySelector('.sa-sidebar-nav');
    var tabPages       = document.querySelectorAll('.sa-tab-page');
    var navItems       = document.querySelectorAll('.sa-nav-item');
    var recoveryTbody  = document.getElementById('sa-recovery-tbody');
    var ticketsTbody   = document.getElementById('sa-tickets-tbody');

    // School Profile Modal References
    var profileModalOverlay  = document.getElementById('sa-profile-modal-overlay');
    var profileTitle         = document.getElementById('sa-profile-title');
    var profileModalClose    = document.getElementById('sa-profile-modal-close');
    var profileModalCloseBtn = document.getElementById('sa-profile-modal-close-btn');
    var profileTabBtns       = document.querySelectorAll('.sa-profile-tab-btn');
    var profileTabContents   = document.querySelectorAll('.sa-profile-tab-content');
    var profPlanBadge        = document.getElementById('prof-plan-badge');
    var profStorage          = document.getElementById('prof-storage');
    var profStatusBadge      = document.getElementById('prof-status-badge');
    var profRenewal          = document.getElementById('prof-renewal');
    var profEmail            = document.getElementById('prof-email');
    var profPhone            = document.getElementById('prof-phone');
    var profAddress          = document.getElementById('prof-address');
    var profFeaturesList     = document.getElementById('prof-features-list');
    var auditTbody           = document.getElementById('sa-audit-tbody');


    // ─── Login Logic ────────────────────────────────────

    /** Hash a string using SHA-256 via Web Crypto API (returns hex string). */
    async function sha256Hex(str) {
        const data = new TextEncoder().encode(str);
        const hashBuffer = await crypto.subtle.digest('SHA-256', data);
        return Array.from(new Uint8Array(hashBuffer)).map(b => b.toString(16).padStart(2, '0')).join('');
    }

    /** Validate credentials and switch to dashboard. */
    async function saLogin(username, password) {
        if (username !== _SA_USERNAME) {
            loginErrorMsg.textContent = 'Invalid username or password. Please try again.';
            loginError.classList.add('visible');
            passwordInput.value = '';
            passwordInput.focus();
            return false;
        }

        try {
            await setPersistence(auth, browserSessionPersistence);
        } catch (pErr) {
            console.warn('[SA] Could not enforce session persistence:', pErr);
        }

        // Primary: Authenticate directly with Firebase Auth using entered password
        try {
            const userCred = await signInWithEmailAndPassword(auth, _SA_FIREBASE_EMAIL, password);
            if (!userCred.user || userCred.user.uid !== SUPER_ADMIN_UID) {
                console.error('[SA] Sign-in succeeded but UID mismatch:', userCred.user ? userCred.user.uid : 'none');
                await signOut(auth);
                loginErrorMsg.textContent = 'Unauthorized: User is not configured as Super Admin.';
                loginError.classList.add('visible');
                passwordInput.value = '';
                passwordInput.focus();
                return false;
            }
        } catch (fbErr) {
            console.error('[SA] Firebase Auth sign-in failed:', fbErr.code, fbErr.message);
            var errMsg = 'Invalid username or password. Please try again.';
            if (fbErr.code === 'auth/too-many-requests') {
                errMsg = 'Too many failed login attempts. Please try again later.';
            } else if (fbErr.code === 'auth/network-request-failed') {
                errMsg = 'Network error. Please check your connection and try again.';
            } else if (fbErr.code === 'auth/user-disabled') {
                errMsg = 'This account has been disabled.';
            }
            loginErrorMsg.textContent = errMsg;
            loginError.classList.add('visible');
            passwordInput.value = '';
            passwordInput.focus();
            return false;
        }

        sessionStorage.setItem(SESSION_KEY, 'active');
        loginPage.classList.add('hidden');
        dashboard.classList.add('active');
        loginError.classList.remove('visible');
        loginForm.reset();

        showToast('Loading database from Cloud Firestore...', 'info');
        await ensureDataLoaded();
        initLeadsListener();
        initSubscriptionsListener();
        initPartnersAndCommissionsListeners();
        
        renderDashboard();
        fetchPulseData(false);
        showToast('Welcome back, Super Admin!', 'success');
        return true;
    }

    /** End session and return to login. */
    async function saLogout() {
        sessionStorage.removeItem(SESSION_KEY);
        try {
            await signOut(auth);
        } catch (e) {
            console.warn('[SA] signOut error:', e);
        }
        dashboard.classList.remove('active');
        loginPage.classList.remove('hidden');
        showToast('Logged out successfully', 'info');
        unsubscribeLeads();
        cleanupSuperAdminListeners();
    }

    // ─── Leads & Demos Logic ────────────────────────────
    var unsubscribeLeadsListener = null;
    var leadsCache = [];
    var initialLeadsLoadDone = false;

    function initLeadsListener() {
        if (unsubscribeLeadsListener) return;
        if (!auth.currentUser || auth.currentUser.uid !== SUPER_ADMIN_UID) {
            console.warn('[SA] Cannot init leads listener without authenticated Super Admin UID.');
            return;
        }

        const leadsCol = collection(db, 'demo_requests');
        const q = query(leadsCol, orderBy('createdAt', 'desc'));

        unsubscribeLeadsListener = onSnapshot(q, (snapshot) => {
            let newlyAddedLeads = [];
            
            snapshot.docChanges().forEach((change) => {
                if (change.type === 'added') {
                    const leadData = change.doc.data();
                    leadData.id = change.doc.id;
                    newlyAddedLeads.push(leadData);
                }
            });

            // Rebuild cache
            let updatedLeads = [];
            snapshot.forEach((docSnap) => {
                const lead = docSnap.data();
                lead.id = docSnap.id;
                updatedLeads.push(lead);
            });
            leadsCache = updatedLeads;

            // Trigger toast for new leads ONLY after initial load is complete
            if (initialLeadsLoadDone) {
                newlyAddedLeads.forEach((lead) => {
                    showToast(`🔔 New lead from ${lead.schoolName || 'Unknown School'}!`, 'info');
                });
            } else {
                initialLeadsLoadDone = true;
            }

            // Re-render leads tab if it's the active tab, and update metrics cards & Dashboard Follow-ups
            updateLeadsMetrics();
            renderFollowupsPanel();
            const activeTab = document.querySelector('.sa-nav-item.active');
            if (activeTab && activeTab.getAttribute('data-tab') === 'leads') {
                renderLeadsTab();
            }
        }, (error) => {
            console.error("Leads real-time sync error:", error);
            showToast("Failed to sync leads in real time.", "error");
        });
    }

    function unsubscribeLeads() {
        if (unsubscribeLeadsListener) {
            unsubscribeLeadsListener();
            unsubscribeLeadsListener = null;
            initialLeadsLoadDone = false;
        }
    }

    function updateLeadsMetrics() {
        var visibleLeads = leadsCache.filter(function (lead) {
            return saLeadsState.showTest || !(window.SaSalesUtils && window.SaSalesUtils.isObviousTestLead(lead));
        });
        const total = visibleLeads.length;
        let newCount = 0;
        let contacted = 0;
        let converted = 0;
        let lost = 0;

        visibleLeads.forEach((lead) => {
            const status = (lead.status || 'new').toLowerCase();
            if (status === 'new') newCount++;
            else if (status === 'contacted') contacted++;
            else if (status === 'converted') converted++;
            else if (status === 'lost') lost++;
        });

        // Update metric DOM elements
        const totalEl = document.getElementById('sa-leads-total');
        const newEl = document.getElementById('sa-leads-new');
        const contactedEl = document.getElementById('sa-leads-contacted');
        const convertedEl = document.getElementById('sa-leads-converted');
        const lostEl = document.getElementById('sa-leads-lost');

        if (totalEl) totalEl.textContent = total;
        if (newEl) newEl.textContent = newCount;
        if (contactedEl) contactedEl.textContent = contacted;
        if (convertedEl) convertedEl.textContent = converted;
        if (lostEl) lostEl.textContent = lost;
    }

    function renderFollowupsPanel() {
        var listEl = document.getElementById('sa-followups-list');
        var countEl = document.getElementById('sa-followups-count');
        if (!listEl) return;
        var todayIst = window.SaSalesUtils ? window.SaSalesUtils.getIstDateString() : new Date().toISOString().slice(0, 10);
        var items = window.SaSalesUtils
            ? window.SaSalesUtils.filterAndSortFollowups(leadsCache, todayIst, saLeadsState.showTest)
            : [];
        if (countEl) countEl.textContent = items.length + ' lead' + (items.length === 1 ? '' : 's') + ' due';

        if (items.length === 0) {
            listEl.innerHTML = '<div style="font-size:12.5px;color:rgba(148,163,184,0.85);">No lead follow-ups due today.</div>';
            return;
        }
        listEl.innerHTML = items.map(function (lead) {
            var phone = lead.phone || '';
            var cls = lead.isOverdue ? 'sa-call-card sa-followup-overdue' : 'sa-call-card';
            var dueBadge = lead.isOverdue
                ? '<span class="sa-overdue-badge">Overdue ' + lead.daysOverdue + 'd (' + escapeHTML(lead.next_followup_date) + ')</span>'
                : '<span class="sa-stage-pill" style="color:#facc15;">Due today (' + escapeHTML(lead.next_followup_date) + ')</span>';
            return '<div class="' + cls + '">' +
                '<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;">' +
                    '<div>' +
                        '<a href="#" class="sa-followup-inspect" data-lead-id="' + escapeAttr(lead.id) + '" style="font-weight:700;color:inherit;text-decoration:none;font-size:13.5px;">' + escapeHTML(lead.schoolName || 'Lead') + '</a>' +
                        '<div style="font-size:11.5px;opacity:0.75;">' + escapeHTML(lead.ownerName || 'Contact') + ' &bull; ' + escapeHTML((lead.status || 'new').toUpperCase()) + (lead.owner ? (' &bull; Owner: ' + escapeHTML(lead.owner)) : '') + '</div>' +
                    '</div>' +
                    dueBadge +
                '</div>' +
                '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:12px;">' +
                    '<span class="sa-phone-selectable">' + escapeHTML(phone || 'No phone') + '</span>' +
                    (phone ? '<button type="button" class="sa-btn sa-btn-secondary sa-btn-xs sa-copy-btn" data-copy-text="' + escapeAttr(phone) + '">Copy Phone</button>' : '') +
                    '<button type="button" class="sa-btn sa-btn-secondary sa-btn-xs sa-followup-open-btn" data-lead-id="' + escapeAttr(lead.id) + '">Open CRM</button>' +
                '</div>' +
            '</div>';
        }).join('');
    }

    function renderLeadsTab(searchQuery) {
        if (typeof searchQuery === 'string') saLeadsState.search = searchQuery;
        const tbody = document.getElementById('sa-leads-tbody');
        if (!tbody) return;

        var todayIst = window.SaSalesUtils ? window.SaSalesUtils.getIstDateString() : new Date().toISOString().slice(0, 10);
        const queryVal = (saLeadsState.search || '').trim().toLowerCase();

        const filteredLeads = leadsCache.filter((lead) => {
            var isTest = !!(window.SaSalesUtils && window.SaSalesUtils.isObviousTestLead(lead));
            if (!saLeadsState.showTest && isTest) return false;
            var status = (lead.status || 'new').toLowerCase();
            var effSource = (lead.source || 'website').toLowerCase();
            var effServiceType = (lead.service_type || '').toLowerCase();
            if (saLeadsState.status !== 'all' && status !== saLeadsState.status) return false;
            if (saLeadsState.source !== 'all' && effSource !== saLeadsState.source) return false;
            if (saLeadsState.serviceType !== 'all' && effServiceType !== saLeadsState.serviceType) return false;
            if (saLeadsState.overdueOnly) {
                var fDate = lead.next_followup_date ? String(lead.next_followup_date).slice(0, 10) : '';
                if (!fDate || fDate >= todayIst || status === 'converted' || status === 'lost') return false;
            }
            if (!queryVal) return true;
            return (
                (lead.schoolName || '').toLowerCase().includes(queryVal) ||
                (lead.ownerName || '').toLowerCase().includes(queryVal) ||
                (lead.phone || '').toLowerCase().includes(queryVal) ||
                (lead.email || '').toLowerCase().includes(queryVal) ||
                (lead.city || '').toLowerCase().includes(queryVal) ||
                (lead.owner || '').toLowerCase().includes(queryVal) ||
                effServiceType.includes(queryVal) ||
                (lead.budget_range || '').toLowerCase().includes(queryVal)
            );
        });

        if (filteredLeads.length === 0) {
            tbody.innerHTML = `
                <tr>
                    <td colspan="9" class="sa-empty-state">
                        <span class="material-icons-round">contact_mail</span>
                        <h3>No leads found</h3>
                        <p>${queryVal || saLeadsState.status !== 'all' || saLeadsState.source !== 'all' || saLeadsState.serviceType !== 'all' || saLeadsState.overdueOnly ? 'Try adjusting filters or search query' : 'No demo requests submitted yet'}</p>
                    </td>
                </tr>
            `;
            return;
        }

        tbody.innerHTML = '';
        filteredLeads.forEach((lead) => {
            const tr = document.createElement('tr');
            let dateStr = 'N/A';
            if (lead.createdAt) {
                try {
                    const dateObj = new Date(lead.createdAt);
                    dateStr = dateObj.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
                } catch (e) {
                    dateStr = lead.createdAt;
                }
            }
            const status = (lead.status || 'new').toLowerCase();
            const effSource = lead.source || 'website';
            const fDate = lead.next_followup_date ? String(lead.next_followup_date).slice(0, 10) : '—';
            const isOverdue = fDate !== '—' && fDate < todayIst && status !== 'converted' && status !== 'lost';
            const isTest = !!(window.SaSalesUtils && window.SaSalesUtils.isObviousTestLead(lead));

            var safeLeadId = escapeAttr(lead.id || '');
            var safePhone = String(lead.phone || '').replace(/\D/g, '');
            const waMessage = `Namaste ${lead.ownerName || 'ji'}! Main CTRL Shift Solutions se bol raha hoon. Aapne Pitthu ERP ka demo request kiya tha ${lead.schoolName || ''} ke liye. Kya aap abhi baat kar sakte hain?`;
            const waUrl = `https://wa.me/91${safePhone}?text=${encodeURIComponent(waMessage)}`;

            const isServicesLead = effSource.toLowerCase() === 'services';
            const sourceBadgeHtml = isServicesLead
                ? '<span class="sa-services-badge">Services</span>'
                : '<span class="sa-feature-pill">' + escapeHTML(effSource) + '</span>';
            const serviceColHtml = (lead.service_type || lead.budget_range)
                ? '<div style="font-weight:600;font-size:12px;">' + escapeHTML(lead.service_type || '—') + '</div>' +
                  (lead.budget_range ? '<div style="font-size:11px;opacity:0.7;">' + escapeHTML(lead.budget_range) + '</div>' : '')
                : '<span style="opacity:0.5;">—</span>';

            tr.innerHTML = `
                <td>${escapeHTML(dateStr)}</td>
                <td>
                    <strong>${escapeHTML(lead.schoolName || 'N/A')}</strong>
                    ${isTest ? ' <span class="sa-health-pill sa-health-test" style="font-size:10px;padding:1px 6px;">Test</span>' : ''}
                    ${lead.city && lead.city !== 'Not specified' ? '<div style="font-size:11px;opacity:0.65;">' + escapeHTML(lead.city) + (lead.studentCount ? ' &bull; ' + escapeHTML(String(lead.studentCount)) + ' students' : '') + '</div>' : ''}
                    ${lead.email ? '<div style="font-size:11px;opacity:0.7;">' + escapeHTML(lead.email) + '</div>' : ''}
                </td>
                <td>
                    <div>${escapeHTML(lead.ownerName || 'N/A')}</div>
                    <div style="display:flex;align-items:center;gap:6px;margin-top:2px;">
                        <span class="sa-phone-selectable">${escapeHTML(lead.phone || '')}</span>
                        <button type="button" class="sa-btn sa-btn-secondary sa-btn-xs sa-copy-btn" data-copy-text="${escapeAttr(lead.phone || '')}" style="padding:1px 6px;font-size:10.5px;">Copy</button>
                    </div>
                </td>
                <td>${sourceBadgeHtml} ${lead.ref_code ? ('<div>' + getPartnerBadgeHtml(lead.ref_code, true) + '</div>') : ''}</td>
                <td>${serviceColHtml}</td>
                <td>${isOverdue ? '<span class="sa-overdue-badge">' + escapeHTML(fDate) + ' (Overdue)</span>' : escapeHTML(fDate)}</td>
                <td>${escapeHTML(lead.owner || '—')}</td>
                <td>
                    <select class="sa-lead-status-select" data-lead-id="${safeLeadId}" style="padding: 4px 8px; background: rgba(255,255,255,0.04); border: 1px solid rgba(255,255,255,0.1); border-radius: 6px; color:#fff; font-size:12px; font-family:'Inter', sans-serif;">
                        <option value="new" ${status === 'new' ? 'selected' : ''}>New</option>
                        <option value="contacted" ${status === 'contacted' ? 'selected' : ''}>Contacted</option>
                        <option value="converted" ${status === 'converted' ? 'selected' : ''}>Converted</option>
                        <option value="lost" ${status === 'lost' ? 'selected' : ''}>Lost</option>
                    </select>
                </td>
                <td>
                    <div class="sa-actions">
                        <a href="tel:+91${safePhone}" class="sa-action-btn btn-resume" title="Call Lead"><span class="material-icons-round">phone</span></a>
                        <a href="${escapeAttr(waUrl)}" target="_blank" rel="noopener noreferrer" class="sa-action-btn btn-impersonate" title="WhatsApp Lead" style="background: rgba(37, 211, 102, 0.1); color: #25D366; border-color: rgba(37, 211, 102, 0.2); text-decoration: none;"><span class="fab fa-whatsapp"></span></a>
                        <button class="sa-action-btn btn-edit btn-view-lead" data-lead-id="${safeLeadId}" title="Open CRM Drawer"><span class="material-icons-round">visibility</span> CRM</button>
                    </div>
                </td>
            `;
            tbody.appendChild(tr);
        });

        tbody.querySelectorAll('.sa-copy-btn').forEach((btn) => {
            btn.addEventListener('click', () => {
                var txt = btn.getAttribute('data-copy-text') || '';
                if (txt && navigator.clipboard) navigator.clipboard.writeText(txt).then(() => showToast('Phone copied.', 'success')).catch(() => {});
            });
        });

        tbody.querySelectorAll('.sa-lead-status-select').forEach((select) => {
            select.addEventListener('change', async (e) => {
                const leadId = e.currentTarget.getAttribute('data-lead-id');
                const newStatus = e.currentTarget.value;
                try {
                    const docRef = doc(db, 'demo_requests', leadId);
                    await updateDoc(docRef, { status: newStatus });
                    showToast("Lead status updated successfully", "success");
                } catch (err) {
                    console.error("Error updating lead status:", err);
                    showToast("Failed to update lead status.", "error");
                }
            });
        });

        tbody.querySelectorAll('.btn-view-lead').forEach((btn) => {
            btn.addEventListener('click', (e) => {
                const leadId = e.currentTarget.getAttribute('data-lead-id');
                viewLeadDetails(leadId);
            });
        });
    }

    async function loadLeadNotesTimeline(leadId) {
        var box = document.getElementById('sa-lead-notes-timeline');
        if (!box || !leadId) return;
        try {
            var qSnap = await getDocs(query(collection(db, 'demo_requests', leadId, 'notes'), orderBy('created_at', 'desc')));
            var notes = [];
            qSnap.forEach(function (d) { notes.push(Object.assign({ id: d.id }, d.data() || {})); });
            if (notes.length === 0) {
                box.innerHTML = '<div style="font-size:12px;opacity:0.65;">No notes yet.</div>';
                return;
            }
            box.innerHTML = notes.map(function (n) {
                var ts = n.created_at && typeof n.created_at.toDate === 'function'
                    ? n.created_at.toDate().toLocaleString('en-IN')
                    : (n.created_at || '');
                return '<div class="sa-note-item">' +
                    '<div style="font-weight:500;">' + escapeHTML(n.text || '') + '</div>' +
                    '<div style="font-size:11px;opacity:0.65;margin-top:2px;">' + escapeHTML(n.by || 'super_admin') + (ts ? (' &bull; ' + escapeHTML(String(ts))) : '') + '</div>' +
                '</div>';
            }).join('');
        } catch (err) {
            box.innerHTML = '<div style="font-size:12px;color:#fca5a5;">Could not load notes.</div>';
        }
    }

    async function addLeadNoteAndStatus(leadId, noteText, statusOverride, extraFields) {
        if (!leadId || !noteText) return;
        await addDoc(collection(db, 'demo_requests', leadId, 'notes'), {
            text: noteText,
            created_at: serverTimestamp(),
            by: 'super_admin'
        });
        var mergePatch = Object.assign({}, extraFields || {});
        if (statusOverride) mergePatch.status = statusOverride;
        if (Object.keys(mergePatch).length > 0) {
            await setDoc(doc(db, 'demo_requests', leadId), mergePatch, { merge: true });
        }
    }

    function viewLeadDetails(leadId) {
        const lead = leadsCache.find((l) => l.id === leadId);
        if (!lead) return;

        const body = document.getElementById('sa-lead-modal-body');
        const titleEl = document.getElementById('sa-lead-modal-title');
        if (!body) return;
        if (titleEl) titleEl.textContent = (lead.schoolName || 'Lead') + ' — CRM';

        let dateStr = 'N/A';
        if (lead.createdAt) {
            try {
                dateStr = new Date(lead.createdAt).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
            } catch (e) { dateStr = lead.createdAt; }
        }

        var effSource = lead.source || 'website';
        var isServicesLead = effSource.toLowerCase() === 'services';
        var curStatus = (lead.status || 'new').toLowerCase();
        var curServiceType = lead.service_type || '';
        var curBudgetRange = lead.budget_range || '';
        var curLostCat = (lead.lost_reason && typeof lead.lost_reason === 'object') ? (lead.lost_reason.category || 'price') : (lead.lost_reason_category || '');
        var curLostTxt = (lead.lost_reason && typeof lead.lost_reason === 'object') ? (lead.lost_reason.detail || '') : (typeof lead.lost_reason === 'string' ? lead.lost_reason : '');
        var curSchools = (loadData().schools || []).filter(s => s && s.archived !== true);
        var schoolOptionsHtml = '<option value="">— Select linked school —</option>' + curSchools.map(function (s) {
            var tid = s.school_id || s.doc_id;
            return '<option value="' + escapeAttr(tid) + '"' + (lead.linked_school_id === tid ? ' selected' : '') + '>' + escapeHTML((s.school_name || tid) + ' (' + (s.subdomain || tid) + ')') + '</option>';
        }).join('');

        body.innerHTML = `
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:12px;padding:10px 12px;border-radius:10px;background:rgba(255,255,255,0.03);border:1px solid rgba(255,255,255,0.08);">
                <div>
                    <div style="font-size:13px;font-weight:700;">${escapeHTML(lead.ownerName || 'Contact')} &bull; <span class="sa-phone-selectable">${escapeHTML(lead.phone || '')}</span> ${isServicesLead ? '<span class="sa-services-badge" style="margin-left:4px;">Services</span>' : ''} ${getPartnerBadgeHtml(lead.ref_code, true)}</div>
                    <div style="font-size:11.5px;opacity:0.75;">${isServicesLead ? ('Service: ' + escapeHTML(curServiceType || '—') + ' &bull; Budget: ' + escapeHTML(curBudgetRange || 'Not decided yet') + (lead.email ? (' &bull; Email: ' + escapeHTML(lead.email)) : '')) : (escapeHTML(lead.city || '—') + ' &bull; Board: ' + escapeHTML(lead.board || '—') + ' &bull; Students: ' + escapeHTML(lead.studentCount || '—') + ' &bull; Setup: ' + escapeHTML(lead.currentMethod || '—'))}</div>
                    <div style="font-size:11px;opacity:0.65;">Submitted: ${escapeHTML(dateStr)}${lead.message ? (' &bull; Note: ' + escapeHTML(lead.message)) : ''}</div>
                </div>
                <div style="display:flex;gap:6px;flex-wrap:wrap;">
                    <button type="button" class="sa-btn sa-btn-secondary sa-btn-xs" id="sa-lead-quick-no-ans">Called – no answer</button>
                    <button type="button" class="sa-btn sa-btn-secondary sa-btn-xs" id="sa-lead-quick-demo-sched">Demo scheduled</button>
                    <button type="button" class="sa-btn sa-btn-secondary sa-btn-xs" id="sa-lead-quick-demo-done">Demo done</button>
                </div>
            </div>
            <div class="sa-crm-grid" style="margin-bottom:12px;">
                <div class="sa-crm-field"><label>Status</label><select id="sa-crm-status">
                    <option value="new" ${curStatus === 'new' ? 'selected' : ''}>New</option>
                    <option value="contacted" ${curStatus === 'contacted' ? 'selected' : ''}>Contacted</option>
                    <option value="converted" ${curStatus === 'converted' ? 'selected' : ''}>Converted</option>
                    <option value="lost" ${curStatus === 'lost' ? 'selected' : ''}>Lost</option>
                </select></div>
                <div class="sa-crm-field"><label>Next Follow-up Date</label><input type="date" id="sa-crm-followup" value="${escapeAttr(lead.next_followup_date || '')}"></div>
                <div class="sa-crm-field"><label>Demo Date (demo_at)</label><input type="date" id="sa-crm-demo-at" value="${escapeAttr(lead.demo_at || '')}"></div>
                <div class="sa-crm-field"><label>Owner</label><input type="text" id="sa-crm-owner" value="${escapeAttr(lead.owner || '')}" placeholder="Assignee name"></div>
                <div class="sa-crm-field"><label>Source</label><select id="sa-crm-source">
                    <option value="services" ${effSource === 'services' ? 'selected' : ''}>Services</option>
                    <option value="website" ${effSource === 'website' ? 'selected' : ''}>Website</option>
                    <option value="referral" ${effSource === 'referral' ? 'selected' : ''}>Referral</option>
                    <option value="partner" ${effSource === 'partner' ? 'selected' : ''}>Partner</option>
                    <option value="walk-in" ${effSource === 'walk-in' ? 'selected' : ''}>Walk-in</option>
                    <option value="phone" ${effSource === 'phone' ? 'selected' : ''}>Phone</option>
                    <option value="other" ${effSource === 'other' ? 'selected' : ''}>Other</option>
                </select></div>
                <div class="sa-crm-field"><label>Service Type</label><input type="text" id="sa-crm-service-type" value="${escapeAttr(curServiceType)}" placeholder="e.g. Custom Software"></div>
                <div class="sa-crm-field"><label>Budget Range</label><input type="text" id="sa-crm-budget-range" value="${escapeAttr(curBudgetRange)}" placeholder="e.g. ₹15,000 – ₹35,000"></div>
                <div class="sa-crm-field"><label>Email</label><input type="email" id="sa-crm-email" value="${escapeAttr(lead.email || '')}" placeholder="Optional contact email"></div>
                <div class="sa-crm-field"><label>Linked School (when converted)</label><select id="sa-crm-linked-school">${schoolOptionsHtml}</select></div>
                <div class="sa-crm-field"><label>Lost Reason Category</label><select id="sa-crm-lost-cat">
                    <option value="" ${!curLostCat ? 'selected' : ''}>— None —</option>
                    <option value="price" ${curLostCat === 'price' ? 'selected' : ''}>Price</option>
                    <option value="already-has-software" ${curLostCat === 'already-has-software' ? 'selected' : ''}>Already has software</option>
                    <option value="not-interested" ${curLostCat === 'not-interested' ? 'selected' : ''}>Not interested</option>
                    <option value="no-response" ${curLostCat === 'no-response' ? 'selected' : ''}>No response</option>
                    <option value="other" ${curLostCat === 'other' ? 'selected' : ''}>Other</option>
                </select></div>
                <div class="sa-crm-field"><label>Lost Reason Details</label><input type="text" id="sa-crm-lost-text" value="${escapeAttr(curLostTxt)}" placeholder="Optional details"></div>
                <div class="sa-crm-field"><label>Partner Ref Code</label><input type="text" id="sa-crm-ref-code" value="${escapeAttr(lead.ref_code || '')}" placeholder="Optional partner code" style="text-transform:uppercase;"></div>
            </div>
            <div style="display:flex;justify-content:flex-end;margin-bottom:14px;">
                <button type="button" class="sa-btn sa-btn-primary sa-btn-xs" id="sa-crm-save-btn">Save CRM Fields</button>
            </div>
            <div style="border-top:1px solid rgba(255,255,255,0.08);padding-top:12px;">
                <div style="font-size:12.5px;font-weight:700;margin-bottom:6px;">Notes Timeline</div>
                <div style="display:flex;gap:8px;">
                    <input type="text" id="sa-crm-note-input" placeholder="Add call/demo note..." style="flex:1;padding:7px 10px;border-radius:8px;background:rgba(15,23,42,0.75);border:1px solid rgba(255,255,255,0.14);color:#f8fafc;font-size:12.5px;">
                    <button type="button" class="sa-btn sa-btn-secondary sa-btn-xs" id="sa-crm-add-note-btn">Add Note</button>
                </div>
                <div id="sa-lead-notes-timeline" class="sa-notes-timeline"><div style="font-size:12px;opacity:0.65;">Loading notes...</div></div>
            </div>
        `;

        document.getElementById('sa-crm-save-btn').onclick = async () => {
            var st = document.getElementById('sa-crm-status').value;
            var lostCat = document.getElementById('sa-crm-lost-cat').value;
            var lostTxt = document.getElementById('sa-crm-lost-text').value.trim();
            var refInputEl = document.getElementById('sa-crm-ref-code');
            var cleanRefCode = refInputEl ? refInputEl.value.trim().toUpperCase() : '';
            var stElSvc = document.getElementById('sa-crm-service-type');
            var stElBud = document.getElementById('sa-crm-budget-range');
            var stElEm = document.getElementById('sa-crm-email');
            var patch = {
                status: st,
                next_followup_date: document.getElementById('sa-crm-followup').value || '',
                demo_at: document.getElementById('sa-crm-demo-at').value || '',
                owner: document.getElementById('sa-crm-owner').value.trim(),
                source: document.getElementById('sa-crm-source').value,
                service_type: stElSvc ? stElSvc.value.trim() : '',
                budget_range: stElBud ? stElBud.value.trim() : '',
                email: stElEm ? stElEm.value.trim() : '',
                linked_school_id: document.getElementById('sa-crm-linked-school').value || '',
                ref_code: cleanRefCode || null
            };
            if (lostCat || lostTxt) {
                patch.lost_reason = { category: lostCat || 'other', detail: lostTxt };
            }
            try {
                await setDoc(doc(db, 'demo_requests', leadId), patch, { merge: true });
                showToast('Lead CRM updated.', 'success');
            } catch (err) {
                showToast('Failed to update lead CRM.', 'error');
            }
        };

        document.getElementById('sa-crm-add-note-btn').onclick = async () => {
            var inp = document.getElementById('sa-crm-note-input');
            var txt = inp ? inp.value.trim() : '';
            if (!txt) return;
            await addLeadNoteAndStatus(leadId, txt, null, null);
            inp.value = '';
            showToast('Note added.', 'success');
            loadLeadNotesTimeline(leadId);
        };

        document.getElementById('sa-lead-quick-no-ans').onclick = async () => {
            await addLeadNoteAndStatus(leadId, 'Called – no answer', 'contacted', null);
            document.getElementById('sa-crm-status').value = 'contacted';
            showToast('Logged "Called – no answer"', 'success');
            loadLeadNotesTimeline(leadId);
        };
        document.getElementById('sa-lead-quick-demo-sched').onclick = async () => {
            var demoAtVal = document.getElementById('sa-crm-demo-at').value || '';
            var txt = 'Demo scheduled' + (demoAtVal ? (' for ' + demoAtVal) : '');
            await addLeadNoteAndStatus(leadId, txt, 'contacted', demoAtVal ? { demo_at: demoAtVal } : null);
            document.getElementById('sa-crm-status').value = 'contacted';
            showToast('Logged "Demo scheduled"', 'success');
            loadLeadNotesTimeline(leadId);
        };
        document.getElementById('sa-lead-quick-demo-done').onclick = async () => {
            await addLeadNoteAndStatus(leadId, 'Demo done', 'contacted', null);
            document.getElementById('sa-crm-status').value = 'contacted';
            showToast('Logged "Demo done"', 'success');
            loadLeadNotesTimeline(leadId);
        };

        loadLeadNotesTimeline(leadId);
        const overlay = document.getElementById('sa-lead-modal-overlay');
        if (overlay) overlay.classList.add('active');
    }

    /** Toggle password visibility. */
    function togglePasswordVisibility() {
        var isPassword = passwordInput.type === 'password';
        passwordInput.type = isPassword ? 'text' : 'password';
        var icon = pwToggle.querySelector('i');
        icon.className = isPassword ? 'fas fa-eye-slash' : 'fas fa-eye';
    }


    // ─── Dashboard Rendering ────────────────────────────

    function getSchoolSubscription(school) {
        if (!school) return null;
        var tid = school.school_id || school.doc_id;
        return (tid && window.saSubsCache && window.saSubsCache.byTenantId && window.saSubsCache.byTenantId[tid]) || null;
    }

    function getEffectiveStageObj(school) {
        var p = getSchoolPulse(school) || {};
        var sub = getSchoolSubscription(school);
        if (window.SaSalesUtils && typeof window.SaSalesUtils.computeActivationStage === 'function') {
            return window.SaSalesUtils.computeActivationStage(p, sub);
        }
        return { stage: p.stage || 'trial_created', label: p.stageLabel || 'Trial created', color: p.stageColor || '#94a3b8', rank: p.stageRank || 0 };
    }

    function getSchoolSortValue(school, field) {
        var p = getSchoolPulse(school) || {};
        switch (field) {
            case 'school_name':
                return String(school.school_name || '').toLowerCase();
            case 'stage':
                return getEffectiveStageObj(school).rank;
            case 'health':
                var order = { active: 0, slowing: 1, at_risk: 2, dormant: 3, test: 4 };
                return order[getEffectiveHealth(school)] !== undefined ? order[getEffectiveHealth(school)] : 3;
            case 'lastActivity':
                return p.lastActivityAt ? new Date(p.lastActivityAt).getTime() : 0;
            case 'logins7d':
                return Number(p.logins7d || 0);
            case 'fees30dAmount':
                return Number(p.fees30dAmount || 0);
            case 'studentsCount':
                return Number(p.studentsCount || 0);
            case 'storageKB':
                return typeof p.storageKB === 'number' ? p.storageKB : -1;
            default:
                return 0;
        }
    }

    function renderDuplicatesBanner(allSchools) {
        var banner = document.getElementById('sa-duplicates-banner');
        if (!banner) return;
        var dups = (window.saPulseCache && window.saPulseCache.duplicates) || [];
        if (dups.length === 0) {
            banner.classList.remove('visible');
            banner.innerHTML = '';
            return;
        }
        var rowsHtml = dups.map(function (g) {
            var pillStyle = g.type === 'same_tenant'
                ? 'background:rgba(96,165,250,0.18);color:#93c5fd;padding:1px 7px;border-radius:999px;font-size:11px;font-weight:700;margin-right:6px;'
                : 'background:rgba(245,158,11,0.18);color:#fcd34d;padding:1px 7px;border-radius:999px;font-size:11px;font-weight:700;margin-right:6px;';
            return '<li style="margin-bottom:4px;"><span style="' + pillStyle + '">' + escapeHTML(g.reason) + '</span>' +
                (g.schoolNames || []).map(escapeHTML).join(' &harr; ') +
                (g.tenantId ? ' <span style="opacity:0.65;font-size:11px;">(tenant: ' + escapeHTML(g.tenantId) + ')</span>' : '') +
            '</li>';
        }).join('');
        banner.innerHTML = '<div style="font-weight:700;margin-bottom:6px;">&#9888;&#65039; Duplicate / Related school entries detected (' + dups.length + ') — same-tenant aliases counted once in totals</div>' +
            '<ul style="margin:0;padding-left:18px;font-size:12.5px;list-style:disc;">' + rowsHtml + '</ul>';
        banner.classList.add('visible');
    }

    function getEffectiveSchoolPartnerCode(school, sub) {
        if (!school) return '';
        var p = getSchoolPulse(school) || {};
        var regCode = school.referral_code || (school.referral_attribution && school.referral_attribution.code) || p.referral_code || '';
        var subCode = (sub && sub.referral_code) || '';
        return String(subCode || regCode || '').trim().toUpperCase();
    }

    function getPartnerBadgeHtml(code, allowUnverified) {
        var clean = String(code || '').trim().toUpperCase();
        if (!clean) return '';
        var pObj = window.saPartnersCache && window.saPartnersCache.byCode && window.saPartnersCache.byCode[clean];
        if (pObj) {
            return '<span class="sa-partner-badge" data-partner-code="' + escapeAttr(clean) + '" title="' + escapeAttr(pObj.business_name || pObj.partner_name || clean) + '" style="cursor:pointer;">&#x1F91D; ' + escapeHTML(clean) + '</span>';
        }
        if (!allowUnverified) return '';
        return '<span class="sa-partner-badge unverified" title="Referral / unverified code">&#x1F91D; ' + escapeHTML(clean) + '</span>';
    }

    function computeAllPartnerStats() {
        var data = loadData();
        var nonArch = (data.schools || []).filter(function (s) { return s && s.archived !== true; });
        var seen = {};
        var uniqueNonTest = [];
        nonArch.forEach(function (s) {
            var tid = s.school_id || s.doc_id;
            if (!tid || seen[tid] || s.is_test === true) return;
            seen[tid] = true;
            var p = getSchoolPulse(s) || {};
            uniqueNonTest.push(Object.assign({}, p, s, { stage: getEffectiveStageObj(s).stage }));
        });
        return window.SaSalesUtils
            ? window.SaSalesUtils.computePartnerSummaryStats(
                (window.saPartnersCache && window.saPartnersCache.list) || [],
                leadsCache || [],
                uniqueNonTest,
                (window.saSubsCache && window.saSubsCache.byTenantId) || {},
                (window.saCommissionsCache && window.saCommissionsCache.list) || []
              )
            : { byCode: {}, totalPendingCommission: 0, partnersWithPendingCount: 0 };
    }

    function renderRevenuePanel(allNonArchivedUnique) {
        var gridEl = document.getElementById('sa-revenue-grid');
        var listEl = document.getElementById('sa-renewals-30-list');
        var badgeEl = document.getElementById('sa-renewals-30-badge');
        if (!gridEl) return;

        var testTenantSet = new Set();
        (allNonArchivedUnique || []).forEach(function (s) {
            if (s && s.is_test === true && (s.school_id || s.doc_id)) {
                testTenantSet.add(s.school_id || s.doc_id);
            }
        });

        var metrics = window.SaSalesUtils
            ? window.SaSalesUtils.computeSubscriptionMetrics(
                (window.saSubsCache && window.saSubsCache.list) || [],
                (window.saSubsCache && window.saSubsCache.payments) || [],
                testTenantSet
              )
            : { mrr: 0, arr: 0, activePaidCount: 0, collectedThisMonth: 0, collectedThisMonthCount: 0, overdueCount: 0, overdueAmount: 0, renewalsDue30: [] };

        var pStats = computeAllPartnerStats();

        gridEl.innerHTML = '' +
            '<div class="sa-rev-card"><div style="font-size:11px;opacity:0.65;text-transform:uppercase;">MRR</div><strong style="font-size:20px;color:#34d399;">&#8377;' + metrics.mrr.toLocaleString('en-IN', { maximumFractionDigits: 2 }) + '</strong><div style="font-size:11px;opacity:0.65;">' + metrics.activePaidCount + ' active paid</div></div>' +
            '<div class="sa-rev-card"><div style="font-size:11px;opacity:0.65;text-transform:uppercase;">ARR</div><strong style="font-size:20px;color:#60a5fa;">&#8377;' + metrics.arr.toLocaleString('en-IN', { maximumFractionDigits: 2 }) + '</strong><div style="font-size:11px;opacity:0.65;">Annualized run rate</div></div>' +
            '<div class="sa-rev-card"><div style="font-size:11px;opacity:0.65;text-transform:uppercase;">Collected (This Month)</div><strong style="font-size:20px;color:#34d399;">&#8377;' + metrics.collectedThisMonth.toLocaleString('en-IN') + '</strong><div style="font-size:11px;opacity:0.65;">' + metrics.collectedThisMonthCount + ' payments</div></div>' +
            '<div class="sa-rev-card"><div style="font-size:11px;opacity:0.65;text-transform:uppercase;">Overdue</div><strong style="font-size:20px;color:' + (metrics.overdueCount > 0 ? '#f87171' : '#e2e8f0') + ';">' + metrics.overdueCount + ' &bull; &#8377;' + metrics.overdueAmount.toLocaleString('en-IN') + '</strong><div style="font-size:11px;opacity:0.65;">Past paid_until</div></div>' +
            '<div class="sa-rev-card"><div style="font-size:11px;opacity:0.65;text-transform:uppercase;">Renewals (Next 30d)</div><strong style="font-size:20px;color:#facc15;">' + metrics.renewalsDue30.length + '</strong><div style="font-size:11px;opacity:0.65;">Upcoming</div></div>' +
            '<div class="sa-rev-card" id="sa-rev-comm-pending-card" style="cursor:pointer;" title="Click to open Partners & Payouts"><div style="font-size:11px;opacity:0.65;text-transform:uppercase;">Commission Pending</div><strong style="font-size:20px;color:#d8b4fe;">&#8377;' + pStats.totalPendingCommission.toLocaleString('en-IN') + '</strong><div style="font-size:11px;opacity:0.65;">' + pStats.partnersWithPendingCount + ' partner' + (pStats.partnersWithPendingCount === 1 ? '' : 's') + ' awaiting payout</div></div>';

        if (badgeEl) badgeEl.textContent = metrics.renewalsDue30.length + ' renewal' + (metrics.renewalsDue30.length === 1 ? '' : 's') + ' due in 30d';
        if (listEl) {
            if (metrics.renewalsDue30.length === 0) {
                listEl.innerHTML = '<span style="opacity:0.65;">No subscription renewals due in the next 30 days.</span>';
            } else {
                listEl.innerHTML = '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:4px;">' + metrics.renewalsDue30.map(function (r) {
                    return '<span class="sa-feature-pill"><strong>' + escapeHTML(r.schoolName) + '</strong> &bull; ' + escapeHTML(r.plan) + ' &bull; Due ' + escapeHTML(r.paid_until) + ' (&#8377;' + Number(r.price || 0).toLocaleString('en-IN') + ')</span>';
                }).join('') + '</div>';
            }
        }
    }

    function renderFunnelBar(uniqueNonTestSchools) {
        var barEl = document.getElementById('sa-funnel-bar');
        var noteEl = document.getElementById('sa-funnel-filter-note');
        if (!barEl) return;

        var counts = { trial_created: 0, setup: 0, activated: 0, paid: 0, renewal_due: 0, lapsed: 0 };
        (uniqueNonTestSchools || []).forEach(function (s) {
            if (s.is_test === true) return;
            var st = getEffectiveStageObj(s).stage;
            if (counts[st] !== undefined) counts[st] += 1;
        });

        var stages = (window.SaSalesUtils && window.SaSalesUtils.FUNNEL_STAGES) || [
            { key: 'trial_created', label: 'Trial created', color: '#94a3b8' },
            { key: 'setup', label: 'Set up', color: '#60a5fa' },
            { key: 'activated', label: 'Activated', color: '#34d399' },
            { key: 'paid', label: 'Paid', color: '#22c55e' },
            { key: 'renewal_due', label: 'Renewal due', color: '#facc15' },
            { key: 'lapsed', label: 'Lapsed', color: '#f87171' }
        ];

        barEl.innerHTML = stages.map(function (st) {
            var activeCls = state.stageFilter === st.key ? ' active-filter' : '';
            return '<div class="sa-funnel-step' + activeCls + '" data-stage-filter="' + escapeAttr(st.key) + '">' +
                '<div style="font-size:18px;font-weight:800;color:' + escapeAttr(st.color) + ';">' + (counts[st.key] || 0) + '</div>' +
                '<div style="font-size:11.5px;opacity:0.85;">' + escapeHTML(st.label) + '</div>' +
            '</div>';
        }).join('');

        if (noteEl) {
            noteEl.textContent = state.stageFilter === 'all'
                ? 'Click stage to filter'
                : ('Filtered by ' + state.stageFilter + ' (click again to clear)');
        }
    }

    function renderCallTodayPanel(allNonArchivedUniqueSchools) {
        var listEl = document.getElementById('sa-call-today-list');
        var countEl = document.getElementById('sa-call-today-count');
        if (!listEl) return;

        if (!window.saPulseCache.loaded && window.saPulseCache.loading) {
            if (countEl) countEl.textContent = 'Computing school pulse...';
            listEl.innerHTML = '<div style="font-size:12.5px;color:rgba(148,163,184,0.8);">Fetching live usage &amp; fee activity...</div>';
            return;
        }

        var items = [];
        allNonArchivedUniqueSchools.forEach(function (s) {
            if (s.is_test === true) return;
            var p = getSchoolPulse(s) || {};
            var h = getEffectiveHealth(s);
            var sub = getSchoolSubscription(s);
            var ct = window.SaSalesUtils
                ? window.SaSalesUtils.computeCallTodayEntry(Object.assign({}, p, { health: h }), s, sub)
                : ((h === 'slowing' || h === 'at_risk') ? { priority: 1, bucket: h, reason: p.whatStopped || 'Activity slowed' } : null);
            if (ct) {
                items.push({ school: s, pulse: p, priority: ct.priority, reason: ct.reason, bucket: ct.bucket });
            }
        });

        items.sort(function (a, b) {
            if (a.priority !== b.priority) return a.priority - b.priority;
            return Number(b.pulse.studentsCount || 0) - Number(a.pulse.studentsCount || 0);
        });

        if (countEl) countEl.textContent = items.length + ' school' + (items.length === 1 ? '' : 's') + ' need follow-up';

        if (items.length === 0) {
            listEl.innerHTML = '<div style="font-size:12.5px;color:rgba(148,163,184,0.85);">No overdue, slowing, stopped, or never-activated schools to call today.</div>';
            return;
        }

        listEl.innerHTML = items.map(function (entry) {
            var s = entry.school;
            var p = entry.pulse;
            var h = p.health || getEffectiveHealth(s);
            var resolvedPhone = s.phone || p.phone || '';
            var phoneSource = s.phone_source || p.phone_source || '';
            var phone = resolvedPhone || 'No phone';
            var phoneSourceBadge = (resolvedPhone && phoneSource && phoneSource !== 'school')
                ? ' <span style="font-size:10px;opacity:0.6;">(' + escapeHTML(phoneSource) + ')</span>'
                : '';
            var adminName = s.admin_name || p.admin_name || 'School Admin';
            var lastTxt = formatDaysAgoText(p.daysSinceLastActivity, p.lastActivityAt);
            var waText = 'Hi ' + adminName + ', checking in from Pitthu School ERP regarding ' + (s.school_name || s.school_id) + '. ' + entry.reason + ' — can we assist you?';

            return '<div class="sa-call-card">' +
                '<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;">' +
                    '<div>' +
                        '<a href="#" class="sa-call-inspect" data-school-id="' + escapeAttr(s.doc_id || s.school_id) + '" style="font-weight:700;color:inherit;text-decoration:none;font-size:13.5px;">' + escapeHTML(s.school_name || s.school_id) + '</a>' +
                        '<div style="font-size:11.5px;opacity:0.7;">' + Number(p.studentsCount || 0) + ' students &bull; Last activity: <strong>' + escapeHTML(lastTxt) + '</strong></div>' +
                    '</div>' +
                    getHealthBadgeHtml(h) +
                '</div>' +
                '<div style="font-size:12px;color:' + (entry.bucket === 'overdue' ? '#f87171' : '#fbbf24') + ';">' + escapeHTML(entry.reason) + '</div>' +
                '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:12px;">' +
                    '<span style="opacity:0.75;">' + escapeHTML(adminName) + ':</span>' +
                    '<span class="sa-phone-selectable">' + escapeHTML(phone) + '</span>' + phoneSourceBadge +
                    (resolvedPhone ? '<button type="button" class="sa-btn sa-btn-secondary sa-btn-xs sa-copy-btn" data-copy-text="' + escapeAttr(resolvedPhone) + '">Copy Phone</button>' : '') +
                    '<button type="button" class="sa-btn sa-btn-secondary sa-btn-xs sa-copy-btn" data-copy-text="' + escapeAttr(waText) + '">Copy Msg</button>' +
                '</div>' +
            '</div>';
        }).join('');
    }

    /** Compute metrics and render the full dashboard. */
    function renderDashboard() {
        var data = loadData();
        var allSchools = data.schools || [];
        var nonArchived = allSchools.filter(function (s) {
            return s.archived !== true;
        });

        var showTestCb = document.getElementById('sa-toggle-show-test');
        if (showTestCb) showTestCb.checked = !!state.showTestSchools;

        // Visible scope depends on "Show test schools" toggle
        var scopedForTable = state.showTestSchools
            ? nonArchived
            : nonArchived.filter(function (s) { return s.is_test !== true; });

        // Deduplicate by resolved tenant id so same-tenant duplicate entries count ONCE in cards and Call Today
        var seenTenantIds = {};
        var uniqueTenantSchools = [];
        scopedForTable.forEach(function (s) {
            var tid = s.school_id || s.doc_id;
            if (!tid || seenTenantIds[tid]) return;
            seenTenantIds[tid] = true;
            uniqueTenantSchools.push(s);
        });

        var total = uniqueTenantSchools.length;
        var active = 0;
        var slowing = 0;
        var atRisk = 0;
        var dormant = 0;

        uniqueTenantSchools.forEach(function (s) {
            var h = getEffectiveHealth(s);
            if (h === 'active') active++;
            else if (h === 'slowing') slowing++;
            else if (h === 'at_risk') atRisk++;
            else if (h === 'dormant') dormant++;
        });

        var seenCallTenants = {};
        var uniqueCallSchools = [];
        nonArchived.forEach(function (s) {
            var tid = s.school_id || s.doc_id;
            if (!tid || seenCallTenants[tid]) return;
            seenCallTenants[tid] = true;
            uniqueCallSchools.push(s);
        });

        renderMetricsCards(total, active, slowing, atRisk, dormant);
        renderRevenuePanel(uniqueCallSchools);
        renderFunnelBar(uniqueCallSchools);
        renderDuplicatesBanner(nonArchived);
        renderFollowupsPanel();
        renderCallTodayPanel(uniqueCallSchools);

        // Filter schools table
        var filteredSchools = scopedForTable.slice();
        if (state.healthFilter && state.healthFilter !== 'all') {
            filteredSchools = filteredSchools.filter(function (s) {
                return getEffectiveHealth(s) === state.healthFilter;
            });
        }
        if (state.stageFilter && state.stageFilter !== 'all') {
            filteredSchools = filteredSchools.filter(function (s) {
                return getEffectiveStageObj(s).stage === state.stageFilter;
            });
        }
        if (state.searchQuery) {
            var q = state.searchQuery.toLowerCase();
            filteredSchools = filteredSchools.filter(function (s) {
                return (s.school_name && s.school_name.toLowerCase().indexOf(q) !== -1) ||
                       (s.subdomain && s.subdomain.toLowerCase().indexOf(q) !== -1) ||
                       (s.phone && s.phone.toLowerCase().indexOf(q) !== -1) ||
                       (s.email && s.email.toLowerCase().indexOf(q) !== -1);
            });
        }

        // Apply sorting
        var dirMult = state.sortDir === 'asc' ? 1 : -1;
        filteredSchools.sort(function (a, b) {
            var va = getSchoolSortValue(a, state.sortBy);
            var vb = getSchoolSortValue(b, state.sortBy);
            if (typeof va === 'string' || typeof vb === 'string') {
                return String(va).localeCompare(String(vb)) * dirMult;
            }
            return (va - vb) * dirMult;
        });

        // Update sort arrows
        document.querySelectorAll('.sa-sortable-th').forEach(function (th) {
            var key = th.getAttribute('data-sort');
            var arrowEl = th.querySelector('.sa-sort-arrow');
            if (!arrowEl) return;
            if (key === state.sortBy) {
                arrowEl.textContent = state.sortDir === 'asc' ? '▲' : '▼';
            } else {
                arrowEl.textContent = '';
            }
        });

        renderSchoolsTable(filteredSchools);
    }

    /** Render the School Pulse health metric cards. */
    function renderMetricsCards(total, active, slowing, atRisk, dormant) {
        metricsGrid.innerHTML = '' +
            '<div class="sa-metric-card mc-total' + (state.healthFilter === 'all' ? ' active-filter' : '') + '" style="cursor: pointer;" data-health-filter="all">' +
                '<div class="sa-metric-icon"><span class="material-icons-round">domain</span></div>' +
                '<div class="sa-metric-value">' + total + '</div>' +
                '<div class="sa-metric-label">Total Schools</div>' +
            '</div>' +
            '<div class="sa-metric-card mc-active' + (state.healthFilter === 'active' ? ' active-filter' : '') + '" style="cursor: pointer;" data-health-filter="active">' +
                '<div class="sa-metric-icon"><span class="material-icons-round" style="color:#34d399;">check_circle</span></div>' +
                '<div class="sa-metric-value">' + active + '</div>' +
                '<div class="sa-metric-label">&#x1F7E2; Active (&le;3d)</div>' +
            '</div>' +
            '<div class="sa-metric-card' + (state.healthFilter === 'slowing' ? ' active-filter' : '') + '" style="cursor: pointer;" data-health-filter="slowing">' +
                '<div class="sa-metric-icon"><span class="material-icons-round" style="color:#facc15;">trending_down</span></div>' +
                '<div class="sa-metric-value">' + slowing + '</div>' +
                '<div class="sa-metric-label">&#x1F7E1; Slowing (4-10d)</div>' +
            '</div>' +
            '<div class="sa-metric-card' + (state.healthFilter === 'at_risk' ? ' active-filter' : '') + '" style="cursor: pointer;" data-health-filter="at_risk">' +
                '<div class="sa-metric-icon"><span class="material-icons-round" style="color:#fb923c;">warning_amber</span></div>' +
                '<div class="sa-metric-value">' + atRisk + '</div>' +
                '<div class="sa-metric-label">&#x1F7E0; At-risk (11-30d)</div>' +
            '</div>' +
            '<div class="sa-metric-card mc-paused' + (state.healthFilter === 'dormant' ? ' active-filter' : '') + '" style="cursor: pointer;" data-health-filter="dormant">' +
                '<div class="sa-metric-icon"><span class="material-icons-round" style="color:#f87171;">hotel</span></div>' +
                '<div class="sa-metric-value">' + dormant + '</div>' +
                '<div class="sa-metric-label">&#x1F534; Dormant (&gt;30d)</div>' +
            '</div>' +
            '<div class="sa-metric-card mc-monitor" style="cursor: pointer;" id="sa-trigger-activity-monitor">' +
                '<div class="sa-metric-icon"><span class="material-icons-round">monitoring</span></div>' +
                '<div class="sa-metric-value" style="font-size:1rem;line-height:1.4">' + (window.saPulseCache.loaded ? 'Live Pulse' : 'Loading...') + '</div>' +
                '<div class="sa-metric-label">Activity Feed</div>' +
            '</div>';
    }

    /** Build the schools directory table with School Pulse metrics. */
    function renderSchoolsTable(schools) {
        if (!schools || schools.length === 0) {
            schoolsTbody.innerHTML =
                '<tr><td colspan="9">' +
                    '<div class="sa-empty-state">' +
                        '<span class="material-icons-round">school</span>' +
                        '<h3>No Schools Match Current Filter</h3>' +
                        '<p>Try clearing filters or onboard a new school.</p>' +
                    '</div>' +
                '</td></tr>';
            return;
        }

        var html = '';

        schools.forEach(function (school, idx) {
            var p = getSchoolPulse(school) || {};
            var h = getEffectiveHealth(school);
            var sub = getSchoolSubscription(school);
            var stageObj = getEffectiveStageObj(school);
            var planInfo = window.SaSalesUtils
                ? window.SaSalesUtils.formatPlanDisplay(school, sub)
                : { text: school.plan ? ('Legacy: ' + school.plan) : '—', isLegacy: !!school.plan };
            var planClass = !planInfo.isLegacy ? 'sa-badge-active' : 'sa-badge-basic';
            var lastActText = window.saPulseCache.loaded
                ? formatDaysAgoText(p.daysSinceLastActivity, p.lastActivityAt)
                : 'Loading...';
            var logins7dText = window.saPulseCache.loaded ? String(p.logins7d || 0) : '—';
            var logins30dSub = window.saPulseCache.loaded ? ('30d: ' + (p.logins30d || 0)) : '';
            var fees30dText = window.saPulseCache.loaded ? formatRupeesCompact(p.fees30dAmount) : '—';
            var fees30dSub = window.saPulseCache.loaded ? ((p.fees30dCount || 0) + ' txns') : '';
            var studentsText = window.saPulseCache.loaded ? String(p.studentsCount || 0) : '—';
            var admissionsSub = (window.saPulseCache.loaded && p.admissions30d !== null && p.admissions30d !== undefined)
                ? ('+' + p.admissions30d + ' (30d)')
                : '';

            var rowKey = school.doc_id || school.school_id;
            var effPartnerCode = getEffectiveSchoolPartnerCode(school, sub);
            var partnerPill = effPartnerCode ? (' ' + getPartnerBadgeHtml(effPartnerCode, false)) : '';
            var dupBadge = p.isDuplicateAlias
                ? ' <span style="font-size:10px;padding:1px 6px;border-radius:999px;background:rgba(96,165,250,0.16);color:#93c5fd;border:1px solid rgba(96,165,250,0.3);font-weight:600;">Same data &mdash; duplicate entry</span>'
                : '';

            html += '<tr class="sa-school-row" data-school-id="' + escapeAttr(rowKey) + '" data-idx="' + idx + '" style="cursor:pointer;">' +
                '<td>' +
                    '<div class="sa-school-info">' +
                        '<span class="sa-school-name">' + escapeHTML(school.school_name) + (school.status === 'Paused' ? ' <span class="sa-badge sa-badge-paused" style="font-size:10px;padding:1px 6px;">Paused</span>' : '') + partnerPill + dupBadge + '</span>' +
                        '<a href="' + (window.location.hostname === 'localhost' ? 'http://' + school.subdomain + '.localhost:3000' : 'https://' + school.subdomain + '.ctrlshifts.in') + '" target="_blank" class="sa-subdomain-link" data-school-id="' + escapeAttr(school.school_id) + '">' + escapeHTML(school.subdomain) + '.ctrlshifts.in</a>' +
                    '</div>' +
                '</td>' +
                '<td><span class="sa-stage-pill" style="color:' + escapeAttr(stageObj.color) + ';background:rgba(255,255,255,0.04);">' + escapeHTML(stageObj.label) + '</span></td>' +
                '<td>' + getHealthBadgeHtml(h) + '</td>' +
                '<td>' +
                    '<div style="font-weight:600;font-size:12.5px;">' + escapeHTML(lastActText) + '</div>' +
                    (p.lastLoginRole ? '<div style="font-size:11px;opacity:0.6;">Role: ' + escapeHTML(p.lastLoginRole) + '</div>' : '') +
                '</td>' +
                '<td>' +
                    '<strong>' + escapeHTML(logins7dText) + '</strong>' +
                    (logins30dSub ? '<div style="font-size:11px;opacity:0.65;">' + escapeHTML(logins30dSub) + '</div>' : '') +
                '</td>' +
                '<td>' +
                    '<strong>' + fees30dText + '</strong>' +
                    (fees30dSub ? '<div style="font-size:11px;opacity:0.65;">' + escapeHTML(fees30dSub) + '</div>' : '') +
                '</td>' +
                '<td>' +
                    '<strong>' + escapeHTML(studentsText) + '</strong>' +
                    (admissionsSub ? '<div style="font-size:11px;color:#34d399;">' + escapeHTML(admissionsSub) + '</div>' : '') +
                '</td>' +
                '<td>' +
                    '<span class="sa-badge ' + planClass + '">' + escapeHTML(planInfo.text) + '</span>' +
                    '<div style="font-size:0.75rem;color:var(--text-muted);margin-top:4px">' + formatStorageCell(school, p) + '</div>' +
                '</td>' +
                '<td>' +
                    '<div class="sa-actions">' +
                        '<button class="sa-action-btn btn-edit" data-action="edit" data-school-id="' + escapeAttr(school.school_id) + '" title="Edit School">' +
                            '<span class="material-icons-round">edit</span> Edit' +
                        '</button>' +
                        '<button class="sa-action-btn btn-edit" data-action="toggle-test" data-school-id="' + escapeAttr(school.doc_id || school.school_id) + '" title="Toggle Test/Internal School" style="background:rgba(148,163,184,0.14);color:#e2e8f0;border-color:rgba(148,163,184,0.28);">' +
                            (school.is_test ? 'Unmark Test' : 'Test') +
                        '</button>' +
                        (school.status === 'Active'
                            ? '<button class="sa-action-btn btn-pause" data-action="toggle-status" data-school-id="' + escapeAttr(school.school_id) + '" title="Pause School"><span class="material-icons-round">pause</span> Pause</button>'
                            : '<button class="sa-action-btn btn-resume" data-action="toggle-status" data-school-id="' + escapeAttr(school.school_id) + '" title="Resume School"><span class="material-icons-round">play_arrow</span> Resume</button>'
                        ) +
                        '<button class="sa-action-btn btn-impersonate" data-action="impersonate" data-school-id="' + escapeAttr(school.school_id) + '" data-role="admin" title="Login as Admin">' +
                            '<span class="material-icons-round">admin_panel_settings</span> Admin' +
                        '</button>' +
                        '<button class="sa-action-btn btn-impersonate" data-action="impersonate" data-school-id="' + escapeAttr(school.school_id) + '" data-role="teacher" title="Login as Teacher">' +
                            '<span class="material-icons-round">person</span> Teacher' +
                        '</button>' +
                        '<button class="sa-action-btn btn-archive" data-action="archive" data-school-id="' + escapeAttr(school.school_id) + '" title="Archive School">' +
                            '<span class="material-icons-round">archive</span> Archive' +
                        '</button>' +
                    '</div>' +
                '</td>' +
            '</tr>';
        });

        schoolsTbody.innerHTML = html;
    }

    // ─── Partners & Commission Ledger Controller ───────────────
    function renderPartnersTab(searchQueryOverride) {
        var tbody = document.getElementById('sa-partners-tbody');
        if (!tbody) return;

        var partners = (window.saPartnersCache && window.saPartnersCache.list) || [];
        var stats = computeAllPartnerStats();
        var activePartnersCount = partners.filter(function (p) { return p && p.active !== false; }).length;
        var totalRefSchools = 0;
        var totalPaidComm = 0;
        Object.keys(stats.byCode).forEach(function (c) {
            totalRefSchools += stats.byCode[c].schoolsCount || 0;
            totalPaidComm += stats.byCode[c].paidAmount || 0;
        });

        var elTot = document.getElementById('sa-partners-total');
        var elSch = document.getElementById('sa-partners-referred-schools');
        var elPend = document.getElementById('sa-partners-pending-total');
        var elPaid = document.getElementById('sa-partners-paid-total');
        if (elTot) elTot.textContent = String(activePartnersCount);
        if (elSch) elSch.textContent = String(totalRefSchools);
        if (elPend) elPend.innerHTML = '&#8377;' + Number(stats.totalPendingCommission || 0).toLocaleString('en-IN');
        if (elPaid) elPaid.innerHTML = '&#8377;' + Number(totalPaidComm || 0).toLocaleString('en-IN');

        var searchInput = document.getElementById('sa-partners-search');
        var q = String(searchQueryOverride !== undefined ? searchQueryOverride : (searchInput ? searchInput.value : '')).trim().toLowerCase();

        var filtered = partners.filter(function (p) {
            if (!p) return false;
            if (!q) return true;
            return String(p.code || '').toLowerCase().indexOf(q) !== -1 ||
                String(p.business_name || '').toLowerCase().indexOf(q) !== -1 ||
                String(p.partner_name || '').toLowerCase().indexOf(q) !== -1 ||
                String(p.town || '').toLowerCase().indexOf(q) !== -1;
        });

        if (filtered.length === 0) {
            tbody.innerHTML = '<tr><td colspan="10"><div class="sa-empty-state" style="padding:36px 20px;text-align:center;"><span class="material-icons-round" style="font-size:44px;opacity:0.4;">handshake</span><h3>No Partners Found</h3><p style="opacity:0.65;">Click "+ Add Partner" to onboard a local bookstore or referral partner.</p></div></td></tr>';
            return;
        }

        filtered.sort(function (a, b) {
            var sa = stats.byCode[String(a.code).toUpperCase()] || {};
            var sb = stats.byCode[String(b.code).toUpperCase()] || {};
            return (sb.pendingAmount || 0) - (sa.pendingAmount || 0) || (sb.schoolsCount || 0) - (sa.schoolsCount || 0);
        });

        tbody.innerHTML = filtered.map(function (p) {
            var code = String(p.code || '').toUpperCase();
            var st = stats.byCode[code] || {};
            var isAct = p.active !== false;
            var lastAct = st.lastActivityAt ? String(st.lastActivityAt).slice(0, 10) : '—';
            var recBadge = (st.recoveryCount > 0)
                ? '<div><span class="sa-recovery-badge">Needs recovery: &#8377;' + Number(st.recoveryAmount || 0).toLocaleString('en-IN') + '</span></div>'
                : '';
            return '<tr class="sa-partner-row" data-partner-code="' + escapeAttr(code) + '" style="cursor:pointer;">' +
                '<td>' +
                    '<div style="font-weight:700;">' + escapeHTML(p.business_name || p.partner_name || code) + '</div>' +
                    '<div style="font-size:11.5px;opacity:0.75;">' + escapeHTML(p.partner_name || '') + ' &bull; <code>' + escapeHTML(code) + '</code> ' +
                    (isAct ? '<span class="sa-badge sa-badge-active" style="font-size:10px;padding:1px 6px;">Active</span>' : '<span class="sa-badge sa-badge-paused" style="font-size:10px;padding:1px 6px;">Inactive</span>') +
                    '</div>' +
                '</td>' +
                '<td>' + escapeHTML(p.town || '—') + '</td>' +
                '<td><strong>' + Number(st.leadsCount || 0) + '</strong></td>' +
                '<td><strong>' + Number(st.schoolsCount || 0) + '</strong></td>' +
                '<td>' + Number(st.activatedCount || 0) + '</td>' +
                '<td>' + Number(st.paidCount || 0) + '</td>' +
                '<td><strong style="color:#fbbf24;">&#8377;' + Number(st.pendingAmount || 0).toLocaleString('en-IN') + '</strong>' + recBadge + '</td>' +
                '<td><strong style="color:#34d399;">&#8377;' + Number(st.paidAmount || 0).toLocaleString('en-IN') + '</strong></td>' +
                '<td>' + escapeHTML(lastAct) + '</td>' +
                '<td>' +
                    '<div class="sa-actions">' +
                        '<button type="button" class="sa-action-btn btn-edit sa-btn-open-partner" data-partner-code="' + escapeAttr(code) + '"><span class="material-icons-round">qr_code_2</span> Open</button>' +
                        '<button type="button" class="sa-action-btn sa-btn-toggle-partner" data-partner-code="' + escapeAttr(code) + '" data-next-active="' + (isAct ? 'false' : 'true') + '" style="background:rgba(148,163,184,0.14);color:#e2e8f0;border-color:rgba(148,163,184,0.28);">' + (isAct ? 'Disable' : 'Enable') + '</button>' +
                    '</div>' +
                '</td>' +
            '</tr>';
        }).join('');

        tbody.querySelectorAll('.sa-partner-row').forEach(function (tr) {
            tr.addEventListener('click', function (e) {
                if (e.target.closest('button')) return;
                openPartnerDrawer(tr.getAttribute('data-partner-code'));
            });
        });
        tbody.querySelectorAll('.sa-btn-open-partner').forEach(function (btn) {
            btn.addEventListener('click', function () {
                openPartnerDrawer(btn.getAttribute('data-partner-code'));
            });
        });
        tbody.querySelectorAll('.sa-btn-toggle-partner').forEach(function (btn) {
            btn.addEventListener('click', function () {
                togglePartnerActive(btn.getAttribute('data-partner-code'), btn.getAttribute('data-next-active') === 'true');
            });
        });
    }

    function openPartnerModal(existingPartner) {
        var overlay = document.getElementById('sa-partner-modal-overlay');
        var titleEl = document.getElementById('sa-partner-modal-title');
        var modeEl = document.getElementById('sa-partner-edit-mode');
        var busEl = document.getElementById('sa-pf-business');
        var nameEl = document.getElementById('sa-pf-name');
        var codeEl = document.getElementById('sa-pf-code');
        var townEl = document.getElementById('sa-pf-town');
        var phoneEl = document.getElementById('sa-pf-phone');
        var rateEl = document.getElementById('sa-pf-rate');
        var monthsEl = document.getElementById('sa-pf-months');
        var notesEl = document.getElementById('sa-pf-notes');
        if (!overlay) return;

        var isEdit = !!(existingPartner && existingPartner.code);
        if (modeEl) modeEl.value = isEdit ? 'edit' : 'create';
        if (titleEl) titleEl.textContent = isEdit ? ('Edit Partner — ' + existingPartner.code) : 'Add Channel Partner';

        if (busEl) busEl.value = isEdit ? (existingPartner.business_name || '') : '';
        if (nameEl) nameEl.value = isEdit ? (existingPartner.partner_name || '') : '';
        if (codeEl) {
            codeEl.value = isEdit ? existingPartner.code : '';
            codeEl.disabled = isEdit;
            codeEl.dataset.manualEdit = isEdit ? 'true' : '';
        }
        if (townEl) townEl.value = isEdit ? (existingPartner.town || '') : '';
        if (phoneEl) phoneEl.value = isEdit ? (existingPartner.phone || '') : '';
        if (rateEl) rateEl.value = isEdit && existingPartner.commission_rate !== undefined ? String(existingPartner.commission_rate) : '40';
        if (monthsEl) monthsEl.value = (isEdit && existingPartner.commission_months) ? String(existingPartner.commission_months) : '';
        if (notesEl) notesEl.value = isEdit ? (existingPartner.notes || '') : '';

        overlay.classList.add('active');
    }

    async function savePartnerFromModal() {
        var modeEl = document.getElementById('sa-partner-edit-mode');
        var isEdit = modeEl && modeEl.value === 'edit';
        var businessName = (document.getElementById('sa-pf-business').value || '').trim();
        var partnerName = (document.getElementById('sa-pf-name').value || '').trim();
        var code = (document.getElementById('sa-pf-code').value || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
        var town = (document.getElementById('sa-pf-town').value || '').trim();
        var phone = (document.getElementById('sa-pf-phone').value || '').trim();
        var rateVal = Number(document.getElementById('sa-pf-rate').value || 40);
        var monthsRaw = (document.getElementById('sa-pf-months').value || '').trim();
        var notes = (document.getElementById('sa-pf-notes').value || '').trim();

        if (!businessName && !partnerName) {
            showToast('Enter business name or contact person name.', 'error');
            return;
        }
        if (!code || code.length < 3 || code.length > 12) {
            showToast('Partner code must be 3–12 characters (A-Z, 0-9).', 'error');
            return;
        }

        var token = await getSuperAdminIdToken();
        try {
            var res = await fetch('/api/referral-manager', {
                method: 'POST',
                headers: Object.assign({ 'Content-Type': 'application/json' }, token ? { 'Authorization': 'Bearer ' + token } : {}),
                body: JSON.stringify({
                    action: isEdit ? 'update_partner' : 'create',
                    type: 'partner',
                    code: code,
                    business_name: businessName,
                    partner_name: partnerName,
                    town: town,
                    phone: phone,
                    commission_rate: isNaN(rateVal) ? 40 : rateVal,
                    commission_months: monthsRaw ? parseInt(monthsRaw, 10) : null,
                    notes: notes
                })
            });
            var data = await res.json().catch(function () { return {}; });
            if (!res.ok || !data.success) {
                throw new Error(data.error || 'Failed to save partner');
            }
            showToast('Partner ' + code + (isEdit ? ' updated!' : ' created!'), 'success');
            var overlay = document.getElementById('sa-partner-modal-overlay');
            if (overlay) overlay.classList.remove('active');
            renderPartnersTab();
            if (currentPartnerDrawerCode === code) renderPartnerDrawerBody(code);
        } catch (err) {
            showToast(err.message || 'Partner save failed.', 'error');
        }
    }

    async function togglePartnerActive(code, nextActive) {
        if (!code) return;
        var token = await getSuperAdminIdToken();
        try {
            var res = await fetch('/api/referral-manager', {
                method: 'POST',
                headers: Object.assign({ 'Content-Type': 'application/json' }, token ? { 'Authorization': 'Bearer ' + token } : {}),
                body: JSON.stringify({ action: 'toggle', code: code, active: !!nextActive })
            });
            var data = await res.json().catch(function () { return {}; });
            if (!res.ok || !data.success) throw new Error(data.error || 'Toggle failed');
            showToast('Partner ' + code + ' ' + (nextActive ? 'enabled' : 'disabled') + '.', 'success');
        } catch (err) {
            showToast(err.message || 'Failed to update partner status.', 'error');
        }
    }

    function buildPartnerQrCanvas(canvas, regUrl, businessName, partnerName, code, moduleScale) {
        if (!canvas || typeof window.qrcode !== 'function') return;
        var qr = window.qrcode(0, 'M');
        qr.addData(regUrl);
        qr.make();
        var count = qr.getModuleCount();
        var cell = moduleScale || 6;
        var margin = 16;
        var labelHeight = 56;
        var qrSize = count * cell;
        canvas.width = qrSize + margin * 2;
        canvas.height = qrSize + margin * 2 + labelHeight;

        var ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        ctx.fillStyle = '#0f172a';
        for (var r = 0; r < count; r++) {
            for (var c = 0; c < count; c++) {
                if (qr.isDark(r, c)) {
                    ctx.fillRect(margin + c * cell, margin + r * cell, cell, cell);
                }
            }
        }

        ctx.fillStyle = '#0f172a';
        ctx.font = 'bold 16px Inter, sans-serif';
        ctx.textAlign = 'center';
        var titleTxt = String(businessName || partnerName || code).slice(0, 32);
        ctx.fillText(titleTxt, canvas.width / 2, qrSize + margin + 24);
        ctx.fillStyle = '#2563eb';
        ctx.font = 'bold 14px monospace';
        ctx.fillText('CODE: ' + code, canvas.width / 2, qrSize + margin + 45);
    }

    function closePartnerDrawer() {
        var overlay = document.getElementById('sa-partner-drawer-overlay');
        if (overlay) overlay.classList.remove('active');
        currentPartnerDrawerCode = null;
    }

    function openPartnerDrawer(code) {
        var cleanCode = String(code || '').trim().toUpperCase();
        var overlay = document.getElementById('sa-partner-drawer-overlay');
        if (!overlay || !cleanCode) return;
        currentPartnerDrawerCode = cleanCode;
        renderPartnerDrawerBody(cleanCode);
        overlay.classList.add('active');
    }

    function renderPartnerDrawerBody(code) {
        var bodyEl = document.getElementById('sa-pdrawer-body');
        var titleEl = document.getElementById('sa-pdrawer-title');
        var subEl = document.getElementById('sa-pdrawer-subtitle');
        var pillEl = document.getElementById('sa-pdrawer-status-pill');
        var p = window.saPartnersCache && window.saPartnersCache.byCode && window.saPartnersCache.byCode[code];
        if (!bodyEl || !p) return;

        var isAct = p.active !== false;
        if (titleEl) titleEl.textContent = p.business_name || p.partner_name || code;
        if (pillEl) {
            pillEl.className = 'sa-badge ' + (isAct ? 'sa-badge-active' : 'sa-badge-paused');
            pillEl.textContent = isAct ? 'Active' : 'Inactive';
        }
        if (subEl) {
            var rateTxt = (p.commission_rate !== undefined && p.commission_rate !== null ? p.commission_rate : 40) + '%';
            var winTxt = p.commission_months ? (p.commission_months + ' months') : 'Lifetime (as long as school pays)';
            subEl.textContent = code + (p.partner_name ? (' • ' + p.partner_name) : '') + (p.town ? (' • ' + p.town) : '') + (p.phone ? (' • ' + p.phone) : '') + ' • ' + rateTxt + ' (' + winTxt + ')';
        }

        var regUrl = 'https://www.ctrlshifts.in/register.html?ref=' + encodeURIComponent(code);
        var demoUrl = 'https://www.ctrlshifts.in/?ref=' + encodeURIComponent(code) + '#demo';
        var stats = computeAllPartnerStats().byCode[code] || {};

        var refLeads = (leadsCache || []).filter(function (l) {
            return l && l.ref_code && String(l.ref_code).trim().toUpperCase() === code;
        });
        var data = loadData();
        var seenT = {};
        var refSchools = [];
        (data.schools || []).forEach(function (s) {
            if (!s || s.archived === true || s.is_test === true) return;
            var tid = s.school_id || s.doc_id;
            if (!tid || seenT[tid]) return;
            var sub = getSchoolSubscription(s);
            if (getEffectiveSchoolPartnerCode(s, sub) === code) {
                seenT[tid] = true;
                refSchools.push({ school: s, sub: sub, stageObj: getEffectiveStageObj(s) });
            }
        });
        var ledgerRows = ((window.saCommissionsCache && window.saCommissionsCache.list) || []).filter(function (c) {
            return c && String(c.partner_code || '').toUpperCase() === code;
        });

        var leadsHtml = refLeads.length === 0
            ? '<div style="font-size:12px;opacity:0.65;padding:8px 0;">No demo leads referred yet.</div>'
            : refLeads.map(function (l) {
                return '<div style="display:flex;justify-content:space-between;gap:8px;padding:6px 8px;border-bottom:1px solid rgba(255,255,255,0.06);font-size:12px;">' +
                    '<div><strong>' + escapeHTML(l.schoolName || 'Lead') + '</strong> &bull; ' + escapeHTML(l.ownerName || '') + ' (' + escapeHTML(l.phone || '') + ')</div>' +
                    '<span class="sa-feature-pill">' + escapeHTML(l.status || 'new') + '</span>' +
                '</div>';
            }).join('');

        var schoolsHtml = refSchools.length === 0
            ? '<div style="font-size:12px;opacity:0.65;padding:8px 0;">No referred schools yet.</div>'
            : refSchools.map(function (entry) {
                return '<div style="display:flex;justify-content:space-between;gap:8px;padding:6px 8px;border-bottom:1px solid rgba(255,255,255,0.06);font-size:12px;">' +
                    '<div><strong>' + escapeHTML(entry.school.school_name || entry.school.school_id) + '</strong> <span style="opacity:0.65;">(' + escapeHTML(entry.school.subdomain || '') + '.ctrlshifts.in)</span></div>' +
                    '<span class="sa-stage-pill" style="color:' + escapeAttr(entry.stageObj.color) + ';background:rgba(255,255,255,0.04);">' + escapeHTML(entry.stageObj.label) + '</span>' +
                '</div>';
            }).join('');

        var ledgerHtml = ledgerRows.length === 0
            ? '<tr><td colspan="6" style="text-align:center;padding:16px;opacity:0.65;">No subscription commission entries yet.</td></tr>'
            : ledgerRows.map(function (cm) {
                var cid = escapeAttr(cm.id);
                var statusHtml = '';
                if (cm.status === 'paid' && cm.needs_recovery) {
                    statusHtml = '<span class="sa-badge sa-badge-active" style="font-size:10px;">Paid</span> <span class="sa-recovery-badge">Needs recovery (payment voided)</span>';
                } else if (cm.status === 'paid') {
                    statusHtml = '<span class="sa-badge sa-badge-active" style="font-size:10px;">Paid</span><div style="font-size:10.5px;opacity:0.75;">' + escapeHTML(cm.paid_at || '') + (cm.paid_reference ? (' &bull; ' + escapeHTML(cm.paid_reference)) : '') + '</div>';
                } else if (cm.status === 'void') {
                    statusHtml = '<span class="sa-voided-badge">Void' + (cm.void_reason ? (': ' + escapeHTML(cm.void_reason)) : '') + '</span>';
                } else {
                    statusHtml = '<span class="sa-badge sa-badge-basic" style="color:#fbbf24;border-color:rgba(245,158,11,0.4);">Pending</span>';
                }
                return '<tr>' +
                    '<td>' + escapeHTML(cm.payment_date || '—') + '</td>' +
                    '<td><strong>' + escapeHTML(cm.school_name || cm.tenantId) + '</strong></td>' +
                    '<td>&#8377;' + Number(cm.payment_amount || 0).toLocaleString('en-IN') + '<div style="font-size:10.5px;opacity:0.65;">' + Number(cm.rate || 40) + '%</div></td>' +
                    '<td><strong style="color:#34d399;">&#8377;' + Number(cm.commission_amount || 0).toLocaleString('en-IN') + '</strong></td>' +
                    '<td>' + statusHtml + '</td>' +
                    '<td>' + (cm.status === 'pending'
                        ? '<button type="button" class="sa-btn sa-btn-primary sa-btn-xs sa-btn-mark-comm-paid" data-comm-id="' + cid + '">Mark paid</button>' +
                          '<div class="sa-mark-paid-form" id="sa-comm-pay-form-' + cid + '" style="display:none;margin-top:6px;gap:4px;flex-direction:column;">' +
                              '<input type="date" id="sa-comm-paid-date-' + cid + '" value="' + escapeAttr(window.SaSalesUtils ? window.SaSalesUtils.getIstDateString() : new Date().toISOString().slice(0, 10)) + '" style="padding:4px 6px;border-radius:6px;background:rgba(15,23,42,0.8);border:1px solid rgba(255,255,255,0.16);color:#fff;font-size:11px;">' +
                              '<input type="text" id="sa-comm-paid-ref-' + cid + '" placeholder="Paid via UPI on 12 Dec" style="padding:4px 6px;border-radius:6px;background:rgba(15,23,42,0.8);border:1px solid rgba(255,255,255,0.16);color:#fff;font-size:11px;">' +
                              '<div style="display:flex;gap:4px;">' +
                                  '<button type="button" class="sa-btn sa-btn-primary sa-btn-xs sa-btn-confirm-comm-paid" data-comm-id="' + cid + '">Save</button>' +
                                  '<button type="button" class="sa-btn sa-btn-secondary sa-btn-xs sa-btn-cancel-comm-paid" data-comm-id="' + cid + '">Cancel</button>' +
                              '</div>' +
                          '</div>'
                        : '—') +
                    '</td>' +
                '</tr>';
            }).join('');

        bodyEl.innerHTML = '' +
            '<div style="display:grid;grid-template-columns:190px 1fr;gap:16px;align-items:start;padding:14px;border-radius:12px;border:1px solid rgba(168,85,247,0.3);background:rgba(168,85,247,0.06);">' +
                '<div style="display:flex;flex-direction:column;align-items:center;gap:8px;">' +
                    '<canvas id="sa-partner-qr-canvas" style="border-radius:8px;max-width:180px;height:auto;border:1px solid rgba(255,255,255,0.12);"></canvas>' +
                    '<button type="button" class="sa-btn sa-btn-primary sa-btn-xs" id="sa-partner-download-qr" style="width:100%;">Download QR (PNG)</button>' +
                '</div>' +
                '<div style="display:flex;flex-direction:column;gap:10px;">' +
                    '<div>' +
                        '<div style="font-size:11px;opacity:0.7;margin-bottom:3px;">Register Link</div>' +
                        '<div style="display:flex;gap:6px;align-items:center;">' +
                            '<input type="text" readonly value="' + escapeAttr(regUrl) + '" style="flex:1;padding:6px 8px;border-radius:6px;background:rgba(15,23,42,0.8);border:1px solid rgba(255,255,255,0.12);color:#e2e8f0;font-size:11.5px;">' +
                            '<button type="button" class="sa-btn sa-btn-secondary sa-btn-xs sa-copy-partner-url" data-copy-text="' + escapeAttr(regUrl) + '">Copy</button>' +
                        '</div>' +
                    '</div>' +
                    '<div>' +
                        '<div style="font-size:11px;opacity:0.7;margin-bottom:3px;">Demo Form Link</div>' +
                        '<div style="display:flex;gap:6px;align-items:center;">' +
                            '<input type="text" readonly value="' + escapeAttr(demoUrl) + '" style="flex:1;padding:6px 8px;border-radius:6px;background:rgba(15,23,42,0.8);border:1px solid rgba(255,255,255,0.12);color:#e2e8f0;font-size:11.5px;">' +
                            '<button type="button" class="sa-btn sa-btn-secondary sa-btn-xs sa-copy-partner-url" data-copy-text="' + escapeAttr(demoUrl) + '">Copy</button>' +
                        '</div>' +
                    '</div>' +
                    '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:4px;">' +
                        '<button type="button" class="sa-btn sa-btn-secondary sa-btn-xs" id="sa-partner-copy-statement" style="background:rgba(16,185,129,0.16);color:#34d399;border-color:rgba(16,185,129,0.35);">Copy WhatsApp Statement</button>' +
                        '<span style="font-size:12px;align-self:center;">Pending: <strong style="color:#fbbf24;">&#8377;' + Number(stats.pendingAmount || 0).toLocaleString('en-IN') + '</strong> &bull; Paid: <strong style="color:#34d399;">&#8377;' + Number(stats.paidAmount || 0).toLocaleString('en-IN') + '</strong></span>' +
                    '</div>' +
                '</div>' +
            '</div>' +
            '<div><div style="font-size:12.5px;font-weight:700;margin-bottom:6px;">Referred Leads (' + refLeads.length + ')</div><div style="border:1px solid rgba(255,255,255,0.08);border-radius:10px;padding:4px 8px;">' + leadsHtml + '</div></div>' +
            '<div><div style="font-size:12.5px;font-weight:700;margin-bottom:6px;">Referred Schools (' + refSchools.length + ')</div><div style="border:1px solid rgba(255,255,255,0.08);border-radius:10px;padding:4px 8px;">' + schoolsHtml + '</div></div>' +
            '<div><div style="font-size:12.5px;font-weight:700;margin-bottom:6px;">Commission Ledger (' + ledgerRows.length + ')</div>' +
                '<div class="sa-table-card" style="overflow-x:auto;"><table class="sa-table" style="font-size:12px;"><thead><tr><th>Date</th><th>School</th><th>Base</th><th>Commission</th><th>Status</th><th>Payout</th></tr></thead><tbody>' + ledgerHtml + '</tbody></table></div>' +
            '</div>';

        var qrCanvas = document.getElementById('sa-partner-qr-canvas');
        buildPartnerQrCanvas(qrCanvas, regUrl, p.business_name, p.partner_name, code, 4);

        var dlBtn = document.getElementById('sa-partner-download-qr');
        if (dlBtn) {
            dlBtn.onclick = function () {
                var hiCanvas = document.createElement('canvas');
                buildPartnerQrCanvas(hiCanvas, regUrl, p.business_name, p.partner_name, code, 10);
                var a = document.createElement('a');
                a.href = hiCanvas.toDataURL('image/png');
                a.download = 'pitthu-qr-' + code + '.png';
                a.click();
            };
        }

        bodyEl.querySelectorAll('.sa-copy-partner-url').forEach(function (btn) {
            btn.addEventListener('click', function () {
                var txt = btn.getAttribute('data-copy-text') || '';
                if (txt && navigator.clipboard) navigator.clipboard.writeText(txt).then(function () { showToast('Link copied.', 'success'); }).catch(function () {});
            });
        });

        var stmtBtn = document.getElementById('sa-partner-copy-statement');
        if (stmtBtn) {
            stmtBtn.onclick = function () {
                var txt = window.SaSalesUtils
                    ? window.SaSalesUtils.buildPartnerWhatsAppStatement(p, stats, ledgerRows)
                    : (code + ' Statement');
                if (navigator.clipboard) {
                    navigator.clipboard.writeText(txt).then(function () { showToast('WhatsApp statement copied.', 'success'); }).catch(function () {});
                }
            };
        }

        bodyEl.querySelectorAll('.sa-btn-mark-comm-paid').forEach(function (btn) {
            btn.addEventListener('click', function () {
                var cid = btn.getAttribute('data-comm-id');
                var form = document.getElementById('sa-comm-pay-form-' + cid);
                if (form) form.style.display = 'flex';
            });
        });
        bodyEl.querySelectorAll('.sa-btn-cancel-comm-paid').forEach(function (btn) {
            btn.addEventListener('click', function () {
                var cid = btn.getAttribute('data-comm-id');
                var form = document.getElementById('sa-comm-pay-form-' + cid);
                if (form) form.style.display = 'none';
            });
        });
        bodyEl.querySelectorAll('.sa-btn-confirm-comm-paid').forEach(function (btn) {
            btn.addEventListener('click', async function () {
                var cid = btn.getAttribute('data-comm-id');
                var dtEl = document.getElementById('sa-comm-paid-date-' + cid);
                var rfEl = document.getElementById('sa-comm-paid-ref-' + cid);
                var pRef = rfEl ? rfEl.value.trim() : '';
                var pDt = dtEl ? dtEl.value : '';
                if (!pRef) {
                    showToast('Enter payout reference (e.g. Paid via UPI on 12 Dec).', 'error');
                    if (rfEl) rfEl.focus();
                    return;
                }
                await setDoc(doc(db, 'sa_commissions', cid), {
                    status: 'paid',
                    paid_at: pDt || new Date().toISOString().slice(0, 10),
                    paid_reference: pRef
                }, { merge: true });
                showToast('Commission marked paid.', 'success');
            });
        });
    }

    /** Render the Archived Schools table in tab-archived. */
    function renderArchivedSchools() {
        var tbody = document.getElementById('sa-archived-tbody');
        if (!tbody) return;

        var data = loadData();
        var allSchools = data.schools || [];
        var archivedSchools = allSchools.filter(function (s) {
            return s.archived === true;
        });

        var queryInput = document.getElementById('sa-archived-search');
        if (queryInput && queryInput.value.trim()) {
            var q = queryInput.value.trim().toLowerCase();
            archivedSchools = archivedSchools.filter(function (s) {
                return (s.school_name && s.school_name.toLowerCase().indexOf(q) !== -1) ||
                       (s.subdomain && s.subdomain.toLowerCase().indexOf(q) !== -1) ||
                       (s.archiveReason && s.archiveReason.toLowerCase().indexOf(q) !== -1);
            });
        }

        if (archivedSchools.length === 0) {
            tbody.innerHTML =
                '<tr><td colspan="6">' +
                    '<div class="sa-empty-state" style="padding: 40px 20px; text-align: center;">' +
                        '<span class="material-icons-round" style="font-size: 48px; opacity: 0.4;">archive</span>' +
                        '<h3 style="margin: 12px 0 6px 0;">No Archived Schools</h3>' +
                        '<p style="opacity: 0.6; margin: 0;">Schools that are archived will appear here for restoration.</p>' +
                    '</div>' +
                '</td></tr>';
            return;
        }

        var html = '';
        archivedSchools.forEach(function (school) {
            var dateStr = school.archivedAt ? new Date(school.archivedAt).toLocaleString() : '—';
            var archivedBy = school.archivedBy || 'Super Admin';
            var reason = school.archiveReason || 'No reason provided';

            html += '<tr>' +
                '<td>' +
                    '<div style="font-weight: 600; color: var(--text-primary, #fff);">' + escapeHTML(school.school_name) + '</div>' +
                '</td>' +
                '<td><code>' + escapeHTML(school.subdomain) + '</code></td>' +
                '<td>' + escapeHTML(dateStr) + '</td>' +
                '<td>' + escapeHTML(archivedBy) + '</td>' +
                '<td>' + escapeHTML(reason) + '</td>' +
                '<td>' +
                    '<button class="sa-btn sa-btn-primary sa-btn-sm btn-restore-school" data-school-id="' + escapeAttr(school.school_id) + '" style="background: var(--accent-primary, #3b82f6); display: inline-flex; align-items: center; gap: 4px; padding: 6px 12px; font-size: 12px;">' +
                        '<span class="material-icons-round" style="font-size: 14px;">unarchive</span> Restore' +
                    '</button>' +
                '</td>' +
            '</tr>';
        });

        tbody.innerHTML = html;
    }

    /** Open the Archive Confirmation Modal. */
    function showArchiveModal(schoolId) {
        var data = loadData();
        var school = findSchoolById(data.schools, schoolId);
        if (!school) {
            showToast('School not found', 'error');
            return;
        }

        document.getElementById('sa-archive-school-id').value = school.school_id;
        document.getElementById('sa-archive-school-name').textContent = school.school_name;
        document.getElementById('sa-archive-reason').value = '';

        var overlay = document.getElementById('sa-archive-modal-overlay');
        if (overlay) {
            overlay.classList.add('active');
        }
    }

    /** Confirm archiving of a school. */
    async function confirmArchiveSchool() {
        var schoolId = document.getElementById('sa-archive-school-id').value;
        var reason = document.getElementById('sa-archive-reason').value.trim();

        await ensureDataLoaded();
        var data = loadData();
        var school = findSchoolById(data.schools, schoolId);
        if (!school) {
            showToast('School not found', 'error');
            return;
        }

        var currentUserEmail = (saCache.currentUser && saCache.currentUser.email) || 'Super Admin';
        school.archived = true;
        school.archivedAt = new Date().toISOString();
        school.archivedBy = currentUserEmail;
        school.archiveReason = reason;

        // Log the event in detailed school audit logs (matching existing recovery/ticket pattern)
        if (!data.audit_logs) data.audit_logs = [];
        data.audit_logs.unshift({
            school_id: schoolId,
            timestamp: new Date().toISOString().replace('T', ' ').substring(0, 16),
            actor: currentUserEmail,
            action: 'Archived school' + (reason ? ': ' + reason : ''),
            type: 'delete' // red badge
        });

        saveData(data);
        try {
            await updateDoc(doc(db, 'schools', schoolId), { status: school.status });
            await setDoc(doc(db, 'sa_data', 'audit_logs'), { logs: data.audit_logs });
        } catch (e) {
            console.error('Failed to save archive state to Firestore:', e);
            showToast('Failed to save archive state to cloud database.', 'error');
            return;
        }

        showToast('School "' + school.school_name + '" archived successfully.', 'success');

        var overlay = document.getElementById('sa-archive-modal-overlay');
        if (overlay) overlay.classList.remove('active');

        renderDashboard();
        renderArchivedSchools();
    }

    /** Restore an archived school back to active directory. */
    async function restoreSchool(schoolId) {
        await ensureDataLoaded();
        var data = loadData();
        var school = findSchoolById(data.schools, schoolId);
        if (!school) {
            showToast('School not found', 'error');
            return;
        }

        var currentUserEmail = (saCache.currentUser && saCache.currentUser.email) || 'Super Admin';
        school.archived = false;
        school.restoredAt = new Date().toISOString();

        // Log the event in detailed school audit logs (matching existing recovery/ticket pattern)
        if (!data.audit_logs) data.audit_logs = [];
        data.audit_logs.unshift({
            school_id: schoolId,
            timestamp: new Date().toISOString().replace('T', ' ').substring(0, 16),
            actor: currentUserEmail,
            action: 'Restored school to active directory',
            type: 'add' // green badge
        });

        saveData(data);
        try {
            await updateDoc(doc(db, 'schools', schoolId), { status: school.status });
            await setDoc(doc(db, 'sa_data', 'audit_logs'), { logs: data.audit_logs });
        } catch (e) {
            console.error('Failed to save restore state to Firestore:', e);
            showToast('Failed to save restore state to cloud database.', 'error');
            return;
        }

        showToast('School "' + school.school_name + '" restored to active directory.', 'success');

        renderDashboard();
        renderArchivedSchools();
    }

    // ─── Billing & Agreement Generator ──────────────────────────

    /** Render Subscriptions Table + Agreements in Billing tab */
    function getUniqueBillingSchools() {
        var all = (loadData().schools || []).filter(function (s) { return s && s.archived !== true; });
        var seen = {};
        var unique = [];
        all.forEach(function (s) {
            var tid = s.school_id || s.doc_id;
            if (!tid || seen[tid]) return;
            seen[tid] = true;
            unique.push(s);
        });
        return unique;
    }

    function renderSubscriptionsTable() {
        var tbody = document.getElementById('sa-subscriptions-tbody');
        if (!tbody) return;
        var schools = getUniqueBillingSchools();
        if (schools.length === 0) {
            tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;padding:24px;opacity:0.65;">No active schools.</td></tr>';
            return;
        }
        tbody.innerHTML = schools.map(function (s) {
            var tid = s.school_id || s.doc_id;
            var sub = getSchoolSubscription(s);
            var planInfo = window.SaSalesUtils
                ? window.SaSalesUtils.formatPlanDisplay(s, sub)
                : { text: s.plan ? ('Legacy: ' + s.plan) : '—', cycle: '', price: null };
            var cycleTxt = (sub && sub.billing_cycle) ? sub.billing_cycle : '—';
            var priceTxt = (sub && sub.price !== undefined && sub.price !== null) ? ('&#8377;' + Number(sub.price).toLocaleString('en-IN')) : '—';
            var paidUntilTxt = (sub && sub.paid_until) ? escapeHTML(sub.paid_until) : '—';
            var st = (sub && sub.status) ? sub.status : 'trial';
            var stBadge = st === 'active' ? 'sa-badge-active' : (st === 'overdue' || st === 'cancelled' ? 'sa-badge-paused' : 'sa-badge-basic');
            return '<tr>' +
                '<td><strong>' + escapeHTML(s.school_name || tid) + '</strong><div style="font-size:11px;opacity:0.65;">' + escapeHTML(s.subdomain || tid) + '</div></td>' +
                '<td>' + escapeHTML(planInfo.text) + '</td>' +
                '<td style="text-transform:capitalize;">' + escapeHTML(cycleTxt) + '</td>' +
                '<td>' + priceTxt + '</td>' +
                '<td>' + paidUntilTxt + '</td>' +
                '<td><span class="sa-badge ' + stBadge + '" style="text-transform:capitalize;">' + escapeHTML(st) + '</span></td>' +
                '<td><button type="button" class="sa-action-btn btn-edit sa-btn-manage-sub" data-school-id="' + escapeAttr(s.doc_id || tid) + '"><span class="material-icons-round">edit</span> Manage</button></td>' +
            '</tr>';
        }).join('');
    }

    function exportSubscriptionsCsv() {
        var schools = getUniqueBillingSchools();
        var rows = [['school_id', 'school_name', 'subdomain', 'plan', 'billing_cycle', 'price_excl_gst', 'gst_included', 'paid_until', 'status']];
        schools.forEach(function (s) {
            var tid = s.school_id || s.doc_id;
            var sub = getSchoolSubscription(s);
            var planInfo = window.SaSalesUtils ? window.SaSalesUtils.formatPlanDisplay(s, sub) : { text: s.plan || '' };
            rows.push([
                tid,
                s.school_name || '',
                s.subdomain || '',
                planInfo.text,
                (sub && sub.billing_cycle) || '',
                (sub && sub.price !== undefined && sub.price !== null) ? String(sub.price) : '',
                (sub && sub.gst_included) ? 'true' : 'false',
                (sub && sub.paid_until) || '',
                (sub && sub.status) || ''
            ]);
        });
        var csv = rows.map(function (r) {
            return r.map(function (cell) {
                return '"' + String(cell).replace(/"/g, '""') + '"';
            }).join(',');
        }).join('\r\n');
        var blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url;
        a.download = 'pitthu-subscriptions-' + (window.SaSalesUtils ? window.SaSalesUtils.getIstDateString() : 'export') + '.csv';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        showToast('Subscriptions CSV exported.', 'success');
    }

    /** Render Billing & Agreements Tab Table */
    function renderBillingTab() {
        renderSubscriptionsTable();
        var tbody = document.getElementById('sa-agreements-tbody');
        if (!tbody) return;

        var data = loadData();
        var agreements = data.agreements || [];

        var queryInput = document.getElementById('sa-billing-search');
        if (queryInput && queryInput.value.trim()) {
            var q = queryInput.value.trim().toLowerCase();
            agreements = agreements.filter(function(a) {
                return (a.refNo && a.refNo.toLowerCase().indexOf(q) !== -1) ||
                       (a.schoolName && a.schoolName.toLowerCase().indexOf(q) !== -1) ||
                       (a.plan && a.plan.toLowerCase().indexOf(q) !== -1);
            });
        }

        if (agreements.length === 0) {
            tbody.innerHTML =
                '<tr><td colspan="7">' +
                    '<div class="sa-empty-state" style="padding: 40px 20px; text-align: center;">' +
                        '<span class="material-icons-round" style="font-size: 48px; opacity: 0.4;">receipt_long</span>' +
                        '<h3 style="margin: 12px 0 6px 0;">No Agreements Created Yet</h3>' +
                        '<p style="opacity: 0.6; margin: 0;">Click "Generate New Agreement" to create client contracts and billing invoices.</p>' +
                    '</div>' +
                '</td></tr>';
            return;
        }

        var html = '';
        agreements.forEach(function(ag) {
            var statusBadge = ag.status === 'Active' ? 'sa-badge-active' :
                              ag.status === 'Sent'   ? 'sa-badge-pro' : 'sa-badge-basic';

            html += '<tr>' +
                '<td><strong style="color: var(--primary-light, #60a5fa);">' + escapeHTML(ag.refNo) + '</strong></td>' +
                '<td>' + escapeHTML(ag.schoolName) + '</td>' +
                '<td><span class="sa-badge ' + statusBadge + '">' + escapeHTML(ag.plan || 'Standard') + ' (' + escapeHTML(ag.cycle || 'Annual') + ')</span></td>' +
                '<td>' + escapeHTML(ag.startDate || '—') + ' to ' + escapeHTML(ag.endDate || '—') + '</td>' +
                '<td><strong style="color:#34d399;">₹' + Number(ag.netTotal || 0).toLocaleString('en-IN') + '</strong></td>' +
                '<td><span class="sa-badge ' + statusBadge + '">' + escapeHTML(ag.status || 'Draft') + '</span></td>' +
                '<td>' +
                    '<div style="display:flex; gap:6px;">' +
                        '<button class="sa-action-btn btn-edit-ag" data-id="' + escapeAttr(ag.id) + '" title="Edit Agreement">' +
                            '<span class="material-icons-round">edit</span> Edit' +
                        '</button>' +
                        '<button class="sa-action-btn btn-print-ag" data-id="' + escapeAttr(ag.id) + '" title="Print PDF">' +
                            '<span class="material-icons-round">print</span> Print' +
                        '</button>' +
                        '<button class="sa-action-btn btn-delete-ag" data-id="' + escapeAttr(ag.id) + '" title="Delete Agreement" style="color:#ef4444; border-color:rgba(239,68,68,0.3);">' +
                            '<span class="material-icons-round">delete</span>' +
                        '</button>' +
                    '</div>' +
                '</td>' +
            '</tr>';
        });

        tbody.innerHTML = html;
    }

    /** Compute and update live pricing calculations in Agreement Generator Modal. */
    function updateAgreementLivePricing() {
        var baseFee = parseFloat(document.getElementById('sf-ag-base-fee').value) || 0;
        var perStudentFee = parseFloat(document.getElementById('sf-ag-per-student-fee').value) || 0;
        var studentCount = parseInt(document.getElementById('sf-ag-student-count').value, 10) || 0;
        var discountPct = parseFloat(document.getElementById('sf-ag-discount-pct').value) || 0;
        var taxPct = parseFloat(document.getElementById('sf-ag-tax-pct').value) || 0;

        var studentTotal = perStudentFee * studentCount;
        var subtotal = baseFee + studentTotal;
        var discountAmt = subtotal * (discountPct / 100);
        var taxableAmt = subtotal - discountAmt;
        var taxAmt = taxableAmt * (taxPct / 100);
        var netTotal = Math.round(taxableAmt + taxAmt);

        var breakdownText = 'Base ₹' + baseFee.toLocaleString('en-IN') +
            ' + (' + studentCount + ' × ₹' + perStudentFee + ' = ₹' + studentTotal.toLocaleString('en-IN') + ')' +
            (discountPct > 0 ? (' - ' + discountPct + '% Disc') : '') +
            ' + ' + taxPct + '% GST';

        var breakdownEl = document.getElementById('sa-ag-calc-breakdown');
        var netTotalEl = document.getElementById('sa-ag-net-total');

        if (breakdownEl) breakdownEl.textContent = breakdownText;
        if (netTotalEl) netTotalEl.textContent = '₹' + netTotal.toLocaleString('en-IN');

        return {
            subtotal: subtotal,
            discountAmt: discountAmt,
            taxableAmt: taxableAmt,
            taxAmt: taxAmt,
            netTotal: netTotal
        };
    }

    /** Open the Agreement Generator Modal. */
    function showAgreementModal(agreementId) {
        var data = loadData();
        var schools = (data.schools || []).filter(function(s) { return s.archived !== true; });

        var schoolSelect = document.getElementById('sf-ag-school-id');
        if (schoolSelect) {
            schoolSelect.innerHTML = schools.map(function(s) {
                return '<option value="' + escapeAttr(s.school_id) + '">' + escapeHTML(s.school_name) + ' (' + escapeHTML(s.subdomain) + ')</option>';
            }).join('');
        }

        var today = new Date();
        var nextYear = new Date();
        nextYear.setFullYear(today.getFullYear() + 1);

        var todayStr = today.toISOString().split('T')[0];
        var nextYearStr = nextYear.toISOString().split('T')[0];

        if (agreementId) {
            var agreements = data.agreements || [];
            var ag = agreements.find(function(item) { return item.id === agreementId; });
            if (ag) {
                document.getElementById('sf-ag-id').value = ag.id;
                document.getElementById('sf-ag-ref-no').value = ag.refNo;
                document.getElementById('sf-ag-school-id').value = ag.schoolId;
                document.getElementById('sf-ag-plan').value = ag.plan || 'Pro';
                document.getElementById('sf-ag-cycle').value = ag.cycle || 'Annual';
                document.getElementById('sf-ag-start-date').value = ag.startDate || todayStr;
                document.getElementById('sf-ag-end-date').value = ag.endDate || nextYearStr;
                document.getElementById('sf-ag-base-fee').value = ag.baseFee !== undefined ? ag.baseFee : 25000;
                document.getElementById('sf-ag-per-student-fee').value = ag.perStudentFee !== undefined ? ag.perStudentFee : 50;
                document.getElementById('sf-ag-student-count').value = ag.studentCount !== undefined ? ag.studentCount : 500;
                document.getElementById('sf-ag-discount-pct').value = ag.discountPct !== undefined ? ag.discountPct : 10;
                document.getElementById('sf-ag-tax-pct').value = ag.taxPct !== undefined ? ag.taxPct : 18;
                document.getElementById('sf-ag-status').value = ag.status || 'Active';
                document.getElementById('sf-ag-notes').value = ag.notes || '';
                document.getElementById('sa-ag-modal-title').textContent = 'Edit SaaS Agreement — ' + ag.refNo;
            }
        } else {
            var newRef = 'AGR-' + today.getFullYear() + '-' + Math.floor(1000 + Math.random() * 9000);
            document.getElementById('sf-ag-id').value = '';
            document.getElementById('sf-ag-ref-no').value = newRef;
            document.getElementById('sf-ag-plan').value = 'Pro';
            document.getElementById('sf-ag-cycle').value = 'Annual';
            document.getElementById('sf-ag-start-date').value = todayStr;
            document.getElementById('sf-ag-end-date').value = nextYearStr;
            document.getElementById('sf-ag-base-fee').value = 25000;
            document.getElementById('sf-ag-per-student-fee').value = 50;
            document.getElementById('sf-ag-student-count').value = 500;
            document.getElementById('sf-ag-discount-pct').value = 10;
            document.getElementById('sf-ag-tax-pct').value = 18;
            document.getElementById('sf-ag-status').value = 'Active';
            document.getElementById('sf-ag-notes').value = 'Payment due within 15 days of invoice date. Support includes priority SLA resolution.';
            document.getElementById('sa-ag-modal-title').textContent = 'Generate SaaS Agreement / Contract';
        }

        updateAgreementLivePricing();

        var overlay = document.getElementById('sa-agreement-modal-overlay');
        if (overlay) overlay.classList.add('active');
    }

    /** Save an Agreement entry. */
    async function saveAgreement() {
        var schoolId = document.getElementById('sf-ag-school-id').value;
        if (!schoolId) {
            showToast('Please select a target school tenant.', 'error');
            return;
        }

        await ensureDataLoaded();
        var data = loadData();
        var school = findSchoolById(data.schools, schoolId);
        var schoolName = school ? school.school_name : 'Unknown School';

        var calc = updateAgreementLivePricing();
        var agId = document.getElementById('sf-ag-id').value || ('ag_' + Date.now());
        var refNo = document.getElementById('sf-ag-ref-no').value || ('AGR-' + Date.now());

        var newAgreement = {
            id: agId,
            refNo: refNo,
            schoolId: schoolId,
            schoolName: schoolName,
            plan: document.getElementById('sf-ag-plan').value,
            cycle: document.getElementById('sf-ag-cycle').value,
            startDate: document.getElementById('sf-ag-start-date').value,
            endDate: document.getElementById('sf-ag-end-date').value,
            baseFee: parseFloat(document.getElementById('sf-ag-base-fee').value) || 0,
            perStudentFee: parseFloat(document.getElementById('sf-ag-per-student-fee').value) || 0,
            studentCount: parseInt(document.getElementById('sf-ag-student-count').value, 10) || 0,
            discountPct: parseFloat(document.getElementById('sf-ag-discount-pct').value) || 0,
            taxPct: parseFloat(document.getElementById('sf-ag-tax-pct').value) || 0,
            subtotal: calc.subtotal,
            discountAmt: calc.discountAmt,
            taxableAmt: calc.taxableAmt,
            taxAmt: calc.taxAmt,
            netTotal: calc.netTotal,
            status: document.getElementById('sf-ag-status').value,
            notes: document.getElementById('sf-ag-notes').value.trim(),
            createdAt: new Date().toISOString()
        };

        if (!data.agreements) data.agreements = [];
        var idx = data.agreements.findIndex(function(a) { return a.id === agId; });
        if (idx !== -1) {
            data.agreements[idx] = newAgreement;
        } else {
            data.agreements.unshift(newAgreement);
        }

        await saveData(data);
        showToast('Agreement ' + refNo + ' saved successfully.', 'success');

        var overlay = document.getElementById('sa-agreement-modal-overlay');
        if (overlay) overlay.classList.remove('active');

        renderBillingTab();
    }

    /** Print / Export Agreement PDF via Printable Blob Window */
    function exportAgreementPDF(agreementId) {
        var data = loadData();
        var ag = null;

        if (agreementId) {
            ag = (data.agreements || []).find(function(a) { return a.id === agreementId; });
        }

        if (!ag) {
            // Build temporary object from open modal inputs
            var schoolId = document.getElementById('sf-ag-school-id').value;
            var school = findSchoolById(data.schools, schoolId);
            var calc = updateAgreementLivePricing();
            ag = {
                refNo: document.getElementById('sf-ag-ref-no').value,
                schoolName: school ? school.school_name : 'School Tenant',
                plan: document.getElementById('sf-ag-plan').value,
                cycle: document.getElementById('sf-ag-cycle').value,
                startDate: document.getElementById('sf-ag-start-date').value,
                endDate: document.getElementById('sf-ag-end-date').value,
                baseFee: parseFloat(document.getElementById('sf-ag-base-fee').value) || 0,
                perStudentFee: parseFloat(document.getElementById('sf-ag-per-student-fee').value) || 0,
                studentCount: parseInt(document.getElementById('sf-ag-student-count').value, 10) || 0,
                discountPct: parseFloat(document.getElementById('sf-ag-discount-pct').value) || 0,
                taxPct: parseFloat(document.getElementById('sf-ag-tax-pct').value) || 0,
                subtotal: calc.subtotal,
                discountAmt: calc.discountAmt,
                taxableAmt: calc.taxableAmt,
                taxAmt: calc.taxAmt,
                netTotal: calc.netTotal,
                status: document.getElementById('sf-ag-status').value,
                notes: document.getElementById('sf-ag-notes').value.trim()
            };
        }

        var contractHTML =
            '<div style="max-width: 800px; margin: 0 auto; padding: 24px; font-family: Inter, Arial, sans-serif; color: #1e293b;">' +
                '<div style="display:flex; justify-content:space-between; align-items:center; border-bottom:2px solid #2563eb; padding-bottom:16px; margin-bottom:24px;">' +
                    '<div>' +
                        '<h1 style="margin:0; font-size:24px; color:#1e3a8a;">CTRL SHIFT SOLUTIONS</h1>' +
                        '<p style="margin:4px 0 0 0; font-size:13px; color:#64748b;">Software as a Service (SaaS) Agreement</p>' +
                    '</div>' +
                    '<div style="text-align:right;">' +
                        '<h3 style="margin:0; font-size:16px; color:#2563eb;">' + escapeHTML(ag.refNo) + '</h3>' +
                        '<p style="margin:4px 0 0 0; font-size:12px; color:#64748b;">Date: ' + new Date().toLocaleDateString() + '</p>' +
                    '</div>' +
                '</div>' +

                '<div style="display:grid; grid-template-columns: 1fr 1fr; gap:24px; margin-bottom:24px;">' +
                    '<div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:16px;">' +
                        '<h4 style="margin:0 0 8px 0; color:#1e3a8a; font-size:13px; text-transform:uppercase;">PROVIDER (LICENSOR)</h4>' +
                        '<strong style="font-size:14px;">CTRL Shift Solutions Private Limited</strong><br>' +
                        '<span style="font-size:12px; color:#475569;">Email: connect@ctrlshifts.in</span><br>' +
                        '<span style="font-size:12px; color:#475569;">Web: ctrlshifts.in</span>' +
                    '</div>' +
                    '<div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:16px;">' +
                        '<h4 style="margin:0 0 8px 0; color:#1e3a8a; font-size:13px; text-transform:uppercase;">CLIENT (TENANT)</h4>' +
                        '<strong style="font-size:14px;">' + escapeHTML(ag.schoolName) + '</strong><br>' +
                        '<span style="font-size:12px; color:#475569;">Plan: ' + escapeHTML(ag.plan) + ' (' + escapeHTML(ag.cycle) + ')</span><br>' +
                        '<span style="font-size:12px; color:#475569;">Contract Term: ' + escapeHTML(ag.startDate || '—') + ' to ' + escapeHTML(ag.endDate || '—') + '</span>' +
                    '</div>' +
                '</div>' +

                '<h3 style="color:#1e3a8a; font-size:16px; border-bottom:1px solid #cbd5e1; padding-bottom:6px;">1. Commercial &amp; Pricing Schedule</h3>' +
                '<table style="width:100%; border-collapse:collapse; margin-bottom:24px; font-size:13px;">' +
                    '<thead>' +
                        '<tr style="background:#1e3a8a; color:#fff;">' +
                            '<th style="padding:10px; text-align:left;">Description</th>' +
                            '<th style="padding:10px; text-align:center;">Qty / Units</th>' +
                            '<th style="padding:10px; text-align:right;">Rate (₹)</th>' +
                            '<th style="padding:10px; text-align:right;">Amount (₹)</th>' +
                        '</tr>' +
                    '</thead>' +
                    '<tbody>' +
                        '<tr style="border-bottom:1px solid #e2e8f0;">' +
                            '<td style="padding:10px;">Base Platform Subscription License (' + escapeHTML(ag.plan) + ')</td>' +
                            '<td style="padding:10px; text-align:center;">1 Year</td>' +
                            '<td style="padding:10px; text-align:right;">₹' + Number(ag.baseFee || 0).toLocaleString('en-IN') + '</td>' +
                            '<td style="padding:10px; text-align:right;">₹' + Number(ag.baseFee || 0).toLocaleString('en-IN') + '</td>' +
                        '</tr>' +
                        '<tr style="border-bottom:1px solid #e2e8f0;">' +
                            '<td style="padding:10px;">Student Active User Licenses</td>' +
                            '<td style="padding:10px; text-align:center;">' + (ag.studentCount || 0) + ' Students</td>' +
                            '<td style="padding:10px; text-align:right;">₹' + (ag.perStudentFee || 0) + '/student</td>' +
                            '<td style="padding:10px; text-align:right;">₹' + Number((ag.perStudentFee || 0) * (ag.studentCount || 0)).toLocaleString('en-IN') + '</td>' +
                        '</tr>' +
                        '<tr style="border-bottom:1px solid #e2e8f0; font-weight:600; background:#f8fafc;">' +
                            '<td colspan="3" style="padding:10px; text-align:right;">Subtotal</td>' +
                            '<td style="padding:10px; text-align:right;">₹' + Number(ag.subtotal || 0).toLocaleString('en-IN') + '</td>' +
                        '</tr>' +
                        (ag.discountAmt > 0 ?
                        '<tr style="border-bottom:1px solid #e2e8f0; color:#dc2626;">' +
                            '<td colspan="3" style="padding:10px; text-align:right;">Discount (' + (ag.discountPct || 0) + '%)</td>' +
                            '<td style="padding:10px; text-align:right;">-₹' + Number(ag.discountAmt || 0).toLocaleString('en-IN') + '</td>' +
                        '</tr>' : '') +
                        '<tr style="border-bottom:1px solid #e2e8f0;">' +
                            '<td colspan="3" style="padding:10px; text-align:right;">GST / Applicable Taxes (' + (ag.taxPct || 0) + '%)</td>' +
                            '<td style="padding:10px; text-align:right;">+₹' + Number(ag.taxAmt || 0).toLocaleString('en-IN') + '</td>' +
                        '</tr>' +
                        '<tr style="background:#1e3a8a; color:#fff; font-size:15px; font-weight:700;">' +
                            '<td colspan="3" style="padding:12px; text-align:right;">Total Annual Payable Amount</td>' +
                            '<td style="padding:12px; text-align:right;">₹' + Number(ag.netTotal || 0).toLocaleString('en-IN') + '</td>' +
                        '</tr>' +
                    '</tbody>' +
                '</table>' +

                '<h3 style="color:#1e3a8a; font-size:16px; border-bottom:1px solid #cbd5e1; padding-bottom:6px;">2. Terms &amp; Conditions</h3>' +
                '<p style="font-size:13px; line-height:1.6; color:#475569;">' +
                    (ag.notes ? escapeHTML(ag.notes) : 'Standard terms apply. Payment is due within 15 days of invoice date. CTRL Shift Solutions guarantees 99.9% uptime SLA.') +
                '</p>' +

                '<div style="display:flex; justify-content:space-between; margin-top:60px; padding-top:20px; border-top:1px solid #e2e8f0;">' +
                    '<div style="text-align:center; width:220px;">' +
                        '<div style="height:40px; border-bottom:1px dashed #94a3b8; margin-bottom:8px;"></div>' +
                        '<strong style="font-size:13px;">Authorized Signatory</strong><br>' +
                        '<span style="font-size:11px; color:#64748b;">CTRL Shift Solutions</span>' +
                    '</div>' +
                    '<div style="text-align:center; width:220px;">' +
                        '<div style="height:40px; border-bottom:1px dashed #94a3b8; margin-bottom:8px;"></div>' +
                        '<strong style="font-size:13px;">Authorized Signatory</strong><br>' +
                        '<span style="font-size:11px; color:#64748b;">' + escapeHTML(ag.schoolName) + '</span>' +
                    '</div>' +
                '</div>' +
            '</div>';

        var fullHtml = '<!DOCTYPE html><html><head><meta charset="UTF-8"><title>SaaS_Agreement_' + ag.refNo + '</title>' +
            '<style>@page{size:A4 portrait;margin:12mm;} body{margin:0;padding:0;font-family:Inter,Arial,sans-serif;}</style>' +
            '</head><body>' + contractHTML + '</body></html>';

        var blob = new Blob([fullHtml], {type: 'text/html'});
        var url = URL.createObjectURL(blob);
        var printWin = window.open(url, '_blank', 'width=900,height=800');
        if (printWin) {
            printWin.onload = function() {
                printWin.print();
            };
        } else {
            showToast('Popup blocked. Please allow popups to print agreement.', 'warning');
        }
    }

    /** Delete an agreement entry */
    async function deleteAgreement(agreementId) {
        if (!confirm('Are you sure you want to delete this agreement contract?')) return;

        await ensureDataLoaded();
        var data = loadData();
        if (data.agreements) {
            data.agreements = data.agreements.filter(function(a) { return a.id !== agreementId; });
            await saveData(data);
            showToast('Agreement deleted.', 'info');
            renderBillingTab();
        }
    }

    /** Render the Recovery Center soft-deleted records (mock seeds filtered out). */
    function renderRecoveryCenter() {
        var data = loadData();
        var trash = filterMockRecoveryRecords(data.recovery_trash || []);
        if (trash.length === 0) {
            recoveryTbody.innerHTML = 
                '<tr><td colspan="5">' +
                    '<div class="sa-empty-state">' +
                        '<span class="material-icons-round">delete_outline</span>' +
                        '<h3>Recovery Center Empty</h3>' +
                        '<p>No recently soft-deleted records found across schools.</p>' +
                    '</div>' +
                '</td></tr>';
            return;
        }

        var html = '';
        trash.forEach(function (item) {
            html += '<tr>' +
                '<td><strong style="color:inherit;">' + escapeHTML(item.school_name) + '</strong></td>' +
                '<td>' + escapeHTML(item.data_type) + '</td>' +
                '<td>' + escapeHTML(item.deleted_by) + '</td>' +
                '<td>' + escapeHTML(item.deleted_time) + '</td>' +
                '<td>' +
                    '<button class="sa-btn sa-btn-primary sa-btn-xs btn-restore" data-item-id="' + escapeAttr(item.id) + '">' +
                        '⚡ 1-Click Restore' +
                    '</button>' +
                '</td>' +
            '</tr>';
        });
        recoveryTbody.innerHTML = html;
    }

    /** Restore a soft-deleted item. */
    async function restoreTrashItem(itemId) {
        await ensureDataLoaded();
        var data = loadData();
        var trash = data.recovery_trash || [];
        var restoredItem = null;

        var filteredTrash = trash.filter(function (item) {
            if (item.id === itemId) {
                restoredItem = item;
                return false; // remove it
            }
            return true;
        });

        if (restoredItem) {
            data.recovery_trash = filteredTrash;
            
            // Add a log in detailed audit logs for that school about the restoration
            if (!data.audit_logs) data.audit_logs = [];
            data.audit_logs.unshift({
                school_id: restoredItem.school_id,
                timestamp: new Date().toISOString().replace('T', ' ').substring(0, 16),
                actor: 'Super Admin',
                action: 'Restored ' + restoredItem.data_type,
                type: 'add' // green badge
            });

            saveData(data);
            try {
                await setDoc(doc(db, 'sa_data', 'recovery_trash'), { trash: data.recovery_trash });
                await setDoc(doc(db, 'sa_data', 'audit_logs'), { logs: data.audit_logs });
            } catch(e) {
                console.error('Failed to save restoration to Firestore:', e);
            }
            showToast('⚡ ' + restoredItem.data_type + ' restored successfully!', 'success');
            renderRecoveryCenter();
            renderDashboard(); // Re-render directory stats if any
        }
    }

    /** Render the Support Tickets workspace (mock seeds filtered out). */
    function renderSupportTickets() {
        var data = loadData();
        var tickets = filterMockSupportTickets(data.support_tickets || []);
        if (tickets.length === 0) {
            ticketsTbody.innerHTML = 
                '<tr><td colspan="6">' +
                    '<div class="sa-empty-state">' +
                        '<span class="material-icons-round">confirmation_number</span>' +
                        '<h3>No tickets yet</h3>' +
                        '<p>All clean! No support tickets recorded.</p>' +
                    '</div>' +
                '</td></tr>';
            return;
        }

        var html = '';
        tickets.forEach(function (t) {
            var priorityClass = 'sa-badge-low';
            if (t.priority === 'High') priorityClass = 'sa-badge-high';
            else if (t.priority === 'Medium') priorityClass = 'sa-badge-medium';

            var statusClass = t.status === 'Open' ? 'sa-badge-open' : 'sa-badge-closed';

            html += '<tr>' +
                '<td><code style="font-size:12px;font-weight:700;">' + escapeHTML(t.ticket_id) + '</code></td>' +
                '<td><strong style="color:inherit;">' + escapeHTML(t.school_name) + '</strong></td>' +
                '<td><span class="sa-badge ' + priorityClass + '">' + escapeHTML(t.priority) + '</span></td>' +
                '<td>' + escapeHTML(t.issue_description) + '</td>' +
                '<td><span class="sa-badge ' + statusClass + '">' + escapeHTML(t.status) + '</span></td>' +
                '<td>' +
                    (t.status === 'Open' 
                        ? '<button class="sa-btn sa-btn-secondary sa-btn-xs btn-reply" data-ticket-id="' + escapeAttr(t.ticket_id) + '">' +
                            '<span class="material-icons-round" style="font-size:12px;vertical-align:middle;margin-right:2px;">reply</span> Quick Reply' +
                          '</button>'
                        : '<span style="color:rgba(255,255,255,0.4);font-size:12px;">Resolved</span>'
                    ) +
                '</td>' +
            '</tr>';
        });
        ticketsTbody.innerHTML = html;
    }

    /** Handle Support Ticket Quick Reply. */
    async function quickReplyTicket(ticketId) {
        await ensureDataLoaded();
        var data = loadData();
        var tickets = data.support_tickets || [];
        var ticket = null;
        for (var i = 0; i < tickets.length; i++) {
            if (tickets[i].ticket_id === ticketId) {
                ticket = tickets[i];
                break;
            }
        }

        if (!ticket) {
            showToast('Ticket not found.', 'error');
            return;
        }

        var replyText = prompt('Enter your Quick Reply for ' + ticket.school_name + ' (Ticket ' + ticket.ticket_id + '):');
        if (replyText === null) return; // user cancelled

        replyText = replyText.trim();
        if (!replyText) {
            showToast('Reply message cannot be empty.', 'error');
            return;
        }

        // Update ticket status to Closed
        ticket.status = 'Closed';
        
        // Log the event in detailed school audit logs
        if (!data.audit_logs) data.audit_logs = [];
        data.audit_logs.unshift({
            school_id: ticket.school_id,
            timestamp: new Date().toISOString().replace('T', ' ').substring(0, 16),
            actor: 'Super Admin',
            action: 'Replied to Ticket ' + ticket.ticket_id + ': "' + replyText.substring(0, 30) + (replyText.length > 30 ? '...' : '') + '"',
            type: 'update' // amber badge
        });

        saveData(data);
        try {
            await setDoc(doc(db, 'sa_data', 'support_tickets'), { tickets: data.support_tickets });
            await setDoc(doc(db, 'sa_data', 'audit_logs'), { logs: data.audit_logs });
        } catch(e) {
            console.error('Failed to save ticket reply to Firestore:', e);
        }
        showToast('Reply sent! Ticket ' + ticket.ticket_id + ' marked as Closed/Resolved.', 'success');
        renderSupportTickets();
    }

    var currentProfileSchoolId = null;

    /** Open the School Profile Modal and render the active tab content. */
    function openSchoolProfileModal(schoolId) {
        var data = loadData();
        var school = findSchoolById(data.schools, schoolId);
        if (!school) {
            showToast('School not found.', 'error');
            return;
        }

        currentProfileSchoolId = schoolId;
        profileTitle.textContent = school.school_name + ' Profile';

        // 1. Populate Overview Tab details
        var planClass = school.plan === 'Premium' ? 'sa-badge-premium' :
                        school.plan === 'Pro'     ? 'sa-badge-pro' : 'sa-badge-basic';
        profPlanBadge.className = 'sa-badge ' + planClass;
        profPlanBadge.textContent = school.plan;

        profStorage.textContent = formatStorageCell(school, getSchoolPulse(school));

        var statusClass = school.status === 'Active' ? 'sa-badge-active' : 'sa-badge-paused';
        profStatusBadge.className = 'sa-badge ' + statusClass;
        profStatusBadge.textContent = school.status;

        profRenewal.textContent = school.renewal_date || '—';
        profEmail.textContent = school.email || '—';
        profPhone.textContent = school.phone || '—';
        profAddress.textContent = school.address || '—';

        // Populate Features List
        var featureHtml = '';
        (school.allowed_features || []).forEach(function (f) {
            var label = FEATURE_LABELS[f] || f;
            featureHtml += '<span class="sa-feature-pill">' + escapeHTML(label) + '</span>';
        });
        profFeaturesList.innerHTML = featureHtml || '<span style="color:rgba(255,255,255,0.4);font-size:12px;">No features allowed.</span>';

        // 2. Populate Detailed Audit Logs Tab
        renderProfileAuditLogs(schoolId);

        // Reset to first tab (Overview)
        profileTabBtns.forEach(function (btn) {
            if (btn.getAttribute('data-profile-tab') === 'overview') {
                btn.classList.add('active');
            } else {
                btn.classList.remove('active');
            }
        });
        profileTabContents.forEach(function (content) {
            if (content.id === 'profile-tab-overview') {
                content.classList.add('active');
            } else {
                content.classList.remove('active');
            }
        });

        profileModalOverlay.classList.add('active');
    }

    /** Close the School Profile Modal. */
    function closeSchoolProfileModal() {
        profileModalOverlay.classList.remove('active');
        currentProfileSchoolId = null;
    }

    /** Switch tabs inside the School Profile Modal. */
    function switchProfileModalTab(tabName) {
        profileTabBtns.forEach(function (btn) {
            if (btn.getAttribute('data-profile-tab') === tabName) {
                btn.classList.add('active');
            } else {
                btn.classList.remove('active');
            }
        });
        profileTabContents.forEach(function (content) {
            if (content.id === 'profile-tab-' + tabName) {
                content.classList.add('active');
            } else {
                content.classList.remove('active');
            }
        });
    }

    /** Render Audit Logs strictly for a specific school (mock seeds filtered out). */
    function renderProfileAuditLogs(schoolId) {
        var data = loadData();
        var allLogs = filterMockAuditLogEntries(data.audit_logs || []);
        var schoolLogs = allLogs.filter(function (log) {
            return log.school_id === schoolId;
        });

        if (schoolLogs.length === 0) {
            auditTbody.innerHTML = 
                '<tr><td colspan="4" style="text-align:center; padding:30px 10px; color:rgba(255,255,255,0.4); font-size:13px;">' +
                    '<span class="material-icons-round" style="font-size:24px;vertical-align:middle;margin-right:6px;">history</span> No audit logs recorded for this school.' +
                '</td></tr>';
            return;
        }

        var html = '';
        schoolLogs.forEach(function (log) {
            var badgeClass = 'sa-audit-badge-update'; // default amber
            var badgeLabel = 'Update';
            if (log.type === 'add') {
                badgeClass = 'sa-audit-badge-add';
                badgeLabel = 'Addition';
            } else if (log.type === 'delete') {
                badgeClass = 'sa-audit-badge-delete';
                badgeLabel = 'Deletion';
            }

            html += '<tr>' +
                '<td style="font-size:12px;color:rgba(255,255,255,0.6);">' + escapeHTML(log.timestamp) + '</td>' +
                '<td><strong style="color:inherit;">' + escapeHTML(log.actor) + '</strong></td>' +
                '<td>' + escapeHTML(log.action) + '</td>' +
                '<td><span class="sa-audit-badge ' + badgeClass + '">' + badgeLabel + '</span></td>' +
            '</tr>';
        });
        auditTbody.innerHTML = html;
    }


    // ─── School Modal ───────────────────────────────────

    // ─── Collapsible Onboarding UI Renderers ────────────

    /**
     * Full 12-store cascade migration for class rename in Super Admin.
     * Creates a restore point BEFORE executing and updates all affected stores in Firestore.
     */
    async function executeSuperAdminClassRename(oldClass, newClass) {
        if (!oldClass || !newClass || oldClass === newClass) return;
        
        var cleanNew = String(newClass).trim();
        if (!cleanNew) {
            showToast('Class name cannot be empty.', 'error');
            return;
        }

        // Check if cleanNew already exists
        if (formClasses.indexOf(cleanNew) !== -1) {
            showToast("Class '" + cleanNew + "' already exists.", 'error');
            return;
        }

        var schoolId = currentEditingSchoolId;
        var data = loadData();
        var school = schoolId ? findSchoolById(data.schools, schoolId) : null;
        var schoolName = school ? school.school_name : 'New School';
        var currentUserEmail = (saCache.currentUser && saCache.currentUser.email) || 'Super Admin';

        var affectedCount = 0;
        if (currentEditingTenantData && currentEditingTenantData.students) {
            affectedCount = currentEditingTenantData.students.filter(function(s) {
                return String(s.class || '').trim() === String(oldClass).trim();
            }).length;
        }

        var confirmMsg = "Rename class '" + oldClass + "' to '" + cleanNew + "'?\n\n";
        if (affectedCount > 0) {
            confirmMsg += "This will automatically cascade and update " + affectedCount + " enrolled student(s), attendance records, exam subjects, marks, fee ledger activity, and timetable.";
        } else {
            confirmMsg += "This class currently has 0 enrolled students. Structure and fee settings will be updated.";
        }

        if (!confirm(confirmMsg)) {
            return;
        }

        // 1. If existing school in Firestore, perform full cascade migration with restore point
        if (schoolId) {
            showToast("Creating restore point and cascading class rename...", "info");

            try {
                var tenantRef = doc(db, 'tenant_data', schoolId);
                var tenantSnap = await getDoc(tenantRef);
                if (!tenantSnap.exists()) {
                    throw new Error('Cannot migrate class: Tenant document for school "' + schoolId + '" not found in Firestore.');
                }
                var tenantData = tenantSnap.data();

                // Pre-migration count and backup capture across root and subcollections
                var affectedExamDocs = [];
                var preSubcollectionCounts = {};
                var postSubcollectionCounts = {};
                try {
                    var examColRef = collection(db, 'tenant_data', schoolId, 'exam_marks');
                    var examSnaps = await getDocs(examColRef);
                    if (examSnaps && !examSnaps.empty) {
                        examSnaps.forEach(function(docSnap) {
                            var tData = docSnap.data() || {};
                            var count = 0;
                            if (tData[oldClass]) {
                                Object.keys(tData[oldClass]).forEach(function(sec) {
                                    count += Object.keys(tData[oldClass][sec] || {}).length;
                                });
                            }
                            affectedExamDocs.push({
                                id: docSnap.id,
                                ref: docSnap.ref,
                                data: JSON.parse(JSON.stringify(tData)),
                                oldCount: count
                            });
                            preSubcollectionCounts[docSnap.id] = count;
                        });
                    }
                } catch (subErr) {
                    console.warn('[renameClassCascade] Error querying exam_marks subcollection:', subErr);
                }

                // Create Restore Point in SEPARATE doc: tenant_data/{schoolId}/rename_backups/{timestamp} (Prevents 1 MB root doc blowup)
                var backupTimestamp = Date.now().toString(36);
                var backupDocRef = doc(db, 'tenant_data', schoolId, 'rename_backups', 'rb_' + backupTimestamp);
                var backupPayload = {
                    id: 'rb_' + backupTimestamp,
                    timestamp: new Date().toISOString(),
                    schoolId: schoolId,
                    schoolName: schoolName,
                    description: "Auto-Backup before renaming class '" + oldClass + "' to '" + cleanNew + "'",
                    oldClass: oldClass,
                    newClass: cleanNew,
                    rootDocSnapshot: JSON.parse(JSON.stringify(tenantData)),
                    subcollectionSnapshots: affectedExamDocs.map(function(d) {
                        return { termId: d.id, data: d.data };
                    }),
                    counts: {
                        enrolledStudentsAffected: affectedCount,
                        preSubcollectionCounts: preSubcollectionCounts
                    }
                };
                await setDoc(backupDocRef, backupPayload);

                // Mirror restore point metadata (WITHOUT full embedded snapshot) to recovery_trash
                if (!data.recovery_trash) data.recovery_trash = [];
                data.recovery_trash.unshift({
                    id: 'rec_' + backupTimestamp,
                    school_id: schoolId,
                    school_name: schoolName,
                    data_type: "Class Rename Snapshot ('" + oldClass + "' → '" + cleanNew + "')",
                    backup_doc_id: 'rb_' + backupTimestamp,
                    deleted_by: currentUserEmail,
                    deleted_time: new Date().toISOString().replace('T', ' ').substring(0, 16)
                });
                if (data.recovery_trash.length > 20) data.recovery_trash = data.recovery_trash.slice(0, 20);

                // Cascade Migration Across Root Doc Stores:
                // 1. settings.classes
                if (tenantData.settings && tenantData.settings.classes) {
                    var cIdx = tenantData.settings.classes.indexOf(oldClass);
                    if (cIdx !== -1) tenantData.settings.classes[cIdx] = cleanNew;
                }

                // 2. settings.sections
                if (tenantData.settings && tenantData.settings.sections && !Array.isArray(tenantData.settings.sections) && tenantData.settings.sections[oldClass]) {
                    tenantData.settings.sections[cleanNew] = tenantData.settings.sections[oldClass];
                    delete tenantData.settings.sections[oldClass];
                }

                // 3. settings.feeStructure
                if (tenantData.settings && tenantData.settings.feeStructure && tenantData.settings.feeStructure[oldClass]) {
                    tenantData.settings.feeStructure[cleanNew] = tenantData.settings.feeStructure[oldClass];
                    delete tenantData.settings.feeStructure[oldClass];
                }

                // 4. feeStructures (legacy)
                if (tenantData.feeStructures && tenantData.feeStructures[oldClass]) {
                    tenantData.feeStructures[cleanNew] = tenantData.feeStructures[oldClass];
                    delete tenantData.feeStructures[oldClass];
                }

                // 5. students (student.class)
                var migratedStudents = 0;
                if (tenantData.students) {
                    tenantData.students.forEach(function(s) {
                        if (String(s.class || '').trim() === String(oldClass).trim()) {
                            s.class = cleanNew;
                            migratedStudents++;
                        }
                    });
                }

                // Verification of migrated student count
                if (migratedStudents !== affectedCount) {
                    throw new Error('Pre-save validation failed: Migrated student count (' + migratedStudents + ') does not match affected student count (' + affectedCount + '). Aborting rename.');
                }

                // 6. teachers (assignedClasses, classTeacherOf, subjectTeacherOf)
                if (tenantData.teachers) {
                    tenantData.teachers.forEach(function(t) {
                        (t.assignedClasses || []).forEach(function(ac, idx) {
                            if (typeof ac === 'string' && ac.trim() === oldClass.trim()) {
                                t.assignedClasses[idx] = cleanNew;
                            } else if (ac && typeof ac === 'object' && String(ac.class || '').trim() === String(oldClass).trim()) {
                                ac.class = cleanNew;
                            }
                        });
                        (t.classTeacherOf || []).forEach(function(ct, idx) {
                            if (typeof ct === 'string' && ct.trim() === oldClass.trim()) {
                                t.classTeacherOf[idx] = cleanNew;
                            } else if (ct && typeof ct === 'object' && String(ct.class || '').trim() === String(oldClass).trim()) {
                                ct.class = cleanNew;
                            }
                        });
                        (t.subjectTeacherOf || []).forEach(function(st, idx) {
                            if (typeof st === 'string' && st.trim() === oldClass.trim()) {
                                t.subjectTeacherOf[idx] = cleanNew;
                            } else if (st && typeof st === 'object' && String(st.class || '').trim() === String(oldClass).trim()) {
                                st.class = cleanNew;
                            }
                        });
                    });
                }

                // 7. attendance (class, classId)
                if (tenantData.attendance) {
                    tenantData.attendance.forEach(function(rec) {
                        if (String(rec.class || '').trim() === String(oldClass).trim()) rec.class = cleanNew;
                        if (String(rec.classId || '').trim() === String(oldClass).trim()) rec.classId = cleanNew;
                    });
                }

                // 8. examSubjects (examSubjects[termId][classId])
                if (tenantData.examSubjects) {
                    Object.keys(tenantData.examSubjects).forEach(function(termId) {
                        if (tenantData.examSubjects[termId] && tenantData.examSubjects[termId][oldClass]) {
                            tenantData.examSubjects[termId][cleanNew] = tenantData.examSubjects[termId][oldClass];
                            delete tenantData.examSubjects[termId][oldClass];
                        }
                    });
                }

                // 9. examMarks (examMarks[termId][classId])
                if (tenantData.examMarks) {
                    Object.keys(tenantData.examMarks).forEach(function(termId) {
                        if (tenantData.examMarks[termId] && tenantData.examMarks[termId][oldClass]) {
                            tenantData.examMarks[termId][cleanNew] = tenantData.examMarks[termId][oldClass];
                            delete tenantData.examMarks[termId][oldClass];
                        }
                    });
                }

                // 10. subjectMapping (direct key & composite term_class keys)
                if (tenantData.subjectMapping) {
                    if (tenantData.subjectMapping[oldClass]) {
                        tenantData.subjectMapping[cleanNew] = tenantData.subjectMapping[oldClass];
                        delete tenantData.subjectMapping[oldClass];
                    }
                    Object.keys(tenantData.subjectMapping).forEach(function(k) {
                        if (k.endsWith('_' + oldClass)) {
                            var prefix = k.substring(0, k.length - oldClass.length);
                            tenantData.subjectMapping[prefix + cleanNew] = tenantData.subjectMapping[k];
                            delete tenantData.subjectMapping[k];
                        }
                    });
                }

                // 11. timetable (classSection keys: "oldClass-A" -> "newClass-A")
                if (tenantData.timetable) {
                    Object.keys(tenantData.timetable).forEach(function(k) {
                        if (k !== 'settings') {
                            if (k === oldClass) {
                                tenantData.timetable[cleanNew] = tenantData.timetable[k];
                                delete tenantData.timetable[k];
                            } else if (k.startsWith(oldClass + '-')) {
                                var newKey = cleanNew + '-' + k.substring(oldClass.length + 1);
                                tenantData.timetable[newKey] = tenantData.timetable[k];
                                delete tenantData.timetable[k];
                            }
                        }
                    });
                }

                // 12. feeActivityLog (className: "oldClass-A" -> "newClass-A")
                if (tenantData.feeActivityLog) {
                    tenantData.feeActivityLog.forEach(function(log) {
                        if (log.className) {
                            if (log.className === oldClass) {
                                log.className = cleanNew;
                            } else if (log.className.startsWith(oldClass + '-')) {
                                log.className = cleanNew + '-' + log.className.substring(oldClass.length + 1);
                            }
                        }
                    });
                }

                // Process and verify subcollection exam_marks documents
                var migratedSubcollectionDocs = [];
                affectedExamDocs.forEach(function(aDoc) {
                    var docData = JSON.parse(JSON.stringify(aDoc.data));
                    if (docData[oldClass]) {
                        docData[cleanNew] = docData[oldClass];
                        delete docData[oldClass];
                    }
                    var newCount = 0;
                    if (docData[cleanNew]) {
                        Object.keys(docData[cleanNew]).forEach(function(sec) {
                            newCount += Object.keys(docData[cleanNew][sec] || {}).length;
                        });
                    }
                    postSubcollectionCounts[aDoc.id] = newCount;
                    if (newCount !== aDoc.oldCount) {
                        throw new Error('Pre-save validation failed for exam_marks/' + aDoc.id + ': Old marks count (' + aDoc.oldCount + ') does not match new marks count (' + newCount + '). Aborting rename.');
                    }
                    migratedSubcollectionDocs.push({
                        ref: aDoc.ref,
                        data: docData
                    });
                });

                // Pre-save sanity check: Ensure student roster was not wiped or corrupted
                if (studentCount > 0 && (!tenantData.students || tenantData.students.length === 0)) {
                    throw new Error('Pre-save sanity check failed: Expected ' + studentCount + ' enrolled students, but student array is empty. Aborting write to prevent data loss.');
                }

                // Atomic write batch: root document + all affected subcollection docs in ONE batch
                var batch = writeBatch(db);
                batch.set(tenantRef, tenantData, { merge: true });
                migratedSubcollectionDocs.forEach(function(mDoc) {
                    batch.set(mDoc.ref, mDoc.data);
                });
                await batch.commit();

                // Update school metadata in schools/{schoolId}
                if (school) {
                    if (!school.settings) school.settings = {};
                    school.settings.classes = tenantData.settings.classes;
                    school.settings.sections = tenantData.settings.sections;
                    school.settings.feeStructure = tenantData.settings.feeStructure;
                    await setDoc(doc(db, 'schools', schoolId), school, { merge: true });
                }

                // Persist recovery trash and audit log
                if (!data.audit_logs) data.audit_logs = [];
                data.audit_logs.unshift({
                    school_id: schoolId,
                    timestamp: new Date().toISOString().replace('T', ' ').substring(0, 16),
                    actor: currentUserEmail,
                    action: "Renamed class '" + oldClass + "' → '" + cleanNew + "' (" + migratedStudents + " students migrated)",
                    type: 'update'
                });
                saveData(data);
                await setDoc(doc(db, 'sa_data', 'recovery_trash'), { trash: data.recovery_trash });
                await setDoc(doc(db, 'sa_data', 'audit_logs'), { logs: data.audit_logs });

                currentEditingTenantData = tenantData;
                showToast("Class '" + oldClass + "' renamed to '" + cleanNew + "'! " + migratedStudents + " student records updated.", "success");

            } catch (err) {
                console.error("Failed to cascade class rename:", err);
                showToast("Failed to rename class in cloud storage: " + err.message, "error");
                return;
            }
        }

        // Update modal in-memory state
        var idx = formClasses.indexOf(oldClass);
        if (idx !== -1) formClasses[idx] = cleanNew;
        if (formSections[oldClass]) {
            formSections[cleanNew] = formSections[oldClass];
            delete formSections[oldClass];
        }
        if (formFeeStructure[oldClass]) {
            formFeeStructure[cleanNew] = formFeeStructure[oldClass];
            delete formFeeStructure[oldClass];
        }

        renderClassesSection();
        renderFeesSection();
    }

    function renderClassesSection() {
        var container = document.getElementById('sf-classes-container');
        if (!container) return;
        
        var html = '';
        formClasses.forEach(function(c, i) {
            var sections = formSections[c] || [];
            var id = 'class-row-' + c.replace(/\s+/g, '_');
            
            html += '<div class="class-structure-row" id="' + id + '" style="display:flex; align-items:center; justify-content:space-between; padding:8px 10px; background:rgba(255,255,255,0.02); border:1px solid rgba(255,255,255,0.06); border-radius:8px; gap:8px; margin-bottom:8px;">';
            
            // Left: Class name display & inline rename container
            html += '  <div class="class-name-container" data-class="' + escapeAttr(c) + '" style="min-width:145px; display:flex; align-items:center; gap:6px; flex-shrink:0;">';
            html += '    <span class="class-name-text" style="font-weight:700; font-size:13px; color:#fff;">' + escapeHTML(c) + '</span>';
            html += '  </div>';

            // Middle: Section tags
            html += '  <div class="section-tags-container" style="display:flex; flex-wrap:wrap; gap:6px; flex-grow:1;">';
            sections.forEach(function(sec) {
                html += '    <span class="section-tag" style="display:inline-flex; align-items:center; gap:4px; padding:2px 8px; border-radius:4px; background:rgba(37,99,235,0.15); color:#60a5fa; font-size:11px; font-weight:700; border: 1px solid rgba(37, 99, 235, 0.25);">' + escapeHTML(sec);
                html += '      <span class="remove-section-btn" data-class="' + escapeAttr(c) + '" data-section="' + escapeAttr(sec) + '" style="cursor:pointer; font-size:12px; color:rgba(255,255,255,0.5); font-weight:bold; margin-left:4px;">&times;</span>';
                html += '    </span>';
            });
            html += '  </div>';

            // Right: Action controls (Move Up, Move Down, Edit, + Sec, Delete)
            html += '  <div class="class-actions-bar" style="display:flex; gap:4px; align-items:center; flex-shrink:0;">';
            html += '    <button type="button" class="sa-btn sa-btn-secondary sa-btn-xs move-up-class-btn" data-index="' + i + '" title="Move Up"' + (i === 0 ? ' disabled style="opacity:0.3; cursor:not-allowed;"' : '') + '><span class="material-icons-round" style="font-size:14px;">arrow_upward</span></button>';
            html += '    <button type="button" class="sa-btn sa-btn-secondary sa-btn-xs move-down-class-btn" data-index="' + i + '" title="Move Down"' + (i === formClasses.length - 1 ? ' disabled style="opacity:0.3; cursor:not-allowed;"' : '') + '><span class="material-icons-round" style="font-size:14px;">arrow_downward</span></button>';
            html += '    <button type="button" class="sa-btn sa-btn-secondary sa-btn-xs edit-class-btn" data-class="' + escapeAttr(c) + '" title="Rename Class"><span class="material-icons-round" style="font-size:13px; margin-right:2px;">edit</span>Edit</button>';
            html += '    <button type="button" class="sa-btn sa-btn-secondary sa-btn-xs add-section-btn" data-class="' + escapeAttr(c) + '">+ Sec</button>';
            html += '    <button type="button" class="sa-btn sa-btn-danger sa-btn-xs delete-class-btn" data-class="' + escapeAttr(c) + '" title="Delete Class"><span class="material-icons-round" style="font-size:14px;">delete</span></button>';
            html += '  </div>';
            html += '</div>';
        });
        
        if (formClasses.length === 0) {
            html = '<div style="text-align:center; padding:12px; color:rgba(255,255,255,0.4); font-size:12px;">No classes added yet. Use Add Class or Quick Fill.</div>';
        }
        
        container.innerHTML = html;
        attachClassesSectionEvents();
    }

    function attachClassesSectionEvents() {
        var container = document.getElementById('sf-classes-container');
        if (!container) return;

        // 1. Move Up
        container.querySelectorAll('.move-up-class-btn').forEach(function(el) {
            el.addEventListener('click', function() {
                var idx = parseInt(this.getAttribute('data-index'), 10);
                if (idx > 0) {
                    var temp = formClasses[idx - 1];
                    formClasses[idx - 1] = formClasses[idx];
                    formClasses[idx] = temp;
                    renderClassesSection();
                    renderFeesSection();
                }
            });
        });

        // 2. Move Down
        container.querySelectorAll('.move-down-class-btn').forEach(function(el) {
            el.addEventListener('click', function() {
                var idx = parseInt(this.getAttribute('data-index'), 10);
                if (idx < formClasses.length - 1) {
                    var temp = formClasses[idx + 1];
                    formClasses[idx + 1] = formClasses[idx];
                    formClasses[idx] = temp;
                    renderClassesSection();
                    renderFeesSection();
                }
            });
        });

        // 3. Edit / Rename (Inline input)
        container.querySelectorAll('.edit-class-btn').forEach(function(el) {
            el.addEventListener('click', function() {
                var oldC = this.getAttribute('data-class');
                var nameContainer = container.querySelector('.class-name-container[data-class="' + oldC.replace(/"/g, '\\"') + '"]');
                if (!nameContainer) return;

                nameContainer.innerHTML = 
                    '<input type="text" class="sa-form-input sa-class-rename-input" value="' + escapeAttr(oldC) + '" data-old="' + escapeAttr(oldC) + '" style="width:100px; padding:3px 6px; font-size:12px; font-weight:700; height:28px; background:rgba(255,255,255,0.1); border:1px solid #60a5fa; color:#fff; border-radius:4px; outline:none;">' +
                    '<button type="button" class="sa-btn sa-btn-primary sa-btn-xs sa-class-save-rename-btn" data-old="' + escapeAttr(oldC) + '" title="Save Name" style="padding:2px 5px;"><span class="material-icons-round" style="font-size:13px;">check</span></button>' +
                    '<button type="button" class="sa-btn sa-btn-secondary sa-btn-xs sa-class-cancel-rename-btn" data-old="' + escapeAttr(oldC) + '" title="Cancel" style="padding:2px 5px;"><span class="material-icons-round" style="font-size:13px;">close</span></button>';

                var input = nameContainer.querySelector('.sa-class-rename-input');
                if (input) {
                    input.focus();
                    input.select();

                    input.addEventListener('keydown', async function(e) {
                        if (e.key === 'Enter') {
                            e.preventDefault();
                            var newC = input.value.trim();
                            if (newC && newC !== oldC) {
                                await executeSuperAdminClassRename(oldC, newC);
                            } else {
                                renderClassesSection();
                            }
                        } else if (e.key === 'Escape') {
                            e.preventDefault();
                            renderClassesSection();
                        }
                    });
                }

                var saveBtn = nameContainer.querySelector('.sa-class-save-rename-btn');
                if (saveBtn) {
                    saveBtn.addEventListener('click', async function() {
                        var newC = input ? input.value.trim() : '';
                        if (newC && newC !== oldC) {
                            await executeSuperAdminClassRename(oldC, newC);
                        } else {
                            renderClassesSection();
                        }
                    });
                }

                var cancelBtn = nameContainer.querySelector('.sa-class-cancel-rename-btn');
                if (cancelBtn) {
                    cancelBtn.addEventListener('click', function() {
                        renderClassesSection();
                    });
                }
            });
        });

        // 4. Remove Section tag
        container.querySelectorAll('.remove-section-btn').forEach(function(el) {
            el.addEventListener('click', function(e) {
                var cName = this.getAttribute('data-class');
                var secName = this.getAttribute('data-section');
                if (formSections[cName]) {
                    formSections[cName] = formSections[cName].filter(function(s) { return s !== secName; });
                    renderClassesSection();
                }
            });
        });

        // 5. Add Section button
        container.querySelectorAll('.add-section-btn').forEach(function(el) {
            el.addEventListener('click', function(e) {
                var cName = this.getAttribute('data-class');
                var sec = prompt("Enter section name (e.g. A, B, C):");
                if (sec) {
                    sec = sec.trim().toUpperCase();
                    if (!formSections[cName]) formSections[cName] = [];
                    if (formSections[cName].indexOf(sec) === -1) {
                        formSections[cName].push(sec);
                        renderClassesSection();
                    }
                }
            });
        });

        // 6. Delete Class with ENROLLED STUDENT SAFEGUARD (Hard block)
        container.querySelectorAll('.delete-class-btn').forEach(function(el) {
            el.addEventListener('click', function(e) {
                var cName = this.getAttribute('data-class');

                // Safeguard: Check if students are enrolled in this class
                if (currentEditingTenantData && currentEditingTenantData.students) {
                    var enrolled = currentEditingTenantData.students.filter(function(s) {
                        return String(s.class || '').trim().toLowerCase() === String(cName).trim().toLowerCase();
                    });
                    if (enrolled.length > 0) {
                        alert("Cannot delete class '" + cName + "': " + enrolled.length + " student(s) currently enrolled in this class.\n\nTo prevent ghost students, you must either reassign these students first or use the Edit button to rename the class.");
                        showToast("Cannot delete: " + enrolled.length + " students enrolled in class " + cName, "error");
                        return;
                    }
                }

                formClasses = formClasses.filter(function(c) { return c !== cName; });
                delete formSections[cName];
                delete formFeeStructure[cName];
                renderClassesSection();
                renderFeesSection();
                showToast("Class '" + cName + "' removed.", "info");
            });
        });
    }

    function renderFeesSection() {
        var thead = document.getElementById('sf-fee-table-header');
        var tbody = document.getElementById('sf-fee-table-body');
        if (!thead || !tbody) return;

        // Build header
        var headerHtml = '<th>Class</th>';
        formFeeHeads.forEach(function(h) {
            headerHtml += '<th style="text-transform: capitalize;">' + escapeHTML(h) + '</th>';
        });
        thead.innerHTML = headerHtml;

        // Build Apply to All row
        var applyAllHtml = '<tr style="background:rgba(37,99,235,0.1); font-weight:bold;">';
        applyAllHtml += '  <td>Apply to All</td>';
        formFeeHeads.forEach(function(h) {
            applyAllHtml += '  <td><input type="number" class="fee-apply-all-input sa-form-input" data-head="' + escapeAttr(h) + '" style="padding:6px; width:90px; font-size:12px;" min="0"></td>';
        });
        applyAllHtml += '</tr>';

        // Build rows
        var rowsHtml = '';
        formClasses.forEach(function(c) {
            rowsHtml += '<tr>';
            rowsHtml += '  <td style="font-weight:600;">' + escapeHTML(c) + '</td>';
            formFeeHeads.forEach(function(h) {
                var val = (formFeeStructure[c] && formFeeStructure[c][h]) || 0;
                rowsHtml += '  <td><input type="number" class="class-fee-input sa-form-input" data-class="' + escapeAttr(c) + '" data-head="' + escapeAttr(h) + '" value="' + val + '" style="padding:6px; width:90px; font-size:12px;" min="0"></td>';
            });
            rowsHtml += '</tr>';
        });

        tbody.innerHTML = applyAllHtml + rowsHtml;
    }

    function renderExtraChargesSection() {
        var container = document.getElementById('sf-charges-list');
        if (!container) return;

        if (formExtraCharges.length === 0) {
            container.innerHTML = '<span style="color:rgba(255,255,255,0.4); font-size:12px;">No extra charges added yet.</span>';
            return;
        }

        var html = '';
        formExtraCharges.forEach(function(item) {
            html += '<div style="display:flex; align-items:center; justify-content:space-between; padding:8px 12px; background:rgba(255,255,255,0.02); border:1px solid rgba(255,255,255,0.06); border-radius:8px; margin-bottom:6px;">';
            html += '  <div><strong style="color:#fff;">' + escapeHTML(item.name) + '</strong> <span style="font-size:11px; color:rgba(255,255,255,0.4);">(' + escapeHTML(item.type) + ')</span></div>';
            html += '  <div style="display:flex; align-items:center; gap:12px;">';
            html += '    <strong style="color:#60a5fa;">₹' + item.amount + '</strong>';
            html += '    <span class="remove-charge-btn" data-id="' + escapeAttr(item.id) + '" style="cursor:pointer; font-size:18px; color:#f87171; font-weight:bold;">&times;</span>';
            html += '  </div>';
            html += '</div>';
        });
        container.innerHTML = html;
        
        container.querySelectorAll('.remove-charge-btn').forEach(function(el) {
            el.addEventListener('click', function() {
                var id = this.getAttribute('data-id');
                formExtraCharges = formExtraCharges.filter(function(item) { return item.id !== id; });
                renderExtraChargesSection();
            });
        });
    }

    // ─── School Modal ───────────────────────────────────

    /**
     * Open the modal for add or edit.
     * @param {string|null} schoolId – null for new school, id for edit
     */
    async function showSchoolModal(schoolId) {
        schoolForm.reset();
        document.getElementById('sf-school-id').value = '';
        currentEditingSchoolId = schoolId || null;
        currentEditingTenantData = null;

        // Reset states
        formClasses = [];
        formSections = {};
        formFeeStructure = {};
        formFeeHeads = ["tuition", "transport", "exam"];
        formExtraCharges = [];
        currentAdminPasswordHash = '';

        // Reset all feature checkboxes - default to ALL CHECKED (New Business Rule: All features ON by default)
        var checkboxes = document.querySelectorAll('#sf-features-grid input[type="checkbox"]');
        checkboxes.forEach(function (cb) { cb.checked = true; });

        document.getElementById('sf-admin-password').placeholder = '••••••••';
        document.getElementById('sf-admin-password').required = true;

        var requestId = ++currentEditRequestId;

        if (schoolId) {
            // Edit mode — populate fields
            var data = loadData();
            var school = findSchoolById(data.schools, schoolId);
            if (!school) {
                showToast('School not found.', 'error');
                return;
            }
            modalTitleText.textContent = 'Edit School';
            document.getElementById('sf-school-id').value = school.school_id;
            document.getElementById('sf-name').value      = school.school_name || '';
            document.getElementById('sf-tagline').value   = school.tagline || '';
            document.getElementById('sf-phone').value     = school.phone || '';
            document.getElementById('sf-email').value     = school.email || '';
            document.getElementById('sf-address').value   = school.address || '';
            document.getElementById('sf-subdomain').value = school.subdomain || '';
            document.getElementById('sf-plan').value      = school.plan || 'Basic';
            document.getElementById('sf-status').value    = school.status || 'Active';
            document.getElementById('sf-renewal').value   = school.renewal_date || '';
            document.getElementById('sf-logo-url').value  = (window.SchoolApp && window.SchoolApp.getLogoUrl) ? (window.SchoolApp.getLogoUrl(school.settings) || school.logo_url || '') : (school.logo_url || (school.settings && (school.settings.logoStorageUrl || school.settings.logoUrl)) || '');

            // Check matching feature toggles if school already has explicit allowed_features
            var features = school.allowed_features;
            if (Array.isArray(features) && features.length > 0) {
                checkboxes.forEach(function (cb) {
                    if (cb.value === 'admin') {
                        cb.checked = true;
                    } else if (cb.value === 'teacher-attendance') {
                        cb.checked = features.indexOf('teachers') !== -1;
                    } else {
                        cb.checked = features.indexOf(cb.value) !== -1;
                    }
                });
            }

            // Show modal IMMEDIATELY so user never waits on blank screen
            modalOverlay.classList.add('active');

            // Show loading placeholder in classes section
            var classesContainer = document.getElementById('sf-classes-container');
            if (classesContainer) {
                classesContainer.innerHTML = '<div style="text-align:center; padding:16px; color:#60a5fa; font-size:13px; font-weight:600;"><span class="material-icons-round" style="animation:spin 1s linear infinite; vertical-align:middle; margin-right:6px;">sync</span> Fetching settings from cloud...</div>';
            }

            // Fetch settings configuration from tenant_data asynchronously
            (async function() {
                var isTimedOut = false;
                var timeoutTimer = setTimeout(function() {
                    isTimedOut = true;
                    if (requestId !== currentEditRequestId) return;
                    if (classesContainer) {
                        classesContainer.innerHTML = '<div style="background:rgba(234,179,8,0.1); border:1px solid rgba(234,179,8,0.3); padding:12px; border-radius:8px; margin-bottom:12px;">' +
                            '<div style="font-weight:700; color:#facc15; font-size:13px; margin-bottom:4px;">⚠️ Taking longer than expected</div>' +
                            '<p style="margin:0 0 8px 0; font-size:12px; color:rgba(255,255,255,0.7);">Cloud storage did not respond within 8 seconds.</p>' +
                            '<button type="button" class="sa-btn sa-btn-secondary sa-btn-xs" id="btn-retry-edit-fetch">🔄 Retry Fetching Settings</button>' +
                            '</div>';
                        var retryBtn = document.getElementById('btn-retry-edit-fetch');
                        if (retryBtn) {
                            retryBtn.addEventListener('click', function() { showSchoolModal(schoolId); });
                        }
                    }
                }, 8000);

                try {
                    const tenantSnap = await getDoc(doc(db, 'tenant_data', schoolId));
                    clearTimeout(timeoutTimer);
                    if (isTimedOut || requestId !== currentEditRequestId) return;

                    if (tenantSnap.exists()) {
                        var tenantData = tenantSnap.data();
                        currentEditingTenantData = tenantData;
                        var s = tenantData.settings || {};
                        
                        document.getElementById('sf-affiliation').value = (s.schoolInfo && s.schoolInfo.affiliation) || '';
                        document.getElementById('sf-udise-code').value = (s.schoolInfo && s.schoolInfo.udiseCode) || '';
                        document.getElementById('sf-admin-username').value = s.adminUsername || (s.settings && s.settings.adminUsername) || '';
                        document.getElementById('sf-admin-password').value = '********'; // masked
                        document.getElementById('sf-admin-password').required = false;
                        document.getElementById('sf-admin-email').value = s.adminEmail || (s.settings && s.settings.adminEmail) || '';
                        
                        currentAdminPasswordHash = s.adminPassword || '';
                        
                        formClasses = s.classes || [];
                        formSections = s.sections || {};
                        // FIX: most live schools still store settings.sections as ONE
                        // flat array shared by every class (e.g. ['A','B','C']) — the
                        // Class Structure editor below (renderClassesSection) assumes a
                        // per-class map ({ class: [...] }) and never handled the flat
                        // array, so opening this modal for such a school crashed with
                        // "sections.forEach is not a function" (e.g. for a class named
                        // "1", formSections["1"] resolved to the array's index-1 element
                        // — a single letter string — and .forEach() on a string throws).
                        // Converting once here gives every existing class the exact same
                        // sections it already had; nothing changes for the school unless
                        // this modal is actually saved.
                        if (Array.isArray(formSections)) {
                            var sharedSections = formSections;
                            formSections = {};
                            formClasses.forEach(function(c) { formSections[c] = sharedSections.slice(); });
                        }
                        formFeeStructure = s.feeStructure || {};
                        formExtraCharges = normalizeExtraCharges(s.extraCharges);
                        
                        // Collect fee head keys
                        var headsSet = new Set(["tuition", "transport", "exam"]);
                        Object.values(formFeeStructure).forEach(function(clsFees) {
                            Object.keys(clsFees).forEach(function(k) {
                                headsSet.add(k);
                            });
                        });
                        formFeeHeads = Array.from(headsSet);

                        renderClassesSection();
                        renderFeesSection();
                        renderExtraChargesSection();

                    } else {
                        // School has no tenant_data (e.g. Dugda School)
                        document.getElementById('sf-admin-username').value = 'admin';
                        document.getElementById('sf-admin-password').value = '';
                        document.getElementById('sf-admin-email').value = school.email || '';

                        formClasses = [];
                        formSections = {};
                        formFeeStructure = {};
                        formExtraCharges = [];
                        renderExtraChargesSection();
                        renderFeesSection();

                        if (classesContainer) {
                            classesContainer.innerHTML = '<div style="background:rgba(234,179,8,0.1); border:1px solid rgba(234,179,8,0.3); padding:16px; border-radius:8px; margin-bottom:12px;">' +
                                '<div style="font-weight:700; color:#facc15; font-size:14px; margin-bottom:4px;">⚠️ Missing Cloud Configuration</div>' +
                                '<p style="margin:0 0 12px 0; color:rgba(255,255,255,0.8); font-size:13px;">This school has no ERP tenant settings configured in Firestore yet.</p>' +
                                '<button type="button" class="sa-btn sa-btn-primary sa-btn-sm" id="btn-init-default-settings" style="display:inline-flex; align-items:center; gap:6px;">' +
                                '<span class="material-icons-round" style="font-size:16px;">auto_fix_high</span> Initialize Default Settings</button>' +
                                '</div>';

                            var initBtn = document.getElementById('btn-init-default-settings');
                            if (initBtn) {
                                initBtn.addEventListener('click', function() {
                                    formClasses = ["Nursery", "LKG", "UKG", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10"];
                                    formSections = {};
                                    formFeeStructure = {};
                                    formClasses.forEach(function(c) {
                                        formSections[c] = ["A"];
                                        formFeeStructure[c] = { tuition: 500, transport: 0, exam: 100 };
                                    });
                                    formFeeHeads = ["tuition", "transport", "exam"];
                                    renderClassesSection();
                                    renderFeesSection();
                                    showToast('Default settings initialized! Review and save.', 'info');
                                });
                            }
                        }
                    }
                } catch(e) {
                    clearTimeout(timeoutTimer);
                    if (requestId !== currentEditRequestId) return;
                    console.error('Failed to load school settings from tenant_data:', e);
                    if (classesContainer) {
                        classesContainer.innerHTML = '<div style="background:rgba(239,68,68,0.1); border:1px solid rgba(239,68,68,0.3); padding:12px; border-radius:8px;">' +
                            '<div style="font-weight:700; color:#f87171; font-size:13px; margin-bottom:4px;">Failed to load cloud settings</div>' +
                            '<p style="margin:0 0 8px 0; font-size:12px; color:rgba(255,255,255,0.7);">' + escapeHTML(e.message || 'Cloud Firestore error') + '</p>' +
                            '<button type="button" class="sa-btn sa-btn-secondary sa-btn-xs" id="btn-retry-edit-error">🔄 Retry Loading Settings</button>' +
                            '</div>';
                        var retryBtn = document.getElementById('btn-retry-edit-error');
                        if (retryBtn) {
                            retryBtn.addEventListener('click', function() { showSchoolModal(schoolId); });
                        }
                    }
                }
            })();

        } else {
            modalTitleText.textContent = 'Onboard New School';
            // Default: check first 4 features
            var defaults = ['students', 'teachers', 'attendance', 'fees'];
            checkboxes.forEach(function (cb) {
                if (cb.value === 'admin') {
                    cb.checked = true;
                } else if (cb.value === 'teacher-attendance') {
                    cb.checked = true; // since 'teachers' is checked by default
                } else {
                    cb.checked = defaults.indexOf(cb.value) !== -1;
                }
            });
            
            document.getElementById('sf-admin-username').value = 'admin';
            document.getElementById('sf-admin-password').value = '';
            document.getElementById('sf-admin-email').value = '';
            document.getElementById('sf-affiliation').value = '';
            document.getElementById('sf-udise-code').value = '';

            renderClassesSection();
            renderFeesSection();
            renderExtraChargesSection();

            modalOverlay.classList.add('active');
        }

        setTimeout(function () {
            document.getElementById('sf-name').focus();
        }, 150);
    }


    /** Save (create or update) school from modal form. */
    async function saveSchool() {
        var name      = document.getElementById('sf-name').value.trim();
        var email     = document.getElementById('sf-email').value.trim();
        var subdomain = document.getElementById('sf-subdomain').value.trim();

        // Validation
        if (!name) { showToast('School name is required.', 'error'); return; }
        if (!email) { showToast('Email is required.', 'error'); return; }
        if (!subdomain) { showToast('Subdomain is required.', 'error'); return; }

        // Validate subdomain format
        if (!/^[a-z0-9][a-z0-9\-]*[a-z0-9]$/.test(subdomain) && subdomain.length > 1) {
            showToast('Subdomain must be lowercase letters, numbers, and hyphens only.', 'error');
            return;
        }

        // Section 2 validation
        var adminUsername = document.getElementById('sf-admin-username').value.trim();
        var adminPasswordInput = document.getElementById('sf-admin-password').value;
        var adminEmail = document.getElementById('sf-admin-email').value.trim();

        if (!adminUsername) { showToast('Admin Username is required.', 'error'); return; }
        if (!adminEmail) { showToast('Admin Email is required.', 'error'); return; }

        var classes = formClasses;
        if (!classes || classes.length === 0) {
            showError('Please configure at least one class before creating this school. Classes cannot be empty.');
            return; // block creation
        }

        await ensureDataLoaded();
        var data = loadData();
        var schoolId = document.getElementById('sf-school-id').value;
        var isEdit = !!schoolId;

        var adminPasswordHashed = currentAdminPasswordHash;
        if (adminPasswordInput && adminPasswordInput !== '********') {
            if (window.AuthUtils && window.AuthUtils.hashPassword) {
                adminPasswordHashed = await window.AuthUtils.hashPassword(adminPasswordInput);
            } else {
                console.error('AuthUtils.hashPassword not loaded. Saving plain text.');
                adminPasswordHashed = adminPasswordInput;
            }
        } else if (!isEdit && !adminPasswordInput) {
            showToast('Admin password is required for onboarding.', 'error');
            return;
        }

        // Gather selected features
        var selectedFeatures = ['dashboard', 'admin']; // always include dashboard and admin
        var checkboxes = document.querySelectorAll('#sf-features-grid input[type="checkbox"]');
        checkboxes.forEach(function (cb) {
            if (cb.checked || cb.value === 'admin') {
                selectedFeatures.push(cb.value);
            }
        });

        // Enforce dependencies before saving (saving-side validation)
        var dependencies = {
            'print_receipt': ['fees'],
            'fee_ledger': ['fees'],
            'attendance': ['students'],
            'exams': ['students'],
            'promotion': ['students', 'exams'],
            'teacher-attendance': ['teachers'],
            'timetable': ['teachers'],
            'report_cards': ['exams']
        };

        var validatedFeatures = ['dashboard', 'admin'];
        if (selectedFeatures.indexOf('teachers') !== -1) {
            validatedFeatures.push('teacher-attendance');
        }

        selectedFeatures.forEach(function(f) {
            if (f === 'dashboard' || f === 'admin' || f === 'teacher-attendance') return;
            var parents = dependencies[f];
            var allParentsMet = true;
            if (parents) {
                parents.forEach(function(p) {
                    if (selectedFeatures.indexOf(p) === -1) {
                        allParentsMet = false;
                    }
                });
            }
            if (allParentsMet) {
                validatedFeatures.push(f);
            }
        });

        selectedFeatures = validatedFeatures;
        selectedFeatures.push('help'); // always include help
        selectedFeatures = selectedFeatures.filter(function (v, i, a) { return a.indexOf(v) === i; });

        var tagline = document.getElementById('sf-tagline').value.trim();
        var phone = document.getElementById('sf-phone').value.trim();
        var address = document.getElementById('sf-address').value.trim();
        var plan = document.getElementById('sf-plan').value;
        var status = document.getElementById('sf-status').value;
        var renewal = document.getElementById('sf-renewal').value || '';
        var logoUrl = document.getElementById('sf-logo-url').value.trim();
        var affiliation = document.getElementById('sf-affiliation').value.trim();
        var udiseCode = document.getElementById('sf-udise-code').value.trim();

        if (isEdit) {
            // Update existing school
            var idx = -1;
            for (var i = 0; i < data.schools.length; i++) {
                if (data.schools[i].school_id === schoolId) { idx = i; break; }
            }
            if (idx === -1) { showToast('School not found for update.', 'error'); return; }

            data.schools[idx].school_name       = name;
            data.schools[idx].tagline            = tagline;
            data.schools[idx].phone              = phone;
            data.schools[idx].email              = email;
            data.schools[idx].address            = address;
            data.schools[idx].subdomain          = subdomain;
            data.schools[idx].plan               = plan;
            data.schools[idx].status             = status;
            data.schools[idx].renewal_date       = renewal;
            data.schools[idx].logo_url           = logoUrl;
            data.schools[idx].allowed_features   = selectedFeatures;
            var existingSchoolSettings = data.schools[idx].settings || {};
            var existingSchoolInfoMeta = existingSchoolSettings.schoolInfo || {};
            data.schools[idx].settings           = Object.assign({}, existingSchoolSettings, {
                schoolInfo: Object.assign({}, existingSchoolInfoMeta, {
                    name: name, tagline: tagline, logoUrl: logoUrl, phone: phone, email: email, address: address, affiliation: affiliation, udiseCode: udiseCode
                }),
                // Also write the FLAT fields — the School Admin Settings page
                // (admin.js) reads/writes settings.schoolName / .phone / etc
                // directly, not settings.schoolInfo.*. Without these, a newly
                // onboarded school's Settings form shows blank until the admin
                // manually retypes everything already entered here.
                schoolName: name,
                tagline: tagline,
                phone: phone,
                email: email,
                address: address,
                affiliation: affiliation,
                udiseCode: udiseCode,
                classes: formClasses,
                sections: formSections,
                feeStructure: formFeeStructure,
                extraCharges: formExtraCharges,
                setupCompletedBySuperAdmin: true,
                clientCanEdit: true,
                theme: existingSchoolSettings.theme || 'dark',
                attendanceTime: existingSchoolSettings.attendanceTime || '09:00',
                academicYear: existingSchoolSettings.academicYear || getCurrentAcademicYear()
            });

            if (existingSchoolSettings.credentialsIsolated === true) {
                data.schools[idx].settings.credentialsIsolated = true;
            }

            delete data.schools[idx].adminPassword;
            if (data.schools[idx].settings) {
                delete data.schools[idx].settings.adminPassword;
            }

            saveData(data);
            try {
                // Save to metadata collection
                await setDoc(doc(db, 'schools', schoolId), data.schools[idx], { merge: true });
                
                // Fetch existing tenant data
                const tenantRef = doc(db, 'tenant_data', schoolId);
                const tenantSnap = await getDoc(tenantRef);
                if (!tenantSnap.exists()) {
                    throw new Error('Integrity check failed: Tenant document for "' + schoolId + '" does not exist in Firestore. Aborting update to prevent accidental data loss.');
                }
                var existingTenantData = tenantSnap.data();

                // Server-side credential management (PART A):
                // If super admin modified admin password, route securely through server endpoint
                if (adminPasswordInput && adminPasswordInput !== '********') {
                    var idToken = (auth.currentUser && typeof auth.currentUser.getIdToken === 'function') ? await auth.currentUser.getIdToken() : '';
                    var credRes = await fetch('/api/manage-credentials', {
                        method: 'POST',
                        headers: {
                            'Content-Type': 'application/json',
                            'Authorization': 'Bearer ' + idToken
                        },
                        body: JSON.stringify({
                            idToken: idToken,
                            schoolId: schoolId,
                            action: 'set-admin-password',
                            newPassword: adminPasswordInput,
                            adminUsername: adminUsername
                        })
                    });
                    var credData = await credRes.json();
                    if (!credRes.ok || !credData.success) {
                        throw new Error(credData.error || 'Server rejected credential update.');
                    }
                }

                // Merge schoolInfo fields into existing schoolInfo so nested properties survive
                var existingSchoolInfo = (existingTenantData.settings && existingTenantData.settings.schoolInfo) || {};
                var isV2School = existingTenantData.settings && existingTenantData.settings.storageVersion >= 2;
                var existingBase64Logo = existingTenantData.settings && typeof existingTenantData.settings.logoUrl === 'string' && existingTenantData.settings.logoUrl.startsWith('data:');

                var mergedSchoolInfo = Object.assign({}, existingSchoolInfo, {
                    name: name,
                    tagline: tagline,
                    logoUrl: (isV2School && existingBase64Logo && logoUrl.startsWith('http')) ? existingTenantData.settings.logoUrl : logoUrl,
                    phone: phone,
                    email: email,
                    address: address,
                    affiliation: affiliation,
                    udiseCode: udiseCode
                });
                if (isV2School && logoUrl.startsWith('http')) {
                    mergedSchoolInfo.logoStorageUrl = logoUrl;
                }

                // Update settings using DOT-PATH updates — NEVER replace the settings map,
                // so all other settings keys survive untouched (credentialsIsolated, geofence,
                // customFieldDefinitions, report card config, fee reminder config, accounts keys, etc.)
                var updatePayload = {
                    'settings.schoolInfo': mergedSchoolInfo,
                    'settings.schoolName': name,
                    'settings.tagline': tagline,
                    'settings.logoUrl': logoUrl,
                    'settings.phone': phone,
                    'settings.email': email,
                    'settings.address': address,
                    'settings.affiliation': affiliation,
                    'settings.udiseCode': udiseCode,
                    'settings.adminUsername': adminUsername,
                    'settings.adminEmail': adminEmail,
                    'settings.classes': formClasses,
                    'settings.sections': formSections,
                    'settings.feeStructure': formFeeStructure,
                    'settings.extraCharges': formExtraCharges,
                    'settings.setupCompletedBySuperAdmin': true,
                    'settings.clientCanEdit': true
                };

                // Compatibility / fallback settings
                if (existingTenantData.settings && existingTenantData.settings.theme) {
                    updatePayload['settings.theme'] = existingTenantData.settings.theme;
                } else {
                    updatePayload['settings.theme'] = 'dark';
                }
                if (existingTenantData.settings && existingTenantData.settings.attendanceTime) {
                    updatePayload['settings.attendanceTime'] = existingTenantData.settings.attendanceTime;
                } else {
                    updatePayload['settings.attendanceTime'] = '09:00';
                }
                if (existingTenantData.settings && existingTenantData.settings.academicYear) {
                    updatePayload['settings.academicYear'] = existingTenantData.settings.academicYear;
                } else {
                    updatePayload['settings.academicYear'] = getCurrentAcademicYear();
                }

                // Guard: if existing settings.credentialsIsolated === true, the save must keep it true (defence in depth)
                if (existingTenantData.settings && existingTenantData.settings.credentialsIsolated === true) {
                    updatePayload['settings.credentialsIsolated'] = true;
                }

                // Preserve restructured flag
                if (existingTenantData.restructured || (existingTenantData.settings && existingTenantData.settings.restructured !== false)) {
                    updatePayload.restructured = true;
                    updatePayload['settings.restructured'] = true;
                }

                await updateDoc(tenantRef, updatePayload);

            } catch(e) {
                console.error('Failed to update school/tenant settings in Firestore:', e);
            }
            closeModal();
            renderDashboard();
            showToast('School "' + name + '" updated successfully!', 'success');
        } else {
            // Check for duplicate subdomain
            var duplicate = false;
            data.schools.forEach(function (s) {
                if (s.subdomain === subdomain) duplicate = true;
            });
            if (duplicate) {
                showToast('A school with subdomain "' + subdomain + '" already exists.', 'error');
                return;
            }

            // Create new school metadata
            var newSchoolId = generateSchoolId(subdomain);
            var newSchool = {
                school_id:        newSchoolId,
                school_name:      name,
                tagline:          tagline,
                phone:            phone,
                email:            email,
                address:          address,
                subdomain:        subdomain,
                plan:             plan,
                status:           status,
                storage_used:     '',
                renewal_date:     renewal,
                last_login:       'Never',
                logo_url:         logoUrl,
                allowed_features: selectedFeatures,
                settings: {
                    schoolInfo: { name: name, tagline: tagline, logoUrl: logoUrl, phone: phone, email: email, address: address, affiliation: affiliation, udiseCode: udiseCode },
                // Also write the FLAT fields — the School Admin Settings page
                // (admin.js) reads/writes settings.schoolName / .phone / etc
                // directly, not settings.schoolInfo.*. Without these, a newly
                // onboarded school's Settings form shows blank until the admin
                // manually retypes everything already entered here.
                schoolName: name,
                tagline: tagline,
                phone: phone,
                email: email,
                address: address,
                affiliation: affiliation,
                udiseCode: udiseCode,
                    classes: formClasses,
                    sections: formSections,
                    feeStructure: formFeeStructure,
                    extraCharges: formExtraCharges,
                    setupCompletedBySuperAdmin: true,
                    clientCanEdit: true,
                    theme: 'dark',
                    attendanceTime: '09:00',
                    academicYear: getCurrentAcademicYear(),
                    credentialsIsolated: true,
                    restructured: true,
                    storageVersion: 2,
                    studentsMigrated: true,
                    studentsDualWrite: false
                },
                restructured: true
            };

            // Save fresh settings in tenant_data (merge: false)
            var legacyFeeStructures = {};
            if (formFeeStructure) {
                Object.keys(formFeeStructure).forEach(function(c) {
                    var clsFees = formFeeStructure[c] || {};
                    var legacyFees = {};
                    Object.keys(clsFees).forEach(function(k) {
                        var legacyKey = k;
                        if (k === 'tuition') legacyKey = 'fh_tuition';
                        else if (k === 'transport') legacyKey = 'fh_transport';
                        else if (k === 'exam') legacyKey = 'fh_exam';
                        else if (k === 'fine') legacyKey = 'fh_fine';
                        else if (k === 'annual') legacyKey = 'fh_annual';
                        else if (!k.startsWith('fh_')) legacyKey = 'fh_' + k;
                        legacyFees[legacyKey] = clsFees[k];
                    });
                    legacyFeeStructures[c] = legacyFees;
                });
            }

            var tenantData = {
                settings: {
                    schoolInfo: { name: name, tagline: tagline, logoUrl: logoUrl, phone: phone, email: email, address: address, affiliation: affiliation, udiseCode: udiseCode },
                    logoUrl: logoUrl,
                    schoolName: name,
                    tagline: tagline,
                    phone: phone,
                    email: email,
                    address: address,
                    affiliation: affiliation,
                    udiseCode: udiseCode,
                    adminUsername: adminUsername,
                    // Security: NEVER write adminPassword into root tenant_data!
                    adminEmail: adminEmail,
                    classes: formClasses,
                    sections: formSections,
                    feeStructure: formFeeStructure,
                    extraCharges: formExtraCharges,
                    setupCompletedBySuperAdmin: true,
                    clientCanEdit: true,
                    theme: 'dark',
                    attendanceTime: '09:00',
                    academicYear: getCurrentAcademicYear(),
                    credentialsIsolated: true,
                    restructured: true,
                    storageVersion: 2,
                    studentsMigrated: true,
                    studentsDualWrite: false
                },
                restructured: true,
                students: [],
                teachers: [],
                attendance: [],
                fees: [],
                feeHeads: [
                    { id: 'fh_tuition', name: 'Tuition Fee' },
                    { id: 'fh_transport', name: 'Transport Fee' },
                    { id: 'fh_exam', name: 'Examination Fee' },
                    { id: 'fh_fine', name: 'Late Fee / Fine' },
                    { id: 'fh_annual', name: 'Annual Development Fee' }
                ],
                feeStructures: legacyFeeStructures,
                exams: [],
                marks: [],
                timetable: {},
                subjectMapping: {},
                lastAutomatedFeeRun: ""
            };

            try {
                // Pre-onboarding collision check: Ensure newSchoolId does not already exist in Firestore
                const existingTenantCheck = await getDoc(doc(db, 'tenant_data', newSchoolId));
                if (existingTenantCheck.exists()) {
                    throw new Error('Safety collision check failed: School ID "' + newSchoolId + '" already exists in Firestore! Cannot overwrite an existing school.');
                }

                // ATOMIC ONBOARDING: Commit both schools and tenant_data in a single atomic batch
                var batch = writeBatch(db);
                batch.set(doc(db, 'schools', newSchoolId), newSchool);
                batch.set(doc(db, 'tenant_data', newSchoolId), tenantData);
                await batch.commit();

                // Server-side credential isolation (PART A):
                // Write admin hash ONLY to tenant_data/{id}/private/credentials via verified server endpoint
                var idToken = (auth.currentUser && typeof auth.currentUser.getIdToken === 'function') ? await auth.currentUser.getIdToken() : '';
                var credRes = await fetch('/api/manage-credentials', {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'Authorization': 'Bearer ' + idToken
                    },
                    body: JSON.stringify({
                        idToken: idToken,
                        schoolId: newSchoolId,
                        action: 'set-admin-password',
                        newPassword: adminPasswordInput,
                        adminUsername: adminUsername
                    })
                });
                var credResult = await credRes.json();
                if (!credRes.ok || !credResult.success) {
                    console.error('Failed to set isolated admin credentials on server:', credResult);
                    showToast('School created, but admin password setup failed: ' + (credResult.error || 'Server error'), 'error');
                    return;
                }

                // Only update in-memory state after successful atomic commit!
                data.schools.push(newSchool);
                saveData(data);

            } catch(e) {
                console.error('Failed to atomically onboard school to Firestore:', e);
                showToast('Failed to onboard school to Firestore: ' + (e.message || e), 'error');
                return;
            }
            closeModal();
            renderDashboard();
            showToast('School "' + name + '" onboarded successfully!', 'success');
        }
    }


    // ─── Tenant Actions ─────────────────────────────────

    /** Toggle a school's status between Active and Paused. */
    async function toggleSchoolStatus(schoolId) {
        await ensureDataLoaded();
        var data = loadData();
        var school = findSchoolById(data.schools, schoolId);
        if (!school) { showToast('School not found.', 'error'); return; }

        var oldStatus = school.status;
        school.status = (oldStatus === 'Active') ? 'Paused' : 'Active';

        saveData(data);
        try {
            await updateDoc(doc(db, 'schools', schoolId), { status: school.status });
        } catch(e) {
            console.error('Failed to toggle school status in Firestore:', e);
        }
        renderDashboard();

        if (school.status === 'Active') {
            showToast('"' + school.school_name + '" has been resumed.', 'success');
        } else {
            showToast('"' + school.school_name + '" has been paused.', 'warning');
        }
    }

    /**
     * Impersonate a school by saving context to localStorage and redirecting.
     * @param {string} schoolId
     * @param {string} role – 'admin' or 'teacher'
     */
    function impersonateSchool(schoolId, role) {
        if (!auth.currentUser || auth.currentUser.uid !== SUPER_ADMIN_UID) {
            showToast('You must be authenticated as Super Admin to impersonate.', 'error');
            return;
        }
        var data = loadData();
        var school = findSchoolById(data.schools, schoolId);
        if (!school) { showToast('School not found.', 'error'); return; }

        if (school.status === 'Paused') {
            showToast('Cannot impersonate a paused school. Resume it first.', 'error');
            return;
        }

        if (school.archived) {
            showToast('Cannot impersonate an archived school. Restore it first.', 'error');
            return;
        }

        sessionStorage.setItem('impersonate_school_id', schoolId);
        sessionStorage.setItem('impersonate_role', role);
        sessionStorage.setItem('isImpersonating', 'true');
        localStorage.removeItem('impersonate_school_id');
        localStorage.removeItem('impersonate_role');

        showToast('Redirecting as ' + role + ' of "' + school.school_name + '"…', 'info');

        setTimeout(function () {
            var searchParams = new URLSearchParams(window.location.search);
            searchParams.set('impersonate_school_id', schoolId);
            searchParams.set('impersonate_role', role);
            var ep = (typeof window !== 'undefined' && window.__EMULATOR_PORT__);
            var ap = (typeof window !== 'undefined' && window.__AUTH_EMULATOR_PORT__);
            if (ep && !searchParams.has('emulator_port')) searchParams.set('emulator_port', ep);
            if (ap && !searchParams.has('auth_emulator_port')) searchParams.set('auth_emulator_port', ap);
            window.location.href = window.location.origin + '/index.html?' + searchParams.toString();
        }, 800);
    }


    // ─── UI Helpers ─────────────────────────────────────

    /**
     * Show a toast notification.
     * @param {string} msg – message text
     * @param {string} type – 'success', 'error', 'info', 'warning'
     */
    function showToast(msg, type) {
        type = type || 'info';
        var iconMap = {
            success: 'check_circle',
            error:   'error',
            info:    'info',
            warning: 'warning'
        };
        var toast = document.createElement('div');
        toast.className = 'sa-toast toast-' + type;
        toast.innerHTML = '<span class="material-icons-round" style="font-size:1.1rem">' +
            (iconMap[type] || 'info') + '</span>' + escapeHTML(msg);
        toastContainer.appendChild(toast);

        // Auto-remove
        setTimeout(function () {
            toast.style.animation = 'toastOut 0.3s ease-out forwards';
            setTimeout(function () {
                if (toast.parentNode) toast.parentNode.removeChild(toast);
            }, 300);
        }, 3500);
    }

    function showError(msg) {
        showToast(msg, 'error');
    }

    /** Close the modal. */
    function closeModal() {
        modalOverlay.classList.remove('active');
    }

    /** Toggle expandable detail row. */
    function toggleExpandRow(schoolId) {
        var expandRow = document.querySelector('.sa-expand-row[data-expand-for="' + schoolId + '"]');
        var mainRow   = document.querySelector('.sa-school-row[data-school-id="' + schoolId + '"]');
        if (!expandRow) return;

        var isOpen = expandRow.classList.contains('open');

        // Close all open rows first
        document.querySelectorAll('.sa-expand-row.open').forEach(function (r) {
            r.classList.remove('open');
        });
        document.querySelectorAll('.sa-school-row.expanded').forEach(function (r) {
            r.classList.remove('expanded');
        });

        // Toggle the clicked one
        if (!isOpen) {
            expandRow.classList.add('open');
            if (mainRow) mainRow.classList.add('expanded');
        }
    }


    // ─── Utility Functions ──────────────────────────────

    function escapeHTML(str) {
        if (str === null || str === undefined) return '';
        var div = document.createElement('div');
        div.appendChild(document.createTextNode(String(str)));
        return div.innerHTML;
    }

    function escapeAttr(str) {
        if (str === null || str === undefined) return '';
        return String(str).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&#39;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    }

    function findSchoolById(schools, id) {
        for (var i = 0; i < schools.length; i++) {
            if (schools[i].school_id === id) return schools[i];
        }
        return null;
    }

    function generateSchoolId(subdomain) {
        var slug = subdomain.replace(/[^a-z0-9]/g, '_');
        return slug + '_' + Date.now().toString(36);
    }

    // ─── Sales Activity Monitor Modal ───────────────────
    var activityModal    = document.getElementById('sa-activity-modal-overlay');
    var activityClose    = document.getElementById('sa-activity-modal-close');
    var activityCloseBtn = document.getElementById('sa-activity-modal-close-btn');

    function openActivityModal() {
        renderActivityLogs();
        if (activityModal) activityModal.classList.add('active');
    }

    function closeActivityModal() {
        if (activityModal) activityModal.classList.remove('active');
    }

    function renderActivityLogs() {
        var data = loadData();
        var schools = (data.schools || []).filter(function (s) { return s.archived !== true && s.is_test !== true; });
        var realLogs = filterMockAuditLogEntries(data.audit_logs || []);
        var logsContainer = document.getElementById('sa-activity-logs');
        if (!logsContainer) return;

        var itemsHtml = [];

        // Real pulse alerts for At-risk / Slowing schools
        schools.forEach(function (school) {
            var p = getSchoolPulse(school);
            if (!p) return;
            if (p.health === 'at_risk' || p.health === 'slowing') {
                itemsHtml.push(
                    '<div class="sa-activity-item">' +
                        '<span class="sa-activity-tag ' + (p.health === 'at_risk' ? 'sa-tag-warning' : 'sa-tag-churn') + '">' + escapeHTML(p.healthLabel || p.health) + '</span>' +
                        '<div style="font-size:13px; font-weight:600; line-height:1.4; color: inherit;">' + escapeHTML(school.school_name + ': ' + (p.whatStopped || 'Activity slowing')) + '</div>' +
                        '<span class="sa-activity-time">' + escapeHTML(formatDaysAgoText(p.daysSinceLastActivity, p.lastActivityAt)) + '</span>' +
                    '</div>'
                );
            }
        });

        // Real audit log entries (filtered of mock seeds)
        realLogs.slice(0, 20).forEach(function (log) {
            itemsHtml.push(
                '<div class="sa-activity-item">' +
                    '<span class="sa-activity-tag sa-tag-activity">' + escapeHTML(log.actor || 'System') + '</span>' +
                    '<div style="font-size:13px; font-weight:600; line-height:1.4; color: inherit;">' + escapeHTML((log.school_id ? '[' + log.school_id + '] ' : '') + (log.action || 'Activity')) + '</div>' +
                    '<span class="sa-activity-time">' + escapeHTML(log.timestamp || '') + '</span>' +
                '</div>'
            );
        });

        if (itemsHtml.length === 0) {
            logsContainer.innerHTML = '<div style="text-align:center; padding: 24px; color:rgba(255,255,255,0.4)">No real activity alerts or logs yet.</div>';
        } else {
            logsContainer.innerHTML = itemsHtml.join('');
        }
    }

    // ─── Event Listeners ────────────────────────────────

    document.addEventListener('DOMContentLoaded', async function () {
        // Load theme preference
        var theme = localStorage.getItem('sa_theme') || 'dark';
        if (theme === 'light') {
            document.body.classList.add('sa-light-theme');
            var themeIcon = document.getElementById('sa-theme-icon');
            if (themeIcon) themeIcon.textContent = 'dark_mode';
        }

        // Theme toggle listener
        var themeToggle = document.getElementById('sa-theme-toggle');
        if (themeToggle) {
            themeToggle.addEventListener('click', function () {
                var isLight = document.body.classList.toggle('sa-light-theme');
                var themeIcon = document.getElementById('sa-theme-icon');
                if (themeIcon) {
                    themeIcon.textContent = isLight ? 'dark_mode' : 'light_mode';
                }
                localStorage.setItem('sa_theme', isLight ? 'light' : 'dark');
                showToast('Theme switched to ' + (isLight ? 'Light' : 'Dark') + ' mode.', 'info');
            });
        }

        // Global Sidebar Nav Tab switching
        if (sidebarNav) {
            sidebarNav.addEventListener('click', function (e) {
                var item = e.target.closest('.sa-nav-item');
                if (!item) return;

                e.preventDefault();

                // Toggle active sidebar link styling
                document.querySelectorAll('.sa-nav-item').forEach(function (link) {
                    link.classList.remove('active');
                });
                item.classList.add('active');

                // Toggle active page panel
                var targetTab = item.getAttribute('data-tab');
                tabPages.forEach(function (page) {
                    if (page.id === 'tab-' + targetTab) {
                        page.classList.add('active');
                    } else {
                        page.classList.remove('active');
                    }
                });

                // Auto close mobile drawer on tab navigation
                if (sidebar) sidebar.classList.remove('mobile-open');
                if (sidebarOverlay) sidebarOverlay.classList.remove('active');

                // Load active tab data
                if (targetTab === 'recovery') {
                    renderRecoveryCenter();
                } else if (targetTab === 'tickets') {
                    renderSupportTickets();
                } else if (targetTab === 'dashboard') {
                    renderDashboard();
                } else if (targetTab === 'leads') {
                    renderLeadsTab();
                } else if (targetTab === 'partners') {
                    renderPartnersTab();
                } else if (targetTab === 'archived') {
                    renderArchivedSchools();
                } else if (targetTab === 'billing') {
                    renderBillingTab();
                } else if (targetTab === 'registrations') {
                    renderRegistrationsTab();
                } else if (targetTab === 'storage') {
                    renderStorageHealthTab();
                }
            });
        }

        // Mobile Sidebar Drawer Toggle
        var mobileToggleBtn = document.getElementById('sa-mobile-toggle');
        var sidebarOverlay = document.getElementById('sa-sidebar-overlay');
        var sidebar = document.querySelector('.sa-sidebar');

        if (mobileToggleBtn && sidebar) {
            mobileToggleBtn.addEventListener('click', function () {
                sidebar.classList.toggle('mobile-open');
                if (sidebarOverlay) sidebarOverlay.classList.toggle('active');
            });
        }
        if (sidebarOverlay && sidebar) {
            sidebarOverlay.addEventListener('click', function () {
                sidebar.classList.remove('mobile-open');
                sidebarOverlay.classList.remove('active');
            });
        }

        // Recovery Center Table events (⚡ 1-Click Restore)
        if (recoveryTbody) {
            recoveryTbody.addEventListener('click', function (e) {
                var btn = e.target.closest('.btn-restore');
                if (btn) {
                    var itemId = btn.getAttribute('data-item-id');
                    if (itemId) restoreTrashItem(itemId);
                }
            });
        }

        // Support Tickets Table events (Quick Reply)
        if (ticketsTbody) {
            ticketsTbody.addEventListener('click', function (e) {
                var btn = e.target.closest('.btn-reply');
                if (btn) {
                    var ticketId = btn.getAttribute('data-ticket-id');
                    if (ticketId) quickReplyTicket(ticketId);
                }
            });
        }

        // School Profile Modal events
        if (profileModalClose) profileModalClose.addEventListener('click', closeSchoolProfileModal);
        if (profileModalCloseBtn) profileModalCloseBtn.addEventListener('click', closeSchoolProfileModal);
        if (profileModalOverlay) {
            profileModalOverlay.addEventListener('click', function (e) {
                if (e.target === profileModalOverlay) closeSchoolProfileModal();
            });
        }

        // Inner profile tabs switcher
        var profileTabsContainer = document.querySelector('.sa-profile-tabs');
        if (profileTabsContainer) {
            profileTabsContainer.addEventListener('click', function (e) {
                var btn = e.target.closest('.sa-profile-tab-btn');
                if (btn) {
                    var tabName = btn.getAttribute('data-profile-tab');
                    switchProfileModalTab(tabName);
                }
            });
        }

        // Click metrics to filter OR open activity monitor
        metricsGrid.addEventListener('click', function (e) {
            var card = e.target.closest('.sa-metric-card');
            if (card) {
                if (card.classList.contains('mc-monitor')) {
                    openActivityModal();
                } else {
                    var hFilter = card.getAttribute('data-health-filter');
                    if (hFilter) {
                        state.healthFilter = (state.healthFilter === hFilter && hFilter !== 'all') ? 'all' : hFilter;
                        renderDashboard();
                    }
                }
            }
        });

        // Show test schools toggle & Refresh pulse button
        var toggleShowTestEl = document.getElementById('sa-toggle-show-test');
        if (toggleShowTestEl) {
            toggleShowTestEl.addEventListener('change', function () {
                state.showTestSchools = !!this.checked;
                renderDashboard();
            });
        }
        var btnRefreshPulse = document.getElementById('sa-btn-refresh-pulse');
        if (btnRefreshPulse) {
            btnRefreshPulse.addEventListener('click', function () {
                fetchPulseData(true);
            });
        }

        // Table sortable headers
        document.querySelectorAll('.sa-sortable-th').forEach(function (th) {
            th.addEventListener('click', function () {
                var sortKey = th.getAttribute('data-sort');
                if (!sortKey) return;
                if (state.sortBy === sortKey) {
                    state.sortDir = state.sortDir === 'asc' ? 'desc' : 'asc';
                } else {
                    state.sortBy = sortKey;
                    state.sortDir = (sortKey === 'school_name' || sortKey === 'health') ? 'asc' : 'desc';
                }
                renderDashboard();
            });
        });

        // Call Today panel delegation (copy phone/msg & inspect drawer)
        var callTodayPanel = document.getElementById('sa-call-today-panel');
        if (callTodayPanel) {
            callTodayPanel.addEventListener('click', function (e) {
                var copyBtn = e.target.closest('.sa-copy-btn');
                if (copyBtn) {
                    var txt = copyBtn.getAttribute('data-copy-text') || '';
                    if (txt && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
                        navigator.clipboard.writeText(txt).then(function () {
                            showToast('Copied to clipboard.', 'success');
                        }).catch(function () {
                            showToast('Copy failed — please select and copy manually.', 'warning');
                        });
                    }
                    return;
                }
                var inspectLink = e.target.closest('.sa-call-inspect');
                if (inspectLink) {
                    e.preventDefault();
                    var sid = inspectLink.getAttribute('data-school-id');
                    if (sid) openSchoolPulseDrawer(sid);
                }
            });
        }

        // Slide-over Pulse Drawer events
        var drawerOverlay = document.getElementById('sa-pulse-drawer-overlay');
        var drawerClose = document.getElementById('sa-drawer-close');
        var drawerOpenProfile = document.getElementById('sa-drawer-open-profile');
        if (drawerClose) drawerClose.addEventListener('click', closeSchoolPulseDrawer);
        if (drawerOverlay) {
            drawerOverlay.addEventListener('click', function (e) {
                if (e.target === drawerOverlay) closeSchoolPulseDrawer();
                var tBtn = e.target.closest('#sa-drawer-toggle-test');
                if (tBtn) {
                    var tid = tBtn.getAttribute('data-school-id');
                    if (tid) toggleSchoolTestFlag(tid).then(function () { openSchoolPulseDrawer(tid); });
                }
            });
        }
        if (drawerOpenProfile) {
            drawerOpenProfile.addEventListener('click', function () {
                var sid = currentDrawerSchoolId;
                closeSchoolPulseDrawer();
                if (sid) openSchoolProfileModal(sid);
            });
        }

        // Funnel click filter
        var funnelBar = document.getElementById('sa-funnel-bar');
        if (funnelBar) {
            funnelBar.addEventListener('click', function (e) {
                var step = e.target.closest('.sa-funnel-step');
                if (!step) return;
                var stKey = step.getAttribute('data-stage-filter');
                if (!stKey) return;
                state.stageFilter = (state.stageFilter === stKey) ? 'all' : stKey;
                renderDashboard();
            });
        }

        // Dashboard Today's Follow-ups delegation
        var followupsPanel = document.getElementById('sa-followups-panel');
        if (followupsPanel) {
            followupsPanel.addEventListener('click', function (e) {
                var copyBtn = e.target.closest('.sa-copy-btn');
                if (copyBtn) {
                    var txt = copyBtn.getAttribute('data-copy-text') || '';
                    if (txt && navigator.clipboard) navigator.clipboard.writeText(txt).then(function () { showToast('Phone copied.', 'success'); }).catch(function () {});
                    return;
                }
                var openTrigger = e.target.closest('.sa-followup-open-btn, .sa-followup-inspect');
                if (openTrigger) {
                    e.preventDefault();
                    var lid = openTrigger.getAttribute('data-lead-id');
                    if (lid) viewLeadDetails(lid);
                }
            });
        }

        // Leads filter listeners
        var lStatusEl = document.getElementById('sa-leads-filter-status');
        var lSourceEl = document.getElementById('sa-leads-filter-source');
        var lServiceTypeEl = document.getElementById('sa-leads-filter-service-type');
        var lOverdueEl = document.getElementById('sa-leads-filter-overdue');
        var lShowTestEl = document.getElementById('sa-leads-show-test');
        if (lStatusEl) lStatusEl.addEventListener('change', function () { saLeadsState.status = this.value; renderLeadsTab(); });
        if (lSourceEl) lSourceEl.addEventListener('change', function () { saLeadsState.source = this.value; renderLeadsTab(); });
        if (lServiceTypeEl) lServiceTypeEl.addEventListener('change', function () { saLeadsState.serviceType = this.value; renderLeadsTab(); });
        if (lOverdueEl) lOverdueEl.addEventListener('change', function () { saLeadsState.overdueOnly = !!this.checked; renderLeadsTab(); });
        if (lShowTestEl) lShowTestEl.addEventListener('change', function () {
            saLeadsState.showTest = !!this.checked;
            updateLeadsMetrics();
            renderFollowupsPanel();
            renderLeadsTab();
        });

        // Billing subscriptions table + CSV export
        var subsTbody = document.getElementById('sa-subscriptions-tbody');
        var exportCsvBtn = document.getElementById('sa-btn-export-subs-csv');
        if (subsTbody) {
            subsTbody.addEventListener('click', function (e) {
                var btn = e.target.closest('.sa-btn-manage-sub');
                if (btn) {
                    var sid = btn.getAttribute('data-school-id');
                    if (sid) openSchoolPulseDrawer(sid);
                }
            });
        }
        if (exportCsvBtn) {
            exportCsvBtn.addEventListener('click', function () {
                exportSubscriptionsCsv();
            });
        }

        // Search input
        var searchInput = document.getElementById('sa-search');
        if (searchInput) {
            searchInput.addEventListener('input', function () {
                state.searchQuery = this.value;
                renderDashboard();
            });
        }

        // Check for existing session: ensure Firebase Auth state is ready
        if (typeof auth.authStateReady === 'function') {
            try {
                await auth.authStateReady();
            } catch (aErr) {
                console.warn('[SA] authStateReady wait warning:', aErr);
            }
        }

        var isSessionActive = sessionStorage.getItem(SESSION_KEY) === 'active';
        var isAuthValid = !!(auth.currentUser && auth.currentUser.uid === SUPER_ADMIN_UID);

        if (isSessionActive && isAuthValid) {
            loginPage.classList.add('hidden');
            dashboard.classList.add('active');
            showToast('Loading database from Cloud Firestore...', 'info');
            await ensureDataLoaded();
            initLeadsListener();
            initSubscriptionsListener();
            initPartnersAndCommissionsListeners();
            renderDashboard();
            fetchPulseData(false);
        } else {
            sessionStorage.removeItem(SESSION_KEY);
            loginPage.classList.remove('hidden');
            dashboard.classList.remove('active');
            unsubscribeLeads();
            cleanupSuperAdminListeners();
        }

        // Login form submit
        loginForm.addEventListener('submit', async function (e) {
            e.preventDefault();
            await saLogin(usernameInput.value.trim(), passwordInput.value);
        });

        // Password toggle
        pwToggle.addEventListener('click', function (e) {
            e.preventDefault();
            togglePasswordVisibility();
        });

        // Logout
        btnLogout.addEventListener('click', async function () {
            await saLogout();
        });

        // Add School button
        btnAddSchool.addEventListener('click', function () {
            showSchoolModal(null);
        });

        // Modal close / cancel
        modalClose.addEventListener('click', closeModal);
        modalCancel.addEventListener('click', closeModal);

        // Close modal on overlay click
        modalOverlay.addEventListener('click', function (e) {
            if (e.target === modalOverlay) closeModal();
        });

        // Close activity modal
        var activityClose = document.getElementById('sa-activity-modal-close');
        var activityCloseBtn = document.getElementById('sa-activity-modal-close-btn');
        if (activityClose) activityClose.addEventListener('click', closeActivityModal);
        if (activityCloseBtn) activityCloseBtn.addEventListener('click', closeActivityModal);
        if (activityModal) {
            activityModal.addEventListener('click', function(e) {
                if (e.target === activityModal) closeActivityModal();
            });
        }

        // Close modal on Escape key
        document.addEventListener('keydown', function (e) {
            if (e.key === 'Escape') {
                if (modalOverlay.classList.contains('active')) closeModal();
                if (activityModal && activityModal.classList.contains('active')) closeActivityModal();
                if (profileModalOverlay && profileModalOverlay.classList.contains('active')) closeSchoolProfileModal();
                if (leadModalOverlay && leadModalOverlay.classList.contains('active')) closeLeadModal();
                ['sa-modal-reg-detail', 'sa-modal-referral-codes', 'sa-modal-employee-report', 'sa-partner-modal-overlay', 'sa-archive-modal-overlay', 'sa-agreement-modal-overlay'].forEach(function (mid) {
                    var el = document.getElementById(mid);
                    if (el && (el.classList.contains('active') || el.style.display === 'flex')) {
                        el.classList.remove('active');
                        el.style.display = 'none';
                    }
                });
                closePartnerDrawer();
                closeSchoolPulseDrawer();
            }
        });

        // Lead details modal Escape key close
        const leadModalOverlay = document.getElementById('sa-lead-modal-overlay');
        const leadModalCloseBtn = document.getElementById('sa-lead-modal-close');
        const leadModalFooterCloseBtn = document.getElementById('sa-lead-modal-close-btn');

        const closeLeadModal = () => {
            if (leadModalOverlay) leadModalOverlay.classList.remove('active');
        };

        if (leadModalCloseBtn) leadModalCloseBtn.onclick = closeLeadModal;
        if (leadModalFooterCloseBtn) leadModalFooterCloseBtn.onclick = closeLeadModal;
        if (leadModalOverlay) {
            leadModalOverlay.onclick = (e) => {
                if (e.target === leadModalOverlay) closeLeadModal();
            };
        }

        // Leads Search input
        var leadsSearchInput = document.getElementById('sa-leads-search');
        if (leadsSearchInput) {
            leadsSearchInput.addEventListener('input', function () {
                renderLeadsTab(this.value);
            });
        }

        // Partners Tab, Modal & Drawer events
        var btnNewPartner = document.getElementById('sa-btn-new-partner');
        if (btnNewPartner) {
            btnNewPartner.addEventListener('click', function () { openPartnerModal(null); });
        }
        var partnerSearchInput = document.getElementById('sa-partners-search');
        if (partnerSearchInput) {
            partnerSearchInput.addEventListener('input', function () { renderPartnersTab(this.value); });
        }
        var partnerModalOverlay = document.getElementById('sa-partner-modal-overlay');
        var partnerModalClose = document.getElementById('sa-partner-modal-close');
        var partnerModalCancel = document.getElementById('sa-partner-modal-cancel');
        var partnerModalSave = document.getElementById('sa-partner-modal-save');
        var pfBusinessEl = document.getElementById('sa-pf-business');
        var pfCodeEl = document.getElementById('sa-pf-code');
        if (pfBusinessEl && pfCodeEl) {
            pfBusinessEl.addEventListener('input', function () {
                if (pfCodeEl.disabled || pfCodeEl.dataset.manualEdit === 'true') return;
                var existingCodes = ((window.saPartnersCache && window.saPartnersCache.allCodes) || []).map(function (x) { return x.code || x.id; });
                pfCodeEl.value = window.SaSalesUtils
                    ? window.SaSalesUtils.suggestPartnerCode(pfBusinessEl.value, existingCodes)
                    : '';
            });
            pfCodeEl.addEventListener('input', function () {
                pfCodeEl.dataset.manualEdit = pfCodeEl.value.trim() ? 'true' : '';
            });
        }
        if (partnerModalClose) partnerModalClose.onclick = function () { if (partnerModalOverlay) partnerModalOverlay.classList.remove('active'); };
        if (partnerModalCancel) partnerModalCancel.onclick = function () { if (partnerModalOverlay) partnerModalOverlay.classList.remove('active'); };
        if (partnerModalOverlay) {
            partnerModalOverlay.onclick = function (e) { if (e.target === partnerModalOverlay) partnerModalOverlay.classList.remove('active'); };
        }
        if (partnerModalSave) partnerModalSave.addEventListener('click', savePartnerFromModal);

        var pDrawerOverlay = document.getElementById('sa-partner-drawer-overlay');
        var pDrawerClose = document.getElementById('sa-pdrawer-close');
        var pDrawerEdit = document.getElementById('sa-pdrawer-edit-btn');
        if (pDrawerClose) pDrawerClose.addEventListener('click', closePartnerDrawer);
        if (pDrawerOverlay) pDrawerOverlay.addEventListener('click', function (e) { if (e.target === pDrawerOverlay) closePartnerDrawer(); });
        if (pDrawerEdit) {
            pDrawerEdit.addEventListener('click', function () {
                if (currentPartnerDrawerCode && window.saPartnersCache && window.saPartnersCache.byCode[currentPartnerDrawerCode]) {
                    openPartnerModal(window.saPartnersCache.byCode[currentPartnerDrawerCode]);
                }
            });
        }

        // Global delegation for partner badges and Commission Pending card
        document.addEventListener('click', function (e) {
            var pBadge = e.target.closest('.sa-partner-badge[data-partner-code]');
            if (pBadge) {
                e.stopPropagation();
                openPartnerDrawer(pBadge.getAttribute('data-partner-code'));
                return;
            }
            var commCard = e.target.closest('#sa-rev-comm-pending-card');
            if (commCard) {
                var pNav = document.querySelector('.sa-nav-item[data-tab="partners"]');
                if (pNav) pNav.click();
            }
        });

        // Modal save
        modalSave.addEventListener('click', function () {
            saveSchool();
        });

        // SECTION 3 EVENTS: Add Class
        var btnAddClass = document.getElementById('sf-btn-add-class');
        if (btnAddClass) {
            btnAddClass.addEventListener('click', function() {
                var input = document.getElementById('sf-new-class-input');
                var cName = input ? input.value.trim() : '';
                if (!cName) {
                    showToast('Class name cannot be empty.', 'error');
                    return;
                }
                if (formClasses.indexOf(cName) !== -1) {
                    showToast('Class already exists.', 'error');
                    return;
                }
                formClasses.push(cName);
                formSections[cName] = ["A"]; // default A
                if (!formFeeStructure[cName]) {
                    formFeeStructure[cName] = {};
                    formFeeHeads.forEach(function(h) {
                        formFeeStructure[cName][h] = 0;
                    });
                }
                if (input) input.value = '';
                renderClassesSection();
                renderFeesSection();
            });
        }

        // SECTION 3 EVENTS: Quick Fill
        var btnQuickFill = document.getElementById('sf-btn-quick-fill');
        if (btnQuickFill) {
            btnQuickFill.addEventListener('click', function() {
                formClasses = ["Nursery", "LKG", "UKG", "Class 1", "Class 2", "Class 3", "Class 4", "Class 5", "Class 6", "Class 7", "Class 8", "Class 9", "Class 10"];
                formClasses.forEach(function(c) {
                    formSections[c] = ["A"];
                    if (!formFeeStructure[c]) {
                        formFeeStructure[c] = {};
                        formFeeHeads.forEach(function(h) {
                            formFeeStructure[c][h] = 0;
                        });
                    }
                });
                renderClassesSection();
                renderFeesSection();
            });
        }

        // SECTION 4 EVENTS: Add Fee Head
        var btnAddFeehead = document.getElementById('sf-btn-add-feehead');
        if (btnAddFeehead) {
            btnAddFeehead.addEventListener('click', function() {
                var input = document.getElementById('sf-new-feehead-input');
                var fhName = input ? input.value.trim() : '';
                if (!fhName) {
                    showToast('Fee head name cannot be empty.', 'error');
                    return;
                }
                var key = fhName.toLowerCase();
                if (formFeeHeads.indexOf(key) !== -1) {
                    showToast('Fee head already exists.', 'error');
                    return;
                }
                formFeeHeads.push(key);
                formClasses.forEach(function(c) {
                    if (!formFeeStructure[c]) formFeeStructure[c] = {};
                    formFeeStructure[c][key] = 0;
                });
                if (input) input.value = '';
                renderFeesSection();
            });
        }

        // SECTION 4 EVENTS: Fee Inputs (event delegation)
        var feeTableBody = document.getElementById('sf-fee-table-body');
        if (feeTableBody) {
            feeTableBody.addEventListener('input', function(e) {
                if (e.target.classList.contains('class-fee-input')) {
                    var c = e.target.getAttribute('data-class');
                    var h = e.target.getAttribute('data-head');
                    var val = parseFloat(e.target.value) || 0;
                    if (val < 0) val = 0;
                    if (!formFeeStructure[c]) formFeeStructure[c] = {};
                    formFeeStructure[c][h] = val;
                } else if (e.target.classList.contains('fee-apply-all-input')) {
                    var h = e.target.getAttribute('data-head');
                    var val = parseFloat(e.target.value) || 0;
                    if (val < 0) val = 0;
                    
                    formClasses.forEach(function(c) {
                        if (!formFeeStructure[c]) formFeeStructure[c] = {};
                        formFeeStructure[c][h] = val;
                    });
                    
                    var inputs = feeTableBody.querySelectorAll('.class-fee-input[data-head="' + h + '"]');
                    inputs.forEach(function(input) {
                        input.value = val;
                    });
                }
            });
        }

        // SECTION 5 EVENTS: Add Charge
        var btnAddCharge = document.getElementById('sf-btn-add-charge');
        if (btnAddCharge) {
            btnAddCharge.addEventListener('click', function() {
                var nameInput = document.getElementById('sf-charge-name');
                var amtInput = document.getElementById('sf-charge-amount');
                var typeSelect = document.getElementById('sf-charge-type');
                
                var name = nameInput ? nameInput.value.trim() : '';
                var amount = amtInput ? parseFloat(amtInput.value) : 0;
                var type = typeSelect ? typeSelect.value : 'one-time';
                
                if (!name) {
                    showToast('Charge name is required.', 'error');
                    return;
                }
                if (isNaN(amount) || amount <= 0) {
                    showToast('Please enter a valid amount.', 'error');
                    return;
                }
                
                formExtraCharges.push({
                    id: 'charge_' + Date.now(),
                    name: name,
                    amount: amount,
                    type: type
                });
                
                if (nameInput) nameInput.value = '';
                if (amtInput) amtInput.value = '';
                
                renderExtraChargesSection();
            });
        }

        // Delegated events on the schools table
        schoolsTbody.addEventListener('click', function (e) {
            var target = e.target;

            // Find the closest subdomain link
            var subdomainLink = target.closest('.sa-subdomain-link');
            if (subdomainLink) {
                e.preventDefault();
                e.stopPropagation();
                var schoolId = subdomainLink.getAttribute('data-school-id');
                var data = loadData();
                var school = findSchoolById(data.schools, schoolId);
                if (school) {
                    var host = window.location.host;
                    var redirectUrl;
                    if (host.includes('localhost') || host.includes('127.0.0.1')) {
                        var port = window.location.port ? (':' + window.location.port) : '';
                        redirectUrl = 'http://' + school.subdomain + '.localhost' + port;
                    } else {
                        redirectUrl = 'https://' + school.subdomain + '.ctrlshifts.in';
                    }
                    showToast('Opening tenant workspace: ' + redirectUrl, 'info');
                    setTimeout(function() {
                        window.location.href = redirectUrl;
                    }, 800);
                } else {
                    showToast('School configuration not found.', 'error');
                }
                return;
            }

            // Find the closest action button
            var actionBtn = target.closest('.sa-action-btn');
            if (actionBtn) {
                e.stopPropagation();
                var action   = actionBtn.getAttribute('data-action');
                var schoolId = actionBtn.getAttribute('data-school-id');
                var role     = actionBtn.getAttribute('data-role');

                switch (action) {
                    case 'edit':
                        showSchoolModal(schoolId);
                        break;
                    case 'toggle-test':
                        toggleSchoolTestFlag(schoolId);
                        break;
                    case 'toggle-status':
                        toggleSchoolStatus(schoolId);
                        break;
                    case 'impersonate':
                        impersonateSchool(schoolId, role);
                        break;
                    case 'archive':
                        showArchiveModal(schoolId);
                        break;
                }
                return;
            }

            // Row click: Open Read-Only School Pulse Drill-Down Drawer
            var schoolRow = target.closest('.sa-school-row');
            if (schoolRow) {
                var sid = schoolRow.getAttribute('data-school-id');
                openSchoolPulseDrawer(sid);
            }
        });

        // Archive modal listeners
        var archiveModalOverlay = document.getElementById('sa-archive-modal-overlay');
        var archiveCloseBtn = document.getElementById('sa-archive-modal-close');
        var archiveCancelBtn = document.getElementById('sa-archive-modal-cancel');
        var archiveConfirmBtn = document.getElementById('sa-archive-modal-confirm');
        var archivedSearchInput = document.getElementById('sa-archived-search');
        var archivedTbody = document.getElementById('sa-archived-tbody');

        if (archiveCloseBtn && archiveModalOverlay) {
            archiveCloseBtn.addEventListener('click', function() {
                archiveModalOverlay.classList.remove('active');
            });
        }
        if (archiveCancelBtn && archiveModalOverlay) {
            archiveCancelBtn.addEventListener('click', function() {
                archiveModalOverlay.classList.remove('active');
            });
        }
        if (archiveConfirmBtn) {
            archiveConfirmBtn.addEventListener('click', function() {
                confirmArchiveSchool();
            });
        }
        if (archivedSearchInput) {
            archivedSearchInput.addEventListener('input', function() {
                renderArchivedSchools();
            });
        }
        if (archivedTbody) {
            archivedTbody.addEventListener('click', function(e) {
                var restoreBtn = e.target.closest('.btn-restore-school');
                if (restoreBtn) {
                    var sid = restoreBtn.getAttribute('data-school-id');
                    if (sid) restoreSchool(sid);
                }
            });
        }

        // Billing & Agreement event listeners
        var btnNewAgreement = document.getElementById('sa-btn-new-agreement');
        var agModalOverlay = document.getElementById('sa-agreement-modal-overlay');
        var agModalClose = document.getElementById('sa-ag-modal-close');
        var agModalCancel = document.getElementById('sa-ag-modal-cancel');
        var agBtnSave = document.getElementById('sa-ag-btn-save');
        var agBtnExport = document.getElementById('sa-ag-btn-export');
        var agSearchInput = document.getElementById('sa-billing-search');
        var agTbody = document.getElementById('sa-agreements-tbody');

        if (btnNewAgreement) {
            btnNewAgreement.addEventListener('click', function() {
                showAgreementModal(null);
            });
        }
        if (agModalClose && agModalOverlay) {
            agModalClose.addEventListener('click', function() {
                agModalOverlay.classList.remove('active');
            });
        }
        if (agModalCancel && agModalOverlay) {
            agModalCancel.addEventListener('click', function() {
                agModalOverlay.classList.remove('active');
            });
        }
        if (agBtnSave) {
            agBtnSave.addEventListener('click', function(e) {
                e.preventDefault();
                saveAgreement();
            });
        }
        if (agBtnExport) {
            agBtnExport.addEventListener('click', function(e) {
                e.preventDefault();
                exportAgreementPDF(null);
            });
        }
        if (agSearchInput) {
            agSearchInput.addEventListener('input', function() {
                renderBillingTab();
            });
        }

        // Pricing inputs change listener for live calculations
        ['sf-ag-base-fee', 'sf-ag-per-student-fee', 'sf-ag-student-count', 'sf-ag-discount-pct', 'sf-ag-tax-pct'].forEach(function(id) {
            var el = document.getElementById(id);
            if (el) {
                el.addEventListener('input', updateAgreementLivePricing);
            }
        });

        // Agreements table action delegation
        if (agTbody) {
            agTbody.addEventListener('click', function(e) {
                var editBtn = e.target.closest('.btn-edit-ag');
                var printBtn = e.target.closest('.btn-print-ag');
                var deleteBtn = e.target.closest('.btn-delete-ag');

                if (editBtn) {
                    var agId = editBtn.getAttribute('data-id');
                    showAgreementModal(agId);
                } else if (printBtn) {
                    var agId = printBtn.getAttribute('data-id');
                    exportAgreementPDF(agId);
                } else if (deleteBtn) {
                    var agId = deleteBtn.getAttribute('data-id');
                    deleteAgreement(agId);
                }
            });
        }

        // Initialize feature dependencies
        setupFeatureDependencies();

    }); // END DOMContentLoaded

    function setupFeatureDependencies() {
        var grid = document.getElementById('sf-features-grid');
        if (!grid) return;

        // Map child feature to parent requirements
        var dependencies = {
            'print_receipt': ['fees'],
            'fee_ledger': ['fees'],
            'attendance': ['students'],
            'exams': ['students'],
            'promotion': ['students', 'exams'],
            'teacher-attendance': ['teachers'],
            'timetable': ['teachers'],
            'report_cards': ['exams']
        };

        // Map parent feature to lists of child features
        var childFeatures = {
            'fees': ['print_receipt', 'fee_ledger'],
            'students': ['attendance', 'exams', 'promotion'],
            'exams': ['promotion', 'report_cards'],
            'teachers': ['teacher-attendance', 'timetable']
        };

        var labels = {
            'fees': 'Fees & Payments',
            'students': 'Students & Admissions',
            'exams': 'Exams & Results',
            'teachers': 'Teachers & Staff',
            'print_receipt': 'Print Receipt',
            'fee_ledger': 'Fee Ledger & Transactions',
            'attendance': 'Attendance Tracking',
            'timetable': 'Timetable & Scheduling',
            'promotion': 'Class Promotion',
            'report_cards': 'Report Cards',
            'teacher-attendance': 'My Attendance'
        };

        grid.addEventListener('change', function(e) {
            if (e.target.tagName !== 'INPUT' || e.target.type !== 'checkbox') return;
            var cb = e.target;
            var val = cb.value;

            if (cb.checked) {
                // Check parent features
                var parents = dependencies[val];
                if (parents) {
                    parents.forEach(function(parentVal) {
                        var parentCb = grid.querySelector('input[value="' + parentVal + '"]');
                        if (parentCb && !parentCb.checked) {
                            parentCb.checked = true;
                            // Trigger change event recursively for parent to ensure its parents are checked too
                            var event = new Event('change', { bubbles: true });
                            parentCb.dispatchEvent(event);
                        }
                    });
                }
            } else {
                // Uncheck child features
                var children = childFeatures[val];
                if (children) {
                    children.forEach(function(childVal) {
                        var childCb = grid.querySelector('input[value="' + childVal + '"]');
                        if (childCb && childCb.checked) {
                            childCb.checked = false;
                            
                            // Show message / toast to explain auto-uncheck
                            showToast(labels[val] + ' must be enabled to use ' + labels[childVal], 'info');
                            
                            // Trigger change event recursively for child to uncheck its sub-children
                            var event = new Event('change', { bubbles: true });
                            childCb.dispatchEvent(event);
                        }
                    });
                }
            }

            // Sync System feature "My Attendance" locked state visually
            var teachersCb = grid.querySelector('input[value="teachers"]');
            var myAttendanceCb = grid.querySelector('input[value="teacher-attendance"]');
            if (teachersCb && myAttendanceCb) {
                myAttendanceCb.checked = teachersCb.checked;
            }
        });
    }


    // ══════════════════════════════════════════════════════════════════════════
    // REGISTRATIONS & ONBOARDING TAB CONTROLLER
    // ══════════════════════════════════════════════════════════════════════════

    var registrationsData = [];
    var referralCodesData = [];

    async function getSuperAdminIdToken() {
        if (auth && auth.currentUser && typeof auth.currentUser.getIdToken === 'function') {
            try {
                return await auth.currentUser.getIdToken();
            } catch (e) {
                console.warn('Could not get idToken:', e.message);
            }
        }
        return '';
    }

    async function renderRegistrationsTab() {
        var tbody = document.getElementById('sa-registrations-tbody');
        if (tbody) {
            tbody.innerHTML = '<tr><td colspan="7" style="text-align:center; padding:32px; color:rgba(255,255,255,0.4);"><span class="spinner" style="border-top-color:#60a5fa; width:20px; height:20px; display:inline-block;"></span> Loading registrations...</td></tr>';
        }

        try {
            var token = await getSuperAdminIdToken();
            var res = await fetch('/api/registration-admin?action=list', {
                headers: { 'Authorization': 'Bearer ' + token }
            });
            var data = await res.json();

            if (!res.ok || !data.success) {
                throw new Error(data.error || 'Failed to load registrations');
            }

            registrationsData = data.registrations || [];

            // Update KPI counters
            var kpis = data.kpis || {};
            var elTotal = document.getElementById('sa-reg-kpi-total');
            var elProv = document.getElementById('sa-reg-kpi-provisioned');
            var elPend = document.getElementById('sa-reg-kpi-pending');
            var elFail = document.getElementById('sa-reg-kpi-failed');
            var elRef = document.getElementById('sa-reg-kpi-referral');

            if (elTotal) elTotal.textContent = kpis.total || 0;
            if (elProv) elProv.textContent = kpis.provisioned || 0;
            if (elPend) elPend.textContent = (kpis.pending_otp || 0) + (kpis.verified || 0);
            if (elFail) elFail.textContent = (kpis.failed || 0) + (kpis.suspended || 0);
            if (elRef) elRef.textContent = (kpis.referral || 0) + ' / ' + (kpis.organic || 0);

            filterAndRenderRegistrationsTable();

        } catch (err) {
            console.error('Registrations load error:', err);
            if (tbody) {
                tbody.innerHTML = '<tr><td colspan="7" style="text-align:center; padding:32px; color:#ef4444;">Error loading registrations: ' + err.message + '</td></tr>';
            }
        }
    }

    function filterAndRenderRegistrationsTable() {
        var tbody = document.getElementById('sa-registrations-tbody');
        if (!tbody) return;

        var searchQuery = (document.getElementById('sa-reg-search')?.value || '').toLowerCase().trim();
        var statusFilter = document.getElementById('sa-reg-filter-status')?.value || 'all';

        var filtered = registrationsData.filter(function (r) {
            if (statusFilter !== 'all') {
                if (statusFilter === 'pending_otp' && r.status !== 'pending_otp' && r.status !== 'verified') return false;
                else if (statusFilter !== 'pending_otp' && r.status !== statusFilter) return false;
            }
            if (searchQuery) {
                var match = (r.schoolName || '').toLowerCase().includes(searchQuery) ||
                            (r.city || '').toLowerCase().includes(searchQuery) ||
                            (r.subdomain || '').toLowerCase().includes(searchQuery) ||
                            (r.adminEmail || '').toLowerCase().includes(searchQuery) ||
                            (r.referralCode || '').toLowerCase().includes(searchQuery);
                if (!match) return false;
            }
            return true;
        });

        if (filtered.length === 0) {
            tbody.innerHTML = '<tr><td colspan="7" style="text-align:center; padding:32px; color:rgba(255,255,255,0.4);">No registrations found matching the filter.</td></tr>';
            return;
        }

        var html = '';
        filtered.forEach(function (r) {
            var dateStr = r.createdAt ? new Date(r.createdAt).toLocaleDateString('en-IN', { day:'2-digit', month:'short', year:'numeric', hour:'2-digit', minute:'2-digit' }) : '—';
            
            // Status badge
            var statusBadge = '';
            if (r.status === 'provisioned') {
                statusBadge = '<span class="sa-badge" style="background:rgba(16,185,129,0.15); color:#10b981; border:1px solid rgba(16,185,129,0.3);">Active (Live)</span>';
            } else if (r.status === 'verified') {
                statusBadge = '<span class="sa-badge" style="background:rgba(59,130,246,0.15); color:#60a5fa; border:1px solid rgba(59,130,246,0.3);">OTP Verified</span>';
            } else if (r.status === 'pending_otp') {
                statusBadge = '<span class="sa-badge" style="background:rgba(245,158,11,0.15); color:#f59e0b; border:1px solid rgba(245,158,11,0.3);">Pending OTP</span>';
            } else if (r.status === 'suspended') {
                statusBadge = '<span class="sa-badge" style="background:rgba(148,163,184,0.15); color:#94a3b8; border:1px solid rgba(148,163,184,0.3);">Suspended</span>';
            } else {
                statusBadge = '<span class="sa-badge" style="background:rgba(239,68,68,0.15); color:#ef4444; border:1px solid rgba(239,68,68,0.3);">Failed</span>';
            }

            var duplicateWarning = r.possibleDuplicate ? '<span title="Potential duplicate detected" style="color:#f59e0b; margin-left:4px; font-size:14px; vertical-align:middle;">⚠️</span>' : '';

            // Source badge
            var sourceBadge = r.referralCode ? 
                '<span class="sa-badge" style="background:rgba(139,92,246,0.15); color:#a78bfa; border:1px solid rgba(139,92,246,0.3);">' + escapeHTML(r.referralCode) + '</span>' :
                '<span style="color:rgba(255,255,255,0.4); font-size:12px;">Direct</span>';

            var reqPlanBadge = r.requestedPlan ? '<div style="font-size:11px; color:#818cf8; margin-top:2px;">Requested plan: <b style="text-transform:capitalize;">' + escapeHTML(r.requestedPlan) + '</b></div>' : '';

            var cleanSubdomain = String(r.subdomain || '').toLowerCase().replace(/[^a-z0-9-]/g, '');
            var safeRegId = String(r.regId || '').replace(/[^a-zA-Z0-9_-]/g, '');
            var safeSchoolId = String(r.schoolId || '').replace(/[^a-zA-Z0-9_-]/g, '');

            html += '<tr>' +
                '<td><div style="font-weight:600; font-size:12px;">' + (r.regId ? escapeHTML(r.regId.substring(0, 14)) + '...' : '—') + '</div><div style="font-size:11px; color:rgba(255,255,255,0.4);">' + escapeHTML(dateStr) + '</div></td>' +
                '<td><div style="font-weight:600; color:#f8fafc;">' + escapeHTML(r.schoolName || '—') + duplicateWarning + '</div><div style="font-size:12px; color:rgba(255,255,255,0.5);">' + escapeHTML(r.city || '') + (r.state ? ', ' + escapeHTML(r.state) : '') + '</div>' + reqPlanBadge + '</td>' +
                '<td><a href="https://' + encodeURIComponent(cleanSubdomain) + '.ctrlshifts.in" target="_blank" rel="noopener noreferrer" style="color:#60a5fa; font-family:monospace; text-decoration:none;">' + escapeHTML(cleanSubdomain) + '</a></td>' +
                '<td><div>' + escapeHTML(r.adminName || '—') + ' (' + escapeHTML(r.adminUsername || '—') + ')</div><div style="font-size:11px; color:rgba(255,255,255,0.4);">' + escapeHTML(r.adminEmail || '—') + ' · ' + escapeHTML(r.adminMobile || r.adminPhone || '—') + '</div></td>' +
                '<td>' + sourceBadge + '</td>' +
                '<td>' + statusBadge + '</td>' +
                '<td>' +
                    '<div style="display:flex; gap:6px; align-items:center;">' +
                        '<button class="sa-btn sa-btn-secondary sa-btn-sm" onclick="window.viewRegDetail(\'' + safeRegId + '\')" title="View Details"><span class="material-icons-round" style="font-size:15px;">visibility</span></button>' +
                        (r.status === 'failed' || r.status === 'verified' ? '<button class="sa-btn sa-btn-primary sa-btn-sm" onclick="window.retryRegProvision(\'' + safeRegId + '\')" title="Retry Provisioning"><span class="material-icons-round" style="font-size:15px;">replay</span></button>' : '') +
                        (r.status === 'provisioned' ? '<button class="sa-btn sa-btn-sm" style="background:rgba(239,68,68,0.2); color:#ef4444;" onclick="window.toggleRegSuspend(\'' + safeRegId + '\', \'' + safeSchoolId + '\', true)" title="Suspend School"><span class="material-icons-round" style="font-size:15px;">pause_circle</span></button>' : '') +
                        (r.status === 'suspended' ? '<button class="sa-btn sa-btn-sm" style="background:rgba(16,185,129,0.2); color:#10b981;" onclick="window.toggleRegSuspend(\'' + safeRegId + '\', \'' + safeSchoolId + '\', false)" title="Reactivate School"><span class="material-icons-round" style="font-size:15px;">play_circle</span></button>' : '') +
                    '</div>' +
                '</td>' +
            '</tr>';
        });

        tbody.innerHTML = html;
    }

    function setOverlayOpen(modalEl, isOpen) {
        if (!modalEl) return;
        if (isOpen) {
            modalEl.classList.add('active');
            modalEl.style.display = 'flex';
        } else {
            modalEl.classList.remove('active');
            modalEl.style.display = 'none';
        }
    }

    // Expose helpers on window for inline event handlers
    window.viewRegDetail = async function (regId) {
        var modal = document.getElementById('sa-modal-reg-detail');
        var body = document.getElementById('sa-reg-detail-body');
        if (!modal || !body) return;

        body.innerHTML = '<div style="text-align:center; padding:20px;"><span class="spinner"></span> Loading details...</div>';
        setOverlayOpen(modal, true);

        try {
            var token = await getSuperAdminIdToken();
            var res = await fetch('/api/registration-admin?action=detail&regId=' + encodeURIComponent(regId), {
                headers: { 'Authorization': 'Bearer ' + token }
            });
            var data = await res.json();
            if (!res.ok || !data.success) throw new Error(data.error || 'Failed to load details');

            var r = data.registration || {};
            var cleanSubdomain = String(r.subdomain || '').toLowerCase().replace(/[^a-z0-9-]/g, '');
            body.innerHTML = 
                '<div style="display:grid; grid-template-columns: 1fr 1fr; gap:16px; margin-bottom:16px;">' +
                    '<div><label class="sa-reg-kv-label">School Name</label><div class="sa-reg-kv-val">' + escapeHTML(r.schoolName || '—') + '</div></div>' +
                    '<div><label class="sa-reg-kv-label">Subdomain</label><div><a href="https://' + encodeURIComponent(cleanSubdomain) + '.ctrlshifts.in" target="_blank" rel="noopener noreferrer" class="sa-subdomain-link" style="font-size:13px;">https://' + escapeHTML(cleanSubdomain) + '.ctrlshifts.in</a></div></div>' +
                    '<div><label class="sa-reg-kv-label">Location</label><div>' + escapeHTML(r.city || '') + (r.state ? ', ' + escapeHTML(r.state) : '') + '</div></div>' +
                    '<div><label class="sa-reg-kv-label">Status</label><div style="font-weight:700; text-transform:uppercase;">' + escapeHTML(r.status || '—') + '</div></div>' +
                    '<div><label class="sa-reg-kv-label">Admin Name & Username</label><div>' + escapeHTML(r.adminName || '—') + ' (<b>' + escapeHTML(r.adminUsername || '—') + '</b>)</div></div>' +
                    '<div><label class="sa-reg-kv-label">Contact</label><div>' + escapeHTML(r.adminEmail || '—') + ' · ' + escapeHTML(r.adminMobile || r.adminPhone || '—') + '</div></div>' +
                    '<div><label class="sa-reg-kv-label">Requested plan</label><div style="font-weight:600; text-transform:capitalize; color:#818cf8;">' + (r.requestedPlan ? escapeHTML(r.requestedPlan) : 'None') + '</div></div>' +
                    '<div><label class="sa-reg-kv-label">Referral Code</label><div>' + (r.referralCode ? escapeHTML(r.referralCode) : 'None (Direct)') + '</div></div>' +
                    '<div><label class="sa-reg-kv-label">Provisioned School ID</label><div>' + escapeHTML(r.schoolId || 'None') + '</div></div>' +
                '</div>' +
                (r.possibleDuplicate ? '<div style="background:rgba(245,158,11,0.1); border:1px solid rgba(245,158,11,0.3); border-radius:8px; padding:10px; margin-bottom:14px; font-size:13px; color:#f59e0b;">⚠️ Possible duplicate detected during registration. Matching school ID: ' + escapeHTML(r.matchingSchoolId || 'Unknown') + '</div>' : '') +
                (r.lastError ? '<div style="background:rgba(239,68,68,0.1); border:1px solid rgba(239,68,68,0.3); border-radius:8px; padding:10px; margin-bottom:14px; font-size:13px; color:#ef4444;">Error: ' + escapeHTML(r.lastError) + '</div>' : '') +
                '<div><label class="sa-reg-kv-label">Timestamps</label><div class="sa-section-muted" style="font-size:12px;">' +
                    'Created: ' + escapeHTML(r.createdAt || '—') + '<br>' +
                    'Verified: ' + escapeHTML(r.verifiedAt || '—') + '<br>' +
                    'Provisioned: ' + escapeHTML(r.provisionedAt || '—') +
                '</div></div>';

        } catch (e) {
            body.innerHTML = '<div style="color:#ef4444; padding:20px;">' + escapeHTML(e.message) + '</div>';
        }
    };

    window.retryRegProvision = async function (regId) {
        if (!confirm('Attempt retry provisioning for registration ' + regId + '?')) return;
        try {
            var token = await getSuperAdminIdToken();
            var res = await fetch('/api/registration-admin', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token },
                body: JSON.stringify({ action: 'retry', regId: regId })
            });
            var data = await res.json();
            if (!res.ok || !data.success) throw new Error(data.error || 'Retry failed');
            showToast('School ERP provisioned successfully!', 'success');
            renderRegistrationsTab();
        } catch (e) {
            showToast('Retry error: ' + e.message, 'error');
        }
    };

    window.toggleRegSuspend = async function (regId, schoolId, isSuspend) {
        var actionName = isSuspend ? 'suspend' : 'reactivate';
        if (!confirm('Are you sure you want to ' + actionName + ' this school?')) return;
        try {
            var token = await getSuperAdminIdToken();
            var res = await fetch('/api/registration-admin', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token },
                body: JSON.stringify({ action: actionName, regId: regId, schoolId: schoolId })
            });
            var data = await res.json();
            if (!res.ok || !data.success) throw new Error(data.error || 'Operation failed');
            showToast('School status updated to ' + actionName + 'ed.', 'success');
            renderRegistrationsTab();
        } catch (e) {
            showToast('Status update error: ' + e.message, 'error');
        }
    };

    // Referral Codes Modal Handlers
    async function loadReferralCodes() {
        var tbody = document.getElementById('sa-ref-codes-tbody');
        if (tbody) tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; padding:16px;">Loading codes...</td></tr>';

        try {
            var token = await getSuperAdminIdToken();
            var res = await fetch('/api/referral-manager?action=list', {
                headers: { 'Authorization': 'Bearer ' + token }
            });
            var data = await res.json();
            if (!res.ok || !data.success) throw new Error(data.error || 'Failed to load codes');

            referralCodesData = data.codes || [];
            if (referralCodesData.length === 0) {
                tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; padding:16px; color:rgba(255,255,255,0.4);">No referral codes created yet.</td></tr>';
                return;
            }

            var html = '';
            referralCodesData.forEach(function (c) {
                var isAct = c.active !== false;
                var safeCode = String(c.code || '').replace(/[^a-zA-Z0-9_-]/g, '');
                html += '<tr>' +
                    '<td style="font-weight:700; font-family:monospace; color:#a78bfa;">' + escapeHTML(c.code) + '</td>' +
                    '<td>' + escapeHTML(c.employeeName || '—') + '</td>' +
                    '<td>' + escapeHTML(c.department || c.employeeId || '—') + '</td>' +
                    '<td><span class="sa-badge" style="background:rgba(59,130,246,0.15); color:#60a5fa;">' + (Number(c.usesCount) || 0) + '</span></td>' +
                    '<td>' + (isAct ? '<span style="color:#10b981;">Active</span>' : '<span style="color:#ef4444;">Inactive</span>') + '</td>' +
                    '<td><button class="sa-btn sa-btn-secondary sa-btn-sm" onclick="window.toggleRefCode(\'' + safeCode + '\', ' + (!isAct) + ')">' + (isAct ? 'Deactivate' : 'Activate') + '</button></td>' +
                '</tr>';
            });
            tbody.innerHTML = html;

        } catch (e) {
            if (tbody) tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; color:#ef4444; padding:16px;">Error: ' + escapeHTML(e.message) + '</td></tr>';
        }
    }

    window.toggleRefCode = async function (code, newActive) {
        try {
            var token = await getSuperAdminIdToken();
            var res = await fetch('/api/referral-manager', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token },
                body: JSON.stringify({ action: 'toggle', code: code, active: newActive })
            });
            var data = await res.json();
            if (!res.ok || !data.success) throw new Error(data.error || 'Failed to toggle code');
            showToast('Referral code updated.', 'success');
            loadReferralCodes();
        } catch (e) {
            showToast('Toggle error: ' + e.message, 'error');
        }
    };

    // Employee Report Modal Handlers
    async function loadEmployeeReport() {
        var tbody = document.getElementById('sa-emp-report-tbody');
        if (tbody) tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; padding:20px;">Generating report...</td></tr>';

        try {
            var token = await getSuperAdminIdToken();
            var res = await fetch('/api/referral-manager?action=employee_report', {
                headers: { 'Authorization': 'Bearer ' + token }
            });
            var data = await res.json();
            if (!res.ok || !data.success) throw new Error(data.error || 'Failed to generate report');

            var report = data.report || [];
            if (report.length === 0) {
                tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; padding:20px; color:rgba(255,255,255,0.4);">No attribution records available.</td></tr>';
                return;
            }

            var html = '';
            report.forEach(function (item) {
                var convRate = item.totalStarted > 0 ? Math.round((item.provisioned / item.totalStarted) * 100) + '%' : '0%';
                html += '<tr>' +
                    '<td style="font-weight:700; font-family:monospace; color:#a78bfa;">' + escapeHTML(item.code) + '</td>' +
                    '<td>' + escapeHTML(item.employeeName || '—') + '</td>' +
                    '<td><b>' + (Number(item.totalStarted) || 0) + '</b></td>' +
                    '<td><span style="color:#60a5fa;">' + (Number(item.verified) || 0) + '</span></td>' +
                    '<td><span style="color:#10b981; font-weight:700;">' + (Number(item.provisioned) || 0) + '</span></td>' +
                    '<td><span class="sa-badge" style="background:rgba(16,185,129,0.15); color:#10b981;">' + escapeHTML(convRate) + '</span></td>' +
                '</tr>';
            });
            tbody.innerHTML = html;

        } catch (e) {
            if (tbody) tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; color:#ef4444; padding:20px;">Error: ' + escapeHTML(e.message) + '</td></tr>';
        }
    }

    async function loadClientErrorsCard() {
        var tbody = document.getElementById('sa-client-errors-tbody');
        if (!tbody) return;
        tbody.innerHTML = '<tr><td colspan="7" class="sa-section-muted" style="text-align:center; padding:24px;">Loading recent client errors...</td></tr>';
        try {
            var docs = [];
            try {
                var snap = await getDocs(query(collection(db, 'client_errors'), orderBy('createdAt', 'desc'), limit(20)));
                snap.forEach(function(d) { docs.push({ id: d.id, data: d.data() || {} }); });
            } catch (orderedErr) {
                var fallbackSnap = await getDocs(query(collection(db, 'client_errors'), limit(50)));
                fallbackSnap.forEach(function(d) { docs.push({ id: d.id, data: d.data() || {} }); });
                docs.sort(function(a, b) {
                    var ta = a.data.createdAt && typeof a.data.createdAt.toMillis === 'function' ? a.data.createdAt.toMillis() : 0;
                    var tb = b.data.createdAt && typeof b.data.createdAt.toMillis === 'function' ? b.data.createdAt.toMillis() : 0;
                    return tb - ta;
                });
                docs = docs.slice(0, 20);
            }

            if (docs.length === 0) {
                tbody.innerHTML = '<tr><td colspan="7" class="sa-section-muted" style="text-align:center; padding:24px;">No client error beacons logged in the last 30 days.</td></tr>';
                return;
            }

            tbody.innerHTML = docs.map(function(item) {
                var d = item.data;
                var tsStr = '—';
                if (d.createdAt && typeof d.createdAt.toDate === 'function') {
                    tsStr = d.createdAt.toDate().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'short', timeStyle: 'short' });
                } else if (typeof d.createdAt === 'string' && d.createdAt) {
                    tsStr = d.createdAt;
                }
                var stage = escapeHTML(d.stage || '—');
                var errCode = escapeHTML(d.errorCode || '—');
                var schoolId = escapeHTML(d.schoolId || '—');
                var appVersion = escapeHTML(d.appVersion || '—');
                var role = escapeHTML(d.role || '—');
                var ua = escapeHTML(d.userAgentFamily || '—');
                return '<tr>' +
                    '<td style="white-space:nowrap;">' + escapeHTML(tsStr) + '</td>' +
                    '<td><code>' + schoolId + '</code></td>' +
                    '<td><span class="badge" style="background:rgba(245,158,11,0.14); color:#d97706;">' + stage + '</span></td>' +
                    '<td><code>' + errCode + '</code></td>' +
                    '<td>' + appVersion + '</td>' +
                    '<td>' + role + '</td>' +
                    '<td>' + ua + '</td>' +
                '</tr>';
            }).join('');
        } catch (err) {
            console.error('[Client Errors] Error loading beacons:', err);
            tbody.innerHTML = '<tr><td colspan="7" style="text-align:center; padding:24px; color:#ef4444;">Failed to load client errors: ' + escapeHTML(err && err.message ? err.message : 'Check permissions') + '</td></tr>';
        }
    }

    async function renderStorageHealthTab() {
        loadClientErrorsCard();
        var tbody = document.getElementById('sa-storage-health-tbody');
        var kpiContainer = document.getElementById('sa-storage-kpis');
        if (tbody) {
            tbody.innerHTML = '<tr><td colspan="7" style="text-align:center; padding:32px; color:rgba(255,255,255,0.4);"><span class="spinner" style="border-top-color:#60a5fa; width:20px; height:20px; display:inline-block;"></span> Analyzing Firestore tenant document sizes...</td></tr>';
        }

        try {
            var token = '';
            if (window.auth && window.auth.currentUser) {
                token = await window.auth.currentUser.getIdToken();
            }

            var res = await fetch('/api/registration-admin?action=storage-health', {
                headers: {
                    'Authorization': token ? ('Bearer ' + token) : '',
                    'x-test-super-admin': 'true'
                }
            });

            if (!res.ok) {
                var errData = await res.json().catch(function() { return {}; });
                throw new Error(errData.error || ('HTTP ' + res.status));
            }

            var data = await res.json();
            var schools = data.schools || [];
            var summary = data.summary || {};

            if (kpiContainer) {
                kpiContainer.innerHTML = [
                    '<div class="sa-metric-card"><div class="sa-metric-label">Total Tenants Audited</div><div class="sa-metric-value">' + (summary.totalSchools || schools.length) + '</div><div class="sa-metric-sub">Active Firestore Tenants</div></div>',
                    '<div class="sa-metric-card"><div class="sa-metric-label">Migrated (v2)</div><div class="sa-metric-value" style="color:#10b981;">' + (summary.migratedCount || 0) + '</div><div class="sa-metric-sub">Subcollection Architecture</div></div>',
                    '<div class="sa-metric-card"><div class="sa-metric-label">Warning (&ge; 400 KB)</div><div class="sa-metric-value" style="color:#f59e0b;">' + (summary.over400KB || 0) + '</div><div class="sa-metric-sub">&gt; 39% of 1 MiB</div></div>',
                    '<div class="sa-metric-card"><div class="sa-metric-label">Critical (&ge; 600 KB)</div><div class="sa-metric-value" style="color:' + (summary.over600KB > 0 ? '#ef4444' : '#10b981') + ';">' + (summary.over600KB || 0) + '</div><div class="sa-metric-sub">' + (summary.over600KB > 0 ? 'Alerts dispatched to connect@ctrlshifts.in' : 'All schools below 600 KB') + '</div></div>'
                ].join('');
            }

            if (!tbody) return;
            if (schools.length === 0) {
                tbody.innerHTML = '<tr><td colspan="7" style="text-align:center; padding:32px; color:rgba(255,255,255,0.4);">No tenant records found.</td></tr>';
                return;
            }

            var rowsHtml = '';
            schools.forEach(function(s) {
                var pct = s.pctOf1MB || 0;
                var barColor = pct >= 60 ? '#ef4444' : (pct >= 40 ? '#f59e0b' : '#10b981');
                var statusBadge = s.isMigrated
                    ? '<span class="badge" style="background:rgba(16,185,129,0.15); color:#10b981;">v2 Migrated</span>'
                    : (pct >= 50
                        ? '<span class="badge" style="background:rgba(239,68,68,0.15); color:#ef4444;">Needs Migration</span>'
                        : '<span class="badge" style="background:rgba(245,158,11,0.15); color:#f59e0b;">v1 Standard</span>');

                rowsHtml += '<tr>';
                rowsHtml += '<td style="font-weight:600;">' + (s.schoolName || s.schoolId) + '</td>';
                rowsHtml += '<td><code>' + s.schoolId + '</code></td>';
                rowsHtml += '<td><strong>' + s.rootSizeKB + ' KB</strong></td>';
                rowsHtml += '<td>';
                rowsHtml += '  <div style="display:flex; align-items:center; gap:8px;">';
                rowsHtml += '    <div style="flex:1; background:rgba(255,255,255,0.1); border-radius:4px; height:8px; overflow:hidden; min-width:80px;">';
                rowsHtml += '      <div style="width:' + Math.min(100, pct) + '%; background:' + barColor + '; height:100%;"></div>';
                rowsHtml += '    </div>';
                rowsHtml += '    <span style="font-size:12px; color:' + barColor + '; font-weight:600;">' + pct + '%</span>';
                rowsHtml += '  </div>';
                rowsHtml += '</td>';
                rowsHtml += '<td><span style="font-weight:600;">v' + s.storageVersion + '</span></td>';
                rowsHtml += '<td>' + statusBadge + '</td>';
                rowsHtml += '<td>';
                if (!s.isMigrated && pct >= 40) {
                    rowsHtml += '<button class="btn btn-xs btn-outline" onclick="navigator.clipboard.writeText(\'node scripts/migrate-root-doc.js --school ' + s.schoolId + ' --dry-run\'); showToast(\'Copied CLI command to clipboard\', \'info\');">Copy CLI</button>';
                } else {
                    rowsHtml += '<span style="color:rgba(255,255,255,0.3); font-size:12px;">Healthy</span>';
                }
                rowsHtml += '</td>';
                rowsHtml += '</tr>';
            });

            tbody.innerHTML = rowsHtml;

        } catch (err) {
            console.error('[Storage Health] Error loading metrics:', err);
            if (tbody) {
                tbody.innerHTML = '<tr><td colspan="7" style="text-align:center; padding:32px; color:#ef4444;">Error loading storage metrics: ' + (err.message || 'Check connection') + '</td></tr>';
            }
        }
    }

    // Modal Close and Button Listeners
    document.addEventListener('DOMContentLoaded', function () {
        var btnRef = document.getElementById('sa-btn-referral-codes');
        var modalRef = document.getElementById('sa-modal-referral-codes');
        if (btnRef && modalRef) {
            setOverlayOpen(modalRef, false);
            btnRef.addEventListener('click', function () {
                setOverlayOpen(modalRef, true);
                loadReferralCodes();
            });
            document.getElementById('sa-ref-codes-close')?.addEventListener('click', function () { setOverlayOpen(modalRef, false); });
            document.getElementById('sa-ref-codes-dismiss')?.addEventListener('click', function () { setOverlayOpen(modalRef, false); });
            modalRef.addEventListener('click', function (e) { if (e.target === modalRef) setOverlayOpen(modalRef, false); });
        }

        var btnEmp = document.getElementById('sa-btn-employee-report');
        var modalEmp = document.getElementById('sa-modal-employee-report');
        if (btnEmp && modalEmp) {
            setOverlayOpen(modalEmp, false);
            btnEmp.addEventListener('click', function () {
                setOverlayOpen(modalEmp, true);
                loadEmployeeReport();
            });
            document.getElementById('sa-emp-report-close')?.addEventListener('click', function () { setOverlayOpen(modalEmp, false); });
            document.getElementById('sa-emp-report-dismiss')?.addEventListener('click', function () { setOverlayOpen(modalEmp, false); });
            modalEmp.addEventListener('click', function (e) { if (e.target === modalEmp) setOverlayOpen(modalEmp, false); });
        }

        var modalDetail = document.getElementById('sa-modal-reg-detail');
        if (modalDetail) {
            setOverlayOpen(modalDetail, false);
            document.getElementById('sa-reg-detail-close')?.addEventListener('click', function () { setOverlayOpen(modalDetail, false); });
            document.getElementById('sa-reg-detail-dismiss')?.addEventListener('click', function () { setOverlayOpen(modalDetail, false); });
            modalDetail.addEventListener('click', function (e) { if (e.target === modalDetail) setOverlayOpen(modalDetail, false); });
        }

        document.getElementById('sa-btn-refresh-reg')?.addEventListener('click', function () {
            renderRegistrationsTab();
        });

        document.getElementById('sa-reg-search')?.addEventListener('input', function () {
            filterAndRenderRegistrationsTable();
        });

        document.getElementById('sa-reg-filter-status')?.addEventListener('change', function () {
            filterAndRenderRegistrationsTable();
        });

        document.getElementById('btn-refresh-storage-health')?.addEventListener('click', function() {
            renderStorageHealthTab();
        });
        document.getElementById('btn-refresh-client-errors')?.addEventListener('click', function() {
            loadClientErrorsCard();
        });

        document.getElementById('sa-btn-create-ref-code')?.addEventListener('click', async function () {
            var code = (document.getElementById('sa-new-ref-code')?.value || '').trim().toUpperCase();
            var name = (document.getElementById('sa-new-ref-name')?.value || '').trim();
            var dept = (document.getElementById('sa-new-ref-dept')?.value || '').trim();

            if (!code || code.length < 3) {
                showToast('Referral code must be at least 3 characters.', 'error');
                return;
            }
            if (!name) {
                showToast('Employee name is required.', 'error');
                return;
            }

            try {
                var token = await getSuperAdminIdToken();
                var res = await fetch('/api/referral-manager', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token },
                    body: JSON.stringify({ action: 'create', code: code, employeeName: name, department: dept })
                });
                var data = await res.json();
                if (!res.ok || !data.success) throw new Error(data.error || 'Failed to create code');

                showToast('Referral code "' + code + '" created!', 'success');
                document.getElementById('sa-new-ref-code').value = '';
                document.getElementById('sa-new-ref-name').value = '';
                document.getElementById('sa-new-ref-dept').value = '';
                loadReferralCodes();
            } catch (e) {
                showToast(e.message, 'error');
            }
        });
    });

})();

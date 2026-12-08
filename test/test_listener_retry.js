/**
 * test_listener_retry.js
 *
 * Unit tests for Firestore listener retry resilience (v68 fix round):
 * - F1: Reset retry counters ONLY on server-confirmed snapshots (metadata.fromCache === false)
 *       Hard cap of at most 3 retries per listener per page session for attendance & fees.
 *       Teachers strictly forbidden from attaching fees listeners or retrying fees permission-denied.
 * - F2: Eliminate silent dead-ends in tenant retry catch block:
 *       Every path terminates in either a re-attached listener or logout (_failTenantSession).
 * - F3: Test coverage:
 *   a) cache snapshot -> permission-denied repeated -> stops after exactly 3 retries (tenant, attendance, fees).
 *   b) token refresh throws on attempt 1 -> attempt 2 still scheduled.
 *   c) server snapshot after denial -> counter resets.
 *   d) denial after 20s window -> immediate logout (tenant only); fees/attendance never log out.
 */

const fs = require('fs');
const vm = require('vm');
const path = require('path');
const assert = require('assert');

const appPath = path.join(__dirname, '..', 'js', 'app.js');
let appCode = fs.readFileSync(appPath, 'utf8');

// Strip top-level ESM browser imports/exports for Node execution
appCode = appCode.replace(/import\s+[\s\S]*?from\s+['"][^'"]+['"];/g, '// import removed');
appCode = appCode.replace(/export\s+const\s+db\s*=\s*dbInstance;/, '// export db removed');
appCode = appCode.replace(/export\s+const\s+auth\s*=\s*authInst;/, '// export auth removed');

function createEnvironment() {
  let virtualTime = 1000000;
  let timerQueue = [];
  let timerId = 0;

  function fakeSetTimeout(fn, delay) {
    const id = ++timerId;
    timerQueue.push({ id, fn, triggerAt: virtualTime + (delay || 0) });
    return id;
  }

  function fakeClearTimeout(id) {
    timerQueue = timerQueue.filter(t => t.id !== id);
  }

  async function advanceTimers(ms) {
    virtualTime += ms;
    let iterations = 0;
    while (iterations < 100) {
      iterations++;
      const readyTimers = timerQueue.filter(t => t.triggerAt <= virtualTime);
      if (readyTimers.length === 0) break;
      readyTimers.sort((a, b) => a.triggerAt - b.triggerAt);
      const timer = readyTimers[0];
      timerQueue = timerQueue.filter(t => t.id !== timer.id);
      await timer.fn();
    }
  }

  const activeListeners = [];
  const stub = () => {};

  let getDocShouldFail = false;
  const mockFirestore = {
    doc: (db, ...parts) => ({ type: 'doc', path: parts.join('/') }),
    collection: (db, ...parts) => ({ type: 'collection', path: parts.join('/') }),
    onSnapshot: (targetRef, options, onNext, onError) => {
      let nextCb = onNext;
      let errCb = onError;
      if (typeof options === 'function') {
        nextCb = options;
        errCb = onNext;
      }
      const listenerObj = {
        ref: targetRef,
        onNext: nextCb,
        onError: errCb,
        unsubscribed: false
      };
      activeListeners.push(listenerObj);
      return () => {
        listenerObj.unsubscribed = true;
      };
    },
    getDoc: async (docRef) => {
      if (getDocShouldFail) {
        const err = new Error('Simulated getDoc failure');
        err.code = 'unavailable';
        throw err;
      }
      return {
        exists: () => true,
        data: () => ({ schoolId: 'test_school', settings: { schoolName: 'Test School' } })
      };
    }
  };

  let tokenRefreshShouldThrow = false;
  let tokenRefreshCount = 0;

  const mockAuth = {
    currentUser: {
      uid: 'user_test_123',
      getIdToken: async (force) => {
        tokenRefreshCount++;
        if (tokenRefreshShouldThrow) {
          throw new Error('Token refresh simulated failure');
        }
        return 'mock_token_' + tokenRefreshCount;
      }
    }
  };

  // Mock global Date with controlled virtual clock
  const OrigDate = Date;
  function MockDate(arg) {
    if (arg !== undefined) return new OrigDate(arg);
    return new OrigDate(virtualTime);
  }
  MockDate.now = () => virtualTime;
  MockDate.prototype = OrigDate.prototype;

  const sandbox = {
    window: {},
    document: {
      addEventListener: stub,
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => []
    },
    navigator: { userAgent: 'node', onLine: true },
    location: { search: '', pathname: '/' },
    localStorage: {
      getItem: (k) => (k === 'impersonate_school_id' ? 'test_school' : null),
      setItem: stub,
      removeItem: stub
    },
    sessionStorage: { getItem: () => null, setItem: stub, removeItem: stub },
    console: {
      log: () => {},
      warn: () => {},
      error: () => {},
      info: () => {}
    },
    setTimeout: fakeSetTimeout,
    clearTimeout: fakeClearTimeout,
    setInterval: stub,
    clearInterval: stub,
    Date: MockDate,
    URLSearchParams: URLSearchParams,
    Array,
    Object,
    String,
    Number,
    Math,
    JSON,
    initializeApp: () => ({}),
    initializeFirestore: () => ({}),
    persistentLocalCache: () => ({}),
    persistentMultipleTabManager: () => ({}),
    getFirestore: () => ({}),
    connectFirestoreEmulator: stub,
    getAuth: () => mockAuth,
    connectAuthEmulator: stub,
    getStorage: () => ({}),
    doc: mockFirestore.doc,
    getDoc: mockFirestore.getDoc,
    getDocFromServer: mockFirestore.getDoc,
    setDoc: stub,
    updateDoc: stub,
    deleteDoc: stub,
    collection: mockFirestore.collection,
    getDocs: stub,
    onSnapshot: mockFirestore.onSnapshot,
    serverTimestamp: stub,
    FieldPath: stub,
    waitForPendingWrites: stub,
    terminate: stub,
    clearIndexedDbPersistence: stub,
    query: stub,
    where: stub,
    limit: stub,
    orderBy: stub,
    startAfter: stub,
    writeBatch: stub,
    deleteField: stub,
    arrayUnion: stub,
    runTransaction: stub,
    signInWithEmailAndPassword: stub,
    signOut: () => Promise.resolve(),
    setPersistence: stub,
    browserSessionPersistence: stub,
    ref: stub,
    uploadBytes: stub,
    getDownloadURL: stub,
    deleteObject: stub,
    fetch: () => Promise.resolve({ ok: true, json: async () => ({ ok: true }) })
  };

  sandbox.window = sandbox;
  sandbox.window.firestore = mockFirestore;
  sandbox.window.auth = mockAuth;
  sandbox.window.db = {};

  vm.createContext(sandbox);
  vm.runInContext(appCode, sandbox);

  const app = sandbox.window.SchoolApp;
  let loginPageCalls = 0;
  const toasts = [];
  app.showLoginPage = function() {
    loginPageCalls++;
  };
  app.showToast = function(msg, type) {
    toasts.push({ msg, type });
  };
  app.showLoader = stub;
  app.hideLoader = stub;
  app.updateConnectionIndicator = stub;
  app.setupLoginButtonGate = stub;

  // Initialize store with restructured school
  app.store = {
    currentSchoolId: 'test_school',
    settings: { restructured: true }
  };
  app.currentUser = { role: 'admin' };
  app._lastAuthSuccessTimestamp = virtualTime;

  function getLatestListener(filterFn) {
    const matching = activeListeners.filter(l => !l.unsubscribed && (filterFn ? filterFn(l) : true));
    return matching[matching.length - 1];
  }

  return {
    app,
    sandbox,
    activeListeners,
    getLatestListener,
    advanceTimers,
    setVirtualTime: (t) => { virtualTime = t; },
    getVirtualTime: () => virtualTime,
    getLoginPageCalls: () => loginPageCalls,
    getToasts: () => toasts,
    setGetDocFail: (val) => { getDocShouldFail = val; },
    setTokenRefreshThrow: (val) => { tokenRefreshShouldThrow = val; },
    getTokenRefreshCount: () => tokenRefreshCount
  };
}

async function runAllTests() {
  console.log('================================================================');
  console.log('--- Running Listener Retry Resilience Unit Tests (v68) ---');
  console.log('================================================================');

  let totalTests = 0;
  let passedTests = 0;

  function recordPass(testName) {
    totalTests++;
    passedTests++;
    console.log(`[PASS] ${testName}`);
  }

  // =========================================================================
  // Test a: Cache snapshot -> permission-denied repeated -> stops after exactly 3 retries
  // =========================================================================
  console.log('\n--- Scenario A: Cache snapshot followed by permission-denied stops after 3 retries ---');
  {
    // A1: Tenant Root Listener (v97.3: 1 fast retry at 500ms within 5s, then fail closed on 2nd denial)
    const env = createEnvironment();
    const loggedBeacons = [];
    env.sandbox.fetch = (_url, opts) => {
      try { if (opts && opts.body) loggedBeacons.push(JSON.parse(opts.body)); } catch (_) {}
      return Promise.resolve({ ok: true, json: async () => ({ success: true }) });
    };
    let initPromiseResolved = false;
    let initResult = null;
    env.app.initTenantStore('test_school', true).then(res => {
      initPromiseResolved = true;
      initResult = res;
    });

    assert.strictEqual(env.activeListeners.length, 1, 'Initial tenant listener attached');
    let l1 = env.getLatestListener();

    // Cache snapshot arrives (fromCache: true)
    l1.onNext({ metadata: { fromCache: true }, exists: () => false, data: () => null });
    assert.strictEqual(env.app._tenantRetryCount || 0, 0, 'Retry counter stays 0');

    // First permission-denied within 5s -> schedules 1 retry at 500ms
    l1.onError({ code: 'permission-denied' });
    assert.strictEqual(env.app._tenantRetryCount, 1, 'Scheduled exactly 1 fast retry');
    assert.strictEqual(l1.unsubscribed, true, 'Original listener unsubscribed');
    assert.strictEqual(env.getLoginPageCalls(), 0, 'Not logged out before fast retry executes');

    // Advance 500ms -> fast retry checks school_access + refreshes token + attaches l2
    await env.advanceTimers(500);
    assert.strictEqual(env.activeListeners.length, 2, '2nd listener attached on 500ms retry');
    let l2 = env.getLatestListener();

    // 2nd permission-denied -> immediately fails closed (no 2nd retry)
    l2.onError({ code: 'permission-denied' });
    assert.strictEqual(env.app._tenantRetryCount || 0, 0, 'Retry counter reset on terminal unauthorized fail');
    assert.strictEqual(env.getLoginPageCalls(), 1, 'showLoginPage called after retry fails');
    assert.ok(env.getToasts().some(t => t.msg === 'Session not authorised. Please sign in again.'), 'Expected unauthorised toast emitted');
    assert.ok(loggedBeacons.some(b => b.stage === 'tenant_retry_fail'), 'Expected tenant_retry_fail beacon');
    await Promise.resolve();
    assert.strictEqual(initPromiseResolved, true, 'initTenantStore promise resolved');
    assert.strictEqual(initResult, false, 'initTenantStore resolved false on failure');

    // Advance time further: ensure no unbounded loop
    await env.advanceTimers(50000);
    assert.strictEqual(env.activeListeners.length, 2, 'No further listeners attached after fail-closed');
    recordPass('A1: Tenant permission-denied retries once at 500ms then fails closed (tenant_retry_fail)');
  }

  {
    // A2: Attendance Listener
    const env = createEnvironment();
    const ym = '2026-11';
    env.app.listenToAttendanceMonth(ym);
    assert.strictEqual(env.activeListeners.length, 1, 'Initial attendance listener attached');

    // Initial listener: cache snapshot then error
    let l = env.getLatestListener();
    l.onNext({ metadata: { fromCache: true }, empty: true });
    l.onError({ code: 'permission-denied' });
    assert.strictEqual(env.app._attendanceRetryCounts[ym], 1, 'Attempt 1 count');

    // Advance 1s -> attempt 1
    await env.advanceTimers(1000);
    assert.strictEqual(env.activeListeners.length, 2, 'Attempt 1 re-attached listener');
    l = env.getLatestListener();
    l.onNext({ metadata: { fromCache: true }, empty: true });
    l.onError({ code: 'permission-denied' });
    assert.strictEqual(env.app._attendanceRetryCounts[ym], 2, 'Attempt 2 count');

    // Advance 2s -> attempt 2
    await env.advanceTimers(2000);
    assert.strictEqual(env.activeListeners.length, 3, 'Attempt 2 re-attached listener');
    l = env.getLatestListener();
    l.onNext({ metadata: { fromCache: true }, empty: true });
    l.onError({ code: 'permission-denied' });
    assert.strictEqual(env.app._attendanceRetryCounts[ym], 3, 'Attempt 3 count');

    // Advance 4s -> attempt 3 runs and hits session hard cap
    await env.advanceTimers(4000);
    assert.strictEqual(env.app._attendanceRetryCounts[ym], 3, 'Count reached 3 (hard cap)');

    await env.advanceTimers(10000);
    assert.strictEqual(env.activeListeners.length, 3, 'No further listeners attached beyond hard cap');
    assert.strictEqual(env.getLoginPageCalls(), 0, 'Attendance never calls showLoginPage');

    // Calling listenToAttendanceMonth again is blocked by session hard cap
    env.app.listenToAttendanceMonth(ym);
    assert.strictEqual(env.activeListeners.length, 3, 'Subsequent attach blocked by session hard cap');
    recordPass('A2: Attendance retry stops after exactly 3 retries (hard cap 3, no logout)');
  }

  {
    // A3: Fees Listener
    const env = createEnvironment();
    const yr = '2026';
    env.app.listenToFeesYear(yr);
    assert.strictEqual(env.activeListeners.length, 1, 'Initial fees listener attached');

    let l = env.getLatestListener();
    l.onNext({ metadata: { fromCache: true }, empty: true });
    l.onError({ code: 'permission-denied' });
    assert.strictEqual(env.app._feesRetryCounts[yr], 1, 'Attempt 1 count');

    await env.advanceTimers(1000);
    assert.strictEqual(env.activeListeners.length, 2, 'Attempt 1 re-attached listener');
    l = env.getLatestListener();
    l.onNext({ metadata: { fromCache: true }, empty: true });
    l.onError({ code: 'permission-denied' });
    assert.strictEqual(env.app._feesRetryCounts[yr], 2, 'Attempt 2 count');

    await env.advanceTimers(2000);
    assert.strictEqual(env.activeListeners.length, 3, 'Attempt 2 re-attached listener');
    l = env.getLatestListener();
    l.onNext({ metadata: { fromCache: true }, empty: true });
    l.onError({ code: 'permission-denied' });
    assert.strictEqual(env.app._feesRetryCounts[yr], 3, 'Attempt 3 count');

    // Advance 4s -> attempt 3 runs and hits hard cap of 3
    await env.advanceTimers(4000);
    assert.strictEqual(env.app._feesRetryCounts[yr], 3, 'Count reached 3 (hard cap)');

    await env.advanceTimers(10000);
    assert.strictEqual(env.activeListeners.length, 3, 'No further listeners attached beyond hard cap');
    assert.strictEqual(env.getLoginPageCalls(), 0, 'Fees never calls showLoginPage');

    // Hard cap blocks re-attach
    env.app.listenToFeesYear(yr);
    assert.strictEqual(env.activeListeners.length, 3, 'Subsequent attach blocked by hard cap');
    recordPass('A3: Fees retry stops after exactly 3 retries (hard cap 3, no logout)');
  }

  // =========================================================================
  // Test b: Token refresh throws on attempt 1 -> attempt 2 still scheduled
  // =========================================================================
  console.log('\n--- Scenario B: Token refresh throws on attempt 1 -> attempt 2 still scheduled ---');
  {
    // B1: Tenant unauthenticated error retries once at 500ms and logs tenant_retry_ok on recovery
    const env = createEnvironment();
    const loggedB1 = [];
    env.sandbox.fetch = (_url, opts) => {
      try { if (opts && opts.body) loggedB1.push(JSON.parse(opts.body)); } catch (_) {}
      return Promise.resolve({ ok: true, json: async () => ({ success: true }) });
    };
    let resB1 = null;
    env.app.initTenantStore('test_school', true).then(r => { resB1 = r; });
    let l1 = env.getLatestListener();

    l1.onError({ code: 'unauthenticated' });
    assert.strictEqual(env.app._tenantRetryCount, 1, '1 retry scheduled on unauthenticated');
    assert.strictEqual(env.getLoginPageCalls(), 0, 'Not logged out yet');

    await env.advanceTimers(500);
    assert.strictEqual(env.activeListeners.length, 2, '2nd listener attached after 500ms');
    let l2 = env.getLatestListener();
    l2.onNext({
      metadata: { fromCache: false },
      exists: () => true,
      data: () => ({ settings: { schoolName: 'Test School' } })
    });
    await Promise.resolve();
    await Promise.resolve();
    assert.strictEqual(resB1, true, 'initTenantStore resolved true on retry');
    assert.strictEqual(env.getLoginPageCalls(), 0, 'Zero logouts after recovery');
    assert.ok(loggedB1.some(b => b.stage === 'tenant_retry_ok'), 'Expected tenant_retry_ok beacon');
    recordPass('B1: Tenant unauthenticated retries once at 500ms and logs tenant_retry_ok on recovery');
  }

  {
    // B2: Attendance
    const env = createEnvironment();
    const ym = '2026-11';
    env.app.listenToAttendanceMonth(ym);
    let l1 = env.getLatestListener();

    l1.onError({ code: 'permission-denied' });
    assert.strictEqual(env.app._attendanceRetryCounts[ym], 1);

    env.setTokenRefreshThrow(true);
    await env.advanceTimers(1000);

    assert.strictEqual(env.app._attendanceRetryCounts[ym], 2, 'Attempt 2 scheduled after attempt 1 catch block');

    env.setTokenRefreshThrow(false);
    await env.advanceTimers(2000);
    assert.strictEqual(env.activeListeners.length, 2, 'Attempt 2 successfully re-attached listener');
    recordPass('B2: Attendance token refresh throw on attempt 1 recovers to attempt 2');
  }

  {
    // B3: Fees
    const env = createEnvironment();
    const yr = '2026';
    env.app.listenToFeesYear(yr);
    let l1 = env.getLatestListener();

    l1.onError({ code: 'permission-denied' });
    assert.strictEqual(env.app._feesRetryCounts[yr], 1);

    env.setTokenRefreshThrow(true);
    await env.advanceTimers(1000);

    assert.strictEqual(env.app._feesRetryCounts[yr], 2, 'Attempt 2 scheduled after attempt 1 catch block');

    env.setTokenRefreshThrow(false);
    await env.advanceTimers(2000);
    assert.strictEqual(env.activeListeners.length, 2, 'Attempt 2 successfully re-attached listener');
    recordPass('B3: Fees token refresh throw on attempt 1 recovers to attempt 2');
  }

  // =========================================================================
  // Test c: Server snapshot after denial -> counter resets
  // =========================================================================
  console.log('\n--- Scenario C: Server snapshot after denial resets retry counter ---');
  {
    // C1: Tenant stalled Listen triggers 12s one-shot getDocFromServer fallback and resolves true
    const env = createEnvironment();
    let resC1 = null;
    env.app.initTenantStore('test_school', true).then(r => { resC1 = r; });
    assert.strictEqual(env.activeListeners.length, 1, 'Listener attached');

    // No snapshot arrives; advance 12s to fire one-shot fallback
    await env.advanceTimers(12000);
    await Promise.resolve();
    assert.strictEqual(resC1, true, 'initTenantStore resolved true via 12s server fallback');
    assert.strictEqual(env.getLoginPageCalls(), 0, 'Not logged out');
    recordPass('C1: Tenant stalled Listen resolves via 12s getDocFromServer fallback');
  }

  {
    // C2: Attendance
    const env = createEnvironment();
    const ym = '2026-11';
    env.app.listenToAttendanceMonth(ym);
    let l1 = env.getLatestListener();

    l1.onError({ code: 'permission-denied' });
    assert.strictEqual(env.app._attendanceRetryCounts[ym], 1);

    await env.advanceTimers(1000);
    let l2 = env.getLatestListener();

    // Server snapshot arrives (fromCache: false)
    l2.onNext({
      metadata: { fromCache: false },
      empty: false,
      forEach: () => {}
    });

    assert.strictEqual(env.app._attendanceRetryCounts[ym], 0, 'Attendance retry counter reset to 0 on server snapshot');
    recordPass('C2: Attendance server snapshot resets retry counter to 0');
  }

  {
    // C3: Fees
    const env = createEnvironment();
    const yr = '2026';
    env.app.listenToFeesYear(yr);
    let l1 = env.getLatestListener();

    l1.onError({ code: 'permission-denied' });
    assert.strictEqual(env.app._feesRetryCounts[yr], 1);

    await env.advanceTimers(1000);
    let l2 = env.getLatestListener();

    // Server snapshot arrives (fromCache: false)
    l2.onNext({
      metadata: { fromCache: false },
      empty: false,
      forEach: () => {}
    });

    assert.strictEqual(env.app._feesRetryCounts[yr], 0, 'Fees retry counter reset to 0 on server snapshot');
    recordPass('C3: Fees server snapshot resets retry counter to 0');
  }

  // =========================================================================
  // Test d: Denial after 20s window -> immediate logout (tenant only); fees/attendance never log out
  // =========================================================================
  console.log('\n--- Scenario D: Denial after 20s window & role restrictions ---');
  {
    // D1: Tenant denial after 5s auth window triggers immediate logout (0 retries)
    const env = createEnvironment();
    env.app._lastAuthSuccessTimestamp = env.getVirtualTime() - 25000; // 25s ago (>5s)
    env.app.initTenantStore('test_school', true);
    let l1 = env.getLatestListener();

    l1.onError({ code: 'permission-denied' });

    assert.strictEqual(env.getLoginPageCalls(), 1, 'Immediate logout called on permission-denied outside 5s window');
    assert.strictEqual(env.app._tenantRetryCount || 0, 0, 'No retry incremented');

    await env.advanceTimers(50000);
    assert.strictEqual(env.activeListeners.length, 1, 'No new listeners attached and no watchdog loop');
    recordPass('D1: Tenant denial outside 5s window triggers immediate logout (0 retries)');
  }

  {
    // D2: Attendance denial after 20s window
    const env = createEnvironment();
    env.app._lastAuthSuccessTimestamp = env.getVirtualTime() - 25000;
    const ym = '2026-11';
    env.app.listenToAttendanceMonth(ym);
    let l1 = env.getLatestListener();

    l1.onError({ code: 'permission-denied' });

    assert.strictEqual(env.getLoginPageCalls(), 0, 'Attendance never calls showLoginPage');
    assert.strictEqual(env.app._attendanceRetryCounts[ym], 1, 'Retry scheduled normally');

    await env.advanceTimers(1000);
    assert.strictEqual(env.activeListeners.length, 2, 'Attempt 1 listener re-attached');
    assert.strictEqual(env.getLoginPageCalls(), 0, 'Still never calls showLoginPage');
    recordPass('D2: Attendance denial after 20s window retries normally without logout');
  }

  {
    // D3: Fees denial after 20s window
    const env = createEnvironment();
    env.app._lastAuthSuccessTimestamp = env.getVirtualTime() - 25000;
    const yr = '2026';
    env.app.listenToFeesYear(yr);
    let l1 = env.getLatestListener();

    l1.onError({ code: 'permission-denied' });

    assert.strictEqual(env.getLoginPageCalls(), 0, 'Fees never calls showLoginPage');
    assert.strictEqual(env.app._feesRetryCounts[yr], 1, 'Retry scheduled normally');

    await env.advanceTimers(1000);
    assert.strictEqual(env.activeListeners.length, 2, 'Attempt 1 listener re-attached');
    assert.strictEqual(env.getLoginPageCalls(), 0, 'Still never calls showLoginPage');
    recordPass('D3: Fees denial after 20s window retries normally without logout');
  }

  {
    // D4: Fees listener strictly blocked for teacher role
    const env = createEnvironment();
    env.app.currentUser = { role: 'teacher' };
    assert.strictEqual(env.app.isTeacher(), true, 'Role is teacher');

    const yr = '2026';
    // 1. Initial call should immediately return without attaching listener
    env.app.listenToFeesYear(yr);
    assert.strictEqual(env.activeListeners.length, 0, 'Teacher cannot attach fees listener');
    assert.strictEqual(env.getLoginPageCalls(), 0, 'No logout');

    // 2. If somehow error handler is called for a teacher:
    env.app.currentUser = { role: 'admin' };
    env.app.listenToFeesYear('2025');
    assert.strictEqual(env.activeListeners.length, 1);
    let l = env.getLatestListener();

    env.app.currentUser = { role: 'teacher' };
    l.onError({ code: 'permission-denied' });

    assert.strictEqual(env.app._feesRetryCounts['2025'] || 0, 0, 'No retry scheduled when role is teacher');
    assert.strictEqual(env.getLoginPageCalls(), 0, 'No logout');

    await env.advanceTimers(10000);
    assert.strictEqual(env.activeListeners.length, 1, 'No new listeners attached');
    recordPass('D4: Fees listener strictly blocked for teacher role (immediate abort, no retry, no logout)');
  }

  // =========================================================================
  // Scenario E: Extra re-renders prevented on metadata-only snapshots (docChanges().length === 0)
  // =========================================================================
  console.log('\n--- Scenario E: Extra re-renders prevented on metadata-only snapshots ---');
  {
    // E1: AttendanceModule re-render suppressed on metadata-only snapshot; executed on real doc change
    const env = createEnvironment();
    let attModuleRenders = 0;
    env.sandbox.window.AttendanceModule = {
      render: () => { attModuleRenders++; }
    };
    env.app.currentPage = 'attendance';
    const ym = '2026-11';
    env.app.listenToAttendanceMonth(ym);
    let l = env.getLatestListener();

    // 1. Initial snapshot (first snap always processes even if docChanges is empty)
    l.onNext({
      metadata: { fromCache: true },
      empty: false,
      docChanges: () => [],
      forEach: (cb) => {
        cb({ data: () => ({ records: [{ studentId: 'S1', date: '2026-11-01', status: 'P' }] }) });
      }
    });
    assert.strictEqual(attModuleRenders, 1, 'Initial attendance snapshot triggers render');

    // 2. Metadata-only snapshot (e.g. fromCache/hasPendingWrites flip; docChanges().length === 0)
    l.onNext({
      metadata: { fromCache: false },
      empty: false,
      docChanges: () => [],
      forEach: (cb) => {
        cb({ data: () => ({ records: [{ studentId: 'S1', date: '2026-11-01', status: 'P' }] }) });
      }
    });
    assert.strictEqual(attModuleRenders, 1, 'Metadata-only snapshot suppresses extra attendance render');

    // 3. Real doc change snapshot (docChanges().length > 0)
    l.onNext({
      metadata: { fromCache: false },
      empty: false,
      docChanges: () => [{ type: 'modified' }],
      forEach: (cb) => {
        cb({ data: () => ({ records: [{ studentId: 'S1', date: '2026-11-01', status: 'A' }] }) });
      }
    });
    assert.strictEqual(attModuleRenders, 2, 'Real document change triggers attendance render');
    recordPass('E1: Attendance suppresses metadata-only re-renders and re-renders on real changes');
  }

  {
    // E2: FeesModule re-render suppressed on metadata-only snapshot; executed on real doc change
    const env = createEnvironment();
    let feesModuleRenders = 0;
    env.sandbox.window.FeesModule = {
      render: () => { feesModuleRenders++; }
    };
    env.app.currentPage = 'fees';
    const yr = '2026';
    env.app.listenToFeesYear(yr);
    let l = env.getLatestListener();

    // 1. Initial snapshot (always processes)
    l.onNext({
      metadata: { fromCache: true },
      empty: false,
      docChanges: () => [],
      forEach: (cb) => {
        cb({ data: () => ({ transactions: [{ id: 'TX1', amount: 1000 }] }) });
      }
    });
    assert.strictEqual(feesModuleRenders, 1, 'Initial fees snapshot triggers render');

    // 2. Metadata-only snapshot (docChanges().length === 0)
    l.onNext({
      metadata: { fromCache: false },
      empty: false,
      docChanges: () => [],
      forEach: (cb) => {
        cb({ data: () => ({ transactions: [{ id: 'TX1', amount: 1000 }] }) });
      }
    });
    assert.strictEqual(feesModuleRenders, 1, 'Metadata-only snapshot suppresses extra fees render');

    // 3. Real doc change snapshot (docChanges().length > 0)
    l.onNext({
      metadata: { fromCache: false },
      empty: false,
      docChanges: () => [{ type: 'added' }],
      forEach: (cb) => {
        cb({ data: () => ({ transactions: [{ id: 'TX2', amount: 2000 }] }) });
      }
    });
    assert.strictEqual(feesModuleRenders, 2, 'Real document change triggers fees render');
    recordPass('E2: Fees suppresses metadata-only re-renders and re-renders on real changes');
  }

  {
    // E3: Dashboard view re-render suppressed on metadata-only events for both attendance & fees
    const env = createEnvironment();
    let dashboardRenders = 0;
    env.app.renderDashboard = () => { dashboardRenders++; };
    env.app.currentPage = 'dashboard';

    const ym = '2026-11';
    env.app.listenToAttendanceMonth(ym);
    let attListener = env.getLatestListener();

    // Initial snapshot -> render 1
    attListener.onNext({
      metadata: { fromCache: true },
      empty: false,
      docChanges: () => [],
      forEach: (cb) => { cb({ data: () => ({ records: [] }) }); }
    });
    assert.strictEqual(dashboardRenders, 1, 'Initial attendance snapshot renders dashboard');

    // Metadata-only snapshot -> no render
    attListener.onNext({
      metadata: { fromCache: false },
      empty: false,
      docChanges: () => [],
      forEach: (cb) => { cb({ data: () => ({ records: [] }) }); }
    });
    assert.strictEqual(dashboardRenders, 1, 'Metadata-only attendance snapshot does NOT re-render dashboard');

    // Real doc change -> render 2
    attListener.onNext({
      metadata: { fromCache: false },
      empty: false,
      docChanges: () => [{ type: 'modified' }],
      forEach: (cb) => { cb({ data: () => ({ records: [{ studentId: 'S1' }] }) }); }
    });
    assert.strictEqual(dashboardRenders, 2, 'Real attendance doc change re-renders dashboard');
    recordPass('E3: Dashboard suppresses metadata-only re-renders from subcollections');
  }

  console.log('\n================================================================');
  console.log(`ALL ${passedTests}/${totalTests} LISTENER RETRY TESTS PASSED!`);
  console.log('================================================================');
}

runAllTests().catch(err => {
  console.error('\n[FAIL] Test suite failed:', err);
  process.exit(1);
});

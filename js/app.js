import { initializeApp } from "https://www.gstatic.com/firebasejs/10.8.1/firebase-app.js";
import { initializeFirestore, persistentLocalCache, persistentMultipleTabManager, getFirestore, connectFirestoreEmulator, doc, getDoc, getDocFromServer, setDoc, updateDoc, deleteDoc, collection, getDocs, onSnapshot, serverTimestamp, increment, FieldPath, waitForPendingWrites, terminate, clearIndexedDbPersistence, query, where, limit, orderBy, startAfter, writeBatch, deleteField, arrayUnion, runTransaction } from "https://www.gstatic.com/firebasejs/10.8.1/firebase-firestore.js";
import { getAuth, signInWithEmailAndPassword, signOut, setPersistence, browserSessionPersistence, connectAuthEmulator } from "https://www.gstatic.com/firebasejs/10.8.1/firebase-auth.js";
import { getStorage, ref, uploadBytes, getDownloadURL, deleteObject, connectStorageEmulator } from "https://www.gstatic.com/firebasejs/10.8.1/firebase-storage.js";

const firebaseConfig = {
  apiKey: "AIzaSyAPKi-0EjMjsA9q60rwEHeI2T9HTWPGklo",
  authDomain: "ctrl-shift-solutions.firebaseapp.com",
  projectId: "ctrl-shift-solutions",
  storageBucket: "ctrl-shift-solutions.firebasestorage.app",
  messagingSenderId: "958349968165",
  appId: "1:958349968165:web:e11daa979fcff8f6f0d0cc"
};
const app = initializeApp(firebaseConfig);

let _activeApp = app;
let _recoveryAppCounter = 0;
let _lastTerminatedDb = null;
let _tabLockRelease = null;

function isDbTerminated(dbInst) {
  return !dbInst || dbInst._terminated === true || !!(dbInst._delegate && dbInst._delegate._terminated === true);
}

function isFirestoreTerminatedError(err) {
  if (!err) return false;
  var msg = String(err.message || err || '').toLowerCase();
  return msg.indexOf('already been terminated') !== -1 || (err.code === 'failed-precondition' && msg.indexOf('terminated') !== -1);
}

function acquireTabPresenceLock() {
  try {
    if (typeof navigator === 'undefined' || !navigator.locks || typeof navigator.locks.request !== 'function') return;
    if (_tabLockRelease) return;
    navigator.locks.request('pitthu_fs_tab_active', { mode: 'shared' }, function() {
      return new Promise(function(resolve) {
        _tabLockRelease = function() {
          _tabLockRelease = null;
          resolve();
        };
      });
    }).catch(function() { _tabLockRelease = null; });
  } catch (_) {}
}

function releaseTabPresenceLock() {
  try {
    if (typeof _tabLockRelease === 'function') {
      var rel = _tabLockRelease;
      _tabLockRelease = null;
      rel();
    }
  } catch (_) {}
}

async function hasSiblingActiveTab() {
  try {
    if (typeof navigator !== 'undefined' && navigator.locks && typeof navigator.locks.request === 'function') {
      releaseTabPresenceLock();
      await new Promise(function(r) { setTimeout(r, 10); });
      var exclusiveGranted = await navigator.locks.request('pitthu_fs_tab_active', { mode: 'exclusive', ifAvailable: true }, function(lock) {
        return !!lock;
      });
      return !exclusiveGranted;
    }
  } catch (_) {}
  return false;
}

function connectDbEmulatorIfConfigured(dbInst) {
  const urlParams = (typeof window !== 'undefined' && window.location) ? new URLSearchParams(window.location.search) : null;
  const emulatorPort = (urlParams && urlParams.get('emulator_port')) || (typeof window !== 'undefined' && window.__EMULATOR_PORT__);
  if (emulatorPort && dbInst) {
    if (typeof window !== 'undefined') window.__EMULATOR_PORT__ = emulatorPort;
    try {
      connectFirestoreEmulator(dbInst, '127.0.0.1', parseInt(emulatorPort, 10));
      console.log('[Firebase] Connected to local Firestore emulator on 127.0.0.1:' + emulatorPort);
    } catch (e) {
      if (!String(e && e.message || '').includes('already been called')) {
        console.warn('[Firebase] Emulator connection warning:', e);
      }
    }
  }
}

function createFirestoreInstance(avoidDb) {
  const avoided = avoidDb || _lastTerminatedDb || null;
  let dbInst = null;
  try {
    // Use per-tab memory cache so tab-scoped Auth UIDs (browserSessionPersistence)
    // never share a cross-tab IndexedDB Primary Lease or terminate sibling tabs on logout.
    dbInst = initializeFirestore(_activeApp, {});
  } catch (e) {
    try {
      const existing = getFirestore(_activeApp);
      if (existing && !isDbTerminated(existing) && existing !== avoided) {
        dbInst = existing;
      }
    } catch (_) {}
  }
  if (!dbInst || isDbTerminated(dbInst) || dbInst === avoided) {
    try {
      _activeApp = initializeApp(firebaseConfig, 'pitthu-fs-' + (++_recoveryAppCounter));
      dbInst = initializeFirestore(_activeApp, {});
    } catch (freshErr) {
      console.error('[Firebase] Failed creating recovery Firestore instance:', freshErr);
      try { dbInst = dbInst || getFirestore(_activeApp); } catch (_) {}
    }
  }
  connectDbEmulatorIfConfigured(dbInst);
  dbInstance = dbInst;
  if (typeof window !== 'undefined') {
    window.db = dbInst;
  }
  return dbInst;
}

function getLiveDb() {
  var cur = (typeof window !== 'undefined' && window.db) ? window.db : dbInstance;
  if (!cur || isDbTerminated(cur) || (cur === _lastTerminatedDb && _lastTerminatedDb !== null)) {
    cur = createFirestoreInstance(cur || _lastTerminatedDb);
  }
  return cur;
}

let dbInstance = null;
dbInstance = createFirestoreInstance();
acquireTabPresenceLock();
export const db = dbInstance;

let authInst = getAuth(app);
const urlParamsAuth = (typeof window !== 'undefined' && window.location) ? new URLSearchParams(window.location.search) : null;
const authEmulatorPort = (urlParamsAuth && urlParamsAuth.get('auth_emulator_port')) || (typeof window !== 'undefined' && window.__AUTH_EMULATOR_PORT__);
if (authEmulatorPort) {
  if (typeof window !== 'undefined') window.__AUTH_EMULATOR_PORT__ = authEmulatorPort;
  try {
    connectAuthEmulator(authInst, 'http://127.0.0.1:' + authEmulatorPort, { disableWarnings: true });
    console.log('[Firebase] Connected to local Auth emulator on 127.0.0.1:' + authEmulatorPort);
  } catch (e) {
    console.warn('[Firebase] Auth emulator connection warning:', e);
  }
}
export const auth = authInst;
window.APP_VERSION = window.APP_VERSION || 'v102';
if (typeof window.updateVersionUI === 'function') {
  window.updateVersionUI(window.APP_VERSION);
}

// Expose Firestore and Auth globally with resilient live-instance & terminated-client recovery wrappers
window.db = dbInstance;
window.getDb = getLiveDb;
window.auth = authInst;

const _querySpecs = new WeakMap();
function _isRefOrQuery(obj) {
  return !!(obj && typeof obj === 'object' && ('path' in obj || 'type' in obj || _querySpecs.has(obj)));
}
function _rebindTarget(target, freshDb) {
  if (!target || typeof target !== 'object') return target;
  if (_querySpecs.has(target)) {
    const spec = _querySpecs.get(target);
    return wrappedQuery(_rebindTarget(spec.target, freshDb), ...spec.constraints);
  }
  if (typeof target.path === 'string' && target.path.length > 0) {
    const segs = target.path.split('/').filter(Boolean);
    return (segs.length % 2 === 0) ? doc(freshDb, target.path) : collection(freshDb, target.path);
  }
  return target;
}
function _resolveDbOrRef(firstArg) {
  if (_isRefOrQuery(firstArg)) {
    const liveDb = getLiveDb();
    return (firstArg.firestore && firstArg.firestore !== liveDb) ? _rebindTarget(firstArg, liveDb) : firstArg;
  }
  if (!firstArg || isDbTerminated(firstArg) || firstArg === _lastTerminatedDb) {
    return getLiveDb();
  }
  return firstArg;
}
function wrappedDoc(firstArg, ...segs) {
  return doc(_resolveDbOrRef(firstArg), ...segs);
}
function wrappedCollection(firstArg, ...segs) {
  return collection(_resolveDbOrRef(firstArg), ...segs);
}
function wrappedQuery(target, ...constraints) {
  const q = query(target, ...constraints);
  if (q && (typeof q === 'object' || typeof q === 'function')) {
    try { _querySpecs.set(q, { target, constraints }); } catch (_) {}
  }
  return q;
}
function _beginPendingWrite() {
  try {
    if (window.SchoolApp) {
      window.SchoolApp._pendingWriteOps = (window.SchoolApp._pendingWriteOps || 0) + 1;
      if (typeof window.SchoolApp.updateSyncStatusUI === 'function') window.SchoolApp.updateSyncStatusUI();
    }
  } catch (_) {}
}
function _endPendingWrite() {
  try {
    if (window.SchoolApp) {
      window.SchoolApp._pendingWriteOps = Math.max(0, (window.SchoolApp._pendingWriteOps || 1) - 1);
      if (typeof window.SchoolApp.updateSyncStatusUI === 'function') window.SchoolApp.updateSyncStatusUI();
      if (window.SchoolApp._pendingWriteOps === 0 && typeof waitForPendingWrites === 'function') {
        var curDb = getLiveDb();
        if (curDb && !isDbTerminated(curDb)) {
          Promise.resolve(waitForPendingWrites(curDb))
            .then(function() {
              if (window.SchoolApp) {
                if (window.SchoolApp._pendingWriteOps === 0 && window.SchoolApp._pendingDocPaths) {
                  window.SchoolApp._pendingDocPaths.clear();
                }
                if (typeof window.SchoolApp.updateSyncStatusUI === 'function') window.SchoolApp.updateSyncStatusUI();
              }
            })
            .catch(function() {});
        }
      }
    }
  } catch (_) {}
}
async function _runFsWithRecovery(execFn, retryWithFreshDb, isWriteOp) {
  if (isWriteOp) _beginPendingWrite();
  try {
    try {
      return await execFn();
    } catch (err) {
      if (!isFirestoreTerminatedError(err)) throw err;
      console.warn('[Firestore Recovery] Detected terminated Firestore client during operation; recovering...');
      try {
        if (window.SchoolApp && typeof window.SchoolApp.logClientError === 'function') {
          window.SchoolApp.logClientError('firestore_terminated', (err && err.code) || 'failed-precondition', {});
        }
      } catch (_) {}
      let freshDb = null;
      try {
        freshDb = (window.SchoolApp && typeof window.SchoolApp.recoverFirestoreInstance === 'function')
          ? await window.SchoolApp.recoverFirestoreInstance()
          : createFirestoreInstance(window.db);
      } catch (recErr) {
        console.error('[Firestore Recovery] Failed to recreate instance:', recErr);
      }
      if (!freshDb || isDbTerminated(freshDb)) {
        try {
          if (window.SchoolApp && typeof window.SchoolApp.logClientError === 'function') {
            window.SchoolApp.logClientError('firestore_terminated', 'recovery_failed', {});
          }
          if (window.SchoolApp && typeof window.SchoolApp.showToast === 'function') {
            window.SchoolApp.showToast('Session connection was reset. Please refresh the page to save your changes.', 'error');
          }
        } catch (_) {}
        throw new Error('Please refresh the page and try again.');
      }
      try {
        return await retryWithFreshDb(freshDb);
      } catch (retryErr) {
        if (isFirestoreTerminatedError(retryErr)) {
          try {
            if (window.SchoolApp && typeof window.SchoolApp.logClientError === 'function') {
              window.SchoolApp.logClientError('firestore_terminated', 'recovery_failed', {});
            }
            if (window.SchoolApp && typeof window.SchoolApp.showToast === 'function') {
              window.SchoolApp.showToast('Session connection was reset. Please refresh the page to save your changes.', 'error');
            }
          } catch (_) {}
          throw new Error('Please refresh the page and try again.');
        }
        throw retryErr;
      }
    }
  } finally {
    if (isWriteOp) _endPendingWrite();
  }
}
function wrappedSetDoc(ref, data, opts) {
  return _runFsWithRecovery(
    () => (opts !== undefined ? setDoc(ref, data, opts) : setDoc(ref, data)),
    (freshDb) => {
      const fRef = _rebindTarget(ref, freshDb);
      return opts !== undefined ? setDoc(fRef, data, opts) : setDoc(fRef, data);
    },
    true
  );
}
function wrappedUpdateDoc(ref, ...args) {
  return _runFsWithRecovery(
    () => updateDoc(ref, ...args),
    (freshDb) => updateDoc(_rebindTarget(ref, freshDb), ...args),
    true
  );
}
function wrappedDeleteDoc(ref) {
  return _runFsWithRecovery(
    () => deleteDoc(ref),
    (freshDb) => deleteDoc(_rebindTarget(ref, freshDb)),
    true
  );
}
function wrappedGetDoc(ref) {
  return _runFsWithRecovery(
    () => getDoc(ref),
    (freshDb) => getDoc(_rebindTarget(ref, freshDb)),
    false
  );
}
function wrappedGetDocFromServer(ref) {
  return _runFsWithRecovery(
    () => getDocFromServer(ref),
    (freshDb) => getDocFromServer(_rebindTarget(ref, freshDb)),
    false
  );
}
function wrappedGetDocs(target) {
  return _runFsWithRecovery(
    () => getDocs(target),
    (freshDb) => getDocs(_rebindTarget(target, freshDb)),
    false
  );
}
function wrappedOnSnapshot(target, optsOrNext, nextOrErr, maybeErr) {
  let opts = null, onNext = null, onErr = null;
  if (typeof optsOrNext === 'function') {
    onNext = optsOrNext;
    onErr = nextOrErr;
  } else {
    opts = optsOrNext;
    onNext = nextOrErr;
    onErr = maybeErr;
  }
  const trackedNext = function(snap) {
    try {
      const pathKey = (target && typeof target.path === 'string') ? target.path : '';
      if (pathKey && window.SchoolApp && snap && snap.metadata) {
        if (!window.SchoolApp._pendingDocPaths) window.SchoolApp._pendingDocPaths = new Set();
        if (snap.metadata.hasPendingWrites) {
          window.SchoolApp._pendingDocPaths.add(pathKey);
        } else {
          window.SchoolApp._pendingDocPaths.delete(pathKey);
        }
        if (typeof window.SchoolApp.updateSyncStatusUI === 'function') {
          window.SchoolApp.updateSyncStatusUI();
        }
      }
    } catch (_) {}
    return onNext ? onNext.apply(this, arguments) : undefined;
  };
  return opts ? onSnapshot(target, opts, trackedNext, onErr) : onSnapshot(target, trackedNext, onErr);
}
function _wrapTransaction(tx, activeDb) {
  if (!tx || typeof tx !== 'object') return tx;
  return {
    get: (ref) => tx.get(_rebindTarget(ref, activeDb)),
    set: (ref, data, opts) => (opts !== undefined ? tx.set(_rebindTarget(ref, activeDb), data, opts) : tx.set(_rebindTarget(ref, activeDb), data)),
    update: (ref, ...args) => tx.update(_rebindTarget(ref, activeDb), ...args),
    delete: (ref) => tx.delete(_rebindTarget(ref, activeDb))
  };
}
function wrappedRunTransaction(dbArg, updateFn, options) {
  const initialDb = (!dbArg || isDbTerminated(dbArg) || dbArg === _lastTerminatedDb) ? getLiveDb() : dbArg;
  return _runFsWithRecovery(
    () => runTransaction(initialDb, (tx) => updateFn(_wrapTransaction(tx, initialDb)), options),
    (freshDb) => runTransaction(freshDb, (tx) => updateFn(_wrapTransaction(tx, freshDb)), options),
    true
  );
}
function wrappedWriteBatch(dbArg) {
  const initialDb = (!dbArg || isDbTerminated(dbArg) || dbArg === _lastTerminatedDb) ? getLiveDb() : dbArg;
  const realBatch = writeBatch(initialDb);
  const ops = [];
  const batchProxy = {
    set: (ref, data, opts) => {
      ops.push({ op: 'set', ref, args: opts !== undefined ? [data, opts] : [data] });
      if (opts !== undefined) realBatch.set(ref, data, opts);
      else realBatch.set(ref, data);
      return batchProxy;
    },
    update: (ref, ...args) => {
      ops.push({ op: 'update', ref, args });
      realBatch.update(ref, ...args);
      return batchProxy;
    },
    delete: (ref) => {
      ops.push({ op: 'delete', ref, args: [] });
      realBatch.delete(ref);
      return batchProxy;
    },
    commit: () => _runFsWithRecovery(
      () => realBatch.commit(),
      (freshDb) => {
        const retryBatch = writeBatch(freshDb);
        for (let i = 0; i < ops.length; i++) {
          const item = ops[i];
          const fRef = _rebindTarget(item.ref, freshDb);
          if (item.op === 'set') retryBatch.set(fRef, ...item.args);
          else if (item.op === 'update') retryBatch.update(fRef, ...item.args);
          else if (item.op === 'delete') retryBatch.delete(fRef);
        }
        return retryBatch.commit();
      },
      true
    )
  };
  return batchProxy;
}

window.firestore = { doc: wrappedDoc, getDoc: wrappedGetDoc, getDocFromServer: wrappedGetDocFromServer, setDoc: wrappedSetDoc, updateDoc: wrappedUpdateDoc, deleteDoc: wrappedDeleteDoc, collection: wrappedCollection, getDocs: wrappedGetDocs, onSnapshot: wrappedOnSnapshot, serverTimestamp: (typeof serverTimestamp !== 'undefined' ? serverTimestamp : undefined), increment: (typeof increment !== 'undefined' ? increment : undefined), FieldPath, waitForPendingWrites, terminate, clearIndexedDbPersistence, createFirestoreInstance, getDb: getLiveDb, isTerminatedError: isFirestoreTerminatedError, query: wrappedQuery, where, limit, orderBy, startAfter, writeBatch: wrappedWriteBatch, deleteField, arrayUnion, runTransaction: wrappedRunTransaction };
const storage = getStorage(app);
const urlParamsStorage = (typeof window !== 'undefined' && window.location) ? new URLSearchParams(window.location.search) : null;
const storageEmulatorPort = (urlParamsStorage && urlParamsStorage.get('storage_emulator_port')) || (typeof window !== 'undefined' && window.__STORAGE_EMULATOR_PORT__);
if (storageEmulatorPort) {
  if (typeof window !== 'undefined') window.__STORAGE_EMULATOR_PORT__ = storageEmulatorPort;
  try {
    connectStorageEmulator(storage, '127.0.0.1', parseInt(storageEmulatorPort, 10));
    console.log('[Firebase] Connected to local Storage emulator on 127.0.0.1:' + storageEmulatorPort);
  } catch (e) {
    console.warn('[Firebase] Storage emulator connection warning:', e);
  }
}
window.storage = storage;
window.storageSDK = { ref, uploadBytes, getDownloadURL, deleteObject };
window.formatClassLabel = function(c) {
  return window.SchoolApp && window.SchoolApp.formatClassLabel ? window.SchoolApp.formatClassLabel(c) : (c ? 'Class ' + String(c).replace(/^(class\s+)+/i, '').trim() : '');
};
window.openStudentProfile = function(studentId) {
  if (typeof window.openStudentFinancialProfile === 'function') {
    return window.openStudentFinancialProfile(studentId);
  }
  if (window.SchoolApp && typeof window.SchoolApp.openStudentFinancialProfile === 'function') {
    return window.SchoolApp.openStudentFinancialProfile(studentId);
  }
  if (window.SchoolApp && typeof window.SchoolApp.openStudentProfile === 'function') {
    window.SchoolApp.openStudentProfile(studentId);
  }
};


window.SchoolApp = {
  _saveQueue: Promise.resolve(),
  _pendingSaveCount: 0,
  _pendingWriteOps: 0,
  _pendingDocPaths: new Set(),
  _lastFeeSaveBlockedReason: null,
  _firestoreRecoveryPromise: null,

  hasUnsyncedWrites: function() {
    var pendingOps = this._pendingWriteOps || 0;
    var pendingSave = this._pendingSaveCount || 0;
    var pendingDocs = (this._pendingDocPaths && this._pendingDocPaths.size) || 0;
    return pendingOps > 0 || pendingSave > 0 || pendingDocs > 0;
  },

  updateSyncStatusUI: function() {
    if (typeof document === 'undefined') return;
    var isPending = this.hasUnsyncedWrites();
    var isOffline = (typeof navigator !== 'undefined' && navigator.onLine === false);

    var badge = document.getElementById('sync-status-badge');
    var icon = document.getElementById('sync-status-icon');
    var textEl = document.getElementById('sync-status-text');
    if (badge && textEl) {
      if (isPending) {
        badge.style.color = 'var(--warning)';
        badge.style.backgroundColor = 'rgba(245, 158, 11, 0.12)';
        badge.style.borderColor = 'rgba(245, 158, 11, 0.32)';
        if (icon) {
          icon.textContent = 'sync';
          icon.style.animation = 'app-spin 1.1s linear infinite';
        }
        textEl.textContent = 'Saving… / Not synced — keep this tab open';
      } else {
        badge.style.color = 'var(--success)';
        badge.style.backgroundColor = 'rgba(16, 185, 129, 0.08)';
        badge.style.borderColor = 'rgba(16, 185, 129, 0.18)';
        if (icon) {
          icon.textContent = 'cloud_done';
          icon.style.animation = 'none';
        }
        textEl.textContent = 'Saved';
      }
    }

    var banner = document.getElementById('offline-status-banner');
    if (banner) {
      if (isOffline) {
        banner.classList.remove('hidden');
        banner.style.display = 'flex';
      } else {
        banner.classList.add('hidden');
        banner.style.display = 'none';
      }
    }
  },

  getDb: function() {
    return getLiveDb();
  },

  recoverFirestoreInstance: async function() {
    var self = this;
    if (self._firestoreRecoveryPromise) {
      return await self._firestoreRecoveryPromise;
    }
    self._firestoreRecoveryPromise = (async function() {
      var oldDb = (typeof window !== 'undefined' && window.db) || dbInstance || null;
      _lastTerminatedDb = oldDb;
      try {
        if (typeof self._unsubscribeAllListeners === 'function') {
          self._unsubscribeAllListeners(true);
        }
      } catch (_) {}
      self._studentsSubcollectionActive = false;
      var termFn = (window.firestore && window.firestore.terminate) || terminate;
      if (oldDb && typeof termFn === 'function') {
        try {
          await Promise.race([
            Promise.resolve(termFn(oldDb)).catch(function() {}),
            new Promise(function(resolve) { setTimeout(resolve, 1500); })
          ]);
        } catch (_) {}
      }
      var createFn = (window.firestore && window.firestore.createFirestoreInstance) || createFirestoreInstance;
      var newDb = createFn(oldDb);
      if (typeof window !== 'undefined') window.db = newDb;
      // Schedule listener re-attachment after any in-flight retried write completes
      setTimeout(function() {
        try {
          if (self._isLoggingOut) return;
          var sid = (self.store && self.store.currentSchoolId) || self.currentSchoolId;
          if (sid && self.currentUser && self.isSchoolAccessVerified && self.isSchoolAccessVerified(sid)) {
            if (!self.tenantListenerUnsubscribe && typeof self.initTenantStore === 'function') {
              self.initTenantStore(sid, true).catch(function() {});
            }
            if (typeof self.attachAuthenticatedListeners === 'function') {
              self.attachAuthenticatedListeners(sid);
            }
          }
        } catch (_) {}
      }, 1200);
      return newDb;
    })().finally(function() {
      self._firestoreRecoveryPromise = null;
    });
    return await self._firestoreRecoveryPromise;
  },

  getIstDateString() {
    var istNow = new Date(Date.now() + 330 * 60 * 1000);
    return istNow.toISOString().slice(0, 10);
  },

  trackUsageDaily(schoolId, role, opts) {
    try {
      opts = opts || {};
      if (!schoolId || !window.db || !window.firestore || typeof window.firestore.setDoc !== 'function') {
        return Promise.resolve(false);
      }
      // Never track Super Admin impersonation sessions
      var isImpFlag = typeof sessionStorage !== 'undefined' && sessionStorage.getItem('isImpersonating') === 'true';
      var authUid = window.auth && window.auth.currentUser && window.auth.currentUser.uid;
      if (isImpFlag || opts.isImpersonating || authUid === 'cq647u1GfCXISzf7XMw8pxH76I72') {
        return Promise.resolve(false);
      }
      // Skip localhost / emulator unless explicit debug flag is set
      var host = (typeof window !== 'undefined' && window.location && window.location.hostname) || '';
      var search = (typeof window !== 'undefined' && window.location && window.location.search) || '';
      var isLocalOrEmu = (
        host === 'localhost' ||
        host === '127.0.0.1' ||
        !!(typeof window !== 'undefined' && window.__FIRESTORE_EMULATOR_PORT__) ||
        search.indexOf('emulator_port=') !== -1
      );
      var debugTracking = (typeof window !== 'undefined' && window.__DEBUG_USAGE_TRACKING__ === true) ||
        (typeof localStorage !== 'undefined' && localStorage.getItem('debug_usage_tracking') === 'true');
      if (isLocalOrEmu && !debugTracking) {
        return Promise.resolve(false);
      }
      var normRole = (role === 'admin' || role === 'teacher' || role === 'parent' || role === 'staff') ? role : 'staff';
      var dateStr = this.getIstDateString();
      var sessionKey = 'usage_tracked_' + schoolId + '_' + dateStr + '_' + normRole;
      if (opts.sessionRestore && typeof sessionStorage !== 'undefined' && sessionStorage.getItem(sessionKey) === '1') {
        return Promise.resolve(false);
      }
      if (typeof sessionStorage !== 'undefined') {
        try { sessionStorage.setItem(sessionKey, '1'); } catch (_) {}
      }
      var usageRef = window.firestore.doc((window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db), 'tenant_data', schoolId, 'usage_daily', dateStr);
      var payload = {
        last_seen_at: window.firestore.serverTimestamp(),
        last_seen_role: normRole
      };
      payload['logins_' + normRole] = window.firestore.increment(1);
      return Promise.resolve(window.firestore.setDoc(usageRef, payload, { merge: true }))
        .then(function() { return true; })
        .catch(function(err) {
          console.warn('[Usage] tracking write failed:', err && err.message ? err.message : err);
          return false;
        });
    } catch (err) {
      console.warn('[Usage] tracking error:', err && err.message ? err.message : err);
      return Promise.resolve(false);
    }
  },

  // ---------- Data Store ----------
  store: {
    seederVersion: 2,
    students: [],
    teachers: [],
    attendance: [],
    trash: [],
    feeHeads: [],
    feeStructures: {},
    fees: [],
    feeActivityLog: [],
    exams: [],
    subjectMapping: {},
    timetable: {
      settings: {
        startTime: "08:00",
        endTime: "14:00",
        totalPeriods: 8,
        lunchAfterPeriod: 4,
        lunchDuration: 30,
        satStartTime: "08:00",
        satEndTime: "12:30",
        satTotalPeriods: 6,
        satLunchAfterPeriod: 0
      }
    },
    marks: [],
    notices: [],
    lastAutomatedFeeRun: '',
    notifications: [],
    schools: [],
    currentSchoolId: '',
    settings: {
      // FIX: these 4 fields used to default to Bhanu's own real school's name,
      // address, phone AND personal email. Any brand-new tenant that hadn't
      // yet filled in Settings — or any load that hit this placeholder before
      // real Firestore data arrived — could show another real customer's
      // identity, or Bhanu's own personal email, as "their" school's contact
      // info. Blank is the only safe default; the UI already treats these as
      // not-yet-configured rather than showing a placeholder value.
      schoolName: '',
      academicYear: '2025-2026',
      address: '',
      phone: '',
      email: '',
      classes: ['Nursery', 'LKG', 'UKG', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12'],
      sections: ['A','B','C'],
      attendanceTime: '09:00',
      theme: 'dark',
      adminUsername: '',
      adminPassword: '',
      enableCloudSync: false,
      firebaseConfig: '',
      feeHeads: [
        { id: 'fh_tuition', name: 'Tuition Fee' },
        { id: 'fh_transport', name: 'Transport Fee' },
        { id: 'fh_exam', name: 'Examination Fee' },
        { id: 'fh_fine', name: 'Late Fee / Fine' },
        { id: 'fh_annual', name: 'Annual Development Fee' }
      ],
      feeStructure: {}
    }
  },

  getInitialStore: function() {
    return {
      seederVersion: 2,
      students: [],
      teachers: [],
      attendance: [],
      trash: [],
      feeHeads: [],
      feeStructures: {},
      fees: [],
      feeActivityLog: [],
      exams: [],
      subjectMapping: {},
      timetable: {
        settings: {
          startTime: "08:00",
          endTime: "14:00",
          totalPeriods: 8,
          lunchAfterPeriod: 4,
          lunchDuration: 30,
          satStartTime: "08:00",
          satEndTime: "12:30",
          satTotalPeriods: 6,
          satLunchAfterPeriod: 0
        }
      },
      marks: [],
      notices: [],
      lastAutomatedFeeRun: '',
      notifications: [],
      schools: [],
      currentSchoolId: '',
      settings: {
        // FIX: same identity-leak default as SchoolApp.store above — blank is
        // the only safe fallback here too.
        schoolName: '',
        academicYear: '2025-2026',
        address: '',
        phone: '',
        email: '',
        classes: ['Nursery', 'LKG', 'UKG', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12'],
        sections: ['A','B','C'],
        attendanceTime: '09:00',
        theme: 'dark',
        adminUsername: '',
        adminPassword: '',
        enableCloudSync: false,
        firebaseConfig: '',
        feeHeads: [
          { id: 'fh_tuition', name: 'Tuition Fee' },
          { id: 'fh_transport', name: 'Transport Fee' },
          { id: 'fh_exam', name: 'Examination Fee' },
          { id: 'fh_fine', name: 'Late Fee / Fine' },
          { id: 'fh_annual', name: 'Annual Development Fee' }
        ],
        feeStructure: {}
      }
    };
  },

  get currentSchoolId() {
    return (this.store && this.store.currentSchoolId) || '';
  },

  // SECURITY: Global HTML escaping utility — use everywhere user data is
  // inserted via innerHTML to prevent stored XSS attacks.
  escapeHTML: function(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  },

  assertSchoolIsolation: function(data, schoolId) {
    if (!data) return true;
    if (Array.isArray(data)) {
      return data.every(function(item) {
        if (!item) return true;
        var sId = item.schoolId || item.school_id;
        return !sId || sId === schoolId;
      });
    }
    var sId = data.schoolId || data.school_id;
    return !sId || sId === schoolId;
  },

  shareOnWhatsApp: function(phone, message) {
    if (!phone) {
      this.showToast('No parent phone number found.', 'error');
      return false;
    }
    var cleanPhone = String(phone).replace(/[^0-9]/g, '');
    if (cleanPhone.length > 10) cleanPhone = cleanPhone.slice(-10);
    if (cleanPhone.length < 10) {
      this.showToast('Invalid 10-digit mobile number for WhatsApp.', 'error');
      return false;
    }
    var waLink = 'https://wa.me/91' + cleanPhone + '?text=' + encodeURIComponent(message);
    window.open(waLink, '_blank');
    return true;
  },

  get currentSchoolId() {
    return (this.store && this.store.currentSchoolId) || '';
  },
  set currentSchoolId(val) {
    if (this.store) this.store.currentSchoolId = val;
  },

  currentUser: null,
  currentPage: 'dashboard',
  sidebarCollapsed: false,
  modules: {},
  feesGeneratedMsg: null,
  adminIsDirty: false,
  pendingNavigation: null,
  lastCleanTab: 'settings',
  onSaveSuccessNavigate: null,

  // ---------- Client Error Beacon (No PII) ----------
  getUserAgentFamily: function() {
    try {
      var ua = (typeof navigator !== 'undefined' && navigator.userAgent) ? navigator.userAgent : '';
      var s = ua.toLowerCase();
      var browser = 'Other';
      if (s.indexOf('edg/') !== -1) browser = 'Edge';
      else if (s.indexOf('; wv)') !== -1) browser = 'AndroidWebView';
      else if (s.indexOf('firefox') !== -1) browser = 'Firefox';
      else if (s.indexOf('chrome') !== -1 || s.indexOf('crios') !== -1) browser = 'Chrome';
      else if (s.indexOf('safari') !== -1) browser = 'Safari';
      var os = 'Other';
      if (s.indexOf('android') !== -1) os = 'Android';
      else if (s.indexOf('iphone') !== -1 || s.indexOf('ipad') !== -1) os = 'iOS';
      else if (s.indexOf('windows') !== -1) os = 'Windows';
      else if (s.indexOf('mac os') !== -1 || s.indexOf('macintosh') !== -1) os = 'macOS';
      else if (s.indexOf('linux') !== -1) os = 'Linux';
      return browser + '/' + os;
    } catch (e) {
      return 'Other';
    }
  },

  logClientError: function(stage, errorCode, opts) {
    try {
      if (typeof fetch !== 'function') return;
      var sid = (opts && opts.schoolId) || (this.store && this.store.currentSchoolId) || (this.matchedSchool && this.matchedSchool.school_id) || 'unknown';
      var role = (opts && opts.role) || (this.currentUser && this.currentUser.role) || (typeof sessionStorage !== 'undefined' && sessionStorage.getItem('erp_active_role')) || 'unknown';
      var payload = {
        schoolId: String(sid).slice(0, 64),
        role: String(role).slice(0, 16),
        appVersion: String((typeof window !== 'undefined' && window.APP_VERSION) || 'v102').slice(0, 24),
        stage: String(stage || 'unknown').slice(0, 40),
        errorCode: String(errorCode || 'unknown').slice(0, 80),
        userAgentFamily: this.getUserAgentFamily()
      };
      fetch('/api/client-log', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        keepalive: true
      }).catch(function() {});
    } catch (e) {
      console.warn('[ClientLog] Beacon skipped:', e && e.message);
    }
  },

  // ---------- Data Persistence ----------
  showLoader: function(message) {
    message = message || 'Loading...';
    var loader = document.getElementById('app-loading-overlay');
    if (!loader) {
      loader = document.createElement('div');
      loader.id = 'app-loading-overlay';
      loader.innerHTML = `
        <div class="app-loader-content">
          <div class="app-loader-spinner"></div>
          <div class="app-loader-text"></div>
        </div>
      `;
      document.body.appendChild(loader);
    }
    loader.querySelector('.app-loader-text').textContent = message;
    loader.classList.add('active');
  },

  hideLoader: function() {
    var loader = document.getElementById('app-loading-overlay');
    if (loader) {
      loader.classList.remove('active');
    }
  },

  saveWithRetry: async function(fn, attempts = 3) {
    // Errors that will NEVER succeed on retry (document too large, permission
    // denied, etc). Retrying these just burns ~6 extra seconds while the
    // "Saving..." UI sits stuck on a request that was always going to fail.
    var nonRetryableCodes = ['invalid-argument', 'resource-exhausted', 'permission-denied', 'unauthenticated', 'failed-precondition'];
    var recoveredTerminated = false;
    for (let i = 0; i < attempts; i++) {
      try {
        await fn();
        return true;
      } catch(e) {
        if (isFirestoreTerminatedError(e)) {
          if (!recoveredTerminated) {
            recoveredTerminated = true;
            console.warn('[Save] Firestore client terminated; logging beacon and recovering once...');
            if (typeof this.logClientError === 'function') {
              this.logClientError('firestore_terminated', (e && e.code) || 'failed-precondition', {});
            }
            try {
              var newDb = await this.recoverFirestoreInstance();
              if (newDb && !isDbTerminated(newDb)) {
                continue;
              }
            } catch (recErr) {
              console.error('[Save] Firestore recovery failed:', recErr);
            }
          }
          if (typeof this.logClientError === 'function') {
            this.logClientError('firestore_terminated', 'recovery_failed', {});
          }
          this.showToast('Session connection reset. Please refresh the page and try saving again.', 'error');
          return false;
        }
        var code = e && e.code;
        if (nonRetryableCodes.indexOf(code) !== -1) {
          console.error('[Save] Non-retryable Firestore error:', code, e && e.message);
          if (code === 'invalid-argument' || code === 'resource-exhausted') {
            this.showToast('❌ Your school\'s data has reached its storage limit. This change was NOT saved — please contact support.', 'error');
          } else if (code === 'permission-denied' || code === 'unauthenticated') {
            this.showToast('Session expired. Please sign in again to save your changes.', 'warning');
            // C7 Robustness: Preserve unsaved form and store state in memory; navigate to login screen gracefully
            this.showLoginPage();
          } else {
            this.showToast('❌ Save failed: ' + (e && e.message ? e.message : 'permission error') + '.', 'error');
          }
          return false;
        }
        if (i === attempts - 1) {
          this.showToast(
            '❌ Save failed. Check connection.',
            'error');
          return false;
        }
        await new Promise(r =>
          setTimeout(r, 1000 * (i + 1)));
      }
    }
  },

  prepareSavePayload: function(options, bypassLoader) {
    var currentSchoolId = (this.store && this.store.currentSchoolId) || localStorage.getItem('impersonate_school_id') || '';
    if (!currentSchoolId) {
      console.error('[Security] Save blocked: No active school ID context.');
      if (!bypassLoader) this.hideLoader();
      this.showToast('Save failed: No active school identified.', 'error');
      return { success: false, reason: 'no_school_id' };
    }
    const docRef = window.firestore.doc((typeof this.getDb === 'function' ? this.getDb() : (window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? (window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db) : window.db)), 'tenant_data', currentSchoolId);
    const payload = JSON.parse(JSON.stringify(this.store));
    // PRUNE FOREIGN METADATA: Never persist payload.schools into tenant_data for ANY school
    delete payload.schools;
    if (!payload.settings) payload.settings = {};

    // HARD FAILSAFE 1: Refuse to save if tenant data has not finished loading from Firestore
    if (!this.tenantInitialized) {
      console.error('[SAFETY GUARD BLOCKED SAVE] Blocked attempt to save before tenant data has loaded on ' + currentSchoolId);
      if (!bypassLoader) this.hideLoader();
      return { success: false, reason: 'tenant_not_initialized' };
    }

    // DELIBERATE OVERRIDE ESCAPE HATCH:
    // Genuine administrative resets (e.g. academic session rollover / roster re-import)
    // can pass options.allowCollectionWipe == true or set store.allowCollectionWipe == true.
    // This is forwarded in payload to satisfy Firestore rules (notWipingRoster/notWipingLedger).
    var allowWipe = (options && options.allowCollectionWipe === true) || (payload.allowCollectionWipe === true) || (this.allowCollectionWipe === true);
    if (allowWipe) {
      payload.allowCollectionWipe = true;
      console.warn('[Security Override] allowCollectionWipe active for ' + currentSchoolId + '. Bypassing roster and ledger wipe guards.');
    }

    if (!allowWipe) {
      // HARD FAILSAFE 2: Refuse unauthorized reduction or wipe of populated students or teachers from live server baseline
      var serverStudentBaseline = (this.liveServerStudentCount !== undefined) ? this.liveServerStudentCount : (this.initialServerStudentCount || 0);
      var serverTeacherBaseline = (this.liveServerTeacherCount !== undefined) ? this.liveServerTeacherCount : (this.initialServerTeacherCount || 0);

      var payloadStudents = Array.isArray(payload.students) ? payload.students : [];
      var payloadTrash = Array.isArray(payload.trash) ? payload.trash : (Array.isArray(this.store && this.store.trash) ? this.store.trash : []);

      if (!this.isStudentsMigrated(currentSchoolId) && serverStudentBaseline > 0 && payloadStudents.length < serverStudentBaseline) {
        var baselineStudents = Array.isArray(this._serverStudentsBaseline) ? this._serverStudentsBaseline : (Array.isArray(this._frozenRootStudents) ? this._frozenRootStudents : []);

        // Fail-closed: If baseline student list is unavailable, block any reduction
        if (!Array.isArray(baselineStudents) || baselineStudents.length === 0) {
          console.error('[SAFETY GUARD BLOCKED SAVE] Blocked student reduction: baseline student list is unavailable on ' + currentSchoolId);
          this.showToast('Save blocked: Potential data loss detected. Please refresh the page.', 'error');
          if (!bypassLoader) this.hideLoader();
          return { success: false, reason: 'student_wipe_blocked' };
        }

        var currentStudentIds = new Set(payloadStudents.map(function(s) { return s && s.id; }).filter(Boolean));
        var trashStudentIds = new Set(payloadTrash.filter(function(t) { return t && t.type === 'student'; }).map(function(t) { return t.id; }).filter(Boolean));

        // Find students present in baseline who are missing from the payload
        var missingFromBaseline = baselineStudents.filter(function(s) {
          return s && s.id && !currentStudentIds.has(s.id);
        });

        var countDiff = serverStudentBaseline - payloadStudents.length;

        // Count ONLY trash entries whose id was in the baseline AND is missing from the payload. Old trash entries must not count.
        var validMatchingTrashCount = 0;
        var allMissingInTrash = missingFromBaseline.length > 0 && missingFromBaseline.every(function(s) {
          if (trashStudentIds.has(s.id)) {
            validMatchingTrashCount++;
            return true;
          }
          return false;
        });

        if (!allMissingInTrash || validMatchingTrashCount < countDiff) {
          console.error('[SAFETY GUARD BLOCKED SAVE] Blocked unauthorized reduction of students (' + serverStudentBaseline + ' -> ' + payloadStudents.length + ', ' + missingFromBaseline.length + ' missing, ' + validMatchingTrashCount + ' matching in trash) on ' + currentSchoolId);
          this.showToast('Save blocked: Potential data loss detected. Please refresh the page.', 'error');
          if (!bypassLoader) this.hideLoader();
          return { success: false, reason: 'student_wipe_blocked' };
        }
      }

      if (serverTeacherBaseline > 0 && (!payload.teachers || payload.teachers.length === 0)) {
        console.error('[SAFETY GUARD BLOCKED SAVE] Blocked attempt to wipe teachers (' + serverTeacherBaseline + ' items -> 0) on ' + currentSchoolId);
        this.showToast('Save blocked: Potential data loss detected. Please refresh the page.', 'error');
        if (!bypassLoader) this.hideLoader();
        return { success: false, reason: 'teacher_wipe_blocked' };
      }
    }

    // CHANGE 1 & 2: In migrated mode post-probation (dualWrite=false), keep root students frozen
    if (this.isStudentsMigrated(currentSchoolId) && !this.isStudentsDualWrite(currentSchoolId)) {
      if (Array.isArray(this._frozenRootStudents) && this._frozenRootStudents.length > 0) {
        payload.students = this._frozenRootStudents;
      }
    }

    // STALE-CLIENT CREDENTIAL GUARD (Phase 1b):
    // When credentialsIsolated is true, client saves must NEVER write passwords to the root doc.
    // They are completely stripped from the root payload even if they exist in memory or baseline.
    if (payload.settings && payload.settings.credentialsIsolated === true) {
      // 1. Delete adminPassword from settings in payload (keep adminUsername intact)
      delete payload.settings.adminPassword;
      if (this.store && this.store.settings) {
        delete this.store.settings.adminPassword;
      }

      // 2. Trash handling: prevent stale tabs from resurrecting deleted teachers
      if (Array.isArray(this._serverTeachersBaseline) && this._serverTeachersBaseline.length > 0) {
        var trashTeacherIds = new Set(
          (payload.trash || []).concat(this._serverTrashBaseline || [])
            .filter(function(item) { return item && item.type === 'teacher'; })
            .map(function(item) { return item.id; })
        );

        // If any teacher in payload.teachers is in trash, filter it out so stale tabs cannot resurrect
        if (trashTeacherIds.size > 0 && Array.isArray(payload.teachers)) {
          payload.teachers = payload.teachers.filter(function(t) {
            return !trashTeacherIds.has(t.id);
          });
        }

        var localTeachersMap = new Map((payload.teachers || []).map(function(t) { return [t.id, t]; }));
        // Restore any teacher from server baseline that is missing locally UNLESS in trash
        this._serverTeachersBaseline.forEach(function(serverT) {
          if (trashTeacherIds.has(serverT.id)) {
            return;
          }
          if (!localTeachersMap.has(serverT.id)) {
            var restoredT = JSON.parse(JSON.stringify(serverT));
            delete restoredT.password;
            payload.teachers.push(restoredT);
          }
        });
      }

      // 3. Ensure NO teacher in payload.teachers contains a password field
      if (Array.isArray(payload.teachers)) {
        payload.teachers.forEach(function(t) {
          if (t && t.password !== undefined) {
            delete t.password;
          }
        });
      }

      // 4. Ensure NO item in payload.trash contains a password field
      if (Array.isArray(payload.trash)) {
        payload.trash.forEach(function(tr) {
          if (tr && tr.password !== undefined) {
            delete tr.password;
          }
        });
      }
    }
    
    // NON-DESTRUCTIVE SAVE: Never overwrite or delete existing settings fields (logoUrl,
    // schoolLogo, principalSignatureUrl, etc.) as a side effect. Only explicit admin actions
    // (upload / removal) may modify them.

    // RESTORE ARCHITECTURE: If tenant is restructured, prune unbounded fields
    // from main tenant doc payload so they are NEVER re-written or merged into
    // tenant_data/{schoolId}. Their single source of truth is their subcollections.
    if (this.isRestructured(currentSchoolId)) {
      delete payload.attendance;
      delete payload.fees;
      delete payload.examMarks;
    }
    if (this.isFeeLogMigrated(currentSchoolId)) {
      delete payload.feeActivityLog;
    }

    // SCALED ARCHITECTURE (storageVersion >= 2):
    // Prune unbounded subcollection data from root payload so root doc does not grow.
    // Existing base64 branding and root keys remain frozen and intact until explicit cleanup.
    if (this.isStorageVersion2(currentSchoolId)) {
      delete payload.teacherAttendance;
      delete payload.attendanceRequests;
      delete payload.teacherCorrectionRequests;
      delete payload.absenceIntimationLog;
      delete payload.notices;
      delete payload.notifications;
      delete payload.examAuditLog;
      delete payload.examMarksAuditLog;
      delete payload.trash;
      delete payload.feeActivityLog;
      delete payload.schools;
      delete payload.fees;
      delete payload.attendance;
      delete payload.examMarks;
      delete payload.marks;
    }

    // Safety guard against accidental erasure of examTerms / examSubjects
    var serverExamTermsBaseline = this.initialServerExamTermsCount || 0;
    if (!allowWipe && serverExamTermsBaseline > 0) {
      if (!payload.examTerms || Object.keys(payload.examTerms).length === 0) {
        console.warn('[SAFETY GUARD] Prevented erasing examTerms on save (' + serverExamTermsBaseline + ' terms on server). Keeping server terms.');
        delete payload.examTerms;
        delete payload.examSubjects;
      }
    }

    // Storage Limit Safety Alert: Warn when approaching 900KB (85% of 1MB limit)
    var payloadStr = JSON.stringify(payload);
    var estimatedBytes = (typeof Blob !== 'undefined') ? new Blob([payloadStr]).size : payloadStr.length;
    var estimatedWireBytes = Math.round(estimatedBytes * 1.12); // Accounts for Protobuf map framing overhead

    // HARD STOP: Client blocks save at > 700 KB (716,800 bytes)
    if (estimatedWireBytes > 700 * 1024 || estimatedBytes > 700 * 1024) {
      console.error("[Storage Guard] BLOCKED save for " + currentSchoolId + " — estimated ~" + Math.round(estimatedWireBytes / 1024) + " KB exceeds 700 KB safety limit.");
      this.showToast("❌ Save blocked: School data size (" + Math.round(estimatedWireBytes / 1024) + " KB) exceeds the 700 KB limit. Contact support to optimize storage.", "error");
      if (!bypassLoader) this.hideLoader();
      return { success: false, reason: 'storage_limit_exceeded', estimatedWireBytes: estimatedWireBytes };
    }

    if (estimatedWireBytes >= 550 * 1024 || estimatedBytes >= 550 * 1024) {
      console.warn("[Storage Limit Alert] Tenant document size for " + currentSchoolId + " is approaching limit: ~" + Math.round(estimatedWireBytes / 1024) + " KB (" + Math.round((estimatedWireBytes / 1048576) * 100) + "% of 1MB limit).");
      this.showToast("Your school's data is approaching storage limits (" + Math.round(estimatedWireBytes / 1024) + " KB).", "warning");
    }

    return {
      success: true,
      currentSchoolId: currentSchoolId,
      docRef: docRef,
      payload: payload,
      estimatedWireBytes: estimatedWireBytes,
      allowWipe: allowWipe
    };
  },

  save: function(bypassLoader, options) {
    if (typeof sessionStorage !== 'undefined' && sessionStorage.getItem("isImpersonating") === "true") {
      console.warn("[Security] Write blocked: Super Admin impersonation mode.");
      this.showToast("View-only mode. Changes not saved during impersonation.", "warning");
      return Promise.resolve(false);
    }
    var self = this;
    self._pendingSaveCount = (self._pendingSaveCount || 0) + 1;
    if (typeof self.updateSyncStatusUI === 'function') self.updateSyncStatusUI();
    var runSave = function() {
      return self._executeSave(bypassLoader, options).finally(function() {
        self._pendingSaveCount = Math.max(0, (self._pendingSaveCount || 1) - 1);
        if (typeof self.updateSyncStatusUI === 'function') self.updateSyncStatusUI();
      });
    };
    var current = self._saveQueue || Promise.resolve();
    var next = current.then(runSave, runSave);
    var timeoutId = null;
    var queueTimeout = new Promise(function(resolve) {
      timeoutId = setTimeout(function() {
        timeoutId = null;
        console.warn('[Save Queue] Previous save exceeded 8000ms; releasing queue for next save.');
        resolve();
      }, 8000);
    });
    var queueDone = next.then(function() {
      if (timeoutId !== null) clearTimeout(timeoutId);
    }, function() {
      if (timeoutId !== null) clearTimeout(timeoutId);
    });
    self._saveQueue = Promise.race([queueDone, queueTimeout]);
    return next;
  },

  _executeSave: async function(bypassLoader, options) {
    if (typeof sessionStorage !== 'undefined' && sessionStorage.getItem("isImpersonating") === "true") {
      console.warn("[Security] Write blocked: Super Admin impersonation mode.");
      this.showToast("View-only mode. Changes not saved during impersonation.", "warning");
      return false;
    }
    var effectiveBypassLoader = bypassLoader || (typeof navigator !== 'undefined' && navigator.onLine === false);
    if (!effectiveBypassLoader) {
      this.showLoader('Saving...');
    }
    try {
      var prep = this.prepareSavePayload(options, effectiveBypassLoader);
      if (!prep || !prep.success) {
        return false;
      }
      var currentSchoolId = prep.currentSchoolId;
      var docRef = prep.docRef;
      var payload = prep.payload;
      var allowWipe = prep.allowWipe;

      // CHANGE 2: Subcollection Safety Net — diff and sync any mutated student docs
      if (this.isStudentsMigrated(currentSchoolId) && window.firestore && (this && typeof this.getDb === "function" ? this.getDb() : (window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db))) {
        await this.syncStoreStudentsToSubcollection(currentSchoolId);
      }

      // SCALED ARCHITECTURE: Sync mutated notices, notifications, trash, audit logs to subcollections
      if (this.isStorageVersion2(currentSchoolId) && window.firestore && (this && typeof this.getDb === "function" ? this.getDb() : (window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db))) {
        await this.syncStoreV2Subcollections(currentSchoolId);
      }

      var selfExec = this;
      const saveFn = () => {
        var freshRootRef = window.firestore.doc((selfExec && typeof selfExec.getDb === "function" ? selfExec.getDb() : (window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db)), 'tenant_data', currentSchoolId);
        return window.firestore.setDoc(freshRootRef, payload, { merge: true });
      };
      const success = await this.saveWithRetry(saveFn);
      if (!success) {
        if (!bypassLoader) this.hideLoader();
        return false;
      }
      
      console.log('Successfully saved tenant data to Cloud Firestore for: ' + currentSchoolId);

      // FIX 2(c): Keep schools/{id} branding fields in sync when school admin updates settings
      if (this.currentUser && this.currentUser.role === 'admin' && currentSchoolId && window.firestore && window.firestore.updateDoc) {
        try {
          var sName = (payload.settings && payload.settings.schoolName) || (payload.settings && payload.settings.schoolInfo && payload.settings.schoolInfo.name) || '';
          var sLogo = (this.getLogoUrl && payload.settings) ? this.getLogoUrl(payload.settings) : ((payload.settings && (payload.settings.logoStorageUrl || payload.settings.logoUrl)) || '');
          var sTagline = (payload.settings && payload.settings.tagline) || (payload.settings && payload.settings.schoolInfo && payload.settings.schoolInfo.tagline) || '';

          var schoolDocRef = window.firestore.doc((this && typeof this.getDb === "function" ? this.getDb() : (window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db)), 'schools', currentSchoolId);
          await window.firestore.updateDoc(schoolDocRef, {
            school_name: sName,
            logo_url: sLogo,
            tagline: sTagline
          });
          if (this.matchedSchool) {
            this.matchedSchool.school_name = sName;
            this.matchedSchool.logo_url = sLogo;
            this.matchedSchool.tagline = sTagline;
          }
          console.log('[Branding Sync] Successfully updated schools/' + currentSchoolId + ' branding fields.');
        } catch (syncErr) {
          console.warn('[Branding Sync] Note on syncing schools/' + currentSchoolId + ':', syncErr);
        }
      }

      if (allowWipe) {
        delete this.store.allowCollectionWipe;
        delete this.allowCollectionWipe;
      }
      if (payload.students) {
        this.liveServerStudentCount = payload.students.length;
        this._serverStudentsBaseline = payload.students.slice();
      }
      if (payload.teachers) {
        this.liveServerTeacherCount = payload.teachers.length;
        this._serverTeachersBaseline = payload.teachers.slice();
      }
      if (payload.settings) {
        this._serverSettingsBaseline = Object.assign({}, payload.settings);
      }
      
      // Update localStorage cache to match
      try {
        localStorage.setItem('cached_tenant_data_' + currentSchoolId, JSON.stringify(payload));
      } catch (err) {
        console.warn('Failed to write secondary cache to localStorage:', err);
      }
      
      if (!bypassLoader) {
        this.hideLoader();
      }
      this.adminIsDirty = false;
      this.updateDirtyIndicator();
      if (this.onSaveSuccessNavigate) {
        var cb = this.onSaveSuccessNavigate;
        this.onSaveSuccessNavigate = null;
        cb();
      }
      return true;
    } catch (e) {
      console.error('Failed to save data to Firestore:', e);
      if (!bypassLoader) {
        this.hideLoader();
      }
      var isPermDenied = e && (e.code === 'permission-denied' || (e.message && e.message.includes('PERMISSION_DENIED')));
      if (isFirestoreTerminatedError(e) || (e && e.message && e.message.indexOf('Please refresh the page') !== -1)) {
        this.showToast('Session connection reset. Please refresh the page and try saving again.', 'error');
      } else if (isPermDenied) {
        this.showToast('Please refresh your browser to update the app.', 'warning', 10000);
        if (typeof window.checkServerVersion === 'function') window.checkServerVersion();
      } else {
        this.showToast('Failed to save changes to Firestore. Please check your connection.', 'error');
      }
      return false;
    }
  },

  _unsubscribeAllListeners: function(includeSchoolsListener) {
    if (this.tenantListenerUnsubscribe) {
      try { this.tenantListenerUnsubscribe(); } catch (e) { console.warn('Error unsubscribing tenantListener:', e); }
      this.tenantListenerUnsubscribe = null;
    }
    if (this._tenantRetryTimer) {
      clearTimeout(this._tenantRetryTimer);
      this._tenantRetryTimer = null;
    }
    if (includeSchoolsListener && this.schoolsListenerUnsubscribe) {
      try { this.schoolsListenerUnsubscribe(); } catch (e) { console.warn('Error unsubscribing schoolsListener:', e); }
      this.schoolsListenerUnsubscribe = null;
    }
    if (this._attendanceListeners) {
      var aKeys = Object.keys(this._attendanceListeners);
      for (var i = 0; i < aKeys.length; i++) {
        if (typeof this._attendanceListeners[aKeys[i]] === 'function') {
          try { this._attendanceListeners[aKeys[i]](); } catch (e) { console.warn('Error unsubscribing attendance listener:', e); }
        }
      }
    }
    this._attendanceListeners = {};
    if (this._feesListeners) {
      var fKeys = Object.keys(this._feesListeners);
      for (var j = 0; j < fKeys.length; j++) {
        if (typeof this._feesListeners[fKeys[j]] === 'function') {
          try { this._feesListeners[fKeys[j]](); } catch (e) { console.warn('Error unsubscribing fee listener:', e); }
        }
      }
    }
    this._feesListeners = {};
    if (this._studentsSubcollectionUnsubscribe) {
      try { this._studentsSubcollectionUnsubscribe(); } catch (e) { console.warn('Error unsubscribing students listener:', e); }
      this._studentsSubcollectionUnsubscribe = null;
    }
    if (this._studentsSubcollectionRetryTimer) {
      clearTimeout(this._studentsSubcollectionRetryTimer);
      this._studentsSubcollectionRetryTimer = null;
    }
    if (this._teacherAttListenerUnsubscribe) {
      try { this._teacherAttListenerUnsubscribe(); } catch (e) {}
      this._teacherAttListenerUnsubscribe = null;
    }
    if (this._paymentSubmissionsUnsubscribe) {
      try { this._paymentSubmissionsUnsubscribe(); } catch (e) {}
      this._paymentSubmissionsUnsubscribe = null;
    }
  },

  resetTenantSession: function(newSchoolId) {
    console.log('[Tenant Isolation] Tearing down tenant session. Transitioning to:', newSchoolId || 'none');

    // 1-3b. Unsubscribe tenant, attendance, fees, students and v2 listeners cleanly
    this._unsubscribeAllListeners(false);

    this._attendanceMonths = {};
    this._attendanceFirstSnapDone = {};
    this._feesYears = {};
    this._feesFirstSnapDone = {};
    this._studentsSubcollectionSchoolId = null;
    this._studentsSubcollectionActive = false;
    this._studentsSubcollectionErrored = false;
    this._studentsSubcollectionErrorCount = 0;
    this._studentsSubcollectionLoading = false;
    this._v2SubcollectionsLoading = false;
    this.studentsSubcollectionReady = null;
    this._resolveStudentsSubcollectionReady = null;
    this._rejectStudentsSubcollectionReady = null;
    this._lastServerStudentsMap = null;
    this._subcollectionEverLoaded = false;
    this._frozenRootStudents = null;
    this._homeworkLoadedForSchool = null;
    if (this.store) this.store.homework = [];
    if (this._pendingDocPaths && typeof this._pendingDocPaths.clear === 'function') {
      this._pendingDocPaths.clear();
    }
    this._pendingWriteOps = 0;
    this._pendingSaveCount = 0;

    // 4. Purge local tenant storage caches to prevent cross-school contamination
    try {
      for (var k = localStorage.length - 1; k >= 0; k--) {
        var keyName = localStorage.key(k);
        if (keyName && keyName.startsWith('cached_tenant_data_')) {
          localStorage.removeItem(keyName);
        }
      }
    } catch (e) {
      console.warn('Error clearing cached_tenant_data_ from localStorage:', e);
    }

    // 5. Hard reset in-memory store to pristine baseline
    var preservedSchools = (this.store && this.store.schools) ? this.store.schools : [];
    this.store = this.getInitialStore();
    this.store.schools = preservedSchools;
    this.store.currentSchoolId = newSchoolId || '';
    this.currentUser = null;
    this.tenantInitialized = false;
    this.initialServerStudentCount = 0;
    this.initialServerTeacherCount = 0;
    this.liveServerStudentCount = 0;
    this.liveServerTeacherCount = 0;
    this._serverStudentsBaseline = null;
    this._serverTeachersBaseline = null;
    this._serverTrashBaseline = null;
    this._serverSettingsBaseline = null;
  },

  // ---------- Subcollection Compatibility Layer (Dual-Read / Single-Write) ----------
  _attendanceMonths: {},
  _attendanceListeners: {},
  _feesYears: {},
  _feesListeners: {},
  _studentsSubcollectionUnsubscribe: null,
  _lastServerStudentsMap: null,
  _subcollectionEverLoaded: false,
  _frozenRootStudents: null,

  isStudentsMigrated: function(schoolId) {
    var sid = schoolId || (this.store && this.store.currentSchoolId) || localStorage.getItem('impersonate_school_id') || '';
    if (!sid) return false;
    return !!((this.store && this.store.settings && this.store.settings.studentsMigrated === true) || (this.store && this.store.studentsMigrated === true));
  },

  isStudentsDualWrite: function(schoolId) {
    if (!this.isStudentsMigrated(schoolId)) return false;
    return !!(this.store && this.store.settings && this.store.settings.studentsDualWrite === true);
  },

  saveStudentStatus: async function(schoolId, studentId, updates) {
    if (typeof sessionStorage !== 'undefined' && sessionStorage.getItem("isImpersonating") === "true") {
      console.warn("[Security] Write blocked: Super Admin impersonation mode.");
      SchoolApp.showToast("View-only mode. Changes not saved during impersonation.", "warning");
      return { success: false, reason: 'impersonating' };
    }

    var sid = schoolId || this.currentSchoolId || (this.store && this.store.currentSchoolId) || '';
    if (!sid) {
      console.error('[saveStudentStatus] Missing schoolId');
      return { success: false, reason: 'missing_school_id' };
    }

    var db = (window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db);
    var fs = window.firestore;
    if (!db || !fs) {
      console.error('[saveStudentStatus] Firestore not initialized');
      return { success: false, reason: 'firestore_uninitialized' };
    }

    // 1. Update in-memory SchoolApp.store.students
    var currentStudents = (this.store && this.store.students || []).slice();
    var existingIdx = currentStudents.findIndex(function(s) { return s.id === studentId; });
    if (existingIdx !== -1) {
      currentStudents[existingIdx] = Object.assign({}, currentStudents[existingIdx], updates);
    } else {
      console.warn('[saveStudentStatus] Student ' + studentId + ' not found in local store.');
    }
    if (this.store) {
      this.store.students = currentStudents;
    }

    // 2. Storage Mode Branch
    var isMigrated = typeof this.isStudentsMigrated === 'function' && this.isStudentsMigrated(sid);

    if (isMigrated) {
      // Subcollection Mode: field-level updateDoc on tenant_data/{sid}/students/{studentId}
      var studentDocRef = fs.doc(db, 'tenant_data', sid, 'students', studentId);
      await fs.updateDoc(studentDocRef, updates);

      // If dual write is active for probation, also update root students array
      if (typeof this.isStudentsDualWrite === 'function' && this.isStudentsDualWrite(sid)) {
        var rootDocRef = fs.doc(db, 'tenant_data', sid);
        await fs.updateDoc(rootDocRef, { students: currentStudents });
      }
    } else {
      // Root Mode: field-level updateDoc on root doc for students array only
      // (Never drops other students in the array)
      var rootDocRef = fs.doc(db, 'tenant_data', sid);
      await fs.updateDoc(rootDocRef, { students: currentStudents });
    }

    // 3. Update localStorage cache if present
    try {
      var cachedRaw = localStorage.getItem('cached_tenant_data_' + sid);
      if (cachedRaw) {
        var cached = JSON.parse(cachedRaw);
        cached.students = currentStudents;
        localStorage.setItem('cached_tenant_data_' + sid, JSON.stringify(cached));
      }
    } catch (err) {
      console.warn('Cache update warning:', err);
    }

    return { success: true };
  },

  isStorageVersion2: function(schoolId) {
    var sid = schoolId || (this.store && this.store.currentSchoolId) || localStorage.getItem('impersonate_school_id') || '';
    if (!sid) return false;
    var settings = (this.store && this.store.settings) || {};
    return typeof settings.storageVersion === 'number' && settings.storageVersion >= 2;
  },

  isFeeLogMigrated: function(schoolId) {
    var sid = schoolId || (this.store && this.store.currentSchoolId) || localStorage.getItem('impersonate_school_id') || '';
    if (!sid) return false;
    return !!(this.store && this.store.settings && this.store.settings.feeLogMigrated === true);
  },

  isFeeLogSubcollection: function(schoolId) {
    var sid = schoolId || (this.store && this.store.currentSchoolId) || localStorage.getItem('impersonate_school_id') || '';
    if (!sid) return false;
    return this.isFeeLogMigrated(sid) || this.isStorageVersion2(sid) || this.isRestructured(sid);
  },

  loadFeeActivityLogs: async function(loadMore) {
    var schoolId = this.currentSchoolId || (this.store && this.store.currentSchoolId);
    if (!schoolId || !window.firestore || !(window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db)) return [];
    if (!this.store) this.store = {};
    if (!Array.isArray(this.store.feeActivityLog)) this.store.feeActivityLog = [];

    var collRef = window.firestore.collection((window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db), 'tenant_data', schoolId, 'fee_activity_logs');
    var q;
    var pageSize = 100;

    try {
      if (loadMore && this._lastFeeLogDoc && window.firestore.startAfter) {
        q = window.firestore.query(collRef, window.firestore.orderBy('timestamp', 'desc'), window.firestore.startAfter(this._lastFeeLogDoc), window.firestore.limit(pageSize));
      } else {
        q = window.firestore.query(collRef, window.firestore.orderBy('timestamp', 'desc'), window.firestore.limit(pageSize));
        if (!loadMore) {
          this._lastFeeLogDoc = null;
        }
      }

      var snap = await window.firestore.getDocs(q);
      var fetched = [];
      snap.forEach(function(docSnap) {
        var d = docSnap.data();
        d.id = docSnap.id;
        fetched.push(d);
      });

      if (snap.docs.length > 0) {
        this._lastFeeLogDoc = snap.docs[snap.docs.length - 1];
      }
      this._feeLogsHasMore = (snap.docs.length === pageSize);

      var self = this;
      var logMap = new Map();
      // Keep existing in-memory / root logs
      (this.store.feeActivityLog || []).forEach(function(l) {
        if (l && l.id) logMap.set(l.id, l);
      });
      // Merge fetched subcollection records
      fetched.forEach(function(l) {
        if (l && l.id) logMap.set(l.id, l);
      });
      var merged = Array.from(logMap.values());
      merged.sort(function(a, b) {
        var tA = a.timestamp || a.date || '';
        var tB = b.timestamp || b.date || '';
        return new Date(tB).getTime() - new Date(tA).getTime();
      });
      this.store.feeActivityLog = merged;
      this._feeLogsLoaded = true;
      return this.store.feeActivityLog;
    } catch (e) {
      console.warn('[Fees] Failed to load fee_activity_logs subcollection:', e);
      this._feeLogsLoaded = true;
      return this.store.feeActivityLog;
    }
  },

  loadAllFeeActivityLogs: async function() {
    var schoolId = this.currentSchoolId || (this.store && this.store.currentSchoolId);
    if (!schoolId || !window.firestore || !(window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db)) return this.store.feeActivityLog || [];
    try {
      var collRef = window.firestore.collection((window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db), 'tenant_data', schoolId, 'fee_activity_logs');
      var snap = await window.firestore.getDocs(collRef);
      var fetched = [];
      snap.forEach(function(docSnap) {
        var d = docSnap.data();
        d.id = docSnap.id;
        fetched.push(d);
      });
      var logMap = new Map();
      (this.store.feeActivityLog || []).forEach(function(l) { if (l && l.id) logMap.set(l.id, l); });
      fetched.forEach(function(l) { if (l && l.id) logMap.set(l.id, l); });
      var allLogs = Array.from(logMap.values());
      allLogs.sort(function(a, b) {
        var tA = a.timestamp || a.date || '';
        var tB = b.timestamp || b.date || '';
        return new Date(tB).getTime() - new Date(tA).getTime();
      });
      this.store.feeActivityLog = allLogs;
      this._feeLogsHasMore = false;
      this._feeLogsLoaded = true;
      return allLogs;
    } catch (e) {
      console.warn('[Fees] Failed to load all fee_activity_logs:', e);
      return this.store.feeActivityLog || [];
    }
  },

  isSchoolAccessVerified: function(schoolId) {
    if (!this.currentUser) return false;
    var currentSchoolId = schoolId || (this.store && this.store.currentSchoolId) || this.currentSchoolId;
    if (this._verifiedSchoolAccess && this._verifiedSchoolAccess.schoolId === currentSchoolId) {
      return true;
    }
    if (typeof sessionStorage !== 'undefined') {
      var sUid = sessionStorage.getItem('erp_active_session_uid');
      var sSchool = sessionStorage.getItem('erp_active_school_id');
      if (sUid && sSchool === currentSchoolId) return true;
    }
    return false;
  },

  attachAuthenticatedListeners: function(schoolId) {
    schoolId = schoolId || (this.store && this.store.currentSchoolId) || this.currentSchoolId;
    if (!this.currentUser || !this.isSchoolAccessVerified(schoolId)) {
      console.warn('[Listeners] Gated: session not authenticated or school_access unverified for school ' + schoolId);
      return;
    }
    var store = this.store || {};
    var settings = store.settings || {};
    if (settings.studentsMigrated === true) {
      this.initStudentsSubcollectionListener(schoolId);
    }
    if (settings.storageVersion >= 2) {
      this.loadV2Subcollections(schoolId);
    }
    if (this.isRestructured(schoolId)) {
      var currentYM = new Date().toISOString().slice(0, 7);
      var currentYr = String(new Date().getFullYear());
      var self = this;
      if (typeof self.loadAttendanceMonth === 'function') {
        self.loadAttendanceMonth(currentYM).then(function() {
          if (typeof self.listenToAttendanceMonth === 'function') {
            self.listenToAttendanceMonth(currentYM);
          }
        });
      }
      if (!self.isTeacher() && typeof self.loadFeesYear === 'function') {
        self.loadFeesYear(currentYr).then(function() {
          if (typeof self.listenToFeesYear === 'function') {
            self.listenToFeesYear(currentYr);
          }
          if (self.currentPage === 'fees' && window.FeesModule && typeof window.FeesModule.render === 'function') {
            window.FeesModule.render();
          }
        });
      }
    }
    if (this.isAdmin() && !this.isTeacher() && typeof this.listenToPaymentSubmissions === 'function') {
      this.listenToPaymentSubmissions(schoolId);
    }
  },

  listenToPaymentSubmissions: function(schoolId) {
    var self = this;
    if (!schoolId || !this.isAdmin() || this.isTeacher()) return;
    if (!window.firestore || typeof window.firestore.onSnapshot !== 'function') return;
    var db = (window.SchoolApp && typeof window.SchoolApp.getDb === 'function') ? window.SchoolApp.getDb() : window.db;
    if (!db) return;

    if (this._paymentSubmissionsUnsubscribe) {
      try { this._paymentSubmissionsUnsubscribe(); } catch (_) {}
      this._paymentSubmissionsUnsubscribe = null;
    }

    var collRef = window.firestore.collection(db, 'tenant_data', schoolId, 'payment_submissions');
    var firstLoad = true;
    var seenPendingIds = new Set();

    this._paymentSubmissionsUnsubscribe = window.firestore.onSnapshot(collRef, { includeMetadataChanges: true }, function(snap) {
      if (!self.store) self.store = {};
      var items = [];
      var newPendingCount = 0;
      snap.forEach(function(docSnap) {
        var d = docSnap.data() || {};
        d.id = docSnap.id;
        items.push(d);
        if (d.status === 'pending') {
          if (!firstLoad && !seenPendingIds.has(d.id)) {
            newPendingCount++;
          }
          seenPendingIds.add(d.id);
        }
      });
      items.sort(function(a, b) {
        return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
      });
      self.store.paymentSubmissions = items;

      if (!firstLoad && newPendingCount > 0) {
        if (!self.store.notifications) self.store.notifications = [];
        var latestPending = items.find(function(x) { return x.status === 'pending'; });
        if (latestPending) {
          self.store.notifications.unshift({
            id: 'notif_' + latestPending.id,
            type: 'payment_submission',
            title: 'New UPI Payment Submission',
            message: (latestPending.studentName || 'Student') + ' submitted UPI proof of ₹' + Number(latestPending.amount || 0).toLocaleString('en-IN') + ' (UTR: ' + (latestPending.utr || '') + ')',
            timestamp: latestPending.createdAt || new Date().toISOString(),
            read: false
          });
          if (typeof self.updateNotificationBadge === 'function') self.updateNotificationBadge();
        }
        if (typeof self.showToast === 'function') {
          self.showToast('New parent UPI payment submission received (' + newPendingCount + '). Check Fees → Payment Requests.', 'info');
        }
      }
      firstLoad = false;

      var pendTotal = items.filter(function(x) { return x.status === 'pending'; }).length;
      var badgeEl = document.getElementById('payment-requests-badge');
      if (badgeEl) {
        badgeEl.textContent = pendTotal > 0 ? String(pendTotal) : '';
        badgeEl.style.display = pendTotal > 0 ? 'inline-flex' : 'none';
      }
      if (self.currentPage === 'fees' && window.FeesModule && typeof window.FeesModule.render === 'function') {
        window.FeesModule.render();
      }
    }, function(err) {
      if (err && err.code !== 'permission-denied') {
        console.warn('[PaymentSubmissions Listener] error:', err && err.message ? err.message : err);
      }
    });
  },

  initStudentsSubcollectionListener: function(schoolId) {
    var self = this;
    if (!window.firestore || !(window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db) || !schoolId) return;
    if (!this.currentUser || !this.isSchoolAccessVerified(schoolId)) {
      console.warn('[Listeners] Students listener blocked: user unauthenticated or school_access unverified.');
      return;
    }

    // Attached ONCE per school per session. Re-attached only if schoolId changes or listener errored.
    if (this._studentsSubcollectionSchoolId === schoolId &&
        this._studentsSubcollectionActive &&
        !this._studentsSubcollectionErrored) {
      return;
    }

    // If switching to a different school, clean up old listener and reset state
    if (this._studentsSubcollectionSchoolId && this._studentsSubcollectionSchoolId !== schoolId) {
      if (this._studentsSubcollectionUnsubscribe) {
        try { this._studentsSubcollectionUnsubscribe(); } catch (e) {}
        this._studentsSubcollectionUnsubscribe = null;
      }
      if (this._studentsSubcollectionRetryTimer) {
        clearTimeout(this._studentsSubcollectionRetryTimer);
        this._studentsSubcollectionRetryTimer = null;
      }
      this._studentsSubcollectionErrorCount = 0;
      this._studentsSubcollectionErrored = false;
      this._studentsSubcollectionActive = false;
      this._subcollectionEverLoaded = false;
      this.studentsSubcollectionReady = null;
      this._resolveStudentsSubcollectionReady = null;
      this._rejectStudentsSubcollectionReady = null;
    }

    this._studentsSubcollectionSchoolId = schoolId;
    if (!this._subcollectionEverLoaded) {
      this._studentsSubcollectionLoading = true;
    }

    // Keep studentsSubcollectionReady stable across snapshots
    if (!this.studentsSubcollectionReady) {
      var resolveReady, rejectReady;
      this.studentsSubcollectionReady = new Promise(function(resolve, reject) {
        resolveReady = resolve;
        rejectReady = reject;
      });
      this._resolveStudentsSubcollectionReady = resolveReady;
      this._rejectStudentsSubcollectionReady = rejectReady;
    }

    this._attachStudentsSubcollectionListener(schoolId);
  },

  _attachStudentsSubcollectionListener: function(schoolId) {
    console.log('[Students Subcollection] Attached listener for ' + schoolId);
    var self = this;
    if (this._studentsSubcollectionUnsubscribe) {
      try { this._studentsSubcollectionUnsubscribe(); } catch (e) {}
      this._studentsSubcollectionUnsubscribe = null;
    }

    this._studentsSubcollectionActive = true;
    this._studentsSubcollectionErrored = false;

    try {
      var collRef = window.firestore.collection((window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db), 'tenant_data', schoolId, 'students');
      this._studentsSubcollectionUnsubscribe = window.firestore.onSnapshot(collRef, { includeMetadataChanges: true }, function(snap) {
        if (!snap) return;
        self._studentsSubcollectionErrorCount = 0;
        self._studentsSubcollectionErrored = false;

        var subStudents = [];
        var newServerMap = new Map();
        snap.forEach(function(d) {
          var item = d.data();
          subStudents.push(item);
          newServerMap.set(item.id, JSON.parse(JSON.stringify(item)));
        });

        // Dual-read fallback: if subcollection is empty but root has students, fallback to root
        if (subStudents.length === 0 && Array.isArray(self.store.students) && self.store.students.length > 0 && !self._subcollectionEverLoaded) {
          console.warn('[Students Subcollection] Subcollection empty; retaining root fallback students.');
          self._studentsSubcollectionLoading = false;
          if (self._resolveStudentsSubcollectionReady) {
            self._resolveStudentsSubcollectionReady(self.store.students);
            self._resolveStudentsSubcollectionReady = null;
            self._rejectStudentsSubcollectionReady = null;
          }
          if (self.tenantInitialized && self.currentPage === 'dashboard' && typeof self.renderDashboard === 'function') {
            self.renderDashboard();
          }
          return;
        }

        self._studentsSubcollectionLoading = false;
        self._subcollectionEverLoaded = true;
        self._lastServerStudentsMap = newServerMap;
        self.store.students = subStudents;
        self.liveServerStudentCount = subStudents.length;
        self.initialServerStudentCount = subStudents.length;
        self._serverStudentsBaseline = subStudents.slice();

        if (self._resolveStudentsSubcollectionReady) {
          self._resolveStudentsSubcollectionReady(subStudents);
          self._resolveStudentsSubcollectionReady = null;
          self._rejectStudentsSubcollectionReady = null;
        }

        // Auto-refresh active tab if relevant
        if (self.tenantInitialized && self.currentPage === 'dashboard' && typeof self.renderDashboard === 'function') {
          self.renderDashboard();
        } else if (self.tenantInitialized && self.activeTab === 'students' && typeof window.StudentsModule !== 'undefined' && typeof window.StudentsModule.render === 'function') {
          window.StudentsModule.render();
        }
      }, function(err) {
        console.error('[Students Subcollection] Listener error:', err);
        self._studentsSubcollectionActive = false;
        self._studentsSubcollectionErrored = true;
        if (self._studentsSubcollectionUnsubscribe) {
          try { self._studentsSubcollectionUnsubscribe(); } catch (e) {}
          self._studentsSubcollectionUnsubscribe = null;
        }

        self._studentsSubcollectionErrorCount = (self._studentsSubcollectionErrorCount || 0) + 1;
        if (self._studentsSubcollectionErrorCount <= 3) {
          var backoffMs = Math.min(1000 * Math.pow(2, self._studentsSubcollectionErrorCount - 1), 8000);
          console.warn('[Students Subcollection] Retrying listener in ' + backoffMs + 'ms (attempt ' + self._studentsSubcollectionErrorCount + '/3)...');
          if (self._studentsSubcollectionRetryTimer) clearTimeout(self._studentsSubcollectionRetryTimer);
          self._studentsSubcollectionRetryTimer = setTimeout(function() {
            self._studentsSubcollectionRetryTimer = null;
            self._attachStudentsSubcollectionListener(schoolId);
          }, backoffMs);
        } else {
          console.error('[Students Subcollection] Max retries (3) reached. Listener stopped.');
          self._studentsSubcollectionLoading = false;
          if (self.tenantInitialized && self.currentPage === 'dashboard' && typeof self.renderDashboard === 'function') {
            self.renderDashboard();
          }
          if (self._rejectStudentsSubcollectionReady) {
            self._rejectStudentsSubcollectionReady(err);
            self._rejectStudentsSubcollectionReady = null;
            self._resolveStudentsSubcollectionReady = null;
          }
        }
      });
    } catch (e) {
      console.error('[Students Subcollection] Failed to initialize listener:', e);
      self._studentsSubcollectionActive = false;
      self._studentsSubcollectionErrored = true;
      self._studentsSubcollectionErrorCount = (self._studentsSubcollectionErrorCount || 0) + 1;
      if (self._studentsSubcollectionErrorCount <= 3) {
        var backoffMs = Math.min(1000 * Math.pow(2, self._studentsSubcollectionErrorCount - 1), 8000);
        if (self._studentsSubcollectionRetryTimer) clearTimeout(self._studentsSubcollectionRetryTimer);
        self._studentsSubcollectionRetryTimer = setTimeout(function() {
          self._studentsSubcollectionRetryTimer = null;
          self._attachStudentsSubcollectionListener(schoolId);
        }, backoffMs);
      } else {
        self._studentsSubcollectionLoading = false;
        if (self.tenantInitialized && self.currentPage === 'dashboard' && typeof self.renderDashboard === 'function') {
          self.renderDashboard();
        }
        if (self._rejectStudentsSubcollectionReady) {
          self._rejectStudentsSubcollectionReady(e);
          self._rejectStudentsSubcollectionReady = null;
          self._resolveStudentsSubcollectionReady = null;
        }
      }
    }
  },

  loadStudentsSubcollectionAsync: async function(schoolId, timeoutMs) {
    var self = this;
    if (!schoolId) schoolId = (this.store && this.store.currentSchoolId) || '';
    if (!schoolId || !window.firestore || !(window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db)) return [];

    timeoutMs = timeoutMs || 10000;

    // If already listening and ready promise exists, wait on it with timeout
    if (this.studentsSubcollectionReady) {
      var timeoutPromise = new Promise(function(_, reject) {
        setTimeout(function() { reject(new Error('Students subcollection load timed out')); }, timeoutMs);
      });
      try {
        return await Promise.race([this.studentsSubcollectionReady, timeoutPromise]);
      } catch (err) {
        console.warn('[Students Subcollection] Promise.race fallback to getDocs:', err.message);
      }
    }

    // Direct getDocs fallback
    var collRef = window.firestore.collection((window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db), 'tenant_data', schoolId, 'students');
    var snap = await window.firestore.getDocs(collRef);
    var students = [];
    var newServerMap = new Map();
    snap.forEach(function(d) {
      var item = d.data();
      students.push(item);
      newServerMap.set(item.id, JSON.parse(JSON.stringify(item)));
    });
    self._subcollectionEverLoaded = true;
    self._lastServerStudentsMap = newServerMap;
    self.store.students = students;
    self.liveServerStudentCount = students.length;
    self.initialServerStudentCount = students.length;
    self._serverStudentsBaseline = students.slice();
    return students;
  },

  syncStoreV2Subcollections: async function(schoolId) {
    if (!schoolId || !window.firestore || !(window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db)) return;
    var fs = window.firestore;
    var db = (window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db);

    try {
      // 1. Sync Notices
      if (Array.isArray(this.store.notices)) {
        var serverNotices = this._serverNoticesMap || new Map();
        for (var i = 0; i < this.store.notices.length; i++) {
          var n = this.store.notices[i];
          if (!n || !n.id) continue;
          var cached = serverNotices.get(n.id);
          if (!cached || JSON.stringify(cached) !== JSON.stringify(n)) {
            var nRef = fs.doc(db, 'tenant_data', schoolId, 'notices', n.id);
            await fs.setDoc(nRef, n, { merge: true });
            serverNotices.set(n.id, JSON.parse(JSON.stringify(n)));
          }
        }
      }

      // 2. Sync Notifications
      if (Array.isArray(this.store.notifications)) {
        var serverNotifs = this._serverNotificationsMap || new Map();
        for (var j = 0; j < this.store.notifications.length; j++) {
          var notif = this.store.notifications[j];
          if (!notif || !notif.id) continue;
          var cachedN = serverNotifs.get(notif.id);
          if (!cachedN || JSON.stringify(cachedN) !== JSON.stringify(notif)) {
            var notifRef = fs.doc(db, 'tenant_data', schoolId, 'notifications', notif.id);
            await fs.setDoc(notifRef, notif, { merge: true });
            serverNotifs.set(notif.id, JSON.parse(JSON.stringify(notif)));
          }
        }
      }

      // 3. Sync Trash
      if (Array.isArray(this.store.trash)) {
        var serverTrash = this._serverTrashMap || new Map();
        for (var k = 0; k < this.store.trash.length; k++) {
          var tr = this.store.trash[k];
          if (!tr || !tr.id) continue;
          var cachedTr = serverTrash.get(tr.id);
          if (!cachedTr || JSON.stringify(cachedTr) !== JSON.stringify(tr)) {
            var trRef = fs.doc(db, 'tenant_data', schoolId, 'trash', tr.id);
            await fs.setDoc(trRef, tr, { merge: true });
            serverTrash.set(tr.id, JSON.parse(JSON.stringify(tr)));
          }
        }
      }

      // 4. Sync Exam Audit Log
      if (Array.isArray(this.store.examAuditLog)) {
        var serverAudit = this._serverAuditMap || new Set();
        for (var aIdx = 0; aIdx < this.store.examAuditLog.length; aIdx++) {
          var a = this.store.examAuditLog[aIdx];
          if (!a) continue;
          var aid = a.id || (a.timestamp + '_' + (a.studentId || '') + '_' + (a.termId || ''));
          if (!serverAudit.has(aid)) {
            a.id = aid;
            var aRef = fs.doc(db, 'tenant_data', schoolId, 'exam_audit_log', aid);
            await fs.setDoc(aRef, a, { merge: true });
            serverAudit.add(aid);
          }
        }
      }

      // 5. Sync Attendance Requests
      var allReqs = (this.store.attendanceRequests || []).concat(this.store.teacherCorrectionRequests || []);
      if (allReqs.length > 0) {
        var serverReqs = this._serverAttendanceRequestsMap || new Map();
        for (var rIdx = 0; rIdx < allReqs.length; rIdx++) {
          var req = allReqs[rIdx];
          if (!req || !req.id) continue;
          var cachedR = serverReqs.get(req.id);
          if (!cachedR || JSON.stringify(cachedR) !== JSON.stringify(req)) {
            var rRef = fs.doc(db, 'tenant_data', schoolId, 'attendance_requests', req.id);
            await fs.setDoc(rRef, req, { merge: true });
            serverReqs.set(req.id, JSON.parse(JSON.stringify(req)));
          }
        }
      }
    } catch (syncErr) {
      if (isFirestoreTerminatedError(syncErr) || (syncErr && syncErr.message && syncErr.message.indexOf('Please refresh the page') !== -1)) {
        throw syncErr;
      }
      console.warn('[V2 Subcollection Sync] Warning syncing subcollections:', syncErr);
    }

    // 6. Sync Portal Config (School Admin ONLY, separate try/catch to protect other syncs)
    if (this.isAdmin() && this.store.settings && this.store.settings.parentPortal) {
      try {
        var pp = this.store.settings.parentPortal;
        var isMigrated = (this.store.settings.studentsMigrated === true);
        var portalLight = {
          enabled: (pp.enabled === true && isMigrated),
          studentsMigrated: isMigrated,
          restructured: (this.store.settings.restructured === true),
          modules: {
            profile: pp.profile !== false,
            attendance: pp.attendance !== false,
            timetable: pp.timetable !== false,
            exams: pp.exams === true,
            reportCards: pp.reportCards === true,
            notices: pp.notices !== false,
            fees: pp.fees !== false,
            feePayment: pp.feePayment !== false
          },
          schoolName: (typeof this.getSchoolName === 'function' ? this.getSchoolName() : (this.store.settings.schoolName || '')),
          logoUrl: (typeof this.getLogoUrl === 'function' ? this.getLogoUrl() : (this.store.settings.logoUrl || '')),
          updatedAt: pp.updatedAt || new Date().toISOString()
        };

        var serverPortalConfig = this._serverPortalConfigMap || new Map();
        var cachedPortalConfig = serverPortalConfig.get(schoolId);
        // Compare structural fields excluding updatedAt to avoid spurious writes
        var isChanged = true;
        if (cachedPortalConfig) {
          var curComp = Object.assign({}, portalLight, { updatedAt: null });
          var cachedComp = Object.assign({}, cachedPortalConfig, { updatedAt: null });
          if (JSON.stringify(curComp) === JSON.stringify(cachedComp)) {
            isChanged = false;
          }
        }

        if (isChanged) {
          var pConfRef = fs.doc(db, 'tenant_data', schoolId, 'portal', 'config');
          await fs.setDoc(pConfRef, portalLight, { merge: true });
          serverPortalConfig.set(schoolId, JSON.parse(JSON.stringify(portalLight)));
          this._serverPortalConfigMap = serverPortalConfig;
        }
      } catch (portalSyncErr) {
        console.warn('[V2 Subcollection Sync] Portal config sync warning:', portalSyncErr.message);
      }
    }
  },

  getLocalMonthString: function(dateObj) {
    var d = dateObj || new Date();
    var year = d.getFullYear();
    var month = String(d.getMonth() + 1).padStart(2, '0');
    return year + '-' + month;
  },

  getLocalDateString: function(dateObj) {
    var d = dateObj || new Date();
    if (typeof d === 'string') d = new Date(d);
    if (isNaN(d.getTime())) d = new Date();
    var year = d.getFullYear();
    var month = String(d.getMonth() + 1).padStart(2, '0');
    var day = String(d.getDate()).padStart(2, '0');
    return year + '-' + month + '-' + day;
  },

  getSchoolCode: function(settings, schoolId) {
    settings = settings || (this.store && this.store.settings) || {};
    schoolId = schoolId || this.currentSchoolId || (this.store && this.store.currentSchoolId) || '';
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
    var cleanId = schoolId.split('_')[0].replace(/[^A-Za-z0-9]/g, '').toUpperCase();
    return cleanId || 'SCH';
  },

  getFinancialYear: function(dateStr, startMonth) {
    var sm = startMonth || (this.store && this.store.settings && this.store.settings.financialYearStartMonth) || 4;
    var d = dateStr ? new Date(dateStr) : new Date();
    if (isNaN(d.getTime())) d = new Date();
    var y = d.getFullYear();
    var m = d.getMonth() + 1;
    if (m >= sm) {
      return y + '-' + String(y + 1).slice(-2);
    } else {
      return (y - 1) + '-' + String(y).slice(-2);
    }
  },

  numberToIndianWords: function(num) {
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
  },

  getExtraCharges: function(settings) {
    var s = settings || (this.store && this.store.settings) || {};
    var raw = s.extraCharges;
    if (Array.isArray(raw)) return raw;
    if (raw && typeof raw === 'object') {
      return Object.keys(raw).map(function(k) { return raw[k]; }).filter(function(v) {
        return v && typeof v === 'object' && !Array.isArray(v) && (v.id !== undefined || v.amount !== undefined);
      });
    }
    return [];
  },

  getReceiptNumber: function(txn, settings, schoolId) {
    if (txn && txn.receiptNo) return txn.receiptNo;
    settings = settings || (this.store && this.store.settings) || {};
    schoolId = schoolId || (txn && txn.schoolId) || this.currentSchoolId || (this.store && this.store.currentSchoolId) || '';
    var schoolCode = this.getSchoolCode(settings, schoolId);
    var idPart = (txn && txn.id) ? String(txn.id).replace(/[^A-Za-z0-9]/g, '').slice(-8).toUpperCase() : '00000000';
    return 'RCP-' + schoolCode + '-' + idPart;
  },

  generateFeeReceiptNumber: async function(dateStr, schoolId) {
    schoolId = schoolId || this.currentSchoolId || (this.store && this.store.currentSchoolId) || '';
    var settings = (this.store && this.store.settings) || {};
    var schoolCode = this.getSchoolCode(settings, schoolId);
    var fy = this.getFinancialYear(dateStr);

    var maxRetries = 3;
    var lastErr = null;

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      console.warn('[Fees] Offline — cannot generate atomic receipt number.');
      return null;
    }

    if (window.firestore && (window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db) && typeof window.firestore.runTransaction === 'function') {
      var fs = window.firestore;
      var db = (window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db);
      var counterRef = fs.doc(db, 'tenant_data', schoolId, 'counters', 'fee_receipts');

      for (var attempt = 1; attempt <= maxRetries; attempt++) {
        try {
          var serialNum = await fs.runTransaction(db, async function(transaction) {
            var snap = await transaction.get(counterRef);
            var cur = 0;
            var data = (snap && typeof snap.data === 'function') ? snap.data() : (snap ? snap.data : null);
            var exists = (snap && typeof snap.exists === 'function') ? snap.exists() : !!(snap && snap.exists);
            if (exists && data && data[fy] !== undefined) {
              cur = parseInt(data[fy], 10) || 0;
            }
            var next = cur + 1;
            transaction.set(counterRef, { [fy]: next }, { merge: true });
            return next;
          });
          var padded = String(serialNum).padStart(6, '0');
          return schoolCode + '/' + fy + '/' + padded;
        } catch (err) {
          lastErr = err;
          if (attempt < maxRetries) {
            var backoffMs = (50 * Math.pow(2, attempt - 1)) + Math.floor(Math.random() * 25);
            await new Promise(function(resolve) { setTimeout(resolve, backoffMs); });
          }
        }
      }
      console.warn('[Fees] Failed to generate atomic receipt number after ' + maxRetries + ' attempts; leaving receiptNo unset for deterministic fallback:', lastErr);
      return null;
    }

    console.warn('[Fees] Firestore transaction API not available; leaving receiptNo unset for deterministic fallback.');
    return null;
  },

  generateCertificateNumber: async function(certType, student, dateStr, schoolId) {
    certType = (certType || 'bonafide').toLowerCase();
    var prefix = (certType === 'character' || certType === 'char') ? 'CHAR' : 'BON';
    var propName = (prefix === 'CHAR') ? 'characterCertNo' : 'bonafideCertNo';
    if (student && student[propName]) {
      return student[propName];
    }
    schoolId = schoolId || this.currentSchoolId || (this.store && this.store.currentSchoolId) || '';
    var fy = this.getFinancialYear(dateStr);
    var counterKey = prefix + '_' + fy;
    var maxRetries = 3;
    var lastErr = null;

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      if (typeof this.showToast === 'function') {
        this.showToast('No internet — certificate serial number needs a connection. Nothing was saved. Please retry when online.', 'error');
      }
      return null;
    }

    if (window.firestore && (window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db) && typeof window.firestore.runTransaction === 'function') {
      var fs = window.firestore;
      var db = (window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db);
      var counterRef = fs.doc(db, 'tenant_data', schoolId, 'counters', 'certificates');

      for (var attempt = 1; attempt <= maxRetries; attempt++) {
        try {
          var serialNum = await fs.runTransaction(db, async function(transaction) {
            var snap = await transaction.get(counterRef);
            var cur = 0;
            var data = (snap && typeof snap.data === 'function') ? snap.data() : (snap ? snap.data : null);
            var exists = (snap && typeof snap.exists === 'function') ? snap.exists() : !!(snap && snap.exists);
            if (exists && data && data[counterKey] !== undefined) {
              cur = parseInt(data[counterKey], 10) || 0;
            }
            var next = cur + 1;
            transaction.set(counterRef, { [counterKey]: next }, { merge: true });
            return next;
          });
          var padded = String(serialNum).padStart(6, '0');
          var generated = prefix + '/' + fy + '/' + padded;
          if (student) {
            student[propName] = generated;
            if (student.id && fs.setDoc && fs.doc) {
              var stuRef = fs.doc(db, 'tenant_data', schoolId, 'students', student.id);
              fs.setDoc(stuRef, { [propName]: generated }, { merge: true }).catch(function(e) {
                console.warn('[Documents] Failed to persist certificate number on student doc:', e);
              });
            }
          }
          return generated;
        } catch (err) {
          lastErr = err;
          if (attempt < maxRetries) {
            var backoffMs = (50 * Math.pow(2, attempt - 1)) + Math.floor(Math.random() * 25);
            await new Promise(function(resolve) { setTimeout(resolve, backoffMs); });
          }
        }
      }
      console.warn('[Documents] Failed to generate atomic certificate number after ' + maxRetries + ' attempts (refusing offline/local fallback):', lastErr);
      var lastMsg = (lastErr && lastErr.message) ? String(lastErr.message) : '';
      var lastCode = (lastErr && lastErr.code) ? String(lastErr.code) : '';
      var isNetErr = (typeof navigator !== 'undefined' && navigator.onLine === false) ||
        lastCode === 'unavailable' ||
        /unavailable|offline|network|failed to get document because the client is offline/i.test(lastCode + ' ' + lastMsg);
      if (typeof this.showToast === 'function') {
        this.showToast(isNetErr
          ? 'No internet — certificate serial number needs a connection. Nothing was saved. Please retry when online.'
          : 'Could not reserve certificate serial number. Please retry.', 'error');
      }
      return null;
    }

    console.warn('[Documents] Firestore transaction API unavailable — refusing local fallback certificate serial.');
    if (typeof this.showToast === 'function') {
      this.showToast('No internet — certificate serial number needs a connection. Nothing was saved. Please retry when online.', 'error');
    }
    return null;
  },

  loadTeacherAttendanceMonth: async function(schoolId, month) {
    if (!schoolId || !month || !window.firestore || !(window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db)) return;
    this._loadedAttendanceMonths = this._loadedAttendanceMonths || new Set();
    var cacheKey = schoolId + '_' + month;
    if (this._loadedAttendanceMonths.has(cacheKey)) return;
    this._loadedAttendanceMonths.add(cacheKey);

    var fs = window.firestore;
    var db = (window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db);
    try {
      var punchDocsSnap = await fs.getDocs(fs.collection(db, 'tenant_data', schoolId, 'teacher_attendance', month, 'teachers')).catch(function() { return null; });
      if (punchDocsSnap && !punchDocsSnap.empty) {
        var subPunches = [];
        punchDocsSnap.forEach(function(docSnap) {
          var d = docSnap.data();
          if (Array.isArray(d.records)) {
            subPunches = subPunches.concat(d.records);
          }
        });
        if (subPunches.length > 0) {
          var punchMap = new Map();
          (this.store.teacherAttendance || []).forEach(function(p) {
            if (p && (p.id || (p.teacherId && p.timestamp))) punchMap.set(p.id || (p.teacherId + '_' + p.timestamp), p);
          });
          subPunches.forEach(function(p) {
            if (p && (p.id || (p.teacherId && p.timestamp))) punchMap.set(p.id || (p.teacherId + '_' + p.timestamp), p);
          });
          this.store.teacherAttendance = Array.from(punchMap.values());
        }
      }
    } catch (err) {
      console.warn('[loadTeacherAttendanceMonth] Warning loading punches for ' + month, err);
    }
  },

  loadV2Subcollections: async function(schoolId) {
    if (!schoolId || !window.firestore || !(window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db) || this._isLoggingOut) return;
    if (!this.currentUser || !this.isSchoolAccessVerified(schoolId)) {
      console.warn('[Listeners] loadV2Subcollections blocked: user unauthenticated or school_access unverified.');
      return;
    }
    var fs = window.firestore;
    var db = (window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db);
    this._v2SubcollectionsLoading = true;

    try {
      // 1. Current month teacher attendance (LOCAL month in IST)
      var currentMonth = this.getLocalMonthString();
      await this.loadTeacherAttendanceMonth(schoolId, currentMonth);

      // 2. Notices (load latest 100 with fallback to unordered read + client sort so notices lacking 'date' are never excluded)
      var noticesQuery;
      try {
        if (typeof fs.query === 'function' && typeof fs.limit === 'function') {
          // Unordered read ensures notices lacking 'date' are never excluded by Firestore's orderBy
          noticesQuery = fs.query(fs.collection(db, 'tenant_data', schoolId, 'notices'), fs.limit(100));
        } else {
          noticesQuery = fs.collection(db, 'tenant_data', schoolId, 'notices');
        }
      } catch (e) {
        noticesQuery = fs.collection(db, 'tenant_data', schoolId, 'notices');
      }
      var noticesSnap = await fs.getDocs(noticesQuery).catch(async function() {
        try {
          return await fs.getDocs(fs.collection(db, 'tenant_data', schoolId, 'notices'));
        } catch (e) { return null; }
      });
      if (noticesSnap && !noticesSnap.empty) {
        var subNotices = [];
        this._serverNoticesMap = new Map();
        var self = this;
        noticesSnap.forEach(function(docSnap) {
          var d = docSnap.data();
          d.id = docSnap.id;
          subNotices.push(d);
          if (self._serverNoticesMap) self._serverNoticesMap.set(d.id, JSON.parse(JSON.stringify(d)));
        });
        this._lastNoticeDoc = noticesSnap.docs[noticesSnap.docs.length - 1];
        this._hasMoreNotices = noticesSnap.docs.length >= 100;
        var noticeMap = new Map();
        (this.store.notices || []).forEach(function(n) { if (n && n.id) noticeMap.set(n.id, n); });
        subNotices.forEach(function(n) { noticeMap.set(n.id, n); });
        var mergedNotices = Array.from(noticeMap.values());
        mergedNotices.sort(function(a, b) {
          var da = (a && (a.date || a.timestamp)) || '';
          var dbVal = (b && (b.date || b.timestamp)) || '';
          if (da < dbVal) return 1;
          if (da > dbVal) return -1;
          return 0;
        });
        this.store.notices = mergedNotices;
      } else {
        this._hasMoreNotices = false;
      }

      // 3. Notifications (load latest 100 with fallback)
      var notifsQuery;
      try {
        if (typeof fs.query === 'function' && typeof fs.orderBy === 'function' && typeof fs.limit === 'function') {
          notifsQuery = fs.query(fs.collection(db, 'tenant_data', schoolId, 'notifications'), fs.orderBy('timestamp', 'desc'), fs.limit(100));
        } else {
          notifsQuery = fs.collection(db, 'tenant_data', schoolId, 'notifications');
        }
      } catch (e) {
        notifsQuery = fs.collection(db, 'tenant_data', schoolId, 'notifications');
      }
      var notifsSnap = await fs.getDocs(notifsQuery).catch(async function() {
        try {
          return await fs.getDocs(fs.collection(db, 'tenant_data', schoolId, 'notifications'));
        } catch (e) { return null; }
      });
      // Safety fallback: if ordered query returned empty, try unordered read so notifications lacking 'timestamp' are not lost
      if (!notifsSnap || notifsSnap.empty) {
        try {
          var unordNotifsSnap = await fs.getDocs(fs.collection(db, 'tenant_data', schoolId, 'notifications'));
          if (unordNotifsSnap && !unordNotifsSnap.empty) {
            notifsSnap = unordNotifsSnap;
          }
        } catch (eFallNotifs) {}
      }
      if (notifsSnap && !notifsSnap.empty) {
        var subNotifs = [];
        this._serverNotificationsMap = new Map();
        var selfNotifs = this;
        notifsSnap.forEach(function(docSnap) {
          var d = docSnap.data();
          d.id = docSnap.id;
          subNotifs.push(d);
          if (selfNotifs._serverNotificationsMap) selfNotifs._serverNotificationsMap.set(d.id, JSON.parse(JSON.stringify(d)));
        });
        this._lastNotificationDoc = notifsSnap.docs[notifsSnap.docs.length - 1];
        this._hasMoreNotifications = notifsSnap.docs.length >= 100;
        var notifMap = new Map();
        (this.store.notifications || []).forEach(function(n) { if (n && n.id) notifMap.set(n.id, n); });
        subNotifs.forEach(function(n) { notifMap.set(n.id, n); });
        var mergedNotifs = Array.from(notifMap.values());
        mergedNotifs.sort(function(a, b) {
          var ta = (a && (a.timestamp || a.date || a.time)) || '';
          var tb = (b && (b.timestamp || b.date || b.time)) || '';
          if (ta < tb) return 1;
          if (ta > tb) return -1;
          return 0;
        });
        this.store.notifications = mergedNotifs;
      } else {
        this._hasMoreNotifications = false;
      }

      // 4. Attendance Requests
      var reqsSnap = await fs.getDocs(fs.collection(db, 'tenant_data', schoolId, 'attendance_requests')).catch(function() { return null; });
      if (reqsSnap && !reqsSnap.empty) {
        var subReqs = [];
        this._serverAttendanceRequestsMap = new Map();
        reqsSnap.forEach(function(docSnap) {
          var d = docSnap.data();
          d.id = docSnap.id;
          subReqs.push(d);
          SchoolApp._serverAttendanceRequestsMap.set(d.id, JSON.parse(JSON.stringify(d)));
        });
        var reqMap = new Map();
        (this.store.attendanceRequests || []).concat(this.store.teacherCorrectionRequests || []).forEach(function(r) {
          if (r && r.id) reqMap.set(r.id, r);
        });
        subReqs.forEach(function(r) { reqMap.set(r.id, r); });
        this.store.attendanceRequests = Array.from(reqMap.values());
        this.store.teacherCorrectionRequests = this.store.attendanceRequests;
      }

      // 5. Trash
      var trashSnap = await fs.getDocs(fs.collection(db, 'tenant_data', schoolId, 'trash')).catch(function() { return null; });
      if (trashSnap && !trashSnap.empty) {
        var subTrash = [];
        this._serverTrashMap = new Map();
        trashSnap.forEach(function(docSnap) {
          var d = docSnap.data();
          d.id = docSnap.id;
          subTrash.push(d);
          SchoolApp._serverTrashMap.set(d.id, JSON.parse(JSON.stringify(d)));
        });
        var trashMap = new Map();
        (this.store.trash || []).forEach(function(t) { if (t && t.id) trashMap.set(t.id, t); });
        subTrash.forEach(function(t) { trashMap.set(t.id, t); });
        this.store.trash = Array.from(trashMap.values());
      }

      // 6. Absence Intimations
      var intimSnap = await fs.getDocs(fs.collection(db, 'tenant_data', schoolId, 'absence_intimations')).catch(function() { return null; });
      if (intimSnap && !intimSnap.empty) {
        var subIntim = [];
        intimSnap.forEach(function(docSnap) {
          var d = docSnap.data();
          d.id = docSnap.id;
          subIntim.push(d);
        });
        var intimMap = new Map();
        (this.store.absenceIntimationLog || []).forEach(function(i) {
          if (i && (i.id || (i.studentId && i.date))) intimMap.set(i.id || (i.studentId + '_' + i.date), i);
        });
        subIntim.forEach(function(i) {
          if (i && (i.id || (i.studentId && i.date))) intimMap.set(i.id || (i.studentId + '_' + i.date), i);
        });
        this.store.absenceIntimationLog = Array.from(intimMap.values());
      }

      // 7. Exam Audit Log
      var auditSnap = await fs.getDocs(fs.collection(db, 'tenant_data', schoolId, 'exam_audit_log')).catch(function() { return null; });
      if (auditSnap && !auditSnap.empty) {
        var subAudit = [];
        this._serverExamAuditMap = new Map();
        auditSnap.forEach(function(docSnap) {
          var d = docSnap.data();
          d.id = docSnap.id;
          subAudit.push(d);
          SchoolApp._serverExamAuditMap.set(d.id, JSON.parse(JSON.stringify(d)));
        });
        var auditMap = new Map();
        (this.store.examAuditLog || []).forEach(function(a) {
          if (a && (a.id || a.timestamp)) auditMap.set(a.id || (a.action + '_' + a.timestamp), a);
        });
        subAudit.forEach(function(a) {
          if (a && (a.id || a.timestamp)) auditMap.set(a.id || (a.action + '_' + a.timestamp), a);
        });
        this.store.examAuditLog = Array.from(auditMap.values());
      }

      // 8. Fee activity logs
      if (this.isFeeLogSubcollection(schoolId)) {
        await this.loadFeeActivityLogs(false);
      }
    } catch (e) {
      if (!this._isLoggingOut) {
        console.warn('[loadV2Subcollections] Error loading subcollections for ' + schoolId, e);
      }
    } finally {
      this._v2SubcollectionsLoading = false;
      if (!this._isLoggingOut && this.tenantInitialized && this.currentPage === 'dashboard' && typeof this.renderDashboard === 'function') {
        this.renderDashboard();
      }
    }
  },

  loadOlderNotices: async function() {
    var schoolId = (this.store && this.store.currentSchoolId) || localStorage.getItem('impersonate_school_id') || '';
    if (!schoolId || !this._lastNoticeDoc || !window.firestore || !(window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db)) return 0;
    var fs = window.firestore;
    var db = (window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db);
    try {
      var q = (typeof fs.query === 'function' && typeof fs.startAfter === 'function' && typeof fs.limit === 'function')
        ? fs.query(
            fs.collection(db, 'tenant_data', schoolId, 'notices'),
            fs.startAfter(this._lastNoticeDoc),
            fs.limit(100)
          )
        : fs.collection(db, 'tenant_data', schoolId, 'notices');
      var snap = await fs.getDocs(q);
      if (snap && !snap.empty) {
        this._lastNoticeDoc = snap.docs[snap.docs.length - 1];
        this._hasMoreNotices = snap.docs.length >= 100;
        var newNotices = [];
        var self = this;
        snap.forEach(function(docSnap) {
          var d = docSnap.data();
          d.id = docSnap.id;
          newNotices.push(d);
          if (self._serverNoticesMap) self._serverNoticesMap.set(d.id, JSON.parse(JSON.stringify(d)));
        });
        var noticeMap = new Map();
        (this.store.notices || []).forEach(function(n) { if (n && n.id) noticeMap.set(n.id, n); });
        newNotices.forEach(function(n) { noticeMap.set(n.id, n); });
        var mergedNotices = Array.from(noticeMap.values());
        mergedNotices.sort(function(a, b) {
          var da = (a && (a.date || a.timestamp)) || '';
          var dbVal = (b && (b.date || b.timestamp)) || '';
          if (da < dbVal) return 1;
          if (da > dbVal) return -1;
          return 0;
        });
        this.store.notices = mergedNotices;
        return newNotices.length;
      } else {
        this._hasMoreNotices = false;
        return 0;
      }
    } catch (e) {
      console.warn('[Notices] Error loading older notices:', e);
      this._hasMoreNotices = false;
      return 0;
    }
  },

  loadOlderNotifications: async function() {
    var schoolId = (this.store && this.store.currentSchoolId) || localStorage.getItem('impersonate_school_id') || '';
    if (!schoolId || !this._lastNotificationDoc || !window.firestore || !(window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db)) return 0;
    var fs = window.firestore;
    var db = (window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db);
    try {
      var self = this;
      var q = fs.query(
        fs.collection(db, 'tenant_data', schoolId, 'notifications'),
        fs.orderBy('timestamp', 'desc'),
        fs.startAfter(this._lastNotificationDoc),
        fs.limit(100)
      );
      var snap = await fs.getDocs(q).catch(async function() {
        try {
          var unordQuery = fs.query(
            fs.collection(db, 'tenant_data', schoolId, 'notifications'),
            fs.startAfter(self._lastNotificationDoc),
            fs.limit(100)
          );
          return await fs.getDocs(unordQuery);
        } catch (e2) { return null; }
      });
      if (snap && !snap.empty) {
        this._lastNotificationDoc = snap.docs[snap.docs.length - 1];
        this._hasMoreNotifications = snap.docs.length >= 100;
        var newNotifs = [];
        snap.forEach(function(docSnap) {
          var d = docSnap.data();
          d.id = docSnap.id;
          newNotifs.push(d);
          if (self._serverNotificationsMap) self._serverNotificationsMap.set(d.id, JSON.parse(JSON.stringify(d)));
        });
        var notifMap = new Map();
        (this.store.notifications || []).forEach(function(n) { if (n && n.id) notifMap.set(n.id, n); });
        newNotifs.forEach(function(n) { notifMap.set(n.id, n); });
        var mergedNotifs = Array.from(notifMap.values());
        mergedNotifs.sort(function(a, b) {
          var ta = (a && (a.timestamp || a.date || a.time)) || '';
          var tb = (b && (b.timestamp || b.date || b.time)) || '';
          if (ta < tb) return 1;
          if (ta > tb) return -1;
          return 0;
        });
        this.store.notifications = mergedNotifs;
        return newNotifs.length;
      } else {
        this._hasMoreNotifications = false;
        return 0;
      }
    } catch (e) {
      console.warn('[Notifications] Error loading older notifications:', e);
      this._hasMoreNotifications = false;
      return 0;
    }
  },

  syncStoreStudentsToSubcollection: async function(currentSchoolId) {
    if (!currentSchoolId || !window.firestore || !(window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db)) return;
    try {
      var storeStudents = this.store.students || [];
      var serverMap = this._lastServerStudentsMap || new Map();
      var storeMap = new Map();
      var toWrite = [];
      var toSoftDelete = [];

      for (var i = 0; i < storeStudents.length; i++) {
        var s = storeStudents[i];
        if (!s || !s.id) continue;
        storeMap.set(s.id, s);

        if (!s.schoolId) s.schoolId = currentSchoolId;

        var serverItem = serverMap.get(s.id);
        if (!serverItem) {
          toWrite.push(s);
        } else {
          if (JSON.stringify(s) !== JSON.stringify(serverItem)) {
            toWrite.push(s);
          }
        }
      }

      // Check for removed students in memory (which become soft-deletes)
      serverMap.forEach(function(serverItem, sId) {
        if (!storeMap.has(sId) && serverItem.status !== 'Deleted' && !serverItem.inTrash) {
          toSoftDelete.push(serverItem);
        }
      });

      var totalMutations = toWrite.length + toSoftDelete.length;
      if (totalMutations > 0) {
        var stack = (new Error().stack || '').split('\n').slice(2, 5).join(' -> ');
        console.warn('[Students Subcollection Auto-Sync] Syncing ' + totalMutations + ' mutated student doc(s) (' + toWrite.length + ' writes, ' + toSoftDelete.length + ' soft-deletes) from SchoolApp.save(). Caller: ' + stack);

        var batchSize = 400;
        var allOps = [];
        for (var w = 0; w < toWrite.length; w++) {
          allOps.push({ type: 'set', student: toWrite[w] });
        }
        for (var d = 0; d < toSoftDelete.length; d++) {
          allOps.push({ type: 'softDelete', student: toSoftDelete[d] });
        }

        for (var b = 0; b < allOps.length; b += batchSize) {
          var chunk = allOps.slice(b, b + batchSize);
          var batch = window.firestore.writeBatch((window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db));
          for (var c = 0; c < chunk.length; c++) {
            var op = chunk[c];
            var ref = window.firestore.doc((window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db), 'tenant_data', currentSchoolId, 'students', op.student.id);
            if (op.type === 'set') {
              var sDoc = JSON.parse(JSON.stringify(op.student));
              sDoc.parentEmailNorm = (sDoc.parentEmailNorm || (sDoc.parentEmail || '').trim().toLowerCase());
              sDoc.secondaryParentEmailNorm = (sDoc.secondaryParentEmailNorm || (sDoc.secondaryParentEmail || '').trim().toLowerCase());
              batch.set(ref, sDoc);
            } else if (op.type === 'softDelete') {
              var origStatus = op.student.statusBeforeDelete || op.student.status || 'Active';
              batch.update(ref, {
                status: 'Deleted',
                statusBeforeDelete: origStatus,
                inTrash: true,
                deletedAt: new Date().toISOString(),
                'deletedBy.name': 'Admin'
              });
            }
          }
          await batch.commit();
        }

        // Update serverMap
        for (var uw = 0; uw < toWrite.length; uw++) {
          serverMap.set(toWrite[uw].id, JSON.parse(JSON.stringify(toWrite[uw])));
        }
        for (var ud = 0; ud < toSoftDelete.length; ud++) {
          var sd = toSoftDelete[ud];
          sd.status = 'Deleted';
          sd.inTrash = true;
          serverMap.set(sd.id, JSON.parse(JSON.stringify(sd)));
        }
        this._lastServerStudentsMap = serverMap;
      }
    } catch (err) {
      if (isFirestoreTerminatedError(err) || (err && err.message && err.message.indexOf('Please refresh the page') !== -1)) {
        throw err;
      }
      console.error('[Students Subcollection Auto-Sync] Error during subcollection sync:', err);
    }
  },

  isRestructured: function(schoolId) {
    var sid = schoolId || (this.store && this.store.currentSchoolId) || localStorage.getItem('impersonate_school_id');
    if (this.store && this.store.settings && this.store.settings.restructured === true) {
      return true;
    }
    if (this.store && this.store.restructured === true) {
      return true;
    }
    return false;
  },

  /* ===== ATTENDANCE DUAL-READ / SINGLE-WRITE ===== */
  loadAttendanceMonth: async function(yearMonth) {
    if (!yearMonth) {
      yearMonth = new Date().toISOString().slice(0, 7);
    }
    var currentSchoolId = (this.store && this.store.currentSchoolId) || localStorage.getItem('impersonate_school_id') || '';
    if (!currentSchoolId) return [];

    // 1. If in local memory cache, return it
    if (this._attendanceMonths[yearMonth] && this._attendanceMonths[yearMonth].length > 0) {
      return this._attendanceMonths[yearMonth];
    }

    // 2. Dual-read: try reading from subcollection: tenant_data/{schoolId}/attendance_months/{yearMonth}/classes
    try {
      if (window.firestore && (window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db)) {
        var classesColl = window.firestore.collection((window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db), 'tenant_data', currentSchoolId, 'attendance_months', yearMonth, 'classes');
        var snap = await window.firestore.getDocs(classesColl);
        if (snap && !snap.empty) {
          var records = [];
          snap.forEach(function(docSnap) {
            var data = docSnap.data() || {};
            if (Array.isArray(data.records)) {
              records = records.concat(data.records);
            }
          });
          this._attendanceMonths[yearMonth] = records;
          this._mergeAttendanceRecordsIntoStore(yearMonth, records);
          return records;
        }

        // Backward compatibility: check if un-sharded month document exists
        var legacyDocRef = window.firestore.doc((window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db), 'tenant_data', currentSchoolId, 'attendance_months', yearMonth);
        var legacySnap = await window.firestore.getDoc(legacyDocRef);
        if (legacySnap && legacySnap.exists()) {
          var legData = legacySnap.data() || {};
          var legRecords = Array.isArray(legData.records) ? legData.records : [];
          this._attendanceMonths[yearMonth] = legRecords;
          this._mergeAttendanceRecordsIntoStore(yearMonth, legRecords);
          return legRecords;
        }
      }
    } catch (err) {
      console.warn('[Attendance] Error fetching attendance_months/' + yearMonth + '/classes:', err);
    }

    // 3. Fallback: check cold storage archive if configured and within date range
    if (this.store && this.store.settings && this.store.settings.attendanceArchive && this.store.settings.attendanceArchive.documentId) {
      try {
        if (window.firestore && (window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db)) {
          var archDocRef = window.firestore.doc((window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db), 'tenant_data', this.store.settings.attendanceArchive.documentId);
          var archSnap = await window.firestore.getDoc(archDocRef);
          if (archSnap && archSnap.exists()) {
            var archData = archSnap.data() || {};
            var archAtt = Array.isArray(archData.attendance) ? archData.attendance : [];
            var matchedArch = archAtt.filter(function(a) { return a.date && a.date.startsWith(yearMonth); });
            if (matchedArch.length > 0) {
              this._attendanceMonths[yearMonth] = matchedArch;
              this._mergeAttendanceRecordsIntoStore(yearMonth, matchedArch);
              return matchedArch;
            }
          }
        }
      } catch (archErr) {
        console.warn('[Attendance] Error checking archive document:', archErr);
      }
    }

    // 4. Fallback: if not in subcollection or tenant not restructured, fall back to legacy array
    var legacy = (this.store && this.store.attendance) || [];
    var matched = legacy.filter(function(a) { return a.date && a.date.startsWith(yearMonth); });
    if (matched.length > 0) {
      this._attendanceMonths[yearMonth] = matched;
    }
    return matched;
  },

  _mergeAttendanceRecordsIntoStore: function(yearMonth, records) {
    if (!this.store) return;
    if (!this.store.attendance) this.store.attendance = [];
    this.store.attendance = this.store.attendance.filter(function(a) {
      return !(a.date && a.date.startsWith(yearMonth));
    });
    for (var i = 0; i < records.length; i++) {
      this.store.attendance.push(records[i]);
    }
  },

  listenToAttendanceMonth: function(yearMonth) {
    if (!yearMonth) yearMonth = new Date().toISOString().slice(0, 7);
    var currentSchoolId = (this.store && this.store.currentSchoolId) || localStorage.getItem('impersonate_school_id') || '';
    if (!currentSchoolId || !this.isRestructured(currentSchoolId)) return;
    if (this._attendanceListeners[yearMonth]) return;

    var self = this;
    self._attendanceRetryCounts = self._attendanceRetryCounts || {};
    self._attendanceFirstSnapDone = self._attendanceFirstSnapDone || {};
    self._attendanceFirstSnapDone[yearMonth] = false;
    // F1: Hard cap: at most 3 retries per listener per page session
    if ((self._attendanceRetryCounts[yearMonth] || 0) >= 3) {
      console.warn('[Attendance Listener] Hard cap reached (3 retries) for ' + yearMonth + ' in this session; skipping listener attach.');
      return;
    }

    if (window.firestore && (window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db) && window.firestore.onSnapshot && window.firestore.collection) {
      var classesColl = window.firestore.collection((window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db), 'tenant_data', currentSchoolId, 'attendance_months', yearMonth, 'classes');

      function _scheduleAttendanceRetry() {
        self._attendanceRetryCounts[yearMonth] = (self._attendanceRetryCounts[yearMonth] || 0) + 1;
        var attempt = self._attendanceRetryCounts[yearMonth];
        if (attempt > 3) {
          console.warn('[Attendance Listener] Hard cap reached (3/3 retries) for ' + yearMonth + '; stopping retries.');
          return;
        }
        var delay = [1000, 2000, 4000][attempt - 1] || 1000;
        console.warn('[Attendance Listener] Retrying for ' + yearMonth + ' (attempt ' + attempt + '/3) in ' + delay + 'ms...');
        setTimeout(async function() {
          try {
            if (window.auth && window.auth.currentUser) {
              await window.auth.currentUser.getIdToken(true);
            }
            self.listenToAttendanceMonth(yearMonth);
          } catch (retryErr) {
            console.warn('[Attendance Listener] Retry error for ' + yearMonth + ' (attempt ' + attempt + '/3):', retryErr && retryErr.message);
            if ((self._attendanceRetryCounts[yearMonth] || 0) < 3) {
              _scheduleAttendanceRetry();
            }
          }
        }, delay);
      }

      var unsub = window.firestore.onSnapshot(classesColl, { includeMetadataChanges: true }, function(snap) {
        // F1: Reset retry counter ONLY on server-confirmed snapshots
        if (snap && snap.metadata && snap.metadata.fromCache === false) {
          self._attendanceRetryCounts[yearMonth] = 0;
        }
        if (snap && typeof snap.docChanges === 'function' && snap.docChanges().length === 0 && self._attendanceFirstSnapDone[yearMonth]) return;
        self._attendanceFirstSnapDone[yearMonth] = true;
        if (snap && !snap.empty) {
          var records = [];
          snap.forEach(function(docSnap) {
            var data = docSnap.data() || {};
            if (Array.isArray(data.records)) {
              records = records.concat(data.records);
            }
          });
          self._attendanceMonths[yearMonth] = records;
          self._mergeAttendanceRecordsIntoStore(yearMonth, records);
          if (self.currentPage === 'attendance' && window.AttendanceModule && typeof window.AttendanceModule.render === 'function') {
            window.AttendanceModule.render();
          } else if (self.currentPage === 'dashboard') {
            self.renderDashboard();
          }
        }
      }, function(err) {
        console.warn('[Attendance Listener] error on ' + yearMonth + ':', err && err.message ? err.message : err);
        if (self._attendanceListeners[yearMonth]) {
          try { self._attendanceListeners[yearMonth](); } catch (_) {}
          delete self._attendanceListeners[yearMonth];
        }
        _scheduleAttendanceRetry();
      });
      this._attendanceListeners[yearMonth] = unsub;
    }
  },

  saveAttendanceRecord: async function(record, bypassLoader) {
    if (typeof sessionStorage !== 'undefined' && sessionStorage.getItem("isImpersonating") === "true") {
      console.warn("[Security] Write blocked: Super Admin impersonation mode.");
      this.showToast("View-only mode. Changes not saved during impersonation.", "warning");
      return false;
    }
    var currentSchoolId = (this.store && this.store.currentSchoolId) || localStorage.getItem('impersonate_school_id') || '';
    if (!currentSchoolId) {
      console.error('[Attendance] Save blocked: No active school context.');
      return false;
    }
    var ym = (record && record.date ? record.date : new Date().toISOString().split('T')[0]).slice(0, 7);

    // Update in-memory store
    var self = this;
    if (!this.store.attendance) this.store.attendance = [];
    var idx = this.store.attendance.findIndex(function(a) {
      return a.id === record.id || (a.date === record.date &&
        self.classesMatch(a.class, record.class, a.section, record.section) &&
        String(a.section).toLowerCase().trim() === String(record.section).toLowerCase().trim());
    });
    if (idx !== -1) {
      this.store.attendance[idx] = record;
    } else {
      this.store.attendance.push(record);
    }

    // Update in-memory month cache
    if (!this._attendanceMonths[ym]) {
      this._attendanceMonths[ym] = this.store.attendance.filter(function(a) { return a.date && a.date.startsWith(ym); });
    } else {
      var mIdx = this._attendanceMonths[ym].findIndex(function(a) {
        return a.id === record.id || (a.date === record.date &&
          self.classesMatch(a.class, record.class, a.section, record.section) &&
          String(a.section).toLowerCase().trim() === String(record.section).toLowerCase().trim());
      });
      if (mIdx !== -1) {
        this._attendanceMonths[ym][mIdx] = record;
      } else {
        this._attendanceMonths[ym].push(record);
      }
    }

    // Single-write: If restructured, write targeted document to attendance_months/{ym}/classes/{classId}
    if (this.isRestructured(currentSchoolId)) {
      if (!bypassLoader) this.showLoader('Saving attendance...');
      try {
        var classId = String(record.class);
        var classRecords = (this._attendanceMonths[ym] || []).filter(function(a) {
          return self.classesMatch(a.class, record.class, a.section, record.section);
        });
        var saveFn = () => {
          var docRef = window.firestore.doc((self && typeof self.getDb === "function" ? self.getDb() : (window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db)), 'tenant_data', currentSchoolId, 'attendance_months', ym, 'classes', classId);
          return window.firestore.setDoc(docRef, { records: JSON.parse(JSON.stringify(classRecords)) });
        };
        var success = await this.saveWithRetry(saveFn);
        if (success) {
          console.log('[Attendance] Successfully saved class ' + classId + ' attendance to attendance_months/' + ym + '/classes/' + classId);
          return true;
        }
        return false;
      } catch (err) {
        console.error('[Attendance] Save failed:', err);
        this.showToast(isFirestoreTerminatedError(err) ? 'Session connection reset. Please refresh the page and try saving again.' : ('Save failed: ' + (err.message || 'Check connection')), 'error');
        return false;
      } finally {
        if (!bypassLoader) this.hideLoader();
      }
    }

    // Fallback: If not restructured, use legacy full document save
    return await this.save(bypassLoader);
  },

  deleteAttendanceRecord: async function(recordOrId, bypassLoader) {
    if (typeof sessionStorage !== 'undefined' && sessionStorage.getItem("isImpersonating") === "true") {
      console.warn("[Security] Write blocked: Super Admin impersonation mode.");
      this.showToast("View-only mode. Changes not saved during impersonation.", "warning");
      return false;
    }
    var currentSchoolId = (this.store && this.store.currentSchoolId) || localStorage.getItem('impersonate_school_id') || '';
    if (!currentSchoolId) {
      console.error('[Attendance] Delete blocked: No active school context.');
      return false;
    }
    var record = typeof recordOrId === 'object' && recordOrId !== null ? recordOrId :
      (this.store.attendance || []).find(function(a) { return a.id === recordOrId; });
    if (!record) return false;

    var id = record.id;
    var ym = (record.date || '').slice(0, 7);

    // Move to trash
    this.moveToTrash('attendance', id, 'Attendance: Class ' + record.class + '-' + record.section, this.formatDate(record.date), record);

    // Remove from in-memory store
    this.store.attendance = (this.store.attendance || []).filter(function(a) { return a.id !== id; });

    // Remove from in-memory month cache
    if (ym && this._attendanceMonths[ym]) {
      this._attendanceMonths[ym] = this._attendanceMonths[ym].filter(function(a) { return a.id !== id; });
    }

    if (!bypassLoader) this.showLoader('Deleting attendance record...');
    // Single-write: If restructured, update attendance_months/{ym}/classes/{classId} AND save trash to tenant doc
    if (this.isRestructured(currentSchoolId)) {
      try {
        if (ym && record.class) {
          var classId = String(record.class);
          var docRef = window.firestore.doc((window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db), 'tenant_data', currentSchoolId, 'attendance_months', ym, 'classes', classId);
          var classRecords = (this._attendanceMonths[ym] || []).filter(function(a) {
            return String(a.class) === String(record.class);
          });
          await window.firestore.setDoc(docRef, { records: JSON.parse(JSON.stringify(classRecords)) });
        }
        await this.save(true);
        return true;
      } catch (err) {
        console.error('[Attendance] Delete failed:', err);
        return false;
      } finally {
        if (!bypassLoader) this.hideLoader();
      }
    }

    try {
      return await this.save(true);
    } finally {
      if (!bypassLoader) this.hideLoader();
    }
  },

  /* ===== FEES DUAL-READ / SINGLE-WRITE ===== */
  loadFeesYear: async function(year) {
    if (this.isTeacher()) return [];
    if (!year) {
      year = String(new Date().getFullYear());
    }
    year = String(year);
    var currentSchoolId = (this.store && this.store.currentSchoolId) || localStorage.getItem('impersonate_school_id') || '';
    if (!currentSchoolId) return [];

    if (this._feesYears[year] && this._feesYears[year].length > 0) {
      this._mergeFeesIntoStore(year, this._feesYears[year]);
      return this._feesYears[year];
    }

    // Dual-read: try reading from subcollection: tenant_data/{schoolId}/fees_years/{year}
    // Dual-read: try reading from subcollection: tenant_data/{schoolId}/fees_years/{year}/months
    try {
      if (window.firestore && (window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db)) {
        var monthsColl = window.firestore.collection((window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db), 'tenant_data', currentSchoolId, 'fees_years', year, 'months');
        var snap = await window.firestore.getDocs(monthsColl);
        if (snap && !snap.empty) {
          var transactions = [];
          snap.forEach(function(docSnap) {
            var data = docSnap.data() || {};
            if (Array.isArray(data.transactions)) {
              transactions = transactions.concat(data.transactions);
            }
          });
          this._feesYears[year] = transactions;
          this._mergeFeesIntoStore(year, transactions);
          return transactions;
        }

        // Backward compatibility: check if un-sharded year document exists
        var legacyDocRef = window.firestore.doc((window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db), 'tenant_data', currentSchoolId, 'fees_years', year);
        var legacySnap = await window.firestore.getDoc(legacyDocRef);
        if (legacySnap && legacySnap.exists()) {
          var legData = legacySnap.data() || {};
          var legTxns = Array.isArray(legData.transactions) ? legData.transactions : [];
          this._feesYears[year] = legTxns;
          this._mergeFeesIntoStore(year, legTxns);
          return legTxns;
        }
      }
    } catch (err) {
      console.warn('[Fees] Error fetching fees_years/' + year + '/months:', err);
    }

    // Fallback: legacy array
    var legacy = (this.store && this.store.fees) || [];
    var matched = legacy.filter(function(f) { return f.date && String(f.date).startsWith(year); });
    if (matched.length > 0) {
      this._feesYears[year] = matched;
      this._mergeFeesIntoStore(year, matched);
    }
    return matched;
  },

  _mergeFeesIntoStore: function(year, transactions) {
    if (!this.store) return;
    if (!this.store.fees) this.store.fees = [];
    if (!Array.isArray(transactions)) return;

    var incomingMap = {};
    for (var i = 0; i < transactions.length; i++) {
      var t = transactions[i];
      if (t && t.id) {
        incomingMap[t.id] = t;
      }
    }

    // Update existing records in store.fees in-place to support updates/status changes
    var updatedIds = new Set();
    for (var j = 0; j < this.store.fees.length; j++) {
      var existing = this.store.fees[j];
      if (existing && existing.id && incomingMap[existing.id]) {
        this.store.fees[j] = incomingMap[existing.id];
        updatedIds.add(existing.id);
      }
    }

    // Append newly inserted records that don't exist yet
    for (var k = 0; k < transactions.length; k++) {
      var incoming = transactions[k];
      if (incoming && incoming.id && !updatedIds.has(incoming.id)) {
        this.store.fees.push(incoming);
        updatedIds.add(incoming.id);
      }
    }

    // Keep _feesYears synchronized with current store.fees
    this._feesYears[year] = this.store.fees.filter(function(f) {
      return f.date && String(f.date).startsWith(year);
    });
  },

  listenToFeesYear: function(year) {
    if (this.isTeacher()) {
      console.warn('[Fees Listener] Blocked: Teacher role cannot attach fees listener.');
      return;
    }
    if (!year) year = String(new Date().getFullYear());
    year = String(year);
    var currentSchoolId = (this.store && this.store.currentSchoolId) || localStorage.getItem('impersonate_school_id') || '';
    if (!currentSchoolId || !this.isRestructured(currentSchoolId)) return;
    if (this._feesListeners[year]) return;

    var self = this;
    self._feesRetryCounts = self._feesRetryCounts || {};
    self._feesFirstSnapDone = self._feesFirstSnapDone || {};
    self._feesFirstSnapDone[year] = false;
    // F1: Hard cap: at most 3 retries per listener per page session
    if ((self._feesRetryCounts[year] || 0) >= 3) {
      console.warn('[Fees Listener] Hard cap reached (3 retries) for ' + year + ' in this session; skipping listener attach.');
      return;
    }

    if (window.firestore && (window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db) && window.firestore.onSnapshot && window.firestore.collection) {
      var monthsColl = window.firestore.collection((window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db), 'tenant_data', currentSchoolId, 'fees_years', year, 'months');

      function _scheduleFeesRetry() {
        self._feesRetryCounts[year] = (self._feesRetryCounts[year] || 0) + 1;
        var attempt = self._feesRetryCounts[year];
        if (attempt > 3) {
          console.warn('[Fees Listener] Hard cap reached (3/3 retries) for ' + year + '; stopping retries.');
          return;
        }
        var delay = [1000, 2000, 4000][attempt - 1] || 1000;
        console.warn('[Fees Listener] Retrying for ' + year + ' (attempt ' + attempt + '/3) in ' + delay + 'ms...');
        setTimeout(async function() {
          try {
            if (window.auth && window.auth.currentUser) {
              await window.auth.currentUser.getIdToken(true);
            }
            self.listenToFeesYear(year);
          } catch (retryErr) {
            console.warn('[Fees Listener] Retry error for ' + year + ' (attempt ' + attempt + '/3):', retryErr && retryErr.message);
            if ((self._feesRetryCounts[year] || 0) < 3) {
              _scheduleFeesRetry();
            }
          }
        }, delay);
      }

      var unsub = window.firestore.onSnapshot(monthsColl, { includeMetadataChanges: true }, function(snap) {
        // F1: Reset retry counter ONLY on server-confirmed snapshots
        if (snap && snap.metadata && snap.metadata.fromCache === false) {
          self._feesRetryCounts[year] = 0;
        }
        if (snap && typeof snap.docChanges === 'function' && snap.docChanges().length === 0 && self._feesFirstSnapDone[year]) return;
        self._feesFirstSnapDone[year] = true;
        if (snap && !snap.empty) {
          var transactions = [];
          snap.forEach(function(docSnap) {
            var data = docSnap.data() || {};
            if (Array.isArray(data.transactions)) {
              transactions = transactions.concat(data.transactions);
            }
          });
          self._mergeFeesIntoStore(year, transactions);
          if (self.currentPage === 'fees' && window.FeesModule && typeof window.FeesModule.render === 'function') {
            window.FeesModule.render();
          } else if (self.currentPage === 'dashboard') {
            self.renderDashboard();
          }
        }
      }, function(err) {
        console.warn('[Fees Listener] error on ' + year + ':', err && err.message ? err.message : err);
        if (self._feesListeners[year]) {
          try { self._feesListeners[year](); } catch (_) {}
          delete self._feesListeners[year];
        }

        // F1: Never retry when error is permission-denied AND user is a teacher
        var isPermDenied = (err && err.code === 'permission-denied');
        if (isPermDenied && self.isTeacher()) {
          console.warn('[Fees Listener] Permission-denied for teacher user; fees listener attachment prohibited.');
          return;
        }

        _scheduleFeesRetry();
      });
      this._feesListeners[year] = unsub;
    }
  },

  // SEC-10: Validate a fee transaction object before writing to Firestore.
  // Rejects non-finite amounts, negative amounts on non-reversal records, and
  // discounts that exceed the gross settlement amount.
  // Returns null on success; an error string on failure.
  _validateFeeTransaction: function(txn) {
    if (!txn || typeof txn !== 'object') return 'null transaction object';
    if (!txn.id || typeof txn.id !== 'string') return 'missing or invalid id';
    if (!txn.studentId) return 'missing studentId';
    if (txn.type !== 'due' && txn.type !== 'payment') return 'invalid type: ' + txn.type;

    var amt = Number(txn.amount);
    if (!isFinite(amt)) return 'non-finite amount: ' + String(txn.amount);

    var isReversal = txn.isReversal === true || txn.subType === 'reversal';
    if (!isReversal && amt < 0) return 'negative amount on non-reversal: ' + amt;

    if (txn.type === 'payment' && !isReversal) {
      var disc = Number(txn.discount || 0);
      if (!isFinite(disc) || disc < 0) return 'invalid discount: ' + String(txn.discount);
      var gross = Number(txn.grossAmount != null ? txn.grossAmount : (amt + disc));
      if (!isFinite(gross) || gross < 0) return 'invalid grossAmount: ' + String(txn.grossAmount);
      if (disc > gross + 0.01) return 'discount (' + disc + ') exceeds grossAmount (' + gross + ')';
    }

    return null; // valid
  },

  saveFeeTransaction: async function(txn, bypassLoader, logEntry) {
    this._lastFeeSaveBlockedReason = null;
    if (typeof sessionStorage !== 'undefined' && sessionStorage.getItem("isImpersonating") === "true") {
      this._lastFeeSaveBlockedReason = 'impersonating';
      console.warn("[Security] Write blocked: Super Admin impersonation mode.");
      this.showToast("View-only mode. Changes not saved during impersonation.", "warning");
      return false;
    }
    // SEC-10: Validate transaction amounts before Firestore write
    var _sec10err = this._validateFeeTransaction(txn);
    if (_sec10err) {
      this._lastFeeSaveBlockedReason = 'sec10';
      console.error('[Fees SEC-10] Transaction rejected:', _sec10err, txn);
      this.showToast('Transaction validation failed — record not saved.', 'error');
      return false;
    }
    var currentSchoolId = (this.store && this.store.currentSchoolId) || localStorage.getItem('impersonate_school_id') || '';
    if (!currentSchoolId) {
      console.error('[Fees] Save blocked: No active school context.');
      return false;
    }
    var isPayment = (txn && txn.type === 'payment');
    var isRestructuredSchool = this.isRestructured(currentSchoolId);
    if ((isPayment || isRestructuredSchool) && typeof navigator !== 'undefined' && navigator.onLine === false) {
      this._lastFeeSaveBlockedReason = 'offline';
      console.warn('[Fees] Write blocked while offline: fee payments require an online Firestore transaction.');
      this.showToast('No internet — fee payment needs a connection. Nothing was saved. Please retry when online.', 'error');
      return false;
    }

    var yr = String((txn && txn.date ? txn.date : new Date().toISOString()).slice(0, 4));
    var mo = String((txn && txn.date ? txn.date : new Date().toISOString()).slice(5, 7)) || 'unknown';
    var pendingSubmissionId = (txn && txn._paymentSubmissionId) ? String(txn._paymentSubmissionId) : '';
    if (txn && txn._paymentSubmissionId) {
      delete txn._paymentSubmissionId;
    }
    var cleanMemoryTxn = txn;

    if (!this.store.fees) this.store.fees = [];
    var prevStoreIdx = this.store.fees.findIndex(function(f) { return f.id === cleanMemoryTxn.id; });
    var hadPrevStoreItem = prevStoreIdx !== -1;
    var prevStoreItem = hadPrevStoreItem ? this.store.fees[prevStoreIdx] : null;
    if (hadPrevStoreItem) {
      this.store.fees[prevStoreIdx] = cleanMemoryTxn;
    } else {
      this.store.fees.push(cleanMemoryTxn);
    }

    var hadYearArray = Boolean(this._feesYears[yr]);
    var prevYearIdx = -1;
    var hadPrevYearItem = false;
    var prevYearItem = null;
    if (!hadYearArray) {
      this._feesYears[yr] = this.store.fees.filter(function(f) { return f.date && String(f.date).startsWith(yr); });
    } else {
      prevYearIdx = this._feesYears[yr].findIndex(function(f) { return f.id === txn.id; });
      hadPrevYearItem = prevYearIdx !== -1;
      prevYearItem = hadPrevYearItem ? this._feesYears[yr][prevYearIdx] : null;
      if (hadPrevYearItem) {
        this._feesYears[yr][prevYearIdx] = txn;
      } else {
        this._feesYears[yr].push(txn);
      }
    }

    var selfRefForRollback = this;
    var rollbackMemoryStore = function() {
      if (hadPrevStoreItem) {
        selfRefForRollback.store.fees[prevStoreIdx] = prevStoreItem;
      } else {
        selfRefForRollback.store.fees = (selfRefForRollback.store.fees || []).filter(function(f) { return f && f.id !== txn.id; });
      }
      if (!hadYearArray) {
        delete selfRefForRollback._feesYears[yr];
      } else if (hadPrevYearItem) {
        selfRefForRollback._feesYears[yr][prevYearIdx] = prevYearItem;
      } else {
        selfRefForRollback._feesYears[yr] = (selfRefForRollback._feesYears[yr] || []).filter(function(f) { return f && f.id !== txn.id; });
      }
    };

    // Single-write: If restructured, execute atomic transaction on month doc
    if (isRestructuredSchool) {
      if (!bypassLoader) this.showLoader('Recording fee transaction...');
      try {
        var fs = window.firestore;
        var db = (window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db);
        if ((typeof navigator !== 'undefined' && navigator.onLine === false) || !fs || !db || typeof fs.runTransaction !== 'function') {
          rollbackMemoryStore();
          this._lastFeeSaveBlockedReason = 'offline';
          console.warn('[Fees] Refusing non-transactional fallback save for fee transaction.');
          this.showToast('No internet — fee payment needs a connection. Nothing was saved. Please retry when online.', 'error');
          return false;
        }
        var docRef = fs.doc(db, 'tenant_data', currentSchoolId, 'fees_years', yr, 'months', mo);
        var needsReceiptNo = isPayment && !txn.receiptNo;
        var counterRef = (needsReceiptNo && fs && db) ? fs.doc(db, 'tenant_data', currentSchoolId, 'counters', 'fee_receipts') : null;
        var isSubcoll = this.isFeeLogSubcollection(currentSchoolId);
        var logDocRef = (logEntry && logEntry.id && isSubcoll && fs && db)
          ? fs.doc(db, 'tenant_data', currentSchoolId, 'fee_activity_logs', logEntry.id)
          : null;

        var fy = this.getFinancialYear(txn.date || new Date().toISOString().split('T')[0]);
        var schoolCode = this.getSchoolCode((this.store && this.store.settings) || {}, currentSchoolId);
        var self = this;

        var subId = pendingSubmissionId;
        var subRef = (subId && fs && db) ? fs.doc(db, 'tenant_data', currentSchoolId, 'payment_submissions', subId) : null;
        var cleanTxnToSave = Object.assign({}, txn);
        delete cleanTxnToSave._paymentSubmissionId;
        var reviewerName = (this.currentUser && (this.currentUser.name || this.currentUser.username || this.currentUser.email)) || 'Admin';

        var txnResult = await fs.runTransaction(db, async function(transaction) {
          // Reads first
          var monthSnap = await transaction.get(docRef);
          var counterSnap = counterRef ? await transaction.get(counterRef) : null;
          var subSnap = subRef ? await transaction.get(subRef) : null;

          if (subRef) {
            var sExists = subSnap && (typeof subSnap.exists === 'function' ? subSnap.exists() : !!subSnap.exists);
            if (!sExists) {
              throw new Error('SUBMISSION_NOT_FOUND: Payment submission no longer exists.');
            }
            var sData = (typeof subSnap.data === 'function') ? subSnap.data() : (subSnap.data || {});
            if (sData.status !== 'pending') {
              throw new Error('ALREADY_PROCESSED: Submission already ' + (sData.status || 'processed') + '.');
            }
          }

          var serverTxns = [];
          if (monthSnap && (typeof monthSnap.exists === 'function' ? monthSnap.exists() : monthSnap.exists)) {
            var data = (typeof monthSnap.data === 'function') ? monthSnap.data() : (monthSnap ? monthSnap.data : null);
            if (data && Array.isArray(data.transactions)) {
              serverTxns = data.transactions;
            }
          }

          // A2 Idempotency check: if transaction with this id/idempotencyKey already exists, return it without writing
          var existingTxn = serverTxns.find(function(f) {
            return f.id === txn.id || (txn.idempotencyKey && f.idempotencyKey === txn.idempotencyKey);
          });
          if (existingTxn) {
            console.warn('[Fees Idempotency] Payment ' + txn.id + ' already exists in month doc. Returning existing record without rewriting.');
            return { alreadyExists: true, txn: existingTxn };
          }

          // A3 Atomic receipt serial reservation inside the transaction
          if (needsReceiptNo && counterRef) {
            var cur = 0;
            var cExists = (typeof counterSnap.exists === 'function') ? counterSnap.exists() : !!(counterSnap && counterSnap.exists);
            var cData = (typeof counterSnap.data === 'function') ? counterSnap.data() : (counterSnap ? counterSnap.data : null);
            if (cExists && cData && cData[fy] !== undefined) {
              cur = parseInt(cData[fy], 10) || 0;
            }
            var nextSeq = cur + 1;
            var padded = String(nextSeq).padStart(6, '0');
            txn.receiptNo = schoolCode + '/' + fy + '/' + padded;
            if (logEntry) {
              logEntry.receiptNo = txn.receiptNo;
            }
            transaction.set(counterRef, { [fy]: nextSeq }, { merge: true });
          } else if (logEntry && txn.receiptNo) {
            logEntry.receiptNo = txn.receiptNo;
          }

          // A4 Two-tab / stale-array safety: append to fresh server copy inside transaction
          var updatedTxns = serverTxns.slice();
          updatedTxns.push(JSON.parse(JSON.stringify(txn)));
          transaction.set(docRef, { transactions: updatedTxns });

          if (subRef) {
            transaction.update(subRef, {
              status: 'approved',
              txnId: txn.id,
              receiptNo: txn.receiptNo || null,
              reviewedBy: reviewerName,
              reviewedAt: new Date().toISOString(),
              rejectReason: null
            });
          }

          return { alreadyExists: false, txn: txn };
        });

        var finalTxn = txnResult && txnResult.txn ? txnResult.txn : txn;
        if (finalTxn.receiptNo) {
          self.lastReceiptNo = finalTxn.receiptNo;
        }

        // Sync local memory store
        if (!self.store.fees) self.store.fees = [];
        var fIdx = self.store.fees.findIndex(function(f) {
          return f.id === finalTxn.id || (finalTxn.idempotencyKey && f.idempotencyKey === finalTxn.idempotencyKey);
        });
        if (fIdx !== -1) {
          self.store.fees[fIdx] = finalTxn;
        } else {
          self.store.fees.push(finalTxn);
        }

        if (!self._feesYears[yr]) {
          self._feesYears[yr] = self.store.fees.filter(function(f) { return f.date && String(f.date).startsWith(yr); });
        } else {
          var yIdx = self._feesYears[yr].findIndex(function(f) {
            return f.id === finalTxn.id || (finalTxn.idempotencyKey && f.idempotencyKey === finalTxn.idempotencyKey);
          });
          if (yIdx !== -1) {
            self._feesYears[yr][yIdx] = finalTxn;
          } else {
            self._feesYears[yr].push(finalTxn);
          }
        }

        // Sync in-memory feeActivityLog
        if (logEntry && logEntry.id) {
          if (!self.store.feeActivityLog) self.store.feeActivityLog = [];
          var lIdx = self.store.feeActivityLog.findIndex(function(l) { return l.id === logEntry.id; });
          if (lIdx !== -1) {
            self.store.feeActivityLog[lIdx] = logEntry;
          } else {
            self.store.feeActivityLog.unshift(logEntry);
          }
        }

        // Best-effort fee_activity_logs write outside the financial transaction
        if (logDocRef && logEntry) {
          try {
            if (finalTxn && finalTxn.receiptNo && !logEntry.receiptNo) {
              logEntry.receiptNo = finalTxn.receiptNo;
            }
            await fs.setDoc(logDocRef, JSON.parse(JSON.stringify(logEntry)));
          } catch (logErr) {
            console.warn('[Fees] Best-effort fee_activity_logs write failed (transaction already committed):', logErr);
          }
        } else if (self.store.feeActivityLog && !isSubcoll) {
          try {
            await self.save(true);
          } catch (logErr) {
            console.warn('[Fees] Best-effort root feeActivityLog save failed (transaction already committed):', logErr);
          }
        }

        console.log('[Fees] Successfully saved transaction (id: ' + finalTxn.id + ', receiptNo: ' + (finalTxn.receiptNo || 'none') + ') to fees_years/' + yr + '/months/' + mo);
        return true;
      } catch (err) {
        rollbackMemoryStore();
        console.error('[Fees] Save failed:', err);
        var errCode = (err && err.code) ? String(err.code) : '';
        var errMsg = (err && err.message) ? String(err.message) : '';
        var isNetworkErr = (typeof navigator !== 'undefined' && navigator.onLine === false) ||
          errCode === 'unavailable' ||
          /unavailable|offline|network|failed to get document because the client is offline/i.test(errCode + ' ' + errMsg);
        if (isNetworkErr) {
          this._lastFeeSaveBlockedReason = 'offline';
          this.showToast('No internet — fee payment needs a connection. Nothing was saved. Please retry when online.', 'error');
        } else if (errMsg.indexOf('ALREADY_PROCESSED') !== -1) {
          this._lastFeeSaveBlockedReason = 'already_processed';
          this.showToast('This payment submission has already been processed.', 'warning');
        } else {
          this.showToast('Save failed: ' + (errMsg || 'Check connection'), 'error');
        }
        return false;
      } finally {
        if (!bypassLoader) this.hideLoader();
      }
    }

    if (logEntry && logEntry.id) {
      if (!this.store.feeActivityLog) this.store.feeActivityLog = [];
      var lIdx = this.store.feeActivityLog.findIndex(function(l) { return l.id === logEntry.id; });
      if (lIdx !== -1) {
        this.store.feeActivityLog[lIdx] = logEntry;
      } else {
        this.store.feeActivityLog.unshift(logEntry);
      }
    }

    try {
      var legacyFs = window.firestore;
      var legacyDb = (window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db);
      if (pendingSubmissionId && legacyFs && legacyDb && typeof legacyFs.runTransaction === 'function') {
        var legSubRef = legacyFs.doc(legacyDb, 'tenant_data', currentSchoolId, 'payment_submissions', pendingSubmissionId);
        var legReviewer = (this.currentUser && (this.currentUser.name || this.currentUser.username || this.currentUser.email)) || 'Admin';
        await legacyFs.runTransaction(legacyDb, async function(tx) {
          var sSnap = await tx.get(legSubRef);
          if (!sSnap || !(typeof sSnap.exists === 'function' ? sSnap.exists() : sSnap.exists)) {
            throw new Error('SUBMISSION_NOT_FOUND');
          }
          var sData = typeof sSnap.data === 'function' ? sSnap.data() : sSnap.data;
          if (sData.status !== 'pending') {
            throw new Error('ALREADY_PROCESSED: Submission already ' + (sData.status || 'processed'));
          }
          tx.update(legSubRef, {
            status: 'approved',
            txnId: cleanMemoryTxn.id,
            receiptNo: cleanMemoryTxn.receiptNo || null,
            reviewedBy: legReviewer,
            reviewedAt: new Date().toISOString(),
            rejectReason: null
          });
        });
      }
      var saveOk = await this.save(bypassLoader);
      if (!saveOk && logEntry && logEntry.id && this.store.feeActivityLog) {
        this.store.feeActivityLog = this.store.feeActivityLog.filter(function(l) { return l && l.id !== logEntry.id; });
      }
      return saveOk;
    } catch (err) {
      rollbackMemoryStore();
      if (logEntry && logEntry.id && this.store.feeActivityLog) {
        this.store.feeActivityLog = this.store.feeActivityLog.filter(function(l) { return l && l.id !== logEntry.id; });
      }
      if (err && String(err.message || '').indexOf('ALREADY_PROCESSED') !== -1) {
        this._lastFeeSaveBlockedReason = 'already_processed';
        this.showToast('This payment submission has already been processed.', 'warning');
        return false;
      }
      throw err;
    }
  },

  saveFeeTransactions: async function(txns, bypassLoader, logEntries) {
    this._lastFeeSaveBlockedReason = null;
    if (typeof sessionStorage !== 'undefined' && sessionStorage.getItem("isImpersonating") === "true") {
      this._lastFeeSaveBlockedReason = 'impersonating';
      console.warn("[Security] Write blocked: Super Admin impersonation mode.");
      this.showToast("View-only mode. Changes not saved during impersonation.", "warning");
      return false;
    }
    if (!Array.isArray(txns) || txns.length === 0) return true;
    // SEC-10: Validate every transaction before any write
    var self = this;
    for (var _vi = 0; _vi < txns.length; _vi++) {
      var _sec10bulkErr = self._validateFeeTransaction(txns[_vi]);
      if (_sec10bulkErr) {
        self._lastFeeSaveBlockedReason = 'sec10';
        console.error('[Fees SEC-10] Bulk transaction rejected:', _sec10bulkErr, txns[_vi]);
        self.showToast('Transaction validation failed — records not saved.', 'error');
        return false;
      }
    }
    var currentSchoolId = (this.store && this.store.currentSchoolId) || localStorage.getItem('impersonate_school_id') || '';
    if (!currentSchoolId) {
      console.error('[Fees] Bulk save blocked: No active school context.');
      return false;
    }

    if (!this.store.fees) this.store.fees = [];

    // Group by yr and mo
    var byYearMonth = {};
    for (var i = 0; i < txns.length; i++) {
      var txn = txns[i];
      var yr = String((txn && txn.date ? txn.date : new Date().toISOString()).slice(0, 4));
      var mo = String((txn && txn.date ? txn.date : new Date().toISOString()).slice(5, 7)) || 'unknown';
      if (!byYearMonth[yr]) byYearMonth[yr] = {};
      if (!byYearMonth[yr][mo]) byYearMonth[yr][mo] = [];
      byYearMonth[yr][mo].push(txn);
    }

    if (this.isRestructured(currentSchoolId)) {
      if (!bypassLoader) this.showLoader('Saving ' + txns.length + ' fee transactions...');
      try {
        var yearKeys = Object.keys(byYearMonth);
        for (var y = 0; y < yearKeys.length; y++) {
          var yKey = yearKeys[y];
          if (!self._feesYears[yKey]) {
            self._feesYears[yKey] = self.store.fees.filter(function(f) { return f.date && String(f.date).startsWith(yKey); });
          }
          var monthKeys = Object.keys(byYearMonth[yKey]);
          for (var m = 0; m < monthKeys.length; m++) {
            var mKey = monthKeys[m];
            var newItems = byYearMonth[yKey][mKey];
            for (var k = 0; k < newItems.length; k++) {
              var foundIdx = self._feesYears[yKey].findIndex(function(f) { return f.id === newItems[k].id; });
              if (foundIdx !== -1) {
                self._feesYears[yKey][foundIdx] = newItems[k];
              } else {
                self._feesYears[yKey].push(newItems[k]);
              }
              var storeIdx = self.store.fees.findIndex(function(f) { return f.id === newItems[k].id; });
              if (storeIdx !== -1) {
                self.store.fees[storeIdx] = newItems[k];
              } else {
                self.store.fees.push(newItems[k]);
              }
            }
            var ymPrefix = yKey + '-' + mKey;
            var monthTxns = self._feesYears[yKey].filter(function(f) {
              return f.date && String(f.date).startsWith(ymPrefix);
            });
            var docRef = window.firestore.doc((window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db), 'tenant_data', currentSchoolId, 'fees_years', yKey, 'months', mKey);
            await window.firestore.setDoc(docRef, { transactions: JSON.parse(JSON.stringify(monthTxns)) });
          }
        }
        console.log('[Fees] Bulk saved ' + txns.length + ' transactions across months.');

        // Subcollection write for all v2 / restructured / feeLogMigrated schools (best-effort; never fail committed txns)
        var isSubcoll = this.isFeeLogSubcollection(currentSchoolId);
        if (isSubcoll) {
          if (Array.isArray(logEntries) && logEntries.length > 0) {
            try {
              var batch = window.firestore.writeBatch((window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db));
              var opCount = 0;
              for (var li = 0; li < logEntries.length; li++) {
                var le = logEntries[li];
                if (le && le.id) {
                  var lDocRef = window.firestore.doc((window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db), 'tenant_data', currentSchoolId, 'fee_activity_logs', le.id);
                  batch.set(lDocRef, JSON.parse(JSON.stringify(le)));
                  opCount++;
                  if (opCount >= 400) {
                    await batch.commit();
                    batch = window.firestore.writeBatch((window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db));
                    opCount = 0;
                  }
                }
              }
              if (opCount > 0) {
                await batch.commit();
              }
              console.log('[Fees] Bulk saved ' + logEntries.length + ' fee logs to subcollection.');
            } catch (logErr) {
              console.warn('[Fees] Best-effort bulk fee_activity_logs write failed (transactions already committed):', logErr);
            }
          }

          if (Array.isArray(logEntries) && logEntries.length > 0) {
            if (!self.store.feeActivityLog) self.store.feeActivityLog = [];
            var existingLogMap = new Map();
            self.store.feeActivityLog.forEach(function(l) { if (l && l.id) existingLogMap.set(l.id, l); });
            logEntries.forEach(function(l) { if (l && l.id) existingLogMap.set(l.id, l); });
            self.store.feeActivityLog = Array.from(existingLogMap.values());
            self.store.feeActivityLog.sort(function(a, b) {
              return new Date(b.timestamp || b.date || 0) - new Date(a.timestamp || a.date || 0);
            });
          }
          return true;
        }

        if (Array.isArray(logEntries) && logEntries.length > 0) {
          if (!self.store.feeActivityLog) self.store.feeActivityLog = [];
          var existingLogMap = new Map();
          self.store.feeActivityLog.forEach(function(l) { if (l && l.id) existingLogMap.set(l.id, l); });
          logEntries.forEach(function(l) { if (l && l.id) existingLogMap.set(l.id, l); });
          self.store.feeActivityLog = Array.from(existingLogMap.values());
          self.store.feeActivityLog.sort(function(a, b) {
            return new Date(b.timestamp || b.date || 0) - new Date(a.timestamp || a.date || 0);
          });
        }
        if (self.store.feeActivityLog) {
          try {
            await self.save(true);
          } catch (logErr) {
            console.warn('[Fees] Best-effort bulk root feeActivityLog save failed (transactions already committed):', logErr);
          }
        }
        return true;
      } catch (err) {
        console.error('[Fees] Bulk save failed:', err);
        return false;
      } finally {
        if (!bypassLoader) this.hideLoader();
      }
    }

    var addedIds = new Set();
    if (Array.isArray(logEntries) && logEntries.length > 0) {
      if (!this.store.feeActivityLog) this.store.feeActivityLog = [];
      var existingLogMap = new Map();
      this.store.feeActivityLog.forEach(function(l) { if (l && l.id) existingLogMap.set(l.id, l); });
      logEntries.forEach(function(l) {
        if (l && l.id) {
          existingLogMap.set(l.id, l);
          addedIds.add(l.id);
        }
      });
      this.store.feeActivityLog = Array.from(existingLogMap.values());
    }

    try {
      var saveOk = await this.save(bypassLoader);
      if (!saveOk && addedIds.size > 0 && this.store.feeActivityLog) {
        this.store.feeActivityLog = this.store.feeActivityLog.filter(function(l) {
          return !l || !addedIds.has(l.id);
        });
      }
      return saveOk;
    } catch (err) {
      if (addedIds.size > 0 && this.store.feeActivityLog) {
        this.store.feeActivityLog = this.store.feeActivityLog.filter(function(l) {
          return !l || !addedIds.has(l.id);
        });
      }
      throw err;
    }
  },

  deleteFeeTransaction: async function(txnId, txnDate, bypassLoader) {
    this._lastFeeSaveBlockedReason = null;
    if (typeof sessionStorage !== 'undefined' && sessionStorage.getItem("isImpersonating") === "true") {
      this._lastFeeSaveBlockedReason = 'impersonating';
      console.warn("[Security] Write blocked: Super Admin impersonation mode.");
      this.showToast("View-only mode. Changes not saved during impersonation.", "warning");
      return false;
    }
    var currentSchoolId = (this.store && this.store.currentSchoolId) || localStorage.getItem('impersonate_school_id') || '';
    if (!currentSchoolId) {
      console.error('[Fees] Delete blocked: No active school context.');
      return false;
    }
    var yr = txnDate ? String(txnDate).slice(0, 4) : '';
    var mo = txnDate ? String(txnDate).slice(5, 7) : 'unknown';

    var targetTxn = (this.store.fees || []).find(function(f) { return f.id === txnId; });

    this.store.fees = (this.store.fees || []).filter(function(f) {
      if (f.id === txnId) {
        if (!yr && f.date) yr = String(f.date).slice(0, 4);
        if (mo === 'unknown' && f.date) mo = String(f.date).slice(5, 7) || 'unknown';
        return false;
      }
      return true;
    });

    if (yr && this._feesYears[yr]) {
      this._feesYears[yr] = this._feesYears[yr].filter(function(f) { return f.id !== txnId; });
    }

    // Record activity log for delete
    var student = targetTxn ? (this.store.students || []).find(function(s) { return s.id === targetTxn.studentId; }) : null;
    var studentName = student ? (student.firstName + ' ' + (student.lastName || '')).trim() : (targetTxn ? (targetTxn.studentName || 'Student') : 'Student');
    var className = student ? (student.class + (student.section ? '-' + student.section : '')) : (targetTxn ? (targetTxn.className || '') : '');
    var adminName = this.currentUser ? (this.currentUser.username || this.currentUser.firstName || 'admin') : 'admin';
    var isSubcoll = this.isFeeLogSubcollection(currentSchoolId);

    var deleteLog = {
      id: this.generateId(),
      txnId: txnId,
      timestamp: new Date().toISOString(),
      studentId: targetTxn ? targetTxn.studentId : '',
      studentName: studentName,
      className: className,
      feeHeadName: 'Delete Transaction',
      amount: targetTxn ? -(targetTxn.amount || 0) : 0,
      addedBy: adminName,
      note: 'Deleted transaction: ' + txnId + (targetTxn && targetTxn.receiptNo ? ' (Receipt: ' + targetTxn.receiptNo + ')' : '')
    };

    if (!bypassLoader) this.showLoader('Deleting fee transaction...');
    if (this.isRestructured(currentSchoolId)) {
      try {
        if (yr) {
          var ymPrefix = yr + '-' + mo;
          var monthTxns = (this._feesYears[yr] || []).filter(function(f) {
            return f.date && String(f.date).startsWith(ymPrefix);
          });
          var docRef = window.firestore.doc((window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db), 'tenant_data', currentSchoolId, 'fees_years', yr, 'months', mo);
          await window.firestore.setDoc(docRef, { transactions: monthTxns });
        }
        if (isSubcoll && window.firestore && (window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db)) {
          try {
            var logDocRef = window.firestore.doc((window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db), 'tenant_data', currentSchoolId, 'fee_activity_logs', deleteLog.id);
            await window.firestore.setDoc(logDocRef, JSON.parse(JSON.stringify(deleteLog)));
          } catch (logErr) {
            console.warn('[Fees] Failed to write delete fee_activity_log:', logErr);
          }
        } else if (!isSubcoll) {
          try {
            if (!this.store.feeActivityLog) this.store.feeActivityLog = [];
            this.store.feeActivityLog.unshift(deleteLog);
            await this.save(true);
          } catch (logErr) {
            console.warn('[Fees] Failed to write root fee_activity_log:', logErr);
          }
        }
        if (!this.store.feeActivityLog) this.store.feeActivityLog = [];
        var dlIdx = this.store.feeActivityLog.findIndex(function(l) { return l.id === deleteLog.id; });
        if (dlIdx === -1) {
          this.store.feeActivityLog.unshift(deleteLog);
        }
        return true;
      } catch (err) {
        console.error('[Fees] Delete failed:', err);
        return false;
      } finally {
        if (!bypassLoader) this.hideLoader();
      }
    }

    if (deleteLog && deleteLog.id) {
      if (!this.store.feeActivityLog) this.store.feeActivityLog = [];
      var dlIdx = this.store.feeActivityLog.findIndex(function(l) { return l.id === deleteLog.id; });
      if (dlIdx === -1) {
        this.store.feeActivityLog.unshift(deleteLog);
      }
    }

    try {
      var saveOk = await this.save(true);
      if (!saveOk && deleteLog && deleteLog.id && this.store.feeActivityLog) {
        this.store.feeActivityLog = this.store.feeActivityLog.filter(function(l) { return l && l.id !== deleteLog.id; });
      }
      return saveOk;
    } catch (err) {
      if (deleteLog && deleteLog.id && this.store.feeActivityLog) {
        this.store.feeActivityLog = this.store.feeActivityLog.filter(function(l) { return l && l.id !== deleteLog.id; });
      }
      throw err;
    } finally {
      if (!bypassLoader) this.hideLoader();
    }
  },

  /* ===== EXAM MARKS DUAL-READ / SINGLE-WRITE ===== */
  _mergedTerms: {}, // cache tracker for restructured terms that have undergone dual-read merge
  _existingSubTerms: {}, // cache tracker for terms whose exam_marks/{termId} subcollection doc is confirmed to exist

  loadExamMarksTerm: async function(termId) {
    if (!termId) return {};
    var currentSchoolId = (this.store && this.store.currentSchoolId) || localStorage.getItem('impersonate_school_id') || '';
    if (!currentSchoolId) return {};

    var inMemData = (this.store.examMarks && this.store.examMarks[termId]) || null;
    var isRestr = this.isRestructured(currentSchoolId);

    // Non-restructured schools: behaviour unchanged
    if (!isRestr) {
      if (inMemData && Object.keys(inMemData).length > 0) {
        return inMemData;
      }
      try {
        if (window.firestore && (window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db)) {
          var docRefLegacy = window.firestore.doc((window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db), 'tenant_data', currentSchoolId, 'exam_marks', termId);
          var snapLegacy = await window.firestore.getDoc(docRefLegacy);
          if (snapLegacy && snapLegacy.exists()) {
            var legacySubData = snapLegacy.data() || {};
            if (!this.store.examMarks) this.store.examMarks = {};
            this.store.examMarks[termId] = legacySubData;
            return legacySubData;
          }
        }
      } catch (err) {
        console.warn('[Exam Marks] Error fetching exam_marks/' + termId + ':', err);
      }
      if (!this.store.examMarks) this.store.examMarks = {};
      return this.store.examMarks[termId] || {};
    }

    // Restructured schools: if already merged in this session, return in-memory cache
    var termCacheKey = currentSchoolId + '_' + termId;
    if (this._mergedTerms[termCacheKey] && inMemData && Object.keys(inMemData).length > 0) {
      return inMemData;
    }

    // Dual-read with per-student merge
    var subData = null;
    try {
      if (window.firestore && (window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db)) {
        var docRef = window.firestore.doc((window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db), 'tenant_data', currentSchoolId, 'exam_marks', termId);
        var snap = await window.firestore.getDoc(docRef);
        if (snap && snap.exists()) {
          subData = snap.data() || {};
          this._existingSubTerms[termCacheKey] = true;
        }
      }
    } catch (err) {
      console.warn('[Exam Marks] Error fetching subcollection exam_marks/' + termId + ':', err);
    }

    // Root examMarks data (present on initial login load or store)
    var rootData = (this.store.examMarks && this.store.examMarks[termId]) || {};

    var merged = {};
    if (subData && Object.keys(subData).length > 0 && rootData && Object.keys(rootData).length > 0) {
      // Both exist: merge per student (subcollection wins for overlapping students)
      var allClasses = {};
      Object.keys(rootData).forEach(function(c) { allClasses[c] = true; });
      Object.keys(subData).forEach(function(c) { allClasses[c] = true; });

      Object.keys(allClasses).forEach(function(c) {
        merged[c] = {};
        var allSecs = {};
        if (rootData[c]) Object.keys(rootData[c]).forEach(function(s) { allSecs[s] = true; });
        if (subData[c]) Object.keys(subData[c]).forEach(function(s) { allSecs[s] = true; });

        Object.keys(allSecs).forEach(function(s) {
          merged[c][s] = {};
          var rootStudents = (rootData[c] && rootData[c][s]) || {};
          var subStudents = (subData[c] && subData[c][s]) || {};

          // Add all root students first
          Object.keys(rootStudents).forEach(function(stuId) {
            merged[c][s][stuId] = rootStudents[stuId];
          });
          // Subcollection wins for overlapping students
          Object.keys(subStudents).forEach(function(stuId) {
            merged[c][s][stuId] = subStudents[stuId];
          });
        });
      });
    } else if (subData) {
      merged = subData;
    } else {
      merged = rootData;
    }

    if (!this.store.examMarks) this.store.examMarks = {};
    this.store.examMarks[termId] = merged;
    this._mergedTerms[termCacheKey] = true;
    return merged;
  },

  deleteExamMarksTerm: async function(termId) {
    if (typeof sessionStorage !== 'undefined' && sessionStorage.getItem("isImpersonating") === "true") {
      console.warn("[Security] Write blocked: Super Admin impersonation mode.");
      this.showToast("View-only mode. Changes not saved during impersonation.", "warning");
      return false;
    }
    var currentSchoolId = (this.store && this.store.currentSchoolId) || localStorage.getItem('impersonate_school_id') || '';
    if (!currentSchoolId) {
      console.error('[Exam Marks] Delete blocked: No active school context.');
      return false;
    }

    if (this.store.examMarks && this.store.examMarks[termId]) {
      delete this.store.examMarks[termId];
    }
    delete this._mergedTerms[currentSchoolId + '_' + termId];
    delete this._existingSubTerms[currentSchoolId + '_' + termId];

    if (this.isRestructured(currentSchoolId)) {
      try {
        if (window.firestore && window.firestore.deleteDoc) {
          var docRef = window.firestore.doc((window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db), 'tenant_data', currentSchoolId, 'exam_marks', termId);
          await window.firestore.deleteDoc(docRef);
          console.log('[Exam Marks] Successfully deleted term doc: exam_marks/' + termId);
        }
        await this.save(true);
        return true;
      } catch (err) {
        console.error('[Exam Marks] Delete term failed:', err);
        return false;
      }
    }

    return await this.save();
  },

  saveMarks: async function(termId, classId, sectionId, studentId, markEntry) {
    // A7 Hard Freeze: Block writes if term is locked or published
    var frozenTerm = this.store && this.store.examTerms && this.store.examTerms[termId];
    if (frozenTerm && (frozenTerm.status === 'locked' || frozenTerm.status === 'published')) {
      console.warn('[Exam Marks] Write blocked: Term is frozen (' + frozenTerm.status + ').');
      if (typeof this.showToast === 'function') {
        this.showToast('Term is locked/published. Marks cannot be modified.', 'error');
      }
      return false;
    }

    if (typeof sessionStorage !== 'undefined' && sessionStorage.getItem("isImpersonating") === "true") {
      console.warn("[Security] Write blocked: Super Admin impersonation mode.");
      this.showToast("View-only mode. Changes not saved during impersonation.", "warning");
      return false;
    }
    try {
      var currentSchoolId = (this.store && this.store.currentSchoolId) || localStorage.getItem('impersonate_school_id') || '';
      if (!currentSchoolId) {
        console.error('[Exam Marks] Save blocked: No active school context.');
        return false;
      }

      // Update in-memory store
      if (!this.store.examMarks) this.store.examMarks = {};
      if (!this.store.examMarks[termId]) this.store.examMarks[termId] = {};
      if (!this.store.examMarks[termId][classId]) this.store.examMarks[termId][classId] = {};
      if (!this.store.examMarks[termId][classId][sectionId]) this.store.examMarks[termId][classId][sectionId] = {};
      this.store.examMarks[termId][classId][sectionId][studentId] = markEntry;

      // Restructured write path -> tenant_data/{schoolId}/exam_marks/{termId}
      if (this.isRestructured(currentSchoolId)) {
        const termCacheKey = currentSchoolId + '_' + termId;
        const termDocRef = window.firestore.doc((window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db), 'tenant_data', currentSchoolId, 'exam_marks', termId);
        console.log('[saveMarks:subcollection] path: exam_marks/' + termId + ' -> [' + classId + '][' + sectionId + '][' + studentId + ']');

        // Fast path: if subcollection doc is already known to exist in this session, update directly
        if (this._existingSubTerms[termCacheKey]) {
          try {
            if (window.firestore.FieldPath) {
              await window.firestore.updateDoc(termDocRef, new window.firestore.FieldPath(String(classId), String(sectionId), String(studentId)), markEntry);
            } else {
              var nestedFast = {};
              nestedFast[classId] = {};
              nestedFast[classId][sectionId] = {};
              nestedFast[classId][sectionId][studentId] = markEntry;
              await window.firestore.setDoc(termDocRef, nestedFast, { merge: true });
            }
            console.log('[saveMarks:subcollection] updateDoc SUCCESS (cached existence)');
            return true;
          } catch (cachedUpdateErr) {
            console.warn('[saveMarks:subcollection] cached updateDoc failed, falling back to setDoc merge...', cachedUpdateErr);
          }
        }

        try {
          if (window.firestore.FieldPath) {
            await window.firestore.updateDoc(termDocRef, new window.firestore.FieldPath(String(classId), String(sectionId), String(studentId)), markEntry);
          } else {
            var nestedFirst = {};
            nestedFirst[classId] = {};
            nestedFirst[classId][sectionId] = {};
            nestedFirst[classId][sectionId][studentId] = markEntry;
            await window.firestore.setDoc(termDocRef, nestedFirst, { merge: true });
          }
          this._existingSubTerms[termCacheKey] = true;
          console.log('[saveMarks:subcollection] updateDoc SUCCESS');
        } catch (updateErr) {
          console.warn('[saveMarks:subcollection] updateDoc failed, checking root copy to seed subcollection doc...');
          // Check if subcollection doc already exists (only when not confirmed cached)
          var subSnap = null;
          try {
            subSnap = await window.firestore.getDoc(termDocRef);
          } catch (snapErr) {
            console.warn('[saveMarks:subcollection] Error checking termDocRef:', snapErr);
          }

          if (!subSnap || !subSnap.exists()) {
            // First write creating exam_marks/{termId}: seed with root copy first
            var rootDocRef = window.firestore.doc((window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db), 'tenant_data', currentSchoolId);
            var rootSnap = await window.firestore.getDoc(rootDocRef);
            var rootDocData = rootSnap && rootSnap.exists() ? (rootSnap.data() || {}) : {};
            var rootTermData = (rootDocData.examMarks && rootDocData.examMarks[termId]) || (this.store.examMarks && this.store.examMarks[termId]) || {};
            var seedData = JSON.parse(JSON.stringify(rootTermData || {}));

            // Step 1: Write seed data with merge: true (preserves any concurrent teacher write)
            await window.firestore.setDoc(termDocRef, seedData, { merge: true });

            // Step 2: Write this student's mark with merge: true (never overwrites concurrent fields)
            var nested = {};
            nested[classId] = {};
            nested[classId][sectionId] = {};
            nested[classId][sectionId][studentId] = markEntry;
            await window.firestore.setDoc(termDocRef, nested, { merge: true });
            this._existingSubTerms[termCacheKey] = true;
            console.log('[saveMarks:subcollection] Seeded new subcollection doc with root data + new mark SUCCESS (merge-safe)');
          } else {
            // Subcollection doc already exists: fallback to setDoc merge for this entry
            var nestedExist = {};
            nestedExist[classId] = {};
            nestedExist[classId][sectionId] = {};
            nestedExist[classId][sectionId][studentId] = markEntry;
            await window.firestore.setDoc(termDocRef, nestedExist, { merge: true });
            this._existingSubTerms[termCacheKey] = true;
            console.log('[saveMarks:subcollection] setDoc merge SUCCESS');
          }
        }
        return true;
      }

      // Legacy write path -> tenant_data/{schoolId}
      const docRef = window.firestore.doc((typeof this.getDb === 'function' ? this.getDb() : (window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? (window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db) : window.db)), 'tenant_data', currentSchoolId);
      console.log('[saveMarks:legacy] path: examMarks.' + termId + '.' + classId + '.' + sectionId + '.' + studentId);

      try {
        if (window.firestore.FieldPath) {
          await window.firestore.updateDoc(docRef, new window.firestore.FieldPath('examMarks', String(termId), String(classId), String(sectionId), String(studentId)), markEntry);
        } else {
          var nestedLegacy = {};
          nestedLegacy['examMarks'] = {};
          nestedLegacy['examMarks'][termId] = {};
          nestedLegacy['examMarks'][termId][classId] = {};
          nestedLegacy['examMarks'][termId][classId][sectionId] = {};
          nestedLegacy['examMarks'][termId][classId][sectionId][studentId] = markEntry;
          await window.firestore.setDoc(docRef, nestedLegacy, { merge: true });
        }
        console.log('[saveMarks:legacy] updateDoc SUCCESS');
      } catch (updateErr) {
        console.warn('[saveMarks:legacy] updateDoc failed (' + (updateErr.code || updateErr.message) + '), retrying with setDoc merge...');
        var nested = {};
        nested['examMarks'] = {};
        nested['examMarks'][termId] = {};
        nested['examMarks'][termId][classId] = {};
        nested['examMarks'][termId][classId][sectionId] = {};
        nested['examMarks'][termId][classId][sectionId][studentId] = markEntry;
        await window.firestore.setDoc(docRef, nested, { merge: true });
        console.log('[saveMarks:legacy] setDoc merge SUCCESS');
      }

      try {
        const payload = JSON.parse(JSON.stringify(this.store));
        if (payload.settings && payload.settings.credentialsIsolated === true) {
          delete payload.settings.adminPassword;
          if (Array.isArray(payload.teachers)) payload.teachers.forEach(function(t) { if (t) delete t.password; });
          if (Array.isArray(payload.trash)) payload.trash.forEach(function(tr) { if (tr) delete tr.password; });
        }
        localStorage.setItem('cached_tenant_data_' + currentSchoolId, JSON.stringify(payload));
      } catch (err) {
        console.warn('Failed to write secondary cache to localStorage:', err);
      }
      return true;
    } catch (e) {
      console.error('[saveMarks] FAILED:', e.code, e.message);
      this.showToast('Save failed: ' + (e.message || 'Check connection'), 'error');
      return false;
    }
  },

  tenantListenerUnsubscribe: null,
  schoolsListenerUnsubscribe: null,

  updateConnectionIndicator: function(fromCache) {
    const indicator = document.getElementById('live-indicator');
    const dot = indicator ? indicator.querySelector('.live-dot') : null;
    const text = document.getElementById('live-status-text');

    if (typeof this.updateSyncStatusUI === 'function') {
      this.updateSyncStatusUI();
    }

    if (!indicator || !dot || !text) return;

    const isOnline = (typeof navigator === 'undefined') ? true : navigator.onLine;
    if (!isOnline) {
      indicator.style.color = 'var(--warning)';
      indicator.style.backgroundColor = 'rgba(245, 158, 11, 0.12)';
      indicator.style.borderColor = 'rgba(245, 158, 11, 0.28)';
      dot.style.backgroundColor = 'var(--warning)';
      dot.style.boxShadow = '0 0 6px var(--warning)';
      dot.style.animation = 'pulse-dot-warning 1.8s infinite';
      text.textContent = 'Offline';
    } else if (!fromCache) {
      indicator.style.color = 'var(--success)';
      indicator.style.backgroundColor = 'rgba(16, 185, 129, 0.08)';
      indicator.style.borderColor = 'rgba(16, 185, 129, 0.15)';
      dot.style.backgroundColor = 'var(--success)';
      dot.style.boxShadow = '0 0 6px var(--success)';
      dot.style.animation = 'pulse-dot 1.8s infinite';
      text.textContent = 'Live';
    } else {
      indicator.style.color = 'var(--warning)';
      indicator.style.backgroundColor = 'rgba(245, 158, 11, 0.08)';
      indicator.style.borderColor = 'rgba(245, 158, 11, 0.15)';
      dot.style.backgroundColor = 'var(--warning)';
      dot.style.boxShadow = '0 0 6px var(--warning)';
      dot.style.animation = 'pulse-dot-warning 1.8s infinite';
      text.textContent = 'Reconnecting...';
    }
  },

  load: async function(bypassLoader) {
    if (!bypassLoader) {
      this.showLoader('Loading...');
    }

    var self = this;

    if (typeof window !== 'undefined' && !window.connectionEventsBound) {
      window.connectionEventsBound = true;
      window.addEventListener('online', function() {
        self.updateConnectionIndicator(false);
        if (typeof self.updateSyncStatusUI === 'function') self.updateSyncStatusUI();
      });
      window.addEventListener('offline', function() {
        self.updateConnectionIndicator(true);
        if (typeof self.updateSyncStatusUI === 'function') self.updateSyncStatusUI();
      });
    }
    if (typeof window !== 'undefined' && !window._pitthuBeforeUnloadBound) {
      window._pitthuBeforeUnloadBound = true;
      window.addEventListener('beforeunload', function(e) {
        if (window.SchoolApp && typeof window.SchoolApp.hasUnsyncedWrites === 'function' && window.SchoolApp.hasUnsyncedWrites()) {
          e.preventDefault();
          e.returnValue = 'You have unsynced changes';
          return 'You have unsynced changes';
        }
      });
    }
    if (typeof this.updateSyncStatusUI === 'function') this.updateSyncStatusUI();

    return new Promise((resolve) => {
      var hostname = window.location.hostname.toLowerCase();
      var sub = self._overrideSubdomain || null;
      if (!sub) {
        var qParams = (typeof window !== 'undefined' && window.location) ? new URLSearchParams(window.location.search) : null;
        if (qParams && qParams.get('test_subdomain')) {
          sub = qParams.get('test_subdomain');
        } else {
          var host = hostname;
          if (host.startsWith('www.')) host = host.substring(4);
          if (host.endsWith('.ctrlshifts.in') && host !== 'ctrlshifts.in') {
            sub = host.substring(0, host.indexOf('.ctrlshifts.in'));
          } else if (host.endsWith('.shishu-vikash-mandir.vercel.app')) {
            sub = host.substring(0, host.indexOf('.shishu-vikash-mandir.vercel.app'));
          } else if (host.endsWith('.localhost')) {
            sub = host.substring(0, host.indexOf('.localhost'));
          }
        }
      }

      if (self.schoolsListenerUnsubscribe) {
        self.schoolsListenerUnsubscribe();
      }

      var urlParams = (typeof window !== 'undefined' && window.location) ? new URLSearchParams(window.location.search) : null;
      var querySchoolId = urlParams ? urlParams.get('impersonate_school_id') : null;
      var isImpersonationSession = (typeof sessionStorage !== 'undefined' && sessionStorage.getItem('isImpersonating') === 'true');
      var targetSchoolId = (!sub) ? (
        (isImpersonationSession ? querySchoolId : null) ||
        (typeof sessionStorage !== 'undefined' && sessionStorage.getItem('impersonate_school_id')) ||
        (typeof localStorage !== 'undefined' && localStorage.getItem('impersonate_school_id')) ||
        (typeof sessionStorage !== 'undefined' && sessionStorage.getItem('current_school_id')) ||
        (typeof localStorage !== 'undefined' && localStorage.getItem('current_school_id')) ||
        (self.store && self.store.currentSchoolId) ||
        null
      ) : null;

      var processSchoolsList = function(schoolsList) {
        self.store.schools = schoolsList;
        
        var activeSchoolId = null;
        var matchedSchool = null;
        if (sub) {
          matchedSchool = schoolsList.find(function(s) {
            return s.subdomain === sub || (sub === 'shishu-vikash-mandir' && (s.subdomain === 'svm' || s.school_id === 'svm_mqbv7qm2'));
          });
          if (matchedSchool) {
            activeSchoolId = matchedSchool.school_id;
            if (self._lastLoggedSchoolContext !== (sub + ' -> ' + activeSchoolId)) {
              self._lastLoggedSchoolContext = sub + ' -> ' + activeSchoolId;
              console.log('Detected school context from subdomain: ' + sub + ' -> ' + activeSchoolId);
            }
          } else {
            console.warn('Subdomain context detected but no matching school found in Firestore: ' + sub);
          }
        } else if (targetSchoolId) {
          matchedSchool = schoolsList.find(function(s) { return s.school_id === targetSchoolId; }) || (schoolsList.length > 0 ? schoolsList[0] : null);
          if (matchedSchool) {
            activeSchoolId = matchedSchool.school_id;
          }
        }

        var previousSchoolId = (self.store && self.store.currentSchoolId) ? self.store.currentSchoolId : '';

        // Clean teardown before attaching new tenant listener ONLY if switching to a DIFFERENT school
        if (activeSchoolId) {
          if (previousSchoolId && previousSchoolId !== activeSchoolId) {
            self.resetTenantSession(activeSchoolId);
          } else {
            self.store.currentSchoolId = activeSchoolId;
          }
        }

        if (activeSchoolId) {
          self.store.currentSchoolId = activeSchoolId;
          self.matchedSchool = matchedSchool;
          self.updateBrandUI();
          self.enableLoginButton();
          if (!bypassLoader) self.hideLoader();
          resolve(true);
        } else {
          if (!bypassLoader) self.hideLoader();
          if (sub) {
            var errEl = document.getElementById('login-error-msg');
            if (errEl) {
              errEl.textContent = 'School not found. Please contact support.';
              errEl.style.display = 'block';
            }
          }
          self.setupLoginButtonGate();
          resolve(false);
        }
      };

      var errorHandler = function(error) {
        console.error('Failed to sync school registry in real-time:', error);
        if (!bypassLoader) self.hideLoader();
        self.setupLoginButtonGate();
        resolve(false);
      };

      // PERFORMANCE OPTIMIZATION: Query ONLY the specific school needed (1 doc), rather than the entire collection
      if (sub && window.firestore && window.firestore.query && window.firestore.where) {
        var targetSub = sub;
        if (sub === 'shishu-vikash-mandir') targetSub = 'svm';
        var q = window.firestore.query(
          window.firestore.collection((window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db), 'schools'),
          window.firestore.where('subdomain', '==', targetSub),
          window.firestore.limit(1)
        );
        self.schoolsListenerUnsubscribe = window.firestore.onSnapshot(q, function(querySnapshot) {
          var schoolsList = [];
          querySnapshot.forEach(function(docSnap) {
            schoolsList.push(docSnap.data());
          });
          processSchoolsList(schoolsList);
        }, errorHandler);
      } else if (targetSchoolId && window.firestore && window.firestore.doc) {
        var schoolDocRef = window.firestore.doc((window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db), 'schools', targetSchoolId);
        self.schoolsListenerUnsubscribe = window.firestore.onSnapshot(schoolDocRef, function(docSnap) {
          var schoolsList = [];
          if (docSnap.exists()) {
            schoolsList.push(docSnap.data());
          }
          processSchoolsList(schoolsList);
        }, errorHandler);
      } else {
        // Regular school users must never load the full schools collection.
        // Restrict full collection reads strictly to verified Super Admin sessions.
        var isSuperAdmin = (typeof sessionStorage !== 'undefined' && sessionStorage.getItem('is_super_admin') === 'true') ||
                           (typeof localStorage !== 'undefined' && localStorage.getItem('is_super_admin') === 'true') ||
                           (typeof window !== 'undefined' && window.location && window.location.pathname.includes('super-admin'));
        if (isSuperAdmin) {
          const schoolsCol = window.firestore.collection((window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db), 'schools');
          self.schoolsListenerUnsubscribe = window.firestore.onSnapshot(schoolsCol, function(querySnapshot) {
            var schoolsList = [];
            querySnapshot.forEach(function(docSnap) {
              schoolsList.push(docSnap.data());
            });
            processSchoolsList(schoolsList);
          }, errorHandler);
        } else {
          console.warn('[Security] Full schools collection read blocked for regular school user without school context.');
          if (!bypassLoader) self.hideLoader();
          var errEl = document.getElementById('login-error-msg');
          if (errEl) {
            errEl.textContent = 'School context missing. Please access via your school subdomain.';
            errEl.style.display = 'block';
          }
          self.setupLoginButtonGate();
          resolve(false);
        }
      }
    });
  },

  initTenantStore: function(schoolId, bypassLoader) {
    var self = this;
    this._lastTenantAuthDenied = false;
    this._hydratedViaFallback = false;
    this._tenantRetryCount = 0;
    this._tenantRetryUsed = false;
    this._tenantRetryInitialErrCode = '';
    this._tenantRetryOutcomeLogged = false;
    if (this._tenantRetryTimer) {
      clearTimeout(this._tenantRetryTimer);
      this._tenantRetryTimer = null;
    }
    if (!schoolId) return Promise.resolve(false);
    
    // Ensure only ONE tenant root listener exists at a time
    if (this.tenantListenerUnsubscribe) {
      try {
        this.tenantListenerUnsubscribe();
      } catch (e) {
        console.warn('[initTenantStore] Error unsubscribing previous tenant listener:', e);
      }
      this.tenantListenerUnsubscribe = null;
    }

    // Clean teardown if switching to a different school
    if (this.store && this.store.currentSchoolId && this.store.currentSchoolId !== schoolId) {
      this.resetTenantSession(schoolId);
    } else {
      this.store.currentSchoolId = schoolId;
    }

    if (!bypassLoader) {
      this.showLoader('Loading school data...');
    }

    return new Promise((resolve) => {
      var firstResolveCalled = false;
      function _getTenantDocRef() {
        return window.firestore.doc((self && typeof self.getDb === "function" ? self.getDb() : (window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db)), 'tenant_data', schoolId);
      }

      var _examsRenderLock = false;
      var _lastExamsRender = 0;
      var EXAMS_RENDER_THROTTLE = 5000;

      // Watchdog: stage 1 notice at 45s, retry option only at 90s; one-shot server fallback at 12s.
      var _watchdogNoticeTimer = null;
      var _watchdogRetryTimer = null;
      var _serverFallbackTimer = null;

      function _clearWatchdogTimers() {
        if (_watchdogNoticeTimer) {
          clearTimeout(_watchdogNoticeTimer);
          _watchdogNoticeTimer = null;
        }
        if (_watchdogRetryTimer) {
          clearTimeout(_watchdogRetryTimer);
          _watchdogRetryTimer = null;
        }
        if (_serverFallbackTimer) {
          clearTimeout(_serverFallbackTimer);
          _serverFallbackTimer = null;
        }
        if (self._tenantRetryTimer) {
          clearTimeout(self._tenantRetryTimer);
          self._tenantRetryTimer = null;
        }
        var errEl = document.getElementById('login-error-msg');
        if (errEl && (errEl.textContent.includes('Loading is taking longer') || errEl.textContent.includes('Slow connection'))) {
          errEl.style.display = 'none';
          errEl.textContent = '';
        }
      }

      function _startWatchdogTimers() {
        _clearWatchdogTimers();

        // One-shot server REST fallback if streaming onSnapshot stays empty/stalled past 12s
        var fallbackMs = (typeof window !== 'undefined' && typeof window.__TENANT_FALLBACK_MS__ === 'number')
          ? window.__TENANT_FALLBACK_MS__
          : 12000;
        _serverFallbackTimer = setTimeout(async function() {
          if (self.tenantInitialized || firstResolveCalled) return;
          var serverReadFn = (window.firestore && (window.firestore.getDocFromServer || window.firestore.getDoc)) ||
            (typeof getDocFromServer === 'function' ? getDocFromServer : (typeof getDoc === 'function' ? getDoc : null));
          if (!serverReadFn) return;
          try {
            console.warn('[initTenantStore] Streaming snapshot delayed; trying one-shot server fetch for ' + schoolId);
            var fallbackSnap = await serverReadFn(_getTenantDocRef());
            if (!self.tenantInitialized && !firstResolveCalled) {
              await _hydrateTenantDoc(fallbackSnap, true);
            }
          } catch (fbErr) {
            var fbCode = fbErr && fbErr.code ? fbErr.code : '';
            if (fbCode === 'permission-denied' || fbCode === 'unauthenticated') {
              _handleUnauthorizedSession(fbCode);
            } else {
              console.warn('[initTenantStore] One-shot server fallback error:', fbErr && fbErr.message);
              self.logClientError('tenant_fallback', fbCode || (fbErr && fbErr.name) || 'fallback_failed', { schoolId: schoolId });
            }
          }
        }, fallbackMs);

        // Stage 1 Watchdog (45s): Friendly notice, keep waiting, do NOT show reload button
        _watchdogNoticeTimer = setTimeout(function() {
          if (!self.tenantInitialized && !firstResolveCalled) {
            console.warn('[Watchdog] 45s elapsed with no usable tenant snapshot for ' + schoolId);
            self.logClientError('tenant_watchdog', '45s_no_usable_snapshot', { schoolId: schoolId });
            var loaderTextEl = document.querySelector('#app-loading-overlay .app-loader-text');
            if (loaderTextEl) {
              loaderTextEl.textContent = 'Loading is taking longer than usual on a slow connection — please wait…';
            }
            var errEl = document.getElementById('login-error-msg');
            if (errEl) {
              errEl.textContent = 'Loading is taking longer than usual on a slow connection — please wait…';
              errEl.style.display = 'block';
            }
          }
        }, 45000);

        // Stage 2 Watchdog (90s): Show Retry button only after 90 seconds. Never reload automatically.
        _watchdogRetryTimer = setTimeout(function() {
          if (!self.tenantInitialized && !firstResolveCalled) {
            console.warn('[Watchdog] 90s elapsed with no usable tenant snapshot for ' + schoolId);
            self.logClientError('tenant_watchdog', '90s_retry_shown', { schoolId: schoolId });
            if (!bypassLoader) self.hideLoader();
            var errEl = document.getElementById('login-error-msg');
            if (errEl) {
              errEl.innerHTML = 'Loading is taking longer than usual. <button type="button" id="btn-retry-connection" style="background:none;border:none;color:#3b82f6;text-decoration:underline;cursor:pointer;font-weight:600;font-size:inherit;padding:0;">Retry</button>';
              errEl.style.display = 'block';
              var retryBtn = document.getElementById('btn-retry-connection');
              if (retryBtn) {
                retryBtn.onclick = function() {
                  errEl.style.display = 'none';
                  errEl.textContent = '';
                  window.location.reload();
                };
              }
            }
          }
        }, 90000);
      }

      function _handleUnauthorizedSession(reasonCode, opts) {
        console.warn('[Tenant Access] Unauthorized (' + (reasonCode || 'permission-denied') + ') for ' + schoolId + '; stopping retries.');
        self._lastTenantAuthDenied = true;
        _clearWatchdogTimers();
        self._tenantRetryCount = 0;
        if (self.tenantListenerUnsubscribe) {
          try { self.tenantListenerUnsubscribe(); } catch (_) {}
          self.tenantListenerUnsubscribe = null;
        }
        self.tenantInitialized = false;
        self.currentUser = null;
        self._verifiedSchoolAccess = null;
        if (typeof sessionStorage !== 'undefined') {
          sessionStorage.removeItem('erp_active_session_uid');
          sessionStorage.removeItem('erp_active_school_id');
          sessionStorage.removeItem('erp_active_role');
          sessionStorage.removeItem('erp_active_teacher_id');
        }
        try {
          if (window.auth) {
            if (typeof signOut === 'function') Promise.resolve(signOut(window.auth)).catch(function() {});
            else if (typeof window.auth.signOut === 'function') Promise.resolve(window.auth.signOut()).catch(function() {});
          }
        } catch (_) {}

        if (!(opts && opts.skipBeacon)) {
          self.logClientError('tenant_listener', reasonCode || 'permission-denied', { schoolId: schoolId });
        }
        if (!bypassLoader) self.hideLoader();
        self.showLoginPage();
        var authMsg = 'Session not authorised. Please sign in again.';
        var errEl = document.getElementById('login-error-msg');
        if (errEl) {
          errEl.textContent = authMsg;
          errEl.style.display = 'block';
        }
        self.showToast(authMsg, 'warning');
        if (!firstResolveCalled) {
          firstResolveCalled = true;
          resolve(false);
        }
      }

      async function _hydrateTenantDoc(docSnap, fromFallback) {
        if (!docSnap) return;
        if (!firstResolveCalled && fromFallback) {
          self._hydratedViaFallback = true;
        }
        if (docSnap.metadata && docSnap.metadata.fromCache === false) {
          self._tenantRetryCount = 0;
        }
        self.updateConnectionIndicator(docSnap.metadata ? !!docSnap.metadata.fromCache : false);

        var parsed = null;
        var docExists = docSnap.exists();
        if (docExists) {
          parsed = docSnap.data();
        }

        // SAFEGUARD: Never auto-create or overwrite tenant document from a client onSnapshot event.
        if (!docExists) {
          if (fromFallback || (docSnap.metadata && docSnap.metadata.fromCache === false)) {
            console.warn('[initTenantStore] Tenant document confirmed missing from server for ' + schoolId);
            _clearWatchdogTimers();
            if (!bypassLoader) self.hideLoader();
            var errEl = document.getElementById('login-error-msg');
            if (errEl) {
              errEl.textContent = 'School data not initialized. Please contact connect@ctrlshifts.in';
              errEl.style.display = 'block';
            }
            if (self.tenantListenerUnsubscribe && self._tenantRetryUsed && !self._tenantRetryOutcomeLogged) {
            self._tenantRetryOutcomeLogged = true;
            self.logClientError('tenant_retry_ok', self._tenantRetryInitialErrCode || 'permission-denied', { schoolId: schoolId });
          }

          if (!firstResolveCalled) {
              firstResolveCalled = true;
              resolve(false);
            }
            return;
          }
          console.warn('Document not found in cache for ' + schoolId + ' — waiting for next snapshot.');
          return;
        }

        try {
          if (parsed) {
            var preservedSchools = (self.store && self.store.schools) ? self.store.schools : [];
            var preservedStudents = (self._subcollectionEverLoaded && self.store && Array.isArray(self.store.students)) ? self.store.students : null;
            var preservedFees = (self.store && self.store.fees && self.store.fees.length > 0 && (!parsed.fees || parsed.fees.length === 0)) ? self.store.fees : [];
            var preservedAttendance = (self.store && self.store.attendance && self.store.attendance.length > 0 && (!parsed.attendance || parsed.attendance.length === 0)) ? self.store.attendance : [];
            var preservedExamMarks = (self.store && self.store.examMarks && Object.keys(self.store.examMarks).length > 0 && (!parsed.examMarks || Object.keys(parsed.examMarks).length === 0)) ? self.store.examMarks : {};

            var isV2 = (parsed.settings && parsed.settings.storageVersion >= 2);
            var preservedPendingSettings = (firstResolveCalled && self._pendingSaveCount > 0 && self.store && self.store.settings)
              ? JSON.parse(JSON.stringify(self.store.settings))
              : null;
            var preservedTeacherAttendance = (isV2 && self.store && Array.isArray(self.store.teacherAttendance) && self.store.teacherAttendance.length > 0) ? self.store.teacherAttendance : null;
            var preservedNotices = (isV2 && self.store && Array.isArray(self.store.notices) && self.store.notices.length > 0) ? self.store.notices : null;
            var preservedNotifications = (isV2 && self.store && Array.isArray(self.store.notifications) && self.store.notifications.length > 0) ? self.store.notifications : null;
            var preservedRequests = (isV2 && self.store && Array.isArray(self.store.attendanceRequests) && self.store.attendanceRequests.length > 0) ? self.store.attendanceRequests : null;
            var preservedTrash = (isV2 && self.store && Array.isArray(self.store.trash) && self.store.trash.length > 0) ? self.store.trash : null;

            self.store = Object.assign(self.getInitialStore(), parsed, {
              currentSchoolId: schoolId
            });
            if (preservedPendingSettings) {
              self.store.settings = preservedPendingSettings;
            }
            self.store.schools = preservedSchools;
            if (preservedStudents) self.store.students = preservedStudents;
            if (preservedFees.length > 0) self.store.fees = preservedFees;
            if (preservedAttendance.length > 0) self.store.attendance = preservedAttendance;
            if (Object.keys(preservedExamMarks).length > 0) self.store.examMarks = preservedExamMarks;
            if (preservedTeacherAttendance) self.store.teacherAttendance = preservedTeacherAttendance;
            if (preservedNotices) self.store.notices = preservedNotices;
            if (preservedNotifications) self.store.notifications = preservedNotifications;
            if (preservedRequests) {
              self.store.attendanceRequests = preservedRequests;
              self.store.teacherCorrectionRequests = preservedRequests;
            }
            if (preservedTrash) self.store.trash = preservedTrash;

            self.initialServerStudentCount = (parsed.students || []).length;
            self.initialServerTeacherCount = (parsed.teachers || []).length;
            self.initialServerExamTermsCount = Object.keys(parsed.examTerms || {}).length;
            self.liveServerStudentCount = (parsed.students || []).length;
            self.liveServerTeacherCount = (parsed.teachers || []).length;
            self.tenantInitialized = true;
            self._frozenRootStudents = (parsed.students || []).slice();
            self._serverStudentsBaseline = (parsed.students || []).slice();
            self._serverTeachersBaseline = (parsed.teachers || []).slice();
            self._serverTrashBaseline = (parsed.trash || []).slice();
            self._serverSettingsBaseline = Object.assign({}, parsed.settings || {});

            // P4 (Phase 1b): If credentialsIsolated is true, strip credentials from localStorage cache & in-memory store
            if (parsed.settings && parsed.settings.credentialsIsolated === true) {
              delete self.store.settings.adminPassword;
              if (Array.isArray(self.store.teachers)) {
                self.store.teachers.forEach(function(t) { if (t) delete t.password; });
              }
              if (Array.isArray(self.store.trash)) {
                self.store.trash.forEach(function(tr) { if (tr) delete tr.password; });
              }
              try {
                var cKey = 'cached_tenant_data_' + schoolId;
                var cachedRaw = localStorage.getItem(cKey);
                if (cachedRaw) {
                  var cachedObj = JSON.parse(cachedRaw);
                  var cModified = false;
                  if (cachedObj.settings && cachedObj.settings.adminPassword) {
                    delete cachedObj.settings.adminPassword;
                    cModified = true;
                  }
                  if (Array.isArray(cachedObj.teachers)) {
                    cachedObj.teachers.forEach(function(t) {
                      if (t && t.password) { delete t.password; cModified = true; }
                    });
                  }
                  if (Array.isArray(cachedObj.trash)) {
                    cachedObj.trash.forEach(function(tr) {
                      if (tr && tr.password) { delete tr.password; cModified = true; }
                    });
                  }
                  if (cModified) {
                    localStorage.setItem(cKey, JSON.stringify(cachedObj));
                  }
                }
              } catch (cErr) {
                console.warn('Failed to sanitize localStorage cached credentials:', cErr);
              }
            }

            // CHANGE 2: Connect to students subcollection if migrated mode is active (auth-gated)
            if (parsed.settings && parsed.settings.studentsMigrated === true) {
              if (self.currentUser && self.isSchoolAccessVerified(schoolId)) {
                self.initStudentsSubcollectionListener(schoolId);
              }
            }

            // SCALED ARCHITECTURE: Connect to v2 subcollections (auth-gated)
            if (parsed.settings && parsed.settings.storageVersion >= 2) {
              if (self.currentUser && self.isSchoolAccessVerified(schoolId)) {
                self.loadV2Subcollections(schoolId);
              }
            }
          }

          // Populate default arrays/objects if missing
          if (!self.store.students) self.store.students = [];
          if (!self.store.teachers) self.store.teachers = [];
          if (!self.store.attendance) self.store.attendance = [];
          if (!self.store.trash) self.store.trash = [];
          if (!self.store.feeHeads) self.store.feeHeads = [];
          if (!self.store.feeStructures) self.store.feeStructures = {};
          if (!self.store.fees) self.store.fees = [];
          if (!self.store.feeActivityLog) self.store.feeActivityLog = [];
          if (!self.store.exams) self.store.exams = [];
          if (!self.store.subjectMapping) self.store.subjectMapping = {};
          if (!self.store.marks) self.store.marks = [];
          if (!self.store.notices) self.store.notices = [];
          if (!self.store.timetable) self.store.timetable = {};

          if (!self.store.settings) self.store.settings = {};

          if (!self.store.settings.feeHeads) {
            if (self.store.feeHeads && self.store.feeHeads.length > 0) {
              self.store.settings.feeHeads = JSON.parse(JSON.stringify(self.store.feeHeads));
            } else {
              self.store.settings.feeHeads = [
                { id: 'fh_tuition', name: 'Tuition Fee' },
                { id: 'fh_transport', name: 'Transport Fee' },
                { id: 'fh_exam', name: 'Examination Fee' },
                { id: 'fh_fine', name: 'Late Fee / Fine' },
                { id: 'fh_annual', name: 'Annual Development Fee' }
              ];
            }
          }
          self.store.feeHeads = self.store.settings.feeHeads;

          if (!self.store.settings.feeStructure) {
            if (self.store.feeStructures && Object.keys(self.store.feeStructures).length > 0) {
              self.store.settings.feeStructure = {};
              var fs = self.store.feeStructures;
              Object.keys(fs).forEach(function(cls) {
                self.store.settings.feeStructure[cls] = {};
                var clsFees = fs[cls] || {};
                Object.keys(clsFees).forEach(function(feeId) {
                  var cleanId = feeId;
                  if (feeId === 'fh_tuition') cleanId = 'tuition';
                  else if (feeId === 'fh_transport') cleanId = 'transport';
                  else if (feeId === 'fh_exam') cleanId = 'exam';
                  else if (feeId === 'fh_fine') cleanId = 'fine';
                  else if (feeId === 'fh_annual') cleanId = 'annual';
                  else if (feeId.startsWith('fh_')) cleanId = feeId.substring(3);
                  self.store.settings.feeStructure[cls][cleanId] = clsFees[feeId];
                });
              });
            }
          }

          if (!self.store.settings.subjects) {
            self.store.settings.subjects = ['Hindi', 'English', 'Mathematics', 'Science', 'Social Science', 'Computer Science', 'Sanskrit', 'Art'];
          }
          if (!self.store.settings.schoolInfo) {
            self.store.settings.schoolInfo = {
              name: self.store.settings.schoolName || '',
              tagline: '',
              logoStorageUrl: self.store.settings.logoStorageUrl || '',
              logoUrl: self.store.settings.logoUrl || '',
              phone: self.store.settings.phone || '',
              email: self.store.settings.email || '',
              address: self.store.settings.address || '',
              affiliation: '',
              udiseCode: ''
            };
          } else if (self.store.settings.schoolInfo.udiseCode === undefined) {
            self.store.settings.schoolInfo.udiseCode = '';
          }

          (function syncFlatSettingsFromSchoolInfo() {
            var si = self.store.settings.schoolInfo;
            var s = self.store.settings;
            var ms = self.matchedSchool || (self.store.schools || []).find(function(sch) { return sch.school_id === schoolId; });

            if (!s.schoolName) {
              if (si && si.name) s.schoolName = si.name;
              else if (ms && ms.school_name) s.schoolName = ms.school_name;
            }
            if (si) {
              if (!si.name && s.schoolName) si.name = s.schoolName;
              else if (!si.name && ms && ms.school_name) si.name = ms.school_name;
            }

            if (si) {
              if (!s.tagline && si.tagline) s.tagline = si.tagline;
              if (!s.phone && si.phone) s.phone = si.phone;
              if (!s.email && si.email) s.email = si.email;
              if (!s.address && si.address) s.address = si.address;
              if (!s.affiliation && si.affiliation) s.affiliation = si.affiliation;
              if (!s.udiseCode && si.udiseCode) s.udiseCode = si.udiseCode;
              if (!s.logoStorageUrl && si.logoStorageUrl) s.logoStorageUrl = si.logoStorageUrl;
              if (!s.logoUrl && si.logoUrl) s.logoUrl = si.logoUrl;
            }
          })();

          self.updateBrandUI();

          if (self.isRestructured(schoolId) && self.currentUser && self.isSchoolAccessVerified(schoolId)) {
            var currentYM = new Date().toISOString().slice(0, 7);
            var currentYr = String(new Date().getFullYear());
            self.loadAttendanceMonth(currentYM).then(function() {
              self.listenToAttendanceMonth(currentYM);
            });
            if (!self.isTeacher()) {
              self.loadFeesYear(currentYr).then(function() {
                self.listenToFeesYear(currentYr);
                if (self.currentPage === 'fees' && window.FeesModule && typeof window.FeesModule.render === 'function') {
                  window.FeesModule.render();
                }
              });
            }
          }
          if (self.currentPage && firstResolveCalled) {
            if (self.currentUser && typeof self.renderSidebarNav === 'function') {
              self.renderSidebarNav();
            }
            console.log("Auto-refreshing active page: " + self.currentPage);
            if (self.currentPage === 'dashboard') {
              self.renderDashboard();
            } else if (self.currentPage === 'exams') {
              if (typeof window.renderMarksTable === 'function') {
                var _now = Date.now();
                if (!_examsRenderLock && (_now - _lastExamsRender > EXAMS_RENDER_THROTTLE)) {
                  _examsRenderLock = true;
                  _lastExamsRender = _now;
                  try { window.renderMarksTable(); } finally { _examsRenderLock = false; }
                }
              }
            } else if (self.modules[self.currentPage] && self.modules[self.currentPage].render) {
              self.modules[self.currentPage].render();
            }
          }

          if (self.tenantListenerUnsubscribe && self._tenantRetryUsed && !self._tenantRetryOutcomeLogged) {
            self._tenantRetryOutcomeLogged = true;
            self.logClientError('tenant_retry_ok', self._tenantRetryInitialErrCode || 'permission-denied', { schoolId: schoolId });
          }

          if (!firstResolveCalled) {
            firstResolveCalled = true;
            _clearWatchdogTimers();
            if (!bypassLoader) self.hideLoader();
            resolve(true);
          } else {
            _clearWatchdogTimers();
          }
        } catch (hydrationErr) {
          console.error('[initTenantStore] Failed hydrating tenant snapshot for ' + schoolId + ':', hydrationErr);
          _clearWatchdogTimers();
          self.logClientError('tenant_hydration', (hydrationErr && (hydrationErr.code || hydrationErr.name)) || 'hydration_error', { schoolId: schoolId });
          if (!bypassLoader) self.hideLoader();
          var errElHyd = document.getElementById('login-error-msg');
          if (errElHyd) {
            errElHyd.textContent = 'Could not load school data. Please sign in again.';
            errElHyd.style.display = 'block';
          }
          if (self.tenantListenerUnsubscribe && self._tenantRetryUsed && !self._tenantRetryOutcomeLogged) {
            self._tenantRetryOutcomeLogged = true;
            self.logClientError('tenant_retry_ok', self._tenantRetryInitialErrCode || 'permission-denied', { schoolId: schoolId });
          }

          if (!firstResolveCalled) {
            firstResolveCalled = true;
            resolve(false);
          }
        }
      }

      function _attachTenantListener() {
        if (self.tenantListenerUnsubscribe) {
          try { self.tenantListenerUnsubscribe(); } catch (_) {}
          self.tenantListenerUnsubscribe = null;
        }

        _startWatchdogTimers();

        self.tenantListenerUnsubscribe = window.firestore.onSnapshot(_getTenantDocRef(), { includeMetadataChanges: true }, async (docSnap) => {
          await _hydrateTenantDoc(docSnap, false);
        }, (error) => {
          console.error("Firestore tenant onSnapshot error:", error);
          _clearWatchdogTimers();
          self.updateConnectionIndicator(true);

          // Security / session expired error handling: one fast 500ms retry ONLY on unauthenticated OR <5s post-login with verified school_access/{uid}
          var errCode = error && error.code ? error.code : '';
          if (errCode === 'permission-denied' || errCode === 'unauthenticated') {
            var nowTs = Date.now();
            var withinAuth5s = !!(self._lastAuthSuccessTimestamp && (nowTs - self._lastAuthSuccessTimestamp < 5000));
            var canRetryOnce = (self._tenantRetryCount === 0) && (errCode === 'unauthenticated' || withinAuth5s);
            if (canRetryOnce) {
              self._tenantRetryCount = 1;
              self._tenantRetryUsed = true;
              self._tenantRetryInitialErrCode = errCode;
              if (self.tenantListenerUnsubscribe) {
                try { self.tenantListenerUnsubscribe(); } catch (_) {}
                self.tenantListenerUnsubscribe = null;
              }
              console.warn('[Tenant Access] Transient ' + errCode + '; retrying once after 500ms for ' + schoolId);
              self._tenantRetryTimer = setTimeout(async function() {
                self._tenantRetryTimer = null;
                try {
                  var fbUser = window.auth && window.auth.currentUser;
                  if (!fbUser) {
                    if (!self._tenantRetryOutcomeLogged) {
                      self._tenantRetryOutcomeLogged = true;
                      self.logClientError('tenant_retry_fail', 'unauthenticated', { schoolId: schoolId });
                    }
                    _handleUnauthorizedSession('unauthenticated', { skipBeacon: true });
                    return;
                  }
                  await fbUser.getIdToken(true);
                  if (window.firestore && (window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db) && typeof window.firestore.getDoc === 'function') {
                    var saRef = window.firestore.doc((window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db), 'school_access', fbUser.uid);
                    var saSnap = await window.firestore.getDoc(saRef);
                    if (!saSnap || !saSnap.exists() || !saSnap.data() || saSnap.data().schoolId !== schoolId) {
                      if (!self._tenantRetryOutcomeLogged) {
                        self._tenantRetryOutcomeLogged = true;
                        self.logClientError('tenant_retry_fail', errCode, { schoolId: schoolId });
                      }
                      _handleUnauthorizedSession(errCode, { skipBeacon: true });
                      return;
                    }
                  }
                  _attachTenantListener();
                } catch (retryErr) {
                  var retryCode = (retryErr && retryErr.code) ? retryErr.code : errCode;
                  if (!self._tenantRetryOutcomeLogged) {
                    self._tenantRetryOutcomeLogged = true;
                    self.logClientError('tenant_retry_fail', retryCode, { schoolId: schoolId });
                  }
                  _handleUnauthorizedSession(retryCode, { skipBeacon: true });
                }
              }, 500);
              return;
            }

            if (self._tenantRetryUsed && !self._tenantRetryOutcomeLogged) {
              self._tenantRetryOutcomeLogged = true;
              self.logClientError('tenant_retry_fail', errCode, { schoolId: schoolId });
              _handleUnauthorizedSession(errCode, { skipBeacon: true });
              return;
            }
            _handleUnauthorizedSession(errCode);
            return;
          }

          self.logClientError('tenant_listener', errCode || 'snapshot_error', { schoolId: schoolId });
          if (self.tenantListenerUnsubscribe && self._tenantRetryUsed && !self._tenantRetryOutcomeLogged) {
            self._tenantRetryOutcomeLogged = true;
            self.logClientError('tenant_retry_ok', self._tenantRetryInitialErrCode || 'permission-denied', { schoolId: schoolId });
          }

          if (!firstResolveCalled) {
            firstResolveCalled = true;
            if (!bypassLoader) self.hideLoader();
            resolve(false);
          }
        });
      }

      _attachTenantListener();
    });
  },



  /**
   * Single authoritative reader for school logo URL with unified precedence order.
   * Precedence order:
   * 1. settings.logoStorageUrl
   * 2. settings.logoUrl
   * 3. settings.schoolLogo
   * 4. settings.schoolInfo.logoStorageUrl
   * 5. settings.schoolInfo.logoUrl
   * 6. settings.schoolInfo.schoolLogo
   * 7. matchedSchool / school.logo_url
   */
  getLogoUrl: function(customSettings) {
    var s = customSettings || (this.store && this.store.settings) || {};
    var info = s.schoolInfo || {};
    var ms = this.matchedSchool;

    if (s.logoStorageUrl && typeof s.logoStorageUrl === 'string' && s.logoStorageUrl.trim() !== '') {
      return s.logoStorageUrl.trim();
    }
    if (s.logoUrl && typeof s.logoUrl === 'string' && s.logoUrl.trim() !== '') {
      return s.logoUrl.trim();
    }
    if (s.schoolLogo && typeof s.schoolLogo === 'string' && s.schoolLogo.trim() !== '') {
      return s.schoolLogo.trim();
    }
    if (info.logoStorageUrl && typeof info.logoStorageUrl === 'string' && info.logoStorageUrl.trim() !== '') {
      return info.logoStorageUrl.trim();
    }
    if (info.logoUrl && typeof info.logoUrl === 'string' && info.logoUrl.trim() !== '') {
      return info.logoUrl.trim();
    }
    if (info.schoolLogo && typeof info.schoolLogo === 'string' && info.schoolLogo.trim() !== '') {
      return info.schoolLogo.trim();
    }
    if (s.logo_url && typeof s.logo_url === 'string' && s.logo_url.trim() !== '') {
      return s.logo_url.trim();
    }
    if (ms && ms.logo_url && typeof ms.logo_url === 'string' && ms.logo_url.trim() !== '') {
      return ms.logo_url.trim();
    }
    return '';
  },

  /**
   * Single authoritative reader for principal signature URL with unified precedence order.
   * Precedence order:
   * 1. settings.principalSignatureStorageUrl
   * 2. settings.principalSignatureUrl
   * 3. settings.schoolInfo.principalSignatureStorageUrl
   * 4. settings.schoolInfo.principalSignatureUrl
   */
  getSignatureUrl: function(customSettings) {
    var s = customSettings || (this.store && this.store.settings) || {};
    var info = s.schoolInfo || {};

    if (s.principalSignatureStorageUrl && typeof s.principalSignatureStorageUrl === 'string' && s.principalSignatureStorageUrl.trim() !== '') {
      return s.principalSignatureStorageUrl.trim();
    }
    if (s.principalSignatureUrl && typeof s.principalSignatureUrl === 'string' && s.principalSignatureUrl.trim() !== '') {
      return s.principalSignatureUrl.trim();
    }
    if (info.principalSignatureStorageUrl && typeof info.principalSignatureStorageUrl === 'string' && info.principalSignatureStorageUrl.trim() !== '') {
      return info.principalSignatureStorageUrl.trim();
    }
    if (info.principalSignatureUrl && typeof info.principalSignatureUrl === 'string' && info.principalSignatureUrl.trim() !== '') {
      return info.principalSignatureUrl.trim();
    }
    return '';
  },

  updateBrandUI: function() {
    var settings = this.store.settings || {};
    var info = settings.schoolInfo || {};
    var currentSchoolId = this.store.currentSchoolId;
    var ms = this.matchedSchool || (this.store.schools || []).find(function(sch) { return sch.school_id === currentSchoolId; });
    var schoolName = settings.schoolName || info.name || (ms && ms.school_name) || '';

    // Update title — "Pitthu | <School Name>", or just "Pitthu School ERP"
    // before the school name has loaded.
    document.title = schoolName ? ("Pitthu | " + schoolName) : "Pitthu School ERP";

    // Update text names
    document.querySelectorAll('.login-title').forEach(function(el) {
      el.textContent = schoolName;
    });
    document.querySelectorAll('.logo-text, .mobile-school-name').forEach(function(el) {
      el.textContent = schoolName;
    });

    // On login page & sidebar → if logoUrl exists show it, else show nothing (no placeholder, no SVM logo)
    var logoUrl = this.getLogoUrl(settings);
    if (logoUrl) {
      document.querySelectorAll('.login-logo-img, .logo-img').forEach(function(img) {
        img.src = logoUrl;
        img.style.display = 'block';
      });
    } else {
      document.querySelectorAll('.logo-img, .login-logo-img').forEach(function(img) {
        img.src = '';
        img.style.display = 'none';
      });
    }
  },

  applyUserTheme: function() {
    var theme = 'dark';
    var firestoreTheme = (this.store && this.store.settings) ? this.store.settings.theme : null;
    
    if (this.currentUser && this.currentUser.id) {
      theme = localStorage.getItem('erp_theme_preference_' + this.currentUser.id) || 
              localStorage.getItem('erp_theme_preference') || 
              firestoreTheme || 
              'dark';
    } else {
      theme = localStorage.getItem('erp_theme_preference') || 
              firestoreTheme || 
              'dark';
    }
    
    if (theme === 'light') {
      document.body.classList.add('light-theme');
      document.documentElement.classList.add('light-theme');
      document.body.setAttribute('data-theme', 'light');
      document.documentElement.setAttribute('data-theme', 'light');
    } else {
      document.body.classList.remove('light-theme');
      document.documentElement.classList.remove('light-theme');
      document.body.setAttribute('data-theme', 'dark');
      document.documentElement.setAttribute('data-theme', 'dark');
    }
    
    var themeIcon = document.getElementById('app-theme-icon');
    if (themeIcon) {
      themeIcon.textContent = (theme === 'light') ? 'dark_mode' : 'light_mode';
    }

    var themeSelect = document.querySelector('select[name="theme"]');
    if (themeSelect) {
      themeSelect.value = theme;
    }
  },

  toggleTheme: function() {
    var isLight = document.body.classList.toggle('light-theme');
    document.documentElement.classList.toggle('light-theme', isLight);
    var theme = isLight ? 'light' : 'dark';
    document.body.setAttribute('data-theme', theme);
    document.documentElement.setAttribute('data-theme', theme);
    
    // Save to global preference
    localStorage.setItem('erp_theme_preference', theme);
    
    // Save to user preference if logged in
    if (this.currentUser && this.currentUser.id) {
      localStorage.setItem('erp_theme_preference_' + this.currentUser.id, theme);
    }
    
    // Update theme toggle icon in header
    var themeIcon = document.getElementById('app-theme-icon');
    if (themeIcon) {
      themeIcon.textContent = isLight ? 'dark_mode' : 'light_mode';
    }
    
    // Also update any theme select dropdown in settings if visible
    var themeSelect = document.querySelector('select[name="theme"]');
    if (themeSelect) {
      themeSelect.value = theme;
    }
  },


  generateId: function() {
    return 'id_' + Date.now().toString(36) + '_' + Math.random().toString(36).substr(2, 6);
  },

  moveToTrash: function(type, id, name, details, data) {
    if (!this.store.trash) this.store.trash = [];
    // CHANGE 3: Deduplication guard — never add duplicate entries to trash (fixes Usha bug class)
    var existingIdx = this.store.trash.findIndex(function(t) { return t.id === id && t.type === type; });
    var trashItem = {
      id: id,
      type: type, // 'student' | 'teacher' | 'attendance'
      name: name,
      details: details,
      deletedAt: new Date().toISOString(),
      data: data
    };
    if (existingIdx !== -1) {
      this.store.trash[existingIdx] = trashItem;
    } else {
      this.store.trash.push(trashItem);
    }
  },

  createRestorePoint: function(description) {
    try {
      var restorePoints = [];
      var existing = localStorage.getItem('shishuvikash_restore_points');
      if (existing) {
        restorePoints = JSON.parse(existing);
      }
      restorePoints.unshift({
        id: 'rp_' + Date.now().toString(36),
        timestamp: new Date().toISOString(),
        description: description,
        store: JSON.parse(JSON.stringify(this.store))
      });
      // Limit to 5 restore points to save browser localStorage space
      if (restorePoints.length > 5) {
        restorePoints = restorePoints.slice(0, 5);
      }
      localStorage.setItem('shishuvikash_restore_points', JSON.stringify(restorePoints));
      console.log('System Restore Point created: ' + description);
    } catch (e) {
      console.error('Failed to create Restore Point:', e);
    }
  },

  evaluateAutoFeeDues: function(options) {
    options = options || {};
    var evalDate = options.simulateDate ? new Date(options.simulateDate) : new Date();
    if (isNaN(evalDate.getTime())) evalDate = new Date();

    var evalYear = evalDate.getFullYear();
    var evalMonth = evalDate.getMonth() + 1; // 1-12
    var evalDay = evalDate.getDate();
    var currentPeriod = evalYear + '-' + (evalMonth < 10 ? '0' + evalMonth : evalMonth); // YYYY-MM
    var evalDateStr = evalYear + '-' + (evalMonth < 10 ? '0' + evalMonth : evalMonth) + '-' + (evalDay < 10 ? '0' + evalDay : evalDay);

    var result = {
      simulatedDate: evalDateStr,
      currentPeriod: currentPeriod,
      tuitionDues: [],
      extraChargeDues: [],
      lateFeeDues: [],
      allProjected: [],
      backfillWarnings: [],
      updatedExtraChargesState: [],
      summary: {
        totalStudentsEvaluated: 0,
        tuitionCount: 0,
        tuitionTotal: 0,
        extraChargesCount: 0,
        extraChargesTotal: 0,
        lateFeesCount: 0,
        lateFeesTotal: 0,
        grandTotalCount: 0,
        grandTotalAmount: 0
      }
    };

    if (!this.store || !this.store.students || this.store.students.length === 0) {
      return result;
    }

    var activeStudents = this.store.students.filter(function(s) { return s.status === 'Active'; });
    result.summary.totalStudentsEvaluated = activeStudents.length;

    var settings = this.store.settings || {};
    var monthNames = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
    var self = this;

    // =========================================================================
    // 1. EVALUATE TUITION DUES
    // =========================================================================
    var triggerDay = parseInt(settings.autoChargeTriggerDate, 10) || 1;
    if (!options.forceRun) {
      if (!settings.autoChargeEnabled) {
        return result;
      }
      if (evalDay < triggerDay) {
        return result; // Don't charge before trigger calendar day arrives
      }
    }

    var lastRun = settings.autoChargeLastRun || this.store.lastAutomatedFeeRun || '';
    if (!lastRun) {
      // Baseline to previous month if no prior run recorded so current month evaluates on/after triggerDay
      var prevMonthNum = evalMonth === 1 ? 12 : evalMonth - 1;
      var prevYearNum = evalMonth === 1 ? evalYear - 1 : evalYear;
      lastRun = prevYearNum + '-' + (prevMonthNum < 10 ? '0' + prevMonthNum : prevMonthNum);
    }

    if (lastRun && currentPeriod > lastRun) {
      var parts = lastRun.split('-');
      var lastYear = parseInt(parts[0], 10);
      var lastMonth = parseInt(parts[1], 10);

      var missedMonths = [];
      var year = lastYear;
      var month = lastMonth + 1;

      while (true) {
        if (month > 12) {
          month = 1;
          year++;
        }
        var period = year + '-' + (month < 10 ? '0' + month : month);
        if (period > currentPeriod) break;
        missedMonths.push({ period: period, year: year, month: month });
        month++;
      }

      missedMonths.forEach(function(m) {
        var monthName = monthNames[m.month - 1];
        var desc = 'Monthly Tuition Fee - ' + monthName + ' ' + m.year;
        // A4: Clamp trigger day 29-31 to the last day of short months
        var maxDaysInMonth = new Date(m.year, m.month, 0).getDate();
        var effectiveTriggerDay = Math.min(triggerDay, maxDaysInMonth);
        var triggerDayPad = effectiveTriggerDay < 10 ? '0' + effectiveTriggerDay : String(effectiveTriggerDay);
        var chargeDate = m.year + '-' + (m.month < 10 ? '0' + m.month : m.month) + '-' + triggerDayPad;

        activeStudents.forEach(function(s) {
          // Reactivation Guard: Do not back-charge for months prior to reactivation
          if (s.reactivatedAt) {
            var reactivatedPeriod = s.reactivatedAt.substring(0, 7);
            if (m.period < reactivatedPeriod) {
              return;
            }
          }

          var alreadyBilled = (self.store.fees || []).some(function(f) {
            if (!f || f.studentId !== s.id || f.type !== 'due') return false;
            var isHeadMatch = (f.feeHeadId === 'fh_tuition' || f.feeHeadId === 'tuition');
            var fPeriod = f.billingPeriod || (f.date ? f.date.substring(0, 7) : '');
            return isHeadMatch && (fPeriod === m.period || (f.date && f.date.startsWith(m.period)));
          });
          if (alreadyBilled) return;

          var alreadyInBatch = result.tuitionDues.some(function(d) {
            return d.studentId === s.id && (d.feeHeadId === 'fh_tuition' || d.feeHeadId === 'tuition') && d.billingPeriod === m.period;
          });
          if (alreadyInBatch) return;

          var tuitionAmt = 0;
          if (settings.feeStructure && settings.feeStructure[s.class]) {
            var cStruct = settings.feeStructure[s.class];
            var rawAmt = cStruct.fh_tuition !== undefined ? cStruct.fh_tuition : (cStruct.tuition !== undefined ? cStruct.tuition : cStruct['fh_tuition']);
            tuitionAmt = parseFloat(rawAmt || 0);
          } else {
            var classStruct = (self.store.feeStructures || {})[s.class] || {};
            var rawAmt = classStruct.fh_tuition !== undefined ? classStruct.fh_tuition : classStruct.tuition;
            tuitionAmt = parseFloat(rawAmt !== undefined ? rawAmt : 1000);
          }

          // 1C: ZERO AMOUNT DUE PREVENTION: Skip record entirely if amount <= 0
          if (tuitionAmt <= 0) return;

          result.tuitionDues.push({
            id: self.generateId(),
            studentId: s.id,
            schoolId: self.currentSchoolId,
            type: 'due',
            feeHeadId: 'fh_tuition',
            amount: tuitionAmt,
            date: chargeDate,
            billingDate: chargeDate,
            dueDate: chargeDate,
            feeMonth: m.period,
            description: desc,
            billingPeriod: m.period,
            timestamp: new Date().toISOString()
          });
        });

        // Evaluate Student-Specific Monthly Transport Fee
        activeStudents.forEach(function(s) {
          // Reactivation Guard: Do not back-charge for months prior to reactivation
          if (s.reactivatedAt) {
            var reactivatedPeriod = s.reactivatedAt.substring(0, 7);
            if (m.period < reactivatedPeriod) {
              return;
            }
          }

          var tAmt = parseFloat(s.transportFee || s.transport_fee || 0);
          if (tAmt <= 0) return;

          var alreadyBilledTransport = (self.store.fees || []).some(function(f) {
            if (!f || f.studentId !== s.id || f.type !== 'due') return false;
            var isHeadMatch = (f.feeHeadId === 'fh_transport' || f.feeHeadId === 'transport');
            var fPeriod = f.billingPeriod || (f.date ? f.date.substring(0, 7) : '');
            return isHeadMatch && (fPeriod === m.period || (f.date && f.date.startsWith(m.period)));
          });
          if (alreadyBilledTransport) return;

          var alreadyTransportInBatch = result.tuitionDues.some(function(d) {
            return d.studentId === s.id && (d.feeHeadId === 'fh_transport' || d.feeHeadId === 'transport') && d.billingPeriod === m.period;
          });
          if (alreadyTransportInBatch) return;

          result.tuitionDues.push({
            id: self.generateId(),
            studentId: s.id,
            schoolId: self.currentSchoolId,
            type: 'due',
            feeHeadId: 'fh_transport',
            amount: tAmt,
            date: chargeDate,
            billingDate: chargeDate,
            dueDate: chargeDate,
            feeMonth: m.period,
            description: 'Monthly Transport Fee - ' + monthName + ' ' + m.year,
            billingPeriod: m.period,
            timestamp: new Date().toISOString()
          });
        });
      });
    }

    // =========================================================================
    // 2. EVALUATE FLEXIBLE EXTRA CHARGES (Part A)
    // =========================================================================
    var extraCharges = this.getExtraCharges(settings);
    var currentQuarterNum = Math.floor((evalMonth - 1) / 3) + 1;
    var currentQuarterPeriod = evalYear + '-Q' + currentQuarterNum;

    extraCharges.forEach(function(ec) {
      if (!ec.id || !ec.amount || parseFloat(ec.amount) <= 0) return;
      var interval = ec.interval || ec.type || 'one-time';
      if (interval === 'annual') interval = 'custom';
      var amt = parseFloat(ec.amount);
      var feeHeadId = ec.feeHeadId || 'fh_extra';
      var dueDay = parseInt(ec.dueDay, 10) || 5;
      if (dueDay < 1) dueDay = 1;
      if (dueDay > 28) dueDay = 28;

      var targetedStudents = activeStudents.filter(function(s) {
        if (!ec.targetClasses || ec.targetClasses === 'all' || ec.targetClasses.length === 0) return true;
        if (Array.isArray(ec.targetClasses)) return ec.targetClasses.indexOf(s.class) !== -1;
        return ec.targetClasses === s.class;
      });
      if (targetedStudents.length === 0) return;

      if (interval === 'one-time') {
        if (ec.lastBilledPeriod === 'billed') return;
        var startD = ec.startDate || '1970-01-01';
        if (evalDateStr >= startD) {
          targetedStudents.forEach(function(s) {
            var alreadyBilled = (self.store.fees || []).some(function(f) {
              return f.studentId === s.id && f.extraChargeId === ec.id;
            });
            if (alreadyBilled) return;

            result.extraChargeDues.push({
              id: self.generateId(),
              studentId: s.id,
              schoolId: self.currentSchoolId,
              type: 'due',
              feeHeadId: feeHeadId,
              amount: amt,
              date: ec.startDate || evalDateStr,
              description: ec.name + ' (One-time)',
              extraChargeId: ec.id,
              billingPeriod: 'one-time',
              timestamp: new Date().toISOString()
            });
          });
          result.updatedExtraChargesState.push({ id: ec.id, lastBilledPeriod: 'billed' });
        }
      } else if (interval === 'custom') {
        if (ec.lastBilledPeriod === 'billed') return;
        var startD = ec.startDate || '1970-01-01';
        if (evalDateStr >= startD) {
          targetedStudents.forEach(function(s) {
            var alreadyBilled = (self.store.fees || []).some(function(f) {
              return f.studentId === s.id && f.extraChargeId === ec.id;
            });
            if (alreadyBilled) return;

            result.extraChargeDues.push({
              id: self.generateId(),
              studentId: s.id,
              schoolId: self.currentSchoolId,
              type: 'due',
              feeHeadId: feeHeadId,
              amount: amt,
              date: ec.startDate || evalDateStr,
              description: ec.name,
              extraChargeId: ec.id,
              billingPeriod: ec.startDate || 'custom',
              timestamp: new Date().toISOString()
            });
          });
          result.updatedExtraChargesState.push({ id: ec.id, lastBilledPeriod: 'billed' });
        }
      } else if (interval === 'monthly') {
        var startPeriod = ec.startDate ? ec.startDate.substring(0, 7) : currentPeriod;
        var lastBilled = ec.lastBilledPeriod;
        var missed = [];

        if (!lastBilled) {
          if (!ec.allowBackfill) {
            // DEFAULT: Start billing from NEXT cycle!
            result.updatedExtraChargesState.push({ id: ec.id, lastBilledPeriod: currentPeriod });
          } else {
            // Explicit opt-in: Backfill missed periods capped at max 3
            var sParts = startPeriod.split('-');
            var sY = parseInt(sParts[0], 10);
            var sM = parseInt(sParts[1], 10);
            var candidateMonths = [];
            var loopY = sY;
            var loopM = sM;
            while (true) {
              var p = loopY + '-' + (loopM < 10 ? '0' + loopM : loopM);
              if (p > currentPeriod) break;
              candidateMonths.push({ period: p, year: loopY, month: loopM });
              loopM++;
              if (loopM > 12) { loopM = 1; loopY++; }
            }
            var rawCount = candidateMonths.length;
            if (rawCount > 3) {
              candidateMonths = candidateMonths.slice(-3);
              result.backfillWarnings.push({
                chargeId: ec.id,
                name: ec.name,
                missedCount: 3,
                rawCount: rawCount,
                capped: true,
                message: 'Backfill capped at max 3 periods for ' + ec.name + ' (' + rawCount + ' elapsed periods detected).'
              });
            } else if (rawCount > 0) {
              result.backfillWarnings.push({
                chargeId: ec.id,
                name: ec.name,
                missedCount: rawCount,
                rawCount: rawCount,
                capped: false,
                message: 'Backfill active: ' + rawCount + ' missed period(s) for ' + ec.name + '.'
              });
            }
            missed = candidateMonths;
            result.updatedExtraChargesState.push({ id: ec.id, lastBilledPeriod: currentPeriod });
          }
        } else if (currentPeriod > lastBilled) {
          var lbParts = lastBilled.split('-');
          var lbY = parseInt(lbParts[0], 10);
          var lbM = parseInt(lbParts[1], 10);
          var curMloop = lbM + 1;
          var curYloop = lbY;
          var runningCandidates = [];
          while (true) {
            if (curMloop > 12) { curMloop = 1; curYloop++; }
            var p = curYloop + '-' + (curMloop < 10 ? '0' + curMloop : curMloop);
            if (p > currentPeriod) break;
            runningCandidates.push({ period: p, year: curYloop, month: curMloop });
            curMloop++;
          }
          if (ec.allowBackfill && runningCandidates.length > 3) {
            var rawLen = runningCandidates.length;
            runningCandidates = runningCandidates.slice(-3);
            result.backfillWarnings.push({
              chargeId: ec.id,
              name: ec.name,
              missedCount: 3,
              rawCount: rawLen,
              capped: true,
              message: 'Backfill capped at max 3 periods for ' + ec.name + '.'
            });
          }
          missed = runningCandidates;
          result.updatedExtraChargesState.push({ id: ec.id, lastBilledPeriod: currentPeriod });
        }

        missed.forEach(function(m) {
          var mName = monthNames[m.month - 1];
          var chargeDayStr = dueDay < 10 ? '0' + dueDay : '' + dueDay;
          var cDate = m.year + '-' + (m.month < 10 ? '0' + m.month : m.month) + '-' + chargeDayStr;
          var desc = ec.name + ' - ' + mName + ' ' + m.year;

          targetedStudents.forEach(function(s) {
            var alreadyBilled = (self.store.fees || []).some(function(f) {
              return f.studentId === s.id && f.extraChargeId === ec.id && f.billingPeriod === m.period;
            });
            if (alreadyBilled) return;

            result.extraChargeDues.push({
              id: self.generateId(),
              studentId: s.id,
              schoolId: self.currentSchoolId,
              type: 'due',
              feeHeadId: feeHeadId,
              amount: amt,
              date: cDate,
              description: desc,
              extraChargeId: ec.id,
              billingPeriod: m.period,
              timestamp: new Date().toISOString()
            });
          });
        });
      } else if (interval === 'quarterly') {
        var lastBilledQ = ec.lastBilledPeriod;
        var missedQ = [];
        if (!lastBilledQ) {
          if (!ec.allowBackfill) {
            result.updatedExtraChargesState.push({ id: ec.id, lastBilledPeriod: currentQuarterPeriod });
          } else {
            var startD = ec.startDate || evalDateStr;
            var sYear = parseInt(startD.substring(0, 4), 10);
            var sMonth = parseInt(startD.substring(5, 7), 10);
            var sQ = Math.floor((sMonth - 1) / 3) + 1;

            var qCandidates = [];
            var yLoop = sYear;
            var qLoop = sQ;
            while (true) {
              var qStr = yLoop + '-Q' + qLoop;
              if (qStr > currentQuarterPeriod) break;
              qCandidates.push({ period: qStr, year: yLoop, quarter: qLoop });
              qLoop++;
              if (qLoop > 4) { qLoop = 1; yLoop++; }
            }
            if (qCandidates.length > 3) {
              var rawQLen = qCandidates.length;
              qCandidates = qCandidates.slice(-3);
              result.backfillWarnings.push({
                chargeId: ec.id,
                name: ec.name,
                missedCount: 3,
                rawCount: rawQLen,
                capped: true,
                message: 'Quarterly backfill capped at max 3 quarters for ' + ec.name + '.'
              });
            } else if (qCandidates.length > 0) {
              result.backfillWarnings.push({
                chargeId: ec.id,
                name: ec.name,
                missedCount: qCandidates.length,
                rawCount: qCandidates.length,
                capped: false,
                message: 'Quarterly backfill active: ' + qCandidates.length + ' quarter(s) for ' + ec.name + '.'
              });
            }
            missedQ = qCandidates;
            result.updatedExtraChargesState.push({ id: ec.id, lastBilledPeriod: currentQuarterPeriod });
          }
        } else if (currentQuarterPeriod > lastBilledQ) {
          var lbQParts = lastBilledQ.split('-Q');
          var lQy = parseInt(lbQParts[0], 10);
          var lQq = parseInt(lbQParts[1], 10);
          var qRun = lQq + 1;
          var yRun = lQy;
          var runningQ = [];
          while (true) {
            if (qRun > 4) { qRun = 1; yRun++; }
            var qStr = yRun + '-Q' + qRun;
            if (qStr > currentQuarterPeriod) break;
            runningQ.push({ period: qStr, year: yRun, quarter: qRun });
            qRun++;
          }
          if (ec.allowBackfill && runningQ.length > 3) {
            var rawQLen2 = runningQ.length;
            runningQ = runningQ.slice(-3);
            result.backfillWarnings.push({
              chargeId: ec.id,
              name: ec.name,
              missedCount: 3,
              rawCount: rawQLen2,
              capped: true,
              message: 'Quarterly backfill capped at max 3 quarters for ' + ec.name + '.'
            });
          }
          missedQ = runningQ;
          result.updatedExtraChargesState.push({ id: ec.id, lastBilledPeriod: currentQuarterPeriod });
        }

        missedQ.forEach(function(qObj) {
          var qMonths = { 1: 'Jan-Mar', 2: 'Apr-Jun', 3: 'Jul-Sep', 4: 'Oct-Dec' };
          var desc = ec.name + ' - Q' + qObj.quarter + ' (' + (qMonths[qObj.quarter] || '') + ' ' + qObj.year + ')';
          var startMonthOfQ = (qObj.quarter - 1) * 3 + 1;
          var chargeDayStr = dueDay < 10 ? '0' + dueDay : '' + dueDay;
          var cDate = qObj.year + '-' + (startMonthOfQ < 10 ? '0' + startMonthOfQ : startMonthOfQ) + '-' + chargeDayStr;

          targetedStudents.forEach(function(s) {
            var alreadyBilled = (self.store.fees || []).some(function(f) {
              return f.studentId === s.id && f.extraChargeId === ec.id && f.billingPeriod === qObj.period;
            });
            if (alreadyBilled) return;

            result.extraChargeDues.push({
              id: self.generateId(),
              studentId: s.id,
              schoolId: self.currentSchoolId,
              type: 'due',
              feeHeadId: feeHeadId,
              amount: amt,
              date: cDate,
              description: desc,
              extraChargeId: ec.id,
              billingPeriod: qObj.period,
              timestamp: new Date().toISOString()
            });
          });
        });
      }
    });

    // =========================================================================
    // 3. EVALUATE AUTOMATIC LATE FEES (Part B - Strictly One-Shot per Due)
    // =========================================================================
    var lateConfig = settings.lateFeeConfig || {};
    if (lateConfig.enabled === true) {
      var fineHeadId = lateConfig.feeHeadId || 'fh_fine';
      var graceDays = settings.gracePeriodDays !== undefined ? parseInt(settings.gracePeriodDays, 10) : parseInt(lateConfig.gracePeriodDays, 10);
      if (isNaN(graceDays) || graceDays < 0) graceDays = (lateConfig.gracePeriodDays !== undefined ? parseInt(lateConfig.gracePeriodDays, 10) : 0);
      if (isNaN(graceDays) || graceDays < 0) graceDays = 0;
      var fineType = lateConfig.type === 'percentage' ? 'percentage' : 'flat';
      var fineVal = parseFloat(lateConfig.value) || 0;
      var maxCap = parseFloat(lateConfig.maxCap) || 0;

      if (fineVal > 0) {
        var fees = this.store.fees || [];
        var finedDueIds = new Set();
        fees.forEach(function(f) {
          if (f.originatingDueId) finedDueIds.add(f.originatingDueId);
        });

        var allocationsByDue = {};
        var studentTotalPaid = {};
        var studentTotalDues = {};

        fees.forEach(function(f) {
          if (f.type === 'due') {
            studentTotalDues[f.studentId] = (studentTotalDues[f.studentId] || 0) + (parseFloat(f.amount) || 0);
          } else if (f.type === 'payment') {
            var grossSettled = (parseFloat(f.amount) || 0) + (parseFloat(f.discountAmount) || 0);
            studentTotalPaid[f.studentId] = (studentTotalPaid[f.studentId] || 0) + grossSettled;
            if (Array.isArray(f.allocations)) {
              f.allocations.forEach(function(a) {
                if (a.dueId) {
                  allocationsByDue[a.dueId] = (allocationsByDue[a.dueId] || 0) + (parseFloat(a.amount) || 0);
                }
              });
            }
          }
        });

        var activeStudentMap = {};
        activeStudents.forEach(function(s) { activeStudentMap[s.id] = s; });

        fees.forEach(function(due) {
          if (due.type !== 'due') return;
          if (!activeStudentMap[due.studentId]) return;
          if (due.feeHeadId === fineHeadId) return; // Do not fine a fine!
          if (due.originatingDueId) return; // Do not fine a fine transaction!
          if (finedDueIds.has(due.id)) return; // ONE-SHOT GUARANTEE: Already fined!

          var effectiveDueDate = due.dueDate || due.date;
          var dueTime = new Date(effectiveDueDate).getTime();
          if (isNaN(dueTime)) return;

          var overdueDeadline = dueTime + (graceDays * 86400000);
          if (evalDate.getTime() <= overdueDeadline) return; // Grace period active

          var studentDues = studentTotalDues[due.studentId] || 0;
          var studentPaid = studentTotalPaid[due.studentId] || 0;
          var netBalance = studentDues - studentPaid;
          if (netBalance <= 0) return; // Student owes 0 balance overall!

          var allocated = allocationsByDue[due.id] || 0;
          var dueAmt = parseFloat(due.amount) || 0;
          var dueUnpaid = Math.max(0, dueAmt - allocated);
          var effectiveUnpaid = Math.min(dueUnpaid, netBalance);
          if (effectiveUnpaid <= 0) return; // Fully settled

          var fine = 0;
          if (fineType === 'percentage') {
            fine = Math.round((effectiveUnpaid * fineVal) / 100);
          } else {
            fine = fineVal;
          }
          if (maxCap > 0 && fine > maxCap) fine = maxCap;
          if (fine <= 0) return;

          var fineTxn = {
            id: self.generateId(),
            studentId: due.studentId,
            schoolId: self.currentSchoolId,
            type: 'due',
            feeHeadId: fineHeadId,
            amount: fine,
            date: evalDateStr,
            description: 'Late Fee (' + (fineType === 'percentage' ? fineVal + '%' : '₹' + fineVal) + ') for ' + (due.description || 'Due (' + due.date + ')'),
            originatingDueId: due.id, // STRICT ONE-SHOT LINK
            timestamp: new Date().toISOString()
          };

          result.lateFeeDues.push(fineTxn);
          finedDueIds.add(due.id);
        });
      }
    }

    // =========================================================================
    // 4. AGGREGATE SUMMARY
    // =========================================================================
    result.allProjected = result.tuitionDues.concat(result.extraChargeDues).concat(result.lateFeeDues);
    result.summary.tuitionCount = result.tuitionDues.length;
    result.summary.tuitionTotal = result.tuitionDues.reduce(function(sum, d) { return sum + d.amount; }, 0);
    result.summary.extraChargesCount = result.extraChargeDues.length;
    result.summary.extraChargesTotal = result.extraChargeDues.reduce(function(sum, d) { return sum + d.amount; }, 0);
    result.summary.lateFeesCount = result.lateFeeDues.length;
    result.summary.lateFeesTotal = result.lateFeeDues.reduce(function(sum, d) { return sum + d.amount; }, 0);
    result.summary.grandTotalCount = result.allProjected.length;
    result.summary.grandTotalAmount = result.summary.tuitionTotal + result.summary.extraChargesTotal + result.summary.lateFeesTotal;

    return result;
  },

  // Dry-Run Preview: Pure read-only simulation, no writes or mutations
  previewAutoFeeReconciliation: async function(options) {
    return this.evaluateAutoFeeDues(options || {});
  },

  // Consolidated Auto-Fee Execution Engine
  runAutoFeeReconciliation: async function(options) {
    try {
      // STRICT SAFETY GUARD (Condition C1):
      // Must be a strict no-op unless ALL of these hold:
      // 1. An admin session is verified (never run before login or for teacher sessions)
      // 2. The tenant store is loaded from a server snapshot (tenantInitialized === true and students present)
      // 3. autoCharge is enabled in settings
      if (!this.currentUser || this.currentUser.role !== 'admin') {
        return;
      }
      if (!this.tenantInitialized) {
        return;
      }
      if (!this.store.settings || !this.store.settings.autoChargeEnabled) {
        return;
      }

      if (this._isReconcilingAutoFees) return; // Prevent concurrent re-entrancy
      this._isReconcilingAutoFees = true;

      var activeSchoolId = (this.store && this.store.currentSchoolId) || localStorage.getItem('impersonate_school_id') || '';

      // F1: In migrated mode, ALWAYS await students subcollection being fully loaded
      if (activeSchoolId && typeof this.isStudentsMigrated === 'function' && this.isStudentsMigrated(activeSchoolId)) {
        try {
          var loadedStudents = await this.loadStudentsSubcollectionAsync(activeSchoolId, 10000);
          if (!Array.isArray(loadedStudents) || loadedStudents.length === 0) {
            console.warn('[Auto-Fee] Students subcollection returned empty in migrated mode. Skipping run without stamping autoChargeLastRun.');
            return;
          }
        } catch (subErr) {
          console.error('[Auto-Fee] Failed to load students subcollection in migrated mode:', subErr);
          // If loading fails or times out: skip run and do NOT stamp autoChargeLastRun
          return;
        }
      } else {
        if (!this.store || !Array.isArray(this.store.students) || this.store.students.length === 0) {
          return;
        }
      }

      // Ensure current year fees are loaded for restructured schools before evaluating
      if (activeSchoolId && typeof this.isRestructured === 'function' && this.isRestructured(activeSchoolId)) {
        var currentYr = String(new Date().getFullYear());
        if (!this._feesYears || !this._feesYears[currentYr] || !Array.isArray(this.store.fees) || this.store.fees.length === 0) {
          if (typeof this.loadFeesYear === 'function') {
            await this.loadFeesYear(currentYr);
          }
        }
      }

      var evalResult = this.evaluateAutoFeeDues(options || {});
      var newDueTxns = evalResult.allProjected;
      var currentPeriod = evalResult.currentPeriod;

      if (!this.store.settings) this.store.settings = {};
      var settings = this.store.settings;

      var triggerDay = parseInt(settings.autoChargeTriggerDate, 10) || 1;
      var evalDay = (options && options.simulateDate) ? new Date(options.simulateDate).getDate() : new Date().getDate();
      if (!options || !options.forceRun) {
        if (!settings.autoChargeEnabled || evalDay < triggerDay) {
          return;
        }
      }

      if (newDueTxns.length === 0) return;

      // Create backup before bulk creation
      this.createRestorePoint('Auto-Backup before Auto-Fee Reconciliation');

      // Update in-memory fee list
      if (!this.store.fees) this.store.fees = [];
      for (var i = 0; i < newDueTxns.length; i++) {
        this.store.fees.push(newDueTxns[i]);
      }

      // Generate activity logs for automated fee dues
      var autoLogs = [];
      var stds = this.store.students || [];
      for (var ai = 0; ai < newDueTxns.length; ai++) {
        var nd = newDueTxns[ai];
        var st = stds.find(function(s) { return s.id === nd.studentId; });
        var aLog = {
          id: this.generateId(),
          txnId: nd.id,
          timestamp: new Date().toISOString(),
          studentId: nd.studentId,
          studentName: st ? (st.firstName + ' ' + (st.lastName || '')).trim() : 'Student',
          className: st ? (st.class + (st.section ? '-' + st.section : '')) : '',
          feeHeadName: nd.description || 'Monthly Fee Due',
          amount: nd.amount,
          addedBy: 'system (auto-billing)',
          note: 'Auto-reconciliation for period ' + (nd.billingPeriod || currentPeriod)
        };
        autoLogs.push(aLog);
      }

      // Restructured-aware persistence
      var saveSuccess = false;
      if (typeof this.saveFeeTransactions === 'function') {
        saveSuccess = await this.saveFeeTransactions(newDueTxns, true, autoLogs);
      } else {
        saveSuccess = await this.save(true);
        if (saveSuccess) {
          if (!this.store.feeActivityLog) this.store.feeActivityLog = [];
          autoLogs.forEach(function(l) { self.store.feeActivityLog.push(l); });
        }
      }

      if (!saveSuccess) {
        console.error('[Auto-Fee] Failed to persist generated fee dues. autoChargeLastRun NOT stamped.');
        return;
      }

      // Update tracking keys ONLY after dues are written successfully
      if (!this.store.settings) this.store.settings = {};
      this.store.settings.autoChargeLastRun = currentPeriod;
      this.store.lastAutomatedFeeRun = currentPeriod;

      // Update extra charges state
      if (evalResult.updatedExtraChargesState && evalResult.updatedExtraChargesState.length > 0) {
        var extraCharges = this.getExtraCharges(this.store.settings);
        if (!Array.isArray(this.store.settings.extraCharges)) {
          this.store.settings.extraCharges = extraCharges;
        }
        evalResult.updatedExtraChargesState.forEach(function(up) {
          var found = extraCharges.find(function(ec) { return ec && ec.id === up.id; });
          if (found) found.lastBilledPeriod = up.lastBilledPeriod;
        });
      }

      await this.save(true);

      var parts = [];
      if (evalResult.summary.tuitionCount > 0) parts.push(evalResult.summary.tuitionCount + ' Tuition dues (₹' + evalResult.summary.tuitionTotal + ')');
      if (evalResult.summary.extraChargesCount > 0) parts.push(evalResult.summary.extraChargesCount + ' Extra Charges (₹' + evalResult.summary.extraChargesTotal + ')');
      if (evalResult.summary.lateFeesCount > 0) parts.push(evalResult.summary.lateFeesCount + ' Late Fees (₹' + evalResult.summary.lateFeesTotal + ')');

      this.feesGeneratedMsg = 'Automated Billing Engine: Generated ' + parts.join(', ') + ' successfully.';

    } catch (e) {
      console.error('Error running Auto-Fee Engine:', e);
    } finally {
      this._isReconcilingAutoFees = false;
    }
  },

  // 1B. Cleanup Duplicate & Zero Dues (strictly restricted to dummy_test_school_isolated)
  cleanDuplicateDues: async function(schoolId) {
    if (!schoolId) schoolId = this.currentSchoolId;
    if (schoolId !== 'dummy_test_school_isolated') {
      console.warn('[Safety Guard] cleanDuplicateDues is restricted to dummy_test_school_isolated only.');
      return { removedCount: 0, zeroCount: 0, success: false };
    }

    var fees = this.store.fees || [];
    var seenMap = new Map();
    var cleanFees = [];
    var removedCount = 0;
    var zeroCount = 0;

    fees.forEach(function(f) {
      if (f.type === 'due') {
        var amt = parseFloat(f.amount || 0);
        if (amt <= 0) {
          zeroCount++;
          return; // Purge ₹0 dues
        }
        var bp = f.billingPeriod || (f.date ? f.date.substring(0, 7) : '');
        var head = f.feeHeadId || 'fh_tuition';
        var key = f.studentId + '::' + head + '::' + bp;
        if (bp && seenMap.has(key)) {
          removedCount++;
          return; // Skip duplicate, keep first canonical
        }
        if (bp) seenMap.set(key, true);
      }
      cleanFees.push(f);
    });

    this.store.fees = cleanFees;
    await this.save(true);
    return {
      success: true,
      removedCount: removedCount,
      zeroCount: zeroCount,
      remainingCount: cleanFees.length
    };
  },

  // ---------- Authentication ----------
  login: async function(role, credentials) {
    this._isLoggingOut = false;
    this._loginInProgress = true;
    console.log("Login attempt started");

    // Ensure Firebase config is still correct and not accidentally changed
    if (!firebaseConfig || firebaseConfig.apiKey !== "AIzaSyAPKi-0EjMjsA9q60rwEHeI2T9HTWPGklo" || firebaseConfig.authDomain !== "ctrl-shift-solutions.firebaseapp.com") {
      console.error("Firebase config is incorrect or altered!");
    }

    // Verify that the auth module is properly initialized before login function is called
    if (typeof auth === 'undefined' || !auth) {
      console.error("Firebase Auth module not initialized!");
    }

    // TARGET SCHOOL CONTEXT: Ensure target school ID is resolved from store or matched school
    const targetSchoolId = (this.store && this.store.currentSchoolId) || (this.matchedSchool && this.matchedSchool.school_id);
    if (!targetSchoolId) {
      this.hideLoader();
      this.enableLoginButton();
      var btnTxt = document.getElementById('login-btn-text');
      if (btnTxt) btnTxt.textContent = 'Retry Sign In';
      throw new Error('School context not found. Please refresh the page or check the URL.');
    }

    this.showLoader('Verifying credentials...');

    // SERVER-VERIFIED AUTHENTICATION (P0 Security Remediation)
    // Authenticate with Firebase Auth and call /api/verify-school-access
    let fbUser = null;
    try {
      const { signInAnonymously } = await import('https://www.gstatic.com/firebasejs/10.8.1/firebase-auth.js');
      const anonResult = await signInAnonymously(auth);
      fbUser = anonResult.user;
    } catch (anonErr) {
      console.warn('Anonymous auth initialization failed:', anonErr);
    }

    if (!fbUser) {
      this.hideLoader();
      this.enableLoginButton();
      throw new Error('Could not establish secure session with authentication provider.');
    }

    const idToken = await fbUser.getIdToken(true);

    let apiResult = null;
    const verifyCtrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const verifyTimeoutMs = (typeof window !== 'undefined' && typeof window.__VERIFY_TIMEOUT_MS__ === 'number')
      ? window.__VERIFY_TIMEOUT_MS__
      : 30000;
    const verifyTimer = verifyCtrl ? setTimeout(() => verifyCtrl.abort(), verifyTimeoutMs) : null;
    try {
      const resp = await fetch('/api/verify-school-access', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: verifyCtrl ? verifyCtrl.signal : undefined,
        body: JSON.stringify({
          idToken: idToken,
          schoolId: targetSchoolId,
          role: role,
          username: credentials.username,
          email: credentials.email,
          password: credentials.password
        })
      });

      apiResult = await resp.json();
      if (!resp.ok) {
        this.hideLoader();
        this.enableLoginButton();
        var errMsg = apiResult && apiResult.error ? apiResult.error : 'Login verification failed.';
        this.logClientError('login_verify', 'http_' + resp.status, { schoolId: targetSchoolId, role: role });
        var loginErr = new Error(errMsg);
        loginErr.status = resp.status;
        loginErr.rawError = errMsg;
        loginErr._beaconLogged = true;
        throw loginErr;
      }
    } catch (fetchErr) {
      this.hideLoader();
      this.enableLoginButton();
      if (fetchErr && fetchErr.name === 'AbortError') {
        this.logClientError('verify_timeout', 'abort_30s', { schoolId: targetSchoolId, role: role });
        var timeoutErr = new Error('Verification timed out on a slow connection. Please retry Sign In.');
        timeoutErr.isTimeout = true;
        timeoutErr.rawError = timeoutErr.message;
        timeoutErr._beaconLogged = true;
        throw timeoutErr;
      }
      if (!fetchErr || !fetchErr._beaconLogged) {
        this.logClientError('login_verify', (fetchErr && (fetchErr.code || fetchErr.name)) || 'fetch_error', { schoolId: targetSchoolId, role: role });
        if (fetchErr && typeof fetchErr === 'object') fetchErr._beaconLogged = true;
      }
      throw fetchErr;
    } finally {
      if (verifyTimer) clearTimeout(verifyTimer);
    }

    if (apiResult && apiResult.success) {
      this._lastAuthSuccessTimestamp = Date.now();
      // SEC-16: Set tab-scoped session anchors in sessionStorage
      if (typeof sessionStorage !== 'undefined') {
        sessionStorage.setItem('erp_active_session_uid', fbUser.uid);
        sessionStorage.setItem('erp_active_school_id', targetSchoolId);
        sessionStorage.setItem('erp_active_role', role);
      }

      this.showLoader('Loading school data...');
      // Attach tenant_data listener now that server has authorized school_access
      var initOk = await this.initTenantStore(targetSchoolId, false);
      if (!initOk) {
        this.hideLoader();
        this.enableLoginButton();
        if (this._lastTenantAuthDenied) {
          var authErr = new Error('Session not authorised. Please sign in again.');
          authErr.isAuthDenied = true;
          authErr.rawError = authErr.message;
          throw authErr;
        }
        throw new Error('Could not initialize school data after login. Please retry.');
      }
      this.hideLoader();

      if (role === 'admin') {
        const userObj = apiResult.user || {};
        this.currentUser = {
          id: 'admin',
          firstName: userObj.firstName || 'Admin',
          lastName: userObj.lastName || 'User',
          role: 'admin'
        };
      } else if (role === 'teacher') {
        const teacher = apiResult.user || {};
        var classTeacherOf = Array.isArray(teacher.classTeacherOf) ? teacher.classTeacherOf : (teacher.assignedClasses && teacher.assignedClasses.length > 0 ? [teacher.assignedClasses[0]] : []);
        var subjectTeacherOf = Array.isArray(teacher.subjectTeacherOf) ? teacher.subjectTeacherOf : (teacher.assignedClasses || []).map(function(ac) {
          return { class: ac.class, section: ac.section, subject: teacher.subject };
        });

        this.currentUser = {
          id: teacher.id || 'teacher',
          firstName: teacher.firstName || 'Teacher',
          lastName: teacher.lastName || '',
          role: 'teacher',
          email: teacher.email || credentials.email,
          subject: teacher.subject || '',
          assignedClasses: teacher.assignedClasses || [],
          classTeacherOf: classTeacherOf,
          subjectTeacherOf: subjectTeacherOf
        };
        if (typeof sessionStorage !== 'undefined') {
          sessionStorage.setItem('erp_active_teacher_id', teacher.id || 'teacher');
        }
      }
      this._verifiedSchoolAccess = { uid: credentials.email, schoolId: targetSchoolId, role: role };
      this.attachAuthenticatedListeners(targetSchoolId);
      this.applyUserTheme();
      this.trackUsageDaily(targetSchoolId, role, { isFreshLogin: true });

      // Clear pre-login poisoned caches
      if (this._feesYears) this._feesYears = {};
      if (this._attendanceMonths) this._attendanceMonths = {};

      // Reload subcollection data now that school_access has been written by server
      if (this.isRestructured && this.isRestructured(targetSchoolId)) {
        var currentYM = new Date().toISOString().slice(0, 7);   // e.g. "2026-10"
        var currentYr = String(new Date().getFullYear());        // e.g. "2026"
        var self = this;
        // Reload attendance month
        if (typeof self.loadAttendanceMonth === 'function') {
          self.loadAttendanceMonth(currentYM).then(function() {
            if (typeof self.listenToAttendanceMonth === 'function') {
              self.listenToAttendanceMonth(currentYM);
            }
            if (self.currentPage === 'attendance' && window.AttendanceModule 
                && typeof window.AttendanceModule.render === 'function') {
              window.AttendanceModule.render();
            }
          }).catch(function(e) { console.warn('[F1] post-login attendance reload failed:', e); });
        }
        // Reload fees year
        if (!self.isTeacher() && typeof self.loadFeesYear === 'function') {
          self.loadFeesYear(currentYr).then(function() {
            if (typeof self.listenToFeesYear === 'function') {
              self.listenToFeesYear(currentYr);
            }
            if (self.currentPage === 'fees' && window.FeesModule 
                && typeof window.FeesModule.render === 'function') {
              window.FeesModule.render();
            }
          }).catch(function(e) { console.warn('[F1] post-login fees reload failed:', e); });
        }
      }

      this._loginInProgress = false;
      return true;
    } else {
      this._loginInProgress = false;
      var failMsg = (apiResult && apiResult.error) ? apiResult.error : "Invalid credentials.";
      var failErr = new Error(failMsg);
      failErr.rawError = failMsg;
      throw failErr;
    }
  },

  logout: async function(options) {
    var force = options && options.force;
    var flushTimeout = (options && options.timeout) || 2500;

    // Unsynced-changes guard BEFORE tearing down listeners: block logout while pending writes exist unless forced
    if (!force && typeof this.hasUnsyncedWrites === 'function' && this.hasUnsyncedWrites()) {
      var isOffline = (typeof navigator !== 'undefined' && navigator.onLine === false);
      if (!isOffline) {
        try {
          var liveDbPreFlush = (typeof this.getDb === 'function') ? this.getDb() : window.db;
          if (liveDbPreFlush && typeof waitForPendingWrites === 'function') {
            await Promise.race([
              waitForPendingWrites(liveDbPreFlush),
              new Promise(function(resolve) { setTimeout(resolve, flushTimeout); })
            ]);
          }
        } catch (flushPreErr) {
          console.warn('[Logout] Pre-logout waitForPendingWrites warning:', flushPreErr);
        }
        if ((this._pendingWriteOps || 0) === 0 && (this._pendingSaveCount || 0) === 0 && this._pendingDocPaths) {
          this._pendingDocPaths.clear();
        }
        if (typeof this.updateSyncStatusUI === 'function') this.updateSyncStatusUI();
      }
      if (this.hasUnsyncedWrites()) {
        console.warn('[Logout] Blocked logout while unsynced writes are pending.');
        try {
          var appEl = document.getElementById('app-layout');
          if (appEl) appEl.classList.remove('hidden');
        } catch (_) {}
        this.showToast('Some changes are not synced yet — connect to internet before logging out', 'warning');
        return false;
      }
    }

    this._isLoggingOut = true;

    var waitFn = (window.firestore && window.firestore.waitForPendingWrites) || waitForPendingWrites;
    var termFn = (window.firestore && window.firestore.terminate) || terminate;
    var clearFn = (window.firestore && window.firestore.clearIndexedDbPersistence) || clearIndexedDbPersistence;

    // Condition C2: Check and flush pending writes BEFORE tearing down listeners or persistence
    if ((window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db) && typeof waitFn === 'function') {
      try {
        await Promise.race([
          waitFn((window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db)),
          new Promise(function(_, reject) {
            setTimeout(function() { reject(new Error('FlushTimeout')); }, flushTimeout);
          })
        ]);
      } catch (flushErr) {
        if (!force) {
          this._isLoggingOut = false;
          console.warn('[Logout] Pending writes could not be flushed (device offline/slow):', flushErr);
          this.showToast('Some changes are not synced yet — connect to internet before logging out', 'warning');
          return false;
        }
      }
    }

    // Unsubscribe all live Firestore listeners BEFORE terminating client (prevents "client has already been terminated")
    this._unsubscribeAllListeners(true);

    // Pending writes flushed successfully: terminate Firestore & clear IndexedDB persistence (only if no sibling tab active)
    try {
      var oldDb = this.getDb ? (this && typeof this.getDb === "function" ? this.getDb() : (window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db)) : window.db;
      if (oldDb && typeof termFn === 'function') {
        _lastTerminatedDb = oldDb;
        await Promise.race([
          termFn(oldDb).catch(function() {}),
          new Promise(function(resolve) { setTimeout(resolve, 1500); })
        ]);
        if (typeof clearFn === 'function') {
          var siblingOpen = await hasSiblingActiveTab();
          if (!siblingOpen) {
            await clearFn(oldDb).catch(function() {});
          } else {
            console.log('[Logout] Sibling tab active; skipping clearIndexedDbPersistence to preserve sibling Firestore client.');
          }
        }
        var freshDb = createFirestoreInstance(oldDb);
        if (!freshDb || isDbTerminated(freshDb) || freshDb === oldDb) {
          freshDb = createFirestoreInstance(oldDb);
        }
        acquireTabPresenceLock();
      }
    } catch (clearErr) {
      console.warn('[Logout] Error clearing Firestore IndexedDB persistence:', clearErr);
      try {
        createFirestoreInstance(_lastTerminatedDb);
        acquireTabPresenceLock();
      } catch (_) {}
    }

    // SEC-09: Revoke Firebase Auth JWT so the token cannot be reused after logout.
    // Without this call the Firebase ID token stays valid in IndexedDB until it expires (~1 hr).
    try {
      if (window.auth) {
        await signOut(window.auth);
      }
    } catch (e) {
      console.warn('[Logout] Firebase signOut error (non-fatal):', e);
    }
    this.adminIsDirty = false;
    this.currentUser = null;
    this.currentPage = 'dashboard';
    
    // Hard session teardown: clear caches and reset store
    this.resetTenantSession('');

    // Reset sidebar nav to default template
    var navContainer = document.querySelector('.sidebar-nav');
    if (navContainer && this.sidebarNavTemplate) {
      navContainer.innerHTML = this.sidebarNavTemplate;
    }
    
    // Clear cached school/tenant data from localStorage while preserving theme, restore points, and Firebase multi-tab WebStorage state
    for (var i = localStorage.length - 1; i >= 0; i--) {
      var key = localStorage.key(i);
      if (key && !key.startsWith('erp_theme_preference') && key !== 'sa_theme' && key !== 'shishuvikash_restore_points' && !key.startsWith('firestore_') && !key.startsWith('firebase:')) {
        localStorage.removeItem(key);
      }
    }
    
    // Clear all tab-scoped session keys
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.removeItem('erp_active_session_uid');
      sessionStorage.removeItem('erp_active_school_id');
      sessionStorage.removeItem('erp_active_role');
      sessionStorage.removeItem('erp_active_teacher_id');
      sessionStorage.removeItem('isImpersonating');
      sessionStorage.removeItem('impersonate_school_id');
      sessionStorage.removeItem('impersonate_role');
    }
    var banner = document.getElementById('impersonation-banner');
    if (banner && typeof banner.remove === 'function') banner.remove();
    var appLayout = document.getElementById('app-layout');
    if (appLayout) appLayout.style.marginTop = '';
    document.getElementById('app-layout').classList.add('hidden');
    document.getElementById('login-page').classList.remove('hidden');
    // Reset login form
    var loginForm = document.getElementById('login-form');
    if (loginForm && typeof loginForm.reset === 'function') {
      loginForm.reset();
    }
    
    this.applyUserTheme();
    
    // Security reset: Clear the store fully to prevent any residual data leak
    this.store = this.getInitialStore();
    
    // Restore school branding
    this.updateBrandUI();
    return true;
  },

  getFreshAuthToken: async function() {
    var a = window.auth;
    if (!a && window.firebase && typeof window.firebase.auth === 'function') {
      a = window.firebase.auth();
    }
    if (!a) {
      throw new Error('Session expired, please login again.');
    }
    if (typeof a.authStateReady === 'function') {
      try {
        await a.authStateReady();
      } catch (e) {
        console.warn('[Auth] authStateReady wait warning:', e);
      }
    }
    var user = a.currentUser;
    if (!user) {
      throw new Error('Session expired, please login again.');
    }
    return await user.getIdToken(true);
  },

  showMyProfileModal: async function() {
    var self = this;
    var user = this.currentUser;
    if (!user) return;

    var bodyHTML = '<form id="my-profile-form" class="form-grid">';
    
    if (this.isAdmin()) {
      var settings = this.store.settings;
      bodyHTML += '<div class="form-group"><label class="form-label">Username *</label><input type="text" class="form-input" name="adminUsername" value="' + (settings.adminUsername || 'admin') + '" required></div>';
      bodyHTML += '<div class="form-group"><label class="form-label">Email *</label><input type="email" class="form-input" name="email" value="' + (settings.email || '') + '" required></div>';
      bodyHTML += '<div class="form-group"><label class="form-label">Phone *</label><input type="text" class="form-input" name="phone" value="' + (settings.phone || '') + '" required></div>';
      bodyHTML += '<div class="form-group"><label class="form-label">Password *</label><div class="password-wrapper"><input type="password" class="form-input" name="adminPassword" value="' + (settings.adminPassword || '') + '" required><i class="fa fa-eye toggle-password"></i></div></div>';
    } else {
      // Teacher (Read-Only: contact admin to update details)
      var teacher = this.store.teachers.find(function(t) { return t.id === user.id; });
      if (!teacher) {
        self.showToast('Profile error: teacher record not found.', 'error');
        return;
      }
      bodyHTML += '<div class="alert alert-info" style="background:rgba(6, 182, 212, 0.12);border:1px solid rgba(6, 182, 212, 0.35);border-radius:var(--radius-md);padding:10px 14px;margin-bottom:14px;display:flex;align-items:center;gap:10px;grid-column:1/-1;">';
      bodyHTML += '  <span class="material-icons-round" style="color:#06b6d4;font-size:20px;">info</span>';
      bodyHTML += '  <span style="font-size:12.5px;color:var(--text-primary);font-weight:500;">To update your details, contact your school admin.</span>';
      bodyHTML += '</div>';
      bodyHTML += '<div class="form-group"><label class="form-label">First Name</label><input type="text" class="form-input" name="firstName" value="' + self.escapeHTML(teacher.firstName || '') + '" disabled style="opacity:0.8;cursor:not-allowed;"></div>';
      bodyHTML += '<div class="form-group"><label class="form-label">Last Name</label><input type="text" class="form-input" name="lastName" value="' + self.escapeHTML(teacher.lastName || '') + '" disabled style="opacity:0.8;cursor:not-allowed;"></div>';
      bodyHTML += '<div class="form-group"><label class="form-label">Email</label><input type="email" class="form-input" name="email" value="' + self.escapeHTML(teacher.email || '') + '" disabled style="opacity:0.8;cursor:not-allowed;"></div>';
      bodyHTML += '<div class="form-group"><label class="form-label">Phone</label><input type="text" class="form-input" name="phone" value="' + self.escapeHTML(teacher.phone || '') + '" disabled style="opacity:0.8;cursor:not-allowed;"></div>';

      // Read-only custom fields for this teacher
      var schoolId = (self.store && self.store.currentSchoolId) || 'default';
      var customFieldDefs = (self.store.settings && self.store.settings.customFieldDefinitions && self.store.settings.customFieldDefinitions.teacher) || [];
      var activeDefs = customFieldDefs.filter(function(d) { return d.status !== 'archived'; })
                                      .sort(function(a, b) { return (a.order || 0) - (b.order || 0); });

      if (activeDefs.length > 0) {
        var profile = { customFields: {} };
        if (window.TeacherProfileService && typeof window.TeacherProfileService.getTeacherProfile === 'function') {
          try {
            profile = await window.TeacherProfileService.getTeacherProfile(schoolId, teacher.id);
          } catch (e) {
            console.warn('[MyProfile] Error loading teacher profile:', e);
          }
        }
        var cf = (profile && profile.customFields) || {};

        bodyHTML += '<div class="form-group full-width" style="margin-top:12px; border-top:1px solid var(--border-color); padding-top:12px;">';
        bodyHTML += '  <label class="form-label" style="font-weight:700; color:var(--text-primary); margin-bottom:8px;"><span class="material-icons-round" style="font-size:16px; vertical-align:middle; margin-right:4px;">badge</span> Additional Details <span style="font-size:11px; font-weight:400; color:var(--text-muted);">(Read-Only &bull; Managed by Admin)</span></label>';
        bodyHTML += '  <div style="display:grid; grid-template-columns:repeat(auto-fill, minmax(200px, 1fr)); gap:10px;">';
        activeDefs.forEach(function(d) {
          var val = cf[d.fieldId];
          var displayVal = (val !== undefined && val !== null && String(val).trim() !== '') ? String(val) : '—';
          bodyHTML += '    <div style="background:var(--bg-tertiary); padding:8px 10px; border-radius:6px; border:1px solid var(--border-color);">';
          bodyHTML += '      <div style="font-size:11px; color:var(--text-muted); text-transform:uppercase; font-weight:600;">' + self.escapeHTML(d.label) + '</div>';
          bodyHTML += '      <div style="font-size:13px; font-weight:500; color:var(--text-primary); margin-top:2px;">' + self.escapeHTML(displayVal) + '</div>';
          bodyHTML += '    </div>';
        });
        bodyHTML += '  </div>';
        bodyHTML += '</div>';
      }
    }
    
    bodyHTML += '</form>';

    var footerHTML = '';
    if (this.isTeacher()) {
      footerHTML = '<button class="btn btn-secondary" onclick="SchoolApp.closeModal()">Close</button>';
    } else {
      footerHTML = '<button class="btn btn-secondary" onclick="SchoolApp.closeModal()">Cancel</button>';
      footerHTML += '<button class="btn btn-primary" id="my-profile-save-btn"><span class="material-icons-round">save</span> Save Changes</button>';
    }

    this.showModal('My Profile', bodyHTML, footerHTML);

    var saveBtnEl = document.getElementById('my-profile-save-btn');
    if (saveBtnEl) {
      saveBtnEl.addEventListener('click', async function() {
      var form = document.getElementById('my-profile-form');
      if (!form) return;

      var inputs = form.querySelectorAll('input');
      var valid = true;
      var fields = {};
      inputs.forEach(function(input) {
        var val = input.value.trim();
        fields[input.name] = val;
        if (input.required && !val) {
          input.closest('.form-group').classList.add('error');
          valid = false;
        } else {
          input.closest('.form-group').classList.remove('error');
        }
      });

      if (!valid) {
        self.showToast('Please fill all required fields correctly.', 'error');
        return;
      }

      if (self.isAdmin()) {
        self.store.settings.adminUsername = fields.adminUsername;
        self.store.settings.email = fields.email;
        self.store.settings.phone = fields.phone;

        if (self.store.settings && self.store.settings.credentialsIsolated === true && fields.adminPassword && !AuthUtils.isHashed(fields.adminPassword)) {
          try {
            var idToken = await self.getFreshAuthToken();
            var resp = await fetch('/api/manage-credentials', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                idToken: idToken,
                schoolId: self.store.currentSchoolId,
                action: 'set-admin-password',
                adminUsername: fields.adminUsername,
                newPassword: fields.adminPassword
              })
            });
            var resData = await resp.json();
            if (!resp.ok) throw new Error(resData.error || 'Server rejected password update.');
          } catch (err) {
            console.error('[MyProfile] Server credential update failed:', err);
            var msg = (err && err.message) || '';
            if (msg.includes('Session expired')) {
              self.showToast('Session expired, please login again.', 'error');
            } else {
              self.showToast('Failed to update admin password: ' + msg, 'error');
            }
            return;
          }
        } else {
          if (fields.adminPassword && !AuthUtils.isHashed(fields.adminPassword)) {
            self.store.settings.adminPassword = await AuthUtils.hashPassword(fields.adminPassword);
          } else {
            self.store.settings.adminPassword = fields.adminPassword;
          }
        }
        self.currentUser.firstName = fields.adminUsername;
        self.currentUser.email = fields.email;
      } else {
        // Teacher
        var teacherIdx = self.store.teachers.findIndex(function(t) { return t.id === user.id; });
        if (teacherIdx !== -1) {
          if (fields.password && !AuthUtils.isHashed(fields.password)) {
            fields.password = await AuthUtils.hashPassword(fields.password);
          }
          Object.assign(self.store.teachers[teacherIdx], fields);
          // Sync currentUser
          self.currentUser.firstName = fields.firstName;
          self.currentUser.lastName = fields.lastName;
          self.currentUser.email = fields.email;
        }
      }

      self.save();
      // Update UI displays
      var initials = self.getInitials(self.currentUser.firstName, self.currentUser.lastName);
      var headerAvatarEl = document.getElementById('header-avatar');
      if (headerAvatarEl) {
        headerAvatarEl.textContent = initials;
      }
      var sidebarAvatarEl = document.getElementById('sidebar-avatar');
      if (sidebarAvatarEl) {
        sidebarAvatarEl.textContent = initials;
      }
      var sidebarNameEl = document.getElementById('sidebar-user-name');
      if (sidebarNameEl) {
        sidebarNameEl.textContent = self.currentUser.firstName + ' ' + (self.currentUser.lastName || '');
      }

      self.showToast('Profile details updated successfully.', 'success');
      self.closeModal();
      
      // If current page is dashboard, re-render it
      if (self.currentPage === 'dashboard') {
        self.renderDashboard();
      }
      });
    }
  },

  isAdmin: function() {
    return this.currentUser && this.currentUser.role === 'admin';
  },

  isTeacher: function() {
    return this.currentUser && this.currentUser.role === 'teacher';
  },

  sidebarNavTemplate: null,

  renderSidebarNav: function() {
    var navContainer = document.querySelector('.sidebar-nav');
    if (!navContainer) return;

    if (!this.sidebarNavTemplate) {
      this.sidebarNavTemplate = navContainer.innerHTML;
    }

    var parser = new DOMParser();
    var doc = parser.parseFromString('<nav class="sidebar-nav">' + this.sidebarNavTemplate + '</nav>', 'text/html');
    var navItems = doc.querySelectorAll('.nav-item');

    var self = this;
    navItems.forEach(function(item) {
      var page = item.getAttribute('data-page');
      var shouldRemove = false;

      if (self.isTeacher()) {
        if (page === 'fees' || page === 'admin' || page === 'teachers' || page === 'documents' || page === 'accounts') {
          shouldRemove = true;
        }
      }
      if (page === 'accounts' && (!self.isAdmin() || !self.checkFeatureAccess('accounts'))) {
        shouldRemove = true;
      }
      if (page === 'homework' && (!self.isHomeworkEnabled || !self.isHomeworkEnabled())) {
        shouldRemove = true;
      }

      if (shouldRemove) {
        item.remove();
      } else if (page === 'accounts' || page === 'homework') {
        item.style.display = '';
        item.classList.remove('hidden');
      }
    });

    navContainer.innerHTML = doc.querySelector('.sidebar-nav').innerHTML;

    // Re-attach click event listeners to the new nav items
    document.querySelectorAll('.nav-item').forEach(function(item) {
      item.addEventListener('click', function(e) {
        var page = this.getAttribute('data-page');
        if (page && !self.checkFeatureAccess(page)) {
          e.preventDefault();
          e.stopPropagation();
          self.showUpsellModal(page);
          return;
        }
        e.preventDefault();
        if (page) {
          self.navigate(page);
        }
      });
    });

    this.updateSidebarLockBadges();
  },

  // ---------- Navigation ----------
  navigate: function(pageName, fromHistory) {
    var self = this;
    if (this.adminIsDirty && pageName !== this.currentPage) {
      this.pendingNavigation = { page: pageName, fromHistory: fromHistory };
      this.confirmUnsavedChanges(function() {
        self.navigate(pageName, fromHistory);
      });
      return;
    }

    // Graceful redirection of old support route to unified help route
    if (pageName === 'support') {
      pageName = 'help';
    }

    // Strict role check — only run if auth has resolved (currentUser is set)
    // During page load before login, currentUser is null and navigate() may be
    // called by hash routing — we must not show "Access Denied" before auth.
    var adminOnlyPages = ['admin', 'fees', 'documents', 'accounts'];
    if (this.currentUser && this.isTeacher() && pageName === 'teachers') {
      this.showToast('Access Denied: You do not have permission to view this page.', 'error');
      this.navigate('dashboard');
      return;
    }
    if (this.currentUser && adminOnlyPages.indexOf(pageName) !== -1 && !this.isAdmin()) {
      this.showToast('Access Denied: You do not have permission to view this page.', 'error');
      this.navigate('dashboard');
      return;
    }

    // Strict paywall logic
    if (pageName === 'homework' && (!this.isHomeworkEnabled || !this.isHomeworkEnabled())) {
      this.showToast('Homework module is not enabled for this school.', 'warning');
      if (this.currentPage && this.currentPage !== 'homework') return;
      pageName = 'dashboard';
    }
    if (pageName && !this.checkFeatureAccess(pageName)) {
      this.showUpsellModal(pageName);
      return;
    }

    // Call cleanup of current module before navigating away
    var oldPage = this.currentPage;
    if (oldPage && this.modules[oldPage] && typeof this.modules[oldPage].cleanup === 'function') {
      try {
        console.log("Cleaning up module: " + oldPage);
        this.modules[oldPage].cleanup();
      } catch (e) {
        console.error("Error during module cleanup:", e);
      }
    }

    // Manage HTML5 History API
    if (this.currentUser && window.history) {
      if (!fromHistory) {
        if (pageName === 'dashboard') {
          window.history.replaceState({page: 'dashboard'}, '', '#dashboard');
        } else {
          var tab = undefined;
          if (pageName === 'admin') {
            var adminModule = this.modules['admin'];
            if (adminModule && typeof adminModule.getActiveTab === 'function') {
              tab = adminModule.getActiveTab() || 'settings';
            }
          }
          var hash = (pageName === 'admin' && tab && tab !== 'settings') ? '#admin-' + tab : '#' + pageName;
          if (oldPage && oldPage !== 'dashboard' && oldPage !== 'login') {
            window.history.replaceState({page: pageName, tab: tab}, '', hash);
          } else {
            window.history.pushState({page: pageName, tab: tab}, '', hash);
          }
        }
      }
    }

    this.currentPage = pageName;


    // Hide all pages
    var pages = document.querySelectorAll('.page');
    pages.forEach(function(p) { p.classList.remove('active'); });

    // Show target page
    var target = document.getElementById('page-' + pageName);
    if (target) target.classList.add('active');

    // Update sidebar
    var navItems = document.querySelectorAll('.nav-item');
    navItems.forEach(function(item) {
      item.classList.toggle('active', item.getAttribute('data-page') === pageName);
    });

    // Update header
    var titles = {
      dashboard: 'Dashboard',
      students: 'Students',
      teachers: 'Teachers',
      attendance: 'Attendance',
      fees: 'Fee Management',
      accounts: 'Accounts & Expenses',
      timetable: 'Timetable Management',
      exams: 'Exams',
      homework: 'Homework',
      documents: 'Document & ID Generator',
      admin: 'Admin Panel',
      help: 'Help & Support',
      'teacher-attendance': 'Teacher Attendance'
    };
    var pageTitle = titles[pageName] || 'Dashboard';
    if (pageName === 'exams' && !this.isAdmin()) {
      pageTitle = 'Marks Entry';
    }
    this.updateHeader(pageTitle);
    this.updateBrandUI();

    // Toggle floating Contact Admin button visibility (only on unified help page)
    var contactBtn = document.getElementById('contact-admin-btn');
    if (contactBtn) {
      contactBtn.style.display = (pageName === 'help') ? 'flex' : 'none';
    }

    // Render module with transition loader
    var self = this;
    if (pageName === 'dashboard') {
      this.showLoader('Loading...');
      setTimeout(function() {
        self.renderDashboard();
        self.hideLoader();
      }, 200);
    } else if (this.modules[pageName] && this.modules[pageName].render) {
      this.showLoader('Loading...');
      setTimeout(function() {
        self.modules[pageName].render();
        self.hideLoader();
      }, 200);
    }

    // Close mobile sidebar
    document.getElementById('sidebar').classList.remove('mobile-open');
  },

  updateDirtyIndicator: function() {
    var existingDots = document.querySelectorAll('.dirty-dot');
    existingDots.forEach(function(dot) {
      dot.remove();
    });

    if (this.adminIsDirty) {
      var activeTabBtn = document.querySelector('.admin-sidebar .tab-btn.active');
      if (activeTabBtn) {
        var dot = document.createElement('span');
        dot.className = 'dirty-dot';
        dot.style.color = '#f97316';
        dot.style.marginLeft = '6px';
        dot.style.fontSize = '18px';
        dot.style.lineHeight = '1';
        dot.style.verticalAlign = 'middle';
        dot.innerHTML = '•';
        activeTabBtn.appendChild(dot);
      }
    }
  },

  markAdminDirty: function(e) {
    var target = e.target;
    if (!target) return;

    var excludedIds = [
      'admin-exams-term-select',
      'admin-exams-class-select',
      'promotion-source-class',
      'promotion-dest-class',
      'txn-search',
      'txn-start-date',
      'txn-end-date'
    ];
    if (excludedIds.indexOf(target.id) !== -1) {
      return;
    }

    if (target.classList.contains('promotion-student-cb') || target.id === 'promotion-toggle-all') {
      return;
    }

    this.adminIsDirty = true;
    this.updateDirtyIndicator();
  },

  triggerAdminSave: function() {
    var adminModule = this.modules['admin'];
    var activeTab = adminModule ? adminModule.getActiveTab() : 'settings';
    var saveBtn = null;
    
    if (activeTab === 'settings') {
      saveBtn = document.getElementById('save-settings-btn');
    } else if (activeTab === 'users') {
      saveBtn = document.getElementById('save-admin-creds');
    } else if (activeTab === 'fees') {
      saveBtn = document.getElementById('setup-save-fees-btn') || document.getElementById('setup-save-charges-btn');
    } else if (activeTab === 'notices') {
      saveBtn = document.getElementById('admin-notice-submit-btn');
    }

    if (saveBtn) {
      saveBtn.click();
    } else {
      // Fallback if no button found
      this.adminIsDirty = false;
      this.updateDirtyIndicator();
      if (this.onSaveSuccessNavigate) {
        var cb = this.onSaveSuccessNavigate;
        this.onSaveSuccessNavigate = null;
        cb();
      }
    }
  },

  confirmUnsavedChanges: function(onProceed) {
    var dialog = document.getElementById('unsaved-changes-dialog');
    if (!dialog) {
      this.adminIsDirty = false;
      if (onProceed) onProceed();
      return;
    }

    dialog.classList.add('active');

    var saveBtn = document.getElementById('unsaved-save-btn');
    var discardBtn = document.getElementById('unsaved-discard-btn');
    var stayBtn = document.getElementById('unsaved-stay-btn');
    var self = this;

    function cleanup() {
      dialog.classList.remove('active');
      var newSave = saveBtn.cloneNode(true);
      var newDiscard = discardBtn.cloneNode(true);
      var newStay = stayBtn.cloneNode(true);
      saveBtn.parentNode.replaceChild(newSave, saveBtn);
      discardBtn.parentNode.replaceChild(newDiscard, discardBtn);
      stayBtn.parentNode.replaceChild(newStay, stayBtn);
    }

    document.getElementById('unsaved-save-btn').addEventListener('click', function() {
      cleanup();
      self.onSaveSuccessNavigate = function() {
        if (onProceed) onProceed();
      };
      self.triggerAdminSave();
    }, { once: true });

    document.getElementById('unsaved-discard-btn').addEventListener('click', function() {
      cleanup();
      self.adminIsDirty = false;
      self.updateDirtyIndicator();
      if (onProceed) onProceed();
    }, { once: true });

    document.getElementById('unsaved-stay-btn').addEventListener('click', function() {
      cleanup();
      if (self.pendingNavigation && self.pendingNavigation.fromHistory) {
        var prevHash = (self.currentPage === 'admin' && self.lastCleanTab && self.lastCleanTab !== 'settings') ? '#admin-' + self.lastCleanTab : '#' + self.currentPage;
        window.history.pushState({page: self.currentPage, tab: self.lastCleanTab}, '', prevHash);
      }
      self.pendingNavigation = null;
    }, { once: true });
  },

  updateHeader: function(title) {
    var el = document.getElementById('header-title');
    if (el) el.textContent = title;
  },

  // ---------- UI Utilities ----------
  showToast: function(message, type, duration) {
    type = type || 'info';
    duration = duration || 4000;

    // Log system action to notifications store
    if (this.store) {
      if (!this.store.notifications) this.store.notifications = [];
      
      this.store.notifications.unshift({
        id: this.generateId(),
        message: message,
        type: type,
        timestamp: new Date().toISOString(),
        read: false
      });

      // Keep only last 50 logs
      if (this.store.notifications.length > 50) {
        this.store.notifications = this.store.notifications.slice(0, 50);
      }

      this.updateNotificationBadge();
      
      // If dropdown is open, re-render it in real time
      var dropdown = document.getElementById('notification-dropdown');
      if (dropdown && !dropdown.classList.contains('hidden')) {
        this.renderNotificationDropdown();
      }
    }

    var container = document.getElementById('toast-container');
    var icons = {
      success: 'check_circle',
      error: 'error',
      warning: 'warning',
      info: 'info'
    };

    var toast = document.createElement('div');
    toast.className = 'toast toast-' + type;
    // SECURITY: message set via textContent (not innerHTML) to prevent stored XSS.
    // icons[type] is safe — sourced from hardcoded local object, never user-derived input.
    toast.innerHTML =
      '<div class="toast-icon"><span class="material-icons-round">' + icons[type] + '</span></div>' +
      '<div class="toast-content"><div class="toast-message"></div></div>' +
      '<button class="toast-close" onclick="this.closest(\'.toast\').remove()"><span class="material-icons-round">close</span></button>' +
      '<div class="toast-progress" style="animation-duration: ' + duration + 'ms"></div>';
    toast.querySelector('.toast-message').textContent = message;

    container.appendChild(toast);

    setTimeout(function() {
      toast.classList.add('removing');
      setTimeout(function() { toast.remove(); }, 300);
    }, duration);
  },

  showModal: function(title, bodyHTML, footerHTML) {
    document.getElementById('modal-title').textContent = title;
    document.getElementById('modal-body').innerHTML = bodyHTML;
    document.getElementById('modal-footer').innerHTML = footerHTML || '';
    document.getElementById('modal-overlay').classList.add('active');
    document.body.style.overflow = 'hidden';
  },

  closeModal: function() {
    var overlay = document.getElementById('modal-overlay');
    if (overlay) {
      overlay.classList.remove('active');
      overlay.classList.remove('acc-modal-active');
    }
    document.body.style.overflow = '';
    var container = document.getElementById('modal-container');
    if (container) {
      container.style.maxWidth = '';
    }
  },

  showConfirm: function(message, onConfirm, title) {
    var dialog = document.getElementById('confirm-dialog');
    document.getElementById('confirm-message').textContent = message;
    if (title) document.getElementById('confirm-title').textContent = title;
    dialog.classList.add('active');

    var confirmBtn = document.getElementById('confirm-ok');
    var cancelBtn = document.getElementById('confirm-cancel');

    function cleanup() {
      dialog.classList.remove('active');
      confirmBtn.replaceWith(confirmBtn.cloneNode(true));
      cancelBtn.replaceWith(cancelBtn.cloneNode(true));
    }

    confirmBtn.addEventListener('click', function() {
      cleanup();
      if (onConfirm) onConfirm();
    }, { once: true });

    cancelBtn.addEventListener('click', function() {
      cleanup();
    }, { once: true });
  },

  isHomeworkEnabled: function() {
    var s = (this.store && this.store.settings) || {};
    return s.homeworkEnabled === true;
  },

  loadHomeworkCountForToday: async function(schoolId) {
    if (!schoolId || !this.isHomeworkEnabled()) return;
    if (this._homeworkLoadedForSchool === schoolId) return;
    this._homeworkLoadedForSchool = schoolId;
    try {
      if (window.HomeworkModule && typeof window.HomeworkModule.loadHomeworkList === 'function') {
        await window.HomeworkModule.loadHomeworkList(true);
        if (this.currentPage === 'dashboard' && !this._isLoggingOut && typeof this.renderDashboard === 'function') {
          this.renderDashboard();
        }
      }
    } catch (_) {}
  },

  checkFeatureAccess: function(page) {
    if (page === 'homework') {
      return this.isHomeworkEnabled();
    }
    if (page === 'accounts') {
      if (!this.isAdmin()) return false;
      var currentSchoolId = (this.store && this.store.currentSchoolId) || "";
      var school = (this.store && this.store.schools && this.store.schools.find(function(s) { return s.school_id === currentSchoolId; })) || this.matchedSchool;
      if (!school || !Array.isArray(school.allowed_features)) return false;
      return school.allowed_features.indexOf('accounts') !== -1;
    }

    // PAUSED (2026-09-12): Per-school Pro/locked-feature paywall is switched
    // off for now — every school gets every feature by default until this is
    // explicitly turned back on. The original allowed_features check is kept
    // below, unreachable, so re-enabling later is a one-line revert (delete
    // this early return) rather than rebuilding the gating logic from scratch.
    return true;

    if (page === 'admin') return true;
    if (page === 'teacher-attendance') {
      return true;
    }
    if (!this.store.schools) return true;
    var currentSchoolId = (this.store && this.store.currentSchoolId) || "";
    var school = this.store.schools.find(function(s) { return s.school_id === currentSchoolId; });
    if (!school) return true;
    if (school.allowed_features && school.allowed_features.indexOf(page) === -1) {
      return false;
    }
    return true;
  },

  updateSidebarLockBadges: function() {
    var self = this;
    var currentSchoolId = (this.store && this.store.currentSchoolId) || "";
    var isSVM = currentSchoolId === "svm_bokaro_001";

    document.querySelectorAll('.nav-item').forEach(function(item) {
      var page = item.getAttribute('data-page');
      
      // Remove any existing badges
      var existingLockBadge = item.querySelector('.sidebar-lock-badge');
      if (existingLockBadge) existingLockBadge.remove();
      var existingProBadge = item.querySelector('.pro-badge');
      if (existingProBadge) existingProBadge.remove();
      
      // SVM must show zero badges
      if (isSVM) {
        return;
      }
      
      if (page && !self.checkFeatureAccess(page)) {
        var badge = document.createElement('span');
        badge.className = 'badge badge-warning sidebar-lock-badge pro-badge';
        badge.style.cssText = 'margin-left: auto; font-size: 10px; padding: 2px 6px; background-color: var(--warning) !important; color: #000; border-radius: 4px; font-weight: bold; display: inline-block;';
        badge.innerHTML = '🔒 Pro';
        item.appendChild(badge);
      }
    });
  },

  showUpsellModal: function(page) {
    var titles = {
      students: 'Advanced Student Admissions & Roster',
      teachers: 'Teacher Grid & Qualification Matrix',
      attendance: 'GPS Geofenced Attendance Tracker',
      fees: 'Multi-Tenant Fee Setup & Ledgers',
      timetable: '1-Click Automated AI Timetable Scheduler',
      exams: 'Official Marksheets & Printable Report Cards'
    };
    var featureName = titles[page] || page;
    
    var modal = document.getElementById('upsell-modal');
    if (!modal) return;
    
    var element = document.getElementById('upsell-feature-name');
    if (element) element.innerText = featureName;
    
    modal.classList.add('active');
  },

  _getTeacherNotifKey: function(type) {
    var schoolId = (this.store && this.store.currentSchoolId) || localStorage.getItem('impersonate_school_id') || 'default';
    var userId = (this.currentUser && (this.currentUser.id || this.currentUser.username)) || 'teacher';
    return 'teacher_notifs_' + type + '_' + schoolId + '_' + userId;
  },

  _getTeacherReadNotifIds: function() {
    try {
      var raw = localStorage.getItem(this._getTeacherNotifKey('read'));
      return raw ? JSON.parse(raw) : [];
    } catch (e) {
      return [];
    }
  },

  _getTeacherClearedTimestamp: function() {
    try {
      return localStorage.getItem(this._getTeacherNotifKey('cleared_at')) || '';
    } catch (e) {
      return '';
    }
  },

  toggleNotificationDropdown: function() {
    var dropdown = document.getElementById('notification-dropdown');
    if (!dropdown) return;
    
    var isHidden = dropdown.classList.contains('hidden');
    
    if (isHidden) {
      if (this.isTeacher()) {
        // Teacher: Mark all logs as read in localStorage only (NO Firestore root doc write)
        if (this.store && this.store.notifications) {
          try {
            var readIds = this._getTeacherReadNotifIds();
            var readSet = new Set(readIds);
            var clearedAt = this._getTeacherClearedTimestamp();
            this.store.notifications.forEach(function(n) {
              if (!clearedAt || !n.timestamp || n.timestamp > clearedAt) {
                var nid = n.id || (n.timestamp + '_' + (n.message || ''));
                readSet.add(nid);
              }
            });
            localStorage.setItem(this._getTeacherNotifKey('read'), JSON.stringify(Array.from(readSet)));
          } catch (e) {
            console.warn('[Notifications] Error persisting teacher read status to localStorage:', e);
          }
          this.updateNotificationBadge();
        }
      } else {
        // Admin: Mark all logs as read and persist to Firestore (byte-for-byte unchanged)
        if (this.store && this.store.notifications) {
          this.store.notifications.forEach(function(n) { n.read = true; });
          this.save(true);
          this.updateNotificationBadge();
        }
      }
      
      this.renderNotificationDropdown();
      dropdown.classList.remove('hidden');
    } else {
      dropdown.classList.add('hidden');
    }
  },
  
  isNoticeVisibleForUser: function(notice) {
    if (!notice || notice.status !== 'published') return false;
    if (this.isAdmin()) return true;

    var aud = notice.audience || ['everyone'];
    if (!Array.isArray(aud)) aud = [aud];

    if (this.isTeacher()) {
      return aud.indexOf('everyone') !== -1 || aud.indexOf('teachers') !== -1;
    }

    return aud.indexOf('everyone') !== -1 || aud.indexOf('students') !== -1;
  },

  renderNotificationDropdown: function() {
    if (!this.assertSchoolIsolation(this.store.notifications, this.currentSchoolId)) {
      console.error("[SECURITY] Data isolation breach detected!");
      this.showToast("Security error. Please logout and login again.", "error");
      this.logout();
      return;
    }
    var dropdown = document.getElementById('notification-dropdown');
    if (!dropdown) return;
    
    var html = '';
    
    // Header
    html += '<div style="padding: 12px 16px; border-bottom: 1px solid rgba(255,255,255,0.08); display: flex; justify-content: space-between; align-items: center; background: rgba(18, 18, 28, 0.4);">';
    html += '<span style="font-weight: 700; font-size: 13px; color: var(--text-primary);">Action Center</span>';
    html += '<span style="font-size: 11px; color: var(--accent-secondary); cursor: pointer;" onclick="SchoolApp.clearNotifications()">Clear All</span>';
    html += '</div>';
    
    html += '<div style="max-height: 380px; overflow-y: auto;">';
    
    // Section A: Recent Notices (3 most recently published)
    html += '<div style="padding: 10px 16px 4px 16px; font-size: 10px; text-transform: uppercase; letter-spacing: 0.8px; color: var(--text-muted); font-weight: 700; border-bottom: 1px solid rgba(255,255,255,0.03);">Recent Notices</div>';
    
    var self = this;
    var noticesList = (this.store.notices || []).filter(function(n) {
      return self.isNoticeVisibleForUser(n);
    });
    noticesList = noticesList.slice().sort(function(a, b) {
      var da = (a && (a.date || a.timestamp)) || '';
      var dbVal = (b && (b.date || b.timestamp)) || '';
      if (da < dbVal) return 1;
      if (da > dbVal) return -1;
      return 0;
    }).slice(0, 3);
    
    if (noticesList.length > 0) {
      noticesList.forEach(function(n) {
        var priorityBg = n.priority === 'Urgent' ? 'rgba(239, 83, 80, 0.15)' : 'rgba(108, 92, 231, 0.15)';
        var priorityText = n.priority === 'Urgent' ? '#ef5350' : '#6c5ce7';
        html += '<div style="padding: 12px 16px; border-bottom: 1px solid rgba(255,255,255,0.04); display: flex; flex-direction: column; gap: 4px;">';
        html += '<div style="display: flex; justify-content: space-between; align-items: center; gap: 8px;">';
        html += '<span style="font-weight: 600; font-size: 12px; color: var(--text-primary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 170px;">' + SchoolApp.escapeHTML(n.title) + '</span>';
        html += '<span style="font-size: 9px; padding: 2px 6px; border-radius: 4px; background: ' + priorityBg + '; color: ' + priorityText + '; font-weight: 700;">' + SchoolApp.escapeHTML(n.priority) + '</span>';
        html += '</div>';
        html += '<p style="margin: 0; font-size: 11px; color: var(--text-secondary); line-height: 1.45; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;">' + SchoolApp.escapeHTML(n.message) + '</p>';
        html += '<span style="font-size: 9px; color: var(--text-muted);">' + (n.date ? SchoolApp.formatDate(n.date) : (n.timestamp ? SchoolApp.formatDate(n.timestamp) : '—')) + '</span>';
        html += '</div>';
      });
    } else {
      html += '<div style="padding: 16px; text-align: center; font-size: 11px; color: var(--text-muted);">No active notices.</div>';
    }
    
    // Section B: Recent System Action Logs (5 most recent)
    html += '<div style="padding: 12px 16px 4px 16px; font-size: 10px; text-transform: uppercase; letter-spacing: 0.8px; color: var(--text-muted); font-weight: 700; border-bottom: 1px solid rgba(255,255,255,0.03); margin-top: 4px;">System Action Logs</div>';
    
    var rawLogs = (this.store.notifications || []);
    var logs = [];
    if (this.isTeacher()) {
      var clearedAt = this._getTeacherClearedTimestamp();
      logs = rawLogs.filter(function(l) {
        return !clearedAt || !l.timestamp || l.timestamp > clearedAt;
      }).slice(0, 5);
    } else {
      logs = rawLogs.slice(0, 5);
    }
    if (logs.length > 0) {
      logs.forEach(function(l) {
        var timeAgo = SchoolApp.formatTimeAgo(l.timestamp);
        var icon = 'info';
        var iconColor = 'var(--accent-secondary)';
        if (l.type === 'success') {
          icon = 'check_circle';
          iconColor = 'var(--success)';
        } else if (l.type === 'error') {
          icon = 'error';
          iconColor = 'var(--danger)';
        } else if (l.type === 'warning') {
          icon = 'warning';
          iconColor = 'var(--warning)';
        }
        
        html += '<div style="padding: 12px 16px; border-bottom: 1px solid rgba(255,255,255,0.04); display: flex; gap: 10px; align-items: flex-start;">';
        html += '<span class="material-icons-round" style="font-size: 15px; color: ' + iconColor + '; margin-top: 1px;">' + icon + '</span>';
        html += '<div style="display: flex; flex-direction: column; gap: 2px; flex: 1;">';
        html += '<span style="font-size: 11px; color: var(--text-secondary); line-height: 1.4;">' + l.message + '</span>';
        html += '<span style="font-size: 9px; color: var(--text-muted);">' + timeAgo + '</span>';
        html += '</div>';
        html += '</div>';
      });
    } else {
      html += '<div style="padding: 16px; text-align: center; font-size: 11px; color: var(--text-muted);">No system actions recorded.</div>';
    }

    if (this._hasMoreNotifications) {
      html += '<div style="padding: 8px 16px; text-align: center; border-top: 1px solid rgba(255,255,255,0.06); background: rgba(0,0,0,0.1);"><button type="button" class="btn btn-secondary btn-xs" id="btn-load-older-notifs" style="font-size:11px; padding: 3px 8px;"><span class="material-icons-round" style="font-size:13px; vertical-align:middle;">history</span> Load older notifications</button></div>';
    }
    
    html += '</div>';
    
    dropdown.innerHTML = html;

    var loadMoreNotifsBtn = document.getElementById('btn-load-older-notifs');
    if (loadMoreNotifsBtn) {
      loadMoreNotifsBtn.addEventListener('click', async function(e) {
        e.stopPropagation();
        this.disabled = true;
        this.textContent = 'Loading...';
        await self.loadOlderNotifications();
        self.renderNotificationDropdown();
      });
    }
  },
  
  clearNotifications: function() {
    if (this.isTeacher()) {
      // Teacher: Record clear cutoff timestamp in localStorage (NO Firestore root doc write)
      try {
        localStorage.setItem(this._getTeacherNotifKey('cleared_at'), new Date().toISOString());
      } catch (e) {
        console.warn('[Notifications] Error clearing teacher notifications in localStorage:', e);
      }
      this.updateNotificationBadge();
      this.renderNotificationDropdown();
      return;
    }
    // Admin: Clear shared store and persist to Firestore (byte-for-byte unchanged)
    if (this.store) {
      this.store.notifications = [];
      this.save(true);
      this.updateNotificationBadge();
      this.renderNotificationDropdown();
    }
  },
  
  updateNotificationBadge: function() {
    var badge = document.getElementById('notification-badge');
    if (!badge) return;
    
    var unreadCount = 0;
    if (this.store && this.store.notifications) {
      if (this.isTeacher()) {
        var clearedAt = this._getTeacherClearedTimestamp();
        var readIds = new Set(this._getTeacherReadNotifIds());
        unreadCount = this.store.notifications.filter(function(n) {
          if (clearedAt && n.timestamp && n.timestamp <= clearedAt) return false;
          var nid = n.id || (n.timestamp + '_' + (n.message || ''));
          return !readIds.has(nid);
        }).length;
      } else {
        unreadCount = this.store.notifications.filter(function(n) { return !n.read; }).length;
      }
    }
    
    badge.textContent = unreadCount;
    badge.style.display = unreadCount === 0 ? 'none' : 'flex';
  },
  
  formatTimeAgo: function(isoString) {
    if (!isoString) return '';
    var date = new Date(isoString);
    var seconds = Math.floor((new Date() - date) / 1000);
    if (seconds < 5) return 'Just now';
    var interval = Math.floor(seconds / 31536000);
    if (interval >= 1) return interval + ' yr ago';
    interval = Math.floor(seconds / 2592000);
    if (interval >= 1) return interval + ' mo ago';
    interval = Math.floor(seconds / 86400);
    if (interval >= 1) return interval + ' d ago';
    interval = Math.floor(seconds / 3600);
    if (interval >= 1) return interval + ' hr ago';
    interval = Math.floor(seconds / 60);
    if (interval >= 1) return interval + ' min ago';
    return seconds + ' sec ago';
  },

  normalizeAttendanceRecords: function(records) {
    if (Array.isArray(records)) return records;
    if (records && typeof records === 'object') {
      return Object.keys(records).map(function(k) {
        var val = records[k];
        var status = 'absent';
        if (typeof val === 'string') {
          var vLower = val.toLowerCase().trim();
          if (vLower === 'p' || vLower === 'present') status = 'present';
          else if (vLower === 'l' || vLower === 'late') status = 'late';
          else if (vLower === 'a' || vLower === 'absent') status = 'absent';
          else status = val;
        } else if (val && typeof val === 'object' && val.status) {
          status = val.status;
        }
        return { studentId: k, status: status };
      });
    }
    return [];
  },

  formatDate: function(dateStr) {
    if (!dateStr) return '—';
    var months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    var d = new Date(dateStr);
    if (isNaN(d.getTime())) return dateStr;
    return d.getDate() + ' ' + months[d.getMonth()] + ' ' + d.getFullYear();
  },

  getPeriodTimeStr: function(p, day, customSettings) {
    var settings = customSettings || (this.store && this.store.timetable && this.store.timetable.settings) || {
      startTime: "08:00",
      endTime: "14:00",
      totalPeriods: 8,
      lunchAfterPeriod: 4,
      lunchDuration: 30,
      satStartTime: "08:00",
      satEndTime: "12:30",
      satTotalPeriods: 6,
      satLunchAfterPeriod: 0
    };

    if (settings.periodTimes && (settings.periodTimes[p] || settings.periodTimes[String(p)])) {
      var pt = settings.periodTimes[p] || settings.periodTimes[String(p)];
      if (typeof pt === 'string') return pt;
      if (pt && pt.start && pt.end) return pt.start + ' - ' + pt.end;
    }

    var isSaturday = false;
    if (day) {
      var dStr = String(day).toLowerCase().trim();
      if (dStr === 'saturday' || dStr === 'sat' || dStr === '6') {
        isSaturday = true;
      }
    }

    var startTime = isSaturday ? (settings.satStartTime || "08:00") : (settings.startTime || (settings.startHour ? (String(settings.startHour).padStart(2, '0') + ':00') : "08:00"));
    var endTime = isSaturday ? (settings.satEndTime || "12:30") : (settings.endTime || "14:00");
    var totalPeriods = parseInt(isSaturday ? (settings.satTotalPeriods || 6) : (settings.totalPeriods || 8), 10) || 8;
    var lunchAfter = parseInt(isSaturday ? (settings.satLunchAfterPeriod || 0) : (settings.lunchAfterPeriod !== undefined ? settings.lunchAfterPeriod : 4), 10);
    if (isNaN(lunchAfter)) lunchAfter = 0;
    var lunchDur = parseInt(isSaturday ? (settings.satLunchDuration !== undefined ? settings.satLunchDuration : (settings.lunchDuration || 0)) : (settings.lunchDuration !== undefined ? settings.lunchDuration : 30), 10);
    if (isNaN(lunchDur)) lunchDur = 0;

    function timeToMin(timeStr) {
      var parts = String(timeStr || "08:00").split(':');
      var hours = parseInt(parts[0]) || 0;
      var minutes = parseInt(parts[1]) || 0;
      return hours * 60 + minutes;
    }

    var startMin = timeToMin(startTime);
    var endMin = timeToMin(endTime);
    var effectiveLunchDur = (lunchAfter > 0 && lunchAfter < totalPeriods) ? lunchDur : 0;
    
    var totalAvailMin = endMin - startMin;
    var totalTeachingMin = totalAvailMin - effectiveLunchDur;
    var periodDur = Math.floor(totalTeachingMin / totalPeriods);
    var remainder = totalTeachingMin % totalPeriods;

    var currentMin = startMin;
    var pStart = startMin;
    var pEnd = startMin;

    for (var i = 1; i <= totalPeriods; i++) {
      var currentPeriodDur = periodDur;
      if (i === totalPeriods) {
        currentPeriodDur += remainder;
      }
      
      var startOfPeriod = currentMin;
      var endOfPeriod = currentMin + currentPeriodDur;
      
      if (i === p) {
        pStart = startOfPeriod;
        pEnd = endOfPeriod;
        break;
      }
      
      currentMin = endOfPeriod;
      if (lunchAfter > 0 && i === lunchAfter) {
        currentMin += lunchDur;
      }
    }

    function formatTime(totalMinutes) {
      var hours = Math.floor(totalMinutes / 60) % 24;
      var minutes = totalMinutes % 60;
      var ampm = hours >= 12 ? 'PM' : 'AM';
      var dispHours = hours % 12;
      if (dispHours === 0) dispHours = 12;
      var dispMinStr = minutes < 10 ? '0' + minutes : minutes;
      var dispHourStr = dispHours < 10 ? '0' + dispHours : dispHours;
      return dispHourStr + ':' + dispMinStr + ' ' + ampm;
    }

    return formatTime(pStart) + ' - ' + formatTime(pEnd);
  },

  formatClassLabel: function(cls) {
    if (!cls) return '';
    var str = String(cls).trim();
    str = str.replace(/^(class\s+)+/i, '').trim();
    var upper = str.toUpperCase();
    if (upper === 'NURSERY') return 'Nursery';
    if (upper === 'LKG') return 'LKG';
    if (upper === 'UKG') return 'UKG';
    if (upper === 'PRE-NURSERY') return 'Pre-Nursery';
    if (upper === 'PLAYGROUP' || upper === 'PLAY GROUP') return 'Playgroup';
    if (upper === 'KG' || upper === 'K.G.') return 'KG';
    return 'Class ' + str;
  },

  normalizeClassIdentifier: function(cls) {
    if (!cls) return '';
    var str = String(cls).trim().toLowerCase();
    // Strip prefixes: class, grade, std, standard
    str = str.replace(/^(class|grade|std|standard)\s+/i, '').trim();
    // Common pre-primary aliases
    if (str === 'nur' || str === 'nursery') return 'nursery';
    if (str === 'lkg' || str === 'l.k.g.' || str === 'lower kg') return 'lkg';
    if (str === 'ukg' || str === 'u.k.g.' || str === 'upper kg') return 'ukg';
    if (str === 'kg' || str === 'k.g.' || str === 'kindergarten') return 'kg';
    if (str === 'playgroup' || str === 'play group' || str === 'pg') return 'playgroup';
    // Ordinal numbers (1st -> 1, 2nd -> 2, 3rd -> 3, 4th -> 4, etc.)
    str = str.replace(/^(\d+)(st|nd|rd|th)$/i, '$1');
    // Roman numerals (I through XII)
    var romanMap = {
      'i': '1', 'ii': '2', 'iii': '3', 'iv': '4', 'v': '5',
      'vi': '6', 'vii': '7', 'viii': '8', 'ix': '9', 'x': '10',
      'xi': '11', 'xii': '12'
    };
    if (romanMap[str]) {
      return romanMap[str];
    }
    return str;
  },

  classesMatch: function(clsA, clsB, secA, secB) {
    if (!clsA || !clsB) return false;
    var rawA = String(clsA).trim().toLowerCase();
    var rawB = String(clsB).trim().toLowerCase();
    if (rawA === rawB) return true;

    // Check alias map from settings if available
    var settings = (this.store && this.store.settings) || {};
    var aliases = settings.classAliases || settings.renamedClasses || {};
    if (aliases[clsA] && String(aliases[clsA]).trim().toLowerCase() === rawB) return true;
    if (aliases[clsB] && String(aliases[clsB]).trim().toLowerCase() === rawA) return true;

    var normA = this.normalizeClassIdentifier(clsA);
    var normB = this.normalizeClassIdentifier(clsB);
    if (normA && normA === normB) return true;

    // If alias matches on normalized values
    for (var k in aliases) {
      if (Object.prototype.hasOwnProperty.call(aliases, k)) {
        var v = aliases[k];
        if ((this.normalizeClassIdentifier(k) === normA && this.normalizeClassIdentifier(v) === normB) ||
            (this.normalizeClassIdentifier(k) === normB && this.normalizeClassIdentifier(v) === normA)) {
          return true;
        }
      }
    }

    // Check composite class-section: e.g. "6-A" vs "6" + "A"
    if (secA || secB) {
      var sA = secA ? String(secA).trim().toLowerCase() : '';
      var sB = secB ? String(secB).trim().toLowerCase() : '';
      if (rawA === (normB + '-' + sB) || rawA === (normB + ' ' + sB)) return true;
      if (rawB === (normA + '-' + sA) || rawB === (normA + ' ' + sA)) return true;
    }

    return false;
  },

  getUserFullName: function(user) {
    if (!user) return 'Administrator';
    if (user.name && String(user.name).trim() && user.name.trim() !== 'undefined undefined') {
      return String(user.name).trim();
    }
    var parts = [user.firstName, user.lastName].filter(Boolean);
    if (parts.length > 0) {
      var full = parts.join(' ').trim();
      if (full && full !== 'undefined undefined') return full;
    }
    if (user.username && String(user.username).trim()) return String(user.username).trim();
    return user.role === 'teacher' ? 'Teacher' : 'Administrator';
  },

  getStudentFullName: function(student) {
    if (!student) return 'Unknown';
    if (student.name && String(student.name).trim()) return String(student.name).trim();
    if (student.firstName || student.lastName) {
      return ((student.firstName || '') + ' ' + (student.lastName || '')).trim();
    }
    return 'Unknown';
  },

  getInitials: function(firstName, lastName) {
    var raw = '';
    if (firstName && lastName) {
      raw = (firstName + ' ' + lastName).trim();
    } else {
      raw = (firstName || lastName || '').trim();
    }
    if (!raw) return '';

    var cleaned = raw.replace(/^(mr|mrs|ms|dr|shri|smt)\.?\s+/i, '').trim();
    var parts = cleaned.split(/\s+/).filter(Boolean);
    if (parts.length === 0) return '';
    if (parts.length === 1) {
      return (parts[0][0] || '').toUpperCase();
    }
    return ((parts[0][0] || '') + (parts[parts.length - 1][0] || '')).toUpperCase();
  },

  getAvatarColor: function(name) {
    if (!name) return '1';
    var hash = 0;
    for (var i = 0; i < name.length; i++) {
      hash = name.charCodeAt(i) + ((hash << 5) - hash);
    }
    return (Math.abs(hash) % 8 + 1).toString();
  },

  // ---------- Module System ----------
  registerModule: function(name, module) {
    this.modules[name] = module;
  },

  openStudentProfile: function(studentId) {
    if (typeof this.openStudentFinancialProfile === 'function') {
      return this.openStudentFinancialProfile(studentId);
    }
    if (typeof window.openStudentFinancialProfile === 'function') {
      return window.openStudentFinancialProfile(studentId);
    }
    var student = (window.SchoolApp.store.students || []).find(function(s) {
      return s.id === studentId;
    });
    if (!student) {
      window.SchoolApp.showToast('Student not found.', 'error');
      return;
    }

    var escapeHTML = function(str) {
      if (!str) return '';
      return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
    };

    var sFullName = this.getStudentFullName(student);
    var displayClass = ['Nursery','LKG','UKG'].indexOf(student.class) !== -1 ? student.class : 'Class ' + student.class;
    var initials = this.getInitials(sFullName);
    
    var avatarHTML = '';
    if (student.photoUrl) {
      avatarHTML = '<img src="' + student.photoUrl + '" style="width:80px; height:80px; border-radius:50%; object-fit:cover; border:3px solid var(--accent-primary);">';
    } else {
      var colors = ["#e74c3c","#3498db","#2ecc71","#9b59b6","#f39c12","#1abc9c"];
      var color = colors[escapeHTML(sFullName).charCodeAt(0) % colors.length] || 'var(--accent-primary)';
      avatarHTML = '<div style="width:80px; height:80px; border-radius:50%; background:' + color + '; color:#fff; display:flex; align-items:center; justify-content:center; font-size:26px; font-weight:700; border:2px solid var(--border-color);">' + escapeHTML(initials.toUpperCase()) + '</div>';
    }

    var bodyHTML = '<div style="display:flex; flex-direction:column; gap:20px; color:var(--text-primary); font-size:13px; max-height:450px; overflow-y:auto; padding:5px;">';
    
    // Header section
    bodyHTML += '  <div style="display:flex; align-items:center; gap:20px; border-bottom:1px solid var(--border-color); padding-bottom:16px;">';
    bodyHTML += '    ' + avatarHTML;
    bodyHTML += '    <div>';
    bodyHTML += '      <h3 style="margin:0 0 4px 0; font-size:18px; color:var(--accent-primary); font-weight:700;">' + escapeHTML(sFullName) + '</h3>';
    bodyHTML += '      <div style="display:flex; gap:8px; align-items:center; margin:6px 0;">';
    bodyHTML += '        <span class="badge ' + (student.status === 'Active' ? 'badge-success' : 'badge-danger') + '" style="font-size:10px; padding:3px 8px;">' + student.status + '</span>';
    bodyHTML += '        <span style="color:var(--text-secondary); font-size:11px;">Roll No: ' + escapeHTML(student.rollNumber || '—') + '</span>';
    bodyHTML += '      </div>';
    bodyHTML += '      <div style="font-size:12px; color:var(--text-secondary);">' + displayClass + ' • Section ' + escapeHTML(student.section || '—') + '</div>';
    bodyHTML += '    </div>';
    bodyHTML += '  </div>';

    // Details Grid
    bodyHTML += '  <div class="form-grid" style="grid-template-columns:1fr 1fr; gap:16px; display:grid;">';
    bodyHTML += '    <div><label style="font-weight:700; color:var(--text-secondary); display:block; margin-bottom:4px; font-size:11px; text-transform:uppercase; letter-spacing:0.3px;">Date of Birth</label><div style="font-size:13px; font-weight:500;">' + escapeHTML(student.dateOfBirth || student.dob || '—') + '</div></div>';
    bodyHTML += '    <div><label style="font-weight:700; color:var(--text-secondary); display:block; margin-bottom:4px; font-size:11px; text-transform:uppercase; letter-spacing:0.3px;">Admission Date</label><div style="font-size:13px; font-weight:500;">' + escapeHTML(student.admissionDate || '—') + '</div></div>';
    bodyHTML += '    <div><label style="font-weight:700; color:var(--text-secondary); display:block; margin-bottom:4px; font-size:11px; text-transform:uppercase; letter-spacing:0.3px;">Parent/Guardian Name</label><div style="font-size:13px; font-weight:500;">' + escapeHTML(student.parentName || '—') + '</div></div>';
    bodyHTML += '    <div><label style="font-weight:700; color:var(--text-secondary); display:block; margin-bottom:4px; font-size:11px; text-transform:uppercase; letter-spacing:0.3px;">Parent Phone / WhatsApp</label><div style="font-size:13px; font-weight:500;">' + escapeHTML(student.parentPhone || '—') + '</div></div>';
    bodyHTML += '    <div style="grid-column:span 2;"><label style="font-weight:700; color:var(--text-secondary); display:block; margin-bottom:4px; font-size:11px; text-transform:uppercase; letter-spacing:0.3px;">Parent Email</label><div style="font-size:13px; font-weight:500;">' + escapeHTML(student.parentEmail || '—') + '</div></div>';
    bodyHTML += '    <div style="grid-column:span 2;"><label style="font-weight:700; color:var(--text-secondary); display:block; margin-bottom:4px; font-size:11px; text-transform:uppercase; letter-spacing:0.3px;">Address</label><div style="font-size:13px; font-weight:500; line-height:1.4;">' + escapeHTML(student.address || '—') + '</div></div>';
    bodyHTML += '  </div>';
    bodyHTML += '</div>';

    var footerHTML = '<button class="btn btn-secondary" onclick="window.SchoolApp.closeModal()">Close</button>';
    footerHTML += '<button class="btn btn-primary" id="quick-view-full-profile-btn" style="display:flex; align-items:center; gap:6px;"><span class="material-icons-round" style="font-size:16px;">visibility</span> View Full Profile</button>';

    window.SchoolApp.showModal('Student Quick Profile', bodyHTML, footerHTML);

    var viewFullBtn = document.getElementById('quick-view-full-profile-btn');
    if (viewFullBtn) {
      viewFullBtn.addEventListener('click', function() {
        window.SchoolApp.closeModal();
        window.SchoolApp.preselectedStudent = student;
        window.SchoolApp.navigate('students');
      });
    }
  },

  // ---------- Demo Data Generation ---------
  generateDemoData: function() {
    var self = this;
    if (self.currentSchoolId !== 'svm_bokaro_001') {
      return; // Never seed demo data for other schools
    }

    var firstNamesBoys = ['Aarav', 'Rahul', 'Vikram', 'Arjun', 'Karan', 'Aditya', 'Rohan', 'Ishan', 'Dev', 'Amit', 'Kabir', 'Vihaan', 'Krishna', 'Yash', 'Kunal', 'Pranav', 'Samar', 'Dhruv', 'Aaryan', 'Rudra'];
    var firstNamesGirls = ['Priya', 'Ananya', 'Sneha', 'Meera', 'Divya', 'Riya', 'Kavya', 'Diya', 'Ishita', 'Tanvi', 'Shreya', 'Neha', 'Aisha', 'Pooja', 'Simran', 'Myra', 'Zara', 'Kiara', 'Anika', 'Aanya'];
    var lastNames = ['Sharma', 'Patel', 'Kumar', 'Singh', 'Reddy', 'Gupta', 'Nair', 'Iyer', 'Verma', 'Joshi', 'Mehta', 'Rao', 'Bhat', 'Das', 'Roy', 'Sen', 'Trivedi', 'Saxena', 'Choudhury', 'Pillai'];

    var studentsList = [];
    var baseYear = 2026;

    var allClasses = ['Nursery', 'LKG', 'UKG', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12'];
    var classCodes = {
      'Nursery': '01', 'LKG': '02', 'UKG': '03', '1': '04', '2': '05', '3': '06', '4': '07', '5': '08', '6': '09', '7': '10', '8': '11', '9': '12', '10': '13', '11': '14', '12': '15'
    };
    var ageMap = {
      'Nursery': 3, 'LKG': 4, 'UKG': 5, '1': 6, '2': 7, '3': 8, '4': 9, '5': 10, '6': 11, '7': 12, '8': 13, '9': 14, '10': 15, '11': 16, '12': 17
    };

    allClasses.forEach(function(className) {
      // Generate randomized number of students between 12 and 25
      var studentCount = Math.floor(Math.random() * (25 - 12 + 1)) + 12;
      var classCode = classCodes[className] || '99';
      var age = ageMap[className] || 6;

      for (var i = 0; i < studentCount; i++) {
        var isBoy = (i % 2 === 0);
        var fn = isBoy ? firstNamesBoys[Math.floor(Math.random() * firstNamesBoys.length)] : firstNamesGirls[Math.floor(Math.random() * firstNamesGirls.length)];
        var ln = lastNames[Math.floor(Math.random() * lastNames.length)];
        var gender = isBoy ? 'Male' : 'Female';
        var rollNum = '2026' + classCode + String(i + 1).padStart(2, '0');
        
        var birthYear = baseYear - age;
        var month = String((i % 12) + 1).padStart(2, '0');
        var day = String((i * 3 % 28) + 1).padStart(2, '0');
        
        var aadhaar = Math.floor(1000 + Math.random() * 9000) + ' ' + Math.floor(1000 + Math.random() * 9000) + ' ' + Math.floor(1000 + Math.random() * 9000);
        var parentFn = firstNamesBoys[Math.floor(Math.random() * firstNamesBoys.length)];
        var parentName = 'Mr. ' + parentFn + ' ' + ln;
        var parentPhone = '+91 98765 ' + String(10000 + Math.floor(Math.random() * 90000));
        var parentEmail = parentFn.toLowerCase() + '.' + ln.toLowerCase() + '@example.com';

        studentsList.push({
          id: self.generateId(),
          firstName: fn,
          lastName: ln,
          class: className,
          section: 'A',
          rollNumber: rollNum,
          dateOfBirth: birthYear + '-' + month + '-' + day,
          gender: gender,
          aadhaarNumber: aadhaar,
          address: 'Street No. ' + (i + 1) + ', Indiranagar, Bangalore',
          parentName: parentName,
          parentPhone: parentPhone,
          parentEmail: parentEmail,
          admissionDate: '2025-04-01',
          status: 'Active'
        });
      }
    });
    this.store.students = studentsList;

    var rawTeachers = [
      { fn: 'Rajesh', ln: 'Menon', globalSubs: ['Mathematics', 'Science'], qual: 'M.Sc., B.Ed., Ph.D.', jd: '2018-06-15' },
      { fn: 'Sunita', ln: 'Sharma', globalSubs: ['Science'], qual: 'M.Sc., B.Ed.', jd: '2019-04-01' },
      { fn: 'Amit', ln: 'Desai', globalSubs: ['English'], qual: 'M.A., B.Ed.', jd: '2020-07-15' },
      { fn: 'Priyanka', ln: 'Nair', globalSubs: ['Social Studies'], qual: 'M.A., M.Ed.', jd: '2017-06-01' },
      { fn: 'Vikram', ln: 'Singh', globalSubs: ['Hindi'], qual: 'M.A., B.Ed.', jd: '2021-04-01' },
      { fn: 'Neha', ln: 'Gupta', globalSubs: ['Hindi'], qual: 'B.A., B.Ed.', jd: '2022-08-10' },
      { fn: 'Manoj', ln: 'Bajpayee', globalSubs: ['Computer Science', 'Science'], qual: 'B.Tech, B.Ed.', jd: '2021-06-12' },
      { fn: 'Kavita', ln: 'Krishnan', globalSubs: ['English'], qual: 'M.A., M.Phil.', jd: '2020-09-05' },
      { fn: 'Arvind', ln: 'Kejriwal', globalSubs: ['Mathematics'], qual: 'B.Tech, IIT KGP', jd: '2015-05-15' },
      { fn: 'Shashi', ln: 'Tharoor', globalSubs: ['English'], qual: 'Ph.D., St. Stephen\'s', jd: '2016-01-10' },
      { fn: 'Mamta', ln: 'Banerjee', globalSubs: ['Art', 'Hindi'], qual: 'B.A., B.Ed.', jd: '2018-07-20' },
      { fn: 'Narendra', ln: 'Modi', globalSubs: ['Social Studies'], qual: 'M.A., Political Science', jd: '2014-05-26' },
      { fn: 'Rahul', ln: 'Gandhi', globalSubs: ['Physical Education', 'Science'], qual: 'M.Phil, Cambridge', jd: '2019-12-01' },
      { fn: 'Smriti', ln: 'Irani', globalSubs: ['Hindi'], qual: 'B.Com.', jd: '2020-05-30' },
      { fn: 'Nirmala', ln: 'Sitharaman', globalSubs: ['Mathematics', 'Social Studies'], qual: 'M.A., JNU', jd: '2017-09-18' }
    ];

    var teacherSpecs = {
      0: { // Rajesh Menon
        assigned: [{class: 'Nursery', section: 'A'}, {class: '9', section: 'A'}, {class: '10', section: 'A'}],
        subTeacherOf: [
          {class: 'Nursery', section: 'A', subject: 'Mathematics'},
          {class: '9', section: 'A', subject: 'Mathematics'},
          {class: '9', section: 'A', subject: 'Science'},
          {class: '10', section: 'A', subject: 'Mathematics'},
          {class: '10', section: 'A', subject: 'Science'}
        ]
      },
      1: { // Sunita Sharma
        assigned: [{class: 'LKG', section: 'A'}, {class: '7', section: 'A'}, {class: '8', section: 'A'}],
        subTeacherOf: [
          {class: 'LKG', section: 'A', subject: 'Drawing'},
          {class: '7', section: 'A', subject: 'Science'},
          {class: '8', section: 'A', subject: 'Science'}
        ]
      },
      2: { // Amit Desai
        assigned: [{class: 'UKG', section: 'A'}, {class: '6', section: 'A'}, {class: '7', section: 'A'}],
        subTeacherOf: [
          {class: 'UKG', section: 'A', subject: 'English'},
          {class: '6', section: 'A', subject: 'English'},
          {class: '7', section: 'A', subject: 'English'}
        ]
      },
      3: { // Priyanka Nair
        assigned: [{class: '1', section: 'A'}, {class: '8', section: 'A'}, {class: '9', section: 'A'}],
        subTeacherOf: [
          {class: '1', section: 'A', subject: 'Social Studies'},
          {class: '8', section: 'A', subject: 'Social Studies'},
          {class: '9', section: 'A', subject: 'Social Studies'}
        ]
      },
      4: { // Vikram Singh
        assigned: [{class: '1', section: 'A'}, {class: '2', section: 'A'}, {class: '6', section: 'A'}],
        subTeacherOf: [
          {class: '1', section: 'A', subject: 'Hindi'},
          {class: '2', section: 'A', subject: 'Hindi'},
          {class: '6', section: 'A', subject: 'Hindi'}
        ]
      },
      5: { // Neha Gupta
        assigned: [{class: '2', section: 'A'}, {class: '3', section: 'A'}, {class: '7', section: 'A'}],
        subTeacherOf: [
          {class: '2', section: 'A', subject: 'Hindi'},
          {class: '3', section: 'A', subject: 'Hindi'},
          {class: '7', section: 'A', subject: 'Hindi'}
        ]
      },
      6: { // Manoj Bajpayee
        assigned: [{class: '4', section: 'A'}, {class: '5', section: 'A'}],
        subTeacherOf: [
          {class: '4', section: 'A', subject: 'Science'},
          {class: '5', section: 'A', subject: 'Science'}
        ]
      },
      7: { // Kavita Krishnan
        assigned: [{class: '5', section: 'A'}, {class: '8', section: 'A'}],
        subTeacherOf: [
          {class: '5', section: 'A', subject: 'English'},
          {class: '8', section: 'A', subject: 'English'}
        ]
      },
      8: { // Arvind Kejriwal
        assigned: [{class: '6', section: 'A'}, {class: '11', section: 'A'}],
        subTeacherOf: [
          {class: '6', section: 'A', subject: 'Mathematics'},
          {class: '11', section: 'A', subject: 'Mathematics'}
        ]
      },
      9: { // Shashi Tharoor
        assigned: [{class: '7', section: 'A'}, {class: '12', section: 'A'}],
        subTeacherOf: [
          {class: '7', section: 'A', subject: 'English'},
          {class: '12', section: 'A', subject: 'English'}
        ]
      },
      10: { // Mamta Banerjee
        assigned: [{class: '8', section: 'A'}, {class: 'Nursery', section: 'A'}],
        subTeacherOf: [
          {class: '8', section: 'A', subject: 'Hindi'},
          {class: 'Nursery', section: 'A', subject: 'Drawing'}
        ]
      },
      11: { // Narendra Modi
        assigned: [{class: '9', section: 'A'}, {class: '10', section: 'A'}],
        subTeacherOf: [
          {class: '9', section: 'A', subject: 'Social Studies'},
          {class: '10', section: 'A', subject: 'Social Studies'}
        ]
      },
      12: { // Rahul Gandhi
        assigned: [{class: '10', section: 'A'}, {class: '6', section: 'A'}],
        subTeacherOf: [
          {class: '10', section: 'A', subject: 'Science'},
          {class: '6', section: 'A', subject: 'Science'}
        ]
      },
      13: { // Smriti Irani
        assigned: [{class: '11', section: 'A'}, {class: '12', section: 'A'}],
        subTeacherOf: [
          {class: '11', section: 'A', subject: 'Hindi'},
          {class: '12', section: 'A', subject: 'Hindi'}
        ]
      },
      14: { // Nirmala Sitharaman
        assigned: [{class: '12', section: 'A'}, {class: '5', section: 'A'}],
        subTeacherOf: [
          {class: '12', section: 'A', subject: 'Mathematics'},
          {class: '5', section: 'A', subject: 'Mathematics'}
        ]
      }
    };

    var teachersList = rawTeachers.map(function(t, idx) {
      var email = (t.fn.toLowerCase() + '.' + t.ln.toLowerCase()) + '@shishuvikash.edu.in';
      var className = allClasses[idx];
      var classTeacherOf = [{ class: className, section: 'A' }];
      
      var spec = teacherSpecs[idx] || { assigned: [{ class: className, section: 'A' }], subTeacherOf: [] };
      var assignedClasses = spec.assigned.slice();
      var hasCtClass = assignedClasses.some(function(ac) {
        return ac.class === className && ac.section === 'A';
      });
      if (!hasCtClass) {
        assignedClasses.push({ class: className, section: 'A' });
      }

      var subjectTeacherOf = spec.subTeacherOf.slice();

      return {
        id: self.generateId(),
        firstName: t.fn,
        lastName: t.ln,
        email: email,
        phone: '+91 98765 ' + String(20000 + Math.floor(Math.random() * 80000)),
        subject: t.globalSubs.join(', '),
        qualification: t.qual,
        assignedClasses: assignedClasses,
        classTeacherOf: classTeacherOf,
        subjectTeacherOf: subjectTeacherOf,
        joiningDate: t.jd,
        status: 'Active',
        password: 'teacher123'
      };
    });
    this.store.teachers = teachersList;

    // Generate Attendance Data (last 5 weekdays) for classes 6-A and 7-A
    var today = new Date();
    var weekdays = [];
    var dObj = new Date(today);
    dObj.setDate(dObj.getDate() - 1);
    while (weekdays.length < 5) {
      if (dObj.getDay() !== 0 && dObj.getDay() !== 6) {
        weekdays.push(new Date(dObj));
      }
      dObj.setDate(dObj.getDate() - 1);
    }

    var classesToTrack = [
      { class: '6', section: 'A' },
      { class: '7', section: 'A' }
    ];

    this.store.attendance = [];
    var teachersList = this.store.teachers;
    var studentsListForAttendance = this.store.students;

    weekdays.forEach(function(wd) {
      var dateStr = wd.toISOString().split('T')[0];
      classesToTrack.forEach(function(cls) {
        var teacher = teachersList.find(function(t) {
          return t.assignedClasses.some(function(ac) {
            return ac.class === cls.class && ac.section === cls.section;
          });
        });
        if (!teacher) return;

        var classStudents = studentsListForAttendance.filter(function(s) {
          return s.class === cls.class && s.section === cls.section;
        });

        var records = classStudents.map(function(s) {
          var rand = Math.random();
          var status = rand < 0.85 ? 'present' : (rand < 0.95 ? 'absent' : 'late');
          return { studentId: s.id, status: status };
        });

        self.store.attendance.push({
          id: self.generateId(),
          date: dateStr,
          class: cls.class,
          section: cls.section,
          teacherId: teacher.id,
          records: records,
          timestamp: wd.toISOString()
        });
      });
    });

    // Customizable Fee Heads
    this.store.feeHeads = [
      { id: 'fh_tuition', name: 'Monthly Tuition' },
      { id: 'fh_exam', name: 'Exam Fee' },
      { id: 'fh_transport', name: 'Transport Fee' },
      { id: 'fh_fine', name: 'Late Fine' },
      { id: 'fh_annual', name: 'Annual Charges' }
    ];

    // Seed default fee structures for all classes Nursery, LKG, UKG, and 1 to 12
    this.store.feeStructures = {};
    var allClasses = ['Nursery', 'LKG', 'UKG', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12'];
    allClasses.forEach(function(clsName) {
      var cNum = parseInt(clsName);
      if (isNaN(cNum)) cNum = 1;
      
      // Dynamic random default amounts based on class levels
      var tuition = 1000 + (cNum * 100) + (indexMod(clsName) * 50);
      var exam = 200 + (cNum * 20) + (indexMod(clsName) * 20);
      var transport = 300 + (indexMod(clsName) * 50);
      var fine = 50 + (indexMod(clsName) * 10);
      var annual = 1500 + (cNum * 150) + (indexMod(clsName) * 100);

      self.store.feeStructures[clsName] = {
        'fh_tuition': String(tuition),
        'fh_exam': String(exam),
        'fh_transport': String(transport),
        'fh_fine': String(fine),
        'fh_annual': String(annual)
      };
    });

    function indexMod(str) {
      var s = 0;
      for (var k = 0; k < str.length; k++) s += str.charCodeAt(k);
      return s % 3;
    }

    // Seed student dues and randomized fee ledgers
    this.store.fees = [];
    this.store.students.forEach(function(s, index) {
      var classStruct = self.store.feeStructures[s.class] || {};
      var annualAmt = parseFloat(classStruct.fh_annual || 2000);
      var tuitionAmt = parseFloat(classStruct.fh_tuition || 1500);
      var examAmt = parseFloat(classStruct.fh_exam || 300);

      // 1. Charge Annual Dues
      self.store.fees.push({
        id: self.generateId(),
        studentId: s.id,
        schoolId: 'svm_bokaro_001',
        type: 'due',
        feeHeadId: 'fh_annual',
        amount: annualAmt,
        description: 'Annual Charges 2025-2026',
        date: '2025-04-01'
      });

      // 2. Charge April Tuition
      self.store.fees.push({
        id: self.generateId(),
        studentId: s.id,
        schoolId: 'svm_bokaro_001',
        type: 'due',
        feeHeadId: 'fh_tuition',
        amount: tuitionAmt,
        description: 'Monthly Tuition - April 2025',
        date: '2025-04-05'
      });

      // 3. Charge Exam Fee
      self.store.fees.push({
        id: self.generateId(),
        studentId: s.id,
        schoolId: 'svm_bokaro_001',
        type: 'due',
        feeHeadId: 'fh_exam',
        amount: examAmt,
        description: 'Term 1 Exam Fee',
        date: '2025-04-15'
      });

      // 4. Charge May Tuition
      self.store.fees.push({
        id: self.generateId(),
        studentId: s.id,
        schoolId: 'svm_bokaro_001',
        type: 'due',
        feeHeadId: 'fh_tuition',
        amount: tuitionAmt,
        description: 'Monthly Tuition - May 2025',
        date: '2025-05-05'
      });

      // Total Ledger Balance = annualAmt + tuitionAmt * 2 + examAmt
      // Randomize ledger state into 3 distinct cohorts
      var rVal = (index % 3);
      if (rVal === 0) {
        // Cohort A: Fully Paid (0 balance)
        self.store.fees.push({
          id: self.generateId(),
          studentId: s.id,
          schoolId: 'svm_bokaro_001',
          type: 'payment',
          amount: annualAmt,
          date: '2025-04-02',
          mode: 'UPI',
          remarks: 'Annual fees paid via UPI'
        });
        self.store.fees.push({
          id: self.generateId(),
          studentId: s.id,
          schoolId: 'svm_bokaro_001',
          type: 'payment',
          amount: tuitionAmt * 2 + examAmt,
          date: '2025-05-12',
          mode: 'Cash',
          remarks: 'Tuitions & Exam fees paid at counter'
        });
      } else if (rVal === 1) {
        // Cohort B: Partially Paid
        self.store.fees.push({
          id: self.generateId(),
          studentId: s.id,
          schoolId: 'svm_bokaro_001',
          type: 'payment',
          amount: annualAmt,
          date: '2025-04-02',
          mode: 'Bank',
          remarks: 'Direct IMPS Bank Transfer'
        });
        self.store.fees.push({
          id: self.generateId(),
          studentId: s.id,
          schoolId: 'svm_bokaro_001',
          type: 'payment',
          amount: tuitionAmt,
          date: '2025-04-10',
          mode: 'UPI',
          remarks: 'April tuition paid GPay Ref: 80942'
        });
      } else {
        // Cohort C: Full Dues Remaining (No payments)
      }
    });

    // Seed default Exam Terms
    this.store.exams = [
      { id: 'exam_halfyearly', name: 'Half-Yearly Examination' },
      { id: 'exam_annual', name: 'Annual Examination' }
    ];

    // Seed default Subject Class Mapping
    this.store.subjectMapping = {};
    var allCls = ['Nursery', 'LKG', 'UKG', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12'];
    allCls.forEach(function(cls) {
      if (['Nursery', 'LKG', 'UKG'].indexOf(cls) !== -1) {
        self.store.subjectMapping[cls] = [
          { id: 'sub_english', name: 'English', maxMarks: 100, passMarks: 33 },
          { id: 'sub_maths', name: 'Mathematics', maxMarks: 100, passMarks: 33 },
          { id: 'sub_drawing', name: 'Drawing', maxMarks: 100, passMarks: 33 },
          { id: 'sub_rhymes', name: 'Rhymes', maxMarks: 100, passMarks: 33 }
        ];
      } else {
        self.store.subjectMapping[cls] = [
          { id: 'sub_english', name: 'English', maxMarks: 100, passMarks: 33 },
          { id: 'sub_maths', name: 'Mathematics', maxMarks: 100, passMarks: 33 },
          { id: 'sub_science', name: 'Science', maxMarks: 100, passMarks: 33 },
          { id: 'sub_sst', name: 'Social Studies', maxMarks: 100, passMarks: 33 },
          { id: 'sub_hindi', name: 'Hindi', maxMarks: 100, passMarks: 33 }
        ];
      }
    });

    // Seed realistic Marks entries for demonstration
    this.store.marks = [];
    this.store.students.forEach(function(s, idx) {
      if (idx % 10 < 3) {
        var mapping = self.store.subjectMapping[s.class] || [];
        var scores = {};
        var totalScored = 0;
        var maxTotal = 0;
        var passedAll = true;

        mapping.forEach(function(sub) {
          var score = 60 + ((idx * 7 + sub.name.length) % 36);
          scores[sub.id] = String(score);
          totalScored += score;
          maxTotal += sub.maxMarks;
          if (score < sub.passMarks) passedAll = false;
        });

        var percentage = Math.round((totalScored / maxTotal) * 100);
        var grade = 'F';
        if (percentage >= 90) grade = 'A+';
        else if (percentage >= 80) grade = 'A';
        else if (percentage >= 70) grade = 'B';
        else if (percentage >= 50) grade = 'C';

        self.store.marks.push({
          id: self.generateId(),
          studentId: s.id,
          examId: 'exam_halfyearly',
          class: s.class,
          section: s.section,
          scores: scores,
          totalScored: totalScored,
          maxTotal: maxTotal,
          percentage: percentage,
          grade: grade,
          status: passedAll ? 'Pass' : 'Fail'
        });
      }
    });

    // Seed default Digital Notices
    this.store.notices = [
      {
        id: 'notice_1',
        title: 'Summer Vacation Announcement',
        message: 'The school will remain closed for summer vacation from June 10th to July 5th. Normal classes will resume on July 6th. Have a safe and happy summer vacation!',
        date: '2026-05-25',
        priority: 'Normal',
        status: 'published'
      },
      {
        id: 'notice_2',
        title: 'Urgent: Terminal Examination Schedule Update',
        message: 'The Class 10 Term 1 examination scheduled for Monday has been postponed to next Friday due to local administrative elections. Please check the updated timetable sheet.',
        date: '2026-05-30',
        priority: 'Urgent',
        status: 'published'
      },
      {
        id: 'notice_3',
        title: 'Annual Science Exhibition 2026',
        message: 'All students are invited to register their working models for the Annual Science Exhibition by June 4th. Prizes will be awarded to top 3 innovative ideas.',
        date: '2026-05-28',
        priority: 'Normal',
        status: 'published'
      }
    ];
    this.store.lastAutomatedFeeRun = '';
  },

  // ---------- Dashboard ----------
  renderDashboard: function() {
    var container = document.getElementById('page-dashboard');
    if (!container) return;

    const isClean = this.assertSchoolIsolation(this.store.students, this.currentSchoolId) &&
                    this.assertSchoolIsolation(this.store.teachers, this.currentSchoolId) &&
                    this.assertSchoolIsolation(this.store.attendance, this.currentSchoolId) &&
                    this.assertSchoolIsolation(this.store.fees, this.currentSchoolId);
    if (!isClean) {
      console.error("[SECURITY] Data isolation breach detected!");
      this.showToast("Security error. Please logout and login again.", "error");
      this.logout();
      return;
    }

    if (this.isTeacher()) {
      this.renderTeacherDashboard(container);
      return;
    }

    // Securely run auto-fee reconciliation and display toast feedback to Admin on Dashboard load
    if (this.isAdmin()) {
      var self = this;
      this.runAutoFeeReconciliation().then(function() {
        if (self.feesGeneratedMsg) {
          var msg = self.feesGeneratedMsg;
          self.feesGeneratedMsg = null; // Clear immediately to prevent multiple popups
          setTimeout(function() {
            self.showToast(msg, 'success');
          }, 1000);
        }
      }).catch(function(err) {
        console.error('runAutoFeeReconciliation error:', err);
      });
    }

    var allActiveStudents = (this.store.students || []).filter(function(s) { return !s.inTrash && s.status !== 'Deleted'; });
    var totalStudents = allActiveStudents.filter(function(s) { return s.status === 'Active'; }).length;
    var inactiveStudentsCount = allActiveStudents.filter(function(s) { return s.status === 'Inactive'; }).length;
    var leftStudentsCount = allActiveStudents.filter(function(s) { return s.status === 'Left'; }).length;
    var totalTeachers = (this.store.teachers || []).length;
    var settings = this.store.settings || {};
    var totalClasses = (settings.classes || []).length;

    // Calculate today's attendance
    var todayStr = new Date().toISOString().split('T')[0];
    var todayRecords = (this.store.attendance || []).filter(function(a) { return a.date === todayStr; });
    var todayPresent = 0, todayTotal = 0;
    var self = this;
    todayRecords.forEach(function(r) {
      var recList = self.normalizeAttendanceRecords(r.records);
      recList.forEach(function(rec) {
        todayTotal++;
        if (rec.status === 'present' || rec.status === 'late') todayPresent++;
      });
    });
    var attendancePerc = todayTotal > 0 ? Math.round((todayPresent / todayTotal) * 100) : 0;

    // Attendance chart data: aggregate per date across classes, sort ascending, last 7 school days
    var attByDate = {};
    (this.store.attendance || []).forEach(function(a) {
      var d = a.date || (a.timestamp ? a.timestamp.split('T')[0] : '');
      if (!d) return;
      if (!attByDate[d]) {
        attByDate[d] = { present: 0, total: 0 };
      }
      var recList = self.normalizeAttendanceRecords(a.records);
      recList.forEach(function(r) {
        attByDate[d].total++;
        if (r.status === 'present' || r.status === 'late') {
          attByDate[d].present++;
        }
      });
    });

    var sortedDates = Object.keys(attByDate).sort().slice(-7);
    var attData = sortedDates.map(function(d) {
      var entry = attByDate[d];
      var dParts = d.split('-');
      var ddmm = dParts.length === 3 ? (dParts[2] + '-' + dParts[1]) : d;
      return {
        date: d,
        label: ddmm,
        value: entry.total > 0 ? Math.round((entry.present / entry.total) * 100) : 0
      };
    });

    // Class distribution
    var classDist = {};
    allActiveStudents.filter(function(s) { return s.status === 'Active'; }).forEach(function(s) {
      var key = self.formatClassLabel(s.class);
      classDist[key] = (classDist[key] || 0) + 1;
    });

    // Recent activity - sort by date newest-first
    var recentAtt = (this.store.attendance || []).slice().sort(function(a, b) {
      var dateA = new Date(a.date || a.timestamp || 0).getTime();
      var dateB = new Date(b.date || b.timestamp || 0).getTime();
      return dateB - dateA;
    }).slice(0, 5);
    var teachers = this.store.teachers || [];
    var self = this;

    var html = '';

    // Flag 3: One-time Admin Notification for Location Policy Change
    var geofence = settings.geofence || {};
    var showPolicyNotification = (!geofence.policy || geofence.policy === 'lenient') && (settings.attendancePolicyNotified !== true);

    if (showPolicyNotification) {
      html += '<div id="admin-attendance-policy-banner" style="background:rgba(6, 182, 212, 0.1); border:1px solid rgba(6, 182, 212, 0.3); border-radius:10px; padding:14px 18px; margin-bottom:20px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:12px;">';
      html += '  <div style="font-size:13px; color:var(--text-primary); line-height:1.5;">';
      html += '    <strong style="display:flex; align-items:center; gap:6px; margin-bottom:2px; color:#06b6d4;"><span class="material-icons-round" style="font-size:18px;">my_location</span> Attendance Policy Update</strong>';
      html += '    Teachers outside school location will now be prompted to submit a Regularization Request instead of auto-marking attendance. Approve requests from the Attendance Requests section.';
      html += '  </div>';
      html += '  <button class="btn btn-secondary btn-xs" id="btn-dismiss-policy-notification" style="white-space:nowrap; display:inline-flex; align-items:center; gap:4px; font-weight:600;"><span class="material-icons-round" style="font-size:14px;">check</span> Dismiss</button>';
      html += '</div>';
    }

    // Stats Grid (show loading skeleton while subcollections hydrate so 0s never flash)
    var isHydratingSubcollections = !!(this._studentsSubcollectionLoading || this._v2SubcollectionsLoading);
    var kpiSkeleton = '<span class="dashboard-kpi-loading" aria-busy="true" style="font-size:18px; opacity:0.55;">Loading…</span>';
    html += '<div class="stats-grid">';
    if (isHydratingSubcollections) {
      html += '<div class="stat-card purple"><div class="stat-icon"><span class="material-icons-round">groups</span></div><div class="stat-info"><div class="stat-number">' + kpiSkeleton + '</div><div class="stat-label">Total Students (Active)</div></div></div>';
      html += '<div class="stat-card cyan"><div class="stat-icon"><span class="material-icons-round">person</span></div><div class="stat-info"><div class="stat-number">' + kpiSkeleton + '</div><div class="stat-label">Total Teachers</div></div></div>';
      html += '<div class="stat-card green"><div class="stat-icon"><span class="material-icons-round">check_circle</span></div><div class="stat-info"><div class="stat-number">' + kpiSkeleton + '</div><div class="stat-label">Today\'s Attendance %</div></div></div>';
      html += '<div class="stat-card amber"><div class="stat-icon"><span class="material-icons-round">class</span></div><div class="stat-info"><div class="stat-number">' + kpiSkeleton + '</div><div class="stat-label">Total Classes</div></div></div>';
    } else {
      html += '<div class="stat-card purple" style="cursor: pointer;" onclick="SchoolApp.navigate(\'students\')" title="View Students"><div class="stat-icon"><span class="material-icons-round">groups</span></div><div class="stat-info"><div class="stat-number" data-count="' + totalStudents + '">0</div><div class="stat-label">Total Students (Active)</div><div style="font-size:11px; color:var(--text-secondary); margin-top:3px; display:flex; gap:6px; flex-wrap:wrap;"><span class="badge badge-warning" style="font-size:10px; padding:1px 6px;">Inactive: ' + inactiveStudentsCount + '</span><span class="badge badge-secondary" style="font-size:10px; padding:1px 6px;">Left: ' + leftStudentsCount + '</span></div></div></div>';
      html += '<div class="stat-card cyan" style="cursor: pointer;" onclick="SchoolApp.navigate(\'teachers\')" title="View Teachers"><div class="stat-icon"><span class="material-icons-round">person</span></div><div class="stat-info"><div class="stat-number" data-count="' + totalTeachers + '">0</div><div class="stat-label">Total Teachers</div></div></div>';
      html += '<div class="stat-card green" style="cursor: pointer;" onclick="SchoolApp.navigate(\'attendance\')" title="View Attendance"><div class="stat-icon"><span class="material-icons-round">check_circle</span></div><div class="stat-info"><div class="stat-number" data-count="' + attendancePerc + '">0</div><div class="stat-label">Today\'s Attendance %</div></div></div>';
      html += '<div class="stat-card amber" style="cursor: pointer;" onclick="SchoolApp.navigate(\'admin\')" title="View Class Management"><div class="stat-icon"><span class="material-icons-round">class</span></div><div class="stat-info"><div class="stat-number" data-count="' + totalClasses + '">0</div><div class="stat-label">Total Classes</div></div></div>';
    }
    html += '</div>';

    // Digital Notice Board Widget
    html += '<div class="card mb-3"><div class="card-header"><h3><span class="material-icons-round">campaign</span> Digital Notice Board</h3></div>';
    html += '<div class="card-body" style="max-height: 250px; overflow-y: auto; padding: 16px;">';
    
    var noticesList = (this.store.notices || []).filter(function(n) {
      return self.isNoticeVisibleForUser(n);
    });
    // Sort by date newest first
    noticesList = noticesList.slice().sort(function(a, b) {
      var da = (a && (a.date || a.timestamp)) || '';
      var dbVal = (b && (b.date || b.timestamp)) || '';
      if (da < dbVal) return 1;
      if (da > dbVal) return -1;
      return 0;
    });

    if (noticesList.length > 0) {
      html += '<div class="notices-dashboard-list" style="display:flex; flex-direction:column; gap:12px;">';
      noticesList.forEach(function(notice) {
        var priorityClass = notice.priority === 'Urgent' ? 'urgent-notice' : 'normal-notice';
        var dateFormatted = notice.date ? self.formatDate(notice.date) : (notice.timestamp ? self.formatDate(notice.timestamp) : '—');
        
        var audArr = notice.audience || ['everyone'];
        if (!Array.isArray(audArr)) audArr = [audArr];
        var audLabel = '👥 Everyone';
        var audBadge = 'badge-info';
        if (audArr.indexOf('teachers') !== -1 || audArr.indexOf('teachers_only') !== -1) {
          audLabel = '👨‍🏫 Teachers Only';
          audBadge = 'badge-purple';
        } else if (audArr.indexOf('students') !== -1) {
          audLabel = '🎓 Students';
          audBadge = 'badge-cyan';
        } else if (audArr.indexOf('parents') !== -1) {
          audLabel = '👨‍👩‍👧 Parents';
          audBadge = 'badge-success';
        }

        html += '<div class="notice-item ' + priorityClass + '" style="padding:14px; border-radius:8px; border-left:4px solid; transition:all var(--transition-fast);">';
        html += '<div class="flex justify-between" style="align-items:center; margin-bottom:6px; flex-wrap:wrap; gap:8px;">';
        html += '<h4 style="margin:0; font-size:14px; font-weight:700;">' + SchoolApp.escapeHTML(notice.title) + '</h4>';

        var badgeColor = notice.priority === 'Urgent' ? 'badge-danger' : 'badge-purple';
        html += '<div class="flex gap-2" style="align-items:center;">';
        html += '<span class="badge ' + audBadge + '" style="font-size:10px;">' + audLabel + '</span>';
        html += '<span class="badge ' + badgeColor + '">' + notice.priority + '</span>';
        html += '<span style="font-size:11px; color:var(--text-muted);">' + dateFormatted + '</span>';
        html += '</div>';
        html += '</div>';
        html += '<p style="margin:0; font-size:13px; color:var(--text-secondary); line-height:1.5;">' + SchoolApp.escapeHTML(notice.message) + '</p>';
        html += '</div>';
      });
      html += '</div>';
    } else {
      html += '<div class="empty-state" style="padding: 20px 0;"><span class="material-icons-round" style="font-size:36px; opacity:0.3;">campaign</span><p>No active announcements currently.</p></div>';
    }
    html += '</div></div>';

    // Charts Row
    html += '<div class="dashboard-grid">';

    // Attendance Chart
    html += '<div class="card"><div class="card-header"><h3><span class="material-icons-round">bar_chart</span> Attendance Overview</h3></div><div class="card-body">';
    if (attData.length > 0) {
      html += '<div class="chart-container"><div class="chart-bars">';
      attData.forEach(function(d) {
        var height = Math.max(d.value * 1.6, 4);
        html += '<div class="chart-bar-wrapper"><div class="chart-bar" style="height: ' + height + 'px"><div class="chart-bar-value">' + d.value + '%</div></div><div class="chart-label">' + d.label + '</div></div>';
      });
      html += '</div></div>';
    } else {
      html += '<div class="empty-state"><span class="material-icons-round">bar_chart</span><h3>No Data Yet</h3><p>Attendance data will appear here once recorded.</p></div>';
    }
    html += '</div></div>';

    // Class Distribution
    html += '<div class="card"><div class="card-header"><h3><span class="material-icons-round">pie_chart</span> Class Distribution</h3></div><div class="card-body">';
    var classKeys = Object.keys(classDist);
    if (classKeys.length > 0) {
      html += '<div class="chart-container"><div class="chart-bars">';
      var maxStudents = Math.max.apply(null, classKeys.map(function(k) { return classDist[k]; }));
      classKeys.forEach(function(k) {
        var val = classDist[k];
        var height = Math.max((val / maxStudents) * 160, 4);
        html += '<div class="chart-bar-wrapper"><div class="chart-bar" style="height: ' + height + 'px; background: linear-gradient(180deg, var(--accent-secondary), var(--accent-primary))"><div class="chart-bar-value">' + val + '</div></div><div class="chart-label">' + k + '</div></div>';
      });
      html += '</div></div>';
    } else if (isHydratingSubcollections) {
      html += '<div class="empty-state"><span class="material-icons-round">hourglass_empty</span><h3>Loading…</h3><p>Syncing student distribution…</p></div>';
    } else {
      html += '<div class="empty-state"><span class="material-icons-round">pie_chart</span><h3>No Students</h3><p>Add students to see the distribution.</p></div>';
    }
    html += '</div></div>';

    html += '</div>'; // End dashboard-grid

    // Bottom Row
    html += '<div class="dashboard-grid mt-3">';

    // Recent Activity
    html += '<div class="card"><div class="card-header"><h3><span class="material-icons-round">history</span> Recent Activity</h3></div><div class="card-body"><div class="activity-list">';
    if (recentAtt.length > 0) {
      recentAtt.forEach(function(a) {
        var teacher = teachers.find(function(t) {
          return (a.teacherId && (t.id === a.teacherId || t.teacherId === a.teacherId)) ||
                 (a.teacherEmail && t.email === a.teacherEmail);
        });
        var teacherName = '';
        if (teacher) {
          teacherName = teacher.name || ((teacher.firstName || '') + ' ' + (teacher.lastName || '')).trim();
        } else if (a.teacherName && a.teacherName.trim()) {
          teacherName = a.teacherName.trim();
        } else if (a.markedBy && a.markedBy !== 'Unknown') {
          teacherName = a.markedBy;
        } else if (a.teacherId === 'admin' || !a.teacherId || (SchoolApp.user && SchoolApp.user.role === 'admin')) {
          teacherName = 'Administrator';
        } else {
          teacherName = 'Administrator';
        }
        var recList = self.normalizeAttendanceRecords(a.records);
        var presentCount = recList.filter(function(r) { return r.status === 'present'; }).length;
        html += '<div class="activity-item"><div class="activity-icon green"><span class="material-icons-round">fact_check</span></div><div class="activity-text"><strong>' + teacherName + '</strong> marked attendance for Class ' + a.class + '-' + a.section + '<br><span class="activity-time">' + self.formatDate(a.date) + ' · ' + presentCount + '/' + recList.length + ' present</span></div></div>';
      });
    } else {
      html += '<div class="empty-state"><span class="material-icons-round">history</span><p>No recent activity</p></div>';
    }
    html += '</div></div></div>';

    // Quick Actions
    html += '<div class="card"><div class="card-header"><h3><span class="material-icons-round">flash_on</span> Quick Actions</h3></div><div class="card-body"><div class="quick-actions-grid">';
    html += '<button class="quick-action-btn" onclick="SchoolApp.navigate(\'students\')"><span class="material-icons-round">person_add</span>Manage Students</button>';
    html += '<button class="quick-action-btn" onclick="SchoolApp.navigate(\'attendance\')"><span class="material-icons-round">fact_check</span>Mark Attendance</button>';
    if (this.isHomeworkEnabled && this.isHomeworkEnabled()) {
      html += '<button class="quick-action-btn" onclick="SchoolApp.navigate(\'homework\')"><span class="material-icons-round">menu_book</span>Give Homework</button>';
    }
    html += '<button class="quick-action-btn" onclick="SchoolApp.navigate(\'teachers\')"><span class="material-icons-round">group</span>View Teachers</button>';
    if (this.isAdmin()) {
      html += '<button class="quick-action-btn" onclick="SchoolApp.navigate(\'admin\')"><span class="material-icons-round">settings</span>Admin Settings</button>';
    } else {
      html += '<button class="quick-action-btn" onclick="SchoolApp.navigate(\'attendance\')"><span class="material-icons-round">history</span>View History</button>';
    }
    html += '</div></div></div>';

    html += '</div>'; // End bottom dashboard-grid

    container.innerHTML = html;

    // Attach Flag 3 policy banner dismiss listener
    var btnDismiss = container.querySelector('#btn-dismiss-policy-notification');
    if (btnDismiss) {
      btnDismiss.addEventListener('click', function() {
        if (!self.store.settings) self.store.settings = {};
        self.store.settings.attendancePolicyNotified = true;
        self.save(true);
        var banner = document.getElementById('admin-attendance-policy-banner');
        if (banner) banner.remove();
        self.showToast('Policy notification dismissed.', 'info');
      });
    }

    // Animate stat counters
    setTimeout(function() {
      var counters = container.querySelectorAll('.stat-number[data-count]');
      counters.forEach(function(el) {
        var target = parseInt(el.getAttribute('data-count'));
        var current = 0;
        var step = Math.max(1, Math.floor(target / 30));
        var interval = setInterval(function() {
          current += step;
          if (current >= target) {
            current = target;
            clearInterval(interval);
          }
          el.textContent = current;
        }, 30);
      });
    }, 100);
  },

  renderTeacherDashboard: function(container) {
    var self = this;
    
    const isClean = this.assertSchoolIsolation(this.store.students, this.currentSchoolId) &&
                    this.assertSchoolIsolation(this.store.attendance, this.currentSchoolId);
    if (!isClean) {
      console.error("[SECURITY] Data isolation breach detected!");
      this.showToast("Security error. Please logout and login again.", "error");
      this.logout();
      return;
    }
    
    var ctClasses = this.currentUser.classTeacherOf || [];
    var stClasses = this.currentUser.subjectTeacherOf || [];

    // 1. My Class Strength: Count unique students belonging to any class/section in classTeacherOf (Active only)
    var classTeacherStudents = (this.store.students || []).filter(function(s) {
      if (s.inTrash || s.status !== 'Active') return false;
      return ctClasses.some(function(ct) {
        return String(s.class).toLowerCase().trim() === String(ct.class).toLowerCase().trim() &&
               String(s.section).toLowerCase().trim() === String(ct.section).toLowerCase().trim();
      });
    });
    var classStrength = classTeacherStudents.length;

    // 2. Class Attendance % (Today) for Class Teacher classes
    var todayStr = new Date().toISOString().split('T')[0];
    var ctAttendanceRecords = this.store.attendance.filter(function(a) {
      return a.date === todayStr && ctClasses.some(function(ct) {
        return String(a.class).toLowerCase().trim() === String(ct.class).toLowerCase().trim() &&
               String(a.section).toLowerCase().trim() === String(ct.section).toLowerCase().trim();
      });
    });
    var ctPresent = 0, ctTotal = 0;
    ctAttendanceRecords.forEach(function(r) {
      var recList = self.normalizeAttendanceRecords(r.records);
      recList.forEach(function(rec) {
        ctTotal++;
        if (rec.status === 'present' || rec.status === 'late') ctPresent++;
      });
    });
    var ctAttendancePerc = ctTotal > 0 ? Math.round((ctPresent / ctTotal) * 100) : 0;

    // 3. My Teaching Periods: Count of subjectTeacherOf classes
    var upcomingCount = stClasses.length;

    // 4. My Attendance (This Month %): Teacher's own attendance
    var now = new Date();
    var currentYear = now.getFullYear();
    var currentMonth = now.getMonth(); // 0-11
    
    var currentMonthPunches = (this.store.teacherAttendance || []).filter(function(p) {
      var pDate = new Date(p.date);
      return p.teacherId === self.currentUser.id &&
             p.type === 'in' &&
             pDate.getFullYear() === currentYear &&
             pDate.getMonth() === currentMonth;
    });

    var uniqueDays = {};
    currentMonthPunches.forEach(function(p) {
      uniqueDays[p.date] = true;
    });
    var presentDays = Object.keys(uniqueDays).length;

    var workingDays = 0;
    var todayDay = now.getDate();
    for (var d = 1; d <= todayDay; d++) {
      var checkDate = new Date(currentYear, currentMonth, d);
      if (checkDate.getDay() !== 0) { // Exclude Sundays
        workingDays++;
      }
    }
    var teacherAttendancePerc = workingDays > 0 ? Math.round((presentDays / workingDays) * 100) : 0;
    if (teacherAttendancePerc > 100) teacherAttendancePerc = 100;

    var html = '';

    // Stats Grid (show loading skeleton while subcollections hydrate)
    var isTeacherHydrating = !!(this._studentsSubcollectionLoading || this._v2SubcollectionsLoading);
    var tKpiSkeleton = '<span class="dashboard-kpi-loading" aria-busy="true" style="font-size:18px; opacity:0.55;">Loading…</span>';
    html += '<div class="stats-grid">';
    
    // Class Strength Card
    var classLabel = ctClasses.length > 0 ? 'My Class Strength (' + ctClasses.map(function(c) { return c.class + '-' + c.section; }).join(', ') + ')' : 'My Class Strength';
    html += '<div class="stat-card purple" style="cursor: pointer;" onclick="SchoolApp.navigate(\'students\')" title="View My Students"><div class="stat-icon"><span class="material-icons-round">groups</span></div><div class="stat-info"><div class="stat-number"' + (isTeacherHydrating ? '>' + tKpiSkeleton : ' data-count="' + classStrength + '">0') + '</div><div class="stat-label">' + classLabel + '</div></div></div>';
    
    // Class Attendance Card
    html += '<div class="stat-card green" style="cursor: pointer;" onclick="SchoolApp.navigate(\'attendance\')" title="View Attendance"><div class="stat-icon"><span class="material-icons-round">check_circle</span></div><div class="stat-info"><div class="stat-number"' + (isTeacherHydrating ? '>' + tKpiSkeleton : ' data-count="' + ctAttendancePerc + '">0') + '</div><div class="stat-label">Class Attendance (Today)</div></div></div>';
    
    // Teaching Periods Card
    html += '<div class="stat-card amber" style="cursor: pointer;" onclick="SchoolApp.navigate(\'timetable\')" title="View Timetable"><div class="stat-icon"><span class="material-icons-round">class</span></div><div class="stat-info"><div class="stat-number"' + (isTeacherHydrating ? '>' + tKpiSkeleton : ' data-count="' + upcomingCount + '">0') + '</div><div class="stat-label">My Teaching Periods</div></div></div>';
    
    // Teacher's own Attendance Card
    html += '<div class="stat-card cyan" style="cursor: pointer;" onclick="SchoolApp.navigate(\'teacher-attendance\')" title="View My Attendance"><div class="stat-icon"><span class="material-icons-round">fingerprint</span></div><div class="stat-info"><div class="stat-number"' + (isTeacherHydrating ? '>' + tKpiSkeleton : ' data-count="' + teacherAttendancePerc + '">0') + '</div><div class="stat-label">My Attendance % (This Month)</div></div></div>';

    if (this.isHomeworkEnabled && this.isHomeworkEnabled()) {
      var hwSchoolId = (this.store && this.store.currentSchoolId) || '';
      var hwTodayStr = (typeof this.getLocalDateString === 'function') ? this.getLocalDateString() : new Date().toISOString().slice(0, 10);
      var myTeacherId = (this.currentUser && this.currentUser.id) || '';
      if (this._homeworkLoadedForSchool !== hwSchoolId) {
        this.loadHomeworkCountForToday(hwSchoolId);
      }
      var hwGivenTodayCount = (this.store.homework || []).filter(function(hw) {
        return hw && hw.status === 'active' && String(hw.assignedDate || '').slice(0, 10) === hwTodayStr && (!myTeacherId || hw.createdBy === myTeacherId);
      }).length;
      html += '<div class="stat-card pink" id="teacher-hw-today-card" style="cursor: pointer;" onclick="SchoolApp.navigate(\'homework\')" title="View & Give Homework"><div class="stat-icon"><span class="material-icons-round">menu_book</span></div><div class="stat-info"><div class="stat-number" data-count="' + hwGivenTodayCount + '">' + hwGivenTodayCount + '</div><div class="stat-label">Homework given today</div></div></div>';
    }
    html += '</div>';

    // Digital Notice Board Widget (published notices only)
    html += '<div class="card mb-3"><div class="card-header"><h3><span class="material-icons-round">campaign</span> Digital Notice Board</h3></div>';
    html += '<div class="card-body" style="max-height: 250px; overflow-y: auto; padding: 16px;">';
    
    var noticesList = (this.store.notices || []).filter(function(n) {
      return n.status === 'published' && self.isNoticeVisibleForUser(n);
    });
    noticesList = noticesList.slice().sort(function(a, b) {
      var da = (a && (a.date || a.timestamp)) || '';
      var dbVal = (b && (b.date || b.timestamp)) || '';
      if (da < dbVal) return 1;
      if (da > dbVal) return -1;
      return 0;
    });

    if (noticesList.length > 0) {
      html += '<div class="notices-dashboard-list" style="display:flex; flex-direction:column; gap:12px;">';
      noticesList.forEach(function(notice) {
        var priorityClass = notice.priority === 'Urgent' ? 'urgent-notice' : 'normal-notice';
        var dateFormatted = notice.date ? self.formatDate(notice.date) : (notice.timestamp ? self.formatDate(notice.timestamp) : '—');
        
        html += '<div class="notice-item ' + priorityClass + '" style="padding:14px; border-radius:8px; border-left:4px solid; transition:all var(--transition-fast);">';
        html += '<div class="flex justify-between" style="align-items:center; margin-bottom:6px; flex-wrap:wrap; gap:8px;">';
        html += '<h4 style="margin:0; font-size:14px; font-weight:700;">' + SchoolApp.escapeHTML(notice.title) + '</h4>';

        var badgeColor = notice.priority === 'Urgent' ? 'badge-danger' : 'badge-purple';
        html += '<div class="flex gap-2" style="align-items:center;">';
        html += '<span class="badge ' + badgeColor + '">' + notice.priority + '</span>';
        html += '<span style="font-size:11px; color:var(--text-muted);">' + dateFormatted + '</span>';
        html += '</div>';
        html += '</div>';
        html += '<p style="margin:0; font-size:13px; color:var(--text-secondary); line-height:1.5;">' + SchoolApp.escapeHTML(notice.message) + '</p>';
        html += '</div>';
      });
      html += '</div>';
    } else {
      html += '<div class="empty-state" style="padding: 20px 0;"><span class="material-icons-round" style="font-size:36px; opacity:0.3;">campaign</span><p>No active announcements currently.</p></div>';
    }
    html += '</div></div>';

    // Columns Row: Teaching Schedule & Class Attendance Summary
    html += '<div class="dashboard-grid">';

    // Dynamic Timetable-based Schedule Card
    var daysOfWeek = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    var currentDayName = daysOfWeek[new Date().getDay()];
    if (currentDayName === 'Sunday') {
      currentDayName = 'Monday'; // Default to Monday on weekends
    }

    var teacherSchedule = [];
    var timetable = this.store.timetable || {};
    for (var classSection in timetable) {
      var daySchedule = timetable[classSection][currentDayName];
      if (daySchedule) {
        for (var period in daySchedule) {
          var slot = daySchedule[period];
          if (slot && slot.teacherId === this.currentUser.id) {
            teacherSchedule.push({
              period: parseInt(period),
              classSection: classSection,
              subject: slot.subject
            });
          }
        }
      }
    }

    teacherSchedule.sort(function(a, b) { return a.period - b.period; });

    var dayLabelText = (daysOfWeek[new Date().getDay()] === 'Sunday') ? 'Monday (Next Week)' : currentDayName;
    html += '<div class="card"><div class="card-header"><h3><span class="material-icons-round">schedule</span> Today\'s Schedule (' + dayLabelText + ')</h3></div><div class="card-body" style="padding: 16px 24px;">';
    if (teacherSchedule.length > 0) {
      html += '<div class="activity-list" style="display:flex; flex-direction:column; gap:16px;">';
      teacherSchedule.forEach(function(item) {
        var timeStr = self.getPeriodTimeStr(item.period, currentDayName);
        html += '<div class="activity-item" style="display:flex; align-items:flex-start; gap:12px; padding-bottom:12px; border-bottom:1px solid rgba(255,255,255,0.04);">';
        html += '<div class="activity-icon purple" style="width:36px; height:36px; border-radius:8px; display:flex; align-items:center; justify-content:center; background:rgba(124,58,237,0.15); color:var(--accent-primary-light);"><span class="material-icons-round" style="font-size:18px;">class</span></div>';
        html += '<div class="activity-text" style="font-size:13px; line-height:1.4;"><strong style="font-size:14px; color:var(--text-primary);">Period ' + item.period + ' · Class ' + item.classSection + '</strong><br><span style="color:var(--text-muted); font-size:11px;">' + timeStr + '</span> · <span class="badge badge-purple" style="font-size:9.5px; padding:2px 6px;">' + item.subject + '</span></div>';
        html += '</div>';
      });
      html += '</div>';
    } else {
      html += '<div class="empty-state"><span class="material-icons-round">calendar_today</span><h3>No Periods Scheduled</h3><p>You have no teaching periods scheduled for ' + (daysOfWeek[new Date().getDay()] === 'Sunday' ? 'Monday' : 'today') + '.</p></div>';
    }
    html += '</div></div>';

    // My Class Attendance Summary Card
    html += '<div class="card"><div class="card-header"><h3><span class="material-icons-round">fact_check</span> Class Attendance (Today)</h3></div><div class="card-body" style="padding: 16px 24px;">';
    
    if (ctClasses.length > 0) {
      html += '<div class="activity-list" style="display:flex; flex-direction:column; gap:16px;">';
      ctClasses.forEach(function(ac) {
        var record = self.store.attendance.find(function(a) {
          return a.date === todayStr &&
                 String(a.class).toLowerCase().trim() === String(ac.class).toLowerCase().trim() &&
                 String(a.section).toLowerCase().trim() === String(ac.section).toLowerCase().trim();
        });

        html += '<div class="activity-item" style="display:flex; align-items:center; justify-content:space-between; gap:12px; padding-bottom:12px; border-bottom:1px solid rgba(255,255,255,0.04);">';
        html += '<div style="display:flex; align-items:center; gap:12px;">';
        html += '<div class="activity-icon cyan" style="width:36px; height:36px; border-radius:8px; display:flex; align-items:center; justify-content:center; background:rgba(6,182,212,0.15); color:var(--accent-secondary);"><span class="material-icons-round" style="font-size:18px;">people</span></div>';
        html += '<div style="font-size:13px;"><strong style="color:var(--text-primary);">Class ' + ac.class + '-' + ac.section + '</strong></div>';
        html += '</div>';

        if (record) {
          var present = record.records.filter(function(r) { return r.status === 'present' || r.status === 'late'; }).length;
          var total = record.records.length;
          var rate = total > 0 ? Math.round((present / total) * 100) : 0;
          html += '<div><span class="badge badge-success" style="font-size:11px; padding:4px 8px;">' + rate + '% Marked</span></div>';
        } else {
          html += '<div><button class="btn btn-secondary btn-xs" onclick="SchoolApp.navigate(\'attendance\')" style="font-size:10.5px; padding:4px 8px;">Mark Now</button></div>';
        }
        html += '</div>';
      });
      html += '</div>';
    } else {
      html += '<div class="empty-state"><span class="material-icons-round">fact_check</span><h3>No Class Assigned</h3><p>You are not assigned as Class Teacher for any class. Attendance is restricted to Class Teachers.</p></div>';
    }
    html += '</div></div>';

    html += '</div>'; // End dashboard-grid

    // Custom Quick Actions
    html += '<div class="card mt-3"><div class="card-header"><h3><span class="material-icons-round">flash_on</span> Quick Actions</h3></div><div class="card-body"><div class="quick-actions-grid">';
    html += '<button class="quick-action-btn" onclick="SchoolApp.navigate(\'students\')"><span class="material-icons-round">school</span>My Students</button>';
    html += '<button class="quick-action-btn" onclick="SchoolApp.navigate(\'attendance\')"><span class="material-icons-round">fact_check</span>Mark Attendance</button>';
    if (this.isHomeworkEnabled && this.isHomeworkEnabled()) {
      html += '<button class="quick-action-btn" onclick="SchoolApp.navigate(\'homework\')"><span class="material-icons-round">menu_book</span>Give Homework</button>';
    }
    html += '<button class="quick-action-btn" onclick="SchoolApp.navigate(\'teacher-attendance\')"><span class="material-icons-round">fingerprint</span>My Attendance</button>';
    html += '<button class="quick-action-btn" onclick="SchoolApp.navigate(\'help\')"><span class="material-icons-round">support</span>Help & Support</button>';
    html += '</div></div></div>';

    container.innerHTML = html;

    // Animate stat counters
    setTimeout(function() {
      var counters = container.querySelectorAll('.stat-number[data-count]');
      counters.forEach(function(el) {
        var target = parseInt(el.getAttribute('data-count'));
        var current = 0;
        var step = Math.max(1, Math.floor(target / 30));
        var interval = setInterval(function() {
          current += step;
          if (current >= target) {
            current = target;
            clearInterval(interval);
          }
          el.textContent = current + (el.parentElement.querySelector('.stat-label').textContent.indexOf('%') !== -1 ? '%' : '');
        }, 30);
      });
    }, 100);
  },

  // ---------- UI Setup ----------
  enableLoginButton: function() {
    if (this._loginButtonTimeout) {
      clearTimeout(this._loginButtonTimeout);
      this._loginButtonTimeout = null;
    }
    var btn = document.getElementById('login-submit-btn');
    var txt = document.getElementById('login-btn-text');
    if (btn) btn.disabled = false;
    if (txt) txt.textContent = 'Sign In';
  },

  setupLoginButtonGate: function() {
    var self = this;
    var btn = document.getElementById('login-submit-btn');
    var txt = document.getElementById('login-btn-text');
    var err = document.getElementById('login-error-msg');
    var hasContext = !!(this.store && this.store.currentSchoolId);
    if (this.tenantInitialized || hasContext) {
      this.enableLoginButton();
      return;
    }
    if (btn) btn.disabled = true;
    if (txt) txt.textContent = 'Connecting...';

    if (this._loginButtonTimeout) clearTimeout(this._loginButtonTimeout);
    this._loginButtonTimeout = setTimeout(function() {
      if (!self.tenantInitialized && !(self.store && self.store.currentSchoolId)) {
        if (btn) btn.disabled = false;
        if (txt) txt.textContent = 'Retry Sign In';
        if (err) {
          err.style.display = 'block';
          err.textContent = 'Connecting is taking longer than usual. Tap Retry Sign In to connect.';
        }
      }
    }, 6000);
  },

  showLoginPage: function() {
    document.getElementById('login-page').classList.remove('hidden');
    document.getElementById('app-layout').classList.add('hidden');
    // Auto-populate copyright year
    var yearEl = document.getElementById('login-copyright-year');
    if (yearEl) yearEl.textContent = new Date().getFullYear();
    if (this.store && this.store.currentSchoolId) {
      this.enableLoginButton();
    } else {
      this.setupLoginButtonGate();
    }
  },

  showApp: function() {
    document.getElementById('login-page').classList.add('hidden');
    document.getElementById('app-layout').classList.remove('hidden');

    this.updateBrandUI();

    // Update user info in sidebar
    if (this.currentUser) {
      var displayName = this.getUserFullName(this.currentUser);
      var nameParts = displayName.split(/\s+/);
      var fn = this.currentUser.firstName || nameParts[0] || 'Administrator';
      var ln = this.currentUser.lastName || nameParts.slice(1).join(' ') || '';
      var initials = this.getInitials(fn, ln);
      var sidebarAvatar = document.getElementById('sidebar-avatar');
      if (sidebarAvatar) {
        sidebarAvatar.textContent = initials;
        sidebarAvatar.setAttribute('data-color', this.getAvatarColor(fn));
      }
      var headerAvatar = document.getElementById('header-avatar');
      if (headerAvatar) {
        headerAvatar.textContent = initials;
        headerAvatar.setAttribute('data-color', this.getAvatarColor(fn));
      }
      var sidebarUserName = document.getElementById('sidebar-user-name');
      if (sidebarUserName) {
        sidebarUserName.textContent = displayName;
      }
      var sidebarUserRole = document.getElementById('sidebar-user-role');
      if (sidebarUserRole) {
        sidebarUserRole.textContent = this.currentUser.role === 'admin' ? 'Admin' : 'Teacher';
      }
    }

    // Render filtered sidebar nav
    this.renderSidebarNav();

    // Show/hide admin nav
    var self = this;
    var adminNavs = document.querySelectorAll('.nav-admin-only');
    adminNavs.forEach(function(el) {
      if (self.isAdmin()) {
        el.style.display = '';
        el.classList.remove('hidden');
      } else {
        el.style.display = 'none';
        el.classList.add('hidden');
      }
    });

    // Accounts nav item is additionally gated behind checkFeatureAccess('accounts')
    var accountsNav = document.getElementById('nav-accounts');
    if (accountsNav) {
      if (self.isAdmin() && self.checkFeatureAccess('accounts')) {
        accountsNav.style.display = '';
        accountsNav.classList.remove('hidden');
      } else {
        accountsNav.style.display = 'none';
        accountsNav.classList.add('hidden');
      }
    }

    // Homework nav item is strictly gated behind isHomeworkEnabled()
    var homeworkNav = document.getElementById('nav-homework');
    if (homeworkNav) {
      if (self.isHomeworkEnabled && self.isHomeworkEnabled()) {
        homeworkNav.style.display = '';
        homeworkNav.classList.remove('hidden');
      } else {
        homeworkNav.style.display = 'none';
        homeworkNav.classList.add('hidden');
      }
    }

    // Show/hide My Attendance based on Teachers & Staff module
    var myAttendanceNav = document.querySelector('[data-page="teacher-attendance"]');
    if (myAttendanceNav) {
      if (self.checkFeatureAccess('teachers')) {
        myAttendanceNav.style.display = '';
        myAttendanceNav.classList.remove('hidden');
      } else {
        myAttendanceNav.style.display = 'none';
        myAttendanceNav.classList.add('hidden');
      }
    }

    // Check current hash on app load/login and navigate to correct page
    var hash = window.location.hash;
    var targetPage = 'dashboard';
    var targetTab = null;

    if (hash) {
      var parts = hash.substring(1).split('-');
      targetPage = parts[0];
      if (parts[1]) {
        targetTab = parts[1];
      }
    }

    // List of valid pages
    var validPages = ['dashboard', 'students', 'teachers', 'attendance', 'fees', 'timetable', 'exams', 'homework', 'admin', 'help', 'teacher-attendance', 'documents', 'accounts', 'payroll'];
    if (validPages.indexOf(targetPage) === -1) {
      targetPage = 'dashboard';
    }

    if (targetPage === 'admin' && targetTab) {
      var adminModule = this.modules['admin'];
      if (adminModule && typeof adminModule.setActiveTab === 'function') {
        adminModule.setActiveTab(targetTab);
      }
    }

    this.adminIsDirty = false;
    this.lastCleanTab = targetTab || 'settings';

    // Navigate to target page (passing fromHistory=true to avoid double pushing state on initial load)
    this.navigate(targetPage, true);
    
    // Ensure we have the correct initial history state set
    if (window.history) {
      var initialHash = (targetPage === 'admin' && targetTab && targetTab !== 'settings') ? '#admin-' + targetTab : '#' + targetPage;
      window.history.replaceState({page: targetPage, tab: targetTab}, '', initialHash);
    }
  },

  // ---------- Event Listeners ----------
  setupEventListeners: function() {
    var self = this;

    // Global link interceptor: Ensure external links are handled by the browser
    document.addEventListener('click', function(e) {
      var anchor = e.target.closest ? e.target.closest('a') : null;
      if (anchor) {
        var href = anchor.getAttribute('href');
        if (href && (href.startsWith('http://') || href.startsWith('https://') || href.startsWith('mailto:') || href.startsWith('tel:'))) {
          // Do not intercept external links or mailto/tel protocols
          return;
        }
      }
    });

    // Listen to changes inside admin page to track dirty state
    var pageAdmin = document.getElementById('page-admin');
    if (pageAdmin) {
      pageAdmin.addEventListener('input', function(e) {
        self.markAdminDirty(e);
      });
      pageAdmin.addEventListener('change', function(e) {
        self.markAdminDirty(e);
      });
    }

    // Intercept refresh and close attempts
    window.addEventListener('beforeunload', function(e) {
      if (self.adminIsDirty) {
        e.preventDefault();
        e.returnValue = '';
      }
    });

    function handleHashOrPopstate(targetPage, targetTab, fromHistory) {
      if (!self.currentUser) return;
      var page = targetPage || null;
      var tab = targetTab || null;

      if (!page) {
        var hash = window.location.hash;
        if (hash && hash.length > 1) {
          var clean = hash.substring(1);
          var parts = clean.split('-');
          page = parts[0];
          if (parts[1]) tab = parts.slice(1).join('-');
        }
      }
      if (!page) page = 'dashboard';

      var validPages = ['dashboard', 'students', 'teachers', 'attendance', 'fees', 'timetable', 'exams', 'homework', 'admin', 'help', 'teacher-attendance', 'documents', 'accounts', 'payroll'];
      if (validPages.indexOf(page) === -1) {
        page = 'dashboard';
      }

      if (self.adminIsDirty) {
        self.pendingNavigation = { page: page, tab: tab, fromHistory: fromHistory };
        self.confirmUnsavedChanges(function() {
          if (page === 'admin') {
            var adminModule = self.modules['admin'];
            if (adminModule && typeof adminModule.setActiveTab === 'function') {
              adminModule.setActiveTab(tab || 'settings');
            }
          }
          self.navigate(page, fromHistory);
        });
        return;
      }

      if (page === 'admin') {
        var adminModule = self.modules['admin'];
        if (adminModule && typeof adminModule.setActiveTab === 'function') {
          adminModule.setActiveTab(tab || 'settings');
        }
      }

      self.navigate(page, fromHistory);
    }

    // Popstate event listener for browser back/forward buttons
    window.addEventListener('popstate', function(event) {
      if (event.state && event.state.page) {
        handleHashOrPopstate(event.state.page, event.state.tab, true);
      } else {
        handleHashOrPopstate(null, null, true);
      }
    });

    // Hashchange event listener for manual typing in address bar
    window.addEventListener('hashchange', function() {
      handleHashOrPopstate(null, null, true);
    });

    // Login form
    document.getElementById('login-form').addEventListener('submit', async function(event) {
      event.preventDefault();
      
      const errorMsgEl = document.getElementById('login-error-msg');
      const submitBtn = document.getElementById('login-submit-btn');
      const btnText = document.getElementById('login-btn-text');

      // Clear previous error message
      if (errorMsgEl) {
        errorMsgEl.style.display = 'none';
        errorMsgEl.textContent = '';
      }

      // Show loading state: disable button, change text
      if (submitBtn) {
        submitBtn.disabled = true;
      }
      if (btnText) {
        btnText.textContent = 'Signing in...';
      }

      var activeTab = document.querySelector('.login-tab.active');
      var role = activeTab ? activeTab.getAttribute('data-role') : 'admin';

      var credentials = {};
      if (role === 'admin') {
        credentials.username = document.getElementById('admin-username').value.trim();
        credentials.password = document.getElementById('admin-password').value;
      } else {
        credentials.email = document.getElementById('teacher-email').value.trim();
        credentials.password = document.getElementById('teacher-password').value;
      }

      try {
        const success = await self.login(role, credentials);
        if (success) {
          self.showToast('Welcome back, ' + self.currentUser.firstName + '!', 'success');
          self.showApp();
        } else {
          throw new Error("Login failed");
        }
      } catch (error) {
        console.error("Login attempt failed:", error);
        
        let friendlyMsg = "Login failed. Please try again.";
        const rawMsg = (error && (error.rawError || error.message)) ? String(error.rawError || error.message) : String(error);
        const errMsg = rawMsg.toLowerCase();
        const errCode = (error && error.code) ? error.code.toLowerCase() : '';
        const errStatus = error && error.status;

        // Check 429 / Lockout / Timeout / AuthDenied first: preserve exact message & retry prompt
        if (error && (error.isTimeout || error.isAuthDenied)) {
          friendlyMsg = rawMsg;
        } else if (errStatus === 429 || errMsg.includes('account locked') || errMsg.includes('too many failed attempts') || errMsg.includes('try again in')) {
          friendlyMsg = rawMsg;
        } else if (
          !navigator.onLine ||
          errCode.includes('network') ||
          errMsg.includes('network') ||
          errMsg.includes('connection') ||
          errMsg.includes('offline') ||
          errMsg.includes('internet') ||
          errMsg.includes('fetch')
        ) {
          friendlyMsg = "Connection error. Check your internet.";
        } else if (errMsg.includes('no teacher found with this email') || errMsg.includes('no teacher found')) {
          friendlyMsg = "No teacher found with this email. Use the email registered by your school admin.";
        } else if (
          errCode === 'auth/wrong-password' ||
          errCode === 'auth/invalid-credential' ||
          errMsg.includes('wrong-password') ||
          errMsg.includes('incorrect password') ||
          errMsg.includes('invalid admin password') ||
          errMsg.includes('invalid password')
        ) {
          friendlyMsg = "Incorrect password. Please try again.";
        } else if (
          errCode === 'auth/user-not-found' ||
          errCode === 'auth/invalid-email' ||
          errMsg.includes('user-not-found') ||
          errMsg.includes('invalid-email') ||
          errMsg.includes('account not found') ||
          errMsg.includes('invalid admin username')
        ) {
          friendlyMsg = "Account not found. Check your credentials.";
        }

        // Show error message on screen below login button
        if (errorMsgEl) {
          errorMsgEl.textContent = friendlyMsg;
          errorMsgEl.style.display = 'block';
        }

        // Shake card feedback
        var card = document.querySelector('.login-card');
        if (card) {
          card.classList.add('shake');
          setTimeout(function() { card.classList.remove('shake'); }, 500);
        }
      } finally {
        // Restore button state
        if (submitBtn) {
          submitBtn.disabled = false;
        }
        if (btnText) {
          btnText.textContent = 'Sign In';
        }
      }
    });

    // Login tab switching
    document.querySelectorAll('.login-tab').forEach(function(tab) {
      tab.addEventListener('click', function() {
        document.querySelectorAll('.login-tab').forEach(function(t) { t.classList.remove('active'); });
        this.classList.add('active');
        var role = this.getAttribute('data-role');
        document.getElementById('admin-fields').classList.toggle('hidden', role !== 'admin');
        document.getElementById('teacher-fields').classList.toggle('hidden', role !== 'teacher');
      });
    });

    // Theme toggle button click
    var themeToggleBtn = document.getElementById('app-theme-toggle');
    if (themeToggleBtn) {
      themeToggleBtn.addEventListener('click', function() {
        self.toggleTheme();
      });
    }

    // Sidebar navigation
    document.querySelectorAll('.nav-item').forEach(function(item) {
      item.addEventListener('click', function(e) {
        var page = this.getAttribute('data-page');
        if (page && !self.checkFeatureAccess(page)) {
          e.preventDefault();
          e.stopPropagation();
          self.showUpsellModal(page);
          return;
        }
        e.preventDefault();
        if (page) {
          self.navigate(page);
        }
      });
    });

    var upsellTrialBtn = document.getElementById('upsell-trial-btn');
    if (upsellTrialBtn) {
      upsellTrialBtn.addEventListener('click', function() {
        document.getElementById('upsell-modal').classList.remove('active');
        SchoolApp.showToast("Your trial request has been submitted! Our support team will contact you shortly.", "success");
      });
    }

    // Sidebar toggle
    document.getElementById('sidebar-toggle').addEventListener('click', function() {
      var sidebar = document.getElementById('sidebar');
      if (window.innerWidth <= 768) {
        sidebar.classList.remove('mobile-open');
      } else {
        self.sidebarCollapsed = !self.sidebarCollapsed;
        sidebar.classList.toggle('collapsed', self.sidebarCollapsed);
      }
    });

    // Mobile menu
    var mobileBtn = document.getElementById('mobile-menu-btn');
    if (mobileBtn) {
      mobileBtn.addEventListener('click', function() {
        document.getElementById('sidebar').classList.toggle('mobile-open');
      });
    }

    // Sidebar Overlay Click
    var overlay = document.getElementById('sidebar-overlay');
    if (overlay) {
      overlay.addEventListener('click', function() {
        document.getElementById('sidebar').classList.remove('mobile-open');
      });
    }

    // Logout
    document.getElementById('logout-btn').addEventListener('click', function() {
      self.showConfirm('Are you sure you want to logout?', async function() {
        var res = await self.logout();
        if (res !== false) {
          self.showToast('Logged out successfully.', 'info');
        }
      });
    });

    // Modal close
    document.getElementById('modal-close').addEventListener('click', function() {
      self.closeModal();
    });
    document.getElementById('modal-overlay').addEventListener('click', function(e) {
      if (e.target === this) self.closeModal();
    });

    // Close sidebar on mobile when clicking outside
    document.addEventListener('click', function(e) {
      var sidebar = document.getElementById('sidebar');
      var mobileBtn = document.getElementById('mobile-menu-btn');
      if (sidebar.classList.contains('mobile-open') &&
          !sidebar.contains(e.target) &&
          !mobileBtn.contains(e.target)) {
        sidebar.classList.remove('mobile-open');
      }
    });

    // Keyboard shortcuts
    document.addEventListener('keydown', function(e) {
      if (e.key === 'Escape') {
        self.closeModal();
        var confirm = document.getElementById('confirm-dialog');
        if (confirm.classList.contains('active')) {
          confirm.classList.remove('active');
        }
      }
    });

    // Notification Toggle Click
    var bellBtn = document.getElementById('notification-btn');
    if (bellBtn) {
      bellBtn.addEventListener('click', function(e) {
        e.stopPropagation();
        self.toggleNotificationDropdown();
      });
    }

    // Close notification dropdown when clicking outside
    document.addEventListener('click', function(e) {
      var dropdown = document.getElementById('notification-dropdown');
      var btn = document.getElementById('notification-btn');
      if (dropdown && !dropdown.classList.contains('hidden') &&
          !dropdown.contains(e.target) &&
          (!btn || !btn.contains(e.target))) {
        dropdown.classList.add('hidden');
      }

      var profileDropdown = document.getElementById('profile-dropdown');
      var headerAvatar = document.getElementById('header-avatar');
      if (profileDropdown && !profileDropdown.classList.contains('hidden') &&
          !profileDropdown.contains(e.target) &&
          (!headerAvatar || !headerAvatar.contains(e.target))) {
        profileDropdown.classList.add('hidden');
      }
    });

    // Profile Avatar Dropdown Click
    var headerAvatar = document.getElementById('header-avatar');
    if (headerAvatar) {
      headerAvatar.addEventListener('click', function(e) {
        e.stopPropagation();
        var dropdown = document.getElementById('profile-dropdown');
        if (dropdown) {
          dropdown.classList.toggle('hidden');
        }
      });
    }

    // Profile Dropdown items click listeners
    var profileMyProfile = document.getElementById('profile-my-profile');
    if (profileMyProfile) {
      profileMyProfile.addEventListener('click', function(e) {
        e.preventDefault();
        var dropdown = document.getElementById('profile-dropdown');
        if (dropdown) dropdown.classList.add('hidden');
        self.showMyProfileModal();
      });
    }

    var profileLogout = document.getElementById('profile-logout');
    if (profileLogout) {
      profileLogout.addEventListener('click', function(e) {
        e.preventDefault();
        var dropdown = document.getElementById('profile-dropdown');
        if (dropdown) dropdown.classList.add('hidden');
        self.showConfirm('Are you sure you want to logout?', async function() {
          var res = await self.logout();
          if (res !== false) {
            self.showToast('Logged out successfully.', 'info');
          }
        });
      });
    }

    // Global quick search logic
    var globalSearch = document.getElementById('global-search');
    if (globalSearch) {
      globalSearch.addEventListener('input', function(e) {
        var query = this.value.trim().toLowerCase();
        
        // Remove existing dropdown first
        var existingDropdown = document.querySelector('.global-search-results');
        if (existingDropdown) {
          existingDropdown.remove();
        }

        if (query.length < 2) return;

        // Search students
        var students = self.store.students || [];
        // Teacher class assignment filter
        if (self.isTeacher() && self.currentUser.assignedClasses) {
          var ac = self.currentUser.assignedClasses;
          students = students.filter(function(s) {
            return ac.some(function(c) { return c.class === s.class && c.section === s.section; });
          });
        }
        var matchedStudents = students.filter(function(s) {
          var fullName = (s.name || ((s.firstName || '') + ' ' + (s.lastName || ''))).trim().toLowerCase();
          var pName = (s.parentName || '').toLowerCase();
          var mName = (s.motherName || '').toLowerCase();
          var pPhone = (s.parentPhone || s.phone || '').toLowerCase();
          var sMobile = (s.studentPhone || s.mobile || s.studentMobile || '').toLowerCase();
          var roll = String(s.rollNumber || s.rollNo || '').toLowerCase();
          var admNo = String(s.admissionNumber || s.admissionNo || '').toLowerCase();
          var clsStr = ('class ' + (s.class || '') + ' ' + (s.section || '')).toLowerCase();
          var simpleCls = String(s.class || '').toLowerCase();

          return fullName.indexOf(query) !== -1 ||
                 pPhone.indexOf(query) !== -1 ||
                 sMobile.indexOf(query) !== -1 ||
                 pName.indexOf(query) !== -1 ||
                 mName.indexOf(query) !== -1 ||
                 roll.indexOf(query) !== -1 ||
                 admNo.indexOf(query) !== -1 ||
                 clsStr.indexOf(query) !== -1 ||
                 simpleCls === query;
        }).map(function(s) {
          var sFullName = self.getStudentFullName(s);
          var subInfo = 'Student · Class ' + s.class + '-' + s.section;
          if (s.rollNumber) subInfo += ' (Roll ' + s.rollNumber + ')';
          if (s.admissionNumber) subInfo += ' · Adm: ' + s.admissionNumber;
          return {
            id: s.id,
            name: sFullName,
            role: subInfo,
            type: 'student'
          };
        });

        // Search teachers
        var teachers = self.store.teachers || [];
        var matchedTeachers = teachers.filter(function(t) {
          var tFullName = (t.name || ((t.firstName || '') + ' ' + (t.lastName || ''))).trim().toLowerCase();
          var subj = (t.subject || '').toLowerCase();
          var phone = (t.phone || '').toLowerCase();
          var email = (t.email || '').toLowerCase();
          var qual = (t.qualification || '').toLowerCase();

          return tFullName.indexOf(query) !== -1 ||
                 subj.indexOf(query) !== -1 ||
                 phone.indexOf(query) !== -1 ||
                 email.indexOf(query) !== -1 ||
                 qual.indexOf(query) !== -1;
        }).map(function(t) {
          var tFullName = ((t.firstName || '') + ' ' + (t.lastName || '')).trim() || t.name || 'Teacher';
          var subInfo = 'Teacher · ' + (t.subject || 'Faculty');
          if (t.phone) subInfo += ' · ' + t.phone;
          return {
            id: t.id,
            name: tFullName,
            role: subInfo,
            type: 'teacher'
          };
        });

        var matches = matchedStudents.concat(matchedTeachers).slice(0, 10);

        // Render search results dropdown
        var dropdown = document.createElement('div');
        dropdown.className = 'global-search-results';

        if (matches.length > 0) {
          matches.forEach(function(item) {
            var initials = self.getInitials(item.name.split(' ')[0], item.name.split(' ')[1] || '');
            var color = self.getAvatarColor(item.name);

            var itemEl = document.createElement('div');
            itemEl.className = 'global-search-item';
            itemEl.innerHTML =
              '<div class="avatar avatar-sm" data-color="' + SchoolApp.escapeHTML(color) + '">' + SchoolApp.escapeHTML(initials) + '</div>' +
              '<div class="info">' +
                '<span class="name">' + SchoolApp.escapeHTML(item.name) + '</span>' +
                '<span class="role">' + SchoolApp.escapeHTML(item.role) + '</span>' +
              '</div>';

            itemEl.addEventListener('click', function() {
              self.navigate(item.type === 'student' ? 'students' : 'teachers');
              
              // Trigger detail modal display after navigate's 200ms transition loader finishes
              setTimeout(function() {
                if (item.type === 'student' && self.modules.students && self.modules.students.viewStudent) {
                  self.modules.students.viewStudent(item.id);
                } else if (item.type === 'teacher' && self.modules.teachers && self.modules.teachers.viewTeacher) {
                  self.modules.teachers.viewTeacher(item.id);
                }
              }, 300);

              globalSearch.value = '';
              dropdown.remove();
            });

            dropdown.appendChild(itemEl);
          });
        } else {
          var noResults = document.createElement('div');
          noResults.className = 'global-search-no-results';
          noResults.textContent = 'No results found';
          dropdown.appendChild(noResults);
        }

        var searchWrapper = globalSearch.closest('.header-search');
        if (searchWrapper) {
          searchWrapper.appendChild(dropdown);
        }
      });
    }

    // Close global search dropdown on clicking outside or pressing Escape
    document.addEventListener('click', function(e) {
      var searchWrapper = document.querySelector('.header-search');
      if (searchWrapper && !searchWrapper.contains(e.target)) {
        var dropdown = document.querySelector('.global-search-results');
        if (dropdown) {
          dropdown.remove();
        }
      }
    });

    document.addEventListener('keydown', function(e) {
      if (e.key === 'Escape') {
        var dropdown = document.querySelector('.global-search-results');
        if (dropdown) {
          dropdown.remove();
        }
      }
    });

    // Delegated click listener for password fields toggle icons
    document.addEventListener('click', function(e) {
      if (e.target && e.target.classList.contains('toggle-password')) {
        var icon = e.target;
        var wrapper = icon.closest('.password-wrapper');
        if (wrapper) {
          var input = wrapper.querySelector('input');
          if (input) {
            if (input.type === 'password') {
              input.type = 'text';
              icon.classList.remove('fa-eye');
              icon.classList.add('fa-eye-slash');
            } else {
              input.type = 'password';
              icon.classList.remove('fa-eye-slash');
              icon.classList.add('fa-eye');
            }
          }
        }
      }
    });
  },

  showImpersonationBanner: function(schoolName, role) {
    // Remove existing banner if any
    var existing = document.getElementById('impersonation-banner');
    if (existing) existing.remove();
    
    var banner = document.createElement('div');
    banner.id = 'impersonation-banner';
    banner.className = 'impersonation-banner';
    banner.innerHTML = '<div class="imp-banner-content">' +
      '<span class="imp-banner-icon">⚡</span>' +
      '<span class="imp-banner-text">Impersonating <strong>' + SchoolApp.escapeHTML(schoolName) + '</strong> as <strong>' + (role === 'teacher' ? 'Teacher' : 'Administrator') + '</strong> (View-Only Mode)</span>' +
      '<button class="imp-banner-exit" id="exit-impersonation-btn">Exit Impersonation</button>' +
      '</div>';
    
    document.body.insertBefore(banner, document.body.firstChild);
    
    // Shift app layout down
    var appLayout = document.getElementById('app-layout');
    if (appLayout) {
      appLayout.style.marginTop = '48px';
    }
    
    // Bind exit button
    document.getElementById('exit-impersonation-btn').addEventListener('click', function() {
      localStorage.removeItem('impersonate_school_id');
      localStorage.removeItem('impersonate_role');
      if (typeof sessionStorage !== 'undefined') {
        sessionStorage.removeItem('isImpersonating');
        sessionStorage.removeItem('impersonate_school_id');
        sessionStorage.removeItem('impersonate_role');
      }
      var exitUrl = window.location.origin + '/super-admin.html';
      var params = [];
      var ep = (typeof window !== 'undefined' && window.__EMULATOR_PORT__) || (new URLSearchParams(window.location.search)).get('emulator_port');
      var ap = (typeof window !== 'undefined' && window.__AUTH_EMULATOR_PORT__) || (new URLSearchParams(window.location.search)).get('auth_emulator_port');
      if (ep) params.push('emulator_port=' + encodeURIComponent(ep));
      if (ap) params.push('auth_emulator_port=' + encodeURIComponent(ap));
      if (params.length > 0) exitUrl += '?' + params.join('&');
      window.location.href = exitUrl;
    });
  }
};

window.assertSchoolIsolation = window.SchoolApp.assertSchoolIsolation;
window.getSchoolLogoUrl = function(s) { return window.SchoolApp ? window.SchoolApp.getLogoUrl(s) : ''; };
window.getSchoolSignatureUrl = function(s) { return window.SchoolApp ? window.SchoolApp.getSignatureUrl(s) : ''; };

// ---------- Initialization ----------
document.addEventListener('DOMContentLoaded', async function() {
  // Stale-client guard on boot before showing login
  if (typeof window.runStaleClientGuard === 'function') {
    try {
      var isUpdating = await window.runStaleClientGuard();
      if (isUpdating) return;
    } catch (guardErr) {
      console.warn('[PWA] Stale client boot guard skipped:', guardErr && guardErr.message);
    }
  }

  // SEC-16: Negotiate session persistence (tab-scoped)
  try {
    if (window.auth && typeof setPersistence === 'function' && browserSessionPersistence) {
      await setPersistence(window.auth, browserSessionPersistence);
    }
  } catch (pErr) {
    console.error('[Auth Security] Persistence negotiation failed:', pErr);
  }

  // Ensure Firebase Auth state is ready before proceeding so auth.currentUser is restored
  if (window.auth && typeof window.auth.authStateReady === 'function') {
    try {
      await window.auth.authStateReady();
    } catch (aErr) {
      console.warn('[Auth] authStateReady wait warning:', aErr);
    }
  }

  var hasData = await SchoolApp.load();
  SchoolApp.updateBrandUI();

  // Apply saved theme on page load
  SchoolApp.applyUserTheme();

  // ---- Impersonation Auto-Login Check (SEC-16: Tab-Scoped via sessionStorage) ----
  var urlParams = (typeof window !== 'undefined' && window.location) ? new URLSearchParams(window.location.search) : null;
  var queryImpSchoolId = urlParams ? urlParams.get('impersonate_school_id') : null;
  var queryImpRole = urlParams ? urlParams.get('impersonate_role') : null;

  var impSchoolId = queryImpSchoolId || ((typeof sessionStorage !== 'undefined') ? sessionStorage.getItem('impersonate_school_id') : null);
  var impRole = queryImpRole || ((typeof sessionStorage !== 'undefined') ? sessionStorage.getItem('impersonate_role') : null);

  if (impSchoolId && impRole) {
    var saUser = (window.auth && window.auth.currentUser) || null;
    var SUPER_ADMIN_UID = 'cq647u1GfCXISzf7XMw8pxH76I72';
    var isAuthSuperAdmin = saUser && saUser.uid === SUPER_ADMIN_UID;
    var isSessionFlag = (typeof sessionStorage !== 'undefined' && sessionStorage.getItem('isImpersonating') === 'true');
    var isFreshUrlTransition = !!(queryImpSchoolId && queryImpRole);

    if (!isAuthSuperAdmin && !isSessionFlag && !isFreshUrlTransition) {
      console.warn('[Security] Unauthorized impersonation attempt blocked: caller is not verified Super Admin.');
      if (typeof sessionStorage !== 'undefined') {
        sessionStorage.removeItem('impersonate_school_id');
        sessionStorage.removeItem('impersonate_role');
        sessionStorage.removeItem('isImpersonating');
      }
      localStorage.removeItem('impersonate_school_id');
      localStorage.removeItem('impersonate_role');
      SchoolApp.setupEventListeners();
      SchoolApp.updateSidebarLockBadges();
      SchoolApp.updateNotificationBadge();
      SchoolApp.runAutoFeeReconciliation();
      SchoolApp.showLoginPage();
      return;
    }

    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem('impersonate_school_id', impSchoolId);
      sessionStorage.setItem('impersonate_role', impRole);
      sessionStorage.setItem('isImpersonating', 'true');
    }
    // Clean query parameters from address bar to prevent replay or bookmarked persistence
    if (queryImpSchoolId && window.history && typeof window.history.replaceState === 'function') {
      var ep = (typeof window !== 'undefined' && window.__EMULATOR_PORT__) || (new URLSearchParams(window.location.search)).get('emulator_port');
      var ap = (typeof window !== 'undefined' && window.__AUTH_EMULATOR_PORT__) || (new URLSearchParams(window.location.search)).get('auth_emulator_port');
      var cleanSearch = '';
      var cleanParams = [];
      if (ep) cleanParams.push('emulator_port=' + encodeURIComponent(ep));
      if (ap) cleanParams.push('auth_emulator_port=' + encodeURIComponent(ap));
      if (cleanParams.length > 0) cleanSearch = '?' + cleanParams.join('&');
      window.history.replaceState({}, '', window.location.pathname + cleanSearch);
    }
    // Purge legacy localStorage impersonation keys
    localStorage.removeItem('impersonate_school_id');
    localStorage.removeItem('impersonate_role');

    var allSchools = SchoolApp.store.schools || [];
    var targetSchool = null;
    for (var i = 0; i < allSchools.length; i++) {
      if (allSchools[i].school_id === impSchoolId) {
        targetSchool = allSchools[i];
        break;
      }
    }
    if (targetSchool) {
      // Override school settings for impersonation
      SchoolApp.store.currentSchoolId = impSchoolId;
      if (!SchoolApp.store.settings) SchoolApp.store.settings = {};
      SchoolApp.store.settings.schoolName = targetSchool.school_name;
      if (!SchoolApp.store.settings.schoolInfo) SchoolApp.store.settings.schoolInfo = {};
      SchoolApp.store.settings.schoolInfo.name = targetSchool.school_name;
      SchoolApp.store.settings.schoolInfo.logoUrl = targetSchool.logo_url;
      SchoolApp.store.settings.logoUrl = targetSchool.logo_url;
      if (targetSchool.address) SchoolApp.store.settings.address = targetSchool.address;
      if (targetSchool.phone) SchoolApp.store.settings.phone = targetSchool.phone;
      if (targetSchool.email) SchoolApp.store.settings.email = targetSchool.email;
      
      SchoolApp.updateBrandUI();

      SchoolApp._lastAuthSuccessTimestamp = Date.now();
      // Attach tenant store for impersonated school
      await SchoolApp.initTenantStore(impSchoolId, true);

      // Set user session based on role
      if (impRole === 'teacher') {
        var teachers = SchoolApp.store.teachers || [];
        var impTeacher = teachers.length > 0 ? teachers[0] : {};
        var ctClasses = Array.isArray(impTeacher.classTeacherOf) ? impTeacher.classTeacherOf : (impTeacher.assignedClasses && impTeacher.assignedClasses.length > 0 ? [impTeacher.assignedClasses[0]] : []);
        var stClasses = Array.isArray(impTeacher.subjectTeacherOf) ? impTeacher.subjectTeacherOf : (impTeacher.assignedClasses || []).map(function(ac) {
          return { class: ac.class, section: ac.section, subject: impTeacher.subject || '' };
        });
        var teacherDisplayName = impTeacher.name || [impTeacher.firstName, impTeacher.lastName].filter(Boolean).join(' ') || 'Impersonated Teacher';
        SchoolApp.currentUser = {
          role: 'teacher',
          id: impTeacher.id || 'imp_teacher',
          name: teacherDisplayName,
          firstName: impTeacher.firstName || teacherDisplayName.split(' ')[0] || 'Teacher',
          lastName: impTeacher.lastName || teacherDisplayName.split(' ').slice(1).join(' ') || '',
          email: impTeacher.email || 'teacher@school.edu.in',
          assignedClasses: impTeacher.assignedClasses || [],
          classTeacherOf: ctClasses,
          subjectTeacherOf: stClasses
        };
      } else {
        SchoolApp.currentUser = {
          role: 'admin',
          name: 'Administrator',
          firstName: 'Administrator',
          lastName: '',
          username: SchoolApp.store.settings.adminUsername || 'admin'
        };
      }
      
      // Skip login, go directly to app
      SchoolApp.applyUserTheme();
      SchoolApp.setupEventListeners();
      SchoolApp.updateSidebarLockBadges();
      SchoolApp.updateNotificationBadge();
      SchoolApp.runAutoFeeReconciliation();
      setTimeout(function() {
        Object.keys(SchoolApp.modules).forEach(function(name) {
          var mod = SchoolApp.modules[name];
          if (mod.init) mod.init();
        });
      }, 50);
      SchoolApp.showApp();
      SchoolApp.navigate('dashboard');
      
      // Show impersonation banner
      SchoolApp.showImpersonationBanner(targetSchool.school_name, impRole);
      return; // Skip normal login flow
    }
  }

  // ---- Returning Session Check (SEC-16: Page Reload in SAME Tab ONLY) ----
  var currentSchoolId = SchoolApp.store.currentSchoolId;
  var sessionAnchorUid = (typeof sessionStorage !== 'undefined') ? sessionStorage.getItem('erp_active_session_uid') : null;
  var sessionAnchorSchoolId = (typeof sessionStorage !== 'undefined') ? sessionStorage.getItem('erp_active_school_id') : null;

  // CONDITIONS C & D: If no active session in this tab, or cross-tenant subdomain mismatch -> FAIL CLOSED
  if (!sessionAnchorUid || !sessionAnchorSchoolId || sessionAnchorSchoolId !== currentSchoolId) {
    if (sessionAnchorUid && sessionAnchorSchoolId !== currentSchoolId) {
      console.warn('[Auth Security] Cross-tenant session carry-over blocked: anchor ' + sessionAnchorSchoolId + ' !== current ' + currentSchoolId);
      if (typeof sessionStorage !== 'undefined') {
        sessionStorage.removeItem('erp_active_session_uid');
        sessionStorage.removeItem('erp_active_school_id');
        sessionStorage.removeItem('erp_active_role');
        sessionStorage.removeItem('erp_active_teacher_id');
      }
    }
    // Cleanup legacy impersonation keys and cached tenant data
    localStorage.removeItem('impersonate_school_id');
    localStorage.removeItem('impersonate_role');
    try {
      for (var k = localStorage.length - 1; k >= 0; k--) {
        var keyName = localStorage.key(k);
        if (keyName && keyName.startsWith('cached_tenant_data_')) {
          localStorage.removeItem(keyName);
        }
      }
    } catch (e) {}

    // Flush any leftover user in auth SDK from old local persistence
    if (window.auth && window.auth.currentUser) {
      try { await signOut(window.auth); } catch (e) {}
    }

    // Attach listeners and show login page
    SchoolApp.setupEventListeners();
    SchoolApp.updateSidebarLockBadges();
    SchoolApp.updateNotificationBadge();
    SchoolApp.runAutoFeeReconciliation();
    setTimeout(function() {
      Object.keys(SchoolApp.modules).forEach(function(name) {
        var mod = SchoolApp.modules[name];
        if (mod && mod.init) mod.init();
      });
    }, 50);
    SchoolApp.showLoginPage();
    return;
  }

  // Active tab anchor matches current school. Verify with Firebase Auth & school_access doc.
  var authUser = (window.auth && window.auth.currentUser) || null;
  if (!authUser && window.auth && typeof window.auth.onAuthStateChanged === 'function') {
    authUser = await new Promise(function(resolve) {
      var settled = false;
      var timer = null;
      var unsub = null;
      function done(u) {
        if (settled) return;
        settled = true;
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        if (typeof unsub === 'function') {
          try { unsub(); } catch (e) {}
          unsub = null;
        }
        resolve(u);
      }
      unsub = window.auth.onAuthStateChanged(function(u) {
        done(u);
      });
      timer = setTimeout(function() {
        done(null);
      }, 6000);
    });
  }

  // Condition C: Anchor UID must strictly match auth user UID
  if (authUser && authUser.uid === sessionAnchorUid && currentSchoolId && window.firestore && (window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db)) {
    try {
      const saDocRef = window.firestore.doc((window.SchoolApp && typeof window.SchoolApp.getDb === 'function' ? window.SchoolApp.getDb() : window.db), 'school_access', authUser.uid);
      const saSnap = await window.firestore.getDoc(saDocRef);
      if (saSnap && saSnap.exists() && saSnap.data().schoolId === currentSchoolId) {
        const saData = saSnap.data();
        const role = saData.role || 'admin';
        SchoolApp._lastAuthSuccessTimestamp = Date.now();
        SchoolApp._verifiedSchoolAccess = { uid: authUser.uid, schoolId: currentSchoolId, role: role };
        console.log('[Auth] Active verified session restored for school: ' + currentSchoolId + ' role: ' + role);
        SchoolApp.showLoader('Restoring session...');
        const tenantOk = await SchoolApp.initTenantStore(currentSchoolId, false);
        if (tenantOk) {
          if (role === 'admin') {
            SchoolApp.currentUser = {
              id: 'admin',
              firstName: 'Admin',
              lastName: 'User',
              role: 'admin'
            };
          } else {
            var teacherId = saData.teacherId || (typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('erp_active_teacher_id') : null);
            var teacherObj = teacherId ? (SchoolApp.store.teachers || []).find(function(t) { return t.id === teacherId; }) : null;
            if (!teacherId || !teacherObj) {
              console.warn('[Auth Security] Teacher session restore rejected: teacherId missing or not found in school teachers list.');
              if (typeof sessionStorage !== 'undefined') {
                sessionStorage.removeItem('erp_active_session_uid');
                sessionStorage.removeItem('erp_active_school_id');
                sessionStorage.removeItem('erp_active_role');
                sessionStorage.removeItem('erp_active_teacher_id');
              }
              SchoolApp.hideLoader();
              SchoolApp.setupEventListeners();
              SchoolApp.updateSidebarLockBadges();
              SchoolApp.updateNotificationBadge();
              SchoolApp.runAutoFeeReconciliation();
              SchoolApp.showLoginPage();
              return;
            }
            var classTeacherOf = Array.isArray(teacherObj.classTeacherOf) ? teacherObj.classTeacherOf : (teacherObj.assignedClasses && teacherObj.assignedClasses.length > 0 ? [teacherObj.assignedClasses[0]] : []);
            var subjectTeacherOf = Array.isArray(teacherObj.subjectTeacherOf) ? teacherObj.subjectTeacherOf : (teacherObj.assignedClasses || []).map(function(ac) {
              return { class: ac.class, section: ac.section, subject: teacherObj.subject || '' };
            });
            SchoolApp.currentUser = {
              id: teacherId,
              firstName: teacherObj.firstName || teacherObj.name || 'Teacher',
              lastName: teacherObj.lastName || '',
              role: 'teacher',
              email: teacherObj.email || '',
              subject: teacherObj.subject || '',
              assignedClasses: teacherObj.assignedClasses || [],
              classTeacherOf: classTeacherOf,
              subjectTeacherOf: subjectTeacherOf
            };
          }
          SchoolApp.attachAuthenticatedListeners(currentSchoolId);
          SchoolApp.applyUserTheme();
          SchoolApp.trackUsageDaily(currentSchoolId, role, { sessionRestore: true });
          SchoolApp.setupEventListeners();
          SchoolApp.updateSidebarLockBadges();
          SchoolApp.updateNotificationBadge();
          SchoolApp.runAutoFeeReconciliation();
          setTimeout(function() {
            Object.keys(SchoolApp.modules).forEach(function(name) {
              var mod = SchoolApp.modules[name];
              if (mod.init) mod.init();
            });
          }, 50);
          SchoolApp.hideLoader();
          SchoolApp.showApp();
          return;
        }
        SchoolApp.hideLoader();
      }
    } catch (sessionErr) {
      console.warn('[Auth] Session check failed or unauthorized:', sessionErr.message);
      SchoolApp.hideLoader();
    }
  }

  // If returning session checks failed: clear tab session and fail closed
  if (typeof sessionStorage !== 'undefined') {
    sessionStorage.removeItem('erp_active_session_uid');
    sessionStorage.removeItem('erp_active_school_id');
    sessionStorage.removeItem('erp_active_role');
    sessionStorage.removeItem('erp_active_teacher_id');
  }
  if (window.auth && window.auth.currentUser) {
    try { await signOut(window.auth); } catch (e) {}
  }

  // Setup event listeners
  SchoolApp.setupEventListeners();

  // Update sidebar lock badges on startup
  SchoolApp.updateSidebarLockBadges();

  // Update notification badge on load
  SchoolApp.updateNotificationBadge();

  // Securely run auto-fee reconciliation on app startup
  SchoolApp.runAutoFeeReconciliation();

  // Initialize registered modules
  setTimeout(function() {
    Object.keys(SchoolApp.modules).forEach(function(name) {
      var mod = SchoolApp.modules[name];
      if (mod.init) mod.init();
    });
  }, 50);

  // Show login page
  SchoolApp.showLoginPage();
});

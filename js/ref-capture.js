(function () {
  'use strict';

  var STORAGE_KEY = 'pitthu_ref';
  var TTL_MS = 60 * 86400 * 1000;

  function sanitizeRefCode(raw) {
    if (!raw || typeof raw !== 'string') return '';
    return raw.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 24);
  }

  function captureReferralFromUrl() {
    try {
      var search = (typeof window !== 'undefined' && window.location) ? window.location.search : '';
      if (!search) return '';
      var params = new URLSearchParams(search);
      var code = sanitizeRefCode(params.get('ref') || '');
      if (code) {
        try {
          window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ code: code, ts: Date.now() }));
        } catch (_) {}
        return code;
      }
    } catch (_) {}
    return '';
  }

  function getStoredReferralCode() {
    var fromUrl = captureReferralFromUrl();
    if (fromUrl) return fromUrl;
    try {
      var raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return '';
      var parsed = JSON.parse(raw);
      if (!parsed || !parsed.code) return '';
      var age = Date.now() - Number(parsed.ts || 0);
      if (isNaN(age) || age < 0 || age > TTL_MS) {
        try { window.localStorage.removeItem(STORAGE_KEY); } catch (_) {}
        return '';
      }
      return sanitizeRefCode(parsed.code);
    } catch (_) {
      return '';
    }
  }

  captureReferralFromUrl();
  if (typeof window !== 'undefined') {
    window.captureReferralFromUrl = captureReferralFromUrl;
    window.getStoredReferralCode = getStoredReferralCode;
  }
  if (typeof module === 'object' && module.exports) {
    module.exports = {
      STORAGE_KEY: STORAGE_KEY,
      TTL_MS: TTL_MS,
      sanitizeRefCode: sanitizeRefCode,
      captureReferralFromUrl: captureReferralFromUrl,
      getStoredReferralCode: getStoredReferralCode
    };
  }
})();

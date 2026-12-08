/**
 * js/marketing-tracking.js
 * Shared Marketing Analytics, Consent Mode v2 & Conversion Tracking
 * Public marketing pages ONLY (never ERP app subdomains, /super-admin*, or /parents*).
 */
(function () {
  'use strict';

  // ── Marketing Tag Configuration (leave optional IDs empty to keep disabled) ──
  const MARKETING_TRACKING_CONFIG = {
    GA4_ID: 'G-E76LHV2WTZ',
    META_PIXEL_ID: '',
    GOOGLE_ADS_ID: '',
    GOOGLE_ADS_LABELS: {
      demo_form_submit: '',
      services_quote_submit: '',
      register_start: '',
      register_complete: ''
    }
  };

  function getActiveConfig() {
    var override = (typeof window !== 'undefined' && window.__MARKETING_CONFIG_OVERRIDE__) || null;
    if (!override || typeof override !== 'object') return MARKETING_TRACKING_CONFIG;
    return {
      GA4_ID: typeof override.GA4_ID === 'string' ? override.GA4_ID : MARKETING_TRACKING_CONFIG.GA4_ID,
      META_PIXEL_ID: typeof override.META_PIXEL_ID === 'string' ? override.META_PIXEL_ID : MARKETING_TRACKING_CONFIG.META_PIXEL_ID,
      GOOGLE_ADS_ID: typeof override.GOOGLE_ADS_ID === 'string' ? override.GOOGLE_ADS_ID : MARKETING_TRACKING_CONFIG.GOOGLE_ADS_ID,
      GOOGLE_ADS_LABELS: Object.assign({}, MARKETING_TRACKING_CONFIG.GOOGLE_ADS_LABELS, override.GOOGLE_ADS_LABELS || {})
    };
  }

  var CONSENT_STORAGE_KEY = 'cs_cookie_consent_v1';

  // ── Scope & Host Exclusion Guard ──
  function shouldEnableTracking() {
    try {
      if (typeof window === 'undefined' || !window.location) return false;
      var host = String(window.location.hostname || '').toLowerCase();
      var path = String(window.location.pathname || '/').toLowerCase();
      var search = String(window.location.search || '');

      // Never run on ERP / parent / super-admin shells or emulator parameter sessions
      if (/^\/(?:super-admin|parents|index\.html)(?:$|[/?#.])/.test(path)) return false;
      if (/[?&](?:test_subdomain|emulator_port|auth_emulator_port|storage_emulator_port)=/i.test(search)) return false;

      // School subdomains (*.ctrlshifts.in other than apex/www) must never load marketing tags
      if (host.endsWith('.ctrlshifts.in') && host !== 'www.ctrlshifts.in') return false;

      // Localhost / 127.0.0.1 excluded unless explicitly enabled for Playwright verification
      var isLocal = host === 'localhost' || host === '127.0.0.1' || host === '::1';
      if (isLocal) {
        var allowLocalTest = (window.__FORCE_MARKETING_TRACKING__ === true) || /[?&]test_marketing=1\b/.test(search);
        if (!allowLocalTest) return false;
      }

      return true;
    } catch (_) {
      return false;
    }
  }

  function readConsentChoice() {
    try {
      var val = window.localStorage.getItem(CONSENT_STORAGE_KEY);
      if (val === 'granted' || val === 'denied') return val;
    } catch (_) {}
    return '';
  }

  function saveConsentChoice(choice) {
    try {
      window.localStorage.setItem(CONSENT_STORAGE_KEY, choice);
    } catch (_) {}
  }

  function getSourcePage() {
    try {
      var p = String(window.location.pathname || '/').toLowerCase();
      if (p === '/' || p.indexOf('landing') !== -1) return 'landing';
      if (p.indexOf('services') !== -1) return 'services';
      if (p.indexOf('register') !== -1) return 'register';
      if (p.indexOf('about') !== -1) return 'about';
      if (p.indexOf('case-study') !== -1) return 'case_study';
      if (p.indexOf('privacy') !== -1) return 'privacy';
      if (p.indexOf('terms') !== -1) return 'terms';
      if (p.indexOf('404') !== -1) return '404';
      return p.replace(/^\/+|\/+$/g, '').slice(0, 32) || 'other';
    } catch (_) {
      return 'unknown';
    }
  }

  // Strict PII sanitizer: strips @, 10+ digit sequences, and caps length
  function sanitizeParamValue(val, maxLen) {
    if (typeof val === 'boolean') return val;
    if (typeof val === 'number') return isFinite(val) ? val : 0;
    var s = String(val == null ? '' : val).trim();
    if (!s) return '';
    if (s.indexOf('@') !== -1) return '[redacted]';
    if (/\d{10,}/.test(s.replace(/[\s()-]/g, ''))) return '[redacted]';
    return s.slice(0, maxLen || 60);
  }

  var EVENT_PARAM_ALLOWLIST = {
    demo_form_submit: ['source_page', 'has_ref'],
    services_quote_submit: ['service_type', 'budget_range'],
    register_start: ['plan_requested', 'has_ref'],
    register_complete: ['plan_requested', 'has_ref'],
    partner_ref_landing: ['ref_code'],
    click_whatsapp: ['source_page'],
    click_call: ['source_page'],
    click_email: ['source_page'],
    cta_click: ['cta', 'source_page']
  };

  function buildSafeParams(eventName, rawParams) {
    var allowedKeys = EVENT_PARAM_ALLOWLIST[eventName];
    if (!allowedKeys) return null;
    var out = {};
    var src = rawParams && typeof rawParams === 'object' ? rawParams : {};
    for (var i = 0; i < allowedKeys.length; i++) {
      var k = allowedKeys[i];
      if (src[k] !== undefined && src[k] !== null) {
        out[k] = sanitizeParamValue(src[k], k === 'ref_code' ? 24 : 60);
      }
    }
    return out;
  }

  // Expose safe no-op API when excluded (so callers on excluded pages/hosts stay safe)
  if (!shouldEnableTracking()) {
    window.PitthuTracking = {
      enabled: false,
      acceptConsent: function () {},
      denyConsent: function () {},
      openCookieSettings: function () {},
      getConsentState: function () { return 'excluded'; },
      trackEvent: function () { return false; },
      getConfig: getActiveConfig
    };
    return;
  }

  // ── Tracking Active ──
  var cfg = getActiveConfig();
  var initialChoice = readConsentChoice();
  var consentGranted = initialChoice === 'granted';
  var gaScriptLoaded = false;
  var adsConfigured = false;
  var metaScriptLoaded = false;
  var recordedEvents = [];

  window.dataLayer = window.dataLayer || [];
  function gtag() {
    window.dataLayer.push(arguments);
  }
  if (typeof window.gtag !== 'function') {
    window.gtag = gtag;
  }

  // Set Google Consent Mode v2 default BEFORE any gtag('js') / gtag('config')
  var initialConsentStatus = consentGranted ? 'granted' : 'denied';
  gtag('consent', 'default', {
    analytics_storage: initialConsentStatus,
    ad_storage: initialConsentStatus,
    ad_user_data: initialConsentStatus,
    ad_personalization: initialConsentStatus
  });

  function loadGa4() {
    try {
      if (gaScriptLoaded || !cfg.GA4_ID) return;
      gaScriptLoaded = true;
      gtag('js', new Date());
      gtag('config', cfg.GA4_ID, { anonymize_ip: true });
      var s = document.createElement('script');
      s.async = true;
      s.src = 'https://www.googletagmanager.com/gtag/js?id=' + encodeURIComponent(cfg.GA4_ID);
      (document.head || document.documentElement).appendChild(s);
    } catch (_) {}
  }

  function enablePaidAdTags() {
    try {
      if (!consentGranted) return;
      if (cfg.GOOGLE_ADS_ID && !adsConfigured) {
        adsConfigured = true;
        if (!gaScriptLoaded && !cfg.GA4_ID) {
          gtag('js', new Date());
          var as = document.createElement('script');
          as.async = true;
          as.src = 'https://www.googletagmanager.com/gtag/js?id=' + encodeURIComponent(cfg.GOOGLE_ADS_ID);
          (document.head || document.documentElement).appendChild(as);
        }
        gtag('config', cfg.GOOGLE_ADS_ID);
      }
      if (cfg.META_PIXEL_ID && !metaScriptLoaded) {
        metaScriptLoaded = true;
        /* eslint-disable */
        !function (f, b, e, v, n, t, s) {
          if (f.fbq) return; n = f.fbq = function () {
            n.callMethod ? n.callMethod.apply(n, arguments) : n.queue.push(arguments);
          };
          if (!f._fbq) f._fbq = n; n.push = n; n.loaded = !0; n.version = '2.0';
          n.queue = []; t = b.createElement(e); t.async = !0;
          t.src = v; s = b.getElementsByTagName(e)[0];
          s.parentNode.insertBefore(t, s);
        }(window, document, 'script', 'https://connect.facebook.net/en_US/fbevents.js');
        /* eslint-enable */
        window.fbq('init', cfg.META_PIXEL_ID);
        window.fbq('track', 'PageView');
      }
    } catch (_) {}
  }

  loadGa4();
  if (consentGranted) {
    enablePaidAdTags();
  }

  function hideBanner() {
    var b = document.getElementById('cs-cookie-banner');
    if (b) b.remove();
  }

  function acceptConsent() {
    saveConsentChoice('granted');
    consentGranted = true;
    try {
      gtag('consent', 'update', {
        analytics_storage: 'granted',
        ad_storage: 'granted',
        ad_user_data: 'granted',
        ad_personalization: 'granted'
      });
    } catch (_) {}
    enablePaidAdTags();
    hideBanner();
  }

  function denyConsent() {
    saveConsentChoice('denied');
    consentGranted = false;
    try {
      gtag('consent', 'update', {
        analytics_storage: 'denied',
        ad_storage: 'denied',
        ad_user_data: 'denied',
        ad_personalization: 'denied'
      });
    } catch (_) {}
    hideBanner();
  }

  function showConsentBanner() {
    try {
      if (document.getElementById('cs-cookie-banner')) return;
      var isSmall = window.innerWidth <= 600;
      var wrap = document.createElement('div');
      wrap.id = 'cs-cookie-banner';
      wrap.setAttribute('role', 'dialog');
      wrap.setAttribute('aria-label', 'Cookie consent');
      wrap.style.cssText =
        'position:fixed;left:' + (isSmall ? '12px' : '16px') + ';right:' + (isSmall ? '12px' : '16px') +
        ';bottom:' + (isSmall ? '72px' : '16px') + ';max-width:560px;margin:0 auto;z-index:190;' +
        'background:#0A1638;color:#F8FAFC;border:1px solid rgba(143,190,255,.28);border-radius:16px;' +
        'padding:' + (isSmall ? '12px 14px' : '14px 16px') + ';box-shadow:0 18px 44px -10px rgba(6,18,51,.55);' +
        'display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap;' +
        'font-family:"Plus Jakarta Sans",Inter,system-ui,-apple-system,sans-serif;font-size:13.5px;line-height:1.45;';
      wrap.innerHTML =
        '<p style="margin:0;color:#E2E8F0;flex:1 1 240px;">We use cookies to understand visits and improve our ads. ' +
          '<a href="/privacy.html" style="color:#8FBEFF;text-decoration:underline;font-weight:600;">Privacy</a></p>' +
        '<div style="display:flex;align-items:center;gap:8px;flex-shrink:0;">' +
          '<button type="button" id="cs-consent-deny" style="border:1px solid rgba(255,255,255,.22);border-radius:10px;padding:8px 13px;font:600 13px/1 inherit;cursor:pointer;white-space:nowrap;background:rgba(255,255,255,.1);color:#E2E8F0;">Only necessary</button>' +
          '<button type="button" id="cs-consent-accept" style="border:0;border-radius:10px;padding:8px 13px;font:600 13px/1 inherit;cursor:pointer;white-space:nowrap;background:#0A66F0;color:#fff;">Accept</button>' +
        '</div>';
      document.body.appendChild(wrap);
      var acceptBtn = document.getElementById('cs-consent-accept');
      var denyBtn = document.getElementById('cs-consent-deny');
      if (acceptBtn) acceptBtn.addEventListener('click', acceptConsent);
      if (denyBtn) denyBtn.addEventListener('click', denyConsent);
    } catch (_) {}
  }

  function ensureFooterCookieLink() {
    try {
      if (document.querySelector('[data-cookie-settings]')) return;
      var list = document.querySelector('footer .fl, footer .footer-links, footer .cr, footer');
      if (!list) return;
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cs-cookie-settings-btn';
      btn.setAttribute('data-cookie-settings', 'true');
      btn.textContent = 'Cookie settings';
      if (list.tagName === 'UL') {
        var li = document.createElement('li');
        li.appendChild(btn);
        list.appendChild(li);
      } else {
        btn.style.marginLeft = '12px';
        list.appendChild(btn);
      }
    } catch (_) {}
  }

  function trackEvent(eventName, rawParams) {
    try {
      var safeParams = buildSafeParams(eventName, rawParams);
      if (!safeParams) return false;
      recordedEvents.push({ name: eventName, params: safeParams, ts: Date.now() });

      try {
        gtag('event', eventName, safeParams);
      } catch (_) {}

      if (consentGranted && cfg.GOOGLE_ADS_ID) {
        var label = cfg.GOOGLE_ADS_LABELS && cfg.GOOGLE_ADS_LABELS[eventName];
        if (label) {
          try {
            gtag('event', 'conversion', { send_to: cfg.GOOGLE_ADS_ID + '/' + label });
          } catch (_) {}
        }
      }

      if (consentGranted && cfg.META_PIXEL_ID && typeof window.fbq === 'function') {
        try {
          if (eventName === 'demo_form_submit' || eventName === 'services_quote_submit' || eventName === 'register_complete') {
            var contentLabel = safeParams.service_type || safeParams.plan_requested || 'demo';
            window.fbq('track', 'Lead', { content_name: contentLabel });
          } else if (eventName === 'register_start') {
            window.fbq('track', 'StartTrial', { content_name: safeParams.plan_requested || 'starter' });
          }
        } catch (_) {}
      }
      return true;
    } catch (_) {
      return false;
    }
  }

  // Track URL ?ref once on initial landing if present and valid format
  function checkPartnerRefLanding() {
    try {
      var search = window.location.search || '';
      if (!search) return;
      var params = new URLSearchParams(search);
      var raw = (params.get('ref') || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 24);
      if (raw) {
        trackEvent('partner_ref_landing', { ref_code: raw });
      }
    } catch (_) {}
  }

  // Global delegated click listeners (Cookie settings + contact links + main CTAs)
  document.addEventListener('click', function (e) {
    try {
      var target = e.target && e.target.closest ? e.target : null;
      if (!target) return;

      var cookieTrigger = target.closest('[data-cookie-settings]');
      if (cookieTrigger) {
        e.preventDefault();
        showConsentBanner();
        return;
      }

      var link = target.closest('a, button');
      if (!link) return;
      var href = link.getAttribute('href') || '';
      var srcPage = getSourcePage();

      if (href.indexOf('wa.me/') !== -1) {
        trackEvent('click_whatsapp', { source_page: srcPage });
        return;
      }
      if (href.indexOf('tel:') === 0) {
        trackEvent('click_call', { source_page: srcPage });
        return;
      }
      if (href.indexOf('mailto:') === 0) {
        trackEvent('click_email', { source_page: srcPage });
        return;
      }

      var ctaName = link.getAttribute('data-track-cta');
      if (ctaName) {
        trackEvent('cta_click', { cta: ctaName, source_page: srcPage });
      }
    } catch (_) {}
  });

  function onDomReady() {
    ensureFooterCookieLink();
    if (!initialChoice) {
      showConsentBanner();
    }
  }

  checkPartnerRefLanding();
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', onDomReady);
  } else {
    onDomReady();
  }

  window.PitthuTracking = {
    enabled: true,
    acceptConsent: acceptConsent,
    denyConsent: denyConsent,
    openCookieSettings: showConsentBanner,
    getConsentState: function () { return consentGranted ? 'granted' : 'denied'; },
    trackEvent: trackEvent,
    getConfig: getActiveConfig,
    getRecordedEvents: function () { return recordedEvents.slice(); }
  };
})();

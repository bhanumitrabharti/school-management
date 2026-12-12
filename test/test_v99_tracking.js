'use strict';

if (!process.env.FIRESTORE_EMULATOR_HOST) {
  console.error('\n❌ FATAL: Refusing to run test/test_v99_tracking.js without FIRESTORE_EMULATOR_HOST!');
  process.exit(1);
}

const { chromium } = require('playwright');
const express = require('express');
const http = require('http');
const path = require('path');
const fs = require('fs');
const assert = require('assert');

const ROOT = path.resolve(__dirname, '..');
const TEST_PORT = 3494;
const SCREENSHOT_DIR = process.env.SCREENSHOT_DIR || '';

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`  ✔ PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ✖ FAIL: ${name}`);
    console.error(`     ${err && err.stack ? err.stack : err}`);
    failed++;
  }
}

async function capture(page, filename) {
  if (!SCREENSHOT_DIR) return;
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, filename), fullPage: false });
}

function assertNoPii(evs, contextLabel) {
  const payload = (evs || []).map(e => ({ name: e.name, params: e.params || {} }));
  const s = JSON.stringify(payload);
  assert.ok(!s.includes('@'), `PII leak (@) detected in ${contextLabel}: ${s}`);
  assert.ok(!/\b\d{10,}\b/.test(s), `PII leak (10+ digit number) detected in ${contextLabel}: ${s}`);
  for (const forbidden of ['Vikram Das', 'Rohan Kapoor', 'Shanti Hardware', 'Delhi Public']) {
    assert.ok(!s.toLowerCase().includes(forbidden.toLowerCase()), `PII leak (${forbidden}) in ${contextLabel}: ${s}`);
  }
}

function startServer() {
  const app = express();
  app.use(express.json());
  app.use(express.static(ROOT));
  app.all('/api/notify-lead', (req, res) => res.status(200).json({ success: true }));
  app.all('/api/subdomain-check', (req, res) => res.status(200).json({ available: true }));
  app.all('/api/registration-start', (req, res) => res.status(200).json({ success: true, regId: 'reg_v99_test', maskedEmail: 'r***@school.in' }));
  app.all('/api/registration-verify-otp', (req, res) => res.status(200).json({ success: true }));
  app.all('/api/registration-provision', (req, res) => res.status(200).json({
    success: true,
    erpUrl: 'https://v99demo.ctrlshifts.in',
    adminUsername: 'admin'
  }));
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(TEST_PORT, '127.0.0.1', () => resolve(server));
  });
}

(async () => {
  console.log('================================================================');
  console.log('   v99 MARKETING ANALYTICS, CONSENT MODE v2 & EVENTS SUITE');
  console.log('================================================================');

  const server = await startServer();
  const browser = await chromium.launch({ headless: true });

  try {
    console.log('\n=== 1. Strict Exclusion of ERP App, Parent Portal & Super Admin ===');

    await test('1.1: Static HTML confirms ZERO analytics/ad snippets on index.html, parents.html, super-admin.html and shared script on all 8 marketing pages', async () => {
      for (const nonMarketing of ['index.html', 'parents.html', 'super-admin.html']) {
        const html = fs.readFileSync(path.join(ROOT, nonMarketing), 'utf8');
        assert.ok(!html.includes('googletagmanager'), `${nonMarketing} must NOT reference googletagmanager`);
        assert.ok(!html.includes('G-E76LHV2WTZ'), `${nonMarketing} must NOT contain GA4 ID`);
        assert.ok(!html.includes('marketing-tracking.js'), `${nonMarketing} must NOT load marketing-tracking.js`);
        assert.ok(!html.includes('fbevents.js'), `${nonMarketing} must NOT contain Meta Pixel`);
      }
      const curVer = JSON.parse(fs.readFileSync(path.join(ROOT, 'version.json'), 'utf8')).version;
      const marketingPages = ['landing.html', 'services.html', 'register.html', 'about.html', 'case-study.html', 'privacy.html', 'terms.html', '404.html'];
      for (const mp of marketingPages) {
        const html = fs.readFileSync(path.join(ROOT, mp), 'utf8');
        assert.ok(html.includes(`js/marketing-tracking.js?v=${curVer}`), `${mp} must load js/marketing-tracking.js?v=${curVer}`);
        assert.ok(!html.includes('googletagmanager.com/gtag/js'), `${mp} must NOT have separate inline gtag snippet`);
      }
    });

    await test('1.2: index.html (school subdomain), parents.html, super-admin.html make ZERO network requests to GA/Meta/Ads/DoubleClick', async () => {
      const blockedRe = /googletagmanager|google-analytics|analytics\.google\.com|connect\.facebook\.net|facebook\.com|doubleclick\.net|googleadservices/i;
      for (const targetUrl of [
        `http://127.0.0.1:${TEST_PORT}/index.html?test_subdomain=greenwood`,
        `http://127.0.0.1:${TEST_PORT}/parents.html`,
        `http://127.0.0.1:${TEST_PORT}/super-admin.html`
      ]) {
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
        const page = await ctx.newPage();
        const trackerReqs = [];
        page.on('request', req => {
          if (blockedRe.test(req.url())) trackerReqs.push(req.url());
        });
        await page.goto(targetUrl, { waitUntil: 'networkidle', timeout: 30000 }).catch(() => {});
        await page.waitForTimeout(500);
        assert.strictEqual(trackerReqs.length, 0, `Unexpected tracker requests on ${targetUrl}: ${trackerReqs.join(', ')}`);
        await ctx.close();
      }
    });

    await test('1.3: Default localhost without test_marketing=1 AND simulated school subdomain *.ctrlshifts.in stay excluded', async () => {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
      const page = await ctx.newPage();
      const trackerReqs = [];
      page.on('request', req => {
        if (/googletagmanager|google-analytics/i.test(req.url())) trackerReqs.push(req.url());
      });
      await page.goto(`http://127.0.0.1:${TEST_PORT}/landing.html`, { waitUntil: 'networkidle' });
      const trackingEnabled = await page.evaluate(() => window.PitthuTracking && window.PitthuTracking.enabled);
      assert.strictEqual(trackingEnabled, false, 'Default localhost must keep tracking disabled');
      assert.strictEqual(trackerReqs.length, 0, 'No GA requests allowed on plain localhost');
      await ctx.close();

      // Simulate school subdomain greenwood.ctrlshifts.in via host override in routed page
      const ctxSub = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
      const pSub = await ctxSub.newPage();
      const subReqs = [];
      pSub.on('request', req => {
        if (/googletagmanager|google-analytics|marketing-tracking/i.test(req.url())) subReqs.push(req.url());
      });
      await pSub.goto(`http://127.0.0.1:${TEST_PORT}/index.html?test_subdomain=greenwood&test_marketing=1`, { waitUntil: 'domcontentloaded' });
      await pSub.waitForTimeout(400);
      assert.ok(!subReqs.some(u => /googletagmanager|google-analytics/i.test(u)), 'ERP index.html never loads GA even if test_marketing=1');
      await ctxSub.close();
    });

    console.log('\n=== 2. Consent Mode v2, Cookie Banner, Privacy Page & Empty Paid IDs ===');

    await test('2.1: Marketing pages initialize Consent Mode v2 denied first, support Accept / Only necessary & footer Cookie settings, zero Meta/Ads with empty IDs', async () => {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
      const page = await ctx.newPage();
      const adOrMetaReqs = [];
      const gaScriptReqs = [];
      page.on('request', req => {
        const u = req.url();
        if (/googletagmanager\.com\/gtag\/js/i.test(u)) gaScriptReqs.push(u);
        if (/connect\.facebook\.net|doubleclick\.net|googleadservices/i.test(u)) adOrMetaReqs.push(u);
      });

      await page.goto(`http://127.0.0.1:${TEST_PORT}/landing.html?test_marketing=1`, { waitUntil: 'networkidle' });
      await page.waitForSelector('#cs-cookie-banner', { timeout: 10000 });
      await capture(page, 'v99_consent_banner_desktop.png');

      const initState = await page.evaluate(() => {
        const dl = (window.dataLayer || []).map(a => Array.from(a));
        const defIdx = dl.findIndex(item => item[0] === 'consent' && item[1] === 'default');
        const cfgIdx = dl.findIndex(item => item[0] === 'config' && item[1] === 'G-E76LHV2WTZ');
        return {
          bannerText: document.getElementById('cs-cookie-banner').innerText,
          defIdx,
          cfgIdx,
          defPayload: defIdx >= 0 ? dl[defIdx][2] : null,
          consentState: window.PitthuTracking.getConsentState(),
          stored: localStorage.getItem('cs_cookie_consent_v1')
        };
      });

      assert.ok(gaScriptReqs.length >= 1, 'GA4 gtag script should load in consent-denied mode on marketing page');
      assert.strictEqual(adOrMetaReqs.length, 0, 'With empty META/ADS IDs, ZERO Meta/Ads requests allowed');
      assert.ok(initState.bannerText.includes('We use cookies to understand visits and improve our ads.'), 'Unexpected banner text');
      assert.ok(initState.defIdx >= 0 && initState.cfgIdx > initState.defIdx, 'Consent default must precede gtag config');
      assert.strictEqual(initState.defPayload.analytics_storage, 'denied');
      assert.strictEqual(initState.defPayload.ad_storage, 'denied');
      assert.strictEqual(initState.defPayload.ad_user_data, 'denied');
      assert.strictEqual(initState.defPayload.ad_personalization, 'denied');
      assert.strictEqual(initState.consentState, 'denied');
      assert.strictEqual(initState.stored, null);

      // Click Only necessary
      await page.click('#cs-consent-deny');
      await page.waitForFunction(() => !document.getElementById('cs-cookie-banner'));
      const afterDeny = await page.evaluate(() => ({
        stored: localStorage.getItem('cs_cookie_consent_v1'),
        state: window.PitthuTracking.getConsentState(),
        updates: (window.dataLayer || []).map(a => Array.from(a)).filter(x => x[0] === 'consent' && x[1] === 'update')
      }));
      assert.strictEqual(afterDeny.stored, 'denied');
      assert.strictEqual(afterDeny.state, 'denied');
      assert.strictEqual(afterDeny.updates[afterDeny.updates.length - 1][2].analytics_storage, 'denied');

      // Re-open via footer "Cookie settings" and click Accept
      await page.locator('[data-cookie-settings]').first().click();
      await page.waitForSelector('#cs-cookie-banner');
      await page.click('#cs-consent-accept');
      await page.waitForFunction(() => !document.getElementById('cs-cookie-banner'));
      const afterAccept = await page.evaluate(() => ({
        stored: localStorage.getItem('cs_cookie_consent_v1'),
        state: window.PitthuTracking.getConsentState(),
        updates: (window.dataLayer || []).map(a => Array.from(a)).filter(x => x[0] === 'consent' && x[1] === 'update')
      }));
      assert.strictEqual(afterAccept.stored, 'granted');
      assert.strictEqual(afterAccept.state, 'granted');
      assert.strictEqual(afterAccept.updates[afterAccept.updates.length - 1][2].analytics_storage, 'granted');
      assert.strictEqual(afterAccept.updates[afterAccept.updates.length - 1][2].ad_storage, 'granted');
      assert.strictEqual(adOrMetaReqs.length, 0, 'Empty META/ADS IDs must still load zero ad/pixel scripts after Accept');

      // Capture mobile consent banner screenshot + verify privacy.html analytics section
      const ctxMob = await browser.newContext({ viewport: { width: 375, height: 812 }, serviceWorkers: 'block' });
      const pMob = await ctxMob.newPage();
      await pMob.goto(`http://127.0.0.1:${TEST_PORT}/services.html?test_marketing=1`, { waitUntil: 'networkidle' });
      await pMob.waitForSelector('#cs-cookie-banner', { timeout: 10000 });
      await capture(pMob, 'v99_consent_banner_mobile.png');
      await pMob.goto(`http://127.0.0.1:${TEST_PORT}/privacy.html?test_marketing=1`, { waitUntil: 'domcontentloaded' });
      const privText = await pMob.locator('main').innerText();
      assert.ok(privText.includes('Analytics and Advertising Cookies'), 'privacy.html missing Analytics & Cookies section');
      await ctxMob.close();
      await ctx.close();
    });

    console.log('\n=== 3. Conversion Events, Zero PII & Adblocker Resilience ===');

    await test('3.1: Landing demo form succeeds under blocked GA, fires demo_form_submit + partner_ref_landing + contact/CTA clicks with ZERO PII', async () => {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
      const page = await ctx.newPage();
      await page.route(/googletagmanager|google-analytics/i, r => r.abort());
      await page.route('https://ctrl-shift-solutions.firestore.googleapis.com/**', r => r.abort());
      // Intercept Firestore REST/WebChannel on demo_requests or run compat against emulator via addInitScript
      await page.goto(`http://127.0.0.1:${TEST_PORT}/landing.html?test_marketing=1&ref=PARTNER99&emu=1`, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => !!(window.PitthuTracking && window.PitthuTracking.enabled), null, { timeout: 10000 });

      // Verify partner_ref_landing fired once automatically
      const initEvs = await page.evaluate(() => window.PitthuTracking.getRecordedEvents());
      const refEvs = initEvs.filter(e => e.name === 'partner_ref_landing');
      assert.strictEqual(refEvs.length, 1, 'partner_ref_landing must fire once');
      assert.strictEqual(refEvs[0].params.ref_code, 'PARTNER99');

      // Click main CTA + WhatsApp / Call / Email links (intercept navigation to stay on page)
      await page.evaluate(() => {
        document.querySelectorAll('a[href*="wa.me/"], a[href^="tel:"], a[href^="mailto:"], a[href="services.html"]').forEach(a => {
          a.addEventListener('click', e => e.preventDefault());
        });
      });
      await page.click('#services a[href="services.html"]');
      await page.click('.fab');
      await page.click('#demo a[href^="tel:"]');
      await page.click('#demo a[href^="mailto:"]');

      // Fill & submit Demo form with realistic PII to prove ZERO PII reaches events
      await page.fill('#form input[name="school"]', 'Delhi Public Test Academy');
      await page.fill('#form input[name="name"]', 'Vikram Das');
      await page.fill('#form input[name="phone"]', '9876543210');
      await page.click('#form button[type="submit"]');
      await page.waitForSelector('#fnote .fnote', { timeout: 15000 });
      const noteText = await page.locator('#fnote').innerText();
      assert.ok(noteText.includes('Request received'), `Expected landing form success under blocked GA, got: ${noteText}`);

      const evs = await page.evaluate(() => window.PitthuTracking.getRecordedEvents());
      const demoEvs = evs.filter(e => e.name === 'demo_form_submit');
      assert.strictEqual(demoEvs.length, 1, 'demo_form_submit must fire once after submit success');
      assert.deepStrictEqual(demoEvs[0].params, { source_page: 'landing', has_ref: true });
      assert.strictEqual(evs.filter(e => e.name === 'cta_click').length, 1);
      assert.strictEqual(evs.filter(e => e.name === 'click_whatsapp').length, 1);
      assert.strictEqual(evs.filter(e => e.name === 'click_call').length, 1);
      assert.strictEqual(evs.filter(e => e.name === 'click_email').length, 1);
      assertNoPii(evs, 'landing events');
      await ctx.close();
    });

    await test('3.2: Services quote form fires services_quote_submit cleanly without PII when GA blocked', async () => {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
      const page = await ctx.newPage();
      await page.route(/googletagmanager|google-analytics/i, r => r.abort());

      await page.goto(`http://127.0.0.1:${TEST_PORT}/services.html?test_marketing=1&emu=1`, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => !!(window.PitthuTracking && window.PitthuTracking.enabled));

      await page.fill('#quoteForm input[name="school"]', 'Shanti Hardware');
      await page.fill('#quoteForm input[name="name"]', 'Vikram Das');
      await page.fill('#quoteForm input[name="phone"]', '9876501234');
      await page.fill('#quoteForm input[name="email"]', 'vikram@shantihw.in');
      await page.selectOption('#serviceTypeSelect', 'Website Development');
      await page.selectOption('#budgetRangeSelect', '₹15,000 – ₹35,000');
      await page.click('#quoteForm button[type="submit"]');
      await page.waitForSelector('#qnote .fnote.ok', { timeout: 15000 });

      const evs = await page.evaluate(() => window.PitthuTracking.getRecordedEvents());
      const svcEvs = evs.filter(e => e.name === 'services_quote_submit');
      assert.strictEqual(svcEvs.length, 1);
      assert.deepStrictEqual(svcEvs[0].params, {
        service_type: 'Website Development',
        budget_range: '₹15,000 – ₹35,000'
      });
      assertNoPii(evs, 'services events');
      await ctx.close();
    });

    await test('3.3: register.html fires register_start after /api/registration-start and register_complete after /api/registration-provision (no PII)', async () => {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
      const page = await ctx.newPage();
      await page.route(/googletagmanager|google-analytics/i, r => r.abort());

      await page.goto(`http://127.0.0.1:${TEST_PORT}/register.html?plan=growth&ref=BK01&test_marketing=1`, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => !!(window.PitthuTracking && window.PitthuTracking.enabled));

      // Step 1
      await page.fill('#schoolName', 'V99 Test Academy');
      await page.fill('#city', 'Bokaro');
      await page.selectOption('#state', 'Jharkhand');
      await page.fill('#subdomain', 'v99demo');
      await page.waitForSelector('.subdomain-feedback.ok', { timeout: 10000 });
      await page.click('#btn-to-step-2');
      await page.waitForSelector('#step-2-form:not(.hidden)');

      // Step 2
      await page.fill('#adminName', 'Rohan Kapoor');
      await page.fill('#adminEmail', 'rohan@school.in');
      await page.fill('#adminPhone', '9876543219');
      await page.fill('#adminUsername', 'rohanadmin');
      await page.fill('#adminPassword', 'Pass@12345');
      await page.fill('#adminConfirmPassword', 'Pass@12345');
      await page.check('#agreeTerms');
      await page.click('#btn-submit-step-2');
      await page.waitForSelector('#step-3-form:not(.hidden)', { timeout: 10000 });

      const midEvs = await page.evaluate(() => window.PitthuTracking.getRecordedEvents());
      const startEvs = midEvs.filter(e => e.name === 'register_start');
      assert.strictEqual(startEvs.length, 1, 'register_start must fire once on step 2 start success');
      assert.deepStrictEqual(startEvs[0].params, { plan_requested: 'growth', has_ref: true });

      // Step 3 OTP -> provision
      const digits = await page.locator('.otp-digit').all();
      for (let i = 0; i < 6; i++) await digits[i].fill(String(i + 1));
      await page.click('#btn-verify-otp');
      await page.waitForSelector('#step-4-success:not(.hidden)', { timeout: 10000 });

      const finalEvs = await page.evaluate(() => window.PitthuTracking.getRecordedEvents());
      const compEvs = finalEvs.filter(e => e.name === 'register_complete');
      assert.strictEqual(compEvs.length, 1, 'register_complete must fire once after provision success');
      assert.deepStrictEqual(compEvs[0].params, { plan_requested: 'growth', has_ref: true });
      assertNoPii(finalEvs, 'register events');
      await ctx.close();
    });

    await test('3.4: Optional Meta Pixel & Google Ads fire Lead/StartTrial and Ads conversion ONLY when IDs configured and consent granted', async () => {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
      const page = await ctx.newPage();
      await page.route(/googletagmanager|connect\.facebook\.net/i, r => r.fulfill({ status: 200, contentType: 'application/javascript', body: '' }));
      await page.addInitScript(() => {
        window.__MARKETING_CONFIG_OVERRIDE__ = {
          GA4_ID: 'G-E76LHV2WTZ',
          META_PIXEL_ID: '999888777666',
          GOOGLE_ADS_ID: 'AW-111222333',
          GOOGLE_ADS_LABELS: {
            demo_form_submit: 'LBL_DEMO',
            register_start: 'LBL_START',
            register_complete: 'LBL_COMP'
          }
        };
      });

      await page.goto(`http://127.0.0.1:${TEST_PORT}/landing.html?test_marketing=1`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('#cs-cookie-banner');

      // Before Accept: no fbq or Ads config
      const pre = await page.evaluate(() => ({
        hasFbq: typeof window.fbq === 'function',
        dlHasAds: (window.dataLayer || []).some(a => a[0] === 'config' && a[1] === 'AW-111222333')
      }));
      assert.strictEqual(pre.hasFbq, false, 'fbq must NOT initialize before Accept');
      assert.strictEqual(pre.dlHasAds, false, 'Ads config must NOT fire before Accept');

      await page.click('#cs-consent-accept');
      const post = await page.evaluate(() => {
        const fbCalls = [];
        const origFbq = window.fbq;
        window.fbq = function (...args) { fbCalls.push(args); return origFbq.apply(this, args); };
        window.PitthuTracking.trackEvent('demo_form_submit', { source_page: 'landing', has_ref: false });
        window.PitthuTracking.trackEvent('register_start', { plan_requested: 'starter', has_ref: false });
        return {
          fbCalls,
          dl: (window.dataLayer || []).map(a => Array.from(a))
        };
      });
      assert.ok(post.fbCalls.some(c => c[0] === 'track' && c[1] === 'Lead'), 'Meta Lead expected');
      assert.ok(post.fbCalls.some(c => c[0] === 'track' && c[1] === 'StartTrial'), 'Meta StartTrial expected');
      assert.ok(post.dl.some(c => c[0] === 'event' && c[1] === 'conversion' && c[2] && c[2].send_to === 'AW-111222333/LBL_DEMO'),
        'Google Ads conversion send_to expected');
      await ctx.close();
    });
  } finally {
    await browser.close();
    server.close();
  }

  console.log(`\n================================================================`);
  console.log(`   RESULTS: ${passed} passed, ${failed} failed`);
  console.log(`================================================================\n`);
  process.exit(failed > 0 ? 1 : 0);
})();

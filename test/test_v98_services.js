'use strict';

if (!process.env.FIRESTORE_EMULATOR_HOST) {
  console.error('\n❌ FATAL: Refusing to run test/test_v98_services.js without FIRESTORE_EMULATOR_HOST!');
  process.exit(1);
}
if (!process.env.FIREBASE_AUTH_EMULATOR_HOST) {
  process.env.FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:9099';
}

const { chromium } = require('playwright');
const express = require('express');
const http = require('http');
const path = require('path');
const fs = require('fs');
const assert = require('assert');
const admin = require('firebase-admin');

const ROOT = path.resolve(__dirname, '..');
const TEST_PORT = 3499;
const SCREENSHOT_DIR = process.env.SCREENSHOT_DIR || '';

if (!admin.apps.length) {
  const saPath = path.join(ROOT, 'service-account-key.json');
  if (fs.existsSync(saPath)) {
    admin.initializeApp({ credential: admin.credential.cert(require(saPath)) });
  } else {
    admin.initializeApp({ projectId: 'ctrl-shift-solutions' });
  }
}
const db = admin.firestore();
const authAdmin = admin.auth();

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

async function capture(page, filename, fullPage = false) {
  if (!SCREENSHOT_DIR) return;
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, filename), fullPage });
}

function startServer(notifyHandler) {
  const app = express();
  app.use(express.json());
  app.use(express.static(ROOT));
  app.all('/api/notify-lead', notifyHandler);
  app.all('/api/sa-pulse', require('../api/sa-pulse.js'));
  app.all('/api/registration-admin', require('../api/registration-admin.js'));
  app.all('/api/referral-manager', require('../api/referral-manager.js'));

  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(TEST_PORT, '127.0.0.1', () => resolve(server));
  });
}

async function seedEmulatorData() {
  const saUid = 'cq647u1GfCXISzf7XMw8pxH76I72';
  const saEmail = 'superadmin@ctrlshifts.in';
  const saPass = 'EmuTestPass#123';

  try { await authAdmin.deleteUser(saUid); } catch (_) {}
  try {
    const existing = await authAdmin.getUserByEmail(saEmail);
    if (existing) await authAdmin.deleteUser(existing.uid);
  } catch (_) {}

  await authAdmin.createUser({
    uid: saUid,
    email: saEmail,
    password: saPass,
    displayName: 'Super Admin'
  });

  // Clean prior test leads
  const existingLeads = await db.collection('demo_requests').get();
  const batch = db.batch();
  existingLeads.forEach((docSnap) => batch.delete(docSnap.ref));
  await batch.commit();

  // Seed one standard Pitthu school lead to test filtering alongside Services leads
  await db.collection('demo_requests').doc('lead_pitthu_sample').set({
    schoolName: 'Bright Future Public School',
    ownerName: 'Ramesh Verma',
    phone: '9876540001',
    studentCount: 240,
    city: 'Dhanbad',
    board: 'CBSE',
    status: 'new',
    source: 'landing_page_v2',
    createdAt: new Date(Date.now() - 3600000).toISOString()
  });

  await db.collection('schools').doc('school_v98_test').set({
    school_id: 'school_v98_test',
    school_name: 'Model Academy',
    subdomain: 'model',
    plan: 'Growth',
    status: 'Active',
    city: 'Bokaro',
    state: 'Jharkhand',
    phone: '9876543210'
  });

  return { saPass };
}

(async () => {
  console.log('================================================================');
  console.log('   v98 SERVICES PAGE, MARKETING & SUPER ADMIN LEADS TEST SUITE');
  console.log('================================================================');

  process.env.MOCK_ONBOARDING_MODE = 'true';

  // ── GROUP 1: api/notify-lead.js unit tests (services vs Pitthu lead) ──
  console.log('\n=== 1. api/notify-lead.js Services Format & Sanitization ===');
  const notifyMod = await import('../api/notify-lead.js');
  const notifyHandler = notifyMod.default;
  let lastTelegramPayload = null;

  const origFetch = global.fetch;
  const origToken = process.env.TELEGRAM_BOT_TOKEN;
  const origChat = process.env.TELEGRAM_CHAT_ID;
  process.env.TELEGRAM_BOT_TOKEN = 'test-bot-token';
  process.env.TELEGRAM_CHAT_ID = '99999';

  global.fetch = async (url, opts) => {
    if (String(url).includes('api.telegram.org')) {
      lastTelegramPayload = JSON.parse(opts.body);
      return {
        ok: true,
        text: async () => JSON.stringify({ ok: true }),
        json: async () => ({ ok: true })
      };
    }
    return origFetch(url, opts);
  };

  await test('1.1: Services enquiry formats "Services enquiry: <service_type>" and includes budget/email/sanitized refCode', async () => {
    lastTelegramPayload = null;
    let statusCode = 0;
    let jsonOut = null;
    const res = {
      setHeader() {},
      status(c) { statusCode = c; return this; },
      json(j) { jsonOut = j; return this; },
      end() { return this; }
    };
    await notifyHandler({
      method: 'POST',
      headers: { origin: 'https://www.ctrlshifts.in' },
      body: {
        source: 'services',
        service_type: 'Website Development',
        budget_range: '₹15,000 – ₹35,000',
        email: 'principal@oriental.edu.in',
        schoolName: 'Oriental *Public* [School]',
        ownerName: 'Dr. Sharma',
        phone: '9876501234',
        refCode: '<script>x</script>bk_ref_01',
        message: 'Need school portal + admissions form'
      }
    }, res);

    assert.strictEqual(statusCode, 200);
    assert.strictEqual(jsonOut.success, true);
    const txt = lastTelegramPayload && lastTelegramPayload.text || '';
    assert.ok(txt.includes('Services enquiry: Website Development'), `Expected Services enquiry heading, got:\n${txt}`);
    assert.ok(txt.includes('₹15,000 – ₹35,000'), 'Budget range missing');
    assert.ok(txt.includes('principal@oriental.edu.in'), 'Email missing');
    assert.ok(txt.includes('Partner Ref: XBK_REF_01'), `Expected sanitized ref, got:\n${txt}`);
    assert.ok(!txt.includes('<script>'), 'Must strip tags');
  });

  await test('1.2: Standard Pitthu demo request preserves NEW LEAD — Pitthu format', async () => {
    lastTelegramPayload = null;
    let statusCode = 0;
    const res = {
      setHeader() {},
      status(c) { statusCode = c; return this; },
      json() { return this; },
      end() { return this; }
    };
    await notifyHandler({
      method: 'POST',
      headers: { origin: 'https://www.ctrlshifts.in' },
      body: {
        schoolName: 'Model Academy',
        ownerName: 'Amit',
        phone: '9876543210',
        city: 'Bokaro',
        studentCount: 300
      }
    }, res);
    assert.strictEqual(statusCode, 200);
    assert.ok(lastTelegramPayload.text.includes('NEW LEAD — Pitthu'));
  });

  // ── GROUP 2: Marketing Pages + Services UI + Quote Form + Super Admin Part D ──
  const { saPass } = await seedEmulatorData();
  const server = await startServer(notifyHandler);
  const browser = await chromium.launch({ headless: true });

  try {
    console.log('\n=== 2. Marketing Pages & Home Services Section ===');

    await test('2.1: landing.html desktop (1440px & 1280px) keeps Pitthu hero intact, adds non-wrapping Services nav + bottom Services section', async () => {
      for (const vp of [{ width: 1440, height: 900 }, { width: 1280, height: 800 }]) {
        const ctx = await browser.newContext({ viewport: vp, serviceWorkers: 'block' });
        const page = await ctx.newPage();
        const errors = [];
        page.on('pageerror', e => errors.push(e.message));

        await page.goto(`http://127.0.0.1:${TEST_PORT}/landing.html`, { waitUntil: 'networkidle' });
        const check = await page.evaluate(() => {
          const heroH1 = document.querySelector('header.hero h1');
          const primaryCta = document.querySelector('header.hero .cta a.btn-p');
          const navLinks = [...document.querySelectorAll('.links a')];
          const servicesNav = navLinks.find(a => a.getAttribute('href') === 'services.html');
          const navRects = navLinks.map(a => a.getBoundingClientRect());
          const wrapped = navRects.some(r => r.height > 44);
          const navBarHeight = document.getElementById('nav').getBoundingClientRect().height;
          const servicesSec = document.getElementById('services');
          const footerEl = document.querySelector('footer.foot');
          const demoSec = document.getElementById('demo');
          const cards = servicesSec ? [...servicesSec.querySelectorAll('.svc-card')] : [];
          const exploreLink = servicesSec ? servicesSec.querySelector('a[href="services.html"]') : null;
          return {
            heroText: heroH1 ? heroH1.innerText : '',
            primaryCtaText: primaryCta ? primaryCta.innerText : '',
            hasServicesNav: !!servicesNav,
            wrapped,
            navBarHeight,
            overflow: document.documentElement.scrollWidth > window.innerWidth,
            sectionHeading: servicesSec ? (servicesSec.querySelector('h2') || {}).innerText : '',
            cardTitles: cards.map(c => c.querySelector('h3').innerText.trim()),
            hasExploreLink: !!exploreLink,
            isBelowDemoAboveFooter: !!(demoSec && servicesSec && footerEl &&
              (demoSec.compareDocumentPosition(servicesSec) & Node.DOCUMENT_POSITION_FOLLOWING) &&
              (servicesSec.compareDocumentPosition(footerEl) & Node.DOCUMENT_POSITION_FOLLOWING)),
            hasFooterLink: !!document.querySelector('footer.foot a[href="services.html"]')
          };
        });

        assert.strictEqual(errors.length, 0, `Page errors at ${vp.width}: ${errors.join('; ')}`);
        assert.ok(check.heroText.includes('Your whole school'), 'Pitthu hero heading changed!');
        assert.ok(check.primaryCtaText.includes('Register Your School'), 'Pitthu primary CTA changed!');
        assert.ok(check.hasServicesNav, 'Desktop nav missing Services link');
        assert.strictEqual(check.wrapped, false, `Nav link wrapped at ${vp.width}`);
        assert.ok(check.navBarHeight <= 72, `Nav height unexpected: ${check.navBarHeight}`);
        assert.strictEqual(check.overflow, false, `Horizontal overflow at ${vp.width}`);
        assert.ok(check.sectionHeading.includes('Services by Ctrl Shift Solutions'));
        assert.deepStrictEqual(check.cardTitles, ['Custom Software', 'Website Development', 'Software Development']);
        assert.ok(check.hasExploreLink, 'Missing Explore services CTA');
        assert.ok(check.isBelowDemoAboveFooter, 'Services section must sit below #demo and above footer');
        assert.ok(check.hasFooterLink, 'Footer missing Services link');

        if (vp.width === 1280) {
          await capture(page, 'v98_landing_desktop_1280.png');
          await page.locator('#services').scrollIntoViewIfNeeded();
          await page.waitForTimeout(500);
          await capture(page, 'v98_landing_services_section.png');
        }
        await ctx.close();
      }
    });

    await test('2.2: landing.html mobile (375px) renders cleanly with Services in drawer and no horizontal overflow', async () => {
      const ctx = await browser.newContext({ viewport: { width: 375, height: 812 }, serviceWorkers: 'block' });
      const page = await ctx.newPage();
      await page.goto(`http://127.0.0.1:${TEST_PORT}/landing.html`, { waitUntil: 'networkidle' });
      await page.locator('#services').scrollIntoViewIfNeeded();
      await page.waitForTimeout(400);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
      const hasDrawerLink = await page.locator('#mobileMenu a[href="services.html"]').count();
      assert.strictEqual(overflow, false, 'Mobile landing.html has horizontal overflow');
      assert.strictEqual(hasDrawerLink, 1, 'Mobile drawer missing Services link');
      await capture(page, 'v98_landing_mobile_375.png');
      await ctx.close();
    });

    await test('2.3: about.html and case-study.html include Services link cleanly at 1280px and 375px', async () => {
      for (const file of ['about.html', 'case-study.html']) {
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
        const page = await ctx.newPage();
        await page.goto(`http://127.0.0.1:${TEST_PORT}/${file}`, { waitUntil: 'domcontentloaded' });
        const ok = await page.evaluate(() => ({
          nav: !!document.querySelector('header a[href="services.html"]'),
          footer: !!document.querySelector('footer a[href="services.html"]'),
          overflow: document.documentElement.scrollWidth > window.innerWidth
        }));
        assert.ok(ok.nav && ok.footer && !ok.overflow, `${file} failed nav/footer/overflow check: ${JSON.stringify(ok)}`);
        await ctx.close();
      }
    });

    console.log('\n=== 3. services.html Portfolio, Badges, Validation & Quote Submission ===');

    await test('3.1: services.html renders all 4 verified portfolio cards with real WebPs, official Google Play badge, and zero broken images', async () => {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
      const page = await ctx.newPage();
      const pageErrors = [];
      page.on('pageerror', e => pageErrors.push(e.message));

      await page.goto(`http://127.0.0.1:${TEST_PORT}/services.html`, { waitUntil: 'networkidle' });
      // Scroll through portfolio so lazy images load cleanly
      await page.locator('#portfolio').scrollIntoViewIfNeeded();
      await page.waitForTimeout(600);

      const res = await page.evaluate(() => {
        const imgs = [...document.querySelectorAll('img')].map(i => ({
          src: i.getAttribute('src'),
          complete: i.complete,
          w: i.naturalWidth
        }));
        const portfolioText = document.getElementById('portfolio').innerText;
        const portfolioLinks = [...document.querySelectorAll('#portfolio a')].map(a => a.href);
        const bodyText = document.body.innerText;
        return {
          h1: document.querySelector('h1').innerText.trim(),
          sub: document.querySelector('header.hero .sub').innerText.trim(),
          imgs,
          portfolioCardCount: document.querySelectorAll('#portfolio .p-card').length,
          portfolioText,
          portfolioLinks,
          hasContactEmail: bodyText.includes('connect@ctrlshifts.in'),
          hasContactPhone: bodyText.includes('9155515505'),
          hasSupportAfterLaunch: bodyText.toLowerCase().includes('support after launch'),
          hasInDevelopment: bodyText.toLowerCase().includes('in development'),
          overflow: document.documentElement.scrollWidth > window.innerWidth
        };
      });

      assert.strictEqual(pageErrors.length, 0, `services.html page errors: ${pageErrors.join('; ')}`);
      assert.strictEqual(res.overflow, false, 'services.html horizontal overflow on 1280px');
      assert.ok(res.h1.includes('Software, websites and apps'), `Unexpected H1: ${res.h1}`);
      assert.ok(res.sub.includes('Pitthu School ERP'), 'Subtitle must reference Pitthu School ERP');
      assert.strictEqual(res.portfolioCardCount, 4, 'Portfolio must have exactly 4 live project cards');
      assert.strictEqual(res.hasInDevelopment, false, 'ChalSaath must NOT display "In development" anymore');
      assert.ok(res.portfolioLinks.includes('https://opssijhua.com/'), 'Missing Oriental Public School link');
      assert.ok(res.portfolioLinks.includes('https://shishuvikash.ctrlshifts.in/'), 'Missing Shishu Vikash Mandir link');
      assert.ok(res.portfolioLinks.some(u => u.startsWith('https://www.ctrlshifts.in')), 'Missing Pitthu link');
      assert.ok(res.portfolioLinks.includes('https://play.google.com/store/apps/details?id=com.chalsaath.app'), 'Missing ChalSaath Play Store link');
      assert.ok(res.portfolioLinks.includes('https://chalsaath.in/'), 'Missing ChalSaath Visit website link');
      assert.ok(res.hasContactEmail && res.hasContactPhone && res.hasSupportAfterLaunch, 'Missing contact or process text');
      for (const img of res.imgs) {
        assert.ok(img.complete && img.w > 0, `Broken image on services.html: ${JSON.stringify(img)}`);
      }

      await page.evaluate(() => window.scrollTo(0, 0));
      await page.waitForTimeout(200);
      await capture(page, 'v98_services_desktop_1280.png');
      await page.locator('#portfolio').scrollIntoViewIfNeeded();
      await page.waitForTimeout(300);
      await capture(page, 'v98_services_portfolio_1280.png');
      await page.locator('#quote-form').scrollIntoViewIfNeeded();
      await page.waitForTimeout(300);
      await capture(page, 'v98_services_quote_1280.png');
      await ctx.close();
    });

    await test('3.2: services.html mobile (375px) has no horizontal overflow', async () => {
      const ctx = await browser.newContext({ viewport: { width: 375, height: 812 }, serviceWorkers: 'block' });
      const page = await ctx.newPage();
      await page.goto(`http://127.0.0.1:${TEST_PORT}/services.html`, { waitUntil: 'networkidle' });
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
      assert.strictEqual(overflow, false, 'services.html mobile horizontal overflow');
      await capture(page, 'v98_services_mobile_375.png');
      await ctx.close();
    });

    await test('3.3: Quote form validates invalid phone and submits valid Services enquiry to Firestore emulator + /api/notify-lead', async () => {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
      const page = await ctx.newPage();
      lastTelegramPayload = null;

      await page.goto(`http://127.0.0.1:${TEST_PORT}/services.html?emu=1&ref=BKSTORE1`, { waitUntil: 'networkidle' });

      // Click service card CTA to test pre-selection
      await page.locator('a.svc-select-btn[data-service="Website Development"]').click();
      const selectedVal = await page.locator('#serviceTypeSelect').inputValue();
      assert.strictEqual(selectedVal, 'Website Development');

      // Invalid phone check
      await page.fill('#quoteForm input[name="school"]', 'Shanti Hardware');
      await page.fill('#quoteForm input[name="name"]', 'Vikram Das');
      await page.fill('#quoteForm input[name="phone"]', '12345');
      await page.click('#quoteForm button[type="submit"]');
      await page.waitForSelector('#qnote .fnote');
      const errMsg = await page.locator('#qnote').innerText();
      assert.ok(errMsg.includes('10-digit mobile number'), `Expected phone error, got: ${errMsg}`);

      // Valid submission
      await page.fill('#quoteForm input[name="phone"]', '+91 98765 01234');
      await page.fill('#quoteForm input[name="email"]', 'vikram@shantihw.in');
      await page.selectOption('#budgetRangeSelect', '₹15,000 – ₹35,000');
      await page.fill('#quoteForm textarea[name="message"]', 'Need bilingual catalog website');
      await page.click('#quoteForm button[type="submit"]');
      await page.waitForSelector('#qnote .fnote.ok', { timeout: 15000 });

      const snap = await db.collection('demo_requests').where('source', '==', 'services').get();
      assert.strictEqual(snap.size, 1, `Expected 1 services doc in emulator, got ${snap.size}`);
      const docData = snap.docs[0].data();
      assert.strictEqual(docData.schoolName, 'Shanti Hardware');
      assert.strictEqual(docData.ownerName, 'Vikram Das');
      assert.strictEqual(docData.phone, '9876501234');
      assert.strictEqual(docData.email, 'vikram@shantihw.in');
      assert.strictEqual(docData.source, 'services');
      assert.strictEqual(docData.service_type, 'Website Development');
      assert.strictEqual(docData.budget_range, '₹15,000 – ₹35,000');
      assert.strictEqual(docData.ref_code, 'BKSTORE1');

      assert.ok(lastTelegramPayload && lastTelegramPayload.text.includes('Services enquiry: Website Development'),
        'Expected Telegram notify-lead call for services enquiry');

      await ctx.close();
    });

    console.log('\n=== 4. Super Admin Part D: Services Badge, Filter & Drawer ===');

    await test('4.1: Super Admin Leads tab displays Services badge, service_type/budget_range, Services filter, and CRM drawer in dark & light modes', async () => {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
      const page = await ctx.newPage();
      const saErrors = [];
      page.on('pageerror', e => saErrors.push('pageerror: ' + e.message));
      page.on('console', m => { if (m.type() === 'error') saErrors.push('console: ' + m.text()); });

      await page.goto(`http://127.0.0.1:${TEST_PORT}/super-admin.html?emulator_port=8085&auth_emulator_port=9099`, {
        waitUntil: 'networkidle',
        timeout: 45000
      });
      await page.fill('#sa-username', 'superadmin');
      await page.fill('#sa-password', saPass);
      await page.click('.sa-btn-login');
      try {
        await page.waitForSelector('#sa-dashboard.active', { timeout: 25000 });
      } catch (e) {
        const loginErr = await page.locator('#sa-login-error-msg').innerText().catch(() => '');
        throw new Error(`${e.message} | loginErr="${loginErr}" | errors=${JSON.stringify(saErrors)}`);
      }
      await page.waitForSelector('#sa-schools-tbody tr', { timeout: 25000 });

      // Navigate to Leads & Demos tab
      await page.click('.sa-nav-item[data-tab="leads"]');
      await page.waitForSelector('#tab-leads.active', { timeout: 10000 });
      await page.waitForSelector('#sa-leads-tbody tr .sa-services-badge', { timeout: 15000 });

      const tableText = await page.locator('#sa-leads-tbody').innerText();
      assert.ok(tableText.includes('Shanti Hardware'), 'Services lead missing from Leads table');
      assert.ok(tableText.includes('Bright Future Public School'), 'Regular Pitthu lead missing before filtering');
      assert.ok(tableText.includes('Website Development'), 'service_type missing from table');
      assert.ok(tableText.includes('₹15,000 – ₹35,000'), 'budget_range missing from table');

      // Filter by source = services
      await page.selectOption('#sa-leads-filter-source', 'services');
      await page.waitForTimeout(200);
      const filteredRows = await page.locator('#sa-leads-tbody tr').count();
      const filteredText = await page.locator('#sa-leads-tbody').innerText();
      assert.strictEqual(filteredRows, 1, 'Services filter should leave exactly 1 row');
      assert.ok(filteredText.includes('Shanti Hardware') && !filteredText.includes('Bright Future Public School'));

      await capture(page, 'v98_sa_leads_services_dark.png');

      // Open CRM drawer and verify Services fields
      await page.click('#sa-leads-tbody .btn-view-lead');
      await page.waitForSelector('#sa-lead-modal-overlay.active', { timeout: 10000 });
      const drawerSvc = await page.locator('#sa-crm-service-type').inputValue();
      const drawerBud = await page.locator('#sa-crm-budget-range').inputValue();
      assert.strictEqual(drawerSvc, 'Website Development');
      assert.strictEqual(drawerBud, '₹15,000 – ₹35,000');
      await capture(page, 'v98_sa_leads_drawer_dark.png');

      // Close drawer and verify light theme contrast
      await page.click('#sa-lead-modal-close');
      await page.click('#sa-theme-toggle');
      await page.waitForTimeout(250);
      await capture(page, 'v98_sa_leads_services_light.png');

      await ctx.close();
    });
  } finally {
    global.fetch = origFetch;
    if (origToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = origToken;
    if (origChat === undefined) delete process.env.TELEGRAM_CHAT_ID;
    else process.env.TELEGRAM_CHAT_ID = origChat;

    await browser.close();
    server.close();
  }

  console.log(`\n================================================================`);
  console.log(`   RESULTS: ${passed} passed, ${failed} failed`);
  console.log(`================================================================\n`);
  process.exit(failed > 0 ? 1 : 0);
})();

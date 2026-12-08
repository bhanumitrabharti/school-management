'use strict';

if (!process.env.FIRESTORE_EMULATOR_HOST) {
  console.error('\n❌ FATAL: Refusing to run test/test_v97_1_polish.js without FIRESTORE_EMULATOR_HOST!');
  process.exit(1);
}
if (!process.env.FIREBASE_AUTH_EMULATOR_HOST) {
  process.env.FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:9099';
}

const { execFileSync } = require('child_process');
const { chromium } = require('playwright');
const express = require('express');
const http = require('http');
const path = require('path');
const fs = require('fs');
const assert = require('assert');
const admin = require('firebase-admin');

const ROOT = path.resolve(__dirname, '..');
const TEST_PORT = 3498;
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

async function capture(page, filename) {
  if (!SCREENSHOT_DIR) return;
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, filename), fullPage: false });
}

function getGitFile(ref, filePath) {
  try {
    return execFileSync('git', ['show', `${ref}:${filePath}`], {
      cwd: ROOT,
      encoding: 'utf8',
      maxBuffer: 10 * 1024 * 1024
    });
  } catch (e) {
    return null;
  }
}

function startServer() {
  const app = express();
  app.use(express.json());

  // Serve pre-v97.1 (before) snapshot cleanly for before/after visual verification
  const beforeHtmlRaw = getGitFile('d473a85', 'super-admin.html');
  const beforeJs = getGitFile('d473a85', 'js/super-admin.js');
  if (beforeHtmlRaw && beforeJs) {
    const beforeHtml = beforeHtmlRaw.replace(
      /src="\.\/js\/super-admin\.js([^"]*)"/,
      'src="/before/js/super-admin.js$1"'
    );
    app.get('/before/super-admin.html', (req, res) => res.type('html').send(beforeHtml));
    app.get('/before/js/super-admin.js', (req, res) => res.type('application/javascript').send(beforeJs));
  }

  app.use(express.static(ROOT));
  app.all('/api/sa-pulse', require('../api/sa-pulse.js'));
  app.all('/api/registration-admin', require('../api/registration-admin.js'));
  app.all('/api/referral-manager', require('../api/referral-manager.js'));

  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(TEST_PORT, () => resolve(server));
  });
}

async function seedEmulatorData() {
  const saUid = 'cq647u1GfCXISzf7XMw8pxH76I72';
  const saEmail = 'superadmin@ctrlshifts.in';
  const saPass = 'EmuTestPass#123';

  try {
    await authAdmin.deleteUser(saUid);
  } catch (_) {}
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

  await db.collection('schools').doc('school_v971_alpha').set({
    school_id: 'school_v971_alpha',
    school_name: 'Sunrise Academy',
    subdomain: 'sunrise',
    plan: 'Premium',
    status: 'Active',
    city: 'Ranchi',
    state: 'Jharkhand',
    phone: '9876543210'
  });

  await db.collection('tenant_data').doc('school_v971_alpha').set({
    settings: { schoolName: 'Sunrise Academy', phone: '9876543210' },
    studentsCount: 42
  });

  await db.collection('registrations').doc('reg_v971_test').set({
    regId: 'reg_v971_test',
    schoolId: 'school_v971_alpha',
    schoolName: 'Sunrise Academy',
    subdomain: 'sunrise',
    city: 'Ranchi',
    state: 'Jharkhand',
    adminName: 'Prakash Singh',
    adminEmail: 'prakash@sunrise.edu.in',
    adminPhone: '9876543210',
    status: 'provisioned',
    referralCode: 'SHARMABOOK',
    createdAt: new Date().toISOString()
  });

  await db.collection('referral_codes').doc('SHARMABOOK').set({
    code: 'SHARMABOOK',
    type: 'partner',
    partner_name: 'Rajesh Sharma',
    business_name: 'Sharma Book Depot',
    town: 'Ranchi',
    commission_rate: 40,
    commission_months: 12,
    active: true,
    createdAt: new Date().toISOString()
  });

  await db.collection('referral_codes').doc('EMP01').set({
    code: 'EMP01',
    type: 'employee',
    employeeName: 'Amit Kumar',
    active: true,
    createdAt: new Date().toISOString()
  });

  return { saPass };
}

(async () => {
  console.log('================================================================');
  console.log('   v97.1 SUPER ADMIN MODALS, LIGHT MODE & NOTIFY-LEAD SUITE');
  console.log('================================================================');

  process.env.MOCK_ONBOARDING_MODE = 'true';

  // 1. Unit tests for api/notify-lead.js refCode sanitization
  console.log('\n=== 1. api/notify-lead.js refCode Sanitization ===');
  await test('1.1: Strips HTML/script tags, uppercases, preserves A-Z0-9_- up to 24 chars', async () => {
    const origFetch = global.fetch;
    const origToken = process.env.TELEGRAM_BOT_TOKEN;
    const origChat = process.env.TELEGRAM_CHAT_ID;
    let capturedBody = null;

    global.fetch = async (_url, opts) => {
      capturedBody = JSON.parse(opts.body);
      return {
        ok: true,
        text: async () => JSON.stringify({ ok: true }),
        json: async () => ({ ok: true })
      };
    };
    process.env.TELEGRAM_BOT_TOKEN = 'test-bot-token';
    process.env.TELEGRAM_CHAT_ID = '99999';

    try {
      const mod = await import('../api/notify-lead.js');
      const handler = mod.default;

      let statusCode = 0;
      let jsonOut = null;
      const makeRes = () => ({
        setHeader() {},
        status(c) { statusCode = c; return this; },
        json(j) { jsonOut = j; return this; },
        end() { return this; }
      });

      await handler({
        method: 'POST',
        headers: { origin: 'https://www.ctrlshifts.in' },
        body: {
          schoolName: 'Test Academy',
          ownerName: 'Ravi',
          phone: '9876543210',
          city: 'Ranchi',
          refCode: '<script>alert(1)</script>abc-9_extra_long_suffix_1234'
        }
      }, makeRes());

      assert.strictEqual(statusCode, 200);
      assert.strictEqual(jsonOut.success, true);
      assert.ok(capturedBody && capturedBody.text, 'Telegram message should be sent');
      assert.ok(!capturedBody.text.includes('<script>'), 'Must strip <script> tags');
      assert.ok(!capturedBody.text.includes('</script>'), 'Must strip </script> tags');
      const m = capturedBody.text.match(/Partner Ref: ([^\n]+)/);
      assert.ok(m, 'Sanitized ref line should exist');
      assert.strictEqual(m[1], 'ALERT1ABC-9_EXTRA_LONG_S');
      assert.ok(/^[A-Z0-9_-]{1,24}$/.test(m[1]), 'Sanitized refCode must match A-Z0-9_- max 24');

      // Tag-only refCode -> omitted completely
      capturedBody = null;
      await handler({
        method: 'POST',
        headers: { origin: 'https://www.ctrlshifts.in' },
        body: {
          schoolName: 'Test Academy 2',
          ownerName: 'Ravi 2',
          phone: '9876543211',
          city: 'Dhanbad',
          refCode: '<script></script>'
        }
      }, makeRes());
      assert.strictEqual(statusCode, 200);
      assert.ok(!capturedBody.text.includes('Partner Ref:'), 'Empty sanitized refCode must be omitted');
    } finally {
      global.fetch = origFetch;
      if (origToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
      else process.env.TELEGRAM_BOT_TOKEN = origToken;
      if (origChat === undefined) delete process.env.TELEGRAM_CHAT_ID;
      else process.env.TELEGRAM_CHAT_ID = origChat;
    }
  });

  // 2. Playwright UI verification (Before/After + Light Mode + 3 Modals + 4 Close Ways)
  console.log('\n=== 2. Playwright Super Admin Modals & Theme Verification ===');
  const { saPass } = await seedEmulatorData();
  const server = await startServer();
  const browser = await chromium.launch({ headless: true });

  try {
    // Capture BEFORE screenshot on pre-v97.1 baseline (d473a85) if available in git
    if (getGitFile('d473a85', 'super-admin.html')) {
      const beforeCtx = await browser.newContext({
        viewport: { width: 1440, height: 900 },
        serviceWorkers: 'block'
      });
      const beforePage = await beforeCtx.newPage();
      await beforePage.goto(`http://localhost:${TEST_PORT}/before/super-admin.html?emulator_port=8085&auth_emulator_port=9099`, {
        waitUntil: 'domcontentloaded',
        timeout: 30000
      });
      await beforePage.fill('#sa-username', 'superadmin');
      await beforePage.fill('#sa-password', saPass);
      await beforePage.click('.sa-btn-login');
      await beforePage.waitForSelector('#sa-dashboard.active', { timeout: 25000 });
      await beforePage.waitForTimeout(800);

      const beforeInline = await beforePage.evaluate(() => {
        const ids = ['sa-modal-reg-detail', 'sa-modal-referral-codes', 'sa-modal-employee-report'];
        return ids.map(id => {
          const el = document.getElementById(id);
          return el ? { id, display: getComputedStyle(el).display, position: getComputedStyle(el).position } : null;
        });
      });
      assert.ok(beforeInline.every(x => x && x.display !== 'none' && x.position === 'static'),
        `Expected v97 baseline to exhibit inline static modal bug, got: ${JSON.stringify(beforeInline)}`);

      await beforePage.evaluate(() => {
        window.scrollTo(0, document.body.scrollHeight);
        var main = document.querySelector('.sa-main');
        if (main) main.scrollTop = main.scrollHeight;
      });
      await beforePage.waitForTimeout(300);
      await capture(beforePage, 'v97_1_before_dashboard_bottom.png');
      await beforeCtx.close();
    }

    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      serviceWorkers: 'block'
    });
    const page = await context.newPage();

    // Navigate to AFTER (current working tree v97.1)
    await page.goto(`http://localhost:${TEST_PORT}/super-admin.html?emulator_port=8085&auth_emulator_port=9099`, {
      waitUntil: 'domcontentloaded',
      timeout: 30000
    });
    await page.fill('#sa-username', 'superadmin');
    await page.fill('#sa-password', saPass);
    await page.click('.sa-btn-login');
    await page.waitForSelector('#sa-dashboard.active', { timeout: 25000 });
    await page.waitForSelector('#sa-schools-tbody tr', { timeout: 25000 });
    await page.waitForTimeout(600);

    await test('2.1: Dashboard in Dark Mode hides all 3 registration modals and ends cleanly at School Directory', async () => {
      const state = await page.evaluate(() => {
        const ids = ['sa-modal-reg-detail', 'sa-modal-referral-codes', 'sa-modal-employee-report'];
        const modals = ids.map(id => {
          const el = document.getElementById(id);
          return el ? {
            id,
            hasOverlayClass: el.classList.contains('sa-modal-overlay'),
            hasBackdropClass: el.classList.contains('sa-modal-backdrop'),
            display: getComputedStyle(el).display,
            position: getComputedStyle(el).position
          } : null;
        });
        const activeTab = document.getElementById('tab-dashboard');
        const mainEl = document.querySelector('.sa-main');
        const tabRect = activeTab.getBoundingClientRect();
        const mainRect = mainEl.getBoundingClientRect();
        const visibleText = document.body.innerText;
        return {
          modals,
          bodyBottomGap: Math.abs(Math.max(mainRect.bottom, tabRect.bottom) - tabRect.bottom),
          hasLeakText: visibleText.includes('Registration Details') ||
            visibleText.includes('Manage Referral Codes') ||
            visibleText.includes('Employee Attribution Report')
        };
      });

      for (const m of state.modals) {
        assert.strictEqual(m.hasOverlayClass, true, `${m.id} must have .sa-modal-overlay`);
        assert.strictEqual(m.hasBackdropClass, false, `${m.id} must NOT have .sa-modal-backdrop`);
        assert.strictEqual(m.display, 'none', `${m.id} must be display:none on load`);
        assert.strictEqual(m.position, 'fixed', `${m.id} must have position:fixed`);
      }
      assert.strictEqual(state.hasLeakText, false, 'No hidden modal titles may appear in visible page text on load');
      assert.ok(state.bodyBottomGap <= 80, `Dashboard should end cleanly after School Directory (gap=${state.bodyBottomGap}px)`);

      await page.evaluate(() => {
        window.scrollTo(0, document.body.scrollHeight);
        var main = document.querySelector('.sa-main');
        if (main) main.scrollTop = main.scrollHeight;
      });
      await page.waitForTimeout(250);
      await capture(page, 'v97_1_after_dashboard_bottom_dark.png');
    });

    await test('2.2: Light Mode renders cleanly at bottom and Partners tab subtitle has high contrast', async () => {
      await page.click('#sa-theme-toggle');
      await page.waitForTimeout(250);
      const isLight = await page.evaluate(() => document.body.classList.contains('sa-light-theme'));
      assert.strictEqual(isLight, true, 'Theme toggle must activate .sa-light-theme');

      await page.evaluate(() => {
        window.scrollTo(0, document.body.scrollHeight);
        var main = document.querySelector('.sa-main');
        if (main) main.scrollTop = main.scrollHeight;
      });
      await page.waitForTimeout(250);
      await capture(page, 'v97_1_after_dashboard_bottom_light.png');

      // Switch to Partners tab
      await page.click('.sa-nav-item[data-tab="partners"]');
      await page.waitForSelector('#tab-partners.active', { timeout: 10000 });
      await page.waitForTimeout(400);

      const contrastCheck = await page.evaluate(() => {
        const sub = document.querySelector('#tab-partners .sa-tab-subtitle');
        const col = getComputedStyle(sub).color;
        const m = col.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
        const lum = m ? (0.299 * +m[1] + 0.587 * +m[2] + 0.114 * +m[3]) : 999;
        return { color: col, luminance: lum };
      });
      assert.ok(contrastCheck.luminance < 120,
        `Partners subtitle must be dark/readable in light theme, got ${contrastCheck.color} (lum=${contrastCheck.luminance})`);
      await capture(page, 'v97_1_light_partners_tab.png');

      // Switch back to Dark Mode for modal tests, then verify one modal in light too
      await page.click('#sa-theme-toggle');
      await page.waitForTimeout(200);
    });

    await test('2.3: Each of the 3 Registrations modals opens centered and closes all 4 ways (X, Dismiss, Backdrop, Esc)', async () => {
      await page.click('.sa-nav-item[data-tab="registrations"]');
      await page.waitForSelector('#tab-registrations.active', { timeout: 10000 });
      await page.waitForSelector('#sa-registrations-tbody button', { timeout: 15000 });

      const specs = [
        {
          name: 'Referral Codes',
          modalId: 'sa-modal-referral-codes',
          openSelector: '#sa-btn-referral-codes',
          closeX: '#sa-ref-codes-close',
          closeDismiss: '#sa-ref-codes-dismiss',
          screenshot: 'v97_1_modal_referral_codes.png'
        },
        {
          name: 'Employee Attribution Report',
          modalId: 'sa-modal-employee-report',
          openSelector: '#sa-btn-employee-report',
          closeX: '#sa-emp-report-close',
          closeDismiss: '#sa-emp-report-dismiss',
          screenshot: 'v97_1_modal_employee_report.png'
        },
        {
          name: 'Registration Details',
          modalId: 'sa-modal-reg-detail',
          openSelector: '#sa-registrations-tbody button[onclick*="viewRegDetail"]',
          closeX: '#sa-reg-detail-close',
          closeDismiss: '#sa-reg-detail-dismiss',
          screenshot: 'v97_1_modal_reg_detail.png'
        }
      ];

      for (const spec of specs) {
        const assertOpen = async () => {
          await page.waitForFunction((id) => {
            const el = document.getElementById(id);
            return el && getComputedStyle(el).display === 'flex';
          }, spec.modalId, { timeout: 10000 });
          const layout = await page.evaluate((id) => {
            const ov = document.getElementById(id);
            const card = ov.querySelector('.sa-modal');
            const rect = card.getBoundingClientRect();
            return {
              display: getComputedStyle(ov).display,
              position: getComputedStyle(ov).position,
              width: rect.width,
              height: rect.height,
              inViewport: rect.top >= 0 && rect.left >= 0 && rect.right <= window.innerWidth && rect.bottom <= window.innerHeight
            };
          }, spec.modalId);
          assert.strictEqual(layout.display, 'flex', `${spec.name} should open with display:flex`);
          assert.strictEqual(layout.position, 'fixed', `${spec.name} should be fixed overlay`);
          assert.ok(layout.width > 200 && layout.height > 100, `${spec.name} modal box should have visible dimensions`);
          assert.strictEqual(layout.inViewport, true, `${spec.name} modal box must fit centered in viewport`);
        };

        const assertClosed = async (method) => {
          await page.waitForFunction((id) => {
            const el = document.getElementById(id);
            return el && getComputedStyle(el).display === 'none';
          }, spec.modalId, { timeout: 5000 });
          const disp = await page.evaluate((id) => getComputedStyle(document.getElementById(id)).display, spec.modalId);
          assert.strictEqual(disp, 'none', `${spec.name} should close via ${method}`);
        };

        // Open & capture screenshot
        await page.click(spec.openSelector);
        await assertOpen();
        await page.waitForTimeout(350);
        await capture(page, spec.screenshot);

        // 1. Close via X
        await page.click(spec.closeX);
        await assertClosed('X button');

        // 2. Close via Dismiss button
        await page.click(spec.openSelector);
        await assertOpen();
        await page.click(spec.closeDismiss);
        await assertClosed('Close button');

        // 3. Close via Backdrop click (corner at 10,10 outside centered .sa-modal)
        await page.click(spec.openSelector);
        await assertOpen();
        await page.mouse.click(10, 10);
        await assertClosed('backdrop click');

        // 4. Close via Escape key
        await page.click(spec.openSelector);
        await assertOpen();
        await page.keyboard.press('Escape');
        await assertClosed('Escape key');
      }

      // Verify modal opens legibly in Light Theme too
      await page.click('#sa-theme-toggle');
      await page.waitForTimeout(200);
      await page.click('#sa-registrations-tbody button[onclick*="viewRegDetail"]');
      await page.waitForFunction(() => getComputedStyle(document.getElementById('sa-modal-reg-detail')).display === 'flex', { timeout: 10000 });
      await page.waitForTimeout(350);
      await capture(page, 'v97_1_modal_reg_detail_light.png');
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => getComputedStyle(document.getElementById('sa-modal-reg-detail')).display === 'none', { timeout: 5000 });
    });

    await context.close();
  } finally {
    await browser.close();
    server.close();
  }

  console.log('\n================================================================');
  console.log(`SUMMARY: ${passed} passed, ${failed} failed`);
  console.log('================================================================');
  process.exit(failed > 0 ? 1 : 0);
})();

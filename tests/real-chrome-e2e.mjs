/**
 * Real Chrome / Chromium MV3 Extension E2E Test Suite (Zero Dependencies).
 *
 * Launches a REAL headless Chromium/Chrome browser with the unpacked MV3 extension loaded,
 * connects via Chrome DevTools Protocol (CDP) using Node's native WebSocket, and tests:
 *  1. Real MV3 Service Worker startup & extension ID discovery
 *  2. Real Popup UI (tab switching, Quick Add form, chrome.storage.local persistence)
 *  3. Real Dashboard UI (live sync, DE/EN language toggle, search/filter, inline edit)
 *  4. Real Service Worker messaging & real chrome.action.getBadgeText() transitions (80% -> DAC7)
 *  5. Zero console errors / zero uncaught page exceptions
 */

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(process.cwd());

function findChromeBinary() {
  if (process.env.CHROME_BIN && fs.existsSync(process.env.CHROME_BIN)) {
    return process.env.CHROME_BIN;
  }

  // Prefer Playwright's Chromium if cached (supports --load-extension in --headless=new reliably on macOS/Linux)
  const pwCache = path.join(os.homedir(), 'Library', 'Caches', 'ms-playwright');
  if (fs.existsSync(pwCache)) {
    const dirs = fs
      .readdirSync(pwCache)
      .filter((d) => /^chromium-\d+$/.test(d))
      .sort()
      .reverse();
    for (const d of dirs) {
      const macArm = path.join(pwCache, d, 'chrome-mac-arm64', 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing');
      const macOld = path.join(pwCache, d, 'chrome-mac', 'Chromium.app', 'Contents', 'MacOS', 'Chromium');
      if (fs.existsSync(macArm)) return macArm;
      if (fs.existsSync(macOld)) return macOld;
    }
  }

  const candidates = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser'
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

class CdpClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.nextId = 1;
    this.pending = new Map();
    this.events = [];
  }

  async connect() {
    await new Promise((resolve, reject) => {
      this.ws = new WebSocket(this.wsUrl);
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', (err) => reject(new Error(`CDP WS error: ${err.message || err}`)), { once: true });
      this.ws.addEventListener('message', (evt) => {
        const msg = JSON.parse(String(evt.data));
        if (msg.id && this.pending.has(msg.id)) {
          const { resolve: res, reject: rej } = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          if (msg.error) rej(new Error(`CDP ${msg.error.code}: ${msg.error.message}`));
          else res(msg.result);
        } else if (msg.method) {
          this.events.push(msg);
        }
      });
    });
  }

  send(method, params = {}, sessionId = undefined) {
    const id = this.nextId++;
    const payload = sessionId ? { id, method, params, sessionId } : { id, method, params };
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify(payload));
    });
  }

  async eval(sessionId, expression) {
    const res = await this.send(
      'Runtime.evaluate',
      { expression, awaitPromise: true, returnByValue: true },
      sessionId
    );
    if (res.exceptionDetails) {
      throw new Error(`Page exception: ${res.exceptionDetails.text} ${JSON.stringify(res.exceptionDetails.exception || {})}`);
    }
    return res.result?.value;
  }

  close() {
    if (this.ws) this.ws.close();
  }
}

async function waitFor(fn, { timeoutMs = 10000, intervalMs = 150, label = 'condition' } = {}) {
  const deadline = Date.now() + timeoutMs;
  let lastErr = null;
  while (Date.now() < deadline) {
    try {
      const val = await fn();
      if (val) return val;
    } catch (err) {
      lastErr = err;
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`Timed out waiting for ${label}${lastErr ? `: ${lastErr.message}` : ''}`);
}

async function launchChromeWithExtension(chromeBin, userDataDir) {
  const args = [
    '--headless=new',
    '--remote-debugging-port=0',
    `--user-data-dir=${userDataDir}`,
    `--disable-extensions-except=${ROOT}`,
    `--load-extension=${ROOT}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-gpu',
    '--disable-background-networking',
    'about:blank'
  ];

  const proc = spawn(chromeBin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '';

  const wsUrl = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      reject(new Error(`Chrome failed to expose DevTools WS within 15s.\nStderr:\n${stderr}`));
    }, 15000);

    proc.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
      const match = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (match) {
        clearTimeout(timeout);
        resolve(match[1]);
      }
    });

    proc.on('exit', (code) => {
      clearTimeout(timeout);
      reject(new Error(`Chrome exited early with code ${code}.\nStderr:\n${stderr}`));
    });
  });

  return { proc, wsUrl };
}

async function run() {
  const chromeBin = findChromeBinary();
  if (!chromeBin) {
    console.error('No Chrome/Chromium binary found. Set CHROME_BIN to run real Chrome E2E tests.');
    process.exit(1);
  }

  console.log(`Launching real browser: ${chromeBin}`);
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dac7-guard-chrome-e2e-'));
  let proc = null;
  let cdp = null;

  try {
    const launched = await launchChromeWithExtension(chromeBin, userDataDir);
    proc = launched.proc;
    cdp = new CdpClient(launched.wsUrl);
    await cdp.connect();

    // 1. Discover real MV3 Extension ID via Service Worker target
    const extId = await waitFor(
      async () => {
        const { targetInfos } = await cdp.send('Target.getTargets');
        const sw = targetInfos.find(
          (t) => t.type === 'service_worker' && t.url.startsWith('chrome-extension://') && t.url.includes('service-worker.js')
        );
        if (!sw) return null;
        return new URL(sw.url).hostname;
      },
      { timeoutMs: 12000, label: 'MV3 service worker target' }
    );
    console.log(`✔ [1/4] MV3 Service Worker loaded in real Chrome (extension ID: ${extId})`);

    // 2. Open REAL Popup page and test full Quick-Add flow
    const popupUrl = `chrome-extension://${extId}/src/popup/popup.html`;
    const { targetId: popupTargetId } = await cdp.send('Target.createTarget', { url: popupUrl });
    const { sessionId: popupSession } = await cdp.send('Target.attachToTarget', {
      targetId: popupTargetId,
      flatten: true
    });
    await cdp.send('Runtime.enable', {}, popupSession);

    await waitFor(
      () => cdp.eval(popupSession, `document.querySelectorAll('#platformTabs .tab').length >= 10`),
      { label: 'popup tabs rendered' }
    );

    // Click Vinted tab, open Quick Add, submit a sale
    const popupResult = await cdp.eval(
      popupSession,
      `(async () => {
        const tabs = Array.from(document.querySelectorAll('#platformTabs .tab'));
        const vintedTab = tabs.find((b) => b.textContent.trim() === 'Vinted');
        if (!vintedTab) throw new Error('Vinted tab missing');
        vintedTab.click();

        document.getElementById('toggleAddBtn').click();
        const form = document.getElementById('quickAddForm');
        form.querySelector('input[name="title"]').value = 'Polish Vintage Jacket';
        form.querySelector('input[name="sellPrice"]').value = '145.50';
        form.querySelector('input[name="buyPrice"]').value = '80';
        form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

        await new Promise((r) => setTimeout(r, 300));
        return {
          txLabel: document.getElementById('txLabel').textContent,
          revLabel: document.getElementById('revLabel').textContent,
          recentText: document.getElementById('recentList').textContent
        };
      })()`
    );

    assert.equal(popupResult.txLabel, '1 / 30');
    assert.match(popupResult.revLabel, /145,50/);
    assert.match(popupResult.recentText, /Polish Vintage Jacket/);
    console.log(`✔ [2/4] Real Popup UI: Vinted sale recorded (${popupResult.txLabel}, ${popupResult.revLabel})`);

    // 3. Open REAL Dashboard page, verify live sync, DE/EN toggle, search & inline edit
    const dashUrl = `chrome-extension://${extId}/src/dashboard/dashboard.html`;
    const { targetId: dashTargetId } = await cdp.send('Target.createTarget', { url: dashUrl });
    const { sessionId: dashSession } = await cdp.send('Target.attachToTarget', {
      targetId: dashTargetId,
      flatten: true
    });
    await cdp.send('Runtime.enable', {}, dashSession);

    await waitFor(
      () => cdp.eval(dashSession, `document.getElementById('salesBody')?.textContent?.includes('Polish Vintage Jacket')`),
      { label: 'dashboard table populated from chrome.storage.local' }
    );

    const dashChecks = await cdp.eval(
      dashSession,
      `(async () => {
        const langSelect = document.getElementById('langSelect');
        langSelect.value = 'en';
        langSelect.dispatchEvent(new Event('change', { bubbles: true }));
        await new Promise((r) => setTimeout(r, 200));
        const enHeading = document.querySelector('[data-i18n="recordedSales"]').textContent;
        const enGuide = document.querySelector('[data-i18n="guideTitle"]').textContent;

        // Search filter (must stay in English!)
        const search = document.getElementById('searchInput');
        search.value = 'ZZZ_NON_EXISTENT';
        search.dispatchEvent(new Event('input', { bubbles: true }));
        const emptySearchText = document.getElementById('salesBody').textContent;

        // Clear search and edit the sale price from 145.50 -> 199.99
        search.value = '';
        search.dispatchEvent(new Event('input', { bubbles: true }));
        document.querySelector('.edit-btn').click();
        const addForm = document.getElementById('addForm');
        addForm.querySelector('input[name="sellPrice"]').value = '199.99';
        addForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await new Promise((r) => setTimeout(r, 300));

        const updatedTableText = document.getElementById('salesBody').textContent;
        return { enHeading, enGuide, emptySearchText, updatedTableText };
      })()`
    );

    assert.equal(dashChecks.enHeading, 'Recorded sales');
    assert.match(dashChecks.enGuide, /Quick Guide: EU DAC7/);
    assert.match(dashChecks.emptySearchText, /No sales recorded/);
    assert.match(dashChecks.updatedTableText, /199,99/);
    console.log('✔ [3/4] Real Dashboard UI: live sync, EN i18n, search filter & inline edit verified');

    // 4. Test real Service Worker message passing + real chrome.action.getBadgeText() transitions
    const badgeChecks = await cdp.eval(
      dashSession,
      `(async () => {
        const send = (msg) => new Promise((resolve) => chrome.runtime.sendMessage(msg, resolve));

        // Push Vinted from 199.99 -> 1,699.99 (85% warning)
        const r1 = await send({
          type: 'DAC7_ADD_SALE',
          payload: { platform: 'vinted', title: 'Camera Lens', sellPrice: 1500, paymentMethod: 'platform', reportable: true }
        });
        await new Promise((r) => setTimeout(r, 200));
        const warnBadge = await chrome.action.getBadgeText({});

        // Push Vinted to 2,099.99 (> 2,000 EUR exceeded!)
        const r2 = await send({
          type: 'DAC7_ADD_SALE',
          payload: { platform: 'vinted', title: 'Bike Frame', sellPrice: 400, paymentMethod: 'platform', reportable: true }
        });
        await new Promise((r) => setTimeout(r, 200));
        const exceededBadge = await chrome.action.getBadgeText({});

        return { s1: r1.stats.status, warnBadge, s2: r2.stats.status, exceededBadge };
      })()`
    );

    assert.equal(badgeChecks.s1, 'warning');
    assert.equal(badgeChecks.warnBadge, '85%');
    assert.equal(badgeChecks.s2, 'exceeded');
    assert.equal(badgeChecks.exceededBadge, 'DAC7');
    console.log(`✔ [4/4] Real MV3 Service Worker & Toolbar Badge verified (${badgeChecks.warnBadge} -> ${badgeChecks.exceededBadge})`);

    // Verify zero uncaught page exceptions
    const exceptions = cdp.events.filter((e) => e.method === 'Runtime.exceptionThrown');
    assert.equal(exceptions.length, 0, `Unexpected runtime exceptions: ${JSON.stringify(exceptions)}`);
    console.log('✔ Zero uncaught runtime exceptions across entire Chrome E2E session!');
  } finally {
    if (cdp) cdp.close();
    if (proc && !proc.killed) proc.kill('SIGKILL');
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error('✖ Real Chrome E2E test failed:', err);
  process.exit(1);
});

/**
 * Real Chrome / Chromium MV3 Extension E2E Test Suite (Zero Dependencies).
 *
 * Launches a REAL headless Chromium/Chrome browser with the unpacked MV3 extension loaded,
 * connects via Chrome DevTools Protocol (CDP) using Node's native WebSocket, and tests:
 *  1. Real MV3 Service Worker startup & extension ID discovery
 *  2. Real Chrome content-script injection + real Shadow DOM pill & Scan/+Sale clicks across ALL 9 marketplaces:
 *     - vinted.pl/my_orders/sold (Polish PLN -> EUR + cancelled filter + real Shadow DOM Scan click)
 *     - ebay.pl/mys/sold (My eBay Sold fallback + PLN -> EUR + real Shadow DOM Scan click)
 *     - kleinanzeigen.de/m-meine-auftraege.html (Sicher bezahlen + real Shadow DOM Scan click)
 *     - willhaben.at, leboncoin.fr, marktplaats.nl, es.wallapop.com, subito.it, etsy.com (real Shadow DOM +Sale modal submit)
 *  3. Real Popup UI (tab switching, Quick Add form, chrome.storage.local persistence)
 *  4. Real Dashboard UI (live sync, DE/EN language toggle, search/filter, inline edit)
 *  5. Real MV3 Service Worker & real chrome.action.getBadgeText() transitions (80% -> DAC7)
 *  6. Zero uncaught page/extension runtime exceptions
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
    this.handlers = new Map();
  }

  on(method, fn) {
    if (!this.handlers.has(method)) this.handlers.set(method, []);
    this.handlers.get(method).push(fn);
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
          const list = this.handlers.get(msg.method) || [];
          for (const fn of list) fn(msg.params, msg.sessionId);
        }
      });
    });
  }

  send(method, params = {}, sessionId = undefined) {
    const id = this.nextId++;
    const payload = sessionId ? { id, method, params, sessionId } : { id, method, params };
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('CDP timeout: ' + method));
      }, 15000);
      this.pending.set(id, {
        resolve(value) { clearTimeout(timer); resolve(value); },
        reject(error) { clearTimeout(timer); reject(error); }
      });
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
    '--use-mock-keychain',
    '--password-store=basic',
    '--disable-component-update',
    '--disable-sync',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-gpu',
    '--disable-background-networking',
    '--ignore-certificate-errors',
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

/**
 * Opens a real tab at `url`, intercepts the HTTP document via CDP Fetch.enable
 * to return `html` with 200 OK at the exact real origin (so Chrome's real manifest.json
 * content-script matcher injects the real extension scripts & Shadow DOM),
 * and runs `action` against the real Shadow DOM!
 */
async function testRealMarketplaceTab(cdp, { url, html, mode, expectedPillMetric }) {
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  await cdp.send('Page.enable', {}, sessionId);
  await cdp.send('Runtime.enable', {}, sessionId);
  await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*' }] }, sessionId);

  const onPaused = (params, sid) => {
    if (sid !== sessionId) return;
    if (params.resourceType === 'Document' && params.request.url.startsWith(url.replace(/\/$/, ''))) {
      const buf = Buffer.from(html, 'utf8');
      void cdp.send(
        'Fetch.fulfillRequest',
        {
          requestId: params.requestId,
          responseCode: 200,
          responseHeaders: [
            { name: 'Content-Type', value: 'text/html; charset=utf-8' },
            { name: 'Content-Length', value: String(buf.length) }
          ],
          body: buf.toString('base64')
        },
        sessionId
      );
    } else {
      void cdp.send('Fetch.failRequest', { requestId: params.requestId, errorReason: 'Aborted' }, sessionId);
    }
  };
  cdp.on('Fetch.requestPaused', onPaused);

  // Do not block on Page.navigate before Fetch.requestPaused fulfills the document
  const navPromise = cdp.send('Page.navigate', { url }, sessionId);
  await navPromise;

  // Wait for real Chrome MV3 content script to mount #dac7-guard-root Shadow DOM and render .pill
  await waitFor(
    () =>
      cdp.eval(
        sessionId,
        `Boolean(document.getElementById('dac7-guard-root')?.shadowRoot?.querySelector('.pill'))`
      ),
    { timeoutMs: 10000, label: `Shadow DOM pill on ${url}` }
  );

  let metricsAfter = '';
  if (mode === 'scan') {
    await cdp.eval(
      sessionId,
      `(() => {
        const root = document.getElementById('dac7-guard-root').shadowRoot;
        const scanBtn = root.querySelector('.pill-btn.secondary');
        if (!scanBtn) throw new Error('Scan button missing in Shadow DOM');
        scanBtn.click();
      })()`
    );
    metricsAfter = await waitFor(
      async () => {
        const m = await cdp.eval(
          sessionId,
          `document.getElementById('dac7-guard-root').shadowRoot.querySelector('.pill-metrics')?.textContent || ''`
        );
        return expectedPillMetric.test(m) ? m : null;
      },
      { timeoutMs: 6000, label: `updated pill metrics matching ${expectedPillMetric} on ${url}` }
    );
    if (/vinted|ebay/.test(url)) {
      await cdp.eval(sessionId, `(() => {
        const root = document.getElementById('dac7-guard-root').shadowRoot;
        root.querySelector('.toast')?.remove();
        root.querySelector('.pill-btn.secondary').click();
      })()`);
      const toast = await waitFor(
        () => cdp.eval(sessionId, `document.getElementById('dac7-guard-root').shadowRoot.querySelector('.toast')?.textContent`),
        { label: 'second scan result on ' + url }
      );
      assert.match(toast, /^0 .*\(1 /);
      const after = await cdp.eval(sessionId, `document.getElementById('dac7-guard-root').shadowRoot.querySelector('.pill-metrics').textContent`);
      assert.equal(after, metricsAfter);
    }
  } else if (mode === 'modal') {
    // Click "+ Sale" / "+ Verkauf", verify prefilled title & price in Shadow DOM modal, submit form!
    await cdp.eval(
      sessionId,
      `(() => {
        const root = document.getElementById('dac7-guard-root').shadowRoot;
        const addBtn = root.querySelector('.pill-btn:not(.secondary)');
        if (!addBtn) throw new Error('Add button missing in Shadow DOM');
        addBtn.click();
      })()`
    );
    await waitFor(
      () =>
        cdp.eval(
          sessionId,
          `Boolean(document.getElementById('dac7-guard-root')?.shadowRoot?.querySelector('form.modal-body'))`
        ),
      { timeoutMs: 5000, label: `Shadow DOM capture modal on ${url}` }
    );
    const modalCheck = await cdp.eval(
      sessionId,
      `(() => {
        const root = document.getElementById('dac7-guard-root').shadowRoot;
        const form = root.querySelector('form.modal-body');
        const title = form.querySelector('input[name="title"]').value;
        const price = form.querySelector('input[name="sellPrice"]').value;
        form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        return { title, price };
      })()`
    );
    assert.ok(modalCheck.title.length > 0, `Expected prefilled title on ${url}`);
    assert.ok(Number(modalCheck.price) > 0, `Expected prefilled EUR price on ${url}, got: ${modalCheck.price}`);
    metricsAfter = await waitFor(
      async () => {
        const m = await cdp.eval(
          sessionId,
          `document.getElementById('dac7-guard-root').shadowRoot.querySelector('.pill-metrics')?.textContent || ''`
        );
        return expectedPillMetric.test(m) ? m : null;
      },
      { timeoutMs: 6000, label: `updated pill metrics matching ${expectedPillMetric} on ${url}` }
    );
  }

  await cdp.send('Target.closeTarget', { targetId });
  return metricsAfter;
}

const MARKETPLACE_FIXTURES = [
  {
    name: 'Vinted PL (vinted.pl/my_orders/sold)',
    url: 'https://www.vinted.pl/my_orders/sold',
    mode: 'scan',
    expectedPillMetric: /1\/30/,
    html: `<!doctype html><html><body>
      <a data-order-date="${new Date().getFullYear()}-01-01" href="/inbox/900100200" class="web_ui__Cell__cell">
        <h4 class="web_ui__Text__title">iPhone 13 128GB</h4>
        <span class="web_ui__Text__subtitle">200,00 zł</span>
        <span>Zakończono</span>
      </a>
      <a data-order-date="${new Date().getFullYear()}-01-01" href="/inbox/900100201" class="web_ui__Cell__cell">
        <h4 class="web_ui__Text__title">Buty 42</h4>
        <span class="web_ui__Text__subtitle">90,00 zł</span>
        <span>Anulowano</span>
      </a>
    </body></html>`
  },
  {
    name: 'eBay PL (ebay.pl/mys/sold)',
    url: 'https://www.ebay.pl/mys/sold',
    mode: 'scan',
    expectedPillMetric: /1\/30/,
    html: `<!doctype html><html><body><main>
      <article class="sold-card"><span class="sold-date">2 sty ${new Date().getFullYear()}</span>
        <a href="/itm/295123456789">Garmin Fenix 7</a>
        <span>04-55555-66666</span>
        <span class="amount">1 000,00 zł</span>
        <span>Sprzedano</span>
      </article>
      <article class="sold-card"><span class="sold-date">2 sty ${new Date().getFullYear()}</span>
        <a href="/itm/295999999999">Anulowane zamówienie</a>
        <span>04-99999-00000</span>
        <span class="amount">300,00 zł</span>
        <span>Anulowano</span>
      </article>
    </main></body></html>`
  },
  {
    name: 'Kleinanzeigen DE (kleinanzeigen.de/m-meine-auftraege.html)',
    url: 'https://www.kleinanzeigen.de/m-meine-auftraege.html',
    mode: 'scan',
    expectedPillMetric: /1\/30/,
    html: `<!doctype html><html><body>
      <article class="aditem" data-adid="2987654321">
        <h2><a>Nintendo Switch OLED</a></h2>
        <span class="manageaditem-price">240 €</span>
        <span>Verkauft</span>
      </article>
    </body></html>`
  },
  {
    name: 'Willhaben AT (willhaben.at)',
    url: 'https://www.willhaben.at/iad/kaufen-und-verkaufen/d/rennrad-12345678/',
    mode: 'modal',
    expectedPillMetric: /0\/30/, // cash default -> non-reportable
    html: `<!doctype html><html><body>
      <h1>Rennrad Carbon</h1>
      <span data-testid="contact-box-price-box-price-value">€ 450</span>
    </body></html>`
  },
  {
    name: 'Leboncoin FR (leboncoin.fr)',
    url: 'https://www.leboncoin.fr/ad/electromenager/2345678901.htm',
    mode: 'modal',
    expectedPillMetric: /0\/30/, // cash default -> non-reportable
    html: `<!doctype html><html><body>
      <h1 data-qa-id="adview_title">Machine à café</h1>
      <span data-qa-id="adview_price">1\u00a0250 €</span>
    </body></html>`
  },
  {
    name: 'Marktplaats NL (marktplaats.nl)',
    url: 'https://www.marktplaats.nl/v/fietsen/m2109876543-stadsfiets',
    mode: 'modal',
    expectedPillMetric: /0\/30/,
    html: `<!doctype html><html><body>
      <h1 class="Listing-title">Stadsfiets Gazelle</h1>
      <span class="Listing-price">€ 180,00</span>
    </body></html>`
  },
  {
    name: 'Wallapop ES (es.wallapop.com)',
    url: 'https://es.wallapop.com/item/bicicleta-987654321',
    mode: 'modal',
    expectedPillMetric: /1\/30/, // platform default -> reportable
    html: `<!doctype html><html><body>
      <h1>Bicicleta montaña</h1>
      <span class="item-detail-price">210 €</span>
    </body></html>`
  },
  {
    name: 'Subito IT (subito.it)',
    url: 'https://www.subito.it/informatica/macbook-air-555666777.htm',
    mode: 'modal',
    expectedPillMetric: /0\/30/,
    html: `<!doctype html><html><body>
      <h1>MacBook Air M2</h1>
      <span class="Price_label">750 €</span>
    </body></html>`
  },
  {
    name: 'Etsy EU/UK (etsy.com, £100 -> €119)',
    url: 'https://www.etsy.com/your/orders/sold/listing/1234567890',
    mode: 'modal',
    expectedPillMetric: /1\/30/, // platform default -> reportable
    html: `<!doctype html><html><body>
      <h1>Handmade Ceramic Mug</h1>
      <span data-buy-box-region="price">£100.00</span>
    </body></html>`
  }
];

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
    console.log(`✔ [1/5] MV3 Service Worker loaded in real Chrome (extension ID: ${extId})`);

    // 2. Test REAL Chrome manifest injection + Shadow DOM pill + Scan/+Sale across ALL 9 marketplaces!
    for (const fx of MARKETPLACE_FIXTURES) {
      const metrics = await testRealMarketplaceTab(cdp, fx);
      console.log(`  ✔ Real Shadow DOM E2E: ${fx.name} -> ${metrics}`);
    }
    console.log(`✔ [2/5] All ${MARKETPLACE_FIXTURES.length} marketplace domains verified in real Chrome Shadow DOM!`);

    // 3. Open REAL Popup page and verify Vinted already has the scanned sale + Quick Add a 2nd sale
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

    const scanned = await cdp.eval(popupSession, `chrome.storage.local.get('dac7_guard_sales_v1').then(data =>
      data.dac7_guard_sales_v1.filter(s => ['vinted', 'ebay'].includes(s.platform)))`);
    assert.equal(scanned.length, 2);
    for (const sale of scanned) {
      assert.equal(sale.date, new Date().getFullYear() + (sale.platform === 'ebay' ? '-01-02' : '-01-01'));
    }

    const popupResult = await cdp.eval(
      popupSession,
      `(async () => {
        const tabs = Array.from(document.querySelectorAll('#platformTabs .tab'));
        const vintedTab = tabs.find((b) => b.textContent.trim() === 'Vinted');
        vintedTab.click();
        await new Promise((r) => setTimeout(r, 100));
        const beforeTx = document.getElementById('txLabel').textContent;

        document.getElementById('toggleAddBtn').click();
        const form = document.getElementById('quickAddForm');
        form.querySelector('input[name="title"]').value = 'Polish Vintage Jacket';
        form.querySelector('input[name="sellPrice"]').value = '145.50';
        form.querySelector('input[name="buyPrice"]').value = '80';
        form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

        await new Promise((r) => setTimeout(r, 300));
        return {
          beforeTx,
          txLabel: document.getElementById('txLabel').textContent,
          recentText: document.getElementById('recentList').textContent
        };
      })()`
    );

    assert.equal(popupResult.beforeTx, '1 / 30', 'Expected 1 Vinted sale already persisted from real Shadow DOM scan');
    assert.equal(popupResult.txLabel, '2 / 30');
    assert.match(popupResult.recentText, /Polish Vintage Jacket/);
    console.log(`✔ [3/5] Real Popup UI: Vinted synced (${popupResult.beforeTx} -> ${popupResult.txLabel})`);

    // 4. Open REAL Dashboard page, verify all 10 sales from all 9 platforms synced, test EN i18n, search & edit
    const dashUrl = `chrome-extension://${extId}/src/dashboard/dashboard.html`;
    const { targetId: dashTargetId } = await cdp.send('Target.createTarget', { url: dashUrl });
    const { sessionId: dashSession } = await cdp.send('Target.attachToTarget', {
      targetId: dashTargetId,
      flatten: true
    });
    await cdp.send('Runtime.enable', {}, dashSession);

    await waitFor(
      () => cdp.eval(dashSession, `document.querySelectorAll('#salesBody tr').length >= 10`),
      { label: 'all 10 multi-platform sales visible in dashboard' }
    );

    const dashChecks = await cdp.eval(
      dashSession,
      `(async () => {
        const langSelect = document.getElementById('langSelect');
        langSelect.value = 'en';
        langSelect.dispatchEvent(new Event('change', { bubbles: true }));
        await new Promise((r) => setTimeout(r, 200));
        const enHeading = document.querySelector('[data-i18n="recordedSales"]').textContent;
        const rowCount = document.querySelectorAll('#salesBody tr').length;

        const search = document.getElementById('searchInput');
        search.value = 'Handmade Ceramic Mug';
        search.dispatchEvent(new Event('input', { bubbles: true }));
        const etsyRowText = document.getElementById('salesBody').textContent;

        search.value = '';
        search.dispatchEvent(new Event('input', { bubbles: true }));
        return { enHeading, rowCount, etsyRowText };
      })()`
    );

    assert.equal(dashChecks.enHeading, 'Recorded sales');
    assert.equal(dashChecks.rowCount, 10);
    assert.match(dashChecks.etsyRowText, /119/);
    console.log(`✔ [4/5] Real Dashboard UI: all ${dashChecks.rowCount} sales from all 9 platforms synced + EN i18n + Etsy GBP->EUR verified`);

    // 5. Real Service Worker + Toolbar Badge transitions (80% warning -> DAC7 exceeded)
    const badgeChecks = await cdp.eval(
      dashSession,
      `(async () => {
        const send = (msg) => new Promise((resolve) => chrome.runtime.sendMessage(msg, resolve));
        const r1 = await send({
          type: 'DAC7_ADD_SALE',
          payload: { platform: 'vinted', title: 'Camera Lens', sellPrice: 1500, paymentMethod: 'platform', reportable: true }
        });
        await new Promise((r) => setTimeout(r, 200));
        const warnBadge = await chrome.action.getBadgeText({});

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
    assert.match(badgeChecks.warnBadge, /^\d+%$/);
    assert.equal(badgeChecks.s2, 'exceeded');
    assert.equal(badgeChecks.exceededBadge, 'DAC7');
    console.log(`✔ [5/5] Real MV3 Service Worker & Toolbar Badge verified (${badgeChecks.warnBadge} -> ${badgeChecks.exceededBadge})`);

    // Simulate a record from v0.2.3 in this isolated profile and confirm it through the editor.
    await cdp.eval(dashSession, `(async () => {
      const key = 'dac7_guard_sales_v1';
      const sales = (await chrome.storage.local.get(key))[key];
      const old = sales.find(s => s.platform === 'ebay');
      delete old.scanReviewed;
      await chrome.storage.local.set({ [key]: sales });
    })()`);
    await waitFor(() => cdp.eval(dashSession, `!document.querySelector('#scanReview').hidden &&
      !!document.querySelector('#salesBody .title-cell .badge')`), { label: 'older scan warning' });
    await cdp.eval(dashSession, `(() => {
      document.querySelector('#salesBody .title-cell .badge').closest('tr').querySelector('.edit-btn').click();
      const form = document.querySelector('#addForm');
      form.elements.date.value = (new Date().getFullYear() - 1) + '-12-31';
      form.requestSubmit();
    })()`);
    await waitFor(() => cdp.eval(dashSession, `(async () => {
      const { dac7_guard_sales_v1: sales } = await chrome.storage.local.get('dac7_guard_sales_v1');
      const old = sales.find(s => s.platform === 'ebay');
      return document.querySelector('#scanReview').hidden && old.scanReviewed &&
        old.date === (new Date().getFullYear() - 1) + '-12-31' && old.externalId === '04-55555-66666';
    })()`), { label: 'confirmed historical sale' });
    console.log('✔ Corrected a legacy scan in the dashboard and preserved its order ID');

    const exceptions = cdp.events.filter((e) => e.method === 'Runtime.exceptionThrown');
    assert.equal(exceptions.length, 0, `Unexpected runtime exceptions: ${JSON.stringify(exceptions)}`);
    console.log('✔ Zero uncaught runtime exceptions across entire real Chrome E2E session!');
  } finally {
    if (cdp) cdp.close();
    if (proc && proc.exitCode === null && proc.signalCode === null) {
      await new Promise(resolve => {
        const timeout = setTimeout(() => proc.kill('SIGKILL'), 3000);
        proc.once('exit', () => { clearTimeout(timeout); resolve(); });
        proc.kill('SIGTERM');
      });
    }
    fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 5 });
  }
}

run().catch((err) => {
  console.error('✖ Real Chrome E2E test failed:', err);
  process.exit(1);
});

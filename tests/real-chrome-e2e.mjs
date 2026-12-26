/**
 * Exhaustive Real Chrome / Chromium MV3 Extension E2E Test Suite (Zero Dependencies).
 *
 * Launches a REAL headless Chromium/Chrome browser with the unpacked MV3 extension loaded,
 * connects via Chrome DevTools Protocol (CDP) using Node's native WebSocket, and tests
 * EVERY feature end-to-end with zero mocks:
 *  [1/10] MV3 Service Worker boot & security/validation guards
 *  [2/10] All 9 marketplaces + 2dehands.be (10 real origins) Shadow-DOM, hostile CSS & detachment recovery
 *  [3/10] Vinted deep E2E (homepage SPA watcher, apex/wallet/transactions, nav exclusion, PL/FR dates, skip reasons)
 *  [4/10] eBay deep E2E (homepage SPA watcher, my.ebay.* subdomain, Seller Hub table date + shipping sibling, UK GBP)
 *  [5/10] Kleinanzeigen deep E2E (homepage excluded, ad prefill, delete prompt, messages guard, setting toggle)
 *  [6/10] Shadow-DOM modal/pill UX (Escape, backdrop click, formula title, dashboard link, live sync, dismiss)
 *  [7/10] Real Popup UI (10 tabs, defaults, Quick Add/Cancel, backdated year switch, delete, pill notice, CSV download)
 *  [8/10] Real Dashboard UI (DE/EN i18n, search/filter/year, § 23 EStG loss offset, inline add/edit, confirm dialogs, legacy review, print)
 *  [9/10] Real CSV export (BOM + formula neutralization), JSON backup, Clear All, JSON restore/dedupe & corrupt import
 * [10/10] Real Toolbar Badge & threshold edge cases (cash ignored, custom 70% warning, >€2,000 & 30-tx limits) + 0 exceptions
 */

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(process.cwd());
const CURRENT_YEAR = new Date().getFullYear();
const PREV_YEAR = CURRENT_YEAR - 1;
const SHORT_YEAR = String(CURRENT_YEAR).slice(-2);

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
      const macArm = path.join(
        pwCache,
        d,
        'chrome-mac-arm64',
        'Google Chrome for Testing.app',
        'Contents',
        'MacOS',
        'Google Chrome for Testing'
      );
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

  off(method, fn) {
    const list = this.handlers.get(method);
    if (!list) return;
    const idx = list.indexOf(fn);
    if (idx !== -1) list.splice(idx, 1);
  }

  async connect() {
    await new Promise((resolve, reject) => {
      this.ws = new WebSocket(this.wsUrl);
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', (err) => reject(new Error(`CDP WS error: ${err.message || err}`)), {
        once: true
      });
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
          for (const fn of [...list]) fn(msg.params, msg.sessionId);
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
        resolve(value) {
          clearTimeout(timer);
          resolve(value);
        },
        reject(error) {
          clearTimeout(timer);
          reject(error);
        }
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

async function waitFor(fn, { timeoutMs = 10000, intervalMs = 100, label = 'condition' } = {}) {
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

async function sleep(ms) {
  await new Promise((r) => setTimeout(r, ms));
}

function clearDirectory(dir) {
  for (const name of fs.readdirSync(dir)) {
    fs.rmSync(path.join(dir, name), { recursive: true, force: true });
  }
}

async function waitForDownload(downloadDir, filenamePattern, timeoutMs = 8000) {
  return waitFor(
    () => {
      const files = fs.readdirSync(downloadDir);
      for (const name of files) {
        if (name.endsWith('.crdownload') || name.endsWith('.tmp')) continue;
        if (!filenamePattern.test(name)) continue;
        const filePath = path.join(downloadDir, name);
        const stat = fs.statSync(filePath);
        if (stat.isFile() && stat.size > 0) {
          return { filePath, name, content: fs.readFileSync(filePath, 'utf8') };
        }
      }
      return null;
    },
    { timeoutMs, intervalMs: 100, label: `download matching ${filenamePattern}` }
  );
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

async function openInterceptedTab(cdp, { url, html, apiResponses = {} }) {
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  await cdp.send('Page.enable', {}, sessionId);
  await cdp.send('Runtime.enable', {}, sessionId);
  await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*' }] }, sessionId);

  const expectedPrefix = url.split('?')[0].split('#')[0].replace(/\/$/, '');
  const onPaused = (params, sid) => {
    if (sid !== sessionId) return;
    if (params.resourceType === 'Document' && params.request.url.startsWith(expectedPrefix)) {
      const buf = Buffer.from(html, 'utf8');
      void cdp
        .send(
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
        )
        .catch(() => {});
      return;
    }
    for (const [matchPath, jsonBody] of Object.entries(apiResponses)) {
      if (params.request.url.includes(matchPath)) {
        const buf = Buffer.from(JSON.stringify(jsonBody), 'utf8');
        void cdp
          .send(
            'Fetch.fulfillRequest',
            {
              requestId: params.requestId,
              responseCode: 200,
              responseHeaders: [
                { name: 'Content-Type', value: 'application/json; charset=utf-8' },
                { name: 'Content-Length', value: String(buf.length) }
              ],
              body: buf.toString('base64')
            },
            sessionId
          )
          .catch(() => {});
        return;
      }
    }
    void cdp
      .send('Fetch.failRequest', { requestId: params.requestId, errorReason: 'Aborted' }, sessionId)
      .catch(() => {});
  };
  cdp.on('Fetch.requestPaused', onPaused);

  await cdp.send('Page.navigate', { url }, sessionId);

  let closed = false;
  return {
    targetId,
    sessionId,
    async close() {
      if (closed) return;
      closed = true;
      cdp.off('Fetch.requestPaused', onPaused);
      await cdp.send('Target.closeTarget', { targetId }).catch(() => {});
    }
  };
}

async function triggerAndHandleConfirm(cdp, sessionId, clickExpr, accept) {
  let dialogMsg = null;
  let dialogTimer = null;
  const dialogPromise = new Promise((resolve, reject) => {
    dialogTimer = setTimeout(() => {
      cdp.off('Page.javascriptDialogOpening', onDialog);
      reject(new Error(`Timed out waiting for confirm dialog after: ${clickExpr}`));
    }, 6000);
    const onDialog = (params, sid) => {
      if (sid !== sessionId) return;
      clearTimeout(dialogTimer);
      cdp.off('Page.javascriptDialogOpening', onDialog);
      dialogMsg = params.message;
      void cdp
        .send('Page.handleJavaScriptDialog', { accept: Boolean(accept) }, sessionId)
        .then(() => resolve(dialogMsg), reject);
    };
    cdp.on('Page.javascriptDialogOpening', onDialog);
  });

  await cdp.eval(sessionId, `setTimeout(() => { ${clickExpr} }, 0); true;`);
  return dialogPromise;
}

async function waitForPill(cdp, sessionId, label = 'Shadow DOM pill') {
  await waitFor(
    () =>
      cdp.eval(
        sessionId,
        `Boolean(document.getElementById('dac7-guard-root')?.shadowRoot?.querySelector('.pill'))`
      ),
    { timeoutMs: 10000, label }
  );
}

async function assertHostAndPillVisible(cdp, sessionId, label) {
  const info = await cdp.eval(
    sessionId,
    `(() => {
      const host = document.getElementById('dac7-guard-root');
      const pill = host?.shadowRoot?.querySelector('.pill');
      if (!host || !pill) return { ok: false, reason: 'missing' };
      const hs = getComputedStyle(host);
      const ps = getComputedStyle(pill);
      const rect = pill.getBoundingClientRect();
      return {
        ok: hs.display !== 'none' && hs.visibility !== 'hidden' && Number(hs.opacity) > 0 && ps.visibility !== 'hidden' && Number(ps.opacity) > 0 && rect.width > 0 && rect.height > 0,
        fontFamily: ps.fontFamily
      };
    })()`
  );
  assert.equal(info.ok, true, `Expected visible host & pill on ${label}`);
  assert.ok(!/^"?times\b|^serif$/i.test(String(info.fontFamily || '').trim()), `Expected sans-serif font on ${label}, got: ${info.fontFamily}`);
}

async function clickScanAndReadToast(cdp, sessionId, label) {
  await cdp.eval(
    sessionId,
    `(() => {
      const root = document.getElementById('dac7-guard-root').shadowRoot;
      root.querySelector('.toast')?.remove();
      const scanBtn = root.querySelector('.pill-btn.secondary');
      if (!scanBtn) throw new Error('Scan button missing');
      scanBtn.click();
    })()`
  );
  return waitFor(
    () =>
      cdp.eval(
        sessionId,
        `document.getElementById('dac7-guard-root')?.shadowRoot?.querySelector('.toast')?.textContent || ''`
      ),
    { timeoutMs: 6000, label: `scan toast on ${label}` }
  );
}

async function getAllSales(cdp, extSession) {
  return cdp.eval(
    extSession,
    `chrome.storage.local.get('dac7_guard_sales_v1').then(d => Array.isArray(d.dac7_guard_sales_v1) ? d.dac7_guard_sales_v1 : [])`
  );
}

async function getSettings(cdp, extSession) {
  return cdp.eval(
    extSession,
    `chrome.storage.local.get('dac7_guard_settings_v1').then(d => d.dac7_guard_settings_v1 || {})`
  );
}

async function resetStorage(cdp, extSession) {
  await cdp.eval(
    extSession,
    `chrome.storage.local.set({ dac7_guard_sales_v1: [] })`
  );
  await waitFor(
    () => cdp.eval(extSession, `chrome.action.getBadgeText({}).then(t => t === '')`),
    { timeoutMs: 5000, label: 'badge reset to empty' }
  );
}

async function setFileInputFiles(cdp, sessionId, selector, filePaths) {
  const { root } = await cdp.send('DOM.getDocument', {}, sessionId);
  const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector }, sessionId);
  assert.ok(nodeId > 0, `Could not find file input ${selector}`);
  await cdp.send('DOM.setFileInputFiles', { nodeId, files: filePaths }, sessionId);
}

const HOSTILE_STYLE = `<style>html > div { display: none !important; visibility: hidden !important; opacity: 0 !important; }</style>`;

const MARKETPLACE_FIXTURES = [
  {
    name: 'Vinted PL (vinted.pl/my_orders/sold)',
    url: 'https://www.vinted.pl/my_orders/sold',
    mode: 'scan',
    expectedPillMetric: /1\/30/,
    html: `<!doctype html><html><head>${HOSTILE_STYLE}</head><body>
      <nav>
        <a data-order-date="${CURRENT_YEAR}-01-01" href="/my_orders/sold/900199999" class="web_ui__Cell__cell">
          <h4 class="web_ui__Text__title">Fake Nav Row</h4>
          <span class="web_ui__Text__subtitle">99,00 zł</span>
          <span>Zakończono</span>
        </a>
      </nav>
      <main>
        <a data-order-date="${CURRENT_YEAR}-01-01" href="/inbox/900100200" class="web_ui__Cell__cell">
          <h4 class="web_ui__Text__title">iPhone 13 128GB</h4>
          <span class="web_ui__Text__subtitle">200,00 zł</span>
          <span>Zakończono</span>
        </a>
        <a data-order-date="${CURRENT_YEAR}-01-01" href="/inbox/900100201" class="web_ui__Cell__cell">
          <h4 class="web_ui__Text__title">Buty 42</h4>
          <span class="web_ui__Text__subtitle">90,00 zł</span>
          <span>Anulowano</span>
        </a>
      </main>
    </body></html>`
  },
  {
    name: 'eBay PL (ebay.pl/mys/sold)',
    url: 'https://www.ebay.pl/mys/sold',
    mode: 'scan',
    expectedPillMetric: /1\/30/,
    html: `<!doctype html><html><head>${HOSTILE_STYLE}</head><body><main>
      <article class="sold-card"><span class="sold-date">2 sty ${CURRENT_YEAR}</span>
        <a href="/itm/295123456789">Garmin Fenix 7</a>
        <span>04-55555-66666</span>
        <span class="amount">1 000,00 zł</span>
        <span>Sprzedano</span>
      </article>
      <article class="sold-card"><span class="sold-date">2 sty ${CURRENT_YEAR}</span>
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
    html: `<!doctype html><html><head>${HOSTILE_STYLE}</head><body>
      <article class="aditem" data-adid="2987654321">
        <h2><a>Nintendo Switch OLED</a></h2>
        <span class="manageaditem-price">240 €</span>
        <span>Verkauft</span>
      </article>
      <article class="aditem" data-adid="2987654322">
        <h2><a>Stornierter Tisch</a></h2>
        <span class="manageaditem-price">90 €</span>
        <span>Storniert</span>
      </article>
      <article class="aditem" data-adid="2987654323">
        <h2><a>Mein Kauf Lampe</a></h2>
        <span class="manageaditem-price">30 €</span>
        <span>Gekauft</span>
      </article>
    </body></html>`
  },
  {
    name: 'Willhaben AT (willhaben.at)',
    url: 'https://www.willhaben.at/iad/kaufen-und-verkaufen/d/rennrad-12345678/',
    mode: 'modal',
    expectedPillMetric: /0\/30/,
    html: `<!doctype html><html><head>${HOSTILE_STYLE}</head><body>
      <h1>Rennrad Carbon</h1>
      <span data-testid="contact-box-price-box-price-value">€ 450</span>
    </body></html>`
  },
  {
    name: 'Leboncoin FR (leboncoin.fr)',
    url: 'https://www.leboncoin.fr/ad/electromenager/2345678901.htm',
    mode: 'modal',
    expectedPillMetric: /0\/30/,
    html: `<!doctype html><html><head>${HOSTILE_STYLE}</head><body>
      <h1 data-qa-id="adview_title">Machine à café</h1>
      <span data-qa-id="adview_price">1\u00a0250 €</span>
    </body></html>`
  },
  {
    name: 'Marktplaats NL (marktplaats.nl)',
    url: 'https://www.marktplaats.nl/v/fietsen/m2109876543-stadsfiets',
    mode: 'modal',
    expectedPillMetric: /0\/30/,
    html: `<!doctype html><html><head>${HOSTILE_STYLE}</head><body>
      <h1 class="Listing-title">Stadsfiets Gazelle</h1>
      <span class="Listing-price">€ 180,00</span>
    </body></html>`
  },
  {
    name: '2dehands BE (2dehands.be)',
    url: 'https://www.2dehands.be/v/audio/m2109876544-speaker',
    mode: 'modal',
    expectedPillMetric: /0\/30/,
    html: `<!doctype html><html><head>${HOSTILE_STYLE}</head><body>
      <h1 class="Listing-title">Sonos One SL</h1>
      <span class="Listing-price">€ 120,00</span>
    </body></html>`
  },
  {
    name: 'Wallapop ES (es.wallapop.com)',
    url: 'https://es.wallapop.com/item/bicicleta-987654321',
    mode: 'modal',
    expectedPillMetric: /1\/30/,
    html: `<!doctype html><html><head>${HOSTILE_STYLE}</head><body>
      <h1>Bicicleta montaña</h1>
      <span class="item-detail-price">210 €</span>
    </body></html>`
  },
  {
    name: 'Subito IT (subito.it)',
    url: 'https://www.subito.it/informatica/macbook-air-555666777.htm',
    mode: 'modal',
    expectedPillMetric: /0\/30/,
    html: `<!doctype html><html><head>${HOSTILE_STYLE}</head><body>
      <h1>MacBook Air M2</h1>
      <span class="Price_label">750 €</span>
    </body></html>`
  },
  {
    name: 'Etsy EU/UK (etsy.com, £100 -> €119)',
    url: 'https://www.etsy.com/your/orders/sold/listing/1234567890',
    mode: 'modal',
    expectedPillMetric: /1\/30/,
    html: `<!doctype html><html><head>${HOSTILE_STYLE}</head><body>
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
  const downloadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dac7-guard-downloads-'));
  let proc = null;
  let cdp = null;

  try {
    const launched = await launchChromeWithExtension(chromeBin, userDataDir);
    proc = launched.proc;
    cdp = new CdpClient(launched.wsUrl);
    await cdp.connect();
    await cdp.send('Browser.setDownloadBehavior', {
      behavior: 'allow',
      downloadPath: downloadDir,
      eventsEnabled: true
    });

    // =========================================================================
    // [1/10] MV3 Service Worker Boot & Security Validation
    // =========================================================================
    const swInfo = await waitFor(
      async () => {
        const { targetInfos } = await cdp.send('Target.getTargets');
        const sw = targetInfos.find(
          (t) =>
            t.type === 'service_worker' &&
            t.url.startsWith('chrome-extension://') &&
            t.url.includes('service-worker.js')
        );
        if (!sw) return null;
        return { targetId: sw.targetId, extId: new URL(sw.url).hostname };
      },
      { timeoutMs: 12000, label: 'MV3 service worker target' }
    );
    const extId = swInfo.extId;
    try {
      const { sessionId: swSession } = await cdp.send('Target.attachToTarget', {
        targetId: swInfo.targetId,
        flatten: true
      });
      await cdp.send('Runtime.enable', {}, swSession);
    } catch {
      // Service worker may briefly restart; page sessions still report extension errors
    }

    const dashUrl = `chrome-extension://${extId}/src/dashboard/dashboard.html`;
    let { targetId: dashTargetId } = await cdp.send('Target.createTarget', { url: dashUrl });
    let { sessionId: dashSession } = await cdp.send('Target.attachToTarget', {
      targetId: dashTargetId,
      flatten: true
    });
    await cdp.send('Page.enable', {}, dashSession);
    await cdp.send('Runtime.enable', {}, dashSession);
    await cdp.send('DOM.enable', {}, dashSession);

    await waitFor(
      () => cdp.eval(dashSession, `Boolean(document.getElementById('salesBody'))`),
      { label: 'dashboard boot' }
    );

    const swSecurity = await cdp.eval(
      dashSession,
      `(async () => {
        const send = (msg) => new Promise((resolve) => chrome.runtime.sendMessage(msg, resolve));
        const protoRes = await send({ type: 'DAC7_GET_SUMMARY', platform: '__proto__' });
        const bigBatch = Array.from({ length: 501 }, (_, i) => ({ platform: 'ebay', title: 'Item ' + i, sellPrice: 10 }));
        const bigRes = await send({ type: 'DAC7_ADD_SALES_BATCH', platform: 'ebay', payload: bigBatch });
        const missingVintedDate = await send({
          type: 'DAC7_ADD_SALES_BATCH',
          platform: 'vinted',
          payload: [{ platform: 'vinted', title: 'No Date', sellPrice: 20, externalId: '999001' }]
        });
        const missingEbayId = await send({
          type: 'DAC7_ADD_SALES_BATCH',
          platform: 'ebay',
          payload: [{ platform: 'ebay', title: 'No ID', sellPrice: 20, date: '${CURRENT_YEAR}-02-01' }]
        });
        const salesAfter = await chrome.storage.local.get('dac7_guard_sales_v1');
        return {
          protoOk: protoRes.ok,
          bigOk: bigRes.ok,
          missingVintedDateOk: missingVintedDate.ok,
          missingEbayIdOk: missingEbayId.ok,
          storedCount: Array.isArray(salesAfter.dac7_guard_sales_v1) ? salesAfter.dac7_guard_sales_v1.length : 0
        };
      })()`
    );
    assert.equal(swSecurity.protoOk, false, 'SW must reject __proto__ platform');
    assert.equal(swSecurity.bigOk, false, 'SW must reject >500 batch');
    assert.equal(swSecurity.missingVintedDateOk, false, 'SW must reject Vinted batch item without date');
    assert.equal(swSecurity.missingEbayIdOk, false, 'SW must reject eBay batch item without externalId');
    assert.equal(swSecurity.storedCount, 0, 'Rejected batches must not write records');
    console.log(`✔ [1/10] MV3 Service Worker loaded (${extId}) & all security/validation guards verified`);

    // =========================================================================
    // [2/10] All 9 Marketplaces + 2dehands.be (10 Real Origins) + Hostile CSS + Detach Recovery
    // =========================================================================
    for (const fx of MARKETPLACE_FIXTURES) {
      const tab = await openInterceptedTab(cdp, fx);
      try {
        await waitForPill(cdp, tab.sessionId, fx.name);
        await assertHostAndPillVisible(cdp, tab.sessionId, fx.name);

        if (fx.mode === 'scan') {
          const toast1 = await clickScanAndReadToast(cdp, tab.sessionId, `${fx.name} first scan`);
          assert.match(toast1, /^1 /, `Expected 1 newly scanned sale on ${fx.name}, got: ${toast1}`);
          const metrics1 = await waitFor(
            async () => {
              const m = await cdp.eval(
                tab.sessionId,
                `document.getElementById('dac7-guard-root').shadowRoot.querySelector('.pill-metrics')?.textContent || ''`
              );
              return fx.expectedPillMetric.test(m) ? m : null;
            },
            { label: `metrics after scan on ${fx.name}` }
          );

          // Repeated scan must be 100% idempotent
          const toast2 = await clickScanAndReadToast(cdp, tab.sessionId, `${fx.name} second scan`);
          assert.match(toast2, /^0 .*\(1 /, `Expected 0 new / 1 duplicate on ${fx.name}, got: ${toast2}`);
          const metrics2 = await cdp.eval(
            tab.sessionId,
            `document.getElementById('dac7-guard-root').shadowRoot.querySelector('.pill-metrics').textContent`
          );
          assert.equal(metrics2, metrics1);
          console.log(`  ✔ Real Shadow DOM scan + rescan: ${fx.name} -> ${metrics1}`);
        } else {
          await cdp.eval(
            tab.sessionId,
            `document.getElementById('dac7-guard-root').shadowRoot.querySelector('.pill-btn:not(.secondary)').click()`
          );
          await waitFor(
            () =>
              cdp.eval(
                tab.sessionId,
                `Boolean(document.getElementById('dac7-guard-root')?.shadowRoot?.querySelector('form.modal-body'))`
              ),
            { label: `modal on ${fx.name}` }
          );
          const modalCheck = await cdp.eval(
            tab.sessionId,
            `(() => {
              const form = document.getElementById('dac7-guard-root').shadowRoot.querySelector('form.modal-body');
              const title = form.querySelector('input[name="title"]').value;
              const price = form.querySelector('input[name="sellPrice"]').value;
              form.requestSubmit();
              return { title, price };
            })()`
          );
          assert.ok(modalCheck.title.length > 0, `Expected prefilled title on ${fx.name}`);
          assert.ok(Number(modalCheck.price) > 0, `Expected prefilled price on ${fx.name}`);
          const metrics = await waitFor(
            async () => {
              const m = await cdp.eval(
                tab.sessionId,
                `document.getElementById('dac7-guard-root').shadowRoot.querySelector('.pill-metrics')?.textContent || ''`
              );
              return fx.expectedPillMetric.test(m) ? m : null;
            },
            { label: `metrics after modal submit on ${fx.name}` }
          );
          console.log(`  ✔ Real Shadow DOM modal: ${fx.name} -> ${metrics}`);
        }

        // Verify AUTONOMOUS MutationObserver DOM detachment recovery on Willhaben tab (NO storage poke!)
        if (fx.name.startsWith('Willhaben')) {
          await cdp.eval(tab.sessionId, `document.getElementById('dac7-guard-root').remove()`);
          await waitForPill(cdp, tab.sessionId, 'Willhaben autonomously re-attached pill');
          await assertHostAndPillVisible(cdp, tab.sessionId, 'Willhaben after autonomous DOM detach');
        }
      } finally {
        await tab.close();
      }
    }
    console.log(`✔ [2/10] All ${MARKETPLACE_FIXTURES.length} marketplace origins verified (hostile CSS + detach recovery)!`);

    // =========================================================================
    // [3/10] Vinted Deep E2E
    // =========================================================================
    const vintedHome = await openInterceptedTab(cdp, {
      url: 'https://www.vinted.pl/',
      html: `<!doctype html><html><head>${HOSTILE_STYLE}</head><body><main><h1>Vinted Home</h1></main></body></html>`
    });
    try {
      await waitFor(
        () => cdp.eval(vintedHome.sessionId, `Boolean(document.getElementById('dac7-guard-root'))`),
        { label: 'Vinted homepage widget root' }
      );
      const hiddenOnHome = await cdp.eval(
        vintedHome.sessionId,
        `!document.getElementById('dac7-guard-root').shadowRoot.querySelector('.pill')`
      );
      assert.equal(hiddenOnHome, true, 'Vinted pill must be hidden on homepage');
      await cdp.eval(vintedHome.sessionId, `history.pushState({}, '', '/my_orders/sold')`);
      await waitForPill(cdp, vintedHome.sessionId, 'Vinted pill after real 1000ms SPA watcher');
    } finally {
      await vintedHome.close();
    }

    for (const extraVintedUrl of [
      'https://vinted.pl/wallet/balance',
      'https://www.vinted.pl/transactions/900100999'
    ]) {
      const vt = await openInterceptedTab(cdp, {
        url: extraVintedUrl,
        html: `<!doctype html><html><head>${HOSTILE_STYLE}</head><body><main><h1>Vinted Seller Page</h1></main></body></html>`
      });
      try {
        await waitForPill(cdp, vt.sessionId, extraVintedUrl);
        await assertHostAndPillVisible(cdp, vt.sessionId, extraVintedUrl);
      } finally {
        await vt.close();
      }
    }

    const vintedDeep = await openInterceptedTab(cdp, {
      url: 'https://www.vinted.pl/my_orders/sold',
      html: `<!doctype html><html><head>${HOSTILE_STYLE}</head><body>
        <nav>
          <a data-order-date="${CURRENT_YEAR}-03-01" href="/my_orders/sold/900999991" class="web_ui__Cell__cell">
            <h4 class="web_ui__Text__title">Fake Nav Order</h4><span>Zakończono 99,00 zł</span>
          </a>
        </nav>
        <main>
          <div class="web_ui__Cell__cell">
            <a href="/my_orders/sold/900200300">Details</a>
            <h4 class="web_ui__Text__title">Kurtka Zimowa</h4>
            <span class="shipping-fee">19,99 zł</span>
            <span>Data sprzedaży: 14 paź ${CURRENT_YEAR} r.</span>
            <span>Sprzedano 200,00 zł</span>
          </div>
          <div class="web_ui__Cell__cell">
            <a href="/my_orders/sold/900200301">Details</a>
            <h4 class="web_ui__Text__title">Stary Sweter</h4>
            <span>Data sprzedaży: 31.12.${PREV_YEAR}</span>
            <span>Sprzedano 100,00 zł</span>
          </div>
          <div class="web_ui__Cell__cell">
            <a href="/my_orders/sold/900200302">Details</a>
            <h4 class="web_ui__Text__title">Missing Date Item</h4>
            <span>Sprzedano 50,00 zł</span>
          </div>
          <div class="web_ui__Cell__cell" data-order-date="${CURRENT_YEAR}-04-01">
            <h4 class="web_ui__Text__title">Missing ID Item</h4>
            <span>Sprzedano 60,00 zł</span>
          </div>
        </main>
      </body></html>`
    });
    try {
      await waitForPill(cdp, vintedDeep.sessionId, 'Vinted deep sold page');
      const vDeepToast = await clickScanAndReadToast(cdp, vintedDeep.sessionId, 'Vinted deep scan');
      assert.match(vDeepToast, /^2 /, `Expected 2 newly recorded Vinted sales, got: ${vDeepToast}`);
      assert.match(vDeepToast, /1 (missing sale date|ohne Verkaufsdatum)/i, `Expected missing date skip reason, got: ${vDeepToast}`);
      assert.match(vDeepToast, /1 (missing order ID|ohne Bestell-ID)/i, `Expected missing ID skip reason, got: ${vDeepToast}`);

      const salesAfterVinted = await getAllSales(cdp, dashSession);
      const plCurrent = salesAfterVinted.find((s) => s.externalId === '900200300');
      const plPrev = salesAfterVinted.find((s) => s.externalId === '900200301');
      assert.equal(plCurrent?.date, `${CURRENT_YEAR}-10-14`);
      assert.equal(plCurrent?.sellPrice, 46.6);
      assert.equal(plPrev?.date, `${PREV_YEAR}-12-31`);
      assert.equal(salesAfterVinted.find((s) => s.externalId === '900999991'), undefined, 'Nav fake row must be ignored');
      assert.equal(salesAfterVinted.find((s) => s.externalId === '900200302'), undefined, 'Missing date must be skipped');

      const pillText = await cdp.eval(
        vintedDeep.sessionId,
        `document.getElementById('dac7-guard-root').shadowRoot.querySelector('.pill-metrics').textContent`
      );
      assert.match(pillText, /2\/30/, `Previous-year Vinted sale must NOT inflate current-year count, got: ${pillText}`);
    } finally {
      await vintedDeep.close();
    }

    const vintedFr = await openInterceptedTab(cdp, {
      url: 'https://www.vinted.fr/inbox',
      html: `<!doctype html><html><body><main>
        <a href="/inbox/900300101" data-order-date="${CURRENT_YEAR}-02-05" class="web_ui__Cell__cell">
          <h4 class="web_ui__Text__title">Achat Veste</h4><span>Acheté • 40,00 €</span>
        </a>
        <a href="/inbox/900300102" data-order-date="${CURRENT_YEAR}-02-05" class="web_ui__Cell__cell">
          <h4 class="web_ui__Text__title">Robe Réservée</h4><span>Réservé • 35,00 €</span>
        </a>
        <a href="/inbox/900300103" class="web_ui__Cell__cell">
          <h4 class="web_ui__Text__title">Manteau Laine</h4><span>Vendu le 5 févr. ${CURRENT_YEAR} • 55,00 €</span>
        </a>
      </main></body></html>`
    });
    try {
      await waitForPill(cdp, vintedFr.sessionId, 'Vinted FR inbox');
      const frToast = await clickScanAndReadToast(cdp, vintedFr.sessionId, 'Vinted FR inbox scan');
      assert.match(frToast, /^1 /, `Expected 1 valid FR sale, got: ${frToast}`);
      const frSale = (await getAllSales(cdp, dashSession)).find((s) => s.externalId === '900300103');
      assert.equal(frSale?.date, `${CURRENT_YEAR}-02-05`);
      assert.equal(frSale?.sellPrice, 55);
    } finally {
      await vintedFr.close();
    }
    console.log('✔ [3/10] Vinted deep E2E verified (SPA watcher, apex/wallet/tx, nav filter, PL/FR dates, skip reasons)');

    // =========================================================================
    // [4/10] eBay Deep E2E
    // =========================================================================
    const ebayHome = await openInterceptedTab(cdp, {
      url: 'https://www.ebay.pl/',
      html: `<!doctype html><html><head>${HOSTILE_STYLE}</head><body><main><h1>eBay Home</h1></main></body></html>`
    });
    try {
      await waitFor(
        () => cdp.eval(ebayHome.sessionId, `Boolean(document.getElementById('dac7-guard-root'))`),
        { label: 'eBay homepage widget root' }
      );
      const hiddenOnHome = await cdp.eval(
        ebayHome.sessionId,
        `!document.getElementById('dac7-guard-root').shadowRoot.querySelector('.pill')`
      );
      assert.equal(hiddenOnHome, true, 'eBay pill must be hidden on homepage');
      await cdp.eval(ebayHome.sessionId, `history.pushState({}, '', '/myb/Summary')`);
      await waitForPill(cdp, ebayHome.sessionId, 'eBay pill after real 1000ms SPA watcher');
    } finally {
      await ebayHome.close();
    }

    const myEbaySub = await openInterceptedTab(cdp, {
      url: 'https://my.ebay.pl/ws/eBayISAPI.dll?MyEbay',
      html: `<!doctype html><html><head>${HOSTILE_STYLE}</head><body><main><h1>My eBay Subdomain</h1></main></body></html>`
    });
    try {
      await waitForPill(cdp, myEbaySub.sessionId, 'my.ebay.pl subdomain');
      await assertHostAndPillVisible(cdp, myEbaySub.sessionId, 'my.ebay.pl subdomain');
    } finally {
      await myEbaySub.close();
    }

    const ebayTable = await openInterceptedTab(cdp, {
      url: 'https://www.ebay.de/sh/ord?filter=status:ALL_ORDERS',
      html: `<!doctype html><html><head>${HOSTILE_STYLE}</head><body><main>
        <table>
          <thead><tr><th>Order</th><th>Item</th><th>Date sold</th><th>Total</th></tr></thead>
          <tbody>
            <tr data-order-id="08-77777-88888">
              <td><a href="/ord/details/08-77777-88888">08-77777-88888</a></td>
              <td><a href="/itm/112233445566">Vintage Lens</a></td>
              <td>15-Mar-${SHORT_YEAR}</td>
              <td><span class="shipping-cost">4,99 €</span> 125,00 €</td>
            </tr>
          </tbody>
        </table>
      </main></body></html>`
    });
    try {
      await waitForPill(cdp, ebayTable.sessionId, 'eBay Seller Hub table');
      await assertHostAndPillVisible(cdp, ebayTable.sessionId, 'eBay Seller Hub table');
      const t1 = await clickScanAndReadToast(cdp, ebayTable.sessionId, 'eBay table first scan');
      assert.match(t1, /^1 /);
      const t2 = await clickScanAndReadToast(cdp, ebayTable.sessionId, 'eBay table rescan');
      assert.match(t2, /^0 .*\(1 /);
      const tableSale = (await getAllSales(cdp, dashSession)).find((s) => s.externalId === '08-77777-88888');
      assert.equal(tableSale?.date, `${CURRENT_YEAR}-03-15`);
      assert.equal(tableSale?.sellPrice, 125, 'Price must be 125, never 26125');
    } finally {
      await ebayTable.close();
    }

    const ebaySkipped = await openInterceptedTab(cdp, {
      url: 'https://www.ebay.pl/mys/sold',
      html: `<!doctype html><html><body><main>
        <article class="sold-card" data-order-date="${CURRENT_YEAR}-03-10">
          <a href="/itm/295111111111">Listing Only No Order ID</a>
          <span class="amount">100,00 zł</span>
        </article>
        <article class="sold-card" data-order-id="09-12345-67890">
          <a href="/itm/295222222222">No Date Order</a>
          <span class="amount">200,00 zł</span>
        </article>
      </main></body></html>`
    });
    try {
      await waitForPill(cdp, ebaySkipped.sessionId, 'eBay skipped test');
      const skipToast = await clickScanAndReadToast(cdp, ebaySkipped.sessionId, 'eBay skipped toast');
      assert.match(skipToast, /1 (missing order ID|ohne Bestell-ID)/i, `Expected missing ID reason, got: ${skipToast}`);
      assert.match(skipToast, /1 (missing sale date|ohne Verkaufsdatum)/i, `Expected missing date reason, got: ${skipToast}`);
      const allAfterSkip = await getAllSales(cdp, dashSession);
      assert.equal(allAfterSkip.find((s) => s.externalId === '295111111111'), undefined, 'Must never use /itm/ listing ID');
      assert.equal(allAfterSkip.find((s) => s.externalId === '09-12345-67890'), undefined, 'Must skip row missing date');
    } finally {
      await ebaySkipped.close();
    }

    const ebayUk = await openInterceptedTab(cdp, {
      url: 'https://www.ebay.co.uk/mye/myebay/sold',
      html: `<!doctype html><html><body><main>
        <article class="order-card" data-order-date="${CURRENT_YEAR}-04-02">
          <a href="/itm/334455667788">Lego Star Wars</a>
          <span>07-33333-44444</span>
          <span class="price">£100.00</span>
          <span>Paid</span>
        </article>
      </main></body></html>`
    });
    try {
      await waitForPill(cdp, ebayUk.sessionId, 'eBay UK sold');
      const ukToast = await clickScanAndReadToast(cdp, ebayUk.sessionId, 'eBay UK scan');
      assert.match(ukToast, /^1 /);
      const ukSale = (await getAllSales(cdp, dashSession)).find((s) => s.externalId === '07-33333-44444');
      assert.equal(ukSale?.sellPrice, 119);
      assert.equal(ukSale?.date, `${CURRENT_YEAR}-04-02`);
    } finally {
      await ebayUk.close();
    }
    console.log('✔ [4/10] eBay deep E2E verified (SPA watcher, subdomain, Seller Hub table + shipping sibling, skip reasons, UK GBP)');

    // =========================================================================
    // [5/10] Kleinanzeigen Deep E2E
    // =========================================================================
    const kaHome = await openInterceptedTab(cdp, {
      url: 'https://www.kleinanzeigen.de/',
      html: `<!doctype html><html><body><h1>Kleinanzeigen Home</h1></body></html>`
    });
    try {
      await sleep(500);
      const hasRoot = await cdp.eval(kaHome.sessionId, `Boolean(document.getElementById('dac7-guard-root'))`);
      assert.equal(hasRoot, false, 'Kleinanzeigen homepage must NOT mount #dac7-guard-root');
    } finally {
      await kaHome.close();
    }

    const kaAd = await openInterceptedTab(cdp, {
      url: 'https://www.kleinanzeigen.de/s-anzeige/fahrrad-28-zoll/3012345678-217-1234',
      html: `<!doctype html><html><body>
        <h1 id="viewad-title">Reserviert • Fahrrad 28 Zoll</h1>
        <span id="viewad-price">185 € VB</span>
      </body></html>`
    });
    try {
      await waitForPill(cdp, kaAd.sessionId, 'Kleinanzeigen ad page');
      await cdp.eval(
        kaAd.sessionId,
        `document.getElementById('dac7-guard-root').shadowRoot.querySelector('.pill-btn:not(.secondary)').click()`
      );
      const adModal = await waitFor(
        () =>
          cdp.eval(
            kaAd.sessionId,
            `(() => {
              const form = document.getElementById('dac7-guard-root')?.shadowRoot?.querySelector('form.modal-body');
              if (!form) return null;
              const info = {
                title: form.querySelector('input[name="title"]').value,
                price: form.querySelector('input[name="sellPrice"]').value,
                pm: form.querySelector('select[name="paymentMethod"]').value
              };
              form.requestSubmit();
              return info;
            })()`
          ),
        { label: 'Kleinanzeigen ad prefill modal' }
      );
      assert.equal(adModal.title, 'Fahrrad 28 Zoll');
      assert.equal(adModal.price, '185');
      assert.equal(adModal.pm, 'cash');
      await waitFor(
        async () => (await getAllSales(cdp, dashSession)).some((s) => s.externalId === '3012345678' && s.reportable === false),
        { label: 'Kleinanzeigen ad sale saved as non-reportable' }
      );
    } finally {
      await kaAd.close();
    }

    const kaAdsHtml = `<!doctype html><html><body>
      <article class="manageaditem" data-adid="3099988877">
        <h2><a href="/s-anzeige/monitor/3099988877">Dell 27 Monitor</a></h2>
        <span class="manageaditem-price">175 €</span>
        <button type="button" id="delAdBtn">Anzeige löschen</button>
      </article>
    </body></html>`;
    const kaMyAds = await openInterceptedTab(cdp, {
      url: 'https://www.kleinanzeigen.de/m-meine-anzeigen.html',
      html: kaAdsHtml
    });
    try {
      await waitForPill(cdp, kaMyAds.sessionId, 'Kleinanzeigen meine-anzeigen');
      await cdp.eval(kaMyAds.sessionId, `document.getElementById('delAdBtn').click()`);
      const delModal = await waitFor(
        () =>
          cdp.eval(
            kaMyAds.sessionId,
            `(() => {
              const form = document.getElementById('dac7-guard-root')?.shadowRoot?.querySelector('form.modal-body');
              if (!form) return null;
              const info = {
                title: form.querySelector('input[name="title"]').value,
                price: form.querySelector('input[name="sellPrice"]').value
              };
              form.requestSubmit();
              return info;
            })()`
          ),
        { label: 'Kleinanzeigen delete-prompt modal' }
      );
      assert.equal(delModal.title, 'Dell 27 Monitor');
      assert.equal(delModal.price, '175');
      await waitFor(
        async () => (await getAllSales(cdp, dashSession)).some((s) => s.externalId === '3099988877'),
        { label: 'Kleinanzeigen delete-prompt sale saved' }
      );
    } finally {
      await kaMyAds.close();
    }

    const kaMessages = await openInterceptedTab(cdp, {
      url: 'https://www.kleinanzeigen.de/m-nachrichten.html',
      html: `<!doctype html><html><body>
        <article class="manageaditem" data-adid="3099900001">
          <h2>Chat Nachricht</h2>
          <button type="button" id="delChatBtn">Löschen</button>
        </article>
      </body></html>`
    });
    try {
      await waitForPill(cdp, kaMessages.sessionId, 'Kleinanzeigen messages');
      await cdp.eval(kaMessages.sessionId, `document.getElementById('delChatBtn').click()`);
      await sleep(400);
      const modalOpened = await cdp.eval(
        kaMessages.sessionId,
        `Boolean(document.getElementById('dac7-guard-root')?.shadowRoot?.querySelector('form.modal-body'))`
      );
      assert.equal(modalOpened, false, 'Deleting a chat message must NOT open capture modal');
    } finally {
      await kaMessages.close();
    }

    // Verify live toggle on an ALREADY-OPEN m-meine-anzeigen.html tab (no reload!)
    const kaLiveToggle = await openInterceptedTab(cdp, {
      url: 'https://www.kleinanzeigen.de/m-meine-anzeigen.html',
      html: kaAdsHtml
    });
    try {
      await waitForPill(cdp, kaLiveToggle.sessionId, 'Kleinanzeigen meine-anzeigen (live toggle)');
      await cdp.eval(
        dashSession,
        `(() => {
          const cb = document.getElementById('captureDeleteCheck');
          cb.checked = false;
          cb.dispatchEvent(new Event('change', { bubbles: true }));
        })()`
      );
      await waitFor(
        async () => (await getSettings(cdp, dashSession)).captureDeletePrompt === false,
        { label: 'captureDeletePrompt disabled' }
      );
      await sleep(150);
      await cdp.eval(kaLiveToggle.sessionId, `document.getElementById('delAdBtn').click()`);
      await sleep(450);
      const modalOpened = await cdp.eval(
        kaLiveToggle.sessionId,
        `Boolean(document.getElementById('dac7-guard-root')?.shadowRoot?.querySelector('form.modal-body'))`
      );
      assert.equal(modalOpened, false, 'Live captureDeletePrompt OFF must suppress delete-prompt modal on already-open tab');
    } finally {
      await kaLiveToggle.close();
    }
    // Re-enable captureDeletePrompt
    await cdp.eval(
      dashSession,
      `(() => {
        const cb = document.getElementById('captureDeleteCheck');
        cb.checked = true;
        cb.dispatchEvent(new Event('change', { bubbles: true }));
      })()`
    );
    await waitFor(
      async () => (await getSettings(cdp, dashSession)).captureDeletePrompt === true,
      { label: 'captureDeletePrompt re-enabled' }
    );
    console.log('✔ [5/10] Kleinanzeigen deep E2E verified (home excluded, ad prefill, delete prompt, messages guard, setting toggle)');

    // =========================================================================
    // [6/10] Shadow-DOM Modal & Pill UX + Cross-Tab Live Sync
    // =========================================================================
    const uxTab = await openInterceptedTab(cdp, {
      url: 'https://www.vinted.pl/my_orders/sold',
      html: `<!doctype html><html><body><main><h1>UX Test</h1></main></body></html>`
    });
    try {
      await waitForPill(cdp, uxTab.sessionId, 'UX tab pill');

      // Escape closes modal
      await cdp.eval(
        uxTab.sessionId,
        `document.getElementById('dac7-guard-root').shadowRoot.querySelector('.pill-btn:not(.secondary)').click()`
      );
      await waitFor(
        () => cdp.eval(uxTab.sessionId, `Boolean(document.getElementById('dac7-guard-root').shadowRoot.querySelector('form.modal-body'))`),
        { label: 'UX modal open for Escape' }
      );
      await cdp.eval(
        uxTab.sessionId,
        `document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`
      );
      await waitFor(
        () => cdp.eval(uxTab.sessionId, `!document.getElementById('dac7-guard-root').shadowRoot.querySelector('.backdrop')`),
        { label: 'UX modal closed by Escape' }
      );

      // Backdrop click closes modal
      await cdp.eval(
        uxTab.sessionId,
        `document.getElementById('dac7-guard-root').shadowRoot.querySelector('.pill-btn:not(.secondary)').click()`
      );
      await waitFor(
        () => cdp.eval(uxTab.sessionId, `Boolean(document.getElementById('dac7-guard-root').shadowRoot.querySelector('.backdrop'))`),
        { label: 'UX modal open for backdrop click' }
      );
      await cdp.eval(
        uxTab.sessionId,
        `document.getElementById('dac7-guard-root').shadowRoot.querySelector('.backdrop').click()`
      );
      await waitFor(
        () => cdp.eval(uxTab.sessionId, `!document.getElementById('dac7-guard-root').shadowRoot.querySelector('.backdrop')`),
        { label: 'UX modal closed by backdrop click' }
      );

      // Submit formula-injection title + short-term non-everyday sale
      await cdp.eval(
        uxTab.sessionId,
        `document.getElementById('dac7-guard-root').shadowRoot.querySelector('.pill-btn:not(.secondary)').click()`
      );
      await waitFor(
        () => cdp.eval(uxTab.sessionId, `Boolean(document.getElementById('dac7-guard-root').shadowRoot.querySelector('form.modal-body'))`),
        { label: 'UX modal open for formula-injection submit' }
      );
      const beforeMetrics = await cdp.eval(
        uxTab.sessionId,
        `document.getElementById('dac7-guard-root').shadowRoot.querySelector('.pill-metrics').textContent`
      );
      await cdp.eval(
        uxTab.sessionId,
        `(() => {
          const form = document.getElementById('dac7-guard-root').shadowRoot.querySelector('form.modal-body');
          form.querySelector('input[name="title"]').value = "=CMD|' /C calc'!A0";
          form.querySelector('input[name="sellPrice"]').value = '300';
          form.querySelector('input[name="buyPrice"]').value = '200';
          form.querySelector('input[name="isEverydayItem"]').checked = false;
          form.querySelector('input[name="heldUnderOneYear"]').checked = true;
          form.querySelector('input[name="note"]').value = 'Formula Test';
          form.requestSubmit();
        })()`
      );
      await waitFor(
        async () => (await getAllSales(cdp, dashSession)).some((s) => s.title === "=CMD|' /C calc'!A0"),
        { label: 'formula-injection sale saved' }
      );

      // Cross-tab live sync check when another page adds a Vinted sale
      await waitFor(
        async () => {
          const m = await cdp.eval(
            uxTab.sessionId,
            `document.getElementById('dac7-guard-root').shadowRoot.querySelector('.pill-metrics').textContent`
          );
          return m !== beforeMetrics;
        },
        { label: 'UX pill metrics updated after submit' }
      );
      const metricsBeforeExternal = await cdp.eval(
        uxTab.sessionId,
        `document.getElementById('dac7-guard-root').shadowRoot.querySelector('.pill-metrics').textContent`
      );
      await cdp.eval(
        dashSession,
        `new Promise(resolve => chrome.runtime.sendMessage({
          type: 'DAC7_ADD_SALE',
          payload: { platform: 'vinted', title: 'Live Sync Item', sellPrice: 25, paymentMethod: 'platform', reportable: true, date: '${CURRENT_YEAR}-05-01' }
        }, resolve))`
      );
      await waitFor(
        async () => {
          const m = await cdp.eval(
            uxTab.sessionId,
            `document.getElementById('dac7-guard-root').shadowRoot.querySelector('.pill-metrics').textContent`
          );
          return m !== metricsBeforeExternal;
        },
        { label: 'cross-tab live sync on open marketplace pill' }
      );

      // Clicking .pill-info genuinely opens a NEW Dashboard tab via DAC7_OPEN_DASHBOARD
      await cdp.send('Target.closeTarget', { targetId: dashTargetId });
      await sleep(150);
      await cdp.eval(
        uxTab.sessionId,
        `document.getElementById('dac7-guard-root').shadowRoot.querySelector('.pill-info').click()`
      );
      const openedDash = await waitFor(
        async () => {
          const { targetInfos } = await cdp.send('Target.getTargets');
          return targetInfos.find((t) => t.url === dashUrl) || null;
        },
        { timeoutMs: 6000, label: 'DAC7_OPEN_DASHBOARD opened fresh tab' }
      );
      dashTargetId = openedDash.targetId;
      ({ sessionId: dashSession } = await cdp.send('Target.attachToTarget', {
        targetId: dashTargetId,
        flatten: true
      }));
      await cdp.send('Page.enable', {}, dashSession);
      await cdp.send('Runtime.enable', {}, dashSession);
      await cdp.send('DOM.enable', {}, dashSession);
      await waitFor(
        () => cdp.eval(dashSession, `Boolean(document.getElementById('salesBody'))`),
        { label: 'fresh dashboard tab booted' }
      );

      // Clicking .pill-close dismisses pill for session
      await cdp.eval(
        uxTab.sessionId,
        `document.getElementById('dac7-guard-root').shadowRoot.querySelector('.pill-close').click()`
      );
      const dismissed = await cdp.eval(
        uxTab.sessionId,
        `!document.getElementById('dac7-guard-root').shadowRoot.querySelector('.pill')`
      );
      assert.equal(dismissed, true, 'Pill close button must dismiss pill');
    } finally {
      await uxTab.close();
    }
    console.log('✔ [6/10] Shadow-DOM modal/pill UX & cross-tab live sync verified');

    // =========================================================================
    // [7/10] Real Popup UI Complete Flow
    // =========================================================================
    const livePillTab = await openInterceptedTab(cdp, {
      url: 'https://www.vinted.pl/my_orders/sold',
      html: `<!doctype html><html><body><main><h1>Live Pill Setting Sync</h1></main></body></html>`
    });
    const popupUrl = `chrome-extension://${extId}/src/popup/popup.html`;
    const { targetId: popupTargetId } = await cdp.send('Target.createTarget', { url: popupUrl });
    const { sessionId: popupSession } = await cdp.send('Target.attachToTarget', {
      targetId: popupTargetId,
      flatten: true
    });
    await cdp.send('Page.enable', {}, popupSession);
    await cdp.send('Runtime.enable', {}, popupSession);

    try {
      await waitForPill(cdp, livePillTab.sessionId, 'livePillTab before disabling');
      await waitFor(
        () => cdp.eval(popupSession, `document.querySelectorAll('#platformTabs .tab').length === 10`),
        { label: 'all 10 popup platform tabs' }
      );

      // Verify tab defaults (Kleinanzeigen -> cash, Vinted -> platform)
      const defaults = await cdp.eval(
        popupSession,
        `(() => {
          const tabs = Array.from(document.querySelectorAll('#platformTabs .tab'));
          const pm = document.querySelector('#quickAddForm select[name="paymentMethod"]');
          const kaPm = pm.value;
          tabs.find(b => b.textContent.trim() === 'Vinted').click();
          const vintedPm = pm.value;
          return { kaPm, vintedPm };
        })()`
      );
      assert.equal(defaults.kaPm, 'cash');
      assert.equal(defaults.vintedPm, 'platform');

      // Quick Add toggle & Cancel
      await cdp.eval(popupSession, `document.getElementById('toggleAddBtn').click()`);
      assert.equal(
        await cdp.eval(popupSession, `!document.getElementById('quickAddForm').classList.contains('hidden')`),
        true
      );
      await cdp.eval(popupSession, `document.getElementById('cancelAddBtn').click()`);
      assert.equal(
        await cdp.eval(popupSession, `document.getElementById('quickAddForm').classList.contains('hidden')`),
        true
      );

      // Submit backdated previous-year sale -> yearSelect switches to PREV_YEAR automatically
      await cdp.eval(
        popupSession,
        `(() => {
          document.getElementById('toggleAddBtn').click();
          const form = document.getElementById('quickAddForm');
          form.querySelector('input[name="title"]').value = 'Backdated Popup Jacket';
          form.querySelector('input[name="sellPrice"]').value = '77.50';
          form.querySelector('input[name="date"]').value = '${PREV_YEAR}-06-15';
          form.requestSubmit();
        })()`
      );
      await waitFor(
        () =>
          cdp.eval(
            popupSession,
            `document.getElementById('yearSelect').value === '${PREV_YEAR}' && document.getElementById('recentList').textContent.includes('Backdated Popup Jacket')`
          ),
        { label: 'popup auto-switched to previous year and displayed backdated sale' }
      );

      // Delete backdated sale via Popup × button
      await cdp.eval(
        popupSession,
        `(() => {
          const item = Array.from(document.querySelectorAll('#recentList .recent-item')).find(li => li.textContent.includes('Backdated Popup Jacket'));
          item.querySelector('.del-btn').click();
        })()`
      );
      await waitFor(
        async () => !(await getAllSales(cdp, dashSession)).some((s) => s.title === 'Backdated Popup Jacket'),
        { label: 'popup delete removed sale from storage' }
      );

      // Disable showFloatingPill -> #pillDisabledNotice appears AND live pill hides
      await cdp.eval(
        popupSession,
        `chrome.storage.local.get('dac7_guard_settings_v1').then(d => chrome.storage.local.set({ dac7_guard_settings_v1: { ...(d.dac7_guard_settings_v1 || {}), showFloatingPill: false } }))`
      );
      await waitFor(
        () => cdp.eval(popupSession, `!document.getElementById('pillDisabledNotice').classList.contains('hidden')`),
        { label: 'popup pillDisabledNotice shown' }
      );
      await waitFor(
        () => cdp.eval(livePillTab.sessionId, `!document.getElementById('dac7-guard-root').shadowRoot.querySelector('.pill')`),
        { label: 'live pill hidden when disabled' }
      );

      // Click #enablePillBtn -> notice hides AND live pill reappears
      await cdp.eval(popupSession, `document.getElementById('enablePillBtn').click()`);
      await waitFor(
        () => cdp.eval(popupSession, `document.getElementById('pillDisabledNotice').classList.contains('hidden')`),
        { label: 'popup pillDisabledNotice hidden after re-enable' }
      );
      await waitForPill(cdp, livePillTab.sessionId, 'live pill reappeared after re-enable');

      // Real CSV download from Popup
      clearDirectory(downloadDir);
      await cdp.eval(popupSession, `document.getElementById('csvExportBtn').click()`);
      const popupCsv = await waitForDownload(downloadDir, /\.csv$/i);
      assert.ok(popupCsv.content.startsWith('\uFEFF'), 'Popup CSV must start with UTF-8 BOM');
      assert.ok(popupCsv.content.includes('Stary Sweter'), 'Popup CSV for selected PREV_YEAR must contain previous-year sale');
    } finally {
      await livePillTab.close();
      await cdp.send('Target.closeTarget', { targetId: popupTargetId }).catch(() => {});
    }
    console.log('✔ [7/10] Real Popup UI verified (10 tabs, defaults, backdated switch, delete, pill notice sync, CSV download)');

    // =========================================================================
    // [8/10] Real Dashboard UI Complete Flow
    // =========================================================================
    // Ensure dashboard year is CURRENT_YEAR
    await cdp.eval(
      dashSession,
      `(() => {
        const sel = document.getElementById('yearSelect');
        sel.value = '${CURRENT_YEAR}';
        sel.dispatchEvent(new Event('change', { bubbles: true }));
      })()`
    );

    // Language toggle EN -> DE -> EN
    const i18nToggle = await cdp.eval(
      dashSession,
      `(async () => {
        const sel = document.getElementById('langSelect');
        sel.value = 'en';
        sel.dispatchEvent(new Event('change', { bubbles: true }));
        await new Promise(r => setTimeout(r, 150));
        const en = document.querySelector('[data-i18n="recordedSales"]').textContent;
        sel.value = 'de';
        sel.dispatchEvent(new Event('change', { bubbles: true }));
        await new Promise(r => setTimeout(r, 150));
        const de = document.querySelector('[data-i18n="recordedSales"]').textContent;
        sel.value = 'en';
        sel.dispatchEvent(new Event('change', { bubbles: true }));
        await new Promise(r => setTimeout(r, 150));
        return { en, de };
      })()`
    );
    assert.equal(i18nToggle.en, 'Recorded sales');
    assert.equal(i18nToggle.de, 'Erfasste Verkäufe');

    // Search & Platform filter
    const filterCheck = await cdp.eval(
      dashSession,
      `(() => {
        const search = document.getElementById('searchInput');
        const pf = document.getElementById('platformFilter');
        search.value = 'Handmade Ceramic Mug';
        search.dispatchEvent(new Event('input', { bubbles: true }));
        const etsyRows = document.querySelectorAll('#salesBody tr').length;
        const etsyText = document.getElementById('salesBody').textContent;
        search.value = '';
        search.dispatchEvent(new Event('input', { bubbles: true }));
        pf.value = 'etsy';
        pf.dispatchEvent(new Event('change', { bubbles: true }));
        const pfRows = document.querySelectorAll('#salesBody tr').length;
        pf.value = 'all';
        pf.dispatchEvent(new Event('change', { bubbles: true }));
        return { etsyRows, etsyText, pfRows };
      })()`
    );
    assert.equal(filterCheck.etsyRows, 1);
    assert.match(filterCheck.etsyText, /119/);
    assert.equal(filterCheck.pfRows, 1);

    // Year switcher to PREV_YEAR shows previous-year Vinted sale
    const prevYearText = await cdp.eval(
      dashSession,
      `(() => {
        const sel = document.getElementById('yearSelect');
        sel.value = '${PREV_YEAR}';
        sel.dispatchEvent(new Event('change', { bubbles: true }));
        const text = document.getElementById('salesBody').textContent;
        sel.value = '${CURRENT_YEAR}';
        sel.dispatchEvent(new Event('change', { bubbles: true }));
        return text;
      })()`
    );
    assert.match(prevYearText, /Stary Sweter/);

    // § 23 EStG intra-year loss offsetting: existing Formula sale (+100) + (+800) + (-200) + excluded everyday (+500) => 700 €
    await cdp.eval(
      dashSession,
      `(async () => {
        const addViaForm = async ({ platform, title, sell, buy, everyday, shortTerm }) => {
          document.getElementById('addNewBtn').click();
          const form = document.getElementById('addForm');
          form.elements.platform.value = platform;
          form.elements.platform.dispatchEvent(new Event('change', { bubbles: true }));
          form.elements.title.value = title;
          form.elements.date.value = '${CURRENT_YEAR}-06-01';
          form.elements.sellPrice.value = String(sell);
          form.elements.buyPrice.value = String(buy);
          form.elements.isEverydayItem.checked = everyday;
          form.elements.heldUnderOneYear.checked = shortTerm;
          form.requestSubmit();
          await new Promise(r => setTimeout(r, 150));
        };
        await addViaForm({ platform: 'other', title: 'ST Gain Item', sell: 1000, buy: 200, everyday: false, shortTerm: true });
        await addViaForm({ platform: 'other', title: 'ST Loss Item', sell: 100, buy: 300, everyday: false, shortTerm: true });
        await addViaForm({ platform: 'willhaben', title: 'Everyday Exempt', sell: 700, buy: 200, everyday: true, shortTerm: true });
      })()`
    );
    const estgText = await waitFor(
      () => cdp.eval(dashSession, `document.getElementById('shortTermProfit').textContent`),
      { label: 'shortTermProfit updated' }
    );
    assert.match(estgText, /700\s*€\s*\/\s*1\.000\s*€/, `Expected § 23 EStG net 700 € (+100 +800 -200, everyday excluded), got: ${estgText}`);

    // Inline Edit: switch paymentMethod from platform -> cash and verify reportable flips to false / badge "No"
    await cdp.eval(
      dashSession,
      `(() => {
        const row = Array.from(document.querySelectorAll('#salesBody tr')).find(tr => tr.textContent.includes('Live Sync Item'));
        row.querySelector('.edit-btn').click();
        const form = document.getElementById('addForm');
        form.elements.paymentMethod.value = 'cash';
        form.requestSubmit();
      })()`
    );
    await waitFor(
      async () => (await getAllSales(cdp, dashSession)).find((s) => s.title === 'Live Sync Item')?.reportable === false,
      { label: 'edited Live Sync Item flipped to non-reportable' }
    );
    const editedRowBadge = await cdp.eval(
      dashSession,
      `Array.from(document.querySelectorAll('#salesBody tr')).find(tr => tr.textContent.includes('Live Sync Item')).querySelector('.badge').textContent.trim()`
    );
    assert.equal(editedRowBadge, 'No');

    // Delete confirm dialog: dismiss (keep) then accept (delete)
    const dismissMsg = await triggerAndHandleConfirm(
      cdp,
      dashSession,
      `Array.from(document.querySelectorAll('#salesBody tr')).find(tr => tr.textContent.includes('Live Sync Item')).querySelector('.del-btn').click()`,
      false
    );
    assert.match(dismissMsg, /Live Sync Item/);
    await sleep(200);
    assert.ok((await getAllSales(cdp, dashSession)).some((s) => s.title === 'Live Sync Item'), 'Dismissed confirm must keep row');

    const acceptMsg = await triggerAndHandleConfirm(
      cdp,
      dashSession,
      `Array.from(document.querySelectorAll('#salesBody tr')).find(tr => tr.textContent.includes('Live Sync Item')).querySelector('.del-btn').click()`,
      true
    );
    assert.match(acceptMsg, /Live Sync Item/);
    await waitFor(
      async () => !(await getAllSales(cdp, dashSession)).some((s) => s.title === 'Live Sync Item'),
      { label: 'accepted confirm deleted row' }
    );

    // Legacy v0.2.3 scan review workflow
    await cdp.eval(
      dashSession,
      `(async () => {
        const key = 'dac7_guard_sales_v1';
        const sales = (await chrome.storage.local.get(key))[key];
        const old = sales.find(s => s.externalId === '04-55555-66666');
        delete old.scanReviewed;
        await chrome.storage.local.set({ [key]: sales });
      })()`
    );
    await waitFor(
      () => cdp.eval(dashSession, `!document.querySelector('#scanReview').hidden && Boolean(document.querySelector('#salesBody .title-cell .badge'))`),
      { label: 'legacy Review scan banner & badge' }
    );
    await cdp.eval(
      dashSession,
      `(() => {
        document.querySelector('#salesBody .title-cell .badge').closest('tr').querySelector('.edit-btn').click();
        const form = document.querySelector('#addForm');
        form.elements.date.value = '${CURRENT_YEAR}-01-03';
        form.requestSubmit();
      })()`
    );
    await waitFor(
      async () => {
        const hidden = await cdp.eval(dashSession, `document.querySelector('#scanReview').hidden`);
        const old = (await getAllSales(cdp, dashSession)).find((s) => s.externalId === '04-55555-66666');
        return hidden && old && old.scanReviewed === true && old.date === `${CURRENT_YEAR}-01-03`;
      },
      { label: 'legacy scan reviewed and externalId preserved' }
    );

    // Print / PDF trigger
    const printCheck = await cdp.eval(
      dashSession,
      `(() => {
        window.__printed = 0;
        window.print = () => { window.__printed += 1; };
        document.getElementById('printBtn').click();
        return {
          printed: window.__printed,
          printYear: document.getElementById('printYear').textContent,
          printDate: document.getElementById('printDate').textContent
        };
      })()`
    );
    assert.equal(printCheck.printed, 1);
    assert.equal(printCheck.printYear, String(CURRENT_YEAR));
    assert.ok(printCheck.printDate.length > 0);
    console.log('✔ [8/10] Real Dashboard UI verified (DE/EN i18n, search/filter/year, § 23 EStG, inline edit, confirm dialogs, legacy review, print)');

    // =========================================================================
    // [9/10] Real CSV Export, JSON Backup, Clear All, JSON Restore/Dedupe & Corrupt Import
    // =========================================================================
    clearDirectory(downloadDir);
    // Real regression checks: split-span prices, BEM .sold-item, title purchase words, buyer search hidden
    const buyerSearchTab = await openInterceptedTab(cdp, {
      url: 'https://www.ebay.de/sch/i.html?_nkw=order&LH_Sold=1',
      html: `<!doctype html><html><body><main><h1>Buyer Search</h1></main></body></html>`
    });
    try {
      await waitFor(() => cdp.eval(buyerSearchTab.sessionId, `Boolean(document.getElementById('dac7-guard-root'))`), { label: 'buyer search root' });
      const buyerPillHidden = await cdp.eval(buyerSearchTab.sessionId, `!document.getElementById('dac7-guard-root').shadowRoot.querySelector('.pill')`);
      assert.equal(buyerPillHidden, true, 'Buyer search ?LH_Sold=1 must NOT show seller pill');
    } finally {
      await buyerSearchTab.close();
    }

    const realDomEdgeTab = await openInterceptedTab(cdp, {
      url: 'https://www.vinted.pl/my_orders/sold',
      html: `<!doctype html><html><body><main>
        <div class="web_ui__Cell__cell" data-order-date="${CURRENT_YEAR}-09-01">
          <a href="/my_orders/sold/901000001">View</a>
          <h4 class="web_ui__Text__title">Sukienka kupiona w Zarze 6ft</h4>
          <span>150</span><span>,00</span><span> zł</span>
          <span>Zakończono</span>
        </div>
        <div class="web_ui__Cell__cell">
          <a href="/my_orders/sold/901000002">View</a>
          <h4 class="web_ui__Text__title">Jacket,=HYPERLINK("https://evil")</h4>
          <span>Sprzedano 150,00 zł • Data sprzedaży: 02.09.${CURRENT_YEAR}</span>
        </div>
      </main></body></html>`
    });
    try {
      await waitForPill(cdp, realDomEdgeTab.sessionId, 'realDomEdgeTab');
      const edgeToast = await clickScanAndReadToast(cdp, realDomEdgeTab.sessionId, 'realDomEdgeTab scan');
      assert.match(edgeToast, /^2 /, `Expected 2 edge-case Vinted sales, got: ${edgeToast}`);
      const allEdge = await getAllSales(cdp, dashSession);
      const s1 = allEdge.find((s) => s.externalId === '901000001');
      const s2 = allEdge.find((s) => s.externalId === '901000002');
      assert.equal(s1?.sellPrice, 34.95, 'Split-span 150,00 zł must parse accurately (not 0 or 6 HUF)');
      assert.equal(s2?.date, `${CURRENT_YEAR}-09-02`, 'Multi-match label must skip Sprzedano 150 and parse Data sprzedaży');
    } finally {
      await realDomEdgeTab.close();
    }

    const dashCsvBtn = await cdp.eval(dashSession, `document.getElementById('csvBtn').click(); true;`);
    assert.equal(dashCsvBtn, true);
    const dashCsv = await waitForDownload(downloadDir, /\.csv$/i);
    assert.ok(dashCsv.content.startsWith('\uFEFF'), 'Dashboard CSV must start with UTF-8 BOM');
    assert.ok(dashCsv.content.includes(';'), 'Dashboard CSV must be semicolon-delimited');
    assert.ok(dashCsv.content.includes("'=CMD|' /C calc'!A0"), 'CSV must neutralize Excel formula injection');
    assert.ok(dashCsv.content.includes(`"Jacket,=HYPERLINK(""https://evil"")"`), 'CSV must quote comma-containing formula text');
    assert.ok(dashCsv.content.includes('125,00'), 'CSV must use German comma decimals');

    clearDirectory(downloadDir);
    await cdp.eval(dashSession, `document.getElementById('jsonExportBtn').click()`);
    const backupFile = await waitForDownload(downloadDir, /\.json$/i);
    const parsedBackup = JSON.parse(backupFile.content);
    assert.equal(parsedBackup.app, 'DAC7 Guard');
    assert.equal(parsedBackup.schemaVersion, 1);
    assert.ok(parsedBackup.sales.length >= 15, `Expected full backup sales list, got ${parsedBackup.sales.length}`);
    const expectedRestoredCount = parsedBackup.sales.length;

    // Clear All via real confirm dialog
    await triggerAndHandleConfirm(cdp, dashSession, `document.getElementById('clearAllBtn').click()`, true);
    await waitFor(
      async () => (await getAllSales(cdp, dashSession)).length === 0,
      { label: 'all sales cleared' }
    );
    await waitFor(
      () => cdp.eval(dashSession, `chrome.action.getBadgeText({}).then(t => t === '')`),
      { label: 'badge cleared after Clear All' }
    );

    // Mutate warningRatio before restoring backup to verify settings ARE restored from JSON backup
    await cdp.eval(
      dashSession,
      `chrome.storage.local.set({ dac7_guard_settings_v1: { warningRatio: 0.65, showFloatingPill: true, captureDeletePrompt: true, language: 'de' } })`
    );
    await waitFor(async () => (await getSettings(cdp, dashSession)).warningRatio === 0.65, { label: 'mutated setting before restore' });

    // Restore from the REAL downloaded JSON file via DOM.setFileInputFiles
    await setFileInputFiles(cdp, dashSession, '#jsonImportInput', [backupFile.filePath]);
    await waitFor(
      async () => (await getAllSales(cdp, dashSession)).length === expectedRestoredCount,
      { label: 'JSON backup restored all sales' }
    );
    await waitFor(
      async () => (await getSettings(cdp, dashSession)).warningRatio === (parsedBackup.settings?.warningRatio ?? 0.8),
      { label: 'JSON backup restored settings' }
    );

    // Upload the exact same backup again -> 0 duplicates added
    await setFileInputFiles(cdp, dashSession, '#jsonImportInput', [backupFile.filePath]);
    await waitFor(
      () => cdp.eval(dashSession, `document.getElementById('settingsMsg').textContent.includes('0 ')`),
      { label: 're-import reported 0 duplicates added' }
    );
    assert.equal((await getAllSales(cdp, dashSession)).length, expectedRestoredCount);

    // Upload corrupt JSON file -> error shown, existing sales untouched
    const corruptPath = path.join(downloadDir, 'corrupt.json');
    fs.writeFileSync(corruptPath, '{not valid json', 'utf8');
    await setFileInputFiles(cdp, dashSession, '#jsonImportInput', [corruptPath]);
    await waitFor(
      () => cdp.eval(dashSession, `/Import failed|Import fehlgeschlagen/i.test(document.getElementById('settingsMsg').textContent)`),
      { label: 'corrupt import error message' }
    );
    assert.equal((await getAllSales(cdp, dashSession)).length, expectedRestoredCount);
    console.log(`✔ [9/10] Real CSV export (BOM + formula-safe), JSON backup/clear/restore (${expectedRestoredCount} sales), dedupe & corrupt import verified`);

    // =========================================================================
    // [10/10] Real Toolbar Badge & Threshold Edge Cases + Zero Exceptions
    // =========================================================================
    await resetStorage(cdp, dashSession);

    // 35 non-reportable cash sales must keep badge empty
    const cashRes = await cdp.eval(
      dashSession,
      `(async () => {
        const items = Array.from({ length: 35 }, (_, i) => ({
          platform: 'kleinanzeigen',
          title: 'Cash Item ' + i,
          sellPrice: 100,
          paymentMethod: 'cash',
          reportable: false,
          date: '${CURRENT_YEAR}-07-01'
        }));
        const res = await new Promise(r => chrome.runtime.sendMessage({ type: 'DAC7_ADD_SALES_BATCH', platform: 'kleinanzeigen', payload: items }, r));
        await new Promise(r => setTimeout(r, 200));
        return { ok: res.ok, badge: await chrome.action.getBadgeText({}) };
      })()`
    );
    assert.equal(cashRes.ok, true);
    assert.equal(cashRes.badge, '', '35 cash sales must NEVER trigger DAC7 badge');

    // Set warning threshold to 70%, add €1,450 reportable on Vinted -> 73%
    await cdp.eval(
      dashSession,
      `(() => {
        const inp = document.getElementById('warnThresholdInput');
        inp.value = '70';
        inp.dispatchEvent(new Event('change', { bubbles: true }));
      })()`
    );
    await waitFor(
      async () => Math.abs(((await getSettings(cdp, dashSession)).warningRatio || 0) - 0.7) < 0.001,
      { label: 'warningRatio updated to 0.7' }
    );
    await cdp.eval(
      dashSession,
      `new Promise(r => chrome.runtime.sendMessage({
        type: 'DAC7_ADD_SALE',
        payload: { platform: 'vinted', title: 'Watch', sellPrice: 1450, paymentMethod: 'platform', reportable: true, date: '${CURRENT_YEAR}-07-02' }
      }, r))`
    );
    const warn73 = await waitFor(
      () => cdp.eval(dashSession, `chrome.action.getBadgeText({}).then(t => t === '73%' ? t : '')`),
      { label: 'badge 73% at 70% threshold' }
    );
    const warnColor = await cdp.eval(dashSession, `chrome.action.getBadgeBackgroundColor({})`);
    assert.deepEqual(warnColor, [217, 119, 6, 255], 'Warning badge must be amber');

    // Add €600 more on Vinted (> €2,000) -> DAC7
    await cdp.eval(
      dashSession,
      `new Promise(r => chrome.runtime.sendMessage({
        type: 'DAC7_ADD_SALE',
        payload: { platform: 'vinted', title: 'Lens', sellPrice: 600, paymentMethod: 'platform', reportable: true, date: '${CURRENT_YEAR}-07-03' }
      }, r))`
    );
    const excRev = await waitFor(
      () => cdp.eval(dashSession, `chrome.action.getBadgeText({}).then(t => t === 'DAC7' ? t : '')`),
      { label: 'badge DAC7 on >€2,000 revenue' }
    );
    const excColor = await cdp.eval(dashSession, `chrome.action.getBadgeBackgroundColor({})`);
    assert.deepEqual(excColor, [220, 38, 38, 255], 'Exceeded badge must be red');

    // Reset threshold to 80%, reset sales, add 30 small €10 reportable eBay sales (€300 total) -> DAC7
    await cdp.eval(
      dashSession,
      `(() => {
        const inp = document.getElementById('warnThresholdInput');
        inp.value = '80';
        inp.dispatchEvent(new Event('change', { bubbles: true }));
      })()`
    );
    await resetStorage(cdp, dashSession);
    await cdp.eval(
      dashSession,
      `(async () => {
        const items = Array.from({ length: 30 }, (_, i) => ({
          platform: 'ebay',
          title: 'Small Item ' + i,
          sellPrice: 10,
          paymentMethod: 'platform',
          reportable: true,
          externalId: '10-00000-' + String(10000 + i),
          date: '${CURRENT_YEAR}-08-01'
        }));
        return new Promise(r => chrome.runtime.sendMessage({ type: 'DAC7_ADD_SALES_BATCH', platform: 'ebay', payload: items }, r));
      })()`
    );
    const excTx = await waitFor(
      () => cdp.eval(dashSession, `chrome.action.getBadgeText({}).then(t => t === 'DAC7' ? t : '')`),
      { label: 'badge DAC7 on 30 transactions' }
    );
    assert.equal(excTx, 'DAC7');
    console.log(`✔ [10/10] Badge & threshold edge cases verified (cash="" -> ${warn73} -> ${excRev} | 30-tx=${excTx})`);

    // =========================================================================
    // [11/11] Passive Vinted MAIN-World JSON Hook, Anonymized Diagnostics & eBay CSV Import
    // =========================================================================
    await resetStorage(cdp, dashSession);

    const vintedApiTab = await openInterceptedTab(cdp, {
      url: 'https://www.vinted.pl/my_orders/sold/987654321',
      apiResponses: {
        '/api/v2/my_orders': {
          my_orders: [
            {
              transaction_id: 950100200,
              title: 'Kurtka North Face',
              price: { amount: '200.00', currency_code: 'PLN' },
              completed_at: `${CURRENT_YEAR}-11-05T10:30:00Z`,
              status: 'completed',
              type: 'sold'
            },
            {
              transaction_id: 950100201,
              title: 'My Bought Boots',
              price: { amount: '80.00', currency_code: 'PLN' },
              completed_at: `${CURRENT_YEAR}-11-06T10:30:00Z`,
              status: 'completed',
              is_buyer: true
            },
            {
              transaction_id: 950100202,
              title: 'Cancelled Cap',
              price: { amount: '40.00', currency_code: 'PLN' },
              completed_at: `${CURRENT_YEAR}-11-07T10:30:00Z`,
              status: 'cancelled',
              type: 'sold'
            }
          ]
        }
      },
      html: `<!doctype html><html><body><main>
        <div class="web_ui__Cell__cell">
          <a href="/my_orders/sold/950100200">View</a>
          <h4 class="web_ui__Text__title">Kurtka North Face</h4>
          <span>200,00 zł</span>
          <span>Zakończono</span>
        </div>
        <div class="web_ui__Cell__cell">
          <a href="/my_orders/sold/950199888">View</a>
          <h4 class="web_ui__Text__title">Dateless DOM Only Item</h4>
          <span>99,00 zł</span>
          <span>Zakończono</span>
        </div>
      </main><script>
        window.__apiDone = false;
        fetch('/api/v2/my_orders?type=sold').then(r => r.json()).then(() => { window.__apiDone = true; });
      </script></body></html>`
    });
    try {
      await waitForPill(cdp, vintedApiTab.sessionId, 'Vinted API hook tab pill');
      await waitFor(() => cdp.eval(vintedApiTab.sessionId, `window.__apiDone === true`), { label: 'Vinted page fetch completed' });
      await sleep(150);

      const apiToast = await clickScanAndReadToast(cdp, vintedApiTab.sessionId, 'Vinted API hook scan');
      assert.match(apiToast, /^1 /, `Expected 1 API-captured Vinted sale, got: ${apiToast}`);

      // Click anonymized diagnostics button inside toast (shown because 1 DOM-only row was skipped)
      await cdp.eval(
        vintedApiTab.sessionId,
        `(() => {
          const btn = document.getElementById('dac7-guard-root').shadowRoot.querySelector('.toast-action');
          if (!btn) throw new Error('Diagnostics action button missing in toast');
          btn.click();
        })()`
      );
      const diagRaw = await waitFor(
        () => cdp.eval(vintedApiTab.sessionId, `document.getElementById('dac7-guard-root').dataset.lastDiag || ''`),
        { label: 'anonymized diagnostics JSON written' }
      );
      const diag = JSON.parse(diagRaw);
      assert.equal(diag.maskedPath, '/my_orders/sold/:id');
      assert.equal(diag.extra.apiCapturedCount, 1);
      assert.equal(diag.skipped.missingDate, 1);
      assert.ok(!diagRaw.includes('Kurtka North Face'), 'Diagnostics must NOT contain titles');
      assert.ok(!diagRaw.includes('950100200'), 'Diagnostics must NOT contain order IDs');

      // Rescan must be 100% idempotent
      const apiToast2 = await clickScanAndReadToast(cdp, vintedApiTab.sessionId, 'Vinted API hook rescan');
      assert.match(apiToast2, /^0 .*\(1 /);

      const savedApi = (await getAllSales(cdp, dashSession)).find((s) => s.externalId === '950100200');
      assert.equal(savedApi?.date, `${CURRENT_YEAR}-11-05`);
      assert.equal(savedApi?.sellPrice, 46.6);
      assert.equal((await getAllSales(cdp, dashSession)).find((s) => s.externalId === '950100201'), undefined);
      assert.equal((await getAllSales(cdp, dashSession)).find((s) => s.externalId === '950100202'), undefined);
    } finally {
      await vintedApiTab.close();
    }

    // Upload real eBay Seller Hub CSV via #ebayCsvImportInput
    const ebayCsvPath = path.join(downloadDir, 'ebay-seller-hub-orders.csv');
    fs.writeFileSync(
      ebayCsvPath,
      [
        '\uFEFFNumer zamówienia,Tytuł oferty,Data sprzedaży,Cena całkowita,Waluta,Status zamówienia',
        `11-22222-33333,Garmin Watch,14 paź ${CURRENT_YEAR} r.,1000.00,PLN,`,
        `11-44444-55555,Anulowana kurtka,15 paź ${CURRENT_YEAR} r.,300.00,PLN,Anulowano`
      ].join('\n'),
      'utf8'
    );
    await setFileInputFiles(cdp, dashSession, '#ebayCsvImportInput', [ebayCsvPath]);
    await waitFor(
      async () => (await getAllSales(cdp, dashSession)).some((s) => s.externalId === '11-22222-33333'),
      { label: 'eBay Seller Hub CSV order imported' }
    );
    const importedEbay = (await getAllSales(cdp, dashSession)).find((s) => s.externalId === '11-22222-33333');
    assert.equal(importedEbay.sellPrice, 233);
    assert.equal(importedEbay.date, `${CURRENT_YEAR}-10-14`);
    assert.equal((await getAllSales(cdp, dashSession)).find((s) => s.externalId === '11-44444-55555'), undefined);

    // Re-upload same CSV -> 0 duplicates added
    await setFileInputFiles(cdp, dashSession, '#ebayCsvImportInput', [ebayCsvPath]);
    await waitFor(
      () => cdp.eval(dashSession, `/0 eBay.*\\(1 /.test(document.getElementById('settingsMsg').textContent)`),
      { label: 'eBay CSV re-import deduplicated' }
    );
    console.log('✔ [11/11] Passive Vinted MAIN-world JSON hook, anonymized diagnostics button & eBay CSV import verified!');

    const exceptions = cdp.events.filter((e) => e.method === 'Runtime.exceptionThrown');
    assert.equal(exceptions.length, 0, `Unexpected runtime exceptions: ${JSON.stringify(exceptions)}`);
    console.log('✔ Zero uncaught runtime exceptions across ALL 11 real Chrome E2E phases!');
  } finally {
    if (cdp) cdp.close();
    if (proc && proc.exitCode === null && proc.signalCode === null) {
      await new Promise((resolve) => {
        const timeout = setTimeout(() => proc.kill('SIGKILL'), 3000);
        proc.once('exit', () => {
          clearTimeout(timeout);
          resolve();
        });
        proc.kill('SIGTERM');
      });
    }
    fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 5 });
    fs.rmSync(downloadDir, { recursive: true, force: true, maxRetries: 5 });
  }
}

run().catch((err) => {
  console.error('✖ Real Chrome E2E test failed:', err);
  process.exit(1);
});

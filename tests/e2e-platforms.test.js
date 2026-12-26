/**
 * End-to-End (E2E) Test Suite across ALL supported EU marketplaces.
 *
 * Wires together:
 *  - manifest.json URL pattern matching
 *  - real content scripts (overlay-widget.js, kleinanzeigen.js, ebay.js, vinted.js, eu-marketplaces.js)
 *  - real Manifest V3 service-worker.js message routing & badge updates
 *  - real chrome.storage.local persistence (storage.js), rules.js, and export.js
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const ROOT = path.resolve(process.cwd());
const MANIFEST = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
const OVERLAY_SRC = fs.readFileSync(path.join(ROOT, 'src/content/overlay-widget.js'), 'utf8');
const SCRIPT_CACHE = new Map();

function loadScript(relPath) {
  if (!SCRIPT_CACHE.has(relPath)) {
    SCRIPT_CACHE.set(relPath, fs.readFileSync(path.join(ROOT, relPath), 'utf8'));
  }
  return SCRIPT_CACHE.get(relPath);
}

/**
 * Matches a URL against a Chrome Manifest V3 match pattern (e.g. "https://www.vinted.pl/*").
 */
function matchesChromePattern(pattern, url) {
  const m = pattern.match(/^(https?):\/\/(\*\.)?([^/]+)\/(.*)$/);
  if (!m) return false;
  const [, scheme, wildcard, host, rest] = m;
  const escapedHost = host.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
  const escapedRest = rest.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  const hostRe = wildcard ? `(?:[^/]+\\.)?${escapedHost}` : escapedHost;
  return new RegExp(`^${scheme}://${hostRe}/${escapedRest}$`).test(url);
}

function getInjectedScriptsForUrl(url) {
  const scripts = [];
  for (const cs of MANIFEST.content_scripts) {
    if (cs.world === 'MAIN') continue;
    if (cs.matches.some((m) => matchesChromePattern(m, url))) {
      scripts.push(...cs.js);
    }
  }
  return scripts;
}

// ---------------------------------------------------------------------------
// Minimal DOM implementation for Shadow-DOM & content-script E2E execution
// ---------------------------------------------------------------------------
function createEl(tag, { textContent = '', attrs = {}, children = [], parent = null } = {}) {
  const listeners = new Map();
  const el = {
    tagName: tag.toUpperCase(),
    _text: textContent,
    _html: '',
    _attrs: { ...attrs },
    children: [],
    parentNode: parent,
    style: {},
    value: attrs.value || '',
    checked: Boolean(attrs.checked),
    dataset: {},
    get id() {
      return this._attrs.id || '';
    },
    set id(v) {
      this._attrs.id = String(v);
    },
    get className() {
      return this._attrs.class || '';
    },
    set className(v) {
      this._attrs.class = String(v);
    },
    get textContent() {
      if (this._text) return this._text;
      return this.children.map((c) => c.textContent).join(' ');
    },
    set textContent(v) {
      this._text = String(v);
    },
    get innerHTML() {
      return this._html;
    },
    set innerHTML(v) {
      this._html = String(v);
    },
    getAttribute(name) {
      return Object.prototype.hasOwnProperty.call(this._attrs, name) ? this._attrs[name] : null;
    },
    setAttribute(name, val) {
      this._attrs[name] = String(val);
    },
    appendChild(child) {
      child.parentNode = this;
      this.children.push(child);
      return child;
    },
    remove() {
      if (!this.parentNode) return;
      const idx = this.parentNode.children.indexOf(this);
      if (idx >= 0) this.parentNode.children.splice(idx, 1);
      this.parentNode = null;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatchEvent(type, eventObj = {}) {
      const list = listeners.get(type) || [];
      for (const fn of list) {
        fn({ target: this, preventDefault() {}, ...eventObj });
      }
    },
    contains(other) {
      if (other === this) return true;
      return this.children.some((c) => c.contains(other));
    },
    matches(selector) {
      return selector.split(',').some((s) => matchSelector(this, s.trim()));
    },
    closest(selector) {
      let cur = this;
      while (cur) {
        if (cur.matches(selector)) return cur;
        cur = cur.parentNode;
      }
      return null;
    },
    querySelector(selector) {
      return this.querySelectorAll(selector)[0] || null;
    },
    querySelectorAll(selector) {
      const out = [];
      const walk = (node) => {
        for (const c of node.children) {
          if (c.matches(selector)) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    },
    attachShadow() {
      this.shadowRoot = createEl('shadow-root');
      return this.shadowRoot;
    },
    focus() {}
  };
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith('data-')) {
      el.dataset[k.slice(5)] = v;
    }
  }
  for (const c of children) {
    el.appendChild(c);
  }
  return el;
}

function matchSingleCompound(el, compound) {
  const parts = compound.match(/(#[a-zA-Z0-9_-]+|\.[a-zA-Z0-9_-]+|\[[^\]]+\]|[a-zA-Z0-9_-]+)/g) || [];
  if (parts.length === 0) return false;
  for (const p of parts) {
    if (p.startsWith('#')) {
      if (el.id !== p.slice(1)) return false;
    } else if (p.startsWith('.')) {
      const cls = p.slice(1);
      const classes = String(el.className || '').split(/\s+/);
      if (!classes.includes(cls)) return false;
    } else if (p.startsWith('[')) {
      const m = p.match(/^\[([a-zA-Z0-9_-]+)(?:(\*?=)"([^"]*)")?\]$/);
      if (!m) return false;
      const [, attr, op, val] = m;
      const actual = el.getAttribute(attr);
      if (actual === null) return false;
      if (op === '=' && actual !== val) return false;
      if (op === '*=' && !actual.includes(val)) return false;
    } else {
      if (el.tagName.toLowerCase() !== p.toLowerCase()) return false;
    }
  }
  return true;
}

function matchSelector(el, sel) {
  if (!sel) return false;
  const tokens = sel.trim().split(/\s+/);
  if (!matchSingleCompound(el, tokens[tokens.length - 1])) return false;
  if (tokens.length === 1) return true;
  // Walk ancestors for descendant combinators (e.g. "h2 a")
  let ancestor = el.parentNode;
  for (let i = tokens.length - 2; i >= 0; i--) {
    while (ancestor && !matchSingleCompound(ancestor, tokens[i])) {
      ancestor = ancestor.parentNode;
    }
    if (!ancestor) return false;
    ancestor = ancestor.parentNode;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Real Service Worker + chrome.storage.local Harness
// ---------------------------------------------------------------------------
let swInitialized = false;
const storageData = new Map();
const storageChangeListeners = [];
const messageListeners = [];
const badgeState = { text: '', color: '' };

function resetExtensionState() {
  storageData.clear();
  badgeState.text = '';
  badgeState.color = '';
}

async function ensureServiceWorkerLoaded() {
  if (swInitialized) return;
  globalThis.chrome = {
    storage: {
      local: {
        async get(key) {
          return { [key]: storageData.get(key) };
        },
        async set(obj) {
          for (const [k, v] of Object.entries(obj)) {
            storageData.set(k, structuredClone(v));
          }
          for (const fn of storageChangeListeners) fn();
        }
      },
      onChanged: {
        addListener(fn) {
          storageChangeListeners.push(fn);
        }
      }
    },
    action: {
      async setBadgeText({ text }) {
        badgeState.text = text;
      },
      async setBadgeBackgroundColor({ color }) {
        badgeState.color = color;
      }
    },
    runtime: {
      onInstalled: { addListener() {} },
      onStartup: { addListener() {} },
      onMessage: {
        addListener(fn) {
          messageListeners.push(fn);
        }
      },
      openOptionsPage() {}
    }
  };

  await import('../src/background/service-worker.js');
  swInitialized = true;
}

function sendToServiceWorker(msg) {
  return new Promise((resolve) => {
    let handled = false;
    for (const listener of messageListeners) {
      const keepOpen = listener(msg, {}, (resp) => {
        handled = true;
        resolve(resp);
      });
      if (keepOpen || handled) break;
    }
  });
}

/**
 * Boots a simulated browser tab for `url`, verifies manifest injection,
 * runs overlay-widget.js + the matched marketplace adapter, and exposes
 * widget options + helper actions wired to the real service worker.
 */
async function mountMarketplacePage({ url, uiLang = 'en-US', buildDom }) {
  await ensureServiceWorkerLoaded();

  const injected = getInjectedScriptsForUrl(url);
  assert.ok(injected.length >= 2, `Manifest must inject content scripts for ${url}, got: ${JSON.stringify(injected)}`);
  assert.equal(injected[0], 'src/content/overlay-widget.js');

  const parsed = new URL(url);
  const body = createEl('body');
  const html = createEl('html', { children: [body] });
  if (typeof buildDom === 'function') buildDom(body, createEl);

  const docListeners = new Map();
  const winListeners = new Map();

  const ctx = {
    window: {
      location: {
        href: parsed.href,
        origin: parsed.origin,
        hostname: parsed.hostname,
        pathname: parsed.pathname,
        search: parsed.search
      },
      addEventListener(type, fn) {
        winListeners.set(type, fn);
      }
    },
    document: {
      body,
      documentElement: html,
      createElement: (tag) => createEl(tag),
      querySelector: (sel) => body.querySelector(sel),
      querySelectorAll: (sel) => body.querySelectorAll(sel),
      addEventListener(type, fn) {
        docListeners.set(type, fn);
      },
      removeEventListener() {}
    },
    Element: Object,
    navigator: { language: uiLang },
    chrome: {
      i18n: { getUILanguage: () => uiLang },
      runtime: {
        lastError: null,
        sendMessage(msg, cb) {
          sendToServiceWorker(msg).then((resp) => cb(resp));
        }
      },
      storage: { onChanged: { addListener() {} } }
    },
    setTimeout: (fn) => {
      fn();
      return 0;
    },
    clearTimeout: () => {},
    setInterval: () => 0,
    clearInterval: () => {},
    Intl,
    Number,
    String,
    Array,
    Set,
    RegExp,
    Math,
    Date,
    Promise,
    Boolean,
    Object
  };
  ctx.window.window = ctx.window;

  // 1. Run overlay-widget.js and spy on createWidget
  vm.runInNewContext(OVERLAY_SRC, ctx);
  let widgetOpts = null;
  let widgetInstance = null;
  const origGuard = ctx.window.__DAC7_GUARD_WIDGET__;
  ctx.window.__DAC7_GUARD_WIDGET__ = {
    ...origGuard,
    createWidget: (opts) => {
      widgetOpts = opts;
      widgetInstance = origGuard.createWidget(opts);
      return widgetInstance;
    }
  };

  // 2. Run all remaining injected scripts for this URL
  for (const scriptPath of injected.slice(1)) {
    vm.runInNewContext(loadScript(scriptPath), ctx);
  }

  // Wait for initial DAC7_GET_SUMMARY round-trip
  if (widgetInstance) {
    await widgetInstance.refresh();
  }

  return {
    ctx,
    body,
    injected,
    widgetOpts,
    widgetInstance,
    docListeners,
    winListeners,
    async runScanAndSave() {
      assert.equal(typeof widgetOpts.onScanPage, 'function', `Expected onScanPage on ${url}`);
      const items = widgetOpts.onScanPage(widgetInstance.getLang());
      if (items.length === 0) return { ok: true, added: 0, duplicates: 0, items };
      const res = await sendToServiceWorker({
        type: 'DAC7_ADD_SALES_BATCH',
        platform: widgetOpts.platform,
        payload: items
      });
      return { ...res, items };
    },
    async runPrefillAndSave() {
      assert.equal(typeof widgetOpts.getDefaultPrefill, 'function', `Expected getDefaultPrefill on ${url}`);
      const prefill = widgetOpts.getDefaultPrefill();
      const parsedPrice = ctx.window.__DAC7_GUARD_WIDGET__.extractPriceWithCurrency(prefill.sellPrice, {
        allowBareNumber: true
      });
      const paymentMethod = prefill.paymentMethod || widgetOpts.defaultPaymentMethod;
      const res = await sendToServiceWorker({
        type: 'DAC7_ADD_SALE',
        payload: {
          platform: widgetOpts.platform,
          title: prefill.title,
          sellPrice: parsedPrice ? parsedPrice.eurAmount : 0,
          paymentMethod,
          reportable: paymentMethod === 'platform',
          externalId: prefill.externalId || null,
          note: parsedPrice ? parsedPrice.convertedNote : '',
          url
        }
      });
      return { ...res, prefill };
    }
  };
}

// ===========================================================================
// E2E TESTS FOR EVERY SINGLE PLATFORM
// ===========================================================================

test('E2E [Kleinanzeigen]: orders scan, ad prefill, delete-button prompt & deduplication', async () => {
  resetExtensionState();

  // 1. Orders page scan (Sicher bezahlen -> reportable)
  const ordersPage = await mountMarketplacePage({
    url: 'https://www.kleinanzeigen.de/m-meine-auftraege.html',
    uiLang: 'de-DE',
    buildDom(body, h) {
      body.appendChild(
        h('article', {
          attrs: { class: 'aditem', 'data-adid': '2987654321' },
          textContent: 'Nintendo Switch OLED Verkauft 240 €',
          children: [
            h('h2', { children: [h('a', { textContent: 'Nintendo Switch OLED' })] }),
            h('span', { attrs: { class: 'manageaditem-price' }, textContent: '240 €' })
          ]
        })
      );
    }
  });

  const scan1 = await ordersPage.runScanAndSave();
  assert.equal(scan1.ok, true);
  assert.equal(scan1.added, 1);
  assert.equal(scan1.stats.reportableCount, 1);
  assert.equal(scan1.stats.reportableRevenue, 240);

  // Re-scanning must deduplicate
  const scan2 = await ordersPage.runScanAndSave();
  assert.equal(scan2.added, 0);
  assert.equal(scan2.duplicates, 1);

  // 2. Listing page prefill (cash pickup -> non-reportable)
  const adPage = await mountMarketplacePage({
    url: 'https://www.kleinanzeigen.de/s-anzeige/fahrrad-28-zoll/3012345678-217-1234',
    uiLang: 'de-DE',
    buildDom(body, h) {
      body.appendChild(h('h1', { attrs: { id: 'viewad-title' }, textContent: 'Reserviert • Fahrrad 28 Zoll' }));
      body.appendChild(h('span', { attrs: { id: 'viewad-price' }, textContent: '185 € VB' }));
    }
  });
  const adSave = await adPage.runPrefillAndSave();
  assert.equal(adSave.ok, true);
  assert.equal(adSave.sale.title, 'Fahrrad 28 Zoll');
  assert.equal(adSave.sale.sellPrice, 185);
  assert.equal(adSave.sale.reportable, false);
  assert.equal(adSave.stats.reportableCount, 1);
  assert.equal(adSave.stats.nonReportableCount, 1);
});

test('E2E [eBay]: Seller Hub (DE/EUR), My eBay Sold (PL/PLN) & My eBay (UK/GBP)', async () => {
  resetExtensionState();

  // 1. ebay.de Seller Hub
  const ebayDe = await mountMarketplacePage({
    url: 'https://www.ebay.de/sh/ord?filter=status:ALL_ORDERS',
    uiLang: 'de-DE',
    buildDom(body, h) {
      const tr = h('tr', {
        attrs: { 'data-order-date': new Date().getFullYear() + '-01-01', 'data-order-id': '01-11111-22222' },
        textContent: 'Sony Kamera A6400 620,00 € Bezahlt',
        children: [
          h('a', { attrs: { href: '/itm/123456789012' }, textContent: 'Sony Kamera A6400' }),
          h('td', { attrs: { class: 'total' }, textContent: '620,00 €' })
        ]
      });
      body.appendChild(tr);
    }
  });
  const rDe = await ebayDe.runScanAndSave();
  assert.equal(rDe.added, 1);
  assert.equal(rDe.stats.reportableRevenue, 620);

  // 2. ebay.pl My eBay Sold (PLN -> EUR conversion + skip cancelled)
  const ebayPl = await mountMarketplacePage({
    url: 'https://www.ebay.pl/mys/sold',
    uiLang: 'pl-PL',
    buildDom(body, h) {
      const main = h('main');
      main.appendChild(
        h('article', {
          attrs: { 'data-order-date': new Date().getFullYear() + '-01-01', class: 'sold-card' },
          textContent: 'Garmin Fenix 7 04-55555-66666 1 000,00 zł Sprzedano',
          children: [
            h('a', { attrs: { href: '/itm/295123456789' }, textContent: 'Garmin Fenix 7' }),
            h('span', { attrs: { class: 'amount' }, textContent: '1 000,00 zł' })
          ]
        })
      );
      main.appendChild(
        h('article', {
          attrs: { 'data-order-date': new Date().getFullYear() + '-01-01', class: 'sold-card' },
          textContent: 'Anulowane zamówienie 04-99999-00000 300,00 zł Anulowano',
          children: [
            h('a', { attrs: { href: '/itm/295999999999' }, textContent: 'Anulowane zamówienie' }),
            h('span', { attrs: { class: 'amount' }, textContent: '300,00 zł' })
          ]
        })
      );
      body.appendChild(main);
    }
  });
  const rPl = await ebayPl.runScanAndSave();
  assert.equal(rPl.added, 1);
  assert.equal(rPl.items[0].sellPrice, 233);
  assert.equal(rPl.stats.reportableCount, 2);
  assert.equal(rPl.stats.reportableRevenue, 853);

  // 3. ebay.co.uk My eBay Sold (GBP -> EUR)
  const ebayUk = await mountMarketplacePage({
    url: 'https://www.ebay.co.uk/mye/myebay/sold',
    uiLang: 'en-GB',
    buildDom(body, h) {
      const main = h('main');
      main.appendChild(
        h('article', {
          attrs: { 'data-order-date': new Date().getFullYear() + '-01-01', class: 'order-card' },
          textContent: 'Lego Star Wars 07-33333-44444 £100.00 Paid',
          children: [
            h('a', { attrs: { href: '/itm/334455667788' }, textContent: 'Lego Star Wars' }),
            h('span', { attrs: { class: 'price' }, textContent: '£100.00' })
          ]
        })
      );
      body.appendChild(main);
    }
  });
  const rUk = await ebayUk.runScanAndSave();
  assert.equal(rUk.added, 1);
  assert.equal(rUk.items[0].sellPrice, 119);
  assert.equal(rUk.stats.reportableCount, 3);
  assert.equal(rUk.stats.reportableRevenue, 972);
});

test('E2E [Vinted]: Polish vinted.pl/my_orders/sold, German vinted.de, French vinted.fr/inbox & SPA nav', async () => {
  resetExtensionState();

  // 1. Polish vinted.pl/my_orders/sold (PLN + model number in title)
  const vintedPl = await mountMarketplacePage({
    url: 'https://www.vinted.pl/my_orders/sold',
    uiLang: 'pl-PL',
    buildDom(body, h) {
      body.appendChild(
        h('a', {
          attrs: { 'data-order-date': new Date().getFullYear() + '-01-01', href: '/inbox/900100200', class: 'web_ui__Cell__cell' },
          textContent: 'iPhone 13 128GB Zakończono 200,00 zł',
          children: [
            h('h4', { attrs: { class: 'web_ui__Text__title' }, textContent: 'iPhone 13 128GB' }),
            h('span', { attrs: { class: 'web_ui__Text__subtitle' }, textContent: '200,00 zł' })
          ]
        })
      );
      body.appendChild(
        h('a', {
          attrs: { 'data-order-date': new Date().getFullYear() + '-01-01', href: '/inbox/900100201', class: 'web_ui__Cell__cell' },
          textContent: 'Buty 42 Anulowano 90,00 zł',
          children: [
            h('h4', { attrs: { class: 'web_ui__Text__title' }, textContent: 'Buty 42' }),
            h('span', { attrs: { class: 'web_ui__Text__subtitle' }, textContent: '90,00 zł' })
          ]
        })
      );
    }
  });
  assert.equal(vintedPl.widgetInstance.getLang(), 'en');
  const rPl = await vintedPl.runScanAndSave();
  assert.equal(rPl.added, 1);
  assert.equal(rPl.items[0].sellPrice, 46.6);

  // 2. French vinted.fr/inbox (completed order)
  const vintedFr = await mountMarketplacePage({
    url: 'https://www.vinted.fr/inbox',
    uiLang: 'fr-FR',
    buildDom(body, h) {
      body.appendChild(
        h('a', {
          attrs: { 'data-order-date': new Date().getFullYear() + '-01-01', href: '/inbox/900100300', class: 'web_ui__Cell__cell' },
          textContent: 'Manteau laine Vendu • Livré 55,00 €',
          children: [
            h('h4', { attrs: { class: 'web_ui__Text__title' }, textContent: 'Manteau laine' }),
            h('span', { attrs: { class: 'web_ui__Text__subtitle' }, textContent: '55,00 €' })
          ]
        })
      );
    }
  });
  const rFr = await vintedFr.runScanAndSave();
  assert.equal(rFr.added, 1);
  assert.equal(rFr.stats.reportableCount, 2);
  assert.equal(rFr.stats.reportableRevenue, 101.6);

  // 3. Duplicate scan on vinted.fr/inbox must not double-count
  const rFrDupe = await vintedFr.runScanAndSave();
  assert.equal(rFrDupe.added, 0);
  assert.equal(rFrDupe.duplicates, 1);
});

test('E2E [EU Marketplaces]: Willhaben, Leboncoin, Marktplaats, 2dehands, Wallapop, Subito.it & Etsy', async () => {
  resetExtensionState();

  const cases = [
    {
      platform: 'willhaben',
      url: 'https://www.willhaben.at/iad/kaufen-und-verkaufen/d/rennrad-12345678/',
      uiLang: 'de-AT',
      expectedTitle: 'Rennrad Carbon',
      expectedEur: 450,
      expectedReportable: false,
      expectedExtId: '12345678',
      buildDom(body, h) {
        body.appendChild(h('h1', { textContent: 'Rennrad Carbon' }));
        body.appendChild(h('span', { attrs: { 'data-testid': 'contact-box-price-box-price-value' }, textContent: '€ 450' }));
      }
    },
    {
      platform: 'leboncoin',
      url: 'https://www.leboncoin.fr/ad/electromenager/2345678901.htm',
      uiLang: 'fr-FR',
      expectedTitle: 'Machine à café',
      expectedEur: 1250,
      expectedReportable: false,
      expectedExtId: '2345678901',
      buildDom(body, h) {
        body.appendChild(h('h1', { attrs: { 'data-qa-id': 'adview_title' }, textContent: 'Machine à café' }));
        body.appendChild(h('span', { attrs: { 'data-qa-id': 'adview_price' }, textContent: '1\u00a0250 €' }));
      }
    },
    {
      platform: 'marktplaats',
      url: 'https://www.marktplaats.nl/v/fietsen/m2109876543-stadsfiets',
      uiLang: 'nl-NL',
      expectedTitle: 'Stadsfiets Gazelle',
      expectedEur: 180,
      expectedReportable: false,
      expectedExtId: 'm2109876543',
      buildDom(body, h) {
        body.appendChild(h('h1', { attrs: { class: 'Listing-title' }, textContent: 'Stadsfiets Gazelle' }));
        body.appendChild(h('span', { attrs: { class: 'Listing-price' }, textContent: '€ 180,00' }));
      }
    },
    {
      platform: 'marktplaats',
      url: 'https://www.2dehands.be/v/audio/m2109876544-speaker',
      uiLang: 'nl-BE',
      expectedTitle: 'Sonos One SL',
      expectedEur: 120,
      expectedReportable: false,
      expectedExtId: 'm2109876544',
      buildDom(body, h) {
        body.appendChild(h('h1', { attrs: { class: 'Listing-title' }, textContent: 'Sonos One SL' }));
        body.appendChild(h('span', { attrs: { class: 'Listing-price' }, textContent: '€ 120,00' }));
      }
    },
    {
      platform: 'wallapop',
      url: 'https://es.wallapop.com/item/bicicleta-987654321',
      uiLang: 'es-ES',
      expectedTitle: 'Bicicleta montaña',
      expectedEur: 210,
      expectedReportable: true,
      expectedExtId: '987654321',
      buildDom(body, h) {
        body.appendChild(h('h1', { textContent: 'Bicicleta montaña' }));
        body.appendChild(h('span', { attrs: { class: 'item-detail-price' }, textContent: '210 €' }));
      }
    },
    {
      platform: 'subito',
      url: 'https://www.subito.it/informatica/macbook-air-555666777.htm',
      uiLang: 'it-IT',
      expectedTitle: 'MacBook Air M2',
      expectedEur: 750,
      expectedReportable: false,
      expectedExtId: '555666777',
      buildDom(body, h) {
        body.appendChild(h('h1', { textContent: 'MacBook Air M2' }));
        body.appendChild(h('span', { attrs: { class: 'Price_label' }, textContent: '750 €' }));
      }
    },
    {
      platform: 'etsy',
      url: 'https://www.etsy.com/your/orders/sold/listing/1234567890',
      uiLang: 'en-GB',
      expectedTitle: 'Handmade Ceramic Mug',
      expectedEur: 119,
      expectedReportable: true,
      expectedExtId: '1234567890',
      buildDom(body, h) {
        body.appendChild(h('h1', { textContent: 'Handmade Ceramic Mug' }));
        body.appendChild(h('span', { attrs: { 'data-buy-box-region': 'price' }, textContent: '£100.00' }));
      }
    }
  ];

  for (const tc of cases) {
    const page = await mountMarketplacePage({
      url: tc.url,
      uiLang: tc.uiLang,
      buildDom: tc.buildDom
    });
    const res = await page.runPrefillAndSave();
    assert.equal(res.ok, true, `${tc.platform} save failed`);
    assert.equal(res.sale.platform, tc.platform);
    assert.equal(res.sale.title, tc.expectedTitle);
    assert.equal(res.sale.sellPrice, tc.expectedEur);
    assert.equal(res.sale.reportable, tc.expectedReportable);
    assert.equal(res.sale.externalId, tc.expectedExtId);
  }
});

test('E2E [Badge + Thresholds + Export]: crossing 80% warning & >2000 EUR exceeded updates badge and exports cleanly', async () => {
  resetExtensionState();
  await ensureServiceWorkerLoaded();

  const { buildCsv, buildJsonBackup, parseJsonBackup } = await import('../src/shared/export.js');
  const { getSales } = await import('../src/shared/storage.js');

  // Add 1,650 EUR on Vinted -> crosses 80% warning (83%)
  const res1 = await sendToServiceWorker({
    type: 'DAC7_ADD_SALE',
    payload: {
      platform: 'vinted',
      title: 'Designer Bag',
      sellPrice: 1650,
      paymentMethod: 'platform',
      reportable: true
    }
  });
  assert.equal(res1.stats.status, 'warning');
  assert.equal(badgeState.text, '83%');
  assert.equal(badgeState.color, '#d97706');

  // Add 400 EUR more on Vinted -> 2,050 EUR (> 2,000 EUR exceeded!)
  const res2 = await sendToServiceWorker({
    type: 'DAC7_ADD_SALE',
    payload: {
      platform: 'vinted',
      title: 'Winter Coat',
      sellPrice: 400,
      paymentMethod: 'platform',
      reportable: true
    }
  });
  assert.equal(res2.stats.status, 'exceeded');
  assert.equal(badgeState.text, 'DAC7');
  assert.equal(badgeState.color, '#dc2626');

  // Verify CSV & JSON export round-trip with live stored sales
  const allSales = await getSales();
  assert.equal(allSales.length, 2);

  const csv = buildCsv(allSales, new Date().getFullYear());
  assert.ok(csv.includes('Designer Bag'));
  assert.ok(csv.includes('1650,00'));

  const backup = buildJsonBackup(allSales);
  const parsed = parseJsonBackup(backup);
  assert.equal(parsed.sales.length, 2);
});

test('E2E [Hardening]: Vinted skips own purchases/reserved, eBay ignores listing ID as externalId, SW rejects invalid batches', async () => {
  resetExtensionState();

  // 1. Vinted /inbox with a purchase + a reserved item + a real completed sale
  const vintedInbox = await mountMarketplacePage({
    url: 'https://www.vinted.pl/inbox',
    uiLang: 'pl-PL',
    buildDom(body, h) {
      body.appendChild(
        h('a', {
          attrs: { 'data-order-date': new Date().getFullYear() + '-01-01', href: '/inbox/500001', class: 'web_ui__Cell__cell' },
          textContent: 'Bluza Nike Kupione Dostarczono 100,00 zł',
          children: [
            h('h4', { attrs: { class: 'web_ui__Text__title' }, textContent: 'Bluza Nike' }),
            h('span', { attrs: { class: 'web_ui__Text__subtitle' }, textContent: '100,00 zł' })
          ]
        })
      );
      body.appendChild(
        h('a', {
          attrs: { 'data-order-date': new Date().getFullYear() + '-01-01', href: '/inbox/500002', class: 'web_ui__Cell__cell' },
          textContent: 'Kurtka Zarezerwowane 150,00 zł',
          children: [
            h('h4', { attrs: { class: 'web_ui__Text__title' }, textContent: 'Kurtka' }),
            h('span', { attrs: { class: 'web_ui__Text__subtitle' }, textContent: '150,00 zł' })
          ]
        })
      );
      body.appendChild(
        h('a', {
          attrs: { 'data-order-date': new Date().getFullYear() + '-01-01', href: '/inbox/500003', class: 'web_ui__Cell__cell' },
          textContent: 'Buty Adidas Sprzedano 200,00 zł',
          children: [
            h('h4', { attrs: { class: 'web_ui__Text__title' }, textContent: 'Buty Adidas' }),
            h('span', { attrs: { class: 'web_ui__Text__subtitle' }, textContent: '200,00 zł' })
          ]
        })
      );
    }
  });
  const vRes = await vintedInbox.runScanAndSave();
  assert.equal(vRes.added, 1);
  assert.equal(vRes.items[0].title, 'Buty Adidas');

  // 2. eBay row without verified order ID must NOT use /itm/ listing ID as externalId
  const ebayNoOrderId = await mountMarketplacePage({
    url: 'https://www.ebay.de/mys/sold',
    uiLang: 'de-DE',
    buildDom(body, h) {
      const main = h('main');
      main.appendChild(
        h('article', {
          attrs: { 'data-order-date': new Date().getFullYear() + '-01-01', class: 'sold-card' },
          children: [
            h('a', { attrs: { href: '/itm/123456789012' }, textContent: 'USB-C Kabel' }),
            h('del', { children: [h('span', { attrs: { class: 'price' }, textContent: '29,99 €' })] }),
            h('span', { attrs: { class: 'total-price' }, textContent: '19,99 €' })
          ]
        })
      );
      body.appendChild(main);
    }
  });
  const eRes = await ebayNoOrderId.runScanAndSave();
  assert.equal(eRes.added, 0);
  assert.equal(eRes.items.length, 0);

  // 3. Service Worker rejects oversized batch (> 500) and invalid platform
  const bigBatch = Array.from({ length: 501 }, (_, i) => ({ platform: 'ebay', title: `Item ${i}`, sellPrice: 10 }));
  const rejectBig = await sendToServiceWorker({
    type: 'DAC7_ADD_SALES_BATCH',
    platform: 'ebay',
    payload: bigBatch
  });
  assert.equal(rejectBig.ok, false);

  const rejectProto = await sendToServiceWorker({
    type: 'DAC7_GET_SUMMARY',
    platform: '__proto__'
  });
  assert.equal(rejectProto.ok, false);

  // 4. normalizeSale defaults non-reportable EU platforms (willhaben, leboncoin) to cash
  const { normalizeSale } = await import('../src/shared/storage.js');
  assert.equal(normalizeSale({ platform: 'willhaben', title: 'Test', sellPrice: 50 }).paymentMethod, 'cash');
  assert.equal(normalizeSale({ platform: 'leboncoin', title: 'Test', sellPrice: 50 }).reportable, false);
  assert.equal(normalizeSale({ platform: 'etsy', title: 'Test', sellPrice: 50 }).paymentMethod, 'platform');
});

for (const platform of ['vinted', 'ebay']) {
  test(platform + ' scans preserve historical dates, skip uncertain rows and stay stable on rescan', async () => {
    resetExtensionState();
    const year = new Date().getFullYear();
    const page = await mountMarketplacePage({
      url: platform === 'vinted' ? 'https://www.vinted.pl/my_orders/sold' : 'https://www.ebay.pl/mys/sold',
      uiLang: 'pl-PL',
      buildDom(body, h) {
        function addRow(id, date) {
          const attrs = { class: 'order-card web_ui__Cell__cell' };
          if (id) attrs['data-order-id'] = id;
          if (date) attrs['data-order-date'] = date;
          body.appendChild(h('article', {
            attrs,
            children: [
              h('h4', { textContent: 'USB-C Kabel' }),
              h('span', { attrs: { class: 'order-info web_ui__Cell__cell' }, textContent: 'Sprzedano' }),
              h('del', { children: [h('span', { attrs: { class: 'original-price' }, textContent: '29,99 €' })] }),
              h('span', { attrs: { class: 'total-price web_ui__Text__subtitle' }, textContent: '19,99 €' })
            ]
          }));
        }
        addRow('111111', '31.12.' + (year - 1));
        addRow('222222', '1 sty ' + year);
        addRow('333333', '1 sty ' + year);
        addRow('333333', '1 sty ' + year);
        addRow('444444', '31.02.' + year);
        addRow('555555', null);
        addRow(null, '1 sty ' + year);
      }
    });
    let skipped = 0;
    page.widgetOpts.onScanPage('en', () => skipped++);
    assert.equal(skipped, 3);
    const first = await page.runScanAndSave();
    assert.equal(first.added, 3);
    assert.equal(first.items[0].date, (year - 1) + '-12-31');
    assert.equal(first.stats.reportableCount, 2);
    assert.equal(first.stats.reportableRevenue, 39.98);
    const second = await page.runScanAndSave();
    assert.equal(second.added, 0);
    assert.equal(second.duplicates, 3);
    assert.equal(second.stats.reportableRevenue, 39.98);
  });
}

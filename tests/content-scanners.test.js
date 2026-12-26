import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const ROOT = path.resolve(process.cwd());
const OVERLAY_SRC = fs.readFileSync(path.join(ROOT, 'src/content/overlay-widget.js'), 'utf8');
const VINTED_SRC = fs.readFileSync(path.join(ROOT, 'src/content/vinted.js'), 'utf8');
const EBAY_SRC = fs.readFileSync(path.join(ROOT, 'src/content/ebay.js'), 'utf8');

function createMockElement(tag, { textContent = '', attrs = {}, children = [], parent = null } = {}) {
  const el = {
    tagName: tag.toUpperCase(),
    textContent,
    _attrs: { ...attrs },
    children: [],
    parentNode: parent,
    style: {},
    className: attrs.class || '',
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
    remove() {},
    addEventListener() {},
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
      return createMockElement('shadow-root');
    }
  };
  for (const child of children) {
    el.appendChild(child);
  }
  return el;
}

function matchSelector(el, sel) {
  if (!sel) return false;
  const tokens = sel.trim().split(/\s+/);
  if (!matchSingleCompound(el, tokens[tokens.length - 1])) return false;
  if (tokens.length === 1) return true;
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

function matchSingleCompound(el, sel) {
  if (!sel) return false;
  // Support basic tag, .class, [attr], [attr*="val"], [attr="val"]
  const parts = sel.match(/([a-zA-Z0-9_-]+|\.[a-zA-Z0-9_-]+|\[[^\]]+\])/g) || [];
  if (parts.length === 0) return false;
  for (const p of parts) {
    if (p.startsWith('.')) {
      const cls = p.slice(1);
      const classes = String(el.getAttribute('class') || el.className || '').split(/\s+/);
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

function loadOverlay({ url = 'https://www.vinted.pl/my_orders/sold', uiLang = 'pl-PL' } = {}) {
  const parsedUrl = new URL(url);
  const body = createMockElement('body');
  const documentElement = createMockElement('html', { children: [body] });
  const listeners = {};
  const ctx = {
    window: {
      location: {
        href: parsedUrl.href,
        origin: parsedUrl.origin,
        hostname: parsedUrl.hostname,
        pathname: parsedUrl.pathname,
        search: parsedUrl.search
      },
      addEventListener(ev, fn) {
        listeners[ev] = fn;
      }
    },
    document: {
      body,
      documentElement,
      createElement: (tag) => createMockElement(tag),
      querySelector: (sel) => body.querySelector(sel),
      querySelectorAll: (sel) => body.querySelectorAll(sel),
      addEventListener() {},
      removeEventListener() {}
    },
    navigator: { language: uiLang },
    chrome: {
      i18n: { getUILanguage: () => uiLang },
      runtime: {
        lastError: null,
        sendMessage(_msg, cb) {
          cb({
            ok: true,
            stats: { year: 2026, reportableCount: 0, reportableRevenue: 0, status: 'ok' },
            settings: { language: 'auto', showFloatingPill: true }
          });
        }
      },
      storage: { onChanged: { addListener() {} } }
    },
    setTimeout,
    clearTimeout,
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
  vm.runInNewContext(OVERLAY_SRC, ctx);
  return { ctx, body, listeners };
}

test('extractPriceWithCurrency ignores model numbers & dates and converts PLN/GBP/CZK to EUR', () => {
  const { ctx } = loadOverlay({ url: 'https://www.vinted.pl/my_orders/sold' });
  const { extractPriceWithCurrency } = ctx.window.__DAC7_GUARD_WIDGET__;

  const pl = extractPriceWithCurrency('iPhone 13 128GB • 12.12.2026 • Zakończono • 150,00 zł');
  assert.equal(pl.originalAmount, 150);
  assert.equal(pl.currency, 'PLN');
  assert.equal(pl.eurAmount, 34.95);
  assert.match(pl.convertedNote, /150\.00 PLN/);

  const plSpace = extractPriceWithCurrency('Kurtka zimowa • 1 250,50 zł');
  assert.equal(plSpace.originalAmount, 1250.5);
  assert.equal(plSpace.currency, 'PLN');

  const eur = extractPriceWithCurrency('Nintendo Switch OLED 2024 • 249,99 €');
  assert.equal(eur.originalAmount, 249.99);
  assert.equal(eur.eurAmount, 249.99);
  assert.equal(eur.currency, 'EUR');
  assert.equal(eur.convertedNote, '');

  const gbp = extractPriceWithCurrency('Vintage Jacket • £85.50');
  assert.equal(gbp.originalAmount, 85.5);
  assert.equal(gbp.currency, 'GBP');
  assert.equal(gbp.eurAmount, 101.75);

  const czk = extractPriceWithCurrency('Boty 42 • 499 Kč');
  assert.equal(czk.originalAmount, 499);
  assert.equal(czk.currency, 'CZK');
  assert.equal(czk.eurAmount, 19.96);

  // Bare number without currency must return null by default to prevent false matches
  assert.equal(extractPriceWithCurrency('iPhone 13 128GB'), null);
  // Accented EU words starting with currency letters (e.g. Polish "królik") must not match "kr"
  assert.equal(extractPriceWithCurrency('12 królik pluszowy'), null);
  // Dates/years before a price must never be merged as thousand separators
  assert.equal(extractPriceWithCurrency('15-Mar-26 125,00 €').eurAmount, 125);
  assert.equal(extractPriceWithCurrency('2026 125,00 €').eurAmount, 125);
  assert.equal(extractPriceWithCurrency('12.03.26 125,00 €').eurAmount, 125);
  assert.equal(extractPriceWithCurrency('1 250 000,00 €').eurAmount, 1250000);
  // Regression checks from 4x adversarial red-team audit
  assert.equal(extractPriceWithCurrency('iPhone 13 450,00 €').eurAmount, 450);
  assert.equal(extractPriceWithCurrency('Size 42 150,00 zł').originalAmount, 150);
  assert.equal(extractPriceWithCurrency('15.03.2026 14:30 125,00 €').eurAmount, 125);
  assert.equal(extractPriceWithCurrency('15 Mar 26 125,00 €').eurAmount, 125);
  assert.equal(extractPriceWithCurrency('USB-C cable 6ft • €15.00').eurAmount, 15);
  assert.equal(extractPriceWithCurrency('Vintage 10 ft tent • £120.00').currency, 'GBP');
  assert.equal(extractPriceWithCurrency('1000 ft2 map • £25.00').currency, 'GBP');
  assert.equal(extractPriceWithCurrency('Order #123 • £45.00 • Postage: 5,00 €').currency, 'GBP');
  assert.equal(extractPriceWithCurrency('100,00 лв.').currency, 'BGN');
  assert.equal(extractPriceWithCurrency('100,00 лв.').eurAmount, 51.1);
  assert.equal(extractPriceWithCurrency('US$45.00').currency, 'USD');
  assert.equal(extractPriceWithCurrency('AU $45.00'), null);
  assert.equal(extractPriceWithCurrency('50,- €').eurAmount, 50);
  assert.equal(extractPriceWithCurrency("1'250.00 CHF").originalAmount, 1250);
  assert.equal(extractPriceWithCurrency('-45,00 €'), null);
});

test('vinted.js scans Polish vinted.pl/my_orders/sold, converts PLN, and skips cancelled orders', () => {
  const { ctx, body } = loadOverlay({ url: 'https://www.vinted.pl/my_orders/sold', uiLang: 'pl-PL' });

  // Capture the onScanPage callback passed to createWidget
  let capturedOpts = null;
  const origGuard = ctx.window.__DAC7_GUARD_WIDGET__;
  ctx.window.__DAC7_GUARD_WIDGET__ = {
    ...origGuard,
    createWidget: (opts) => {
      capturedOpts = opts;
      return origGuard.createWidget(opts);
    }
  };

  // Build mock Polish Vinted sold order cards
  const card1 = createMockElement('a', {
    attrs: { 'data-order-date': '2024-12-31T23:45:00-05:00', href: '/inbox/987654321', class: 'web_ui__Cell__cell' },
    textContent: 'iPhone 13 128GB Zakończono 150,00 zł',
    children: [
      createMockElement('h4', { attrs: { class: 'web_ui__Text__title' }, textContent: 'iPhone 13 128GB' }),
      createMockElement('span', { attrs: { class: 'web_ui__Text__subtitle' }, textContent: '150,00 zł' })
    ]
  });
  const cardCancelled = createMockElement('a', {
    attrs: { 'data-order-date': '2024-12-31', href: '/inbox/111222333', class: 'web_ui__Cell__cell' },
    textContent: 'Stara kurtka Anulowano 80,00 zł',
    children: [
      createMockElement('h4', { attrs: { class: 'web_ui__Text__title' }, textContent: 'Stara kurtka' }),
      createMockElement('span', { attrs: { class: 'web_ui__Text__subtitle' }, textContent: '80,00 zł' })
    ]
  });
  body.appendChild(card1);
  body.appendChild(cardCancelled);

  vm.runInNewContext(VINTED_SRC, ctx);
  assert.ok(capturedOpts, 'widget should be initialized');
  assert.equal(capturedOpts.initiallyVisible, true);

  const items = capturedOpts.onScanPage('en');
  assert.equal(items.length, 1);
  assert.equal(items[0].date, '2024-12-31');
  assert.equal(items[0].platform, 'vinted');
  assert.equal(items[0].title, 'iPhone 13 128GB');
  assert.equal(items[0].sellPrice, 34.95);
  assert.equal(items[0].externalId, '987654321');
  assert.match(items[0].note, /150\.00 PLN/);
});

test('ebay.js scans modern My eBay Sold fallback layout on ebay.pl and skips cancelled orders', () => {
  const { ctx, body } = loadOverlay({ url: 'https://www.ebay.pl/mys/sold', uiLang: 'pl-PL' });

  let capturedOpts = null;
  const origGuard = ctx.window.__DAC7_GUARD_WIDGET__;
  ctx.window.__DAC7_GUARD_WIDGET__ = {
    ...origGuard,
    createWidget: (opts) => {
      capturedOpts = opts;
      return origGuard.createWidget(opts);
    }
  };

  const main = createMockElement('main');
  const row1 = createMockElement('article', {
    attrs: { class: 'sold-card' },
    textContent: 'Sony WH-1000XM4 04-12345-67890 450,00 zł Sprzedano 7 stycznia 2025',
    children: [
      createMockElement('a', {
        attrs: { href: '/itm/295123456789' },
        textContent: 'Sony WH-1000XM4'
      }),
      createMockElement('span', { attrs: { class: 'amount' }, textContent: '450,00 zł' })
    ]
  });
  const rowCancelled = createMockElement('article', {
    attrs: { class: 'sold-card' },
    textContent: 'Broken Watch 04-99999-11111 100,00 zł Anulowano Sprzedano 7 stycznia 2025',
    children: [
      createMockElement('a', {
        attrs: { href: '/itm/295999999999' },
        textContent: 'Broken Watch'
      }),
      createMockElement('span', { attrs: { class: 'amount' }, textContent: '100,00 zł' })
    ]
  });
  main.appendChild(row1);
  main.appendChild(rowCancelled);
  body.appendChild(main);

  vm.runInNewContext(EBAY_SRC, ctx);
  assert.ok(capturedOpts);

  const items = capturedOpts.onScanPage('en');
  assert.equal(items.length, 1);
  assert.equal(items[0].date, '2025-01-07');
  assert.equal(items[0].platform, 'ebay');
  assert.equal(items[0].title, 'Sony WH-1000XM4');
  assert.equal(items[0].externalId, '04-12345-67890');
  assert.equal(items[0].sellPrice, 104.85);
  assert.match(items[0].note, /450\.00 PLN/);
});

function matchChromePattern(pattern, url) {
  const m = pattern.match(/^(https?):\/\/(\*\.)?([^/]+)\/(.*)$/);
  if (!m) return false;
  const [, scheme, wildcard, host, rest] = m;
  const escapedHost = host.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
  const escapedRest = rest.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  const hostRe = wildcard ? `(?:[^/]+\\.)?${escapedHost}` : escapedHost;
  return new RegExp(`^${scheme}://${hostRe}/${escapedRest}$`).test(url);
}

test('manifest.json covers eBay My eBay Sold & Seller Hub across EU/PL/UK and Vinted SPA routes', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
  assert.deepEqual(manifest.permissions, ['storage']);
  const allMatches = manifest.content_scripts.flatMap((cs) => cs.matches);
  const matchesAny = (url) => allMatches.some((pattern) => matchChromePattern(pattern, url));

  for (const url of [
    'https://www.ebay.pl/mys/sold',
    'https://www.ebay.pl/mye/myebay/sold',
    'https://www.ebay.pl/myb/Summary',
    'https://www.ebay.pl/sh/ord',
    'https://my.ebay.pl/ws/eBayISAPI.dll?MyEbay',
    'https://ebay.pl/sh/ord',
    'https://www.ebay.de/mys/sold',
    'https://www.vinted.pl/my_orders/sold',
    'https://vinted.pl/wallet/balance',
    'https://www.vinted.de/my_orders/sold'
  ]) {
    assert.ok(matchesAny(url), `Manifest must match ${url}`);
  }
});

test('vinted.js hides pill on homepage and shows it on SPA navigation to /my_orders/sold', () => {
  const { ctx } = loadOverlay({ url: 'https://www.vinted.pl/', uiLang: 'pl-PL' });

  let capturedOpts = null;
  const visibilityChanges = [];
  const origGuard = ctx.window.__DAC7_GUARD_WIDGET__;
  ctx.window.__DAC7_GUARD_WIDGET__ = {
    ...origGuard,
    createWidget: (opts) => {
      capturedOpts = opts;
      const w = origGuard.createWidget(opts);
      const origSetVisible = w.setVisible;
      w.setVisible = (v) => {
        visibilityChanges.push(v);
        return origSetVisible(v);
      };
      return w;
    }
  };

  let popstateHandler = null;
  ctx.window.addEventListener = (ev, fn) => {
    if (ev === 'popstate') popstateHandler = fn;
  };

  vm.runInNewContext(VINTED_SRC, ctx);
  assert.equal(capturedOpts.initiallyVisible, false);

  // Simulate client-side SPA navigation from homepage to /my_orders/sold
  ctx.window.location.href = 'https://www.vinted.pl/my_orders/sold';
  ctx.window.location.pathname = '/my_orders/sold';
  assert.ok(popstateHandler, 'popstate listener should be registered');
  popstateHandler();
  assert.deepEqual(visibilityChanges, [true]);
});

test('overlay-widget renders English labels for Polish/non-DE browser and German labels for DE browser', async () => {
  const { ctx: enCtx } = loadOverlay({ url: 'https://www.vinted.pl/my_orders/sold', uiLang: 'pl-PL' });
  const enWidget = enCtx.window.__DAC7_GUARD_WIDGET__.createWidget({
    platform: 'vinted',
    platformName: 'Vinted',
    onScanPage: () => []
  });
  await enWidget.refresh();
  assert.equal(enWidget.getLang(), 'en');

  const { ctx: deCtx } = loadOverlay({ url: 'https://www.vinted.de/my_orders/sold', uiLang: 'de-DE' });
  const deWidget = deCtx.window.__DAC7_GUARD_WIDGET__.createWidget({
    platform: 'vinted',
    platformName: 'Vinted',
    onScanPage: () => []
  });
  await deWidget.refresh();
  assert.equal(deWidget.getLang(), 'de');
});

test('scan dates use explicit sale fields and labels, never delivery or message timestamps', () => {
  const { ctx } = loadOverlay();
  const { extractSaleDate } = ctx.window.__DAC7_GUARD_WIDGET__;
  for (const [textContent, expected] of [
    ['Data sprzedaży: 29 lutego 2024', '2024-02-29'],
    ['Sprzedano 10 paź 2025', '2025-10-10'],
    ['Verkauft am 3. März 2025', '2025-03-03'],
    ['Sold on Dec 31, 2025', '2025-12-31'],
    ['Order date: 01/02/2025', '2025-02-01'],
    ['Sold 29 Feb 2025', null],
    ['Delivered 10/10/2025', null],
    ['Sold yesterday', null],
    ['Unsold 01/02/2025', null]
  ]) {
    assert.equal(extractSaleDate(createMockElement('article', { textContent })), expected, textContent);
  }
  const time = createMockElement('time', { attrs: { datetime: '2025-12-31T23:20:00-04:00' } });
  assert.equal(extractSaleDate(createMockElement('article', { children: [time] })), null);
  const field = createMockElement('div', { attrs: { class: 'sold-date' }, children: [time] });
  assert.equal(extractSaleDate(createMockElement('article', { children: [field] })), '2025-12-31');
});

test('extractSaleDate supports accented EU months, YYYY.MM.DD, DD-MMM-YY, Polish r., and table headers', () => {
  const { ctx } = loadOverlay();
  const { extractSaleDate, parseSaleDate } = ctx.window.__DAC7_GUARD_WIDGET__;

  for (const [textContent, expected] of [
    ['Data sprzedaży: 14 paź 2025', '2025-10-14'],
    ['Data sprzedaży: 14 października 2025 r.', '2025-10-14'],
    ['Sprzedano: 2025.10.14', '2025-10-14'],
    ['Order date: 15-Mar-26', '2026-03-15'],
    ['Order date: 15-Mär.-26', '2026-03-15'],
    ['Order date: Mon, Mar 15, 2026', '2026-03-15'],
    ['Fecha de venta: 15 de marzo de 2026', '2026-03-15'],
    ['Vendu le 5 févr. 2026', '2026-02-05'],
    ['Vendu le 1er sept. 2026', '2026-09-01'],
    ['Date de vente: 10 septembre 2026', '2026-09-10'],
    ['Fecha de venta: 10 septiembre 2026', '2026-09-10'],
    ['Sprzedano 150,00 zł • Data sprzedaży: 14.03.2026', '2026-03-14'],
    ['Sold 3 items • Date sold: Mar 15, 2026', '2026-03-15'],
    ['Verkauft am 12. März 2026', '2026-03-12'],
    ['Data sprzedaży: 03.04.26 r.', '2026-04-03'],
    ['Delivered 10/10/2025', null],
    ['Sold yesterday', null],
    ['Unsold 01/02/2025', null],
    ['Sold 29 Feb 2025', null]
  ]) {
    assert.equal(extractSaleDate(createMockElement('article', { textContent })), expected, textContent);
  }
  // US MM/DD/YYYY disambiguation on ebay.com
  assert.equal(parseSaleDate('10/24/2026', 'www.ebay.com'), '2026-10-24');
  assert.equal(parseSaleDate('03/05/2026', 'www.ebay.com'), '2026-03-05');
  assert.equal(parseSaleDate('03/05/2026', 'www.ebay.pl'), '2026-05-03');

  // Bare <time> without label or sale-date field must still return null
  const bareTime = createMockElement('time', { attrs: { datetime: '2025-12-31T10:00:00Z' } });
  assert.equal(extractSaleDate(createMockElement('article', { children: [bareTime] })), null);

  // Table <thead> column-index lookup
  const thead = createMockElement('thead', {
    children: [
      createMockElement('tr', {
        children: [
          createMockElement('th', { textContent: 'Item' }),
          createMockElement('th', { textContent: 'Date sold' }),
          createMockElement('th', { textContent: 'Total' })
        ]
      })
    ]
  });
  const dataRow = createMockElement('tr', {
    children: [
      createMockElement('td', { textContent: 'Vintage Camera' }),
      createMockElement('td', { textContent: '15-Mar-26' }),
      createMockElement('td', { textContent: '120,00 €' })
    ]
  });
  const tbody = createMockElement('tbody', { children: [dataRow] });
  createMockElement('table', { children: [thead, tbody] });
  assert.equal(extractSaleDate(dataRow), '2026-03-15');
});

test('overlay-widget falls back to chrome.storage.local when service worker is unavailable', async () => {
  const { ctx } = loadOverlay({ url: 'https://www.vinted.pl/my_orders/sold', uiLang: 'en-US' });
  ctx.setTimeout = (fn) => {
    fn();
    return 0;
  };
  ctx.chrome.runtime.sendMessage = (_msg, cb) => {
    ctx.chrome.runtime.lastError = { message: 'Could not establish connection. Receiving end does not exist.' };
    cb(undefined);
    ctx.chrome.runtime.lastError = null;
  };
  const year = new Date().getFullYear();
  ctx.chrome.storage.local = {
    async get() {
      return {
        dac7_guard_sales_v1: [
          { platform: 'vinted', date: `${year}-02-01`, sellPrice: 120.5, paymentMethod: 'platform', reportable: true },
          { platform: 'vinted', date: `${year}-02-02`, sellPrice: 50, paymentMethod: 'cash', reportable: false }
        ],
        dac7_guard_settings_v1: { language: 'en', showFloatingPill: true, warningRatio: 0.8 }
      };
    }
  };
  const widget = ctx.window.__DAC7_GUARD_WIDGET__.createWidget({
    platform: 'vinted',
    platformName: 'Vinted'
  });
  const res = await widget.refresh();
  assert.ok(res && res.ok, 'Expected local storage fallback summary');
  assert.equal(res.stats.reportableCount, 1);
  assert.equal(res.stats.reportableRevenue, 120.5);
  assert.equal(res.stats.status, 'ok');
});

test('vinted.js ignores nav/header chrome, shows on wallet/transactions, handles /my_orders/sold/:id and shipping sibling', () => {
  const { ctx, body } = loadOverlay({ url: 'https://www.vinted.pl/wallet/balance', uiLang: 'pl-PL' });
  let capturedOpts = null;
  const origGuard = ctx.window.__DAC7_GUARD_WIDGET__;
  ctx.window.__DAC7_GUARD_WIDGET__ = {
    ...origGuard,
    createWidget: (opts) => {
      capturedOpts = opts;
      return origGuard.createWidget(opts);
    }
  };

  const nav = createMockElement('nav', {
    children: [
      createMockElement('a', {
        attrs: { 'data-order-date': '2026-01-01', href: '/my_orders/sold/555555555', class: 'web_ui__Cell__cell' },
        children: [
          createMockElement('h4', { attrs: { class: 'web_ui__Text__title' }, textContent: 'Fake Nav Item' }),
          createMockElement('span', { textContent: 'Zakończono 99,00 zł' })
        ]
      })
    ]
  });
  const validCard = createMockElement('div', {
    attrs: { 'data-order-date': '2026-02-10', class: 'web_ui__Cell__cell' },
    textContent: 'Real Coat Sprzedano 200,00 zł',
    children: [
      createMockElement('a', { attrs: { href: '/my_orders/sold/987654321' }, textContent: 'Details' }),
      createMockElement('h4', { attrs: { class: 'web_ui__Text__title' }, textContent: 'Real Coat' }),
      createMockElement('span', { attrs: { class: 'shipping-fee' }, textContent: '19,99 zł' }),
      createMockElement('span', { textContent: 'Sprzedano 200,00 zł' })
    ]
  });
  const shippingOnlyCard = createMockElement('div', {
    attrs: { 'data-order-date': '2026-02-11', class: 'web_ui__Cell__cell' },
    textContent: 'Shipping Only Sprzedano',
    children: [
      createMockElement('a', { attrs: { href: '/my_orders/sold/987654322' }, textContent: 'Details' }),
      createMockElement('h4', { attrs: { class: 'web_ui__Text__title' }, textContent: 'Shipping Only' }),
      createMockElement('del', { textContent: '80,00 zł' }),
      createMockElement('span', { attrs: { class: 'shipping-fee' }, textContent: '12,00 zł' }),
      createMockElement('span', { textContent: 'Sprzedano' })
    ]
  });
  const main = createMockElement('main', { children: [validCard, shippingOnlyCard] });
  body.appendChild(nav);
  body.appendChild(main);

  vm.runInNewContext(VINTED_SRC, ctx);
  assert.equal(capturedOpts.initiallyVisible, true);

  const items = capturedOpts.onScanPage('en');
  assert.equal(items.length, 1);
  assert.equal(items[0].externalId, '987654321');
  assert.equal(items[0].title, 'Real Coat');
  assert.equal(items[0].sellPrice, 46.6);
  assert.equal(items[0].date, '2026-02-10');
});

test('ebay.js hides pill on homepage, shows on SPA nav to /mys/sold, and skips shipping price sibling', () => {
  const { ctx, body } = loadOverlay({ url: 'https://www.ebay.pl/', uiLang: 'pl-PL' });
  let capturedOpts = null;
  const visibilityChanges = [];
  const origGuard = ctx.window.__DAC7_GUARD_WIDGET__;
  ctx.window.__DAC7_GUARD_WIDGET__ = {
    ...origGuard,
    createWidget: (opts) => {
      capturedOpts = opts;
      const w = origGuard.createWidget(opts);
      const origSetVisible = w.setVisible;
      w.setVisible = (v) => {
        visibilityChanges.push(v);
        return origSetVisible(v);
      };
      return w;
    }
  };
  let popstateHandler = null;
  ctx.window.addEventListener = (ev, fn) => {
    if (ev === 'popstate') popstateHandler = fn;
  };

  const main = createMockElement('main', {
    children: [
      createMockElement('article', {
        attrs: { class: 'order-card', 'data-order-id': '05-11111-22222', 'data-order-date': '2026-03-01' },
        textContent: 'Mechanical Keyboard Sprzedano 300,00 zł',
        children: [
          createMockElement('a', { attrs: { href: '/itm/295123456789' }, textContent: 'Mechanical Keyboard' }),
          createMockElement('span', { attrs: { class: 'shipping-cost' }, textContent: '15,00 zł' }),
          createMockElement('span', { textContent: 'Sprzedano 300,00 zł' })
        ]
      })
    ]
  });
  body.appendChild(main);

  vm.runInNewContext(EBAY_SRC, ctx);
  assert.equal(capturedOpts.initiallyVisible, false);

  ctx.window.location.href = 'https://www.ebay.pl/myb/Summary';
  ctx.window.location.pathname = '/myb/Summary';
  assert.ok(popstateHandler, 'popstate listener should be registered');
  popstateHandler();
  assert.deepEqual(visibilityChanges, [true]);

  const items = capturedOpts.onScanPage('en');
  assert.equal(items.length, 1);
  assert.equal(items[0].externalId, '05-11111-22222');
  assert.equal(items[0].sellPrice, 69.9);
  assert.equal(items[0].date, '2026-03-01');
});

test('vinted.js merges passively captured MAIN-world API orders, skips buyer/cancelled, and masks diagnostics', () => {
  const { ctx, body, listeners } = loadOverlay({ url: 'https://www.vinted.pl/my_orders/sold/987654321', uiLang: 'pl-PL' });
  let capturedOpts = null;
  const origGuard = ctx.window.__DAC7_GUARD_WIDGET__;
  ctx.window.__DAC7_GUARD_WIDGET__ = {
    ...origGuard,
    createWidget: (opts) => {
      capturedOpts = opts;
      return origGuard.createWidget(opts);
    }
  };
  ctx.window.addEventListener = (ev, fn) => {
    listeners[ev] = fn;
  };

  // DOM row has NO date (simulating real Vinted list rows)
  body.appendChild(
    createMockElement('div', {
      attrs: { class: 'web_ui__Cell__cell' },
      textContent: 'Secret Jacket 200,00 zł Zakończono',
      children: [
        createMockElement('a', { attrs: { href: '/my_orders/sold/900555666' }, textContent: 'Details' }),
        createMockElement('h4', { attrs: { class: 'web_ui__Text__title' }, textContent: 'Secret Jacket' })
      ]
    })
  );

  vm.runInNewContext(VINTED_SRC, ctx);
  assert.ok(listeners.message, 'message listener should be registered');

  // Wrong origin must be ignored
  listeners.message({
    source: ctx.window,
    origin: 'https://evil.example',
    data: {
      source: 'DAC7_GUARD_VINTED_HOOK',
      orders: [{ id: '900999999', title: 'Evil Order', amount: '100', currency: 'EUR', date: '2026-05-01', status: 'completed' }]
    }
  });

  // Same-origin valid batch with 1 sold PLN order, 1 buyer order, 1 cancelled order
  listeners.message({
    source: ctx.window,
    origin: 'https://www.vinted.pl',
    data: {
      source: 'DAC7_GUARD_VINTED_HOOK',
      orders: [
        { id: '900555666', title: 'Secret Jacket', amount: '200.00', currency: 'PLN', date: '2026-05-10T12:00:00Z', status: 'completed', type: 'sold' },
        { id: '900555667', title: 'My Purchase', amount: '50.00', currency: 'PLN', date: '2026-05-11', status: 'completed', is_buyer: true },
        { id: '900555668', title: 'Cancelled Order', amount: '80.00', currency: 'PLN', date: '2026-05-12', status: 'cancelled', type: 'sold' }
      ]
    }
  });

  const items = capturedOpts.onScanPage('en');
  assert.equal(items.length, 1);
  assert.equal(items[0].externalId, '900555666');
  assert.equal(items[0].date, '2026-05-10');
  assert.equal(items[0].sellPrice, 46.6);
  assert.equal(capturedOpts.getDiagnostics().apiCapturedCount, 1);

  // Anonymized diagnostics must mask numeric IDs and leak NO titles/prices
  const diag = origGuard.buildAnonymizedDiagnostics({
    platform: 'vinted',
    found: 0,
    skipped: { missingDate: 2, missingId: 0, other: 0 },
    extra: capturedOpts.getDiagnostics()
  });
  const diagStr = JSON.stringify(diag);
  assert.equal(diag.maskedPath, '/my_orders/sold/:id');
  assert.equal(diag.skipped.missingDate, 2);
  assert.ok(!diagStr.includes('Secret Jacket'), 'Diagnostics must never contain item titles');
  assert.ok(!diagStr.includes('200,00'), 'Diagnostics must never contain prices');
  assert.ok(!diagStr.includes('900555666'), 'Diagnostics must never contain order IDs');
});

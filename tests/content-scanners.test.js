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
      return selector.split(',').some((s) => matchSimpleSelector(this, s.trim()));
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

function matchSimpleSelector(el, sel) {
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
  return { ctx, body };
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

test('manifest.json covers eBay My eBay Sold & Seller Hub across EU/PL/UK and Vinted SPA routes', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
  const allMatches = manifest.content_scripts.flatMap((cs) => cs.matches);

  assert.ok(allMatches.includes('https://www.ebay.pl/mys/*'));
  assert.ok(allMatches.includes('https://www.ebay.pl/mye/*'));
  assert.ok(allMatches.includes('https://www.ebay.pl/sh/*'));
  assert.ok(allMatches.includes('https://www.ebay.de/mys/*'));
  assert.ok(allMatches.includes('https://www.vinted.pl/*'));
  assert.ok(allMatches.includes('https://www.vinted.de/*'));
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

/**
 * eBay EU Seller Hub & My eBay Sold Orders Content Script Adapter.
 * Supports Seller Hub (/sh/ord), My eBay Sold (/mys/sold, /mye/myebay), and multi-currency (EUR, PLN zł, GBP £, etc.).
 */

(function () {
  'use strict';

  const guard = window.__DAC7_GUARD_WIDGET__;
  if (!guard || window.__DAC7_GUARD_EBAY_INITIALIZED__) return;
  window.__DAC7_GUARD_EBAY_INITIALIZED__ = true;

  const EXCLUDED_RE =
    /(?:^|[^\p{L}\p{N}])(?:storniert\p{L}*|abgebrochen|nicht\s+bezahlt|unbezahlt|zur[üu]ckerstatt\p{L}*|erstattet|r[üu]ckerstatt\p{L}*|r[üu]ckgabe|zur[üu]ckgesendet|retourniert|cancelled|canceled|refund\p{L}*|returned|unpaid|not\s+paid|awaiting\s+payment|wartet\s+auf\s+zahlung|pending|dispute|anulowan\p{L}*|nieop[łl]acon\p{L}*|oczekuje\s+na\s+p[łl]atno[śs][ćc]|zwrot\p{L}*|zwr[oó]con\p{L}*|annul[eé]\p{L}*|rembours[eé]\p{L}*|en\s+attente\s+de\s+paiement|impay[eé]\p{L}*|cancelad[oa]s?|annullat[oaie]|geannuleerd|terugbetaald)(?=$|[^\p{L}\p{N}])/iu;

  const PURCHASE_RE =
    /(?:^|[^\p{L}\p{N}])(?:gekauft|dein\s+kauf|bought|purchased|your\s+purchase|you\s+bought|achet[eé]\p{L}*|kupion\p{L}*|kupi[łl][ea][śs]|tw[óo]j\s+zakup)(?=$|[^\p{L}\p{N}])/iu;

  const NON_SALE_PRICE_SELECTOR =
    'del, s, [class*="shipping"], [class*="postage"], [class*="discount"], [class*="original-price"], [data-testid*="shipping"], [class*="unit-price"]';
  const CHROME_CONTAINER_SELECTOR = 'header, nav, footer, aside, [role="navigation"], [role="banner"]';
  const ORDER_ROW_CONTAINER_SELECTOR =
    'tr[data-order-id], tr.order-details, tr[data-test-id*="order"], [data-order-id], .order-card, .m-order-card, .sh-ord-row, [data-testid="order-row"], [data-testid="order-card"], .sold-card, .sold-item';

  function isEbaySellerOrOrderPath(hostname, pathname, search) {
    const h = (hostname || '').toLowerCase();
    const p = (pathname || '').toLowerCase();
    const s = (search || '').toLowerCase();
    // Explicitly exclude buyer search/listing/cart/checkout pages
    if (
      p === '/sch' || p.startsWith('/sch/') ||
      p === '/itm' || p.startsWith('/itm/') ||
      p === '/b' || p.startsWith('/b/') ||
      p === '/p' || p.startsWith('/p/') ||
      p.startsWith('/cart') ||
      p.startsWith('/checkout') ||
      /[?&](?:lh_sold|_nkw)=/i.test(s)
    ) {
      return false;
    }
    if (/^my\.ebay\./.test(h)) return true;
    if (
      p === '/sh' || p.startsWith('/sh/') ||
      p === '/mys' || p.startsWith('/mys/') ||
      p === '/mye' || p.startsWith('/mye/') ||
      p === '/myb' || p.startsWith('/myb/') ||
      p === '/mesh/ord' || p.startsWith('/mesh/ord/') ||
      p === '/ord' || p.startsWith('/ord/') ||
      p === '/sl' || p.startsWith('/sl/') ||
      p === '/selling' || p.startsWith('/selling/') ||
      p === '/cnt' || p.startsWith('/cnt/')
    ) {
      return true;
    }
    if (p.includes('/ws/ebayisapi.dll') && /(?:myebay|selling|sold|order)/i.test(s)) return true;
    return false;
  }

  function extractRowPrice(row) {
    const helper = guard.extractPriceWithCurrency;
    // Priority pass 1: explicit order-total selectors
    const totalCandidates = row.querySelectorAll(
      '[data-testid*="order-total"], [data-test-id*="total"], .total-price, td.total, [class*="total-price"], [class*="order-total"]'
    );
    for (const priceEl of totalCandidates) {
      if (priceEl.closest && priceEl.closest(NON_SALE_PRICE_SELECTOR)) continue;
      const fromEl = helper(priceEl.textContent, { allowBareNumber: false });
      if (fromEl) return fromEl;
    }
    // Priority pass 2: general price selectors (excluding shipping/discount/unit-price)
    const priceCandidates = row.querySelectorAll(
      '[data-testid*="price"], .price, .amount, [class*="price"]'
    );
    for (const priceEl of priceCandidates) {
      if (priceEl.closest && priceEl.closest(NON_SALE_PRICE_SELECTOR)) continue;
      const fromEl = helper(priceEl.textContent, { allowBareNumber: false });
      if (fromEl) return fromEl;
    }
    const cleaned =
      typeof guard.extractTextExcluding === 'function'
        ? guard.extractTextExcluding(row, NON_SALE_PRICE_SELECTOR)
        : row.innerText || row.textContent || '';
    if (!cleaned) return null;
    return helper(cleaned, { allowBareNumber: false });
  }

  function collectOrderRows() {
    const root = document.querySelector('main, #mainContent, [role="main"]') || document.body;
    const primary = Array.from(
      root.querySelectorAll(
        '[data-order-id], tr[data-test-id*="order"], tr.order-details, .order-info, .sh-ord-row, [data-testid*="order-row"], [data-testid*="order-card"], .m-order-card, .order-card, [class*="order-card"], [class*="sold-item"], [class*="sold-card"]'
      )
    ).filter((el) => !(typeof el.closest === 'function' && el.closest(CHROME_CONTAINER_SELECTOR)));

    const resolvedPrimary = primary
      .map((el) =>
        (typeof el.closest === 'function' && el.closest(ORDER_ROW_CONTAINER_SELECTOR)) ||
        (typeof el.closest === 'function' && el.closest('[data-order-date], [data-sale-date], [data-sold-date]')) ||
        el
      )
      .filter((el) => el && el !== root && el !== document.body && !/page/i.test(String(el.className || '')));

    if (resolvedPrimary.length > 0) {
      const unique = [...new Set(resolvedPrimary)];
      return unique.filter((el) => !unique.some((other) => other !== el && el.contains(other)));
    }

    // Resilient fallback for updated My eBay / Seller Hub DOM layouts
    const links = Array.from(root.querySelectorAll('a[href*="/itm/"], a[href*="/ord/details"]')).filter(
      (el) => !(typeof el.closest === 'function' && el.closest(CHROME_CONTAINER_SELECTOR))
    );
    const containers = new Set();
    links.forEach((link) => {
      const container = link.closest('tr, article, li, [class*="order"], [class*="card"], [class*="row"]');
      if (container && container !== root && container !== document.body) {
        containers.add(container);
      }
    });
    const list = Array.from(containers);
    return list.filter((el) => !list.some((other) => other !== el && el.contains(other)));
  }

  function extractOrderId(row, text) {
    const attrId = row.getAttribute('data-order-id');
    if (attrId && attrId.trim()) return attrId.trim();

    const links = Array.from(row.querySelectorAll('a[href]'));
    for (const link of links) {
      const href = link.getAttribute('href') || '';
      const pathMatch = href.match(/\/ord\/details\/([0-9-]{8,30})(?=[/?#]|$)/i);
      if (pathMatch) return pathMatch[1];
      const queryMatch = href.match(/[?&](?:orderid|order_id)=([0-9-]{8,30})(?=[&#]|$)/i);
      if (queryMatch) return queryMatch[1];
    }

    const orderNumEl = row.querySelector(
      '[data-testid*="order-number"], [data-test-id*="order-number"], [data-testid*="order-id"]'
    );
    if (orderNumEl) {
      const orderNumText = (orderNumEl.textContent || '').trim();
      const dashMatch = orderNumText.match(/\b(\d{2}-\d{5}-\d{5})\b/);
      if (dashMatch) return dashMatch[1];
      const genericMatch = orderNumText.match(/\b([0-9-]{8,30})\b/);
      if (genericMatch) return genericMatch[1];
    }

    const textDash = text.match(/\b(\d{2}-\d{5}-\d{5})\b/);
    return textDash ? textDash[1] : null;
  }

  function scanEbayOrders(lang = 'en', onSkipped = () => {}) {
    const results = [];
    const seen = new Set();
    const rows = collectOrderRows();
    const onSummaryPage = (window.location.pathname || '').toLowerCase().startsWith('/myb');

    rows.forEach((row) => {
      const text = (row.innerText || row.textContent || '').replace(/\s+/g, ' ').trim();
      if (!text || EXCLUDED_RE.test(text)) return;
      if (onSummaryPage && PURCHASE_RE.test(text)) return;

      const itemLink = row.querySelector('a[href*="/itm/"]');
      const titleEl =
        itemLink ||
        row.querySelector('.item-title, [data-testid*="item-title"], [class*="item-title"], h3, h4');
      const title = titleEl ? titleEl.textContent.trim().replace(/\s+/g, ' ').slice(0, 160) : '';
      if (!title) return;

      const priceInfo = extractRowPrice(row);
      // Never record an unknown/unparsed price as a 0 EUR sale
      if (!priceInfo) return;

      const orderId = extractOrderId(row, text);
      const eurAmount = priceInfo.eurAmount;
      const date = guard.extractSaleDate(row);
      const normalizedId = orderId ? orderId.trim() : '';
      if (!normalizedId || normalizedId.length > 100) return onSkipped('missingId');
      if (!date) return onSkipped('missingDate');
      if (seen.has(normalizedId)) return;
      seen.add(normalizedId);

      const baseNote =
        lang === 'de'
          ? 'Automatisch von eBay-Verkaufsübersicht erfasst'
          : 'Automatically scanned from eBay Sold Orders';
      const note = priceInfo.convertedNote ? `${baseNote} • ${priceInfo.convertedNote}` : baseNote;

      results.push({
        platform: 'ebay',
        title,
        sellPrice: eurAmount,
        paymentMethod: 'platform',
        reportable: true,
        isEverydayItem: true,
        heldUnderOneYear: false,
        date,
        externalId: normalizedId,
        note
      });
    });

    return results;
  }

  let visible = isEbaySellerOrOrderPath(window.location.hostname, window.location.pathname, window.location.search);
  const widget = guard.createWidget({
    platform: 'ebay',
    platformName: 'eBay',
    defaultPaymentMethod: 'platform',
    onScanPage: scanEbayOrders,
    initiallyVisible: visible,
    emptyScanHint: {
      de: 'Keine abgeschlossenen Verkäufe erkannt. Öffne auf eBay „Mein eBay → Verkaufen → Verkauft“ (oder Verkäufer-Cockpit → Bestellungen) und klicke erneut auf Scannen.',
      en: 'No completed sales found here. Open eBay → My eBay → Selling → Sold (or Seller Hub → Orders) and click Scan again (or use + Sale).'
    }
  });

  widget.refresh();

  // Watch for client-side route transitions (e.g. eBay homepage -> My eBay -> Sold) and pause when tab is hidden
  let lastUrl = window.location.href;
  let intervalId = null;

  function syncVisibilityForRoute() {
    if (window.location.href === lastUrl) return;
    lastUrl = window.location.href;
    const nextVisible = isEbaySellerOrOrderPath(window.location.hostname, window.location.pathname, window.location.search);
    if (nextVisible !== visible) {
      visible = nextVisible;
      widget.setVisible(visible);
    }
    if (visible) widget.refresh();
  }

  function startWatcher() {
    if (intervalId !== null) return;
    intervalId = setInterval(syncVisibilityForRoute, 1000);
  }

  function stopWatcher() {
    if (intervalId === null) return;
    clearInterval(intervalId);
    intervalId = null;
  }

  window.addEventListener('popstate', syncVisibilityForRoute);
  window.addEventListener('hashchange', syncVisibilityForRoute);
  window.addEventListener('pagehide', stopWatcher);
  window.addEventListener('pageshow', () => {
    syncVisibilityForRoute();
    if (visible) widget.refresh();
    if (!document.hidden) startWatcher();
  });
  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        stopWatcher();
      } else {
        syncVisibilityForRoute();
        startWatcher();
      }
    });
  }

  if (!document.hidden) startWatcher();
})();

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
    /(?:^|[^\p{L}\p{N}])(?:storniert\p{L}*|abgebrochen|nicht\s+bezahlt|unbezahlt|zur[üu]ckerstatt\p{L}*|cancelled|canceled|refund\p{L}*|unpaid|not\s+paid|awaiting\s+payment|anulowan\p{L}*|nieop[łl]acon\p{L}*|zwrot\p{L}*|annul[eé]\p{L}*|rembours[eé]\p{L}*|cancelad[oa]s?|annullat[oaie]|geannuleerd|terugbetaald)(?=$|[^\p{L}\p{N}])/iu;

  const NON_SALE_PRICE_SELECTOR =
    'del, s, [class*="shipping"], [class*="postage"], [class*="discount"], [class*="original-price"], [data-testid*="shipping"]';

  function extractRowPrice(row) {
    const helper = guard.extractPriceWithCurrency;
    const priceCandidates = row.querySelectorAll(
      '[data-testid*="order-total"], [data-test-id*="total"], [data-testid*="price"], .total-price, td.total, .price, .amount, [class*="total-price"], [class*="order-total"], [class*="price"]'
    );
    for (const priceEl of priceCandidates) {
      if (priceEl.closest && priceEl.closest(NON_SALE_PRICE_SELECTOR)) continue;
      const fromEl = helper(priceEl.textContent, { allowBareNumber: false });
      if (fromEl) return fromEl;
    }
    if (row.querySelector(NON_SALE_PRICE_SELECTOR)) return null;
    return helper(row.innerText || row.textContent || '', { allowBareNumber: false });
  }

  function collectOrderRows() {
    const primary = Array.from(
      document.querySelectorAll(
        '[data-order-id], tr[data-test-id*="order"], tr.order-details, .order-info, .sh-ord-row, [data-testid*="order-row"], [data-testid*="order-card"], .m-order-card, .order-card, [class*="order-card"], [class*="sold-item"]'
      )
    );
    if (primary.length > 0) {
      const rows = [...new Set(primary.map(el =>
        el.closest('[data-order-id]') ||
        el.closest('[data-order-date], [data-sale-date], [data-sold-date]') ||
        el.closest('.order-card, .m-order-card, .sh-ord-row, [data-testid="order-row"], [data-testid="order-card"]') || el
      ))];
      return rows.filter((el) => !rows.some((other) => other !== el && el.contains(other)));
    }

    // Resilient fallback for updated My eBay / Seller Hub DOM layouts
    const root = document.querySelector('main, #mainContent, [role="main"]') || document.body;
    const links = Array.from(root.querySelectorAll('a[href*="/itm/"], a[href*="/ord/details"]'));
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

  function scanEbayOrders(lang = 'en', onSkipped = () => {}) {
    const results = [];
    const seen = new Set();
    const rows = collectOrderRows();

    rows.forEach((row) => {
      const text = (row.innerText || row.textContent || '').replace(/\s+/g, ' ').trim();
      if (!text || EXCLUDED_RE.test(text)) return;

      const orderLink = row.querySelector('a[href*="/ord/details"], a[href*="orderid="], a[href*="orderId="]');
      const itemLink = row.querySelector('a[href*="/itm/"]');
      const orderHref = (orderLink && orderLink.getAttribute('href')) || '';

      // Only use verified order IDs as externalId (never listing IDs, which repeat across multi-quantity sales)
      const orderId =
        row.getAttribute('data-order-id') ||
        (orderHref.match(/[?&]orderid=([0-9-]{8,24})(?=[&#]|$)/i) || [])[1] ||
        (text.match(/\b\d{2}-\d{5}-\d{5}\b/) || [])[0] ||
        null;

      const titleEl =
        itemLink ||
        row.querySelector('.item-title, [data-testid*="item-title"], [class*="item-title"], h3, h4');
      const title = titleEl ? titleEl.textContent.trim().replace(/\s+/g, ' ').slice(0, 160) : '';
      if (!title) return;

      const priceInfo = extractRowPrice(row);
      // Never record an unknown/unparsed price as a 0 EUR sale
      if (!priceInfo) return;

      const eurAmount = priceInfo.eurAmount;
      const date = guard.extractSaleDate(row);
      if (!orderId?.trim() || orderId.trim().length > 100 || !date) return onSkipped();
      if (seen.has(orderId.trim())) return;
      seen.add(orderId.trim());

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
        externalId: orderId,
        note
      });
    });

    return results;
  }

  const widget = guard.createWidget({
    platform: 'ebay',
    platformName: 'eBay',
    defaultPaymentMethod: 'platform',
    onScanPage: scanEbayOrders,
    emptyScanHint: {
      de: 'Keine abgeschlossenen Verkäufe erkannt. Öffne auf eBay „Mein eBay → Verkaufen → Verkauft“ (oder Verkäufer-Cockpit → Bestellungen) und klicke erneut auf Scannen.',
      en: 'No completed sales found here. Open eBay → My eBay → Selling → Sold (or Seller Hub → Orders) and click Scan again (or use + Sale).'
    }
  });

  widget.refresh();
})();

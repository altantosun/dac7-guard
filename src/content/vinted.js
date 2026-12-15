/**
 * Vinted EU Orders Content Script Adapter.
 * Supports all EU/UK Vinted domains, SPA route transitions, and multi-currency (EUR, PLN zł, CZK, SEK, etc.).
 */

(function () {
  if (!window.__DAC7_GUARD_WIDGET__) return;

  const COMPLETED_RE =
    /abgeschlossen|verkauft|geliefert|bezahlt|ausgezahlt|completed|sold|delivered|paid|vendu|livr[eé]|termin[eé]|vendido|entregado|completado|venduto|consegnato|completato|verkocht|bezorgd|voltooid|sprzedan|dostarczon|zako[nń]czon|zrealizowan|odebran|op[łl]acon|wyp[łl]acon|przekazan|wys[łl]an|prod[aá]no|doru[cč]eno|dokon[cč]eno|s[aå]ld|levererad|solgt|leveret|eladva|k[eé]zbes[ií]tve|v[aâ]ndut|livrat|parduot/i;

  const EXCLUDED_RE =
    /storniert|abgebrochen|r[üu]ckerstatt|cancelled|canceled|refunded|returned|annul[eé]|rembours[eé]|anulowan|zwrot|zwr[oó]con|cancelado|reembolsado|annullato|rimborsato|geannuleerd|terugbetaald/i;

  function isOrdersOrSellerPath(pathname, search) {
    const p = (pathname || '').toLowerCase();
    const s = (search || '').toLowerCase();
    return (
      p.startsWith('/my_orders') ||
      p.startsWith('/inbox') ||
      p.startsWith('/member/') ||
      (p.includes('/orders') && !p.includes('/checkout')) ||
      s.includes('type=sold')
    );
  }

  function isSoldOrdersPage() {
    const p = (window.location.pathname || '').toLowerCase();
    const s = (window.location.search || '').toLowerCase();
    return p.includes('/my_orders/sold') || (p.startsWith('/my_orders') && s.includes('sold'));
  }

  function extractCardPrice(card) {
    const helper = window.__DAC7_GUARD_WIDGET__.extractPriceWithCurrency;
    const priceEl = card.querySelector(
      '[data-testid*="price"], [class*="price"], [class*="Price"], .web_ui__Text__subtitle'
    );
    if (priceEl) {
      const fromEl = helper(priceEl.textContent, { allowBareNumber: false });
      if (fromEl) return fromEl;
    }
    // Fallback: currency-anchored scan across card text (never grabs model numbers or dates)
    return helper(card.textContent || '', { allowBareNumber: false });
  }

  function extractCardTitle(card, fallbackText) {
    const titleEl = card.querySelector(
      '[data-testid*="title"], [data-testid*="item-title"], h3, h4, .web_ui__Text__title, [class*="Cell__title"], [class*="title"]'
    );
    const raw = titleEl ? titleEl.textContent : fallbackText.slice(0, 90);
    return (raw || '').replace(/\s+/g, ' ').trim().slice(0, 160);
  }

  function scanVintedOrders(lang = 'en') {
    const results = [];
    const seen = new Set();
    const onSoldTab = isSoldOrdersPage();

    const candidates = Array.from(
      document.querySelectorAll(
        '[data-testid*="order"], [data-testid*="transaction"], [data-testid*="conversation"], .web_ui__Cell__cell, [class*="Cell__cell"], a[href*="/my_orders/"], a[href*="/inbox/"], [role="listitem"]'
      )
    );

    // Avoid processing outer wrapper containers that contain more specific candidate cards
    const cards = candidates.filter(
      (el) => !candidates.some((other) => other !== el && el.contains(other))
    );

    cards.forEach((card) => {
      const text = (card.textContent || '').replace(/\s+/g, ' ').trim();
      if (!text || text.length < 4) return;
      if (EXCLUDED_RE.test(text)) return;

      // On /my_orders/sold every non-cancelled order row is a sale; elsewhere require a completed/sold keyword
      if (!onSoldTab && !COMPLETED_RE.test(text)) {
        return;
      }

      const priceInfo = extractCardPrice(card);
      if (!priceInfo) return;

      const title = extractCardTitle(card, text);
      if (!title) return;

      const linkEl = card.matches('a[href]')
        ? card
        : card.querySelector('a[href*="/my_orders/"], a[href*="/inbox/"], a[href*="/items/"], a[href]');
      const href = linkEl ? linkEl.getAttribute('href') || '' : '';
      const orderId =
        card.getAttribute('data-order-id') ||
        (href.match(/\/(?:my_orders|inbox|items|transactions)\/(\d{5,14})/) || [])[1] ||
        (href.match(/\/(\d{6,14})(?:[/?#]|$)/) || [])[1] ||
        null;

      const key = orderId || `${title}_${priceInfo.eurAmount}`;
      if (seen.has(key)) return;
      seen.add(key);

      const baseNote =
        lang === 'de' ? 'Automatisch von Vinted erfasst' : 'Automatically scanned from Vinted';
      const note = priceInfo.convertedNote ? `${baseNote} • ${priceInfo.convertedNote}` : baseNote;

      results.push({
        platform: 'vinted',
        title,
        sellPrice: priceInfo.eurAmount,
        paymentMethod: 'platform',
        reportable: true,
        isEverydayItem: true,
        heldUnderOneYear: false,
        externalId: orderId,
        note
      });
    });

    return results;
  }

  const widget = window.__DAC7_GUARD_WIDGET__.createWidget({
    platform: 'vinted',
    platformName: 'Vinted',
    defaultPaymentMethod: 'platform',
    onScanPage: scanVintedOrders,
    initiallyVisible: isOrdersOrSellerPath(window.location.pathname, window.location.search),
    emptyScanHint: {
      de: 'Keine abgeschlossenen Verkäufe erkannt. Öffne auf Vinted „Meine Bestellungen → Verkauft“ (/my_orders/sold) und klicke erneut auf Scannen (oder nutze + Verkauf).',
      en: 'No completed sales found here. Open Vinted → My Orders → Sold (/my_orders/sold) and click Scan again (or use + Sale).'
    }
  });

  widget.refresh();

  // Vinted is a Next.js SPA: watch for client-side route transitions so the pill appears
  // automatically when navigating from the homepage to /my_orders or /inbox without a reload.
  let lastUrl = window.location.href;
  function syncVisibilityForRoute() {
    if (window.location.href === lastUrl) return;
    lastUrl = window.location.href;
    const visible = isOrdersOrSellerPath(window.location.pathname, window.location.search);
    widget.setVisible(visible);
    if (visible) widget.refresh();
  }

  window.addEventListener('popstate', syncVisibilityForRoute);
  setInterval(syncVisibilityForRoute, 1000);
})();

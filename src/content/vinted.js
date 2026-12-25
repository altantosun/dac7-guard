/**
 * Vinted EU Orders Content Script Adapter.
 * Supports all EU/UK Vinted domains, SPA route transitions, and multi-currency (EUR, PLN zł, CZK, SEK, etc.).
 */

(function () {
  'use strict';

  const guard = window.__DAC7_GUARD_WIDGET__;
  if (!guard || window.__DAC7_GUARD_VINTED_INITIALIZED__) return;
  window.__DAC7_GUARD_VINTED_INITIALIZED__ = true;

  const COMPLETED_RE =
    /(?:^|[^\p{L}\p{N}_])(?:abgeschlossen|verkauft|geliefert|bezahlt|ausgezahlt|completed|sold|delivered|paid|vendu(?:e|s|es)?|livr[eé](?:e|s|es)?|termin[eé](?:e|s|es)?|vendid[oa]s?|entregad[oa]s?|completad[oa]s?|vendut[oaie]|consegnat[oaie]|completat[oaie]|verkocht|bezorgd|voltooid|sprzedan\p{L}*|dostarczon\p{L}*|zako[nń]czon\p{L}*|zrealizowan\p{L}*|odebran\p{L}*|op[łl]acon\p{L}*|wyp[łl]acon\p{L}*|przekazan\p{L}*|wys[łl]an\p{L}*|prod[aá]no|doru[cč]eno|dokon[cč]eno|s[aå]ld[at]?|levererad[et]?|solgt|leveret|eladva|k[eé]zbes[ií]tve|v[aâ]ndut\p{L}*|livrat\p{L}*|parduot\p{L}*|myyty|toimitettu)(?=$|[^\p{L}\p{N}_])/iu;

  const EXCLUDED_RE =
    /(?:^|[^\p{L}\p{N}_])(?:storniert\p{L}*|abgebrochen|r[üu]ckerstatt\p{L}*|zur[üu]ckgesendet|retourniert|cancelled|canceled|refund\p{L}*|returned|annul[eé]\p{L}*|rembours[eé]\p{L}*|anulowan\p{L}*|zwrot\p{L}*|zwr[oó]con\p{L}*|cancelad[oa]s?|reembolsad[oa]s?|annullat[oaie]|rimborsat[oaie]|geannuleerd|terugbetaald|zru[sš]en\p{L}*|avbruten|t[öo]r[öo]lve|anulat\p{L}*)(?=$|[^\p{L}\p{N}_])/iu;

  const PENDING_RE =
    /(?:^|[^\p{L}\p{N}_])(?:unpaid|pending|reserved|awaiting|payment failed|nicht\s+bezahlt|ausstehend|reserviert|en\s+attente|r[eé]serv[eé]\p{L}*|pendiente|in\s+attesa|in\s+afwachting|oczekuje|zarezerwowan\p{L}*|nieop[łl]acon\p{L}*)(?=$|[^\p{L}\p{N}_])/iu;

  const PURCHASE_RE =
    /(?:^|[^\p{L}\p{N}_])(?:gekauft|eingekauft|bought|purchased|you\s+bought|achet[eé]\p{L}*|comprad[oa]s?|acquistat[oaie]|gekocht|kupion\p{L}*|kupi[łl]e[śs]|zakoupen\p{L}*|k[öo]pt|k[øo]bt|megv[aá]s[aá]rolva|cump[ăa]rat\p{L}*|ostettu)(?=$|[^\p{L}\p{N}_])/iu;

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
    const helper = guard.extractPriceWithCurrency;
    const prices = card.querySelectorAll(
      '[data-testid*="price"], [class*="price"], [class*="Price"], .web_ui__Text__subtitle'
    );
    for (const priceEl of prices) {
      if (priceEl.closest('del, s, [class*="original-price"], [class*="shipping"]')) continue;
      const fromEl = helper(priceEl.textContent, { allowBareNumber: false });
      if (fromEl) return fromEl;
    }
    if (card.querySelector('del, s, [class*="original-price"], [class*="shipping"]')) return null;
    return helper(card.innerText || card.textContent || '', { allowBareNumber: false });
  }

  function extractCardTitle(card, fallbackText) {
    const titleEl = card.querySelector(
      '[data-testid*="title"], [data-testid*="item-title"], h3, h4, .web_ui__Text__title, [class*="Cell__title"], [class*="title"]'
    );
    const raw = titleEl ? titleEl.textContent : fallbackText.slice(0, 90);
    return (raw || '').replace(/\s+/g, ' ').trim().slice(0, 160);
  }

  function scanVintedOrders(lang = 'en', onSkipped = () => {}) {
    const results = [];
    const seen = new Set();
    const onSoldTab = isSoldOrdersPage();

    const candidates = Array.from(
      document.querySelectorAll(
        '[data-order-id], [data-transaction-id], [data-testid*="order-card"], [data-testid*="order-row"], [data-testid*="transaction-card"], [data-testid*="conversation-item"], .web_ui__Cell__cell, [class*="Cell__cell"], a[href*="/my_orders/"], a[href*="/inbox/"], a[href*="/transactions/"], [role="listitem"]'
      )
    );

    // Keep the enclosing order identity and date when a card contains a nested link or cell.
    const rows = [...new Set(candidates.map(el =>
      el.closest('[data-order-id], [data-transaction-id]') ||
      el.closest('[data-order-date], [data-sale-date], [data-sold-date]') ||
      el.closest('[data-testid="order-card"], [data-testid="order-row"], [data-testid="transaction-card"]') ||
      el.closest('a[href*="/my_orders/"], a[href*="/inbox/"], a[href*="/transactions/"]') || el
    ))];
    const cards = rows.filter(
      (el) => !rows.some((other) => other !== el && el.contains(other))
    );

    cards.forEach((card) => {
      const text = (card.innerText || card.textContent || '').replace(/\s+/g, ' ').trim();
      if (!text || text.length < 4) return;
      if (EXCLUDED_RE.test(text) || PENDING_RE.test(text)) return;

      // Never count the user's own purchases in /inbox or /my_orders as DAC7 sales
      if (PURCHASE_RE.test(text)) return;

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
        : card.querySelector('a[href*="/my_orders/"], a[href*="/inbox/"], a[href*="/transactions/"]');
      const href = linkEl ? linkEl.getAttribute('href') || '' : '';
      const orderId =
        card.getAttribute('data-order-id') ||
        card.getAttribute('data-transaction-id') ||
        (href.match(/\/(?:my_orders|inbox|transactions)\/(\d{5,20})(?=[/?#]|$)/) || [])[1] ||
        null;

      const date = guard.extractSaleDate(card);
      if (!orderId?.trim() || orderId.trim().length > 100 || !date) return onSkipped();
      if (seen.has(orderId.trim())) return;
      seen.add(orderId.trim());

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
        date,
        externalId: orderId,
        note
      });
    });

    return results;
  }

  let visible = isOrdersOrSellerPath(window.location.pathname, window.location.search);
  const widget = guard.createWidget({
    platform: 'vinted',
    platformName: 'Vinted',
    defaultPaymentMethod: 'platform',
    onScanPage: scanVintedOrders,
    initiallyVisible: visible,
    emptyScanHint: {
      de: 'Keine abgeschlossenen Verkäufe erkannt. Öffne auf Vinted „Meine Bestellungen → Verkauft“ (/my_orders/sold) und klicke erneut auf Scannen (oder nutze + Verkauf).',
      en: 'No completed sales found here. Open Vinted → My Orders → Sold (/my_orders/sold) and click Scan again (or use + Sale).'
    }
  });

  widget.refresh();

  // Vinted is a Next.js SPA: watch for client-side route transitions and pause when tab is hidden
  let lastUrl = window.location.href;
  let intervalId = null;

  function syncVisibilityForRoute() {
    if (window.location.href === lastUrl) return;
    lastUrl = window.location.href;
    const nextVisible = isOrdersOrSellerPath(window.location.pathname, window.location.search);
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
    if (!document.hidden) startWatcher();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      stopWatcher();
    } else {
      syncVisibilityForRoute();
      startWatcher();
    }
  });

  if (!document.hidden) startWatcher();
})();

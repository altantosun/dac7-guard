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
    /(?:^|[^\p{L}\p{N}_])(?:unpaid|pending|reserved|awaiting|payment failed|in\s+progress|suspended|nicht\s+bezahlt|ausstehend|reserviert|in\s+bearbeitung|problem\s+gemeldet|en\s+attente|en\s+cours|litige|r[eé]serv[eé]\p{L}*|pendiente|in\s+attesa|in\s+afwachting|oczekuje|w\s+trakcie|wstrzyman\p{L}*|sp[óo]r|zarezerwowan\p{L}*|nieop[łl]acon\p{L}*)(?=$|[^\p{L}\p{N}_])/iu;

  const PURCHASE_RE =
    /(?:^|[^\p{L}\p{N}_])(?:gekauft|eingekauft|bought|purchased|you\s+bought|achet[eé]\p{L}*|comprad[oa]s?|acquistat[oaie]|gekocht|kupion\p{L}*|zakupion\p{L}*|kupi[łl][ea][śs]|zakoupen\p{L}*|k[öo]pt|k[øo]bt|megv[aá]s[aá]rolva|cump[ăa]rat\p{L}*|ostettu)(?=$|[^\p{L}\p{N}_])/iu;

  const NON_SALE_PRICE_SELECTOR = 'del, s, [class*="original-price"], [class*="shipping"]';
  const CHROME_CONTAINER_SELECTOR = 'header, nav, footer, aside, [role="navigation"], [role="banner"]';

  function isOrdersOrSellerPath(pathname, search) {
    const p = (pathname || '').toLowerCase();
    const s = (search || '').toLowerCase();
    if (p.startsWith('/items/') || p.startsWith('/checkout') || /[?&]search_text=/i.test(s)) {
      return false;
    }
    return (
      p.startsWith('/my_orders') ||
      p.startsWith('/inbox') ||
      p === '/member' ||
      p.startsWith('/member/') ||
      p === '/wallet' ||
      p.startsWith('/wallet/') ||
      p === '/transactions' ||
      p.startsWith('/transactions/') ||
      p.startsWith('/settings/dac7') ||
      p.startsWith('/settings/balance') ||
      p.includes('/orders') ||
      /[?&]type=sold(?:&|$)/i.test(s)
    );
  }

  function isSoldOrdersPage() {
    const p = (window.location.pathname || '').toLowerCase();
    const s = (window.location.search || '').toLowerCase();
    return (
      p.includes('/my_orders/sold') ||
      ((p.startsWith('/my_orders') || p.includes('/orders')) && /[?&]type=sold(?:&|$)/i.test(s))
    );
  }

  function extractCardPrice(card) {
    const helper = guard.extractPriceWithCurrency;
    const prices = card.querySelectorAll(
      '[data-testid*="price"], [class*="price"], [class*="Price"], .web_ui__Text__subtitle'
    );
    for (const priceEl of prices) {
      if (priceEl.closest && priceEl.closest(NON_SALE_PRICE_SELECTOR)) continue;
      const fromEl = helper(priceEl.textContent, { allowBareNumber: false });
      if (fromEl) return fromEl;
    }
    const cleaned =
      typeof guard.extractTextExcluding === 'function'
        ? guard.extractTextExcluding(card, NON_SALE_PRICE_SELECTOR)
        : card.innerText || card.textContent || '';
    if (!cleaned) return null;
    return helper(cleaned, { allowBareNumber: false });
  }

  function extractCardTitle(card, fallbackText) {
    const titleEl = card.querySelector(
      '[data-testid*="title"], [data-testid*="item-title"], h3, h4, .web_ui__Text__title, [class*="Cell__title"], [class*="title"]'
    );
    const raw = titleEl ? titleEl.textContent : fallbackText.slice(0, 90);
    return (raw || '').replace(/\s+/g, ' ').trim().slice(0, 160);
  }

  const capturedApiOrders = new Map();
  const MAX_CAPTURED_API_ORDERS = 500;

  function ingestApiOrders(orders) {
    if (!Array.isArray(orders)) return;
    for (const raw of orders) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
      const orderId = String(raw.id || '').trim();
      if (!/^\d{5,20}$/.test(orderId)) continue;

      const roleType = String(raw.type || '').trim();
      if (raw.is_buyer === true || /bought|purchased|purchase|buyer/i.test(roleType)) continue;

      const status = String(raw.status || '').trim();
      if (status && (EXCLUDED_RE.test(status) || PENDING_RE.test(status))) continue;

      const rawDate = raw.date;
      const dateStr =
        typeof rawDate === 'number' && Number.isFinite(rawDate)
          ? (() => {
              const ms = rawDate > 1e12 ? rawDate : rawDate * 1000;
              const d = new Date(ms);
              if (!Number.isFinite(d.getTime())) return null;
              return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
            })()
          : typeof rawDate === 'string'
            ? guard.parseSaleDate(rawDate)
            : null;
      if (!dateStr) continue;

      const amount = String(raw.amount ?? '').trim();
      const currency = String(raw.currency || 'EUR').trim();
      const priceInfo = guard.extractPriceWithCurrency(`${amount} ${currency}`.trim(), { allowBareNumber: true });
      if (!priceInfo || !Number.isFinite(priceInfo.eurAmount) || priceInfo.eurAmount < 0 || priceInfo.eurAmount > 1000000) {
        continue;
      }

      const title = String(raw.title || `Vinted Order ${orderId}`).replace(/\s+/g, ' ').trim().slice(0, 160);
      if (capturedApiOrders.size >= MAX_CAPTURED_API_ORDERS && !capturedApiOrders.has(orderId)) {
        const oldestKey = capturedApiOrders.keys().next().value;
        capturedApiOrders.delete(oldestKey);
      }
      capturedApiOrders.set(orderId, {
        platform: 'vinted',
        title,
        sellPrice: priceInfo.eurAmount,
        paymentMethod: 'platform',
        reportable: true,
        isEverydayItem: true,
        heldUnderOneYear: false,
        date: dateStr,
        externalId: orderId,
        convertedNote: priceInfo.convertedNote || ''
      });
    }
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    if (event.origin !== window.location.origin) return;
    const data = event.data;
    if (!data || typeof data !== 'object' || data.source !== 'DAC7_GUARD_VINTED_HOOK') return;
    if (!Array.isArray(data.orders)) return;
    ingestApiOrders(data.orders);
  });

  function scanVintedOrders(lang = 'en', onSkipped = () => {}) {
    const byId = new Map();
    const baseNote =
      lang === 'de' ? 'Automatisch von Vinted erfasst' : 'Automatically scanned from Vinted';

    // Prefer passively captured API records (exact sale date & ID even when DOM rows omit dates)
    for (const [id, order] of capturedApiOrders.entries()) {
      const note = order.convertedNote ? `${baseNote} • ${order.convertedNote}` : baseNote;
      byId.set(id, {
        platform: 'vinted',
        title: order.title,
        sellPrice: order.sellPrice,
        paymentMethod: 'platform',
        reportable: true,
        isEverydayItem: true,
        heldUnderOneYear: false,
        date: order.date,
        externalId: id,
        note
      });
    }

    const domSkipped = [];
    const onSoldTab = isSoldOrdersPage();

    const root = document.querySelector('main, [role="main"]') || document.body;
    const candidates = Array.from(
      root.querySelectorAll(
        '[data-order-id], [data-transaction-id], [data-testid*="order-card"], [data-testid*="order-row"], [data-testid*="transaction-card"], [data-testid*="conversation-item"], .web_ui__Cell__cell, [class*="Cell__cell"], a[href*="/my_orders/"], a[href*="/inbox/"], a[href*="/transactions/"], [role="listitem"]'
      )
    ).filter(
      (el) => !(typeof el.closest === 'function' && el.closest(CHROME_CONTAINER_SELECTOR))
    );

    // Keep the enclosing order identity, wrapper and date when a card contains nested links or cells.
    const rows = [...new Set(candidates.map(el =>
      el.closest('[data-order-id], [data-transaction-id]') ||
      el.closest('[data-order-date], [data-sale-date], [data-sold-date]') ||
      el.closest('[data-testid="order-card"], [data-testid="order-row"], [data-testid="transaction-card"], [role="listitem"]') ||
      el.closest('.web_ui__Cell__cell, [class*="Cell__cell"], [data-testid*="order-card"], [data-testid*="order-row"], [data-testid*="transaction-card"], [data-testid*="conversation-item"]') ||
      el.closest('a[href*="/my_orders/"], a[href*="/inbox/"], a[href*="/transactions/"]') || el
    ))];
    const cards = rows.filter(
      (el) => !rows.some((other) => other !== el && el.contains(other))
    );

    cards.forEach((card) => {
      const text = (card.innerText || card.textContent || '').replace(/\s+/g, ' ').trim();
      if (!text || text.length < 4) return;

      const titleEl = card.querySelector(
        '[data-testid*="title"], [data-testid*="item-title"], h3, h4, .web_ui__Text__title, [class*="Cell__title"], [class*="title"]'
      );
      const rawTitle = titleEl ? (titleEl.textContent || '').replace(/\s+/g, ' ').trim() : '';
      // Evaluate status/purchase/exclusion filters against non-title text when a title element exists
      // so item titles like "Sukienka kupiona w Zarze" or "Bez zwrotów" do not drop real sales.
      const statusText = rawTitle ? text.replace(rawTitle, ' ').replace(/\s+/g, ' ').trim() : text;
      if (EXCLUDED_RE.test(statusText) || PENDING_RE.test(statusText)) return;

      // Never count the user's own purchases in /inbox or /my_orders as DAC7 sales
      if (PURCHASE_RE.test(statusText)) return;

      // On /my_orders/sold every non-cancelled order row is a sale; elsewhere require a completed/sold keyword
      if (!onSoldTab && !COMPLETED_RE.test(statusText) && !COMPLETED_RE.test(text)) {
        return;
      }

      const priceInfo = extractCardPrice(card);
      if (!priceInfo) return;

      const title = extractCardTitle(card, text);
      if (!title) return;

      let orderId =
        card.getAttribute('data-order-id') ||
        card.getAttribute('data-transaction-id') ||
        null;
      if (!orderId) {
        const candidateLinks = [];
        if (card.matches && card.matches('a[href]')) candidateLinks.push(card);
        if (typeof card.querySelectorAll === 'function') {
          candidateLinks.push(...Array.from(card.querySelectorAll('a[href]')));
        }
        for (const linkEl of candidateLinks) {
          const href = linkEl.getAttribute('href') || '';
          const match =
            href.match(/\/my_orders\/sold\/(\d{5,20})(?=[/?#]|$)/) ||
            href.match(/\/(?:my_orders|inbox|transactions)\/(\d{5,20})(?=[/?#]|$)/) ||
            href.match(/[?&](?:order_id|transaction_id)=(\d{5,20})(?=[&#]|$)/i);
          if (match) {
            orderId = match[1];
            break;
          }
        }
      }

      const date = guard.extractSaleDate(card);
      const normalizedId = orderId ? orderId.trim() : '';
      if (!normalizedId || normalizedId.length > 100) {
        domSkipped.push('missingId');
        return;
      }
      if (byId.has(normalizedId)) return;
      if (!date) {
        domSkipped.push('missingDate');
        return;
      }

      const note = priceInfo.convertedNote ? `${baseNote} • ${priceInfo.convertedNote}` : baseNote;

      byId.set(normalizedId, {
        platform: 'vinted',
        title,
        sellPrice: priceInfo.eurAmount,
        paymentMethod: 'platform',
        reportable: true,
        isEverydayItem: true,
        heldUnderOneYear: false,
        date,
        externalId: normalizedId,
        note
      });
    });

    for (const reason of domSkipped) onSkipped(reason);
    return Array.from(byId.values());
  }

  let visible = isOrdersOrSellerPath(window.location.pathname, window.location.search);
  const widget = guard.createWidget({
    platform: 'vinted',
    platformName: 'Vinted',
    defaultPaymentMethod: 'platform',
    onScanPage: scanVintedOrders,
    getDiagnostics: () => ({ apiCapturedCount: capturedApiOrders.size }),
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
    if (visible) widget.refresh();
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

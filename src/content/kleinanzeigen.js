/**
 * Kleinanzeigen.de Content Script Adapter.
 * - Shows floating DAC7 status pill on "Meins" / "Aufträge" / "Sicher bezahlen" pages
 * - Intercepts "Löschen" / "Verkauft" clicks on user's ads to offer 1-click sale logging
 * - Provides a page scanner for "Sicher bezahlen" / completed orders
 */

(function () {
  if (!window.__DAC7_GUARD_WIDGET__) return;

  const path = window.location.pathname || '';
  const isSellerArea =
    path.includes('m-meine-anzeigen') ||
    path.includes('m-meine-auftraege') ||
    path.includes('m-bezahlfunktion') ||
    path.includes('m-nachrichten');

  const isAdPage = path.includes('/s-anzeige/');

  if (!isSellerArea && !isAdPage) return;

  function extractListingFromElement(el, { allowDocumentFallback = true } = {}) {
    const card =
      el.closest('article, li, [data-adid], .aditem, .manageaditem, .cardbox') || (allowDocumentFallback ? document.body : el);

    const externalId =
      card.getAttribute('data-adid') ||
      card.dataset?.adid ||
      (allowDocumentFallback ? (window.location.pathname.match(/\/(\d{7,12})-/) || [])[1] : null) ||
      null;

    const titleEl =
      card.querySelector('#viewad-title, h1, h2 a, h2, .text-module-begin a, .aditem-main--middle--title, [data-testid="ad-title"]') ||
      (allowDocumentFallback ? document.querySelector('#viewad-title, h1') : null);

    const priceEl =
      card.querySelector('#viewad-price, .aditem-main--middle--price-shipping--price, .manageaditem-price, [data-testid="ad-price"]') ||
      (allowDocumentFallback ? document.querySelector('#viewad-price') : null);

    const title = titleEl
      ? titleEl.textContent
          .replace(/\s+/g, ' ')
          .replace(/^(Reserviert|Gelöscht)\s*[•·-]?\s*/i, '')
          .trim()
      : '';
    const sellPrice = priceEl
      ? window.__DAC7_GUARD_WIDGET__.parsePrice(priceEl.textContent)
      : '';

    return {
      externalId,
      title,
      sellPrice,
      paymentMethod: path.includes('auftraege') || path.includes('bezahlfunktion') ? 'platform' : 'cash'
    };
  }

  function scanVisibleOrders(lang = 'de') {
    const results = [];
    const seen = new Set();
    const excludedRe =
      /(?:^|[^\p{L}\p{N}])(?:unbezahlt|offen|ausstehend|storniert\p{L}*|abgebrochen|abgelehnt|zur[üu]ckerstatt\p{L}*|retourniert|reserviert|gel[öo]scht|entwurf|pending|unpaid|cancelled|canceled|refund\p{L}*|reserved|deleted|gekauft|mein\s+kauf|bought|purchased)(?=$|[^\p{L}\p{N}])/iu;

    // Scan order/transaction cards on "Meine Aufträge" / "Sicher bezahlen" or "Meine Anzeigen"
    const candidates = Array.from(
      document.querySelectorAll(
        '[data-adid], article.aditem, .manageaditem, [data-testid*="order"], [class*="order-item"]'
      )
    );
    const cards = candidates.filter(
      (el) => !candidates.some((other) => other !== el && el.contains(other))
    );

    cards.forEach((card) => {
      const text = (card.textContent || '').replace(/\s+/g, ' ');
      if (excludedRe.test(text)) return;
      const isCompletedOrder =
        path.includes('auftraege') ||
        path.includes('bezahlfunktion') ||
        /verkauft|abgeschlossen|ausgezahlt|bezahlt/i.test(text);

      if (!isCompletedOrder) return;

      const info = extractListingFromElement(card, { allowDocumentFallback: false });
      if (!info.title || info.sellPrice === '') return;

      const dedupeKey = info.externalId || `${info.title}_${info.sellPrice}`;
      if (seen.has(dedupeKey)) return;
      seen.add(dedupeKey);

      const date =
        typeof window.__DAC7_GUARD_WIDGET__.extractSaleDate === 'function'
          ? window.__DAC7_GUARD_WIDGET__.extractSaleDate(card)
          : null;

      results.push({
        platform: 'kleinanzeigen',
        title: info.title,
        sellPrice: Number(info.sellPrice) || 0,
        paymentMethod: 'platform',
        reportable: true,
        isEverydayItem: true,
        heldUnderOneYear: false,
        ...(date ? { date } : {}),
        externalId: info.externalId,
        note:
          lang === 'en'
            ? 'Automatically scanned from Kleinanzeigen'
            : 'Automatisch von Kleinanzeigen-Seite erfasst'
      });
    });

    return results;
  }

  const widget = window.__DAC7_GUARD_WIDGET__.createWidget({
    platform: 'kleinanzeigen',
    platformName: 'Kleinanzeigen',
    defaultPaymentMethod: path.includes('auftraege') || path.includes('bezahlfunktion') ? 'platform' : 'cash',
    onScanPage: isSellerArea ? scanVisibleOrders : null,
    getDefaultPrefill: isAdPage ? () => extractListingFromElement(document.body) : null,
    emptyScanHint: {
      de: 'Keine abgeschlossenen Verkäufe erkannt. Öffne „Meins → Meine Aufträge“ oder „Sicher bezahlen“ und klicke erneut auf Scannen (oder nutze + Verkauf).',
      en: 'No completed sales found here. Open "Meins → Meine Aufträge" or "Sicher bezahlen" and click Scan again (or use + Sale).'
    }
  });

  let captureDeleteEnabled = true;

  widget.refresh().then((res) => {
    if (res && res.settings) {
      captureDeleteEnabled = res.settings.captureDeletePrompt !== false;
    }
  });

  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName && areaName !== 'local') return;
      if (changes && changes.dac7_guard_settings_v1 && changes.dac7_guard_settings_v1.newValue) {
        captureDeleteEnabled = changes.dac7_guard_settings_v1.newValue.captureDeletePrompt !== false;
      }
    });
  }

  // Listen for clicks on "Anzeige löschen" / "Verkauft" buttons on "Meine Anzeigen" and own ad pages
  // (avoid false positives on "Nachrichten" where "Löschen" deletes a chat conversation)
  if (path.includes('m-meine-anzeigen') || isAdPage) {
    document.addEventListener(
      'click',
      (event) => {
        if (!captureDeleteEnabled || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        const target = event.target instanceof Element ? event.target.closest('button, a') : null;
        if (!target) return;

        const label = `${target.textContent || ''} ${target.getAttribute('aria-label') || ''} ${target.getAttribute('title') || ''}`.trim();
        const isExplicitAdAction = /(anzeige\s+l[öo]schen|als\s+verkauft|verkauft\s+markieren)/i.test(label);
        const isCardDelete =
          /^l[öo]schen$/i.test(label) &&
          Boolean(target.closest('[data-adid], .manageaditem, article.aditem'));

        if (!isExplicitAdAction && !isCardDelete) {
          return;
        }

        const prefill = extractListingFromElement(target);
        // Delay slightly so Kleinanzeigen's own action/modal is not blocked
        setTimeout(() => {
          widget.openCaptureModal(prefill);
        }, 250);
      },
      true
    );
  }
})();

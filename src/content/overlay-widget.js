/**
 * Shadow-DOM floating status pill & quick-capture modal for marketplace content scripts.
 * Completely isolated from host page CSS. Zero network requests.
 */

(function () {
  if (window.__DAC7_GUARD_WIDGET__) return;

  // Approximate static ECB reference rates (1 unit of currency -> EUR) for zero-network EU DAC7 tracking.
  // Users can always adjust exact EUR amounts in the Dashboard.
  const CURRENCY_TO_EUR = Object.freeze({
    EUR: 1,
    PLN: 0.233,
    CZK: 0.04,
    HUF: 0.0025,
    SEK: 0.088,
    DKK: 0.134,
    RON: 0.201,
    BGN: 0.511,
    GBP: 1.19,
    CHF: 1.06,
    USD: 0.92
  });

  const NUM_PAT =
    '(\\d{1,3}(?:,\\d{3})+(?:\\.\\d{1,2})?|\\d{1,3}(?:\\.\\d{3})+,\\d{1,2}|\\d+,\\d{1,2}|\\d{1,3}(?:\\.\\d{3})+|\\d+(?:\\.\\d{1,2})?)';
  const CUR_PAT =
    '(€|EUR|zł|zl|PLN|Kč|Kc|CZK|Ft|HUF|lei|RON|лв\\.?|BGN|£|GBP|CHF|SEK|DKK|kr\\.?|USD|\\$)';
  const SUFFIX_PRICE_RE = new RegExp(`${NUM_PAT}\\s*${CUR_PAT}(?![\\p{L}])`, 'iu');
  const PREFIX_PRICE_RE = new RegExp(`(?<![\\p{L}])${CUR_PAT}\\s*${NUM_PAT}`, 'iu');
  const EUR_FORMATTERS = Object.create(null);

  const I18N = {
    de: {
      openDashboardTitle: 'DAC7 Guard Dashboard öffnen',
      salesUnit: 'Verkäufe',
      addSaleBtn: '+ Verkauf',
      scanBtn: 'Scannen',
      scanTitle: 'Sichtbare Verkäufe auf dieser Seite einlesen',
      hideTitle: 'Für diese Sitzung ausblenden',
      noSalesFound: 'Keine abgeschlossenen Verkäufe auf dieser Ansicht erkannt.',
      batchSaved: (added, dupes) => `${added} neu erfasst (${dupes} bereits gespeichert).`,
      modalAria: 'Verkauf in DAC7 Guard erfassen',
      modalTitle: (name) => `Verkauf erfassen (${name})`,
      itemTitleLabel: 'Artikelbezeichnung',
      itemTitlePlaceholder: 'z. B. iPhone 13 128GB',
      sellPriceLabel: 'Verkaufspreis (€)',
      buyPriceLabel: 'Einkaufspreis damals (€)',
      optionalPlaceholder: 'optional',
      dateLabel: 'Verkaufsdatum',
      paymentLabel: 'Zahlungsart',
      pmPlatform: 'Sicher bezahlen / Plattform (DAC7)',
      pmCash: 'Barzahlung (nicht gemeldet)',
      pmPaypal: 'PayPal privat (nicht gemeldet)',
      pmBank: 'Überweisung (nicht gemeldet)',
      everydayLabel: 'Alltagsgegenstand / gebrauchter Hausrat (i. d. R. steuerfrei)',
      shortTermLabel: 'Weniger als 1 Jahr besessen (§ 23 EStG Spekulationsfrist)',
      noteLabel: 'Notiz (optional)',
      notePlaceholder: 'z. B. Privatbesitz, 2022 neu gekauft',
      modalHint:
        '100 % lokal im Browser gespeichert. EU-DAC7-Meldegrenze: 30 Verkäufe oder > 2.000 € pro Plattform & Jahr (Beträge in EUR).',
      cancelBtn: 'Abbrechen',
      saveBtn: 'Lokal speichern',
      alreadySaved: 'Dieser Verkauf war bereits gespeichert.',
      savedToast: (count, rev) => `Gespeichert! (${count}/30 • ${rev})`,
      saveError: 'Fehler beim Speichern – bitte Seite neu laden.'
    },
    en: {
      openDashboardTitle: 'Open DAC7 Guard Dashboard',
      salesUnit: 'sales',
      addSaleBtn: '+ Sale',
      scanBtn: 'Scan',
      scanTitle: 'Scan visible completed sales on this page',
      hideTitle: 'Hide for this session',
      noSalesFound: 'No completed sales found on this view.',
      batchSaved: (added, dupes) => `${added} newly recorded (${dupes} already saved).`,
      modalAria: 'Record sale in DAC7 Guard',
      modalTitle: (name) => `Record sale (${name})`,
      itemTitleLabel: 'Item title',
      itemTitlePlaceholder: 'e.g. iPhone 13 128GB',
      sellPriceLabel: 'Sale price (€)',
      buyPriceLabel: 'Original purchase price (€)',
      optionalPlaceholder: 'optional',
      dateLabel: 'Sale date',
      paymentLabel: 'Payment method',
      pmPlatform: 'Platform payment (DAC7 reportable)',
      pmCash: 'Cash pickup (not reported)',
      pmPaypal: 'PayPal private (not reported)',
      pmBank: 'Bank transfer (not reported)',
      everydayLabel: 'Everyday household item (typically tax-free)',
      shortTermLabel: 'Held less than 1 year (short-term resale)',
      noteLabel: 'Note (optional)',
      notePlaceholder: 'e.g. Personal item bought in 2022',
      modalHint:
        'Stored 100% locally in your browser. EU DAC7 reporting limit: 30 sales or > €2,000 per platform & year (amounts in EUR).',
      cancelBtn: 'Cancel',
      saveBtn: 'Save locally',
      alreadySaved: 'This sale was already recorded.',
      savedToast: (count, rev) => `Saved! (${count}/30 • ${rev})`,
      saveError: 'Could not save – please reload the page.'
    }
  };

  function detectLang(preferred = 'auto') {
    if (preferred === 'de' || preferred === 'en') return preferred;
    const raw =
      (typeof chrome !== 'undefined' && chrome.i18n && typeof chrome.i18n.getUILanguage === 'function'
        ? chrome.i18n.getUILanguage()
        : typeof navigator !== 'undefined'
          ? navigator.language
          : 'en') || 'en';
    return raw.toLowerCase().startsWith('de') ? 'de' : 'en';
  }

  function parseNumericToken(token) {
    if (!token) return '';
    let t = String(token).trim();
    if (/^\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?$/.test(t)) t = t.replace(/,/g, '');
    else if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
    else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, '');
    const val = Number.parseFloat(t);
    return Number.isFinite(val) && val >= 0 ? Math.round(val * 100) / 100 : '';
  }

  function parsePrice(text) {
    if (typeof text === 'number' && Number.isFinite(text)) return text;
    if (!text) return '';
    const str = String(text).trim();
    if (/^(zu verschenken|gratuit|free|gratis|za darmo)$/i.test(str) || /zu verschenken/i.test(str)) return 0;
    const normalized = str.replace(/(\d)[\u00a0\u202f ]+(?=\d{3}(?:[^\d]|$))/g, '$1');
    const match = normalized.match(
      /(\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d{1,3}(?:\.\d{3})+,\d{1,2}|\d+,\d{1,2}|\d{1,3}(?:\.\d{3})+|\d+(?:\.\d{1,2})?)/
    );
    if (!match) return '';
    return parseNumericToken(match[1]);
  }

  function normalizeCurrencyCode(rawSymbol, hostname = '') {
    const sym = String(rawSymbol || '').trim().toLowerCase();
    if (!sym || sym === '€' || sym === 'eur') return 'EUR';
    if (sym === 'zł' || sym === 'zl' || sym === 'pln') return 'PLN';
    if (sym === 'kč' || sym === 'kc' || sym === 'czk') return 'CZK';
    if (sym === 'ft' || sym === 'huf') return 'HUF';
    if (sym === 'lei' || sym === 'ron') return 'RON';
    if (sym === 'лв' || sym === 'bgn') return 'BGN';
    if (sym === '£' || sym === 'gbp') return 'GBP';
    if (sym === 'chf') return 'CHF';
    if (sym === '$' || sym === 'usd') return 'USD';
    if (sym === 'sek') return 'SEK';
    if (sym === 'dkk') return 'DKK';
    if (sym === 'kr' || sym === 'kr.') {
      return /\.dk$/i.test(hostname) ? 'DKK' : 'SEK';
    }
    return 'EUR';
  }

  /**
   * Extracts a currency-anchored price from free text (e.g. "iPhone 13 128GB • 150,00 zł" -> 150 PLN).
   * Avoids matching model numbers or dates in item titles.
   * Converts non-EUR EU currencies to an approximate EUR value using static reference rates.
   */
  function extractPriceWithCurrency(text, { allowBareNumber = false } = {}) {
    if (typeof text === 'number' && Number.isFinite(text) && text >= 0) {
      const amount = Math.round(text * 100) / 100;
      return { eurAmount: amount, originalAmount: amount, currency: 'EUR', convertedNote: '' };
    }
    if (!text) return null;

    const str = String(text).trim();
    if (!str) return null;
    if (/^(zu verschenken|gratuit|free|gratis|za darmo)$/i.test(str)) {
      return { eurAmount: 0, originalAmount: 0, currency: 'EUR', convertedNote: '' };
    }

    const normalized = str.replace(/(\d)[\u00a0\u202f ]+(?=\d{3}(?:[^\d]|$))/g, '$1');

    let rawNum = '';
    let rawCur = '';

    const suf = normalized.match(SUFFIX_PRICE_RE);
    if (suf) {
      rawNum = suf[1];
      rawCur = suf[2];
    } else {
      const pre = normalized.match(PREFIX_PRICE_RE);
      if (pre) {
        rawCur = pre[1];
        rawNum = pre[2];
      }
    }

    if (!rawNum) {
      if (!allowBareNumber) return null;
      const bare = parsePrice(normalized);
      if (bare === '') return null;
      return { eurAmount: bare, originalAmount: bare, currency: 'EUR', convertedNote: '' };
    }

    const originalAmount = parseNumericToken(rawNum);
    if (originalAmount === '') return null;

    const hostname = (typeof window !== 'undefined' && window.location ? window.location.hostname : '') || '';
    const currency = normalizeCurrencyCode(rawCur, hostname);
    const rate = CURRENCY_TO_EUR[currency] || 1;
    const eurAmount = Math.round(originalAmount * rate * 100 + 1e-9) / 100;
    const convertedNote =
      currency !== 'EUR'
        ? `Orig: ${originalAmount.toFixed(2)} ${currency} (~${eurAmount.toFixed(2)} EUR ref. rate)`
        : '';

    return { eurAmount, originalAmount, currency, convertedNote };
  }

  function todayIso() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function formatEur(val, lang = 'en') {
    const n = Number(val) || 0;
    const key = `${lang === 'de' ? 'de' : 'en'}_${n % 1 === 0 ? 0 : 2}`;
    if (!EUR_FORMATTERS[key]) {
      EUR_FORMATTERS[key] = new Intl.NumberFormat(lang === 'de' ? 'de-DE' : 'en-IE', {
        style: 'currency',
        currency: 'EUR',
        maximumFractionDigits: n % 1 === 0 ? 0 : 2
      });
    }
    return EUR_FORMATTERS[key].format(n);
  }

  function sendMessage(msg) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(msg, (response) => {
          if (chrome.runtime.lastError) {
            resolve({ ok: false, error: chrome.runtime.lastError.message });
          } else {
            resolve(response || { ok: false });
          }
        });
      } catch (err) {
        resolve({ ok: false, error: String(err) });
      }
    });
  }

  const STYLES = `
    :host {
      all: initial;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      color: #0f172a;
    }
    .pill {
      position: fixed;
      right: 18px;
      bottom: 18px;
      z-index: 2147483640;
      display: flex;
      align-items: center;
      gap: 10px;
      background: #0f172a;
      color: #f8fafc;
      padding: 8px 12px;
      border-radius: 999px;
      box-shadow: 0 10px 28px rgba(15, 23, 42, 0.28);
      font-size: 12px;
      line-height: 1.2;
      border: 1px solid rgba(255,255,255,0.12);
    }
    .dot {
      width: 9px;
      height: 9px;
      border-radius: 50%;
      flex-shrink: 0;
      background: #22c55e;
    }
    .dot.warning { background: #f59e0b; }
    .dot.exceeded { background: #ef4444; }
    .pill-info {
      display: flex;
      flex-direction: column;
      gap: 2px;
      cursor: pointer;
    }
    .pill-title {
      font-weight: 600;
      font-size: 11px;
      color: #94a3b8;
      letter-spacing: 0.02em;
    }
    .pill-metrics {
      font-weight: 600;
      font-size: 12px;
      color: #ffffff;
    }
    .pill-btn {
      border: none;
      background: #22c55e;
      color: #052e16;
      font-weight: 700;
      font-size: 11px;
      padding: 6px 10px;
      border-radius: 999px;
      cursor: pointer;
      white-space: nowrap;
    }
    .pill-btn:hover { background: #4ade80; }
    .pill-btn.secondary {
      background: rgba(255,255,255,0.12);
      color: #f8fafc;
    }
    .pill-btn.secondary:hover { background: rgba(255,255,255,0.2); }
    .pill-close {
      background: transparent;
      border: none;
      color: #94a3b8;
      cursor: pointer;
      font-size: 14px;
      padding: 0 2px;
      line-height: 1;
    }
    .pill-close:hover { color: #ffffff; }

    .backdrop {
      position: fixed;
      inset: 0;
      z-index: 2147483645;
      background: rgba(15, 23, 42, 0.55);
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 16px;
    }
    .modal {
      background: #ffffff;
      color: #0f172a;
      width: 100%;
      max-width: 420px;
      border-radius: 14px;
      box-shadow: 0 24px 60px rgba(15, 23, 42, 0.35);
      overflow: hidden;
      font-size: 13px;
    }
    .modal-head {
      background: #0f172a;
      color: #ffffff;
      padding: 14px 18px;
      display: flex;
      justify-content: space-between;
      align-items: center;
    }
    .modal-head h3 {
      margin: 0;
      font-size: 15px;
      font-weight: 700;
    }
    .modal-body {
      padding: 16px 18px;
      display: flex;
      flex-direction: column;
      gap: 11px;
    }
    .row-2 {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 10px;
    }
    label {
      display: flex;
      flex-direction: column;
      gap: 4px;
      font-size: 12px;
      font-weight: 600;
      color: #334155;
    }
    input[type="text"], input[type="number"], input[type="date"], select {
      box-sizing: border-box;
      width: 100%;
      padding: 8px 10px;
      border: 1px solid #cbd5e1;
      border-radius: 8px;
      font-size: 13px;
      color: #0f172a;
      background: #f8fafc;
    }
    input:focus, select:focus {
      outline: 2px solid #22c55e;
      border-color: transparent;
      background: #ffffff;
    }
    .checkbox-row {
      display: flex;
      flex-direction: row;
      align-items: center;
      gap: 8px;
      font-weight: 500;
      color: #334155;
      cursor: pointer;
    }
    .hint {
      font-size: 11px;
      color: #64748b;
      background: #f1f5f9;
      padding: 8px 10px;
      border-radius: 8px;
      line-height: 1.4;
    }
    .modal-foot {
      padding: 12px 18px 16px;
      display: flex;
      justify-content: flex-end;
      gap: 8px;
    }
    .btn {
      border: none;
      border-radius: 8px;
      padding: 9px 14px;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
    }
    .btn-cancel {
      background: #e2e8f0;
      color: #334155;
    }
    .btn-save {
      background: #16a34a;
      color: #ffffff;
    }
    .btn-save:hover { background: #15803d; }

    .toast {
      position: fixed;
      right: 18px;
      bottom: 74px;
      z-index: 2147483646;
      background: #0f172a;
      color: #f8fafc;
      padding: 10px 14px;
      border-radius: 10px;
      font-size: 12px;
      font-weight: 600;
      max-width: 360px;
      line-height: 1.4;
      box-shadow: 0 10px 24px rgba(15,23,42,0.28);
      border-left: 4px solid #22c55e;
    }
  `;

  function createWidget({
    platform,
    platformName,
    defaultPaymentMethod = 'platform',
    onScanPage = null,
    getDefaultPrefill = null,
    emptyScanHint = null,
    initiallyVisible = true
  }) {
    const host = document.createElement('div');
    host.id = 'dac7-guard-root';
    const shadow = host.attachShadow({ mode: 'open' });

    const styleEl = document.createElement('style');
    styleEl.textContent = STYLES;
    shadow.appendChild(styleEl);

    const container = document.createElement('div');
    shadow.appendChild(container);
    document.documentElement.appendChild(host);

    let currentStats = null;
    let currentLang = detectLang('auto');
    let pillDismissed = false;
    let routeVisible = initiallyVisible;
    let settingVisible = true;
    let activeModalCleanup = null;
    let toastTimer = null;
    let refreshSequence = 0;

    function dict() {
      return I18N[currentLang] || I18N.en;
    }

    function showToast(text, durationMs = 4200) {
      if (toastTimer) {
        clearTimeout(toastTimer);
        toastTimer = null;
      }
      const existing = shadow.querySelector('.toast');
      if (existing) existing.remove();
      const toast = document.createElement('div');
      toast.className = 'toast';
      toast.textContent = text;
      shadow.appendChild(toast);
      toastTimer = setTimeout(() => {
        toast.remove();
        toastTimer = null;
      }, durationMs);
    }

    function resolveEmptyHint() {
      if (!emptyScanHint) return dict().noSalesFound;
      if (typeof emptyScanHint === 'string') return emptyScanHint;
      return emptyScanHint[currentLang] || emptyScanHint.en || dict().noSalesFound;
    }

    function renderPill() {
      const existing = container.querySelector('.pill');
      if (existing) existing.remove();
      if (pillDismissed || !routeVisible || !settingVisible || !currentStats) return;

      const d = dict();
      const pill = document.createElement('div');
      pill.className = 'pill';

      const dot = document.createElement('span');
      dot.className = `dot ${currentStats.status}`;

      const info = document.createElement('div');
      info.className = 'pill-info';
      info.title = d.openDashboardTitle;
      const titleSpan = document.createElement('span');
      titleSpan.className = 'pill-title';
      titleSpan.textContent = `DAC7 Guard • ${platformName} (${currentStats.year})`;
      const metricsSpan = document.createElement('span');
      metricsSpan.className = 'pill-metrics';
      metricsSpan.textContent = `${currentStats.reportableCount}/30 ${d.salesUnit} • ${formatEur(currentStats.reportableRevenue, currentLang)} / ${formatEur(2000, currentLang)}`;
      info.appendChild(titleSpan);
      info.appendChild(metricsSpan);
      info.addEventListener('click', () => {
        sendMessage({ type: 'DAC7_OPEN_DASHBOARD' });
      });

      const addBtn = document.createElement('button');
      addBtn.className = 'pill-btn';
      addBtn.textContent = d.addSaleBtn;
      addBtn.addEventListener('click', () => {
        const prefill = typeof getDefaultPrefill === 'function' ? getDefaultPrefill() || {} : {};
        openCaptureModal(prefill);
      });

      pill.appendChild(dot);
      pill.appendChild(info);
      pill.appendChild(addBtn);

      if (typeof onScanPage === 'function') {
        const scanBtn = document.createElement('button');
        scanBtn.className = 'pill-btn secondary';
        scanBtn.textContent = d.scanBtn;
        scanBtn.title = d.scanTitle;
        scanBtn.addEventListener('click', async () => {
          let skipped = false;
          const items = onScanPage(currentLang, () => { skipped = true; });
          const hint = currentLang === 'de'
            ? 'Einträge ohne eindeutige Kennung oder Verkaufsdatum übersprungen. Bitte manuell prüfen.'
            : 'Skipped entries missing an ID or sale date. Please review manually.';
          if (!items || items.length === 0) {
            showToast(skipped ? hint : resolveEmptyHint(), 5500);
            return;
          }
          const res = await sendMessage({
            type: 'DAC7_ADD_SALES_BATCH',
            platform,
            payload: items
          });
          if (res.ok) {
            currentStats = res.stats;
            renderPill();
            const review = currentLang === 'de'
              ? res.review + ' mögliche Dopplungen ausgelassen. Ältere Scans im Dashboard prüfen.'
              : res.review + ' possible duplicates skipped. Review older scans in the dashboard.';
            showToast([d.batchSaved(res.added, res.duplicates), skipped && hint, res.review && review]
              .filter(Boolean).join(' '), res.review || skipped ? 8000 : 4200);
          } else {
            showToast(d.saveError);
          }
        });
        pill.appendChild(scanBtn);
      }

      const closeBtn = document.createElement('button');
      closeBtn.className = 'pill-close';
      closeBtn.textContent = '×';
      closeBtn.title = d.hideTitle;
      closeBtn.addEventListener('click', () => {
        pillDismissed = true;
        pill.remove();
      });
      pill.appendChild(closeBtn);

      container.appendChild(pill);
    }

    function openCaptureModal(prefill = {}) {
      if (activeModalCleanup) {
        activeModalCleanup();
        activeModalCleanup = null;
      }
      const existing = shadow.querySelector('.backdrop');
      if (existing) existing.remove();

      const d = dict();
      const backdrop = document.createElement('div');
      backdrop.className = 'backdrop';

      const parsedPrefillPrice =
        prefill.sellPrice !== undefined && prefill.sellPrice !== ''
          ? extractPriceWithCurrency(prefill.sellPrice, { allowBareNumber: true })
          : null;
      const initialPrice = parsedPrefillPrice ? parsedPrefillPrice.eurAmount : '';
      const initialPayment = prefill.paymentMethod || defaultPaymentMethod;
      const initialTitle = prefill.title || '';
      const initialNote = prefill.note || (parsedPrefillPrice ? parsedPrefillPrice.convertedNote : '');

      backdrop.innerHTML = `
        <div class="modal" role="dialog" aria-label="${d.modalAria}">
          <div class="modal-head">
            <h3 data-modal-title></h3>
            <button type="button" class="pill-close" data-close>×</button>
          </div>
          <form class="modal-body">
            <label>
              ${d.itemTitleLabel}
              <input type="text" name="title" required placeholder="${d.itemTitlePlaceholder}" />
            </label>
            <div class="row-2">
              <label>
                ${d.sellPriceLabel}
                <input type="number" name="sellPrice" step="0.01" min="0" required placeholder="0.00" />
              </label>
              <label>
                ${d.buyPriceLabel}
                <input type="number" name="buyPrice" step="0.01" min="0" placeholder="${d.optionalPlaceholder}" />
              </label>
            </div>
            <div class="row-2">
              <label>
                ${d.dateLabel}
                <input type="date" name="date" required />
              </label>
              <label>
                ${d.paymentLabel}
                <select name="paymentMethod">
                  <option value="platform">${d.pmPlatform}</option>
                  <option value="cash">${d.pmCash}</option>
                  <option value="paypal_friends">${d.pmPaypal}</option>
                  <option value="bank_transfer">${d.pmBank}</option>
                </select>
              </label>
            </div>
            <label class="checkbox-row">
              <input type="checkbox" name="isEverydayItem" checked />
              ${d.everydayLabel}
            </label>
            <label class="checkbox-row">
              <input type="checkbox" name="heldUnderOneYear" />
              ${d.shortTermLabel}
            </label>
            <label>
              ${d.noteLabel}
              <input type="text" name="note" placeholder="${d.notePlaceholder}" />
            </label>
            <div class="hint">
              ${d.modalHint}
            </div>
            <div class="modal-foot">
              <button type="button" class="btn btn-cancel" data-close>${d.cancelBtn}</button>
              <button type="submit" class="btn btn-save">${d.saveBtn}</button>
            </div>
          </form>
        </div>
      `;

      // Populate all dynamic/scraped fields safely via DOM properties (never via innerHTML)
      const validPayments = new Set(['platform', 'cash', 'paypal_friends', 'bank_transfer']);
      const safePayment = validPayments.has(initialPayment) ? initialPayment : defaultPaymentMethod;
      backdrop.querySelector('[data-modal-title]').textContent = d.modalTitle(platformName);
      const titleInput = backdrop.querySelector('input[name="title"]');
      const priceInput = backdrop.querySelector('input[name="sellPrice"]');
      const noteInput = backdrop.querySelector('input[name="note"]');
      titleInput.value = String(initialTitle);
      if (initialPrice !== '') {
        priceInput.value = String(initialPrice);
      }
      if (initialNote) {
        noteInput.value = String(initialNote);
      }
      backdrop.querySelector('input[name="date"]').value =
        /^\d{4}-\d{2}-\d{2}$/.test(String(prefill.date || '')) ? String(prefill.date) : todayIso();
      backdrop.querySelector('select[name="paymentMethod"]').value = safePayment;

      const onKeyDown = (e) => {
        if (e.key === 'Escape') close();
      };
      const close = () => {
        document.removeEventListener('keydown', onKeyDown);
        backdrop.remove();
        if (activeModalCleanup === close) activeModalCleanup = null;
      };
      activeModalCleanup = close;
      document.addEventListener('keydown', onKeyDown);
      backdrop.querySelectorAll('[data-close]').forEach((btn) => btn.addEventListener('click', close));
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) close();
      });

      const form = backdrop.querySelector('form');
      const saveBtn = backdrop.querySelector('.btn-save');
      let submitting = false;
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (submitting) return;
        submitting = true;
        if (saveBtn) saveBtn.disabled = true;
        const fd = new FormData(form);
        const paymentMethod = String(fd.get('paymentMethod'));
        const payload = {
          platform,
          title: String(fd.get('title')).trim(),
          sellPrice: Number.parseFloat(String(fd.get('sellPrice'))) || 0,
          buyPrice: fd.get('buyPrice') ? Number.parseFloat(String(fd.get('buyPrice'))) : null,
          date: String(fd.get('date')) || todayIso(),
          paymentMethod,
          reportable: paymentMethod === 'platform',
          isEverydayItem: fd.get('isEverydayItem') === 'on',
          heldUnderOneYear: fd.get('heldUnderOneYear') === 'on',
          note: String(fd.get('note') || '').trim(),
          externalId: prefill.externalId || null,
          url: prefill.url || window.location.href
        };

        const res = await sendMessage({ type: 'DAC7_ADD_SALE', payload });
        if (res.ok) {
          currentStats = res.stats;
          renderPill();
          close();
          showToast(
            res.duplicate
              ? d.alreadySaved
              : d.savedToast(currentStats.reportableCount, formatEur(currentStats.reportableRevenue, currentLang))
          );
        } else {
          submitting = false;
          if (saveBtn) saveBtn.disabled = false;
          showToast(d.saveError);
        }
      });

      shadow.appendChild(backdrop);
      if (titleInput.value) priceInput.focus();
      else titleInput.focus();
    }

    function setVisible(visible) {
      routeVisible = Boolean(visible);
      renderPill();
    }

    async function refresh() {
      const seq = ++refreshSequence;
      const res = await sendMessage({
        type: 'DAC7_GET_SUMMARY',
        platform,
        year: new Date().getFullYear()
      });
      if (seq !== refreshSequence) return null;
      if (res.ok) {
        currentStats = res.stats;
        if (res.settings) {
          currentLang = detectLang(res.settings.language || 'auto');
          settingVisible = res.settings.showFloatingPill !== false;
        }
        renderPill();
        return res;
      }
      return null;
    }

    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.onChanged) {
      chrome.storage.onChanged.addListener(() => {
        try {
          refresh();
        } catch {
          // Ignore if extension context was invalidated after reload
        }
      });
    }

    return {
      refresh,
      setVisible,
      openCaptureModal,
      showToast,
      parsePrice,
      extractPriceWithCurrency,
      getLang: () => currentLang
    };
  }

  // Keep the calendar date shown by the marketplace, even across UTC midnight.
  const months = [
    'jan january januar sty stycznia', 'feb february februar lut lutego',
    'mar march mär märz mrz marca', 'apr april kwi kwietnia', 'may mai maj maja',
    'jun june juni cze czerwca', 'jul july juli lip lipca', 'aug august sie sierpnia',
    'sep sept september wrz września', 'oct october okt oktober paź października',
    'nov november lis listopada', 'dec december dez dezember gru grudnia'
  ].map(names => names.split(' '));

  function parseSaleDate(value) {
    const text = (value || '').trim().toLowerCase();
    const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})(?=t|\s|$)/);
    const local = text.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})\b/);
    const english = text.match(/^(\p{L}+)\.?\s+(\d{1,2}),?\s+(\d{4})\b/u);
    const named = text.match(/^(\d{1,2})\.?\s+(\p{L}+)\.?\s+(\d{4})\b/u);
    let year, month, day;
    if (iso) [, year, month, day] = iso;
    else if (local) [, day, month, year] = local;
    else if (named) {
      [, day, , year] = named;
      month = months.findIndex(names => names.includes(named[2])) + 1;
    } else if (english) {
      [, , day, year] = english;
      month = months.findIndex(names => names.includes(english[1])) + 1;
    } else return null;
    const date = [year, String(month).padStart(2, '0'), String(day).padStart(2, '0')].join('-');
    const parsed = new Date(date + 'T00:00:00Z');
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().startsWith(date) ? date : null;
  }

  function extractSaleDate(row) {
    const field = row.querySelector(
      '[data-sale-date], [data-sold-date], [data-order-date], [data-testid*="order-date"], [data-test-id*="order-date"], [data-testid*="sold-date"], .order-date, .sold-date, .sale-date, .date-sold, [data-testid*="sale-date"], [data-test-id*="sold-date"], [itemprop="orderDate"]'
    );
    for (const node of [row, field]) {
      if (!node) continue;
      for (const attr of ['data-sale-date', 'data-sold-date', 'data-order-date']) {
        const value = node.getAttribute(attr);
        if (value) return parseSaleDate(value);
      }
    }
    const label = /(?:^|[^\p{L}\p{N}])(?:data sprzedaży|data zamówienia|sprzedano|zamówiono|verkauft(?: am)?|bestelldatum|sold(?: on)?|date sold|order date|ordered on|vendu le|fecha de venta|data di vendita|verkocht op)\s*[:–-]?\s*(?=\d|[a-z]+\.?\s+\d)/iu;
    if (field) {
      const time = field.querySelector('time[datetime]') || field;
      return parseSaleDate(time.getAttribute('datetime') || field.getAttribute('content') || field.textContent.replace(label, ''));
    }
    // A generic timestamp may refer to delivery, shipping or the last chat message.
    const text = row.innerText || row.textContent || '';
    const match = label.exec(text);
    return match ? parseSaleDate(text.slice(match.index + match[0].length)) : null;
  }

  window.__DAC7_GUARD_WIDGET__ = Object.freeze({ extractSaleDate, createWidget, parsePrice, extractPriceWithCurrency });
})();

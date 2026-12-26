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
    "(\\d{1,3}(?:'\\d{3})+(?:\\.\\d{1,2})?|\\d{1,3}(?:,\\d{3})+(?:\\.\\d{1,2})?|\\d{1,3}(?:\\.\\d{3})+,\\d{1,2}|\\d+,\\d{1,2}|\\d+,-|\\d{1,3}(?:\\.\\d{3})+|\\d+(?:\\.\\d{1,2})?)";
  const CUR_SUFFIX_SOURCE =
    '(€|EUR|zł|zl|PLN|Kč|Kc|CZK|HUF|lei|RON|лв\\.?|BGN|£|GBP|CHF|SEK|DKK|kr\\.?|US\\$|USD|\\$)';
  const CUR_PREFIX_SOURCE =
    '(€|EUR|zł|zl|PLN|Kč|Kc|CZK|HUF|lei|RON|лв\\.?|BGN|£|GBP|CHF|SEK|DKK|kr\\.?|US\\$|USD|\\$)';
  const SUFFIX_PRICE_RE = new RegExp(`(?<![\\p{L}\\d])${NUM_PAT}\\s*${CUR_SUFFIX_SOURCE}(?![\\p{L}\\d])`, 'iu');
  const SUFFIX_HUF_FT_RE = new RegExp(`(?<![\\p{L}\\d])${NUM_PAT}\\s*(Ft)(?![\\p{L}\\d])`, 'u');
  const PREFIX_PRICE_RE = new RegExp(`(?<![\\p{L}])${CUR_PREFIX_SOURCE}\\s*${NUM_PAT}(?![\\d])`, 'iu');
  const PREFIX_HUF_FT_RE = new RegExp(`(?<![\\p{L}])(Ft)\\s*${NUM_PAT}(?![\\d])`, 'u');
  const EXCLUDED_FOREIGN_DOLLAR_RE = /\b(?:AU|A|C|CA|HK|NZ|SG|S)\s*\$/i;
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
      saveError: 'Fehler beim Speichern – bitte Seite neu laden.',
      contextReload: 'DAC7 Guard aktualisiert – bitte diese Seite neu laden.',
      copyDiagBtn: 'Anonymisierte Diagnose kopieren',
      diagCopied: 'Anonymisierte Diagnose kopiert (keine Namen/Preise/IDs).'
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
      saveError: 'Could not save – please reload the page.',
      contextReload: 'DAC7 Guard updated – please refresh this page.',
      copyDiagBtn: 'Copy anonymized debug info',
      diagCopied: 'Anonymized debug info copied (no names/prices/IDs).'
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
    if (/^\d+,-$/.test(t)) t = t.slice(0, -2);
    else if (/^\d{1,3}(?:'\d{3})+(?:\.\d{1,2})?$/.test(t)) t = t.replace(/'/g, '');
    else if (/^\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?$/.test(t)) t = t.replace(/,/g, '');
    else if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
    else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, '');
    const val = Number.parseFloat(t);
    return Number.isFinite(val) && val >= 0 ? Math.round(val * 100) / 100 : '';
  }

  function normalizeSpaceThousands(str) {
    // 1. Always collapse NBSP / narrow-NBSP thousand separators (e.g. "1\u00a0250 €")
    let out = String(str).replace(
      /(^|[^\d])(\d{1,3})((?:[\u00a0\u202f]\d{3})+)(?=[^\d]|$)/g,
      (_m, prefix, first, rest) => `${prefix}${first}${rest.replace(/[\u00a0\u202f]+/g, '')}`
    );
    // 2. Only collapse ASCII-space thousand separators when preceded by start or explicit delimiter/currency
    out = out.replace(
      /(^|[•|([;,\n\r]\s*|(?:€|EUR|£|GBP|US\$|\$|USD|CHF|zł|zl|PLN)\s*)(\d{1,3})((?: \d{3})+)(?=[^\d]|$)/gi,
      (_m, prefix, first, rest) => `${prefix}${first}${rest.replace(/ +/g, '')}`
    );
    return out;
  }

  function parsePrice(text) {
    if (typeof text === 'number' && Number.isFinite(text)) return text >= 0 ? text : '';
    if (!text) return '';
    const str = String(text).trim();
    if (/^(zu verschenken|gratuit|free|gratis|za darmo)$/i.test(str) || /zu verschenken/i.test(str)) return 0;
    if (/^[-−]\s*\d/.test(str)) return '';
    const normalized = normalizeSpaceThousands(str);
    const match = normalized.match(
      /(\d{1,3}(?:'\d{3})+(?:\.\d{1,2})?|\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d{1,3}(?:\.\d{3})+,\d{1,2}|\d+,\d{1,2}|\d+,-|\d{1,3}(?:\.\d{3})+|\d+(?:\.\d{1,2})?)/
    );
    if (!match) return '';
    if (match.index > 0 && /[-−]/.test(normalized[match.index - 1])) return '';
    return parseNumericToken(match[1]);
  }

  function normalizeCurrencyCode(rawSymbol, hostname = '') {
    const sym = String(rawSymbol || '').trim().toLowerCase().replace(/\.+$/, '');
    if (!sym || sym === '€' || sym === 'eur') return 'EUR';
    if (sym === 'zł' || sym === 'zl' || sym === 'pln') return 'PLN';
    if (sym === 'kč' || sym === 'kc' || sym === 'czk') return 'CZK';
    if (sym === 'ft' || sym === 'huf') return 'HUF';
    if (sym === 'lei' || sym === 'ron') return 'RON';
    if (sym === 'лв' || sym === 'bgn') return 'BGN';
    if (sym === '£' || sym === 'gbp') return 'GBP';
    if (sym === 'chf') return 'CHF';
    if (sym === '$' || sym === 'us$' || sym === 'usd') return 'USD';
    if (sym === 'sek') return 'SEK';
    if (sym === 'dkk') return 'DKK';
    if (sym === 'kr') {
      return /\.dk$/i.test(hostname) ? 'DKK' : 'SEK';
    }
    return 'EUR';
  }

  function findBestCurrencyMatch(normalized) {
    const candidates = [];
    const pushIfValid = (match, numIdx, curIdx) => {
      if (!match) return;
      const idx = match.index;
      // Reject negative-prefixed amounts like "-45,00 €" or "−€45"
      if (idx > 0 && /[-−]/.test(normalized[idx - 1])) return;
      // Reject non-USD dollar prefixes (AU $, C $, HK $, NZ $, SG $)
      if (match[curIdx] === '$') {
        const before = normalized.slice(Math.max(0, idx - 4), idx + match[0].length);
        if (EXCLUDED_FOREIGN_DOLLAR_RE.test(before)) return;
      }
      candidates.push({ index: idx, rawNum: match[numIdx], rawCur: match[curIdx] });
    };

    const gSuf = new RegExp(SUFFIX_PRICE_RE.source, 'giu');
    const gPre = new RegExp(PREFIX_PRICE_RE.source, 'giu');
    const gSufFt = new RegExp(SUFFIX_HUF_FT_RE.source, 'gu');
    const gPreFt = new RegExp(PREFIX_HUF_FT_RE.source, 'gu');

    let m;
    while ((m = gSuf.exec(normalized)) !== null) pushIfValid(m, 1, 2);
    while ((m = gPre.exec(normalized)) !== null) pushIfValid(m, 2, 1);
    while ((m = gSufFt.exec(normalized)) !== null) pushIfValid(m, 1, 2);
    while ((m = gPreFt.exec(normalized)) !== null) pushIfValid(m, 2, 1);

    if (candidates.length === 0) return null;
    candidates.sort((a, b) => a.index - b.index);
    return candidates[0];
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

    const normalized = normalizeSpaceThousands(str);
    const best = findBestCurrencyMatch(normalized);

    let rawNum = best ? best.rawNum : '';
    let rawCur = best ? best.rawCur : '';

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

  function isContextInvalidatedError(res) {
    if (!res || res.ok) return false;
    return /extension context invalidated/i.test(String(res.error || ''));
  }

  function isTransientSwError(res, { allowPortClosed = true } = {}) {
    if (!res) return true;
    if (res.ok) return false;
    if (isContextInvalidatedError(res)) return false;
    const msg = String(res.error || '');
    if (!msg) return true;
    if (/receiving end does not exist|could not establish connection|timeout/i.test(msg)) return true;
    return allowPortClosed && /message port closed/i.test(msg);
  }

  function sendMessage(msg, timeoutMs = 1500) {
    return new Promise((resolve) => {
      let settled = false;
      let timer = null;
      const finish = (res) => {
        if (settled) return;
        settled = true;
        if (timer !== null && typeof clearTimeout === 'function') clearTimeout(timer);
        resolve(res);
      };
      timer = setTimeout(() => {
        finish({ ok: false, error: 'Service worker response timeout' });
      }, timeoutMs);
      try {
        chrome.runtime.sendMessage(msg, (response) => {
          if (chrome.runtime.lastError) {
            finish({ ok: false, error: chrome.runtime.lastError.message });
          } else {
            finish(response || { ok: false });
          }
        });
      } catch (err) {
        finish({ ok: false, error: String(err) });
      }
    });
  }

  async function sendMessageWithRetry(msg, retries = 2, delayMs = 250, { allowPortClosed = true } = {}) {
    let last = { ok: false };
    for (let attempt = 0; attempt <= retries; attempt += 1) {
      last = await sendMessage(msg);
      if (last && last.ok) return last;
      if (!isTransientSwError(last, { allowPortClosed }) || attempt === retries) return last;
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
    return last;
  }

  function storageLocalGet(keys) {
    return new Promise((resolve) => {
      try {
        const ret = chrome.storage.local.get(keys, (cbResult) => {
          if (chrome.runtime && chrome.runtime.lastError) {
            resolve(null);
          } else {
            resolve(cbResult);
          }
        });
        if (ret && typeof ret.then === 'function') {
          ret.then(resolve, () => resolve(null));
        }
      } catch {
        resolve(null);
      }
    });
  }

  const STORAGE_KEY_SALES = 'dac7_guard_sales_v1';
  const STORAGE_KEY_SETTINGS = 'dac7_guard_settings_v1';
  const REPORTABLE_DEFAULTS = Object.freeze({
    kleinanzeigen: false,
    ebay: true,
    vinted: true,
    willhaben: false,
    leboncoin: false,
    marktplaats: false,
    wallapop: true,
    subito: false,
    etsy: true,
    other: true
  });
  const REPORTABLE_METHODS = Object.freeze({
    platform: true,
    cash: false,
    paypal_friends: false,
    bank_transfer: false
  });

  async function readSummaryFromLocalStorage(platform, year) {
    if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.local || typeof chrome.storage.local.get !== 'function') {
      return null;
    }
    try {
      const data = await storageLocalGet([STORAGE_KEY_SALES, STORAGE_KEY_SETTINGS]);
      if (!data || typeof data !== 'object') return null;
      const sales = Array.isArray(data[STORAGE_KEY_SALES]) ? data[STORAGE_KEY_SALES] : [];
      const rawSettings = data[STORAGE_KEY_SETTINGS] && typeof data[STORAGE_KEY_SETTINGS] === 'object' ? data[STORAGE_KEY_SETTINGS] : {};
      const parsedWarn = Number(rawSettings.warningRatio);
      const warningRatio = Number.isFinite(parsedWarn) ? Math.min(0.99, Math.max(0.5, parsedWarn)) : 0.8;
      const settings = {
        warningRatio,
        showFloatingPill: rawSettings.showFloatingPill !== false,
        captureDeletePrompt: rawSettings.captureDeletePrompt !== false,
        language: rawSettings.language === 'de' || rawSettings.language === 'en' ? rawSettings.language : 'auto'
      };

      const targetYear = Number(year);
      let reportableCount = 0;
      let reportableRevenueCents = 0;
      let nonReportableCount = 0;
      let nonReportableRevenueCents = 0;

      for (const sale of sales) {
        if (!sale || typeof sale !== 'object' || sale.platform !== platform || !sale.date) continue;
        if (Number(String(sale.date).slice(0, 4)) !== targetYear) continue;
        const rawPrice = Number(sale.sellPrice);
        const cents = Number.isFinite(rawPrice) && rawPrice > 0 ? Math.round(rawPrice * 100) : 0;
        const reportable =
          typeof sale.reportable === 'boolean'
            ? sale.reportable
            : Object.prototype.hasOwnProperty.call(REPORTABLE_METHODS, sale.paymentMethod)
              ? REPORTABLE_METHODS[sale.paymentMethod]
              : Object.prototype.hasOwnProperty.call(REPORTABLE_DEFAULTS, sale.platform)
                ? REPORTABLE_DEFAULTS[sale.platform]
                : true;
        if (reportable) {
          reportableCount += 1;
          reportableRevenueCents += cents;
        } else {
          nonReportableCount += 1;
          nonReportableRevenueCents += cents;
        }
      }

      const maxRatio = Math.max(reportableCount / 30, reportableRevenueCents / 200000);
      let status = 'ok';
      if (reportableCount >= 30 || reportableRevenueCents > 200000) status = 'exceeded';
      else if (maxRatio >= warningRatio) status = 'warning';

      return {
        ok: true,
        stats: {
          platform,
          year: targetYear,
          reportableCount,
          reportableRevenue: reportableRevenueCents / 100,
          nonReportableCount,
          nonReportableRevenue: nonReportableRevenueCents / 100,
          status
        },
        settings
      };
    } catch {
      return null;
    }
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
      z-index: 2147483646;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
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
      z-index: 2147483647;
      background: rgba(15, 23, 42, 0.55);
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 16px;
    }
    .modal {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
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
      z-index: 2147483647;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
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
      display: flex;
      flex-direction: column;
      gap: 7px;
    }
    .toast-action {
      align-self: flex-start;
      border: 1px solid rgba(255,255,255,0.28);
      background: rgba(255,255,255,0.12);
      color: #f8fafc;
      font-size: 11px;
      font-weight: 600;
      padding: 4px 8px;
      border-radius: 6px;
      cursor: pointer;
    }
    .toast-action:hover { background: rgba(255,255,255,0.22); }
  `;

  function detectDateShape(text) {
    const t = String(text || '');
    if (/\b\d{4}-\d{2}-\d{2}\b/.test(t)) return 'ISO';
    if (/\b\d{1,2}\.\d{1,2}\.\d{2,4}\b/.test(t)) return 'DD.MM.YYYY';
    if (/\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/.test(t)) return 'SLASH_DATE';
    if (/\b\d{1,2}-[\p{L}]{3,}-\d{2,4}\b/iu.test(t)) return 'DASHED_NAMED';
    if (/\b\d{1,2}\.?\s+[\p{L}]{3,}\.?\s+\d{2,4}\b/iu.test(t)) return 'NAMED';
    return 'NONE';
  }

  function buildAnonymizedDiagnostics({ platform, skipped = {}, found = 0, extra = {} } = {}) {
    const loc = typeof window !== 'undefined' && window.location ? window.location : { hostname: '', pathname: '', search: '' };
    const maskedPath = String(loc.pathname || '/').replace(/\b\d{4,}\b/g, ':id');
    const queryKeys = String(loc.search || '')
      .replace(/^\?/, '')
      .split('&')
      .map((pair) => pair.split('=')[0])
      .filter(Boolean)
      .slice(0, 10);

    const sampleNodes = [];
    if (typeof document !== 'undefined') {
      const root = document.querySelector('main, #mainContent, [role="main"]') || document.body;
      if (root && typeof root.querySelectorAll === 'function') {
        const els = Array.from(
          root.querySelectorAll('tr, article, [data-testid*="order"], [data-order-id], [data-transaction-id], .web_ui__Cell__cell, [class*="order-card"], [class*="sold-card"], [class*="sold-item"]')
        ).slice(0, 5);
        for (const el of els) {
          const classes = String(el.className || '')
            .split(/\s+/)
            .filter((c) => c && !/\d{4,}/.test(c))
            .slice(0, 3);
          const testId = el.getAttribute ? el.getAttribute('data-testid') || el.getAttribute('data-test-id') || null : null;
          sampleNodes.push({
            tag: String(el.tagName || '').toLowerCase(),
            classes,
            testId: testId && !/\d{4,}/.test(testId) ? testId : null,
            hasLink: Boolean(el.querySelector && el.querySelector('a[href]')),
            hasTime: Boolean(el.querySelector && el.querySelector('time[datetime]')),
            dateShape: detectDateShape(el.textContent || '')
          });
        }
      }
    }

    const version =
      typeof chrome !== 'undefined' && chrome.runtime && typeof chrome.runtime.getManifest === 'function'
        ? (chrome.runtime.getManifest() || {}).version || 'unknown'
        : 'unknown';

    return {
      version,
      platform: String(platform || ''),
      host: String(loc.hostname || ''),
      maskedPath,
      queryKeys,
      found: Number(found) || 0,
      skipped: {
        missingDate: Number(skipped.missingDate) || 0,
        missingId: Number(skipped.missingId) || 0,
        other: Number(skipped.other) || 0
      },
      extra: extra && typeof extra === 'object' ? extra : {},
      sampleNodes
    };
  }

  function createWidget({
    platform,
    platformName,
    defaultPaymentMethod = 'platform',
    onScanPage = null,
    getDefaultPrefill = null,
    getDiagnostics = null,
    emptyScanHint = null,
    initiallyVisible = true
  }) {
    const host = document.createElement('div');
    host.id = 'dac7-guard-root';
    if (host.style && typeof host.style.setProperty === 'function') {
      const hostStyles = [
        ['all', 'initial'],
        ['display', 'block'],
        ['visibility', 'visible'],
        ['opacity', '1'],
        ['position', 'fixed'],
        ['right', '0'],
        ['bottom', '0'],
        ['width', '0'],
        ['height', '0'],
        ['overflow', 'visible'],
        ['z-index', '2147483647'],
        ['pointer-events', 'auto']
      ];
      for (const [prop, val] of hostStyles) {
        host.style.setProperty(prop, val, 'important');
      }
    }
    const shadow = host.attachShadow({ mode: 'open' });

    let adoptedOk = false;
    try {
      if (typeof CSSStyleSheet === 'function' && 'adoptedStyleSheets' in shadow) {
        const sheet = new CSSStyleSheet();
        sheet.replaceSync(STYLES);
        shadow.adoptedStyleSheets = [sheet];
        adoptedOk = true;
      }
    } catch {
      adoptedOk = false;
    }
    if (!adoptedOk) {
      const styleEl = document.createElement('style');
      styleEl.textContent = STYLES;
      shadow.appendChild(styleEl);
    }

    const container = document.createElement('div');
    shadow.appendChild(container);
    (document.documentElement || document.body).appendChild(host);

    let currentStats = null;
    let currentLang = detectLang('auto');
    let pillDismissed = false;
    let routeVisible = initiallyVisible;
    let settingVisible = true;
    let activeModalCleanup = null;
    let toastTimer = null;
    let refreshSequence = 0;
    let scanning = false;
    let observer = null;

    function ensureMounted() {
      if (host.isConnected === false) {
        const mountTarget = document.documentElement || document.body;
        if (mountTarget && typeof mountTarget.appendChild === 'function') {
          mountTarget.appendChild(host);
        }
      }
    }

    function startMountObserver() {
      if (observer || typeof MutationObserver !== 'function') return;
      const target = document.documentElement;
      if (!target) return;
      observer = new MutationObserver(() => {
        if (host.isConnected === false && routeVisible && settingVisible && !pillDismissed && currentStats) {
          ensureMounted();
        }
      });
      observer.observe(target, { childList: true });
    }

    function stopMountObserver() {
      if (!observer) return;
      observer.disconnect();
      observer = null;
    }

    startMountObserver();
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('pagehide', stopMountObserver);
      window.addEventListener('pageshow', () => {
        startMountObserver();
        if (routeVisible && settingVisible && !pillDismissed && currentStats) {
          ensureMounted();
        }
      });
    }

    function dict() {
      return I18N[currentLang] || I18N.en;
    }

    function showToast(text, durationMs = 4200, action = null) {
      if (toastTimer) {
        clearTimeout(toastTimer);
        toastTimer = null;
      }
      const existing = shadow.querySelector('.toast');
      if (existing) existing.remove();
      const toast = document.createElement('div');
      toast.className = 'toast';
      const msgEl = document.createElement('div');
      msgEl.textContent = text;
      toast.appendChild(msgEl);
      if (action && action.label && typeof action.onClick === 'function') {
        const actionBtn = document.createElement('button');
        actionBtn.type = 'button';
        actionBtn.className = 'toast-action';
        actionBtn.textContent = action.label;
        actionBtn.addEventListener('click', () => {
          action.onClick();
        });
        toast.appendChild(actionBtn);
      }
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
      ensureMounted();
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
        void sendMessageWithRetry({ type: 'DAC7_OPEN_DASHBOARD' }, 1, 250).then((res) => {
          if (isContextInvalidatedError(res)) showToast(d.contextReload, 8000);
        });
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
          if (scanning) return;
          scanning = true;
          scanBtn.disabled = true;
          try {
            const skipped = { missingDate: 0, missingId: 0, other: 0 };
            const items = onScanPage(currentLang, (reason) => {
              if (reason === 'missingDate') skipped.missingDate += 1;
              else if (reason === 'missingId') skipped.missingId += 1;
              else skipped.other += 1;
            });
            const totalSkipped = skipped.missingDate + skipped.missingId + skipped.other;
            const formatSkipHint = () => {
              if (!totalSkipped) return '';
              const parts = [];
              if (skipped.missingDate) {
                parts.push(
                  currentLang === 'de'
                    ? `${skipped.missingDate} ohne Verkaufsdatum`
                    : `${skipped.missingDate} missing sale date`
                );
              }
              if (skipped.missingId) {
                parts.push(
                  currentLang === 'de'
                    ? `${skipped.missingId} ohne Bestell-ID`
                    : `${skipped.missingId} missing order ID`
                );
              }
              if (skipped.other) {
                parts.push(
                  currentLang === 'de'
                    ? `${skipped.other} ohne eindeutige Kennung oder Verkaufsdatum`
                    : `${skipped.other} missing an ID or sale date`
                );
              }
              return currentLang === 'de'
                ? `Übersprungen (${parts.join(', ')}). Bitte manuell prüfen.`
                : `Skipped (${parts.join(', ')}). Please review manually.`;
            };
            const makeDiagAction = (foundCount) => ({
              label: d.copyDiagBtn,
              onClick: () => {
                const extra = typeof getDiagnostics === 'function' ? getDiagnostics() || {} : {};
                const diagJson = JSON.stringify(
                  buildAnonymizedDiagnostics({ platform, skipped, found: foundCount, extra }),
                  null,
                  2
                );
                if (host.dataset) host.dataset.lastDiag = diagJson;
                if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
                  navigator.clipboard.writeText(diagJson).then(
                    () => showToast(d.diagCopied, 4500),
                    () => showToast(d.diagCopied, 4500)
                  );
                } else {
                  showToast(d.diagCopied, 4500);
                }
              }
            });
            const hint = formatSkipHint();
            if (!items || items.length === 0) {
              showToast(totalSkipped ? hint : resolveEmptyHint(), 9000, makeDiagAction(0));
              return;
            }
            const res = await sendMessageWithRetry({
              type: 'DAC7_ADD_SALES_BATCH',
              platform,
              payload: items
            }, 1, 250);
            if (res.ok) {
              currentStats = res.stats;
              renderPill();
              const review = currentLang === 'de'
                ? res.review + ' mögliche Dopplungen ausgelassen. Ältere Scans im Dashboard prüfen.'
                : res.review + ' possible duplicates skipped. Review older scans in the dashboard.';
              showToast(
                [d.batchSaved(res.added, res.duplicates), hint, res.review && review]
                  .filter(Boolean).join(' '),
                res.review || totalSkipped ? 9000 : 4200,
                totalSkipped ? makeDiagAction(items.length) : null
              );
            } else if (isContextInvalidatedError(res)) {
              showToast(d.contextReload, 8000);
            } else {
              showToast(d.saveError);
            }
          } finally {
            scanning = false;
            scanBtn.disabled = false;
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

      const makeField = (labelText, control) => {
        const label = document.createElement('label');
        label.append(labelText, control);
        return label;
      };
      const makeInput = (type, name, attrs = {}) => {
        const input = document.createElement('input');
        input.type = type;
        input.name = name;
        for (const [k, v] of Object.entries(attrs)) {
          if (v === true) input.setAttribute(k, '');
          else if (v !== false && v !== null && v !== undefined) input.setAttribute(k, String(v));
        }
        return input;
      };

      const modal = document.createElement('div');
      modal.className = 'modal';
      modal.setAttribute('role', 'dialog');
      modal.setAttribute('aria-label', d.modalAria);

      const modalHead = document.createElement('div');
      modalHead.className = 'modal-head';
      const modalTitle = document.createElement('h3');
      modalTitle.textContent = d.modalTitle(platformName);
      const headCloseBtn = document.createElement('button');
      headCloseBtn.type = 'button';
      headCloseBtn.className = 'pill-close';
      headCloseBtn.textContent = '×';
      headCloseBtn.setAttribute('data-close', '');
      modalHead.append(modalTitle, headCloseBtn);

      const form = document.createElement('form');
      form.className = 'modal-body';

      const titleInput = makeInput('text', 'title', { required: true, placeholder: d.itemTitlePlaceholder });
      const priceInput = makeInput('number', 'sellPrice', { step: '0.01', min: '0', max: '10000000', required: true, placeholder: '0.00' });
      const buyInput = makeInput('number', 'buyPrice', { step: '0.01', min: '0', max: '10000000', placeholder: d.optionalPlaceholder });
      const dateInput = makeInput('date', 'date', { required: true });

      const paymentSelect = document.createElement('select');
      paymentSelect.name = 'paymentMethod';
      for (const [val, text] of [
        ['platform', d.pmPlatform],
        ['cash', d.pmCash],
        ['paypal_friends', d.pmPaypal],
        ['bank_transfer', d.pmBank]
      ]) {
        const opt = document.createElement('option');
        opt.value = val;
        opt.textContent = text;
        paymentSelect.appendChild(opt);
      }

      const rowPrice = document.createElement('div');
      rowPrice.className = 'row-2';
      rowPrice.append(makeField(d.sellPriceLabel, priceInput), makeField(d.buyPriceLabel, buyInput));

      const rowDate = document.createElement('div');
      rowDate.className = 'row-2';
      rowDate.append(makeField(d.dateLabel, dateInput), makeField(d.paymentLabel, paymentSelect));

      const everydayLabel = document.createElement('label');
      everydayLabel.className = 'checkbox-row';
      const everydayCheck = makeInput('checkbox', 'isEverydayItem');
      everydayCheck.checked = true;
      everydayLabel.append(everydayCheck, d.everydayLabel);

      const shortTermLabel = document.createElement('label');
      shortTermLabel.className = 'checkbox-row';
      const shortTermCheck = makeInput('checkbox', 'heldUnderOneYear');
      shortTermLabel.append(shortTermCheck, d.shortTermLabel);

      const noteInput = makeInput('text', 'note', { placeholder: d.notePlaceholder });

      const hintEl = document.createElement('div');
      hintEl.className = 'hint';
      hintEl.textContent = d.modalHint;

      const modalFoot = document.createElement('div');
      modalFoot.className = 'modal-foot';
      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'btn btn-cancel';
      cancelBtn.setAttribute('data-close', '');
      cancelBtn.textContent = d.cancelBtn;
      const saveBtn = document.createElement('button');
      saveBtn.type = 'submit';
      saveBtn.className = 'btn btn-save';
      saveBtn.textContent = d.saveBtn;
      modalFoot.append(cancelBtn, saveBtn);

      form.append(
        makeField(d.itemTitleLabel, titleInput),
        rowPrice,
        rowDate,
        everydayLabel,
        shortTermLabel,
        makeField(d.noteLabel, noteInput),
        hintEl,
        modalFoot
      );
      modal.append(modalHead, form);
      backdrop.appendChild(modal);

      // Populate all dynamic/scraped fields safely via DOM properties
      const validPayments = new Set(['platform', 'cash', 'paypal_friends', 'bank_transfer']);
      const safePayment = validPayments.has(initialPayment) ? initialPayment : defaultPaymentMethod;
      titleInput.value = String(initialTitle);
      if (initialPrice !== '') {
        priceInput.value = String(initialPrice);
      }
      if (initialNote) {
        noteInput.value = String(initialNote);
      }
      dateInput.value =
        /^\d{4}-\d{2}-\d{2}$/.test(String(prefill.date || '')) ? String(prefill.date) : todayIso();
      paymentSelect.value = safePayment;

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
      headCloseBtn.addEventListener('click', close);
      cancelBtn.addEventListener('click', close);
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) close();
      });

      let submitting = false;
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (submitting) return;
        submitting = true;
        saveBtn.disabled = true;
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

        // Never retry manual sales on "message port closed" to avoid duplicates
        const res = await sendMessageWithRetry({ type: 'DAC7_ADD_SALE', payload }, 1, 250, { allowPortClosed: false });
        if (res.ok) {
          currentStats = res.stats;
          renderPill();
          close();
          showToast(
            res.duplicate
              ? d.alreadySaved
              : d.savedToast(currentStats.reportableCount, formatEur(currentStats.reportableRevenue, currentLang))
          );
        } else if (isContextInvalidatedError(res)) {
          submitting = false;
          saveBtn.disabled = false;
          showToast(d.contextReload, 8000);
        } else {
          submitting = false;
          saveBtn.disabled = false;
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
      const year = new Date().getFullYear();
      let res = await sendMessageWithRetry({
        type: 'DAC7_GET_SUMMARY',
        platform,
        year
      }, 2, 250);
      if (seq !== refreshSequence) return null;
      if (!res || !res.ok) {
        if (isContextInvalidatedError(res)) {
          if (routeVisible && settingVisible && !pillDismissed) showToast(dict().contextReload, 8000);
          return null;
        }
        const fallback = await readSummaryFromLocalStorage(platform, year);
        if (seq !== refreshSequence) return null;
        if (fallback && fallback.ok) res = fallback;
      }
      if (res && res.ok) {
        currentStats = res.stats;
        if (res.settings) {
          currentLang = detectLang(res.settings.language || 'auto');
          const nextSettingVisible = res.settings.showFloatingPill !== false;
          if (!settingVisible && nextSettingVisible) pillDismissed = false;
          settingVisible = nextSettingVisible;
        }
        renderPill();
        return res;
      }
      return null;
    }

    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.onChanged) {
      chrome.storage.onChanged.addListener((changes, areaName) => {
        if (areaName && areaName !== 'local') return;
        if (changes && typeof changes === 'object' && !Object.prototype.hasOwnProperty.call(changes, STORAGE_KEY_SALES) && !Object.prototype.hasOwnProperty.call(changes, STORAGE_KEY_SETTINGS)) {
          return;
        }
        void refresh().catch(() => {
          // Ignore if extension context was invalidated after reload
        });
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

  function extractTextExcluding(root, excludeSelector) {
    if (!root) return '';
    const BLOCK_TAGS = new Set(['TD', 'TH', 'TR', 'DIV', 'P', 'LI', 'ARTICLE', 'SECTION', 'H1', 'H2', 'H3', 'H4', 'BR']);
    const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'TEMPLATE', 'SVG', 'NOSCRIPT']);
    let usesRealDom = false;
    const collect = (node, parts) => {
      if (!node) return;
      if (node.nodeType === 3) {
        usesRealDom = true;
        if (node.nodeValue) parts.push(node.nodeValue);
        return;
      }
      if (node.nodeType === 1) {
        usesRealDom = true;
        const tag = String(node.tagName || '').toUpperCase();
        if (SKIP_TAGS.has(tag)) return;
        if (excludeSelector && typeof node.matches === 'function' && node.matches(excludeSelector)) {
          return;
        }
        const isBlock = BLOCK_TAGS.has(tag);
        if (isBlock) parts.push(' | ');
        if (node.childNodes && node.childNodes.length > 0) {
          for (const child of node.childNodes) collect(child, parts);
        }
        if (isBlock) parts.push(' | ');
        return;
      }
      // Minimal mock DOM support (no nodeType / childNodes)
      const tag = String(node.tagName || '').toUpperCase();
      if (SKIP_TAGS.has(tag)) return;
      if (excludeSelector && typeof node.matches === 'function' && node.matches(excludeSelector)) {
        return;
      }
      const isBlock = BLOCK_TAGS.has(tag);
      if (isBlock) parts.push(' | ');
      if (Array.isArray(node.children) && node.children.length > 0) {
        for (const child of node.children) collect(child, parts);
      } else if (node.textContent) {
        parts.push(node.textContent);
      }
      if (isBlock) parts.push(' | ');
    };
    const parts = [];
    if (root.childNodes && root.childNodes.length > 0) {
      usesRealDom = true;
      for (const child of root.childNodes) collect(child, parts);
    } else if (Array.isArray(root.children) && root.children.length > 0) {
      for (const child of root.children) collect(child, parts);
    } else if (root.textContent) {
      parts.push(root.textContent);
    }
    const smartJoin = (prev, next) => {
      if (!prev) return next;
      if (!next) return prev;
      if (next === ' | ' || prev.endsWith(' | ')) return prev + next;
      const last = prev[prev.length - 1];
      const first = next[0];
      if (/\s/.test(last) || /\s/.test(first)) return prev + next;
      if (/^[,.']/.test(next) || /[,.']$/.test(prev)) return prev + next;
      if (/\d$/.test(prev) && /^\d/.test(next)) return prev + next;
      if (/\d$/.test(prev) && /^(?:€|zł|zl|£|\$|EUR|PLN|GBP|CHF|USD|Kč|Ft|lei|лв)/i.test(next)) return prev + next;
      return prev + ' ' + next;
    };
    let joined = '';
    for (const part of parts) {
      if (!usesRealDom) {
        joined = !joined || part === ' | ' || joined.endsWith(' | ') || /^[,.]/.test(part.trim())
          ? joined + part
          : joined + ' ' + part;
      } else {
        joined = smartJoin(joined, part);
      }
    }
    return joined.replace(/\s+/g, ' ').replace(/(?:\s*\|\s*)+/g, ' | ').replace(/^\s*\|\s*|\s*\|\s*$/g, '').trim();
  }

  // Keep the calendar date shown by the marketplace, even across UTC midnight.
  const months = [
    'jan january januar jän jänner janv janvier januari ene enero gen gennaio sty styczen styczeń stycznia led ledna janviero janeiro',
    'feb february februar fev fév fevr févr fevrier février februari febrero febbr febbraio lut luty lutego úno února fevereiro',
    'mar march mär märz mrz mars marzo mrt maart marzec marca bře března março',
    'apr april avr avril abr abril kwi kwiecien kwiecień kwietnia dub dubna',
    'may mai maj maja mayo mag maggio mei kvě května',
    'jun june juni juin jun junio giu giugno cze czerwiec czerwca čvn června junho',
    'jul july juli juil juill juillet jul julio lug luglio lip lipiec lipca čvc července julho',
    'aug august aout août ago agosto augustus augusztus sie sierpien sierpień sierpnia srp srpna',
    'sep sept september set settembre septembre septiembre wrz wrzesien wrzesień wrzesnia września zář září setembro',
    'oct october okt oktober octob octobre octu octubre ott ottobre paz paź pazdziernik październik pazdziernika października říj října out outubro',
    'nov november novembr novembre noviem noviembre lis listopad listopada lis listopadu',
    'dec december dez dezember decemb déc décembre dic diciembre dicembre gru grudzien grudzień grudnia pro prosince dez dezembro'
  ].map(names => names.split(' '));

  const SALE_DATE_LABEL_SOURCE =
    '(?:^|[^\\p{L}\\p{N}])(?:data sprzedaży|data zamówienia|data zakupu|data transakcji|data opłacenia|sprzedano w dniu|sprzedano dnia|sprzedano|zamówiono|opłacono dnia|opłacono|verkaufsdatum|verkauft(?: am)?|bestelldatum|kaufdatum|gekauft am|bezahlt am|sold(?: on)?|date sold|sold date|sale date|order date|ordered on|purchase date|date paid|paid on|date de vente|date de commande|date d\'achat|pay[eé] le|vendu le|command[eé] le|fecha de venta|vendido el|data di vendita|venduto il|verkocht op|verkoopdatum|besteldatum)\\s*[:–-]?\\s*(?=\\d|[\\p{L}]+\\.?\\s+\\d|[\\p{L}]+\\.?,\\s+)';

  const TABLE_DATE_HEADER_RE =
    /(?:date sold|sold date|sale date|order date|purchase date|date paid|data sprzedaży|data zamówienia|data zakupu|data transakcji|sprzedano|verkaufsdatum|verkauft am|bestelldatum|kaufdatum|date de vente|date de commande|fecha de venta|data di vendita|verkoopdatum|besteldatum)/iu;

  function resolveMonthIndex(token) {
    const clean = String(token || '').toLowerCase().replace(/\.+$/, '');
    if (!clean) return 0;
    return months.findIndex((names) => names.includes(clean)) + 1;
  }

  function normalizeTwoDigitYear(yy) {
    const num = Number(yy);
    if (!Number.isInteger(num) || num < 20 || num > 39) return null;
    return String(2000 + num);
  }

  function validateIsoParts(year, month, day) {
    if (!year || !month || !day) return null;
    const date = [String(year), String(month).padStart(2, '0'), String(day).padStart(2, '0')].join('-');
    const parsed = new Date(date + 'T00:00:00Z');
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().startsWith(date) ? date : null;
  }

  function parseSaleDate(value, hostname = '') {
    const host =
      hostname ||
      (typeof window !== 'undefined' && window.location ? window.location.hostname : '') ||
      '';
    const isUsLocale = /(?:^|\.)ebay\.com$/i.test(host);
    let text = (value || '').trim().toLowerCase().replace(/\s+/g, ' ');
    if (!text) return null;
    // Strip optional weekday prefix (e.g. "Mon, Mar 15, 2026" or "Mo., 15.03.2026")
    text = text.replace(/^(?:mon|tue|wed|thu|fri|sat|sun|monday|tuesday|wednesday|thursday|friday|saturday|sunday|mo|di|mi|do|fr|sa|so|pon|wt|śr|sr|czw|pt|sob|nd|lun|mar|mer|jeu|ven|sam|dim)\.?,\s*/iu, '');
    // Normalize Spanish "15 de marzo de 2026" and French "1er janv. 2026"
    text = text.replace(/^(\d{1,2})\s+de\s+([\p{L}]+)\s+de\s+(\d{4})/u, '$1 $2 $3');
    text = text.replace(/^1er\s+/u, '1 ');

    const tail = '(?=$|[\\s,;.)|])';
    const iso = text.match(/^(\d{4})[-./](\d{1,2})[-./](\d{1,2})(?=t|[\s,;.)|]|$)/);
    const local = text.match(new RegExp(`^(\\d{1,2})[./-](\\d{1,2})[./-](\\d{4})(?:\\s*r\\.?)?${tail}`));
    const localShort = text.match(new RegExp(`^(\\d{1,2})[./-](\\d{1,2})[./-](\\d{2})(?:\\s*r\\.?)?${tail}`));
    const dashedNamed = text.match(new RegExp(`^(\\d{1,2})-([\\p{L}]+)\\.?-(\\d{4}|\\d{2})${tail}`, 'u'));
    const english = text.match(new RegExp(`^([\\p{L}]+)\\.?\\s+(\\d{1,2}),?\\s+(\\d{4}|\\d{2})${tail}`, 'u'));
    const named = text.match(new RegExp(`^(\\d{1,2})\\.?\\s+([\\p{L}]+)\\.?\\s+(\\d{4}|\\d{2})(?:\\s*r\\.?)?${tail}`, 'u'));
    let year, month, day;
    if (iso) {
      [, year, month, day] = iso;
    } else if (local) {
      if (isUsLocale && value.includes('/')) [, month, day, year] = local;
      else [, day, month, year] = local;
    } else if (dashedNamed) {
      [, day, , year] = dashedNamed;
      month = resolveMonthIndex(dashedNamed[2]);
      if (year.length === 2) {
        year = normalizeTwoDigitYear(year);
        if (!year) return null;
      }
    } else if (named) {
      [, day, , year] = named;
      month = resolveMonthIndex(named[2]);
      if (year.length === 2) {
        year = normalizeTwoDigitYear(year);
        if (!year) return null;
      }
    } else if (english) {
      [, , day, year] = english;
      month = resolveMonthIndex(english[1]);
      if (year.length === 2) {
        year = normalizeTwoDigitYear(year);
        if (!year) return null;
      }
    } else if (localShort) {
      if (isUsLocale && value.includes('/')) [, month, day, year] = localShort;
      else [, day, month, year] = localShort;
      year = normalizeTwoDigitYear(year);
      if (!year) return null;
    } else {
      return null;
    }
    return validateIsoParts(year, month, day);
  }

  function extractTableColumnDate(row) {
    if (!row || String(row.tagName || '').toUpperCase() !== 'TR') return null;
    if (typeof row.closest !== 'function') return null;
    const table = row.closest('table');
    if (!table || typeof table.querySelectorAll !== 'function') return null;
    const headerRows = Array.from(table.querySelectorAll('thead tr'));
    let headers = headerRows.length > 0
      ? Array.from(headerRows[headerRows.length - 1].querySelectorAll('th, td'))
      : [];
    if (headers.length === 0) {
      const firstThRow = Array.from(table.querySelectorAll('tr')).find((tr) =>
        tr.querySelectorAll && tr.querySelectorAll('th').length > 0
      );
      if (firstThRow) headers = Array.from(firstThRow.querySelectorAll('th, td'));
    }
    if (headers.length === 0) return null;

    const cells = Array.from(row.children || []).filter((el) => {
      const t = String(el.tagName || '').toUpperCase();
      return t === 'TD' || t === 'TH';
    });
    const headerGrid = [];
    for (const h of headers) {
      const span = Math.max(1, Number(h.colSpan || (typeof h.getAttribute === 'function' && h.getAttribute('colspan')) || 1));
      const hText = (h.textContent || '').replace(/\s+/g, ' ').trim();
      for (let s = 0; s < span; s += 1) headerGrid.push(hText);
    }

    let colIdx = 0;
    for (const cell of cells) {
      const span = Math.max(1, Number(cell.colSpan || (typeof cell.getAttribute === 'function' && cell.getAttribute('colspan')) || 1));
      const headerText = headerGrid[colIdx] || '';
      if (headerText && TABLE_DATE_HEADER_RE.test(headerText)) {
        const time = typeof cell.querySelector === 'function' ? cell.querySelector('time[datetime]') : null;
        const dtAttr = time ? time.getAttribute('datetime') : null;
        const visibleText = (cell.innerText || cell.textContent || '').replace(new RegExp(SALE_DATE_LABEL_SOURCE, 'giu'), '');
        const candidates = [
          typeof cell.getAttribute === 'function' && cell.getAttribute('data-sale-date'),
          typeof cell.getAttribute === 'function' && cell.getAttribute('data-sold-date'),
          typeof cell.getAttribute === 'function' && cell.getAttribute('data-order-date'),
          dtAttr && /Z$/i.test(dtAttr) ? visibleText : dtAttr,
          visibleText,
          dtAttr
        ];
        for (const cand of candidates) {
          if (!cand) continue;
          const parsed = parseSaleDate(cand);
          if (parsed) return parsed;
        }
      }
      colIdx += span;
    }
    return null;
  }

  function extractDateByLabel(text) {
    if (!text) return null;
    const re = new RegExp(SALE_DATE_LABEL_SOURCE, 'giu');
    let match;
    while ((match = re.exec(text)) !== null) {
      const parsed = parseSaleDate(text.slice(match.index + match[0].length));
      if (parsed) return parsed;
      if (match[0].length === 0) re.lastIndex += 1;
    }
    return null;
  }

  function extractSaleDate(row) {
    const field = row.querySelector(
      '[data-sale-date], [data-sold-date], [data-order-date], [data-testid*="order-date"], [data-test-id*="order-date"], [data-testid*="sold-date"], .order-date, .sold-date, .sale-date, .date-sold, [data-testid*="sale-date"], [data-test-id*="sold-date"], [itemprop="orderDate"]'
    );
    for (const node of [row, field]) {
      if (!node) continue;
      for (const attr of ['data-sale-date', 'data-sold-date', 'data-order-date']) {
        const value = node.getAttribute(attr);
        if (value) {
          const parsed = parseSaleDate(value);
          if (parsed) return parsed;
        }
      }
    }
    if (field) {
      const time = field.querySelector('time[datetime]') || field;
      const dtAttr = time.getAttribute('datetime');
      const contentAttr = field.getAttribute('content');
      const fieldText = field.innerText || field.textContent || '';
      const fromText = extractDateByLabel(fieldText) || parseSaleDate(fieldText);
      const fromDt = dtAttr ? parseSaleDate(dtAttr) : null;
      const fromContent = contentAttr ? parseSaleDate(contentAttr) : null;
      // Prefer visible local text when datetime is UTC Z-suffixed to prevent midnight year-boundary drift
      if (dtAttr && /Z$/i.test(dtAttr) && fromText) return fromText;
      if (fromDt) return fromDt;
      if (fromContent) return fromContent;
      if (fromText) return fromText;
    }
    const tableDate = extractTableColumnDate(row);
    if (tableDate) return tableDate;
    // A generic timestamp may refer to delivery, shipping or the last chat message.
    const text = row.innerText || row.textContent || '';
    return extractDateByLabel(text);
  }

  window.__DAC7_GUARD_WIDGET__ = Object.freeze({
    extractSaleDate,
    parseSaleDate,
    extractTextExcluding,
    buildAnonymizedDiagnostics,
    createWidget,
    parsePrice,
    extractPriceWithCurrency
  });
})();

/**
 * Core DAC7 / PStTG & § 23 EStG calculation rules.
 * Pure, dependency-free functions (fully unit-tested).
 */

export const DAC7_MAX_TRANSACTIONS = 30;
export const DAC7_MAX_REVENUE_EUR = 2000;
export const ESTG_PROFIT_EXEMPTION_EUR = 1000; // § 23 Abs. 3 Satz 5 EStG (seit 2024; 600 € bis 2023)
export const ESTG_PROFIT_EXEMPTION_PRE_2024_EUR = 600;
export const DEFAULT_WARNING_RATIO = 0.8; // 80% -> 24 Verkäufe / 1.600 €

export const PLATFORMS = {
  kleinanzeigen: {
    id: 'kleinanzeigen',
    name: 'Kleinanzeigen',
    color: '#86b817',
    defaultReportable: false,
    hint: 'Bei Kleinanzeigen sind i. d. R. nur „Sicher bezahlen“ / „Direkt kaufen“-Transaktionen DAC7-meldepflichtig.',
    hintEn: 'On Kleinanzeigen, usually only "Sicher bezahlen" / platform-paid sales count toward EU DAC7 limits.'
  },
  ebay: {
    id: 'ebay',
    name: 'eBay',
    color: '#e53238',
    defaultReportable: true,
    hint: 'eBay wickelt Zahlungen über das eigene System ab – alle Verkäufe zählen zur DAC7-Grenze. Das Scan-Widget erscheint unten rechts auf „Mein eBay → Verkauft“ oder im Verkäufer-Cockpit.',
    hintEn: 'eBay processes payments through its own system – all completed sales count toward the EU DAC7 limit (30 sales or > €2,000). The bottom-right Scan widget appears on My eBay → Sold and Seller Hub.'
  },
  vinted: {
    id: 'vinted',
    name: 'Vinted',
    color: '#007782',
    defaultReportable: true,
    hint: 'Verkäufe über das Vinted-System zählen zur DAC7-Grenze (30 Verkäufe oder > 2.000 €). Das Scan-Widget erscheint unten rechts unter „Meine Bestellungen → Verkauft“.',
    hintEn: 'Sales processed via Vinted count toward the EU DAC7 reporting limit (30 sales or > €2,000 per calendar year). The bottom-right Scan widget appears on Vinted → My Orders → Sold.'
  },
  willhaben: {
    id: 'willhaben',
    name: 'Willhaben',
    color: '#009fe3',
    defaultReportable: false,
    hint: 'Bei Willhaben (AT) zählen i. d. R. nur PayLivery-Transaktionen zur DPMG / DAC7-Meldegrenze.',
    hintEn: 'On Willhaben (AT), usually only PayLivery transactions count toward the EU DAC7 / DPMG reporting limit.'
  },
  leboncoin: {
    id: 'leboncoin',
    name: 'Leboncoin',
    color: '#ff6e14',
    defaultReportable: false,
    hint: 'Bei Leboncoin (FR) zählen Online-Zahlungen (Paiement sécurisé) zur EU-DAC7-Meldegrenze.',
    hintEn: 'On Leboncoin (FR), online payments (Paiement sécurisé) count toward EU DAC7 reporting.'
  },
  marktplaats: {
    id: 'marktplaats',
    name: 'Marktplaats',
    color: '#f59e0b',
    defaultReportable: false,
    hint: 'Bei Marktplaats (NL) & 2dehands (BE) zählen Plattform-Zahlungen zur EU-DAC7-Grenze.',
    hintEn: 'On Marktplaats (NL) & 2dehands (BE), platform payment requests count toward EU DAC7.'
  },
  wallapop: {
    id: 'wallapop',
    name: 'Wallapop',
    color: '#13c1ac',
    defaultReportable: true,
    hint: 'Wallapop-Shipping-Transaktionen zählen zur EU-DAC7-Meldegrenze.',
    hintEn: 'Wallapop Shipping transactions count toward the EU DAC7 reporting limit.'
  },
  subito: {
    id: 'subito',
    name: 'Subito.it',
    color: '#f9423a',
    defaultReportable: false,
    hint: 'Bei Subito.it (IT) zählen TuttoSubito-Transaktionen zur EU-DAC7-Meldegrenze.',
    hintEn: 'On Subito.it (IT), TuttoSubito transactions count toward the EU DAC7 reporting limit.'
  },
  etsy: {
    id: 'etsy',
    name: 'Etsy',
    color: '#f1641e',
    defaultReportable: true,
    hint: 'Alle Etsy-Bestellungen laufen über die Plattform und zählen zur EU-DAC7-Grenze.',
    hintEn: 'All Etsy orders are processed via the platform and count toward EU DAC7 limits.'
  },
  other: {
    id: 'other',
    name: 'Sonstige',
    nameEn: 'Other',
    color: '#6366f1',
    defaultReportable: true,
    hint: 'Weitere Plattformen (z. B. momox, rebuy, Vestiaire Collective, Depop, OLX).',
    hintEn: 'Other EU platforms (e.g. OLX, Allegro Lokalnie, Vestiaire Collective, Depop, rebuy).'
  }
};

export function getPlatformHint(platformId, lang = 'de') {
  const meta = PLATFORMS[platformId];
  if (!meta) return '';
  return lang === 'en' ? meta.hintEn || meta.hint : meta.hint;
}

export function getPlatformDisplayName(platformId, lang = 'de') {
  const meta = PLATFORMS[platformId];
  if (!meta) return platformId;
  return lang === 'en' && meta.nameEn ? meta.nameEn : meta.name;
}

export const PAYMENT_METHODS = {
  platform: {
    id: 'platform',
    label: 'Plattform-System / Sicher bezahlen',
    labelEn: 'Platform payment (DAC7)',
    reportable: true
  },
  cash: {
    id: 'cash',
    label: 'Barzahlung bei Abholung',
    labelEn: 'Cash pickup',
    reportable: false
  },
  paypal_friends: {
    id: 'paypal_friends',
    label: 'PayPal (privat)',
    labelEn: 'PayPal (private)',
    reportable: false
  },
  bank_transfer: {
    id: 'bank_transfer',
    label: 'Banküberweisung',
    labelEn: 'Bank transfer',
    reportable: false
  }
};

export function getPaymentMethodLabel(methodId, lang = 'de') {
  const meta = PAYMENT_METHODS[methodId];
  if (!meta) return methodId || '';
  return lang === 'en' && meta.labelEn ? meta.labelEn : meta.label;
}

/**
 * Parses EU price strings like "1.250,50 € VB", "1 250,50 €", "45 €", "19.99 EUR", "VB", "Zu verschenken", "Gratuit", "Free".
 * Returns a non-negative number (rounded to 2 decimals) or null if no numeric price exists.
 */
export function parseGermanPrice(input) {
  if (typeof input === 'number' && Number.isFinite(input) && input >= 0) {
    return Math.round(input * 100) / 100;
  }
  if (typeof input !== 'string') return null;

  const trimmed = input.trim();
  if (!trimmed) return null;
  if (/^(zu verschenken|gratuit|free|gratis)$/i.test(trimmed) || /zu verschenken/i.test(trimmed)) {
    return 0;
  }
  if (/^[-−]\s*\d/.test(trimmed)) return null;

  // 1. Always normalize NBSP / narrow-NBSP thousand separators (FR/PL/SE: "1\u00a0250,50 €")
  let normalized = trimmed.replace(
    /(^|[^\d])(\d{1,3})((?:[\u00a0\u202f]\d{3})+)(?=[^\d]|$)/g,
    (_m, prefix, first, rest) => `${prefix}${first}${rest.replace(/[\u00a0\u202f]+/g, '')}`
  );
  // 2. Only collapse ASCII-space thousand separators when preceded by start or explicit delimiter/currency
  normalized = normalized.replace(
    /(^|[•|([;,\n\r]\s*|(?:€|EUR|£|GBP|US\$|\$|USD|CHF|zł|zl|PLN)\s*)(\d{1,3})((?: \d{3})+)(?=[^\d]|$)/gi,
    (_m, prefix, first, rest) => `${prefix}${first}${rest.replace(/ +/g, '')}`
  );

  // Match English (1,250.50 / 1,200), European (1.250,50 / 1.200 / 12,50), or plain decimals (19.99)
  const match = normalized.match(
    /(\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d{1,3}(?:\.\d{3})+,\d{1,2}|\d+,\d{1,2}|\d{1,3}(?:\.\d{3})+|\d+(?:\.\d{1,2})?)/
  );
  if (!match) return null;
  if (match.index > 0 && /[-−]/.test(normalized[match.index - 1])) return null;

  let token = match[1];
  if (/^\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?$/.test(token)) {
    // English format: 1,250.50 -> 1250.50, 1,200 -> 1200
    token = token.replace(/,/g, '');
  } else if (token.includes(',')) {
    // European format: 1.234,56 -> 1234.56
    token = token.replace(/\./g, '').replace(',', '.');
  } else if (/^\d{1,3}(\.\d{3})+$/.test(token)) {
    // Thousand dots without decimals: 1.200 -> 1200
    token = token.replace(/\./g, '');
  }

  const value = Number.parseFloat(token);
  if (!Number.isFinite(value) || value < 0) return null;
  return Math.round(value * 100) / 100;
}

/**
 * Determines whether a sale counts toward DAC7 / PStTG platform reporting.
 */
export function isSaleReportable(sale) {
  if (!sale || typeof sale !== 'object') return true;
  if (typeof sale.reportable === 'boolean') return sale.reportable;
  const method =
    typeof sale.paymentMethod === 'string' &&
    Object.prototype.hasOwnProperty.call(PAYMENT_METHODS, sale.paymentMethod)
      ? PAYMENT_METHODS[sale.paymentMethod]
      : null;
  if (method) return method.reportable;
  const platform =
    typeof sale.platform === 'string' &&
    Object.prototype.hasOwnProperty.call(PLATFORMS, sale.platform)
      ? PLATFORMS[sale.platform]
      : null;
  return platform ? platform.defaultReportable : true;
}

/**
 * Filters sales for a given calendar year (YYYY).
 */
export function filterSalesByYear(sales, year) {
  const targetYear = Number(year);
  return (sales || []).filter((sale) => {
    if (!sale || !sale.date) return false;
    const saleYear = Number(String(sale.date).slice(0, 4));
    return saleYear === targetYear;
  });
}

export function clampWarningRatio(ratio) {
  const num = Number(ratio);
  if (!Number.isFinite(num)) return DEFAULT_WARNING_RATIO;
  return Math.min(0.99, Math.max(0.5, num));
}

/**
 * Calculates DAC7 / PStTG statistics for a specific platform and calendar year.
 */
export function calculatePlatformStats(sales, year, platformId, warningRatio = DEFAULT_WARNING_RATIO) {
  const safeWarnRatio = clampWarningRatio(warningRatio);
  const yearSales = filterSalesByYear(sales, year).filter((s) => s.platform === platformId);

  let reportableCount = 0;
  let reportableRevenueCents = 0;
  let nonReportableCount = 0;
  let nonReportableRevenueCents = 0;

  for (const sale of yearSales) {
    const raw = Number(sale.sellPrice);
    const cents = Number.isFinite(raw) && raw > 0 ? Math.round(raw * 100) : 0;
    if (isSaleReportable(sale)) {
      reportableCount += 1;
      reportableRevenueCents += cents;
    } else {
      nonReportableCount += 1;
      nonReportableRevenueCents += cents;
    }
  }

  const reportableRevenue = reportableRevenueCents / 100;
  const nonReportableRevenue = nonReportableRevenueCents / 100;

  const txRatio = reportableCount / DAC7_MAX_TRANSACTIONS;
  const revenueRatio = reportableRevenueCents / (DAC7_MAX_REVENUE_EUR * 100);
  const maxRatio = Math.max(txRatio, revenueRatio);

  let status = 'ok';
  // PStTG § 4 Abs. 5 Satz 4 Nr. 1: >= 30 Transaktionen ODER > 2.000 € Vergütung
  if (reportableCount >= DAC7_MAX_TRANSACTIONS || reportableRevenueCents > DAC7_MAX_REVENUE_EUR * 100) {
    status = 'exceeded';
  } else if (maxRatio >= safeWarnRatio) {
    status = 'warning';
  }

  return {
    platform: platformId,
    year: Number(year),
    reportableCount,
    reportableRevenue,
    nonReportableCount,
    nonReportableRevenue,
    totalCount: reportableCount + nonReportableCount,
    totalRevenue: (reportableRevenueCents + nonReportableRevenueCents) / 100,
    txProgressPct: Math.min(100, Math.round(txRatio * 100)),
    revenueProgressPct: Math.min(100, Math.round(revenueRatio * 100)),
    remainingTx: Math.max(0, DAC7_MAX_TRANSACTIONS - reportableCount),
    remainingRevenue: Math.max(0, (DAC7_MAX_REVENUE_EUR * 100 - reportableRevenueCents) / 100),
    status
  };
}

/**
 * Calculates § 23 EStG (private Veräußerungsgeschäfte) profit summary across ALL platforms for a year.
 * Everyday household items held > 1 year or sold at a loss are normally tax-free.
 * Items with known buyPrice where heldUnderOneYear === true and (sellPrice - buyPrice) > 0 count toward the 1.000 € Freigrenze.
 */
export function calculateTaxSummary(sales, year, warningRatio = DEFAULT_WARNING_RATIO) {
  const safeWarnRatio = clampWarningRatio(warningRatio);
  const numericYear = Number(year);
  const exemptionLimit = numericYear <= 2023 ? ESTG_PROFIT_EXEMPTION_PRE_2024_EUR : ESTG_PROFIT_EXEMPTION_EUR;
  const exemptionLimitCents = exemptionLimit * 100;
  const yearSales = filterSalesByYear(sales, numericYear);

  let totalRevenueCents = 0;
  let totalKnownCostCents = 0;
  let netProfitLossCents = 0;
  let shortTermNetCents = 0;
  let itemsWithCost = 0;

  for (const sale of yearSales) {
    const rawSell = Number(sale.sellPrice);
    const sellCents = Number.isFinite(rawSell) && rawSell > 0 ? Math.round(rawSell * 100) : 0;
    totalRevenueCents += sellCents;

    if (sale.buyPrice !== null && sale.buyPrice !== undefined && sale.buyPrice !== '') {
      const rawBuy = Number(sale.buyPrice);
      if (Number.isFinite(rawBuy) && rawBuy >= 0) {
        const buyCents = Math.round(rawBuy * 100);
        itemsWithCost += 1;
        totalKnownCostCents += buyCents;
        const diffCents = sellCents - buyCents;
        netProfitLossCents += diffCents;

        // § 23 Abs. 3 EStG: Verluste aus privaten Veräußerungsgeschäften (< 1 Jahr, Nicht-Alltagsgegenstände)
        // können im selben Kalenderjahr mit Gewinnen verrechnet werden.
        if (sale.heldUnderOneYear && !sale.isEverydayItem) {
          shortTermNetCents += diffCents;
        }
      }
    }
  }

  const taxableShortTermProfitCents = Math.max(0, shortTermNetCents);
  const totalRevenue = totalRevenueCents / 100;
  const totalKnownCost = totalKnownCostCents / 100;
  const netProfitLoss = netProfitLossCents / 100;
  const taxableShortTermProfit = taxableShortTermProfitCents / 100;

  const profitRatio = taxableShortTermProfitCents / exemptionLimitCents;
  let status = 'ok';
  if (taxableShortTermProfitCents >= exemptionLimitCents) {
    status = 'exceeded';
  } else if (profitRatio >= safeWarnRatio) {
    status = 'warning';
  }

  return {
    year: numericYear,
    totalSalesCount: yearSales.length,
    totalRevenue,
    totalKnownCost,
    netProfitLoss,
    taxableShortTermProfit,
    itemsWithCost,
    exemptionLimit,
    profitProgressPct: Math.min(100, Math.round(profitRatio * 100)),
    remainingExemption: Math.max(0, (exemptionLimitCents - taxableShortTermProfitCents) / 100),
    status
  };
}

const EUR_INT_FMT = new Intl.NumberFormat('de-DE', {
  style: 'currency',
  currency: 'EUR',
  minimumFractionDigits: 0,
  maximumFractionDigits: 0
});

const EUR_DEC_FMT = new Intl.NumberFormat('de-DE', {
  style: 'currency',
  currency: 'EUR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
});

/**
 * Formats EUR currency in German locale.
 */
export function formatEur(amount) {
  const raw = Number(amount);
  const rounded = Number.isFinite(raw) ? Math.round(raw * 100) / 100 : 0;
  const safe = Object.is(rounded, -0) ? 0 : rounded;
  return safe % 1 === 0 ? EUR_INT_FMT.format(safe) : EUR_DEC_FMT.format(safe);
}

/**
 * Returns today's date as YYYY-MM-DD in local time.
 */
export function getTodayIso() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Computes the worst status across all platforms for the browser extension badge.
 */
export function computeOverallBadge(sales, year, warningRatio = DEFAULT_WARNING_RATIO) {
  const platformIds = Object.keys(PLATFORMS);
  let worstStatus = 'ok';
  let maxPct = 0;

  for (const pid of platformIds) {
    const stats = calculatePlatformStats(sales, year, pid, warningRatio);
    const pct = Math.max(stats.txProgressPct, stats.revenueProgressPct);
    if (pct > maxPct) maxPct = pct;
    if (stats.status === 'exceeded') {
      worstStatus = 'exceeded';
    } else if (stats.status === 'warning' && worstStatus !== 'exceeded') {
      worstStatus = 'warning';
    }
  }

  if (worstStatus === 'exceeded') {
    return { text: 'DAC7', color: '#dc2626', status: 'exceeded' };
  }
  if (worstStatus === 'warning') {
    return { text: `${Math.min(99, maxPct)}%`, color: '#d97706', status: 'warning' };
  }
  return { text: '', color: '#16a34a', status: 'ok' };
}

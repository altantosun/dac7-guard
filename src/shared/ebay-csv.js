/**
 * Official eBay Seller Hub Orders CSV importer.
 * Zero-dependency RFC 4180 parser supporting DE, EN (UK/US/IE), PL, FR, ES, IT, and NL headers.
 */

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

const MONTHS = [
  'jan january januar jän jänner janv janvier januari ene enero gen gennaio sty styczen styczeń stycznia',
  'feb february februar fev fév fevr févr fevrier février febrero febbr febbraio lut luty lutego',
  'mar march mär märz mrz mars marzo mrt maart marzec marca',
  'apr april avr avril abr abril kwi kwiecien kwiecień kwietnia',
  'may mai maj maja mayo mag maggio mei',
  'jun june juni juin jun junio giu giugno cze czerwiec czerwca',
  'jul july juli juil juillet jul julio lug luglio lip lipiec lipca',
  'aug august aout août ago agosto augusztus sie sierpien sierpień sierpnia',
  'sep sept september set settembre septembre septiembre wrz wrzesien wrzesień wrzesnia września',
  'oct october okt oktober octob octobre octu octubre ott ottobre paz paź pazdziernik październik pazdziernika października',
  'nov november novembr novembre noviem noviembre lis listopad listopada',
  'dec december dez dezember decemb déc décembre dic diciembre dicembre gru grudzien grudzień grudnia'
].map((row) => row.split(' '));

const HEADER_ALIASES = {
  orderId: [
    'order number',
    'sales record number',
    'bestellnummer',
    'verkaufsprotokollnummer',
    'numer zamówienia',
    'numéro de commande',
    'número de pedido',
    'numero dell\'ordine',
    'numero ordine',
    'bestelnummer'
  ],
  title: [
    'item title',
    'artikelbezeichnung',
    'tytuł oferty',
    'tytuł przedmiotu',
    'titre de l\'objet',
    'título del artículo',
    'titolo dell\'oggetto',
    'objecttitel'
  ],
  saleDate: [
    'sale date',
    'paid on date',
    'date sold',
    'verkaufsdatum',
    'zahlungsdatum',
    'bezahlt am',
    'data sprzedaży',
    'data opłacenia',
    'date de vente',
    'fecha de venta',
    'data di vendita',
    'verkoopdatum'
  ],
  price: [
    'total price',
    'sold for',
    'gesamtpreis',
    'verkaufspreis',
    'cena całkowita',
    'kwota sprzedaży',
    'prix total',
    'precio total',
    'prezzo totale',
    'totaalprijs'
  ],
  currency: [
    'currency',
    'währung',
    'waluta',
    'devise',
    'moneda',
    'valuta'
  ],
  status: [
    'cancel status',
    'order status',
    'stornierungsstatus',
    'bestellstatus',
    'status zamówienia',
    'status anulowania',
    'statut de la commande',
    'estado del pedido',
    'stato dell\'ordine',
    'bestelstatus'
  ]
};

const CANCELLED_RE =
  /(?:^|[^\p{L}\p{N}])(?:cancelled|canceled|cancel|refunded|refund|unpaid|not paid|awaiting payment|storniert\p{L}*|abgebrochen|zur[üu]ckerstatt\p{L}*|erstattet|unbezahlt|anulowan\p{L}*|zwrot\p{L}*|zwr[oó]con\p{L}*|nieop[łl]acon\p{L}*|annul[eé]\p{L}*|rembours[eé]\p{L}*|cancelad[oa]s?|annullat[oaie]|geannuleerd|terugbetaald)(?=$|[^\p{L}\p{N}])/iu;

const SUMMARY_ROW_RE = /^(?:total|gesamt|suma|record\(s\)\s+downloaded|\d+\s+record)/i;

function detectDelimiter(lines) {
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const commas = (trimmed.match(/,/g) || []).length;
    const semis = (trimmed.match(/;/g) || []).length;
    if (commas >= 3 || semis >= 3) {
      return semis > commas ? ';' : ',';
    }
  }
  return ',';
}

function parseRfc4180Rows(text, delimiter) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  let i = 0;
  const len = text.length;

  while (i < len) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < len && text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i += 1;
        continue;
      }
      field += ch;
      i += 1;
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
      i += 1;
    } else if (ch === delimiter) {
      row.push(field);
      field = '';
      i += 1;
    } else if (ch === '\r') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      i += i + 1 < len && text[i + 1] === '\n' ? 2 : 1;
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      i += 1;
    } else {
      field += ch;
      i += 1;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function normalizeHeader(h) {
  return String(h || '').replace(/\s+/g, ' ').trim().toLowerCase();
}

function findHeaderRow(rows) {
  for (let i = 0; i < Math.min(rows.length, 25); i += 1) {
    const normalized = rows[i].map(normalizeHeader);
    const map = {};
    for (const [key, aliases] of Object.entries(HEADER_ALIASES)) {
      const idx = normalized.findIndex((cell) => aliases.includes(cell));
      if (idx !== -1) map[key] = idx;
    }
    if (map.orderId !== undefined && map.price !== undefined && map.saleDate !== undefined) {
      return { headerIdx: i, map, rawHeaders: normalized };
    }
  }
  return null;
}

function resolveMonth(token) {
  const clean = String(token || '').toLowerCase().replace(/\.+$/, '');
  return MONTHS.findIndex((group) => group.includes(clean)) + 1;
}

function normalizeTwoDigitYear(yy) {
  const n = Number(yy);
  if (!Number.isInteger(n) || n < 20 || n > 39) return null;
  return String(2000 + n);
}

function validIso(y, m, d) {
  if (!y || !m || !d) return null;
  const iso = `${String(y)}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const dt = new Date(`${iso}T00:00:00Z`);
  return Number.isFinite(dt.getTime()) && dt.toISOString().startsWith(iso) ? iso : null;
}

function parseCsvDate(raw, { isUs = false } = {}) {
  const text = String(raw || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (!text) return null;
  const tail = '(?=$|[\\s,;])';

  let m = text.match(/^(\d{4})[-./](\d{1,2})[-./](\d{1,2})(?=t|[\s,;]|$)/);
  if (m) return validIso(m[1], m[2], m[3]);

  // US Seller Hub dashed named: "Mar-15-26" / "Mar-15-2026"
  m = text.match(new RegExp(`^([\\p{L}]+)\\.?-(\\d{1,2})-(\\d{4}|\\d{2})${tail}`, 'u'));
  if (m) {
    const year = m[3].length === 2 ? normalizeTwoDigitYear(m[3]) : m[3];
    return validIso(year, resolveMonth(m[1]), m[2]);
  }

  // EU/UK dashed named: "15-Mar-26" / "15-Mrz.-26"
  m = text.match(new RegExp(`^(\\d{1,2})-([\\p{L}]+)\\.?-(\\d{4}|\\d{2})${tail}`, 'u'));
  if (m) {
    const year = m[3].length === 2 ? normalizeTwoDigitYear(m[3]) : m[3];
    return validIso(year, resolveMonth(m[2]), m[1]);
  }

  // English named: "Mar 15, 2026" / "Mar 15, 26"
  m = text.match(new RegExp(`^([\\p{L}]+)\\.?\\s+(\\d{1,2}),?\\s+(\\d{4}|\\d{2})${tail}`, 'u'));
  if (m) {
    const year = m[3].length === 2 ? normalizeTwoDigitYear(m[3]) : m[3];
    return validIso(year, resolveMonth(m[1]), m[2]);
  }

  // EU named: "15 mar 2026" / "15. Mrz. 2026" / "14 paź 2026 r."
  m = text.match(new RegExp(`^(\\d{1,2})\\.?\\s+([\\p{L}]+)\\.?\\s+(\\d{4}|\\d{2})(?:\\s*r\\.?)?${tail}`, 'u'));
  if (m) {
    const year = m[3].length === 2 ? normalizeTwoDigitYear(m[3]) : m[3];
    return validIso(year, resolveMonth(m[2]), m[1]);
  }

  // Numeric: DD.MM.YYYY / DD/MM/YYYY / MM/DD/YYYY (US)
  m = text.match(new RegExp(`^(\\d{1,2})[./-](\\d{1,2})[./-](\\d{4}|\\d{2})(?:\\s*r\\.?)?${tail}`));
  if (m) {
    const year = m[3].length === 2 ? normalizeTwoDigitYear(m[3]) : m[3];
    if (isUs && text.includes('/')) return validIso(year, m[1], m[2]);
    return validIso(year, m[2], m[1]);
  }

  return null;
}

function normalizeCurrency(raw, fallback = 'EUR') {
  const s = String(raw || '').trim().toLowerCase().replace(/\.+$/, '');
  if (!s) return fallback;
  if (s === '€' || s === 'eur') return 'EUR';
  if (s === 'zł' || s === 'zl' || s === 'pln') return 'PLN';
  if (s === 'kč' || s === 'kc' || s === 'czk') return 'CZK';
  if (s === 'ft' || s === 'huf') return 'HUF';
  if (s === 'lei' || s === 'ron') return 'RON';
  if (s === 'лв' || s === 'bgn') return 'BGN';
  if (s === '£' || s === 'gbp') return 'GBP';
  if (s === 'chf') return 'CHF';
  if (s === '$' || s === 'us$' || s === 'usd') return 'USD';
  if (s === 'sek') return 'SEK';
  if (s === 'dkk') return 'DKK';
  return fallback;
}

function parseCsvPrice(rawPrice, rawCurrency) {
  const str = String(rawPrice || '').trim();
  if (!str || /^[-−]/.test(str)) return null;

  let inlineCur = '';
  const curMatch = str.match(/(€|EUR|zł|zl|PLN|Kč|Kc|CZK|HUF|Ft|lei|RON|лв\.?|BGN|£|GBP|CHF|SEK|DKK|US\$|USD|\$)/iu);
  if (curMatch) inlineCur = curMatch[1];

  const cleaned = str
    .replace(/[\u00a0\u202f]/g, '')
    .replace(/(€|EUR|zł|zl|PLN|Kč|Kc|CZK|HUF|Ft|lei|RON|лв\.?|BGN|£|GBP|CHF|SEK|DKK|US\$|USD|\$)/giu, '')
    .replace(/\s+/g, '')
    .trim();

  const numMatch = cleaned.match(/^(\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d{1,3}(?:\.\d{3})+,\d{1,2}|\d+,\d{1,2}|\d{1,3}(?:\.\d{3})+|\d+(?:\.\d{1,2})?)$/);
  if (!numMatch) return null;

  let token = numMatch[1];
  if (/^\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?$/.test(token)) token = token.replace(/,/g, '');
  else if (token.includes(',')) token = token.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(token)) token = token.replace(/\./g, '');

  const originalAmount = Number.parseFloat(token);
  if (!Number.isFinite(originalAmount) || originalAmount < 0 || originalAmount > 10000000) return null;

  const currency = normalizeCurrency(rawCurrency || inlineCur, 'EUR');
  const rate = CURRENCY_TO_EUR[currency] || 1;
  const eurAmount = Math.round(originalAmount * rate * 100 + 1e-9) / 100;
  const convertedNote =
    currency !== 'EUR'
      ? `Orig: ${originalAmount.toFixed(2)} ${currency} (~${eurAmount.toFixed(2)} EUR ref. rate)`
      : '';
  return { eurAmount, originalAmount, currency, convertedNote };
}

/**
 * Parses an official eBay Seller Hub orders CSV export into normalized DAC7 Guard sale objects.
 * Returns { sales, skipped }.
 */
export function parseEbayOrdersCsv(csvText) {
  if (typeof csvText !== 'string' || !csvText.trim()) {
    throw new Error('Empty or invalid CSV file.');
  }
  const clean = csvText.replace(/^\uFEFF/, '');
  const delimiter = detectDelimiter(clean.split(/\r?\n/));
  const rows = parseRfc4180Rows(clean, delimiter);
  const found = findHeaderRow(rows);
  if (!found) {
    throw new Error('Recognized eBay Seller Hub CSV headers not found (need Order Number, Sale Date, Total Price/Sold For).');
  }

  const { headerIdx, map, rawHeaders } = found;
  const hasUsHeaders = rawHeaders.includes('sold for') || rawHeaders.includes('sales record number');
  const byOrderId = new Map();
  let skipped = 0;

  for (let i = headerIdx + 1; i < rows.length; i += 1) {
    const r = rows[i];
    if (!r || r.every((c) => !String(c || '').trim())) continue;

    const firstCell = String(r[0] || '').trim();
    if (SUMMARY_ROW_RE.test(firstCell)) continue;

    const orderId = String(r[map.orderId] || '').trim();
    if (!orderId || orderId.length > 100 || SUMMARY_ROW_RE.test(orderId)) {
      skipped += 1;
      continue;
    }

    const status = map.status !== undefined ? String(r[map.status] || '').trim() : '';
    if (status && CANCELLED_RE.test(status)) {
      skipped += 1;
      continue;
    }

    const rawTitle = map.title !== undefined ? String(r[map.title] || '').trim() : '';
    const rawDate = String(r[map.saleDate] || '').trim();
    const rawPrice = String(r[map.price] || '').trim();
    const rawCurrency = map.currency !== undefined ? String(r[map.currency] || '').trim() : '';

    const priceInfo = parseCsvPrice(rawPrice, rawCurrency);
    const isUs = hasUsHeaders || (priceInfo && priceInfo.currency === 'USD');
    const date = parseCsvDate(rawDate, { isUs });

    if (!priceInfo || !date) {
      skipped += 1;
      continue;
    }

    const existing = byOrderId.get(orderId);
    if (existing) {
      // Multi-line order: prefer the row with the largest total price and keep a non-empty title
      if (!existing.title && rawTitle) existing.title = rawTitle.slice(0, 180);
      if (priceInfo.eurAmount > existing.sellPrice) {
        existing.sellPrice = priceInfo.eurAmount;
        existing.note = priceInfo.convertedNote
          ? `Imported from eBay Seller Hub CSV • ${priceInfo.convertedNote}`
          : 'Imported from eBay Seller Hub CSV';
      }
      continue;
    }

    byOrderId.set(orderId, {
      platform: 'ebay',
      externalId: orderId,
      title: (rawTitle || `eBay Order ${orderId}`).slice(0, 180),
      date,
      sellPrice: priceInfo.eurAmount,
      paymentMethod: 'platform',
      reportable: true,
      isEverydayItem: true,
      heldUnderOneYear: false,
      scanReviewed: true,
      note: priceInfo.convertedNote
        ? `Imported from eBay Seller Hub CSV • ${priceInfo.convertedNote}`
        : 'Imported from eBay Seller Hub CSV'
    });
  }

  return {
    sales: Array.from(byOrderId.values()),
    skipped
  };
}

/**
 * Lightweight zero-dependency i18n helper (DE + EN).
 * Defaults to browser language (German for de-*, English otherwise), overridable in settings.
 */

export const SUPPORTED_LANGS = ['de', 'en'];

export function detectLocale(preferred = 'auto') {
  if (preferred === 'de' || preferred === 'en') return preferred;
  const navLang =
    (typeof chrome !== 'undefined' && chrome.i18n && typeof chrome.i18n.getUILanguage === 'function'
      ? chrome.i18n.getUILanguage()
      : typeof navigator !== 'undefined'
        ? navigator.language
        : 'de') || 'de';
  return navLang.toLowerCase().startsWith('de') ? 'de' : 'en';
}

export const MESSAGES = {
  de: {
    subtitle: 'EU DAC7 & § 23 EStG Tracker',
    dashSubtitle: 'Privater Verkaufs-, EU-DAC7- & § 23 EStG-Tracker (100 % lokal)',
    underLimit: 'Unter Grenze',
    warning: 'Achtung (>80 %)',
    exceeded: 'Meldegrenze erreicht',
    okShort: 'OK',
    warnShort: 'Achtung',
    reportableSales: 'Meldepflichtige Verkäufe',
    reportableRevenue: 'Meldepflichtiger Umsatz',
    estgTitle: '§ 23 EStG Kurzfrist-Gewinn (alle Plattformen)',
    estgHint: 'Nur relevant bei Gewinn innerhalb von 12 Monaten für Nicht-Alltagsgegenstände.',
    quickAddBtn: '+ Verkauf schnell erfassen',
    cancel: 'Abbrechen',
    save: 'Speichern',
    saveSale: 'Verkauf speichern',
    saveChanges: 'Änderungen speichern',
    recentSales: 'Letzte Verkäufe',
    csvExport: 'CSV Export',
    pdfPrint: 'PDF / Drucken',
    footerPrivacy: '100 % lokal gespeichert • Keine Steuerberatung',
    dashGuide: 'Dashboard & Guide',
    noSalesYet: 'Noch keine Verkäufe für diese Auswahl erfasst.',
    allPlatforms: 'Alle Plattformen',
    settingsSaved: 'Einstellungen gespeichert.',
    languageLabel: 'Sprache / Language',
    totalRevLabel: 'Gesamtumsatz (alle Plattformen)',
    netProfitLabel: 'Saldo (VK − bekannter EK)',
    shortTermLabel: '§ 23 EStG Kurzfrist-Gewinn (< 1 Jahr)',
    recordedSales: 'Erfasste Verkäufe',
    settingsTitle: 'Einstellungen',
    warnThresholdLabel: 'Warnschwelle für Ampel & Badge (%)',
    showPillLabel: 'Status-Leiste (Floating Pill) auf Marktplätzen anzeigen',
    captureDeleteLabel: 'Beim Löschen einer Kleinanzeigen-Anzeige fragen, ob sie verkauft wurde',
    jsonBackupBtn: 'JSON Backup speichern',
    jsonImportBtn: 'JSON importieren',
    clearAllBtn: 'Alle Daten löschen',
    salesDac7: 'Verkäufe (DAC7)',
    revenueDac7: 'Umsatz (DAC7)',
    yes: 'Ja',
    no: 'Nein',
    pmPlatformShort: 'Sicher bezahlen / Plattform',
    pmCashShort: 'Barzahlung (privat)',
    pmPaypalShort: 'PayPal (privat)',
    pmBankShort: 'Überweisung (privat)',
    everydayShort: 'Gebrauchter Alltagsgegenstand / Hausrat',
    shortTermShort: 'Weniger als 1 Jahr besessen',
    titlePlaceholder: 'Artikel (z. B. Nintendo Switch)',
    sellPricePlaceholder: 'Verkaufspreis (€)',
    buyPricePlaceholder: 'EK damals (€, opt.)',
    privateLabel: 'Privat',
    deleteItemTitle: 'Eintrag löschen',
    searchPlaceholder: 'Artikel oder Notiz suchen…',
    addBtnShort: '+ Verkauf',
    colDate: 'Datum',
    colPlatform: 'Plattform',
    colItemNote: 'Artikel & Notiz',
    colSale: 'Verkauf',
    colBuyPrice: 'EK damals',
    colProfitLoss: 'Gewinn/Verlust',
    formPlatform: 'Plattform',
    formTitle: 'Artikelbezeichnung',
    formDate: 'Datum',
    formSellPrice: 'Verkaufspreis (€)',
    formBuyPrice: 'Einkaufspreis damals (€)',
    formPayment: 'Zahlungsart',
    formNote: 'Notiz / Nachweis-Hinweis',
    formNotePlaceholder: 'z. B. Privatbesitz, 2021 neu gekauft',
    formTitlePlaceholder: 'z. B. Sony WH-1000XM4',
    optionalPlaceholder: 'optional',
    guideTitle: 'Kurzguide: EU DAC7 (PStTG) & § 23 EStG',
    guidePoint1:
      'Meldegrenze (EU DAC7 / PStTG): Plattformen melden dich ans Finanzamt, wenn du pro Kalenderjahr & Plattform mindestens 30 Verkäufe ODER über 2.000 € Umsatz erreichst.',
    guidePoint2:
      'Kleinanzeigen / lokale Marktplätze: In der Regel zählen nur Transaktionen über das interne Zahlungssystem („Sicher bezahlen“). Barzahlung oder private Überweisung werden nicht gemeldet.',
    guidePoint3:
      'Meldung ≠ Steuer: Gebrauchter privater Hausrat (Kleidung, Möbel, alte Technik), den du unter dem ursprünglichen Kaufpreis verkaufst, ist steuerfrei – auch oberhalb der Meldegrenze.',
    guidePoint4:
      'Kurzfrist-Gewinn (§ 23 EStG): Nur bei Nicht-Alltagsgegenständen, die innerhalb von 12 Monaten mit Gewinn weiterverkauft werden, gilt in Deutschland die 1.000-€-Freigrenze.',
    guideDisclaimer:
      'Hinweis: DAC7 Guard ist ein privates Open-Source-Hilfstool und ersetzt keine steuerliche Beratung. Alle Daten bleiben ausschließlich lokal in deinem Browser.',
    backupDownloaded: 'JSON-Backup heruntergeladen.',
    fileTooLarge: 'Datei ist größer als 5 MB.',
    clearAllConfirm: 'Wirklich alle gespeicherten Verkäufe unwiderruflich löschen?',
    allDataCleared: 'Alle lokalen Daten gelöscht.',
    pillDisabledText: 'Die Status-Leiste auf Marktplätzen ist deaktiviert.',
    enablePillBtn: 'Aktivieren',
    ebayCsvImportBtn: 'eBay CSV importieren'
  },
  en: {
    subtitle: 'EU DAC7 & Private Resale Tracker',
    dashSubtitle: 'Private Sales & EU DAC7 Limit Tracker (100% local)',
    underLimit: 'Under limit',
    warning: 'Warning (>80%)',
    exceeded: 'Reporting limit reached',
    okShort: 'OK',
    warnShort: 'Warning',
    reportableSales: 'Reportable sales',
    reportableRevenue: 'Reportable revenue',
    estgTitle: 'Short-term taxable profit (all platforms)',
    estgHint: 'Applies to short-term (< 12 months) gains on non-everyday items (e.g. Germany § 23 EStG €1,000).',
    quickAddBtn: '+ Quick add sale',
    cancel: 'Cancel',
    save: 'Save',
    saveSale: 'Save sale',
    saveChanges: 'Save changes',
    recentSales: 'Recent sales',
    csvExport: 'CSV Export',
    pdfPrint: 'PDF / Print',
    footerPrivacy: '100% local storage • Not tax advice',
    dashGuide: 'Dashboard & Guide',
    noSalesYet: 'No sales recorded for this selection yet.',
    allPlatforms: 'All platforms',
    settingsSaved: 'Settings saved.',
    languageLabel: 'Language / Sprache',
    totalRevLabel: 'Total revenue (all platforms)',
    netProfitLabel: 'Net balance (sale − known cost)',
    shortTermLabel: 'Short-term taxable profit (< 1 year)',
    recordedSales: 'Recorded sales',
    settingsTitle: 'Settings',
    warnThresholdLabel: 'Warning threshold for traffic light & badge (%)',
    showPillLabel: 'Show floating status pill on supported marketplaces',
    captureDeleteLabel: 'Ask when deleting a Kleinanzeigen ad if it was sold',
    jsonBackupBtn: 'Save JSON backup',
    jsonImportBtn: 'Import JSON',
    clearAllBtn: 'Delete all data',
    salesDac7: 'Sales (DAC7)',
    revenueDac7: 'Revenue (DAC7)',
    yes: 'Yes',
    no: 'No',
    pmPlatformShort: 'Platform payment (DAC7)',
    pmCashShort: 'Cash pickup (private)',
    pmPaypalShort: 'PayPal (private)',
    pmBankShort: 'Bank transfer (private)',
    everydayShort: 'Used everyday household item',
    shortTermShort: 'Held less than 1 year',
    titlePlaceholder: 'Item (e.g. Nintendo Switch)',
    sellPricePlaceholder: 'Sale price (€)',
    buyPricePlaceholder: 'Purchase price (€, opt.)',
    privateLabel: 'Private',
    deleteItemTitle: 'Delete entry',
    searchPlaceholder: 'Search item or note…',
    addBtnShort: '+ Sale',
    colDate: 'Date',
    colPlatform: 'Platform',
    colItemNote: 'Item & Note',
    colSale: 'Sale',
    colBuyPrice: 'Orig. Cost',
    colProfitLoss: 'Profit/Loss',
    formPlatform: 'Platform',
    formTitle: 'Item title',
    formDate: 'Date',
    formSellPrice: 'Sale price (€)',
    formBuyPrice: 'Original purchase price (€)',
    formPayment: 'Payment method',
    formNote: 'Note / receipt reference',
    formNotePlaceholder: 'e.g. Personal item bought in 2021',
    formTitlePlaceholder: 'e.g. Sony WH-1000XM4',
    optionalPlaceholder: 'optional',
    guideTitle: 'Quick Guide: EU DAC7 & Private Resale Rules',
    guidePoint1:
      'EU DAC7 reporting limit: Platforms report sellers to EU tax authorities once you reach at least 30 sales OR over €2,000 in revenue per platform per calendar year.',
    guidePoint2:
      'Local classifieds: Usually only transactions processed through the platform payment system count toward DAC7. Cash pickup or private transfers are not reported.',
    guidePoint3:
      'Being reported ≠ owing tax: Selling used personal household items (clothes, furniture, electronics) at a loss is normally tax-free even above the reporting threshold.',
    guidePoint4:
      'Short-term gains: Keep track of original purchase prices for non-everyday items resold within 12 months at a profit (e.g. Germany § 23 EStG €1,000 annual exemption).',
    guideDisclaimer:
      'Note: DAC7 Guard is a private open-source helper and not tax advice. All data stays 100% locally in your browser.',
    backupDownloaded: 'JSON backup downloaded.',
    fileTooLarge: 'File is larger than 5 MB.',
    clearAllConfirm: 'Really delete all saved sales permanently?',
    allDataCleared: 'All local data deleted.',
    pillDisabledText: 'The floating widget on marketplaces is turned off.',
    enablePillBtn: 'Enable',
    ebayCsvImportBtn: 'Import eBay CSV'
  }
};

export function t(key, lang = 'de') {
  const dict = MESSAGES[lang] || MESSAGES.en;
  return dict[key] || MESSAGES.en[key] || key;
}

export function applyI18n(root, lang = 'de') {
  if (!root || typeof root.querySelectorAll !== 'function') return;
  root.querySelectorAll('[data-i18n]').forEach((el) => {
    const key = el.getAttribute('data-i18n');
    if (key) el.textContent = t(key, lang);
  });
  root.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
    const key = el.getAttribute('data-i18n-placeholder');
    if (key) el.setAttribute('placeholder', t(key, lang));
  });
}

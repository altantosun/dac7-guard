import {
  DAC7_MAX_REVENUE_EUR,
  DAC7_MAX_TRANSACTIONS,
  PLATFORMS,
  calculatePlatformStats,
  calculateTaxSummary,
  filterSalesByYear,
  formatEur,
  getPaymentMethodLabel,
  getPlatformDisplayName,
  getTodayIso,
  isSaleReportable
} from '../shared/rules.js';
import {
  addSale,
  clearAllSales,
  deleteSale,
  getSales,
  getSettings,
  mergeImportedSales,
  needsScanReview,
  saveSettings,
  updateSale
} from '../shared/storage.js';
import {
  buildCsv,
  buildJsonBackup,
  parseJsonBackup,
  triggerDownload
} from '../shared/export.js';
import { parseEbayOrdersCsv } from '../shared/ebay-csv.js';
import { applyI18n, detectLocale, t } from '../shared/i18n.js';

const state = {
  sales: [],
  settings: null,
  year: new Date().getFullYear(),
  platformFilter: 'all',
  search: '',
  editingId: null
};

const els = {
  yearSelect: document.getElementById('yearSelect'),
  printYear: document.getElementById('printYear'),
  printDate: document.getElementById('printDate'),
  platformCards: document.getElementById('platformCards'),
  totalRev: document.getElementById('totalRev'),
  totalCount: document.getElementById('totalCount'),
  netProfit: document.getElementById('netProfit'),
  costCoverage: document.getElementById('costCoverage'),
  shortTermProfit: document.getElementById('shortTermProfit'),
  estgBar: document.getElementById('estgBar'),
  searchInput: document.getElementById('searchInput'),
  platformFilter: document.getElementById('platformFilter'),
  scanReview: document.getElementById('scanReview'),
  salesBody: document.getElementById('salesBody'),
  addNewBtn: document.getElementById('addNewBtn'),
  addForm: document.getElementById('addForm'),
  cancelFormBtn: document.getElementById('cancelFormBtn'),
  csvBtn: document.getElementById('csvBtn'),
  printBtn: document.getElementById('printBtn'),
  warnThresholdInput: document.getElementById('warnThresholdInput'),
  langSelect: document.getElementById('langSelect'),
  showPillCheck: document.getElementById('showPillCheck'),
  captureDeleteCheck: document.getElementById('captureDeleteCheck'),
  jsonExportBtn: document.getElementById('jsonExportBtn'),
  jsonImportInput: document.getElementById('jsonImportInput'),
  ebayCsvImportInput: document.getElementById('ebayCsvImportInput'),
  clearAllBtn: document.getElementById('clearAllBtn'),
  settingsMsg: document.getElementById('settingsMsg')
};

function populateYears() {
  const current = new Date().getFullYear();
  const years = new Set([current, current - 1, current - 2]);
  for (const s of state.sales) {
    const y = Number(String(s.date || '').slice(0, 4));
    if (y >= 2020 && y <= current + 1) years.add(y);
  }
  const sorted = [...years].sort((a, b) => b - a);
  els.yearSelect.innerHTML = sorted
    .map((y) => `<option value="${y}" ${y === state.year ? 'selected' : ''}>${y}</option>`)
    .join('');
}

function statusLabel(status, lang, warningRatio = 0.8) {
  if (status === 'exceeded') return t('exceeded', lang);
  if (status === 'warning') {
    const pct = Math.round(warningRatio * 100);
    return lang === 'en' ? `Warning (≥${pct}%)` : `Achtung (≥${pct} %)`;
  }
  return t('okShort', lang);
}

let isSubmitting = false;
let isImporting = false;
let isClearing = false;
let settingsSequence = 0;
let storageSyncSequence = 0;

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function currentLang() {
  return detectLocale(state.settings?.language || 'auto');
}

function populatePlatformSelects(lang = 'de') {
  const prevFilter = els.platformFilter.value || 'all';
  const optionsHtml = Object.values(PLATFORMS)
    .map((p) => `<option value="${p.id}">${getPlatformDisplayName(p.id, lang)}</option>`)
    .join('');

  els.platformFilter.innerHTML = `<option value="all">${t('allPlatforms', lang)}</option>${optionsHtml}`;
  els.platformFilter.value = prevFilter;
  const addPlatformSelect = els.addForm.querySelector('select[name="platform"]');
  if (addPlatformSelect) {
    const prevAdd = addPlatformSelect.value || 'kleinanzeigen';
    addPlatformSelect.innerHTML = optionsHtml;
    addPlatformSelect.value = PLATFORMS[prevAdd] ? prevAdd : 'kleinanzeigen';
  }
}

function renderPlatformCards(lang) {
  const warnRatio = state.settings?.warningRatio ?? 0.8;
  els.platformCards.innerHTML = '';

  const yearSales = filterSalesByYear(state.sales, state.year);
  const activePlatformIds = new Set(['kleinanzeigen', 'ebay', 'vinted']);
  for (const s of yearSales) {
    if (PLATFORMS[s.platform]) activePlatformIds.add(s.platform);
  }

  for (const p of Object.values(PLATFORMS)) {
    if (!activePlatformIds.has(p.id)) continue;
    const stats = calculatePlatformStats(state.sales, state.year, p.id, warnRatio);
    const card = document.createElement('article');
    card.className = 'card';
    const subText =
      stats.nonReportableCount > 0
        ? lang === 'en'
          ? `+ ${stats.nonReportableCount} private (${formatEur(stats.nonReportableRevenue)})`
          : `+ ${stats.nonReportableCount} privat (${formatEur(stats.nonReportableRevenue)})`
        : lang === 'en'
          ? `${stats.remainingTx} sales / ${formatEur(stats.remainingRevenue)} remaining`
          : `Noch ${stats.remainingTx} Verkäufe / ${formatEur(stats.remainingRevenue)} Luft`;

    const txWarn = stats.reportableCount / DAC7_MAX_TRANSACTIONS >= warnRatio;
    const revWarn = stats.reportableRevenue / DAC7_MAX_REVENUE_EUR >= warnRatio;
    card.innerHTML = `
      <div class="p-head">
        <h3>${getPlatformDisplayName(p.id, lang)}</h3>
        <span class="badge ${stats.status}">${statusLabel(stats.status, lang, warnRatio)}</span>
      </div>
      <div>
        <div class="metric-row">
          <span>${t('salesDac7', lang)}</span>
          <strong>${stats.reportableCount} / ${DAC7_MAX_TRANSACTIONS}</strong>
        </div>
        <div class="bar">
          <div class="bar-fill ${stats.reportableCount >= DAC7_MAX_TRANSACTIONS ? 'exceeded' : txWarn ? 'warning' : ''}" style="width:${stats.txProgressPct}%"></div>
        </div>
      </div>
      <div>
        <div class="metric-row">
          <span>${t('revenueDac7', lang)}</span>
          <strong>${formatEur(stats.reportableRevenue)} / ${formatEur(DAC7_MAX_REVENUE_EUR)}</strong>
        </div>
        <div class="bar">
          <div class="bar-fill ${stats.reportableRevenue > DAC7_MAX_REVENUE_EUR ? 'exceeded' : revWarn ? 'warning' : ''}" style="width:${stats.revenueProgressPct}%"></div>
        </div>
      </div>
      <div class="sub">${subText}</div>
    `;
    els.platformCards.appendChild(card);
  }
}

function renderTaxSummary(lang) {
  const warnRatio = state.settings?.warningRatio ?? 0.8;
  const tax = calculateTaxSummary(state.sales, state.year, warnRatio);

  els.totalRev.textContent = formatEur(tax.totalRevenue);
  els.totalCount.textContent =
    lang === 'en'
      ? `${tax.totalSalesCount} sales in ${state.year}`
      : `${tax.totalSalesCount} Verkäufe im Jahr ${state.year}`;
  els.netProfit.textContent = `${tax.netProfitLoss > 0 ? '+' : ''}${formatEur(tax.netProfitLoss)}`;
  els.costCoverage.textContent =
    lang === 'en'
      ? `${tax.itemsWithCost} of ${tax.totalSalesCount} items with purchase price`
      : `${tax.itemsWithCost} von ${tax.totalSalesCount} Artikeln mit Einkaufspreis`;
  els.shortTermProfit.textContent = `${formatEur(tax.taxableShortTermProfit)} / ${formatEur(tax.exemptionLimit)}`;
  els.estgBar.style.width = `${tax.profitProgressPct}%`;
  els.estgBar.className = `bar-fill ${tax.status === 'ok' ? '' : tax.status}`;
}

function renderTable(lang) {
  let list = filterSalesByYear(state.sales, state.year);
  if (state.platformFilter !== 'all') {
    list = list.filter((s) => s.platform === state.platformFilter);
  }
  if (state.search) {
    const q = state.search.toLowerCase();
    list = list.filter(
      (s) =>
        (s.title || '').toLowerCase().includes(q) ||
        (s.note || '').toLowerCase().includes(q)
    );
  }

  const pending = list.filter(needsScanReview);
  els.scanReview.hidden = !pending.length;
  els.scanReview.textContent = lang === 'en'
    ? pending.length + ' older scans may show the scan date. Back up your data, check dates and duplicates, then edit and save each confirmed sale. Delete only confirmed duplicates.'
    : pending.length + ' ältere Scans können das Scandatum enthalten. Daten sichern, Datum und Doppelungen prüfen, dann jeden bestätigten Verkauf bearbeiten und speichern. Nur bestätigte Duplikate löschen.';
  list.sort((a, b) => String(b.date).localeCompare(String(a.date)));
  els.salesBody.innerHTML = '';

  if (list.length === 0) {
    const tr = document.createElement('tr');
    tr.innerHTML = `<td colspan="8" style="text-align:center;color:#64748b;padding:24px;">${t('noSalesYet', lang)}</td>`;
    els.salesBody.appendChild(tr);
    return;
  }

  for (const sale of list) {
    const tr = document.createElement('tr');
    const hasBuy = sale.buyPrice !== null && sale.buyPrice !== undefined;
    const diff = hasBuy ? Number(sale.sellPrice) - Number(sale.buyPrice) : null;
    const reportable = isSaleReportable(sale);
    const pName = getPlatformDisplayName(sale.platform, lang);
    const pmName = getPaymentMethodLabel(sale.paymentMethod, lang);

    tr.innerHTML = `
      <td style="white-space:nowrap;">${escapeHtml(sale.date)}</td>
      <td>${escapeHtml(pName)}</td>
      <td>
        <div class="title-cell"></div>
        <div class="note-line"></div>
      </td>
      <td class="num"><strong>${escapeHtml(formatEur(sale.sellPrice))}</strong></td>
      <td class="num">${hasBuy ? escapeHtml(formatEur(sale.buyPrice)) : '–'}</td>
      <td class="num ${diff !== null ? (diff > 0 ? 'profit-pos' : 'profit-neg') : ''}">
        ${diff !== null ? `${diff > 0 ? '+' : ''}${escapeHtml(formatEur(diff))}` : '–'}
      </td>
      <td>
        <span class="badge ${reportable ? 'warning' : 'ok'}">${reportable ? t('yes', lang) : t('no', lang)}</span>
      </td>
      <td class="no-print action-cell">
        <button class="edit-btn" title="Edit">✎</button>
        <button class="del-btn" title="Delete">×</button>
      </td>
    `;

    tr.querySelector('.title-cell').textContent = sale.title;
    const flags = [pmName];
    if (sale.isEverydayItem !== false) flags.push(lang === 'en' ? 'Household' : 'Hausrat');
    if (sale.heldUnderOneYear) flags.push(lang === 'en' ? '< 1 year' : '< 1 Jahr');
    if (sale.externalId) flags.push('ID ' + sale.externalId);
    if (needsScanReview(sale)) {
      const badge = document.createElement('span');
      badge.className = 'badge warning';
      badge.textContent = lang === 'en' ? 'Review scan' : 'Scan prüfen';
      tr.querySelector('.title-cell').append(' ', badge);
    }
    if (sale.note) flags.push(sale.note);
    tr.querySelector('.note-line').textContent = flags.join(' • ');

    tr.querySelector('.edit-btn').addEventListener('click', () => {
      openEditForm(sale);
    });

    tr.querySelector('.del-btn').addEventListener('click', async () => {
      const msg =
        lang === 'en'
          ? `Really delete sale "${sale.title}"?`
          : `Verkauf „${sale.title}“ wirklich löschen?`;
      if (!window.confirm(msg)) return;
      if (state.editingId === sale.id) resetAddForm();
      state.sales = await deleteSale(sale.id);
      render();
    });

    els.salesBody.appendChild(tr);
  }
}

function render() {
  const lang = detectLocale(state.settings?.language || 'auto');
  applyI18n(document, lang);
  populatePlatformSelects(lang);
  els.printYear.textContent = String(state.year);
  els.printDate.textContent = new Date().toLocaleDateString(lang === 'en' ? 'en-GB' : 'de-DE');
  renderPlatformCards(lang);
  renderTaxSummary(lang);
  renderTable(lang);
  if (state.editingId) {
    const submitBtn = els.addForm.querySelector('button[type="submit"]');
    if (submitBtn) submitBtn.textContent = t('saveChanges', lang);
  }
}

function resetAddForm() {
  state.editingId = null;
  els.addForm.reset();
  els.addForm.querySelector('input[name="date"]').value = getTodayIso();
  els.addForm.querySelector('input[name="isEverydayItem"]').checked = true;
  const plat = els.addForm.querySelector('select[name="platform"]');
  const pm = els.addForm.querySelector('select[name="paymentMethod"]');
  if (plat && pm) {
    pm.value = PLATFORMS[plat.value]?.defaultReportable ? 'platform' : 'cash';
  }
  const submitBtn = els.addForm.querySelector('button[type="submit"]');
  if (submitBtn) submitBtn.textContent = t('saveSale', currentLang());
  els.addForm.classList.add('hidden');
}

function openEditForm(sale) {
  state.editingId = sale.id;
  els.addForm.querySelector('select[name="platform"]').value = sale.platform;
  els.addForm.querySelector('input[name="title"]').value = sale.title || '';
  els.addForm.querySelector('input[name="date"]').value = sale.date || getTodayIso();
  els.addForm.querySelector('input[name="sellPrice"]').value = String(sale.sellPrice ?? '');
  els.addForm.querySelector('input[name="buyPrice"]').value =
    sale.buyPrice !== null && sale.buyPrice !== undefined ? String(sale.buyPrice) : '';
  els.addForm.querySelector('select[name="paymentMethod"]').value = sale.paymentMethod || 'platform';
  els.addForm.querySelector('input[name="note"]').value = sale.note || '';
  els.addForm.querySelector('input[name="isEverydayItem"]').checked = sale.isEverydayItem !== false;
  els.addForm.querySelector('input[name="heldUnderOneYear"]').checked = Boolean(sale.heldUnderOneYear);
  const submitBtn = els.addForm.querySelector('button[type="submit"]');
  if (submitBtn) submitBtn.textContent = t('saveChanges', currentLang());
  els.addForm.classList.remove('hidden');
  els.addForm.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function showMsg(text) {
  els.settingsMsg.textContent = text;
  setTimeout(() => {
    if (els.settingsMsg.textContent === text) els.settingsMsg.textContent = '';
  }, 4000);
}

async function init() {
  const [sales, settings] = await Promise.all([getSales(), getSettings()]);
  state.sales = sales;
  state.settings = settings;

  els.warnThresholdInput.value = String(Math.round((settings.warningRatio ?? 0.8) * 100));
  if (els.langSelect) els.langSelect.value = settings.language || 'auto';
  els.showPillCheck.checked = settings.showFloatingPill !== false;
  els.captureDeleteCheck.checked = settings.captureDeletePrompt !== false;

  populatePlatformSelects();
  const dateInput = els.addForm.querySelector('input[name="date"]');
  if (dateInput) dateInput.value = getTodayIso();
  const addPlatformSelect = els.addForm.querySelector('select[name="platform"]');
  const addPaymentSelect = els.addForm.querySelector('select[name="paymentMethod"]');
  if (addPlatformSelect && addPaymentSelect) {
    const syncPayment = () => {
      const meta = PLATFORMS[addPlatformSelect.value];
      addPaymentSelect.value = meta && meta.defaultReportable ? 'platform' : 'cash';
    };
    syncPayment();
    addPlatformSelect.addEventListener('change', syncPayment);
  }

  populateYears();
  render();

  els.yearSelect.addEventListener('change', () => {
    state.year = Number(els.yearSelect.value);
    render();
  });

  els.searchInput.addEventListener('input', () => {
    state.search = els.searchInput.value.trim();
    renderTable(currentLang());
  });

  els.platformFilter.addEventListener('change', () => {
    state.platformFilter = els.platformFilter.value;
    renderTable(currentLang());
  });

  els.addNewBtn.addEventListener('click', () => {
    if (state.editingId) {
      resetAddForm();
      els.addForm.classList.remove('hidden');
    } else {
      els.addForm.classList.toggle('hidden');
    }
  });

  els.cancelFormBtn.addEventListener('click', () => {
    resetAddForm();
  });

  els.addForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (isSubmitting) return;
    isSubmitting = true;
    const submitBtn = els.addForm.querySelector('button[type="submit"]');
    if (submitBtn) submitBtn.disabled = true;
    try {
      const fd = new FormData(els.addForm);
      const paymentMethod = String(fd.get('paymentMethod'));
      const payload = {
        platform: String(fd.get('platform')),
        title: String(fd.get('title')).trim(),
        date: String(fd.get('date')) || getTodayIso(),
        sellPrice: Number.parseFloat(String(fd.get('sellPrice'))) || 0,
        buyPrice: fd.get('buyPrice') ? Number.parseFloat(String(fd.get('buyPrice'))) : null,
        paymentMethod,
        reportable: paymentMethod === 'platform',
        isEverydayItem: fd.get('isEverydayItem') === 'on',
        heldUnderOneYear: fd.get('heldUnderOneYear') === 'on',
        note: String(fd.get('note') || '').trim()
      };

      if (state.editingId) {
        const old = state.sales.find(s => s.id === state.editingId);
        if (old && needsScanReview(old)) payload.scanReviewed = true;
        await updateSale(state.editingId, payload);
        state.sales = await getSales();
      } else {
        const res = await addSale(payload);
        state.sales = res.sales;
      }

      resetAddForm();
      populateYears();
      render();
    } finally {
      isSubmitting = false;
      if (submitBtn) submitBtn.disabled = false;
    }
  });

  els.csvBtn.addEventListener('click', () => {
    const csv = buildCsv(state.sales, state.year);
    triggerDownload(csv, `dac7-guard-${state.year}.csv`, 'text/csv;charset=utf-8');
  });

  els.printBtn.addEventListener('click', () => window.print());

  // Settings listeners
  const persistSettings = async () => {
    const seq = ++settingsSequence;
    const pct = Math.min(99, Math.max(50, Number(els.warnThresholdInput.value) || 80));
    const saved = await saveSettings({
      warningRatio: pct / 100,
      language: els.langSelect ? els.langSelect.value : 'auto',
      showFloatingPill: els.showPillCheck.checked,
      captureDeletePrompt: els.captureDeleteCheck.checked
    });
    if (seq !== settingsSequence) return;
    state.settings = saved;
    render();
    showMsg(t('settingsSaved', currentLang()));
  };

  els.warnThresholdInput.addEventListener('change', persistSettings);
  if (els.langSelect) els.langSelect.addEventListener('change', persistSettings);
  els.showPillCheck.addEventListener('change', persistSettings);
  els.captureDeleteCheck.addEventListener('change', persistSettings);

  els.jsonExportBtn.addEventListener('click', () => {
    const json = buildJsonBackup(state.sales, state.settings);
    triggerDownload(json, `dac7-guard-backup-${getTodayIso()}.json`, 'application/json');
    showMsg(t('backupDownloaded', currentLang()));
  });

  els.jsonImportInput.addEventListener('change', async () => {
    const file = els.jsonImportInput.files?.[0];
    if (!file || isImporting) return;
    isImporting = true;
    const lang = currentLang();
    try {
      if (file.size > 5 * 1024 * 1024) {
        throw new Error(t('fileTooLarge', lang));
      }
      const text = await file.text();
      const { sales, settings } = parseJsonBackup(text);
      const { addedCount } = await mergeImportedSales(sales);
      if (settings && typeof settings === 'object' && !Array.isArray(settings)) {
        const savedSettings = await saveSettings(settings);
        state.settings = savedSettings;
        els.warnThresholdInput.value = String(Math.round((savedSettings.warningRatio ?? 0.8) * 100));
        if (els.langSelect) els.langSelect.value = savedSettings.language || 'auto';
        els.showPillCheck.checked = savedSettings.showFloatingPill !== false;
        els.captureDeleteCheck.checked = savedSettings.captureDeletePrompt !== false;
      }
      state.sales = await getSales();
      populateYears();
      render();
      showMsg(
        lang === 'en'
          ? `${addedCount} sales imported successfully.`
          : `${addedCount} Verkäufe erfolgreich importiert.`
      );
    } catch (err) {
      showMsg(lang === 'en' ? `Import failed: ${err.message}` : `Import fehlgeschlagen: ${err.message}`);
    } finally {
      isImporting = false;
      els.jsonImportInput.value = '';
    }
  });

  if (els.ebayCsvImportInput) {
    els.ebayCsvImportInput.addEventListener('change', async () => {
      const file = els.ebayCsvImportInput.files?.[0];
      if (!file || isImporting) return;
      isImporting = true;
      const lang = currentLang();
      try {
        if (file.size > 5 * 1024 * 1024) {
          throw new Error(t('fileTooLarge', lang));
        }
        const text = await file.text();
        const { sales, skipped } = parseEbayOrdersCsv(text);
        const { addedCount } = await mergeImportedSales(sales);
        state.sales = await getSales();
        populateYears();
        render();
        showMsg(
          lang === 'en'
            ? `${addedCount} eBay orders imported (${skipped} skipped).`
            : `${addedCount} eBay-Bestellungen importiert (${skipped} übersprungen).`
        );
      } catch (err) {
        showMsg(lang === 'en' ? `eBay CSV import failed: ${err.message}` : `eBay-CSV-Import fehlgeschlagen: ${err.message}`);
      } finally {
        isImporting = false;
        els.ebayCsvImportInput.value = '';
      }
    });
  }

  els.clearAllBtn.addEventListener('click', async () => {
    if (isClearing) return;
    const lang = currentLang();
    if (!window.confirm(t('clearAllConfirm', lang))) return;
    isClearing = true;
    try {
      await clearAllSales();
      state.sales = [];
      resetAddForm();
      populateYears();
      render();
      showMsg(t('allDataCleared', lang));
    } finally {
      isClearing = false;
    }
  });

  chrome.storage.onChanged.addListener(async (_changes, areaName) => {
    if (areaName && areaName !== 'local') return;
    const seq = ++storageSyncSequence;
    const [freshSales, freshSettings] = await Promise.all([getSales(), getSettings()]);
    if (seq !== storageSyncSequence) return;
    state.sales = freshSales;
    state.settings = freshSettings;
    els.warnThresholdInput.value = String(Math.round((freshSettings.warningRatio ?? 0.8) * 100));
    if (els.langSelect) els.langSelect.value = freshSettings.language || 'auto';
    els.showPillCheck.checked = freshSettings.showFloatingPill !== false;
    els.captureDeleteCheck.checked = freshSettings.captureDeletePrompt !== false;
    populateYears();
    render();
  });
}

init();

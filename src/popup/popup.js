import {
  DAC7_MAX_REVENUE_EUR,
  DAC7_MAX_TRANSACTIONS,
  PLATFORMS,
  calculatePlatformStats,
  calculateTaxSummary,
  filterSalesByYear,
  formatEur,
  getPlatformDisplayName,
  getPlatformHint,
  getTodayIso,
  isSaleReportable
} from '../shared/rules.js';
import { addSale, deleteSale, getSales, getSettings, saveSettings } from '../shared/storage.js';
import { buildCsv, triggerDownload } from '../shared/export.js';
import { applyI18n, detectLocale, t } from '../shared/i18n.js';

const state = {
  sales: [],
  settings: null,
  year: new Date().getFullYear(),
  platform: 'kleinanzeigen'
};

const els = {
  pillDisabledNotice: document.getElementById('pillDisabledNotice'),
  enablePillBtn: document.getElementById('enablePillBtn'),
  yearSelect: document.getElementById('yearSelect'),
  platformTabs: document.getElementById('platformTabs'),
  platformTitle: document.getElementById('platformTitle'),
  platformSub: document.getElementById('platformSub'),
  statusBadge: document.getElementById('statusBadge'),
  txLabel: document.getElementById('txLabel'),
  txBar: document.getElementById('txBar'),
  revLabel: document.getElementById('revLabel'),
  revBar: document.getElementById('revBar'),
  nonReportableNote: document.getElementById('nonReportableNote'),
  estgLabel: document.getElementById('estgLabel'),
  estgBar: document.getElementById('estgBar'),
  toggleAddBtn: document.getElementById('toggleAddBtn'),
  quickAddForm: document.getElementById('quickAddForm'),
  cancelAddBtn: document.getElementById('cancelAddBtn'),
  recentList: document.getElementById('recentList'),
  csvExportBtn: document.getElementById('csvExportBtn'),
  openDashboardBtn: document.getElementById('openDashboardBtn'),
  footerDashBtn: document.getElementById('footerDashBtn')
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

function renderTabs(lang) {
  const prevScroll = els.platformTabs.scrollLeft || 0;
  els.platformTabs.innerHTML = '';
  for (const p of Object.values(PLATFORMS)) {
    const btn = document.createElement('button');
    btn.className = `tab ${p.id === state.platform ? 'active' : ''}`;
    btn.textContent = getPlatformDisplayName(p.id, lang);
    btn.addEventListener('click', () => {
      state.platform = p.id;
      const pmSelect = els.quickAddForm.querySelector('select[name="paymentMethod"]');
      if (pmSelect) {
        pmSelect.value = p.defaultReportable ? 'platform' : 'cash';
      }
      render();
    });
    els.platformTabs.appendChild(btn);
  }
  els.platformTabs.scrollLeft = prevScroll;
}

function statusText(status, lang, warningRatio = 0.8) {
  if (status === 'exceeded') return t('exceeded', lang);
  if (status === 'warning') {
    const pct = Math.round(warningRatio * 100);
    return lang === 'en' ? `Warning (≥${pct}%)` : `Achtung (≥${pct} %)`;
  }
  return t('underLimit', lang);
}

function render() {
  const lang = detectLocale(state.settings?.language || 'auto');
  renderTabs(lang);
  applyI18n(document, lang);
  if (els.pillDisabledNotice) {
    els.pillDisabledNotice.classList.toggle('hidden', state.settings?.showFloatingPill !== false);
  }
  const warningRatio = state.settings?.warningRatio ?? 0.8;
  const platformName = getPlatformDisplayName(state.platform, lang);
  const stats = calculatePlatformStats(state.sales, state.year, state.platform, warningRatio);
  const tax = calculateTaxSummary(state.sales, state.year, warningRatio);

  els.platformTitle.textContent = platformName;
  els.platformSub.textContent = `${state.year} • EU DAC7 / PStTG`;
  els.statusBadge.textContent = statusText(stats.status, lang, warningRatio);
  els.statusBadge.className = `badge ${stats.status}`;
  els.toggleAddBtn.textContent = t('quickAddBtn', lang);

  const txWarn = stats.reportableCount / DAC7_MAX_TRANSACTIONS >= warningRatio;
  const revWarn = stats.reportableRevenue / DAC7_MAX_REVENUE_EUR >= warningRatio;
  els.txLabel.textContent = `${stats.reportableCount} / ${DAC7_MAX_TRANSACTIONS}`;
  els.txBar.style.width = `${stats.txProgressPct}%`;
  els.txBar.className = `bar-fill ${stats.reportableCount >= DAC7_MAX_TRANSACTIONS ? 'exceeded' : txWarn ? 'warning' : ''}`;

  els.revLabel.textContent = `${formatEur(stats.reportableRevenue)} / ${formatEur(DAC7_MAX_REVENUE_EUR)}`;
  els.revBar.style.width = `${stats.revenueProgressPct}%`;
  els.revBar.className = `bar-fill ${stats.reportableRevenue > DAC7_MAX_REVENUE_EUR ? 'exceeded' : revWarn ? 'warning' : ''}`;

  if (stats.nonReportableCount > 0) {
    els.nonReportableNote.textContent =
      lang === 'en'
        ? `+ ${stats.nonReportableCount} non-reportable private sales (${formatEur(stats.nonReportableRevenue)} cash/PayPal/bank).`
        : `Zusätzlich ${stats.nonReportableCount} nicht-meldepflichtige Verkäufe (${formatEur(stats.nonReportableRevenue)} Bar/PayPal/Überweisung) erfasst.`;
  } else {
    els.nonReportableNote.textContent = getPlatformHint(state.platform, lang);
  }

  els.estgLabel.textContent = `${formatEur(tax.taxableShortTermProfit)} / ${formatEur(tax.exemptionLimit)}`;
  els.estgBar.style.width = `${tax.profitProgressPct}%`;
  els.estgBar.className = `bar-fill ${tax.status === 'ok' ? '' : tax.status}`;

  // Recent sales list for selected year & platform (sorted newest date first)
  const platformSales = filterSalesByYear(state.sales, state.year)
    .filter((s) => s.platform === state.platform)
    .sort((a, b) => String(b.date).localeCompare(String(a.date)))
    .slice(0, 6);

  els.recentList.innerHTML = '';
  if (platformSales.length === 0) {
    const empty = document.createElement('li');
    empty.className = 'empty';
    empty.textContent =
      lang === 'en'
        ? `No ${platformName} sales recorded for ${state.year} yet.`
        : `Noch keine ${platformName}-Verkäufe für ${state.year} erfasst.`;
    els.recentList.appendChild(empty);
  } else {
    for (const sale of platformSales) {
      const li = document.createElement('li');
      li.className = 'recent-item';
      const repLabel = isSaleReportable(sale) ? 'DAC7' : t('privateLabel', lang);

      const meta = document.createElement('div');
      meta.className = 'meta';
      const titleDiv = document.createElement('div');
      titleDiv.className = 'title';
      titleDiv.textContent = sale.title;
      const subline = document.createElement('div');
      subline.className = 'subline';
      subline.textContent = `${sale.date} • ${repLabel}`;
      meta.appendChild(titleDiv);
      meta.appendChild(subline);

      const right = document.createElement('div');
      right.className = 'right';
      const priceSpan = document.createElement('span');
      priceSpan.className = 'price';
      priceSpan.textContent = formatEur(sale.sellPrice);
      const delBtn = document.createElement('button');
      delBtn.className = 'del-btn';
      delBtn.title = t('deleteItemTitle', lang);
      delBtn.textContent = '×';
      delBtn.addEventListener('click', async () => {
        state.sales = await deleteSale(sale.id);
        render();
      });
      right.appendChild(priceSpan);
      right.appendChild(delBtn);

      li.appendChild(meta);
      li.appendChild(right);
      els.recentList.appendChild(li);
    }
  }
}

async function init() {
  const [sales, settings] = await Promise.all([getSales(), getSettings()]);
  state.sales = sales;
  state.settings = settings;

  const dateInput = els.quickAddForm.querySelector('input[name="date"]');
  if (dateInput) dateInput.value = getTodayIso();
  const pmSelect = els.quickAddForm.querySelector('select[name="paymentMethod"]');
  if (pmSelect) pmSelect.value = PLATFORMS[state.platform]?.defaultReportable ? 'platform' : 'cash';

  populateYears();
  render();

  if (els.enablePillBtn) {
    els.enablePillBtn.addEventListener('click', async () => {
      state.settings = await saveSettings({ showFloatingPill: true });
      render();
    });
  }

  els.yearSelect.addEventListener('change', () => {
    state.year = Number(els.yearSelect.value);
    render();
  });

  els.toggleAddBtn.addEventListener('click', () => {
    els.quickAddForm.classList.toggle('hidden');
    els.toggleAddBtn.classList.toggle('hidden');
    els.quickAddForm.querySelector('input[name="title"]')?.focus();
  });

  els.cancelAddBtn.addEventListener('click', () => {
    els.quickAddForm.classList.add('hidden');
    els.toggleAddBtn.classList.remove('hidden');
  });

  let isSubmitting = false;
  els.quickAddForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (isSubmitting) return;
    isSubmitting = true;
    try {
      const fd = new FormData(els.quickAddForm);
      const paymentMethod = String(fd.get('paymentMethod'));
      const dateStr = String(fd.get('date')) || getTodayIso();
      const res = await addSale({
        platform: state.platform,
        title: String(fd.get('title')).trim(),
        sellPrice: Number.parseFloat(String(fd.get('sellPrice'))) || 0,
        buyPrice: fd.get('buyPrice') ? Number.parseFloat(String(fd.get('buyPrice'))) : null,
        date: dateStr,
        paymentMethod,
        reportable: paymentMethod === 'platform',
        isEverydayItem: fd.get('isEverydayItem') === 'on',
        heldUnderOneYear: fd.get('heldUnderOneYear') === 'on'
      });
      state.sales = res.sales;
      const saleYear = Number(String(res.sale?.date || dateStr).slice(0, 4));
      if (Number.isInteger(saleYear) && saleYear >= 2020) state.year = saleYear;
      els.quickAddForm.reset();
      els.quickAddForm.querySelector('input[name="date"]').value = getTodayIso();
      els.quickAddForm.querySelector('input[name="isEverydayItem"]').checked = true;
      els.quickAddForm.querySelector('select[name="paymentMethod"]').value =
        PLATFORMS[state.platform]?.defaultReportable ? 'platform' : 'cash';
      els.quickAddForm.classList.add('hidden');
      els.toggleAddBtn.classList.remove('hidden');
      populateYears();
      render();
    } finally {
      isSubmitting = false;
    }
  });

  els.csvExportBtn.addEventListener('click', () => {
    const csv = buildCsv(state.sales, state.year);
    triggerDownload(csv, `dac7-guard-${state.year}.csv`, 'text/csv;charset=utf-8');
  });

  const openDash = () => chrome.runtime.openOptionsPage();
  els.openDashboardBtn.addEventListener('click', openDash);
  els.footerDashBtn.addEventListener('click', openDash);

  let storageSyncSequence = 0;
  chrome.storage.onChanged.addListener(async (_changes, areaName) => {
    if (areaName && areaName !== 'local') return;
    const seq = ++storageSyncSequence;
    const [freshSales, freshSettings] = await Promise.all([getSales(), getSettings()]);
    if (seq !== storageSyncSequence) return;
    state.sales = freshSales;
    state.settings = freshSettings;
    populateYears();
    render();
  });
}

init();

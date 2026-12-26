/**
 * Manifest V3 Background Service Worker.
 * - Updates the toolbar badge whenever sales change (coalesced against races)
 * - Serves validated messages from content scripts (add sale, get platform summary, open dashboard)
 */

import { calculatePlatformStats, computeOverallBadge } from '../shared/rules.js';
import { addSale, addSalesBatch, getSales, getSettings } from '../shared/storage.js';

const DEFAULT_PLATFORM = 'kleinanzeigen';
const MAX_BATCH_SIZE = 500;
const MAX_PENDING_WRITES = 100;
const MAX_PLATFORM_LENGTH = 64;
const MAX_SALE_KEYS = 64;

let writeQueue = Promise.resolve();
let pendingWrites = 0;
let badgeRefreshPromise = null;
let badgeRefreshPending = false;

class RequestError extends Error {}

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === null || proto === Object.prototype || proto.constructor?.name === 'Object';
}

function hasOwn(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function sanitizePlatform(value) {
  if (value === undefined || value === null || value === '') return DEFAULT_PLATFORM;
  if (typeof value !== 'string' || value.length > MAX_PLATFORM_LENGTH) {
    throw new RequestError('Invalid platform.');
  }
  const trimmed = value.trim();
  if (!trimmed || trimmed === '__proto__' || trimmed === 'constructor' || trimmed === 'prototype') {
    throw new RequestError('Invalid platform.');
  }
  return trimmed;
}

function sanitizeYear(value) {
  if (value === undefined || value === null || value === '') return new Date().getFullYear();
  const year = typeof value === 'string' && /^\d{4}$/.test(value) ? Number(value) : value;
  if (!Number.isInteger(year) || year < 2000 || year > 2100) {
    throw new RequestError('Invalid year.');
  }
  return year;
}

function validateSalePayload(payload) {
  if (
    !isPlainObject(payload) ||
    Object.keys(payload).length === 0 ||
    Object.keys(payload).length > MAX_SALE_KEYS ||
    hasOwn(payload, '__proto__') ||
    hasOwn(payload, 'constructor') ||
    hasOwn(payload, 'prototype')
  ) {
    throw new RequestError('Invalid sale payload.');
  }
  return hasOwn(payload, 'platform')
    ? { ...payload, platform: sanitizePlatform(payload.platform) }
    : { ...payload };
}

function validateBatchPayload(payload) {
  if (!Array.isArray(payload) || payload.length === 0) {
    throw new RequestError('Expected a non-empty array of sales.');
  }
  if (payload.length > MAX_BATCH_SIZE) {
    throw new RequestError(`Batch exceeds limit of ${MAX_BATCH_SIZE} sales.`);
  }
  return payload.map(validateSalePayload);
}

function enqueueWrite(fn) {
  if (pendingWrites >= MAX_PENDING_WRITES) {
    throw new RequestError('Too many pending writes. Please try again.');
  }
  pendingWrites += 1;
  const next = writeQueue.then(fn, fn).finally(() => {
    pendingWrites -= 1;
  });
  writeQueue = next.catch(() => {});
  return next;
}

function createSafeResponder(sendResponse) {
  let responded = false;
  return (res) => {
    if (responded) return;
    responded = true;
    try {
      sendResponse(res);
    } catch {
      // Ignore if sender tab closed before response
    }
  };
}

function refreshBadge() {
  if (badgeRefreshPromise) {
    badgeRefreshPending = true;
    return badgeRefreshPromise;
  }
  badgeRefreshPromise = (async () => {
    try {
      do {
        badgeRefreshPending = false;
        try {
          const [sales, settings] = await Promise.all([getSales(), getSettings()]);
          const currentYear = new Date().getFullYear();
          const badge = computeOverallBadge(
            Array.isArray(sales) ? sales : [],
            currentYear,
            settings?.warningRatio
          );
          if (badgeRefreshPending) continue;
          await Promise.all([
            chrome.action.setBadgeText({ text: typeof badge?.text === 'string' ? badge.text : '' }),
            chrome.action.setBadgeBackgroundColor({ color: badge?.color || '#16a34a' })
          ]);
        } catch {
          // Ignore badge errors when extension context reloads
        }
      } while (badgeRefreshPending);
    } finally {
      badgeRefreshPromise = null;
    }
  })();
  return badgeRefreshPromise;
}

chrome.runtime.onInstalled.addListener(() => {
  void refreshBadge();
});

chrome.runtime.onStartup.addListener(() => {
  void refreshBadge();
});

chrome.storage.onChanged.addListener((_changes, areaName) => {
  if (areaName && areaName !== 'local') return;
  void refreshBadge();
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (chrome.runtime?.id && sender?.id && sender.id !== chrome.runtime.id) {
    return false;
  }
  if (!isPlainObject(message) || typeof message.type !== 'string') return false;

  const respond = createSafeResponder(sendResponse);

  if (message.type === 'DAC7_GET_SUMMARY') {
    (async () => {
      try {
        const year = sanitizeYear(message.year);
        const platform = sanitizePlatform(message.platform);
        await writeQueue;
        const [sales, settings] = await Promise.all([getSales(), getSettings()]);
        const stats = calculatePlatformStats(sales, year, platform, settings.warningRatio);
        respond({ ok: true, stats, settings });
      } catch (err) {
        respond({ ok: false, error: err instanceof RequestError ? err.message : String(err) });
      }
    })();
    return true;
  }

  if (message.type === 'DAC7_ADD_SALE') {
    (async () => {
      try {
        const payload = validateSalePayload(message.payload);
        const res = await enqueueWrite(() => addSale(payload));
        await refreshBadge();
        const settings = await getSettings();
        const year = new Date().getFullYear();
        const stats = calculatePlatformStats(res.sales, year, res.sale.platform, settings.warningRatio);
        respond({ ok: true, ...res, stats });
      } catch (err) {
        respond({ ok: false, error: err instanceof RequestError ? err.message : String(err) });
      }
    })();
    return true;
  }

  if (message.type === 'DAC7_ADD_SALES_BATCH') {
    (async () => {
      try {
        const platform = sanitizePlatform(message.platform);
        const items = validateBatchPayload(message.payload).map((item) => {
          if (!hasOwn(item, 'platform')) return { ...item, platform };
          if (item.platform !== platform) {
            throw new RequestError('Batch item platform mismatch.');
          }
          return item;
        });
        const { added, duplicates, review, sales } = await enqueueWrite(() => addSalesBatch(items));
        await refreshBadge();
        const settings = await getSettings();
        const year = new Date().getFullYear();
        const stats = calculatePlatformStats(sales, year, platform, settings.warningRatio);
        respond({ ok: true, added, duplicates, review, stats });
      } catch (err) {
        respond({ ok: false, error: err instanceof RequestError ? err.message : String(err) });
      }
    })();
    return true;
  }

  if (message.type === 'DAC7_OPEN_DASHBOARD') {
    try {
      const maybePromise = chrome.runtime.openOptionsPage();
      if (maybePromise && typeof maybePromise.then === 'function') {
        maybePromise.then(
          () => respond({ ok: true }),
          (err) => respond({ ok: false, error: String(err) })
        );
        return true;
      }
      respond({ ok: true });
    } catch (err) {
      respond({ ok: false, error: String(err) });
    }
    return false;
  }

  return false;
});

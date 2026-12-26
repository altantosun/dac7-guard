/**
 * Passive, read-only Vinted MAIN-world JSON observer.
 * - Zero network requests, zero DOM modifications, zero request mutation.
 * - Only observes same-origin JSON responses that Vinted's own frontend already fetches
 *   for /my_orders, /orders, or /transactions, and posts minimal sanitized DAC7 fields
 *   to the isolated-world content script via window.postMessage.
 */

(function () {
  'use strict';

  if (window.__DAC7_GUARD_VINTED_HOOK__) return;
  window.__DAC7_GUARD_VINTED_HOOK__ = true;

  const ORDER_API_URL_RE = /\/api\/v\d+\/(?:my_orders|orders|transactions|users\/\d+\/orders)(?:[/?#]|$)/i;
  const ANY_API_URL_RE = /\/api\/v\d+\//i;
  const MAX_POST_ITEMS = 250;

  function isSameOriginUrl(rawUrl) {
    if (!rawUrl) return false;
    try {
      const parsed = new URL(String(rawUrl), window.location.href);
      return parsed.origin === window.location.origin;
    } catch {
      return false;
    }
  }

  function shouldInspectUrl(rawUrl) {
    if (!isSameOriginUrl(rawUrl)) return false;
    try {
      const parsed = new URL(String(rawUrl), window.location.href);
      return ORDER_API_URL_RE.test(parsed.pathname) || ANY_API_URL_RE.test(parsed.pathname);
    } catch {
      return false;
    }
  }

  function isStrictOrderEndpoint(rawUrl) {
    try {
      const parsed = new URL(String(rawUrl), window.location.href);
      return ORDER_API_URL_RE.test(parsed.pathname);
    } catch {
      return false;
    }
  }

  function pickAmount(obj) {
    if (!obj || typeof obj !== 'object') return null;
    if (obj.price && typeof obj.price === 'object' && obj.price.amount !== undefined) return obj.price.amount;
    if (obj.total_item_price && typeof obj.total_item_price === 'object' && obj.total_item_price.amount !== undefined) {
      return obj.total_item_price.amount;
    }
    if (obj.item_price && typeof obj.item_price === 'object' && obj.item_price.amount !== undefined) {
      return obj.item_price.amount;
    }
    if (obj.total_price && typeof obj.total_price === 'object' && obj.total_price.amount !== undefined) {
      return obj.total_price.amount;
    }
    if (obj.amount !== undefined && obj.amount !== null && typeof obj.amount !== 'object') return obj.amount;
    if (obj.price_numeric !== undefined && obj.price_numeric !== null) return obj.price_numeric;
    if (typeof obj.price === 'number' || typeof obj.price === 'string') return obj.price;
    return null;
  }

  function pickCurrency(obj) {
    if (!obj || typeof obj !== 'object') return '';
    const raw =
      (obj.price && typeof obj.price === 'object' && (obj.price.currency_code || obj.price.currency)) ||
      (obj.total_item_price && typeof obj.total_item_price === 'object' && (obj.total_item_price.currency_code || obj.total_item_price.currency)) ||
      (obj.item_price && typeof obj.item_price === 'object' && (obj.item_price.currency_code || obj.item_price.currency)) ||
      (obj.total_price && typeof obj.total_price === 'object' && (obj.total_price.currency_code || obj.total_price.currency)) ||
      obj.currency_code ||
      obj.currency ||
      '';
    return typeof raw === 'string' ? raw.trim().slice(0, 10) : '';
  }

  function normalizeEntry(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const rawId = raw.transaction_id ?? raw.order_id ?? raw.id;
    const id = rawId === undefined || rawId === null ? '' : String(rawId).trim();
    if (!id || id.length > 40) return null;

    const rawTitle =
      raw.title ??
      raw.item_title ??
      (raw.item && typeof raw.item === 'object' ? raw.item.title : '') ??
      '';
    const title = typeof rawTitle === 'string' ? rawTitle.trim().slice(0, 180) : '';

    const amount = pickAmount(raw);
    const currency = pickCurrency(raw);
    if (amount === null || amount === undefined || amount === '') return null;

    const date = raw.completed_at ?? raw.sold_at ?? raw.created_at ?? raw.updated_at ?? raw.date ?? null;
    const status = raw.status ?? raw.transaction_user_status ?? raw.state ?? '';
    const type = raw.type ?? raw.role ?? '';

    return {
      id,
      title,
      amount: typeof amount === 'number' || typeof amount === 'string' ? amount : String(amount),
      currency,
      date: typeof date === 'string' || typeof date === 'number' ? date : null,
      status: typeof status === 'string' ? status.slice(0, 80) : '',
      type: typeof type === 'string' ? type.slice(0, 40) : '',
      is_seller: raw.is_seller === true ? true : raw.is_seller === false ? false : undefined,
      is_buyer: raw.is_buyer === true ? true : raw.is_buyer === false ? false : undefined
    };
  }

  function extractOrdersFromPayload(data, url) {
    if (!data || typeof data !== 'object') return [];
    const arrays = [];
    if (Array.isArray(data.my_orders)) arrays.push(data.my_orders);
    if (Array.isArray(data.orders)) arrays.push(data.orders);
    if (Array.isArray(data.transactions)) arrays.push(data.transactions);
    if (Array.isArray(data.items) && isStrictOrderEndpoint(url)) arrays.push(data.items);
    if (Array.isArray(data.data) && isStrictOrderEndpoint(url)) arrays.push(data.data);

    const out = [];
    for (const arr of arrays) {
      for (const item of arr) {
        if (out.length >= MAX_POST_ITEMS) break;
        const norm = normalizeEntry(item);
        if (norm) out.push(norm);
      }
      if (out.length >= MAX_POST_ITEMS) break;
    }
    return out;
  }

  function inspectJsonPayload(url, data) {
    try {
      const orders = extractOrdersFromPayload(data, url);
      if (orders.length > 0) {
        window.postMessage(
          {
            source: 'DAC7_GUARD_VINTED_HOOK',
            orders
          },
          window.location.origin
        );
      }
    } catch {
      // Never interfere with host page execution
    }
  }

  // Passive window.fetch observer
  if (typeof window.fetch === 'function') {
    const origFetch = window.fetch;
    window.fetch = function (...args) {
      const reqUrl =
        typeof args[0] === 'string'
          ? args[0]
          : args[0] && typeof args[0].url === 'string'
            ? args[0].url
            : '';
      const promise = origFetch.apply(this, args);
      if (shouldInspectUrl(reqUrl) && promise && typeof promise.then === 'function') {
        promise
          .then((response) => {
            try {
              if (!response || !response.ok || typeof response.clone !== 'function') return;
              const ct = response.headers && typeof response.headers.get === 'function'
                ? response.headers.get('content-type') || ''
                : '';
              if (ct && !/json/i.test(ct)) return;
              response
                .clone()
                .json()
                .then((data) => inspectJsonPayload(reqUrl, data))
                .catch(() => {});
            } catch {
              // Ignore
            }
          })
          .catch(() => {});
      }
      return promise;
    };
  }

  // Passive XMLHttpRequest observer
  if (typeof XMLHttpRequest === 'function' && XMLHttpRequest.prototype) {
    const origOpen = XMLHttpRequest.prototype.open;
    const origSend = XMLHttpRequest.prototype.send;
    const urlMap = new WeakMap();

    XMLHttpRequest.prototype.open = function (method, url, ...rest) {
      try {
        urlMap.set(this, String(url || ''));
      } catch {
        // Ignore
      }
      return origOpen.call(this, method, url, ...rest);
    };

    XMLHttpRequest.prototype.send = function (...args) {
      try {
        const reqUrl = urlMap.get(this) || '';
        if (shouldInspectUrl(reqUrl)) {
          this.addEventListener('load', () => {
            try {
              if (this.status < 200 || this.status >= 300) return;
              const ct = typeof this.getResponseHeader === 'function'
                ? this.getResponseHeader('content-type') || ''
                : '';
              if (ct && !/json/i.test(ct)) return;
              if (this.responseType === 'json' && this.response) {
                inspectJsonPayload(reqUrl, this.response);
              } else if ((!this.responseType || this.responseType === 'text') && typeof this.responseText === 'string' && this.responseText) {
                inspectJsonPayload(reqUrl, JSON.parse(this.responseText));
              }
            } catch {
              // Ignore
            }
          });
        }
      } catch {
        // Ignore
      }
      return origSend.apply(this, args);
    };
  }
})();

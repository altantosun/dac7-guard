# Changelog

All notable changes to **DAC7 Guard** will be documented in this file.

## [0.2.4] - 2026-12-26

- Vinted and eBay scans use explicit sale or order dates and skip entries without a recognized date or identifier. The widget flags skipped entries for manual review.
- Nested order cards retain their identifiers across scans. Repeated scans with the same identifier leave revenue unchanged.
- The dashboard marks recognizable older eBay and Vinted scans for date and duplicate review. Existing records stay intact until edited or deleted.
- The Chrome test now checks repeated scans, saved dates and correction of an older dashboard entry in a temporary browser profile.

## [0.2.3] - 2026-12-15

### Added & Hardened (Round-2 5x MoA Council Audit)
- **Real Chrome MV3 E2E Suite (`npm run test:chrome`)**: Zero-dependency real Chromium/Chrome CDP test runner loading the unpacked MV3 extension and verifying real Service Worker boot, Popup UI Quick-Add, Dashboard live sync, DE/EN i18n toggle, search/filter, inline edit, and live toolbar badge transitions (`85%` → `DAC7`) with zero uncaught exceptions.
- **Integer-cents DAC7 arithmetic (`rules.js`)**: Eliminated floating-point drift when summing sales near the `2.000,00 €` limit, cached `Intl.NumberFormat` formatters, and `hasOwn` prototype-key guards.
- **Calendar-date & URL hardening (`storage.js`)**: Validates real calendar dates (rejects e.g. `2026-02-31`), strips credentialed URLs, and recalculates `reportable` when `paymentMethod` changes in `updateSale()`.
- **CSV & JSON hardening (`export.js`)**: Blocks Unicode fullwidth/control-char CSV formula-injection bypasses, strips UTF-8 BOM on JSON import, sanitizes download filenames.
- **Kleinanzeigen & Popup hardening**: Excludes cancelled/unpaid/buyer cards in Kleinanzeigen scans, guards delete-click interception with modifier checks, switches Popup year on backdated Quick-Add, and eliminates `innerHTML` in recent sales rendering.

## [0.2.2] - 2026-12-15

### Fixed & Hardened
- **Vinted inbox accuracy**: Exclude the user's own purchases (*Bought / Gekauft / Kupione / Acheté*) and pending/reserved orders when scanning `/inbox` or `/my_orders`; pause SPA route watcher when tab is hidden.
- **eBay multi-quantity & price accuracy**: Only use verified order IDs as `externalId` (never listing IDs), ignore strikethrough/shipping prices, and never record an unparsed price as `0 €`.
- **Currency regex hardening**: Unicode word-boundary matching (`\p{L}`) prevents false matches on accented words (e.g. Polish `12 królik`), plus Bulgarian Lev (`лв.`) support.
- **Service Worker & Dashboard hardening**: Coalesced badge refreshes, read-after-write consistency (`await writeQueue`), sender/payload/batch-size validation, HTML escaping, double-submit/import/clear guards, and `defaultReportable` payment-method defaults across all EU platforms.
- **E2E Test Suite**: Added zero-dependency end-to-end tests covering all supported EU marketplaces, service-worker message passing, toolbar badges, and CSV/JSON export.

## [0.2.1] - 2026-12-15

### Fixed
- **eBay EU/PL/UK support**: Match My eBay Sold (`/mys/*`, `/mye/*`, `/mesh/ord/*`) in addition to Seller Hub (`/sh/*`) across all EU/UK/COM eBay domains, with resilient DOM fallback selectors.
- **Vinted SPA & Polish/EU support**: Dynamically activate floating pill during client-side SPA navigation (`vinted.pl/` → `/my_orders/sold`), expanded Polish/EU completed status keywords, and local PLN/CZK/GBP/SEK/DKK/HUF/RON/CHF → EUR reference conversion.
- **Full EN/DE localization**: Localized overlay pill, quick-capture modal, scan toasts, popup platform hints/quick-add form, and dashboard table/guide.

## [0.2.0] - 2026-11-23

### Added
- Pan-EU multi-TLD support for **eBay** (`.de`, `.at`, `.fr`, `.it`, `.es`, `.nl`, `.be`, `.ie`, `.pl`) and **Vinted** (`.de`, `.fr`, `.it`, `.es`, `.nl`, `.pl`, `.be`, `.at`, `.pt`).
- Unified EU marketplace adapter (`src/content/eu-marketplaces.js`) for **Willhaben (AT)**, **Leboncoin (FR)**, **Marktplaats (NL)**, **2dehands/2ememain (BE)**, **Wallapop (ES/IT/PT)**, **Subito.it (IT)**, and **Etsy (EU)**.
- Lightweight DE/EN i18n helper (`src/shared/i18n.js`) with browser auto-detection and Dashboard language switcher.
- Firefox MV3 Add-on packager (`npm run pack:firefox`).
- Dynamic platform dropdowns & smart active-platform card grid in Dashboard.

## [0.1.0] - 2026-11-23

### Added
- Manifest V3 Chrome Extension (`storage`-only permission, zero runtime dependencies).
- DAC7 / PStTG limit tracking per platform & calendar year (`>= 30` sales or `> 2.000,00 €` revenue).
- Kleinanzeigen distinction between reportable (*„Sicher bezahlen“*) and non-reportable private sales (*Bar / PayPal / Überweisung*).
- § 23 EStG short-term profit tracker (`1.000 €` Freigrenze) with intra-year loss offsetting.
- Shadow DOM floating status pill & quick-capture modal for Kleinanzeigen, eBay, and Vinted.
- Full Dashboard with inline sale editing, search/filter, print/PDF report, Excel-compatible CSV export (with formula-injection protection), and JSON backup/restore.
- Real-time cross-tab synchronization via `chrome.storage.onChanged` and serialized service-worker write queue.
- Automated Node test suite (`rules`, `export`, `storage`) and GitHub Actions CI.

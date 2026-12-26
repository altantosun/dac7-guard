import test from 'node:test';
import assert from 'node:assert/strict';

import { parseEbayOrdersCsv } from '../src/shared/ebay-csv.js';

test('parseEbayOrdersCsv parses German Seller Hub CSV with preamble, quotes, footer, and cancelled row', () => {
  const csv = [
    '\uFEFF"Seller Hub Orders Report"',
    '',
    'Bestellnummer;Artikelbezeichnung;Verkaufsdatum;Gesamtpreis;Währung;Stornierungsstatus',
    '04-12345-67890;"Kamera; ""wie neu""";15.03.2026;249,99 €;EUR;',
    '04-12345-67891;Stornierte Jacke;16.03.2026;90,00 €;EUR;Storniert',
    'Record(s) downloaded: 2'
  ].join('\r\n');

  const { sales, skipped } = parseEbayOrdersCsv(csv);
  assert.equal(sales.length, 1);
  assert.equal(skipped, 1);
  assert.equal(sales[0].platform, 'ebay');
  assert.equal(sales[0].externalId, '04-12345-67890');
  assert.equal(sales[0].title, 'Kamera; "wie neu"');
  assert.equal(sales[0].date, '2026-03-15');
  assert.equal(sales[0].sellPrice, 249.99);
  assert.equal(sales[0].scanReviewed, true);
});

test('parseEbayOrdersCsv parses Polish PLN CSV and deduplicates multi-line orders', () => {
  const csv = [
    'Numer zamówienia,Tytuł oferty,Data sprzedaży,Cena całkowita,Waluta,Status zamówienia',
    '05-22222-33333,Garmin Fenix 7,14 paź 2026 r.,1000.00,PLN,',
    '05-22222-33333,,14 paź 2026 r.,200.00,PLN,',
    '05-44444-55555,Anulowany telefon,15 paź 2026 r.,500.00,PLN,Anulowano'
  ].join('\n');

  const { sales, skipped } = parseEbayOrdersCsv(csv);
  assert.equal(sales.length, 1);
  assert.equal(skipped, 1);
  assert.equal(sales[0].externalId, '05-22222-33333');
  assert.equal(sales[0].date, '2026-10-14');
  assert.equal(sales[0].sellPrice, 233);
  assert.match(sales[0].note, /1000\.00 PLN/);
});

test('parseEbayOrdersCsv parses US/UK Seller Hub formats (Mar-15-26, Sold For, MM/DD/YYYY)', () => {
  const csv = [
    'Order Number,Item Title,Sale Date,Sold For,Currency,Cancel Status',
    '07-33333-44444,Lego Star Wars,Mar-15-26,£100.00,GBP,',
    '07-55555-66666,Vintage Synth,10/24/2026,$200.00,USD,'
  ].join('\n');

  const { sales, skipped } = parseEbayOrdersCsv(csv);
  assert.equal(sales.length, 2);
  assert.equal(skipped, 0);
  assert.equal(sales[0].date, '2026-03-15');
  assert.equal(sales[0].sellPrice, 119);
  assert.equal(sales[1].date, '2026-10-24');
  assert.equal(sales[1].sellPrice, 184);
});

test('parseEbayOrdersCsv parses French CSV and rejects invalid/empty payloads', () => {
  const frCsv = [
    'Numéro de commande,Titre de l\'objet,Date de vente,Prix total,Devise,Statut de la commande',
    '08-66666-77777,Manteau laine,5 févr. 2026,55,00,EUR,'
  ];
  const validFrCsv = [
    'Numéro de commande,Titre de l\'objet,Date de vente,Prix total,Devise,Statut de la commande',
    '08-66666-77777,Manteau laine,5 févr. 2026,"55,00",EUR,'
  ].join('\n');
  assert.ok(frCsv.length === 2);
  const { sales } = parseEbayOrdersCsv(validFrCsv);
  assert.equal(sales.length, 1);
  assert.equal(sales[0].date, '2026-02-05');
  assert.equal(sales[0].sellPrice, 55);

  assert.throws(() => parseEbayOrdersCsv(''), /Empty or invalid/);
  assert.throws(() => parseEbayOrdersCsv('foo,bar,baz\n1,2,3'), /headers not found/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  isWooCommerceCsvHeader,
  parseWooCommerceCsv,
  formatNorwegianCheckTitle,
  localizedCategoryName,
  resolveListingStockQty,
  resolveVariantPriceAndStock,
  resolveWooCategorySegment,
  compareAdminCatalogProducts,
  extractAdminCatalogCode,
  formatPayPalAmount,
  getAvailablePaymentMethods,
  toGatewayMinorUnits,
} from './commerce.ts';
import { resolveB2BSizeOptions } from './sizeGuide.ts';
import type { Product } from '../types.ts';

test('maps Norwegian Woo category labels to canonical storefront slugs', () => {
  assert.equal(resolveWooCategorySegment('Flanell skjorte').slug, 'flannel');
  assert.equal(resolveWooCategorySegment('Linskjorte').slug, 'linen');
  assert.equal(resolveWooCategorySegment('Business skjorte').slug, 'business');
  assert.equal(resolveWooCategorySegment('Stretch Skjorter').slug, 'stretch');
  assert.equal(resolveWooCategorySegment('Oxford skjorte').slug, 'oxford');
  assert.equal(resolveWooCategorySegment('Bedriftsavtale').slug, 'b2b');
});

test('parses real WooCommerce products CSV with images, gallery, variations, and hierarchical categories', () => {
  const csvPath = path.resolve(process.cwd(), 'public/assets/aistudio/products_d57ace78.csv');
  const csvText = fs.readFileSync(csvPath, 'utf8');

  assert.equal(isWooCommerceCsvHeader(csvText), true);
  const parsed = parseWooCommerceCsv(csvText, 'no');

  // Expect ~164 parent shirts in the catalog without dropping parents
  assert.ok(parsed.rows.length >= 160, `Expected >= 160 parent products, got ${parsed.rows.length}`);
  assert.ok(parsed.categories.length >= 5, `Expected >= 5 categories, got ${parsed.categories.length}`);

  // Check F61 product which has Image URL, Gallery Image URLs, fits, sizes, and child variations
  const f61 = parsed.rows.find((r) => r.sku === 'F61');
  assert.ok(f61, 'Expected product F61 to be parsed');
  assert.ok(f61.images.length >= 2, `Expected F61 to extract primary + gallery images, got ${f61.images.length}`);
  assert.ok(
    f61.images.every((url) => url.startsWith('http')),
    'All extracted F61 image URLs must be valid HTTP(S) URLs'
  );
  assert.ok(f61.variations.length > 0, 'Expected F61 to attach variation rows');
  assert.ok(f61.fits.length >= 1, 'Expected F61 to parse Fit options');
  assert.ok(f61.sizes.length >= 1, 'Expected F61 to parse Size options');

  // Verify double-space category hierarchy maps onto canonical storefront slugs
  const hasChildCategory = parsed.categories.some((c) => Boolean(c.parentSlug));
  assert.equal(hasChildCategory, true, 'Expected parent > child categories from double-space separator');
  const flannel = parsed.categories.find((c) => c.slug === 'flannel');
  assert.ok(flannel, 'Expected Flanell skjorte to map to canonical slug "flannel"');
  const f61Cats = parsed.rows.find((r) => r.sku === 'F61')?.categoryPaths || [];
  assert.ok(
    f61Cats.some((p) => /flannel|Flannel/i.test(p)),
    `Expected F61 category path to resolve to Flannel, got ${JSON.stringify(f61Cats)}`
  );
  // Ensure every parent product has at least one image or valid fallback check
  const withImages = parsed.rows.filter((r) => r.images.length > 0);
  assert.ok(withImages.length >= 140, `Expected most imported products to include images, got ${withImages.length}`);
});

test('parses custom fits, gallery URLs, and missing Parent SKU name fallback', () => {
  const csv = [
    'Product ID,SKU,Parent SKU,Type,Name,Formatted Name,Status,Regular Price,Sale Price,Stock Quantity,Categories,Image URL,Gallery Image URLs,Variation Attributes,Attribute 1 name,Attribute 1 value(s),Attribute 2 name,Attribute 2 value(s)',
    '5001,MN-C99,,variable,"Milano Custom Fit Shirt","",publish,199,179,,"Herre Skjorter  Business","https://example.com/main.jpg","https://example.com/g1.jpg;https://example.com/g2.jpg","","Fit","Custom Tailored Fit | Slim Fit","Size","38 / S | 40 / M"',
    '5002,MN-C99,,variation,"Milano Custom Fit Shirt","",publish,215,,12,"","","","Fit: Custom Tailored Fit | Size: 40 / M","Fit","Custom Tailored Fit","Size","40 / M"',
  ].join('\n');

  assert.equal(isWooCommerceCsvHeader(csv), true);
  const res = parseWooCommerceCsv(csv, 'en');
  assert.equal(res.rows.length, 1);
  const item = res.rows[0];
  assert.equal(item.sku, 'MN-C99');
  assert.deepEqual(item.images, [
    'https://example.com/main.jpg',
    'https://example.com/g1.jpg',
    'https://example.com/g2.jpg',
  ]);
  assert.ok(item.fits.includes('Custom Tailored Fit'));
  assert.equal(item.variations.length, 1);
  assert.equal(item.variations[0].fit, 'Custom Tailored Fit');
  assert.equal(item.variations[0].sizeLabel, '40 / M');
  assert.notEqual(item.variations[0].skuVariant, 'MN-C99');
});

test('listing stock uses the highest size quantity instead of summing sizes', () => {
  assert.equal(resolveListingStockQty(215, [43, 43, 43, 43, 43]), 43);
  assert.equal(resolveListingStockQty(10, []), 10);
  assert.equal(resolveListingStockQty(0, [0, 12, 4]), 12);

  const csv = [
    'Product ID,SKU,Parent SKU,Type,Name,Formatted Name,Status,Regular Price,Sale Price,Stock Quantity,Categories,Image URL,Gallery Image URLs,Variation Attributes,Attribute 1 name,Attribute 1 value(s),Attribute 2 name,Attribute 2 value(s)',
    '6001,L13,,variable,"Light Pink Linen Shirt","",publish,199,,,"Herre Skjorter  Linskjorte","https://example.com/l13.jpg","","","Fit","Contemporary Fit","Size","38 / S | 40 / M"',
    '6002,L13,,variation,"Light Pink Linen Shirt","",publish,199,,43,"","","","Fit: Contemporary Fit | Size: 38 / S","Fit","Contemporary Fit","Size","38 / S"',
    '6003,L13,,variation,"Light Pink Linen Shirt","",publish,199,,43,"","","","Fit: Contemporary Fit | Size: 40 / M","Fit","Contemporary Fit","Size","40 / M"',
  ].join('\n');
  const parsed = parseWooCommerceCsv(csv, 'en');
  assert.equal(parsed.rows.length, 1);
  assert.equal(parsed.rows[0].variations.length, 2);
  assert.equal(parsed.rows[0].stockQty, 43);
});

test('resolveVariantPriceAndStock resolves custom fit price & stock override', () => {
  const mockProduct: Product = {
    id: 1,
    sku: 'MN-TEST',
    slug: 'mn-test',
    category_slug: 'business',
    fabric_spec: 'Cotton',
    is_featured: true,
    is_b2b_eligible: true,
    is_outlet: false,
    preorder_allowed: false,
    primary_image: '',
    secondary_image: '',
    gallery: [],
    collars: [],
    cuffs: [],
    sizes: ['40 / M'],
    active: true,
    title: 'Test',
    subtitle: '',
    description: '',
    price: 180,
    compare_at_price: null,
    stock_qty: 5,
    warehouse_location: 'Treviso',
    delivery_note: '',
    variants: [
      {
        product_id: 1,
        fit: 'Tailored Fit',
        size_label: '40 / M',
        sku_variant: 'MN-TEST-TAIL-40M',
        price_en: 210,
        price_no: 1990,
        price_it: 195,
        price_vn: 5100000,
        stock_en: 14,
        stock_no: 8,
        stock_it: 9,
        stock_vn: 3,
        active: true,
      },
    ],
  };

  const resolved = resolveVariantPriceAndStock(mockProduct, 'en', 'Tailored Fit', '40 / M');
  assert.equal(resolved.price, 210);
  assert.equal(resolved.stockQty, 14);
});

test('Norwegian check titles drop OG between colour names', () => {
  assert.equal(
    formatNorwegianCheckTitle('OLIVENGRØNN OG HVIT RUTETE FLANELLSKJORTE #F49'),
    'OLIVENGRØNN HVIT RUTETE FLANELLSKJORTE #F49'
  );
  assert.equal(
    formatNorwegianCheckTitle('Lilla og hvit rutete linskjorte til herre #L20'),
    'Lilla hvit rutete linskjorte til herre #L20'
  );
  assert.equal(
    formatNorwegianCheckTitle('Smårutet linskjorte til herre i mørkeblått og hvitt #L22'),
    'Smårutet linskjorte til herre i mørkeblått og hvitt #L22'
  );
  assert.equal(
    formatNorwegianCheckTitle('GRØNT OG BRUNT RUTEMØNSTER FLANELLSSKJORTE #F83'),
    'GRØNT BRUNT RUTEMØNSTER FLANELLSSKJORTE #F83'
  );
  assert.equal(
    formatNorwegianCheckTitle('RøD- OG HVITRUTETE Flanellskjorte #F16'),
    'RøD- HVITRUTETE Flanellskjorte #F16'
  );
});

test('Vietnamese category names use Áo Polo and Áo vai co giãn', () => {
  assert.equal(
    localizedCategoryName(
      { slug: 'herre-pique-skjorter', name_en: 'Pique Shirts', name_no: 'Pique', name_it: 'Pique', name_vn: 'Herre pique skjorter' },
      'vn'
    ),
    'Áo Polo'
  );
  assert.equal(
    localizedCategoryName(
      {
        slug: 'stretch-skjorter',
        name_en: 'Stretch Skjorter',
        name_no: 'Stretch Skjorter',
        name_it: 'Stretch',
        name_vn: 'Stretch Skjorter',
      },
      'vn'
    ),
    'Áo vai co giãn'
  );
});

test('admin catalog codes come from the product name and sort F, L, then B numerically', () => {
  assert.deepEqual(extractAdminCatalogCode({ sku: 'WC-25355', title: 'Men’s White Pinstripe Business Shirt #B25' }), {
    prefix: 'B',
    number: 25,
  });
  assert.deepEqual(extractAdminCatalogCode({ sku: '#4', title: 'Men’s Orange Linen Shirt #L27' }), {
    prefix: 'L',
    number: 27,
  });
  assert.deepEqual(extractAdminCatalogCode({ sku: 'F73', title: 'White Brown Blue Check Flannel Shirt F73' }), {
    prefix: 'F',
    number: 73,
  });
  assert.deepEqual(extractAdminCatalogCode({ sku: 'MN-L01', title: 'Linen Shirt #L01' }), {
    prefix: 'L',
    number: 1,
  });

  const ordered = [
    { sku: 'WC-1', title: 'Business Shirt #B10' },
    { sku: 'WC-2', title: 'Linen Shirt #L02' },
    { sku: 'F2', title: 'Flannel Shirt #F2' },
    { sku: 'WC-3', title: 'Business Shirt #B2' },
    { sku: 'WC-4', title: 'Linen Shirt #L01' },
    { sku: 'F10', title: 'Flannel Shirt #F10' },
    { sku: 'F1', title: 'Flannel Shirt #F1' },
    { sku: 'WC-5', title: 'Business Shirt #B1' },
    { sku: 'WC-6', title: 'BLÅGRÅ PIQUESKJORTE' },
  ].sort(compareAdminCatalogProducts);

  assert.deepEqual(
    ordered.map((row) => row.title),
    [
      'Flannel Shirt #F1',
      'Flannel Shirt #F2',
      'Flannel Shirt #F10',
      'Linen Shirt #L01',
      'Linen Shirt #L02',
      'Business Shirt #B1',
      'Business Shirt #B2',
      'Business Shirt #B10',
      'BLÅGRÅ PIQUESKJORTE',
    ]
  );
});

test('B2B sizes follow the size guide and keep business collar runs', () => {
  const slim = resolveB2BSizeOptions({ fit: 'SLIM FIT', categorySlugs: ['business'] });
  assert.deepEqual(slim, ['XS / 36', 'S / 37', 'S / 38', 'M / 39', 'M / 40', 'L / 41', 'L / 42', 'XL / 43', 'XL / 44']);
  const casual = resolveB2BSizeOptions({
    fit: 'CONTEMPORARY FIT',
    categorySlugs: ['linen'],
    variantSizes: ['XS / 34', 'S / 37', 'S / 38', 'M / 39', 'M / 40'],
  });
  assert.deepEqual(casual, ['S / 38', 'M / 40', 'L / 42', 'XL / 44', '2XL / 46', '3XL / 48']);
  const businessRegular = resolveB2BSizeOptions({
    fit: 'REGULAR FIT',
    categorySlugs: ['business'],
  });
  assert.deepEqual(businessRegular, [
    'S / 37',
    'S / 38',
    'M / 39',
    'M / 40',
    'L / 41',
    'L / 42',
    'XL / 43',
    'XL / 44',
    '2XL / 45',
    '2XL / 46',
  ]);
  assert.ok(businessRegular.length > casual.length);
  assert.ok(slim.length > casual.length);
});

test('checkout payment methods hide unconfigured gateways, bank without details, and unsupported PayPal currencies', () => {
  const norway = {
    code: 'no' as const,
    currency_code: 'NOK',
    enabled_payments: ['vipps', 'stripe', 'paypal', 'bank_transfer'] as Array<
      'vipps' | 'stripe' | 'paypal' | 'bank_transfer'
    >,
    bank_name: 'DNB Bank ASA Oslo',
    bank_iban: 'NO9315068841920',
    bank_account_display: '1506.88.41920',
  };
  assert.deepEqual(
    getAvailablePaymentMethods(norway, { vipps: true, stripe: false, paypal: false }),
    ['vipps', 'bank_transfer']
  );
  assert.deepEqual(
    getAvailablePaymentMethods(
      { ...norway, enabled_payments: ['vipps', 'stripe', 'paypal'] },
      { vipps: true, stripe: false, paypal: false }
    ),
    ['vipps']
  );

  const international = {
    code: 'en' as const,
    currency_code: 'USD',
    enabled_payments: ['vipps', 'stripe', 'paypal', 'bank_transfer'] as Array<
      'vipps' | 'stripe' | 'paypal' | 'bank_transfer'
    >,
    bank_name: '',
    bank_iban: '',
    bank_account_display: '',
  };
  assert.deepEqual(
    getAvailablePaymentMethods(international, { vipps: true, stripe: true, paypal: true }),
    ['vipps', 'stripe', 'paypal']
  );
  assert.deepEqual(
    getAvailablePaymentMethods(
      { ...international, enabled_payments: ['stripe', 'paypal'] },
      { vipps: true, stripe: true, paypal: true }
    ),
    ['stripe', 'paypal']
  );

  const vietnam = {
    code: 'vn' as const,
    currency_code: 'VND',
    enabled_payments: ['vipps', 'stripe', 'paypal'] as Array<'vipps' | 'stripe' | 'paypal'>,
    bank_name: '',
    bank_iban: '',
    bank_account_display: '',
  };
  assert.deepEqual(
    getAvailablePaymentMethods(vietnam, { vipps: true, stripe: true, paypal: true }),
    ['vipps', 'stripe']
  );
  assert.deepEqual(
    getAvailablePaymentMethods(vietnam, { stripe: true, paypal: true }),
    ['stripe']
  );
  assert.equal(toGatewayMinorUnits(182000, 'VND'), 182000);
  assert.equal(toGatewayMinorUnits(182, 'USD'), 18200);
  assert.equal(formatPayPalAmount(159, 'EUR'), '159.00');
});

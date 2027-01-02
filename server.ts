import crypto from 'crypto';
import dotenv from 'dotenv';
import express from 'express';
import fs from 'fs';
import http from 'http';
import multer from 'multer';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { WebSocketServer } from 'ws';
import {
  GoogleGenAI,
  Modality,
  ThinkingLevel,
  Type,
  type FunctionDeclaration,
  type LiveServerMessage,
} from '@google/genai';
import {
  DB_PATH,
  db,
  initializeDatabase,
  syncTailoringSizeGuideSketches,
  UPLOADS_DIR,
} from './server/db.ts';
import {
  createSession,
  extractBearerToken,
  getUserById,
  getUserByToken,
  hashPassword,
  logAudit,
  mapUserRow,
  requireAuth,
  requirePermission,
  requireAnyPermission,
  requireStaffOrOwner,
  verifyPassword,
  type AuthedRequest,
} from './server/auth.ts';
import {
  buildGoogleAuthorizeUrl,
  buildWixAuthorizeUrl,
  createDhlWaybillNumber,
  dispatchAbandonedCartEmail,
  dispatchAdminNewOrderEmail,
  getConfiguredAdminOrderNotifyEmails,
  saveConfiguredAdminOrderNotifyEmails,
  dispatchLocalizedOrderEmail,
  exchangeGoogleOAuthCode,
  exchangeWixOAuthCode,
  fetchVippsExpressShippingProfile,
  getCredentialsMaskedStatus,
  getDhlQuotesForRegion,
  getGatewayConfigurationStatus,
  getResendSendingStatus,
  finalizeProviderPayment,
  getResolvedSecret,
  initializePaymentSession,
  resolveVisitorGeo,
  sendResendTestEmail,
  syncSubscriberToMailchimp,
  updateStoredCredentials,
  verifyProviderOnboarding,
} from './server/integrations.ts';
import type {
  AiAgentAction,
  AiPublicConfig,
  ApiCredentialKey,
  BespokeTailoring,
  BulkDiscountSettings,
  CsvImportRow,
  CustomerAuthPublicConfig,
  CustomerAuthSettings,
  HeroSlideRecord,
  HomePageSettings,
  PaymentMethod,
  PromotionPopupSettings,
  RegionCode,
  RegionConfig,
  ShippingMethod,
  StaffPermissions,
  TopBannerSettings,
  VisitorCountryRollup,
  WooProductImportRow,
} from './src/types.ts';
import {
  buildDeterministicMultilingualCopy,
  calculateCheckoutTotals,
  calculateTailoringSurcharge,
  computeBulkPriceAdjustment,
  convertBasePriceAcrossRegions,
  resolveImportPriceSourceRegion,
  DEFAULT_BULK_DISCOUNT_SETTINGS,
  DEFAULT_CUSTOMER_AUTH_SETTINGS,
  DEFAULT_PROMO_POPUP_SETTINGS,
  DEFAULT_STAFF_PERMISSIONS,
  DEFAULT_TAILORING_SURCHARGE,
  DEFAULT_HOME_PAGE_SETTINGS,
  DEFAULT_TOP_BANNER_SETTINGS,
  estimateB2BUnitRate,
  generateBankReference,
  getAvailablePaymentMethods,
  hasPermission,
  normalizeBillingAddress,
  OWNER_PERMISSIONS,
  parseWooCommerceCsv,
  parseWordPressCategoriesXml,
  formatStorefrontProductTitle,
  resolveListingStockQty,
  resolveOrderDiscounts,
  resolveWooCategorySegment,
  slugifyCategoryName,
  toCsv,
} from './src/utils/commerce.ts';
import {
  buildRobotsTxt,
  buildSeoMetadata,
  buildSitemapXml,
  parseStorefrontUrl,
} from './src/utils/seo.ts';
import { applySeoMetadataToHtml, escapeHtmlAttr } from './src/utils/seoHtml.ts';
import {
  backupDatabaseForOptimize,
  collectProductImageUrls,
  getImageOptimizeStatus,
  optimizeImageUrl,
} from './server/imageOptimize.ts';
import {
  evaluateStorefrontAgentTurn,
  type AgentCatalogProduct,
} from './src/utils/agentLogic.ts';
import {
  canonicalizeGallerySlots,
  FABRIC_CLOSEUP_SLOT_INDEX,
  isFabricCloseupUrl,
  normalizeGalleryVisibility,
  resolveListingImage,
} from './src/utils/productGallery.ts';

dotenv.config();
initializeDatabase();
repairInflatedNokImportPrices();
syncFabricCloseupsIntoMedia();
repairGalleryFabricSlots();

/** Fix Woo imports that treated NOK list prices as USD (→ ~10× NOK / wrong EN/IT/VN). Idempotent. */
function repairInflatedNokImportPrices(): void {
  const productRows = db
    .prepare(
      `SELECT p.id AS product_id, ple.price AS en_price
       FROM products p
       JOIN product_localizations ple ON ple.product_id = p.id AND ple.region_code = 'en'
       JOIN product_localizations pln ON pln.product_id = p.id AND pln.region_code = 'no'
       WHERE pln.price >= 5000 AND ple.price >= 500`
    )
    .all() as Array<{ product_id: number; en_price: number }>;

  const variantRows = db
    .prepare(
      `SELECT id, price_en
       FROM product_variants
       WHERE price_no IS NOT NULL AND price_no >= 5000
         AND price_en IS NOT NULL AND price_en >= 500`
    )
    .all() as Array<{ id: number; price_en: number }>;

  if (productRows.length === 0 && variantRows.length === 0) return;

  const updateLocPrice = db.prepare(
    `UPDATE product_localizations SET price = ? WHERE product_id = ? AND region_code = ?`
  );
  const updateLocCompare = db.prepare(
    `UPDATE product_localizations SET compare_at_price = ? WHERE product_id = ? AND region_code = ?`
  );
  const selectCompare = db.prepare(
    `SELECT compare_at_price FROM product_localizations WHERE product_id = ? AND region_code = 'en'`
  );
  const updateVariant = db.prepare(
    `UPDATE product_variants
     SET price_en = ?, price_no = ?, price_it = ?, price_vn = ?
     WHERE id = ?`
  );

  const tx = db.transaction(() => {
    for (const row of productRows) {
      const fixed = convertBasePriceAcrossRegions(Number(row.en_price), 'no');
      for (const rc of ['en', 'no', 'it', 'vn'] as const) {
        updateLocPrice.run(fixed[rc], row.product_id, rc);
      }
      const enCompare = selectCompare.get(row.product_id) as { compare_at_price: number | null } | undefined;
      const cmp = enCompare?.compare_at_price;
      if (cmp !== null && cmp !== undefined && Number(cmp) >= 500) {
        const fixedCmp = convertBasePriceAcrossRegions(Number(cmp), 'no');
        for (const rc of ['en', 'no', 'it', 'vn'] as const) {
          updateLocCompare.run(fixedCmp[rc], row.product_id, rc);
        }
      }
    }
    for (const v of variantRows) {
      const fixed = convertBasePriceAcrossRegions(Number(v.price_en), 'no');
      updateVariant.run(fixed.en, fixed.no, fixed.it, fixed.vn, v.id);
    }
  });
  tx();
  console.log(
    `[repair] Recalculated inflated NOK import prices for ${productRows.length} product(s) and ${variantRows.length} variant(s)`
  );
}

/**
 * Ensure every committed fabric-closeup file has a media-library row (grouped by #F/#L/#OX).
 * Idempotent — skips URLs / filenames already present.
 */
function syncFabricCloseupsIntoMedia(): void {
  const dir = path.resolve(process.cwd(), 'public', 'media', 'fabric-closeups');
  if (!fs.existsSync(dir)) return;
  const existing = new Set(
    (
      db
        .prepare('SELECT url, filename, original_name FROM media')
        .all() as Array<{ url: string; filename: string; original_name: string }>
    ).flatMap((r) => [
      String(r.url || ''),
      path.basename(String(r.url || '').split('?')[0]).toLowerCase(),
      String(r.filename || '').toLowerCase(),
      String(r.original_name || '').toLowerCase(),
    ])
  );
  const insert = db.prepare(
    `INSERT INTO media (filename, original_name, url, mime_type, size_bytes, width, height, folder, alt_text, caption, uploaded_by)
     VALUES (?, ?, ?, ?, ?, 1200, 1200, 'products', ?, ?, 'system-fabric-sync')`
  );
  let added = 0;
  const tx = db.transaction(() => {
    for (const file of fs.readdirSync(dir)) {
      const m = String(file)
        .toLowerCase()
        .match(/^fabric-closeup-((?:f|l|ox)\d+)-/);
      if (!m) continue;
      const url = `/media/fabric-closeups/${file}`;
      const base = file.toLowerCase();
      if (existing.has(url) || existing.has(base)) continue;
      const full = path.join(dir, file);
      let size = 0;
      try {
        size = fs.statSync(full).size;
      } catch {
        continue;
      }
      const code = m[1].toUpperCase();
      const ext = path.extname(file).toLowerCase();
      const mime =
        ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
      const original = `#${code}${ext === '.png' ? '.png' : '.JPG'}`;
      insert.run(
        file,
        original,
        url,
        mime,
        size,
        `${original.replace(ext === '.png' ? '.png' : '.JPG', '')} fabric close-up`,
        `Product group #${code} · fabric Slot 05`
      );
      existing.add(url);
      existing.add(base);
      added++;
    }
  });
  tx();
  if (added > 0) {
    console.log(`[repair] Synced ${added} fabric close-up(s) into media library`);
  }
}

/** Map F## / L## / OX## article codes → committed fabric close-up URLs under /media/fabric-closeups. */
function loadFabricCloseupMediaMap(): Map<string, string> {
  const map = new Map<string, string>();
  const dir = path.resolve(process.cwd(), 'public', 'media', 'fabric-closeups');
  if (!fs.existsSync(dir)) return map;
  for (const file of fs.readdirSync(dir)) {
    const m = String(file)
      .toLowerCase()
      .match(/^fabric-closeup-((?:f|l|ox)\d+)-/);
    if (!m) continue;
    map.set(m[1], `/media/fabric-closeups/${file}`);
  }
  return map;
}

/** Prefer the strongest F## / L## / OX## match from SKU/slug/title (e.g. f97 over f9, l62 over l6). */
function extractFabricArticleCode(sku: string, slug: string, title = ''): string | null {
  const hay = `${sku} ${slug} ${title}`.toLowerCase();
  const patterns: Array<{ re: RegExp; prefix: string }> = [
    { re: /(?:^|[^a-z0-9])f0*(\d{1,3})(?=[^a-z0-9]|$)/g, prefix: 'f' },
    { re: /(?:^|[^a-z0-9])l0*(\d{1,3})(?=[^a-z0-9]|$)/g, prefix: 'l' },
    { re: /(?:^|[^a-z0-9])ox0*(\d{1,3})(?=[^a-z0-9]|$)/g, prefix: 'ox' },
  ];
  type Hit = { prefix: string; num: string };
  const hits: Hit[] = [];
  for (const { re, prefix } of patterns) {
    for (const m of hay.matchAll(re)) {
      hits.push({ prefix, num: m[1] });
    }
  }
  if (hits.length === 0) return null;
  // Prefer linen/oxford codes when present in title (#L / #OX), else longest F number.
  const linen = hits.filter((h) => h.prefix === 'l');
  const oxford = hits.filter((h) => h.prefix === 'ox');
  const cotton = hits.filter((h) => h.prefix === 'f');
  const pool = linen.length ? linen : oxford.length ? oxford : cotton;
  let best = pool[0];
  for (const h of pool) {
    if (h.num.length > best.num.length || Number(h.num) > Number(best.num)) best = h;
  }
  return `${best.prefix}${Number(best.num)}`;
}

/**
 * Slot 05 only: attach / rewrite fabric-closeup files. Shirt slots 01–04 and video stay untouched
 * except when a fabric-closeup URL was wrongly stored outside Slot 05 (then it moves to 05).
 */
function repairGalleryFabricSlots(): void {
  const fabricMedia = loadFabricCloseupMediaMap();
  const rows = db
    .prepare(
      `SELECT p.id, p.sku, p.slug, p.primary_image, p.gallery_json,
              COALESCE((
                SELECT pl.title FROM product_localizations pl
                WHERE pl.product_id = p.id
                ORDER BY CASE pl.region_code WHEN 'en' THEN 0 WHEN 'no' THEN 1 ELSE 2 END
                LIMIT 1
              ), '') AS title
       FROM products p`
    )
    .all() as Array<{
    id: number;
    sku: string;
    slug: string;
    primary_image: string;
    gallery_json: string;
    title: string;
  }>;
  const update = db.prepare('UPDATE products SET primary_image = ?, gallery_json = ? WHERE id = ?');
  let fixed = 0;
  const tx = db.transaction(() => {
    for (const row of rows) {
      let gallery: string[] = [];
      try {
        const parsed = JSON.parse(String(row.gallery_json || '[]'));
        gallery = Array.isArray(parsed) ? parsed.map((u) => String(u || '')) : [];
      } catch {
        gallery = [];
      }
      while (gallery.length < 6) gallery.push('');
      gallery = gallery.slice(0, 6);
      const before = [...gallery];

      // Rewrite fabric-closeup filenames to committed /media paths; clear them from non-05 slots.
      let foundFabric = '';
      for (let i = 0; i < gallery.length; i++) {
        const u = gallery[i];
        if (!u || !isFabricCloseupUrl(u)) continue;
        const file = u.split('?')[0].split('/').pop()?.toLowerCase() || '';
        const m = file.match(/^(fabric-closeup-((?:f|l|ox)\d+)-.+)$/);
        const rewritten =
          (m && fabricMedia.get(m[2])) ||
          (m ? `/media/fabric-closeups/${m[1]}` : u);
        if (!foundFabric) foundFabric = rewritten;
        if (i !== FABRIC_CLOSEUP_SLOT_INDEX) gallery[i] = '';
      }

      const code = extractFabricArticleCode(row.sku, row.slug, row.title);
      const mediaUrl = code ? fabricMedia.get(code) : undefined;
      const nextFabric = mediaUrl || foundFabric || gallery[FABRIC_CLOSEUP_SLOT_INDEX] || '';
      if (nextFabric && isFabricCloseupUrl(nextFabric)) {
        gallery[FABRIC_CLOSEUP_SLOT_INDEX] = nextFabric;
      }

      let nextPrimary = row.primary_image;
      if (isFabricCloseupUrl(nextPrimary)) {
        nextPrimary =
          gallery.find((u, i) => Boolean(u) && i !== FABRIC_CLOSEUP_SLOT_INDEX && !isFabricCloseupUrl(u)) ||
          nextPrimary;
      }

      if (
        JSON.stringify(gallery) !== JSON.stringify(before) ||
        nextPrimary !== row.primary_image
      ) {
        update.run(nextPrimary, JSON.stringify(gallery), row.id);
        fixed++;
      }
    }
  });
  tx();
  if (fixed > 0) {
    console.log(`[repair] Slot 05 fabric close-ups updated for ${fixed} product(s)`);
  }
}

function parseGallerySlotVisible(raw: unknown): boolean[] {
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw || '[]') : raw;
    return normalizeGalleryVisibility(Array.isArray(parsed) ? parsed : undefined);
  } catch {
    return normalizeGalleryVisibility(undefined);
  }
}

const app = express();
app.set('trust proxy', true);
app.use(express.json({ limit: '32mb' }));

// Static serving for uploaded WordPress-style media files
app.use('/uploads', express.static(UPLOADS_DIR));
// Fallback for assets placed under public/uploads (e.g. article heroes synced locally)
app.use('/uploads', express.static(path.resolve(process.cwd(), 'public', 'uploads')));
// Committed media (articles + fabric close-ups) — survives deploy; also maps legacy /uploads URLs
const PUBLIC_MEDIA_DIR = path.resolve(process.cwd(), 'public', 'media');
const DIST_MEDIA_DIR = path.resolve(process.cwd(), 'dist', 'media');
app.use('/media', express.static(PUBLIC_MEDIA_DIR));
app.use('/media', express.static(DIST_MEDIA_DIR));
app.use('/uploads/articles', express.static(path.join(PUBLIC_MEDIA_DIR, 'articles')));
app.use('/uploads/articles', express.static(path.join(DIST_MEDIA_DIR, 'articles')));
app.use('/uploads', express.static(path.join(PUBLIC_MEDIA_DIR, 'fabric-closeups')));
app.use('/uploads', express.static(path.join(DIST_MEDIA_DIR, 'fabric-closeups')));
// Tailoring measurement sketches shipped in public/size-guides
app.use(
  '/size-guides',
  express.static(path.resolve(process.cwd(), 'public', 'size-guides'), { fallthrough: true })
);
app.use('/size-guides', express.static(path.resolve(process.cwd(), 'dist', 'size-guides')));

// Safe multer configuration for product images + short gallery video clips
const ALLOWED_MIME = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'video/mp4',
  'video/webm',
  'video/quicktime',
]);
const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, UPLOADS_DIR),
    filename: (_req, file, cb) => {
      const extMap: Record<string, string> = {
        'image/jpeg': '.jpg',
        'image/png': '.png',
        'image/webp': '.webp',
        'video/mp4': '.mp4',
        'video/webm': '.webm',
        'video/quicktime': '.mov',
      };
      const ext = extMap[file.mimetype] || '.jpg';
      const safeName = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}${ext}`;
      cb(null, safeName);
    },
  }),
  limits: { fileSize: 40 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED_MIME.has(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error('Only JPG, PNG, WebP images or MP4/WebM/MOV videos are permitted.'));
    }
  },
});

function parseRegion(raw: unknown): RegionCode {
  if (raw === 'no' || raw === 'it' || raw === 'vn' || raw === 'en') return raw;
  return 'en';
}

function loadListingStockByProduct(regionCode: RegionCode): Map<number, number[]> {
  const stockCol =
    regionCode === 'no' ? 'stock_no' : regionCode === 'it' ? 'stock_it' : regionCode === 'vn' ? 'stock_vn' : 'stock_en';
  const rows = db
    .prepare(`SELECT product_id, ${stockCol} AS stock FROM product_variants WHERE active = 1`)
    .all() as Array<{ product_id: number; stock: number }>;
  const map = new Map<number, number[]>();
  for (const row of rows) {
    const pid = Number(row.product_id);
    const list = map.get(pid) || [];
    list.push(Number(row.stock));
    map.set(pid, list);
  }
  return map;
}

function checkoutCartFingerprint(
  items: Array<{
    productId?: number;
    quantity?: number;
    tailoring?: { fit?: string; size?: string };
  }>
): string {
  return items
    .map((item) => {
      const productId = Number(item.productId || 0);
      const quantity = Math.max(1, Math.floor(Number(item.quantity || 1)));
      const fit = String(item.tailoring?.fit || '')
        .trim()
        .toLowerCase();
      const size = String(item.tailoring?.size || '')
        .trim()
        .toLowerCase();
      return `${productId}:${quantity}:${fit}:${size}`;
    })
    .sort()
    .join('|');
}

function hydrateRegion(row: Record<string, unknown>): RegionConfig {
  let enabledPayments: PaymentMethod[] = [];
  try {
    enabledPayments = JSON.parse(String(row.enabled_payments)) as PaymentMethod[];
  } catch {
    // keep default
  }
  return {
    code: parseRegion(row.code),
    name: String(row.name),
    language_name: String(row.language_name),
    currency_code: String(row.currency_code),
    currency_symbol: String(row.currency_symbol),
    vat_rate: Number(row.vat_rate),
    free_shipping_threshold: Number(row.free_shipping_threshold),
    dhl_base_rate: Number(row.dhl_base_rate),
    dhl_express_rate: Number(row.dhl_express_rate),
    dhl_eta_days: String(row.dhl_eta_days),
    bank_name: String(row.bank_name),
    bank_account_display: String(row.bank_account_display),
    bank_iban: String(row.bank_iban),
    bank_bic: String(row.bank_bic),
    bank_reference_prefix: String(row.bank_reference_prefix),
    enabled_payments: enabledPayments,
    warehouse_name: String(row.warehouse_name),
  };
}

function getAllRegions(): RegionConfig[] {
  const rows = db.prepare('SELECT * FROM regions').all() as Array<Record<string, unknown>>;
  return rows.map(hydrateRegion);
}

function getRegionByCode(code: RegionCode): RegionConfig | null {
  const row = db.prepare('SELECT * FROM regions WHERE code = ?').get(code) as
    | Record<string, unknown>
    | undefined;
  return row ? hydrateRegion(row) : null;
}

function quoteVippsNokCharge(params: {
  items: Array<{
    productId?: number;
    quantity?: number;
    tailoring?: Partial<BespokeTailoring>;
  }>;
  shippingMethod: ShippingMethod;
  discountCode?: string;
  customerEmail?: string;
  isB2B?: boolean;
}): { currency: 'NOK'; total: number } {
  const norway = getRegionByCode('no');
  if (!norway) {
    throw new Error('Norway region is required for Vipps NOK settlement.');
  }
  const isB2B = Boolean(params.isB2B);
  const b2bOrderPieces = isB2B
    ? params.items.reduce((sum, item) => sum + Math.max(0, Math.floor(Number(item.quantity || 0))), 0)
    : 0;
  const pricedItems: Array<{ unitPrice: number; quantity: number }> = [];

  for (const item of params.items) {
    const productId = Number(item.productId);
    const qty = Math.max(1, Math.floor(Number(item.quantity || 1)));
    const row = db
      .prepare(
        `SELECT p.id, pl.price
         FROM products p
         JOIN product_localizations pl ON pl.product_id = p.id AND pl.region_code = 'no'
         WHERE p.id = ? AND p.active = 1`
      )
      .get(productId) as { id: number; price: number } | undefined;
    if (!row) {
      throw new Error(`Product ID ${productId} is unavailable for Vipps NOK pricing.`);
    }
    const fit = String(item.tailoring?.fit || '').trim() || 'Regular Fit';
    const size = String(item.tailoring?.size || '').trim() || '40 / M';
    const tailoring: BespokeTailoring = {
      fit,
      size,
      collar: String(item.tailoring?.collar || '').trim() || 'Spread',
      cuff: String(item.tailoring?.cuff || '').trim() || 'Modern',
      sleeveAdjustmentCm: Number(item.tailoring?.sleeveAdjustmentCm || 0),
      lengthAdjustmentCm: Number(item.tailoring?.lengthAdjustmentCm || 0),
      waistAdjustmentCm: Number(item.tailoring?.waistAdjustmentCm || 0),
      chestAdjustmentCm: Number(item.tailoring?.chestAdjustmentCm || 0),
      bottomHemAdjustmentCm: Number(item.tailoring?.bottomHemAdjustmentCm || 0),
      shoulderAdjustmentCm: Number(item.tailoring?.shoulderAdjustmentCm || 0),
    };
    const variantRow = db
      .prepare(
        'SELECT price_no FROM product_variants WHERE product_id = ? AND fit = ? AND size_label = ? AND active = 1'
      )
      .get(productId, fit, size) as { price_no?: number | null } | undefined;
    let effectiveBasePrice =
      variantRow && typeof variantRow.price_no === 'number' && Number(variantRow.price_no) > 0
        ? Number(variantRow.price_no)
        : Number(row.price);
    if (isB2B) {
      effectiveBasePrice = estimateB2BUnitRate(effectiveBasePrice, b2bOrderPieces, 'no');
    }
    const tailoringFee = calculateTailoringSurcharge(tailoring, 'no');
    pricedItems.push({ unitPrice: effectiveBasePrice + tailoringFee, quantity: qty });
  }

  const totals = calculateCheckoutTotals({
    items: pricedItems,
    region: norway,
    shippingMethod: params.shippingMethod,
    discountCode: isB2B ? '' : params.discountCode,
    promoSettings: getPromoRules(),
    bulkSettings: getBulkDiscountSettings(),
    isFirstOrder: params.customerEmail ? isCustomerFirstOrder(params.customerEmail) : true,
  });
  return { currency: 'NOK', total: totals.total };
}

interface InternalAiSettings extends AiPublicConfig {
  geminiModel: string;
  openaiModel: string;
  geminiApiKey?: string;
  openaiApiKey?: string;
}

const DEFAULT_AI_INTERNAL_SETTINGS: InternalAiSettings = {
  enabled: true,
  displayMode: 'agent',
  bubblePosition: 'right',
  activeProvider: 'gemini',
  geminiModel: 'gemini-4-hydrogen',
  openaiModel: 'gpt-4o-mini',
  geminiApiKey: '',
  openaiApiKey: '',
  greeting_en: 'Ask our Treviso tailor agent — find your linen fit, check sizes, or add shirts directly to your bag.',
  greeting_no: 'Spør vår skredderagent — finn lin- eller business-skjorter, sjekk størrelser eller legg rett i handleposen.',
  greeting_it: 'Chiedi al nostro sarto digitale — trova la camicia ideale o aggiungila subito al carrello.',
  greeting_vn: 'Hỏi chuyên gia may đo Ý — tìm áo linen, kiểm tra size hoặc thêm trực tiếp vào giỏ hàng.',
};

function getSiteSettingJson<T>(key: string, fallback: T): T {
  const row = db.prepare('SELECT value_json FROM site_settings WHERE key = ?').get(key) as
    | { value_json: string }
    | undefined;
  if (!row) return fallback;
  try {
    return { ...fallback, ...JSON.parse(row.value_json) };
  } catch {
    return fallback;
  }
}

function getPromoRules(): PromotionPopupSettings {
  return getSiteSettingJson<PromotionPopupSettings>('promo_rules', DEFAULT_PROMO_POPUP_SETTINGS);
}

function getBulkDiscountSettings(): BulkDiscountSettings {
  return getSiteSettingJson<BulkDiscountSettings>('bulk_discount', DEFAULT_BULK_DISCOUNT_SETTINGS);
}

function getAiSettingsInternal(): InternalAiSettings {
  return getSiteSettingJson<InternalAiSettings>('ai_settings', DEFAULT_AI_INTERNAL_SETTINGS);
}

function getPublicAiConfig(): AiPublicConfig {
  const s = getAiSettingsInternal();
  return {
    enabled: Boolean(s.enabled),
    displayMode: s.displayMode === 'chatbot' ? 'chatbot' : 'agent',
    bubblePosition: s.bubblePosition === 'left' ? 'left' : 'right',
    activeProvider: s.activeProvider === 'openai' ? 'openai' : 'gemini',
    greeting_en: s.greeting_en,
    greeting_no: s.greeting_no,
    greeting_it: s.greeting_it,
    greeting_vn: s.greeting_vn,
  };
}

function getTopBannerSettings(): TopBannerSettings {
  return getSiteSettingJson<TopBannerSettings>('top_banner', DEFAULT_TOP_BANNER_SETTINGS);
}

function getHomePageSettings(): HomePageSettings {
  const raw = getSiteSettingJson<Partial<HomePageSettings>>('home_page', DEFAULT_HOME_PAGE_SETTINGS);
  const ids = Array.isArray(raw.featuredProductIds)
    ? raw.featuredProductIds.map((id) => Number(id)).filter((id) => Number.isFinite(id) && id > 0)
    : DEFAULT_HOME_PAGE_SETTINGS.featuredProductIds;
  const legacyGuideImages = new Set([
    '/src/assets/images/editorial_tailoring_guide_1795248294030.jpg',
    '/uploads/articles/fabric-guide-hero.jpg',
  ]);
  const legacyInspirationImages = new Set([
    '/src/assets/images/hero_linen_coastal_1795248294948.jpg',
    '/uploads/articles/sustainable-fashion-hero.jpg',
  ]);
  const guideImage = String(raw.guideImage || DEFAULT_HOME_PAGE_SETTINGS.guideImage);
  const inspirationImage = String(
    raw.inspirationImage || DEFAULT_HOME_PAGE_SETTINGS.inspirationImage
  );
  const inspirationTargetValue = String(
    raw.inspirationTargetValue || DEFAULT_HOME_PAGE_SETTINGS.inspirationTargetValue
  );
  return {
    ...DEFAULT_HOME_PAGE_SETTINGS,
    ...raw,
    featuredProductIds: ids,
    featuredLimit: Math.max(1, Math.min(24, Number(raw.featuredLimit ?? DEFAULT_HOME_PAGE_SETTINGS.featuredLimit) || 8)),
    showEditorialCards:
      raw.showEditorialCards !== undefined
        ? Boolean(raw.showEditorialCards)
        : DEFAULT_HOME_PAGE_SETTINGS.showEditorialCards,
    showFeaturedProducts:
      raw.showFeaturedProducts !== undefined
        ? Boolean(raw.showFeaturedProducts)
        : DEFAULT_HOME_PAGE_SETTINGS.showFeaturedProducts,
    showGuideInspiration:
      raw.showGuideInspiration !== undefined
        ? Boolean(raw.showGuideInspiration)
        : DEFAULT_HOME_PAGE_SETTINGS.showGuideInspiration,
    guideImage: legacyGuideImages.has(guideImage)
      ? DEFAULT_HOME_PAGE_SETTINGS.guideImage
      : guideImage,
    inspirationImage: legacyInspirationImages.has(inspirationImage)
      ? DEFAULT_HOME_PAGE_SETTINGS.inspirationImage
      : inspirationImage,
    inspirationTargetValue:
      inspirationTargetValue === 'about'
        ? DEFAULT_HOME_PAGE_SETTINGS.inspirationTargetValue
        : inspirationTargetValue,
  };
}

function getCustomerAuthSettings(): CustomerAuthSettings {
  return getSiteSettingJson<CustomerAuthSettings>('customer_auth', DEFAULT_CUSTOMER_AUTH_SETTINGS);
}

function getPublicCustomerAuthConfig(req: express.Request): CustomerAuthPublicConfig {
  const s = getCustomerAuthSettings();
  const googleConfigured = getGatewayConfigurationStatus().google.configured;
  const origin = resolveRequestOrigin(req);
  return {
    googleLoginEnabled: Boolean(s.googleLoginEnabled),
    showCornerPopup: Boolean(s.showCornerPopup),
    autoSubscribeMailchimp: Boolean(s.autoSubscribeMailchimp),
    cornerPopupDelaySeconds: Math.max(0, Math.min(30, Number(s.cornerPopupDelaySeconds ?? 3))),
    googleConfigured,
    googleCallbackUrl: `${origin}/api/auth/google/callback`,
  };
}

function parseCategorySlugs(primary: unknown, jsonRaw: unknown): string[] {
  const list: string[] = [];
  if (Array.isArray(jsonRaw)) {
    for (const item of jsonRaw) {
      const s = String(item || '').trim();
      if (s && !list.includes(s)) list.push(s);
    }
  } else if (typeof jsonRaw === 'string' && jsonRaw.trim()) {
    try {
      const parsed = JSON.parse(jsonRaw);
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          const s = String(item || '').trim();
          if (s && !list.includes(s)) list.push(s);
        }
      }
    } catch {
      // ignore invalid json
    }
  }
  const primarySlug = String(primary || '').trim();
  if (primarySlug && !list.includes(primarySlug)) {
    list.unshift(primarySlug);
  }
  return list.length > 0 ? list : ['business'];
}

function maskSecret(val?: string): string {
  const clean = (val || '').trim();
  if (!clean) return '';
  if (clean.length <= 8) return '••••••••';
  return `${clean.slice(0, 4)}••••${clean.slice(-4)}`;
}

function hydrateHeroSlide(row: Record<string, unknown>): HeroSlideRecord {
  return {
    id: Number(row.id),
    sort_order: Number(row.sort_order),
    active: Boolean(row.active),
    image_url: String(row.image_url),
    target_type: row.target_type === 'view' ? 'view' : 'category',
    target_value: String(row.target_value || 'all'),
    show_text: Boolean(row.show_text),
    show_button: Boolean(row.show_button),
    title_en: String(row.title_en || ''),
    title_no: String(row.title_no || ''),
    title_it: String(row.title_it || ''),
    title_vn: String(row.title_vn || ''),
    subtitle_en: String(row.subtitle_en || ''),
    subtitle_no: String(row.subtitle_no || ''),
    subtitle_it: String(row.subtitle_it || ''),
    subtitle_vn: String(row.subtitle_vn || ''),
    cta_en: String(row.cta_en || ''),
    cta_no: String(row.cta_no || ''),
    cta_it: String(row.cta_it || ''),
    cta_vn: String(row.cta_vn || ''),
  };
}

function isCustomerFirstOrder(email: string): boolean {
  const clean = email.trim().toLowerCase();
  if (!clean) return true;
  const row = db
    .prepare(
      `SELECT COUNT(*) AS c FROM orders WHERE LOWER(customer_email) = ? AND order_status != 'cancelled'`
    )
    .get(clean) as { c: number };
  return row.c === 0;
}

// Ephemeral CSRF state stores for OAuth flows
const wixOauthStates = new Map<string, { userId: number; expiresAt: number }>();
const googleOauthStates = new Map<
  string,
  { regionCode: RegionCode; subscribeNewsletter: boolean; redirectUri: string; expiresAt: number }
>();

function hydrateCategoryRow(c: Record<string, unknown>) {
  return {
    id: Number(c.id),
    slug: String(c.slug),
    parent_id: c.parent_id !== null && c.parent_id !== undefined ? Number(c.parent_id) : null,
    scope: c.scope === 'b2c' || c.scope === 'b2b' ? c.scope : 'both',
    active: c.active === undefined ? true : Boolean(c.active),
    sort_order: Number(c.sort_order ?? 0),
    name_en: String(c.name_en || ''),
    name_no: String(c.name_no || ''),
    name_it: String(c.name_it || ''),
    name_vn: String(c.name_vn || ''),
  };
}

function hydrateTailoringOptionRow(row: Record<string, unknown>) {
  return {
    id: Number(row.id),
    option_type: row.option_type === 'cuff' ? ('cuff' as const) : ('collar' as const),
    name: String(row.name || ''),
    subtitle: String(row.subtitle || ''),
    detail: String(row.detail || ''),
    stitch_spec: String(row.stitch_spec || ''),
    image_url: String(row.image_url || ''),
    sort_order: Number(row.sort_order ?? 0),
    is_default: Boolean(row.is_default),
    active: row.active === undefined ? true : Boolean(row.active),
  };
}

function getTailoringOptions(includeInactive = false) {
  const sql = includeInactive
    ? 'SELECT * FROM tailoring_options ORDER BY option_type ASC, sort_order ASC, id ASC'
    : 'SELECT * FROM tailoring_options WHERE active = 1 ORDER BY option_type ASC, sort_order ASC, id ASC';
  return (db.prepare(sql).all() as Array<Record<string, unknown>>).map(hydrateTailoringOptionRow);
}

function createOrGetReviewInvitesForOrder(params: {
  orderNumber: string;
  regionCode: RegionCode;
  customerEmail: string;
  customerName: string;
  items: Array<{ productId: number; sku?: string; title?: string; image?: string }>;
  origin: string;
}) {
  const seenProdIds = new Set<number>();
  const links: Array<{
    productId: number;
    slug: string;
    title: string;
    sku: string;
    image: string;
    token: string;
    reviewUrl: string;
  }> = [];

  for (const item of params.items) {
    const pid = Number(item.productId);
    if (!pid || seenProdIds.has(pid)) continue;
    seenProdIds.add(pid);

    const prod = db
      .prepare('SELECT id, slug, sku, primary_image FROM products WHERE id = ?')
      .get(pid) as { id: number; slug: string; sku: string; primary_image: string } | undefined;
    if (!prod) continue;

    let invite = db
      .prepare('SELECT token FROM review_invites WHERE order_number = ? AND product_id = ?')
      .get(params.orderNumber, pid) as { token: string } | undefined;

    if (!invite) {
      const token = crypto.randomBytes(18).toString('hex');
      db.prepare(
        `INSERT INTO review_invites (token, order_number, product_id, customer_email, customer_name, region_code)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(
        token,
        params.orderNumber,
        pid,
        params.customerEmail.trim().toLowerCase(),
        params.customerName.trim(),
        params.regionCode
      );
      invite = { token };
    }

    const baseOrigin = params.origin.replace(/\/+$/, '');
    links.push({
      productId: pid,
      slug: prod.slug,
      title: String(item.title || prod.sku),
      sku: String(item.sku || prod.sku),
      image: String(item.image || prod.primary_image),
      token: invite.token,
      reviewUrl: `${baseOrigin}/${params.regionCode}/product/${prod.slug}?reviewToken=${invite.token}`,
    });
  }
  return links;
}

function checkUserPurchasedProduct(customerEmail: string, productId: number): { orderNumber: string } | null {
  const cleanEmail = customerEmail.trim().toLowerCase();
  if (!cleanEmail) return null;
  const orders = db
    .prepare(
      `SELECT order_number, items_json FROM orders
       WHERE LOWER(customer_email) = ? AND order_status != 'cancelled'
       ORDER BY id DESC`
    )
    .all(cleanEmail) as Array<{ order_number: string; items_json: string }>;

  for (const ord of orders) {
    try {
      const items = JSON.parse(ord.items_json || '[]') as Array<{ productId?: number }>;
      if (items.some((it) => Number(it.productId) === productId)) {
        return { orderNumber: ord.order_number };
      }
    } catch {
      // skip invalid json
    }
  }
  return null;
}

function buildProductReviewsPayload(params: {
  productId: number;
  reviewToken?: string;
  authUserEmail?: string | null;
  authUserName?: string | null;
}) {
  const reviewRows = db
    .prepare(
      `SELECT id, product_id, order_number, customer_name, rating, title, comment, fit_feedback, region_code, verified_purchase, created_at
       FROM product_reviews
       WHERE product_id = ?
       ORDER BY id DESC`
    )
    .all(params.productId) as Array<Record<string, unknown>>;

  const reviews = reviewRows.map((r) => ({
    id: Number(r.id),
    product_id: Number(r.product_id),
    order_number: String(r.order_number),
    customer_name: String(r.customer_name),
    rating: Number(r.rating),
    title: String(r.title || ''),
    comment: String(r.comment || ''),
    fit_feedback: (r.fit_feedback === 'runs_small' || r.fit_feedback === 'runs_large'
      ? r.fit_feedback
      : 'true_to_size') as 'runs_small' | 'true_to_size' | 'runs_large',
    region_code: parseRegion(r.region_code),
    verified_purchase: Boolean(r.verified_purchase),
    created_at: String(r.created_at),
  }));

  const reviewCount = reviews.length;
  const averageRating =
    reviewCount > 0
      ? Math.round((reviews.reduce((sum, r) => sum + r.rating, 0) / reviewCount) * 10) / 10
      : 0;

  let canReview = false;
  let alreadyReviewed = false;
  let reason: 'invite_verified' | 'order_verified' | 'already_reviewed' | 'purchase_required' = 'purchase_required';
  let orderNumber: string | undefined;
  let customerName: string | undefined;

  const cleanToken = (params.reviewToken || '').trim();
  if (cleanToken) {
    const invite = db
      .prepare('SELECT * FROM review_invites WHERE token = ? AND product_id = ?')
      .get(cleanToken, params.productId) as
      | { order_number: string; customer_email: string; customer_name: string }
      | undefined;
    if (invite) {
      const existing = db
        .prepare('SELECT id FROM product_reviews WHERE product_id = ? AND LOWER(customer_email) = LOWER(?)')
        .get(params.productId, invite.customer_email);
      if (existing) {
        alreadyReviewed = true;
        reason = 'already_reviewed';
      } else {
        canReview = true;
        reason = 'invite_verified';
        orderNumber = invite.order_number;
        customerName = invite.customer_name;
      }
    }
  }

  if (!canReview && !alreadyReviewed && params.authUserEmail) {
    const cleanEmail = params.authUserEmail.trim().toLowerCase();
    const existing = db
      .prepare('SELECT id FROM product_reviews WHERE product_id = ? AND LOWER(customer_email) = ?')
      .get(params.productId, cleanEmail);
    if (existing) {
      alreadyReviewed = true;
      reason = 'already_reviewed';
    } else {
      const matched = checkUserPurchasedProduct(cleanEmail, params.productId);
      if (matched) {
        canReview = true;
        reason = 'order_verified';
        orderNumber = matched.orderNumber;
        customerName = params.authUserName || cleanEmail.split('@')[0];
      }
    }
  }

  return {
    reviews,
    reviewCount,
    averageRating,
    viewer: {
      canReview,
      alreadyReviewed,
      reason,
      orderNumber,
      customerName,
    },
  };
}

// ---------------------------------------------------------------------------
// PUBLIC STOREFRONT ENDPOINTS
// ---------------------------------------------------------------------------

app.post('/api/analytics/visit', async (req, res) => {
  const b = req.body || {};
  const rawSid = String(b.sessionId || '').trim().slice(0, 64);
  const sessionId = rawSid || crypto.randomBytes(12).toString('hex');
  const regionCode = parseRegion(b.regionCode);
  const pathUrl = String(b.path || '/').slice(0, 120);
  const forwarded = String(
    req.headers['x-forwarded-for'] || req.headers['x-real-ip'] || req.ip || ''
  );
  const proxyCountryHeader = String(
    req.headers['cf-ipcountry'] ||
      req.headers['x-vercel-ip-country'] ||
      req.headers['x-country-code'] ||
      req.headers['x-appengine-country'] ||
      req.headers['x-geo-country'] ||
      ''
  ).trim();
  const clientTimezone = String(b.timezone || '').trim().slice(0, 80);
  const clientLocale = String(b.locale || req.headers['accept-language'] || '').trim().slice(0, 40);

  try {
    const geo = await resolveVisitorGeo(
      forwarded,
      regionCode,
      proxyCountryHeader,
      clientTimezone,
      clientLocale
    );
    db.prepare(
      `INSERT INTO visitor_sessions (
        session_id, country, country_code, city, region_code, lat, lng, current_path, last_seen_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
      ON CONFLICT(session_id) DO UPDATE SET
        country = excluded.country,
        country_code = excluded.country_code,
        city = excluded.city,
        lat = excluded.lat,
        lng = excluded.lng,
        region_code = excluded.region_code,
        current_path = excluded.current_path,
        last_seen_at = datetime('now')`
    ).run(
      sessionId,
      geo.country,
      geo.country_code,
      geo.city,
      regionCode,
      geo.lat,
      geo.lng,
      pathUrl
    );
    res.json({ ok: true, sessionId, geo });
  } catch {
    res.json({ ok: true, sessionId });
  }
});

app.post('/api/cart/sync', (req, res) => {
  const b = req.body || {};
  const sessionId = String(b.sessionId || '').trim().slice(0, 80);
  if (!sessionId) {
    res.status(400).json({ error: 'sessionId is required' });
    return;
  }

  const token = extractBearerToken(req);
  const authUser = getUserByToken(token);
  const emailRaw = String(b.email || authUser?.email || '')
    .trim()
    .toLowerCase();
  const email = emailRaw.includes('@') ? emailRaw.slice(0, 180) : null;
  const customerName = String(b.customerName || authUser?.name || '')
    .trim()
    .slice(0, 120);
  const regionCode = parseRegion(b.regionCode);
  const origin = resolveRequestOrigin(req);
  const checkoutUrl = `${origin}/${regionCode}/checkout`;

  const rawItems = Array.isArray(b.items) ? b.items : [];
  const items = rawItems
    .slice(0, 40)
    .map((it: Record<string, unknown>) => ({
      productId: Number(it.productId) || 0,
      slug: String(it.slug || '').slice(0, 120),
      sku: String(it.sku || '').slice(0, 80),
      title: String(it.title || 'Shirt').slice(0, 180),
      image: String(it.image || '').slice(0, 400),
      unitPrice: Number(it.unitPrice) || 0,
      quantity: Math.max(1, Math.min(99, Number(it.quantity) || 1)),
    }))
    .filter((it) => it.productId > 0 || it.title);

  const itemCount = items.reduce((sum, it) => sum + it.quantity, 0);
  const subtotal = items.reduce((sum, it) => sum + it.unitPrice * it.quantity, 0);

  if (itemCount === 0) {
    db.prepare(
      `UPDATE abandoned_carts
       SET items_json = '[]', item_count = 0, subtotal = 0, status = 'empty', updated_at = datetime('now')
       WHERE session_id = ? AND status = 'active'`
    ).run(sessionId);
    res.json({ ok: true, synced: true, empty: true });
    return;
  }

  db.prepare(
    `INSERT INTO abandoned_carts (
      session_id, email, customer_name, region_code, items_json, subtotal, item_count, checkout_url, status, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', datetime('now'))
    ON CONFLICT(session_id) DO UPDATE SET
      email = COALESCE(excluded.email, abandoned_carts.email),
      customer_name = CASE
        WHEN excluded.customer_name != '' THEN excluded.customer_name
        ELSE abandoned_carts.customer_name
      END,
      region_code = excluded.region_code,
      items_json = excluded.items_json,
      subtotal = excluded.subtotal,
      item_count = excluded.item_count,
      checkout_url = excluded.checkout_url,
      status = 'active',
      recovered_at = NULL,
      updated_at = datetime('now')`
  ).run(
    sessionId,
    email,
    customerName,
    regionCode,
    JSON.stringify(items),
    subtotal,
    itemCount,
    checkoutUrl
  );

  res.json({ ok: true, synced: true, itemCount, hasEmail: Boolean(email) });
});

app.post('/api/payments/vipps/checkout-prefill', async (req, res) => {
  const phone = String(req.body?.phone || '').trim();
  const profile = await fetchVippsExpressShippingProfile(phone);
  res.json(profile);
});

app.get('/api/storefront/bootstrap', (req, res) => {
  const regionCode = parseRegion(req.query.region);
  const regions = getAllRegions();
  const categories = (
    db
      .prepare('SELECT * FROM categories WHERE active = 1 ORDER BY sort_order ASC, id ASC')
      .all() as Array<Record<string, unknown>>
  ).map(hydrateCategoryRow);
  const menuItems = (
    db
      .prepare('SELECT * FROM menu_items WHERE active = 1 ORDER BY sort_order ASC, id ASC')
      .all() as Array<Record<string, unknown>>
  ).map((m) => ({
    ...m,
    active: Boolean(m.active),
  }));

  const productRows = db
    .prepare(
      `SELECT p.*, pl.title, pl.subtitle, pl.description, pl.price, pl.compare_at_price,
              pl.stock_qty, pl.warehouse_location, pl.delivery_note,
              pl.seo_title, pl.seo_description, pl.seo_keywords
       FROM products p
       JOIN product_localizations pl ON pl.product_id = p.id AND pl.region_code = ?
       WHERE p.active = 1
       ORDER BY p.is_featured DESC, p.id ASC`
    )
    .all(regionCode) as Array<Record<string, unknown>>;

  const reviewStatsRows = db
    .prepare(
      `SELECT product_id, COUNT(*) AS review_count, ROUND(AVG(rating), 1) AS average_rating
       FROM product_reviews
       GROUP BY product_id`
    )
    .all() as Array<{ product_id: number; review_count: number; average_rating: number }>;
  const reviewStatsMap = new Map<number, { reviewCount: number; averageRating: number }>();
  for (const rs of reviewStatsRows) {
    reviewStatsMap.set(Number(rs.product_id), {
      reviewCount: Number(rs.review_count || 0),
      averageRating: Number(rs.average_rating || 0),
    });
  }

  // Variant matrix omitted from bootstrap on purpose (was ~900KB / caused endless loading).
  // PDP loads full product + variants via GET /api/storefront/product/:slug

  const tailoringSpecs = db
    .prepare('SELECT * FROM tailoring_size_specs ORDER BY fit ASC, size_label ASC')
    .all();

  const tailoringOptions = getTailoringOptions(false);

  // Lightweight bestseller badges for catalog cards (top 8 by units sold)
  const sellerUnits = new Map<string, number>();
  try {
    const orderRowsLite = db
      .prepare(`SELECT items_json FROM orders WHERE order_status != 'cancelled'`)
      .all() as Array<{ items_json: string }>;
    for (const o of orderRowsLite) {
      let items: Array<{ sku?: string; quantity?: number }> = [];
      try {
        items = JSON.parse(String(o.items_json || '[]'));
      } catch {
        items = [];
      }
      for (const it of items) {
        const sku = String(it.sku || '').trim();
        if (!sku) continue;
        const parts = sku.split('-');
        const parentSku =
          parts[0] === 'MN' && parts.length >= 2 ? parts.slice(0, 2).join('-') : parts[0] || sku;
        const key = parentSku.toUpperCase();
        // Also credit exact SKU for F61-style products
        sellerUnits.set(key, (sellerUnits.get(key) || 0) + Number(it.quantity || 1));
        if (key !== sku.toUpperCase()) {
          sellerUnits.set(
            sku.toUpperCase(),
            (sellerUnits.get(sku.toUpperCase()) || 0) + Number(it.quantity || 1)
          );
        }
      }
    }
  } catch {
    // ignore analytics failures on bootstrap
  }
  const topSellerSkus = Array.from(sellerUnits.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([sku]) => sku);
  const topSellerSet = new Set(topSellerSkus);
  const starSellerSet = new Set(topSellerSkus.slice(0, 3));

  const listingStockByProduct = loadListingStockByProduct(regionCode);
  const products = productRows.map((p) => {
    const categorySlugs = parseCategorySlugs(p.category_slug, p.category_slugs_json);
    const pid = Number(p.id);
    const rStats = reviewStatsMap.get(pid);
    const gallery = JSON.parse(String(p.gallery_json)) as string[];
    const skuKey = String(p.sku || '').toUpperCase();
    return {
      id: pid,
      sku: String(p.sku),
      slug: String(p.slug),
      category_slug: categorySlugs[0] || String(p.category_slug),
      category_slugs: categorySlugs,
      fabric_spec: String(p.fabric_spec),
      is_featured: Boolean(p.is_featured),
      is_b2b_eligible: Boolean(p.is_b2b_eligible),
      is_outlet: Boolean(p.is_outlet),
      preorder_allowed: Boolean(p.preorder_allowed),
      performance_badge: starSellerSet.has(skuKey)
        ? 'star_seller'
        : topSellerSet.has(skuKey)
          ? 'top_seller'
          : null,
      primary_image: String(p.primary_image),
      secondary_image: String(p.secondary_image),
      // Keep up to 6 fixed gallery slots (incl. empty strings for position); storefront shows gray blanks.
      gallery: Array.isArray(gallery) ? gallery.slice(0, 6) : [],
      gallery_slot_visible: parseGallerySlotVisible(p.gallery_slot_visible_json),
      collars: JSON.parse(String(p.collars_json)) as string[],
      cuffs: JSON.parse(String(p.cuffs_json)) as string[],
      sizes: JSON.parse(String(p.sizes_json)) as string[],
      active: Boolean(p.active),
      title: formatStorefrontProductTitle(String(p.title), regionCode),
      subtitle: String(p.subtitle),
      description: String(p.description || ''),
      price: Number(p.price),
      compare_at_price: p.compare_at_price !== null ? Number(p.compare_at_price) : null,
      stock_qty: resolveListingStockQty(Number(p.stock_qty), listingStockByProduct.get(pid) || []),
      warehouse_location: String(p.warehouse_location),
      delivery_note: String(p.delivery_note),
      seo_title: String(p.seo_title || ''),
      seo_description: String(p.seo_description || ''),
      seo_keywords: String(p.seo_keywords || ''),
      review_count: rStats?.reviewCount || 0,
      average_rating: rStats?.averageRating || 0,
      variants: [],
    };
  });

  const heroSlides = (
    db.prepare('SELECT * FROM hero_slides WHERE active = 1 ORDER BY sort_order ASC, id ASC').all() as Array<
      Record<string, unknown>
    >
  ).map(hydrateHeroSlide);

  const gatewayStatus = getGatewayConfigurationStatus();
  const paymentGateways = {
    stripe: gatewayStatus.stripe.configured,
    paypal: gatewayStatus.paypal.configured,
    vipps: gatewayStatus.vipps.configured,
  };
  const regionsForCheckout = regions.map((r) => ({
    ...r,
    enabled_payments: getAvailablePaymentMethods(r, paymentGateways),
  }));

  res.json({
    activeRegion: regionCode,
    regions: regionsForCheckout,
    paymentGateways,
    categories,
    menuItems,
    heroSlides,
    topBanner: getTopBannerSettings(),
    homePage: getHomePageSettings(),
    promoRules: getPromoRules(),
    bulkDiscount: getBulkDiscountSettings(),
    aiConfig: getPublicAiConfig(),
    customerAuthConfig: getPublicCustomerAuthConfig(req),
    products,
    tailoringSpecs,
    tailoringOptions,
    tailoringSurcharges: DEFAULT_TAILORING_SURCHARGE,
  });
});

/** Full product detail (incl. SEO + all-region variants) for PDP — keeps bootstrap light. */
app.get('/api/storefront/product/:slug', (req, res) => {
  const regionCode = parseRegion(req.query.region);
  const slug = String(req.params.slug || '').trim();
  if (!slug) {
    res.status(400).json({ error: 'Missing product slug' });
    return;
  }
  const p = db
    .prepare(
      `SELECT p.*, pl.title, pl.subtitle, pl.description, pl.price, pl.compare_at_price,
              pl.stock_qty, pl.warehouse_location, pl.delivery_note,
              pl.seo_title, pl.seo_description, pl.seo_keywords
       FROM products p
       JOIN product_localizations pl ON pl.product_id = p.id AND pl.region_code = ?
       WHERE p.active = 1 AND p.slug = ?
       LIMIT 1`
    )
    .get(regionCode, slug) as Record<string, unknown> | undefined;
  if (!p) {
    res.status(404).json({ error: 'Product not found' });
    return;
  }
  const pid = Number(p.id);
  const variants = (
    db
      .prepare('SELECT * FROM product_variants WHERE active = 1 AND product_id = ?')
      .all(pid) as Array<Record<string, unknown>>
  ).map((v) => ({
    id: Number(v.id),
    product_id: pid,
    fit: String(v.fit),
    size_label: String(v.size_label),
    sku_variant: String(v.sku_variant),
    price_en: v.price_en !== null ? Number(v.price_en) : null,
    price_no: v.price_no !== null ? Number(v.price_no) : null,
    price_it: v.price_it !== null ? Number(v.price_it) : null,
    price_vn: v.price_vn !== null ? Number(v.price_vn) : null,
    stock_en: Number(v.stock_en),
    stock_no: Number(v.stock_no),
    stock_it: Number(v.stock_it),
    stock_vn: Number(v.stock_vn),
    active: Boolean(v.active),
  }));
  const listingStock = resolveListingStockQty(
    Number(p.stock_qty),
    variants.map((v) => Number(v[`stock_${regionCode}` as keyof typeof v]))
  );
  const categorySlugs = parseCategorySlugs(p.category_slug, p.category_slugs_json);
  const rStats = db
    .prepare(
      `SELECT COUNT(*) AS review_count, ROUND(AVG(rating), 1) AS average_rating
       FROM product_reviews WHERE product_id = ?`
    )
    .get(pid) as { review_count: number; average_rating: number } | undefined;
  res.json({
    product: {
      id: pid,
      sku: String(p.sku),
      slug: String(p.slug),
      category_slug: categorySlugs[0] || String(p.category_slug),
      category_slugs: categorySlugs,
      fabric_spec: String(p.fabric_spec),
      is_featured: Boolean(p.is_featured),
      is_b2b_eligible: Boolean(p.is_b2b_eligible),
      is_outlet: Boolean(p.is_outlet),
      preorder_allowed: Boolean(p.preorder_allowed),
      primary_image: String(p.primary_image),
      secondary_image: String(p.secondary_image),
      gallery: JSON.parse(String(p.gallery_json)) as string[],
      gallery_slot_visible: parseGallerySlotVisible(p.gallery_slot_visible_json),
      collars: JSON.parse(String(p.collars_json)) as string[],
      cuffs: JSON.parse(String(p.cuffs_json)) as string[],
      sizes: JSON.parse(String(p.sizes_json)) as string[],
      active: Boolean(p.active),
      title: formatStorefrontProductTitle(String(p.title), regionCode),
      subtitle: String(p.subtitle),
      description: String(p.description),
      price: Number(p.price),
      compare_at_price: p.compare_at_price !== null ? Number(p.compare_at_price) : null,
      stock_qty: listingStock,
      warehouse_location: String(p.warehouse_location),
      delivery_note: String(p.delivery_note),
      seo_title: String(p.seo_title || ''),
      seo_description: String(p.seo_description || ''),
      seo_keywords: String(p.seo_keywords || ''),
      review_count: Number(rStats?.review_count || 0),
      average_rating: Number(rStats?.average_rating || 0),
      variants,
    },
  });
});

app.get('/api/products/:slug/reviews', (req, res) => {
  const slug = String(req.params.slug || '').trim();
  const product = db
    .prepare('SELECT id, slug FROM products WHERE slug = ? AND active = 1')
    .get(slug) as { id: number; slug: string } | undefined;
  if (!product) {
    res.status(404).json({ error: 'Product not found' });
    return;
  }

  const token = extractBearerToken(req);
  const authUser = getUserByToken(token);
  const reviewToken = String(req.query.reviewToken || '').trim();

  const payload = buildProductReviewsPayload({
    productId: product.id,
    reviewToken,
    authUserEmail: authUser?.email || null,
    authUserName: authUser?.name || null,
  });

  res.json(payload);
});

app.post('/api/products/:slug/reviews', (req, res) => {
  const slug = String(req.params.slug || '').trim();
  const product = db
    .prepare('SELECT id, slug FROM products WHERE slug = ? AND active = 1')
    .get(slug) as { id: number; slug: string } | undefined;
  if (!product) {
    res.status(404).json({ error: 'Product not found' });
    return;
  }

  const body = req.body || {};
  const rating = Math.round(Number(body.rating || 0));
  const title = String(body.title || '').trim().slice(0, 140);
  const comment = String(body.comment || '').trim().slice(0, 1200);
  const fitFeedback =
    body.fitFeedback === 'runs_small' || body.fitFeedback === 'runs_large'
      ? body.fitFeedback
      : 'true_to_size';
  const regionCode = parseRegion(body.regionCode);
  const reviewToken = String(body.reviewToken || '').trim();

  if (rating < 1 || rating > 5) {
    res.status(400).json({ error: 'Please select a star rating from 1 to 5.' });
    return;
  }
  if (comment.length < 5) {
    res.status(400).json({ error: 'Please write a brief review (minimum 5 characters).' });
    return;
  }

  const bearerToken = extractBearerToken(req);
  const authUser = getUserByToken(bearerToken);

  let verifiedEmail = '';
  let verifiedName = '';
  let verifiedOrderNumber = '';

  if (reviewToken) {
    const invite = db
      .prepare('SELECT * FROM review_invites WHERE token = ? AND product_id = ?')
      .get(reviewToken, product.id) as
      | { order_number: string; customer_email: string; customer_name: string }
      | undefined;
    if (invite) {
      verifiedEmail = invite.customer_email.trim().toLowerCase();
      verifiedName = invite.customer_name.trim() || verifiedEmail.split('@')[0];
      verifiedOrderNumber = invite.order_number;
    }
  }

  if (!verifiedEmail && authUser) {
    const matched = checkUserPurchasedProduct(authUser.email, product.id);
    if (matched) {
      verifiedEmail = authUser.email.trim().toLowerCase();
      verifiedName = authUser.name.trim() || verifiedEmail.split('@')[0];
      verifiedOrderNumber = matched.orderNumber;
    }
  }

  if (!verifiedEmail || !verifiedOrderNumber) {
    res.status(403).json({
      error: 'Only customers who have purchased this product can leave a verified review.',
    });
    return;
  }

  const duplicate = db
    .prepare('SELECT id FROM product_reviews WHERE product_id = ? AND LOWER(customer_email) = ?')
    .get(product.id, verifiedEmail);
  if (duplicate) {
    res.status(409).json({
      error: 'You have already submitted a review for this product.',
    });
    return;
  }

  const displayNameInput = String(body.customerName || '').trim().slice(0, 80);
  const finalName = displayNameInput || verifiedName;

  db.transaction(() => {
    db.prepare(
      `INSERT INTO product_reviews (
        product_id, order_number, customer_email, customer_name, rating, title, comment, fit_feedback, region_code, verified_purchase
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
    ).run(
      product.id,
      verifiedOrderNumber,
      verifiedEmail,
      finalName,
      rating,
      title,
      comment,
      fitFeedback,
      regionCode
    );

    db.prepare(
      `UPDATE review_invites SET used_at = datetime('now')
       WHERE product_id = ? AND LOWER(customer_email) = ?`
    ).run(product.id, verifiedEmail);
  })();

  const updated = buildProductReviewsPayload({
    productId: product.id,
    reviewToken,
    authUserEmail: authUser?.email || verifiedEmail,
    authUserName: authUser?.name || finalName,
  });

  res.status(201).json(updated);
});

app.post('/api/promo/validate', (req, res) => {
  const b = req.body || {};
  const regionCode = parseRegion(b.regionCode);
  const subtotal = Math.max(0, Number(b.subtotal || 0));
  const totalQty = Math.max(0, Math.floor(Number(b.totalQty || 0)));
  const discountCode = String(b.discountCode || '').trim();
  const customerEmail = String(b.customerEmail || '').trim().toLowerCase();

  const promoSettings = getPromoRules();
  const bulkSettings = getBulkDiscountSettings();
  const firstOrder = isCustomerFirstOrder(customerEmail);

  const resolution = resolveOrderDiscounts({
    subtotal,
    totalQty,
    regionCode,
    discountCode,
    promoSettings,
    bulkSettings,
    isFirstOrder: firstOrder,
  });

  res.json({
    ...resolution,
    isFirstOrder: firstOrder,
  });
});

app.post('/api/shipping/dhl/quote', async (req, res) => {
  const regionCode = parseRegion(req.body?.regionCode);
  const subtotalAfterDiscount = Math.max(0, Number(req.body?.subtotalAfterDiscount || 0));
  const itemCount = Math.max(1, Number(req.body?.itemCount || 1));

  const region = getRegionByCode(regionCode);
  if (!region) {
    res.status(404).json({ error: 'Region not found' });
    return;
  }

  const quotes = await getDhlQuotesForRegion({ region, subtotalAfterDiscount, itemCount });
  res.json({ quotes });
});

app.post('/api/checkout/vipps-quote', (req, res) => {
  try {
    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    if (items.length === 0) {
      res.status(400).json({ error: 'Shopping bag is empty.' });
      return;
    }
    const quote = quoteVippsNokCharge({
      items,
      shippingMethod: req.body?.shippingMethod === 'dhl_express' ? 'dhl_express' : 'dhl_economy',
      discountCode: String(req.body?.discountCode || '').trim(),
      customerEmail: String(req.body?.customerEmail || '').trim(),
      isB2B: Boolean(req.body?.isB2B),
    });
    res.json(quote);
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Could not quote the Vipps NOK amount.',
    });
  }
});

app.post('/api/checkout/orders', async (req, res) => {
  const body = req.body || {};
  const regionCode = parseRegion(body.regionCode);
  const region = getRegionByCode(regionCode);
  if (!region) {
    res.status(400).json({ error: 'Invalid region' });
    return;
  }

  const customerName = String(body.customerName || '').trim();
  const customerEmail = String(body.customerEmail || '').trim();
  const customerPhone = String(body.customerPhone || '').trim();
  const shippingAddress = String(body.shippingAddress || '').trim();
  const shippingCity = String(body.shippingCity || '').trim();
  const shippingPostalCode = String(body.shippingPostalCode || '').trim();
  const shippingCountry = String(body.shippingCountry || region.name).trim();
  const billingSameAsShipping = body.billingSameAsShipping !== false;
  const billingResolved = normalizeBillingAddress(
    {
      name: customerName,
      email: customerEmail,
      phone: customerPhone,
      address: shippingAddress,
      city: shippingCity,
      postalCode: shippingPostalCode,
      country: shippingCountry,
    },
    billingSameAsShipping,
    {
      name: body.billingName ? String(body.billingName) : undefined,
      email: body.billingEmail ? String(body.billingEmail) : undefined,
      phone: body.billingPhone ? String(body.billingPhone) : undefined,
      address: body.billingAddress ? String(body.billingAddress) : undefined,
      city: body.billingCity ? String(body.billingCity) : undefined,
      postalCode: body.billingPostalCode ? String(body.billingPostalCode) : undefined,
      country: body.billingCountry ? String(body.billingCountry) : undefined,
    }
  );
  const isB2B = Boolean(body.isB2B);
  const companyName = isB2B ? String(body.companyName || '').trim() || null : null;
  const orgNumber = isB2B ? String(body.orgNumber || '').trim() || null : null;
  const discountCode = isB2B ? '' : String(body.discountCode || '').trim();
  let notes = String(body.notes || '').trim() || null;

  if (!customerName || !customerEmail || !shippingAddress || !shippingCity || !shippingPostalCode) {
    res.status(400).json({ error: 'Please complete all required customer and shipping fields.' });
    return;
  }
  if (isB2B && !companyName) {
    res.status(400).json({ error: 'Company name is required for B2B group orders.' });
    return;
  }

  const rawItems = Array.isArray(body.items) ? body.items : [];
  if (rawItems.length === 0) {
    res.status(400).json({ error: 'Shopping bag is empty.' });
    return;
  }
  const b2bOrderPieces = isB2B
    ? rawItems.reduce(
        (sum: number, item: { quantity?: number }) =>
          sum + Math.max(0, Math.floor(Number(item?.quantity || 0))),
        0
      )
    : 0;

  const shippingMethod: ShippingMethod =
    body.shippingMethod === 'dhl_express' ? 'dhl_express' : 'dhl_economy';

  const gatewayStatus = getGatewayConfigurationStatus();
  const allowedMethods = getAvailablePaymentMethods(region, {
    stripe: gatewayStatus.stripe.configured,
    paypal: gatewayStatus.paypal.configured,
    vipps: gatewayStatus.vipps.configured,
  });
  const requestedPayment = String(body.paymentMethod || '') as PaymentMethod;
  if (!allowedMethods.includes(requestedPayment)) {
    res.status(400).json({
      error: `Payment method "${requestedPayment}" is not available. Only configured gateways are shown at checkout.`,
    });
    return;
  }

  const requestOrigin = resolveRequestOrigin(req);
  const incomingFingerprint = checkoutCartFingerprint(
    rawItems as Array<{ productId?: number; quantity?: number; tailoring?: { fit?: string; size?: string } }>
  );
  const recentOrders = db
    .prepare(
      `SELECT id, order_number, created_at, items_json, payment_method, payment_status, order_status
       FROM orders
       WHERE LOWER(customer_email) = LOWER(?)
         AND order_status != 'cancelled'
         AND created_at >= datetime('now', '-3 minutes')
       ORDER BY id DESC`
    )
    .all(customerEmail) as Array<{
    id: number;
    order_number: string;
    created_at: string;
    items_json: string;
    payment_method: string;
    payment_status: string;
    order_status: string;
  }>;
  for (const recent of recentOrders) {
    let recentItems: Array<{ productId?: number; quantity?: number; tailoring?: { fit?: string; size?: string } }> = [];
    try {
      recentItems = JSON.parse(String(recent.items_json || '[]'));
    } catch {
      recentItems = [];
    }
    if (checkoutCartFingerprint(recentItems) === incomingFingerprint) {
      res.status(409).json({
        error: `This order was already placed as ${recent.order_number} on ${recent.created_at} UTC. A second copy was not created.`,
        orderNumber: recent.order_number,
      });
      return;
    }
  }

  const transaction = db.transaction(() => {
    const seqRow = db.prepare('SELECT COALESCE(MAX(id), 0) + 1001 AS nextNum FROM orders').get() as {
      nextNum: number;
    };
    const orderNumber = `MN-2026-${seqRow.nextNum}`;

    const validatedItems: Array<{
      productId: number;
      sku: string;
      title: string;
      image: string;
      unitPrice: number;
      quantity: number;
      tailoring: BespokeTailoring;
      isPreorder: boolean;
      deliveryDays: number;
    }> = [];

    for (const item of rawItems) {
      const productId = Number(item.productId);
      const maxQty = isB2B ? 500 : 50;
      const qty = Math.max(1, Math.min(maxQty, Math.floor(Number(item.quantity || 1))));

      const row = db
        .prepare(
          `SELECT p.id, p.sku, p.primary_image, p.preorder_allowed,
                  pl.title, pl.price, pl.stock_qty
           FROM products p
           JOIN product_localizations pl ON pl.product_id = p.id AND pl.region_code = ?
           WHERE p.id = ? AND p.active = 1`
        )
        .get(regionCode, productId) as
        | {
            id: number;
            sku: string;
            primary_image: string;
            preorder_allowed: number;
            title: string;
            price: number;
            stock_qty: number;
          }
        | undefined;

      if (!row) {
        throw new Error(`Product ID ${productId} is unavailable in ${region.name}.`);
      }

      // Out-of-stock B2C shirts are accepted as pre-orders (14-day delivery).

      const fit = String(item.tailoring?.fit || '').trim() || 'Regular Fit';
      const size = String(item.tailoring?.size || '').trim() || '40 / M';
      const collar = String(item.tailoring?.collar || '').trim() || 'Spread';
      const cuff = String(item.tailoring?.cuff || '').trim() || 'Modern';

      const rawBase =
        item.tailoring?.baseMeasurements && typeof item.tailoring.baseMeasurements === 'object'
          ? (item.tailoring.baseMeasurements as Record<string, unknown>)
          : {};
      let baseMeasurements: BespokeTailoring['baseMeasurements'] = {
        shirt_length: Number(rawBase.shirt_length || 0) || undefined,
        sleeve_length: Number(rawBase.sleeve_length || 0) || undefined,
        waist: Number(rawBase.waist || 0) || undefined,
        chest: Number(rawBase.chest || 0) || undefined,
        bottom_hem: Number(rawBase.bottom_hem || 0) || undefined,
        shoulder: Number(rawBase.shoulder || 0) || undefined,
      };
      const hasBase = Object.values(baseMeasurements || {}).some((v) => Number(v || 0) > 0);
      if (!hasBase) {
        // Customer left tailoring at defaults — snapshot size-chart cm so admin/atelier always see values.
        const spec =
          (db
            .prepare(
              `SELECT * FROM tailoring_size_specs
               WHERE lower(fit) = lower(?) AND lower(size_label) = lower(?)
               LIMIT 1`
            )
            .get(fit, size) as Record<string, unknown> | undefined) ||
          (db
            .prepare(
              `SELECT * FROM tailoring_size_specs
               WHERE lower(fit) = lower(?) AND lower(size_label) LIKE lower(?)
               LIMIT 1`
            )
            .get(fit, `${String(size).split('/')[0].trim()}%`) as Record<string, unknown> | undefined);
        if (spec) {
          baseMeasurements = {
            shirt_length: Number(spec.shirt_length_cm) || undefined,
            sleeve_length: Number(spec.sleeve_length_cm) || undefined,
            waist: Number(spec.waist_cm) || undefined,
            chest: Number(spec.chest_cm) || undefined,
            bottom_hem: Number(spec.bottom_hem_cm) || undefined,
            shoulder: Number(spec.shoulder_cm) || undefined,
          };
        }
      }

      const tailoring: BespokeTailoring = {
        fit,
        size,
        collar,
        cuff,
        sleeveAdjustmentCm: Number(item.tailoring?.sleeveAdjustmentCm || 0),
        lengthAdjustmentCm: Number(item.tailoring?.lengthAdjustmentCm || 0),
        waistAdjustmentCm: Number(item.tailoring?.waistAdjustmentCm || 0),
        chestAdjustmentCm: Number(item.tailoring?.chestAdjustmentCm || 0),
        bottomHemAdjustmentCm: Number(item.tailoring?.bottomHemAdjustmentCm || 0),
        shoulderAdjustmentCm: Number(item.tailoring?.shoulderAdjustmentCm || 0),
        baseMeasurements,
        monogram: item.tailoring?.monogram
          ? String(item.tailoring.monogram).slice(0, isB2B ? 40 : 5)
          : isB2B
            ? 'B2B MOQ'
            : undefined,
      };

      const variantRow = db
        .prepare(
          'SELECT * FROM product_variants WHERE product_id = ? AND fit = ? AND size_label = ? AND active = 1'
        )
        .get(productId, tailoring.fit, tailoring.size) as Record<string, unknown> | undefined;

      const variantStockCol = `stock_${regionCode}`;
      const variantPriceCol = `price_${regionCode}`;
      let effectiveBasePrice =
        variantRow && typeof variantRow[variantPriceCol] === 'number' && Number(variantRow[variantPriceCol]) > 0
          ? Number(variantRow[variantPriceCol])
          : Number(row.price);
      if (isB2B) {
        effectiveBasePrice = estimateB2BUnitRate(effectiveBasePrice, b2bOrderPieces, regionCode);
      }

      const tailoringFee = calculateTailoringSurcharge(tailoring, regionCode);
      tailoring.tailoringSurcharge = tailoringFee;

      const effectiveUnitPrice = effectiveBasePrice + tailoringFee;

      const onHand = variantRow
        ? Math.max(0, Number(variantRow[variantStockCol] ?? 0))
        : Math.max(0, Number(row.stock_qty) || 0);
      const isPreorder = !isB2B && onHand < qty;
      const deliveryDays = isPreorder ? 14 : 7;

      const prevStock = Number(row.stock_qty);
      const deductQty = prevStock > 0 ? Math.min(prevStock, qty) : 0;
      if (deductQty > 0) {
        db.prepare(
          'UPDATE product_localizations SET stock_qty = stock_qty - ? WHERE product_id = ? AND region_code = ?'
        ).run(deductQty, productId, regionCode);

        db.prepare(
          `INSERT INTO stock_movements (
            product_id, sku, variant_label, region_code, delta_qty, previous_qty, new_qty, reason, reference_id, actor_email
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 'order_capture', ?, ?)`
        ).run(
          productId,
          row.sku,
          `${tailoring.fit} · ${tailoring.size}`,
          regionCode,
          -deductQty,
          prevStock,
          prevStock - deductQty,
          orderNumber,
          customerEmail
        );
      }

      if (variantRow) {
        const prevVStock = Number(variantRow[variantStockCol] ?? 0);
        const nextVStock = Math.max(0, prevVStock - qty);
        db.prepare(`UPDATE product_variants SET ${variantStockCol} = ? WHERE id = ?`).run(
          nextVStock,
          variantRow.id
        );
      }

      validatedItems.push({
        productId: row.id,
        sku: variantRow ? String(variantRow.sku_variant) : row.sku,
        title: row.title,
        image: row.primary_image,
        unitPrice: effectiveUnitPrice,
        quantity: qty,
        tailoring,
        isPreorder,
        deliveryDays,
      });
    }

    if (validatedItems.some((item) => item.isPreorder)) {
      notes = ['[PRE-ORDER]', notes].filter(Boolean).join(' ').trim();
    }

    const promoSettings = getPromoRules();
    const bulkSettings = getBulkDiscountSettings();
    const firstOrder = isCustomerFirstOrder(customerEmail);

    const totals = calculateCheckoutTotals({
      items: validatedItems,
      region,
      shippingMethod,
      discountCode,
      promoSettings,
      bulkSettings,
      isFirstOrder: firstOrder,
    });

    const insertRes = db
      .prepare(
        `INSERT INTO orders (
          order_number, region_code, currency_code, customer_name, customer_email, customer_phone,
          shipping_address, shipping_city, shipping_postal_code, shipping_country,
          billing_same_as_shipping, billing_name, billing_email, billing_phone,
          billing_address, billing_city, billing_postal_code, billing_country,
          is_b2b, company_name, org_number,
          subtotal, shipping_cost, discount_amount, vat_amount, total, payment_method, payment_status,
          payment_reference, shipping_method, dhl_tracking_number, dhl_status, order_status, items_json, notes
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        orderNumber,
        regionCode,
        region.currency_code,
        customerName,
        customerEmail,
        customerPhone,
        shippingAddress,
        shippingCity,
        shippingPostalCode,
        shippingCountry,
        billingSameAsShipping ? 1 : 0,
        billingResolved.name,
        billingResolved.email,
        billingResolved.phone,
        billingResolved.address,
        billingResolved.city,
        billingResolved.postalCode,
        billingResolved.country,
        isB2B ? 1 : 0,
        companyName,
        orgNumber,
        totals.subtotal,
        totals.shippingCost,
        totals.discountAmount,
        totals.vatAmount,
        totals.total,
        requestedPayment,
        'pending',
        // Column is NOT NULL — real Vipps/Stripe/PayPal ref is written after gateway session create.
        `PENDING-${orderNumber}`,
        shippingMethod,
        null,
        'pending_label',
        'pending',
        JSON.stringify(validatedItems),
        notes
      );

    return {
      orderId: Number(insertRes.lastInsertRowid),
      orderNumber,
      totals,
      customerPhone,
      customerEmail,
      customerName,
    };
  });

  try {
    const result = transaction();

    let payInit: Awaited<ReturnType<typeof initializePaymentSession>>;
    try {
      const vippsCharge =
        requestedPayment === 'vipps'
          ? region.currency_code === 'NOK'
            ? { currency: 'NOK', amount: result.totals.total }
            : quoteVippsNokCharge({
                items: rawItems,
                shippingMethod,
                discountCode,
                customerEmail: result.customerEmail,
                isB2B,
              })
          : undefined;
      if (vippsCharge) {
        db.prepare(
          'UPDATE orders SET payment_charge_currency = ?, payment_charge_amount = ? WHERE order_number = ?'
        ).run(vippsCharge.currency, vippsCharge.amount, result.orderNumber);
      }
      payInit = await initializePaymentSession({
        method: requestedPayment,
        orderNumber: result.orderNumber,
        region,
        total: result.totals.total,
        origin: requestOrigin,
        customerPhone: result.customerPhone,
        customerEmail: result.customerEmail,
        customerName: result.customerName,
        vippsCharge,
      });
    } catch (payErr) {
      db.prepare(
        `UPDATE orders SET payment_status = 'pending', order_status = 'cancelled', notes = COALESCE(notes,'') || ? WHERE order_number = ?`
      ).run(
        `\n[payment_init_failed] ${payErr instanceof Error ? payErr.message : 'Payment init failed'}`,
        result.orderNumber
      );
      res.status(502).json({
        error:
          payErr instanceof Error
            ? payErr.message
            : 'Could not start payment with the selected gateway. Check API Vault credentials.',
      });
      return;
    }

    db.prepare(
      `UPDATE orders SET payment_status = ?, payment_reference = ? WHERE order_number = ?`
    ).run(payInit.paymentStatus, payInit.paymentReference, result.orderNumber);

    const orderRow = db.prepare('SELECT * FROM orders WHERE id = ?').get(result.orderId) as Record<
      string,
      unknown
    >;
    const hydratedOrder = {
      ...orderRow,
      is_b2b: Boolean(orderRow.is_b2b),
      billing_same_as_shipping:
        orderRow.billing_same_as_shipping === undefined ? true : Boolean(orderRow.billing_same_as_shipping),
      items: JSON.parse(String(orderRow.items_json)),
    };

    const origin = requestOrigin;
    const reviewLinks = createOrGetReviewInvitesForOrder({
      orderNumber: result.orderNumber,
      regionCode,
      customerEmail,
      customerName,
      items: hydratedOrder.items,
      origin,
    });

    await dispatchAdminNewOrderEmail({
      order: hydratedOrder as unknown as Parameters<typeof dispatchAdminNewOrderEmail>[0]['order'],
      region,
    }).catch(() => null);

    // Only confirm by email once money is settled (bank awaiting transfer counts as placed).
    // Vipps/Stripe/PayPal emails fire after provider return verifies payment.
    let emailStatus: string = 'deferred';
    if (payInit.paymentStatus === 'awaiting_transfer' || payInit.paymentStatus === 'paid') {
      const emailLog = await dispatchLocalizedOrderEmail({
        type: 'order_confirmation',
        order: hydratedOrder as unknown as Parameters<typeof dispatchLocalizedOrderEmail>[0]['order'],
        region,
      }).catch(() => null);
      emailStatus = emailLog?.status || 'logged';

      await dispatchLocalizedOrderEmail({
        type: 'review_request',
        order: hydratedOrder as unknown as Parameters<typeof dispatchLocalizedOrderEmail>[0]['order'],
        region,
        reviewLinks,
      }).catch(() => null);

      const cartSessionId = String(body.cartSessionId || '').trim();
      if (cartSessionId || customerEmail) {
        try {
          if (cartSessionId) {
            db.prepare(
              `UPDATE abandoned_carts
               SET status = 'recovered', recovered_at = datetime('now'), item_count = 0, items_json = '[]', updated_at = datetime('now')
               WHERE session_id = ?`
            ).run(cartSessionId);
          }
          db.prepare(
            `UPDATE abandoned_carts
             SET status = 'recovered', recovered_at = datetime('now'), item_count = 0, items_json = '[]', updated_at = datetime('now')
             WHERE LOWER(email) = LOWER(?) AND status = 'active'`
          ).run(customerEmail);
        } catch {
          // ignore recovery bookkeeping failures
        }
      }
    }

    res.status(201).json({
      order: hydratedOrder,
      payment: payInit,
      emailStatus,
      reviewInvites: reviewLinks,
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Checkout failed' });
  }
});

/** Provider return URL — verifies Vipps/Stripe/PayPal then redirects back to storefront receipt. */
app.get('/api/payments/:provider/return', async (req, res) => {
  const provider = String(req.params.provider || '').trim() as 'vipps' | 'stripe' | 'paypal';
  const orderNumber = String(req.query.orderNumber || '').trim();
  const cancelled = String(req.query.cancelled || '') === '1';
  const sessionId = String(req.query.session_id || '').trim();
  const origin = resolveRequestOrigin(req);

  if (!['vipps', 'stripe', 'paypal'].includes(provider) || !orderNumber) {
    res.redirect(`${origin}/?payment_return=error`);
    return;
  }

  const order = db.prepare('SELECT * FROM orders WHERE order_number = ?').get(orderNumber) as
    | { region_code: string; customer_email: string; payment_method: string }
    | undefined;
  if (!order) {
    res.redirect(`${origin}/?payment_return=missing`);
    return;
  }

  const regionPath = `/${order.region_code}`;
  const receiptQs = new URLSearchParams({
    payment_return: provider,
    orderNumber,
    email: order.customer_email,
  });

  if (cancelled) {
    receiptQs.set('cancelled', '1');
    res.redirect(`${origin}${regionPath}/checkout?${receiptQs.toString()}`);
    return;
  }

  try {
    const result = await finalizeProviderPayment({
      provider,
      orderNumber,
      sessionId: sessionId || undefined,
    });
    receiptQs.set('paid', result.paid ? '1' : '0');
    if (!result.ok) receiptQs.set('error', result.message.slice(0, 120));

    if (result.paid) {
      const paidRow = db.prepare('SELECT * FROM orders WHERE order_number = ?').get(orderNumber) as
        | Record<string, unknown>
        | undefined;
      const regionCfg = getRegionByCode(parseRegion(order.region_code));
      if (paidRow && regionCfg) {
        const hydrated = {
          ...paidRow,
          is_b2b: Boolean(paidRow.is_b2b),
          billing_same_as_shipping:
            paidRow.billing_same_as_shipping === undefined
              ? true
              : Boolean(paidRow.billing_same_as_shipping),
          items: JSON.parse(String(paidRow.items_json)),
        };
        await dispatchLocalizedOrderEmail({
          type: 'order_confirmation',
          order: hydrated as unknown as Parameters<typeof dispatchLocalizedOrderEmail>[0]['order'],
          region: regionCfg,
        }).catch(() => null);
        const reviewLinks = createOrGetReviewInvitesForOrder({
          orderNumber,
          regionCode: parseRegion(order.region_code),
          customerEmail: order.customer_email,
          customerName: String(paidRow.customer_name || ''),
          items: hydrated.items,
          origin,
        });
        await dispatchLocalizedOrderEmail({
          type: 'review_request',
          order: hydrated as unknown as Parameters<typeof dispatchLocalizedOrderEmail>[0]['order'],
          region: regionCfg,
          reviewLinks,
        }).catch(() => null);
      }
    }
  } catch (err) {
    receiptQs.set('paid', '0');
    receiptQs.set(
      'error',
      (err instanceof Error ? err.message : 'Payment verification failed').slice(0, 120)
    );
  }

  res.redirect(`${origin}${regionPath}/checkout?${receiptQs.toString()}`);
});

/** Explicit status poll used by checkout receipt after return. */
app.post('/api/payments/:provider/confirm', async (req, res) => {
  const orderNumber = String(req.body?.orderNumber || '').trim();
  const provider = String(req.params.provider || '').trim() as 'vipps' | 'stripe' | 'paypal';
  const sessionId = String(req.body?.sessionId || '').trim();

  if (!['vipps', 'stripe', 'paypal'].includes(provider)) {
    res.status(400).json({ error: 'Unsupported payment provider' });
    return;
  }
  if (!orderNumber) {
    res.status(400).json({ error: 'orderNumber required' });
    return;
  }

  try {
    const result = await finalizeProviderPayment({
      provider,
      orderNumber,
      sessionId: sessionId || undefined,
    });
    const updated = db.prepare('SELECT * FROM orders WHERE order_number = ?').get(orderNumber) as
      | Record<string, unknown>
      | undefined;
    if (!updated) {
      res.status(404).json({ error: 'Order not found' });
      return;
    }
    res.json({
      ok: result.ok,
      paid: result.paid,
      message: result.message,
      order: {
        ...updated,
        is_b2b: Boolean(updated.is_b2b),
        billing_same_as_shipping:
          updated.billing_same_as_shipping === undefined
            ? true
            : Boolean(updated.billing_same_as_shipping),
        items: JSON.parse(String(updated.items_json)),
      },
    });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Payment verification failed',
    });
  }
});

app.get('/api/orders/lookup', (req, res) => {
  const orderNumber = String(req.query.orderNumber || '').trim();
  const email = String(req.query.email || '').trim().toLowerCase();
  if (!orderNumber || !email) {
    res.status(400).json({ error: 'Provide both orderNumber and email' });
    return;
  }
  const row = db
    .prepare('SELECT * FROM orders WHERE LOWER(order_number) = LOWER(?) AND LOWER(customer_email) = ?')
    .get(orderNumber, email) as Record<string, unknown> | undefined;
  if (!row) {
    res.status(404).json({ error: 'No matching order found' });
    return;
  }
  res.json({
    order: {
      ...row,
      is_b2b: Boolean(row.is_b2b),
      items: JSON.parse(String(row.items_json)),
    },
  });
});

app.post('/api/b2b/inquiries', (req, res) => {
  const b = req.body || {};
  const companyName = String(b.companyName || '').trim();
  const contactName = String(b.contactName || '').trim();
  const email = String(b.email || '').trim();
  const phone = String(b.phone || '').trim();
  const regionCode = parseRegion(b.regionCode);
  const rawItems = Array.isArray(b.items) ? b.items : [];
  const computedQtyFromItems = rawItems.reduce(
    (sum: number, item: Record<string, unknown>) => sum + Math.max(0, Number(item?.totalPieces || 0)),
    0
  );
  const estimatedQty = Math.max(5, computedQtyFromItems || Number(b.estimatedQty || 20));
  const embroideryRequested = Boolean(b.embroideryRequested);
  const notes = String(b.notes || '').trim();

  if (!companyName || !contactName || !email) {
    res.status(400).json({ error: 'Company name, contact name, and email are required.' });
    return;
  }

  const info = db
    .prepare(
      `INSERT INTO b2b_inquiries (company_name, contact_name, email, phone, region_code, estimated_qty, embroidery_requested, notes, items_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      companyName,
      contactName,
      email,
      phone,
      regionCode,
      estimatedQty,
      embroideryRequested ? 1 : 0,
      notes,
      JSON.stringify(rawItems)
    );

  res.status(201).json({ id: Number(info.lastInsertRowid), status: 'new', estimatedQty });
});

app.post('/api/newsletter', async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const regionCode = parseRegion(req.body?.regionCode);
  if (!email || !email.includes('@')) {
    res.status(400).json({ error: 'Please enter a valid email address.' });
    return;
  }

  const promoRules = getPromoRules();
  const activeCode = (promoRules.discountCode || 'MONTE10').trim().toUpperCase();

  db.prepare(
    `INSERT INTO newsletter_subscribers (email, region_code, discount_code, status, mailchimp_status)
     VALUES (?, ?, ?, 'subscribed', 'pending_sync')
     ON CONFLICT(email) DO UPDATE SET region_code = excluded.region_code, discount_code = excluded.discount_code, status = 'subscribed'`
  ).run(email, regionCode, activeCode);

  const mcResult = await syncSubscriberToMailchimp({ email, regionCode });
  db.prepare(
    `UPDATE newsletter_subscribers
     SET mailchimp_status = ?, mailchimp_member_id = ?, synced_at = CASE WHEN ? = 'synced' THEN datetime('now') ELSE synced_at END
     WHERE email = ?`
  ).run(mcResult.status, mcResult.memberId, mcResult.status, email);

  const firstOrderEligible = !promoRules.firstOrderOnly || isCustomerFirstOrder(email);

  res.json({
    subscribed: true,
    discountCode: activeCode,
    discountPct: promoRules.discountPct,
    firstOrderOnly: promoRules.firstOrderOnly,
    firstOrderEligible,
    alreadyClaimedOrUsed: promoRules.firstOrderOnly && !firstOrderEligible,
    mailchimpStatus: mcResult.status,
  });
});

// ---------------------------------------------------------------------------
// AI SHOPPING CONCIERGE & AUTONOMOUS AGENT (GEMINI / OPENAI)
// ---------------------------------------------------------------------------

app.post('/api/ai/chat', async (req, res) => {
  const aiSettings = getAiSettingsInternal();
  if (!aiSettings.enabled) {
    res.status(403).json({ error: 'AI concierge & shopping agent is currently disabled by store administration.' });
    return;
  }

  const body = req.body || {};
  const regionCode = parseRegion(body.regionCode);
  const message = String(body.message || '').trim();
  const history = Array.isArray(body.history) ? body.history.slice(-6) : [];
  const cartQty = Math.max(0, Math.floor(Number(body.cartQty || 0)));
  const cartSubtotal = Math.max(0, Number(body.cartSubtotal || 0));
  const firstOrderEligible = body.firstOrderEligible !== undefined ? Boolean(body.firstOrderEligible) : true;
  const activePromoCode = body.activePromoCode ? String(body.activePromoCode).trim() : '';
  const pendingOffer = body.pendingOffer && typeof body.pendingOffer === 'object' ? body.pendingOffer : null;
  const currentProductSlug = body.currentProductSlug ? String(body.currentProductSlug).trim() : null;

  if (!message) {
    res.status(400).json({ error: 'Please provide a message or shopping request.' });
    return;
  }

  const region = getRegionByCode(regionCode);
  const products = db
    .prepare(
      `SELECT p.id, p.sku, p.slug, p.category_slug, p.category_slugs_json, p.fabric_spec, p.preorder_allowed, p.primary_image, p.sizes_json,
              pl.title, pl.subtitle, pl.price, pl.stock_qty
       FROM products p
       JOIN product_localizations pl ON pl.product_id = p.id AND pl.region_code = ?
       WHERE p.active = 1
       ORDER BY p.is_featured DESC, p.id ASC`
    )
    .all(regionCode) as Array<Record<string, unknown>>;

  const promoRules = getPromoRules();
  const bulkRules = getBulkDiscountSettings();

  const listingStockByProduct = loadListingStockByProduct(regionCode);
  const agentProducts: AgentCatalogProduct[] = products.map((p) => {
    const categorySlugs = parseCategorySlugs(p.category_slug, p.category_slugs_json);
    const pid = Number(p.id);
    return {
      id: pid,
      slug: String(p.slug),
      sku: String(p.sku),
      title: formatStorefrontProductTitle(String(p.title), regionCode),
      category_slug: categorySlugs[0] || String(p.category_slug),
      category_slugs: categorySlugs,
      fabric_spec: String(p.fabric_spec),
      price: Number(p.price),
      primary_image: String(p.primary_image),
      stock_qty: resolveListingStockQty(Number(p.stock_qty), listingStockByProduct.get(pid) || []),
      preorder_allowed: Boolean(p.preorder_allowed),
      sizes: JSON.parse(String(p.sizes_json || '[]')) as string[],
    };
  });

  const catalogDigest = agentProducts.map((p) => ({
    slug: p.slug,
    sku: p.sku,
    title: p.title,
    categories: p.category_slugs || [p.category_slug],
    fabric: p.fabric_spec,
    price: p.price,
    currency: region?.currency_code || 'USD',
    stock: p.stock_qty,
    preorder: p.preorder_allowed,
    sizes: p.sizes,
  }));

  const openaiKey = (aiSettings.openaiApiKey || getResolvedSecret('OPENAI_API_KEY') || '').trim();
  const geminiKey = (aiSettings.geminiApiKey || getResolvedSecret('GEMINI_API_KEY') || '').trim();
  const hasProviderKey = aiSettings.activeProvider === 'openai' ? Boolean(openaiKey) : Boolean(geminiKey);

  const mapRecommendedProducts = (slugs: string[]) => {
    const slugSet = new Set(slugs.map((s) => String(s).trim()));
    return agentProducts
      .filter((p) => slugSet.has(p.slug))
      .slice(0, 3)
      .map((p) => ({
        id: p.id,
        slug: p.slug,
        sku: p.sku,
        title: p.title,
        price: p.price,
        primary_image: p.primary_image,
        stock_qty: p.stock_qty,
        preorder_allowed: p.preorder_allowed,
        sizes: p.sizes,
      }));
  };

  if (!hasProviderKey) {
    const decision = evaluateStorefrontAgentTurn({
      message,
      regionCode,
      products: agentProducts,
      cartQty,
      cartSubtotal,
      firstOrderEligible,
      activePromoCode,
      promoRules,
      bulkRules,
      pendingOffer,
      currentProductSlug,
    });
    res.json({
      provider: 'storefront_router',
      reply: decision.reply,
      recommendedProducts: mapRecommendedProducts(decision.recommendedSlugs),
      agentAction: decision.agentAction,
      pendingOffer: decision.pendingOffer,
      suggestedReplies: decision.suggestedReplies,
    });
    return;
  }

  const languageName =
    regionCode === 'no' ? 'Norwegian' : regionCode === 'it' ? 'Italian' : regionCode === 'vn' ? 'Vietnamese' : 'English';

  const systemInstruction = `You are the warm, knowledgeable Italian shirt tailor & personal shopping agent for MONTE NAPOLEONE 1974 (founded in Treviso, Italy in 1974, Nordic showroom at Gulbrandsens Agencies AS, Maridalsveien 87, 0461 Oslo, Norway).
Respond naturally like a human atelier tailor in ${languageName}.
Active storefront region: ${region?.name || 'International'} (${region?.currency_code || 'USD'}, ${region?.warehouse_name || 'Treviso Hub'}).
Live shopper bag state: ${cartQty} item(s), subtotal ${cartSubtotal} ${region?.currency_code || 'USD'}, active promo: ${activePromoCode || 'none'}, first-order eligible: ${firstOrderEligible ? 'yes' : 'no'}.
Pending proposal from previous turn: ${pendingOffer ? JSON.stringify(pendingOffer) : 'none'}.
Currently viewed product slug: ${currentProductSlug || 'none'}.
Tailoring policy: every shirt includes complimentary shirt length and sleeve length adjustments (+/- 4 cm). Chest, shoulder, waist, and hip/bottom hem can also be tailor-made, but those alterations cost extra. Never say that only sleeve length and shirt length can be tailored.
First-order promo code: ${promoRules.popupEnabled ? `${promoRules.discountCode} (${promoRules.discountPct}% off${promoRules.firstOrderOnly ? ', first order only' : ''})` : 'currently disabled'}.
Bulk discounts: ${bulkRules.enabled ? bulkRules.tiers.map((t) => `${t.minQty}+ shirts = ${t.discountPct}% off`).join(', ') : 'currently disabled'}.
B2B corporate uniforms minimum: 20 pieces per color.
Available live regional catalog:
${JSON.stringify(catalogDigest)}

Interactive Shopping Agent Rules:
1. When recommending a product, end with a friendly prompt like "Do you like this? Say 'yes' and I'll add it to your bag" and set pendingOffer={kind:"product", productSlug, size, fit}.
2. When pendingOffer is active and the user confirms ("yes", "ja", "sì", "có", "add it", etc.):
   - If pendingOffer.kind === "product": emit agentAction={type:"add_to_cart", productSlug, size, fit}, and offer applicable first-order discount (${promoRules.discountCode}) or bulk savings, asking to apply & proceed to checkout (set pendingOffer={kind:"discount", couponCode} or {kind:"checkout"}).
   - If pendingOffer.kind === "discount": emit agentAction={type:"apply_coupon", couponCode} and set pendingOffer={kind:"checkout"} or tell them they're ready for checkout.
   - If pendingOffer.kind === "checkout": emit agentAction={type:"open_checkout"}.
3. When the user wants to browse a section/page, use agentAction types: "open_category", "open_product", "open_b2b", "open_about", "open_checkout", "switch_region", "apply_coupon", or "add_to_cart".

Return ONLY valid JSON with:
- "reply": friendly, concise conversational answer (no markdown headings)
- "recommendedSlugs": array of up to 3 matching product "slug" values from the catalog above (only real slugs!)
- "agentAction": optional object with "type" in ["add_to_cart", "open_product", "switch_region", "apply_coupon", "open_category", "open_about", "open_b2b", "open_checkout"], plus optional "productSlug", "size", "fit", "categorySlug", "regionCode", "couponCode".
- "pendingOffer": optional object { "kind": "product" | "discount" | "checkout", "productSlug"?: string, "size"?: string, "fit"?: string, "couponCode"?: string }
- "suggestedReplies": array of 1 to 3 short quick-reply button labels for the shopper.`;

  const conversationLines = history
    .map((m: Record<string, unknown>) => `${m.role === 'user' ? 'Shopper' : 'Tailor'}: ${String(m.content || '')}`)
    .join('\n');
  const fullUserPrompt = conversationLines ? `${conversationLines}\nShopper: ${message}` : message;

  try {
    let parsed: {
      reply?: string;
      recommendedSlugs?: string[];
      agentAction?: AiAgentAction | null;
      pendingOffer?: Record<string, unknown> | null;
      suggestedReplies?: string[];
    } = {};

    if (aiSettings.activeProvider === 'openai') {
      const openaiRes = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${openaiKey}`,
        },
        body: JSON.stringify({
          model: aiSettings.openaiModel || 'gpt-4o-mini',
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: systemInstruction },
            { role: 'user', content: fullUserPrompt },
          ],
        }),
      });

      const openaiData = (await openaiRes.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
        error?: { message?: string };
      };
      if (!openaiRes.ok) {
        res.status(502).json({
          error: openaiData.error?.message || `OpenAI API returned HTTP ${openaiRes.status}`,
        });
        return;
      }

      const rawText = openaiData.choices?.[0]?.message?.content || '{}';
      parsed = JSON.parse(rawText);
    } else {
      const ai = new GoogleGenAI({
        apiKey: geminiKey,
        apiVersion: 'v1beta',
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      });

      const primaryModel = aiSettings.geminiModel || 'gemini-4-hydrogen';
      const invokeGemini = (modelName: string) =>
        ai.models.generateContent({
          model: modelName,
          contents: fullUserPrompt,
          config: {
            systemInstruction,
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                reply: { type: Type.STRING },
                recommendedSlugs: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
                agentAction: {
                  type: Type.OBJECT,
                  nullable: true,
                  properties: {
                    type: { type: Type.STRING },
                    productSlug: { type: Type.STRING, nullable: true },
                    size: { type: Type.STRING, nullable: true },
                    fit: { type: Type.STRING, nullable: true },
                    categorySlug: { type: Type.STRING, nullable: true },
                    regionCode: { type: Type.STRING, nullable: true },
                    couponCode: { type: Type.STRING, nullable: true },
                  },
                },
                pendingOffer: {
                  type: Type.OBJECT,
                  nullable: true,
                  properties: {
                    kind: { type: Type.STRING },
                    productSlug: { type: Type.STRING, nullable: true },
                    size: { type: Type.STRING, nullable: true },
                    fit: { type: Type.STRING, nullable: true },
                    couponCode: { type: Type.STRING, nullable: true },
                  },
                },
                suggestedReplies: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
              },
              required: ['reply', 'recommendedSlugs'],
            },
          },
        });

      let response;
      try {
        response = await invokeGemini(primaryModel);
      } catch (primaryErr) {
        const msg = primaryErr instanceof Error ? primaryErr.message : String(primaryErr);
        const isTransient = msg.includes('503') || msg.includes('UNAVAILABLE') || msg.includes('high demand');
        if (isTransient && primaryModel !== 'gemini-3.1-flash-lite') {
          response = await invokeGemini('gemini-3.1-flash-lite');
        } else {
          throw primaryErr;
        }
      }

      const rawText = response.text || '{}';
      parsed = JSON.parse(rawText);
    }

    const recommendedProducts = mapRecommendedProducts(
      Array.isArray(parsed.recommendedSlugs) ? parsed.recommendedSlugs : []
    );

    const fallbackSlug =
      String(
        parsed.agentAction?.productSlug ||
          pendingOffer?.productSlug ||
          parsed.pendingOffer?.productSlug ||
          recommendedProducts[0]?.slug ||
          currentProductSlug ||
          ''
      ).trim() || undefined;

    let normalizedAction: AiAgentAction | null = parsed.agentAction ? { ...parsed.agentAction } : null;
    if (normalizedAction) {
      if (normalizedAction.type === 'add_to_cart') {
        if (!normalizedAction.productSlug && fallbackSlug) {
          normalizedAction.productSlug = fallbackSlug;
        }
        if (!normalizedAction.size && (pendingOffer?.size || parsed.pendingOffer?.size)) {
          normalizedAction.size = String(pendingOffer?.size || parsed.pendingOffer?.size);
        }
        if (!normalizedAction.fit && (pendingOffer?.fit || parsed.pendingOffer?.fit)) {
          const rawFit = String(pendingOffer?.fit || parsed.pendingOffer?.fit);
          if (rawFit === 'Regular Fit' || rawFit === 'Slim Fit' || rawFit === 'Contemporary Fit') {
            normalizedAction.fit = rawFit;
          }
        }
      } else if (normalizedAction.type === 'open_product') {
        if (!normalizedAction.productSlug && fallbackSlug) {
          normalizedAction.productSlug = fallbackSlug;
        }
      } else if (normalizedAction.type === 'apply_coupon') {
        if (!normalizedAction.couponCode) {
          normalizedAction.couponCode = String(
            pendingOffer?.couponCode || parsed.pendingOffer?.couponCode || promoRules.discountCode || 'MONTE10'
          )
            .trim()
            .toUpperCase();
        }
      }
    }

    const normalizedPendingOffer = parsed.pendingOffer ? { ...parsed.pendingOffer } : null;
    if (normalizedPendingOffer?.kind === 'product' && !normalizedPendingOffer.productSlug && fallbackSlug) {
      normalizedPendingOffer.productSlug = fallbackSlug;
    }
    if (normalizedPendingOffer?.kind === 'discount' && !normalizedPendingOffer.couponCode) {
      normalizedPendingOffer.couponCode = (promoRules.discountCode || 'MONTE10').trim().toUpperCase();
    }

    res.json({
      provider: aiSettings.activeProvider,
      reply: String(parsed.reply || ''),
      recommendedProducts,
      agentAction: normalizedAction,
      pendingOffer: normalizedPendingOffer,
      suggestedReplies: Array.isArray(parsed.suggestedReplies) ? parsed.suggestedReplies.slice(0, 3) : [],
    });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'AI provider request failed.',
    });
  }
});

// Human Voice Text-to-Speech via Gemini TTS (returns complete audio/wav)
app.post('/api/ai/tts', async (req, res) => {
  const aiSettings = getAiSettingsInternal();
  if (!aiSettings.enabled) {
    res.status(403).json({ error: 'AI concierge is disabled.' });
    return;
  }

  const body = req.body || {};
  const text = String(body.text || '').trim().slice(0, 1400);
  const regionCode = parseRegion(body.regionCode);
  if (!text) {
    res.status(400).json({ error: 'Text is required for voice synthesis.' });
    return;
  }

  const geminiKey = (aiSettings.geminiApiKey || getResolvedSecret('GEMINI_API_KEY') || '').trim();
  if (!geminiKey) {
    res.json({
      audioBase64: null,
      mimeType: null,
      fallbackBrowserSpeech: true,
    });
    return;
  }

  const voiceStyle =
    regionCode === 'no'
      ? 'Warm, calm luxury Norwegian-speaking menswear tailor in Oslo speaking naturally and reassuringly'
      : regionCode === 'it'
      ? 'Warm, refined Italian master shirtmaker in Treviso speaking naturally with understated elegance'
      : regionCode === 'vn'
      ? 'Warm, courteous Vietnamese bespoke tailor speaking clearly, politely, and naturally'
      : 'Warm, articulate Italian master shirt tailor speaking conversational English naturally like an in-atelier stylist';

  try {
    const ai = new GoogleGenAI({
      apiKey: geminiKey,
      apiVersion: 'v1beta',
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
    const response = await ai.models.generateContent({
      model: 'gemini-3.8-flash-lite-tts',
      contents: [
        {
          role: 'user',
          parts: [
            {
              text,
              speechMetadata: {
                style: voiceStyle,
              },
            },
          ],
        },
      ],
      config: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName: 'Charon' },
          },
        },
      },
    });

    const audioBase64 = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
    if (!audioBase64) {
      res.status(502).json({ error: 'Voice synthesis returned empty audio.' });
      return;
    }

    res.json({
      audioBase64,
      mimeType: 'audio/wav',
      fallbackBrowserSpeech: false,
    });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Gemini voice synthesis failed.',
    });
  }
});

// Speech-to-Text Transcription via Gemini Audio Transcription
app.post('/api/ai/transcribe', async (req, res) => {
  const aiSettings = getAiSettingsInternal();
  if (!aiSettings.enabled) {
    res.status(403).json({ error: 'AI concierge is disabled.' });
    return;
  }

  const body = req.body || {};
  const audioBase64 = String(body.audioBase64 || '').trim();
  const mimeType = String(body.mimeType || 'audio/webm').trim();
  const regionCode = parseRegion(body.regionCode);

  if (!audioBase64) {
    res.status(400).json({ error: 'Audio recording payload is required.' });
    return;
  }

  const geminiKey = (aiSettings.geminiApiKey || getResolvedSecret('GEMINI_API_KEY') || '').trim();
  if (!geminiKey) {
    res.status(503).json({
      error: 'Gemini API key is not configured for server audio transcription.',
      noGeminiKey: true,
    });
    return;
  }

  const languageHint =
    regionCode === 'no' ? 'Norwegian' : regionCode === 'it' ? 'Italian' : regionCode === 'vn' ? 'Vietnamese' : 'English';

  try {
    const ai = new GoogleGenAI({
      apiKey: geminiKey,
      apiVersion: 'v1beta',
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
    const response = await ai.models.generateContent({
      model: 'gemini-3.5-transcribe',
      contents: {
        parts: [
          {
            inlineData: {
              mimeType,
              data: audioBase64,
            },
          },
          {
            text: `Transcribe the spoken shopper message accurately (primary storefront language hint: ${languageHint}). Return ONLY the plain spoken transcript without quotes or commentary.`,
          },
        ],
      },
    });

    res.json({
      transcript: String(response.text || '').trim(),
    });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Speech transcription failed.',
    });
  }
});

// ---------------------------------------------------------------------------
// AUTH & FIRST-RUN OWNER CLAIM ROUTES
// ---------------------------------------------------------------------------

app.get('/api/auth/status', (req, res) => {
  const ownerRow = db.prepare(`SELECT id FROM users WHERE role = 'owner' AND active = 1 LIMIT 1`).get();
  const hasEnvPasscode = Boolean(process.env.ADMIN_PASSCODE?.trim());
  const token = extractBearerToken(req);
  const user = getUserByToken(token);

  res.json({
    needsOwnerClaim: !ownerRow && !hasEnvPasscode,
    hasEnvPasscode,
    user,
  });
});

app.post('/api/auth/claim-owner', (req, res) => {
  const existingOwner = db.prepare(`SELECT id FROM users WHERE role = 'owner' LIMIT 1`).get();
  if (existingOwner || process.env.ADMIN_PASSCODE?.trim()) {
    res.status(409).json({ error: 'Owner account is already configured.' });
    return;
  }

  const name = String(req.body?.name || '').trim();
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');

  if (!name || !email || !email.includes('@') || password.length < 6) {
    res.status(400).json({ error: 'Provide owner name, valid email, and password (min 6 chars).' });
    return;
  }

  const hash = hashPassword(password);
  const info = db
    .prepare(
      `INSERT INTO users (email, name, password_hash, role, permissions_json, assigned_regions_json, active)
       VALUES (?, ?, ?, 'owner', ?, ?, 1)`
    )
    .run(email, name, hash, JSON.stringify(OWNER_PERMISSIONS), JSON.stringify(['en', 'no', 'it', 'vn']));

  const userId = Number(info.lastInsertRowid);
  const token = createSession(userId);
  const userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as Parameters<typeof mapUserRow>[0];
  const user = mapUserRow(userRow);
  logAudit(user, 'OWNER_CLAIMED', 'system', 'Initial owner account claimed');

  res.status(201).json({ token, user });
});

app.post('/api/auth/login', (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  if (!password) {
    res.status(400).json({ error: 'Password is required.' });
    return;
  }

  const envPasscode = process.env.ADMIN_PASSCODE?.trim();
  if (envPasscode && password === envPasscode) {
    let ownerRow = db.prepare(`SELECT * FROM users WHERE role = 'owner' LIMIT 1`).get() as
      | Parameters<typeof mapUserRow>[0]
      | undefined;
    if (!ownerRow) {
      const ownerEmail = email || 'owner@montenapoleone1974.com';
      const hash = hashPassword(envPasscode);
      const info = db
        .prepare(
          `INSERT INTO users (email, name, password_hash, role, permissions_json, assigned_regions_json, active)
           VALUES (?, 'Owner', ?, 'owner', ?, ?, 1)`
        )
        .run(ownerEmail, hash, JSON.stringify(OWNER_PERMISSIONS), JSON.stringify(['en', 'no', 'it', 'vn']));
      ownerRow = db.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid) as Parameters<
        typeof mapUserRow
      >[0];
    }
    const token = createSession(ownerRow.id);
    res.json({ token, user: mapUserRow(ownerRow) });
    return;
  }

  if (!email) {
    res.status(400).json({ error: 'Email and password are required.' });
    return;
  }

  const row = db.prepare('SELECT * FROM users WHERE LOWER(email) = ? AND active = 1').get(email) as
    | Parameters<typeof mapUserRow>[0]
    | undefined;
  if (!row || !verifyPassword(password, row.password_hash)) {
    res.status(401).json({ error: 'Invalid email or password.' });
    return;
  }

  const token = createSession(row.id);
  res.json({ token, user: mapUserRow(row) });
});

/** Emergency owner password reset when ADMIN_PASSCODE is configured in .env */
app.post('/api/auth/reset-owner-password', (req, res) => {
  const envPasscode = process.env.ADMIN_PASSCODE?.trim();
  if (!envPasscode) {
    res.status(403).json({
      error: 'Boutique recovery is not configured. Ask your technical partner to enable owner recovery.',
    });
    return;
  }

  const passcode = String(req.body?.adminPasscode || req.body?.passcode || '');
  const newPassword = String(req.body?.newPassword || '');
  const email = String(req.body?.email || '').trim().toLowerCase();

  if (passcode !== envPasscode) {
    res.status(401).json({ error: 'Invalid admin passcode.' });
    return;
  }
  if (newPassword.length < 6) {
    res.status(400).json({ error: 'New password must be at least 6 characters.' });
    return;
  }

  let ownerRow = db.prepare(`SELECT * FROM users WHERE role = 'owner' LIMIT 1`).get() as
    | Parameters<typeof mapUserRow>[0]
    | undefined;

  const hash = hashPassword(newPassword);
  if (!ownerRow) {
    const ownerEmail = email || 'owner@montenapoleone1974.com';
    const info = db
      .prepare(
        `INSERT INTO users (email, name, password_hash, role, permissions_json, assigned_regions_json, active)
         VALUES (?, 'Owner', ?, 'owner', ?, ?, 1)`
      )
      .run(ownerEmail, hash, JSON.stringify(OWNER_PERMISSIONS), JSON.stringify(['en', 'no', 'it', 'vn']));
    ownerRow = db.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid) as Parameters<
      typeof mapUserRow
    >[0];
  } else {
    if (email && email.includes('@') && email !== ownerRow.email) {
      db.prepare('UPDATE users SET email = ?, password_hash = ? WHERE id = ?').run(
        email,
        hash,
        ownerRow.id
      );
    } else {
      db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hash, ownerRow.id);
    }
    ownerRow = db.prepare('SELECT * FROM users WHERE id = ?').get(ownerRow.id) as Parameters<
      typeof mapUserRow
    >[0];
  }

  const token = createSession(ownerRow.id);
  logAudit(mapUserRow(ownerRow), 'OWNER_PASSWORD_RESET', 'system', 'Owner password reset via ADMIN_PASSCODE');
  res.json({ token, user: mapUserRow(ownerRow), message: 'Owner password updated.' });
});

app.post('/api/auth/register', async (req, res) => {
  const name = String(req.body?.name || '').trim();
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  const regionCode = parseRegion(req.body?.regionCode);
  const subscribeRequested = req.body?.subscribeNewsletter !== false;

  if (!name || !email || !email.includes('@') || password.length < 6) {
    res.status(400).json({ error: 'Provide name, valid email, and password (min 6 chars).' });
    return;
  }

  const existing = db.prepare('SELECT id FROM users WHERE LOWER(email) = ?').get(email);
  if (existing) {
    res.status(409).json({ error: 'An account with this email already exists.' });
    return;
  }

  const hash = hashPassword(password);
  const info = db
    .prepare(
      `INSERT INTO users (email, name, password_hash, role, permissions_json, assigned_regions_json, active)
       VALUES (?, ?, ?, 'customer', '{}', '["en","no","it","vn"]', 1)`
    )
    .run(email, name, hash);

  const userId = Number(info.lastInsertRowid);
  const token = createSession(userId);
  const userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as Parameters<typeof mapUserRow>[0];

  let mailchimpStatus: string | null = null;
  let discountCode: string | null = null;
  const authSettings = getCustomerAuthSettings();
  if (authSettings.autoSubscribeMailchimp && subscribeRequested) {
    const promoRules = getPromoRules();
    const activeCode = (promoRules.discountCode || 'MONTE10').trim().toUpperCase();
    db.prepare(
      `INSERT INTO newsletter_subscribers (email, region_code, discount_code, status, mailchimp_status)
       VALUES (?, ?, ?, 'subscribed', 'pending_sync')
       ON CONFLICT(email) DO UPDATE SET region_code = excluded.region_code, status = 'subscribed'`
    ).run(email, regionCode, activeCode);
    const mcResult = await syncSubscriberToMailchimp({ email, regionCode });
    db.prepare(
      `UPDATE newsletter_subscribers
       SET mailchimp_status = ?, mailchimp_member_id = ?, synced_at = CASE WHEN ? = 'synced' THEN datetime('now') ELSE synced_at END
       WHERE email = ?`
    ).run(mcResult.status, mcResult.memberId, mcResult.status, email);
    mailchimpStatus = mcResult.status;
    discountCode = activeCode;
  }

  res.status(201).json({
    token,
    user: mapUserRow(userRow),
    mailchimpStatus,
    discountCode,
  });
});

app.get('/api/auth/google/url', (req, res) => {
  const settings = getCustomerAuthSettings();
  const origin = resolveRequestOrigin(req);
  const redirectUri = `${origin}/api/auth/google/callback`;
  if (!settings.googleLoginEnabled) {
    res.status(403).json({ error: 'Customer Gmail login is currently disabled in Store Settings.', callbackUrl: redirectUri });
    return;
  }
  const regionCode = parseRegion(req.query.region);
  const subscribeNewsletter = req.query.subscribe !== '0';
  const state = crypto.randomBytes(20).toString('hex');
  googleOauthStates.set(state, {
    regionCode,
    subscribeNewsletter,
    redirectUri,
    expiresAt: Date.now() + 10 * 60 * 1000,
  });
  const built = buildGoogleAuthorizeUrl(redirectUri, state);
  if (!built.url) {
    googleOauthStates.delete(state);
    res.status(400).json({ error: built.error || 'Google OAuth keys missing.', callbackUrl: redirectUri });
    return;
  }
  res.json({ url: built.url, callbackUrl: redirectUri });
});

app.get(['/api/auth/google/callback', '/api/auth/google/callback/'], async (req, res) => {
  const renderPopupError = (message: string) => {
    const safePayload = JSON.stringify({ type: 'MN_GOOGLE_AUTH_ERROR', error: message }).replace(/</g, '\\u003c');
    res
      .status(400)
      .setHeader('Content-Type', 'text/html; charset=utf-8')
      .send(
        `<!doctype html><html><body style="font-family:Inter,Arial,sans-serif;padding:36px;background:#F7F7F7;color:#1A1A1A;">
          <div style="max-width:440px;margin:0 auto;background:#fff;border:1px solid #e5e5e5;padding:24px;">
            <h1 style="font-size:15px;margin:0 0 8px;text-transform:uppercase;color:#142B4E;">Gmail Sign-In</h1>
            <p style="font-size:13px;line-height:1.6;">${escapeHtmlAttr(message)}</p>
          </div>
          <script>
            try { if (window.opener) window.opener.postMessage(${safePayload}, '*'); } catch (e) {}
          </script>
        </body></html>`
      );
  };

  const oauthError = String(req.query.error || '').trim();
  if (oauthError) {
    renderPopupError(`Google authentication cancelled (${oauthError}).`);
    return;
  }

  const code = String(req.query.code || '').trim();
  const state = String(req.query.state || '').trim();
  const stateEntry = googleOauthStates.get(state);
  if (!state || !stateEntry || stateEntry.expiresAt < Date.now()) {
    renderPopupError('OAuth session expired or invalid CSRF state. Please try signing in again.');
    return;
  }
  googleOauthStates.delete(state);
  if (!code) {
    renderPopupError('Missing Google authorization code.');
    return;
  }

  const profile = await exchangeGoogleOAuthCode(code, stateEntry.redirectUri);
  if (!profile.ok || !profile.email) {
    renderPopupError(profile.error || 'Could not authenticate Gmail account.');
    return;
  }

  let userRow = db.prepare('SELECT * FROM users WHERE LOWER(email) = ?').get(profile.email) as
    | (Parameters<typeof mapUserRow>[0] & { active: number })
    | undefined;

  if (!userRow) {
    const randomHash = hashPassword(crypto.randomBytes(24).toString('hex'));
    const ins = db
      .prepare(
        `INSERT INTO users (email, name, password_hash, role, permissions_json, assigned_regions_json, active)
         VALUES (?, ?, ?, 'customer', '{}', '["en","no","it","vn"]', 1)`
      )
      .run(profile.email, profile.name || profile.email, randomHash);
    userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(ins.lastInsertRowid) as
      | (Parameters<typeof mapUserRow>[0] & { active: number })
      | undefined;
  } else if (!userRow.active) {
    renderPopupError('This account is suspended.');
    return;
  }

  if (!userRow) {
    renderPopupError('Failed to create customer session.');
    return;
  }

  const token = createSession(userRow.id);
  const authUser = mapUserRow(userRow);

  let mailchimpStatus: string | null = null;
  let discountCode: string | null = null;
  const authSettings = getCustomerAuthSettings();
  if (authSettings.autoSubscribeMailchimp && stateEntry.subscribeNewsletter) {
    const promoRules = getPromoRules();
    const activeCode = (promoRules.discountCode || 'MONTE10').trim().toUpperCase();
    db.prepare(
      `INSERT INTO newsletter_subscribers (email, region_code, discount_code, status, mailchimp_status)
       VALUES (?, ?, ?, 'subscribed', 'pending_sync')
       ON CONFLICT(email) DO UPDATE SET region_code = excluded.region_code, status = 'subscribed'`
    ).run(profile.email, stateEntry.regionCode, activeCode);
    const mcResult = await syncSubscriberToMailchimp({
      email: profile.email,
      regionCode: stateEntry.regionCode,
    });
    db.prepare(
      `UPDATE newsletter_subscribers
       SET mailchimp_status = ?, mailchimp_member_id = ?, synced_at = CASE WHEN ? = 'synced' THEN datetime('now') ELSE synced_at END
       WHERE email = ?`
    ).run(mcResult.status, mcResult.memberId, mcResult.status, profile.email);
    mailchimpStatus = mcResult.status;
    discountCode = activeCode;
  }

  const safePayload = JSON.stringify({
    type: 'MN_GOOGLE_AUTH_SUCCESS',
    token,
    user: authUser,
    mailchimpStatus,
    discountCode,
  }).replace(/</g, '\\u003c');

  res
    .status(200)
    .setHeader('Content-Type', 'text/html; charset=utf-8')
    .send(
      `<!doctype html><html><body style="font-family:Inter,Arial,sans-serif;padding:40px;background:#F7F7F7;color:#1A1A1A;text-align:center;">
        <div style="max-width:420px;margin:0 auto;background:#fff;border:1px solid #e5e5e5;padding:28px;">
          <h1 style="font-size:15px;margin:0 0 8px;text-transform:uppercase;color:#142B4E;">Monte Napoleone 1974</h1>
          <p style="font-size:13px;line-height:1.6;">Signed in as ${escapeHtmlAttr(authUser.email)}. Closing window...</p>
        </div>
        <script>
          (function() {
            var payload = ${safePayload};
            if (window.opener) {
              window.opener.postMessage(payload, '*');
              window.close();
            } else {
              window.location.href = '/en/account';
            }
          })();
        </script>
      </body></html>`
    );
});

app.get('/api/account/orders', requireAuth, (req: AuthedRequest, res) => {
  const email = String(req.authUser?.email || '').trim().toLowerCase();
  if (!email) {
    res.json({ orders: [] });
    return;
  }
  const rows = db
    .prepare('SELECT * FROM orders WHERE LOWER(customer_email) = ? ORDER BY id DESC LIMIT 30')
    .all(email) as Array<Record<string, unknown>>;
  const reviewedRows = db
    .prepare('SELECT product_id FROM product_reviews WHERE LOWER(customer_email) = ?')
    .all(email) as Array<{ product_id: number }>;
  const reviewedProdSet = new Set<number>(reviewedRows.map((r) => Number(r.product_id)));
  const origin = resolveRequestOrigin(req);

  res.json({
    orders: rows.map((r) => {
      const items = JSON.parse(String(r.items_json || '[]')) as Array<{
        productId: number;
        sku?: string;
        title?: string;
        image?: string;
      }>;
      const rc = parseRegion(r.region_code);
      const invites = createOrGetReviewInvitesForOrder({
        orderNumber: String(r.order_number),
        regionCode: rc,
        customerEmail: email,
        customerName: String(r.customer_name || req.authUser?.name || ''),
        items,
        origin,
      }).map((inv) => ({
        ...inv,
        alreadyReviewed: reviewedProdSet.has(inv.productId),
      }));
      return {
        ...r,
        is_b2b: Boolean(r.is_b2b),
        items,
        reviewInvites: invites,
      };
    }),
  });
});

app.post('/api/auth/logout', (req, res) => {
  const token = extractBearerToken(req);
  if (token) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
  }
  res.json({ ok: true });
});

/** Signed-in owner/staff: update own name, email, and/or password. */
app.patch('/api/auth/profile', requireStaffOrOwner, (req: AuthedRequest, res) => {
  const user = req.authUser!;
  const name = String(req.body?.name || '').trim();
  const email = String(req.body?.email || '').trim().toLowerCase();
  const currentPassword = String(req.body?.currentPassword || '');
  const newPassword = String(req.body?.newPassword || '');

  if (!name || name.length < 2) {
    res.status(400).json({ error: 'Please enter your full name.' });
    return;
  }
  if (!email || !email.includes('@')) {
    res.status(400).json({ error: 'Please enter a valid email address.' });
    return;
  }

  const existing = db
    .prepare('SELECT id, email FROM users WHERE lower(email) = lower(?) AND id != ?')
    .get(email, user.id) as { id: number } | undefined;
  if (existing) {
    res.status(400).json({ error: 'That email is already in use by another account.' });
    return;
  }

  if (newPassword) {
    if (newPassword.length < 6) {
      res.status(400).json({ error: 'New password must be at least 6 characters.' });
      return;
    }
    const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(user.id) as
      | { password_hash: string }
      | undefined;
    if (!row || !verifyPassword(currentPassword, row.password_hash)) {
      res.status(400).json({ error: 'Current password is incorrect.' });
      return;
    }
    db.prepare('UPDATE users SET name = ?, email = ?, password_hash = ? WHERE id = ?').run(
      name,
      email,
      hashPassword(newPassword),
      user.id
    );
  } else {
    db.prepare('UPDATE users SET name = ?, email = ? WHERE id = ?').run(name, email, user.id);
  }

  logAudit(user, 'PROFILE_UPDATED', `user:${user.id}`, email);
  const refreshed = getUserById(user.id);
  res.json({ ok: true, user: refreshed });
});

// ---------------------------------------------------------------------------
// PROTECTED STAFF & OWNER ADMIN ROUTES
// ---------------------------------------------------------------------------

app.get(
  '/api/admin/overview',
  requireAnyPermission('manage_orders', 'manage_pricing', 'manage_inventory'),
  (_req, res) => {
  const regionStats = db
    .prepare(
      `SELECT r.code AS region_code, r.currency_code, COUNT(o.id) AS order_count,
              COALESCE(SUM(CASE WHEN o.order_status != 'cancelled' THEN o.total ELSE 0 END), 0) AS revenue
       FROM regions r
       LEFT JOIN orders o ON o.region_code = r.code
       GROUP BY r.code, r.currency_code
       ORDER BY CASE r.code WHEN 'en' THEN 1 WHEN 'no' THEN 2 WHEN 'it' THEN 3 ELSE 4 END`
    )
    .all();

  const lowStock = db
    .prepare(
      `SELECT p.sku, pl.title, pl.region_code, pl.stock_qty, pl.warehouse_location
       FROM product_localizations pl
       JOIN products p ON p.id = pl.product_id
       WHERE pl.stock_qty <= 5 AND p.active = 1
       ORDER BY pl.stock_qty ASC LIMIT 12`
    )
    .all();

  const totalProducts = (db.prepare('SELECT COUNT(*) AS c FROM products WHERE active = 1').get() as { c: number }).c;
  const totalOrders = (db.prepare('SELECT COUNT(*) AS c FROM orders').get() as { c: number }).c;
  const totalMedia = (db.prepare('SELECT COUNT(*) AS c FROM media').get() as { c: number }).c;
  const pendingB2B = (db.prepare(`SELECT COUNT(*) AS c FROM b2b_inquiries WHERE status = 'new'`).get() as { c: number }).c;
  const activeVisitorsCount = (
    db
      .prepare(
        `SELECT COUNT(*) AS c FROM visitor_sessions WHERE datetime(last_seen_at) >= datetime('now', '-10 minutes')`
      )
      .get() as { c: number }
  ).c;

  const toUsdRate: Record<RegionCode, number> = {
    en: 1,
    no: 0.095,
    it: 1.09,
    vn: 0.00004,
  };

  const allOrders = db
    .prepare(`SELECT region_code, total, is_b2b, order_status, created_at FROM orders WHERE order_status != 'cancelled'`)
    .all() as Array<{ region_code: string; total: number; is_b2b: number; order_status: string; created_at: string }>;

  let totalRevenueUsdEquiv = 0;
  const dailyMap = new Map<string, { date: string; orders: number; revenue_usd_equiv: number; b2c_orders: number; b2b_orders: number }>();

  for (const o of allOrders) {
    const rc = parseRegion(o.region_code);
    const usd = Math.round(Number(o.total || 0) * toUsdRate[rc]);
    totalRevenueUsdEquiv += usd;
    const dateKey = String(o.created_at || '').slice(0, 10) || new Date().toISOString().slice(0, 10);
    const entry = dailyMap.get(dateKey) || {
      date: dateKey,
      orders: 0,
      revenue_usd_equiv: 0,
      b2c_orders: 0,
      b2b_orders: 0,
    };
    entry.orders++;
    entry.revenue_usd_equiv += usd;
    if (o.is_b2b) entry.b2b_orders++;
    else entry.b2c_orders++;
    dailyMap.set(dateKey, entry);
  }

  const dailySeries = Array.from(dailyMap.values()).sort((a, b) => a.date.localeCompare(b.date));
  const recentAudit = db.prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 12').all();

  res.json({
    summary: {
      totalProducts,
      totalOrders,
      totalMedia,
      pendingB2B,
      activeVisitorsCount,
      totalRevenueUsdEquiv,
    },
    regionStats,
    dailySeries,
    lowStock,
    recentAudit,
  });
});

app.get(
  '/api/admin/products',
  requireAnyPermission('manage_products', 'manage_inventory', 'manage_pricing'),
  (_req, res) => {
  const products = db.prepare('SELECT * FROM products ORDER BY id DESC').all() as Array<Record<string, unknown>>;
  const locs = db.prepare('SELECT * FROM product_localizations').all() as Array<Record<string, unknown>>;
  const allVariants = db
    .prepare('SELECT * FROM product_variants ORDER BY product_id ASC, fit ASC, size_label ASC')
    .all() as Array<Record<string, unknown>>;

  const byProduct = new Map<number, Record<string, unknown>>();
  for (const loc of locs) {
    const pid = Number(loc.product_id);
    const map = byProduct.get(pid) || {};
    map[String(loc.region_code)] = loc;
    byProduct.set(pid, map);
  }

  const variantsByProduct = new Map<number, Array<Record<string, unknown>>>();
  for (const v of allVariants) {
    const pid = Number(v.product_id);
    const list = variantsByProduct.get(pid) || [];
    list.push({ ...v, active: Boolean(v.active) });
    variantsByProduct.set(pid, list);
  }

  res.json({
    products: products.map((p) => {
      const categorySlugs = parseCategorySlugs(p.category_slug, p.category_slugs_json);
      return {
        ...p,
        category_slug: categorySlugs[0] || String(p.category_slug),
        category_slugs: categorySlugs,
        is_featured: Boolean(p.is_featured),
        is_b2b_eligible: Boolean(p.is_b2b_eligible),
        is_outlet: Boolean(p.is_outlet),
        preorder_allowed: Boolean(p.preorder_allowed),
        active: Boolean(p.active),
        gallery: JSON.parse(String(p.gallery_json)),
        gallery_slot_visible: parseGallerySlotVisible(p.gallery_slot_visible_json),
        collars: JSON.parse(String(p.collars_json)),
        cuffs: JSON.parse(String(p.cuffs_json)),
        sizes: JSON.parse(String(p.sizes_json)),
        localizations: byProduct.get(Number(p.id)) || {},
        variants: variantsByProduct.get(Number(p.id)) || [],
      };
    }),
  });
});

app.post('/api/admin/products', requirePermission('manage_products'), (req: AuthedRequest, res) => {
  const b = req.body || {};
  const sku = String(b.sku || '').trim();
  const slug = String(b.slug || sku.toLowerCase().replace(/[^a-z0-9]+/g, '-')).trim();
  const categorySlugs = parseCategorySlugs(b.category_slug, b.category_slugs);
  const categorySlug = categorySlugs[0] || 'business';
  const fabricSpec = String(b.fabric_spec || '100% Italian Cotton');
  const primaryImage = String(b.primary_image || '/src/assets/images/shirt_white_signature_1795248293653.jpg');
  const secondaryImage = String(b.secondary_image || primaryImage);
  const gallerySlots = Array.isArray(b.gallery)
    ? Array.from({ length: 6 }, (_, i) => String(b.gallery[i] || '').trim())
    : [primaryImage, secondaryImage, '', '', '', ''];
  if (!gallerySlots[0]) gallerySlots[0] = primaryImage;
  const sizes =
    Array.isArray(b.sizes) && b.sizes.length > 0
      ? b.sizes.map((s: unknown) => String(s).trim()).filter(Boolean)
      : ['37 / XS', '38 / S', '39 / M', '40 / M', '41 / L', '42 / L', '43 / XL', '44 / XXL'];
  const fits =
    Array.isArray(b.fits) && b.fits.length > 0
      ? b.fits.map((f: unknown) => String(f).trim()).filter(Boolean)
      : ['Regular Fit', 'Slim Fit'];

  if (!sku || !slug) {
    res.status(400).json({ error: 'SKU and slug are required.' });
    return;
  }

  try {
    const tx = db.transaction(() => {
      const info = db
        .prepare(
          `INSERT INTO products (
            sku, slug, category_slug, category_slugs_json, fabric_spec, is_featured, is_b2b_eligible, is_outlet,
            preorder_allowed, primary_image, secondary_image, gallery_json, collars_json, cuffs_json, sizes_json
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          sku,
          slug,
          categorySlug,
          JSON.stringify(categorySlugs),
          fabricSpec,
          b.is_featured ? 1 : 0,
          b.is_b2b_eligible ? 1 : 0,
          b.is_outlet ? 1 : 0,
          b.preorder_allowed ? 1 : 0,
          primaryImage,
          secondaryImage,
          JSON.stringify(gallerySlots),
          JSON.stringify(['Spread', 'Semi Spread', 'Button Down', 'Cutaway']),
          JSON.stringify(['Angle', 'Modern', 'Rounded', 'Single French']),
          JSON.stringify(sizes)
        );

      const productId = Number(info.lastInsertRowid);
      const locs = b.localizations || {};
      const insertLoc = db.prepare(
        `INSERT INTO product_localizations (
          product_id, region_code, title, subtitle, description, price, compare_at_price,
          stock_qty, warehouse_location, delivery_note, seo_title, seo_description, seo_keywords
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );

      for (const rc of ['en', 'no', 'it', 'vn'] as const) {
        const l = locs[rc] || {};
        insertLoc.run(
          productId,
          rc,
          String(l.title || `${sku} (${rc.toUpperCase()})`),
          String(l.subtitle || fabricSpec),
          String(l.description || 'Tailored Italian shirting from Treviso.'),
          Number(l.price || (rc === 'vn' ? 3990000 : rc === 'no' ? 1499 : 165)),
          l.compare_at_price ? Number(l.compare_at_price) : null,
          Math.max(0, Number(l.stock_qty ?? 10)),
          String(l.warehouse_location || rc.toUpperCase()),
          String(l.delivery_note || 'Ships via DHL Express'),
          String(l.seo_title || ''),
          String(l.seo_description || ''),
          String(l.seo_keywords || '')
        );
      }

      // Generate fit × size variant matrix for the new shirt
      const insertVariant = db.prepare(
        `INSERT INTO product_variants (
          product_id, fit, size_label, sku_variant, price_en, price_no, price_it, price_vn,
          stock_en, stock_no, stock_it, stock_vn, active
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
        ON CONFLICT(product_id, fit, size_label) DO NOTHING`
      );
      const stockDefault = Math.max(
        0,
        Number(locs.en?.stock_qty ?? locs.no?.stock_qty ?? 10)
      );
      const priceEn = Number(locs.en?.price ?? 175);
      const priceNo = Number(locs.no?.price ?? 1599);
      const priceIt = Number(locs.it?.price ?? 159);
      const priceVn = Number(locs.vn?.price ?? 4290000);

      for (const fit of fits) {
        const fitCode = fit.replace(/[^A-Za-z0-9]+/g, '').toUpperCase().slice(0, 5) || 'REG';
        for (const sizeLabel of sizes) {
          const num = (sizeLabel.match(/\d{2}/) || [sizeLabel.replace(/[^A-Za-z0-9]+/g, '').toUpperCase() || '40'])[0];
          const skuVariant = `${sku}-${fitCode}-${num}`;
          insertVariant.run(
            productId,
            fit,
            sizeLabel,
            skuVariant,
            priceEn,
            priceNo,
            priceIt,
            priceVn,
            stockDefault,
            stockDefault,
            stockDefault,
            stockDefault
          );
        }
      }

      return productId;
    });

    const id = tx();
    if (req.authUser) {
      logAudit(
        req.authUser,
        'PRODUCT_CREATED',
        sku,
        `Created product #${id} (${categorySlugs.join(', ')}) · ${fits.length} fits · ${sizes.length} sizes`
      );
    }
    res.status(201).json({ id, fits, sizes });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create product' });
  }
});

app.post('/api/admin/products/:id/duplicate', requirePermission('manage_products'), (req: AuthedRequest, res) => {
  const productId = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM products WHERE id = ?').get(productId) as
    | Record<string, unknown>
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Product not found' });
    return;
  }

  try {
    const baseSku = String(existing.sku || 'SKU');
    let nextSku = `${baseSku}-COPY`;
    let n = 2;
    while (db.prepare('SELECT id FROM products WHERE sku = ?').get(nextSku)) {
      nextSku = `${baseSku}-COPY${n}`;
      n += 1;
    }
    const nextSlug = `${String(existing.slug || slugifyCategoryName(baseSku))}-copy-${Date.now().toString(36)}`;

    const tx = db.transaction(() => {
      const info = db
        .prepare(
          `INSERT INTO products (
            sku, slug, category_slug, category_slugs_json, fabric_spec, is_featured, is_b2b_eligible, is_outlet,
            preorder_allowed, primary_image, secondary_image, gallery_json, collars_json, cuffs_json, sizes_json, active
          ) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
        )
        .run(
          nextSku,
          nextSlug,
          String(existing.category_slug || 'business'),
          String(existing.category_slugs_json || '[]'),
          String(existing.fabric_spec || ''),
          Number(existing.is_b2b_eligible || 0),
          Number(existing.is_outlet || 0),
          Number(existing.preorder_allowed || 1),
          String(existing.primary_image || ''),
          String(existing.secondary_image || ''),
          String(existing.gallery_json || '[]'),
          String(existing.collars_json || '[]'),
          String(existing.cuffs_json || '[]'),
          String(existing.sizes_json || '[]')
        );
      const newId = Number(info.lastInsertRowid);

      const locs = db
        .prepare('SELECT * FROM product_localizations WHERE product_id = ?')
        .all(productId) as Array<Record<string, unknown>>;
      const insertLoc = db.prepare(
        `INSERT INTO product_localizations (
          product_id, region_code, title, subtitle, description, price, compare_at_price, stock_qty,
          warehouse_location, delivery_note, seo_title, seo_description, seo_keywords
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const loc of locs) {
        insertLoc.run(
          newId,
          String(loc.region_code),
          `${String(loc.title || nextSku)} (Copy)`,
          String(loc.subtitle || ''),
          String(loc.description || ''),
          Number(loc.price || 0),
          loc.compare_at_price == null ? null : Number(loc.compare_at_price),
          Number(loc.stock_qty || 0),
          String(loc.warehouse_location || ''),
          String(loc.delivery_note || ''),
          String(loc.seo_title || ''),
          String(loc.seo_description || ''),
          String(loc.seo_keywords || '')
        );
      }

      const vars = db
        .prepare('SELECT * FROM product_variants WHERE product_id = ?')
        .all(productId) as Array<Record<string, unknown>>;
      const insertVar = db.prepare(
        `INSERT INTO product_variants (
          product_id, fit, size_label, sku_variant, price_en, price_no, price_it, price_vn,
          stock_en, stock_no, stock_it, stock_vn, active
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const v of vars) {
        insertVar.run(
          newId,
          String(v.fit || 'Regular Fit'),
          String(v.size_label || '40 / M'),
          `${nextSku}-${String(v.sku_variant || 'VAR').split('-').slice(-2).join('-') || 'VAR'}`,
          v.price_en == null ? null : Number(v.price_en),
          v.price_no == null ? null : Number(v.price_no),
          v.price_it == null ? null : Number(v.price_it),
          v.price_vn == null ? null : Number(v.price_vn),
          Number(v.stock_en || 0),
          Number(v.stock_no || 0),
          Number(v.stock_it || 0),
          Number(v.stock_vn || 0),
          v.active === 0 ? 0 : 1
        );
      }
      return newId;
    });

    const newId = tx();
    if (req.authUser) {
      logAudit(req.authUser, 'PRODUCT_DUPLICATED', nextSku, `Duplicated from #${productId}`);
    }

    const created = db.prepare('SELECT * FROM products WHERE id = ?').get(newId) as Record<string, unknown>;
    const categorySlugs = parseCategorySlugs(created.category_slug, created.category_slugs_json);
    const locsOut = db
      .prepare('SELECT * FROM product_localizations WHERE product_id = ?')
      .all(newId) as Array<Record<string, unknown>>;
    const localizations: Record<string, unknown> = {};
    for (const loc of locsOut) {
      localizations[String(loc.region_code)] = loc;
    }
    const variantsOut = db
      .prepare('SELECT * FROM product_variants WHERE product_id = ?')
      .all(newId) as Array<Record<string, unknown>>;

    res.status(201).json({
      product: {
        ...created,
        id: newId,
        category_slug: categorySlugs[0] || String(created.category_slug),
        category_slugs: categorySlugs,
        is_featured: Boolean(created.is_featured),
        is_b2b_eligible: Boolean(created.is_b2b_eligible),
        is_outlet: Boolean(created.is_outlet),
        preorder_allowed: Boolean(created.preorder_allowed),
        active: Boolean(created.active),
        gallery: JSON.parse(String(created.gallery_json || '[]')),
        collars: JSON.parse(String(created.collars_json || '[]')),
        cuffs: JSON.parse(String(created.cuffs_json || '[]')),
        sizes: JSON.parse(String(created.sizes_json || '[]')),
        localizations,
        variants: variantsOut.map((v) => ({
          ...v,
          product_id: newId,
          active: v.active !== 0,
          price_en: v.price_en == null ? null : Number(v.price_en),
          price_no: v.price_no == null ? null : Number(v.price_no),
          price_it: v.price_it == null ? null : Number(v.price_it),
          price_vn: v.price_vn == null ? null : Number(v.price_vn),
        })),
        title: String((localizations.en as { title?: string } | undefined)?.title || nextSku),
        subtitle: '',
        description: '',
        price: Number((localizations.en as { price?: number } | undefined)?.price || 0),
        compare_at_price: null,
        stock_qty: Number((localizations.en as { stock_qty?: number } | undefined)?.stock_qty || 0),
        warehouse_location: String(
          (localizations.en as { warehouse_location?: string } | undefined)?.warehouse_location || ''
        ),
        delivery_note: '',
        primary_image: String(created.primary_image || ''),
        secondary_image: String(created.secondary_image || ''),
        sku: nextSku,
        slug: nextSlug,
        fabric_spec: String(created.fabric_spec || ''),
      },
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to duplicate product' });
  }
});

app.put(
  '/api/admin/products/:id',
  requireAnyPermission('manage_products', 'manage_pricing', 'manage_inventory'),
  (req: AuthedRequest, res) => {
  const productId = Number(req.params.id);
  const user = req.authUser!;
  const b = req.body || {};
  const existing = db.prepare('SELECT * FROM products WHERE id = ?').get(productId) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Product not found' });
    return;
  }

  const tx = db.transaction(() => {
    if (user.role === 'owner' || user.permissions.manage_products) {
      const nextCatSlugs =
        Array.isArray(b.category_slugs) && b.category_slugs.length > 0
          ? parseCategorySlugs(b.category_slug || b.category_slugs[0], b.category_slugs)
          : parseCategorySlugs(b.category_slug || existing.category_slug, existing.category_slugs_json);
      const nextPrimaryCat = nextCatSlugs[0] || String(existing.category_slug);

      const nextSizes =
        Array.isArray(b.sizes) && b.sizes.length > 0
          ? b.sizes.map((s: unknown) => String(s).trim()).filter(Boolean)
          : (() => {
              try {
                return JSON.parse(String(existing.sizes_json || '[]')) as string[];
              } catch {
                return [];
              }
            })();

      let existingGallery: string[] = [];
      try {
        const parsedG = JSON.parse(String(existing.gallery_json || '[]'));
        existingGallery = Array.isArray(parsedG) ? parsedG.map((u) => String(u || '')) : [];
      } catch {
        existingGallery = [];
      }
      const nextGallery = canonicalizeGallerySlots(
        Array.isArray(b.gallery) ? b.gallery.map((u: unknown) => String(u || '')) : existingGallery,
        String(b.primary_image || existing.primary_image),
        String(b.secondary_image || existing.secondary_image)
      );
      const nextPrimary = resolveListingImage({
        gallery: nextGallery,
        primary_image: String(b.primary_image || existing.primary_image),
        secondary_image: String(b.secondary_image || existing.secondary_image),
        listing_slot_index:
          b.listing_slot_index !== undefined ? Number(b.listing_slot_index) : null,
      });
      const nextSecondary =
        nextGallery.find((u) => Boolean(u) && u !== nextPrimary) ||
        nextPrimary ||
        String(b.secondary_image || existing.secondary_image);
      const nextVisibility = Array.isArray(b.gallery_slot_visible)
        ? normalizeGalleryVisibility(b.gallery_slot_visible)
        : parseGallerySlotVisible(existing.gallery_slot_visible_json);

      const nextSku = String(b.sku ?? existing.sku).trim();
      const nextSlugRaw = String(b.slug ?? existing.slug).trim().toLowerCase();
      const nextSlug = nextSlugRaw
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 160);
      if (!nextSku) {
        throw new Error('SKU is required.');
      }
      if (!nextSlug) {
        throw new Error('URL slug is required.');
      }
      const skuClash = db
        .prepare('SELECT id FROM products WHERE LOWER(sku) = LOWER(?) AND id != ?')
        .get(nextSku, productId) as { id: number } | undefined;
      if (skuClash) {
        throw new Error(`SKU "${nextSku}" is already used by another product.`);
      }
      const slugClash = db
        .prepare('SELECT id FROM products WHERE LOWER(slug) = LOWER(?) AND id != ?')
        .get(nextSlug, productId) as { id: number } | undefined;
      if (slugClash) {
        throw new Error(`URL slug "${nextSlug}" is already used by another product.`);
      }

      db.prepare(
        `UPDATE products SET sku = ?, slug = ?, category_slug = ?, category_slugs_json = ?, fabric_spec = ?, is_featured = ?, is_b2b_eligible = ?,
         is_outlet = ?, preorder_allowed = ?, active = ?, primary_image = ?, secondary_image = ?, gallery_json = ?,
         gallery_slot_visible_json = ?, sizes_json = ?
         WHERE id = ?`
      ).run(
        nextSku,
        nextSlug,
        nextPrimaryCat,
        JSON.stringify(nextCatSlugs),
        String(b.fabric_spec || existing.fabric_spec),
        b.is_featured !== undefined ? (b.is_featured ? 1 : 0) : Number(existing.is_featured),
        b.is_b2b_eligible !== undefined ? (b.is_b2b_eligible ? 1 : 0) : Number(existing.is_b2b_eligible),
        b.is_outlet !== undefined ? (b.is_outlet ? 1 : 0) : Number(existing.is_outlet),
        b.preorder_allowed !== undefined ? (b.preorder_allowed ? 1 : 0) : Number(existing.preorder_allowed),
        b.active !== undefined ? (b.active ? 1 : 0) : Number(existing.active),
        nextPrimary,
        nextSecondary,
        JSON.stringify(nextGallery),
        JSON.stringify(nextVisibility),
        JSON.stringify(nextSizes),
        productId
      );
    }

    if (
      Array.isArray(b.variants) &&
      (user.role === 'owner' || user.permissions.manage_products || user.permissions.manage_pricing || user.permissions.manage_inventory)
    ) {
      db.prepare('DELETE FROM product_variants WHERE product_id = ?').run(productId);
      const upsertVar = db.prepare(
        `INSERT INTO product_variants (
          product_id, fit, size_label, sku_variant, price_en, price_no, price_it, price_vn,
          stock_en, stock_no, stock_it, stock_vn, active
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(product_id, fit, size_label) DO UPDATE SET
          sku_variant = excluded.sku_variant,
          price_en = excluded.price_en,
          price_no = excluded.price_no,
          price_it = excluded.price_it,
          price_vn = excluded.price_vn,
          stock_en = excluded.stock_en,
          stock_no = excluded.stock_no,
          stock_it = excluded.stock_it,
          stock_vn = excluded.stock_vn,
          active = excluded.active`
      );
      const collectedSizes: string[] = [];
      for (const rawV of b.variants as Array<Record<string, unknown>>) {
        const fit = String(rawV.fit || '').trim();
        const sizeLabel = String(rawV.size_label || '').trim();
        if (!fit || !sizeLabel) continue;
        if (!collectedSizes.includes(sizeLabel)) collectedSizes.push(sizeLabel);
        const fitToken = fit.replace(/[^A-Za-z0-9]+/g, '').toUpperCase().slice(0, 5) || 'REG';
        const sizeToken = sizeLabel.replace(/[^A-Za-z0-9]+/g, '').toUpperCase() || 'M';
        const skuVariant = String(rawV.sku_variant || `${String(existing.sku)}-${fitToken}-${sizeToken}`).trim();
        const parseNullablePrice = (val: unknown) => {
          if (val === null || val === undefined || val === '') return null;
          const n = Number(val);
          return Number.isFinite(n) && n > 0 ? n : null;
        };
        const parseStockVal = (val: unknown) => {
          const n = Math.floor(Number(val ?? 10));
          return Number.isFinite(n) && n >= 0 ? n : 0;
        };
        upsertVar.run(
          productId,
          fit,
          sizeLabel,
          skuVariant,
          parseNullablePrice(rawV.price_en),
          parseNullablePrice(rawV.price_no),
          parseNullablePrice(rawV.price_it),
          parseNullablePrice(rawV.price_vn),
          parseStockVal(rawV.stock_en),
          parseStockVal(rawV.stock_no),
          parseStockVal(rawV.stock_it),
          parseStockVal(rawV.stock_vn),
          rawV.active === false ? 0 : 1
        );
      }
      if (collectedSizes.length > 0 && (!Array.isArray(b.sizes) || b.sizes.length === 0)) {
        db.prepare('UPDATE products SET sizes_json = ? WHERE id = ?').run(JSON.stringify(collectedSizes), productId);
      }
    }

    const locs = b.localizations || {};
    for (const rc of ['en', 'no', 'it', 'vn'] as const) {
      if (!locs[rc]) continue;
      const cur = db
        .prepare('SELECT * FROM product_localizations WHERE product_id = ? AND region_code = ?')
        .get(productId, rc) as Record<string, unknown> | undefined;
      if (!cur) continue;
      const canEditContent = user.role === 'owner' || user.permissions.manage_products;
      const nextTitle = canEditContent ? String(locs[rc].title ?? cur.title) : String(cur.title);
      const nextDesc = canEditContent ? String(locs[rc].description ?? cur.description) : String(cur.description);
      const nextSeoTitle = canEditContent ? String(locs[rc].seo_title ?? cur.seo_title ?? '') : String(cur.seo_title ?? '');
      const nextSeoDesc = canEditContent
        ? String(locs[rc].seo_description ?? cur.seo_description ?? '')
        : String(cur.seo_description ?? '');
      const nextSeoKeywords = canEditContent
        ? String(locs[rc].seo_keywords ?? cur.seo_keywords ?? '')
        : String(cur.seo_keywords ?? '');
      const nextPrice =
        user.role === 'owner' || user.permissions.manage_pricing ? Number(locs[rc].price ?? cur.price) : Number(cur.price);
      const nextStock =
        user.role === 'owner' || user.permissions.manage_inventory
          ? Math.max(0, Number(locs[rc].stock_qty ?? cur.stock_qty))
          : Number(cur.stock_qty);

      db.prepare(
        `UPDATE product_localizations
         SET title = ?, description = ?, seo_title = ?, seo_description = ?, seo_keywords = ?, price = ?, stock_qty = ?
         WHERE product_id = ? AND region_code = ?`
      ).run(nextTitle, nextDesc, nextSeoTitle, nextSeoDesc, nextSeoKeywords, nextPrice, nextStock, productId, rc);
    }
  });

  try {
    tx();
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update product' });
    return;
  }
  logAudit(user, 'PRODUCT_UPDATED', String(existing.sku), 'Updated regional localization, variations, SEO metadata, pricing & stock');
  res.json({ ok: true });
});

/** Quick publish / unpublish without a full product save. */
app.patch(
  '/api/admin/products/:id',
  requirePermission('manage_products'),
  (req: AuthedRequest, res) => {
    const productId = Number(req.params.id);
    const user = req.authUser!;
    const existing = db.prepare('SELECT id, sku, active FROM products WHERE id = ?').get(productId) as
      | { id: number; sku: string; active: number }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Product not found' });
      return;
    }
    if (req.body?.active === undefined) {
      res.status(400).json({ error: 'Provide active: true or false.' });
      return;
    }
    const nextActive = req.body.active ? 1 : 0;
    db.prepare('UPDATE products SET active = ? WHERE id = ?').run(nextActive, productId);
    logAudit(
      user,
      nextActive ? 'PRODUCT_PUBLISHED' : 'PRODUCT_UNPUBLISHED',
      String(existing.sku),
      nextActive ? 'Published product to storefront' : 'Unpublished product from storefront'
    );
    res.json({ ok: true, id: productId, active: Boolean(nextActive) });
  }
);

type ProductCopyField = 'title' | 'description' | 'seo_title' | 'seo_description' | 'seo_keywords' | 'seo';

function regionLanguageName(regionCode: RegionCode): string {
  if (regionCode === 'no') return 'Norwegian';
  if (regionCode === 'it') return 'Italian';
  if (regionCode === 'vn') return 'Vietnamese';
  return 'English';
}

function parseAiJsonObject(rawText: string): Record<string, unknown> {
  try {
    return JSON.parse(rawText) as Record<string, unknown>;
  } catch {
    const m = rawText.match(/\{[\s\S]*\}/);
    return m ? (JSON.parse(m[0]) as Record<string, unknown>) : {};
  }
}

function pickLocalizationSource(
  localizations: Record<string, Record<string, unknown>> | undefined,
  target: RegionCode,
  field: string
): { region: RegionCode; text: string } | null {
  if (!localizations) return null;
  const order: RegionCode[] = ['en', 'no', 'it', 'vn'];
  for (const rc of order) {
    if (rc === target) continue;
    const text = String(localizations[rc]?.[field] || '').trim();
    if (text) return { region: rc, text };
  }
  return null;
}

async function generateAdminAiJson(
  prompt: string,
  system: string
): Promise<{ ok: true; parsed: Record<string, unknown> } | { ok: false; status: number; error: string }> {
  const aiSettings = getAiSettingsInternal();
  const openaiKey = (aiSettings.openaiApiKey || getResolvedSecret('OPENAI_API_KEY') || '').trim();
  const geminiKey = (aiSettings.geminiApiKey || getResolvedSecret('GEMINI_API_KEY') || '').trim();
  const useOpenai = aiSettings.activeProvider === 'openai';
  if ((useOpenai && !openaiKey) || (!useOpenai && !geminiKey)) {
    return {
      ok: false,
      status: 400,
      error: 'Add a Gemini or OpenAI API key under Admin → AI settings before generating copy.',
    };
  }

  let rawText = '';
  if (useOpenai) {
    const openaiRes = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${openaiKey}`,
      },
      body: JSON.stringify({
        model: aiSettings.openaiModel || 'gpt-4o-mini',
        temperature: 0.4,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: prompt },
        ],
      }),
    });
    const openaiData = (await openaiRes.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
      error?: { message?: string };
    };
    if (!openaiRes.ok) {
      return {
        ok: false,
        status: 400,
        error: openaiData.error?.message || `OpenAI API returned HTTP ${openaiRes.status}`,
      };
    }
    rawText = openaiData.choices?.[0]?.message?.content || '{}';
  } else {
    const ai = new GoogleGenAI({
      apiKey: geminiKey,
      apiVersion: 'v1beta',
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
    const response = await ai.models.generateContent({
      model: aiSettings.geminiModel || 'gemini-4-hydrogen',
      contents: prompt,
      config: {
        responseMimeType: 'application/json',
        temperature: 0.4,
      },
    });
    rawText = String(response.text || '{}');
  }

  try {
    return { ok: true, parsed: parseAiJsonObject(rawText) };
  } catch {
    return { ok: false, status: 502, error: 'AI returned invalid JSON. Try again.' };
  }
}

/** AI copy/SEO generator. Uses the first filled region as the source when translating. */
app.post('/api/admin/products/generate-seo', requirePermission('manage_products'), async (req: AuthedRequest, res) => {
  const b = req.body || {};
  const regionCode = parseRegion(b.region || 'en');
  const fieldRaw = String(b.field || 'seo').trim() as ProductCopyField;
  const field: ProductCopyField = (
    ['title', 'description', 'seo_title', 'seo_description', 'seo_keywords', 'seo'] as const
  ).includes(fieldRaw)
    ? fieldRaw
    : 'seo';
  const title = String(b.title || '').trim();
  const subtitle = String(b.subtitle || '').trim();
  const description = String(b.description || '').trim().slice(0, 4000);
  const fabric = String(b.fabric_spec || '').trim();
  const category = String(b.category_slug || '').trim();
  const sku = String(b.sku || '').trim();
  const localizations = (b.localizations || {}) as Record<string, Record<string, unknown>>;
  if (!title && field !== 'title') {
    res.status(400).json({ error: 'Product title is required to generate copy.' });
    return;
  }

  const languageName = regionLanguageName(regionCode);
  const sourceField = field === 'seo' ? 'seo_description' : field;
  const source =
    pickLocalizationSource(localizations, regionCode, sourceField) ||
    (field === 'seo' ? pickLocalizationSource(localizations, regionCode, 'seo_title') : null) ||
    (field !== 'description' ? pickLocalizationSource(localizations, regionCode, 'description') : null) ||
    (field !== 'title' ? pickLocalizationSource(localizations, regionCode, 'title') : null);

  const sourceSeoTitle = pickLocalizationSource(localizations, regionCode, 'seo_title');
  const sourceSeoDesc = pickLocalizationSource(localizations, regionCode, 'seo_description');
  const sourceSeoKeywords = pickLocalizationSource(localizations, regionCode, 'seo_keywords');

  const fieldGuide =
    field === 'title'
      ? 'Return JSON { "text": "localized product title" }. Keep SKU/fabric codes. Elegant, concise.'
      : field === 'description'
        ? 'Return JSON { "text": "customer-facing product description, 2–5 sentences" }. Keep facts, fabric, fit, and atelier tone.'
        : field === 'seo_title'
          ? 'Return JSON { "text": "SEO title, max ~60 characters, brand-aware" }.'
          : field === 'seo_description'
            ? 'Return JSON { "text": "meta description, 120–160 characters, elegant and factual" }.'
            : field === 'seo_keywords'
              ? 'Return JSON { "text": "6–10 comma-separated keywords" }.'
              : `Return JSON with:
- "seo_title": max ~60 characters, brand-aware, no clickbait
- "seo_description": 120–160 characters, elegant and factual
- "seo_keywords": 6–10 comma-separated keywords relevant to this shirt`;

  const prompt = `You write product copy for MONTE NAPOLEONE 1974, an Italian luxury shirt atelier (Treviso 1974, Oslo showroom).
Write in ${languageName} for region ${regionCode}.
Product SKU: ${sku || 'n/a'}
Current title: ${title || 'n/a'}
Subtitle: ${subtitle || 'n/a'}
Fabric: ${fabric || 'n/a'}
Category: ${category || 'n/a'}
Current description: ${description || 'n/a'}
${
  source
    ? `A ${regionLanguageName(source.region)} source already exists for this product. Understand it fully and adapt it into ${languageName}. Do not invent a different product.
Source region: ${source.region}
Source text:
${source.text.slice(0, 4000)}`
    : 'No other region has this field yet. Write original copy from the product facts above.'
}
${
  field === 'seo'
    ? `Existing SEO sources from other regions (translate/adapt when present):
SEO title: ${sourceSeoTitle ? `${sourceSeoTitle.region}: ${sourceSeoTitle.text}` : 'n/a'}
SEO description: ${sourceSeoDesc ? `${sourceSeoDesc.region}: ${sourceSeoDesc.text}` : 'n/a'}
SEO keywords: ${sourceSeoKeywords ? `${sourceSeoKeywords.region}: ${sourceSeoKeywords.text}` : 'n/a'}`
    : ''
}

${fieldGuide}`;

  try {
    const aiResult = await generateAdminAiJson(prompt, 'You return only valid JSON for product copy fields.');
    if (!aiResult.ok) {
      res.status(aiResult.status).json({ error: aiResult.error });
      return;
    }
    const parsed = aiResult.parsed;

    if (field === 'seo') {
      const seo_title = String(parsed.seo_title || parsed.text || '').trim().slice(0, 70);
      const seo_description = String(parsed.seo_description || '').trim().slice(0, 320);
      const seo_keywords = String(parsed.seo_keywords || '').trim().slice(0, 240);
      if (!seo_title && !seo_description) {
        res.status(502).json({ error: 'AI returned empty SEO fields. Try again.' });
        return;
      }
      logAudit(req.authUser!, 'PRODUCT_SEO_GENERATED', sku || title, `region=${regionCode}`);
      res.json({ ok: true, field, seo_title, seo_description, seo_keywords, region: regionCode });
      return;
    }

    const text = String(parsed.text || parsed[field] || '').trim();
    if (!text) {
      res.status(502).json({ error: 'AI returned empty copy. Try again.' });
      return;
    }
    const maxLen =
      field === 'title' ? 180 : field === 'seo_title' ? 70 : field === 'seo_description' ? 320 : field === 'seo_keywords' ? 240 : 4000;
    logAudit(req.authUser!, 'PRODUCT_COPY_GENERATED', sku || title, `region=${regionCode} field=${field}`);
    res.json({ ok: true, field, text: text.slice(0, maxLen), region: regionCode, source_region: source?.region || null });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to generate copy',
    });
  }
});

app.post(
  '/api/admin/images/status',
  requireAnyPermission('manage_products', 'manage_media'),
  async (req: AuthedRequest, res) => {
    try {
      const urls = Array.isArray(req.body?.urls)
        ? req.body.urls.map((u: unknown) => String(u || '').trim()).filter(Boolean)
        : [];
      const productIds = Array.isArray(req.body?.productIds)
        ? req.body.productIds.map((x: unknown) => Number(x)).filter((n: number) => Number.isFinite(n) && n > 0)
        : [];

      const urlSet = new Set<string>(urls);
      const productsById: Record<
        number,
        { needsOptimize: boolean; unoptimizedCount: number; imageCount: number }
      > = {};

      if (productIds.length > 0) {
        const placeholders = productIds.map(() => '?').join(',');
        const rows = db
          .prepare(
            `SELECT id, primary_image, secondary_image, gallery_json FROM products WHERE id IN (${placeholders})`
          )
          .all(...productIds) as Array<{
          id: number;
          primary_image: string;
          secondary_image: string;
          gallery_json: string;
        }>;
        for (const row of rows) {
          const productUrls = collectProductImageUrls(row);
          for (const url of productUrls) urlSet.add(url);
          productsById[row.id] = { needsOptimize: false, unoptimizedCount: 0, imageCount: productUrls.length };
        }
      }

      const uniqueUrls = Array.from(urlSet).slice(0, 2000);
      const statuses = [];
      const statusByUrl = new Map<string, Awaited<ReturnType<typeof getImageOptimizeStatus>>>();
      for (const url of uniqueUrls) {
        const status = await getImageOptimizeStatus(url);
        statuses.push(status);
        statusByUrl.set(url, status);
      }

      if (productIds.length > 0) {
        const placeholders = productIds.map(() => '?').join(',');
        const rows = db
          .prepare(
            `SELECT id, primary_image, secondary_image, gallery_json FROM products WHERE id IN (${placeholders})`
          )
          .all(...productIds) as Array<{
          id: number;
          primary_image: string;
          secondary_image: string;
          gallery_json: string;
        }>;
        for (const row of rows) {
          const productUrls = collectProductImageUrls(row);
          const unoptimizedCount = productUrls.filter((url) => statusByUrl.get(url)?.needsOptimize).length;
          productsById[row.id] = {
            needsOptimize: unoptimizedCount > 0,
            unoptimizedCount,
            imageCount: productUrls.length,
          };
        }
      }

      res.json({ ok: true, images: statuses, products: productsById });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Could not inspect images.',
      });
    }
  }
);

app.post(
  '/api/admin/images/optimize',
  requireAnyPermission('manage_products', 'manage_media'),
  async (req: AuthedRequest, res) => {
    try {
      const urls = Array.isArray(req.body?.urls)
        ? req.body.urls.map((u: unknown) => String(u || '').trim()).filter(Boolean)
        : [];
      const productIds = Array.isArray(req.body?.productIds)
        ? req.body.productIds.map((x: unknown) => Number(x)).filter((n: number) => Number.isFinite(n) && n > 0)
        : [];

      const urlSet = new Set<string>(urls);
      if (productIds.length > 0) {
        const placeholders = productIds.map(() => '?').join(',');
        const rows = db
          .prepare(
            `SELECT id, primary_image, secondary_image, gallery_json FROM products WHERE id IN (${placeholders})`
          )
          .all(...productIds) as Array<{
          id: number;
          primary_image: string;
          secondary_image: string;
          gallery_json: string;
        }>;
        for (const row of rows) {
          for (const url of collectProductImageUrls(row)) urlSet.add(url);
        }
      }

      const uniqueUrls = Array.from(urlSet);
      if (uniqueUrls.length === 0) {
        res.status(400).json({ error: 'Select at least one image or product to optimize.' });
        return;
      }
      if (uniqueUrls.length > 250) {
        res.status(400).json({ error: 'Optimize up to 250 images at a time.' });
        return;
      }

      await backupDatabaseForOptimize();

      const results = [];
      let optimizedCount = 0;
      let skippedCount = 0;
      let savedBytes = 0;
      const replacements: Record<string, string> = {};

      for (const url of uniqueUrls) {
        const result = await optimizeImageUrl(url);
        results.push(result);
        if (result.skipped) skippedCount += 1;
        else {
          optimizedCount += 1;
          savedBytes += result.savedBytes;
          replacements[result.url] = result.optimizedUrl;
        }
      }

      if (req.authUser) {
        logAudit(
          req.authUser,
          'IMAGES_OPTIMIZED',
          `${optimizedCount} image(s)`,
          `skipped=${skippedCount} savedBytes=${savedBytes}`
        );
      }

      res.json({
        ok: true,
        optimizedCount,
        skippedCount,
        savedBytes,
        replacements,
        results,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Image optimization failed.',
      });
    }
  }
);

app.post('/api/admin/products/bulk-delete', requirePermission('manage_products'), (req: AuthedRequest, res) => {
  const productIds = Array.isArray(req.body?.productIds)
    ? req.body.productIds.map((x: unknown) => Number(x)).filter((n: number) => Number.isFinite(n) && n > 0)
    : [];

  if (productIds.length === 0) {
    res.status(400).json({ error: 'Select at least one product to delete.' });
    return;
  }

  let deletedCount = 0;
  const deletedSkus: string[] = [];
  const tx = db.transaction(() => {
    for (const pid of productIds) {
      const existing = db.prepare('SELECT id, sku FROM products WHERE id = ?').get(pid) as
        | { id: number; sku: string }
        | undefined;
      if (!existing) continue;
      db.prepare('DELETE FROM stock_movements WHERE product_id = ?').run(pid);
      const info = db.prepare('DELETE FROM products WHERE id = ?').run(pid);
      if (info.changes > 0) {
        deletedCount++;
        deletedSkus.push(existing.sku);
      }
    }
  });

  tx();
  if (req.authUser) {
    logAudit(
      req.authUser,
      'PRODUCTS_BULK_DELETED',
      `${deletedCount} SKUs`,
      deletedSkus.slice(0, 12).join(', ')
    );
  }
  res.json({ ok: true, deletedCount });
});

app.patch('/api/admin/inventory', requirePermission('manage_inventory'), (req: AuthedRequest, res) => {
  const productId = Number(req.body?.productId);
  const regionCode = parseRegion(req.body?.regionCode);
  const stockQty = Math.max(0, Math.floor(Number(req.body?.stockQty ?? 0)));

  db.prepare(
    'UPDATE product_localizations SET stock_qty = ? WHERE product_id = ? AND region_code = ?'
  ).run(stockQty, productId, regionCode);

  if (req.authUser) {
    logAudit(req.authUser, 'INVENTORY_ADJUSTED', `Product #${productId} (${regionCode})`, `Stock set to ${stockQty}`);
  }
  res.json({ ok: true, stockQty });
});

app.get('/api/admin/orders', requirePermission('manage_orders'), (_req, res) => {
  const rows = db.prepare('SELECT * FROM orders ORDER BY id DESC').all() as Array<Record<string, unknown>>;
  res.json({
    orders: rows.map((r) => ({
      ...r,
      is_b2b: Boolean(r.is_b2b),
      created_at: String(r.created_at || ''),
      items: JSON.parse(String(r.items_json)),
    })),
  });
});

app.patch('/api/admin/orders/bulk', requirePermission('manage_orders'), async (req: AuthedRequest, res) => {
  const rawIds = Array.isArray(req.body?.orderIds) ? req.body.orderIds : [];
  const orderIds: number[] = Array.from(
    new Set(rawIds.map((v: unknown) => Number(v)).filter((n: number) => Number.isInteger(n) && n > 0))
  );
  if (orderIds.length === 0) {
    res.status(400).json({ error: 'Select at least one order for bulk update.' });
    return;
  }

  const nextOrderStatusRaw = req.body?.order_status ? String(req.body.order_status).trim() : '';
  const nextPayStatusRaw = req.body?.payment_status ? String(req.body.payment_status).trim() : '';
  const allowedOrderStatuses = new Set(['pending', 'processing', 'tailoring', 'shipped', 'delivered', 'cancelled']);
  const allowedPayStatuses = new Set(['pending', 'awaiting_transfer', 'paid', 'refunded']);

  if (nextOrderStatusRaw && !allowedOrderStatuses.has(nextOrderStatusRaw)) {
    res.status(400).json({ error: 'Invalid order_status.' });
    return;
  }
  if (nextPayStatusRaw && !allowedPayStatuses.has(nextPayStatusRaw)) {
    res.status(400).json({ error: 'Invalid payment_status.' });
    return;
  }
  if (!nextOrderStatusRaw && !nextPayStatusRaw) {
    res.status(400).json({ error: 'Provide order_status or payment_status to update.' });
    return;
  }

  const placeholders = orderIds.map(() => '?').join(', ');
  const existingRows = db
    .prepare(`SELECT * FROM orders WHERE id IN (${placeholders})`)
    .all(...orderIds) as Array<Record<string, unknown>>;

  const transitionedForEmail: Array<{ id: number; order_status: string }> = [];
  let updatedCount = 0;

  db.transaction(() => {
    for (const existing of existingRows) {
      const id = Number(existing.id);
      const paymentStatus = nextPayStatusRaw || String(existing.payment_status);
      const orderStatus = nextOrderStatusRaw || String(existing.order_status);
      const shouldRestock = orderStatus === 'cancelled' && existing.order_status !== 'cancelled';

      db.prepare('UPDATE orders SET payment_status = ?, order_status = ? WHERE id = ?').run(
        paymentStatus,
        orderStatus,
        id
      );

      if (shouldRestock) {
        const regionCode = parseRegion(existing.region_code);
        const stockCol = `stock_${regionCode}`;
        let orderItems: Array<{ productId: number; sku: string; quantity: number; tailoring?: BespokeTailoring }> = [];
        try {
          orderItems = JSON.parse(String(existing.items_json || '[]'));
        } catch {
          orderItems = [];
        }
        for (const item of orderItems) {
          const pid = Number(item.productId);
          const qty = Math.max(1, Number(item.quantity || 1));
          const locRow = db
            .prepare('SELECT stock_qty FROM product_localizations WHERE product_id = ? AND region_code = ?')
            .get(pid, regionCode) as { stock_qty: number } | undefined;
          if (locRow) {
            const nextQty = locRow.stock_qty + qty;
            db.prepare('UPDATE product_localizations SET stock_qty = ? WHERE product_id = ? AND region_code = ?').run(
              nextQty,
              pid,
              regionCode
            );
            db.prepare(
              `INSERT INTO stock_movements (
                product_id, sku, variant_label, region_code, delta_qty, previous_qty, new_qty, reason, reference_id, actor_email
              ) VALUES (?, ?, ?, ?, ?, ?, ?, 'order_cancelled_restock', ?, ?)`
            ).run(
              pid,
              String(item.sku || `PRD-${pid}`),
              item.tailoring ? `${item.tailoring.fit} · ${item.tailoring.size}` : null,
              regionCode,
              qty,
              locRow.stock_qty,
              nextQty,
              String(existing.order_number),
              req.authUser?.email || 'staff'
            );
          }
          if (item.tailoring?.fit && item.tailoring?.size) {
            db.prepare(
              `UPDATE product_variants SET ${stockCol} = ${stockCol} + ? WHERE product_id = ? AND fit = ? AND size_label = ?`
            ).run(qty, pid, item.tailoring.fit, item.tailoring.size);
          }
        }
      }

      if ((orderStatus === 'shipped' || orderStatus === 'delivered') && existing.order_status !== orderStatus) {
        transitionedForEmail.push({ id, order_status: orderStatus });
      }
      updatedCount++;
    }
  })();

  for (const item of transitionedForEmail) {
    const updatedRow = db.prepare('SELECT * FROM orders WHERE id = ?').get(item.id) as Record<string, unknown> | undefined;
    if (!updatedRow) continue;
    const reg = getRegionByCode(parseRegion(updatedRow.region_code));
    if (!reg) continue;
    const hydrated = {
      ...updatedRow,
      is_b2b: Boolean(updatedRow.is_b2b),
      items: JSON.parse(String(updatedRow.items_json || '[]')),
    };
    if (item.order_status === 'shipped') {
      await dispatchLocalizedOrderEmail({
        type: 'shipping_tracking',
        order: hydrated as unknown as Parameters<typeof dispatchLocalizedOrderEmail>[0]['order'],
        region: reg,
      }).catch(() => {});
    } else if (item.order_status === 'delivered') {
      const reviewLinks = createOrGetReviewInvitesForOrder({
        orderNumber: String(updatedRow.order_number),
        regionCode: reg.code,
        customerEmail: String(updatedRow.customer_email),
        customerName: String(updatedRow.customer_name),
        items: hydrated.items,
        origin: resolveRequestOrigin(req),
      });
      await dispatchLocalizedOrderEmail({
        type: 'review_request',
        order: hydrated as unknown as Parameters<typeof dispatchLocalizedOrderEmail>[0]['order'],
        region: reg,
        reviewLinks,
      }).catch(() => {});
    }
  }

  if (req.authUser) {
    logAudit(
      req.authUser,
      'ORDERS_BULK_UPDATED',
      `${updatedCount} orders`,
      `${nextOrderStatusRaw ? `Status: ${nextOrderStatusRaw} ` : ''}${nextPayStatusRaw ? `Payment: ${nextPayStatusRaw}` : ''}`.trim()
    );
  }
  res.json({ ok: true, updatedCount });
});

app.patch('/api/admin/orders/:id', requirePermission('manage_orders'), async (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM orders WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Order not found' });
    return;
  }
  const paymentStatus = String(req.body?.payment_status || existing.payment_status);
  const orderStatus = String(req.body?.order_status || existing.order_status);
  const notes = req.body?.notes !== undefined ? String(req.body.notes) : existing.notes;
  const shouldRestock =
    (orderStatus === 'cancelled' && existing.order_status !== 'cancelled') || Boolean(req.body?.restock);

  const tx = db.transaction(() => {
    db.prepare('UPDATE orders SET payment_status = ?, order_status = ?, notes = ? WHERE id = ?').run(
      paymentStatus,
      orderStatus,
      notes,
      id
    );

    if (shouldRestock) {
      const regionCode = parseRegion(existing.region_code);
      const stockCol = `stock_${regionCode}`;
      let orderItems: Array<{ productId: number; sku: string; quantity: number; tailoring?: BespokeTailoring }> = [];
      try {
        orderItems = JSON.parse(String(existing.items_json || '[]'));
      } catch {
        orderItems = [];
      }
      for (const item of orderItems) {
        const pid = Number(item.productId);
        const qty = Math.max(1, Number(item.quantity || 1));
        const locRow = db
          .prepare('SELECT stock_qty FROM product_localizations WHERE product_id = ? AND region_code = ?')
          .get(pid, regionCode) as { stock_qty: number } | undefined;
        if (locRow) {
          const nextQty = locRow.stock_qty + qty;
          db.prepare(
            'UPDATE product_localizations SET stock_qty = ? WHERE product_id = ? AND region_code = ?'
          ).run(nextQty, pid, regionCode);

          db.prepare(
            `INSERT INTO stock_movements (
              product_id, sku, variant_label, region_code, delta_qty, previous_qty, new_qty, reason, reference_id, actor_email
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 'order_cancelled_restock', ?, ?)`
          ).run(
            pid,
            String(item.sku || `PRD-${pid}`),
            item.tailoring ? `${item.tailoring.fit} · ${item.tailoring.size}` : null,
            regionCode,
            qty,
            locRow.stock_qty,
            nextQty,
            String(existing.order_number),
            req.authUser?.email || 'staff'
          );
        }
        if (item.tailoring?.fit && item.tailoring?.size) {
          db.prepare(
            `UPDATE product_variants SET ${stockCol} = ${stockCol} + ? WHERE product_id = ? AND fit = ? AND size_label = ?`
          ).run(qty, pid, item.tailoring.fit, item.tailoring.size);
        }
      }
    }
  });

  tx();

  if ((orderStatus === 'shipped' || orderStatus === 'delivered') && existing.order_status !== orderStatus) {
    const updatedRow = db.prepare('SELECT * FROM orders WHERE id = ?').get(id) as Record<string, unknown>;
    const reg = getRegionByCode(parseRegion(updatedRow.region_code));
    if (reg) {
      const hydrated = {
        ...updatedRow,
        is_b2b: Boolean(updatedRow.is_b2b),
        items: JSON.parse(String(updatedRow.items_json || '[]')),
      };
      if (orderStatus === 'shipped') {
        await dispatchLocalizedOrderEmail({
          type: 'shipping_tracking',
          order: hydrated as unknown as Parameters<typeof dispatchLocalizedOrderEmail>[0]['order'],
          region: reg,
        }).catch(() => {});
      } else if (orderStatus === 'delivered') {
        const reviewLinks = createOrGetReviewInvitesForOrder({
          orderNumber: String(updatedRow.order_number),
          regionCode: reg.code,
          customerEmail: String(updatedRow.customer_email),
          customerName: String(updatedRow.customer_name),
          items: hydrated.items,
          origin: resolveRequestOrigin(req),
        });
        await dispatchLocalizedOrderEmail({
          type: 'review_request',
          order: hydrated as unknown as Parameters<typeof dispatchLocalizedOrderEmail>[0]['order'],
          region: reg,
          reviewLinks,
        }).catch(() => {});
      }
    }
  }

  if (req.authUser) {
    logAudit(
      req.authUser,
      'ORDER_UPDATED',
      String(existing.order_number),
      `Payment: ${paymentStatus} · Status: ${orderStatus}${shouldRestock ? ' · Stock Restored' : ''}`
    );
  }
  res.json({ ok: true, restocked: shouldRestock });
});

app.post('/api/admin/orders/:id/dhl-dispatch', requirePermission('manage_orders'), async (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM orders WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Order not found' });
    return;
  }

  const trackingNumber =
    String(existing.dhl_tracking_number || '').trim() ||
    createDhlWaybillNumber(String(existing.region_code));

  db.prepare(
    `UPDATE orders SET dhl_tracking_number = ?, dhl_status = 'in_transit', order_status = 'shipped' WHERE id = ?`
  ).run(trackingNumber, id);

  const updatedRow = db.prepare('SELECT * FROM orders WHERE id = ?').get(id) as Record<string, unknown>;
  const reg = getRegionByCode(parseRegion(updatedRow.region_code));
  if (reg) {
    const hydrated = {
      ...updatedRow,
      is_b2b: Boolean(updatedRow.is_b2b),
      items: JSON.parse(String(updatedRow.items_json || '[]')),
    };
    await dispatchLocalizedOrderEmail({
      type: 'shipping_tracking',
      order: hydrated as unknown as Parameters<typeof dispatchLocalizedOrderEmail>[0]['order'],
      region: reg,
    }).catch(() => {});
  }

  if (req.authUser) {
    logAudit(
      req.authUser,
      'DHL_WAYBILL_DISPATCHED',
      String(existing.order_number),
      `Tracking ${trackingNumber}`
    );
  }

  res.json({ ok: true, dhl_tracking_number: trackingNumber, dhl_status: 'in_transit', order_status: 'shipped' });
});

app.post('/api/admin/orders/:id/resend-email', requirePermission('manage_orders'), async (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM orders WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Order not found' });
    return;
  }
  const rawEmailType = req.body?.templateType || req.body?.type;
  const emailType =
    rawEmailType === 'shipping_tracking'
      ? 'shipping_tracking'
      : rawEmailType === 'review_request'
      ? 'review_request'
      : 'order_confirmation';
  const reg = getRegionByCode(parseRegion(existing.region_code));
  if (!reg) {
    res.status(400).json({ error: 'Region configuration missing for order' });
    return;
  }
  const hydrated = {
    ...existing,
    is_b2b: Boolean(existing.is_b2b),
    items: JSON.parse(String(existing.items_json || '[]')),
  };
  const reviewLinks =
    emailType === 'review_request'
      ? createOrGetReviewInvitesForOrder({
          orderNumber: String(existing.order_number),
          regionCode: reg.code,
          customerEmail: String(existing.customer_email),
          customerName: String(existing.customer_name),
          items: hydrated.items,
          origin: resolveRequestOrigin(req),
        })
      : undefined;
  const emailResult = await dispatchLocalizedOrderEmail({
    type: emailType,
    order: hydrated as unknown as Parameters<typeof dispatchLocalizedOrderEmail>[0]['order'],
    region: reg,
    reviewLinks,
  });
  if (req.authUser) {
    logAudit(req.authUser, 'ORDER_EMAIL_SENT', String(existing.order_number), `${emailType} (${emailResult.status})`);
  }
  res.json({ ok: true, emailLog: emailResult });
});

// WordPress-Style Media Library Routes
app.get('/api/admin/media', requirePermission('manage_media'), (_req, res) => {
  const media = db.prepare('SELECT * FROM media ORDER BY id DESC').all();
  res.json({ media });
});

app.post(
  '/api/admin/media/upload',
  requirePermission('manage_media'),
  upload.single('file'),
  (req: AuthedRequest, res) => {
    if (!req.file) {
      res.status(400).json({ error: 'No image file provided.' });
      return;
    }

    const folderRaw = String(req.body?.folder || 'uploads');
    const folder = ['products', 'editorial', 'hero', 'tailoring', 'uploads'].includes(folderRaw)
      ? folderRaw
      : 'uploads';
    const altText = String(req.body?.alt_text || req.file.originalname);
    const caption = String(req.body?.caption || '');
    const url = `/uploads/${req.file.filename}`;

    const info = db
      .prepare(
        `INSERT INTO media (filename, original_name, url, mime_type, size_bytes, width, height, folder, alt_text, caption, uploaded_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        req.file.filename,
        req.file.originalname,
        url,
        req.file.mimetype,
        req.file.size,
        1200,
        1200,
        folder,
        altText,
        caption,
        req.authUser?.email || 'staff'
      );

    const created = db.prepare('SELECT * FROM media WHERE id = ?').get(info.lastInsertRowid);
    if (req.authUser) {
      logAudit(req.authUser, 'MEDIA_UPLOADED', req.file.originalname, `Folder: ${folder}`);
    }
    res.status(201).json({ media: created });
  }
);

app.patch('/api/admin/media/:id', requirePermission('manage_media'), (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM media WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Media item not found' });
    return;
  }
  const altText = String(req.body?.alt_text ?? existing.alt_text);
  const caption = String(req.body?.caption ?? existing.caption);
  const folderRaw = String(req.body?.folder ?? existing.folder);
  const folder = ['products', 'editorial', 'hero', 'tailoring', 'uploads'].includes(folderRaw)
    ? folderRaw
    : String(existing.folder || 'uploads');
  const nextOriginalName = String(
    req.body?.original_name ?? req.body?.name ?? existing.original_name ?? ''
  ).trim() || String(existing.original_name || existing.filename || 'file');

  const oldUrl = String(existing.url || '');
  const oldFilename = String(existing.filename || path.basename(oldUrl));
  const extMatch = oldFilename.match(/(\.[a-z0-9]{1,8})$/i);
  const ext = extMatch ? extMatch[1].toLowerCase() : '';
  const currentStem = oldFilename.replace(/(\.[a-z0-9]{1,8})$/i, '');

  let nextFilename = oldFilename;
  let nextUrl = oldUrl;
  let renamedOnDisk = false;

  const slugInput =
    req.body?.slug !== undefined
      ? String(req.body.slug)
      : req.body?.filename_slug !== undefined
        ? String(req.body.filename_slug)
        : null;

  if (slugInput !== null) {
    const stem = slugInput
      .trim()
      .toLowerCase()
      .replace(/\.[a-z0-9]{1,8}$/i, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 120);
    if (!stem) {
      res.status(400).json({ error: 'File slug cannot be empty.' });
      return;
    }
    if (stem !== currentStem.toLowerCase()) {
      let candidate = `${stem}${ext}`;
      const urlDir = oldUrl.includes('/')
        ? oldUrl.slice(0, oldUrl.lastIndexOf('/') + 1)
        : '/uploads/';
      // Avoid collisions with other media rows / files
      let n = 2;
      while (
        db
          .prepare('SELECT id FROM media WHERE (filename = ? OR url = ?) AND id != ?')
          .get(candidate, `${urlDir}${candidate}`, id) ||
        (() => {
          if (oldUrl.startsWith('/uploads/')) {
            return fs.existsSync(path.resolve(UPLOADS_DIR, candidate));
          }
          if (oldUrl.startsWith('/media/')) {
            const abs = path.resolve(process.cwd(), 'public', urlDir.replace(/^\//, ''), candidate);
            return fs.existsSync(abs);
          }
          return false;
        })()
      ) {
        candidate = `${stem}-${n}${ext}`;
        n += 1;
        if (n > 50) {
          res.status(400).json({ error: 'Could not find a free filename for that slug.' });
          return;
        }
      }

      const newUrl = `${urlDir}${candidate}`;
      try {
        if (oldUrl.startsWith('/uploads/')) {
          const from = path.resolve(UPLOADS_DIR, oldFilename);
          const to = path.resolve(UPLOADS_DIR, candidate);
          if (!from.startsWith(UPLOADS_DIR + path.sep) || !to.startsWith(UPLOADS_DIR + path.sep)) {
            res.status(400).json({ error: 'Invalid upload path.' });
            return;
          }
          if (fs.existsSync(from)) {
            fs.renameSync(from, to);
            renamedOnDisk = true;
          }
        } else if (oldUrl.startsWith('/media/')) {
          const from = path.resolve(process.cwd(), 'public', oldUrl.replace(/^\//, ''));
          const to = path.resolve(process.cwd(), 'public', newUrl.replace(/^\//, ''));
          const mediaRoot = path.resolve(process.cwd(), 'public', 'media') + path.sep;
          if (!from.startsWith(mediaRoot) || !to.startsWith(mediaRoot)) {
            res.status(400).json({ error: 'Invalid media path.' });
            return;
          }
          if (fs.existsSync(from)) {
            fs.renameSync(from, to);
            renamedOnDisk = true;
          }
        }

        nextFilename = candidate;
        nextUrl = newUrl;

        // Rewrite product / hero references that still point at the old URL
        if (oldUrl && oldUrl !== newUrl) {
          const products = db
            .prepare('SELECT id, primary_image, secondary_image, gallery_json FROM products')
            .all() as Array<{
            id: number;
            primary_image: string;
            secondary_image: string;
            gallery_json: string;
          }>;
          const updProd = db.prepare(
            'UPDATE products SET primary_image = ?, secondary_image = ?, gallery_json = ? WHERE id = ?'
          );
          for (const p of products) {
            let changed = false;
            let primary = String(p.primary_image || '');
            let secondary = String(p.secondary_image || '');
            if (primary === oldUrl) {
              primary = newUrl;
              changed = true;
            }
            if (secondary === oldUrl) {
              secondary = newUrl;
              changed = true;
            }
            let galleryRaw = String(p.gallery_json || '[]');
            if (galleryRaw.includes(oldUrl)) {
              galleryRaw = galleryRaw.split(oldUrl).join(newUrl);
              changed = true;
            }
            if (changed) updProd.run(primary, secondary, galleryRaw, p.id);
          }

          try {
            db.prepare('UPDATE hero_slides SET image_url = ? WHERE image_url = ?').run(newUrl, oldUrl);
          } catch {
            /* hero table may not exist on older DBs */
          }
        }
      } catch (err) {
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Failed to rename media file.',
        });
        return;
      }
    }
  }

  db.prepare(
    `UPDATE media SET original_name = ?, filename = ?, url = ?, alt_text = ?, caption = ?, folder = ? WHERE id = ?`
  ).run(nextOriginalName, nextFilename, nextUrl, altText, caption, folder, id);

  if (req.authUser) {
    logAudit(
      req.authUser,
      'MEDIA_UPDATED',
      nextOriginalName,
      renamedOnDisk ? `Renamed ${oldFilename} → ${nextFilename}` : `Updated media #${id}`
    );
  }
  res.json({ media: db.prepare('SELECT * FROM media WHERE id = ?').get(id) });
});

app.delete('/api/admin/media/:id', requirePermission('manage_media'), (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM media WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Media item not found' });
    return;
  }

  // Only remove physical file if it lives inside UPLOADS_DIR (never delete seeded assets in src/assets)
  if (String(existing.url).startsWith('/uploads/')) {
    try {
      const resolved = path.resolve(UPLOADS_DIR, String(existing.filename));
      if (resolved.startsWith(UPLOADS_DIR + path.sep) && fs.existsSync(resolved)) {
        fs.unlinkSync(resolved);
      }
    } catch (err) {
      console.warn('[media-delete] file unlink failed', err instanceof Error ? err.message : err);
    }
  }

  db.prepare('DELETE FROM media WHERE id = ?').run(id);
  if (req.authUser) {
    logAudit(req.authUser, 'MEDIA_DELETED', String(existing.original_name), `Media #${id}`);
  }
  res.json({ ok: true });
});

app.post('/api/admin/media/bulk-delete', requirePermission('manage_media'), (req: AuthedRequest, res) => {
  const rawIds = Array.isArray(req.body?.mediaIds)
    ? req.body.mediaIds
    : Array.isArray(req.body?.ids)
      ? req.body.ids
      : [];
  const mediaIds = rawIds
    .map((x: unknown) => Number(x))
    .filter((n: number) => Number.isFinite(n) && n > 0);

  if (mediaIds.length === 0) {
    res.status(400).json({ error: 'Select at least one media asset to delete.' });
    return;
  }

  let deletedCount = 0;
  const tx = db.transaction(() => {
    for (const id of mediaIds) {
      const existing = db.prepare('SELECT * FROM media WHERE id = ?').get(id) as Record<string, unknown> | undefined;
      if (!existing) continue;
      if (String(existing.url).startsWith('/uploads/')) {
        try {
          const resolved = path.resolve(UPLOADS_DIR, String(existing.filename));
          if (resolved.startsWith(UPLOADS_DIR + path.sep) && fs.existsSync(resolved)) {
            fs.unlinkSync(resolved);
          }
        } catch {
          // Continue deleting DB row even if file is missing / unreadable
        }
      }
      const info = db.prepare('DELETE FROM media WHERE id = ?').run(id);
      if (info.changes > 0) deletedCount++;
    }
  });

  tx();
  if (req.authUser) {
    logAudit(req.authUser, 'MEDIA_BULK_DELETED', `${deletedCount} assets`, `IDs: ${mediaIds.slice(0, 12).join(',')}`);
  }
  res.json({ ok: true, deletedCount });
});

// Staff & RBAC Management (Owner Only)
app.get('/api/admin/staff', requirePermission('manage_staff'), (_req, res) => {
  const rows = db
    .prepare(`SELECT * FROM users WHERE role IN ('owner', 'staff') ORDER BY id ASC`)
    .all() as Array<Parameters<typeof mapUserRow>[0]>;
  res.json({ staff: rows.map(mapUserRow) });
});

app.post('/api/admin/staff', requirePermission('manage_staff'), (req: AuthedRequest, res) => {
  const name = String(req.body?.name || '').trim();
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  const permissions: StaffPermissions = {
    ...DEFAULT_STAFF_PERMISSIONS,
    ...(req.body?.permissions || {}),
  };
  const assignedRegions = Array.isArray(req.body?.assigned_regions)
    ? req.body.assigned_regions
    : ['en', 'no', 'it', 'vn'];

  if (!name || !email || !email.includes('@') || password.length < 6) {
    res.status(400).json({ error: 'Name, valid email, and password (min 6 chars) required.' });
    return;
  }

  const existing = db.prepare('SELECT id FROM users WHERE LOWER(email) = ?').get(email);
  if (existing) {
    res.status(409).json({ error: 'Email already registered.' });
    return;
  }

  const hash = hashPassword(password);
  const info = db
    .prepare(
      `INSERT INTO users (email, name, password_hash, role, permissions_json, assigned_regions_json, active)
       VALUES (?, ?, ?, 'staff', ?, ?, 1)`
    )
    .run(email, name, hash, JSON.stringify(permissions), JSON.stringify(assignedRegions));

  const created = db.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid) as Parameters<
    typeof mapUserRow
  >[0];
  if (req.authUser) {
    logAudit(req.authUser, 'STAFF_CREATED', email, `Role: staff`);
  }
  res.status(201).json({ user: mapUserRow(created) });
});

app.patch('/api/admin/staff/:id', requirePermission('manage_staff'), (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as
    | Parameters<typeof mapUserRow>[0]
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'User not found' });
    return;
  }
  if (existing.role === 'owner') {
    res.status(400).json({ error: 'Owner permissions cannot be restricted.' });
    return;
  }

  const nextActive = req.body?.active !== undefined ? (req.body.active ? 1 : 0) : existing.active;
  const nextPerms = req.body?.permissions
    ? JSON.stringify({ ...DEFAULT_STAFF_PERMISSIONS, ...req.body.permissions })
    : existing.permissions_json;
  const nextRegions = Array.isArray(req.body?.assigned_regions)
    ? JSON.stringify(req.body.assigned_regions)
    : existing.assigned_regions_json;

  db.prepare(
    'UPDATE users SET active = ?, permissions_json = ?, assigned_regions_json = ? WHERE id = ?'
  ).run(nextActive, nextPerms, nextRegions, id);

  if (req.authUser) {
    logAudit(req.authUser, 'STAFF_UPDATED', existing.email, `Active: ${Boolean(nextActive)}`);
  }
  const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as Parameters<typeof mapUserRow>[0];
  res.json({ user: mapUserRow(updated) });
});

// Regional & Gateway Settings (Owner Only)
app.get('/api/admin/regions', requirePermission('manage_settings'), (_req, res) => {
  res.json({
    regions: getAllRegions(),
    gateways: getGatewayConfigurationStatus(),
  });
});

app.patch('/api/admin/regions/:code', requirePermission('manage_settings'), (req: AuthedRequest, res) => {
  const code = parseRegion(req.params.code);
  const existing = getRegionByCode(code);
  if (!existing) {
    res.status(404).json({ error: 'Region not found' });
    return;
  }

  const b = req.body || {};
  const allowedPaymentMethods = new Set<PaymentMethod>(['vipps', 'stripe', 'paypal', 'bank_transfer']);
  const enabledPayments = Array.isArray(b.enabled_payments)
    ? JSON.stringify(
        (b.enabled_payments as unknown[])
          .map((method) => String(method) as PaymentMethod)
          .filter((method) => allowedPaymentMethods.has(method))
      )
    : JSON.stringify(existing.enabled_payments);

  db.prepare(
    `UPDATE regions SET
      vat_rate = ?, free_shipping_threshold = ?, dhl_base_rate = ?, dhl_express_rate = ?,
      bank_name = ?, bank_account_display = ?, bank_iban = ?, bank_bic = ?,
      bank_reference_prefix = ?, enabled_payments = ?
     WHERE code = ?`
  ).run(
    Number(b.vat_rate ?? existing.vat_rate),
    Number(b.free_shipping_threshold ?? existing.free_shipping_threshold),
    Number(b.dhl_base_rate ?? existing.dhl_base_rate),
    Number(b.dhl_express_rate ?? existing.dhl_express_rate),
    String(b.bank_name ?? existing.bank_name),
    String(b.bank_account_display ?? existing.bank_account_display),
    String(b.bank_iban ?? existing.bank_iban),
    String(b.bank_bic ?? existing.bank_bic),
    String(b.bank_reference_prefix ?? existing.bank_reference_prefix),
    enabledPayments,
    code
  );

  if (req.authUser) {
    logAudit(req.authUser, 'REGION_SETTINGS_UPDATED', code.toUpperCase(), 'Updated VAT/DHL/Payments');
  }
  res.json({ region: getRegionByCode(code) });
});

app.get('/api/admin/b2b', requirePermission('manage_b2b'), (_req, res) => {
  const inquiries = db.prepare('SELECT * FROM b2b_inquiries ORDER BY id DESC').all() as Array<
    Record<string, unknown>
  >;
  res.json({
    inquiries: inquiries.map((i) => {
      let items = [];
      try {
        items = JSON.parse(String(i.items_json || '[]'));
      } catch {
        items = [];
      }
      return {
        ...i,
        embroidery_requested: Boolean(i.embroidery_requested),
        items,
      };
    }),
  });
});

app.patch('/api/admin/b2b/:id', requirePermission('manage_b2b'), (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM b2b_inquiries WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'B2B inquiry not found' });
    return;
  }
  const status = String(req.body?.status ?? existing.status);
  const quotedUnitPrice =
    req.body?.quoted_unit_price !== undefined && req.body?.quoted_unit_price !== null && req.body?.quoted_unit_price !== ''
      ? Number(req.body.quoted_unit_price)
      : (existing.quoted_unit_price as number | null);
  const notes = req.body?.notes !== undefined ? String(req.body.notes) : String(existing.notes || '');

  db.prepare('UPDATE b2b_inquiries SET status = ?, quoted_unit_price = ?, notes = ? WHERE id = ?').run(
    status,
    quotedUnitPrice,
    notes,
    id
  );
  if (req.authUser) {
    logAudit(req.authUser, 'B2B_STATUS_UPDATED', `B2B #${id}`, `Status -> ${status}`);
  }
  res.json({ ok: true });
});

app.post('/api/admin/b2b/:id/convert-order', requirePermission('manage_b2b'), (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const inq = db.prepare('SELECT * FROM b2b_inquiries WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  if (!inq) {
    res.status(404).json({ error: 'B2B inquiry not found' });
    return;
  }
  if (inq.converted_order_number) {
    res.status(409).json({
      error: `B2B Inquiry #${id} already converted to Order ${inq.converted_order_number}.`,
    });
    return;
  }

  const regionCode = parseRegion(inq.region_code);
  const region = getRegionByCode(regionCode);
  if (!region) {
    res.status(400).json({ error: 'Invalid region for B2B inquiry.' });
    return;
  }

  let rawItems: Array<Record<string, unknown>> = [];
  try {
    rawItems = JSON.parse(String(inq.items_json || '[]'));
  } catch {
    rawItems = [];
  }

  const requestedUnitPrice =
    req.body?.quotedUnitPrice !== undefined && Number(req.body.quotedUnitPrice) > 0
      ? Number(req.body.quotedUnitPrice)
      : Number(inq.quoted_unit_price || 0);

  const tx = db.transaction(() => {
    const seqRow = db.prepare('SELECT COALESCE(MAX(id), 0) + 1001 AS nextNum FROM orders').get() as {
      nextNum: number;
    };
    const orderNumber = `MN-B2B-${seqRow.nextNum}`;

    const totalQty = Math.max(5, Number(inq.estimated_qty || 20));
    const fallbackRetail = regionCode === 'vn' ? 4290000 : regionCode === 'no' ? 1599 : 169;
    const defaultB2BRate =
      requestedUnitPrice > 0
        ? requestedUnitPrice
        : estimateB2BUnitRate(fallbackRetail, totalQty, regionCode);

    const orderItems =
      rawItems.length > 0
        ? rawItems.map((it) => {
            const pcs = Math.max(1, Number(it.totalPieces || totalQty));
            const breakdownEntries = Object.entries((it.sizeBreakdown as Record<string, number>) || {})
              .filter(([, q]) => Number(q) > 0)
              .map(([sz, q]) => `${sz}:${q}`)
              .join(', ');
            return {
              productId: Number(it.productId || 1),
              sku: String(it.sku || 'MN-B2B'),
              title: `${String(it.title || 'B2B Corporate Shirt')} [${breakdownEntries || `${pcs} pcs`}]`,
              image: String(it.image || '/src/assets/images/shirt_white_signature_1795248293653.jpg'),
              unitPrice: defaultB2BRate,
              quantity: pcs,
              tailoring: {
                fit: String(it.fit || 'Regular Fit') as BespokeTailoring['fit'],
                size: breakdownEntries ? 'B2B Matrix' : '40 / M',
                collar: String(it.collar || 'Spread'),
                cuff: String(it.cuff || 'Modern'),
                sleeveAdjustmentCm: Number(it.sleeveAdjustmentCm || 0),
                lengthAdjustmentCm: Number(it.lengthAdjustmentCm || 0),
                waistAdjustmentCm: Number(it.waistAdjustmentCm || 0),
                chestAdjustmentCm: Number(it.chestAdjustmentCm || 0),
                bottomHemAdjustmentCm: Number(it.bottomHemAdjustmentCm || 0),
                shoulderAdjustmentCm: Number(it.shoulderAdjustmentCm || 0),
                monogram: inq.embroidery_requested
                  ? `LOGO · ${String(it.monogram || inq.company_name || 'B2B').slice(0, 32)}`
                  : String(it.monogram || 'B2B MOQ').slice(0, 40),
              },
            };
          })
        : [
            {
              productId: 4,
              sku: 'MN-B2B1',
              title: `B2B Uniform Batch (${totalQty} pcs)`,
              image: '/src/assets/images/editorial_corporate_b2b_1795248294517.jpg',
              unitPrice: defaultB2BRate,
              quantity: totalQty,
              tailoring: {
                fit: 'Regular Fit' as const,
                size: 'B2B Matrix',
                collar: 'Spread',
                cuff: 'Modern',
                sleeveAdjustmentCm: 0,
                lengthAdjustmentCm: 0,
                waistAdjustmentCm: 0,
                chestAdjustmentCm: 0,
                bottomHemAdjustmentCm: 0,
                shoulderAdjustmentCm: 0,
                monogram: inq.embroidery_requested
                  ? `LOGO · ${String(inq.company_name || 'B2B').slice(0, 32)}`
                  : 'B2B MOQ',
              },
            },
          ];

    const subtotal = orderItems.reduce((sum, it) => sum + it.unitPrice * it.quantity, 0);
    const total = regionCode === 'no' || regionCode === 'vn' ? Math.round(subtotal) : Number(subtotal.toFixed(2));
    const vatAmount =
      region.vat_rate > 0
        ? regionCode === 'no' || regionCode === 'vn'
          ? Math.round(total - total / (1 + region.vat_rate))
          : Number((total - total / (1 + region.vat_rate)).toFixed(2))
        : 0;
    const payRef = generateBankReference(region.bank_reference_prefix, orderNumber);

    db.prepare(
      `INSERT INTO orders (
        order_number, region_code, currency_code, customer_name, customer_email, customer_phone,
        shipping_address, shipping_city, shipping_postal_code, shipping_country, is_b2b, company_name, org_number,
        subtotal, shipping_cost, discount_amount, vat_amount, total, payment_method, payment_status,
        payment_reference, shipping_method, dhl_tracking_number, dhl_status, order_status, items_json, notes
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, 0, 0, ?, ?, 'bank_transfer', 'awaiting_transfer', ?, 'dhl_express', NULL, 'pending_label', 'processing', ?, ?)`
    ).run(
      orderNumber,
      regionCode,
      region.currency_code,
      String(inq.contact_name),
      String(inq.email),
      String(inq.phone || 'Corporate Desk'),
      'Corporate Delivery Address (On Invoice)',
      region.warehouse_name.split(' ')[0] || 'Oslo',
      '0150',
      region.name,
      String(inq.company_name),
      `B2B-${id}`,
      subtotal,
      vatAmount,
      total,
      payRef,
      JSON.stringify(orderItems),
      `Converted from B2B Inquiry #${id}${inq.embroidery_requested ? ' · Logo Embroidery' : ''}. ${String(inq.notes || '')}`
    );

    db.prepare(
      `UPDATE b2b_inquiries SET status = 'approved', quoted_unit_price = ?, converted_order_number = ? WHERE id = ?`
    ).run(defaultB2BRate, orderNumber, id);

    return { orderNumber, total, defaultB2BRate };
  });

  const result = tx();
  if (req.authUser) {
    logAudit(
      req.authUser,
      'B2B_CONVERTED_TO_ORDER',
      result.orderNumber,
      `From B2B Inquiry #${id} (${String(inq.company_name)})`
    );
  }
  res.status(201).json({ ok: true, ...result });
});

// Mailchimp & Newsletter Audience Endpoints
app.get('/api/admin/newsletter', requireStaffOrOwner, (req: AuthedRequest, res) => {
  const user = req.authUser!;
  if (!hasPermission(user, 'manage_settings') && !hasPermission(user, 'manage_b2b')) {
    res.status(403).json({ error: 'Missing permission to access audience subscribers' });
    return;
  }
  const subscribers = db
    .prepare('SELECT * FROM newsletter_subscribers ORDER BY id DESC')
    .all() as Array<Record<string, unknown>>;
  res.json({
    subscribers,
    mailchimp: getGatewayConfigurationStatus().mailchimp,
  });
});

app.post('/api/admin/newsletter/sync-mailchimp', requireStaffOrOwner, async (req: AuthedRequest, res) => {
  const user = req.authUser!;
  if (!hasPermission(user, 'manage_settings') && !hasPermission(user, 'manage_b2b')) {
    res.status(403).json({ error: 'Missing permission to sync Mailchimp audience' });
    return;
  }
  const subscribers = db
    .prepare("SELECT id, email, region_code FROM newsletter_subscribers WHERE status = 'subscribed'")
    .all() as Array<{ id: number; email: string; region_code: string }>;

  let syncedCount = 0;
  let queuedCount = 0;
  let errorCount = 0;

  for (const sub of subscribers) {
    const result = await syncSubscriberToMailchimp({
      email: sub.email,
      regionCode: sub.region_code,
    });
    db.prepare(
      `UPDATE newsletter_subscribers
       SET mailchimp_status = ?, mailchimp_member_id = ?, synced_at = CASE WHEN ? = 'synced' THEN datetime('now') ELSE synced_at END
       WHERE id = ?`
    ).run(result.status, result.memberId, result.status, sub.id);

    if (result.status === 'synced') syncedCount++;
    else if (result.status === 'sandbox_queued') queuedCount++;
    else errorCount++;
  }

  logAudit(
    user,
    'MAILCHIMP_SYNC',
    'newsletter_subscribers',
    `Synced: ${syncedCount}, Sandbox queued: ${queuedCount}, Errors: ${errorCount}`
  );
  res.json({
    total: subscribers.length,
    syncedCount,
    queuedCount,
    errorCount,
    configured: getGatewayConfigurationStatus().mailchimp.configured,
  });
});

// CSV Export Endpoints (Products, Orders, Newsletter, B2B)
app.get('/api/admin/export/:resource', requireStaffOrOwner, (req: AuthedRequest, res) => {
  const user = req.authUser!;
  const resource = String(req.params.resource || '').toLowerCase();

  let csv = '';
  let filename = `montenapoleone-${resource}.csv`;

  if (resource === 'products') {
    if (
      !hasPermission(user, 'manage_products') &&
      !hasPermission(user, 'manage_pricing') &&
      !hasPermission(user, 'manage_inventory')
    ) {
      res.status(403).json({ error: 'Insufficient permissions' });
      return;
    }
    // One row per product (all regions as columns). Does not drop catalog duplicates —
    // fabric_code + same_fabric_style_count make shared styles (#L1, #B2, …) obvious.
    const productRows = db
      .prepare(
        `SELECT p.id, p.sku, p.slug, p.category_slug, p.fabric_spec, p.active, p.primary_image,
                p.is_featured, p.is_b2b_eligible, p.is_outlet, p.preorder_allowed
         FROM products p
         ORDER BY p.id ASC`
      )
      .all() as Array<{
      id: number;
      sku: string;
      slug: string;
      category_slug: string;
      fabric_spec: string;
      active: number;
      primary_image: string;
      is_featured: number;
      is_b2b_eligible: number;
      is_outlet: number;
      preorder_allowed: number;
    }>;
    const locRows = db
      .prepare(
        `SELECT product_id, region_code, title, price, compare_at_price, stock_qty, warehouse_location
         FROM product_localizations`
      )
      .all() as Array<{
      product_id: number;
      region_code: string;
      title: string;
      price: number;
      compare_at_price: number | null;
      stock_qty: number;
      warehouse_location: string;
    }>;
    const locsByProduct = new Map<number, Map<string, (typeof locRows)[number]>>();
    for (const loc of locRows) {
      if (!locsByProduct.has(loc.product_id)) locsByProduct.set(loc.product_id, new Map());
      locsByProduct.get(loc.product_id)!.set(loc.region_code, loc);
    }

    const extractFabricCode = (title: string, sku: string, slug: string): string => {
      const text = `${title} ${sku} ${slug}`;
      const matches = [...text.matchAll(/#([BbLlFf])(\d{1,3})\b/g)].map(
        (m) => `#${m[1].toUpperCase()}${m[2]}`
      );
      // Prefer the last title-like code (usually the style mark in the name)
      return matches[matches.length - 1] || '';
    };

    type ExportRow = {
      product_id: number;
      sku: string;
      slug: string;
      fabric_code: string;
      title_en: string;
      title_no: string;
      title_it: string;
      title_vn: string;
      category_slug: string;
      fabric_spec: string;
      active: number;
      primary_image: string;
      is_featured: number;
      is_b2b_eligible: number;
      is_outlet: number;
      preorder_allowed: number;
      price_en: string | number;
      price_no: string | number;
      price_it: string | number;
      price_vn: string | number;
      compare_at_en: string | number;
      compare_at_no: string | number;
      compare_at_it: string | number;
      compare_at_vn: string | number;
      stock_en: string | number;
      stock_no: string | number;
      stock_it: string | number;
      stock_vn: string | number;
      warehouse_en: string;
      warehouse_no: string;
      warehouse_it: string;
      warehouse_vn: string;
      storefront_path: string;
    };

    const built: ExportRow[] = productRows.map((p) => {
      const locs = locsByProduct.get(p.id) || new Map();
      const en = locs.get('en');
      const no = locs.get('no');
      const it = locs.get('it');
      const vn = locs.get('vn');
      const titleEn = String(en?.title || '');
      const fabricCode = extractFabricCode(titleEn || String(no?.title || ''), p.sku, p.slug);
      return {
        product_id: p.id,
        sku: p.sku,
        slug: p.slug,
        fabric_code: fabricCode,
        title_en: titleEn,
        title_no: String(no?.title || ''),
        title_it: String(it?.title || ''),
        title_vn: String(vn?.title || ''),
        category_slug: p.category_slug || '',
        fabric_spec: p.fabric_spec || '',
        active: p.active ? 1 : 0,
        primary_image: p.primary_image || '',
        is_featured: p.is_featured ? 1 : 0,
        is_b2b_eligible: p.is_b2b_eligible ? 1 : 0,
        is_outlet: p.is_outlet ? 1 : 0,
        preorder_allowed: p.preorder_allowed ? 1 : 0,
        price_en: en?.price ?? '',
        price_no: no?.price ?? '',
        price_it: it?.price ?? '',
        price_vn: vn?.price ?? '',
        compare_at_en: en?.compare_at_price ?? '',
        compare_at_no: no?.compare_at_price ?? '',
        compare_at_it: it?.compare_at_price ?? '',
        compare_at_vn: vn?.compare_at_price ?? '',
        stock_en: en?.stock_qty ?? '',
        stock_no: no?.stock_qty ?? '',
        stock_it: it?.stock_qty ?? '',
        stock_vn: vn?.stock_qty ?? '',
        warehouse_en: en?.warehouse_location || '',
        warehouse_no: no?.warehouse_location || '',
        warehouse_it: it?.warehouse_location || '',
        warehouse_vn: vn?.warehouse_location || '',
        storefront_path: p.slug ? `/en/product/${p.slug}/` : '',
      };
    });

    const fabricCounts = new Map<string, number>();
    for (const row of built) {
      if (!row.fabric_code) continue;
      fabricCounts.set(row.fabric_code, (fabricCounts.get(row.fabric_code) || 0) + 1);
    }

    csv = toCsv(
      [
        'product_id',
        'sku',
        'slug',
        'fabric_code',
        'same_fabric_style_count',
        'active',
        'category_slug',
        'fabric_spec',
        'title_en',
        'title_no',
        'title_it',
        'title_vn',
        'price_en',
        'price_no',
        'price_it',
        'price_vn',
        'compare_at_en',
        'compare_at_no',
        'compare_at_it',
        'compare_at_vn',
        'stock_en',
        'stock_no',
        'stock_it',
        'stock_vn',
        'warehouse_en',
        'warehouse_no',
        'warehouse_it',
        'warehouse_vn',
        'primary_image',
        'storefront_path',
        'is_featured',
        'is_b2b_eligible',
        'is_outlet',
        'preorder_allowed',
      ],
      built.map((r) => [
        r.product_id,
        r.sku,
        r.slug,
        r.fabric_code,
        r.fabric_code ? fabricCounts.get(r.fabric_code) || 1 : 1,
        r.active,
        r.category_slug,
        r.fabric_spec,
        r.title_en,
        r.title_no,
        r.title_it,
        r.title_vn,
        r.price_en,
        r.price_no,
        r.price_it,
        r.price_vn,
        r.compare_at_en,
        r.compare_at_no,
        r.compare_at_it,
        r.compare_at_vn,
        r.stock_en,
        r.stock_no,
        r.stock_it,
        r.stock_vn,
        r.warehouse_en,
        r.warehouse_no,
        r.warehouse_it,
        r.warehouse_vn,
        r.primary_image,
        r.storefront_path,
        r.is_featured,
        r.is_b2b_eligible,
        r.is_outlet,
        r.preorder_allowed,
      ])
    );
    filename = 'montenapoleone-products.csv';
  } else if (resource === 'orders') {
    if (!hasPermission(user, 'manage_orders')) {
      res.status(403).json({ error: 'Insufficient permissions' });
      return;
    }
    const rows = db.prepare('SELECT * FROM orders ORDER BY id DESC').all() as Array<Record<string, unknown>>;
    csv = toCsv(
      [
        'order_number',
        'region_code',
        'currency_code',
        'customer_name',
        'customer_email',
        'shipping_city',
        'shipping_country',
        'payment_method',
        'payment_status',
        'order_status',
        'dhl_tracking_number',
        'total',
        'created_at',
      ],
      rows.map((r) => [
        r.order_number,
        r.region_code,
        r.currency_code,
        r.customer_name,
        r.customer_email,
        r.shipping_city,
        r.shipping_country,
        r.payment_method,
        r.payment_status,
        r.order_status,
        r.dhl_tracking_number ?? '',
        r.total,
        r.created_at,
      ])
    );
    filename = 'montenapoleone-orders.csv';
  } else if (resource === 'newsletter') {
    if (!hasPermission(user, 'manage_settings') && !hasPermission(user, 'manage_b2b')) {
      res.status(403).json({ error: 'Insufficient permissions' });
      return;
    }
    const rows = db
      .prepare('SELECT email, region_code, discount_code, status, mailchimp_status, synced_at, created_at FROM newsletter_subscribers ORDER BY id DESC')
      .all() as Array<Record<string, unknown>>;
    csv = toCsv(
      ['email', 'region_code', 'discount_code', 'status', 'mailchimp_status', 'synced_at', 'created_at'],
      rows.map((r) => [
        r.email,
        r.region_code,
        r.discount_code,
        r.status,
        r.mailchimp_status,
        r.synced_at ?? '',
        r.created_at,
      ])
    );
    filename = 'montenapoleone-mailchimp-subscribers.csv';
  } else if (resource === 'b2b') {
    if (!hasPermission(user, 'manage_b2b')) {
      res.status(403).json({ error: 'Insufficient permissions' });
      return;
    }
    const rows = db.prepare('SELECT * FROM b2b_inquiries ORDER BY id DESC').all() as Array<Record<string, unknown>>;
    csv = toCsv(
      ['id', 'company_name', 'contact_name', 'email', 'phone', 'region_code', 'estimated_qty', 'embroidery_requested', 'status', 'notes', 'created_at'],
      rows.map((r) => [
        r.id,
        r.company_name,
        r.contact_name,
        r.email,
        r.phone,
        r.region_code,
        r.estimated_qty,
        Boolean(r.embroidery_requested),
        r.status,
        r.notes,
        r.created_at,
      ])
    );
    filename = 'montenapoleone-b2b-inquiries.csv';
  } else {
    res.status(400).json({ error: 'Unknown export resource' });
    return;
  }

  logAudit(user, 'CSV_EXPORTED', resource, `Exported ${filename}`);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send('\uFEFF' + csv);
});

// Bulk CSV Product Import (Updates existing SKU localizations or creates new SKU entries)
app.post('/api/admin/import/products', requireStaffOrOwner, (req: AuthedRequest, res) => {
  const user = req.authUser!;
  const canEditProduct = hasPermission(user, 'manage_products');
  const canEditPrice = hasPermission(user, 'manage_pricing');
  const canEditStock = hasPermission(user, 'manage_inventory');

  if (!canEditProduct && !canEditPrice && !canEditStock) {
    res.status(403).json({ error: 'Insufficient permissions to import product data.' });
    return;
  }

  const rows = Array.isArray(req.body?.rows) ? (req.body.rows as CsvImportRow[]) : [];
  if (rows.length === 0) {
    res.status(400).json({ error: 'No valid CSV rows supplied.' });
    return;
  }

  let updatedCount = 0;
  let skippedCount = 0;

  const tx = db.transaction(() => {
    for (const row of rows) {
      const sku = String(row.sku || '').trim();
      const regionCode = parseRegion(row.region_code);
      const product = db.prepare('SELECT id, category_slug FROM products WHERE sku = ?').get(sku) as
        | { id: number; category_slug: string }
        | undefined;

      if (!product) {
        skippedCount++;
        continue;
      }

      if (canEditProduct && row.category_slug) {
        db.prepare('UPDATE products SET category_slug = ? WHERE id = ?').run(row.category_slug, product.id);
      }

      const loc = db
        .prepare('SELECT * FROM product_localizations WHERE product_id = ? AND region_code = ?')
        .get(product.id, regionCode) as Record<string, unknown> | undefined;

      if (!loc) {
        skippedCount++;
        continue;
      }

      const nextTitle = canEditProduct && row.title ? row.title : String(loc.title);
      const nextPrice =
        canEditPrice && typeof row.price === 'number' && Number.isFinite(row.price)
          ? row.price
          : Number(loc.price);
      const nextCompare =
        canEditPrice && row.compare_at_price !== undefined
          ? row.compare_at_price
          : (loc.compare_at_price as number | null);
      const nextStock =
        canEditStock && typeof row.stock_qty === 'number' && Number.isFinite(row.stock_qty)
          ? Math.max(0, Math.floor(row.stock_qty))
          : Number(loc.stock_qty);

      db.prepare(
        `UPDATE product_localizations
         SET title = ?, price = ?, compare_at_price = ?, stock_qty = ?
         WHERE product_id = ? AND region_code = ?`
      ).run(nextTitle, nextPrice, nextCompare, nextStock, product.id, regionCode);

      updatedCount++;
    }
  });

  tx();
  logAudit(user, 'CSV_IMPORTED', 'products', `Updated ${updatedCount} rows, skipped ${skippedCount}`);
  res.json({ ok: true, updatedCount, skippedCount });
});

function isSafeRemoteImageUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      !host ||
      host === 'localhost' ||
      host === '::1' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      /^127\./.test(host) ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^169\.254\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function resolveLocalWordpressUploadPath(sourceUrl: string): string | null {
  try {
    const parsed = new URL(sourceUrl);
    const marker = '/wp-content/uploads/';
    const idx = parsed.pathname.toLowerCase().indexOf(marker);
    if (idx === -1) return null;
    const rel = decodeURIComponent(parsed.pathname.slice(idx + marker.length));
    const candidates = [
      process.env.WP_UPLOADS_DIR,
      '/var/www/wordpress/wp-content/uploads',
      path.resolve(process.cwd(), '..', 'wordpress', 'wp-content', 'uploads'),
      path.resolve(process.cwd(), 'wordpress', 'wp-content', 'uploads'),
    ].filter(Boolean) as string[];

    for (const root of candidates) {
      const absRoot = path.resolve(root);
      const abs = path.resolve(absRoot, rel);
      if (abs.startsWith(absRoot + path.sep) && fs.existsSync(abs) && fs.statSync(abs).isFile()) {
        return abs;
      }
    }
  } catch {
    // ignore
  }
  return null;
}

function registerMirroredMediaRow(params: {
  filename: string;
  localUrl: string;
  mimeType: string;
  sizeBytes: number;
  sourceUrl: string;
  uploadedBy: string;
}): void {
  const cleanOriginal = params.filename.replace(/^woo-[a-f0-9]+-/i, '');
  db.prepare(
    `INSERT INTO media (filename, original_name, url, folder, mime_type, size_bytes, width, height, alt_text, caption, uploaded_by)
     SELECT ?, ?, ?, 'products', ?, ?, 1200, 1500, ?, ?, ?
     WHERE NOT EXISTS (SELECT 1 FROM media WHERE url = ? OR caption = ?)`
  ).run(
    params.filename,
    cleanOriginal,
    params.localUrl,
    params.mimeType,
    params.sizeBytes,
    cleanOriginal.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' '),
    params.sourceUrl,
    params.uploadedBy,
    params.localUrl,
    params.sourceUrl
  );
}

async function mirrorExternalImagesToLocalMedia(
  urls: string[],
  uploadedBy: string
): Promise<{
  urlMap: Map<string, string>;
  downloadedCount: number;
  reusedCount: number;
  copiedLocalCount: number;
  failedCount: number;
}> {
  const uniqueUrls = Array.from(
    new Set(urls.map((u) => String(u || '').trim()).filter((u) => isSafeRemoteImageUrl(u)))
  );
  const urlMap = new Map<string, string>();
  let downloadedCount = 0;
  let reusedCount = 0;
  let copiedLocalCount = 0;
  let failedCount = 0;
  if (uniqueUrls.length === 0) {
    return { urlMap, downloadedCount, reusedCount, copiedLocalCount, failedCount };
  }

  const existingByUrl = new Map<string, string>();
  const existingRows = db
    .prepare('SELECT filename, url, caption FROM media')
    .all() as Array<{ filename: string; url: string; caption?: string }>;
  for (const er of existingRows) {
    if (er.caption && er.url) existingByUrl.set(er.caption, er.url);
  }

  const extFromMime = (mime: string): string => {
    if (mime.includes('png')) return '.png';
    if (mime.includes('webp')) return '.webp';
    if (mime.includes('avif')) return '.avif';
    if (mime.includes('gif')) return '.gif';
    return '.jpg';
  };

  const pendingToFetch: Array<{ sourceUrl: string; filename: string }> = [];

  for (const src of uniqueUrls) {
    const knownLocal = existingByUrl.get(src);
    if (knownLocal && knownLocal.startsWith('/uploads/')) {
      const diskPath = path.resolve(UPLOADS_DIR, path.basename(knownLocal));
      if (diskPath.startsWith(UPLOADS_DIR + path.sep) && fs.existsSync(diskPath)) {
        urlMap.set(src, knownLocal);
        reusedCount++;
        continue;
      }
    }

    const parsed = new URL(src);
    const hash = crypto.createHash('sha1').update(src).digest('hex').slice(0, 8);
    const baseRaw =
      path
        .basename(parsed.pathname)
        .replace(/[^a-zA-Z0-9._-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .toLowerCase() || 'shirt-image';
    const hasExt = /\.(jpe?g|png|webp|avif|gif)$/i.test(baseRaw);
    const safeFilename = `woo-${hash}-${hasExt ? baseRaw : `${baseRaw}.jpg`}`.slice(0, 110);
    const diskPath = path.resolve(UPLOADS_DIR, safeFilename);
    const localUrl = `/uploads/${safeFilename}`;

    if (fs.existsSync(diskPath)) {
      const stat = fs.statSync(diskPath);
      if (stat.size > 0) {
        urlMap.set(src, localUrl);
        reusedCount++;
        registerMirroredMediaRow({
          filename: safeFilename,
          localUrl,
          mimeType: 'image/jpeg',
          sizeBytes: stat.size,
          sourceUrl: src,
          uploadedBy,
        });
        continue;
      }
    }

    // Prefer copying from local WordPress uploads (same VPS) — much faster/reliable than HTTP
    const localWpFile = resolveLocalWordpressUploadPath(src);
    if (localWpFile) {
      try {
        fs.copyFileSync(localWpFile, diskPath);
        const stat = fs.statSync(diskPath);
        const ext = path.extname(localWpFile).toLowerCase();
        const mime =
          ext === '.png'
            ? 'image/png'
            : ext === '.webp'
              ? 'image/webp'
              : ext === '.gif'
                ? 'image/gif'
                : 'image/jpeg';
        urlMap.set(src, localUrl);
        copiedLocalCount++;
        registerMirroredMediaRow({
          filename: safeFilename,
          localUrl,
          mimeType: mime,
          sizeBytes: stat.size,
          sourceUrl: src,
          uploadedBy,
        });
        continue;
      } catch {
        // fall through to HTTP fetch
      }
    }

    pendingToFetch.push({ sourceUrl: src, filename: safeFilename });
  }

  const CONCURRENCY = 8;
  for (let i = 0; i < pendingToFetch.length; i += CONCURRENCY) {
    const batch = pendingToFetch.slice(i, i + CONCURRENCY);
    await Promise.all(
      batch.map(async ({ sourceUrl, filename }) => {
        try {
          let lastError: unknown = null;
          for (let attempt = 0; attempt < 3; attempt++) {
            try {
              const resp = await fetch(sourceUrl, {
                signal: AbortSignal.timeout(28000),
                redirect: 'follow',
                headers: {
                  'User-Agent':
                    'Mozilla/5.0 (compatible; MonteNapoleoneCatalogSync/1.1; +https://montenapoleone1974.com)',
                  Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
                },
              });
              if (!resp.ok) {
                lastError = `HTTP ${resp.status}`;
                continue;
              }
              const contentType = String(resp.headers.get('content-type') || 'image/jpeg').toLowerCase();
              if (!contentType.startsWith('image/') && !contentType.includes('octet-stream')) {
                lastError = `bad content-type ${contentType}`;
                continue;
              }
              const arrayBuf = await resp.arrayBuffer();
              if (arrayBuf.byteLength === 0 || arrayBuf.byteLength > 12 * 1024 * 1024) {
                lastError = 'empty or oversized body';
                continue;
              }
              const finalFilename = /\.(jpe?g|png|webp|avif|gif)$/i.test(filename)
                ? filename
                : `${filename}${extFromMime(contentType)}`;
              const diskPath = path.resolve(UPLOADS_DIR, finalFilename);
              if (!diskPath.startsWith(UPLOADS_DIR + path.sep)) return;
              fs.writeFileSync(diskPath, Buffer.from(arrayBuf));
              const localUrl = `/uploads/${finalFilename}`;
              urlMap.set(sourceUrl, localUrl);
              downloadedCount++;
              registerMirroredMediaRow({
                filename: finalFilename,
                localUrl,
                mimeType: contentType.startsWith('image/')
                  ? contentType.split(';')[0].trim()
                  : 'image/jpeg',
                sizeBytes: arrayBuf.byteLength,
                sourceUrl,
                uploadedBy,
              });
              lastError = null;
              break;
            } catch (err) {
              lastError = err;
              await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
            }
          }
          if (lastError) {
            failedCount++;
            // keep original remote URL; admin can re-run Media Sync later
          }
        } catch {
          failedCount++;
          // keep original URL gracefully if remote host rejects or times out
        }
      })
    );
  }

  return { urlMap, downloadedCount, reusedCount, copiedLocalCount, failedCount };
}

// Mirror existing external product primary/secondary/gallery URLs into local uploads + Media Library
app.post('/api/admin/media/sync-external-products', requireStaffOrOwner, async (req: AuthedRequest, res) => {
  const user = req.authUser!;
  if (!hasPermission(user, 'manage_media') && !hasPermission(user, 'manage_products')) {
    res.status(403).json({ error: 'Media sync permission required.' });
    return;
  }

  const productRows = db
    .prepare('SELECT id, primary_image, secondary_image, gallery_json FROM products')
    .all() as Array<{ id: number; primary_image: string; secondary_image: string; gallery_json: string }>;

  const allUrls: string[] = [];
  for (const pr of productRows) {
    if (isSafeRemoteImageUrl(pr.primary_image)) allUrls.push(pr.primary_image);
    if (isSafeRemoteImageUrl(pr.secondary_image)) allUrls.push(pr.secondary_image);
    try {
      const g = JSON.parse(pr.gallery_json || '[]') as string[];
      if (Array.isArray(g)) {
        for (const u of g) {
          if (isSafeRemoteImageUrl(u)) allUrls.push(u);
        }
      }
    } catch {
      // ignore
    }
  }

  const {
    urlMap,
    downloadedCount,
    reusedCount,
    copiedLocalCount,
    failedCount,
  } = await mirrorExternalImagesToLocalMedia(allUrls, user.email);

  let updatedProducts = 0;
  const updateStmt = db.prepare(
    'UPDATE products SET primary_image = ?, secondary_image = ?, gallery_json = ? WHERE id = ?'
  );
  const tx = db.transaction(() => {
    for (const pr of productRows) {
      const nextPrimary = urlMap.get(pr.primary_image) || pr.primary_image;
      const nextSecondary = urlMap.get(pr.secondary_image) || pr.secondary_image;
      let gallery: string[] = [];
      try {
        const parsedG = JSON.parse(pr.gallery_json || '[]');
        if (Array.isArray(parsedG)) {
          gallery = parsedG.map((u) => urlMap.get(String(u)) || String(u));
        }
      } catch {
        gallery = [];
      }
      if (
        nextPrimary !== pr.primary_image ||
        nextSecondary !== pr.secondary_image ||
        JSON.stringify(gallery) !== pr.gallery_json
      ) {
        updateStmt.run(nextPrimary, nextSecondary, JSON.stringify(gallery), pr.id);
        updatedProducts++;
      }
    }
  });
  tx();

  logAudit(
    user,
    'MEDIA_EXTERNAL_SYNCED',
    `${updatedProducts} products`,
    `Copied ${copiedLocalCount} from WordPress, downloaded ${downloadedCount}, reused ${reusedCount}, failed ${failedCount}`
  );
  res.json({
    ok: true,
    downloadedCount,
    reusedCount,
    copiedLocalCount,
    failedCount,
    updatedProducts,
  });
});

// Full WooCommerce CSV Product + Variations + Hierarchical Category + Multi-Language Rewriter
app.post('/api/admin/import/woocommerce', requireStaffOrOwner, async (req: AuthedRequest, res) => {
  const user = req.authUser!;
  if (!hasPermission(user, 'manage_products')) {
    res.status(403).json({ error: 'Product import requires manage_products permission.' });
    return;
  }

  const baseRegion = parseRegion(req.body?.baseRegion || 'en');
  const translateLanguages = req.body?.translateLanguages !== false;
  let rows: WooProductImportRow[] = [];
  let parseErrors: string[] = [];

  if (Array.isArray(req.body?.rows) && req.body.rows.length > 0) {
    rows = req.body.rows as WooProductImportRow[];
  } else {
    const csvText = String(req.body?.csvText || '').trim();
    if (!csvText) {
      res.status(400).json({ error: 'Provide WooCommerce CSV text or parsed rows.' });
      return;
    }
    const parsed = parseWooCommerceCsv(csvText, baseRegion);
    rows = parsed.rows;
    parseErrors = parsed.errors;
  }

  if (rows.length === 0) {
    res.status(400).json({ error: parseErrors[0] || 'No valid WooCommerce product rows detected.' });
    return;
  }

  // Prepare localized copies (EN, NO, IT, VN) using Gemini AI when configured, falling back to deterministic multi-language builder
  const resolvedTranslationsMap = new Map<
    number,
    Record<RegionCode, { title: string; subtitle: string; description: string }>
  >();

  let translatedWithAi = false;
  const aiSettings = getAiSettingsInternal();
  const geminiKey = getResolvedSecret('GEMINI_API_KEY') || process.env.GEMINI_API_KEY || process.env.API_KEY;

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const deterministic = buildDeterministicMultilingualCopy({
      title: row.title,
      shortDescription: row.shortDescription,
      description: row.description,
      fabricSpec: row.fabricSpec,
      sourceRegion: parseRegion(row.sourceRegion || baseRegion),
    });
    if (row.translations) {
      resolvedTranslationsMap.set(i, {
        en: row.translations.en || deterministic.en,
        no: row.translations.no || deterministic.no,
        it: row.translations.it || deterministic.it,
        vn: row.translations.vn || deterministic.vn,
      });
    } else {
      resolvedTranslationsMap.set(i, deterministic);
    }
  }

  if (translateLanguages && geminiKey && rows.length <= 25) {
    try {
      const ai = new GoogleGenAI({
        apiKey: geminiKey,
        apiVersion: 'v1beta',
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      });
      const promptItems = rows.map((r, idx) => ({
        index: idx,
        title: r.title,
        shortDescription: r.shortDescription,
        description: r.description,
        fabricSpec: r.fabricSpec,
      }));
      const modelId = aiSettings.geminiModel || 'gemini-4-hydrogen';
      const resp = await ai.models.generateContent({
        model: modelId,
        contents: `Rewrite and localize these luxury menswear shirt product descriptions from Monte Napoleone 1974 into refined, natural English (en), Norwegian Bokmal (no), Italian (it), and Vietnamese (vn). Preserve fabric details accurately.\nInput JSON:\n${JSON.stringify(promptItems)}`,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                index: { type: Type.INTEGER },
                en: {
                  type: Type.OBJECT,
                  properties: {
                    title: { type: Type.STRING },
                    subtitle: { type: Type.STRING },
                    description: { type: Type.STRING },
                  },
                  required: ['title', 'subtitle', 'description'],
                },
                no: {
                  type: Type.OBJECT,
                  properties: {
                    title: { type: Type.STRING },
                    subtitle: { type: Type.STRING },
                    description: { type: Type.STRING },
                  },
                  required: ['title', 'subtitle', 'description'],
                },
                it: {
                  type: Type.OBJECT,
                  properties: {
                    title: { type: Type.STRING },
                    subtitle: { type: Type.STRING },
                    description: { type: Type.STRING },
                  },
                  required: ['title', 'subtitle', 'description'],
                },
                vn: {
                  type: Type.OBJECT,
                  properties: {
                    title: { type: Type.STRING },
                    subtitle: { type: Type.STRING },
                    description: { type: Type.STRING },
                  },
                  required: ['title', 'subtitle', 'description'],
                },
              },
              required: ['index', 'en', 'no', 'it', 'vn'],
            },
          },
        },
      });
      const textOut = resp.text;
      if (textOut) {
        const parsedArr = JSON.parse(textOut) as Array<{
          index: number;
          en: { title: string; subtitle: string; description: string };
          no: { title: string; subtitle: string; description: string };
          it: { title: string; subtitle: string; description: string };
          vn: { title: string; subtitle: string; description: string };
        }>;
        for (const item of parsedArr) {
          if (typeof item.index === 'number' && resolvedTranslationsMap.has(item.index)) {
            resolvedTranslationsMap.set(item.index, {
              en: item.en,
              no: item.no,
              it: item.it,
              vn: item.vn,
            });
          }
        }
        translatedWithAi = parsedArr.length > 0;
      }
    } catch {
      // Deterministic translations already populated cleanly
    }
  }

  const allRemoteImageUrls: string[] = [];
  for (const r of rows) {
    if (Array.isArray(r.images)) {
      for (const imgUrl of r.images) {
        if (imgUrl) allRemoteImageUrls.push(imgUrl);
      }
    }
  }
  const downloadImages = req.body?.downloadImages !== false;
  const {
    urlMap: mirroredImageMap,
    downloadedCount: mediaDownloadedCount,
    reusedCount: mediaReusedCount,
    copiedLocalCount: mediaCopiedLocalCount,
    failedCount: mediaFailedCount,
  } = downloadImages
    ? await mirrorExternalImagesToLocalMedia(allRemoteImageUrls, user.email)
    : {
        urlMap: new Map<string, string>(),
        downloadedCount: 0,
        reusedCount: 0,
        copiedLocalCount: 0,
        failedCount: 0,
      };

  let createdProducts = 0;
  let updatedProducts = 0;
  let createdCategories = 0;
  let variantsSynced = 0;

  const ensureCategoryChain = (chain: string[]): { leafSlug: string; chainSlugs: string[] } => {
    let parentId: number | null = null;
    let leafSlug = 'business';
    const chainSlugs: string[] = [];
    for (const rawName of chain) {
      const resolved = resolveWooCategorySegment(rawName);
      const slug = resolved.slug || slugifyCategoryName(rawName);
      if (!slug) continue;
      // Prefer attaching child categories under an existing parent when possible
      const existing = db.prepare('SELECT id, parent_id FROM categories WHERE slug = ?').get(slug) as
        | { id: number; parent_id: number | null }
        | undefined;
      if (existing) {
        // If this category already exists as a top-level canonical (linen/flannel/…) keep that id
        // but still record hierarchy for product assignment.
        if (parentId && existing.parent_id == null && chainSlugs.length > 0) {
          // Leave canonical top-level parents intact; do not re-parent linen/flannel/etc.
        } else if (parentId && existing.parent_id == null) {
          // no-op
        }
        parentId = existing.id;
        leafSlug = slug;
      } else {
        const info = db
          .prepare(
            `INSERT INTO categories (slug, parent_id, scope, active, sort_order, name_en, name_no, name_it, name_vn)
             VALUES (?, ?, 'both', 1, ?, ?, ?, ?, ?)`
          )
          .run(
            slug,
            parentId,
            50 + createdCategories,
            resolved.name,
            resolved.nameNo || resolved.name,
            resolved.name,
            resolved.name
          );
        parentId = Number(info.lastInsertRowid);
        leafSlug = slug;
        createdCategories++;
      }
      if (!chainSlugs.includes(slug)) chainSlugs.push(slug);
    }
    return { leafSlug, chainSlugs };
  };

  const tx = db.transaction(() => {
    for (let idx = 0; idx < rows.length; idx++) {
      const row = rows[idx];
      const rawPaths = Array.isArray(row.categoryPaths) ? row.categoryPaths.filter(Boolean) : [];
      const collectedLeafSlugs: string[] = [];
      const collectedAllSlugs: string[] = [];
      for (const pathStr of rawPaths) {
        const chain = String(pathStr)
          .split('>')
          .map((s) => s.trim())
          .filter(Boolean);
        if (chain.length > 0) {
          const { leafSlug, chainSlugs } = ensureCategoryChain(chain);
          if (leafSlug && !collectedLeafSlugs.includes(leafSlug)) collectedLeafSlugs.push(leafSlug);
          for (const cs of chainSlugs) {
            if (!collectedAllSlugs.includes(cs)) collectedAllSlugs.push(cs);
          }
        }
      }
      const leafCategorySlug = collectedLeafSlugs[0] || 'business';
      const allCategorySlugs = collectedAllSlugs.length > 0 ? collectedAllSlugs : [leafCategorySlug];
      const basePrice = row.salePrice && row.salePrice > 0 ? row.salePrice : row.regularPrice;
      const sourceRc = resolveImportPriceSourceRegion(
        parseRegion(row.sourceRegion || baseRegion),
        basePrice
      );
      const compareAt = row.salePrice && row.salePrice > 0 && row.regularPrice > row.salePrice ? row.regularPrice : null;
      const regionPrices = convertBasePriceAcrossRegions(basePrice, sourceRc);
      const regionCompare = compareAt ? convertBasePriceAcrossRegions(compareAt, sourceRc) : null;

      const mappedImages = (row.images || [])
        .map((u) => mirroredImageMap.get(String(u).trim()) || String(u).trim())
        .filter(Boolean);
      // Fixed 6-slot gallery: shirt photos fill 0–3 in order; fabric → slot 5; video → slot 6.
      // Never slide fabric into empty Sideway/Model slots.
      const packed = Array.from({ length: 6 }, () => '');
      let shirtIdx = 0;
      for (const u of mappedImages) {
        if (isFabricCloseupUrl(u)) {
          packed[FABRIC_CLOSEUP_SLOT_INDEX] = u;
        } else if (/\.(mp4|webm|mov|ogg|m4v)$/i.test(u.split('?')[0])) {
          packed[5] = u;
        } else if (shirtIdx < FABRIC_CLOSEUP_SLOT_INDEX) {
          packed[shirtIdx++] = u;
        }
      }
      const fabricMedia = loadFabricCloseupMediaMap();
      const fabricCode = extractFabricArticleCode(
        String(row.sku || ''),
        String(row.slug || row.name || row.sku || ''),
        String(row.name || '')
      );
      if (fabricCode && fabricMedia.has(fabricCode)) {
        packed[FABRIC_CLOSEUP_SLOT_INDEX] = fabricMedia.get(fabricCode)!;
      }
      const galleryArr = canonicalizeGallerySlots(packed);
      const primaryImg =
        resolveListingImage({ gallery: galleryArr }) ||
        '/src/assets/images/shirt_white_signature_1795248293653.jpg';
      const secondaryImg =
        galleryArr.find((u) => Boolean(u) && u !== primaryImg) || primaryImg;
      const sizes =
        Array.isArray(row.sizes) && row.sizes.length > 0
          ? row.sizes
          : ['38 / S', '39 / M', '40 / M', '41 / L', '42 / L', '43 / XL'];
      const stockQty = Math.max(0, Number(row.stockQty || 0));
      const locCopies = resolvedTranslationsMap.get(idx)!;

      const existing = db.prepare('SELECT id FROM products WHERE sku = ?').get(row.sku) as
        | { id: number }
        | undefined;

      let productId: number;
      if (existing) {
        productId = existing.id;
        db.prepare(
          `UPDATE products SET category_slug = ?, category_slugs_json = ?, fabric_spec = ?, primary_image = ?, secondary_image = ?, gallery_json = ?, sizes_json = ?, active = 1
           WHERE id = ?`
        ).run(
          leafCategorySlug,
          JSON.stringify(allCategorySlugs),
          row.fabricSpec || row.shortDescription || '100% Italian Two-Ply Cotton',
          primaryImg,
          secondaryImg,
          JSON.stringify(galleryArr),
          JSON.stringify(sizes),
          productId
        );

        for (const rc of ['en', 'no', 'it', 'vn'] as const) {
          const lc = locCopies[rc];
          const seoTitle = `${lc.title} | Monte Napoleone 1974`.slice(0, 68);
          const seoDesc = lc.description.slice(0, 156);
          const seoKeywords = `${lc.title}, ${row.fabricSpec || 'Italian shirt'}, Monte Napoleone 1974`;
          db.prepare(
            `INSERT INTO product_localizations (
              product_id, region_code, title, subtitle, description, price, compare_at_price, stock_qty, warehouse_location, delivery_note, seo_title, seo_description, seo_keywords
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(product_id, region_code) DO UPDATE SET
              title = excluded.title,
              subtitle = excluded.subtitle,
              description = excluded.description,
              price = excluded.price,
              compare_at_price = excluded.compare_at_price,
              stock_qty = excluded.stock_qty,
              seo_title = excluded.seo_title,
              seo_description = excluded.seo_description,
              seo_keywords = excluded.seo_keywords`
          ).run(
            productId,
            rc,
            lc.title,
            lc.subtitle || 'Imported Italian Shirting',
            lc.description,
            regionPrices[rc],
            regionCompare ? regionCompare[rc] : null,
            stockQty,
            rc === 'no' ? 'Oslo Hub' : rc === 'vn' ? 'HCMC Hub' : 'Treviso HQ',
            'Ships via DHL Express',
            seoTitle,
            seoDesc,
            seoKeywords
          );
        }
        updatedProducts++;
      } else {
        const safeSlug = `${slugifyCategoryName(row.title) || slugifyCategoryName(row.sku)}-${row.sku.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
        const info = db
          .prepare(
            `INSERT INTO products (
              sku, slug, category_slug, category_slugs_json, fabric_spec, is_featured, is_b2b_eligible, is_outlet,
              preorder_allowed, primary_image, secondary_image, gallery_json, collars_json, cuffs_json, sizes_json
            ) VALUES (?, ?, ?, ?, ?, 0, 1, ?, 1, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            row.sku,
            safeSlug,
            leafCategorySlug,
            JSON.stringify(allCategorySlugs),
            row.fabricSpec || row.shortDescription || '100% Italian Two-Ply Cotton',
            compareAt ? 1 : 0,
            primaryImg,
            secondaryImg,
            JSON.stringify(galleryArr),
            JSON.stringify(['Spread', 'Semi Spread', 'Button Down', 'Cutaway']),
            JSON.stringify(['Angle', 'Modern', 'Rounded', 'Single French']),
            JSON.stringify(sizes)
          );

        productId = Number(info.lastInsertRowid);
        for (const rc of ['en', 'no', 'it', 'vn'] as const) {
          const lc = locCopies[rc];
          const seoTitle = `${lc.title} | Monte Napoleone 1974`.slice(0, 68);
          const seoDesc = lc.description.slice(0, 156);
          const seoKeywords = `${lc.title}, ${row.fabricSpec || 'Italian shirt'}, Monte Napoleone 1974`;
          db.prepare(
            `INSERT INTO product_localizations (
              product_id, region_code, title, subtitle, description, price, compare_at_price, stock_qty, warehouse_location, delivery_note, seo_title, seo_description, seo_keywords
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            productId,
            rc,
            lc.title,
            lc.subtitle || 'Imported Italian Shirting',
            lc.description,
            regionPrices[rc],
            regionCompare ? regionCompare[rc] : null,
            stockQty,
            rc === 'no' ? 'Oslo Hub' : rc === 'vn' ? 'HCMC Hub' : 'Treviso HQ',
            'Ships via DHL Express',
            seoTitle,
            seoDesc,
            seoKeywords
          );
        }
        createdProducts++;
      }

      // Sync WooCommerce variations (or generate from parsed fits & sizes)
      const upsertVar = db.prepare(
        `INSERT INTO product_variants (
          product_id, fit, size_label, sku_variant, price_en, price_no, price_it, price_vn,
          stock_en, stock_no, stock_it, stock_vn, active
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
        ON CONFLICT(product_id, fit, size_label) DO UPDATE SET
          sku_variant = excluded.sku_variant,
          price_en = excluded.price_en,
          price_no = excluded.price_no,
          price_it = excluded.price_it,
          price_vn = excluded.price_vn,
          stock_en = excluded.stock_en,
          stock_no = excluded.stock_no,
          stock_it = excluded.stock_it,
          stock_vn = excluded.stock_vn,
          active = 1`
      );

      if (Array.isArray(row.variations) && row.variations.length > 0) {
        for (const v of row.variations) {
          const varBase = v.salePrice && v.salePrice > 0 ? v.salePrice : v.regularPrice;
          const vPrices = varBase > 0 ? convertBasePriceAcrossRegions(varBase, sourceRc) : regionPrices;
          const vStock = Math.max(0, Number(v.stockQty || 0));
          upsertVar.run(
            productId,
            v.fit || 'Regular Fit',
            v.sizeLabel || sizes[0],
            v.skuVariant || `${row.sku}-${slugifyCategoryName(v.sizeLabel || 'M').toUpperCase()}`,
            vPrices.en,
            vPrices.no,
            vPrices.it,
            vPrices.vn,
            vStock,
            vStock,
            vStock,
            vStock
          );
          variantsSynced++;
        }
      } else {
        const fitList =
          Array.isArray(row.fits) && row.fits.length > 0
            ? row.fits
            : ['Regular Fit'];
        for (const fit of fitList) {
          for (const sz of sizes) {
            const num = (sz.match(/\d{2}/) || [slugifyCategoryName(sz).toUpperCase()])[0];
            const fitTag = fit.replace(/[^A-Za-z0-9]+/g, '').toUpperCase().slice(0, 5) || 'REG';
            upsertVar.run(
              productId,
              fit,
              sz,
              `${row.sku}-${fitTag}-${num}`,
              regionPrices.en,
              regionPrices.no,
              regionPrices.it,
              regionPrices.vn,
              stockQty,
              stockQty,
              stockQty,
              stockQty
            );
            variantsSynced++;
          }
        }
      }
    }
  });

  tx();
  logAudit(
    user,
    'WOOCOMMERCE_CSV_IMPORTED',
    `${rows.length} SKUs`,
    `Created ${createdProducts}, updated ${updatedProducts}, categories ${createdCategories}, variants ${variantsSynced}, media copied ${mediaCopiedLocalCount} / downloaded ${mediaDownloadedCount} / reused ${mediaReusedCount} / failed ${mediaFailedCount}${translatedWithAi ? ' (AI multilingual)' : ''}`
  );
  res.json({
    ok: true,
    importedCount: rows.length,
    createdCount: createdProducts,
    updatedCount: updatedProducts,
    categoriesCreated: createdCategories,
    variantsSynced,
    mediaDownloadedCount,
    mediaReusedCount,
    mediaCopiedLocalCount,
    mediaFailedCount,
    remoteImageUrlsFound: allRemoteImageUrls.length,
    downloadImages,
    translatedWithAi,
    createdProducts,
    updatedProducts,
    createdCategories,
    errors: parseErrors,
  });
});

// ---------------------------------------------------------------------------
// BULK PRODUCT EDITOR, VARIANT MATRIX, STOCK LEDGER, TAILORING SPECS & REPORTS
// ---------------------------------------------------------------------------

app.post(
  '/api/admin/products/bulk-update',
  requireAnyPermission('manage_products', 'manage_pricing', 'manage_inventory'),
  (req: AuthedRequest, res) => {
  const user = req.authUser!;
  const canEditProduct = hasPermission(user, 'manage_products');
  const canEditPrice = hasPermission(user, 'manage_pricing');
  const canEditStock = hasPermission(user, 'manage_inventory');

  if (!canEditProduct && !canEditPrice && !canEditStock) {
    res.status(403).json({ error: 'Insufficient permissions for bulk product update.' });
    return;
  }

  const b = req.body || {};
  const productIds = Array.isArray(b.productIds)
    ? b.productIds.map((id: unknown) => Number(id)).filter((id: number) => Number.isFinite(id) && id > 0)
    : [];
  if (productIds.length === 0) {
    res.status(400).json({ error: 'Select at least one product for bulk update.' });
    return;
  }

  const targetRegions: RegionCode[] =
    b.regionCode === 'all' || !b.regionCode
      ? ['en', 'no', 'it', 'vn']
      : [parseRegion(b.regionCode)];

  const priceMode =
    b.priceMode === 'percent' || b.priceMode === 'fixed_delta' || b.priceMode === 'set_exact'
      ? b.priceMode
      : null;
  const priceValue = Number(b.priceValue ?? 0);

  const stockMode = b.stockMode === 'delta' || b.stockMode === 'set_exact' ? b.stockMode : null;
  const stockValue = Math.floor(Number(b.stockValue ?? 0));

  let updatedCount = 0;

  const tx = db.transaction(() => {
    for (const pid of productIds) {
      const prod = db.prepare('SELECT id, sku, category_slug FROM products WHERE id = ?').get(pid) as
        | { id: number; sku: string; category_slug: string }
        | undefined;
      if (!prod) continue;

      if (canEditProduct) {
        if (typeof b.categorySlug === 'string' && b.categorySlug) {
          db.prepare('UPDATE products SET category_slug = ? WHERE id = ?').run(b.categorySlug, pid);
        }
        if (typeof b.preorderAllowed === 'boolean') {
          db.prepare('UPDATE products SET preorder_allowed = ? WHERE id = ?').run(b.preorderAllowed ? 1 : 0, pid);
        }
        if (typeof b.isOutlet === 'boolean') {
          db.prepare('UPDATE products SET is_outlet = ? WHERE id = ?').run(b.isOutlet ? 1 : 0, pid);
        }
        if (typeof b.isFeatured === 'boolean') {
          db.prepare('UPDATE products SET is_featured = ? WHERE id = ?').run(b.isFeatured ? 1 : 0, pid);
        }
        if (typeof b.isB2BEligible === 'boolean') {
          db.prepare('UPDATE products SET is_b2b_eligible = ? WHERE id = ?').run(b.isB2BEligible ? 1 : 0, pid);
        }
      }

      for (const rc of targetRegions) {
        const loc = db
          .prepare('SELECT price, stock_qty FROM product_localizations WHERE product_id = ? AND region_code = ?')
          .get(pid, rc) as { price: number; stock_qty: number } | undefined;
        if (!loc) continue;

        const nextPrice =
          canEditPrice && priceMode && Number.isFinite(priceValue)
            ? computeBulkPriceAdjustment(loc.price, priceMode, priceValue, rc)
            : loc.price;

        let nextStock = loc.stock_qty;
        if (canEditStock && stockMode && Number.isFinite(stockValue)) {
          nextStock =
            stockMode === 'set_exact'
              ? Math.max(0, stockValue)
              : Math.max(0, loc.stock_qty + stockValue);

          if (nextStock !== loc.stock_qty) {
            db.prepare(
              `INSERT INTO stock_movements (
                product_id, sku, variant_label, region_code, delta_qty, previous_qty, new_qty, reason, reference_id, actor_email
              ) VALUES (?, ?, NULL, ?, ?, ?, ?, 'bulk_product_editor', 'BULK-PROD', ?)`
            ).run(pid, prod.sku, rc, nextStock - loc.stock_qty, loc.stock_qty, nextStock, user.email);
          }
        }

        db.prepare(
          'UPDATE product_localizations SET price = ?, stock_qty = ? WHERE product_id = ? AND region_code = ?'
        ).run(nextPrice, nextStock, pid, rc);
      }

      updatedCount++;
    }
  });

  tx();
  logAudit(user, 'PRODUCTS_BULK_UPDATED', `${updatedCount} SKUs`, `Regions: ${targetRegions.join(',')}`);
  res.json({ ok: true, updatedCount });
});

app.get(
  '/api/admin/variants',
  requireAnyPermission('manage_products', 'manage_pricing', 'manage_inventory'),
  (req, res) => {
  const productId = req.query.productId ? Number(req.query.productId) : null;
  const rows = productId
    ? db.prepare('SELECT * FROM product_variants WHERE product_id = ? ORDER BY fit ASC, size_label ASC').all(productId)
    : db.prepare('SELECT * FROM product_variants ORDER BY product_id ASC, fit ASC, size_label ASC').all();
  res.json({
    variants: (rows as Array<Record<string, unknown>>).map((v) => ({
      ...v,
      active: Boolean(v.active),
    })),
  });
});

app.post(
  '/api/admin/variants/bulk',
  requireAnyPermission('manage_products', 'manage_pricing', 'manage_inventory'),
  (req: AuthedRequest, res) => {
  const user = req.authUser!;
  if (!hasPermission(user, 'manage_products') && !hasPermission(user, 'manage_pricing') && !hasPermission(user, 'manage_inventory')) {
    res.status(403).json({ error: 'Insufficient permissions to update variations.' });
    return;
  }

  const b = req.body || {};
  const explicitProductIds: number[] = Array.isArray(b.productIds)
    ? b.productIds.map((x: unknown) => Number(x)).filter((n: number) => Number.isFinite(n) && n > 0)
    : [];
  const categorySlugsInput: string[] = Array.isArray(b.categorySlugs)
    ? b.categorySlugs.map((x: unknown) => String(x || '').trim()).filter(Boolean)
    : [];

  let resolvedProductIds: number[] = [...explicitProductIds];
  if (categorySlugsInput.length > 0) {
    const allCats = db.prepare('SELECT id, slug, parent_id FROM categories').all() as Array<{
      id: number;
      slug: string;
      parent_id: number | null;
    }>;
    const expandedSlugs = new Set<string>(categorySlugsInput);
    const idQueue = allCats.filter((c) => expandedSlugs.has(c.slug)).map((c) => c.id);
    while (idQueue.length > 0) {
      const cid = idQueue.shift()!;
      for (const child of allCats) {
        if (child.parent_id === cid && !expandedSlugs.has(child.slug)) {
          expandedSlugs.add(child.slug);
          idQueue.push(child.id);
        }
      }
    }
    const allProds = db
      .prepare('SELECT id, category_slug, category_slugs_json FROM products WHERE active = 1')
      .all() as Array<{ id: number; category_slug: string; category_slugs_json: string }>;
    for (const prod of allProds) {
      const slugs = parseCategorySlugs(prod.category_slug, prod.category_slugs_json);
      if (slugs.some((s) => expandedSlugs.has(s)) && !resolvedProductIds.includes(prod.id)) {
        resolvedProductIds.push(prod.id);
      }
    }
  }

  const fits: string[] = Array.isArray(b.fits) && b.fits.length > 0 ? b.fits.map((f: unknown) => String(f).trim()).filter(Boolean) : ['Regular Fit'];
  const sizes: string[] = Array.isArray(b.sizes) && b.sizes.length > 0 ? b.sizes.map((s: unknown) => String(s).trim()).filter(Boolean) : ['40 / M'];

  if (resolvedProductIds.length === 0) {
    res.status(400).json({ error: 'Select at least one product or category with matching products to update variations.' });
    return;
  }

  const canPrice = hasPermission(user, 'manage_pricing');
  const canStock = hasPermission(user, 'manage_inventory');

  let affected = 0;
  const tx = db.transaction(() => {
    for (const pid of resolvedProductIds) {
      const prod = db.prepare('SELECT id, sku, sizes_json FROM products WHERE id = ?').get(pid) as
        | { id: number; sku: string; sizes_json: string }
        | undefined;
      if (!prod) continue;

      let existingSizes: string[] = [];
      try {
        existingSizes = JSON.parse(prod.sizes_json);
      } catch {
        existingSizes = [];
      }
      const mergedSizes = Array.from(new Set([...existingSizes, ...sizes]));
      if (mergedSizes.length !== existingSizes.length) {
        db.prepare('UPDATE products SET sizes_json = ? WHERE id = ?').run(JSON.stringify(mergedSizes), pid);
      }

      for (const fit of fits) {
        const fitCode = fit.replace(/[^A-Za-z0-9]+/g, '').toUpperCase().slice(0, 5) || 'REG';
        for (const sizeLabel of sizes) {
          const num = (sizeLabel.match(/\d{2}/) || [sizeLabel.replace(/[^A-Za-z0-9]+/g, '').toUpperCase() || '40'])[0];
          const skuVariant = `${prod.sku}-${fitCode}-${num}`;
          const existing = db
            .prepare('SELECT * FROM product_variants WHERE product_id = ? AND fit = ? AND size_label = ?')
            .get(pid, fit, sizeLabel) as Record<string, unknown> | undefined;

          const pEn = canPrice && b.price_en !== undefined && b.price_en !== '' && b.price_en !== null ? Number(b.price_en) : existing ? (existing.price_en as number | null) : null;
          const pNo = canPrice && b.price_no !== undefined && b.price_no !== '' && b.price_no !== null ? Number(b.price_no) : existing ? (existing.price_no as number | null) : null;
          const pIt = canPrice && b.price_it !== undefined && b.price_it !== '' && b.price_it !== null ? Number(b.price_it) : existing ? (existing.price_it as number | null) : null;
          const pVn = canPrice && b.price_vn !== undefined && b.price_vn !== '' && b.price_vn !== null ? Number(b.price_vn) : existing ? (existing.price_vn as number | null) : null;

          const sEn = canStock && b.stock_en !== undefined && b.stock_en !== '' ? Math.max(0, Math.floor(Number(b.stock_en))) : existing ? Number(existing.stock_en) : 10;
          const sNo = canStock && b.stock_no !== undefined && b.stock_no !== '' ? Math.max(0, Math.floor(Number(b.stock_no))) : existing ? Number(existing.stock_no) : 10;
          const sIt = canStock && b.stock_it !== undefined && b.stock_it !== '' ? Math.max(0, Math.floor(Number(b.stock_it))) : existing ? Number(existing.stock_it) : 10;
          const sVn = canStock && b.stock_vn !== undefined && b.stock_vn !== '' ? Math.max(0, Math.floor(Number(b.stock_vn))) : existing ? Number(existing.stock_vn) : 10;
          const isActive = b.active !== undefined ? (b.active ? 1 : 0) : existing ? Number(existing.active) : 1;

          db.prepare(
            `INSERT INTO product_variants (
              product_id, fit, size_label, sku_variant, price_en, price_no, price_it, price_vn,
              stock_en, stock_no, stock_it, stock_vn, active
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(product_id, fit, size_label) DO UPDATE SET
              price_en = excluded.price_en,
              price_no = excluded.price_no,
              price_it = excluded.price_it,
              price_vn = excluded.price_vn,
              stock_en = excluded.stock_en,
              stock_no = excluded.stock_no,
              stock_it = excluded.stock_it,
              stock_vn = excluded.stock_vn,
              active = excluded.active`
          ).run(pid, fit, sizeLabel, skuVariant, pEn, pNo, pIt, pVn, sEn, sNo, sIt, sVn, isActive);

          affected++;
        }
      }
    }
  });

  tx();
  logAudit(
    user,
    'VARIANTS_BULK_UPDATED',
    `${affected} variants (${resolvedProductIds.length} products)`,
    `Fits: ${fits.join(', ')} · Sizes: ${sizes.join(', ')}${categorySlugsInput.length > 0 ? ` · Categories: ${categorySlugsInput.join(', ')}` : ''}`
  );
  res.json({ ok: true, affected, matchedProducts: resolvedProductIds.length });
});

app.get('/api/admin/warehouses', requirePermission('manage_inventory'), (_req, res) => {
  const warehouses = db
    .prepare('SELECT * FROM warehouses ORDER BY region_code ASC, name ASC')
    .all();
  res.json({ warehouses });
});

app.post('/api/admin/warehouses', requirePermission('manage_inventory'), (req: AuthedRequest, res) => {
  const user = req.authUser!;
  const code = String(req.body?.code || '').trim().toUpperCase();
  const name = String(req.body?.name || '').trim();
  const regionCode = parseRegion(req.body?.region_code || req.body?.regionCode);
  const address = String(req.body?.address || '').trim();
  const contactName = String(req.body?.contact_name || '').trim();
  const contactEmail = String(req.body?.contact_email || '').trim();
  const contactPhone = String(req.body?.contact_phone || '').trim();
  const active = req.body?.active === undefined ? 1 : req.body.active ? 1 : 0;

  if (!code || !name) {
    res.status(400).json({ error: 'Warehouse code and name are required.' });
    return;
  }

  const existing = db.prepare('SELECT id FROM warehouses WHERE UPPER(code) = ?').get(code);
  if (existing) {
    res.status(409).json({ error: 'Warehouse code already exists.' });
    return;
  }

  const info = db
    .prepare(
      `INSERT INTO warehouses (
        code, name, region_code, address, contact_name, contact_email, contact_phone, active
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(code, name, regionCode, address, contactName, contactEmail, contactPhone, active);

  const warehouse = db.prepare('SELECT * FROM warehouses WHERE id = ?').get(info.lastInsertRowid);
  logAudit(user, 'WAREHOUSE_CREATED', code, name);
  res.status(201).json({ warehouse });
});

app.patch('/api/admin/warehouses/:id', requirePermission('manage_inventory'), (req: AuthedRequest, res) => {
  const user = req.authUser!;
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM warehouses WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Warehouse not found' });
    return;
  }

  const nextCode =
    req.body?.code !== undefined ? String(req.body.code).trim().toUpperCase() : String(existing.code);
  const nextName =
    req.body?.name !== undefined ? String(req.body.name).trim() : String(existing.name);
  const nextRegion =
    req.body?.region_code !== undefined || req.body?.regionCode !== undefined
      ? parseRegion(req.body?.region_code || req.body?.regionCode)
      : String(existing.region_code);
  const nextAddress =
    req.body?.address !== undefined ? String(req.body.address).trim() : String(existing.address || '');
  const nextContactName =
    req.body?.contact_name !== undefined
      ? String(req.body.contact_name).trim()
      : String(existing.contact_name || '');
  const nextContactEmail =
    req.body?.contact_email !== undefined
      ? String(req.body.contact_email).trim()
      : String(existing.contact_email || '');
  const nextContactPhone =
    req.body?.contact_phone !== undefined
      ? String(req.body.contact_phone).trim()
      : String(existing.contact_phone || '');
  const nextActive =
    req.body?.active !== undefined ? (req.body.active ? 1 : 0) : Number(existing.active);

  if (!nextCode || !nextName) {
    res.status(400).json({ error: 'Warehouse code and name are required.' });
    return;
  }

  const clash = db
    .prepare('SELECT id FROM warehouses WHERE UPPER(code) = ? AND id != ?')
    .get(nextCode, id);
  if (clash) {
    res.status(409).json({ error: 'Warehouse code already exists.' });
    return;
  }

  db.prepare(
    `UPDATE warehouses SET
      code = ?, name = ?, region_code = ?, address = ?,
      contact_name = ?, contact_email = ?, contact_phone = ?, active = ?
     WHERE id = ?`
  ).run(
    nextCode,
    nextName,
    nextRegion,
    nextAddress,
    nextContactName,
    nextContactEmail,
    nextContactPhone,
    nextActive,
    id
  );

  const warehouse = db.prepare('SELECT * FROM warehouses WHERE id = ?').get(id);
  logAudit(user, 'WAREHOUSE_UPDATED', nextCode, `Active: ${Boolean(nextActive)}`);
  res.json({ warehouse });
});

app.get('/api/admin/suppliers', requirePermission('manage_inventory'), (_req, res) => {
  const suppliers = db.prepare('SELECT * FROM suppliers ORDER BY name ASC').all();
  res.json({ suppliers });
});

app.post('/api/admin/suppliers', requirePermission('manage_inventory'), (req: AuthedRequest, res) => {
  const user = req.authUser!;
  const code = String(req.body?.code || '').trim().toUpperCase();
  const name = String(req.body?.name || '').trim();
  const contactName = String(req.body?.contact_name || '').trim();
  const contactEmail = String(req.body?.contact_email || '').trim();
  const contactPhone = String(req.body?.contact_phone || '').trim();
  const country = String(req.body?.country || '').trim();
  const notes = String(req.body?.notes || '').trim();
  const active = req.body?.active === undefined ? 1 : req.body.active ? 1 : 0;

  if (!code || !name) {
    res.status(400).json({ error: 'Supplier code and name are required.' });
    return;
  }

  const existing = db.prepare('SELECT id FROM suppliers WHERE UPPER(code) = ?').get(code);
  if (existing) {
    res.status(409).json({ error: 'Supplier code already exists.' });
    return;
  }

  const info = db
    .prepare(
      `INSERT INTO suppliers (
        code, name, contact_name, contact_email, contact_phone, country, notes, active
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(code, name, contactName, contactEmail, contactPhone, country, notes, active);

  const supplier = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(info.lastInsertRowid);
  logAudit(user, 'SUPPLIER_CREATED', code, name);
  res.status(201).json({ supplier });
});

app.patch('/api/admin/suppliers/:id', requirePermission('manage_inventory'), (req: AuthedRequest, res) => {
  const user = req.authUser!;
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Supplier not found' });
    return;
  }

  const nextCode =
    req.body?.code !== undefined ? String(req.body.code).trim().toUpperCase() : String(existing.code);
  const nextName =
    req.body?.name !== undefined ? String(req.body.name).trim() : String(existing.name);
  const nextContactName =
    req.body?.contact_name !== undefined
      ? String(req.body.contact_name).trim()
      : String(existing.contact_name || '');
  const nextContactEmail =
    req.body?.contact_email !== undefined
      ? String(req.body.contact_email).trim()
      : String(existing.contact_email || '');
  const nextContactPhone =
    req.body?.contact_phone !== undefined
      ? String(req.body.contact_phone).trim()
      : String(existing.contact_phone || '');
  const nextCountry =
    req.body?.country !== undefined ? String(req.body.country).trim() : String(existing.country || '');
  const nextNotes =
    req.body?.notes !== undefined ? String(req.body.notes).trim() : String(existing.notes || '');
  const nextActive =
    req.body?.active !== undefined ? (req.body.active ? 1 : 0) : Number(existing.active);

  if (!nextCode || !nextName) {
    res.status(400).json({ error: 'Supplier code and name are required.' });
    return;
  }

  const clash = db
    .prepare('SELECT id FROM suppliers WHERE UPPER(code) = ? AND id != ?')
    .get(nextCode, id);
  if (clash) {
    res.status(409).json({ error: 'Supplier code already exists.' });
    return;
  }

  db.prepare(
    `UPDATE suppliers SET
      code = ?, name = ?, contact_name = ?, contact_email = ?, contact_phone = ?,
      country = ?, notes = ?, active = ?
     WHERE id = ?`
  ).run(
    nextCode,
    nextName,
    nextContactName,
    nextContactEmail,
    nextContactPhone,
    nextCountry,
    nextNotes,
    nextActive,
    id
  );

  const supplier = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(id);
  logAudit(user, 'SUPPLIER_UPDATED', nextCode, `Active: ${Boolean(nextActive)}`);
  res.json({ supplier });
});

app.get('/api/admin/stock/movements', requirePermission('manage_inventory'), (_req, res) => {
  const movements = db
    .prepare(
      `SELECT sm.*,
        w.code AS warehouse_code,
        w.name AS warehouse_name,
        s.code AS supplier_code,
        s.name AS supplier_name
       FROM stock_movements sm
       LEFT JOIN warehouses w ON w.id = sm.warehouse_id
       LEFT JOIN suppliers s ON s.id = sm.supplier_id
       ORDER BY sm.id DESC
       LIMIT 120`
    )
    .all();
  res.json({ movements });
});

app.get('/api/admin/stock/summary', requirePermission('manage_inventory'), (_req, res) => {
  const products = db
    .prepare(
      `SELECT
        p.id,
        p.sku,
        COALESCE(pl_en.title, p.sku) AS title,
        COALESCE(pl_en.stock_qty, 0) AS stock_en,
        COALESCE(pl_no.stock_qty, 0) AS stock_no,
        COALESCE(pl_it.stock_qty, 0) AS stock_it,
        COALESCE(pl_vn.stock_qty, 0) AS stock_vn
       FROM products p
       LEFT JOIN product_localizations pl_en ON pl_en.product_id = p.id AND pl_en.region_code = 'en'
       LEFT JOIN product_localizations pl_no ON pl_no.product_id = p.id AND pl_no.region_code = 'no'
       LEFT JOIN product_localizations pl_it ON pl_it.product_id = p.id AND pl_it.region_code = 'it'
       LEFT JOIN product_localizations pl_vn ON pl_vn.product_id = p.id AND pl_vn.region_code = 'vn'
       WHERE p.active = 1
       ORDER BY p.sku ASC`
    )
    .all();
  res.json({ products });
});

app.post('/api/admin/stock/adjust', requirePermission('manage_inventory'), (req: AuthedRequest, res) => {
  const user = req.authUser!;
  const productId = Number(req.body?.productId);
  const regionCode = parseRegion(req.body?.regionCode);
  const mode = req.body?.mode === 'delta' ? 'delta' : 'set';
  const rawQty = Math.floor(Number(req.body?.qty ?? 0));
  const reason = String(req.body?.reason || 'manual_warehouse_count').trim();
  const warehouseIdRaw = req.body?.warehouse_id ?? req.body?.warehouseId;
  const supplierIdRaw = req.body?.supplier_id ?? req.body?.supplierId;
  const warehouseId =
    warehouseIdRaw === undefined || warehouseIdRaw === null || warehouseIdRaw === ''
      ? null
      : Number(warehouseIdRaw);
  const supplierId =
    supplierIdRaw === undefined || supplierIdRaw === null || supplierIdRaw === ''
      ? null
      : Number(supplierIdRaw);

  if (warehouseId !== null && (!Number.isFinite(warehouseId) || warehouseId <= 0)) {
    res.status(400).json({ error: 'Invalid warehouse_id' });
    return;
  }
  if (supplierId !== null && (!Number.isFinite(supplierId) || supplierId <= 0)) {
    res.status(400).json({ error: 'Invalid supplier_id' });
    return;
  }

  if (warehouseId !== null) {
    const warehouse = db.prepare('SELECT id FROM warehouses WHERE id = ?').get(warehouseId);
    if (!warehouse) {
      res.status(404).json({ error: 'Warehouse not found' });
      return;
    }
  }
  if (supplierId !== null) {
    const supplier = db.prepare('SELECT id FROM suppliers WHERE id = ?').get(supplierId);
    if (!supplier) {
      res.status(404).json({ error: 'Supplier not found' });
      return;
    }
  }

  const prod = db.prepare('SELECT id, sku FROM products WHERE id = ?').get(productId) as
    | { id: number; sku: string }
    | undefined;
  const loc = db
    .prepare('SELECT stock_qty FROM product_localizations WHERE product_id = ? AND region_code = ?')
    .get(productId, regionCode) as { stock_qty: number } | undefined;

  if (!prod || !loc) {
    res.status(404).json({ error: 'Product localization not found' });
    return;
  }

  const prevQty = loc.stock_qty;
  const newQty = mode === 'delta' ? Math.max(0, prevQty + rawQty) : Math.max(0, rawQty);
  const deltaQty = newQty - prevQty;

  const tx = db.transaction(() => {
    db.prepare('UPDATE product_localizations SET stock_qty = ? WHERE product_id = ? AND region_code = ?').run(
      newQty,
      productId,
      regionCode
    );
    db.prepare(
      `INSERT INTO stock_movements (
        product_id, sku, variant_label, region_code, delta_qty, previous_qty, new_qty, reason, reference_id, actor_email, warehouse_id, supplier_id
      ) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, 'MANUAL', ?, ?, ?)`
    ).run(
      productId,
      prod.sku,
      regionCode,
      deltaQty,
      prevQty,
      newQty,
      reason,
      user.email,
      warehouseId,
      supplierId
    );
  });

  tx();
  logAudit(user, 'STOCK_ADJUSTED', `${prod.sku} (${regionCode})`, `${prevQty} -> ${newQty} (${reason})`);
  res.json({ ok: true, previous_qty: prevQty, new_qty: newQty });
});

app.post('/api/admin/stock/adjust-bulk', requirePermission('manage_inventory'), (req: AuthedRequest, res) => {
  const user = req.authUser!;
  const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
  if (rows.length === 0) {
    res.status(400).json({ error: 'Provide at least one stock adjustment row.' });
    return;
  }

  const results: Array<{
    sku?: string;
    productId?: number;
    regionCode?: string;
    ok: boolean;
    error?: string;
    previous_qty?: number;
    new_qty?: number;
  }> = [];

  const findBySku = db.prepare('SELECT id, sku FROM products WHERE UPPER(sku) = ?');
  const findLoc = db.prepare(
    'SELECT stock_qty FROM product_localizations WHERE product_id = ? AND region_code = ?'
  );
  const updateLoc = db.prepare(
    'UPDATE product_localizations SET stock_qty = ? WHERE product_id = ? AND region_code = ?'
  );
  const insertMv = db.prepare(
    `INSERT INTO stock_movements (
      product_id, sku, variant_label, region_code, delta_qty, previous_qty, new_qty, reason, reference_id, actor_email, warehouse_id, supplier_id
    ) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, 'BULK', ?, ?, ?)`
  );
  const findWarehouse = db.prepare('SELECT id FROM warehouses WHERE id = ?');
  const findSupplier = db.prepare('SELECT id FROM suppliers WHERE id = ?');

  const tx = db.transaction(() => {
    for (const row of rows) {
      const sku = String(row?.sku || '').trim();
      const productId = Number(row?.productId || row?.product_id || 0);
      const regionCode = parseRegion(row?.regionCode || row?.region_code || 'en');
      const mode = row?.mode === 'set' ? 'set' : 'delta';
      const rawQty = Math.floor(Number(row?.qty ?? 0));
      const reason = String(row?.reason || 'bulk_stock_adjust').trim() || 'bulk_stock_adjust';
      const warehouseIdRaw = row?.warehouse_id ?? row?.warehouseId;
      const supplierIdRaw = row?.supplier_id ?? row?.supplierId;
      const warehouseId =
        warehouseIdRaw === undefined || warehouseIdRaw === null || warehouseIdRaw === ''
          ? null
          : Number(warehouseIdRaw);
      const supplierId =
        supplierIdRaw === undefined || supplierIdRaw === null || supplierIdRaw === ''
          ? null
          : Number(supplierIdRaw);

      let prod =
        productId > 0
          ? (db.prepare('SELECT id, sku FROM products WHERE id = ?').get(productId) as
              | { id: number; sku: string }
              | undefined)
          : undefined;
      if (!prod && sku) {
        prod = findBySku.get(sku.toUpperCase()) as { id: number; sku: string } | undefined;
      }
      if (!prod) {
        results.push({ sku, productId: productId || undefined, regionCode, ok: false, error: 'Product not found' });
        continue;
      }
      if (warehouseId !== null) {
        if (!Number.isFinite(warehouseId) || warehouseId <= 0 || !findWarehouse.get(warehouseId)) {
          results.push({
            sku: prod.sku,
            productId: prod.id,
            regionCode,
            ok: false,
            error: 'Warehouse not found',
          });
          continue;
        }
      }
      if (supplierId !== null) {
        if (!Number.isFinite(supplierId) || supplierId <= 0 || !findSupplier.get(supplierId)) {
          results.push({
            sku: prod.sku,
            productId: prod.id,
            regionCode,
            ok: false,
            error: 'Supplier not found',
          });
          continue;
        }
      }

      const loc = findLoc.get(prod.id, regionCode) as { stock_qty: number } | undefined;
      if (!loc) {
        results.push({
          sku: prod.sku,
          productId: prod.id,
          regionCode,
          ok: false,
          error: 'Product localization not found',
        });
        continue;
      }

      const prevQty = loc.stock_qty;
      const newQty = mode === 'delta' ? Math.max(0, prevQty + rawQty) : Math.max(0, rawQty);
      const deltaQty = newQty - prevQty;
      updateLoc.run(newQty, prod.id, regionCode);
      insertMv.run(
        prod.id,
        prod.sku,
        regionCode,
        deltaQty,
        prevQty,
        newQty,
        reason,
        user.email,
        warehouseId,
        supplierId
      );
      results.push({
        sku: prod.sku,
        productId: prod.id,
        regionCode,
        ok: true,
        previous_qty: prevQty,
        new_qty: newQty,
      });
    }
  });

  tx();
  const okCount = results.filter((r) => r.ok).length;
  logAudit(user, 'STOCK_BULK_ADJUSTED', `${okCount}/${results.length} rows`, 'Bulk inventory adjustment');
  res.json({ ok: true, results, adjusted: okCount, total: results.length });
});

app.get(
  '/api/admin/tailoring-specs',
  requirePermission('manage_settings'),
  (_req, res) => {
  const specs = db
    .prepare('SELECT * FROM tailoring_size_specs ORDER BY fit ASC, size_label ASC')
    .all();
  res.json({ specs });
});

app.post('/api/admin/tailoring-specs/sync-size-guides', requirePermission('manage_settings'), (req: AuthedRequest, res) => {
  const user = req.authUser!;
  if (!hasPermission(user, 'manage_products') && !hasPermission(user, 'manage_settings')) {
    res.status(403).json({ error: 'Insufficient permissions to sync size guide sketches.' });
    return;
  }
  const result = syncTailoringSizeGuideSketches();
  logAudit(
    user,
    'TAILORING_SIZE_GUIDES_SYNCED',
    'tailoring_size_specs',
    `Updated ${result.updated}, created ${result.created}`
  );
  const specs = db
    .prepare('SELECT * FROM tailoring_size_specs ORDER BY fit ASC, size_label ASC')
    .all();
  res.json({ ok: true, ...result, specs });
});

app.post('/api/admin/tailoring-specs/bulk', requirePermission('manage_settings'), (req: AuthedRequest, res) => {
  const user = req.authUser!;
  if (!hasPermission(user, 'manage_products') && !hasPermission(user, 'manage_settings')) {
    res.status(403).json({ error: 'Insufficient permissions to edit tailoring size matrix.' });
    return;
  }

  const b = req.body || {};
  const fits: string[] = Array.isArray(b.fits) && b.fits.length > 0 ? b.fits.map(String) : ['Regular Fit'];
  const sizes: string[] = Array.isArray(b.sizes) && b.sizes.length > 0 ? b.sizes.map(String) : [];
  if (sizes.length === 0) {
    res.status(400).json({ error: 'Select at least one size (e.g. 34 / 2XS, 40 / M) for bulk assignment.' });
    return;
  }

  const measurements = b.measurements || {};
  const sketches = b.sketches || {};

  let updated = 0;
  const tx = db.transaction(() => {
    for (const fit of fits) {
      for (const sz of sizes) {
        const existing = db
          .prepare('SELECT * FROM tailoring_size_specs WHERE fit = ? AND size_label = ?')
          .get(fit, sz) as Record<string, unknown> | undefined;

        const num = Number((sz.match(/\d{2}/) || ['40'])[0]);
        const offset = num - 40;
        const base = existing || {
          shirt_length_cm: Math.round((77 + offset * 0.5) * 10) / 10,
          sleeve_length_cm: Math.round((65 + offset * 0.5) * 10) / 10,
          waist_cm: Math.round((102 + offset * 3) * 10) / 10,
          chest_cm: Math.round((110 + offset * 3) * 10) / 10,
          bottom_hem_cm: Math.round((106 + offset * 3) * 10) / 10,
          shoulder_cm: Math.round((46 + offset * 0.7) * 10) / 10,
          sketch_shirt_length: '',
          sketch_sleeve_length: '',
          sketch_waist: '',
          sketch_chest: '',
          sketch_bottom_hem: '',
          sketch_shoulder: '',
        };

        const pickVal = (field: string) =>
          measurements[field] !== undefined && measurements[field] !== '' && measurements[field] !== null
            ? Number(measurements[field])
            : Number(base[field]);

        const pickSketch = (field: string) =>
          sketches[field] !== undefined && sketches[field] !== ''
            ? String(sketches[field])
            : String(base[field] || '');

        db.prepare(
          `INSERT INTO tailoring_size_specs (
            fit, size_label, shirt_length_cm, sleeve_length_cm, waist_cm, chest_cm, bottom_hem_cm, shoulder_cm,
            sketch_shirt_length, sketch_sleeve_length, sketch_waist, sketch_chest, sketch_bottom_hem, sketch_shoulder, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
          ON CONFLICT(fit, size_label) DO UPDATE SET
            shirt_length_cm = excluded.shirt_length_cm,
            sleeve_length_cm = excluded.sleeve_length_cm,
            waist_cm = excluded.waist_cm,
            chest_cm = excluded.chest_cm,
            bottom_hem_cm = excluded.bottom_hem_cm,
            shoulder_cm = excluded.shoulder_cm,
            sketch_shirt_length = excluded.sketch_shirt_length,
            sketch_sleeve_length = excluded.sketch_sleeve_length,
            sketch_waist = excluded.sketch_waist,
            sketch_chest = excluded.sketch_chest,
            sketch_bottom_hem = excluded.sketch_bottom_hem,
            sketch_shoulder = excluded.sketch_shoulder,
            updated_at = datetime('now')`
        ).run(
          fit,
          sz,
          pickVal('shirt_length_cm'),
          pickVal('sleeve_length_cm'),
          pickVal('waist_cm'),
          pickVal('chest_cm'),
          pickVal('bottom_hem_cm'),
          pickVal('shoulder_cm'),
          pickSketch('sketch_shirt_length'),
          pickSketch('sketch_sleeve_length'),
          pickSketch('sketch_waist'),
          pickSketch('sketch_chest'),
          pickSketch('sketch_bottom_hem'),
          pickSketch('sketch_shoulder')
        );
        updated++;
      }
    }
  });

  tx();
  logAudit(user, 'TAILORING_SPECS_BULK_UPDATED', `${updated} fit/size rows`, `Sizes: ${sizes.join(', ')}`);
  res.json({ ok: true, updated });
});

// Backend-Editable Collar & Cuff Studio Routes
app.get(
  '/api/admin/tailoring-options',
  requirePermission('manage_settings'),
  (_req, res) => {
  res.json({ options: getTailoringOptions(true) });
});

app.post('/api/admin/tailoring-options', requirePermission('manage_settings'), (req: AuthedRequest, res) => {
  const user = req.authUser!;
  if (!hasPermission(user, 'manage_products') && !hasPermission(user, 'manage_settings')) {
    res.status(403).json({ error: 'Insufficient permissions to add collar/cuff option.' });
    return;
  }
  const b = req.body || {};
  const optionType = b.option_type === 'cuff' ? 'cuff' : 'collar';
  const name = String(b.name || '').trim();
  const subtitle = String(b.subtitle || '').trim();
  const detail = String(b.detail || '').trim();
  const stitchSpec = String(b.stitch_spec || '').trim();
  const imageUrl = String(b.image_url || '').trim();
  const isDefault = Boolean(b.is_default);
  const active = b.active !== false;

  if (!name) {
    res.status(400).json({ error: 'Option name is required.' });
    return;
  }

  try {
    const id = db.transaction(() => {
      const maxSort = db
        .prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM tailoring_options WHERE option_type = ?')
        .get(optionType) as { m: number };
      if (isDefault) {
        db.prepare('UPDATE tailoring_options SET is_default = 0 WHERE option_type = ?').run(optionType);
      }
      const info = db
        .prepare(
          `INSERT INTO tailoring_options (option_type, name, subtitle, detail, stitch_spec, image_url, sort_order, is_default, active)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          optionType,
          name,
          subtitle,
          detail,
          stitchSpec,
          imageUrl,
          Number(maxSort.m) + 1,
          isDefault ? 1 : 0,
          active ? 1 : 0
        );
      return Number(info.lastInsertRowid);
    })();
    logAudit(user, 'TAILORING_OPTION_CREATED', `${optionType}:${name}`, `Created option #${id}`);
    res.status(201).json({ ok: true, id, options: getTailoringOptions(true) });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Could not add option (check duplicate name).' });
  }
});

app.patch('/api/admin/tailoring-options/reorder', requirePermission('manage_settings'), (req: AuthedRequest, res) => {
  const user = req.authUser!;
  if (!hasPermission(user, 'manage_products') && !hasPermission(user, 'manage_settings')) {
    res.status(403).json({ error: 'Insufficient permissions to reorder tailoring options.' });
    return;
  }
  const optionType = req.body?.optionType === 'cuff' ? 'cuff' : 'collar';
  const orderedIds: number[] = Array.isArray(req.body?.orderedIds)
    ? req.body.orderedIds.map((v: unknown) => Number(v)).filter((n: number) => Number.isFinite(n) && n > 0)
    : [];
  if (orderedIds.length === 0) {
    res.status(400).json({ error: 'orderedIds array is required.' });
    return;
  }

  db.transaction(() => {
    const stmt = db.prepare('UPDATE tailoring_options SET sort_order = ?, updated_at = datetime(\'now\') WHERE id = ? AND option_type = ?');
    orderedIds.forEach((optId, idx) => {
      stmt.run(idx + 1, optId, optionType);
    });
  })();

  logAudit(user, 'TAILORING_OPTIONS_REORDERED', optionType, `Order: ${orderedIds.join(',')}`);
  res.json({ ok: true, options: getTailoringOptions(true) });
});

app.post('/api/admin/tailoring-options/sync-products', requirePermission('manage_settings'), (req: AuthedRequest, res) => {
  const user = req.authUser!;
  if (!hasPermission(user, 'manage_products') && !hasPermission(user, 'manage_settings')) {
    res.status(403).json({ error: 'Insufficient permissions.' });
    return;
  }
  const activeOpts = getTailoringOptions(false);
  const collarNames = activeOpts.filter((o) => o.option_type === 'collar').map((o) => o.name);
  const cuffNames = activeOpts.filter((o) => o.option_type === 'cuff').map((o) => o.name);
  const info = db
    .prepare('UPDATE products SET collars_json = ?, cuffs_json = ?')
    .run(JSON.stringify(collarNames), JSON.stringify(cuffNames));
  logAudit(user, 'TAILORING_OPTIONS_SYNCED', `${info.changes} products`, `${collarNames.length} collars, ${cuffNames.length} cuffs`);
  res.json({ ok: true, updatedProducts: info.changes });
});

app.patch('/api/admin/tailoring-options/bulk', requirePermission('manage_settings'), (req: AuthedRequest, res) => {
  const user = req.authUser!;
  if (!hasPermission(user, 'manage_products') && !hasPermission(user, 'manage_settings')) {
    res.status(403).json({ error: 'Insufficient permissions to bulk save collar/cuff options.' });
    return;
  }

  const items = Array.isArray(req.body?.items) ? req.body.items : [];
  if (items.length === 0) {
    res.status(400).json({ error: 'Provide items array to save.' });
    return;
  }

  let updatedCount = 0;
  try {
    db.transaction(() => {
      const updateStmt = db.prepare(
        `UPDATE tailoring_options
         SET name = ?, subtitle = ?, detail = ?, stitch_spec = ?, image_url = ?, sort_order = ?, is_default = ?, active = ?, updated_at = datetime('now')
         WHERE id = ?`
      );
      const defaultWinners = new Map<string, number>();

      for (const raw of items) {
        const id = Number(raw?.id);
        if (!Number.isInteger(id) || id <= 0) continue;
        const existing = db.prepare('SELECT * FROM tailoring_options WHERE id = ?').get(id) as
          | Record<string, unknown>
          | undefined;
        if (!existing) continue;

        const nextName = raw.name !== undefined ? String(raw.name).trim() || String(existing.name) : String(existing.name);
        const nextSubtitle = raw.subtitle !== undefined ? String(raw.subtitle).trim() : String(existing.subtitle || '');
        const nextDetail = raw.detail !== undefined ? String(raw.detail).trim() : String(existing.detail || '');
        const nextStitch = raw.stitch_spec !== undefined ? String(raw.stitch_spec).trim() : String(existing.stitch_spec || '');
        const nextImage = raw.image_url !== undefined ? String(raw.image_url).trim() : String(existing.image_url || '');
        const nextSort = raw.sort_order !== undefined && Number.isFinite(Number(raw.sort_order))
          ? Number(raw.sort_order)
          : Number(existing.sort_order);
        const nextActive = raw.active !== undefined ? (raw.active ? 1 : 0) : Number(existing.active);
        const nextIsDefault = raw.is_default !== undefined ? (raw.is_default ? 1 : 0) : Number(existing.is_default);

        updateStmt.run(
          nextName,
          nextSubtitle,
          nextDetail,
          nextStitch,
          nextImage,
          nextSort,
          nextIsDefault,
          nextActive,
          id
        );
        if (nextIsDefault === 1) {
          defaultWinners.set(String(existing.option_type), id);
        }
        updatedCount++;
      }

      for (const [optType, winnerId] of defaultWinners.entries()) {
        db.prepare('UPDATE tailoring_options SET is_default = 0 WHERE option_type = ? AND id != ?').run(
          optType,
          winnerId
        );
        db.prepare('UPDATE tailoring_options SET is_default = 1 WHERE id = ?').run(winnerId);
      }
    })();

    logAudit(user, 'TAILORING_OPTIONS_BULK_SAVED', `${updatedCount} items`, 'Atomic bulk studio update');
    res.json({ ok: true, updatedCount, options: getTailoringOptions(true) });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to save collar & cuff options.' });
  }
});

app.patch('/api/admin/tailoring-options/:id', requirePermission('manage_settings'), (req: AuthedRequest, res) => {
  const user = req.authUser!;
  if (!hasPermission(user, 'manage_products') && !hasPermission(user, 'manage_settings')) {
    res.status(403).json({ error: 'Insufficient permissions to edit collar/cuff option.' });
    return;
  }
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM tailoring_options WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Tailoring option not found.' });
    return;
  }

  const b = req.body || {};
  const nextName = b.name !== undefined ? String(b.name).trim() || String(existing.name) : String(existing.name);
  const nextSubtitle = b.subtitle !== undefined ? String(b.subtitle).trim() : String(existing.subtitle || '');
  const nextDetail = b.detail !== undefined ? String(b.detail).trim() : String(existing.detail || '');
  const nextStitch = b.stitch_spec !== undefined ? String(b.stitch_spec).trim() : String(existing.stitch_spec || '');
  const nextImage = b.image_url !== undefined ? String(b.image_url).trim() : String(existing.image_url || '');
  const nextSort = b.sort_order !== undefined ? Number(b.sort_order) : Number(existing.sort_order);
  const nextActive = b.active !== undefined ? (b.active ? 1 : 0) : Number(existing.active);
  const nextIsDefault = b.is_default !== undefined ? (b.is_default ? 1 : 0) : Number(existing.is_default);

  try {
    db.transaction(() => {
      if (nextIsDefault === 1) {
        db.prepare('UPDATE tailoring_options SET is_default = 0 WHERE option_type = ? AND id != ?').run(
          String(existing.option_type),
          id
        );
      }
      db.prepare(
        `UPDATE tailoring_options
         SET name = ?, subtitle = ?, detail = ?, stitch_spec = ?, image_url = ?, sort_order = ?, is_default = ?, active = ?, updated_at = datetime('now')
         WHERE id = ?`
      ).run(nextName, nextSubtitle, nextDetail, nextStitch, nextImage, nextSort, nextIsDefault, nextActive, id);
    })();
    logAudit(user, 'TAILORING_OPTION_UPDATED', `${existing.option_type}:${nextName}`, `Default: ${Boolean(nextIsDefault)}`);
    res.json({ ok: true, options: getTailoringOptions(true) });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update option.' });
  }
});

app.delete('/api/admin/tailoring-options/:id', requirePermission('manage_settings'), (req: AuthedRequest, res) => {
  const user = req.authUser!;
  if (!hasPermission(user, 'manage_products') && !hasPermission(user, 'manage_settings')) {
    res.status(403).json({ error: 'Insufficient permissions.' });
    return;
  }
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM tailoring_options WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Option not found.' });
    return;
  }
  const optionType = String(existing.option_type);
  const countSame = (
    db.prepare('SELECT COUNT(*) AS c FROM tailoring_options WHERE option_type = ?').get(optionType) as { c: number }
  ).c;
  if (countSame <= 1) {
    res.status(400).json({ error: `At least one ${optionType} option must remain active.` });
    return;
  }

  db.transaction(() => {
    db.prepare('DELETE FROM tailoring_options WHERE id = ?').run(id);
    if (existing.is_default) {
      db.prepare(
        `UPDATE tailoring_options SET is_default = 1
         WHERE id = (SELECT id FROM tailoring_options WHERE option_type = ? ORDER BY active DESC, sort_order ASC, id ASC LIMIT 1)`
      ).run(optionType);
    }
  })();

  logAudit(user, 'TAILORING_OPTION_DELETED', `${optionType}:${existing.name}`, `Removed option #${id}`);
  res.json({ ok: true, options: getTailoringOptions(true) });
});

app.get(
  '/api/admin/reports',
  requireAnyPermission('manage_orders', 'manage_pricing', 'manage_inventory'),
  (_req, res) => {
  const orderRows = db.prepare('SELECT * FROM orders').all() as Array<Record<string, unknown>>;
  const byRegionMap = new Map<string, { region_code: RegionCode; currency_code: string; orders: number; paid_revenue: number; total_revenue: number; items_sold: number }>();

  const regionCurrencies: Array<{ code: RegionCode; currency: string }> = [
    { code: 'en', currency: 'USD' },
    { code: 'no', currency: 'NOK' },
    { code: 'it', currency: 'EUR' },
    { code: 'vn', currency: 'VND' },
  ];
  for (const rc of regionCurrencies) {
    byRegionMap.set(rc.code, {
      region_code: rc.code,
      currency_code: rc.currency,
      orders: 0,
      paid_revenue: 0,
      total_revenue: 0,
      items_sold: 0,
    });
  }

  const payMap = new Map<string, { payment_method: string; count: number; total_amount: number }>();
  const statusMap = new Map<string, number>();
  const skuMap = new Map<string, { sku: string; title: string; units_sold: number; revenue: number }>();

  for (const o of orderRows) {
    const rc = parseRegion(o.region_code);
    const total = Number(o.total || 0);
    const ordStatus = String(o.order_status || 'pending');
    const payStatus = String(o.payment_status || 'pending');
    const payMethod = String(o.payment_method || 'stripe');

    statusMap.set(ordStatus, (statusMap.get(ordStatus) || 0) + 1);
    const pEntry = payMap.get(payMethod) || { payment_method: payMethod, count: 0, total_amount: 0 };
    pEntry.count++;
    if (ordStatus !== 'cancelled') pEntry.total_amount += total;
    payMap.set(payMethod, pEntry);

    let items: Array<{ sku?: string; title?: string; quantity?: number; unitPrice?: number }> = [];
    try {
      items = JSON.parse(String(o.items_json || '[]'));
    } catch {
      items = [];
    }
    const qtySum = items.reduce((s, it) => s + Number(it.quantity || 1), 0);

    const regStat = byRegionMap.get(rc);
    if (regStat) {
      regStat.orders++;
      if (ordStatus !== 'cancelled') {
        regStat.total_revenue += total;
        regStat.items_sold += qtySum;
      }
      if (payStatus === 'paid') {
        regStat.paid_revenue += total;
      }
    }

    if (ordStatus !== 'cancelled') {
      for (const it of items) {
        const rawSku = String(it.sku || 'UNKNOWN').trim();
        const parts = rawSku.split('-');
        // Align with storefront badge logic: MN-XX-… → MN-XX; F61-… → F61; else full SKU
        const key =
          parts[0] === 'MN' && parts.length >= 2
            ? parts.slice(0, 2).join('-')
            : parts[0] || rawSku;
        const cur = skuMap.get(key) || {
          sku: key,
          title: String(it.title || key),
          units_sold: 0,
          revenue: 0,
        };
        const q = Number(it.quantity || 1);
        cur.units_sold += q;
        cur.revenue += q * Number(it.unitPrice || 0);
        skuMap.set(key, cur);
      }
    }
  }

  const totalSkus = (db.prepare('SELECT COUNT(*) AS c FROM products WHERE active = 1').get() as { c: number }).c;
  const lowStockAlerts = (db.prepare('SELECT COUNT(*) AS c FROM product_localizations WHERE stock_qty > 0 AND stock_qty <= 5').get() as { c: number }).c;
  const outOfStock = (db.prepare('SELECT COUNT(*) AS c FROM product_localizations WHERE stock_qty = 0').get() as { c: number }).c;
  const totalMovements = (db.prepare('SELECT COUNT(*) AS c FROM stock_movements').get() as { c: number }).c;

  // Approximate USD conversion rates strictly for cross-currency analytical chart comparison
  const toUsdRate: Record<RegionCode, number> = {
    en: 1,
    no: 0.095,
    it: 1.09,
    vn: 0.00004,
  };

  const countryGeo: Record<RegionCode, { country: string; lat: number; lng: number; hub_label: string }> = {
    en: { country: 'United States & Global', lat: 40.71, lng: -74.0, hub_label: 'Treviso -> Global Air' },
    no: { country: 'Norway', lat: 59.91, lng: 10.75, hub_label: 'Oslo Showroom Hub' },
    it: { country: 'Italy', lat: 45.67, lng: 12.24, hub_label: 'Treviso Atelier HQ' },
    vn: { country: 'Việt Nam', lat: 10.78, lng: 106.7, hub_label: 'Ho Chi Minh City Hub' },
  };

  const countryMap = new Map<RegionCode, {
    country: string;
    region_code: RegionCode;
    lat: number;
    lng: number;
    orders: number;
    revenue_usd_equiv: number;
    units_sold: number;
    hub_label: string;
  }>();
  for (const rc of ['it', 'no', 'vn', 'en'] as const) {
    countryMap.set(rc, {
      ...countryGeo[rc],
      region_code: rc,
      orders: 0,
      revenue_usd_equiv: 0,
      units_sold: 0,
    });
  }

  const dailyMap = new Map<string, { date: string; orders: number; revenue_usd_equiv: number; b2c_orders: number; b2b_orders: number }>();
  const productCatRows = db.prepare('SELECT id, sku, category_slug FROM products').all() as Array<{
    id: number;
    sku: string;
    category_slug: string;
  }>;
  const catByProductId = new Map<number, string>();
  const catBySkuPrefix = new Map<string, string>();
  for (const p of productCatRows) {
    catByProductId.set(p.id, p.category_slug);
    catBySkuPrefix.set(p.sku, p.category_slug);
  }
  const categoryMap = new Map<string, { category_slug: string; units_sold: number; revenue_usd_equiv: number }>();

  for (const o of orderRows) {
    const rc = parseRegion(o.region_code);
    const totalUsd = Number(o.total || 0) * toUsdRate[rc];
    const ordStatus = String(o.order_status || 'pending');
    if (ordStatus === 'cancelled') continue;

    let items: Array<{ productId?: number; sku?: string; quantity?: number; unitPrice?: number }> = [];
    try {
      items = JSON.parse(String(o.items_json || '[]'));
    } catch {
      items = [];
    }
    const qtySum = items.reduce((s, it) => s + Number(it.quantity || 1), 0);

    const cm = countryMap.get(rc);
    if (cm) {
      cm.orders++;
      cm.revenue_usd_equiv += Math.round(totalUsd);
      cm.units_sold += qtySum;
    }

    const dateKey = String(o.created_at || '').slice(0, 10) || new Date().toISOString().slice(0, 10);
    const dEntry = dailyMap.get(dateKey) || {
      date: dateKey,
      orders: 0,
      revenue_usd_equiv: 0,
      b2c_orders: 0,
      b2b_orders: 0,
    };
    dEntry.orders++;
    dEntry.revenue_usd_equiv += Math.round(totalUsd);
    if (Boolean(o.is_b2b)) dEntry.b2b_orders++;
    else dEntry.b2c_orders++;
    dailyMap.set(dateKey, dEntry);

    for (const it of items) {
      const cat =
        (it.productId ? catByProductId.get(Number(it.productId)) : undefined) ||
        catBySkuPrefix.get(String(it.sku || '').split('-').slice(0, 2).join('-')) ||
        'linen';
      const cEntry = categoryMap.get(cat) || { category_slug: cat, units_sold: 0, revenue_usd_equiv: 0 };
      const q = Number(it.quantity || 1);
      cEntry.units_sold += q;
      cEntry.revenue_usd_equiv += Math.round(q * Number(it.unitPrice || 0) * toUsdRate[rc]);
      categoryMap.set(cat, cEntry);
    }
  }

  const visitorRows = db
    .prepare(
      `SELECT id, session_id, country, country_code, city, region_code, lat, lng, current_path, last_seen_at,
              CASE WHEN datetime(last_seen_at) >= datetime('now', '-10 minutes') THEN 1 ELSE 0 END AS is_active
       FROM visitor_sessions ORDER BY last_seen_at DESC LIMIT 100`
    )
    .all() as Array<Record<string, unknown>>;
  const visitorLocations = visitorRows.map((v) => ({
    ...v,
    current_path: String(v.current_path || '/'),
    last_seen_at: String(v.last_seen_at || ''),
    is_active: Boolean(v.is_active),
  }));

  const visitorCountryMap = new Map<
    string,
    VisitorCountryRollup & { _cities: Set<string> }
  >();
  for (const v of visitorLocations as Array<{
    country?: unknown;
    country_code?: unknown;
    city?: unknown;
    lat?: unknown;
    lng?: unknown;
    is_active?: boolean;
  }>) {
    const cc = String(v.country_code || 'US').toUpperCase();
    const countryName = String(v.country || cc);
    const cityName = String(v.city || '').trim();
    const existing = visitorCountryMap.get(cc) || {
      country: countryName,
      country_code: cc,
      lat: Number(v.lat || 0),
      lng: Number(v.lng || 0),
      active_count: 0,
      total_count: 0,
      sample_cities: [],
      _cities: new Set<string>(),
    };
    existing.total_count++;
    if (v.is_active) existing.active_count++;
    if (cityName) existing._cities.add(cityName);
    visitorCountryMap.set(cc, existing);
  }
  const byVisitorCountry: VisitorCountryRollup[] = Array.from(visitorCountryMap.values())
    .map(({ _cities, ...rest }) => ({
      ...rest,
      sample_cities: Array.from(_cities).slice(0, 4),
    }))
    .sort((a, b) => b.active_count - a.active_count || b.total_count - a.total_count);

  const totalSessionsRow = db.prepare('SELECT COUNT(*) AS c FROM visitor_sessions').get() as { c: number };
  const activeVisitorsCount = visitorLocations.filter((v) => v.is_active).length;
  const countryMetricsList = Array.from(countryMap.values());
  const totalSalesUsd = countryMetricsList.reduce((sum, c) => sum + c.revenue_usd_equiv, 0);
  const totalOrdersCount = countryMetricsList.reduce((sum, c) => sum + c.orders, 0);
  const activeProductPaths = visitorLocations.filter(
    (v) => v.is_active && (String(v.current_path || '').includes('/product') || String(v.current_path || '').includes('/catalog'))
  ).length;
  const activeCheckoutPaths = visitorLocations.filter(
    (v) => v.is_active && (String(v.current_path || '').includes('/checkout') || String(v.current_path || '').includes('/cart'))
  ).length;
  const pendingOrdersCount = (db
    .prepare(`SELECT COUNT(*) AS c FROM orders WHERE order_status IN ('pending', 'processing')`)
    .get() as { c: number }).c;

  const nowMs = Date.now();
  const pageViewsTimeline = Array.from({ length: 10 }, (_, idx) => {
    const minutesAgo = 9 - idx;
    const bucketStart = nowMs - (minutesAgo + 1) * 60 * 1000;
    const bucketEnd = nowMs - minutesAgo * 60 * 1000;
    const sessionHits = visitorLocations.filter((v) => {
      const ts = Date.parse(String(v.last_seen_at || '').replace(' ', 'T') + (String(v.last_seen_at || '').includes('Z') ? '' : 'Z'));
      return Number.isFinite(ts) && ts >= bucketStart && ts <= bucketEnd;
    }).length;
    return {
      label: minutesAgo === 0 ? 'Now' : `${minutesAgo}m`,
      count: sessionHits,
    };
  });

  res.json({
    byRegion: Array.from(byRegionMap.values()),
    byPaymentMethod: Array.from(payMap.values()),
    byStatus: Array.from(statusMap.entries()).map(([order_status, count]) => ({ order_status, count })),
    topSkus: Array.from(skuMap.values()).sort((a, b) => b.units_sold - a.units_sold).slice(0, 50),
    stockHealth: {
      total_skus: totalSkus,
      low_stock_alerts: lowStockAlerts,
      out_of_stock: outOfStock,
      total_movements: totalMovements,
    },
    byCountry: countryMetricsList,
    visitorLocations,
    byVisitorCountry,
    activeVisitorsCount,
    liveViewMetrics: {
      visitorsRightNow: activeVisitorsCount,
      totalSessions: Number(totalSessionsRow.c || 0),
      totalSalesUsd,
      totalOrders: totalOrdersCount,
      activeCarts: activeProductPaths,
      checkingOut: activeCheckoutPaths,
      purchasedRecent: pendingOrdersCount,
      pageViewsTimeline,
    },
    dailySeries: Array.from(dailyMap.values()).sort((a, b) => a.date.localeCompare(b.date)),
    byCategory: Array.from(categoryMap.values()).sort((a, b) => b.units_sold - a.units_sold),
  });
});

// ---------------------------------------------------------------------------
// HERO SLIDER & SITE SETTINGS (PROMO POPUP, BULK TIERS, AI AGENT) MANAGEMENT
// ---------------------------------------------------------------------------

app.get('/api/admin/hero-slides', requirePermission('manage_settings'), (req: AuthedRequest, res) => {
  const user = req.authUser!;
  if (!hasPermission(user, 'manage_products') && !hasPermission(user, 'manage_settings')) {
    res.status(403).json({ error: 'Insufficient permissions.' });
    return;
  }
  const slides = (
    db.prepare('SELECT * FROM hero_slides ORDER BY sort_order ASC, id ASC').all() as Array<
      Record<string, unknown>
    >
  ).map(hydrateHeroSlide);
  res.json({ slides });
});

app.post('/api/admin/hero-slides', requirePermission('manage_settings'), (req: AuthedRequest, res) => {
  const user = req.authUser!;
  if (!hasPermission(user, 'manage_products') && !hasPermission(user, 'manage_settings')) {
    res.status(403).json({ error: 'Insufficient permissions.' });
    return;
  }
  const b = req.body || {};
  const info = db
    .prepare(
      `INSERT INTO hero_slides (
        sort_order, active, image_url, target_type, target_value, show_text, show_button,
        title_en, title_no, title_it, title_vn,
        subtitle_en, subtitle_no, subtitle_it, subtitle_vn,
        cta_en, cta_no, cta_it, cta_vn
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      Number(b.sort_order ?? 10),
      b.active === false ? 0 : 1,
      String(b.image_url || '/src/assets/images/hero_oxford_olive_1795248294228.jpg').trim(),
      b.target_type === 'view' ? 'view' : 'category',
      String(b.target_value || 'all').trim(),
      b.show_text === false ? 0 : 1,
      b.show_button === false ? 0 : 1,
      String(b.title_en || 'ITALIAN HERITAGE COLLECTION').trim(),
      String(b.title_no || b.title_en || 'ITALIENSK KOLLEKSJON').trim(),
      String(b.title_it || b.title_en || 'COLLEZIONE ITALIANA').trim(),
      String(b.title_vn || b.title_en || 'BỘ SƯU TẬP Ý').trim(),
      String(b.subtitle_en || '').trim(),
      String(b.subtitle_no || b.subtitle_en || '').trim(),
      String(b.subtitle_it || b.subtitle_en || '').trim(),
      String(b.subtitle_vn || b.subtitle_en || '').trim(),
      String(b.cta_en || 'Explore Collection').trim(),
      String(b.cta_no || 'Se Kolleksjonen').trim(),
      String(b.cta_it || 'Scopri la Collezione').trim(),
      String(b.cta_vn || 'Khám phá ngay').trim()
    );

  logAudit(user, 'HERO_SLIDE_CREATED', String(b.title_en || 'Hero Slide'), `ID #${info.lastInsertRowid}`);
  res.status(201).json({ id: Number(info.lastInsertRowid) });
});

app.patch('/api/admin/hero-slides/:id', requirePermission('manage_settings'), (req: AuthedRequest, res) => {
  const user = req.authUser!;
  if (!hasPermission(user, 'manage_products') && !hasPermission(user, 'manage_settings')) {
    res.status(403).json({ error: 'Insufficient permissions.' });
    return;
  }
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM hero_slides WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Hero slide not found' });
    return;
  }
  const b = req.body || {};
  db.prepare(
    `UPDATE hero_slides SET
      sort_order = ?, active = ?, image_url = ?, target_type = ?, target_value = ?,
      show_text = ?, show_button = ?,
      title_en = ?, title_no = ?, title_it = ?, title_vn = ?,
      subtitle_en = ?, subtitle_no = ?, subtitle_it = ?, subtitle_vn = ?,
      cta_en = ?, cta_no = ?, cta_it = ?, cta_vn = ?
     WHERE id = ?`
  ).run(
    Number(b.sort_order ?? existing.sort_order),
    b.active !== undefined ? (b.active ? 1 : 0) : Number(existing.active),
    String(b.image_url ?? existing.image_url).trim(),
    b.target_type === 'view' ? 'view' : b.target_type === 'category' ? 'category' : String(existing.target_type),
    String(b.target_value ?? existing.target_value).trim(),
    b.show_text !== undefined ? (b.show_text ? 1 : 0) : Number(existing.show_text),
    b.show_button !== undefined ? (b.show_button ? 1 : 0) : Number(existing.show_button),
    String(b.title_en ?? existing.title_en).trim(),
    String(b.title_no ?? existing.title_no).trim(),
    String(b.title_it ?? existing.title_it).trim(),
    String(b.title_vn ?? existing.title_vn).trim(),
    String(b.subtitle_en ?? existing.subtitle_en).trim(),
    String(b.subtitle_no ?? existing.subtitle_no).trim(),
    String(b.subtitle_it ?? existing.subtitle_it).trim(),
    String(b.subtitle_vn ?? existing.subtitle_vn).trim(),
    String(b.cta_en ?? existing.cta_en).trim(),
    String(b.cta_no ?? existing.cta_no).trim(),
    String(b.cta_it ?? existing.cta_it).trim(),
    String(b.cta_vn ?? existing.cta_vn).trim(),
    id
  );
  logAudit(user, 'HERO_SLIDE_UPDATED', `Hero Slide #${id}`, `Show text=${Boolean(b.show_text ?? existing.show_text)}, btn=${Boolean(b.show_button ?? existing.show_button)}`);
  res.json({ ok: true });
});

app.delete('/api/admin/hero-slides/:id', requirePermission('manage_settings'), (req: AuthedRequest, res) => {
  const user = req.authUser!;
  if (!hasPermission(user, 'manage_products') && !hasPermission(user, 'manage_settings')) {
    res.status(403).json({ error: 'Insufficient permissions.' });
    return;
  }
  const id = Number(req.params.id);
  db.prepare('DELETE FROM hero_slides WHERE id = ?').run(id);
  logAudit(user, 'HERO_SLIDE_DELETED', `Hero #${id}`, 'Deleted hero slide');
  res.json({ ok: true });
});

app.get('/api/admin/site-settings', requireStaffOrOwner, (req: AuthedRequest, res) => {
  const user = req.authUser!;
  if (!hasPermission(user, 'manage_settings')) {
    res.status(403).json({ error: 'Insufficient permissions to inspect storefront settings.' });
    return;
  }
  const ai = getAiSettingsInternal();
  const origin = resolveRequestOrigin(req);
  res.json({
    topBanner: getTopBannerSettings(),
    homePage: getHomePageSettings(),
    promoRules: getPromoRules(),
    bulkDiscount: getBulkDiscountSettings(),
    customerAuth: getCustomerAuthSettings(),
    googleCallbackUrl: `${origin}/api/auth/google/callback`,
    aiSettings: {
      enabled: Boolean(ai.enabled),
      displayMode: ai.displayMode === 'chatbot' ? 'chatbot' : 'agent',
      bubblePosition: ai.bubblePosition === 'left' ? 'left' : 'right',
      activeProvider: ai.activeProvider === 'openai' ? 'openai' : 'gemini',
      geminiModel: ai.geminiModel || 'gemini-4-hydrogen',
      openaiModel: ai.openaiModel || 'gpt-4o-mini',
      greeting_en: ai.greeting_en,
      greeting_no: ai.greeting_no,
      greeting_it: ai.greeting_it,
      greeting_vn: ai.greeting_vn,
      hasEnvGeminiKey: Boolean(process.env.GEMINI_API_KEY?.trim()),
      hasEnvOpenaiKey: Boolean(process.env.OPENAI_API_KEY?.trim()),
      hasStoredGeminiKey: Boolean(ai.geminiApiKey?.trim()),
      hasStoredOpenaiKey: Boolean(ai.openaiApiKey?.trim()),
      geminiKeyMasked: maskSecret(ai.geminiApiKey),
      openaiKeyMasked: maskSecret(ai.openaiApiKey),
    },
  });
});

app.patch('/api/admin/site-settings/:key', requirePermission('manage_settings'), (req: AuthedRequest, res) => {
  const key = String(req.params.key || '').trim();
  const body = req.body || {};

  if (key === 'promo_rules') {
    const cur = getPromoRules();
    const updated: PromotionPopupSettings = {
      ...cur,
      popupEnabled: body.popupEnabled !== undefined ? Boolean(body.popupEnabled) : cur.popupEnabled,
      showFloatingButton:
        body.showFloatingButton !== undefined ? Boolean(body.showFloatingButton) : cur.showFloatingButton,
      discountCode: String(body.discountCode ?? cur.discountCode).trim().toUpperCase() || 'MONTE10',
      discountPct: Math.max(0, Math.min(90, Number(body.discountPct ?? cur.discountPct))),
      firstOrderOnly: body.firstOrderOnly !== undefined ? Boolean(body.firstOrderOnly) : cur.firstOrderOnly,
      delaySeconds: Math.max(0, Math.min(60, Number(body.delaySeconds ?? cur.delaySeconds))),
      title_en: String(body.title_en ?? cur.title_en),
      title_no: String(body.title_no ?? cur.title_no),
      title_it: String(body.title_it ?? cur.title_it),
      title_vn: String(body.title_vn ?? cur.title_vn),
      subtitle_en: String(body.subtitle_en ?? cur.subtitle_en),
      subtitle_no: String(body.subtitle_no ?? cur.subtitle_no),
      subtitle_it: String(body.subtitle_it ?? cur.subtitle_it),
      subtitle_vn: String(body.subtitle_vn ?? cur.subtitle_vn),
      button_en: String(body.button_en ?? cur.button_en),
      button_no: String(body.button_no ?? cur.button_no),
      button_it: String(body.button_it ?? cur.button_it),
      button_vn: String(body.button_vn ?? cur.button_vn),
    };
    db.prepare(
      `INSERT INTO site_settings (key, value_json, updated_at) VALUES ('promo_rules', ?, datetime('now'))
       ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = datetime('now')`
    ).run(JSON.stringify(updated));
    logAudit(req.authUser!, 'PROMO_RULES_UPDATED', updated.discountCode, `${updated.discountPct}% enabled=${updated.popupEnabled}`);
    res.json({ ok: true, promoRules: updated });
    return;
  }

  if (key === 'bulk_discount') {
    const cur = getBulkDiscountSettings();
    const tiers = Array.isArray(body.tiers)
      ? body.tiers
          .map((t: Record<string, unknown>) => ({
            minQty: Math.max(2, Math.floor(Number(t.minQty || 2))),
            discountPct: Math.max(1, Math.min(90, Number(t.discountPct || 5))),
          }))
          .sort((a: { minQty: number }, b: { minQty: number }) => a.minQty - b.minQty)
      : cur.tiers;
    const updated: BulkDiscountSettings = {
      enabled: body.enabled !== undefined ? Boolean(body.enabled) : cur.enabled,
      stackWithCoupon: body.stackWithCoupon !== undefined ? Boolean(body.stackWithCoupon) : cur.stackWithCoupon,
      tiers,
    };
    db.prepare(
      `INSERT INTO site_settings (key, value_json, updated_at) VALUES ('bulk_discount', ?, datetime('now'))
       ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = datetime('now')`
    ).run(JSON.stringify(updated));
    logAudit(req.authUser!, 'BULK_DISCOUNT_UPDATED', 'tiers', `enabled=${updated.enabled}, stack=${updated.stackWithCoupon}`);
    res.json({ ok: true, bulkDiscount: updated });
    return;
  }

  if (key === 'ai_settings') {
    const cur = getAiSettingsInternal();
    const nextGeminiKey = body.clearGeminiKey
      ? ''
      : typeof body.geminiApiKey === 'string' && body.geminiApiKey.trim() && !body.geminiApiKey.includes('••••')
      ? body.geminiApiKey.trim()
      : cur.geminiApiKey || '';

    const nextOpenaiKey = body.clearOpenaiKey
      ? ''
      : typeof body.openaiApiKey === 'string' && body.openaiApiKey.trim() && !body.openaiApiKey.includes('••••')
      ? body.openaiApiKey.trim()
      : cur.openaiApiKey || '';

    const updated: InternalAiSettings = {
      enabled: body.enabled !== undefined ? Boolean(body.enabled) : cur.enabled,
      displayMode: body.displayMode === 'chatbot' ? 'chatbot' : body.displayMode === 'agent' ? 'agent' : cur.displayMode,
      bubblePosition: body.bubblePosition === 'left' ? 'left' : body.bubblePosition === 'right' ? 'right' : cur.bubblePosition,
      activeProvider: body.activeProvider === 'openai' ? 'openai' : body.activeProvider === 'gemini' ? 'gemini' : cur.activeProvider,
      geminiModel: String(body.geminiModel ?? cur.geminiModel).trim() || 'gemini-4-hydrogen',
      openaiModel: String(body.openaiModel ?? cur.openaiModel).trim() || 'gpt-4o-mini',
      geminiApiKey: nextGeminiKey,
      openaiApiKey: nextOpenaiKey,
      greeting_en: String(body.greeting_en ?? cur.greeting_en),
      greeting_no: String(body.greeting_no ?? cur.greeting_no),
      greeting_it: String(body.greeting_it ?? cur.greeting_it),
      greeting_vn: String(body.greeting_vn ?? cur.greeting_vn),
    };

    db.prepare(
      `INSERT INTO site_settings (key, value_json, updated_at) VALUES ('ai_settings', ?, datetime('now'))
       ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = datetime('now')`
    ).run(JSON.stringify(updated));
    logAudit(req.authUser!, 'AI_SETTINGS_UPDATED', updated.activeProvider, `mode=${updated.displayMode}, enabled=${updated.enabled}`);
    res.json({
      ok: true,
      aiSettings: {
        enabled: updated.enabled,
        displayMode: updated.displayMode,
        bubblePosition: updated.bubblePosition,
        activeProvider: updated.activeProvider,
        geminiModel: updated.geminiModel,
        openaiModel: updated.openaiModel,
        greeting_en: updated.greeting_en,
        greeting_no: updated.greeting_no,
        greeting_it: updated.greeting_it,
        greeting_vn: updated.greeting_vn,
        hasEnvGeminiKey: Boolean(process.env.GEMINI_API_KEY?.trim()),
        hasEnvOpenaiKey: Boolean(process.env.OPENAI_API_KEY?.trim()),
        hasStoredGeminiKey: Boolean(updated.geminiApiKey?.trim()),
        hasStoredOpenaiKey: Boolean(updated.openaiApiKey?.trim()),
        geminiKeyMasked: maskSecret(updated.geminiApiKey),
        openaiKeyMasked: maskSecret(updated.openaiApiKey),
      },
    });
    return;
  }

  if (key === 'top_banner') {
    const cur = getTopBannerSettings();
    const nextVis =
      body.visibility === 'desktop_only' || body.visibility === 'mobile_only' || body.visibility === 'both'
        ? body.visibility
        : cur.visibility;
    const updated: TopBannerSettings = {
      enabled: body.enabled !== undefined ? Boolean(body.enabled) : cur.enabled,
      visibility: nextVis,
      text_en: String(body.text_en ?? cur.text_en).trim(),
      text_no: String(body.text_no ?? cur.text_no).trim(),
      text_it: String(body.text_it ?? cur.text_it).trim(),
      text_vn: String(body.text_vn ?? cur.text_vn).trim(),
      linkView:
        body.linkView === 'catalog' || body.linkView === 'b2b' || body.linkView === 'about' || body.linkView === 'none'
          ? body.linkView
          : cur.linkView,
      linkCategory: String(body.linkCategory ?? cur.linkCategory ?? 'all').trim() || 'all',
      bgColor: String(body.bgColor ?? cur.bgColor ?? '#142B4E').trim(),
      textColor: String(body.textColor ?? cur.textColor ?? '#FFFFFF').trim(),
    };
    db.prepare(
      `INSERT INTO site_settings (key, value_json, updated_at) VALUES ('top_banner', ?, datetime('now'))
       ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = datetime('now')`
    ).run(JSON.stringify(updated));
    logAudit(req.authUser!, 'TOP_BANNER_UPDATED', updated.visibility, `enabled=${updated.enabled}`);
    res.json({ ok: true, topBanner: updated });
    return;
  }

  if (key === 'home_page') {
    const cur = getHomePageSettings();
    const str = (v: unknown, fallback: string) => String(v ?? fallback).trim() || fallback;
    const targetType = (v: unknown, fallback: 'category' | 'view'): 'category' | 'view' =>
      v === 'view' || v === 'category' ? v : fallback;
    const featuredIds = Array.isArray(body.featuredProductIds)
      ? body.featuredProductIds.map((id: unknown) => Number(id)).filter((id: number) => Number.isFinite(id) && id > 0)
      : cur.featuredProductIds;
    const updated: HomePageSettings = {
      ...cur,
      featuredTitle_en: str(body.featuredTitle_en, cur.featuredTitle_en),
      featuredTitle_no: str(body.featuredTitle_no, cur.featuredTitle_no),
      featuredTitle_it: str(body.featuredTitle_it, cur.featuredTitle_it),
      featuredTitle_vn: str(body.featuredTitle_vn, cur.featuredTitle_vn),
      featuredCta_en: str(body.featuredCta_en, cur.featuredCta_en),
      featuredCta_no: str(body.featuredCta_no, cur.featuredCta_no),
      featuredCta_it: str(body.featuredCta_it, cur.featuredCta_it),
      featuredCta_vn: str(body.featuredCta_vn, cur.featuredCta_vn),
      featuredProductIds: featuredIds,
      featuredLimit: Math.max(
        1,
        Math.min(24, Number(body.featuredLimit ?? cur.featuredLimit) || cur.featuredLimit)
      ),
      showEditorialCards:
        body.showEditorialCards !== undefined ? Boolean(body.showEditorialCards) : cur.showEditorialCards,
      showFeaturedProducts:
        body.showFeaturedProducts !== undefined ? Boolean(body.showFeaturedProducts) : cur.showFeaturedProducts,
      showGuideInspiration:
        body.showGuideInspiration !== undefined ? Boolean(body.showGuideInspiration) : cur.showGuideInspiration,
      casualTitle_en: str(body.casualTitle_en, cur.casualTitle_en),
      casualTitle_no: str(body.casualTitle_no, cur.casualTitle_no),
      casualTitle_it: str(body.casualTitle_it, cur.casualTitle_it),
      casualTitle_vn: str(body.casualTitle_vn, cur.casualTitle_vn),
      casualDesc_en: str(body.casualDesc_en, cur.casualDesc_en),
      casualDesc_no: str(body.casualDesc_no, cur.casualDesc_no),
      casualDesc_it: str(body.casualDesc_it, cur.casualDesc_it),
      casualDesc_vn: str(body.casualDesc_vn, cur.casualDesc_vn),
      casualImage: str(body.casualImage, cur.casualImage),
      casualTargetType: targetType(body.casualTargetType, cur.casualTargetType),
      casualTargetValue: str(body.casualTargetValue, cur.casualTargetValue),
      b2bTitle_en: str(body.b2bTitle_en, cur.b2bTitle_en),
      b2bTitle_no: str(body.b2bTitle_no, cur.b2bTitle_no),
      b2bTitle_it: str(body.b2bTitle_it, cur.b2bTitle_it),
      b2bTitle_vn: str(body.b2bTitle_vn, cur.b2bTitle_vn),
      b2bDesc_en: str(body.b2bDesc_en, cur.b2bDesc_en),
      b2bDesc_no: str(body.b2bDesc_no, cur.b2bDesc_no),
      b2bDesc_it: str(body.b2bDesc_it, cur.b2bDesc_it),
      b2bDesc_vn: str(body.b2bDesc_vn, cur.b2bDesc_vn),
      b2bImage: str(body.b2bImage, cur.b2bImage),
      b2bTargetType: targetType(body.b2bTargetType, cur.b2bTargetType),
      b2bTargetValue: str(body.b2bTargetValue, cur.b2bTargetValue),
      businessTitle_en: str(body.businessTitle_en, cur.businessTitle_en),
      businessTitle_no: str(body.businessTitle_no, cur.businessTitle_no),
      businessTitle_it: str(body.businessTitle_it, cur.businessTitle_it),
      businessTitle_vn: str(body.businessTitle_vn, cur.businessTitle_vn),
      businessDesc_en: str(body.businessDesc_en, cur.businessDesc_en),
      businessDesc_no: str(body.businessDesc_no, cur.businessDesc_no),
      businessDesc_it: str(body.businessDesc_it, cur.businessDesc_it),
      businessDesc_vn: str(body.businessDesc_vn, cur.businessDesc_vn),
      businessImage: str(body.businessImage, cur.businessImage),
      businessTargetType: targetType(body.businessTargetType, cur.businessTargetType),
      businessTargetValue: str(body.businessTargetValue, cur.businessTargetValue),
      guideTitle_en: str(body.guideTitle_en, cur.guideTitle_en),
      guideTitle_no: str(body.guideTitle_no, cur.guideTitle_no),
      guideTitle_it: str(body.guideTitle_it, cur.guideTitle_it),
      guideTitle_vn: str(body.guideTitle_vn, cur.guideTitle_vn),
      guideSub_en: str(body.guideSub_en, cur.guideSub_en),
      guideSub_no: str(body.guideSub_no, cur.guideSub_no),
      guideSub_it: str(body.guideSub_it, cur.guideSub_it),
      guideSub_vn: str(body.guideSub_vn, cur.guideSub_vn),
      guideImage: str(body.guideImage, cur.guideImage),
      inspirationTitle_en: str(body.inspirationTitle_en, cur.inspirationTitle_en),
      inspirationTitle_no: str(body.inspirationTitle_no, cur.inspirationTitle_no),
      inspirationTitle_it: str(body.inspirationTitle_it, cur.inspirationTitle_it),
      inspirationTitle_vn: str(body.inspirationTitle_vn, cur.inspirationTitle_vn),
      inspirationSub_en: str(body.inspirationSub_en, cur.inspirationSub_en),
      inspirationSub_no: str(body.inspirationSub_no, cur.inspirationSub_no),
      inspirationSub_it: str(body.inspirationSub_it, cur.inspirationSub_it),
      inspirationSub_vn: str(body.inspirationSub_vn, cur.inspirationSub_vn),
      inspirationImage: str(body.inspirationImage, cur.inspirationImage),
      inspirationTargetType: targetType(body.inspirationTargetType, cur.inspirationTargetType),
      inspirationTargetValue: str(body.inspirationTargetValue, cur.inspirationTargetValue),
    };
    db.prepare(
      `INSERT INTO site_settings (key, value_json, updated_at) VALUES ('home_page', ?, datetime('now'))
       ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = datetime('now')`
    ).run(JSON.stringify(updated));
    logAudit(req.authUser!, 'HOME_PAGE_UPDATED', 'home_page', 'Homepage section copy & imagery saved');
    res.json({ ok: true, homePage: updated });
    return;
  }

  if (key === 'customer_auth') {
    const cur = getCustomerAuthSettings();
    const updated: CustomerAuthSettings = {
      googleLoginEnabled:
        body.googleLoginEnabled !== undefined ? Boolean(body.googleLoginEnabled) : cur.googleLoginEnabled,
      showCornerPopup:
        body.showCornerPopup !== undefined ? Boolean(body.showCornerPopup) : cur.showCornerPopup,
      autoSubscribeMailchimp:
        body.autoSubscribeMailchimp !== undefined ? Boolean(body.autoSubscribeMailchimp) : cur.autoSubscribeMailchimp,
      cornerPopupDelaySeconds: Math.max(
        0,
        Math.min(30, Number(body.cornerPopupDelaySeconds ?? cur.cornerPopupDelaySeconds))
      ),
    };
    db.prepare(
      `INSERT INTO site_settings (key, value_json, updated_at) VALUES ('customer_auth', ?, datetime('now'))
       ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = datetime('now')`
    ).run(JSON.stringify(updated));
    logAudit(
      req.authUser!,
      'CUSTOMER_AUTH_UPDATED',
      'google_oauth',
      `enabled=${updated.googleLoginEnabled}, cornerPopup=${updated.showCornerPopup}, autoMailchimp=${updated.autoSubscribeMailchimp}`
    );
    res.json({ ok: true, customerAuth: updated });
    return;
  }

  res.status(400).json({ error: 'Unknown site settings key.' });
});

// ---------------------------------------------------------------------------
// STOREFRONT NAVIGATION & MEGA-MENU MANAGEMENT (ADMIN)
// ---------------------------------------------------------------------------

app.get('/api/admin/menu', requirePermission('manage_settings'), (req: AuthedRequest, res) => {
  const user = req.authUser!;
  if (!hasPermission(user, 'manage_products') && !hasPermission(user, 'manage_settings')) {
    res.status(403).json({ error: 'Insufficient permissions to manage navigation.' });
    return;
  }
  const categories = (
    db.prepare('SELECT * FROM categories ORDER BY sort_order ASC, id ASC').all() as Array<
      Record<string, unknown>
    >
  ).map(hydrateCategoryRow);
  const menuItems = (
    db.prepare('SELECT * FROM menu_items ORDER BY sort_order ASC, id ASC').all() as Array<
      Record<string, unknown>
    >
  ).map((m) => ({
    ...m,
    active: Boolean(m.active),
  }));
  res.json({ categories, menuItems });
});

app.get('/api/admin/categories', requireAnyPermission('manage_products', 'manage_settings'), (req: AuthedRequest, res) => {
  const user = req.authUser!;
  if (!hasPermission(user, 'manage_products') && !hasPermission(user, 'manage_settings')) {
    res.status(403).json({ error: 'Insufficient permissions to inspect categories.' });
    return;
  }
  const categories = (
    db.prepare('SELECT * FROM categories ORDER BY sort_order ASC, id ASC').all() as Array<
      Record<string, unknown>
    >
  ).map(hydrateCategoryRow);
  res.json({ categories });
});

app.post('/api/admin/menu/items', requirePermission('manage_settings'), (req: AuthedRequest, res) => {
  const user = req.authUser!;
  if (!hasPermission(user, 'manage_products') && !hasPermission(user, 'manage_settings')) {
    res.status(403).json({ error: 'Insufficient permissions.' });
    return;
  }
  const b = req.body || {};
  const slot = b.slot === 'nav_link' ? 'nav_link' : 'mega_card';
  const targetType = b.target_type === 'view' ? 'view' : 'category';
  const targetValue = String(b.target_value || 'all').trim();
  const sortOrder = Number(b.sort_order ?? 10);
  const active = b.active === false ? 0 : 1;
  const titleEn = String(b.title_en || 'NEW COLLECTION').trim();
  const titleNo = String(b.title_no || titleEn).trim();
  const titleIt = String(b.title_it || titleEn).trim();
  const titleVn = String(b.title_vn || titleEn).trim();
  const imageUrl = String(b.image_url || '/src/assets/images/shirt_beige_linen_1795248293982.jpg').trim();

  const info = db
    .prepare(
      `INSERT INTO menu_items (slot, target_type, target_value, sort_order, active, title_en, title_no, title_it, title_vn, image_url)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(slot, targetType, targetValue, sortOrder, active, titleEn, titleNo, titleIt, titleVn, imageUrl);

  logAudit(user, 'MENU_ITEM_CREATED', titleEn, `Target: ${targetType}:${targetValue}`);
  res.status(201).json({ id: Number(info.lastInsertRowid) });
});

app.patch('/api/admin/menu/items/:id', requirePermission('manage_settings'), (req: AuthedRequest, res) => {
  const user = req.authUser!;
  if (!hasPermission(user, 'manage_products') && !hasPermission(user, 'manage_settings')) {
    res.status(403).json({ error: 'Insufficient permissions.' });
    return;
  }
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM menu_items WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Menu item not found' });
    return;
  }
  const b = req.body || {};
  const slot = b.slot === 'nav_link' ? 'nav_link' : b.slot === 'mega_card' ? 'mega_card' : String(existing.slot);
  const targetType =
    b.target_type === 'view' ? 'view' : b.target_type === 'category' ? 'category' : String(existing.target_type);
  const targetValue = String(b.target_value ?? existing.target_value).trim();
  const sortOrder = Number(b.sort_order ?? existing.sort_order);
  const active = b.active !== undefined ? (b.active ? 1 : 0) : Number(existing.active);
  const titleEn = String(b.title_en ?? existing.title_en).trim();
  const titleNo = String(b.title_no ?? existing.title_no).trim();
  const titleIt = String(b.title_it ?? existing.title_it).trim();
  const titleVn = String(b.title_vn ?? existing.title_vn).trim();
  const imageUrl = String(b.image_url ?? existing.image_url).trim();

  db.prepare(
    `UPDATE menu_items SET
      slot = ?, target_type = ?, target_value = ?, sort_order = ?, active = ?,
      title_en = ?, title_no = ?, title_it = ?, title_vn = ?, image_url = ?
     WHERE id = ?`
  ).run(slot, targetType, targetValue, sortOrder, active, titleEn, titleNo, titleIt, titleVn, imageUrl, id);

  logAudit(user, 'MENU_ITEM_UPDATED', titleEn, `Menu item #${id}`);
  res.json({ ok: true });
});

app.delete('/api/admin/menu/items/:id', requirePermission('manage_settings'), (req: AuthedRequest, res) => {
  const user = req.authUser!;
  if (!hasPermission(user, 'manage_products') && !hasPermission(user, 'manage_settings')) {
    res.status(403).json({ error: 'Insufficient permissions.' });
    return;
  }
  const id = Number(req.params.id);
  db.prepare('DELETE FROM menu_items WHERE id = ?').run(id);
  logAudit(user, 'MENU_ITEM_DELETED', `Menu #${id}`, 'Removed mega-menu item');
  res.json({ ok: true });
});

app.post('/api/admin/categories', requirePermission('manage_settings'), (req: AuthedRequest, res) => {
  const user = req.authUser!;
  if (!hasPermission(user, 'manage_products') && !hasPermission(user, 'manage_settings')) {
    res.status(403).json({ error: 'Insufficient permissions.' });
    return;
  }
  const b = req.body || {};
  const slug = slugifyCategoryName(String(b.slug || b.name_en || ''));
  if (!slug) {
    res.status(400).json({ error: 'Valid category slug is required.' });
    return;
  }
  const parentId =
    b.parent_id !== undefined && b.parent_id !== null && b.parent_id !== ''
      ? Number(b.parent_id)
      : null;
  const scope = b.scope === 'b2c' || b.scope === 'b2b' ? b.scope : 'both';
  const active = b.active === false ? 0 : 1;
  const sortOrder = Number(b.sort_order ?? 10);
  const nameEn = String(b.name_en || slug).trim();
  const nameNo = String(b.name_no || nameEn).trim();
  const nameIt = String(b.name_it || nameEn).trim();
  const nameVn = String(b.name_vn || nameEn).trim();

  try {
    const info = db
      .prepare(
        `INSERT INTO categories (slug, parent_id, scope, active, sort_order, name_en, name_no, name_it, name_vn)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(slug, parentId, scope, active, sortOrder, nameEn, nameNo, nameIt, nameVn);
    logAudit(user, 'CATEGORY_CREATED', slug, `${nameEn} (${scope})`);
    res.status(201).json({ id: Number(info.lastInsertRowid) });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Could not create category' });
  }
});

app.patch('/api/admin/categories/:id', requirePermission('manage_settings'), (req: AuthedRequest, res) => {
  const user = req.authUser!;
  if (!hasPermission(user, 'manage_products') && !hasPermission(user, 'manage_settings')) {
    res.status(403).json({ error: 'Insufficient permissions.' });
    return;
  }
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM categories WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Category not found' });
    return;
  }
  const b = req.body || {};
  const nextParent =
    b.parent_id === undefined
      ? (existing.parent_id as number | null)
      : b.parent_id === null || b.parent_id === '' || Number(b.parent_id) === id
      ? null
      : Number(b.parent_id);
  const nextScope = b.scope === 'b2c' || b.scope === 'b2b' || b.scope === 'both' ? b.scope : String(existing.scope || 'both');
  const nextActive = b.active !== undefined ? (b.active ? 1 : 0) : Number(existing.active ?? 1);

  db.prepare(
    `UPDATE categories SET parent_id = ?, scope = ?, active = ?, sort_order = ?, name_en = ?, name_no = ?, name_it = ?, name_vn = ? WHERE id = ?`
  ).run(
    nextParent,
    nextScope,
    nextActive,
    Number(b.sort_order ?? existing.sort_order),
    String(b.name_en ?? existing.name_en).trim(),
    String(b.name_no ?? existing.name_no).trim(),
    String(b.name_it ?? existing.name_it).trim(),
    String(b.name_vn ?? existing.name_vn).trim(),
    id
  );
  logAudit(user, 'CATEGORY_UPDATED', String(existing.slug), `Updated scope=${nextScope}, active=${Boolean(nextActive)}`);
  res.json({ ok: true });
});

app.post('/api/admin/categories/reorder', requirePermission('manage_settings'), (req: AuthedRequest, res) => {
  const user = req.authUser!;
  if (!hasPermission(user, 'manage_products') && !hasPermission(user, 'manage_settings')) {
    res.status(403).json({ error: 'Insufficient permissions.' });
    return;
  }
  const orderedIds: number[] = Array.isArray(req.body?.orderedIds)
    ? req.body.orderedIds.map((x: unknown) => Number(x)).filter((n: number) => Number.isFinite(n) && n > 0)
    : [];
  if (orderedIds.length === 0) {
    res.status(400).json({ error: 'orderedIds array is required.' });
    return;
  }
  const tx = db.transaction(() => {
    orderedIds.forEach((cid: number, idx: number) => {
      db.prepare('UPDATE categories SET sort_order = ? WHERE id = ?').run((idx + 1) * 10, cid);
    });
  });
  tx();
  logAudit(user, 'CATEGORIES_REORDERED', `${orderedIds.length} categories`, 'Drag-and-drop sort updated');
  res.json({ ok: true });
});

app.post('/api/admin/categories/import-wp', requirePermission('manage_settings'), (req: AuthedRequest, res) => {
  const user = req.authUser!;
  if (!hasPermission(user, 'manage_products') && !hasPermission(user, 'manage_settings')) {
    res.status(403).json({ error: 'Insufficient permissions.' });
    return;
  }
  const xmlText = String(req.body?.xmlText || '').trim();
  const defaultScope = req.body?.scope === 'b2c' || req.body?.scope === 'b2b' ? req.body.scope : 'both';
  if (!xmlText) {
    res.status(400).json({ error: 'Provide WordPress WXR XML or WooCommerce XML export content.' });
    return;
  }
  const { categories: parsed, errors } = parseWordPressCategoriesXml(xmlText);
  if (parsed.length === 0) {
    res.status(400).json({ error: errors[0] || 'No <wp:term> or <wp:category> entries detected in XML.' });
    return;
  }

  let importedCount = 0;
  let updatedCount = 0;

  const tx = db.transaction(() => {
    // Pass 1: insert or update all categories with sort_order
    parsed.forEach((item, idx: number) => {
      const itemScope = defaultScope;
      const existing = db.prepare('SELECT id FROM categories WHERE slug = ?').get(item.slug) as
        | { id: number }
        | undefined;
      if (existing) {
        db.prepare(
          `UPDATE categories SET name_en = ?, name_no = ?, name_it = ?, name_vn = ?, scope = ? WHERE id = ?`
        ).run(item.name, item.name, item.name, item.name, itemScope, existing.id);
        updatedCount++;
      } else {
        db.prepare(
          `INSERT INTO categories (slug, parent_id, scope, active, sort_order, name_en, name_no, name_it, name_vn)
           VALUES (?, NULL, ?, 1, ?, ?, ?, ?, ?)`
        ).run(item.slug, itemScope, 100 + idx * 10, item.name, item.name, item.name, item.name);
        importedCount++;
      }
    });

    // Pass 2: link parent_slug -> parent_id
    for (const item of parsed) {
      if (!item.parentSlug) continue;
      const parentRow = db.prepare('SELECT id FROM categories WHERE slug = ?').get(item.parentSlug) as
        | { id: number }
        | undefined;
      if (parentRow) {
        db.prepare('UPDATE categories SET parent_id = ? WHERE slug = ? AND id != ?').run(
          parentRow.id,
          item.slug,
          parentRow.id
        );
      }
    }
  });

  tx();
  logAudit(
    user,
    'WP_CATEGORIES_IMPORTED',
    `${parsed.length} WP terms`,
    `Inserted ${importedCount}, updated ${updatedCount}`
  );
  res.json({ ok: true, importedCount, updatedCount, total: parsed.length, errors });
});

app.delete('/api/admin/categories/:id', requirePermission('manage_settings'), (req: AuthedRequest, res) => {
  const user = req.authUser!;
  if (!hasPermission(user, 'manage_products') && !hasPermission(user, 'manage_settings')) {
    res.status(403).json({ error: 'Insufficient permissions.' });
    return;
  }
  const id = Number(req.params.id);
  db.prepare('UPDATE categories SET parent_id = NULL WHERE parent_id = ?').run(id);
  db.prepare('DELETE FROM categories WHERE id = ?').run(id);
  logAudit(user, 'CATEGORY_DELETED', `Category #${id}`, 'Deleted navigation category');
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// MULTI-LANGUAGE RESEND EMAIL LOGS & TEST SENDER
// ---------------------------------------------------------------------------

app.get('/api/admin/emails', requireStaffOrOwner, async (req: AuthedRequest, res) => {
  const user = req.authUser!;
  if (!hasPermission(user, 'manage_orders') && !hasPermission(user, 'manage_settings')) {
    res.status(403).json({ error: 'Insufficient permissions to inspect email delivery logs.' });
    return;
  }
  const pageSizeRaw = Number(req.query.pageSize);
  const pageSize = [10, 20, 50].includes(pageSizeRaw) ? pageSizeRaw : 20;
  const total = Number(
    (db.prepare('SELECT COUNT(*) AS c FROM email_logs').get() as { c: number } | undefined)?.c || 0
  );
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const pageRaw = Number(req.query.page);
  const page = Math.min(totalPages, Math.max(1, Number.isFinite(pageRaw) ? Math.floor(pageRaw) : 1));
  const emails = db
    .prepare('SELECT * FROM email_logs ORDER BY id DESC LIMIT ? OFFSET ?')
    .all(pageSize, (page - 1) * pageSize);
  const resendStatus = await getResendSendingStatus();
  res.json({
    emails,
    page,
    pageSize,
    total,
    totalPages,
    resend: getGatewayConfigurationStatus().resend,
    resendStatus,
  });
});

app.post('/api/admin/emails/resend-domain-verify', requireStaffOrOwner, async (req: AuthedRequest, res) => {
  const user = req.authUser!;
  if (!hasPermission(user, 'manage_orders') && !hasPermission(user, 'manage_settings')) {
    res.status(403).json({ error: 'Insufficient permissions to verify Resend domain.' });
    return;
  }
  const resendStatus = await getResendSendingStatus({ verifyFirst: true });
  logAudit(user, 'RESEND_DOMAIN_VERIFY', resendStatus.domain || 'resend', resendStatus.domainStatus || 'unknown');
  res.json({ ok: resendStatus.canSend, resendStatus });
});

app.delete('/api/admin/emails/:id', requireStaffOrOwner, (req: AuthedRequest, res) => {
  const user = req.authUser!;
  if (!hasPermission(user, 'manage_orders') && !hasPermission(user, 'manage_settings')) {
    res.status(403).json({ error: 'Insufficient permissions to delete email logs.' });
    return;
  }
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) {
    res.status(400).json({ error: 'Valid email log id is required.' });
    return;
  }
  const existing = db.prepare('SELECT id, recipient_email, order_number FROM email_logs WHERE id = ?').get(id) as
    | { id: number; recipient_email: string; order_number: string | null }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Email log not found.' });
    return;
  }
  db.prepare('DELETE FROM email_logs WHERE id = ?').run(id);
  logAudit(
    user,
    'EMAIL_LOG_DELETED',
    String(id),
    `${existing.recipient_email}${existing.order_number ? ` · ${existing.order_number}` : ''}`
  );
  res.json({ ok: true, deleted: 1 });
});

app.post('/api/admin/emails/bulk-delete', requireStaffOrOwner, (req: AuthedRequest, res) => {
  const user = req.authUser!;
  if (!hasPermission(user, 'manage_orders') && !hasPermission(user, 'manage_settings')) {
    res.status(403).json({ error: 'Insufficient permissions to delete email logs.' });
    return;
  }
  const ids = Array.isArray(req.body?.ids)
    ? [...new Set(req.body.ids.map((value: unknown) => Number(value)).filter((id: number) => Number.isInteger(id) && id > 0))]
    : [];
  if (ids.length === 0) {
    res.status(400).json({ error: 'Select at least one email log to delete.' });
    return;
  }
  if (ids.length > 100) {
    res.status(400).json({ error: 'You can delete up to 100 email logs at a time.' });
    return;
  }
  const placeholders = ids.map(() => '?').join(', ');
  const result = db.prepare(`DELETE FROM email_logs WHERE id IN (${placeholders})`).run(...ids);
  logAudit(user, 'EMAIL_LOGS_BULK_DELETED', `${result.changes} logs`, ids.join(', '));
  res.json({ ok: true, deleted: result.changes });
});

app.get('/api/admin/emails/order-alerts', requireStaffOrOwner, (req: AuthedRequest, res) => {
  const user = req.authUser!;
  if (!hasPermission(user, 'manage_orders') && !hasPermission(user, 'manage_settings')) {
    res.status(403).json({ error: 'Insufficient permissions to manage new-order alert emails.' });
    return;
  }
  res.json({
    emails: getConfiguredAdminOrderNotifyEmails(),
  });
});

app.put('/api/admin/emails/order-alerts', requireStaffOrOwner, (req: AuthedRequest, res) => {
  const user = req.authUser!;
  if (!hasPermission(user, 'manage_orders') && !hasPermission(user, 'manage_settings')) {
    res.status(403).json({ error: 'Insufficient permissions to manage new-order alert emails.' });
    return;
  }
  if (!Array.isArray(req.body?.emails)) {
    res.status(400).json({ error: 'Send the alert list as an emails array.' });
    return;
  }
  const rawEmails = req.body.emails.map((value: unknown) => String(value || '').trim()).filter(Boolean);
  if (rawEmails.length > 25) {
    res.status(400).json({ error: 'You can add up to 25 new-order alert emails.' });
    return;
  }
  const invalid = rawEmails.find((value: string) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value));
  if (invalid) {
    res.status(400).json({ error: `Invalid email address: ${invalid}` });
    return;
  }
  const emails = saveConfiguredAdminOrderNotifyEmails(rawEmails);
  logAudit(user, 'ORDER_ALERT_EMAILS_UPDATED', 'admin_order_notify_emails', emails.join(', ') || 'none');
  res.json({
    ok: true,
    emails,
  });
});

app.post('/api/admin/emails/test', requireStaffOrOwner, async (req: AuthedRequest, res) => {
  const user = req.authUser!;
  if (!hasPermission(user, 'manage_orders') && !hasPermission(user, 'manage_settings')) {
    res.status(403).json({ error: 'Insufficient permissions.' });
    return;
  }
  const to = String(req.body?.to || user.email || '').trim();
  const regionCode = parseRegion(req.body?.regionCode);
  const templateType = req.body?.templateType === 'shipping_tracking' ? 'shipping_tracking' : 'order_confirmation';
  if (!to || !to.includes('@')) {
    res.status(400).json({ error: 'Valid recipient email address is required.' });
    return;
  }
  const region = getRegionByCode(regionCode) || getAllRegions()[0];
  const emailLog = await sendResendTestEmail({ recipientEmail: to, region, templateType });
  logAudit(user, 'TEST_EMAIL_SENT', to, `${templateType} (${regionCode.toUpperCase()}) -> ${emailLog.status}`);
  res.json({ ok: true, emailLog });
});

// ---------------------------------------------------------------------------
// OWNER-ONLY API CREDENTIALS VAULT & GATEWAY ONBOARDING (PAYPAL, STRIPE, WIX)
// ---------------------------------------------------------------------------

app.get('/api/admin/credentials', requirePermission('manage_settings'), (req: AuthedRequest, res) => {
  if (req.authUser?.role !== 'owner') {
    res.status(403).json({ error: 'API Credentials Vault is restricted to Owner accounts.' });
    return;
  }
  res.json({
    credentials: getCredentialsMaskedStatus(),
    gateways: getGatewayConfigurationStatus(),
  });
});

app.patch('/api/admin/credentials', requirePermission('manage_settings'), (req: AuthedRequest, res) => {
  if (req.authUser?.role !== 'owner') {
    res.status(403).json({ error: 'API Credentials Vault is restricted to Owner accounts.' });
    return;
  }
  const updates = (req.body?.credentials || {}) as Partial<Record<ApiCredentialKey, string | null>>;
  updateStoredCredentials(updates);
  const credentials = getCredentialsMaskedStatus();
  const changedCount = Object.keys(updates).length;
  logAudit(req.authUser, 'API_CREDENTIALS_UPDATED', `${changedCount} key(s)`, 'Owner API Vault saved');
  res.json({
    ok: true,
    credentials,
    gateways: getGatewayConfigurationStatus(),
  });
});

app.post('/api/admin/integrations/:provider/verify', requirePermission('manage_settings'), async (req: AuthedRequest, res) => {
  if (req.authUser?.role !== 'owner') {
    res.status(403).json({ error: 'Gateway verification is restricted to Owner accounts.' });
    return;
  }
  const rawProvider = String(req.params.provider || '').toLowerCase();
  const validProviders = ['google', 'paypal', 'stripe', 'wix', 'vipps', 'resend'] as const;
  const provider = validProviders.find((p) => p === rawProvider);
  if (!provider) {
    res.status(400).json({ error: `Unsupported integration provider: ${rawProvider}` });
    return;
  }
  const result = await verifyProviderOnboarding(provider);
  logAudit(req.authUser, 'INTEGRATION_VERIFIED', provider.toUpperCase(), `${result.mode}: ${result.message}`);
  res.json({ result, gateways: getGatewayConfigurationStatus() });
});

app.get('/api/admin/integrations/wix/auth-url', requirePermission('manage_settings'), (req: AuthedRequest, res) => {
  if (req.authUser?.role !== 'owner') {
    res.status(403).json({ error: 'Wix onboarding is restricted to Owner accounts.' });
    return;
  }
  const state = crypto.randomBytes(16).toString('hex');
  wixOauthStates.set(state, { userId: req.authUser.id, expiresAt: Date.now() + 10 * 60 * 1000 });
  const appUrl = (process.env.APP_URL || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');
  const redirectUri = `${appUrl}/api/integrations/wix/callback`;
  const authInfo = buildWixAuthorizeUrl(redirectUri, state);
  res.json({ ...authInfo, authUrl: authInfo.url });
});

app.get('/api/integrations/wix/callback', async (req, res) => {
  const code = String(req.query.code || '').trim();
  const state = String(req.query.state || '').trim();
  const stateEntry = wixOauthStates.get(state);
  if (!state || !stateEntry || stateEntry.expiresAt < Date.now()) {
    res.status(400).send('Invalid or expired Wix OAuth state token. Return to Admin -> API Vault & Onboarding to restart.');
    return;
  }
  wixOauthStates.delete(state);
  if (!code) {
    res.status(400).send('Missing Wix authorization code.');
    return;
  }
  const exchange = await exchangeWixOAuthCode(code);
  const statusMsg = exchange.ok
    ? 'Wix OAuth access token obtained successfully.'
    : exchange.error || 'Wix OAuth failed.';
  res
    .status(exchange.ok ? 200 : 400)
    .setHeader('Content-Type', 'text/html; charset=utf-8')
    .send(
      `<!doctype html><html><body style="font-family:Inter,Arial,sans-serif;padding:40px;color:#1A1A1A;background:#F7F7F7;">
        <div style="max-width:480px;margin:0 auto;background:#fff;border:1px solid #e5e5e5;padding:28px;">
          <h1 style="font-size:16px;margin:0 0 8px;text-transform:uppercase;color:#142B4E;">Wix OAuth Onboarding</h1>
          <p style="font-size:13px;line-height:1.6;">${statusMsg.replace(/</g, '&lt;')}</p>
          <p style="font-size:12px;color:#666;">You can close this tab and refresh API Vault & Onboarding in the Admin panel.</p>
        </div>
      </body></html>`
    );
});

// ---------------------------------------------------------------------------
// OWNER-ONLY SQLITE DATABASE INSPECTOR & LIVE BACKUP DOWNLOAD
// ---------------------------------------------------------------------------

const INSPECTABLE_TABLES = [
  'regions',
  'categories',
  'menu_items',
  'hero_slides',
  'site_settings',
  'products',
  'product_localizations',
  'product_variants',
  'orders',
  'b2b_inquiries',
  'newsletter_subscribers',
  'media',
  'tailoring_size_specs',
  'stock_movements',
  'warehouses',
  'suppliers',
  'visitor_sessions',
  'email_logs',
  'users',
  'audit_logs',
] as const;

app.get('/api/admin/database/overview', requirePermission('manage_settings'), (req: AuthedRequest, res) => {
  if (req.authUser?.role !== 'owner') {
    res.status(403).json({ error: 'Database inspection is restricted to Owner accounts.' });
    return;
  }

  let fileSizeBytes = 0;
  try {
    if (fs.existsSync(DB_PATH)) {
      fileSizeBytes = fs.statSync(DB_PATH).size;
    }
  } catch {
    fileSizeBytes = 0;
  }

  const journalRow = db.pragma('journal_mode', { simple: true });
  const tables = INSPECTABLE_TABLES.map((tableName) => {
    const countRow = db.prepare(`SELECT COUNT(*) AS c FROM ${tableName}`).get() as { c: number };
    const infoRows = db.prepare(`PRAGMA table_info(${tableName})`).all() as Array<{ name: string }>;
    const columns = infoRows
      .map((c) => c.name)
      .filter((col) => !(tableName === 'users' && col === 'password_hash'));
    return {
      name: tableName,
      rowCount: countRow.c,
      columns,
    };
  });

  res.json({
    engine: 'SQLite 3 (better-sqlite3)',
    dbPath: DB_PATH,
    relativePath: 'data/montenapoleone.db',
    uploadsPath: UPLOADS_DIR,
    journalMode: String(journalRow || 'wal'),
    fileSizeBytes,
    tables,
  });
});

app.get('/api/admin/database/table/:name', requirePermission('manage_settings'), (req: AuthedRequest, res) => {
  if (req.authUser?.role !== 'owner') {
    res.status(403).json({ error: 'Database inspection is restricted to Owner accounts.' });
    return;
  }

  const tableName = String(req.params.name || '').trim();
  if (!(INSPECTABLE_TABLES as readonly string[]).includes(tableName)) {
    res.status(400).json({ error: 'Invalid or non-inspectable table name.' });
    return;
  }

  const infoRows = db.prepare(`PRAGMA table_info(${tableName})`).all() as Array<{ name: string }>;
  const safeColumns = infoRows
    .map((c) => c.name)
    .filter((col) => !(tableName === 'users' && col === 'password_hash'));

  const rawRows = db
    .prepare(`SELECT ${safeColumns.join(', ')} FROM ${tableName} ORDER BY 1 DESC LIMIT 25`)
    .all() as Array<Record<string, unknown>>;

  const rows =
    tableName === 'site_settings'
      ? rawRows.map((r) => {
          if (r.key === 'ai_settings') {
            return {
              ...r,
              value_json: JSON.stringify(getPublicAiConfig()),
            };
          }
          return r;
        })
      : rawRows;

  res.json({ table: tableName, columns: safeColumns, rows });
});

app.get('/api/admin/database/download', requirePermission('manage_settings'), async (req: AuthedRequest, res) => {
  if (req.authUser?.role !== 'owner') {
    res.status(403).json({ error: 'Database backup download is restricted to Owner accounts.' });
    return;
  }

  const format = String(req.query.format || 'json').toLowerCase();
  if (format === 'sqlite' || format === 'db') {
    const tmpBackup = path.join(path.dirname(DB_PATH), `backup-${Date.now()}.db`);
    try {
      await db.backup(tmpBackup);
      logAudit(req.authUser, 'DB_SNAPSHOT_DOWNLOADED', 'montenapoleone.db', 'SQLite binary snapshot');
      res.download(tmpBackup, 'montenapoleone-backup.db', () => {
        if (fs.existsSync(tmpBackup)) {
          try {
            fs.unlinkSync(tmpBackup);
          } catch {
            // ignore cleanup error
          }
        }
      });
    } catch (err) {
      if (fs.existsSync(tmpBackup)) fs.unlinkSync(tmpBackup);
      res.status(500).json({ error: err instanceof Error ? err.message : 'Backup failed' });
    }
    return;
  }

  const snapshot: Record<string, unknown> = {
    exportedAt: new Date().toISOString(),
    engine: 'SQLite 3 (better-sqlite3)',
    tables: {},
  };
  const tablesObj: Record<string, unknown> = {};
  for (const tableName of INSPECTABLE_TABLES) {
    const infoRows = db.prepare(`PRAGMA table_info(${tableName})`).all() as Array<{ name: string }>;
    const safeColumns = infoRows
      .map((c) => c.name)
      .filter((col) => !(tableName === 'users' && col === 'password_hash'));
    const rawTableRows = db.prepare(`SELECT ${safeColumns.join(', ')} FROM ${tableName}`).all() as Array<
      Record<string, unknown>
    >;
    tablesObj[tableName] =
      tableName === 'site_settings'
        ? rawTableRows.map((r) => (r.key === 'ai_settings' ? { ...r, value_json: JSON.stringify(getPublicAiConfig()) } : r))
        : rawTableRows;
  }
  snapshot.tables = tablesObj;

  logAudit(req.authUser, 'DB_JSON_EXPORTED', 'montenapoleone-backup.json', 'Full database JSON snapshot');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="montenapoleone-backup.json"');
  res.send(JSON.stringify(snapshot, null, 2));
});

// ---------------------------------------------------------------------------
// SEO: ROBOTS.TXT, DYNAMIC SITEMAP.XML & SERVER-SIDE META INJECTION
// ---------------------------------------------------------------------------

function resolveRequestOrigin(req: express.Request): string {
  const vaultDomain = (getResolvedSecret('PUBLIC_DOMAIN_URL') || '').trim().replace(/\/+$/, '');
  if (vaultDomain && /^https?:\/\//i.test(vaultDomain)) {
    return vaultDomain;
  }

  const forwardedHost = String(req.get('x-forwarded-host') || '').split(',')[0].trim();
  const rawHost = (forwardedHost || req.get('host') || '').trim();
  const isLocalHost =
    !rawHost ||
    rawHost.startsWith('localhost') ||
    rawHost.startsWith('127.0.0.1') ||
    rawHost.startsWith('0.0.0.0');

  if (!isLocalHost) {
    const proto =
      String(req.get('x-forwarded-proto') || '').split(',')[0].trim() || req.protocol || 'https';
    return `${proto}://${rawHost}`;
  }

  const configured = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
  if (configured && configured !== 'MY_APP_URL') return configured;

  const fallbackHost = rawHost || 'localhost:3000';
  const fallbackProto =
    String(req.get('x-forwarded-proto') || '').split(',')[0].trim() || req.protocol || 'http';
  return `${fallbackProto}://${fallbackHost}`;
}

function injectSeoIntoHtml(html: string, req: express.Request): string {
  const parsed = parseStorefrontUrl(req.path || '/');
  const rc: RegionCode = parsed.region || parseRegion(req.query.region);
  const region = getRegionByCode(rc) || {
    code: rc,
    name: 'International',
    currency_code: 'USD',
    warehouse_name: 'Treviso Global Hub',
  };

  let productRecord: {
    sku: string;
    slug: string;
    title: string;
    subtitle?: string;
    description: string;
    fabric_spec: string;
    price: number;
    primary_image: string;
    gallery?: string[];
    stock_qty: number;
    preorder_allowed: boolean;
    seo_title?: string;
    seo_description?: string;
    seo_keywords?: string;
    average_rating?: number;
    review_count?: number;
    reviews?: Array<{ customer_name: string; rating: number; title: string; comment: string; created_at: string }>;
  } | null = null;

  if (parsed.view === 'product' && parsed.slug) {
    const pRow = db
      .prepare(
        `SELECT p.id, p.sku, p.slug, p.fabric_spec, p.primary_image, p.gallery_json, p.preorder_allowed,
                pl.title, pl.subtitle, pl.description, pl.price, pl.stock_qty,
                pl.seo_title, pl.seo_description, pl.seo_keywords
         FROM products p
         JOIN product_localizations pl ON pl.product_id = p.id AND pl.region_code = ?
         WHERE p.slug = ? AND p.active = 1
         LIMIT 1`
      )
      .get(rc, parsed.slug) as Record<string, unknown> | undefined;
    if (pRow) {
      let gallery: string[] = [];
      try {
        gallery = JSON.parse(String(pRow.gallery_json || '[]'));
      } catch {
        gallery = [];
      }
      const reviewRows = db
        .prepare(
          `SELECT customer_name, rating, title, comment, created_at
           FROM product_reviews
           WHERE product_id = ?
           ORDER BY id DESC LIMIT 10`
        )
        .all(Number(pRow.id)) as Array<{
        customer_name: string;
        rating: number;
        title: string;
        comment: string;
        created_at: string;
      }>;
      const statsRow = db
        .prepare('SELECT COUNT(*) AS c, ROUND(AVG(rating), 1) AS avg_r FROM product_reviews WHERE product_id = ?')
        .get(Number(pRow.id)) as { c: number; avg_r: number | null };

      productRecord = {
        sku: String(pRow.sku),
        slug: String(pRow.slug),
        title: String(pRow.title),
        subtitle: String(pRow.subtitle || ''),
        description: String(pRow.description),
        fabric_spec: String(pRow.fabric_spec),
        price: Number(pRow.price),
        primary_image: String(pRow.primary_image),
        gallery,
        stock_qty: Number(pRow.stock_qty),
        preorder_allowed: Boolean(pRow.preorder_allowed),
        seo_title: String(pRow.seo_title || ''),
        seo_description: String(pRow.seo_description || ''),
        seo_keywords: String(pRow.seo_keywords || ''),
        review_count: Number(statsRow?.c || 0),
        average_rating: Number(statsRow?.avg_r || 0),
        reviews: reviewRows,
      };
    }
  }

  let categoryRecord: {
    slug: string;
    name_en: string;
    name_no: string;
    name_it: string;
    name_vn: string;
  } | null = null;
  if (parsed.view === 'catalog' && parsed.category && parsed.category !== 'all') {
    const cRow = db
      .prepare('SELECT slug, name_en, name_no, name_it, name_vn FROM categories WHERE slug = ? LIMIT 1')
      .get(parsed.category) as Record<string, unknown> | undefined;
    if (cRow) {
      categoryRecord = {
        slug: String(cRow.slug),
        name_en: String(cRow.name_en),
        name_no: String(cRow.name_no),
        name_it: String(cRow.name_it),
        name_vn: String(cRow.name_vn),
      };
    }
  }

  const origin = resolveRequestOrigin(req);
  const seo = buildSeoMetadata({
    view: parsed.view,
    region,
    category: parsed.category,
    categoryRecord,
    product: productRecord,
    slug: parsed.view === 'info' || parsed.view === 'article' ? parsed.slug || parsed.infoPage || parsed.articleSlug : undefined,
    origin,
  });

  const htmlLang = rc === 'no' ? 'nb' : rc === 'vn' ? 'vi' : rc;
  return applySeoMetadataToHtml(html, seo, { htmlLang });
}

function resolvePrerenderedHtmlPath(distDir: string, requestPath: string): string | null {
  const clean = (requestPath.split('?')[0] || '/').replace(/\/+$/, '') || '/';
  const candidates =
    clean === '/'
      ? [path.join(distDir, 'index.html')]
      : [
          path.join(distDir, clean.replace(/^\//, ''), 'index.html'),
          path.join(distDir, `${clean.replace(/^\//, '')}.html`),
        ];
  for (const candidate of candidates) {
    const resolved = path.resolve(candidate);
    if (!resolved.startsWith(path.resolve(distDir) + path.sep) && resolved !== path.resolve(distDir, 'index.html')) {
      continue;
    }
    if (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) return resolved;
  }
  return null;
}

app.get('/robots.txt', (req, res) => {
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.send(buildRobotsTxt(resolveRequestOrigin(req)));
});

app.get('/sitemap.xml', (req, res) => {
  const categories = db
    .prepare('SELECT slug FROM categories WHERE active = 1 ORDER BY sort_order ASC, id ASC')
    .all() as Array<{ slug: string }>;
  const products = db
    .prepare(
      `SELECT p.slug, p.primary_image, pl.title
       FROM products p
       LEFT JOIN product_localizations pl ON pl.product_id = p.id AND pl.region_code = 'en'
       WHERE p.active = 1
       ORDER BY p.id ASC`
    )
    .all() as Array<{ slug: string; primary_image: string; title: string | null }>;
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.send(
    buildSitemapXml({
      origin: resolveRequestOrigin(req),
      regions: ['en', 'no', 'it', 'vn'],
      categories,
      products: products.map((p) => ({
        slug: p.slug,
        primary_image: p.primary_image,
        title: p.title || undefined,
      })),
    })
  );
});

// ---------------------------------------------------------------------------
// VITE MIDDLEWARE & STATIC PRODUCTION SERVING
// ---------------------------------------------------------------------------

async function processAbandonedCartReminders(): Promise<void> {
  const firstDelayHours = Number(process.env.ABANDONED_CART_FIRST_HOURS || 4);
  const followDelayHours = Number(process.env.ABANDONED_CART_FOLLOW_HOURS || 24);

  type CartRow = {
    id: number;
    session_id: string;
    email: string | null;
    customer_name: string;
    region_code: RegionCode;
    items_json: string;
    subtotal: number;
    item_count: number;
    checkout_url: string;
    reminder_stage: number;
  };

  const candidates = db
    .prepare(
      `SELECT id, session_id, email, customer_name, region_code, items_json, subtotal, item_count,
              checkout_url, reminder_stage
       FROM abandoned_carts
       WHERE status = 'active'
         AND email IS NOT NULL
         AND email != ''
         AND item_count > 0
         AND reminder_stage < 2
         AND (
           (reminder_stage = 0 AND datetime(updated_at) <= datetime('now', ?))
           OR
           (reminder_stage = 1 AND datetime(COALESCE(last_reminder_at, updated_at)) <= datetime('now', ?))
         )
       ORDER BY updated_at ASC
       LIMIT 40`
    )
    .all(`-${Math.max(1, firstDelayHours)} hours`, `-${Math.max(2, followDelayHours)} hours`) as CartRow[];

  for (const cart of candidates) {
    const stage = (cart.reminder_stage + 1) as 1 | 2;
    let items: Array<{
      title: string;
      image?: string;
      quantity: number;
      unitPrice: number;
      sku?: string;
    }> = [];
    try {
      items = JSON.parse(cart.items_json || '[]');
    } catch {
      items = [];
    }
    if (!items.length || !cart.email) continue;

    const result = await dispatchAbandonedCartEmail({
      recipientEmail: cart.email,
      customerName: cart.customer_name,
      regionCode: parseRegion(cart.region_code),
      items,
      subtotal: cart.subtotal,
      checkoutUrl: cart.checkout_url || 'https://montenapoleone1974.com/en/checkout',
      stage,
    });

    if (result.status === 'error') continue;

    db.prepare(
      `UPDATE abandoned_carts
       SET reminder_stage = ?, last_reminder_at = datetime('now'),
           status = CASE WHEN ? >= 2 THEN 'reminded' ELSE status END
       WHERE id = ?`
    ).run(stage, stage, cart.id);
  }
}

async function startServer() {
  const PORT = 3000;
  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    const spaShellPath = path.join(distDir, '__spa_shell.html');
    app.use(express.static(distDir, { index: false }));
    app.get('*', (req, res) => {
      // Prefer build-time prerendered HTML (crawlable body). Re-apply SEO so
      // Product AggregateRating / offers stay current without a rebuild.
      const prerendered = resolvePrerenderedHtmlPath(distDir, req.path || '/');
      if (prerendered) {
        const rawHtml = fs.readFileSync(prerendered, 'utf-8');
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.send(injectSeoIntoHtml(rawHtml, req));
        return;
      }
      const shellPath = fs.existsSync(spaShellPath) ? spaShellPath : path.join(distDir, 'index.html');
      const rawHtml = fs.readFileSync(shellPath, 'utf-8');
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.send(injectSeoIntoHtml(rawHtml, req));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });

    app.use(async (req, res, next) => {
      if (
        req.method !== 'GET' ||
        req.path.startsWith('/api') ||
        req.path.startsWith('/uploads') ||
        req.path.startsWith('/assets') ||
        req.path.startsWith('/src/') ||
        req.path.startsWith('/@') ||
        req.path.startsWith('/node_modules/') ||
        path.extname(req.path)
      ) {
        next();
        return;
      }
      const accept = String(req.headers.accept || '');
      if (accept && !accept.includes('text/html') && !accept.includes('*/*')) {
        next();
        return;
      }
      try {
        const rawTemplate = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf-8');
        const transformed = await vite.transformIndexHtml(req.originalUrl, rawTemplate);
        const enriched = injectSeoIntoHtml(transformed, req);
        res.status(200).setHeader('Content-Type', 'text/html; charset=utf-8').send(enriched);
      } catch (err) {
        next(err);
      }
    });

    app.use(vite.middlewares);
  }

  const httpServer = http.createServer(app);
  const liveWss = new WebSocketServer({ noServer: true });

  httpServer.on('upgrade', (req, socket, head) => {
    try {
      const reqUrl = new URL(req.url || '/', 'http://localhost');
      if (reqUrl.pathname === '/api/ai/live') {
        liveWss.handleUpgrade(req, socket, head, (ws) => {
          liveWss.emit('connection', ws, req);
        });
      }
    } catch {
      // ignore non-live upgrades
    }
  });

  liveWss.on('connection', async (clientWs, req) => {
    const reqUrl = new URL(req.url || '/', 'http://localhost');
    const regionCode = parseRegion(reqUrl.searchParams.get('region'));
    const aiSettings = getAiSettingsInternal();
    const geminiKey = (aiSettings.geminiApiKey || getResolvedSecret('GEMINI_API_KEY') || '').trim();

    if (!aiSettings.enabled) {
      clientWs.send(JSON.stringify({ error: 'AI Concierge is disabled by administration.' }));
      clientWs.close(1008);
      return;
    }
    if (!geminiKey) {
      clientWs.send(
        JSON.stringify({
          error: 'No GEMINI_API_KEY configured for Gemini Live Voice streaming.',
          code: 'NO_GEMINI_KEY',
        })
      );
      clientWs.close(1008);
      return;
    }

    const region = getRegionByCode(regionCode);
    const languageName =
      regionCode === 'no' ? 'Norwegian' : regionCode === 'it' ? 'Italian' : regionCode === 'vn' ? 'Vietnamese' : 'English';
    const liveProducts = db
      .prepare(
        `SELECT p.slug, p.sku, pl.title, pl.price, pl.stock_qty, p.fabric_spec
         FROM products p
         JOIN product_localizations pl ON pl.product_id = p.id AND pl.region_code = ?
         WHERE p.active = 1
         ORDER BY p.is_featured DESC, p.id ASC
         LIMIT 24`
      )
      .all(regionCode) as Array<Record<string, unknown>>;

    const liveCatalogLine = liveProducts
      .map((p) => `${p.title} (slug:${p.slug}, ${p.price} ${region?.currency_code || 'USD'}, ${p.fabric_spec})`)
      .join('; ');

    const storefrontActionTool: FunctionDeclaration = {
      name: 'executeStorefrontAction',
      description:
        'Navigates or performs a storefront shopping action for the customer during the voice conversation.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          type: {
            type: Type.STRING,
            description:
              'One of: open_product, add_to_cart, apply_coupon, open_checkout, open_category, open_b2b, open_about, switch_region',
          },
          productSlug: { type: Type.STRING },
          size: { type: Type.STRING },
          fit: { type: Type.STRING },
          categorySlug: { type: Type.STRING },
          regionCode: { type: Type.STRING },
          couponCode: { type: Type.STRING },
        },
        required: ['type'],
      },
    };

    let session: Awaited<ReturnType<GoogleGenAI['live']['connect']>> | null = null;
    try {
      const ai = new GoogleGenAI({
        apiKey: geminiKey,
        apiVersion: 'v1beta',
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      });

      session = await ai.live.connect({
        model: 'gemini-3.8-live',
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Charon' } },
          },
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          tools: [{ functionDeclarations: [storefrontActionTool] }],
          systemInstruction: `You are the warm, human master tailor speaking live with a boutique client at MONTE NAPOLEONE 1974 (Treviso, Italy & Oslo showroom).
Speak naturally, warmly, and concisely in ${languageName}, like a real bespoke shirt tailor on a friendly voice call.
Active region: ${region?.name || 'International'} (${region?.currency_code || 'USD'}).
Every shirt includes free bespoke sleeve & shirt length adjustments (+/- 4 cm). Chest, shoulder, waist, and hip/bottom hem can also be tailor-made, but those alterations cost extra. Never say that only sleeve length and shirt length can be tailored.
Catalog highlights: ${liveCatalogLine}.
When the customer confirms they want to view a shirt, add a shirt to their bag, apply MONTE10 for 10% off first order, or open checkout, call executeStorefrontAction immediately while speaking naturally.`,
        },
        callbacks: {
          onmessage: (message: LiveServerMessage) => {
            if (clientWs.readyState !== 1) return;
            const content = message.serverContent;
            if (content?.inputTranscription?.text) {
              clientWs.send(JSON.stringify({ inputTranscript: content.inputTranscription.text }));
            }
            if (content?.outputTranscription?.text) {
              clientWs.send(JSON.stringify({ outputTranscript: content.outputTranscription.text }));
            }
            for (const part of content?.modelTurn?.parts ?? []) {
              if (part.inlineData?.data) {
                clientWs.send(JSON.stringify({ audio: part.inlineData.data }));
              }
            }
            if (content?.interrupted) {
              clientWs.send(JSON.stringify({ interrupted: true }));
            }
            if (content?.turnComplete) {
              clientWs.send(JSON.stringify({ turnComplete: true }));
            }
            for (const call of message.toolCall?.functionCalls ?? []) {
              if (call.name === 'executeStorefrontAction' && call.args) {
                clientWs.send(JSON.stringify({ agentAction: call.args }));
                session?.sendToolResponse({
                  functionResponses: [
                    {
                      id: call.id,
                      name: call.name,
                      response: { ok: true },
                    },
                  ],
                });
              }
            }
          },
          onerror: (err: unknown) => {
            if (clientWs.readyState === 1) {
              clientWs.send(
                JSON.stringify({
                  error: err instanceof Error ? err.message : 'Live voice stream interrupted.',
                })
              );
            }
          },
          onclose: () => {
            if (clientWs.readyState === 1) {
              clientWs.close();
            }
          },
        },
      });

      if (clientWs.readyState === 1) {
        clientWs.send(JSON.stringify({ ready: true }));
      }
    } catch (err) {
      if (clientWs.readyState === 1) {
        clientWs.send(
          JSON.stringify({
            error: err instanceof Error ? err.message : 'Failed to start Gemini Live voice session.',
          })
        );
        clientWs.close(1011);
      }
      return;
    }

    clientWs.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as { audio?: string; text?: string };
        if (msg.audio && session) {
          session.sendRealtimeInput({
            audio: { data: msg.audio, mimeType: 'audio/pcm;rate=16000' },
          });
        } else if (msg.text && session) {
          session.sendRealtimeInput({ text: msg.text });
        }
      } catch {
        // ignore malformed frames
      }
    });

    clientWs.on('close', () => {
      try {
        session?.close();
      } catch {
        // ignore
      }
      session = null;
    });
  });

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Monte Napoleone 1974 server listening on http://localhost:${PORT}`);
  });

  // Abandoned cart reminders: first email ~4h after last cart activity, follow-up ~24h later
  const runCartJob = () => {
    processAbandonedCartReminders().catch((err) => {
      console.error('[abandoned-cart]', err instanceof Error ? err.message : err);
    });
  };
  setTimeout(runCartJob, 20_000);
  setInterval(runCartJob, 15 * 60 * 1000);
}

startServer();

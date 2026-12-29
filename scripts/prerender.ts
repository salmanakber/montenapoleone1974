/**
 * Post-Vite build prerender: writes SEO-complete HTML shells into dist/
 * for every public storefront route (regions × pages × products × categories).
 *
 * Run via: npm run build  →  vite build && tsx scripts/prerender.ts
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import Database from 'better-sqlite3';
import {
  buildRobotsTxt,
  buildSeoMetadata,
  buildSitemapXml,
  buildStorefrontPath,
  type StorefrontView,
} from '../src/utils/seo.ts';
import { applySeoMetadataToHtml, escapeHtmlText } from '../src/utils/seoHtml.ts';
import { ARTICLE_SLUGS, getArticleContent } from '../src/content/articles.ts';
import { INFO_PAGE_SLUGS, getInfoPageContent } from '../src/content/infoPages.ts';
import type { RegionCode } from '../src/types.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const REGIONS: RegionCode[] = ['en', 'no', 'it', 'vn'];
const ORIGIN = (process.env.APP_URL || process.env.PRERENDER_ORIGIN || 'https://montenapoleone1974.com')
  .trim()
  .replace(/\/+$/, '');

type RegionRow = {
  code: RegionCode;
  name: string;
  currency_code: string;
  warehouse_name: string;
};

type ProductReviewRow = {
  customer_name: string;
  rating: number;
  title: string;
  comment: string;
  created_at: string;
};

type ProductRow = {
  id: number;
  sku: string;
  slug: string;
  fabric_spec: string;
  primary_image: string;
  gallery_json: string;
  preorder_allowed: number;
  title: string;
  subtitle: string;
  description: string;
  price: number;
  stock_qty: number;
  seo_title: string;
  seo_description: string;
  seo_keywords: string;
  review_count?: number;
  average_rating?: number;
  reviews?: ProductReviewRow[];
};

type CategoryRow = {
  slug: string;
  name_en: string;
  name_no: string;
  name_it: string;
  name_vn: string;
};

function ensureDir(dir: string) {
  fs.mkdirSync(dir, { recursive: true });
}

function routeToFile(routePath: string): string {
  const clean = routePath.replace(/\/+$/, '') || '/';
  if (clean === '/') return path.join(DIST, 'index.html');
  return path.join(DIST, clean.replace(/^\//, ''), 'index.html');
}

function htmlLang(rc: RegionCode): string {
  return rc === 'no' ? 'nb' : rc === 'vn' ? 'vi' : rc;
}

function regionName(rc: RegionCode, row?: RegionRow | null): string {
  if (row?.name) return row.name;
  return rc === 'no' ? 'Norway' : rc === 'it' ? 'Italy' : rc === 'vn' ? 'Vietnam' : 'International';
}

function categoryName(cat: CategoryRow, rc: RegionCode): string {
  if (rc === 'no') return cat.name_no || cat.name_en;
  if (rc === 'it') return cat.name_it || cat.name_en;
  if (rc === 'vn') return cat.name_vn || cat.name_en;
  return cat.name_en;
}

function wrapBody(opts: {
  h1: string;
  lead?: string;
  paragraphs?: string[];
  headings?: Array<{ heading: string; text?: string }>;
  links?: Array<{ href: string; label: string }>;
  image?: string;
  imageAlt?: string;
}): string {
  const paras = (opts.paragraphs || [])
    .filter(Boolean)
    .map((p) => `<p>${escapeHtmlText(p)}</p>`)
    .join('\n');
  const sections = (opts.headings || [])
    .map(
      (s) =>
        `<section><h2>${escapeHtmlText(s.heading)}</h2>${
          s.text ? `<p>${escapeHtmlText(s.text)}</p>` : ''
        }</section>`
    )
    .join('\n');
  const nav = (opts.links || [])
    .map((l) => `<li><a href="${escapeHtmlText(l.href)}">${escapeHtmlText(l.label)}</a></li>`)
    .join('\n');
  const img = opts.image
    ? `<img src="${escapeHtmlText(opts.image)}" alt="${escapeHtmlText(opts.imageAlt || opts.h1)}" width="800" height="1000" />`
    : '';
  return `<main data-prerender="1">
  <header>
    <p><a href="/">Monte Napoleone 1974</a></p>
    <h1>${escapeHtmlText(opts.h1)}</h1>
    ${opts.lead ? `<p>${escapeHtmlText(opts.lead)}</p>` : ''}
  </header>
  ${img}
  ${paras}
  ${sections}
  ${nav ? `<nav><ul>${nav}</ul></nav>` : ''}
</main>`;
}

function writePage(routePath: string, html: string) {
  const file = routeToFile(routePath);
  ensureDir(path.dirname(file));
  // Keep Vite's root index.html as the SPA shell; write enriched copy beside routes.
  // For `/` we overwrite dist/index.html with EN home SEO + body (assets paths stay intact).
  fs.writeFileSync(file, html, 'utf8');
}

function findDbPath(): string | null {
  const candidates = [
    path.join(ROOT, 'data', 'montenapoleone.db'),
    path.join(ROOT, 'montenapoleone.db'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

function main() {
  if (!fs.existsSync(DIST)) {
    throw new Error(`dist/ not found at ${DIST}. Run vite build first.`);
  }
  const templatePath = path.join(DIST, 'index.html');
  const spaShellPath = path.join(DIST, '__spa_shell.html');
  if (!fs.existsSync(templatePath) && !fs.existsSync(spaShellPath)) {
    throw new Error('dist/index.html missing after vite build.');
  }
  // Prefer the pristine SPA shell; never reuse a previously prerendered index as the template.
  let template = fs.existsSync(spaShellPath)
    ? fs.readFileSync(spaShellPath, 'utf8')
    : fs.readFileSync(templatePath, 'utf8');
  // Greedy match to the </div> immediately before the app module script (handles nested prerender markup).
  template = template.replace(
    /<div id="root">[\s\S]*<\/div>\s*(?=<script\b)/,
    '<div id="root"></div>\n    '
  );
  if (!template.includes('<div id="root"></div>')) {
    throw new Error('Could not normalize empty #root in HTML template.');
  }
  fs.writeFileSync(spaShellPath, template, 'utf8');

  const dbPath = findDbPath();
  let regionsMap = new Map<RegionCode, RegionRow>();
  let products: ProductRow[] = [];
  let categories: CategoryRow[] = [];

  /** productId → region → row */
  const productsByRegion = new Map<RegionCode, Map<number, ProductRow>>();
  for (const rc of REGIONS) productsByRegion.set(rc, new Map());

  if (dbPath) {
    const db = new Database(dbPath, { readonly: true });
    try {
      const regionRows = db
        .prepare(
          `SELECT code, name, currency_code, warehouse_name FROM regions ORDER BY
           CASE code WHEN 'en' THEN 1 WHEN 'no' THEN 2 WHEN 'it' THEN 3 ELSE 4 END`
        )
        .all() as RegionRow[];
      for (const r of regionRows) regionsMap.set(r.code, r);

      products = db
        .prepare(
          `SELECT p.id, p.sku, p.slug, p.fabric_spec, p.primary_image, p.gallery_json, p.preorder_allowed,
                  pl.title, pl.subtitle, pl.description, pl.price, pl.stock_qty,
                  COALESCE(pl.seo_title,'') AS seo_title,
                  COALESCE(pl.seo_description,'') AS seo_description,
                  COALESCE(pl.seo_keywords,'') AS seo_keywords
           FROM products p
           JOIN product_localizations pl ON pl.product_id = p.id AND pl.region_code = 'en'
           WHERE p.active = 1
           ORDER BY p.id ASC`
        )
        .all() as ProductRow[];

      for (const rc of REGIONS) {
        const rows = db
          .prepare(
            `SELECT p.id, p.sku, p.slug, p.fabric_spec, p.primary_image, p.gallery_json, p.preorder_allowed,
                    pl.title, pl.subtitle, pl.description, pl.price, pl.stock_qty,
                    COALESCE(pl.seo_title,'') AS seo_title,
                    COALESCE(pl.seo_description,'') AS seo_description,
                    COALESCE(pl.seo_keywords,'') AS seo_keywords
             FROM products p
             JOIN product_localizations pl ON pl.product_id = p.id AND pl.region_code = ?
             WHERE p.active = 1`
          )
          .all(rc) as ProductRow[];
        const map = productsByRegion.get(rc)!;
        for (const row of rows) map.set(row.id, row);
      }

      categories = db
        .prepare(
          `SELECT slug, name_en, name_no, name_it, name_vn
           FROM categories WHERE active = 1 ORDER BY sort_order ASC, id ASC`
        )
        .all() as CategoryRow[];

      const reviewStats = db
        .prepare(
          `SELECT product_id, COUNT(*) AS review_count, ROUND(AVG(rating), 1) AS average_rating
           FROM product_reviews
           GROUP BY product_id`
        )
        .all() as Array<{ product_id: number; review_count: number; average_rating: number }>;
      const reviewStatsMap = new Map<number, { review_count: number; average_rating: number }>();
      for (const rs of reviewStats) {
        reviewStatsMap.set(Number(rs.product_id), {
          review_count: Number(rs.review_count || 0),
          average_rating: Number(rs.average_rating || 0),
        });
      }

      const reviewRows = db
        .prepare(
          `SELECT product_id, customer_name, rating, title, comment, created_at
           FROM product_reviews
           ORDER BY id DESC`
        )
        .all() as Array<ProductReviewRow & { product_id: number }>;
      const reviewsByProduct = new Map<number, ProductReviewRow[]>();
      for (const row of reviewRows) {
        const pid = Number(row.product_id);
        const list = reviewsByProduct.get(pid) || [];
        if (list.length >= 8) continue;
        list.push({
          customer_name: row.customer_name,
          rating: Number(row.rating),
          title: row.title,
          comment: row.comment,
          created_at: row.created_at,
        });
        reviewsByProduct.set(pid, list);
      }

      const attachReviews = (row: ProductRow): ProductRow => {
        const stats = reviewStatsMap.get(row.id);
        return {
          ...row,
          review_count: stats?.review_count || 0,
          average_rating: stats?.average_rating || 0,
          reviews: reviewsByProduct.get(row.id) || [],
        };
      };
      products = products.map(attachReviews);
      for (const rc of REGIONS) {
        const map = productsByRegion.get(rc)!;
        for (const [id, row] of map.entries()) {
          map.set(id, attachReviews(row));
        }
      }
    } finally {
      db.close();
    }
    const ratedCount = products.filter((p) => (p.review_count || 0) > 0).length;
    console.log(
      `[prerender] DB ${dbPath} · ${products.length} products · ${categories.length} categories · ${ratedCount} with ratings`
    );
  } else {
    console.warn('[prerender] No SQLite DB found — prerendering static pages only (no product URLs).');
  }

  let written = 0;

  const emit = (params: {
    region: RegionCode;
    view: StorefrontView;
    category?: string;
    slug?: string | null;
    categoryRecord?: CategoryRow | null;
    product?: ProductRow | null;
    bodyHtml: string;
  }) => {
    const region = regionsMap.get(params.region) || {
      code: params.region,
      name: regionName(params.region),
      currency_code: params.region === 'no' ? 'NOK' : params.region === 'vn' ? 'VND' : params.region === 'it' ? 'EUR' : 'USD',
      warehouse_name: 'Treviso Global Hub',
    };

    let gallery: string[] = [];
    if (params.product?.gallery_json) {
      try {
        gallery = JSON.parse(params.product.gallery_json);
      } catch {
        gallery = [];
      }
    }

    const seo = buildSeoMetadata({
      view: params.view,
      region,
      category: params.category,
      categoryRecord: params.categoryRecord || null,
      product: params.product
        ? {
            sku: params.product.sku,
            slug: params.product.slug,
            title: params.product.title,
            subtitle: params.product.subtitle,
            description: params.product.description,
            fabric_spec: params.product.fabric_spec,
            price: params.product.price,
            primary_image: params.product.primary_image,
            gallery,
            stock_qty: params.product.stock_qty,
            preorder_allowed: Boolean(params.product.preorder_allowed),
            seo_title: params.product.seo_title,
            seo_description: params.product.seo_description,
            seo_keywords: params.product.seo_keywords,
            review_count: params.product.review_count || 0,
            average_rating: params.product.average_rating || 0,
            reviews: params.product.reviews || [],
          }
        : null,
      slug: params.slug,
      origin: ORIGIN,
    });

    const routePath = buildStorefrontPath({
      regionCode: params.region,
      view: params.view,
      category: params.category,
      slug: params.slug,
    });

    const html = applySeoMetadataToHtml(template, seo, {
      htmlLang: htmlLang(params.region),
      bodyHtml: params.bodyHtml,
    });
    writePage(routePath, html);
    written += 1;
  };

  for (const rc of REGIONS) {
    const shopHref = buildStorefrontPath({ regionCode: rc, view: 'catalog' });
    const aboutHref = buildStorefrontPath({ regionCode: rc, view: 'about' });
    const b2bHref = buildStorefrontPath({ regionCode: rc, view: 'b2b' });

    // Home
    emit({
      region: rc,
      view: 'home',
      bodyHtml: wrapBody({
        h1: 'Monte Napoleone 1974',
        lead:
          'Bespoke Italian shirts tailored since 1974 in Treviso. Complimentary sleeve and shirt length, multi-currency pricing, and worldwide DHL Express.',
        links: [
          { href: shopHref, label: 'Shop shirts' },
          { href: aboutHref, label: 'About us' },
          { href: b2bHref, label: 'B2B / Corporate' },
          ...products.slice(0, 12).map((p) => ({
            href: buildStorefrontPath({ regionCode: rc, view: 'product', slug: p.slug }),
            label: p.title || p.sku,
          })),
        ],
      }),
    });

    // Catalog (all)
    emit({
      region: rc,
      view: 'catalog',
      category: 'all',
      bodyHtml: wrapBody({
        h1: 'Shop Italian shirts',
        lead: 'Browse linen, oxford, flannel and dress shirts with complimentary bespoke sleeve and shirt length.',
        links: [
          ...categories
            .filter((c) => c.slug && c.slug !== 'all' && c.slug !== 'b2b')
            .map((c) => ({
              href: buildStorefrontPath({ regionCode: rc, view: 'catalog', category: c.slug }),
              label: categoryName(c, rc),
            })),
          ...products.slice(0, 16).map((p) => ({
            href: buildStorefrontPath({ regionCode: rc, view: 'product', slug: p.slug }),
            label: p.title || p.sku,
          })),
        ],
      }),
    });

    // Category pages
    for (const cat of categories) {
      if (!cat.slug || cat.slug === 'all' || cat.slug === 'b2b') continue;
      const label = categoryName(cat, rc);
      emit({
        region: rc,
        view: 'catalog',
        category: cat.slug,
        categoryRecord: cat,
        bodyHtml: wrapBody({
          h1: label,
          lead: `${label} from Monte Napoleone 1974 — bespoke Italian shirting since 1974.`,
          links: [
            { href: shopHref, label: 'All shirts' },
            ...products.slice(0, 8).map((p) => ({
              href: buildStorefrontPath({ regionCode: rc, view: 'product', slug: p.slug }),
              label: p.title || p.sku,
            })),
          ],
        }),
      });
    }

    // Products (localized when available)
    for (const base of products) {
      const prod = productsByRegion.get(rc)?.get(base.id) || base;
      const desc = String(prod.description || '')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 600);
      const reviewCount = Number(prod.review_count || 0);
      const avgRating = Number(prod.average_rating || 0);
      const ratingLine =
        reviewCount > 0 && avgRating > 0
          ? `Customer rating: ${avgRating.toFixed(1)} out of 5 stars based on ${reviewCount} review${
              reviewCount === 1 ? '' : 's'
            }.`
          : undefined;
      const reviewParas = (prod.reviews || []).slice(0, 3).map((rev) => {
        const who = rev.customer_name || 'Verified customer';
        const title = rev.title ? `“${rev.title}” — ` : '';
        const body = String(rev.comment || '')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 280);
        return `${who}: ${rev.rating}/5. ${title}${body}`.trim();
      });
      emit({
        region: rc,
        view: 'product',
        slug: prod.slug,
        product: prod,
        bodyHtml: wrapBody({
          h1: prod.title || prod.sku,
          lead: [prod.subtitle || prod.fabric_spec || undefined, ratingLine].filter(Boolean).join(' ') || undefined,
          paragraphs: [desc, ...reviewParas].filter(Boolean),
          image: prod.primary_image || undefined,
          imageAlt: prod.title || prod.sku,
          links: [
            { href: shopHref, label: 'Back to shop' },
            { href: aboutHref, label: 'About Monte Napoleone 1974' },
          ],
        }),
      });
    }

    // About / B2B
    emit({
      region: rc,
      view: 'about',
      bodyHtml: wrapBody({
        h1: 'About Monte Napoleone 1974',
        lead:
          'Founded in Treviso, Italy in 1974. Exclusive shirting defined by timeless elegance, uncompromising quality, and complimentary bespoke sleeve and shirt length.',
        links: [
          { href: shopHref, label: 'Shop' },
          { href: b2bHref, label: 'Corporate / B2B' },
        ],
      }),
    });
    emit({
      region: rc,
      view: 'b2b',
      bodyHtml: wrapBody({
        h1: 'Corporate & B2B shirts',
        lead:
          'Logo-branded uniform shirts and corporate agreements for teams that wear shirts daily. Request a quotation from Monte Napoleone 1974.',
        links: [{ href: shopHref, label: 'Browse collection' }],
      }),
    });

    // Info pages
    for (const infoSlug of INFO_PAGE_SLUGS) {
      const page = getInfoPageContent(infoSlug, rc);
      emit({
        region: rc,
        view: 'info',
        slug: infoSlug,
        bodyHtml: wrapBody({
          h1: page.title,
          lead: page.lead,
          headings: page.sections.map((s) => ({
            heading: s.heading,
            text: [...(s.paragraphs || []), ...(s.bullets || [])].join(' '),
          })),
        }),
      });
    }

    // Articles
    for (const articleSlug of ARTICLE_SLUGS) {
      const article = getArticleContent(articleSlug, rc);
      emit({
        region: rc,
        view: 'article',
        slug: articleSlug,
        bodyHtml: wrapBody({
          h1: article.title,
          lead: article.lead,
          image: article.heroImage,
          imageAlt: article.title,
          headings: article.sections.map((s) => ({
            heading: s.heading,
            text: s.paragraphs.join(' '),
          })),
        }),
      });
    }
  }

  // Sitemap + robots into dist (also still served dynamically by Express)
  const sitemap = buildSitemapXml({
    origin: ORIGIN,
    regions: REGIONS,
    categories,
    products: products.map((p) => ({
      slug: p.slug,
      primary_image: p.primary_image,
      title: p.title,
    })),
  });
  fs.writeFileSync(path.join(DIST, 'sitemap.xml'), sitemap, 'utf8');
  fs.writeFileSync(path.join(DIST, 'robots.txt'), buildRobotsTxt(ORIGIN), 'utf8');

  console.log(`[prerender] Wrote ${written} HTML routes + sitemap.xml + robots.txt → ${DIST}`);
}

main();

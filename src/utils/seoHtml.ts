import type { SeoMetadataResult } from './seo.ts';

export function escapeHtmlAttr(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function escapeHtmlText(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/** Inject title/meta/OG/JSON-LD from buildSeoMetadata into an index.html template. */
export function applySeoMetadataToHtml(
  html: string,
  seo: SeoMetadataResult,
  opts?: { htmlLang?: string; bodyHtml?: string }
): string {
  const htmlLang = opts?.htmlLang || 'en';
  const hreflangTags = seo.hreflangs
    .map(
      (h) =>
        `<link rel="alternate" hreflang="${escapeHtmlAttr(h.hreflang)}" href="${escapeHtmlAttr(h.href)}" />`
    )
    .join('\n    ');

  const productOpenGraphTags = seo.productMeta
    ? `\n    <meta property="product:price:amount" content="${escapeHtmlAttr(String(seo.productMeta.priceAmount))}" />` +
      `\n    <meta property="product:price:currency" content="${escapeHtmlAttr(seo.productMeta.priceCurrency)}" />` +
      `\n    <meta property="product:availability" content="${escapeHtmlAttr(seo.productMeta.availability)}" />` +
      `\n    <meta property="product:retailer_item_id" content="${escapeHtmlAttr(seo.productMeta.retailerItemId)}" />`
    : '';

  let out = html;
  out = out.replace(/<html lang="[^"]*">/, `<html lang="${htmlLang}">`);
  out = out.replace(/<title>[\s\S]*?<\/title>/, `<title>${escapeHtmlAttr(seo.title)}</title>`);
  out = out.replace(
    /<meta name="description" content="[^"]*"\s*\/?>/,
    `<meta name="description" content="${escapeHtmlAttr(seo.description)}" />`
  );
  if (out.includes('<meta name="keywords"')) {
    out = out.replace(
      /<meta name="keywords" content="[^"]*"\s*\/?>/,
      `<meta name="keywords" content="${escapeHtmlAttr(seo.keywords)}" />`
    );
  }
  out = out.replace(
    /<meta name="robots" content="[^"]*"\s*\/?>/,
    `<meta name="robots" content="${escapeHtmlAttr(seo.robots)}" />`
  );
  out = out.replace(
    /<link rel="canonical" href="[^"]*"\s*\/?>/,
    `<link rel="canonical" href="${escapeHtmlAttr(seo.canonicalUrl)}" />`
  );
  out = out.replace(
    /<meta property="og:title" content="[^"]*"\s*\/?>/,
    `<meta property="og:title" content="${escapeHtmlAttr(seo.title)}" />`
  );
  out = out.replace(
    /<meta property="og:description" content="[^"]*"\s*\/?>/,
    `<meta property="og:description" content="${escapeHtmlAttr(seo.description)}" />`
  );
  out = out.replace(
    /<meta property="og:type" content="[^"]*"\s*\/?>/,
    `<meta property="og:type" content="${escapeHtmlAttr(seo.ogType)}" />\n    <meta property="og:site_name" content="${escapeHtmlAttr(seo.ogSiteName)}" />\n    <meta property="og:locale" content="${escapeHtmlAttr(seo.ogLocale)}" />\n    <meta property="og:url" content="${escapeHtmlAttr(seo.canonicalUrl)}" />\n    <meta property="og:image" content="${escapeHtmlAttr(seo.ogImage)}" />\n    <meta property="og:image:alt" content="${escapeHtmlAttr(seo.ogImageAlt)}" />${productOpenGraphTags}${hreflangTags ? `\n    ${hreflangTags}` : ''}`
  );
  out = out.replace(
    /<meta name="twitter:title" content="[^"]*"\s*\/?>/,
    `<meta name="twitter:title" content="${escapeHtmlAttr(seo.title)}" />`
  );
  out = out.replace(
    /<meta name="twitter:description" content="[^"]*"\s*\/?>/,
    `<meta name="twitter:description" content="${escapeHtmlAttr(seo.description)}" />`
  );
  out = out.replace(
    /<meta name="twitter:image" content="[^"]*"\s*\/?>/,
    `<meta name="twitter:image" content="${escapeHtmlAttr(seo.ogImage)}" />`
  );
  out = out.replace(
    /<script id="mn-structured-data" type="application\/ld\+json">[\s\S]*?<\/script>/,
    `<script id="mn-structured-data" type="application/ld+json">${JSON.stringify(seo.jsonLd).replace(/</g, '\\u003c')}</script>`
  );

  // Drop leftover template duplicates after we inject the canonical OG block above.
  const seen = { ogImage: 0, ogSiteName: 0, twImage: 0 };
  out = out.replace(
    /\n?\s*<meta property="og:image" content="[^"]*"\s*\/?>/g,
    (match) => (++seen.ogImage === 1 ? match : '')
  );
  out = out.replace(
    /\n?\s*<meta property="og:site_name" content="[^"]*"\s*\/?>/g,
    (match) => (++seen.ogSiteName === 1 ? match : '')
  );
  out = out.replace(
    /\n?\s*<meta name="twitter:image" content="[^"]*"\s*\/?>/g,
    (match) => (++seen.twImage === 1 ? match : '')
  );

  if (opts?.bodyHtml) {
    if (out.includes('<div id="root"></div>')) {
      out = out.replace('<div id="root"></div>', `<div id="root">${opts.bodyHtml}</div>`);
    } else {
      out = out.replace(
        /<div id="root">[\s\S]*<\/div>\s*(?=<script\b)/,
        `<div id="root">${opts.bodyHtml}</div>\n    `
      );
    }
  }

  return out;
}

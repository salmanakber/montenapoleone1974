import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import { db, UPLOADS_DIR } from './db.ts';
import { isProductVideoUrl } from '../src/utils/productGallery.ts';

const MAX_EDGE = 2400;
const JPEG_QUALITY = 88;
const JPEG_BPP_BUDGET = 0.38;
const JPEG_HEAVY_BYTES = 900 * 1024;
const PUBLIC_UPLOADS_DIR = path.resolve(process.cwd(), 'public', 'uploads');
const PUBLIC_MEDIA_DIR = path.resolve(process.cwd(), 'public', 'media');
const DIST_MEDIA_DIR = path.resolve(process.cwd(), 'dist', 'media');
const SRC_ASSETS_DIR = path.resolve(process.cwd(), 'src', 'assets');

export interface ImageOptimizeStatus {
  url: string;
  needsOptimize: boolean;
  skipReason: string | null;
  bytes: number | null;
  width: number | null;
  height: number | null;
  format: string | null;
}

export interface ImageOptimizeResult {
  url: string;
  optimizedUrl: string;
  skipped: boolean;
  reason: string | null;
  originalBytes: number | null;
  optimizedBytes: number | null;
  savedBytes: number;
}

function stripQuery(url: string): string {
  return String(url || '').split('?')[0].trim();
}

function isInside(root: string, candidate: string): boolean {
  const resolvedRoot = path.resolve(root);
  const resolvedCandidate = path.resolve(candidate);
  return resolvedCandidate === resolvedRoot || resolvedCandidate.startsWith(resolvedRoot + path.sep);
}

function firstExisting(candidates: string[]): string | null {
  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }
  return null;
}

export function resolveLocalImagePath(url: string): string | null {
  const clean = stripQuery(url);
  if (!clean || clean.includes('\0') || clean.includes('..')) return null;
  if (/^https?:\/\//i.test(clean) || clean.startsWith('data:')) return null;

  if (clean.startsWith('/uploads/')) {
    const rel = clean.slice('/uploads/'.length);
    const base = path.basename(rel);
    return firstExisting(
      [
        path.resolve(UPLOADS_DIR, rel),
        path.resolve(PUBLIC_UPLOADS_DIR, rel),
        path.resolve(PUBLIC_MEDIA_DIR, 'articles', rel.replace(/^articles\//, '')),
        path.resolve(PUBLIC_MEDIA_DIR, 'fabric-closeups', base),
        path.resolve(DIST_MEDIA_DIR, 'articles', rel.replace(/^articles\//, '')),
        path.resolve(DIST_MEDIA_DIR, 'fabric-closeups', base),
      ].filter((p) =>
        isInside(UPLOADS_DIR, p) ||
        isInside(PUBLIC_UPLOADS_DIR, p) ||
        isInside(PUBLIC_MEDIA_DIR, p) ||
        isInside(DIST_MEDIA_DIR, p)
      )
    );
  }

  if (clean.startsWith('/media/')) {
    const rel = clean.slice('/media/'.length);
    return firstExisting(
      [path.resolve(PUBLIC_MEDIA_DIR, rel), path.resolve(DIST_MEDIA_DIR, rel)].filter(
        (p) => isInside(PUBLIC_MEDIA_DIR, p) || isInside(DIST_MEDIA_DIR, p)
      )
    );
  }

  if (clean.startsWith('/src/assets/')) {
    const rel = clean.slice('/src/assets/'.length);
    const candidate = path.resolve(SRC_ASSETS_DIR, rel);
    return isInside(SRC_ASSETS_DIR, candidate) ? firstExisting([candidate]) : null;
  }

  return null;
}

async function inspectImage(filePath: string) {
  const stat = fs.statSync(filePath);
  const meta = await sharp(filePath, { failOn: 'none', animated: true }).metadata();
  return {
    bytes: stat.size,
    width: meta.width || 0,
    height: meta.height || 0,
    format: String(meta.format || ''),
    hasAlpha: Boolean(meta.hasAlpha),
    pages: meta.pages || 1,
  };
}

function needsOptimizeFromInspect(info: {
  bytes: number;
  width: number;
  height: number;
  format: string;
  pages: number;
}): { needs: boolean; reason: string | null } {
  if (info.pages > 1) return { needs: false, reason: 'Animated images are left unchanged.' };
  const maxEdge = Math.max(info.width, info.height);
  const format = info.format.toLowerCase();
  const pixels = Math.max(1, info.width * info.height);
  const bpp = info.bytes / pixels;
  if (['png', 'tiff', 'gif', 'bmp', 'heif', 'heic'].includes(format)) {
    return { needs: true, reason: null };
  }
  if (format === 'webp' && (info.bytes > 220 * 1024 || bpp >= JPEG_BPP_BUDGET)) {
    return { needs: true, reason: null };
  }
  if (maxEdge > MAX_EDGE && (info.bytes > 500 * 1024 || bpp >= 0.2)) {
    return { needs: true, reason: null };
  }
  if ((format === 'jpeg' || format === 'jpg') && (bpp >= JPEG_BPP_BUDGET || info.bytes >= JPEG_HEAVY_BYTES)) {
    return { needs: true, reason: null };
  }
  return { needs: false, reason: 'Already optimized.' };
}

export async function getImageOptimizeStatus(url: string): Promise<ImageOptimizeStatus> {
  const clean = stripQuery(url);
  if (!clean) {
    return {
      url: clean,
      needsOptimize: false,
      skipReason: 'Empty image URL.',
      bytes: null,
      width: null,
      height: null,
      format: null,
    };
  }
  if (isProductVideoUrl(clean)) {
    return {
      url: clean,
      needsOptimize: false,
      skipReason: 'Video files are skipped.',
      bytes: null,
      width: null,
      height: null,
      format: null,
    };
  }
  const filePath = resolveLocalImagePath(clean);
  if (!filePath) {
    return {
      url: clean,
      needsOptimize: false,
      skipReason: 'Image file is not available on this server.',
      bytes: null,
      width: null,
      height: null,
      format: null,
    };
  }
  try {
    const info = await inspectImage(filePath);
    const decision = needsOptimizeFromInspect(info);
    return {
      url: clean,
      needsOptimize: decision.needs,
      skipReason: decision.reason,
      bytes: info.bytes,
      width: info.width,
      height: info.height,
      format: info.format,
    };
  } catch {
    return {
      url: clean,
      needsOptimize: false,
      skipReason: 'Could not read image.',
      bytes: null,
      width: null,
      height: null,
      format: null,
    };
  }
}

function rewriteUrlEverywhere(oldUrl: string, newUrl: string): void {
  if (!oldUrl || !newUrl || oldUrl === newUrl) return;

  const products = db
    .prepare('SELECT id, primary_image, secondary_image, gallery_json, collars_json, cuffs_json FROM products')
    .all() as Array<{
    id: number;
    primary_image: string;
    secondary_image: string;
    gallery_json: string;
    collars_json: string;
    cuffs_json: string;
  }>;
  const updProd = db.prepare(
    `UPDATE products
     SET primary_image = ?, secondary_image = ?, gallery_json = ?, collars_json = ?, cuffs_json = ?
     WHERE id = ?`
  );
  for (const p of products) {
    let primary = String(p.primary_image || '');
    let secondary = String(p.secondary_image || '');
    let gallery = String(p.gallery_json || '[]');
    let collars = String(p.collars_json || '[]');
    let cuffs = String(p.cuffs_json || '[]');
    let changed = false;
    if (primary === oldUrl) {
      primary = newUrl;
      changed = true;
    }
    if (secondary === oldUrl) {
      secondary = newUrl;
      changed = true;
    }
    if (gallery.includes(oldUrl)) {
      gallery = gallery.split(oldUrl).join(newUrl);
      changed = true;
    }
    if (collars.includes(oldUrl)) {
      collars = collars.split(oldUrl).join(newUrl);
      changed = true;
    }
    if (cuffs.includes(oldUrl)) {
      cuffs = cuffs.split(oldUrl).join(newUrl);
      changed = true;
    }
    if (changed) updProd.run(primary, secondary, gallery, collars, cuffs, p.id);
  }

  const tablesWithImageUrl = ['hero_slides', 'menu_items', 'tailoring_options'];
  for (const table of tablesWithImageUrl) {
    try {
      db.prepare(`UPDATE ${table} SET image_url = ? WHERE image_url = ?`).run(newUrl, oldUrl);
    } catch {
      /* table may not exist on older DBs */
    }
  }

  try {
    const settings = db.prepare('SELECT key, value_json FROM site_settings').all() as Array<{
      key: string;
      value_json: string;
    }>;
    const updSetting = db.prepare('UPDATE site_settings SET value_json = ? WHERE key = ?');
    for (const row of settings) {
      const raw = String(row.value_json || '');
      if (raw.includes(oldUrl)) updSetting.run(raw.split(oldUrl).join(newUrl), row.key);
    }
  } catch {
    /* settings table optional */
  }
}

function insertOptimizedMediaRow(opts: {
  filename: string;
  url: string;
  mime: string;
  bytes: number;
  width: number;
  height: number;
  sourceUrl: string;
}): void {
  try {
    db.prepare(
      `INSERT INTO media (filename, original_name, url, mime_type, size_bytes, width, height, folder, alt_text, caption, uploaded_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      opts.filename,
      opts.filename,
      opts.url,
      opts.mime,
      opts.bytes,
      opts.width,
      opts.height,
      'uploads',
      `Optimized from ${opts.sourceUrl}`,
      '',
      'image-optimize'
    );
  } catch {
    /* media table optional */
  }
}

export async function optimizeImageUrl(url: string): Promise<ImageOptimizeResult> {
  const clean = stripQuery(url);
  const status = await getImageOptimizeStatus(clean);
  if (!status.needsOptimize) {
    return {
      url: clean,
      optimizedUrl: clean,
      skipped: true,
      reason: status.skipReason,
      originalBytes: status.bytes,
      optimizedBytes: status.bytes,
      savedBytes: 0,
    };
  }

  const filePath = resolveLocalImagePath(clean);
  if (!filePath) {
    return {
      url: clean,
      optimizedUrl: clean,
      skipped: true,
      reason: 'Image file is not available on this server.',
      originalBytes: null,
      optimizedBytes: null,
      savedBytes: 0,
    };
  }

  const info = await inspectImage(filePath);
  const keepPng = info.format === 'png' && info.hasAlpha;
  const ext = keepPng ? '.png' : '.jpg';
  const mime = keepPng ? 'image/png' : 'image/jpeg';
  const filename = `opt-${Date.now()}-${crypto.randomBytes(4).toString('hex')}${ext}`;
  const outPath = path.resolve(UPLOADS_DIR, filename);
  if (!isInside(UPLOADS_DIR, outPath)) {
    throw new Error('Refused to write optimized image outside uploads.');
  }

  let pipeline = sharp(filePath, { failOn: 'none' }).rotate().resize({
    width: MAX_EDGE,
    height: MAX_EDGE,
    fit: 'inside',
    withoutEnlargement: true,
  });

  if (keepPng) {
    pipeline = pipeline.png({ compressionLevel: 9, adaptiveFiltering: true });
  } else {
    pipeline = pipeline.jpeg({
      quality: JPEG_QUALITY,
      mozjpeg: true,
    });
  }

  await pipeline.toFile(outPath);
  const outStat = fs.statSync(outPath);
  if (!outStat.size) {
    fs.unlinkSync(outPath);
    throw new Error('Optimized image was empty.');
  }
  const outMeta = await sharp(outPath).metadata();
  if (!outMeta.width || !outMeta.height) {
    fs.unlinkSync(outPath);
    throw new Error('Optimized image could not be verified.');
  }

  const resized = Math.max(info.width, info.height) > MAX_EDGE;
  const savedEnough = outStat.size < info.bytes * 0.97;
  if (!savedEnough && !resized) {
    fs.unlinkSync(outPath);
    return {
      url: clean,
      optimizedUrl: clean,
      skipped: true,
      reason: 'Already compact at full quality.',
      originalBytes: info.bytes,
      optimizedBytes: info.bytes,
      savedBytes: 0,
    };
  }

  const newUrl = `/uploads/${filename}`;
  const tx = db.transaction(() => {
    rewriteUrlEverywhere(clean, newUrl);
    insertOptimizedMediaRow({
      filename,
      url: newUrl,
      mime,
      bytes: outStat.size,
      width: outMeta.width || info.width,
      height: outMeta.height || info.height,
      sourceUrl: clean,
    });
  });
  tx();

  return {
    url: clean,
    optimizedUrl: newUrl,
    skipped: false,
    reason: null,
    originalBytes: info.bytes,
    optimizedBytes: outStat.size,
    savedBytes: Math.max(0, info.bytes - outStat.size),
  };
}

export function collectProductImageUrls(product: {
  primary_image?: unknown;
  secondary_image?: unknown;
  gallery_json?: unknown;
  gallery?: unknown;
}): string[] {
  const urls = new Set<string>();
  const add = (value: unknown) => {
    const clean = stripQuery(String(value || ''));
    if (clean && !isProductVideoUrl(clean)) urls.add(clean);
  };
  add(product.primary_image);
  add(product.secondary_image);
  let gallery: unknown = product.gallery;
  if (!gallery && product.gallery_json) {
    try {
      gallery = JSON.parse(String(product.gallery_json));
    } catch {
      gallery = [];
    }
  }
  if (Array.isArray(gallery)) {
    for (const item of gallery) add(item);
  }
  return Array.from(urls);
}

export async function backupDatabaseForOptimize(): Promise<string> {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+$/, '').replace('T', '-');
  const backupPath = path.resolve(process.cwd(), 'data', `montenapoleone.db.bak-opt-${stamp}`);
  await db.backup(backupPath);
  return backupPath;
}

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  FolderOpen,
  ImagePlus,
  Search,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import type { MediaAsset, Product } from '../types.ts';

interface MediaLibraryPanelProps {
  authToken: string;
  media: MediaAsset[];
  /** Used to group media under real product titles when URLs match galleries. */
  products?: Product[];
  pickerMode?: boolean;
  /** When false, caller renders its own choose-image footer (avoids sticky overlap glitch). */
  showStickyBar?: boolean;
  onRefresh: () => void;
  onSelectMedia?: (asset: MediaAsset) => void;
  /** Currently selected asset id (controlled, optional). */
  selectedAssetId?: number | null;
  onSelectedAssetChange?: (asset: MediaAsset | null) => void;
}

/** Folder chips + virtual "videos" filter (by mime), not a DB folder. */
const FOLDERS: Array<MediaAsset['folder'] | 'all' | 'videos'> = [
  'all',
  'videos',
  'products',
  'editorial',
  'hero',
  'tailoring',
  'uploads',
];

function isVideoAsset(m: MediaAsset): boolean {
  const mime = String(m.mime_type || '').toLowerCase();
  if (mime.startsWith('video/')) return true;
  const url = String(m.url || '').toLowerCase();
  return /\.(mp4|webm|mov|m4v)(\?|$)/i.test(url);
}

const PAGE_SIZE_OPTIONS = [24, 48, 96] as const;

function mediaKey(url: string): string {
  const clean = String(url || '')
    .split('?')[0]
    .trim()
    .toLowerCase();
  if (!clean) return '';
  const base = clean.split('/').pop() || clean;
  return base;
}

function extractArticleCode(hay: string): string | null {
  const m =
    hay.match(/#\s*((?:F|L|OX|B|S)\d+)/i) ||
    hay.match(/(?:^|[^a-z0-9])fabric-closeup-((?:f|l|ox)\d+)/i) ||
    hay.match(/(?:^|[^a-z0-9])((?:F|L|OX)\d+)(?:[^a-z0-9]|$)/i);
  return m ? `#${m[1].toUpperCase()}` : null;
}

/** Build URL/basename → product group label map from catalog products. */
function buildProductMediaIndex(products: Product[] | undefined): Map<string, string> {
  const map = new Map<string, string>();
  if (!products?.length) return map;
  for (const p of products) {
    const code =
      extractArticleCode(`${p.title} ${p.sku} ${p.slug}`) ||
      (p.sku ? `#${p.sku}` : null);
    const label = code
      ? `${code} · ${p.title || p.sku}`
      : p.title || p.sku || `Product #${p.id}`;
    const urls = [
      p.primary_image,
      p.secondary_image,
      ...(Array.isArray(p.gallery) ? p.gallery : []),
    ];
    for (const u of urls) {
      if (!u) continue;
      const full = String(u).split('?')[0].toLowerCase();
      const base = mediaKey(u);
      if (full && !map.has(full)) map.set(full, label);
      if (base && !map.has(base)) map.set(base, label);
      // Also index by article code key for fabric close-ups of that product
      if (code) {
        const codeKey = code.toLowerCase();
        if (!map.has(`code:${codeKey}`)) map.set(`code:${codeKey}`, label);
      }
    }
  }
  return map;
}

function deriveProductGroup(
  asset: MediaAsset,
  productIndex: Map<string, string>
): string {
  const full = String(asset.url || '')
    .split('?')[0]
    .toLowerCase();
  const base = mediaKey(asset.url);
  const fromProduct =
    (full && productIndex.get(full)) ||
    (base && productIndex.get(base)) ||
    null;
  if (fromProduct) return fromProduct;

  const hay = `${asset.original_name} ${asset.alt_text} ${asset.caption} ${asset.filename} ${asset.url}`;
  const code = extractArticleCode(hay);
  if (code) {
    const byCode = productIndex.get(`code:${code.toLowerCase()}`);
    if (byCode) return byCode;
    return code;
  }
  if (asset.folder === 'products') return 'Products (ungrouped)';
  return `Folder · ${asset.folder}`;
}

export const MediaLibraryPanel: React.FC<MediaLibraryPanelProps> = ({
  authToken,
  media,
  products = [],
  pickerMode = false,
  showStickyBar = true,
  onRefresh,
  onSelectMedia,
  selectedAssetId,
  onSelectedAssetChange,
}) => {
  const [selectedFolder, setSelectedFolder] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [groupByProduct, setGroupByProduct] = useState(true);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<(typeof PAGE_SIZE_OPTIONS)[number]>(24);
  const [uploadFolder, setUploadFolder] = useState<MediaAsset['folder']>('uploads');
  const [selectedId, setSelectedId] = useState<number | null>(
    selectedAssetId ?? media[0]?.id ?? null
  );
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [bulkFeedback, setBulkFeedback] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<number | null>(null);

  const [editAlt, setEditAlt] = useState('');
  const [editCaption, setEditCaption] = useState('');
  const [editName, setEditName] = useState('');
  const [editSlug, setEditSlug] = useState('');
  const [savingMeta, setSavingMeta] = useState(false);

  const filenameStem = (filename: string) =>
    String(filename || '')
      .replace(/\\/g, '/')
      .split('/')
      .pop()!
      .replace(/\.[a-z0-9]{1,8}$/i, '');

  const filenameExt = (filename: string) => {
    const m = String(filename || '').match(/(\.[a-z0-9]{1,8})$/i);
    return m ? m[1].toLowerCase() : '';
  };

  const fileInputRef = useRef<HTMLInputElement>(null);
  const gridTopRef = useRef<HTMLDivElement>(null);

  const productIndex = useMemo(() => buildProductMediaIndex(products), [products]);

  const effectiveGroupByProduct =
    selectedFolder === 'products' ? true : groupByProduct;

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return media.filter((m) => {
      if (selectedFolder === 'videos') {
        if (!isVideoAsset(m)) return false;
      } else if (selectedFolder !== 'all' && m.folder !== selectedFolder) {
        return false;
      }
      if (!q) return true;
      const group = deriveProductGroup(m, productIndex).toLowerCase();
      return (
        m.original_name.toLowerCase().includes(q) ||
        m.alt_text.toLowerCase().includes(q) ||
        m.caption.toLowerCase().includes(q) ||
        group.includes(q) ||
        m.url.toLowerCase().includes(q) ||
        String(m.mime_type || '')
          .toLowerCase()
          .includes(q)
      );
    });
  }, [media, selectedFolder, search, productIndex]);

  const groupedFiltered = useMemo(() => {
    if (!effectiveGroupByProduct) {
      return [{ key: 'all', label: 'All', items: filtered }];
    }
    const map = new Map<string, MediaAsset[]>();
    for (const asset of filtered) {
      const key = deriveProductGroup(asset, productIndex);
      const list = map.get(key) || [];
      list.push(asset);
      map.set(key, list);
    }
    const keys = [...map.keys()].sort((a, b) => {
      const rank = (k: string) => {
        if (k.startsWith('#F')) return 1;
        if (k.startsWith('#L')) return 2;
        if (k.startsWith('#OX')) return 3;
        if (k.startsWith('#B')) return 4;
        if (k.startsWith('#S')) return 5;
        if (k.startsWith('Products')) return 8;
        if (k.startsWith('Folder')) return 9;
        return 0; // named product groups first-ish by title
      };
      const ra = rank(a);
      const rb = rank(b);
      if (ra !== rb) return ra - rb;
      return a.localeCompare(b, undefined, { numeric: true });
    });
    return keys.map((key) => ({ key, label: key, items: map.get(key)! }));
  }, [filtered, effectiveGroupByProduct, productIndex]);

  const flatItems = useMemo(
    () =>
      groupedFiltered.flatMap((g) =>
        g.items.map((item) => ({ groupKey: g.key, groupLabel: g.label, item }))
      ),
    [groupedFiltered]
  );

  const totalPages = Math.max(1, Math.ceil(flatItems.length / pageSize));
  const safePage = Math.min(page, totalPages);

  const pageSlice = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return flatItems.slice(start, start + pageSize);
  }, [flatItems, safePage, pageSize]);

  const pageGroups = useMemo(() => {
    if (!effectiveGroupByProduct) {
      return [
        {
          key: 'all',
          label: 'All',
          items: pageSlice.map((x) => x.item),
        },
      ];
    }
    const map = new Map<string, { label: string; items: MediaAsset[] }>();
    for (const row of pageSlice) {
      const cur = map.get(row.groupKey) || { label: row.groupLabel, items: [] };
      cur.items.push(row.item);
      map.set(row.groupKey, cur);
    }
    return [...map.entries()].map(([key, v]) => ({
      key,
      label: v.label,
      items: v.items,
    }));
  }, [pageSlice, effectiveGroupByProduct]);

  useEffect(() => {
    setPage(1);
  }, [selectedFolder, search, pageSize, effectiveGroupByProduct]);

  const activeAsset = useMemo(
    () => media.find((m) => m.id === selectedId) || filtered[0] || null,
    [media, selectedId, filtered]
  );

  useEffect(() => {
    if (activeAsset) {
      setEditAlt(activeAsset.alt_text || '');
      setEditCaption(activeAsset.caption || '');
      setEditName(activeAsset.original_name || '');
      setEditSlug(filenameStem(activeAsset.filename || activeAsset.url));
    }
  }, [activeAsset?.id]);

  useEffect(() => {
    if (selectedAssetId != null) setSelectedId(selectedAssetId);
  }, [selectedAssetId]);

  const selectAsset = (asset: MediaAsset) => {
    setSelectedId(asset.id);
    setEditAlt(asset.alt_text || '');
    setEditCaption(asset.caption || '');
    setEditName(asset.original_name || '');
    setEditSlug(filenameStem(asset.filename || asset.url));
    onSelectedAssetChange?.(asset);
  };

  const toggleBulkId = (id: number) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const goToPage = (next: number) => {
    setPage(Math.min(totalPages, Math.max(1, next)));
    gridTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleBulkDeleteMedia = async () => {
    if (selectedIds.length === 0 || bulkDeleting) return;
    if (
      !window.confirm(
        `Delete ${selectedIds.length} selected media file(s)? This cannot be undone.`
      )
    ) {
      return;
    }
    setBulkDeleting(true);
    setError(null);
    setBulkFeedback(null);
    try {
      const res = await fetch('/api/admin/media/bulk-delete', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ mediaIds: selectedIds, ids: selectedIds }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Bulk delete failed.');
        return;
      }
      if (selectedId && selectedIds.includes(selectedId)) {
        setSelectedId(null);
      }
      setBulkFeedback(`Deleted ${data.deletedCount ?? selectedIds.length} media file(s).`);
      setSelectedIds([]);
      onRefresh();
    } catch {
      setError('Network error deleting selected media.');
    } finally {
      setBulkDeleting(false);
    }
  };

  const handleFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setError(null);
    setUploading(true);
    try {
      for (const file of Array.from(files)) {
        const form = new FormData();
        form.append('file', file);
        form.append('folder', uploadFolder);
        form.append('alt_text', file.name.replace(/\.[^.]+$/, ''));

        const res = await fetch('/api/admin/media/upload', {
          method: 'POST',
          headers: { Authorization: `Bearer ${authToken}` },
          body: form,
        });
        const data = await res.json();
        if (!res.ok) {
          setError(data.error || 'Upload failed.');
          break;
        }
        if (data.media?.id) {
          setSelectedId(data.media.id);
          setEditAlt(data.media.alt_text || '');
          setEditCaption(data.media.caption || '');
          setEditName(data.media.original_name || '');
          setEditSlug(filenameStem(data.media.filename || data.media.url || ''));
        }
      }
      onRefresh();
    } catch {
      setError('Upload failed due to a network error.');
    } finally {
      setUploading(false);
    }
  };

  const handleSaveMeta = async () => {
    if (!activeAsset) return;
    setSavingMeta(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/media/${activeAsset.id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          original_name: editName.trim() || activeAsset.original_name,
          slug: editSlug.trim(),
          alt_text: editAlt,
          caption: editCaption,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(String((data as { error?: string }).error || 'Could not save media metadata.'));
        return;
      }
      const updated = (data as { media?: MediaAsset }).media;
      if (updated?.id) {
        setSelectedId(updated.id);
        setEditName(updated.original_name || '');
        setEditSlug(filenameStem(updated.filename || updated.url));
        setEditAlt(updated.alt_text || '');
        setEditCaption(updated.caption || '');
        onSelectedAssetChange?.(updated);
      }
      onRefresh();
    } catch {
      setError('Network error saving media metadata.');
    } finally {
      setSavingMeta(false);
    }
  };

  const handleDelete = async (id: number) => {
    const asset = media.find((m) => m.id === id);
    const label = asset?.original_name || `media #${id}`;
    if (!window.confirm(`Delete “${label}”? This cannot be undone.`)) return;
    setError(null);
    setBulkFeedback(null);
    try {
      const res = await fetch(`/api/admin/media/${id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError((data as { error?: string }).error || 'Could not delete this media file.');
        return;
      }
      if (selectedId === id) setSelectedId(null);
      setSelectedIds((prev) => prev.filter((x) => x !== id));
      setBulkFeedback(`Deleted ${label}`);
      onRefresh();
    } catch {
      setError('Network error deleting media.');
    }
  };

  const handleCopyUrl = (asset: MediaAsset) => {
    navigator.clipboard?.writeText(asset.url).catch(() => {});
    setCopiedId(asset.id);
    setTimeout(() => setCopiedId(null), 1500);
  };

  const pageIds = pageSlice.map((x) => x.item.id);
  const allPageSelected =
    pageIds.length > 0 && pageIds.every((id) => selectedIds.includes(id));

  const rangeStart = flatItems.length === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const rangeEnd = Math.min(flatItems.length, safePage * pageSize);

  return (
    <div className="space-y-5">
      {/* Drag-and-Drop Upload Bar */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          handleFiles(e.dataTransfer.files);
        }}
        className={`border-2 border-dashed p-5 flex flex-col sm:flex-row items-center justify-between gap-4 transition-colors ${
          dragOver ? 'border-[#142B4E] bg-[#142B4E]/5' : 'border-neutral-300 bg-[#FAFAFA]'
        }`}
      >
        <div className="flex items-center gap-3">
          <UploadCloud className="w-6 h-6 text-[#142B4E] shrink-0" />
          <div>
            <div className="text-xs font-semibold text-[#1A1A1A]">
              Media Library · Drag & Drop JPG, PNG, WebP, MP4/MOV (max 40MB)
            </div>
            <div className="text-[11px] text-neutral-500">
              Images and short product videos. Use the Videos filter to list clips only; assign Slot 06
              on the product gallery.
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <select
            aria-label="Target media folder"
            value={uploadFolder}
            onChange={(e) => setUploadFolder(e.target.value as MediaAsset['folder'])}
            className="px-2.5 py-2 text-xs border border-neutral-300 bg-white outline-none"
          >
            <option value="uploads">Folder: uploads</option>
            <option value="products">Folder: products</option>
            <option value="editorial">Folder: editorial</option>
            <option value="hero">Folder: hero</option>
          </select>

          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,video/mp4,video/webm,video/quicktime"
            multiple
            className="hidden"
            onChange={(e) => handleFiles(e.target.files)}
          />
          <button
            type="button"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
            className="px-4 py-2 bg-[#142B4E] hover:bg-[#0f213d] text-white text-xs uppercase tracking-wider font-medium inline-flex items-center gap-1.5 cursor-pointer"
          >
            <ImagePlus className="w-3.5 h-3.5" />
            <span>{uploading ? 'Uploading...' : 'Upload Media'}</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3 bg-red-50 border border-red-200 text-xs text-red-700">{error}</div>
      )}
      {bulkFeedback && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 text-xs text-emerald-700">
          {bulkFeedback}
        </div>
      )}

      {/* Filter & Search Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 bg-neutral-100 p-1 rounded-lg">
          {FOLDERS.map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => {
                setSelectedFolder(f);
                if (f === 'products') setGroupByProduct(true);
              }}
              className={`px-3 py-1.5 text-xs rounded-md capitalize transition-colors cursor-pointer ${
                selectedFolder === f
                  ? 'bg-white text-[#1A1A1A] font-medium shadow-sm'
                  : 'text-neutral-600 hover:text-[#1A1A1A]'
              }`}
            >
              {f === 'all' ? 'All Media' : f === 'videos' ? 'Videos' : f}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          <button
            type="button"
            onClick={() => {
              if (selectedFolder === 'products') return;
              setGroupByProduct((v) => !v);
            }}
            title={
              selectedFolder === 'products'
                ? 'Products folder always groups by product'
                : 'Toggle product grouping'
            }
            className={`px-3 py-1.5 text-xs border transition-colors cursor-pointer ${
              effectiveGroupByProduct
                ? 'bg-[#142B4E] text-white border-[#142B4E]'
                : 'bg-white text-[#142B4E] border-neutral-300 hover:border-[#142B4E]'
            } ${selectedFolder === 'products' ? 'opacity-90' : ''}`}
          >
            {effectiveGroupByProduct ? 'Grouped by product' : 'Flat grid'}
          </button>
          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search media or #L62 / product…"
              className="w-full pl-8 pr-3 py-1.5 text-xs border border-neutral-300 bg-white outline-none focus:border-[#142B4E]"
            />
          </div>
        </div>
      </div>

      {/* Bulk Selection Bar */}
      <div
        data-testid="media-bulk-bar"
        className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 bg-[#FAFAFA] border border-neutral-200 text-xs"
      >
        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex items-center gap-2 cursor-pointer font-medium text-[#142B4E]">
            <input
              type="checkbox"
              checked={allPageSelected}
              onChange={(e) => {
                if (e.target.checked) {
                  setSelectedIds((prev) => Array.from(new Set([...prev, ...pageIds])));
                } else {
                  const pageSet = new Set(pageIds);
                  setSelectedIds((prev) => prev.filter((id) => !pageSet.has(id)));
                }
              }}
            />
            <span>
              Select page ({pageIds.length}
              {filtered.length !== pageIds.length ? ` of ${filtered.length}` : ''})
            </span>
          </label>
          {selectedIds.length > 0 && (
            <button
              type="button"
              onClick={() => setSelectedIds([])}
              className="text-[11px] text-neutral-500 hover:text-black underline cursor-pointer"
            >
              Clear ({selectedIds.length})
            </button>
          )}
        </div>

        <button
          type="button"
          data-testid="media-bulk-delete-btn"
          disabled={selectedIds.length === 0 || bulkDeleting}
          onClick={handleBulkDeleteMedia}
          className="px-3.5 py-1.5 bg-red-600 hover:bg-red-700 disabled:bg-neutral-300 text-white text-[11px] uppercase tracking-wider font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:cursor-not-allowed"
        >
          <Trash2 className="w-3.5 h-3.5" />
          <span>
            {bulkDeleting ? 'Deleting...' : `Delete Selected (${selectedIds.length})`}
          </span>
        </button>
      </div>

      {/* Main Media Grid + Sticky Attachment Inspector */}
      <div
        ref={gridTopRef}
        className={`grid grid-cols-1 lg:grid-cols-12 gap-6 items-start ${
          pickerMode ? 'max-h-[58vh]' : ''
        }`}
      >
        <div
          className={`lg:col-span-8 space-y-5 ${
            pickerMode ? 'overflow-y-auto max-h-[58vh] pr-1' : ''
          }`}
        >
          {pageGroups.map((group) => (
            <div key={group.key} className="space-y-2">
              {effectiveGroupByProduct && (
                <div className="flex items-center justify-between gap-2 sticky top-0 z-[1] bg-white/95 backdrop-blur-sm py-1.5 border-b border-neutral-200">
                  <div className="text-xs font-semibold tracking-wide text-[#142B4E] truncate">
                    {group.label}
                  </div>
                  <div className="text-[10px] text-neutral-500 shrink-0">
                    {group.items.length} on page
                  </div>
                </div>
              )}
              <div
                className={`grid grid-cols-3 sm:grid-cols-4 ${
                  pickerMode ? 'md:grid-cols-5 gap-2' : 'gap-3'
                }`}
              >
                {group.items.map((asset) => {
                  const isSelected = activeAsset?.id === asset.id;
                  const isChecked = selectedIds.includes(asset.id);
                  const groupLabel = deriveProductGroup(asset, productIndex);
                  return (
                    <div
                      key={asset.id}
                      className={`group relative border p-1.5 bg-white transition-all ${
                        isSelected
                          ? 'border-[#142B4E] ring-2 ring-[#142B4E]/30'
                          : isChecked
                            ? 'border-red-400 ring-1 ring-red-300'
                            : 'border-neutral-200 hover:border-neutral-400'
                      }`}
                    >
                      <label
                        onClick={(e) => e.stopPropagation()}
                        className="absolute top-2.5 left-2.5 z-10 w-5 h-5 bg-white/95 border border-neutral-400 rounded flex items-center justify-center shadow-sm cursor-pointer"
                        aria-label={`Select ${asset.original_name}`}
                      >
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => toggleBulkId(asset.id)}
                          className="accent-[#142B4E] cursor-pointer"
                        />
                      </label>

                      <button
                        type="button"
                        onClick={() => selectAsset(asset)}
                        className="w-full text-left cursor-pointer"
                      >
                        <div className="aspect-square bg-[#E6E6E6] overflow-hidden">
                          {String(asset.mime_type || '').startsWith('video/') ? (
                            <video
                              src={asset.url}
                              muted
                              playsInline
                              preload="metadata"
                              className="w-full h-full object-cover pointer-events-none"
                            />
                          ) : (
                            <img
                              src={asset.url}
                              alt={asset.alt_text || asset.original_name}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover"
                            />
                          )}
                        </div>
                        <div className="mt-1.5 px-1">
                          <div className="text-[11px] font-medium truncate text-[#1A1A1A]">
                            {asset.original_name}
                          </div>
                          <div className="text-[10px] text-neutral-500 flex justify-between gap-1">
                            <span className="truncate" title={groupLabel}>
                              {groupLabel}
                            </span>
                            <span className="shrink-0 font-mono-tabular">
                              {Math.max(1, Math.round(asset.size_bytes / 1024))} KB
                            </span>
                          </div>
                        </div>
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
          {filtered.length === 0 && (
            <div className="text-xs text-neutral-500 py-8 text-center">No media matched.</div>
          )}

          {/* Pagination */}
          {filtered.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-neutral-200">
              <div className="text-[11px] text-neutral-600">
                Showing {rangeStart}–{rangeEnd} of {flatItems.length}
                {effectiveGroupByProduct
                  ? ` · ${groupedFiltered.length} product group(s)`
                  : ''}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex items-center gap-1.5 text-[11px] text-neutral-600">
                  <span>Per page</span>
                  <select
                    value={pageSize}
                    onChange={(e) =>
                      setPageSize(Number(e.target.value) as (typeof PAGE_SIZE_OPTIONS)[number])
                    }
                    className="px-2 py-1 border border-neutral-300 bg-white text-xs outline-none"
                  >
                    {PAGE_SIZE_OPTIONS.map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => goToPage(safePage - 1)}
                  className="px-2.5 py-1.5 border border-neutral-300 bg-white text-xs inline-flex items-center gap-1 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  Prev
                </button>
                <span className="text-[11px] font-medium text-[#142B4E] min-w-[4.5rem] text-center">
                  {safePage} / {totalPages}
                </span>
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => goToPage(safePage + 1)}
                  className="px-2.5 py-1.5 border border-neutral-300 bg-white text-xs inline-flex items-center gap-1 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                >
                  Next
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Right Attachment Details — sticky while grid scrolls */}
        <aside className="lg:col-span-4 lg:sticky lg:top-20 lg:self-start lg:max-h-[calc(100vh-6rem)] lg:overflow-y-auto border border-neutral-200 bg-[#FAFAFA] p-4 space-y-4 shadow-sm">
          {activeAsset ? (
            <>
              <div className="flex items-center justify-between border-b border-neutral-200 pb-2">
                <div className="text-xs font-semibold uppercase tracking-wider text-neutral-600 flex items-center gap-1.5">
                  <FolderOpen className="w-3.5 h-3.5" />
                  <span>Attachment Details</span>
                </div>
                <button
                  type="button"
                  onClick={() => handleDelete(activeAsset.id)}
                  aria-label={`Delete ${activeAsset.original_name}`}
                  className="text-xs text-red-600 hover:underline inline-flex items-center gap-1 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete</span>
                </button>
              </div>

              <div className="text-[11px] font-medium text-[#142B4E] truncate" title={deriveProductGroup(activeAsset, productIndex)}>
                {deriveProductGroup(activeAsset, productIndex)}
              </div>

              <div className="aspect-[4/3] bg-[#E6E6E6] overflow-hidden border border-neutral-200">
                {String(activeAsset.mime_type || '').startsWith('video/') ? (
                  <video
                    src={activeAsset.url}
                    muted
                    playsInline
                    controls
                    preload="metadata"
                    className="w-full h-full object-contain"
                  />
                ) : (
                  <img
                    src={activeAsset.url}
                    alt={activeAsset.alt_text}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-contain"
                  />
                )}
              </div>

              <div className="text-[11px] font-mono-tabular text-neutral-600 space-y-0.5">
                <div>
                  {activeAsset.mime_type} · {activeAsset.width}×{activeAsset.height} ·{' '}
                  {Math.max(1, Math.round(activeAsset.size_bytes / 1024))} KB
                </div>
                <div>Uploaded by {activeAsset.uploaded_by}</div>
              </div>

              <div className="space-y-2.5 pt-2 border-t border-neutral-200">
                <div>
                  <label className="block text-[11px] text-neutral-600 mb-1">Display name</label>
                  <input
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    placeholder="Visible name in library"
                    className="w-full px-2.5 py-1.5 text-xs border border-neutral-300 bg-white outline-none focus:border-[#142B4E]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-neutral-600 mb-1">
                    File slug
                    <span className="ml-1 normal-case tracking-normal text-neutral-400">
                      (renames file URL)
                    </span>
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      value={editSlug}
                      onChange={(e) =>
                        setEditSlug(
                          e.target.value
                            .toLowerCase()
                            .replace(/[^a-z0-9-]+/g, '-')
                            .replace(/-{2,}/g, '-')
                        )
                      }
                      placeholder="e.g. f94-fabric-closeup"
                      className="flex-1 px-2.5 py-1.5 text-xs font-mono-tabular border border-neutral-300 bg-white outline-none focus:border-[#142B4E]"
                    />
                    <span className="text-[11px] font-mono-tabular text-neutral-500 shrink-0">
                      {filenameExt(activeAsset.filename || activeAsset.url)}
                    </span>
                  </div>
                  <div className="mt-1 text-[10px] font-mono-tabular text-neutral-500 break-all">
                    {(activeAsset.url.includes('/')
                      ? activeAsset.url.slice(0, activeAsset.url.lastIndexOf('/') + 1)
                      : '/uploads/') +
                      (editSlug.trim() || filenameStem(activeAsset.filename || activeAsset.url)) +
                      filenameExt(activeAsset.filename || activeAsset.url)}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <input
                    readOnly
                    value={activeAsset.url}
                    className="flex-1 px-2.5 py-1.5 text-[11px] font-mono-tabular border border-neutral-300 bg-white text-neutral-600"
                  />
                  <button
                    type="button"
                    onClick={() => handleCopyUrl(activeAsset)}
                    className="px-2.5 py-1.5 border border-neutral-300 bg-white hover:bg-neutral-100 text-xs inline-flex items-center gap-1 cursor-pointer"
                  >
                    {copiedId === activeAsset.id ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-[#4F8A47]" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Copy</span>
                      </>
                    )}
                  </button>
                </div>

                <div>
                  <label className="block text-[11px] text-neutral-600 mb-1">Alt Text (SEO)</label>
                  <input
                    value={editAlt}
                    onChange={(e) => setEditAlt(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs border border-neutral-300 bg-white outline-none focus:border-[#142B4E]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-neutral-600 mb-1">Caption</label>
                  <input
                    value={editCaption}
                    onChange={(e) => setEditCaption(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs border border-neutral-300 bg-white outline-none focus:border-[#142B4E]"
                  />
                </div>

                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={savingMeta}
                    onClick={() => void handleSaveMeta()}
                    className="flex-1 py-2 border border-[#142B4E] text-[#142B4E] hover:bg-[#142B4E] hover:text-white text-xs font-medium transition-colors cursor-pointer disabled:opacity-60"
                  >
                    {savingMeta ? 'Saving...' : 'Save Name & Metadata'}
                  </button>
                  {pickerMode && onSelectMedia && (
                    <button
                      type="button"
                      onClick={() => onSelectMedia(activeAsset)}
                      className="flex-1 py-2 bg-[#142B4E] hover:bg-[#0f213d] text-white text-xs font-medium cursor-pointer"
                    >
                      Use Image
                    </button>
                  )}
                </div>
              </div>
            </>
          ) : (
            <div className="text-xs text-neutral-500 py-10 text-center">
              Select a media asset to inspect or edit metadata.
            </div>
          )}
        </aside>
      </div>

      {pickerMode && onSelectMedia && showStickyBar && (
        <div
          data-testid="media-picker-sticky-bar"
          className="sticky bottom-0 z-20 mt-4 pt-3.5 pb-1 bg-white border-t border-neutral-200 flex flex-wrap items-center justify-between gap-3"
        >
          {activeAsset ? (
            <>
              <div className="flex items-center gap-3 min-w-0">
                <img
                  src={activeAsset.url}
                  alt={activeAsset.alt_text || activeAsset.original_name}
                  referrerPolicy="no-referrer"
                  className="w-11 h-11 object-cover border border-neutral-200 bg-[#F4F4F4] shrink-0"
                />
                <div className="min-w-0 text-xs">
                  <div className="font-semibold text-[#142B4E] truncate max-w-[260px] sm:max-w-md">
                    {activeAsset.original_name}
                  </div>
                  <div className="text-[11px] font-mono-tabular text-neutral-500 truncate max-w-[260px] sm:max-w-md">
                    {activeAsset.url}
                  </div>
                </div>
              </div>
              <button
                type="button"
                data-testid="media-picker-choose-btn"
                onClick={() => onSelectMedia(activeAsset)}
                className="px-6 py-2.5 bg-[#142B4E] hover:bg-[#0f213d] text-white text-xs uppercase tracking-[0.16em] font-semibold inline-flex items-center gap-2 shadow-sm cursor-pointer"
              >
                <Check className="w-4 h-4" />
                <span>Choose Image</span>
              </button>
            </>
          ) : (
            <div className="w-full flex items-center justify-between text-xs text-neutral-500">
              <span>Click any image above to select it.</span>
              <span className="px-5 py-2 bg-neutral-200 text-neutral-500 uppercase tracking-wider font-medium">
                Choose Image
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

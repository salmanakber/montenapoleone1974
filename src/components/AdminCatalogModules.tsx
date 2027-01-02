import React, { useEffect, useMemo, useState } from 'react';
import { Layers, PackageCheck, RefreshCw, SlidersHorizontal } from 'lucide-react';
import type {
  AuthUser,
  CategoryRecord,
  Product,
  ProductVariant,
  RegionCode,
  StockMovement,
  Supplier,
  Warehouse,
} from '../types.ts';
import { compareAdminCatalogProducts, formatRegionalPrice, hasPermission } from '../utils/commerce.ts';

function sortAdminProducts<T extends { sku?: string | null; title?: string | null; localizations?: { en?: { title?: string | null } | null } | null }>(
  products: T[]
): T[] {
  return [...products].sort(compareAdminCatalogProducts);
}

const DEFAULT_FITS = ['Regular Fit', 'Slim Fit', 'Contemporary Fit'] as const;
const ALL_COLLAR_SIZES = [
  '30 / 3XS',
  '34 / 2XS',
  '37 / XS',
  '38 / S',
  '39 / M',
  '40 / M',
  '41 / L',
  '42 / L',
  '43 / XL',
  '44 / XXL',
  '45 / 3XL',
] as const;

export const BulkProductEditorPanel: React.FC<{
  authToken: string;
  authUser: AuthUser;
  products: Product[];
  onDone: () => void;
}> = ({ authToken, authUser, products: unsortedProducts, onDone }) => {
  const products = useMemo(() => sortAdminProducts(unsortedProducts), [unsortedProducts]);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [regionCode, setRegionCode] = useState<'all' | RegionCode>('all');
  const [priceMode, setPriceMode] = useState<'none' | 'percent' | 'fixed_delta' | 'set_exact'>('none');
  const [priceValue, setPriceValue] = useState<string>('');
  const [stockMode, setStockMode] = useState<'none' | 'delta' | 'set_exact'>('none');
  const [stockValue, setStockValue] = useState<string>('');
  const [categorySlug, setCategorySlug] = useState<string>('');
  const [preorderFlag, setPreorderFlag] = useState<'unchanged' | 'yes' | 'no'>('unchanged');
  const [outletFlag, setOutletFlag] = useState<'unchanged' | 'yes' | 'no'>('unchanged');
  const [featuredFlag, setFeaturedFlag] = useState<'unchanged' | 'yes' | 'no'>('unchanged');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const canPrice = hasPermission(authUser, 'manage_pricing');
  const canStock = hasPermission(authUser, 'manage_inventory');
  const canProduct = hasPermission(authUser, 'manage_products');

  const toggleProduct = (id: number) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleApply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedIds.length === 0) {
      setFeedback('Select one or more shirts first.');
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const payload: Record<string, unknown> = {
        productIds: selectedIds,
        regionCode,
      };
      if (canPrice && priceMode !== 'none' && priceValue !== '') {
        payload.priceMode = priceMode;
        payload.priceValue = Number(priceValue);
      }
      if (canStock && stockMode !== 'none' && stockValue !== '') {
        payload.stockMode = stockMode;
        payload.stockValue = Number(stockValue);
      }
      if (canProduct && categorySlug) {
        payload.categorySlug = categorySlug;
      }
      if (canProduct && preorderFlag !== 'unchanged') {
        payload.preorderAllowed = preorderFlag === 'yes';
      }
      if (canProduct && outletFlag !== 'unchanged') {
        payload.isOutlet = outletFlag === 'yes';
      }
      if (canProduct && featuredFlag !== 'unchanged') {
        payload.isFeatured = featuredFlag === 'yes';
      }

      const res = await fetch('/api/admin/products/bulk-update', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback(data.error || 'Bulk update failed.');
        return;
      }
      setFeedback(`Updated ${data.updatedCount} SKU(s) across ${regionCode.toUpperCase()}.`);
      onDone();
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      onSubmit={handleApply}
      className="border border-[#142B4E]/30 bg-[#FAFAFA] p-5 space-y-4 text-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black/10 pb-2.5">
        <div className="flex items-center gap-2 font-semibold uppercase tracking-wider text-[#142B4E]">
          <SlidersHorizontal className="w-4 h-4" />
          <span>Bulk Product Editor ({selectedIds.length} selected)</span>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setSelectedIds(products.map((p) => p.id))}
            className="px-2.5 py-1 border border-neutral-300 bg-white hover:bg-neutral-50 cursor-pointer"
          >
            Select All ({products.length})
          </button>
          <button
            type="button"
            onClick={() => setSelectedIds([])}
            className="px-2.5 py-1 border border-neutral-300 bg-white hover:bg-neutral-50 cursor-pointer"
          >
            Clear
          </button>
        </div>
      </div>

      {/* Product Selector Chips */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 max-h-36 overflow-y-auto p-1">
        {products.map((p) => {
          const checked = selectedIds.includes(p.id);
          return (
            <label
              key={p.id}
              className={`flex items-center gap-2 p-2 border cursor-pointer transition-colors ${
                checked ? 'border-[#142B4E] bg-white font-medium' : 'border-neutral-200 bg-white/70'
              }`}
            >
              <input
                type="checkbox"
                checked={checked}
                onChange={() => toggleProduct(p.id)}
                className="accent-[#142B4E]"
              />
              <span className="truncate">
                <span className="font-mono-tabular text-[10px] text-neutral-500 mr-1">{p.sku}</span>
                {p.localizations?.en?.title || p.title}
              </span>
            </label>
          );
        })}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div>
          <label className="block text-[11px] text-neutral-600 mb-1">Target Storefront Region</label>
          <select
            value={regionCode}
            onChange={(e) => setRegionCode(e.target.value as 'all' | RegionCode)}
            className="w-full px-2.5 py-1.5 border border-neutral-300 bg-white"
          >
            <option value="all">All Regions (EN, NO, IT, VN)</option>
            <option value="en">EN · International (USD)</option>
            <option value="no">NO · Norway (NOK)</option>
            <option value="it">IT · Italy (EUR)</option>
            <option value="vn">VN · Vietnam (VND)</option>
          </select>
        </div>

        <div>
          <label className="block text-[11px] text-neutral-600 mb-1">Bulk Price Adjustment</label>
          <div className="flex gap-1.5">
            <select
              disabled={!canPrice}
              value={priceMode}
              onChange={(e) =>
                setPriceMode(e.target.value as 'none' | 'percent' | 'fixed_delta' | 'set_exact')
              }
              className="w-1/2 px-2 py-1.5 border border-neutral-300 bg-white disabled:bg-neutral-100"
            >
              <option value="none">No Change</option>
              <option value="percent">% Adjust (+/-)</option>
              <option value="fixed_delta">Fixed Delta (+/-)</option>
              <option value="set_exact">Set Exact Price</option>
            </select>
            <input
              type="number"
              step="any"
              disabled={!canPrice || priceMode === 'none'}
              value={priceValue}
              onChange={(e) => setPriceValue(e.target.value)}
              placeholder={priceMode === 'percent' ? 'e.g. -10 or 15' : 'Amount'}
              className="w-1/2 px-2 py-1.5 border border-neutral-300 bg-white font-mono-tabular disabled:bg-neutral-100"
            />
          </div>
        </div>

        <div>
          <label className="block text-[11px] text-neutral-600 mb-1">Bulk Warehouse Stock</label>
          <div className="flex gap-1.5">
            <select
              disabled={!canStock}
              value={stockMode}
              onChange={(e) => setStockMode(e.target.value as 'none' | 'delta' | 'set_exact')}
              className="w-1/2 px-2 py-1.5 border border-neutral-300 bg-white disabled:bg-neutral-100"
            >
              <option value="none">No Change</option>
              <option value="delta">Delta (+/-)</option>
              <option value="set_exact">Set Exact Qty</option>
            </select>
            <input
              type="number"
              disabled={!canStock || stockMode === 'none'}
              value={stockValue}
              onChange={(e) => setStockValue(e.target.value)}
              placeholder="Qty"
              className="w-1/2 px-2 py-1.5 border border-neutral-300 bg-white font-mono-tabular disabled:bg-neutral-100"
            />
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div>
          <label className="block text-[11px] text-neutral-600 mb-1">Category</label>
          <select
            disabled={!canProduct}
            value={categorySlug}
            onChange={(e) => setCategorySlug(e.target.value)}
            className="w-full px-2.5 py-1.5 border border-neutral-300 bg-white disabled:bg-neutral-100"
          >
            <option value="">Keep Existing</option>
            <option value="linen">Linen</option>
            <option value="business">Business</option>
            <option value="oxford">Oxford</option>
            <option value="flannel">Flannel</option>
            <option value="stretch">Stretch</option>
          </select>
        </div>

        <div>
          <label className="block text-[11px] text-neutral-600 mb-1">Pre-order Allowed</label>
          <select
            disabled={!canProduct}
            value={preorderFlag}
            onChange={(e) => setPreorderFlag(e.target.value as 'unchanged' | 'yes' | 'no')}
            className="w-full px-2.5 py-1.5 border border-neutral-300 bg-white disabled:bg-neutral-100"
          >
            <option value="unchanged">Keep Existing</option>
            <option value="yes">Enable Pre-order</option>
            <option value="no">Disable Pre-order</option>
          </select>
        </div>

        <div>
          <label className="block text-[11px] text-neutral-600 mb-1">Outlet Tag</label>
          <select
            disabled={!canProduct}
            value={outletFlag}
            onChange={(e) => setOutletFlag(e.target.value as 'unchanged' | 'yes' | 'no')}
            className="w-full px-2.5 py-1.5 border border-neutral-300 bg-white disabled:bg-neutral-100"
          >
            <option value="unchanged">Keep Existing</option>
            <option value="yes">Mark Outlet</option>
            <option value="no">Remove Outlet</option>
          </select>
        </div>

        <div>
          <label className="block text-[11px] text-neutral-600 mb-1">Featured Home Shelf</label>
          <select
            disabled={!canProduct}
            value={featuredFlag}
            onChange={(e) => setFeaturedFlag(e.target.value as 'unchanged' | 'yes' | 'no')}
            className="w-full px-2.5 py-1.5 border border-neutral-300 bg-white disabled:bg-neutral-100"
          >
            <option value="unchanged">Keep Existing</option>
            <option value="yes">Feature on Home</option>
            <option value="no">Unfeature</option>
          </select>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
        {feedback ? (
          <span className="text-[#142B4E] font-medium">{feedback}</span>
        ) : (
          <span className="text-neutral-500">
            Changes apply atomically across SQLite localizations and append inventory movements.
          </span>
        )}
        <button
          type="submit"
          disabled={busy || selectedIds.length === 0}
          className="px-5 py-2 bg-[#142B4E] hover:bg-[#0f213d] disabled:bg-neutral-300 text-white uppercase tracking-wider font-medium cursor-pointer"
        >
          {busy ? 'Applying...' : 'Apply Bulk Product Update'}
        </button>
      </div>
    </form>
  );
};

export const VariantMatrixPanel: React.FC<{
  authToken: string;
  authUser: AuthUser;
  products: Product[];
  categories?: CategoryRecord[];
  variants: ProductVariant[];
  onRefresh: () => void;
}> = ({ authToken, authUser, products: unsortedProducts, categories = [], variants, onRefresh }) => {
  const products = useMemo(() => sortAdminProducts(unsortedProducts), [unsortedProducts]);
  const [targetScope, setTargetScope] = useState<'categories' | 'products'>('products');
  const [selectedCategorySlugs, setSelectedCategorySlugs] = useState<string[]>([]);
  const [selectedProductIds, setSelectedProductIds] = useState<number[]>(
    products[0] ? [products[0].id] : []
  );
  const [productQuery, setProductQuery] = useState('');
  const [availableFits, setAvailableFits] = useState<string[]>(() => {
    const fromVariants = Array.from(new Set(variants.map((v) => v.fit).filter(Boolean)));
    return Array.from(new Set([...DEFAULT_FITS, ...fromVariants]));
  });
  const [availableSizes, setAvailableSizes] = useState<string[]>(() => {
    const fromVariants = Array.from(new Set(variants.map((v) => v.size_label).filter(Boolean)));
    return Array.from(new Set([...ALL_COLLAR_SIZES, ...fromVariants]));
  });
  const [customFitInput, setCustomFitInput] = useState('');
  const [customSizeInput, setCustomSizeInput] = useState('');
  const [selectedFits, setSelectedFits] = useState<string[]>(['Regular Fit', 'Slim Fit']);
  const [selectedSizes, setSelectedSizes] = useState<string[]>(['34 / 2XS', '40 / M', '45 / 3XL']);
  const [priceEn, setPriceEn] = useState('');
  const [priceNo, setPriceNo] = useState('');
  const [priceIt, setPriceIt] = useState('');
  const [priceVn, setPriceVn] = useState('');
  const [stockEn, setStockEn] = useState('');
  const [stockNo, setStockNo] = useState('');
  const [stockIt, setStockIt] = useState('');
  const [stockVn, setStockVn] = useState('');
  const [filterPid, setFilterPid] = useState<number | 'all'>('all');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const canPrice = hasPermission(authUser, 'manage_pricing');
  const canStock = hasPermission(authUser, 'manage_inventory');

  const usableCategories = useMemo(() => {
    const usable = categories.filter((c) => c.slug !== 'all' && c.slug !== 'b2b');
    const parents = usable.filter((c) => !c.parent_id);
    const ordered: Array<{ slug: string; label: string; isChild: boolean }> = [];
    parents.forEach((par) => {
      ordered.push({ slug: par.slug, label: par.name_en, isChild: false });
      usable
        .filter((ch) => ch.parent_id === par.id)
        .forEach((ch) =>
          ordered.push({ slug: ch.slug, label: `↳ ${ch.name_en}`, isChild: true })
        );
    });
    usable
      .filter((c) => !ordered.some((o) => o.slug === c.slug))
      .forEach((c) => ordered.push({ slug: c.slug, label: c.name_en, isChild: Boolean(c.parent_id) }));
    return ordered;
  }, [categories]);

  const filteredProducts = useMemo(() => {
    const q = productQuery.trim().toLowerCase();
    if (!q) return products;
    return products.filter(
      (p) =>
        p.sku.toLowerCase().includes(q) ||
        (p.localizations?.en?.title || p.title).toLowerCase().includes(q) ||
        p.category_slug.toLowerCase().includes(q)
    );
  }, [products, productQuery]);

  const toggleItem = <T,>(arr: T[], item: T, setArr: (v: T[]) => void) => {
    setArr(arr.includes(item) ? arr.filter((x) => x !== item) : [...arr, item]);
  };

  const handleAddCustomFit = () => {
    const clean = customFitInput.trim();
    if (!clean) return;
    setAvailableFits((prev) => (prev.includes(clean) ? prev : [...prev, clean]));
    setSelectedFits((prev) => (prev.includes(clean) ? prev : [...prev, clean]));
    setCustomFitInput('');
  };

  const handleAddCustomSize = () => {
    const clean = customSizeInput.trim();
    if (!clean) return;
    setAvailableSizes((prev) => (prev.includes(clean) ? prev : [...prev, clean]));
    setSelectedSizes((prev) => (prev.includes(clean) ? prev : [...prev, clean]));
    setCustomSizeInput('');
  };

  const handleBulkSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const hasTarget =
      targetScope === 'categories'
        ? selectedCategorySlugs.length > 0
        : selectedProductIds.length > 0;
    if (!hasTarget || selectedFits.length === 0 || selectedSizes.length === 0) {
      setFeedback(
        targetScope === 'categories'
          ? 'Select at least one category, one fit, and one size.'
          : 'Select at least one shirt, one fit, and one size.'
      );
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/admin/variants/bulk', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          productIds: targetScope === 'products' ? selectedProductIds : undefined,
          categorySlugs: targetScope === 'categories' ? selectedCategorySlugs : undefined,
          fits: selectedFits,
          sizes: selectedSizes,
          price_en: priceEn !== '' ? Number(priceEn) : null,
          price_no: priceNo !== '' ? Number(priceNo) : null,
          price_it: priceIt !== '' ? Number(priceIt) : null,
          price_vn: priceVn !== '' ? Number(priceVn) : null,
          stock_en: stockEn !== '' ? Number(stockEn) : undefined,
          stock_no: stockNo !== '' ? Number(stockNo) : undefined,
          stock_it: stockIt !== '' ? Number(stockIt) : undefined,
          stock_vn: stockVn !== '' ? Number(stockVn) : undefined,
          active: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback(data.error || 'Variant update failed.');
        return;
      }
      setFeedback(
        `Applied ${data.affected} variation record(s) across ${data.matchedProducts ?? (targetScope === 'products' ? selectedProductIds.length : 'matched')} shirt(s).`
      );
      onRefresh();
    } finally {
      setBusy(false);
    }
  };

  const visibleVariants = useMemo(() => {
    return variants.filter((v) => filterPid === 'all' || v.product_id === filterPid);
  }, [variants, filterPid]);

  const productTitleById = useMemo(() => {
    const m = new Map<number, string>();
    for (const p of products) m.set(p.id, `${p.sku} · ${p.localizations?.en?.title || p.title}`);
    return m;
  }, [products]);

  return (
    <div className="space-y-6">
      <div className="border-b border-neutral-200 pb-3">
        <h1 className="text-base font-semibold uppercase tracking-wide flex items-center gap-2">
          <Layers className="w-4 h-4 text-[#142B4E]" />
          <span>Bulk Fit × Size Variations Matrix</span>
        </h1>
        <p className="text-xs text-neutral-500 mt-0.5">
          Apply default or custom Body Fits and Sizes either to entire parent/child categories or specific shirts, with per-variation pricing and stock.
        </p>
      </div>

      <form
        onSubmit={handleBulkSave}
        className="border border-neutral-200 bg-[#FAFAFA] p-5 space-y-4 text-xs"
      >
        {/* Step 1: Scope Switcher (Categories vs Specific Products) */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold uppercase tracking-wider text-neutral-600">
              1. Application Scope
            </span>
            <div
              role="group"
              aria-label="Variations application scope"
              className="inline-flex bg-white border border-neutral-300 p-0.5 rounded"
            >
              <button
                type="button"
                data-testid="variant-scope-categories"
                onClick={() => setTargetScope('categories')}
                className={`px-3 py-1 text-[11px] font-medium cursor-pointer rounded-sm ${
                  targetScope === 'categories'
                    ? 'bg-[#142B4E] text-white'
                    : 'text-neutral-700 hover:bg-neutral-100'
                }`}
              >
                Apply to Entire Category(ies)
              </button>
              <button
                type="button"
                data-testid="variant-scope-products"
                onClick={() => setTargetScope('products')}
                className={`px-3 py-1 text-[11px] font-medium cursor-pointer rounded-sm ${
                  targetScope === 'products'
                    ? 'bg-[#142B4E] text-white'
                    : 'text-neutral-700 hover:bg-neutral-100'
                }`}
              >
                Apply to Specific Product(s)
              </button>
            </div>
          </div>

          {targetScope === 'categories' ? (
            <div className="bg-white border border-neutral-200 p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium text-neutral-600">
                  Chosen Categories ({selectedCategorySlugs.length} selected — automatically includes subcategories & matching shirts)
                </span>
                <div className="flex gap-3">
                  <button
                    type="button"
                    onClick={() => setSelectedCategorySlugs(usableCategories.map((c) => c.slug))}
                    className="text-[#142B4E] hover:underline cursor-pointer"
                  >
                    Select All
                  </button>
                  {selectedCategorySlugs.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setSelectedCategorySlugs([])}
                      className="text-neutral-500 hover:underline cursor-pointer"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap gap-2 max-h-44 overflow-y-auto pt-1">
                {usableCategories.map((cat) => {
                  const active = selectedCategorySlugs.includes(cat.slug);
                  return (
                    <button
                      key={cat.slug}
                      type="button"
                      onClick={() =>
                        toggleItem(selectedCategorySlugs, cat.slug, setSelectedCategorySlugs)
                      }
                      className={`px-3 py-1.5 border text-[11px] cursor-pointer ${
                        active
                          ? 'bg-[#142B4E] text-white border-[#142B4E]'
                          : 'bg-white text-neutral-700 border-neutral-300 hover:border-neutral-400'
                      } ${cat.isChild ? 'pl-4' : 'font-medium'}`}
                    >
                      {cat.label}
                    </button>
                  );
                })}
                {usableCategories.length === 0 && (
                  <span className="text-neutral-500">No categories loaded.</span>
                )}
              </div>
            </div>
          ) : (
            <div className="bg-white border border-neutral-200 p-3 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <input
                  type="search"
                  value={productQuery}
                  onChange={(e) => setProductQuery(e.target.value)}
                  placeholder="Filter shirts by SKU, title, or category..."
                  className="px-2.5 py-1.5 border border-neutral-300 text-xs w-full sm:w-72 outline-none focus:border-[#142B4E]"
                />
                <div className="flex items-center gap-3 text-[11px]">
                  <span className="text-neutral-500">{selectedProductIds.length} selected</span>
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedProductIds((prev) =>
                        Array.from(new Set([...prev, ...filteredProducts.map((p) => p.id)]))
                      )
                    }
                    className="text-[#142B4E] hover:underline cursor-pointer"
                  >
                    Select Filtered ({filteredProducts.length})
                  </button>
                  {selectedProductIds.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setSelectedProductIds([])}
                      className="text-neutral-500 hover:underline cursor-pointer"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap gap-2 max-h-44 overflow-y-auto pt-1">
                {filteredProducts.map((p) => {
                  const active = selectedProductIds.includes(p.id);
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => toggleItem(selectedProductIds, p.id, setSelectedProductIds)}
                      className={`px-3 py-1.5 border text-[11px] cursor-pointer ${
                        active
                          ? 'bg-[#142B4E] text-white border-[#142B4E]'
                          : 'bg-white text-neutral-700 border-neutral-300'
                      }`}
                    >
                      <span className="font-mono-tabular">{p.sku}</span> ·{' '}
                      {p.localizations?.en?.title || p.title}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Step 2: Fits & Sizes (with Custom Fit & Custom Size builders) */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-2">
            <div className="font-semibold uppercase tracking-wider text-neutral-600">
              2. Body Fits & Custom Cuts ({selectedFits.length})
            </div>
            <div className="flex flex-wrap gap-2">
              {availableFits.map((fit) => {
                const active = selectedFits.includes(fit);
                return (
                  <button
                    key={fit}
                    type="button"
                    onClick={() => toggleItem(selectedFits, fit, setSelectedFits)}
                    className={`px-3 py-1.5 border text-xs cursor-pointer ${
                      active
                        ? 'bg-[#142B4E] text-white border-[#142B4E]'
                        : 'bg-white text-neutral-700 border-neutral-300'
                    }`}
                  >
                    {fit}
                  </button>
                );
              })}
            </div>
            <div className="flex items-center gap-1.5 pt-1">
              <input
                type="text"
                value={customFitInput}
                onChange={(e) => setCustomFitInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddCustomFit();
                  }
                }}
                placeholder="Add custom fit (e.g. Tailored Fit, Relaxed Fit)"
                className="flex-1 px-2.5 py-1.5 border border-neutral-300 bg-white text-[11px] outline-none focus:border-[#142B4E]"
              />
              <button
                type="button"
                onClick={handleAddCustomFit}
                className="px-3 py-1.5 border border-[#142B4E] text-[#142B4E] hover:bg-[#142B4E] hover:text-white text-[11px] font-medium cursor-pointer"
              >
                + Add Fit
              </button>
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-semibold uppercase tracking-wider text-neutral-600">
                3. Sizes & Collar Measurements ({selectedSizes.length})
              </span>
              <button
                type="button"
                onClick={() => setSelectedSizes([...availableSizes])}
                className="text-[#142B4E] hover:underline cursor-pointer"
              >
                Select All Sizes
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
              {availableSizes.map((sz) => {
                const active = selectedSizes.includes(sz);
                return (
                  <button
                    key={sz}
                    type="button"
                    onClick={() => toggleItem(selectedSizes, sz, setSelectedSizes)}
                    className={`px-2.5 py-1 border font-mono-tabular text-[11px] cursor-pointer ${
                      active
                        ? 'bg-[#142B4E] text-white border-[#142B4E]'
                        : 'bg-white text-neutral-700 border-neutral-300'
                    }`}
                  >
                    {sz}
                  </button>
                );
              })}
            </div>
            <div className="flex items-center gap-1.5 pt-1">
              <input
                type="text"
                value={customSizeInput}
                onChange={(e) => setCustomSizeInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddCustomSize();
                  }
                }}
                placeholder="Add custom size (e.g. 46 / 4XL, One Size, S-Tall)"
                className="flex-1 px-2.5 py-1.5 border border-neutral-300 bg-white text-[11px] outline-none focus:border-[#142B4E]"
              />
              <button
                type="button"
                onClick={handleAddCustomSize}
                className="px-3 py-1.5 border border-[#142B4E] text-[#142B4E] hover:bg-[#142B4E] hover:text-white text-[11px] font-medium cursor-pointer"
              >
                + Add Size
              </button>
            </div>
          </div>
        </div>

        {/* Step 4: Optional Regional Price & Stock Overrides */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-black/10">
          <div>
            <label className="block text-[10px] text-neutral-500 mb-1">EN Price Override (USD)</label>
            <input
              type="number"
              step="any"
              disabled={!canPrice}
              value={priceEn}
              onChange={(e) => setPriceEn(e.target.value)}
              placeholder="Base price if blank"
              className="w-full px-2.5 py-1.5 border border-neutral-300 bg-white font-mono-tabular disabled:bg-neutral-100"
            />
          </div>
          <div>
            <label className="block text-[10px] text-neutral-500 mb-1">NO Price Override (NOK)</label>
            <input
              type="number"
              step="any"
              disabled={!canPrice}
              value={priceNo}
              onChange={(e) => setPriceNo(e.target.value)}
              placeholder="Base price if blank"
              className="w-full px-2.5 py-1.5 border border-neutral-300 bg-white font-mono-tabular disabled:bg-neutral-100"
            />
          </div>
          <div>
            <label className="block text-[10px] text-neutral-500 mb-1">IT Price Override (EUR)</label>
            <input
              type="number"
              step="any"
              disabled={!canPrice}
              value={priceIt}
              onChange={(e) => setPriceIt(e.target.value)}
              placeholder="Base price if blank"
              className="w-full px-2.5 py-1.5 border border-neutral-300 bg-white font-mono-tabular disabled:bg-neutral-100"
            />
          </div>
          <div>
            <label className="block text-[10px] text-neutral-500 mb-1">VN Price Override (VND)</label>
            <input
              type="number"
              step="any"
              disabled={!canPrice}
              value={priceVn}
              onChange={(e) => setPriceVn(e.target.value)}
              placeholder="Base price if blank"
              className="w-full px-2.5 py-1.5 border border-neutral-300 bg-white font-mono-tabular disabled:bg-neutral-100"
            />
          </div>

          <div>
            <label className="block text-[10px] text-neutral-500 mb-1">EN Stock Qty</label>
            <input
              type="number"
              disabled={!canStock}
              value={stockEn}
              onChange={(e) => setStockEn(e.target.value)}
              placeholder="e.g. 12"
              className="w-full px-2.5 py-1.5 border border-neutral-300 bg-white font-mono-tabular disabled:bg-neutral-100"
            />
          </div>
          <div>
            <label className="block text-[10px] text-neutral-500 mb-1">NO Stock Qty</label>
            <input
              type="number"
              disabled={!canStock}
              value={stockNo}
              onChange={(e) => setStockNo(e.target.value)}
              placeholder="e.g. 14"
              className="w-full px-2.5 py-1.5 border border-neutral-300 bg-white font-mono-tabular disabled:bg-neutral-100"
            />
          </div>
          <div>
            <label className="block text-[10px] text-neutral-500 mb-1">IT Stock Qty</label>
            <input
              type="number"
              disabled={!canStock}
              value={stockIt}
              onChange={(e) => setStockIt(e.target.value)}
              placeholder="e.g. 18"
              className="w-full px-2.5 py-1.5 border border-neutral-300 bg-white font-mono-tabular disabled:bg-neutral-100"
            />
          </div>
          <div>
            <label className="block text-[10px] text-neutral-500 mb-1">VN Stock Qty</label>
            <input
              type="number"
              disabled={!canStock}
              value={stockVn}
              onChange={(e) => setStockVn(e.target.value)}
              placeholder="e.g. 10"
              className="w-full px-2.5 py-1.5 border border-neutral-300 bg-white font-mono-tabular disabled:bg-neutral-100"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          {feedback ? (
            <span className="text-[#4F8A47] font-medium">{feedback}</span>
          ) : (
            <span className="text-neutral-500">
              {targetScope === 'categories'
                ? `${selectedCategorySlugs.length} category(ies) × ${selectedFits.length} fit(s) × ${selectedSizes.length} size(s)`
                : `Total combinations in batch: ${selectedProductIds.length * selectedFits.length * selectedSizes.length}`}
            </span>
          )}
          <button
            type="submit"
            disabled={busy}
            className="px-5 py-2 bg-[#142B4E] hover:bg-[#0f213d] text-white uppercase tracking-wider font-medium cursor-pointer"
          >
            {busy ? 'Saving Matrix...' : 'Bulk Apply Fit & Size Variations'}
          </button>
        </div>
      </form>

      {/* Active Variant List */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-semibold uppercase tracking-wider text-neutral-600">
            Saved Variant Overrides ({visibleVariants.length})
          </span>
          <select
            value={filterPid}
            onChange={(e) =>
              setFilterPid(e.target.value === 'all' ? 'all' : Number(e.target.value))
            }
            className="px-3 py-1.5 border border-neutral-300 bg-white text-xs"
          >
            <option value="all">All Products</option>
            {products.map((p) => (
              <option key={p.id} value={p.id}>
                {p.sku} · {p.localizations?.en?.title || p.title}
              </option>
            ))}
          </select>
        </div>

        <div className="border border-neutral-200 bg-white overflow-x-auto max-h-96 overflow-y-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-[#F7F7F7] border-b border-neutral-200 text-neutral-600 uppercase text-[11px] sticky top-0">
              <tr>
                <th className="p-3">Shirt / Variant SKU</th>
                <th className="p-3">Fit</th>
                <th className="p-3">Size</th>
                <th className="p-3">Price Overrides (EN / NO / IT / VN)</th>
                <th className="p-3">Stock (EN / NO / IT / VN)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {visibleVariants.map((v) => (
                <tr key={`${v.product_id}-${v.fit}-${v.size_label}`} className="hover:bg-neutral-50">
                  <td className="p-3">
                    <div className="font-mono-tabular font-semibold text-[#142B4E]">
                      {v.sku_variant}
                    </div>
                    <div className="text-[11px] text-neutral-500">
                      {productTitleById.get(v.product_id) || `#${v.product_id}`}
                    </div>
                  </td>
                  <td className="p-3">{v.fit}</td>
                  <td className="p-3 font-mono-tabular">{v.size_label}</td>
                  <td className="p-3 font-mono-tabular text-[11px]">
                    {[
                      v.price_en ? formatRegionalPrice(v.price_en, 'en') : 'Base',
                      v.price_no ? formatRegionalPrice(v.price_no, 'no') : 'Base',
                      v.price_it ? formatRegionalPrice(v.price_it, 'it') : 'Base',
                      v.price_vn ? formatRegionalPrice(v.price_vn, 'vn') : 'Base',
                    ].join(' · ')}
                  </td>
                  <td className="p-3 font-mono-tabular">
                    {v.stock_en} / {v.stock_no} / {v.stock_it} / {v.stock_vn}
                  </td>
                </tr>
              ))}
              {visibleVariants.length === 0 && (
                <tr>
                  <td colSpan={5} className="p-6 text-center text-neutral-500">
                    No variation overrides yet. Select fits and sizes above to bulk-generate matrix rules.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

type StockPanelTab = 'adjustments' | 'ledger' | 'warehouses' | 'suppliers' | 'bulk';

const STOCK_TABS: Array<{ key: StockPanelTab; label: string }> = [
  { key: 'adjustments', label: 'Stock Adjustments' },
  { key: 'ledger', label: 'Ledger' },
  { key: 'warehouses', label: 'Warehouses' },
  { key: 'suppliers', label: 'Suppliers' },
  { key: 'bulk', label: 'Bulk Stock' },
];

const REGION_OPTIONS: Array<{ code: RegionCode; label: string }> = [
  { code: 'en', label: 'EN · Treviso Hub' },
  { code: 'no', label: 'NO · Oslo Warehouse' },
  { code: 'it', label: 'IT · Milano Atelier' },
  { code: 'vn', label: 'VN · Saigon Dispatch' },
];

const emptyWarehouseForm = {
  code: '',
  name: '',
  region_code: 'en' as RegionCode,
  address: '',
  contact_name: '',
  contact_email: '',
  contact_phone: '',
};

const emptySupplierForm = {
  code: '',
  name: '',
  contact_name: '',
  contact_email: '',
  contact_phone: '',
  country: '',
  notes: '',
};

type BulkStockRow = {
  sku: string;
  regionCode: RegionCode;
  mode: 'delta' | 'set';
  qty: string;
  reason: string;
  warehouseId: string;
  supplierId: string;
};

const emptyBulkRow = (): BulkStockRow => ({
  sku: '',
  regionCode: 'en',
  mode: 'delta',
  qty: '0',
  reason: 'bulk_stock_adjust',
  warehouseId: '',
  supplierId: '',
});

export const StockManagementPanel: React.FC<{
  authToken: string;
  products: Product[];
  movements: StockMovement[];
  onRefresh: () => void;
}> = ({ authToken, products: unsortedProducts, movements, onRefresh }) => {
  const products = useMemo(() => sortAdminProducts(unsortedProducts), [unsortedProducts]);
  const [tab, setTab] = useState<StockPanelTab>('adjustments');
  const [productId, setProductId] = useState<number>(products[0]?.id || 1);
  const [regionCode, setRegionCode] = useState<RegionCode>('en');
  const [mode, setMode] = useState<'delta' | 'set'>('delta');
  const [qty, setQty] = useState<number>(10);
  const [reason, setReason] = useState<string>('supplier_restock');
  const [warehouseId, setWarehouseId] = useState<string>('');
  const [supplierId, setSupplierId] = useState<string>('');
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [warehouseForm, setWarehouseForm] = useState(emptyWarehouseForm);
  const [supplierForm, setSupplierForm] = useState(emptySupplierForm);
  const [editingWarehouseId, setEditingWarehouseId] = useState<number | null>(null);
  const [editingSupplierId, setEditingSupplierId] = useState<number | null>(null);
  const [bulkRows, setBulkRows] = useState<BulkStockRow[]>([emptyBulkRow(), emptyBulkRow(), emptyBulkRow()]);
  const [bulkPaste, setBulkPaste] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const authHeaders = useMemo(
    () => ({
      'Content-Type': 'application/json',
      Authorization: `Bearer ${authToken}`,
    }),
    [authToken]
  );

  const activeWarehouses = useMemo(
    () => warehouses.filter((w) => Boolean(w.active)),
    [warehouses]
  );
  const activeSuppliers = useMemo(
    () => suppliers.filter((s) => Boolean(s.active)),
    [suppliers]
  );

  const loadWarehousesAndSuppliers = async () => {
    try {
      const [whRes, supRes] = await Promise.all([
        fetch('/api/admin/warehouses', { headers: { Authorization: `Bearer ${authToken}` } }),
        fetch('/api/admin/suppliers', { headers: { Authorization: `Bearer ${authToken}` } }),
      ]);
      const whData = await whRes.json();
      const supData = await supRes.json();
      if (whRes.ok) setWarehouses(whData.warehouses || []);
      if (supRes.ok) setSuppliers(supData.suppliers || []);
    } catch {
      setFeedback('Could not load warehouses/suppliers.');
    }
  };

  useEffect(() => {
    void loadWarehousesAndSuppliers();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authToken]);

  useEffect(() => {
    if (products.length > 0 && !products.some((p) => p.id === productId)) {
      setProductId(products[0].id);
    }
  }, [products, productId]);

  const handleRefreshAll = () => {
    onRefresh();
    void loadWarehousesAndSuppliers();
  };

  const handleAdjust = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/admin/stock/adjust', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          productId,
          regionCode,
          mode,
          qty,
          reason,
          warehouse_id: warehouseId ? Number(warehouseId) : null,
          supplier_id: supplierId ? Number(supplierId) : null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback(data.error || 'Adjustment failed.');
        return;
      }
      setFeedback(`Updated warehouse stock: ${data.previous_qty} → ${data.new_qty} units.`);
      onRefresh();
    } finally {
      setBusy(false);
    }
  };

  const handleSaveWarehouse = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    try {
      const isEdit = editingWarehouseId !== null;
      const res = await fetch(
        isEdit ? `/api/admin/warehouses/${editingWarehouseId}` : '/api/admin/warehouses',
        {
          method: isEdit ? 'PATCH' : 'POST',
          headers: authHeaders,
          body: JSON.stringify(warehouseForm),
        }
      );
      const data = await res.json();
      if (!res.ok) {
        setFeedback(data.error || 'Warehouse save failed.');
        return;
      }
      setFeedback(isEdit ? 'Warehouse updated.' : 'Warehouse created.');
      setWarehouseForm(emptyWarehouseForm);
      setEditingWarehouseId(null);
      await loadWarehousesAndSuppliers();
    } finally {
      setBusy(false);
    }
  };

  const handleToggleWarehouse = async (wh: Warehouse) => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await fetch(`/api/admin/warehouses/${wh.id}`, {
        method: 'PATCH',
        headers: authHeaders,
        body: JSON.stringify({ active: !Boolean(wh.active) }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback(data.error || 'Warehouse update failed.');
        return;
      }
      await loadWarehousesAndSuppliers();
    } finally {
      setBusy(false);
    }
  };

  const startEditWarehouse = (wh: Warehouse) => {
    setEditingWarehouseId(wh.id);
    setWarehouseForm({
      code: wh.code,
      name: wh.name,
      region_code: (wh.region_code as RegionCode) || 'en',
      address: wh.address || '',
      contact_name: wh.contact_name || '',
      contact_email: wh.contact_email || '',
      contact_phone: wh.contact_phone || '',
    });
    setTab('warehouses');
  };

  const handleSaveSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    try {
      const isEdit = editingSupplierId !== null;
      const res = await fetch(
        isEdit ? `/api/admin/suppliers/${editingSupplierId}` : '/api/admin/suppliers',
        {
          method: isEdit ? 'PATCH' : 'POST',
          headers: authHeaders,
          body: JSON.stringify(supplierForm),
        }
      );
      const data = await res.json();
      if (!res.ok) {
        setFeedback(data.error || 'Supplier save failed.');
        return;
      }
      setFeedback(isEdit ? 'Supplier updated.' : 'Supplier created.');
      setSupplierForm(emptySupplierForm);
      setEditingSupplierId(null);
      await loadWarehousesAndSuppliers();
    } finally {
      setBusy(false);
    }
  };

  const handleToggleSupplier = async (sup: Supplier) => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await fetch(`/api/admin/suppliers/${sup.id}`, {
        method: 'PATCH',
        headers: authHeaders,
        body: JSON.stringify({ active: !Boolean(sup.active) }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback(data.error || 'Supplier update failed.');
        return;
      }
      await loadWarehousesAndSuppliers();
    } finally {
      setBusy(false);
    }
  };

  const startEditSupplier = (sup: Supplier) => {
    setEditingSupplierId(sup.id);
    setSupplierForm({
      code: sup.code,
      name: sup.name,
      contact_name: sup.contact_name || '',
      contact_email: sup.contact_email || '',
      contact_phone: sup.contact_phone || '',
      country: sup.country || '',
      notes: sup.notes || '',
    });
    setTab('suppliers');
  };

  const applyBulkPaste = () => {
    const lines = bulkPaste
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    if (lines.length === 0) return;
    const parsed: BulkStockRow[] = lines.map((line) => {
      const parts = line.split(/[,\t;]/).map((p) => p.trim());
      const sku = parts[0] || '';
      const region = (parts[1] || 'en').toLowerCase() as RegionCode;
      const qtyVal = parts[2] || '0';
      const modeVal = (parts[3] || 'delta').toLowerCase() === 'set' ? 'set' : 'delta';
      const reasonVal = parts[4] || 'bulk_stock_adjust';
      return {
        sku,
        regionCode: ['en', 'no', 'it', 'vn'].includes(region) ? region : 'en',
        mode: modeVal,
        qty: qtyVal,
        reason: reasonVal,
        warehouseId: '',
        supplierId: '',
      };
    });
    setBulkRows(parsed.length > 0 ? parsed : [emptyBulkRow()]);
    setFeedback(`Parsed ${parsed.length} bulk rows from paste.`);
  };

  const handleBulkSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const rows = bulkRows
      .filter((r) => r.sku.trim())
      .map((r) => ({
        sku: r.sku.trim(),
        regionCode: r.regionCode,
        mode: r.mode,
        qty: Number(r.qty),
        reason: r.reason || 'bulk_stock_adjust',
        warehouse_id: r.warehouseId ? Number(r.warehouseId) : null,
        supplier_id: r.supplierId ? Number(r.supplierId) : null,
      }));
    if (rows.length === 0) {
      setFeedback('Add at least one SKU row.');
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/admin/stock/adjust-bulk', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ rows }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback(data.error || 'Bulk adjustment failed.');
        return;
      }
      const failed = (data.results || []).filter((r: { ok: boolean }) => !r.ok).length;
      setFeedback(
        `Bulk complete: ${data.adjusted}/${data.total} adjusted${failed ? ` · ${failed} failed` : ''}.`
      );
      onRefresh();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="border-b border-neutral-200 pb-3 flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-base font-semibold uppercase tracking-wide flex items-center gap-2">
            <PackageCheck className="w-4 h-4 text-[#142B4E]" />
            <span>Stock & Inventory</span>
          </h1>
          <p className="text-xs text-neutral-500 mt-0.5">
            Adjust regional stock, audit movements, and manage warehouses & suppliers.
          </p>
        </div>
        <button
          type="button"
          onClick={handleRefreshAll}
          className="px-3 py-1.5 border border-neutral-300 bg-white hover:bg-neutral-50 text-xs inline-flex items-center gap-1.5 cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Refresh</span>
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2 border-b border-neutral-200 pb-2">
        <label className="sr-only" htmlFor="stock-panel-tab">
          Inventory section
        </label>
        <select
          id="stock-panel-tab"
          value={tab}
          onChange={(e) => setTab(e.target.value as StockPanelTab)}
          className="sm:hidden w-full px-3 py-2 text-xs border border-neutral-300 bg-white"
        >
          {STOCK_TABS.map((t) => (
            <option key={t.key} value={t.key}>
              {t.label}
            </option>
          ))}
        </select>
        <div className="hidden sm:flex flex-wrap gap-1">
          {STOCK_TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => setTab(t.key)}
              className={`px-3 py-1.5 text-xs uppercase tracking-wider cursor-pointer ${
                tab === t.key
                  ? 'bg-[#142B4E] text-white'
                  : 'bg-white border border-neutral-300 text-neutral-700 hover:bg-neutral-50'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {feedback && (
        <div className="text-xs text-[#4F8A47] font-medium border border-[#d8ebd4] bg-[#f4faf3] px-3 py-2">
          {feedback}
        </div>
      )}

      {tab === 'adjustments' && (
        <form
          onSubmit={handleAdjust}
          className="border border-neutral-200 bg-[#FAFAFA] p-5 grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-6 gap-3 items-end text-xs"
        >
          <div className="sm:col-span-2">
            <label className="block text-[11px] text-neutral-600 mb-1">Shirt SKU</label>
            <select
              value={productId}
              onChange={(e) => setProductId(Number(e.target.value))}
              className="w-full px-2.5 py-2 border border-neutral-300 bg-white"
            >
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.sku} · {p.localizations?.en?.title || p.title}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] text-neutral-600 mb-1">Region</label>
            <select
              value={regionCode}
              onChange={(e) => setRegionCode(e.target.value as RegionCode)}
              className="w-full px-2.5 py-2 border border-neutral-300 bg-white"
            >
              {REGION_OPTIONS.map((r) => (
                <option key={r.code} value={r.code}>
                  {r.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] text-neutral-600 mb-1">Warehouse</label>
            <select
              value={warehouseId}
              onChange={(e) => setWarehouseId(e.target.value)}
              className="w-full px-2.5 py-2 border border-neutral-300 bg-white"
            >
              <option value="">— Optional —</option>
              {activeWarehouses.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.code} · {w.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] text-neutral-600 mb-1">Supplier</label>
            <select
              value={supplierId}
              onChange={(e) => setSupplierId(e.target.value)}
              className="w-full px-2.5 py-2 border border-neutral-300 bg-white"
            >
              <option value="">— Optional —</option>
              {activeSuppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.code} · {s.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] text-neutral-600 mb-1">Mode & Qty</label>
            <div className="flex gap-1">
              <select
                value={mode}
                onChange={(e) => setMode(e.target.value as 'delta' | 'set')}
                className="w-1/2 px-2 py-2 border border-neutral-300 bg-white"
              >
                <option value="delta">+/-</option>
                <option value="set">Set</option>
              </select>
              <input
                type="number"
                value={qty}
                onChange={(e) => setQty(Number(e.target.value))}
                className="w-1/2 px-2 py-2 border border-neutral-300 bg-white font-mono-tabular"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] text-neutral-600 mb-1">Reason</label>
            <select
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="w-full px-2.5 py-2 border border-neutral-300 bg-white"
            >
              <option value="supplier_restock">Supplier Restock</option>
              <option value="manual_warehouse_count">Physical Inventory Count</option>
              <option value="damage_writeoff">Damage / Shrinkage</option>
            </select>
          </div>

          <button
            type="submit"
            disabled={busy}
            className="px-4 py-2 bg-[#142B4E] hover:bg-[#0f213d] text-white uppercase tracking-wider font-medium cursor-pointer"
          >
            {busy ? 'Saving...' : 'Adjust Stock'}
          </button>
        </form>
      )}

      {tab === 'ledger' && (
        <div className="border border-neutral-200 bg-white overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-[#F7F7F7] border-b border-neutral-200 text-neutral-600 uppercase text-[11px]">
              <tr>
                <th className="p-3">Time</th>
                <th className="p-3">SKU / Variant</th>
                <th className="p-3">Region</th>
                <th className="p-3">Warehouse</th>
                <th className="p-3">Supplier</th>
                <th className="p-3">Delta</th>
                <th className="p-3">Balance</th>
                <th className="p-3">Reason / Ref</th>
                <th className="p-3">Actor</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {movements.map((m) => (
                <tr key={m.id} className="hover:bg-neutral-50">
                  <td className="p-3 font-mono-tabular text-[11px] text-neutral-500">
                    {m.created_at}
                  </td>
                  <td className="p-3">
                    <div className="font-mono-tabular font-semibold">{m.sku}</div>
                    {m.variant_label && (
                      <div className="text-[11px] text-neutral-500">{m.variant_label}</div>
                    )}
                  </td>
                  <td className="p-3 uppercase font-mono-tabular">{m.region_code}</td>
                  <td className="p-3 text-neutral-600">
                    {m.warehouse_code || m.warehouse_name ? (
                      <>
                        <div className="font-mono-tabular">{m.warehouse_code}</div>
                        <div className="text-[11px] text-neutral-500">{m.warehouse_name}</div>
                      </>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td className="p-3 text-neutral-600">
                    {m.supplier_code || m.supplier_name ? (
                      <>
                        <div className="font-mono-tabular">{m.supplier_code}</div>
                        <div className="text-[11px] text-neutral-500">{m.supplier_name}</div>
                      </>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td className="p-3 font-mono-tabular font-semibold">
                    <span className={m.delta_qty >= 0 ? 'text-[#4F8A47]' : 'text-red-600'}>
                      {m.delta_qty >= 0 ? `+${m.delta_qty}` : m.delta_qty}
                    </span>
                  </td>
                  <td className="p-3 font-mono-tabular text-neutral-600">
                    {m.previous_qty} → <strong className="text-[#1A1A1A]">{m.new_qty}</strong>
                  </td>
                  <td className="p-3">
                    <span className="px-2 py-0.5 bg-neutral-100 text-[10px] uppercase font-mono-tabular">
                      {m.reason.replace(/_/g, ' ')}
                    </span>
                    <div className="text-[11px] font-mono-tabular text-neutral-500 mt-0.5">
                      {m.reference_id}
                    </div>
                  </td>
                  <td className="p-3 text-neutral-600">{m.actor_email}</td>
                </tr>
              ))}
              {movements.length === 0 && (
                <tr>
                  <td colSpan={9} className="p-6 text-center text-neutral-500">
                    No inventory movements recorded yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'warehouses' && (
        <div className="space-y-4">
          <form
            onSubmit={handleSaveWarehouse}
            className="border border-neutral-200 bg-[#FAFAFA] p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs"
          >
            <div>
              <label className="block text-[11px] text-neutral-600 mb-1">Code</label>
              <input
                value={warehouseForm.code}
                onChange={(e) => setWarehouseForm((f) => ({ ...f, code: e.target.value }))}
                className="w-full px-2.5 py-2 border border-neutral-300 bg-white font-mono-tabular"
                required
              />
            </div>
            <div>
              <label className="block text-[11px] text-neutral-600 mb-1">Name</label>
              <input
                value={warehouseForm.name}
                onChange={(e) => setWarehouseForm((f) => ({ ...f, name: e.target.value }))}
                className="w-full px-2.5 py-2 border border-neutral-300 bg-white"
                required
              />
            </div>
            <div>
              <label className="block text-[11px] text-neutral-600 mb-1">Region</label>
              <select
                value={warehouseForm.region_code}
                onChange={(e) =>
                  setWarehouseForm((f) => ({ ...f, region_code: e.target.value as RegionCode }))
                }
                className="w-full px-2.5 py-2 border border-neutral-300 bg-white"
              >
                {REGION_OPTIONS.map((r) => (
                  <option key={r.code} value={r.code}>
                    {r.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-neutral-600 mb-1">Address</label>
              <input
                value={warehouseForm.address}
                onChange={(e) => setWarehouseForm((f) => ({ ...f, address: e.target.value }))}
                className="w-full px-2.5 py-2 border border-neutral-300 bg-white"
              />
            </div>
            <div>
              <label className="block text-[11px] text-neutral-600 mb-1">Contact Name</label>
              <input
                value={warehouseForm.contact_name}
                onChange={(e) => setWarehouseForm((f) => ({ ...f, contact_name: e.target.value }))}
                className="w-full px-2.5 py-2 border border-neutral-300 bg-white"
              />
            </div>
            <div>
              <label className="block text-[11px] text-neutral-600 mb-1">Contact Email</label>
              <input
                type="email"
                value={warehouseForm.contact_email}
                onChange={(e) => setWarehouseForm((f) => ({ ...f, contact_email: e.target.value }))}
                className="w-full px-2.5 py-2 border border-neutral-300 bg-white"
              />
            </div>
            <div>
              <label className="block text-[11px] text-neutral-600 mb-1">Contact Phone</label>
              <input
                value={warehouseForm.contact_phone}
                onChange={(e) => setWarehouseForm((f) => ({ ...f, contact_phone: e.target.value }))}
                className="w-full px-2.5 py-2 border border-neutral-300 bg-white"
              />
            </div>
            <div className="flex items-end gap-2">
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 bg-[#142B4E] hover:bg-[#0f213d] text-white uppercase tracking-wider font-medium cursor-pointer"
              >
                {editingWarehouseId ? 'Update Warehouse' : 'Create Warehouse'}
              </button>
              {editingWarehouseId !== null && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingWarehouseId(null);
                    setWarehouseForm(emptyWarehouseForm);
                  }}
                  className="px-3 py-2 border border-neutral-300 bg-white hover:bg-neutral-50 cursor-pointer"
                >
                  Cancel
                </button>
              )}
            </div>
          </form>

          <div className="border border-neutral-200 bg-white overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-[#F7F7F7] border-b border-neutral-200 text-neutral-600 uppercase text-[11px]">
                <tr>
                  <th className="p-3">Code</th>
                  <th className="p-3">Name</th>
                  <th className="p-3">Region</th>
                  <th className="p-3">Contact</th>
                  <th className="p-3">Status</th>
                  <th className="p-3">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {warehouses.map((w) => (
                  <tr key={w.id} className="hover:bg-neutral-50">
                    <td className="p-3 font-mono-tabular font-semibold">{w.code}</td>
                    <td className="p-3">
                      <div>{w.name}</div>
                      {w.address && (
                        <div className="text-[11px] text-neutral-500 mt-0.5">{w.address}</div>
                      )}
                    </td>
                    <td className="p-3 uppercase font-mono-tabular">{w.region_code}</td>
                    <td className="p-3 text-neutral-600">
                      <div>{w.contact_name || '—'}</div>
                      <div className="text-[11px]">{w.contact_email}</div>
                      <div className="text-[11px]">{w.contact_phone}</div>
                    </td>
                    <td className="p-3">
                      <span
                        className={`px-2 py-0.5 text-[10px] uppercase font-mono-tabular ${
                          w.active ? 'bg-[#eaf5e8] text-[#4F8A47]' : 'bg-neutral-100 text-neutral-500'
                        }`}
                      >
                        {w.active ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                    <td className="p-3">
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => startEditWarehouse(w)}
                          className="px-2 py-1 border border-neutral-300 bg-white hover:bg-neutral-50 cursor-pointer"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleToggleWarehouse(w)}
                          className="px-2 py-1 border border-neutral-300 bg-white hover:bg-neutral-50 cursor-pointer"
                        >
                          {w.active ? 'Deactivate' : 'Activate'}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
                {warehouses.length === 0 && (
                  <tr>
                    <td colSpan={6} className="p-6 text-center text-neutral-500">
                      No warehouses yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'suppliers' && (
        <div className="space-y-4">
          <form
            onSubmit={handleSaveSupplier}
            className="border border-neutral-200 bg-[#FAFAFA] p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs"
          >
            <div>
              <label className="block text-[11px] text-neutral-600 mb-1">Code</label>
              <input
                value={supplierForm.code}
                onChange={(e) => setSupplierForm((f) => ({ ...f, code: e.target.value }))}
                className="w-full px-2.5 py-2 border border-neutral-300 bg-white font-mono-tabular"
                required
              />
            </div>
            <div>
              <label className="block text-[11px] text-neutral-600 mb-1">Name</label>
              <input
                value={supplierForm.name}
                onChange={(e) => setSupplierForm((f) => ({ ...f, name: e.target.value }))}
                className="w-full px-2.5 py-2 border border-neutral-300 bg-white"
                required
              />
            </div>
            <div>
              <label className="block text-[11px] text-neutral-600 mb-1">Country</label>
              <input
                value={supplierForm.country}
                onChange={(e) => setSupplierForm((f) => ({ ...f, country: e.target.value }))}
                className="w-full px-2.5 py-2 border border-neutral-300 bg-white"
              />
            </div>
            <div>
              <label className="block text-[11px] text-neutral-600 mb-1">Contact Name</label>
              <input
                value={supplierForm.contact_name}
                onChange={(e) => setSupplierForm((f) => ({ ...f, contact_name: e.target.value }))}
                className="w-full px-2.5 py-2 border border-neutral-300 bg-white"
              />
            </div>
            <div>
              <label className="block text-[11px] text-neutral-600 mb-1">Contact Email</label>
              <input
                type="email"
                value={supplierForm.contact_email}
                onChange={(e) => setSupplierForm((f) => ({ ...f, contact_email: e.target.value }))}
                className="w-full px-2.5 py-2 border border-neutral-300 bg-white"
              />
            </div>
            <div>
              <label className="block text-[11px] text-neutral-600 mb-1">Contact Phone</label>
              <input
                value={supplierForm.contact_phone}
                onChange={(e) => setSupplierForm((f) => ({ ...f, contact_phone: e.target.value }))}
                className="w-full px-2.5 py-2 border border-neutral-300 bg-white"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-[11px] text-neutral-600 mb-1">Notes</label>
              <input
                value={supplierForm.notes}
                onChange={(e) => setSupplierForm((f) => ({ ...f, notes: e.target.value }))}
                className="w-full px-2.5 py-2 border border-neutral-300 bg-white"
              />
            </div>
            <div className="flex items-end gap-2 lg:col-span-4">
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 bg-[#142B4E] hover:bg-[#0f213d] text-white uppercase tracking-wider font-medium cursor-pointer"
              >
                {editingSupplierId ? 'Update Supplier' : 'Create Supplier'}
              </button>
              {editingSupplierId !== null && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingSupplierId(null);
                    setSupplierForm(emptySupplierForm);
                  }}
                  className="px-3 py-2 border border-neutral-300 bg-white hover:bg-neutral-50 cursor-pointer"
                >
                  Cancel
                </button>
              )}
            </div>
          </form>

          <div className="border border-neutral-200 bg-white overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-[#F7F7F7] border-b border-neutral-200 text-neutral-600 uppercase text-[11px]">
                <tr>
                  <th className="p-3">Code</th>
                  <th className="p-3">Name</th>
                  <th className="p-3">Country</th>
                  <th className="p-3">Contact</th>
                  <th className="p-3">Status</th>
                  <th className="p-3">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {suppliers.map((s) => (
                  <tr key={s.id} className="hover:bg-neutral-50">
                    <td className="p-3 font-mono-tabular font-semibold">{s.code}</td>
                    <td className="p-3">
                      <div>{s.name}</div>
                      {s.notes && (
                        <div className="text-[11px] text-neutral-500 mt-0.5">{s.notes}</div>
                      )}
                    </td>
                    <td className="p-3">{s.country || '—'}</td>
                    <td className="p-3 text-neutral-600">
                      <div>{s.contact_name || '—'}</div>
                      <div className="text-[11px]">{s.contact_email}</div>
                      <div className="text-[11px]">{s.contact_phone}</div>
                    </td>
                    <td className="p-3">
                      <span
                        className={`px-2 py-0.5 text-[10px] uppercase font-mono-tabular ${
                          s.active ? 'bg-[#eaf5e8] text-[#4F8A47]' : 'bg-neutral-100 text-neutral-500'
                        }`}
                      >
                        {s.active ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                    <td className="p-3">
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => startEditSupplier(s)}
                          className="px-2 py-1 border border-neutral-300 bg-white hover:bg-neutral-50 cursor-pointer"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleToggleSupplier(s)}
                          className="px-2 py-1 border border-neutral-300 bg-white hover:bg-neutral-50 cursor-pointer"
                        >
                          {s.active ? 'Deactivate' : 'Activate'}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
                {suppliers.length === 0 && (
                  <tr>
                    <td colSpan={6} className="p-6 text-center text-neutral-500">
                      No suppliers yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'bulk' && (
        <form onSubmit={handleBulkSubmit} className="space-y-4">
          <div className="border border-neutral-200 bg-[#FAFAFA] p-5 space-y-3 text-xs">
            <div>
              <label className="block text-[11px] text-neutral-600 mb-1">
                Paste CSV / TSV rows (sku, region, qty, mode, reason)
              </label>
              <textarea
                value={bulkPaste}
                onChange={(e) => setBulkPaste(e.target.value)}
                rows={4}
                placeholder={'MN-L3,en,10,delta,supplier_restock\nMN-B1,no,5,set,manual_warehouse_count'}
                className="w-full px-2.5 py-2 border border-neutral-300 bg-white font-mono-tabular"
              />
              <button
                type="button"
                onClick={applyBulkPaste}
                className="mt-2 px-3 py-1.5 border border-neutral-300 bg-white hover:bg-neutral-50 cursor-pointer"
              >
                Parse Paste into Table
              </button>
            </div>
          </div>

          <div className="border border-neutral-200 bg-white overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-[#F7F7F7] border-b border-neutral-200 text-neutral-600 uppercase text-[11px]">
                <tr>
                  <th className="p-3">SKU</th>
                  <th className="p-3">Region</th>
                  <th className="p-3">Mode</th>
                  <th className="p-3">Qty</th>
                  <th className="p-3">Reason</th>
                  <th className="p-3">Warehouse</th>
                  <th className="p-3">Supplier</th>
                  <th className="p-3" />
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {bulkRows.map((row, idx) => (
                  <tr key={idx}>
                    <td className="p-2">
                      <input
                        value={row.sku}
                        onChange={(e) =>
                          setBulkRows((rows) =>
                            rows.map((r, i) => (i === idx ? { ...r, sku: e.target.value } : r))
                          )
                        }
                        className="w-full min-w-[100px] px-2 py-1.5 border border-neutral-300 font-mono-tabular"
                        placeholder="MN-L3"
                      />
                    </td>
                    <td className="p-2">
                      <select
                        value={row.regionCode}
                        onChange={(e) =>
                          setBulkRows((rows) =>
                            rows.map((r, i) =>
                              i === idx ? { ...r, regionCode: e.target.value as RegionCode } : r
                            )
                          )
                        }
                        className="w-full px-2 py-1.5 border border-neutral-300 bg-white"
                      >
                        {REGION_OPTIONS.map((r) => (
                          <option key={r.code} value={r.code}>
                            {r.code.toUpperCase()}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="p-2">
                      <select
                        value={row.mode}
                        onChange={(e) =>
                          setBulkRows((rows) =>
                            rows.map((r, i) =>
                              i === idx ? { ...r, mode: e.target.value as 'delta' | 'set' } : r
                            )
                          )
                        }
                        className="w-full px-2 py-1.5 border border-neutral-300 bg-white"
                      >
                        <option value="delta">+/-</option>
                        <option value="set">Set</option>
                      </select>
                    </td>
                    <td className="p-2">
                      <input
                        type="number"
                        value={row.qty}
                        onChange={(e) =>
                          setBulkRows((rows) =>
                            rows.map((r, i) => (i === idx ? { ...r, qty: e.target.value } : r))
                          )
                        }
                        className="w-20 px-2 py-1.5 border border-neutral-300 font-mono-tabular"
                      />
                    </td>
                    <td className="p-2">
                      <input
                        value={row.reason}
                        onChange={(e) =>
                          setBulkRows((rows) =>
                            rows.map((r, i) => (i === idx ? { ...r, reason: e.target.value } : r))
                          )
                        }
                        className="w-full min-w-[120px] px-2 py-1.5 border border-neutral-300"
                      />
                    </td>
                    <td className="p-2">
                      <select
                        value={row.warehouseId}
                        onChange={(e) =>
                          setBulkRows((rows) =>
                            rows.map((r, i) =>
                              i === idx ? { ...r, warehouseId: e.target.value } : r
                            )
                          )
                        }
                        className="w-full min-w-[140px] px-2 py-1.5 border border-neutral-300 bg-white"
                      >
                        <option value="">—</option>
                        {activeWarehouses.map((w) => (
                          <option key={w.id} value={w.id}>
                            {w.code}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="p-2">
                      <select
                        value={row.supplierId}
                        onChange={(e) =>
                          setBulkRows((rows) =>
                            rows.map((r, i) =>
                              i === idx ? { ...r, supplierId: e.target.value } : r
                            )
                          )
                        }
                        className="w-full min-w-[140px] px-2 py-1.5 border border-neutral-300 bg-white"
                      >
                        <option value="">—</option>
                        {activeSuppliers.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.code}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="p-2">
                      <button
                        type="button"
                        onClick={() =>
                          setBulkRows((rows) =>
                            rows.length <= 1 ? [emptyBulkRow()] : rows.filter((_, i) => i !== idx)
                          )
                        }
                        className="px-2 py-1 border border-neutral-300 bg-white hover:bg-neutral-50 cursor-pointer"
                      >
                        Remove
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setBulkRows((rows) => [...rows, emptyBulkRow()])}
              className="px-3 py-1.5 border border-neutral-300 bg-white hover:bg-neutral-50 text-xs cursor-pointer"
            >
              Add Row
            </button>
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 bg-[#142B4E] hover:bg-[#0f213d] text-white uppercase tracking-wider font-medium text-xs cursor-pointer"
            >
              {busy ? 'Applying...' : 'Apply Bulk Adjustments'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
};

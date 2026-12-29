import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Search } from 'lucide-react';
import type { CategoryRecord, Product, RegionConfig } from '../types.ts';
import type { RegionCopy } from '../i18n/translations.ts';
import { productMatchesCategories } from '../utils/commerce.ts';
import { ProductHoverCard } from './ProductHoverCard.tsx';

interface CatalogViewProps {
  region: RegionConfig;
  copy: RegionCopy;
  categories: CategoryRecord[];
  products: Product[];
  selectedCategory: string;
  searchQuery: string;
  wishlistIds: number[];
  onSelectCategory: (slug: string) => void;
  onSearchChange: (q: string) => void;
  onOpenProduct: (slug: string) => void;
  onToggleWishlist: (productId: number) => void;
  onNavigateB2B: () => void;
}

export const CatalogView: React.FC<CatalogViewProps> = ({
  region,
  copy,
  categories,
  products,
  selectedCategory,
  searchQuery,
  wishlistIds,
  onSelectCategory,
  onSearchChange,
  onOpenProduct,
  onToggleWishlist,
  onNavigateB2B,
}) => {
  const CATALOG_PAGE_SIZE = 24;
  const [visibleLimit, setVisibleLimit] = useState(CATALOG_PAGE_SIZE);
  const carouselRef = useRef<HTMLDivElement>(null);
  const loadMoreRef = useRef<HTMLDivElement>(null);
  const [canScrollCarousel, setCanScrollCarousel] = useState(false);

  const scrollCarousel = (dir: -1 | 1) => {
    carouselRef.current?.scrollBy({ left: dir * 240, behavior: 'smooth' });
  };

  const getCategoryName = (cat: CategoryRecord): string => {
    if (region.code === 'no') return cat.name_no;
    if (region.code === 'it') return cat.name_it;
    if (region.code === 'vn') return cat.name_vn;
    return cat.name_en;
  };

  const visibleCategories = useMemo(
    () => categories.filter((c) => c.active !== false && c.scope !== 'b2b'),
    [categories]
  );

  const topCategories = useMemo(
    () => visibleCategories.filter((c) => !c.parent_id),
    [visibleCategories]
  );

  const activeCategoryRecord = useMemo(
    () => visibleCategories.find((c) => c.slug === selectedCategory) || null,
    [visibleCategories, selectedCategory]
  );

  const activeParentCategory = useMemo(() => {
    if (!activeCategoryRecord) return null;
    if (!activeCategoryRecord.parent_id) return activeCategoryRecord;
    return visibleCategories.find((c) => c.id === activeCategoryRecord.parent_id) || activeCategoryRecord;
  }, [visibleCategories, activeCategoryRecord]);

  const childCategories = useMemo(() => {
    if (!activeParentCategory) return [];
    return visibleCategories.filter((c) => c.parent_id === activeParentCategory.id);
  }, [visibleCategories, activeParentCategory]);

  const matchingCategorySlugs = useMemo(() => {
    if (selectedCategory === 'all' || selectedCategory === 'outlet') return null;
    const set = new Set<string>([selectedCategory]);
    if (activeCategoryRecord && !activeCategoryRecord.parent_id) {
      for (const ch of visibleCategories) {
        if (ch.parent_id === activeCategoryRecord.id) set.add(ch.slug);
      }
    }
    return set;
  }, [selectedCategory, activeCategoryRecord, visibleCategories]);

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return products.filter((p) => {
      if (selectedCategory === 'outlet') {
        if (!p.is_outlet) return false;
      } else if (!productMatchesCategories(p, matchingCategorySlugs)) {
        return false;
      }
      if (!q) return true;
      return (
        p.title.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        p.fabric_spec.toLowerCase().includes(q) ||
        p.subtitle.toLowerCase().includes(q)
      );
    });
  }, [products, selectedCategory, matchingCategorySlugs, searchQuery]);

  useEffect(() => {
    setVisibleLimit(CATALOG_PAGE_SIZE);
  }, [selectedCategory, searchQuery]);

  useEffect(() => {
    const el = carouselRef.current;
    if (!el) return;
    const update = () => {
      // Only show arrows when category chips actually overflow the banner width
      setCanScrollCarousel(el.scrollWidth > el.clientWidth + 2);
    };
    update();
    const raf = window.requestAnimationFrame(update);
    const ro = new ResizeObserver(update);
    ro.observe(el);
    window.addEventListener('resize', update);
    return () => {
      window.cancelAnimationFrame(raf);
      ro.disconnect();
      window.removeEventListener('resize', update);
    };
  }, [topCategories.length]);

  const displayedProducts = filteredProducts.slice(0, visibleLimit);
  const hasMoreProducts = filteredProducts.length > displayedProducts.length;

  useEffect(() => {
    const el = loadMoreRef.current;
    if (!el || !hasMoreProducts) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        setVisibleLimit((prev) => Math.min(prev + CATALOG_PAGE_SIZE, filteredProducts.length));
      },
      { root: null, rootMargin: '640px 0px', threshold: 0 }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasMoreProducts, filteredProducts.length, visibleLimit]);

  return (
    <main className="pt-20 pb-20 max-w-[1720px] mx-auto px-1.5 sm:px-3 min-h-[75vh]">
      {/* 70% Viewport Width Horizontally Scrollable Category Bar with Full-Height Active State */}
      <div className="flex flex-col items-center gap-2.5 mb-4">
        <div
          data-testid="b2c-category-carousel"
          className="w-full lg:w-[92%] max-w-[1480px] mx-auto flex items-stretch bg-white border border-black/15 shadow-sm rounded-xl overflow-hidden"
        >
          {canScrollCarousel && (
            <button
              type="button"
              onClick={() => scrollCarousel(-1)}
              aria-label="Scroll categories left"
              className="px-2.5 flex items-center justify-center border-r border-black/10 text-neutral-600 hover:text-[#142B4E] hover:bg-neutral-100 shrink-0 cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
          )}

          <nav
            ref={carouselRef}
            aria-label="Product categories"
            className="flex-1 flex items-stretch overflow-x-auto no-scrollbar scroll-smooth snap-x"
          >
            <button
              type="button"
              onClick={() => {
                onSelectCategory('all');
              }}
              className={`mn-cat-tab snap-start flex-none sm:flex-1 min-w-fit px-5 py-3.5 flex items-center justify-center border-r border-black/10 last:border-r-0 transition-colors whitespace-nowrap cursor-pointer ${
                selectedCategory === 'all'
                  ? 'mn-cat-tab-active'
                  : 'hover:bg-neutral-50'
              }`}
            >
              {copy.catalog.allCategories}
            </button>
            {topCategories.map((cat) => {
              const active =
                selectedCategory === cat.slug || activeParentCategory?.id === cat.id;
              return (
                <button
                  key={cat.slug}
                  type="button"
                  onClick={() => {
                    if (cat.slug === 'b2b') {
                      onNavigateB2B();
                    } else {
                      onSelectCategory(cat.slug);
                    }
                  }}
                  className={`mn-cat-tab snap-start flex-none sm:flex-1 min-w-fit px-5 py-3.5 flex items-center justify-center border-r border-black/10 last:border-r-0 transition-colors whitespace-nowrap cursor-pointer ${
                    active
                      ? 'mn-cat-tab-active'
                      : 'hover:bg-neutral-50'
                  }`}
                >
                  {getCategoryName(cat)}
                </button>
              );
            })}
          </nav>

          {canScrollCarousel && (
            <button
              type="button"
              onClick={() => scrollCarousel(1)}
              aria-label="Scroll categories right"
              className="px-2.5 flex items-center justify-center border-l border-black/10 text-neutral-600 hover:text-[#142B4E] hover:bg-neutral-100 shrink-0 cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          )}
        </div>

        {childCategories.length > 0 && activeParentCategory && (
          <nav
            aria-label="Subcategories"
            className="inline-flex flex-wrap items-center justify-center gap-1.5 px-2 py-1 bg-[#F7F7F7] border border-black/10 rounded-lg"
          >
            <button
              type="button"
              onClick={() => onSelectCategory(activeParentCategory.slug)}
              className={`mn-cat-tab px-2.5 py-1 rounded transition-colors cursor-pointer ${
                selectedCategory === activeParentCategory.slug
                  ? 'mn-cat-tab-active'
                  : 'hover:bg-white'
              }`}
            >
              All {getCategoryName(activeParentCategory)}
            </button>
            {childCategories.map((sub) => (
              <button
                key={sub.slug}
                type="button"
                onClick={() => onSelectCategory(sub.slug)}
                className={`mn-cat-tab px-2.5 py-1 rounded transition-colors cursor-pointer ${
                  selectedCategory === sub.slug
                    ? 'mn-cat-tab-active'
                    : 'hover:bg-white'
                }`}
              >
                {getCategoryName(sub)}
              </button>
            ))}
          </nav>
        )}

        <div className="w-full flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 border-b border-black/10 pb-2.5">
          <div className="text-[12px] font-thin text-[#949598]">
            {region.name} · {region.warehouse_name} ·{' '}
            <span className="tabular-nums">{filteredProducts.length}</span> items
          </div>

          <div className="relative w-full sm:w-72">
            <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder={copy.catalog.searchPlaceholder}
              aria-label={copy.catalog.searchPlaceholder}
              className="w-full pl-9 pr-3 py-1.5 text-xs border border-black/15 focus:border-[#142B4E] outline-none bg-white"
            />
          </div>
        </div>
      </div>

      {/* 3-Column #E6E6E6 Studio Product Cards with Enlarged Visuals & Tighter Gutters */}
      {filteredProducts.length === 0 ? (
        <div className="py-16 text-center border border-black/10 bg-[#F7F7F7]">
          <p className="text-sm text-neutral-600">{copy.catalog.emptyResult}</p>
          <button
            type="button"
            onClick={() => {
              onSelectCategory('all');
              onSearchChange('');
            }}
            className="mt-4 px-5 py-2 bg-[#142B4E] text-white text-xs uppercase tracking-wider cursor-pointer"
          >
            {copy.catalog.allCategories}
          </button>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5 sm:gap-2">
            {displayedProducts.map((product) => (
              <ProductHoverCard
                key={product.id}
                product={product}
                regionCode={region.code}
                preorderLabel={copy.catalog.preorderTag}
                outOfStockLabel={copy.catalog.outOfStockTag}
                inWishlist={wishlistIds.includes(product.id)}
                onOpenProduct={onOpenProduct}
                onToggleWishlist={onToggleWishlist}
              />
            ))}
          </div>

          {hasMoreProducts && (
            <div
              ref={loadMoreRef}
              data-testid="catalog-infinite-scroll-sentinel"
              className="mt-8 h-8"
              aria-hidden="true"
            />
          )}
        </>
      )}
    </main>
  );
};

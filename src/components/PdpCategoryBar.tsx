import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { CategoryRecord, Product, RegionConfig } from '../types.ts';
import type { RegionCopy } from '../i18n/translations.ts';

interface PdpCategoryBarProps {
  categories: CategoryRecord[];
  product: Product;
  region: RegionConfig;
  copy: RegionCopy;
  onSelectCategory: (slug: string) => void;
  onNavigateB2B: () => void;
}

function categoryName(cat: CategoryRecord, region: RegionConfig): string {
  if (region.code === 'no') return cat.name_no;
  if (region.code === 'it') return cat.name_it;
  if (region.code === 'vn') return cat.name_vn;
  return cat.name_en;
}

export const PdpCategoryBar: React.FC<PdpCategoryBarProps> = ({
  categories,
  product,
  region,
  copy,
  onSelectCategory,
  onNavigateB2B,
}) => {
  const carouselRef = useRef<HTMLDivElement>(null);
  const [canScrollCarousel, setCanScrollCarousel] = useState(false);

  const visibleCategories = useMemo(
    () => categories.filter((c) => c.active !== false && c.scope !== 'b2b'),
    [categories]
  );
  const topCategories = useMemo(
    () => visibleCategories.filter((c) => !c.parent_id),
    [visibleCategories]
  );

  const productSlugs = useMemo(() => {
    const slugs = new Set<string>();
    if (product.category_slug) slugs.add(product.category_slug);
    for (const slug of product.category_slugs || []) slugs.add(slug);
    return slugs;
  }, [product.category_slug, product.category_slugs]);

  const activeTopSlugs = useMemo(() => {
    const active = new Set<string>();
    for (const cat of visibleCategories) {
      if (!productSlugs.has(cat.slug)) continue;
      if (!cat.parent_id) {
        active.add(cat.slug);
        continue;
      }
      const parent = visibleCategories.find((c) => c.id === cat.parent_id);
      active.add(parent?.slug || cat.slug);
    }
    if (active.size === 0 && product.category_slug) active.add(product.category_slug);
    return active;
  }, [visibleCategories, productSlugs, product.category_slug]);

  useEffect(() => {
    const el = carouselRef.current;
    if (!el) return;
    const update = () => {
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

  if (topCategories.length === 0) return null;

  const scrollCarousel = (dir: -1 | 1) => {
    carouselRef.current?.scrollBy({ left: dir * 240, behavior: 'smooth' });
  };

  return (
    <div className="max-w-[1720px] mx-auto px-1.5 sm:px-3 pt-4 mb-4">
      <div
        data-testid="pdp-category-bar"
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
            onClick={() => onSelectCategory('all')}
            className={`mn-cat-tab snap-start flex-none sm:flex-1 min-w-fit px-5 py-3.5 flex items-center justify-center border-r border-black/10 last:border-r-0 transition-colors whitespace-nowrap cursor-pointer ${
              activeTopSlugs.size === 0 ? 'mn-cat-tab-active' : 'hover:bg-neutral-50'
            }`}
          >
            {copy.catalog.allCategories}
          </button>
          {topCategories.map((cat) => {
            const active = activeTopSlugs.has(cat.slug);
            return (
              <button
                key={cat.slug}
                type="button"
                onClick={() => {
                  if (cat.slug === 'b2b') onNavigateB2B();
                  else onSelectCategory(cat.slug);
                }}
                className={`mn-cat-tab snap-start flex-none sm:flex-1 min-w-fit px-5 py-3.5 flex items-center justify-center border-r border-black/10 last:border-r-0 transition-colors whitespace-nowrap cursor-pointer ${
                  active ? 'mn-cat-tab-active' : 'hover:bg-neutral-50'
                }`}
              >
                {categoryName(cat, region)}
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
    </div>
  );
};

import React, { useMemo } from 'react';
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

  if (topCategories.length === 0) return null;

  return (
    <nav
      aria-label="Product categories"
      data-testid="pdp-category-bar"
      className="w-full border-y border-black/20 bg-white overflow-x-auto no-scrollbar"
    >
      <div className="flex items-stretch w-full">
        <button
          type="button"
          onClick={() => onSelectCategory('all')}
          className={`flex-none min-w-fit px-4 py-3 border-r border-black/15 whitespace-nowrap cursor-pointer font-thin text-[12px] tracking-wide ${
            activeTopSlugs.size === 0 ? 'bg-[#F3F3F3] text-[#1A1A1A]' : 'text-[#6b6b6b] hover:bg-neutral-50'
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
              className={`flex-none sm:flex-1 min-w-fit px-4 py-3 border-r border-black/15 last:border-r-0 whitespace-nowrap cursor-pointer font-thin text-[12px] tracking-wide ${
                active ? 'bg-[#F3F3F3] text-[#1A1A1A]' : 'text-[#6b6b6b] hover:bg-neutral-50'
              }`}
            >
              {categoryName(cat, region)}
            </button>
          );
        })}
      </div>
    </nav>
  );
};

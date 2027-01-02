import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BarChart3,
  Bell,
  Boxes,
  Building2,
  Check,
  Compass,
  Copy,
  Database,
  Download,
  Eye,
  FileBarChart,
  Star,
  FolderTree,
  Gift,
  Globe,
  GripVertical,
  Image as ImageIcon,
  KeyRound,
  Layers,
  LayoutDashboard,
  Loader2,
  Lock,
  LogOut,
  Mail,
  Menu,
  Minimize2,
  Package,
  Plus,
  RefreshCw,
  Ruler,
  Scissors,
  Search,
  Shield,
  ShoppingBag,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  TrendingUp,
  Truck,
  Upload,
  UserRound,
  Users,
  X,
} from 'lucide-react';
import type {
  AdminReportData,
  AdminTab,
  AiAdminSettings,
  AuthUser,
  B2BInquiry,
  BulkDiscountSettings,
  CategoryRecord,
  CsvImportRow,
  CustomerAuthSettings,
  HeroSlideRecord,
  HomePageSettings,
  MediaAsset,
  NewsletterSubscriber,
  OrderRecord,
  PaymentMethod,
  Product,
  ProductVariant,
  PromotionPopupSettings,
  RegionCode,
  RegionConfig,
  StaffPermissionKey,
  StaffPermissions,
  StockMovement,
  TailoringOptionRecord,
  TailoringSizeSpec,
  TopBannerSettings,
  WooProductImportRow,
} from '../types.ts';
import {
  DEFAULT_BULK_DISCOUNT_SETTINGS,
  DEFAULT_CUSTOMER_AUTH_SETTINGS,
  DEFAULT_PROMO_POPUP_SETTINGS,
  DEFAULT_STAFF_PERMISSIONS,
  DEFAULT_HOME_PAGE_SETTINGS,
  DEFAULT_TOP_BANNER_SETTINGS,
  compareAdminCatalogProducts,
  formatAdminOrderPlacedAt,
  formatRegionalPrice,
  hasPermission,
  isWooCommerceCsvHeader,
  parseProductImportCsv,
  parseWooCommerceCsv,
} from '../utils/commerce.ts';
import { MediaLibraryPanel } from './MediaLibraryPanel.tsx';
import {
  BulkProductEditorPanel,
  StockManagementPanel,
  VariantMatrixPanel,
} from './AdminCatalogModules.tsx';
import {
  OrderDetailModal,
  ReportsPanel,
  TailoringMatrixPanel,
  TailoringOptionsPanel,
} from './AdminTailoringAndReports.tsx';
import { DatabaseInspectorPanel, MenuManagerPanel } from './AdminMenuAndDatabase.tsx';
import {
  AiSettingsAdminPanel,
  HeroSliderAdminPanel,
  HomePageSettingsAdminPanel,
  PromotionsAndBulkAdminPanel,
} from './AdminHeroPromoAi.tsx';
import { AdminCategoriesPanel } from './AdminCategoriesPanel.tsx';
import { ApiVaultAndOnboardingPanel, EmailsResendPanel } from './AdminEmailsAndVault.tsx';
import {
  assignGallerySlotUrl,
  canonicalizeGallerySlots,
  isFabricCloseupUrl,
  isProductVideoUrl,
  normalizeGallerySlots,
  normalizeGalleryVisibility,
  PRODUCT_GALLERY_SLOTS,
  resolveListingImage,
  resolveListingSlotIndex,
  swapGallerySlotImages,
} from '../utils/productGallery.ts';
import { CategoryTargetSelect } from './AdminMenuAndDatabase.tsx';
import { ProductGalleryMedia } from './ProductGalleryMedia.tsx';

interface AdminDashboardProps {
  authToken: string | null;
  authUser: AuthUser | null;
  initialTab?: AdminTab;
  onTabChange?: (tab: AdminTab) => void;
  onAuthChange: (token: string | null, user: AuthUser | null) => void;
  onRefreshStorefront: () => void;
  onBackToStorefront?: () => void;
}

const PERMISSION_LABELS: Array<{ key: StaffPermissionKey; label: string }> = [
  { key: 'manage_products', label: 'Edit Products & Translations' },
  { key: 'manage_inventory', label: 'Stock & Inventory' },
  { key: 'manage_pricing', label: 'Modify Regional Prices' },
  { key: 'manage_orders', label: 'Orders & DHL Dispatch' },
  { key: 'manage_media', label: 'Media Library Uploads' },
  { key: 'manage_b2b', label: 'B2B Corporate Inquiries' },
  { key: 'manage_staff', label: 'Invite & Manage Staff' },
  { key: 'manage_settings', label: 'Store Settings & Regions' },
];

export const AdminDashboard: React.FC<AdminDashboardProps> = ({
  authToken,
  authUser,
  initialTab = 'overview',
  onTabChange,
  onAuthChange,
  onRefreshStorefront,
  onBackToStorefront,
}) => {
  const [needsOwnerClaim, setNeedsOwnerClaim] = useState(false);
  const [hasEnvPasscode, setHasEnvPasscode] = useState(false);
  const [checkingAuth, setCheckingAuth] = useState(true);

  // Claim / Login forms
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [claimName, setClaimName] = useState('');
  const [claimEmail, setClaimEmail] = useState('');
  const [claimPassword, setClaimPassword] = useState('');
  const [showPasswordReset, setShowPasswordReset] = useState(false);
  const [resetPasscode, setResetPasscode] = useState('');
  const [resetNewPassword, setResetNewPassword] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);

  // Dashboard Data
  const [activeTab, setActiveTab] = useState<AdminTab>(initialTab);
  const [adminNavOpen, setAdminNavOpen] = useState(false);
  const [reportsLastUpdatedAt, setReportsLastUpdatedAt] = useState<string | null>(null);
  const [chartMetric, setChartMetric] = useState<'revenue' | 'orders'>('revenue');
  const [hoveredChartIdx, setHoveredChartIdx] = useState<number | null>(null);
  const [overview, setOverview] = useState<{
    summary: {
      totalProducts: number;
      totalOrders: number;
      totalMedia: number;
      pendingB2B: number;
      activeVisitorsCount?: number;
      totalRevenueUsdEquiv?: number;
    };
    regionStats: Array<{ region_code: RegionCode; currency_code: string; order_count: number; revenue: number }>;
    dailySeries?: Array<{ date: string; orders: number; revenue_usd_equiv: number }>;
    lowStock: Array<{ sku: string; title: string; region_code: RegionCode; stock_qty: number; warehouse_location: string }>;
    recentAudit: Array<{ id: number; actor_email: string; actor_role: string; action: string; target: string; details: string; created_at: string }>;
  } | null>(null);

  const [products, setProducts] = useState<Product[]>([]);
  const [adminDataLoading, setAdminDataLoading] = useState(false);
  const [copyAiBusyKey, setCopyAiBusyKey] = useState<string | null>(null);
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [media, setMedia] = useState<MediaAsset[]>([]);
  const [b2bList, setB2bList] = useState<B2BInquiry[]>([]);
  const [subscribers, setSubscribers] = useState<NewsletterSubscriber[]>([]);
  const [mailchimpStatus, setMailchimpStatus] = useState<{ configured: boolean; label: string }>({
    configured: false,
    label: 'Mailchimp Audience Sync',
  });
  const [syncingMailchimp, setSyncingMailchimp] = useState(false);
  const [mailchimpFeedback, setMailchimpFeedback] = useState<string | null>(null);
  const [staffList, setStaffList] = useState<AuthUser[]>([]);
  const [staffBusy, setStaffBusy] = useState(false);
  const [editingStaffId, setEditingStaffId] = useState<number | null>(null);
  const [editingStaffPerms, setEditingStaffPerms] = useState<StaffPermissions>({
    ...DEFAULT_STAFF_PERMISSIONS,
  });
  const [staffUpdateBusy, setStaffUpdateBusy] = useState(false);
  const [profileName, setProfileName] = useState('');
  const [profileEmail, setProfileEmail] = useState('');
  const [profileCurrentPassword, setProfileCurrentPassword] = useState('');
  const [profileNewPassword, setProfileNewPassword] = useState('');
  const [profileMsg, setProfileMsg] = useState<string | null>(null);
  const [profileBusy, setProfileBusy] = useState(false);
  const [regions, setRegions] = useState<RegionConfig[]>([]);
  const [gateways, setGateways] = useState<Record<string, { configured: boolean; label: string }>>({});
  const [regionSaveMsg, setRegionSaveMsg] = useState<string | null>(null);

  const [variants, setVariants] = useState<ProductVariant[]>([]);
  const [stockMovements, setStockMovements] = useState<StockMovement[]>([]);
  const [tailoringSpecs, setTailoringSpecs] = useState<TailoringSizeSpec[]>([]);
  const [tailoringOptions, setTailoringOptions] = useState<TailoringOptionRecord[]>([]);
  const [reportData, setReportData] = useState<AdminReportData | null>(null);
  const [heroSlides, setHeroSlides] = useState<HeroSlideRecord[]>([]);
  const [categories, setCategories] = useState<CategoryRecord[]>([]);
  const [topBanner, setTopBanner] = useState<TopBannerSettings>(DEFAULT_TOP_BANNER_SETTINGS);
  const [homePage, setHomePage] = useState<HomePageSettings>(DEFAULT_HOME_PAGE_SETTINGS);
  const [promoRules, setPromoRules] = useState<PromotionPopupSettings>(DEFAULT_PROMO_POPUP_SETTINGS);
  const [bulkDiscount, setBulkDiscount] = useState<BulkDiscountSettings>(DEFAULT_BULK_DISCOUNT_SETTINGS);
  const [customerAuth, setCustomerAuth] = useState<CustomerAuthSettings>(DEFAULT_CUSTOMER_AUTH_SETTINGS);
  const [googleCallbackUrl, setGoogleCallbackUrl] = useState<string>('');
  const [customerAuthMsg, setCustomerAuthMsg] = useState<string | null>(null);
  const [aiSettings, setAiSettings] = useState<AiAdminSettings>({
    enabled: true,
    displayMode: 'agent',
    bubblePosition: 'right',
    activeProvider: 'gemini',
    geminiModel: 'gemini-4-hydrogen',
    openaiModel: 'gpt-4o-mini',
    greeting_en: 'Ask me to recommend a shirt by climate, fabric, or size — or add it directly to your bag.',
    greeting_no: 'Spør meg om skjortestoff, passform eller størrelse — så legger jeg den rett i handlekurven for deg.',
    greeting_it: 'Chiedimi un consiglio su tessuti, taglie o vestibilità — posso aggiungerla subito al carrello.',
    greeting_vn: 'Hỏi tôi về chất liệu vải, phom dáng hoặc size áo — tôi có thể thêm ngay vào giỏ hàng giúp bạn.',
  });

  // Orders filter, pagination, bulk status & inspection modal
  const [orderRegionFilter, setOrderRegionFilter] = useState<'all' | RegionCode>('all');
  const [orderStatusFilter, setOrderStatusFilter] = useState<string>('all');
  const [paymentStatusFilter, setPaymentStatusFilter] = useState<string>('all');
  const [orderChannelFilter, setOrderChannelFilter] = useState<'all' | 'b2c' | 'b2b'>('all');
  const [orderSort, setOrderSort] = useState<'newest' | 'oldest' | 'total_desc' | 'total_asc'>('newest');
  const [orderPage, setOrderPage] = useState(1);
  const [orderPageSize, setOrderPageSize] = useState<10 | 25 | 50>(10);
  const [orderSearch, setOrderSearch] = useState('');
  const [selectedOrderIds, setSelectedOrderIds] = useState<number[]>([]);
  const [bulkOrderStatus, setBulkOrderStatus] = useState<string>('');
  const [bulkPaymentStatus, setBulkPaymentStatus] = useState<string>('');
  const [orderBulkMsg, setOrderBulkMsg] = useState<string | null>(null);
  const [orderBulkBusy, setOrderBulkBusy] = useState(false);
  const [inspectingOrder, setInspectingOrder] = useState<OrderRecord | null>(null);

  // CSV Import & Bulk Editor state
  const [showBulkEditor, setShowBulkEditor] = useState(false);
  const [showCsvImport, setShowCsvImport] = useState(false);
  const [csvText, setCsvText] = useState(
    'sku,region_code,price,stock_qty\nMN-L3,en,185,18\nMN-B1,no,1599,42'
  );
  const [wooSourceRegion, setWooSourceRegion] = useState<RegionCode>('en');
  const [wooAutoTranslate, setWooAutoTranslate] = useState(true);
  const [wooDownloadImages, setWooDownloadImages] = useState(true);
  const [csvFileName, setCsvFileName] = useState<string | null>(null);
  const [csvImportBusy, setCsvImportBusy] = useState(false);
  const [csvImportStep, setCsvImportStep] = useState<string | null>(null);
  const [wooPreview, setWooPreview] = useState<{ rows: WooProductImportRow[]; errors: string[] } | null>(null);
  const [csvPreview, setCsvPreview] = useState<{ rows: CsvImportRow[]; errors: string[] } | null>(null);
  const [csvResultMsg, setCsvResultMsg] = useState<string | null>(null);

  // Products pagination, search, filters & bulk delete
  const [productSearch, setProductSearch] = useState('');
  const [productCategoryFilter, setProductCategoryFilter] = useState('all');
  const [productStatusFilter, setProductStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [productFlagFilter, setProductFlagFilter] = useState<
    'all' | 'featured' | 'outlet' | 'b2b' | 'top_seller'
  >('all');
  const [productPage, setProductPage] = useState(1);
  const [productPageSize, setProductPageSize] = useState<10 | 25 | 50>(10);
  const [selectedProductIds, setSelectedProductIds] = useState<number[]>([]);
  const [productBulkBusy, setProductBulkBusy] = useState(false);
  const [productBulkMsg, setProductBulkMsg] = useState<string | null>(null);
  const [imageOptimizeBusy, setImageOptimizeBusy] = useState(false);
  const [productOptimizeBusyId, setProductOptimizeBusyId] = useState<number | null>(null);
  const [galleryOptimizeBusyUrl, setGalleryOptimizeBusyUrl] = useState<string | null>(null);
  const [imageStatusByUrl, setImageStatusByUrl] = useState<
    Record<string, { needsOptimize: boolean; skipReason: string | null; bytes: number | null }>
  >({});
  const [productImageStatus, setProductImageStatus] = useState<
    Record<number, { needsOptimize: boolean; unoptimizedCount: number; imageCount: number }>
  >({});

  // Per-Product Variations editor inside Edit Modal
  const [editVarFitInput, setEditVarFitInput] = useState('');
  const [editVarSizeInput, setEditVarSizeInput] = useState('');
  const [editVarSelectedFits, setEditVarSelectedFits] = useState<string[]>(['Regular Fit', 'Slim Fit']);
  const [editVarSelectedSizes, setEditVarSelectedSizes] = useState<string[]>(['38 / S', '40 / M', '42 / L']);

  // Product & Menu Editor Modal
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [editGallerySlots, setEditGallerySlots] = useState<string[]>(() =>
    normalizeGallerySlots([])
  );
  const [editGalleryVisibility, setEditGalleryVisibility] = useState<boolean[]>(() =>
    normalizeGalleryVisibility(undefined)
  );
  /** Which gallery slot is the catalog/listing (front) image. Default = first filled. */
  const [editListingSlotIndex, setEditListingSlotIndex] = useState(0);
  const [dragGalleryIdx, setDragGalleryIdx] = useState<number | null>(null);
  const [dragOverGalleryIdx, setDragOverGalleryIdx] = useState<number | null>(null);
  const [creatingProduct, setCreatingProduct] = useState(false);
  const [syncingExternalMedia, setSyncingExternalMedia] = useState(false);
  const [mediaSyncMsg, setMediaSyncMsg] = useState<string | null>(null);
  const [mediaPickerTarget, setMediaPickerTarget] = useState<
    'primary' | 'secondary' | 'tailoring' | 'menu' | 'hero' | { type: 'gallery'; index: number } | null
  >(null);
  /** Ref avoids stale/shared callback bugs when picking images for different menu rows. */
  const mediaPickerCbRef = useRef<((url: string) => void) | null>(null);
  const [mediaPickerPreview, setMediaPickerPreview] = useState<MediaAsset | null>(null);
  const [notifOpen, setNotifOpen] = useState(false);
  const [lastSeenOrderId, setLastSeenOrderId] = useState<number>(() => {
    try {
      return Number(localStorage.getItem('mn_admin_last_seen_order_id') || 0);
    } catch {
      return 0;
    }
  });

  // B2B Quote & Order Conversion drafts
  const [b2bQuoteDrafts, setB2bQuoteDrafts] = useState<Record<number, string>>({});
  const [b2bBusyId, setB2bBusyId] = useState<number | null>(null);
  const [b2bFeedback, setB2bFeedback] = useState<string | null>(null);

  // New Product Form
  const [newSku, setNewSku] = useState('');
  const [newCategories, setNewCategories] = useState<string[]>(['business']);
  const [newFabric, setNewFabric] = useState('100% Italian 2-Ply Cotton');
  const [newTitleEn, setNewTitleEn] = useState('');
  const [newPriceEn, setNewPriceEn] = useState(175);
  const [newPriceNo, setNewPriceNo] = useState(1599);
  const [newPriceIt, setNewPriceIt] = useState(159);
  const [newPriceVn, setNewPriceVn] = useState(4290000);
  const [newPrimaryImg, setNewPrimaryImg] = useState('/src/assets/images/shirt_white_signature_1795248293653.jpg');
  const [newGallerySlots, setNewGallerySlots] = useState<string[]>(() =>
    normalizeGallerySlots(['/src/assets/images/shirt_white_signature_1795248293653.jpg'])
  );
  const [newListingSlotIndex, setNewListingSlotIndex] = useState(0);
  const [newFits, setNewFits] = useState<string[]>(['Regular Fit', 'Slim Fit']);
  const [newSizes, setNewSizes] = useState<string[]>([
    '38 / S',
    '39 / M',
    '40 / M',
    '41 / L',
    '42 / L',
    '43 / XL',
  ]);
  const [newStockQty, setNewStockQty] = useState(12);
  const [newCreateBusy, setNewCreateBusy] = useState(false);
  const [newCreateError, setNewCreateError] = useState<string | null>(null);

  const CREATE_FIT_OPTIONS = ['Regular Fit', 'Slim Fit', 'Contemporary Fit'] as const;
  const CREATE_SIZE_OPTIONS = [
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
  const ATTR_FIT_OPTIONS = [
    'Regular Fit',
    'Slim Fit',
    'Contemporary Fit',
    'Tailored Fit',
    'Comfort Fit',
  ] as const;
  const ATTR_SIZE_OPTIONS = [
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
    '46 / 4XL',
  ] as const;
  type EditProductTab = 'details' | 'gallery' | 'categories' | 'variants' | 'regions' | 'report';
  type CreateProductTab = 'gallery' | 'details' | 'attributes';
  const [editProductTab, setEditProductTab] = useState<EditProductTab>('details');
  const [editProductSaveError, setEditProductSaveError] = useState<string | null>(null);
  const [editProductSaveNotice, setEditProductSaveNotice] = useState<string | null>(null);
  const [editProductSaving, setEditProductSaving] = useState(false);
  const [createProductTab, setCreateProductTab] = useState<CreateProductTab>('details');
  const [productReportTarget, setProductReportTarget] = useState<Product | null>(null);
  const [duplicateBusyId, setDuplicateBusyId] = useState<number | null>(null);

  // New Staff Form
  const [staffName, setStaffName] = useState('');
  const [staffEmail, setStaffEmail] = useState('');
  const [staffPass, setStaffPass] = useState('');
  const [staffPerms, setStaffPerms] = useState<StaffPermissions>({ ...DEFAULT_STAFF_PERMISSIONS });
  const [staffMsg, setStaffMsg] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/auth/status', {
      headers: authToken ? { Authorization: `Bearer ${authToken}` } : {},
    })
      .then((r) => r.json())
      .then((data) => {
        setNeedsOwnerClaim(Boolean(data.needsOwnerClaim));
        setHasEnvPasscode(Boolean(data.hasEnvPasscode));
        if (data.user && authToken) {
          onAuthChange(authToken, data.user);
        } else if (authToken && !data.user) {
          onAuthChange(null, null);
        }
      })
      .finally(() => setCheckingAuth(false));
  }, [authToken]);

  const loadAdminData = useCallback(async () => {
    if (!authToken || !authUser) return;
    setAdminDataLoading(true);
    const headers = { Authorization: `Bearer ${authToken}` };
    // Overview/reports are ops dashboards — not granted by product-edit alone.
    const canOverview =
      hasPermission(authUser, 'manage_orders') ||
      hasPermission(authUser, 'manage_pricing') ||
      hasPermission(authUser, 'manage_inventory');
    const canCatalog =
      hasPermission(authUser, 'manage_products') ||
      hasPermission(authUser, 'manage_inventory') ||
      hasPermission(authUser, 'manage_pricing');
    // Tailoring / collar studio = store settings, not "Edit Products & Translations".
    const canTailoring = hasPermission(authUser, 'manage_settings');
    const canReports =
      hasPermission(authUser, 'manage_orders') ||
      hasPermission(authUser, 'manage_pricing') ||
      hasPermission(authUser, 'manage_inventory');

    const reqs: Promise<void>[] = [];

    if (canOverview) {
      reqs.push(
        fetch('/api/admin/overview', { headers })
          .then((r) => (r.ok ? r.json() : null))
          .then((d) => d && setOverview(d))
      );
    }
    if (canCatalog) {
      reqs.push(
        fetch('/api/admin/products', { headers })
          .then((r) => (r.ok ? r.json() : null))
          .then((d) => d?.products && setProducts([...d.products].sort(compareAdminCatalogProducts))),
        fetch('/api/admin/variants', { headers })
          .then((r) => (r.ok ? r.json() : null))
          .then((d) => d?.variants && setVariants(d.variants))
      );
    }
    if (canTailoring) {
      reqs.push(
        fetch('/api/admin/tailoring-specs', { headers })
          .then((r) => (r.ok ? r.json() : null))
          .then((d) => d?.specs && setTailoringSpecs(d.specs)),
        fetch('/api/admin/tailoring-options', { headers })
          .then((r) => (r.ok ? r.json() : null))
          .then((d) => d?.options && setTailoringOptions(d.options))
      );
    }
    if (canReports) {
      reqs.push(
        fetch('/api/admin/reports', { headers })
          .then((r) => (r.ok ? r.json() : null))
          .then((d) => {
            const parsed = d?.report || (d?.byRegion ? d : null);
            if (parsed) {
              setReportData(parsed);
              setReportsLastUpdatedAt(new Date().toLocaleTimeString());
            }
          })
      );
    }

    if (hasPermission(authUser, 'manage_inventory')) {
      reqs.push(
        fetch('/api/admin/stock/movements', { headers })
          .then((r) => (r.ok ? r.json() : null))
          .then((d) => d?.movements && setStockMovements(d.movements))
      );
    }

    if (hasPermission(authUser, 'manage_orders')) {
      reqs.push(
        fetch('/api/admin/orders', { headers })
          .then((r) => (r.ok ? r.json() : null))
          .then((d) => d?.orders && setOrders(d.orders))
      );
    }
    if (hasPermission(authUser, 'manage_media')) {
      reqs.push(
        fetch('/api/admin/media', { headers })
          .then((r) => (r.ok ? r.json() : null))
          .then((d) => d?.media && setMedia(d.media))
      );
    }
    if (hasPermission(authUser, 'manage_b2b')) {
      reqs.push(
        fetch('/api/admin/b2b', { headers })
          .then((r) => (r.ok ? r.json() : null))
          .then((d) => d?.inquiries && setB2bList(d.inquiries))
      );
    }
    if (hasPermission(authUser, 'manage_settings') || hasPermission(authUser, 'manage_b2b')) {
      reqs.push(
        fetch('/api/admin/newsletter', { headers })
          .then((r) => (r.ok ? r.json() : null))
          .then((d) => {
            if (d?.subscribers) setSubscribers(d.subscribers);
            if (d?.mailchimp) setMailchimpStatus(d.mailchimp);
          })
      );
    }
    if (hasPermission(authUser, 'manage_staff')) {
      reqs.push(
        fetch('/api/admin/staff', { headers })
          .then((r) => (r.ok ? r.json() : null))
          .then((d) => d?.staff && setStaffList(d.staff))
      );
    }
    // Product editors still need category list for filters / assignment; hero is settings-only.
    if (hasPermission(authUser, 'manage_products') || hasPermission(authUser, 'manage_settings')) {
      reqs.push(
        fetch('/api/admin/categories', { headers })
          .then((r) => (r.ok ? r.json() : null))
          .then((d) => d?.categories && setCategories(d.categories))
      );
    }
    if (hasPermission(authUser, 'manage_settings')) {
      reqs.push(
        fetch('/api/admin/hero-slides', { headers })
          .then((r) => (r.ok ? r.json() : null))
          .then((d) => d?.slides && setHeroSlides(d.slides)),
        fetch('/api/admin/regions', { headers })
          .then((r) => (r.ok ? r.json() : null))
          .then((d) => {
            if (d?.regions) setRegions(d.regions);
            if (d?.gateways) setGateways(d.gateways);
          }),
        fetch('/api/admin/site-settings', { headers })
          .then((r) => (r.ok ? r.json() : null))
          .then((d) => {
            if (d?.topBanner) setTopBanner(d.topBanner);
            if (d?.homePage) setHomePage(d.homePage);
            if (d?.promoRules) setPromoRules(d.promoRules);
            if (d?.bulkDiscount) setBulkDiscount(d.bulkDiscount);
            if (d?.customerAuth) setCustomerAuth(d.customerAuth);
            if (d?.googleCallbackUrl) setGoogleCallbackUrl(d.googleCallbackUrl);
            if (d?.aiSettings) setAiSettings(d.aiSettings);
          })
      );
    }

    try {
      await Promise.all(reqs);
    } finally {
      setAdminDataLoading(false);
    }
  }, [authToken, authUser]);

  useEffect(() => {
    if (!authUser) return;
    setProfileName(authUser.name || '');
    setProfileEmail(authUser.email || '');
  }, [authUser]);

  useEffect(() => {
    if (!authUser) return;
    const allowed = (id: AdminTab) => {
      if (id === 'profile') return true;
      if (id === 'overview') {
        return (
          hasPermission(authUser, 'manage_orders') ||
          hasPermission(authUser, 'manage_pricing') ||
          hasPermission(authUser, 'manage_inventory')
        );
      }
      if (id === 'reports') {
        return (
          hasPermission(authUser, 'manage_orders') ||
          hasPermission(authUser, 'manage_pricing') ||
          hasPermission(authUser, 'manage_inventory')
        );
      }
      if (id === 'orders' || id === 'emails') {
        return (
          hasPermission(authUser, 'manage_orders') ||
          (id === 'emails' && hasPermission(authUser, 'manage_settings'))
        );
      }
      if (id === 'products' || id === 'variants') {
        return (
          hasPermission(authUser, 'manage_products') ||
          hasPermission(authUser, 'manage_inventory') ||
          hasPermission(authUser, 'manage_pricing')
        );
      }
      if (id === 'stock') return hasPermission(authUser, 'manage_inventory');
      if (id === 'media') return hasPermission(authUser, 'manage_media');
      if (id === 'b2b') return hasPermission(authUser, 'manage_b2b');
      if (id === 'newsletter') {
        return hasPermission(authUser, 'manage_settings') || hasPermission(authUser, 'manage_b2b');
      }
      if (id === 'staff') return hasPermission(authUser, 'manage_staff');
      // Storefront structure / studios — Store Settings only (not product-edit).
      if (
        id === 'categories' ||
        id === 'tailoring' ||
        id === 'collar_cuff' ||
        id === 'menu' ||
        id === 'hero'
      ) {
        return hasPermission(authUser, 'manage_settings');
      }
      if (id === 'promotions' || id === 'ai' || id === 'settings') {
        return hasPermission(authUser, 'manage_settings');
      }
      if (id === 'credentials' || id === 'database') {
        return authUser.role === 'owner' && hasPermission(authUser, 'manage_settings');
      }
      return false;
    };
    if (!allowed(activeTab)) {
      const fallback: AdminTab = allowed('overview')
        ? 'overview'
        : allowed('products')
          ? 'products'
          : allowed('media')
            ? 'media'
            : 'profile';
      setActiveTab(fallback);
      onTabChange?.(fallback);
    }
  }, [authUser, activeTab, onTabChange]);

  const handleGenerateProductCopy = async (
    rc: RegionCode,
    field: 'title' | 'description' | 'seo_title' | 'seo_description' | 'seo_keywords' | 'seo'
  ) => {
    if (!authToken || !editingProduct) return;
    const busyKey = `${rc}:${field}`;
    setCopyAiBusyKey(busyKey);
    try {
      const loc = editingProduct.localizations?.[rc];
      const res = await fetch('/api/admin/products/generate-seo', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          region: rc,
          field,
          sku: editingProduct.sku,
          title: loc?.title || editingProduct.title,
          subtitle: loc?.subtitle || editingProduct.subtitle,
          description: loc?.description || editingProduct.description,
          fabric_spec: editingProduct.fabric_spec,
          category_slug: editingProduct.category_slug,
          localizations: editingProduct.localizations || {},
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        window.alert(data.error || 'Could not generate copy.');
        return;
      }
      setEditingProduct((prev) => {
        if (!prev?.localizations?.[rc]) return prev;
        const current = prev.localizations[rc];
        if (field === 'seo') {
          return {
            ...prev,
            localizations: {
              ...prev.localizations,
              [rc]: {
                ...current,
                seo_title: String(data.seo_title || current.seo_title || ''),
                seo_description: String(data.seo_description || current.seo_description || ''),
                seo_keywords: String(data.seo_keywords || current.seo_keywords || ''),
              },
            },
          };
        }
        const text = String(data.text || '').trim();
        if (!text) return prev;
        return {
          ...prev,
          title: field === 'title' && rc === 'en' ? text : prev.title,
          description: field === 'description' && rc === 'en' ? text : prev.description,
          localizations: {
            ...prev.localizations,
            [rc]: { ...current, [field]: text },
          },
        };
      });
    } catch {
      window.alert('Network error generating copy.');
    } finally {
      setCopyAiBusyKey(null);
    }
  };

  useEffect(() => {
    if (initialTab) {
      setActiveTab(initialTab);
    }
  }, [initialTab]);

  useEffect(() => {
    if (authToken && authUser) {
      loadAdminData();
    }
  }, [authToken, authUser, loadAdminData]);

  const applyImageReplacements = (replacements: Record<string, string>) => {
    if (!replacements || Object.keys(replacements).length === 0) return;
    const swap = (url: string) => replacements[url] || url;
    setProducts((prev) =>
      prev.map((p) => ({
        ...p,
        primary_image: swap(p.primary_image),
        secondary_image: swap(p.secondary_image),
        gallery: Array.isArray(p.gallery) ? p.gallery.map((u) => swap(u)) : p.gallery,
      }))
    );
    setEditingProduct((prev) =>
      prev
        ? {
            ...prev,
            primary_image: swap(prev.primary_image),
            secondary_image: swap(prev.secondary_image),
            gallery: Array.isArray(prev.gallery) ? prev.gallery.map((u) => swap(u)) : prev.gallery,
          }
        : prev
    );
    setEditGallerySlots((prev) => prev.map((u) => swap(u)));
  };

  const refreshImageOptimizeStatus = async (opts?: { productIds?: number[]; urls?: string[] }) => {
    if (!authToken) return;
    const productIds = opts?.productIds || [];
    const urls = opts?.urls || [];
    if (productIds.length === 0 && urls.length === 0) return;
    try {
      const res = await fetch('/api/admin/images/status', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ productIds, urls }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return;
      if (Array.isArray(data.images)) {
        setImageStatusByUrl((prev) => {
          const next = { ...prev };
          for (const img of data.images) {
            next[String(img.url)] = {
              needsOptimize: Boolean(img.needsOptimize),
              skipReason: img.skipReason || null,
              bytes: typeof img.bytes === 'number' ? img.bytes : null,
            };
          }
          return next;
        });
      }
      if (data.products && typeof data.products === 'object') {
        setProductImageStatus((prev) => ({ ...prev, ...data.products }));
      }
    } catch {
      /* status is advisory */
    }
  };

  const handleOptimizeImages = async (opts: {
    productIds?: number[];
    urls?: string[];
    busyProductId?: number | null;
    busyUrl?: string | null;
  }) => {
    if (!authToken || imageOptimizeBusy) return;
    setImageOptimizeBusy(true);
    setProductOptimizeBusyId(opts.busyProductId ?? null);
    setGalleryOptimizeBusyUrl(opts.busyUrl ?? null);
    setProductBulkMsg(null);
    try {
      const res = await fetch('/api/admin/images/optimize', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          productIds: opts.productIds || [],
          urls: opts.urls || [],
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setProductBulkMsg(String(data.error || 'Image optimization failed.'));
        return;
      }
      applyImageReplacements(data.replacements || {});
      const savedKb = Math.round(Number(data.savedBytes || 0) / 1024);
      setProductBulkMsg(
        `Optimized ${data.optimizedCount || 0} image(s), skipped ${data.skippedCount || 0}. Saved ${savedKb} KB. Original files were kept.`
      );
      await loadAdminData();
      onRefreshStorefront();
      await refreshImageOptimizeStatus({
        productIds: opts.productIds || [],
        urls: [
          ...(opts.urls || []),
          ...Object.values((data.replacements || {}) as Record<string, string>),
        ],
      });
    } catch {
      setProductBulkMsg('Network error optimizing images.');
    } finally {
      setImageOptimizeBusy(false);
      setProductOptimizeBusyId(null);
      setGalleryOptimizeBusyUrl(null);
    }
  };

  useEffect(() => {
    if (!authToken || !hasPermission(authUser, 'manage_products') || products.length === 0) return;
    const ids = products.map((p) => p.id);
    let cancelled = false;
    void (async () => {
      for (let i = 0; i < ids.length; i += 40) {
        if (cancelled) return;
        await refreshImageOptimizeStatus({ productIds: ids.slice(i, i + 40) });
      }
    })();
    return () => {
      cancelled = true;
    };
    // refreshImageOptimizeStatus is recreated each render; products/auth are the real triggers.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authToken, authUser, products]);

  useEffect(() => {
    if (!authToken || !editingProduct || editProductTab !== 'gallery') return;
    const urls = editGallerySlots.filter(Boolean);
    if (urls.length === 0) return;
    void refreshImageOptimizeStatus({ urls, productIds: [editingProduct.id] });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authToken, editingProduct?.id, editProductTab, editGallerySlots.join('|')]);

  // Soft-poll orders so notification badge updates without wiping other admin work
  useEffect(() => {
    if (!authToken || !authUser || !hasPermission(authUser, 'manage_orders')) return;
    const tick = window.setInterval(() => {
      void fetch('/api/admin/orders', {
        headers: { Authorization: `Bearer ${authToken}` },
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (d?.orders) setOrders(d.orders);
        })
        .catch(() => {});
    }, 45000);
    return () => window.clearInterval(tick);
  }, [authToken, authUser]);

  useEffect(() => {
    setOrderPage(1);
  }, [orderRegionFilter, orderStatusFilter, paymentStatusFilter, orderChannelFilter, orderSearch, orderSort, orderPageSize]);

  useEffect(() => {
    setProductPage(1);
  }, [
    productSearch,
    productCategoryFilter,
    productStatusFilter,
    productFlagFilter,
    productPageSize,
  ]);

  useEffect(() => {
    if (!authToken || !authUser) return;
    if (activeTab !== 'reports' && activeTab !== 'overview') return;
    const timer = window.setInterval(() => {
      const headers = { Authorization: `Bearer ${authToken}` };
      fetch('/api/admin/reports', { headers })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          const parsed = d?.report || (d?.byRegion ? d : null);
          if (parsed) {
            setReportData(parsed);
            setReportsLastUpdatedAt(new Date().toLocaleTimeString());
          }
        })
        .catch(() => {});
      fetch('/api/admin/overview', { headers })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => d && setOverview(d))
        .catch(() => {});
    }, 5000);
    return () => window.clearInterval(timer);
  }, [authToken, authUser, activeTab]);

  const handleClaimOwner = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthBusy(true);
    try {
      const res = await fetch('/api/auth/claim-owner', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: claimName, email: claimEmail, password: claimPassword }),
      });
      const data = await res.json();
      if (!res.ok) {
        setAuthError(data.error || 'Setup failed');
        return;
      }
      setNeedsOwnerClaim(false);
      onAuthChange(data.token, data.user);
    } finally {
      setAuthBusy(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthBusy(true);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: loginEmail, password: loginPassword }),
      });
      const data = await res.json();
      if (!res.ok) {
        setAuthError(data.error || 'Sign in failed');
        return;
      }
      if (data.user.role !== 'owner' && data.user.role !== 'staff') {
        setAuthError('This portal is restricted to Owner and Staff accounts.');
        return;
      }
      onAuthChange(data.token, data.user);
    } finally {
      setAuthBusy(false);
    }
  };

  const handleResetOwnerPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthBusy(true);
    try {
      const res = await fetch('/api/auth/reset-owner-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: loginEmail || undefined,
          adminPasscode: resetPasscode,
          newPassword: resetNewPassword,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setAuthError(data.error || 'Password reset failed');
        return;
      }
      onAuthChange(data.token, data.user);
    } finally {
      setAuthBusy(false);
    }
  };

  const handleLogout = async () => {
    if (authToken) {
      await fetch('/api/auth/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${authToken}` },
      });
    }
    setActiveTab('overview');
    setOverview(null);
    setOrders([]);
    setMedia([]);
    setB2bList([]);
    setSubscribers([]);
    setStaffList([]);
    setRegions([]);
    setGateways({});
    setEditingProduct(null);
    setCreatingProduct(false);
    onAuthChange(null, null);
  };

  const handleExportCsv = async (resource: 'products' | 'orders' | 'newsletter' | 'b2b') => {
    if (!authToken) return;
    const res = await fetch(`/api/admin/export/${resource}`, {
      headers: { Authorization: `Bearer ${authToken}` },
    });
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `montenapoleone-${resource}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleApplyCsvImport = async () => {
    if (!authToken || csvImportBusy) return;
    setCsvResultMsg(null);
    setCsvImportBusy(true);

    try {
      if (isWooCommerceCsvHeader(csvText)) {
        setCsvImportStep('Parsing CSV…');
        const wooParsed = parseWooCommerceCsv(csvText, wooSourceRegion);
        setWooPreview(wooParsed);
        if (wooParsed.rows.length === 0) {
          setCsvResultMsg(wooParsed.errors[0] || 'No valid product rows detected in this CSV.');
          return;
        }
        const remoteImgCount = wooParsed.rows.reduce(
          (n, r) => n + (r.images || []).filter((u) => /^https?:\/\//i.test(String(u))).length,
          0
        );
        setCsvImportStep(
          wooDownloadImages
            ? `Importing ${wooParsed.rows.length} product(s) and saving ${remoteImgCount} image URL(s) locally…`
            : `Importing ${wooParsed.rows.length} product(s)…`
        );
        // Prefer csvText for large catalogs — avoids multi‑MB JSON row payloads
        const useCsvText = wooParsed.rows.length > 80 || csvText.length > 200_000;
        const res = await fetch('/api/admin/import/woocommerce', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${authToken}`,
          },
          body: JSON.stringify(
            useCsvText
              ? {
                  csvText,
                  baseRegion: wooSourceRegion,
                  translateLanguages: wooAutoTranslate,
                  downloadImages: wooDownloadImages,
                }
              : {
                  rows: wooParsed.rows,
                  baseRegion: wooSourceRegion,
                  translateLanguages: wooAutoTranslate,
                  downloadImages: wooDownloadImages,
                }
          ),
        });
        const data = await res.json();
        if (res.ok) {
          const imgParts = [
            data.mediaCopiedLocalCount
              ? `${data.mediaCopiedLocalCount} copied from legacy uploads`
              : null,
            data.mediaDownloadedCount
              ? `${data.mediaDownloadedCount} downloaded`
              : null,
            data.mediaReusedCount ? `${data.mediaReusedCount} already local` : null,
            data.mediaFailedCount ? `${data.mediaFailedCount} failed` : null,
          ].filter(Boolean);
          setCsvResultMsg(
            `Import complete: ${data.importedCount} product(s) · ${data.createdCount} created · ${data.updatedCount} updated · ${data.categoriesCreated} categories · ${data.variantsSynced ?? 0} variants` +
              (wooDownloadImages
                ? ` · Images: ${imgParts.length ? imgParts.join(', ') : 'none found'} (${data.remoteImageUrlsFound ?? 0} remote URLs)`
                : ' · image download skipped') +
              (data.translatedWithAi ? ' · AI EN/NO/IT/VN' : ' · EN/NO/IT/VN')
          );
          loadAdminData();
          onRefreshStorefront();
        } else {
          setCsvResultMsg(data.error || 'CSV import failed.');
        }
        return;
      }

      setCsvImportStep('Importing localization rows…');
      const parsed = parseProductImportCsv(csvText);
      setCsvPreview(parsed);
      if (parsed.rows.length === 0) return;

      const res = await fetch('/api/admin/import/products', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ rows: parsed.rows }),
      });
      const data = await res.json();
      if (res.ok) {
        setCsvResultMsg(
          `Imported ${data.updatedCount} regional localization rows (${data.skippedCount} skipped).`
        );
        loadAdminData();
        onRefreshStorefront();
      } else {
        setCsvResultMsg(data.error || 'CSV import failed.');
      }
    } catch {
      setCsvResultMsg('Network error during import. Try again — large catalogs can take a few minutes.');
    } finally {
      setCsvImportBusy(false);
      setCsvImportStep(null);
    }
  };

  const handleSyncMailchimp = async () => {
    if (!authToken) return;
    setSyncingMailchimp(true);
    setMailchimpFeedback(null);
    try {
      const res = await fetch('/api/admin/newsletter/sync-mailchimp', {
        method: 'POST',
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const data = await res.json();
      if (res.ok) {
        setMailchimpFeedback(
          data.configured
            ? `Synced ${data.syncedCount} of ${data.total} subscribers to Mailchimp.`
            : `Sandbox queue active: ${data.queuedCount} subscribers queued locally. Add MAILCHIMP_API_KEY, MAILCHIMP_SERVER_PREFIX, and MAILCHIMP_LIST_ID in Secrets for live push.`
        );
        loadAdminData();
      }
    } finally {
      setSyncingMailchimp(false);
    }
  };

  const handleUpdateB2BStatus = async (id: number, status: B2BInquiry['status']) => {
    if (!authToken) return;
    const res = await fetch(`/api/admin/b2b/${id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({ status }),
    });
    if (res.ok) loadAdminData();
  };

  const handleSaveB2BQuote = async (inq: B2BInquiry) => {
    if (!authToken) return;
    const rawRate = b2bQuoteDrafts[inq.id];
    const unitRate =
      rawRate !== undefined && rawRate !== ''
        ? Number(rawRate)
        : Number(inq.quoted_unit_price || 0);
    setB2bBusyId(inq.id);
    setB2bFeedback(null);
    try {
      const res = await fetch(`/api/admin/b2b/${inq.id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          status: inq.status === 'new' || inq.status === 'reviewing' ? 'quoted' : inq.status,
          quoted_unit_price: unitRate > 0 ? unitRate : null,
        }),
      });
      if (res.ok) {
        setB2bFeedback(`Saved B2B quote rate for ${inq.company_name}.`);
        await loadAdminData();
      }
    } finally {
      setB2bBusyId(null);
    }
  };

  const handleConvertB2BToOrder = async (inq: B2BInquiry) => {
    if (!authToken) return;
    const rawRate = b2bQuoteDrafts[inq.id];
    const quotedUnitPrice =
      rawRate !== undefined && rawRate !== ''
        ? Number(rawRate)
        : Number(inq.quoted_unit_price || 0);
    setB2bBusyId(inq.id);
    setB2bFeedback(null);
    try {
      const res = await fetch(`/api/admin/b2b/${inq.id}/convert-order`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          quotedUnitPrice: quotedUnitPrice > 0 ? quotedUnitPrice : undefined,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        setB2bFeedback(
          `Converted B2B Inquiry #${inq.id} (${inq.company_name}) to official Order ${data.orderNumber}. Manage payment & DHL waybill inside Orders & DHL.`
        );
        await loadAdminData();
      } else {
        setB2bFeedback(data.error || 'Could not convert B2B inquiry.');
      }
    } finally {
      setB2bBusyId(null);
    }
  };

  const handleDispatchDhl = async (orderId: number) => {
    if (!authToken) return;
    const res = await fetch(`/api/admin/orders/${orderId}/dhl-dispatch`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${authToken}` },
    });
    if (res.ok) {
      loadAdminData();
    }
  };

  const handleMarkOrderPaid = async (orderId: number) => {
    if (!authToken) return;
    const res = await fetch(`/api/admin/orders/${orderId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({ payment_status: 'paid', order_status: 'processing' }),
    });
    if (res.ok) loadAdminData();
  };

  const handleQuickOrderUpdate = async (
    orderId: number,
    patch: { order_status?: string; payment_status?: string }
  ) => {
    if (!authToken) return;
    const res = await fetch(`/api/admin/orders/${orderId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify(patch),
    });
    if (res.ok) {
      await loadAdminData();
      onRefreshStorefront();
    }
  };

  const handleApplyBulkOrders = async () => {
    if (!authToken || selectedOrderIds.length === 0) return;
    if (!bulkOrderStatus && !bulkPaymentStatus) {
      setOrderBulkMsg('Select an Order Status or Payment Status to apply.');
      return;
    }
    setOrderBulkBusy(true);
    setOrderBulkMsg(null);
    try {
      const res = await fetch('/api/admin/orders/bulk', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          orderIds: selectedOrderIds,
          order_status: bulkOrderStatus || undefined,
          payment_status: bulkPaymentStatus || undefined,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        setOrderBulkMsg(`Updated ${data.updatedCount} selected order(s).`);
        setSelectedOrderIds([]);
        setBulkOrderStatus('');
        setBulkPaymentStatus('');
        await loadAdminData();
        onRefreshStorefront();
      } else {
        setOrderBulkMsg(data.error || 'Bulk order update failed.');
      }
    } finally {
      setOrderBulkBusy(false);
    }
  };

  const handleBulkOptimizeProducts = async () => {
    if (!authToken || selectedProductIds.length === 0 || imageOptimizeBusy) return;
    await handleOptimizeImages({ productIds: selectedProductIds });
  };

  const handleBulkDeleteProducts = async () => {
    if (!authToken || selectedProductIds.length === 0 || productBulkBusy) return;
    setProductBulkBusy(true);
    setProductBulkMsg(null);
    try {
      const res = await fetch('/api/admin/products/bulk-delete', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ productIds: selectedProductIds }),
      });
      const data = await res.json();
      if (!res.ok) {
        setProductBulkMsg(data.error || 'Bulk delete failed.');
        return;
      }
      setProductBulkMsg(`Deleted ${data.deletedCount ?? selectedProductIds.length} product(s).`);
      setSelectedProductIds([]);
      await loadAdminData();
      onRefreshStorefront();
    } catch {
      setProductBulkMsg('Network error deleting products.');
    } finally {
      setProductBulkBusy(false);
    }
  };

  const handleSyncExternalProductMedia = async () => {
    if (!authToken || syncingExternalMedia) return;
    setSyncingExternalMedia(true);
    setMediaSyncMsg(null);
    try {
      const res = await fetch('/api/admin/media/sync-external-products', {
        method: 'POST',
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const data = await res.json();
      if (res.ok) {
        const msg = `Synced external product media: ${data.copiedLocalCount ?? 0} copied from legacy uploads, ${data.downloadedCount} downloaded, ${data.reusedCount} cached, ${data.failedCount ?? 0} failed · ${data.updatedProducts} product(s) updated.`;
        setMediaSyncMsg(msg);
        setCsvResultMsg((prev) => (prev ? `${prev} · ${msg}` : msg));
        await loadAdminData();
        onRefreshStorefront();
      } else {
        setMediaSyncMsg(data.error || 'Could not sync external product images.');
      }
    } catch {
      setMediaSyncMsg('Network error syncing external product images.');
    } finally {
      setSyncingExternalMedia(false);
    }
  };

  const handleMoveGallerySlot = (fromIdx: number, toIdx: number) => {
    // Swap images between fixed slots — never reorder the slot labels themselves.
    setEditGallerySlots((prev) => swapGallerySlotImages(prev, fromIdx, toIdx));
    setEditListingSlotIndex((listingIdx) => {
      if (listingIdx === fromIdx) return toIdx;
      if (listingIdx === toIdx) return fromIdx;
      return listingIdx;
    });
    setDragGalleryIdx(null);
    setDragOverGalleryIdx(null);
  };

  const handleSaveProductEdit = async () => {
    if (!authToken || !editingProduct) return;
    setEditProductSaveError(null);
    setEditProductSaveNotice(null);
    setEditProductSaving(true);
    const assigned =
      Array.isArray(editingProduct.category_slugs) && editingProduct.category_slugs.length > 0
        ? editingProduct.category_slugs
        : [editingProduct.category_slug || 'business'];
    const activeVariantSizes = Array.from(
      new Set(
        (editingProduct.variants || [])
          .filter((v) => v.active !== false && v.size_label)
          .map((v) => v.size_label)
      )
    );
    // Keep fixed 6-slot positions (fabric → slot 5, video → slot 6; empties stay for admin).
    const orderedGallery = canonicalizeGallerySlots(editGallerySlots);
    const listingIdx = resolveListingSlotIndex(
      orderedGallery,
      editListingSlotIndex,
      editingProduct.primary_image
    );
    const nextPrimary =
      resolveListingImage({
        gallery: orderedGallery,
        listing_slot_index: listingIdx,
        primary_image: editingProduct.primary_image,
      }) ||
      orderedGallery.find(Boolean) ||
      editingProduct.primary_image ||
      '';
    const nextSecondary =
      orderedGallery.find((u, i) => Boolean(u) && u !== nextPrimary) || nextPrimary;

    const payload: Product = {
      ...editingProduct,
      sku: String(editingProduct.sku || '').trim(),
      slug: String(editingProduct.slug || '').trim(),
      primary_image: nextPrimary,
      secondary_image: nextSecondary,
      gallery: orderedGallery,
      gallery_slot_visible: normalizeGalleryVisibility(editGalleryVisibility),
      listing_slot_index: listingIdx,
      category_slug: assigned[0],
      category_slugs: assigned,
      sizes: activeVariantSizes.length > 0 ? activeVariantSizes : editingProduct.sizes,
    };
    try {
      const res = await fetch(`/api/admin/products/${editingProduct.id}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setEditProductSaveNotice('Product saved. You can keep editing.');
        setEditingProduct((prev) => (prev ? { ...prev, ...payload, id: prev.id } : prev));
        loadAdminData();
        onRefreshStorefront();
      } else {
        setEditProductSaveError(String((data as { error?: string }).error || 'Could not save product.'));
      }
    } catch {
      setEditProductSaveError('Network error saving product.');
    } finally {
      setEditProductSaving(false);
    }
  };

  const handleToggleProductPublished = async (product: Product, nextPublished: boolean) => {
    if (!authToken || !hasPermission(authUser, 'manage_products')) return;
    setProducts((prev) =>
      prev.map((p) => (p.id === product.id ? { ...p, active: nextPublished } : p))
    );
    if (editingProduct?.id === product.id) {
      setEditingProduct((prev) => (prev ? { ...prev, active: nextPublished } : prev));
    }
    try {
      const res = await fetch(`/api/admin/products/${product.id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ active: nextPublished }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setProducts((prev) =>
          prev.map((p) => (p.id === product.id ? { ...p, active: product.active } : p))
        );
        window.alert(String((data as { error?: string }).error || 'Could not update publish status.'));
        return;
      }
      onRefreshStorefront();
    } catch {
      setProducts((prev) =>
        prev.map((p) => (p.id === product.id ? { ...p, active: product.active } : p))
      );
      window.alert('Network error updating publish status.');
    }
  };

  const skuSalesRank = useMemo(() => {
    const list = reportData?.topSkus || [];
    const map = new Map<string, { units: number; rank: number; revenue: number }>();
    list.forEach((row, idx) => {
      map.set(String(row.sku).toUpperCase(), {
        units: Number(row.units_sold || 0),
        rank: idx + 1,
        revenue: Number(row.revenue || 0),
      });
    });
    return map;
  }, [reportData]);

  const resolvePerfBadge = (sku: string) => {
    const hit = skuSalesRank.get(String(sku || '').toUpperCase());
    if (!hit || hit.units <= 0) return null;
    if (hit.rank <= 3) return { label: 'Star seller', tone: 'star' as const, ...hit };
    if (hit.rank <= 10) return { label: 'Top seller', tone: 'top' as const, ...hit };
    return { label: 'Selling', tone: 'ok' as const, ...hit };
  };

  const handleDuplicateProduct = async (productId: number) => {
    if (!authToken) return;
    setDuplicateBusyId(productId);
    try {
      const res = await fetch(`/api/admin/products/${productId}/duplicate`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        window.alert((data as { error?: string }).error || 'Could not duplicate product.');
        return;
      }
      await loadAdminData();
      onRefreshStorefront();
      const created = (data as { product?: Product }).product;
      if (created) {
        const cloned: Product = JSON.parse(JSON.stringify(created));
        cloned.category_slugs =
          Array.isArray(cloned.category_slugs) && cloned.category_slugs.length > 0
            ? cloned.category_slugs
            : [cloned.category_slug || 'business'];
        const slots = canonicalizeGallerySlots(
          cloned.gallery,
          cloned.primary_image,
          cloned.secondary_image
        );
        setEditGallerySlots(slots);
        setEditGalleryVisibility(normalizeGalleryVisibility(cloned.gallery_slot_visible));
        setEditListingSlotIndex(resolveListingSlotIndex(slots, null, cloned.primary_image));
        setEditProductTab('details');
        setEditProductSaveError(null);
        setEditProductSaveNotice(null);
        setEditingProduct(cloned);
      }
    } catch {
      window.alert('Network error duplicating product.');
    } finally {
      setDuplicateBusyId(null);
    }
  };

  const handleCreateProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authToken) return;
    if (newFits.length === 0) {
      setNewCreateError('Select at least one fit variation.');
      return;
    }
    if (newSizes.length === 0) {
      setNewCreateError('Select at least one size.');
      return;
    }
    setNewCreateBusy(true);
    setNewCreateError(null);
    const assignedCategories = newCategories.length > 0 ? newCategories : ['business'];
    try {
      const res = await fetch('/api/admin/products', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          sku: newSku,
          category_slug: assignedCategories[0],
          category_slugs: assignedCategories,
          fabric_spec: newFabric,
          is_featured: true,
          preorder_allowed: true,
          primary_image: (() => {
            const slots = canonicalizeGallerySlots(newGallerySlots);
            return (
              resolveListingImage({
                gallery: slots,
                listing_slot_index: newListingSlotIndex,
                primary_image: newPrimaryImg,
              }) ||
              slots.find(Boolean) ||
              newPrimaryImg
            );
          })(),
          secondary_image: (() => {
            const slots = canonicalizeGallerySlots(newGallerySlots);
            const primary =
              resolveListingImage({
                gallery: slots,
                listing_slot_index: newListingSlotIndex,
                primary_image: newPrimaryImg,
              }) ||
              slots.find(Boolean) ||
              newPrimaryImg;
            return slots.find((u) => Boolean(u) && u !== primary) || primary;
          })(),
          gallery: canonicalizeGallerySlots(newGallerySlots),
          sizes: newSizes,
          fits: newFits,
          localizations: {
            en: { title: newTitleEn, price: newPriceEn, stock_qty: newStockQty },
            no: { title: `${newTitleEn} (NO)`, price: newPriceNo, stock_qty: newStockQty },
            it: { title: `${newTitleEn} (IT)`, price: newPriceIt, stock_qty: newStockQty },
            vn: { title: `${newTitleEn} (VN)`, price: newPriceVn, stock_qty: newStockQty },
          },
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNewCreateError((data as { error?: string }).error || 'Could not create product.');
        return;
      }
      setCreatingProduct(false);
      setNewSku('');
      setNewTitleEn('');
      setNewCategories(['business']);
      setNewPrimaryImg('/src/assets/images/shirt_white_signature_1795248293653.jpg');
      setNewGallerySlots(
        normalizeGallerySlots(['/src/assets/images/shirt_white_signature_1795248293653.jpg'])
      );
      setNewListingSlotIndex(0);
      setNewFits(['Regular Fit', 'Slim Fit']);
      setNewSizes(['38 / S', '39 / M', '40 / M', '41 / L', '42 / L', '43 / XL']);
      setNewStockQty(12);
      setNewCreateError(null);
      loadAdminData();
      onRefreshStorefront();
    } catch {
      setNewCreateError('Network error creating product.');
    } finally {
      setNewCreateBusy(false);
    }
  };

  const handleCreateStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authToken || staffBusy) return;
    setStaffMsg(null);
    setStaffBusy(true);
    try {
      const res = await fetch('/api/admin/staff', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          name: staffName,
          email: staffEmail,
          password: staffPass,
          permissions: staffPerms,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setStaffMsg(data.error || 'Could not create staff user.');
        return;
      }
      setStaffName('');
      setStaffEmail('');
      setStaffPass('');
      setStaffPerms({ ...DEFAULT_STAFF_PERMISSIONS });
      setStaffMsg(`Created staff account for ${data.user.email}`);
      await loadAdminData();
    } catch {
      setStaffMsg('Network error creating staff account.');
    } finally {
      setStaffBusy(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authToken || profileBusy) return;
    setProfileMsg(null);
    setProfileBusy(true);
    try {
      const res = await fetch('/api/auth/profile', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          name: profileName,
          email: profileEmail,
          currentPassword: profileCurrentPassword || undefined,
          newPassword: profileNewPassword || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setProfileMsg(data.error || 'Could not update profile.');
        return;
      }
      if (data.user) onAuthChange(authToken, data.user);
      setProfileCurrentPassword('');
      setProfileNewPassword('');
      setProfileMsg('Profile updated successfully.');
    } catch {
      setProfileMsg('Network error updating profile.');
    } finally {
      setProfileBusy(false);
    }
  };

  const handleToggleStaffActive = async (member: AuthUser) => {
    if (!authToken || member.role === 'owner') return;
    await fetch(`/api/admin/staff/${member.id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({ active: !member.active }),
    });
    loadAdminData();
  };

  const beginEditStaffPerms = (member: AuthUser) => {
    if (member.role === 'owner') return;
    setEditingStaffId(member.id);
    setEditingStaffPerms({ ...DEFAULT_STAFF_PERMISSIONS, ...member.permissions });
    setStaffMsg(null);
  };

  const handleSaveStaffPerms = async (memberId: number) => {
    if (!authToken || staffUpdateBusy) return;
    setStaffUpdateBusy(true);
    setStaffMsg(null);
    try {
      const res = await fetch(`/api/admin/staff/${memberId}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ permissions: editingStaffPerms }),
      });
      const data = await res.json();
      if (!res.ok) {
        setStaffMsg(data.error || 'Could not update staff permissions.');
        return;
      }
      setEditingStaffId(null);
      setStaffMsg(`Updated access for ${data.user?.email || 'staff member'}.`);
      await loadAdminData();
    } catch {
      setStaffMsg('Network error updating staff permissions.');
    } finally {
      setStaffUpdateBusy(false);
    }
  };

  const handleUpdateRegion = async (reg: RegionConfig) => {
    if (!authToken) return;
    setRegionSaveMsg(null);
    const res = await fetch(`/api/admin/regions/${reg.code}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify(reg),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      setRegionSaveMsg(`Saved ${reg.name} bank details and payment gateways.`);
      loadAdminData();
      onRefreshStorefront();
    } else {
      setRegionSaveMsg(data.error || `Could not save ${reg.name} settings.`);
    }
  };

  const newOrders = useMemo(
    () =>
      orders
        .filter((o) => o.id > lastSeenOrderId)
        .sort((a, b) => b.id - a.id)
        .slice(0, 20),
    [orders, lastSeenOrderId]
  );
  const newOrderCount = newOrders.length;

  const markOrdersSeen = useCallback(() => {
    const maxId = orders.reduce((m, o) => Math.max(m, o.id), lastSeenOrderId);
    setLastSeenOrderId(maxId);
    try {
      localStorage.setItem('mn_admin_last_seen_order_id', String(maxId));
    } catch {
      /* ignore */
    }
  }, [orders, lastSeenOrderId]);

  const renderAdminTopBar = (signedInUser: AuthUser | null) => (
    <header className="bg-[#142B4E] text-white border-b border-black/15 sticky top-0 z-30">
      <div className="max-w-[1440px] mx-auto px-4 sm:px-8 h-14 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          {onBackToStorefront && (
            <button
              type="button"
              onClick={onBackToStorefront}
              className="px-2.5 py-1.5 bg-white/10 hover:bg-white/20 text-white text-xs inline-flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Storefront</span>
            </button>
          )}
          <div className="min-w-0">
            <div className="font-serif-brand text-sm sm:text-base tracking-[0.16em] uppercase truncate">
              MONTE NAPOLEONE 1974 · Admin Suite
            </div>
          </div>
        </div>
        {signedInUser && (
          <div className="flex items-center gap-2 sm:gap-3 text-xs shrink-0">
            {hasPermission(signedInUser, 'manage_orders') && (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setNotifOpen((v) => !v)}
                  aria-label="Notifications"
                  className="relative p-2 bg-white/10 hover:bg-white/20 cursor-pointer"
                >
                  <Bell className="w-4 h-4" />
                  {newOrderCount > 0 && (
                    <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-[#C45C26] text-[10px] font-semibold leading-4 text-center">
                      {newOrderCount > 9 ? '9+' : newOrderCount}
                    </span>
                  )}
                </button>
                {notifOpen && (
                  <div className="absolute right-0 mt-2 w-80 max-w-[min(20rem,calc(100vw-2rem))] bg-white text-[#1A1A1A] border border-black/10 shadow-xl z-40">
                    <div className="px-3 py-2.5 border-b border-neutral-200 flex items-center justify-between">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-[#142B4E]">
                        Notifications
                      </span>
                      <button
                        type="button"
                        onClick={markOrdersSeen}
                        className="text-[11px] text-[#142B4E] hover:underline cursor-pointer"
                      >
                        Mark all read
                      </button>
                    </div>
                    <div className="max-h-72 overflow-y-auto">
                      {newOrders.length === 0 ? (
                        <div className="px-3 py-6 text-xs text-neutral-500 text-center">
                          No new order notifications.
                        </div>
                      ) : (
                        newOrders.map((o) => (
                          <button
                            key={o.id}
                            type="button"
                            onClick={() => {
                              setActiveTab('orders');
                              onTabChange?.('orders');
                              setNotifOpen(false);
                              markOrdersSeen();
                            }}
                            className="w-full text-left px-3 py-2.5 border-b border-neutral-100 hover:bg-[#F7F5F2] cursor-pointer"
                          >
                            <div className="text-xs font-medium text-[#1A1A1A]">
                              New order {o.order_number}
                            </div>
                            <div className="text-[11px] text-neutral-500 mt-0.5 truncate">
                              {o.customer_name || o.customer_email} · {o.currency_code}{' '}
                              {Number(o.total).toFixed(0)}
                            </div>
                            <div className="text-[11px] text-neutral-400 mt-0.5">
                              Placed {formatAdminOrderPlacedAt(o.created_at)}
                            </div>
                          </button>
                        ))
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveTab('orders');
                        onTabChange?.('orders');
                        setNotifOpen(false);
                        markOrdersSeen();
                      }}
                      className="w-full px-3 py-2.5 text-[11px] uppercase tracking-wider text-[#142B4E] font-semibold hover:bg-[#F7F5F2] cursor-pointer"
                    >
                      Open Orders
                    </button>
                  </div>
                )}
              </div>
            )}
            <span className="hidden sm:inline text-white/80">
              {signedInUser.name} ({signedInUser.role.toUpperCase()})
            </span>
            <button
              type="button"
              onClick={handleLogout}
              className="px-2.5 py-1.5 border border-white/25 hover:bg-white/15 text-xs inline-flex items-center gap-1.5 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign Out</span>
            </button>
          </div>
        )}
      </div>
    </header>
  );

  if (checkingAuth) {
    return (
      <div className="min-h-screen bg-[#F5F7FA] admin-app">
        {renderAdminTopBar(null)}
        <main className="py-20 max-w-md mx-auto px-4 text-center text-xs text-neutral-500">
          Verifying access...
        </main>
      </div>
    );
  }

  // First-Run Owner Setup or Sign-In Screen
  if (!authToken || !authUser) {
    return (
      <div className="min-h-screen bg-[#F5F7FA] admin-app">
        {renderAdminTopBar(null)}
        <main className="py-16 max-w-md mx-auto px-4">
          <div className="border border-black/15 bg-white p-8 space-y-6 shadow-sm">
            <div className="flex items-center gap-2.5 text-[#142B4E]">
              <Lock className="w-5 h-5" />
              <div>
                <h1 className="text-base font-semibold uppercase tracking-wide">
                  {needsOwnerClaim ? 'Welcome to Monte Napoleone' : 'Boutique Control Room'}
                </h1>
              <p className="text-xs text-neutral-500">
                {needsOwnerClaim
                  ? 'Create your owner account to manage the atelier, collections, and client experience.'
                  : 'Sign in to manage collections, orders, and the client experience.'}
              </p>
            </div>
          </div>

          {needsOwnerClaim ? (
            <form onSubmit={handleClaimOwner} className="space-y-4">
              <div>
                <label htmlFor="owner-name" className="block text-xs text-neutral-600 mb-1">
                  Owner Name
                </label>
                <input
                  id="owner-name"
                  required
                  value={claimName}
                  onChange={(e) => setClaimName(e.target.value)}
                  placeholder="e.g. Marco Gulbrandsen"
                  className="w-full px-3 py-2 text-xs border border-black/15 outline-none focus:border-[#142B4E]"
                />
              </div>
              <div>
                <label htmlFor="owner-email" className="block text-xs text-neutral-600 mb-1">
                  Owner Email
                </label>
                <input
                  id="owner-email"
                  type="email"
                  required
                  value={claimEmail}
                  onChange={(e) => setClaimEmail(e.target.value)}
                  placeholder="owner@montenapoleone1974.com"
                  className="w-full px-3 py-2 text-xs border border-black/15 outline-none focus:border-[#142B4E]"
                />
              </div>
              <div>
                <label htmlFor="owner-pass" className="block text-xs text-neutral-600 mb-1">
                  Owner Password (min 6 characters)
                </label>
                <input
                  id="owner-pass"
                  type="password"
                  required
                  minLength={6}
                  value={claimPassword}
                  onChange={(e) => setClaimPassword(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-black/15 outline-none focus:border-[#142B4E]"
                />
              </div>
              {authError && <div className="text-xs text-red-600">{authError}</div>}
              <button
                type="submit"
                disabled={authBusy}
                className="w-full py-3 bg-[#142B4E] hover:bg-[#0f213d] text-white text-xs uppercase tracking-wider font-medium cursor-pointer"
              >
                {authBusy ? 'Creating Owner...' : 'Claim Owner Account & Enter'}
              </button>
            </form>
          ) : showPasswordReset ? (
            <form onSubmit={handleResetOwnerPassword} className="space-y-4">
              <p className="text-[11px] text-neutral-500 leading-relaxed">
                Recover owner access with your boutique recovery code. You will be signed in immediately after a
                successful reset.
              </p>
              <div>
                <label htmlFor="reset-owner-email" className="block text-xs text-neutral-600 mb-1">
                  Owner Email (optional update)
                </label>
                <input
                  id="reset-owner-email"
                  type="email"
                  value={loginEmail}
                  onChange={(e) => setLoginEmail(e.target.value)}
                  placeholder="owner@montenapoleone1974.com"
                  className="w-full px-3 py-2 text-xs border border-black/15 outline-none focus:border-[#142B4E]"
                />
              </div>
              <div>
                <label htmlFor="reset-admin-passcode" className="block text-xs text-neutral-600 mb-1">
                  Boutique Recovery Code
                </label>
                <input
                  id="reset-admin-passcode"
                  type="password"
                  required
                  value={resetPasscode}
                  onChange={(e) => setResetPasscode(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-black/15 outline-none focus:border-[#142B4E]"
                />
              </div>
              <div>
                <label htmlFor="reset-new-password" className="block text-xs text-neutral-600 mb-1">
                  New Owner Password (min 6 characters)
                </label>
                <input
                  id="reset-new-password"
                  type="password"
                  required
                  minLength={6}
                  value={resetNewPassword}
                  onChange={(e) => setResetNewPassword(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-black/15 outline-none focus:border-[#142B4E]"
                />
              </div>
              {authError && <div className="text-xs text-red-600">{authError}</div>}
              <button
                type="submit"
                disabled={authBusy}
                className="w-full py-3 bg-[#142B4E] hover:bg-[#0f213d] text-white text-xs uppercase tracking-wider font-medium cursor-pointer"
              >
                {authBusy ? 'Updating Password...' : 'Reset Owner Password & Enter'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowPasswordReset(false);
                  setAuthError(null);
                }}
                className="w-full text-[11px] text-neutral-500 hover:text-[#142B4E] cursor-pointer"
              >
                Back to sign in
              </button>
            </form>
          ) : (
            <form onSubmit={handleLogin} className="space-y-4">
              <div>
                <label htmlFor="staff-email" className="block text-xs text-neutral-600 mb-1">
                  Email Address
                </label>
                <input
                  id="staff-email"
                  type="email"
                  required
                  value={loginEmail}
                  onChange={(e) => setLoginEmail(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-black/15 outline-none focus:border-[#142B4E]"
                />
              </div>
              <div>
                <label htmlFor="staff-pass" className="block text-xs text-neutral-600 mb-1">
                  Password
                </label>
                <input
                  id="staff-pass"
                  type="password"
                  required
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-black/15 outline-none focus:border-[#142B4E]"
                />
              </div>
              {authError && <div className="text-xs text-red-600">{authError}</div>}
              <button
                type="submit"
                disabled={authBusy}
                className="w-full py-3 bg-[#142B4E] hover:bg-[#0f213d] text-white text-xs uppercase tracking-wider font-medium cursor-pointer"
              >
                {authBusy ? 'Signing In...' : 'Enter the Boutique'}
              </button>
              {hasEnvPasscode && (
                <button
                  type="button"
                  onClick={() => {
                    setShowPasswordReset(true);
                    setAuthError(null);
                  }}
                  className="w-full text-[11px] text-neutral-500 hover:text-[#142B4E] cursor-pointer"
                >
                  Forgot password? Recover owner access
                </button>
              )}
            </form>
          )}
          </div>
        </main>
      </div>
    );
  }

  const navTabs: Array<{ id: AdminTab; label: string; icon: React.ReactNode; visible: boolean }> = [
    {
      id: 'overview',
      label: 'Overview',
      icon: <LayoutDashboard className="w-4 h-4" />,
      visible:
        hasPermission(authUser, 'manage_orders') ||
        hasPermission(authUser, 'manage_pricing') ||
        hasPermission(authUser, 'manage_inventory'),
    },
    {
      id: 'reports',
      label: 'Reports & Analytics',
      icon: <BarChart3 className="w-4 h-4" />,
      visible:
        hasPermission(authUser, 'manage_orders') ||
        hasPermission(authUser, 'manage_pricing') ||
        hasPermission(authUser, 'manage_inventory'),
    },
    {
      id: 'orders',
      label: 'Orders & DHL',
      icon: <ShoppingBag className="w-4 h-4" />,
      visible: hasPermission(authUser, 'manage_orders'),
    },
    {
      id: 'products',
      label: 'Products & Bulk Editor',
      icon: <Layers className="w-4 h-4" />,
      visible:
        hasPermission(authUser, 'manage_products') ||
        hasPermission(authUser, 'manage_inventory') ||
        hasPermission(authUser, 'manage_pricing'),
    },
    {
      id: 'categories',
      label: 'Categories & Import',
      icon: <FolderTree className="w-4 h-4" />,
      visible: hasPermission(authUser, 'manage_settings'),
    },
    {
      id: 'variants',
      label: 'Variations Matrix',
      icon: <SlidersHorizontal className="w-4 h-4" />,
      visible:
        hasPermission(authUser, 'manage_products') ||
        hasPermission(authUser, 'manage_pricing') ||
        hasPermission(authUser, 'manage_inventory'),
    },
    {
      id: 'stock',
      label: 'Stock & Inventory',
      icon: <Boxes className="w-4 h-4" />,
      visible: hasPermission(authUser, 'manage_inventory'),
    },
    {
      id: 'tailoring',
      label: 'Tailoring Size Matrix',
      icon: <Ruler className="w-4 h-4" />,
      visible: hasPermission(authUser, 'manage_settings'),
    },
    {
      id: 'collar_cuff',
      label: 'Collar & Cuff Studio',
      icon: <Scissors className="w-4 h-4" />,
      visible: hasPermission(authUser, 'manage_settings'),
    },
    {
      id: 'menu',
      label: 'Menu & Navigation',
      icon: <Compass className="w-4 h-4" />,
      visible: hasPermission(authUser, 'manage_settings'),
    },
    {
      id: 'hero',
      label: 'Home / Hero',
      icon: <Layers className="w-4 h-4" />,
      visible: hasPermission(authUser, 'manage_settings'),
    },
    {
      id: 'promotions',
      label: 'Coupons & Promotions',
      icon: <Gift className="w-4 h-4" />,
      visible: hasPermission(authUser, 'manage_settings'),
    },
    {
      id: 'ai',
      label: 'AI Concierge & Agent',
      icon: <Sparkles className="w-4 h-4" />,
      visible: hasPermission(authUser, 'manage_settings'),
    },
    {
      id: 'emails',
      label: 'Emails & Resend',
      icon: <Mail className="w-4 h-4" />,
      visible:
        hasPermission(authUser, 'manage_orders') || hasPermission(authUser, 'manage_settings'),
    },
    {
      id: 'media',
      label: 'Media Library',
      icon: <ImageIcon className="w-4 h-4" />,
      visible: hasPermission(authUser, 'manage_media'),
    },
    {
      id: 'b2b',
      label: 'B2B Inquiries',
      icon: <Building2 className="w-4 h-4" />,
      visible: hasPermission(authUser, 'manage_b2b'),
    },
    {
      id: 'newsletter',
      label: 'Mailchimp & Audience',
      icon: <Mail className="w-4 h-4" />,
      visible:
        hasPermission(authUser, 'manage_settings') || hasPermission(authUser, 'manage_b2b'),
    },
    {
      id: 'staff',
      label: 'Staff & Access',
      icon: <Users className="w-4 h-4" />,
      visible: hasPermission(authUser, 'manage_staff'),
    },
    {
      id: 'profile',
      label: 'My Profile',
      icon: <UserRound className="w-4 h-4" />,
      visible: true,
    },
    {
      id: 'settings',
      label: 'Regions & Gateways',
      icon: <Globe className="w-4 h-4" />,
      visible: hasPermission(authUser, 'manage_settings'),
    },
    {
      id: 'credentials',
      label: 'API Vault & Onboarding',
      icon: <KeyRound className="w-4 h-4" />,
      visible: authUser.role === 'owner' && hasPermission(authUser, 'manage_settings'),
    },
    {
      id: 'database',
      label: 'Database & Backups',
      icon: <Database className="w-4 h-4" />,
      visible: authUser.role === 'owner' && hasPermission(authUser, 'manage_settings'),
    },
  ];

  const visibleNavTabs = navTabs.filter((t) => t.visible);
  const safeActiveTab: AdminTab = visibleNavTabs.some((t) => t.id === activeTab)
    ? activeTab
    : visibleNavTabs[0]?.id || 'profile';

  const chartSeries = overview?.dailySeries || [];
  const chartMaxVal = Math.max(
    1,
    ...chartSeries.map((d) => (chartMetric === 'revenue' ? d.revenue_usd_equiv : d.orders))
  );
  const chartW = 720;
  const chartH = 190;
  const chartPadX = 28;
  const chartPadY = 20;
  const chartInnerW = chartW - chartPadX * 2;
  const chartInnerH = chartH - chartPadY * 2;
  const chartCoords = chartSeries.map((pt, idx) => {
    const val = chartMetric === 'revenue' ? pt.revenue_usd_equiv : pt.orders;
    const x =
      chartSeries.length <= 1
        ? chartW / 2
        : chartPadX + (idx / (chartSeries.length - 1)) * chartInnerW;
    const y = chartPadY + chartInnerH - (val / chartMaxVal) * chartInnerH;
    return { ...pt, val, x, y };
  });
  const polylinePoints = chartCoords.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const areaPoints =
    chartCoords.length > 0
      ? `${chartCoords[0].x.toFixed(1)},${(chartH - chartPadY).toFixed(1)} ${polylinePoints} ${chartCoords[
          chartCoords.length - 1
        ].x.toFixed(1)},${(chartH - chartPadY).toFixed(1)}`
      : '';
  const activeChartPoint =
    hoveredChartIdx !== null && chartCoords[hoveredChartIdx]
      ? chartCoords[hoveredChartIdx]
      : chartCoords[chartCoords.length - 1] || null;

  const renderAdminNav = (opts?: { onNavigate?: () => void }) => (
    <>
      <div className="pb-4 border-b border-neutral-200 shrink-0">
        <div className="text-[11px] uppercase tracking-wider text-neutral-500">
          Signed in as {authUser.role.toUpperCase()}
        </div>
        <div className="text-sm font-semibold text-[#1A1A1A] mt-0.5 truncate">
          {authUser.name}
        </div>
        <div className="text-[11px] text-neutral-500 truncate">{authUser.email}</div>
      </div>

      <nav className="space-y-1 flex-1 min-h-0 overflow-y-auto overscroll-contain pr-0.5">
        {visibleNavTabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => {
              setActiveTab(tab.id);
              onTabChange?.(tab.id);
              if (tab.id === 'orders') markOrdersSeen();
              opts?.onNavigate?.();
            }}
            className={`w-full px-3 py-2 text-xs flex items-center gap-2.5 text-left transition-colors cursor-pointer ${
              safeActiveTab === tab.id
                ? 'bg-[#142B4E] text-white font-medium'
                : 'text-neutral-700 hover:bg-neutral-200/60'
            }`}
          >
            {tab.icon}
            <span className="flex-1">{tab.label}</span>
            {tab.id === 'orders' && newOrderCount > 0 && (
              <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-[#C45C26] text-white text-[10px] font-semibold leading-[18px] text-center">
                {newOrderCount > 9 ? '9+' : newOrderCount}
              </span>
            )}
          </button>
        ))}
      </nav>

      <button
        type="button"
        onClick={() => {
          handleLogout();
          opts?.onNavigate?.();
        }}
        className="w-full mt-4 shrink-0 px-3 py-2 border border-neutral-300 text-xs text-neutral-700 hover:bg-white flex items-center justify-center gap-2 cursor-pointer"
      >
        <LogOut className="w-3.5 h-3.5" />
        <span>Sign Out</span>
      </button>
    </>
  );

  return (
    <div className="min-h-screen bg-[#F5F7FA] admin-app">
      {renderAdminTopBar(authUser)}

      {adminDataLoading && (
        <div className="fixed inset-0 z-50 bg-black/20 backdrop-blur-[1px] flex items-center justify-center pointer-events-auto">
          <div className="bg-white border border-neutral-200 px-5 py-4 flex items-center gap-3 shadow-lg">
            <Loader2 className="w-5 h-5 text-[#142B4E] animate-spin" />
            <span className="text-xs font-medium text-[#142B4E] uppercase tracking-wider">
              Loading workspace…
            </span>
          </div>
        </div>
      )}

      {/* Mobile sticky admin nav trigger */}
      <div className="lg:hidden sticky top-14 z-20 border-b border-neutral-200 bg-white/95 backdrop-blur-sm">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-8 h-11 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setAdminNavOpen(true)}
            className="inline-flex items-center gap-2 px-2.5 py-1.5 text-xs font-medium text-[#142B4E] border border-neutral-300 bg-white cursor-pointer"
            aria-label="Open admin menu"
          >
            <Menu className="w-4 h-4" />
            <span>Admin menu</span>
          </button>
          <div className="text-[11px] text-neutral-600 truncate font-medium">
            {visibleNavTabs.find((t) => t.id === safeActiveTab)?.label || 'Overview'}
          </div>
        </div>
      </div>

      {/* Mobile drawer sidebar */}
      {adminNavOpen && (
        <div className="lg:hidden fixed inset-0 z-40">
          <button
            type="button"
            className="absolute inset-0 bg-black/45 cursor-pointer"
            aria-label="Close admin menu"
            onClick={() => setAdminNavOpen(false)}
          />
          <aside className="absolute left-0 top-0 h-full w-[min(288px,88vw)] bg-[#FAFAFA] border-r border-neutral-200 shadow-xl flex flex-col p-4">
            <div className="flex items-center justify-between mb-3 shrink-0">
              <div className="text-xs font-semibold uppercase tracking-wider text-[#142B4E]">
                Navigation
              </div>
              <button
                type="button"
                onClick={() => setAdminNavOpen(false)}
                className="p-1 text-neutral-500 hover:text-black cursor-pointer"
                aria-label="Close"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {renderAdminNav({ onNavigate: () => setAdminNavOpen(false) })}
          </aside>
        </div>
      )}

      <main className="py-6 pb-16 max-w-[1440px] mx-auto px-4 sm:px-8">
        <div className="flex flex-col lg:flex-row gap-8 items-start">
        {/* Desktop sticky left sidebar */}
        <aside className="hidden lg:flex lg:flex-col w-60 shrink-0 sticky top-20 self-start max-h-[calc(100vh-5.5rem)] overflow-hidden border border-neutral-200 bg-[#FAFAFA] p-4">
          {renderAdminNav()}
        </aside>

        {/* Main Workspace */}
        <section className="flex-1 min-w-0 w-full space-y-6">
          {/* OVERVIEW */}
          {safeActiveTab === 'overview' && overview && (
            <div className="space-y-6">
              <div className="border-b border-neutral-200 pb-3 flex items-center justify-between">
                <h1 className="text-base font-semibold uppercase tracking-wide">
                  Operations Overview
                </h1>
                <span className="text-xs text-neutral-500">
                  Access Level: <strong className="uppercase">{authUser.role}</strong>
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                <div className="border border-neutral-200 p-4 bg-white">
                  <div className="text-[11px] text-neutral-500 uppercase">Revenue (USD Eq.)</div>
                  <div className="text-xl font-mono-tabular font-semibold mt-1 text-[#059669]">
                    ${(overview.summary.totalRevenueUsdEquiv ?? 0).toLocaleString('en-US')}
                  </div>
                </div>
                <div className="border border-neutral-200 p-4 bg-white">
                  <div className="text-[11px] text-neutral-500 uppercase">Total Orders</div>
                  <div className="text-xl font-mono-tabular font-semibold mt-1">
                    {overview.summary.totalOrders}
                  </div>
                </div>
                <div className="border border-neutral-200 p-4 bg-white">
                  <div className="text-[11px] text-neutral-500 uppercase">Live Visitors</div>
                  <div className="text-xl font-mono-tabular font-semibold mt-1 text-[#0284C7]">
                    {overview.summary.activeVisitorsCount ?? 0}
                  </div>
                </div>
                <div className="border border-neutral-200 p-4 bg-white">
                  <div className="text-[11px] text-neutral-500 uppercase">Active Shirts</div>
                  <div className="text-xl font-mono-tabular font-semibold mt-1">
                    {overview.summary.totalProducts}
                  </div>
                </div>
                <div className="border border-neutral-200 p-4 bg-white">
                  <div className="text-[11px] text-neutral-500 uppercase">Media Assets</div>
                  <div className="text-xl font-mono-tabular font-semibold mt-1">
                    {overview.summary.totalMedia}
                  </div>
                </div>
                <div className="border border-neutral-200 p-4 bg-white">
                  <div className="text-[11px] text-neutral-500 uppercase">B2B Requests</div>
                  <div className="text-xl font-mono-tabular font-semibold mt-1">
                    {overview.summary.pendingB2B}
                  </div>
                </div>
              </div>

              {/* Overview Interactive Revenue & Order Velocity Line Chart */}
              <div className="border border-neutral-200 bg-white p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-xs font-semibold uppercase tracking-wider text-[#142B4E] flex items-center gap-2">
                      <TrendingUp className="w-4 h-4 text-[#0284C7]" />
                      <span>Multi-Day Storefront Sales & Order Velocity</span>
                    </h2>
                    {activeChartPoint && (
                      <div className="text-[11px] text-neutral-500 font-mono-tabular mt-0.5">
                        {activeChartPoint.date}:{' '}
                        <strong className="text-[#142B4E]">
                          ${activeChartPoint.revenue_usd_equiv.toLocaleString('en-US')} USD eq.
                        </strong>{' '}
                        · {activeChartPoint.orders} order(s)
                      </div>
                    )}
                  </div>

                  <div className="inline-flex border border-neutral-200 bg-[#F8FAFC] p-0.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setChartMetric('revenue')}
                      className={`px-3 py-1 cursor-pointer ${
                        chartMetric === 'revenue'
                          ? 'bg-[#142B4E] text-white font-medium'
                          : 'text-neutral-600'
                      }`}
                    >
                      Revenue (USD Eq.)
                    </button>
                    <button
                      type="button"
                      onClick={() => setChartMetric('orders')}
                      className={`px-3 py-1 cursor-pointer ${
                        chartMetric === 'orders'
                          ? 'bg-[#142B4E] text-white font-medium'
                          : 'text-neutral-600'
                      }`}
                    >
                      Orders Count
                    </button>
                  </div>
                </div>

                {chartCoords.length === 0 ? (
                  <div className="h-44 flex items-center justify-center bg-[#FAFAFA] border border-dashed border-neutral-200 text-xs text-neutral-400">
                    No order series data recorded yet.
                  </div>
                ) : (
                  <div className="w-full overflow-x-auto">
                    <svg
                      viewBox={`0 0 ${chartW} ${chartH + 22}`}
                      data-testid="overview-line-chart"
                      className="w-full h-48 sm:h-52 min-w-[460px]"
                      role="img"
                      aria-label="Multi-day sales and order trend line chart"
                    >
                      <defs>
                        <linearGradient id="mnChartAreaGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="#0284C7" stopOpacity="0.24" />
                          <stop offset="100%" stopColor="#0284C7" stopOpacity="0.02" />
                        </linearGradient>
                      </defs>

                      {[0.25, 0.5, 0.75, 1].map((frac) => {
                        const yLine = chartPadY + chartInnerH * (1 - frac);
                        return (
                          <line
                            key={frac}
                            x1={chartPadX}
                            x2={chartW - chartPadX}
                            y1={yLine}
                            y2={yLine}
                            stroke="#E2E8F0"
                            strokeDasharray="3 3"
                          />
                        );
                      })}
                      <line
                        x1={chartPadX}
                        x2={chartW - chartPadX}
                        y1={chartH - chartPadY}
                        y2={chartH - chartPadY}
                        stroke="#CBD5E1"
                      />

                      {areaPoints && <polygon points={areaPoints} fill="url(#mnChartAreaGrad)" />}
                      {polylinePoints && (
                        <polyline
                          fill="none"
                          stroke="#142B4E"
                          strokeWidth="2.5"
                          strokeLinejoin="round"
                          strokeLinecap="round"
                          points={polylinePoints}
                        />
                      )}

                      {chartCoords.map((pt, idx) => {
                        const active = hoveredChartIdx === idx;
                        return (
                          <g key={pt.date}>
                            <circle
                              cx={pt.x}
                              cy={pt.y}
                              r={active ? 6 : 4}
                              fill={active ? '#0284C7' : '#FFFFFF'}
                              stroke="#142B4E"
                              strokeWidth="2"
                              className="cursor-pointer"
                              onMouseEnter={() => setHoveredChartIdx(idx)}
                              onMouseLeave={() => setHoveredChartIdx(null)}
                              onClick={() => setHoveredChartIdx(idx)}
                            />
                            <text
                              x={pt.x}
                              y={chartH + 8}
                              textAnchor="middle"
                              fontSize="10"
                              fill="#64748B"
                            >
                              {pt.date.slice(5)}
                            </text>
                          </g>
                        );
                      })}
                    </svg>
                  </div>
                )}
              </div>

              {/* Revenue per Region */}
              <div className="border border-neutral-200 bg-white p-5 space-y-3">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-neutral-500">
                  Regional Storefront Performance
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
                  {overview.regionStats.map((rs) => (
                    <div key={rs.region_code} className="p-3 bg-[#FAFAFA] border border-neutral-200">
                      <div className="text-xs uppercase font-medium text-neutral-600">
                        {rs.region_code.toUpperCase()} ({rs.currency_code})
                      </div>
                      <div className="text-lg font-mono-tabular font-semibold mt-1">
                        {formatRegionalPrice(rs.revenue, rs.region_code)}
                      </div>
                      <div className="text-[11px] text-neutral-500 font-mono-tabular">
                        {rs.order_count} orders
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Low Stock & Audit */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="border border-neutral-200 bg-white p-5 space-y-3">
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-neutral-500">
                    Regional Warehouse Low-Stock Alerts
                  </h2>
                  <div className="divide-y divide-neutral-100 text-xs">
                    {overview.lowStock.map((ls, idx) => (
                      <div key={idx} className="py-2 flex items-center justify-between">
                        <div>
                          <div className="font-medium">{ls.title}</div>
                          <div className="text-[11px] text-neutral-500">
                            {ls.sku} · {ls.warehouse_location}
                          </div>
                        </div>
                        <span className="font-mono-tabular font-semibold text-amber-700">
                          {ls.stock_qty} left
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="border border-neutral-200 bg-white p-5 space-y-3">
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-neutral-500">
                    Audit Activity Log
                  </h2>
                  <div className="divide-y divide-neutral-100 text-xs max-h-64 overflow-y-auto">
                    {overview.recentAudit.map((a) => (
                      <div key={a.id} className="py-2">
                        <div className="flex justify-between">
                          <span className="font-medium">{a.action}</span>
                          <span className="font-mono-tabular text-[11px] text-neutral-400">
                            {a.actor_role}
                          </span>
                        </div>
                        <div className="text-[11px] text-neutral-500">
                          {a.target} · {a.details}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* PRODUCTS & MULTI-REGION PRICING / INVENTORY + CSV IMPORT/EXPORT */}
          {safeActiveTab === 'products' &&
            (hasPermission(authUser, 'manage_products') ||
              hasPermission(authUser, 'manage_inventory') ||
              hasPermission(authUser, 'manage_pricing')) && (
            <div className="space-y-5 relative">
              {adminDataLoading && products.length === 0 && (
                <div
                  data-testid="admin-products-loading"
                  className="absolute inset-0 z-20 bg-white/80 flex flex-col items-center justify-center gap-3 min-h-[240px]"
                >
                  <Loader2 className="w-8 h-8 text-[#142B4E] animate-spin" />
                  <span className="text-xs uppercase tracking-wider text-neutral-600">
                    Loading products…
                  </span>
                </div>
              )}
              {adminDataLoading && products.length > 0 && (
                <div className="flex items-center gap-2 text-[11px] text-neutral-500 px-1">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#142B4E]" />
                  Refreshing catalog…
                </div>
              )}
              <div className="border-b border-neutral-200 pb-3 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h1 className="text-base font-semibold uppercase tracking-wide">
                    Multi-Region Products, Pricing & Warehouse Stock
                  </h1>
                  <p className="text-xs text-neutral-500">
                    Each product maintains separate translations, currencies, and warehouse inventory for EN, NO, IT, and VN.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowBulkEditor((prev) => !prev)}
                    className={`px-3.5 py-2 border text-xs uppercase tracking-wider inline-flex items-center gap-1.5 cursor-pointer ${
                      showBulkEditor
                        ? 'bg-[#142B4E] text-white border-[#142B4E]'
                        : 'border-[#142B4E] text-[#142B4E] hover:bg-[#142B4E]/5'
                    }`}
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                    <span>Bulk Editor</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExportCsv('products')}
                    className="px-3.5 py-2 border border-neutral-300 bg-white hover:bg-neutral-50 text-xs uppercase tracking-wider inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Export Products CSV</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowCsvImport((prev) => !prev)}
                    className="px-3.5 py-2 border border-[#142B4E] text-[#142B4E] hover:bg-[#142B4E]/5 text-xs uppercase tracking-wider inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>Import CSV</span>
                  </button>
                  {hasPermission(authUser, 'manage_products') && (
                    <button
                      type="button"
                      onClick={() => setCreatingProduct(true)}
                      className="px-4 py-2 bg-[#142B4E] text-white text-xs uppercase tracking-wider inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Add Shirt</span>
                    </button>
                  )}
                </div>
              </div>

              {showBulkEditor && authToken && (
                <BulkProductEditorPanel
                  authToken={authToken}
                  authUser={authUser}
                  products={products}
                  onDone={() => {
                    loadAdminData();
                    onRefreshStorefront();
                  }}
                />
              )}

              {showCsvImport && (
                <div className="border border-[#142B4E]/25 bg-[#FAFAFA] p-5 space-y-4 text-xs">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="font-semibold uppercase tracking-wider text-[#142B4E] flex flex-wrap items-center gap-2">
                        <span>Product CSV Import</span>
                        {isWooCommerceCsvHeader(csvText) && (
                          <span className="px-2 py-0.5 bg-[#0284C7] text-white text-[10px]">
                            Catalog Export Detected
                          </span>
                        )}
                        {csvFileName && (
                          <span className="px-2 py-0.5 bg-white border border-neutral-300 text-neutral-700 text-[10px] font-mono-tabular normal-case tracking-normal">
                            {csvFileName}
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-neutral-500 mt-1 max-w-2xl">
                        1) Choose your product export CSV · 2) Confirm options · 3) Import.
                        Image URLs (including <code className="font-mono-tabular">Image URL</code> /
                        Gallery columns) are saved into Media Library as local{' '}
                        <code className="font-mono-tabular">/uploads</code> files for SEO.
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const sample =
                          'ID,Type,SKU,Name,Published,Short description,Description,In stock?,Stock,Regular price,Sale price,Categories,Images,Parent,Attribute 1 name,Attribute 1 value(s),Attribute 2 name,Attribute 2 value(s)\n' +
                          '901,variable,MN-WOO-901,"Como Royal Twill Shirt",1,"Fine Italian 2-ply twill","Woven in Como with mother-of-pearl buttons",1,,189,165,"Business > Twill Non-Iron","/src/assets/images/shirt_white_signature_1795248293653.jpg",,Size,"38 / S, 40 / M, 42 / L",Fit,"Slim Fit, Regular Fit"\n' +
                          '902,variation,MN-WOO-901-38,"Como Royal Twill - 38",1,,,1,14,189,165,,,MN-WOO-901,Size,"38 / S",Fit,"Slim Fit"\n' +
                          '903,variation,MN-WOO-901-40,"Como Royal Twill - 40",1,,,1,22,189,165,,,MN-WOO-901,Size,"40 / M",Fit,"Regular Fit"\n' +
                          '904,simple,MN-WOO-904,"Portofino Resort Linen",1,"Lightweight coastal linen","Breathable summer weave",1,18,169,,"Casual & Linen > Summer Linen","/src/assets/images/shirt_beige_linen_1795248293982.jpg",,Size,"39 / M, 40 / M, 41 / L",,';
                        setCsvText(sample);
                        setCsvFileName('sample-variable-products.csv');
                        setCsvPreview(null);
                        setWooPreview(parseWooCommerceCsv(sample, wooSourceRegion));
                        setCsvResultMsg(null);
                      }}
                      className="px-3 py-1.5 bg-white border border-neutral-300 text-neutral-600 hover:bg-neutral-50 cursor-pointer shrink-0"
                    >
                      Load sample
                    </button>
                  </div>

                  <label className="flex flex-col items-center justify-center gap-2 border border-dashed border-[#142B4E]/40 bg-white px-4 py-8 cursor-pointer hover:bg-[#142B4E]/[0.03] transition-colors">
                    <span className="text-sm font-medium text-[#142B4E]">
                      {csvFileName ? 'Replace CSV file' : 'Drop or choose your product .csv'}
                    </span>
                    <span className="text-[11px] text-neutral-500">
                      Accepts Product Export CSV with Image URL / Gallery Image URLs columns
                    </span>
                    <input
                      type="file"
                      accept=".csv,text/csv"
                      className="sr-only"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (!f) return;
                        setCsvResultMsg(null);
                        setCsvFileName(f.name);
                        f.text().then((txt) => {
                          setCsvText(txt);
                          if (isWooCommerceCsvHeader(txt)) {
                            const woo = parseWooCommerceCsv(txt, wooSourceRegion);
                            setCsvPreview(null);
                            setWooPreview(woo);
                            const imgN = woo.rows.reduce((n, r) => n + (r.images?.length || 0), 0);
                            setCsvResultMsg(
                              `Ready: ${woo.rows.length} product(s), ${imgN} image URL(s), ${woo.categories.length} category path(s).`
                            );
                          } else {
                            setWooPreview(null);
                            setCsvPreview(parseProductImportCsv(txt));
                          }
                        });
                        e.target.value = '';
                      }}
                    />
                  </label>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 bg-white border border-neutral-200 p-3">
                    <label className="flex flex-col gap-1 text-[11px] text-neutral-700">
                      <span className="font-medium uppercase tracking-wider text-neutral-500">
                        Source currency
                      </span>
                      <select
                        value={wooSourceRegion}
                        onChange={(e) => setWooSourceRegion(e.target.value as RegionCode)}
                        className="border border-neutral-300 px-2 py-1.5 bg-white outline-none"
                      >
                        <option value="en">English (USD)</option>
                        <option value="no">Norwegian (NOK)</option>
                        <option value="it">Italian (EUR)</option>
                        <option value="vn">Vietnamese (VND)</option>
                      </select>
                    </label>
                    <label className="flex items-start gap-2 text-[11px] text-neutral-700 cursor-pointer pt-5">
                      <input
                        type="checkbox"
                        checked={wooDownloadImages}
                        onChange={(e) => setWooDownloadImages(e.target.checked)}
                        className="mt-0.5"
                      />
                      <span>
                        <strong className="font-medium">Save images locally</strong>
                        <span className="block text-neutral-500">
                          Copy legacy uploads into Media Library (recommended)
                        </span>
                      </span>
                    </label>
                    <label className="flex items-start gap-2 text-[11px] text-neutral-700 cursor-pointer pt-5">
                      <input
                        type="checkbox"
                        checked={wooAutoTranslate}
                        onChange={(e) => setWooAutoTranslate(e.target.checked)}
                        className="mt-0.5"
                      />
                      <span>
                        <strong className="font-medium">Localize EN / NO / IT / VN</strong>
                        <span className="block text-neutral-500">Rewrite titles & descriptions</span>
                      </span>
                    </label>
                  </div>

                  <details className="bg-white border border-neutral-200">
                    <summary className="px-3 py-2 cursor-pointer text-[11px] text-neutral-600 hover:bg-neutral-50">
                      Advanced: paste / edit CSV text
                    </summary>
                    <textarea
                      rows={5}
                      value={csvText}
                      onChange={(e) => {
                        setCsvText(e.target.value);
                        setCsvFileName(null);
                      }}
                      aria-label="CSV product import data"
                      className="w-full p-3 font-mono-tabular text-[11px] border-t border-neutral-200 outline-none focus:border-[#142B4E]"
                    />
                  </details>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={csvImportBusy}
                      onClick={() => {
                        if (isWooCommerceCsvHeader(csvText)) {
                          const woo = parseWooCommerceCsv(csvText, wooSourceRegion);
                          setCsvPreview(null);
                          setWooPreview(woo);
                          const imgN = woo.rows.reduce((n, r) => n + (r.images?.length || 0), 0);
                          setCsvResultMsg(
                            `Validated: ${woo.rows.length} product(s), ${imgN} image URL(s), ${woo.categories.length} category path(s).`
                          );
                        } else {
                          setWooPreview(null);
                          setCsvPreview(parseProductImportCsv(csvText));
                        }
                      }}
                      className="px-3 py-2 border border-neutral-300 bg-white hover:bg-neutral-50 cursor-pointer disabled:opacity-50"
                    >
                      Preview
                    </button>
                    <button
                      type="button"
                      disabled={csvImportBusy}
                      onClick={handleApplyCsvImport}
                      className="px-5 py-2 bg-[#142B4E] text-white uppercase tracking-wider font-medium cursor-pointer disabled:opacity-60"
                    >
                      {csvImportBusy
                        ? csvImportStep || 'Importing…'
                        : isWooCommerceCsvHeader(csvText)
                          ? `Import ${wooPreview?.rows.length || ''} Products`.trim()
                          : 'Apply Bulk Import'}
                    </button>
                    <button
                      type="button"
                      data-testid="sync-external-media-btn"
                      disabled={syncingExternalMedia || csvImportBusy}
                      onClick={handleSyncExternalProductMedia}
                      className="px-3.5 py-2 border border-[#142B4E] text-[#142B4E] bg-white hover:bg-[#142B4E]/5 cursor-pointer disabled:opacity-50"
                    >
                      {syncingExternalMedia ? 'Saving images…' : 'Re-save remote images'}
                    </button>
                  </div>

                  {(csvImportBusy || csvResultMsg) && (
                    <div
                      className={`px-3 py-2.5 border text-[11px] ${
                        csvImportBusy
                          ? 'bg-sky-50 border-sky-200 text-sky-900'
                          : 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      }`}
                    >
                      {csvImportBusy ? csvImportStep || 'Working…' : csvResultMsg}
                    </div>
                  )}

                  {wooPreview && wooPreview.rows.length > 0 && (
                    <div className="border border-neutral-200 bg-white overflow-x-auto max-h-80 overflow-y-auto">
                      <table className="w-full text-[11px] text-left">
                        <thead className="bg-[#F1F5F9] text-neutral-600 uppercase sticky top-0">
                          <tr>
                            <th className="p-2">Image</th>
                            <th className="p-2">SKU</th>
                            <th className="p-2">Type</th>
                            <th className="p-2">Title</th>
                            <th className="p-2">Categories</th>
                            <th className="p-2">Fits</th>
                            <th className="p-2">Sizes</th>
                            <th className="p-2">Variations</th>
                            <th className="p-2">Gallery</th>
                            <th className="p-2">Price ({wooSourceRegion.toUpperCase()})</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-neutral-100">
                          {wooPreview.rows.slice(0, 20).map((wr) => (
                            <tr key={wr.sku}>
                              <td className="p-2">
                                {wr.images && wr.images.length > 0 ? (
                                  <img
                                    src={wr.images[0]}
                                    alt={wr.sku}
                                    referrerPolicy="no-referrer"
                                    className="w-8 h-8 object-cover border border-neutral-200 bg-[#E6E6E6]"
                                  />
                                ) : (
                                  <span className="text-neutral-400">—</span>
                                )}
                              </td>
                              <td className="p-2 font-mono-tabular font-semibold">{wr.sku}</td>
                              <td className="p-2 uppercase">{wr.productType || 'simple'}</td>
                              <td className="p-2">{wr.title}</td>
                              <td className="p-2 text-neutral-600">{wr.categoryPaths.join(' | ')}</td>
                              <td className="p-2">{(wr.fits || []).join(', ') || '—'}</td>
                              <td className="p-2">{(wr.sizes || []).join(', ')}</td>
                              <td className="p-2 font-mono-tabular">{wr.variations?.length || 0}</td>
                              <td className="p-2 font-mono-tabular">{wr.images?.length || 0} img(s)</td>
                              <td className="p-2 font-mono-tabular">{wr.salePrice || wr.regularPrice}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {csvPreview && (
                    <div className="text-[11px] space-y-1 pt-1">
                      <div className="text-neutral-600">
                        Parsed <strong>{csvPreview.rows.length}</strong> valid row(s)
                        {csvPreview.errors.length > 0 && ` · ${csvPreview.errors.length} error(s)`}
                      </div>
                      {csvPreview.errors.map((err, i) => (
                        <div key={i} className="text-red-600">
                          {err}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {(() => {
                const pq = productSearch.trim().toLowerCase();
                const usableFilterCats = categories.filter(
                  (c) => c.slug !== 'all' && c.slug !== 'b2b' && c.active !== false
                );
                const filteredProducts = products
                  .filter((p) => {
                    if (productCategoryFilter !== 'all') {
                      const slugs =
                        p.category_slugs && p.category_slugs.length > 0
                          ? p.category_slugs
                          : [p.category_slug];
                      if (!slugs.includes(productCategoryFilter)) return false;
                    }
                    if (productStatusFilter === 'active' && !p.active) return false;
                    if (productStatusFilter === 'inactive' && p.active) return false;
                    if (productFlagFilter === 'featured' && !p.is_featured) return false;
                    if (productFlagFilter === 'outlet' && !p.is_outlet) return false;
                    if (productFlagFilter === 'b2b' && !p.is_b2b_eligible) return false;
                    if (productFlagFilter === 'top_seller') {
                      const hit = skuSalesRank.get(String(p.sku || '').toUpperCase());
                      if (!hit || hit.units <= 0 || hit.rank > 10) return false;
                    }
                    if (!pq) return true;
                    return (
                      p.sku.toLowerCase().includes(pq) ||
                      (p.localizations?.en?.title || p.title).toLowerCase().includes(pq) ||
                      p.category_slug.toLowerCase().includes(pq) ||
                      (p.category_slugs || []).some((s) => s.toLowerCase().includes(pq))
                    );
                  })
                  .slice()
                  .sort(compareAdminCatalogProducts);
                const totalProductPages = Math.max(
                  1,
                  Math.ceil(filteredProducts.length / productPageSize)
                );
                const safeProductPage = Math.min(productPage, totalProductPages);
                const pagedProducts = filteredProducts.slice(
                  (safeProductPage - 1) * productPageSize,
                  safeProductPage * productPageSize
                );
                const allPageSelected =
                  pagedProducts.length > 0 &&
                  pagedProducts.every((p) => selectedProductIds.includes(p.id));
                const filtersActive =
                  productCategoryFilter !== 'all' ||
                  productStatusFilter !== 'all' ||
                  productFlagFilter !== 'all' ||
                  Boolean(pq);

                return (
                  <div className="space-y-3">
                    {/* Products Search, Filters, Pagination Size & Bulk Delete Bar */}
                    <div
                      data-testid="admin-products-toolbar"
                      className="flex flex-wrap items-center justify-between gap-3 bg-[#FAFAFA] border border-neutral-200 p-3 text-xs"
                    >
                      <div className="flex flex-wrap items-center gap-2 sm:gap-3">
                        <div className="relative w-52 sm:w-64">
                          <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                          <input
                            type="search"
                            value={productSearch}
                            onChange={(e) => setProductSearch(e.target.value)}
                            placeholder="Search SKU, title..."
                            className="w-full pl-8 pr-3 py-1.5 border border-neutral-300 bg-white outline-none focus:border-[#142B4E]"
                          />
                        </div>
                        <select
                          aria-label="Filter by category"
                          data-testid="admin-products-category-filter"
                          value={productCategoryFilter}
                          onChange={(e) => setProductCategoryFilter(e.target.value)}
                          className="px-2.5 py-1.5 border border-neutral-300 bg-white outline-none max-w-[180px]"
                        >
                          <option value="all">All categories</option>
                          {usableFilterCats.map((c) => (
                            <option key={c.slug} value={c.slug}>
                              {c.name_en || c.slug}
                            </option>
                          ))}
                        </select>
                        <select
                          aria-label="Filter by status"
                          data-testid="admin-products-status-filter"
                          value={productStatusFilter}
                          onChange={(e) =>
                            setProductStatusFilter(e.target.value as 'all' | 'active' | 'inactive')
                          }
                          className="px-2.5 py-1.5 border border-neutral-300 bg-white outline-none"
                        >
                          <option value="all">All status</option>
                          <option value="active">Published</option>
                          <option value="inactive">Unpublished</option>
                        </select>
                        <select
                          aria-label="Filter by flag"
                          data-testid="admin-products-flag-filter"
                          value={productFlagFilter}
                          onChange={(e) =>
                            setProductFlagFilter(
                              e.target.value as
                                | 'all'
                                | 'featured'
                                | 'outlet'
                                | 'b2b'
                                | 'top_seller'
                            )
                          }
                          className="px-2.5 py-1.5 border border-neutral-300 bg-white outline-none"
                        >
                          <option value="all">All flags</option>
                          <option value="featured">Featured</option>
                          <option value="outlet">Outlet</option>
                          <option value="b2b">B2B eligible</option>
                          <option value="top_seller">Top sellers</option>
                        </select>
                        {filtersActive && (
                          <button
                            type="button"
                            onClick={() => {
                              setProductSearch('');
                              setProductCategoryFilter('all');
                              setProductStatusFilter('all');
                              setProductFlagFilter('all');
                            }}
                            className="px-2.5 py-1.5 border border-neutral-300 text-neutral-600 hover:border-[#142B4E] hover:text-[#142B4E] cursor-pointer"
                          >
                            Clear filters
                          </button>
                        )}
                        <select
                          aria-label="Products per page"
                          value={productPageSize}
                          onChange={(e) => setProductPageSize(Number(e.target.value) as 10 | 25 | 50)}
                          className="px-2.5 py-1.5 border border-neutral-300 bg-white outline-none"
                        >
                          <option value={10}>10 / page</option>
                          <option value={25}>25 / page</option>
                          <option value={50}>50 / page</option>
                        </select>
                        <span className="text-[11px] font-mono-tabular text-neutral-500">
                          Showing {pagedProducts.length} of {filteredProducts.length} product(s)
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {productBulkMsg && (
                          <span className="text-[#4F8A47] font-medium mr-2">{productBulkMsg}</span>
                        )}
                        {hasPermission(authUser, 'manage_products') && (
                          <button
                            type="button"
                            data-testid="admin-products-bulk-optimize-btn"
                            disabled={selectedProductIds.length === 0 || imageOptimizeBusy || productBulkBusy}
                            onClick={() => void handleBulkOptimizeProducts()}
                            className="px-3.5 py-1.5 bg-[#142B4E] hover:bg-[#0f213d] disabled:bg-neutral-300 text-white text-[11px] uppercase tracking-wider font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:cursor-not-allowed"
                          >
                            <Minimize2 className="w-3.5 h-3.5" />
                            <span>
                              {imageOptimizeBusy && selectedProductIds.length > 0 && !productOptimizeBusyId
                                ? 'Optimizing...'
                                : `Optimize Images (${selectedProductIds.length})`}
                            </span>
                          </button>
                        )}
                        {hasPermission(authUser, 'manage_products') && (
                          <button
                            type="button"
                            data-testid="admin-products-bulk-delete-btn"
                            disabled={selectedProductIds.length === 0 || productBulkBusy}
                            onClick={handleBulkDeleteProducts}
                            className="px-3.5 py-1.5 bg-red-600 hover:bg-red-700 disabled:bg-neutral-300 text-white text-[11px] uppercase tracking-wider font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:cursor-not-allowed"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>
                              {productBulkBusy
                                ? 'Deleting...'
                                : `Delete Selected (${selectedProductIds.length})`}
                            </span>
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="border border-neutral-200 bg-white overflow-x-auto">
                      <table className="w-full text-xs text-left">
                        <thead className="bg-[#F7F7F7] border-b border-neutral-200 text-neutral-600 uppercase text-[11px]">
                          <tr>
                            <th className="p-3 w-8">
                              <input
                                type="checkbox"
                                aria-label="Select all products on page"
                                checked={allPageSelected}
                                onChange={(e) => {
                                  if (e.target.checked) {
                                    setSelectedProductIds((prev) =>
                                      Array.from(new Set([...prev, ...pagedProducts.map((p) => p.id)]))
                                    );
                                  } else {
                                    const pageIds = new Set(pagedProducts.map((p) => p.id));
                                    setSelectedProductIds((prev) =>
                                      prev.filter((id) => !pageIds.has(id))
                                    );
                                  }
                                }}
                              />
                            </th>
                            <th className="p-3">Shirt</th>
                            <th className="p-3">Published</th>
                            <th className="p-3">EN (USD)</th>
                            <th className="p-3">NO (NOK)</th>
                            <th className="p-3">IT (EUR)</th>
                            <th className="p-3">VN (VND)</th>
                            <th className="p-3 text-right">Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-neutral-100">
                          {pagedProducts.map((p) => {
                            const locs = p.localizations;
                            const isChecked = selectedProductIds.includes(p.id);
                            const badge = resolvePerfBadge(p.sku);
                            return (
                              <tr
                                key={p.id}
                                className={`${isChecked ? 'bg-red-50/40' : 'hover:bg-neutral-50'} ${
                                  p.active ? '' : 'opacity-70'
                                }`}
                              >
                                <td className="p-3">
                                  <input
                                    type="checkbox"
                                    aria-label={`Select product ${p.sku}`}
                                    checked={isChecked}
                                    onChange={(e) => {
                                      setSelectedProductIds((prev) =>
                                        e.target.checked
                                          ? [...prev, p.id]
                                          : prev.filter((id) => id !== p.id)
                                      );
                                    }}
                                  />
                                </td>
                                <td className="p-3">
                                  <div className="flex items-center gap-3">
                                    <img
                                      src={p.primary_image}
                                      alt={p.sku}
                                      referrerPolicy="no-referrer"
                                      className="w-10 h-10 object-cover bg-[#E6E6E6] shrink-0"
                                    />
                                    <div>
                                      <div className="font-medium flex flex-wrap items-center gap-1.5">
                                        <span>{locs?.en?.title || p.sku}</span>
                                        {badge && (
                                          <span
                                            className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[9px] uppercase tracking-wider font-semibold ${
                                              badge.tone === 'star'
                                                ? 'bg-[#FFCC00] text-[#142B4E]'
                                                : badge.tone === 'top'
                                                  ? 'bg-[#142B4E] text-white'
                                                  : 'bg-emerald-100 text-emerald-800'
                                            }`}
                                          >
                                            <Star className="w-2.5 h-2.5" />
                                            {badge.label}
                                          </span>
                                        )}
                                      </div>
                                      <div className="text-[11px] font-mono-tabular text-neutral-500">
                                        {!p.active && (
                                          <span className="mr-1.5 inline-flex px-1.5 py-0.5 bg-neutral-200 text-neutral-700 text-[9px] uppercase tracking-wider font-semibold">
                                            Unpublished
                                          </span>
                                        )}
                                        {p.sku} ·{' '}
                                        {(p.category_slugs && p.category_slugs.length > 0
                                          ? p.category_slugs
                                          : [p.category_slug]
                                        ).join(', ')}
                                        {p.variants && p.variants.length > 0 && (
                                          <span className="ml-1.5 text-[#142B4E]">
                                            · {p.variants.length} var(s)
                                          </span>
                                        )}
                                        {badge && (
                                          <span className="ml-1.5">· {badge.units} sold</span>
                                        )}
                                      </div>
                                    </div>
                                  </div>
                                </td>
                                <td className="p-3">
                                  <label className="inline-flex items-center gap-2 cursor-pointer">
                                    <input
                                      type="checkbox"
                                      aria-label={`${p.active ? 'Unpublish' : 'Publish'} product ${p.sku}`}
                                      disabled={!hasPermission(authUser, 'manage_products')}
                                      checked={Boolean(p.active)}
                                      onChange={(e) =>
                                        void handleToggleProductPublished(p, e.target.checked)
                                      }
                                      className="accent-[#142B4E]"
                                    />
                                    <span className="text-[11px] uppercase tracking-wider text-neutral-600">
                                      {p.active ? 'Live' : 'Off'}
                                    </span>
                                  </label>
                                </td>
                                {(['en', 'no', 'it', 'vn'] as const).map((rc) => {
                                  const loc = locs?.[rc];
                                  return (
                                    <td key={rc} className="p-3 font-mono-tabular">
                                      {loc ? (
                                        <div>
                                          <div className="font-medium">{formatRegionalPrice(loc.price, rc)}</div>
                                          <div className="text-[11px] text-neutral-500">
                                            Stock: {loc.stock_qty}
                                          </div>
                                        </div>
                                      ) : (
                                        '—'
                                      )}
                                    </td>
                                  );
                                })}
                                <td className="p-3 text-right">
                                  <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                                  {hasPermission(authUser, 'manage_products') && (
                                    <button
                                      type="button"
                                      data-testid={`admin-product-optimize-${p.id}`}
                                      disabled={imageOptimizeBusy}
                                      onClick={() =>
                                        void handleOptimizeImages({
                                          productIds: [p.id],
                                          busyProductId: p.id,
                                        })
                                      }
                                      className="px-2.5 py-1.5 border border-neutral-300 text-neutral-700 hover:border-[#142B4E] hover:text-[#142B4E] text-[11px] uppercase tracking-wider cursor-pointer inline-flex items-center gap-1 disabled:opacity-50"
                                      title={
                                        productImageStatus[p.id]?.needsOptimize
                                          ? `${productImageStatus[p.id].unoptimizedCount} image(s) can be compressed`
                                          : 'Compress product images without a visible quality drop'
                                      }
                                    >
                                      <Minimize2 className="w-3 h-3" />
                                      {productOptimizeBusyId === p.id
                                        ? '…'
                                        : productImageStatus[p.id]?.needsOptimize
                                          ? 'Compress'
                                          : productImageStatus[p.id]
                                            ? 'Optimized'
                                            : 'Compress'}
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const cloned: Product = JSON.parse(JSON.stringify(p));
                                      cloned.category_slugs =
                                        Array.isArray(cloned.category_slugs) && cloned.category_slugs.length > 0
                                          ? cloned.category_slugs
                                          : [cloned.category_slug || 'business'];
                                      if (!cloned.variants || cloned.variants.length === 0) {
                                        cloned.variants = variants.filter((v) => v.product_id === p.id);
                                      }
                                      {
                                        const slots = canonicalizeGallerySlots(
                                          cloned.gallery,
                                          cloned.primary_image,
                                          cloned.secondary_image
                                        );
                                        setEditGallerySlots(slots);
                                        setEditGalleryVisibility(
                                          normalizeGalleryVisibility(cloned.gallery_slot_visible)
                                        );
                                        setEditListingSlotIndex(
                                          resolveListingSlotIndex(
                                            slots,
                                            null,
                                            cloned.primary_image
                                          )
                                        );
                                      }
                                      setDragGalleryIdx(null);
                                      setDragOverGalleryIdx(null);
                                      setEditVarFitInput('');
                                      setEditVarSizeInput('');
                                      setEditProductSaveError(null);
                                      setEditProductSaveNotice(null);
                                      setEditProductTab('details');
                                      setEditingProduct(cloned);
                                    }}
                                    className="px-2.5 py-1.5 border border-[#142B4E] text-[#142B4E] hover:bg-[#142B4E] hover:text-white text-[11px] uppercase tracking-wider cursor-pointer"
                                  >
                                    Edit
                                  </button>
                                  <button
                                    type="button"
                                    disabled={duplicateBusyId === p.id}
                                    onClick={() => void handleDuplicateProduct(p.id)}
                                    className="px-2.5 py-1.5 border border-neutral-300 text-neutral-700 hover:border-[#142B4E] hover:text-[#142B4E] text-[11px] uppercase tracking-wider cursor-pointer inline-flex items-center gap-1 disabled:opacity-50"
                                  >
                                    <Copy className="w-3 h-3" />
                                    {duplicateBusyId === p.id ? '…' : 'Dup'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const cloned: Product = JSON.parse(JSON.stringify(p));
                                      if (!cloned.variants || cloned.variants.length === 0) {
                                        cloned.variants = variants.filter((v) => v.product_id === p.id);
                                      }
                                      setEditGallerySlots(
                                        canonicalizeGallerySlots(
                                          cloned.gallery,
                                          cloned.primary_image,
                                          cloned.secondary_image
                                        )
                                      );
                                      setEditProductTab('report');
                                      setEditingProduct(cloned);
                                      setProductReportTarget(cloned);
                                    }}
                                    className="px-2.5 py-1.5 border border-neutral-300 text-neutral-700 hover:border-[#142B4E] hover:text-[#142B4E] text-[11px] uppercase tracking-wider cursor-pointer inline-flex items-center gap-1"
                                  >
                                    <FileBarChart className="w-3 h-3" />
                                    Report
                                  </button>
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                          {pagedProducts.length === 0 && (
                            <tr>
                              <td colSpan={8} className="p-6 text-center text-neutral-500">
                                No products match the current search/filters.
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>

                    {/* Products Pagination Footer */}
                    {totalProductPages > 1 && (
                      <div
                        data-testid="admin-products-pagination"
                        className="flex flex-wrap items-center justify-between gap-3 text-xs pt-1"
                      >
                        <div className="font-mono-tabular text-neutral-500">
                          Page {safeProductPage} of {totalProductPages} ({filteredProducts.length} total SKUs)
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={safeProductPage <= 1}
                            onClick={() => setProductPage((p) => Math.max(1, p - 1))}
                            className="px-3 py-1.5 border border-neutral-300 bg-white hover:bg-neutral-50 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                          >
                            Previous
                          </button>
                          <button
                            type="button"
                            disabled={safeProductPage >= totalProductPages}
                            onClick={() => setProductPage((p) => Math.min(totalProductPages, p + 1))}
                            className="px-3 py-1.5 border border-neutral-300 bg-white hover:bg-neutral-50 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                          >
                            Next
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>
          )}

          {/* HIERARCHICAL CATEGORIES & DRAG-DROP REORDER */}
          {safeActiveTab === 'categories' &&
            authToken &&
            (hasPermission(authUser, 'manage_products') || hasPermission(authUser, 'manage_settings')) && (
              <AdminCategoriesPanel
                authToken={authToken}
                onRefreshStorefront={() => {
                  loadAdminData();
                  onRefreshStorefront();
                }}
              />
            )}

          {/* VARIATIONS MATRIX (BULK FIT & SIZE PRICING / STOCK) */}
          {safeActiveTab === 'variants' &&
            authToken &&
            (hasPermission(authUser, 'manage_products') ||
              hasPermission(authUser, 'manage_pricing') ||
              hasPermission(authUser, 'manage_inventory')) && (
              <VariantMatrixPanel
                authToken={authToken}
                authUser={authUser}
                products={products}
                categories={categories}
                variants={variants}
                onRefresh={() => {
                  loadAdminData();
                  onRefreshStorefront();
                }}
              />
            )}

          {/* WAREHOUSE STOCK MANAGEMENT & MOVEMENT LEDGER */}
          {safeActiveTab === 'stock' &&
            authToken &&
            hasPermission(authUser, 'manage_inventory') && (
              <StockManagementPanel
                authToken={authToken}
                products={products}
                movements={stockMovements}
                onRefresh={() => {
                  loadAdminData();
                  onRefreshStorefront();
                }}
              />
            )}

          {/* TAILORING SIZE MATRIX & SKETCH ASSIGNER */}
          {safeActiveTab === 'tailoring' &&
            authToken &&
            (hasPermission(authUser, 'manage_products') ||
              hasPermission(authUser, 'manage_settings')) && (
              <TailoringMatrixPanel
                authToken={authToken}
                specs={tailoringSpecs}
                onRefresh={() => {
                  loadAdminData();
                  onRefreshStorefront();
                }}
                onOpenMediaPicker={(cb) => {
                  mediaPickerCbRef.current = cb;
                  setMediaPickerPreview(null);
                  setMediaPickerTarget('tailoring');
                }}
              />
            )}

          {/* COLLAR & CUFF STUDIO (IMAGES, REORDER, DEFAULT SELECTED) */}
          {safeActiveTab === 'collar_cuff' &&
            authToken &&
            (hasPermission(authUser, 'manage_products') ||
              hasPermission(authUser, 'manage_settings')) && (
              <TailoringOptionsPanel
                authToken={authToken}
                options={tailoringOptions}
                onUpdated={(nextOpts) => {
                  if (nextOpts) setTailoringOptions(nextOpts);
                  else loadAdminData();
                  onRefreshStorefront();
                }}
                onOpenMediaPicker={(cb) => {
                  mediaPickerCbRef.current = cb;
                  setMediaPickerPreview(null);
                  setMediaPickerTarget('tailoring');
                }}
              />
            )}

          {/* B2C MEGA-MENU & CATEGORY MANAGER */}
          {safeActiveTab === 'menu' &&
            authToken &&
            (hasPermission(authUser, 'manage_products') ||
              hasPermission(authUser, 'manage_settings')) && (
              <MenuManagerPanel
                authToken={authToken}
                onRefreshStorefront={onRefreshStorefront}
                onPickImage={(cb) => {
                  mediaPickerCbRef.current = cb;
                  setMediaPickerPreview(null);
                  setMediaPickerTarget('menu');
                }}
              />
            )}

          {/* HERO SLIDER BANNER MANAGER */}
          {safeActiveTab === 'hero' &&
            authToken &&
            (hasPermission(authUser, 'manage_products') ||
              hasPermission(authUser, 'manage_settings')) && (
              <div className="space-y-8">
                <HeroSliderAdminPanel
                  authToken={authToken}
                  slides={heroSlides}
                  categories={categories}
                  onRefresh={loadAdminData}
                  onRefreshStorefront={onRefreshStorefront}
                  onPickImage={(cb) => {
                    mediaPickerCbRef.current = cb;
                    setMediaPickerPreview(null);
                    setMediaPickerTarget('hero');
                  }}
                />
                {hasPermission(authUser, 'manage_settings') && (
                  <HomePageSettingsAdminPanel
                    authToken={authToken}
                    homePage={homePage}
                    products={products}
                    categories={categories}
                    onRefresh={loadAdminData}
                    onRefreshStorefront={onRefreshStorefront}
                    onPickImage={(cb) => {
                      mediaPickerCbRef.current = cb;
                      setMediaPickerPreview(null);
                      setMediaPickerTarget('hero');
                    }}
                  />
                )}
              </div>
            )}

          {/* PROMOTIONS (TOP BANNER + 10% FIRST-ORDER MAILCHIMP POPUP) & BULK DISCOUNTS */}
          {safeActiveTab === 'promotions' &&
            authToken &&
            hasPermission(authUser, 'manage_settings') && (
              <PromotionsAndBulkAdminPanel
                authToken={authToken}
                categories={categories}
                topBanner={topBanner}
                promoRules={promoRules}
                bulkDiscount={bulkDiscount}
                onRefresh={loadAdminData}
                onRefreshStorefront={onRefreshStorefront}
              />
            )}

          {/* AI CONCIERGE & PERSONAL SHOPPING AGENT SETTINGS */}
          {safeActiveTab === 'ai' &&
            authToken &&
            hasPermission(authUser, 'manage_settings') && (
              <AiSettingsAdminPanel
                authToken={authToken}
                aiSettings={aiSettings}
                onRefresh={loadAdminData}
                onRefreshStorefront={onRefreshStorefront}
              />
            )}

          {/* TRANSACTIONAL EMAILS & RESEND MULTI-LANGUAGE ENGINE */}
          {safeActiveTab === 'emails' &&
            authToken &&
            (hasPermission(authUser, 'manage_orders') || hasPermission(authUser, 'manage_settings')) && (
              <EmailsResendPanel authToken={authToken} />
            )}

          {/* REPORTS & FINANCIAL ANALYTICS */}
          {safeActiveTab === 'reports' && (
            <ReportsPanel
              report={reportData}
              onRefresh={loadAdminData}
              lastUpdatedAt={reportsLastUpdatedAt}
            />
          )}

          {/* ORDERS & DHL DISPATCH + NAVIGATION, ADVANCED FILTERS & BULK STATUS */}
          {safeActiveTab === 'orders' && hasPermission(authUser, 'manage_orders') && (() => {
            const q = orderSearch.trim().toLowerCase();
            const filteredOrders = orders
              .filter((ord) => {
                if (orderRegionFilter !== 'all' && ord.region_code !== orderRegionFilter) return false;
                if (orderStatusFilter !== 'all' && ord.order_status !== orderStatusFilter) return false;
                if (paymentStatusFilter !== 'all' && ord.payment_status !== paymentStatusFilter) return false;
                if (orderChannelFilter === 'b2b' && !ord.is_b2b) return false;
                if (orderChannelFilter === 'b2c' && ord.is_b2b) return false;
                if (!q) return true;
                return (
                  ord.order_number.toLowerCase().includes(q) ||
                  ord.customer_email.toLowerCase().includes(q) ||
                  ord.customer_name.toLowerCase().includes(q) ||
                  (ord.company_name || '').toLowerCase().includes(q) ||
                  (ord.dhl_tracking_number || '').toLowerCase().includes(q)
                );
              })
              .sort((a, b) => {
                if (orderSort === 'oldest') return a.id - b.id;
                if (orderSort === 'total_desc') return b.total - a.total;
                if (orderSort === 'total_asc') return a.total - b.total;
                return b.id - a.id;
              });

            const totalOrdersMatched = filteredOrders.length;
            const totalPages = Math.max(1, Math.ceil(totalOrdersMatched / orderPageSize));
            const currentPage = Math.min(orderPage, totalPages);
            const startIdx = (currentPage - 1) * orderPageSize;
            const pagedOrders = filteredOrders.slice(startIdx, startIdx + orderPageSize);
            const allPageSelected =
              pagedOrders.length > 0 && pagedOrders.every((o) => selectedOrderIds.includes(o.id));

            return (
              <div className="space-y-5">
                <div className="border-b border-neutral-200 pb-3 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h1 className="text-base font-semibold uppercase tracking-wide">
                      Orders Portal, Bank Transfers & DHL Express Dispatch
                    </h1>
                    <p className="text-[11px] text-neutral-500 mt-0.5">
                      {totalOrdersMatched} order(s) matching filters · {orders.length} total
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleExportCsv('orders')}
                    className="px-3.5 py-2 border border-neutral-300 bg-white hover:bg-neutral-50 text-xs uppercase tracking-wider inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Export Orders CSV</span>
                  </button>
                </div>

                {/* Advanced Filter & Navigation Toolbar */}
                <div
                  data-testid="admin-orders-filters"
                  className="bg-white border border-neutral-200 p-4 space-y-3 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap gap-1.5">
                      {(['all', 'en', 'no', 'it', 'vn'] as const).map((rc) => (
                        <button
                          key={rc}
                          type="button"
                          onClick={() => setOrderRegionFilter(rc)}
                          className={`px-3 py-1.5 border uppercase cursor-pointer ${
                            orderRegionFilter === rc
                              ? 'bg-[#142B4E] text-white border-[#142B4E]'
                              : 'bg-white border-neutral-300 text-neutral-700'
                          }`}
                        >
                          {rc}
                        </button>
                      ))}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {(['all', 'b2c', 'b2b'] as const).map((ch) => (
                        <button
                          key={ch}
                          type="button"
                          onClick={() => setOrderChannelFilter(ch)}
                          className={`px-2.5 py-1.5 border uppercase text-[11px] cursor-pointer ${
                            orderChannelFilter === ch
                              ? 'bg-[#C5A059] text-white border-[#C5A059] font-semibold'
                              : 'bg-white border-neutral-300 text-neutral-700'
                          }`}
                        >
                          {ch === 'all' ? 'All Channels' : ch.toUpperCase()}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
                    <input
                      type="search"
                      value={orderSearch}
                      onChange={(e) => setOrderSearch(e.target.value)}
                      placeholder="Order #, email, company, DHL..."
                      aria-label="Filter orders"
                      className="px-3 py-1.5 border border-neutral-300 bg-white outline-none focus:border-[#142B4E]"
                    />

                    <select
                      value={orderStatusFilter}
                      onChange={(e) => setOrderStatusFilter(e.target.value)}
                      aria-label="Filter by order status"
                      className="px-3 py-1.5 border border-neutral-300 bg-white outline-none focus:border-[#142B4E]"
                    >
                      <option value="all">Order Status: All</option>
                      <option value="pending">Pending</option>
                      <option value="processing">Processing</option>
                      <option value="tailoring">Tailoring</option>
                      <option value="shipped">Shipped</option>
                      <option value="delivered">Delivered</option>
                      <option value="cancelled">Cancelled</option>
                    </select>

                    <select
                      value={paymentStatusFilter}
                      onChange={(e) => setPaymentStatusFilter(e.target.value)}
                      aria-label="Filter by payment status"
                      className="px-3 py-1.5 border border-neutral-300 bg-white outline-none focus:border-[#142B4E]"
                    >
                      <option value="all">Payment: All</option>
                      <option value="pending">Pending</option>
                      <option value="awaiting_transfer">Awaiting Transfer</option>
                      <option value="paid">Paid</option>
                      <option value="refunded">Refunded</option>
                    </select>

                    <select
                      value={orderSort}
                      onChange={(e) => setOrderSort(e.target.value as 'newest' | 'oldest' | 'total_desc' | 'total_asc')}
                      aria-label="Sort orders"
                      className="px-3 py-1.5 border border-neutral-300 bg-white outline-none focus:border-[#142B4E]"
                    >
                      <option value="newest">Sort: Newest First</option>
                      <option value="oldest">Sort: Oldest First</option>
                      <option value="total_desc">Sort: Highest Total</option>
                      <option value="total_asc">Sort: Lowest Total</option>
                    </select>

                    <div className="flex items-center gap-2">
                      <select
                        value={orderPageSize}
                        onChange={(e) => setOrderPageSize(Number(e.target.value) as 10 | 25 | 50)}
                        aria-label="Orders per page"
                        className="px-2.5 py-1.5 border border-neutral-300 bg-white outline-none flex-1"
                      >
                        <option value={10}>10 / page</option>
                        <option value={25}>25 / page</option>
                        <option value={50}>50 / page</option>
                      </select>
                      <button
                        type="button"
                        onClick={() => {
                          setOrderRegionFilter('all');
                          setOrderStatusFilter('all');
                          setPaymentStatusFilter('all');
                          setOrderChannelFilter('all');
                          setOrderSearch('');
                          setOrderSort('newest');
                        }}
                        className="px-2.5 py-1.5 border border-neutral-300 bg-neutral-50 hover:bg-neutral-100 text-[11px] cursor-pointer"
                      >
                        Reset
                      </button>
                    </div>
                  </div>
                </div>

                {/* Bulk Selection & Batch Status Bar */}
                <div
                  data-testid="admin-orders-bulk-bar"
                  className="bg-[#FAFAFA] border border-[#142B4E]/20 p-3 flex flex-wrap items-center justify-between gap-3 text-xs"
                >
                  <label className="inline-flex items-center gap-2 cursor-pointer font-medium text-[#142B4E]">
                    <input
                      type="checkbox"
                      checked={allPageSelected}
                      onChange={(e) => {
                        if (e.target.checked) {
                          setSelectedOrderIds((prev) =>
                            Array.from(new Set([...prev, ...pagedOrders.map((o) => o.id)]))
                          );
                        } else {
                          const pageIds = new Set(pagedOrders.map((o) => o.id));
                          setSelectedOrderIds((prev) => prev.filter((id) => !pageIds.has(id)));
                        }
                      }}
                    />
                    <span>
                      Select Page ({selectedOrderIds.length} selected)
                    </span>
                  </label>

                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={bulkOrderStatus}
                      onChange={(e) => setBulkOrderStatus(e.target.value)}
                      aria-label="Bulk set order status"
                      className="px-2.5 py-1.5 border border-neutral-300 bg-white"
                    >
                      <option value="">Set Order Status...</option>
                      <option value="pending">pending</option>
                      <option value="processing">processing</option>
                      <option value="tailoring">tailoring</option>
                      <option value="shipped">shipped</option>
                      <option value="delivered">delivered</option>
                      <option value="cancelled">cancelled (restock)</option>
                    </select>

                    <select
                      value={bulkPaymentStatus}
                      onChange={(e) => setBulkPaymentStatus(e.target.value)}
                      aria-label="Bulk set payment status"
                      className="px-2.5 py-1.5 border border-neutral-300 bg-white"
                    >
                      <option value="">Set Payment Status...</option>
                      <option value="pending">pending</option>
                      <option value="awaiting_transfer">awaiting_transfer</option>
                      <option value="paid">paid</option>
                      <option value="refunded">refunded</option>
                    </select>

                    <button
                      type="button"
                      disabled={selectedOrderIds.length === 0 || orderBulkBusy}
                      onClick={handleApplyBulkOrders}
                      data-testid="admin-orders-bulk-apply"
                      className="px-3.5 py-1.5 bg-[#142B4E] text-white uppercase tracking-wider text-[11px] font-medium disabled:opacity-40 cursor-pointer"
                    >
                      {orderBulkBusy ? 'Applying...' : 'Apply Bulk Update'}
                    </button>
                  </div>
                </div>

                {orderBulkMsg && (
                  <div className="px-3 py-2 bg-[#4F8A47]/10 border border-[#4F8A47]/30 text-[#4F8A47] text-xs font-medium">
                    {orderBulkMsg}
                  </div>
                )}

                {pagedOrders.length === 0 ? (
                  <div className="border border-neutral-200 bg-white p-8 text-center text-xs text-neutral-500">
                    No orders match your current filters.
                  </div>
                ) : (
                  <div className="space-y-3">
                    {pagedOrders.map((ord) => {
                      const isChecked = selectedOrderIds.includes(ord.id);
                      const isNewOrder = ord.order_status === 'pending';
                      return (
                        <div
                          key={ord.id}
                          className={`border p-5 space-y-3 ${
                            isNewOrder
                              ? 'border-[#cfe8c6] bg-[#f3faf0]'
                              : 'border-neutral-200 bg-white'
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-100 pb-3">
                            <div className="flex items-center gap-2.5 flex-wrap">
                              <input
                                type="checkbox"
                                checked={isChecked}
                                aria-label={`Select order ${ord.order_number}`}
                                onChange={(e) => {
                                  if (e.target.checked) {
                                    setSelectedOrderIds((prev) =>
                                      prev.includes(ord.id) ? prev : [...prev, ord.id]
                                    );
                                  } else {
                                    setSelectedOrderIds((prev) => prev.filter((id) => id !== ord.id));
                                  }
                                }}
                              />
                              <span className="font-mono-tabular font-semibold text-sm">{ord.order_number}</span>
                              {isNewOrder && (
                                <span className="px-1.5 py-0.5 bg-[#dcefd4] text-[#2f6b2a] text-[10px] font-semibold uppercase">
                                  New
                                </span>
                              )}
                              {ord.is_b2b && (
                                <span className="px-1.5 py-0.5 bg-[#C5A059] text-white text-[10px] font-semibold uppercase">
                                  B2B
                                </span>
                              )}
                              {(ord.items || []).some((item) => item.isPreorder) ||
                              String(ord.notes || '').includes('[PRE-ORDER]') ? (
                                <span className="px-1.5 py-0.5 bg-[#142B4E] text-white text-[10px] font-semibold uppercase">
                                  Pre-Order
                                </span>
                              ) : null}
                              <span className="text-neutral-300">·</span>
                              <span className="text-xs font-medium">{ord.customer_name}</span>
                              <span className="text-neutral-300">·</span>
                              <span className="text-xs text-neutral-500">
                                {ord.shipping_city}, {ord.shipping_country}
                              </span>
                              <span className="text-neutral-300">·</span>
                              <span className="text-xs font-medium text-[#142B4E]">
                                Placed {formatAdminOrderPlacedAt(ord.created_at)}
                              </span>
                            </div>

                            <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono-tabular">
                              <select
                                value={ord.payment_status}
                                aria-label={`Payment status for ${ord.order_number}`}
                                onChange={(e) =>
                                  handleQuickOrderUpdate(ord.id, { payment_status: e.target.value })
                                }
                                className="px-2 py-1 bg-neutral-100 border border-neutral-300 uppercase outline-none cursor-pointer"
                              >
                                <option value="pending">pay: pending</option>
                                <option value="awaiting_transfer">pay: awaiting_transfer</option>
                                <option value="paid">pay: paid</option>
                                <option value="refunded">pay: refunded</option>
                              </select>

                              <select
                                value={ord.order_status}
                                aria-label={`Order status for ${ord.order_number}`}
                                onChange={(e) =>
                                  handleQuickOrderUpdate(ord.id, { order_status: e.target.value })
                                }
                                className="px-2 py-1 bg-[#142B4E]/10 text-[#142B4E] border border-[#142B4E]/30 uppercase font-semibold outline-none cursor-pointer"
                              >
                                <option value="pending">pending</option>
                                <option value="processing">processing</option>
                                <option value="tailoring">tailoring</option>
                                <option value="shipped">shipped</option>
                                <option value="delivered">delivered</option>
                                <option value="cancelled">cancelled</option>
                              </select>

                              <span className="font-semibold text-sm ml-2">
                                {formatRegionalPrice(ord.total, ord.region_code)}
                              </span>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
                            <div className="text-neutral-600">
                              <span className="font-mono-tabular">
                                {ord.payment_method.toUpperCase()} · Ref: {ord.payment_reference}
                              </span>
                              {ord.dhl_tracking_number && (
                                <span className="ml-4 inline-flex items-center gap-1 font-mono-tabular text-[#1A1A1A] bg-[#FFCC00]/40 px-2 py-0.5">
                                  <Truck className="w-3.5 h-3.5" />
                                  {ord.dhl_tracking_number}
                                </span>
                              )}
                            </div>

                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                onClick={() => setInspectingOrder(ord)}
                                className="px-3 py-1.5 border border-[#142B4E] text-[#142B4E] hover:bg-[#142B4E] hover:text-white text-[11px] uppercase tracking-wider inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Eye className="w-3.5 h-3.5" />
                                <span>Inspect / Tailor Ticket</span>
                              </button>
                              {ord.payment_status !== 'paid' && (
                                <button
                                  type="button"
                                  onClick={() => handleMarkOrderPaid(ord.id)}
                                  className="px-3 py-1.5 border border-[#4F8A47] text-[#4F8A47] hover:bg-[#4F8A47] hover:text-white text-[11px] uppercase tracking-wider cursor-pointer"
                                >
                                  Confirm Payment Received
                                </button>
                              )}
                              {!ord.dhl_tracking_number && (
                                <button
                                  type="button"
                                  onClick={() => handleDispatchDhl(ord.id)}
                                  className="px-3 py-1.5 bg-[#FFCC00] hover:bg-[#f0c000] text-[#D40511] font-bold text-[11px] uppercase tracking-wider inline-flex items-center gap-1.5 cursor-pointer"
                                >
                                  <Package className="w-3.5 h-3.5" />
                                  <span>Create DHL Waybill</span>
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Orders Pagination Controls */}
                <div
                  data-testid="admin-orders-pagination"
                  className="flex flex-wrap items-center justify-between gap-3 border-t border-neutral-200 pt-3 text-xs text-neutral-600"
                >
                  <div>
                    Showing {totalOrdersMatched === 0 ? 0 : startIdx + 1}–
                    {Math.min(startIdx + orderPageSize, totalOrdersMatched)} of {totalOrdersMatched} orders
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={currentPage <= 1}
                      onClick={() => setOrderPage((p) => Math.max(1, p - 1))}
                      className="px-2.5 py-1 border border-neutral-300 bg-white disabled:opacity-40 cursor-pointer"
                    >
                      Prev
                    </button>
                    {Array.from({ length: totalPages }, (_, i) => i + 1)
                      .slice(Math.max(0, currentPage - 3), Math.min(totalPages, currentPage + 2))
                      .map((pageNum) => (
                        <button
                          key={pageNum}
                          type="button"
                          onClick={() => setOrderPage(pageNum)}
                          className={`px-2.5 py-1 border cursor-pointer ${
                            pageNum === currentPage
                              ? 'bg-[#142B4E] text-white border-[#142B4E]'
                              : 'bg-white border-neutral-300'
                          }`}
                        >
                          {pageNum}
                        </button>
                      ))}
                    <button
                      type="button"
                      disabled={currentPage >= totalPages}
                      onClick={() => setOrderPage((p) => Math.min(totalPages, p + 1))}
                      className="px-2.5 py-1 border border-neutral-300 bg-white disabled:opacity-40 cursor-pointer"
                    >
                      Next
                    </button>
                  </div>
                </div>

                {inspectingOrder && authToken && (
                  <OrderDetailModal
                    order={inspectingOrder}
                    authToken={authToken}
                    tailoringSpecs={tailoringSpecs}
                    onClose={() => setInspectingOrder(null)}
                    onUpdated={() => {
                      loadAdminData();
                      onRefreshStorefront();
                    }}
                  />
                )}
              </div>
            );
          })()}

          {/* MEDIA LIBRARY */}
          {safeActiveTab === 'media' && authToken && hasPermission(authUser, 'manage_media') && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-200 pb-3">
                <div>
                  <h1 className="text-base font-semibold uppercase tracking-wide">
                    Media Library & Imported Product Assets
                  </h1>
                  <p className="text-xs text-neutral-500 mt-0.5">
                    Local uploaded and imported catalog images saved cleanly in server folders.
                  </p>
                </div>
                <button
                  type="button"
                  data-testid="media-tab-sync-external-btn"
                  disabled={syncingExternalMedia}
                  onClick={handleSyncExternalProductMedia}
                  className="px-4 py-2 border border-[#142B4E] text-[#142B4E] hover:bg-[#142B4E] hover:text-white text-xs uppercase tracking-wider font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${syncingExternalMedia ? 'animate-spin' : ''}`} />
                  <span>
                    {syncingExternalMedia
                      ? 'Downloading Product Images...'
                      : 'Sync External Product Images to Media'}
                  </span>
                </button>
              </div>
              {mediaSyncMsg && (
                <div className="p-3 bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
                  {mediaSyncMsg}
                </div>
              )}
              <MediaLibraryPanel
                authToken={authToken}
                media={media}
                products={products}
                onRefresh={loadAdminData}
              />
            </div>
          )}

          {/* B2B INQUIRIES, QUOTE PRICING & CONVERSION TO OFFICIAL B2B ORDER */}
          {safeActiveTab === 'b2b' && hasPermission(authUser, 'manage_b2b') && (
            <div className="space-y-4">
              <div className="border-b border-neutral-200 pb-3 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h1 className="text-base font-semibold uppercase tracking-wide">
                    Corporate B2B Inquiries, Quotations & Order Conversion
                  </h1>
                  <p className="text-xs text-neutral-500 mt-0.5">
                    Set custom per-shirt B2B contract rates, review size distributions, and convert approved quotes into official DHL + invoice orders.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handleExportCsv('b2b')}
                  className="px-3.5 py-2 border border-neutral-300 bg-white hover:bg-neutral-50 text-xs uppercase tracking-wider inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Export B2B CSV</span>
                </button>
              </div>

              {b2bFeedback && (
                <div className="p-3 bg-[#F6F9F6] border border-[#4F8A47]/40 text-xs text-[#2D5728] flex flex-wrap items-center justify-between gap-2">
                  <span>{b2bFeedback}</span>
                  {hasPermission(authUser, 'manage_orders') && (
                    <button
                      type="button"
                      onClick={() => setActiveTab('orders')}
                      className="px-2.5 py-1 bg-[#142B4E] text-white text-[11px] uppercase tracking-wider cursor-pointer"
                    >
                      Open Orders & DHL
                    </button>
                  )}
                </div>
              )}

              <div className="space-y-3">
                {b2bList.map((inq) => {
                  const unitDraft =
                    b2bQuoteDrafts[inq.id] ??
                    (inq.quoted_unit_price ? String(inq.quoted_unit_price) : '');
                  return (
                    <div key={inq.id} className="border border-neutral-200 bg-white p-5 space-y-4 text-xs">
                      <div className="flex flex-wrap justify-between gap-4">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold text-sm">{inq.company_name}</span>
                            {inq.converted_order_number && (
                              <span className="px-2 py-0.5 bg-[#4F8A47]/15 text-[#2D5728] font-mono-tabular font-semibold text-[11px]">
                                B2B Order: {inq.converted_order_number}
                              </span>
                            )}
                          </div>
                          <div className="text-neutral-500 mt-0.5">
                            {inq.contact_name} · {inq.email} · {inq.phone}
                          </div>
                          {inq.notes && <p className="mt-2 text-neutral-700">{inq.notes}</p>}
                        </div>
                        <div className="text-right font-mono-tabular space-y-1.5">
                          <div className="font-semibold">Total Qty: {inq.estimated_qty} shirts</div>
                          <div className="text-neutral-500">
                            {inq.region_code.toUpperCase()} · {inq.embroidery_requested ? 'Logo Embroidery' : 'Plain'}
                          </div>
                          <select
                            aria-label={`Status for ${inq.company_name}`}
                            value={inq.status}
                            onChange={(e) =>
                              handleUpdateB2BStatus(inq.id, e.target.value as B2BInquiry['status'])
                            }
                            className="px-2.5 py-1 border border-neutral-300 bg-[#FAFAFA] uppercase font-semibold text-[#142B4E]"
                          >
                            <option value="new">New</option>
                            <option value="reviewing">Reviewing</option>
                            <option value="quoted">Quoted</option>
                            <option value="approved">Approved</option>
                          </select>
                        </div>
                      </div>

                      {inq.items && inq.items.length > 0 && (
                        <div className="pt-3 border-t border-neutral-100 grid grid-cols-1 md:grid-cols-2 gap-2.5">
                          {inq.items.map((item, idx) => {
                            const breakdown = Object.entries(item.sizeBreakdown || {}).filter(
                              ([, q]) => Number(q) > 0
                            );
                            return (
                              <div key={item.id || idx} className="p-3 bg-[#FAFAFA] border border-neutral-200 space-y-1.5">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-medium uppercase">{item.title} ({item.sku})</span>
                                  <span className="font-mono-tabular font-semibold text-[#142B4E]">
                                    {item.totalPieces} pcs
                                  </span>
                                </div>
                                <div className="text-[11px] text-neutral-600 space-y-0.5">
                                  <div>
                                    {item.fit} · Collar: {item.collar} · Cuff: {item.cuff}
                                  </div>
                                  {(item as { monogram?: string }).monogram && (
                                    <div className="text-amber-800">
                                      Embroidery: {(item as { monogram?: string }).monogram}
                                    </div>
                                  )}
                                </div>
                                {breakdown.length > 0 && (
                                  <div className="flex flex-wrap gap-1 pt-1">
                                    {breakdown.map(([sz, q]) => (
                                      <span
                                        key={sz}
                                        className="px-1.5 py-0.5 bg-white border border-neutral-200 font-mono-tabular text-[10px]"
                                      >
                                        {sz}: {q}
                                      </span>
                                    ))}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {/* Quote Unit Price & Order Conversion Bar */}
                      <div className="pt-3 border-t border-neutral-200 flex flex-wrap items-center justify-between gap-3 bg-[#FAFAFA] -mx-5 -mb-5 px-5 py-3">
                        <div className="flex flex-wrap items-center gap-2">
                          <label
                            htmlFor={`b2b-rate-${inq.id}`}
                            className="text-[11px] uppercase tracking-wider text-neutral-600 font-semibold"
                          >
                            Contract Unit Price ({inq.region_code.toUpperCase()}):
                          </label>
                          <input
                            id={`b2b-rate-${inq.id}`}
                            type="number"
                            step="any"
                            placeholder="Auto-tier rate"
                            value={unitDraft}
                            onChange={(e) =>
                              setB2bQuoteDrafts((prev) => ({
                                ...prev,
                                [inq.id]: e.target.value,
                              }))
                            }
                            className="w-32 px-2.5 py-1.5 border border-neutral-300 bg-white font-mono-tabular text-xs"
                          />
                          <button
                            type="button"
                            disabled={b2bBusyId === inq.id}
                            onClick={() => handleSaveB2BQuote(inq)}
                            className="px-3 py-1.5 border border-[#142B4E] text-[#142B4E] hover:bg-[#142B4E] hover:text-white text-[11px] uppercase tracking-wider cursor-pointer transition-colors"
                          >
                            Save Quote
                          </button>
                        </div>

                        <div className="flex items-center gap-2">
                          {inq.converted_order_number ? (
                            <button
                              type="button"
                              onClick={() => setActiveTab('orders')}
                              className="px-3.5 py-1.5 bg-[#4F8A47] text-white text-[11px] uppercase tracking-wider font-medium cursor-pointer"
                            >
                              View {inq.converted_order_number} in Orders & DHL
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={b2bBusyId === inq.id}
                              onClick={() => handleConvertB2BToOrder(inq)}
                              className="px-4 py-1.5 bg-[#142B4E] hover:bg-[#0f213d] text-white text-[11px] uppercase tracking-wider font-medium cursor-pointer transition-colors"
                            >
                              {b2bBusyId === inq.id ? 'Creating B2B Order...' : 'Convert to B2B Order'}
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* MAILCHIMP & NEWSLETTER AUDIENCE */}
          {safeActiveTab === 'newsletter' &&
            (hasPermission(authUser, 'manage_settings') || hasPermission(authUser, 'manage_b2b')) && (
            <div className="space-y-5">
              <div className="border-b border-neutral-200 pb-3 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h1 className="text-base font-semibold uppercase tracking-wide">
                    Mailchimp Audience & Newsletter Subscribers
                  </h1>
                  <p className="text-xs text-neutral-500">
                    {mailchimpStatus.configured
                      ? 'Live Mailchimp Marketing API v3 connected.'
                      : 'Sandbox Queue mode — subscribers are stored in SQLite and ready for Mailchimp API push.'}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleExportCsv('newsletter')}
                    className="px-3.5 py-2 border border-neutral-300 bg-white hover:bg-neutral-50 text-xs uppercase tracking-wider inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Export Subscribers CSV</span>
                  </button>
                  <button
                    type="button"
                    disabled={syncingMailchimp}
                    onClick={handleSyncMailchimp}
                    className="px-4 py-2 bg-[#142B4E] text-white text-xs uppercase tracking-wider inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${syncingMailchimp ? 'animate-spin' : ''}`} />
                    <span>{syncingMailchimp ? 'Syncing...' : 'Sync to Mailchimp'}</span>
                  </button>
                </div>
              </div>

              {mailchimpFeedback && (
                <div className="p-3 bg-[#FAFAFA] border border-[#142B4E]/25 text-xs text-[#142B4E]">
                  {mailchimpFeedback}
                </div>
              )}

              <div className="border border-neutral-200 bg-white overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-[#F7F7F7] border-b border-neutral-200 text-neutral-600 uppercase text-[11px]">
                    <tr>
                      <th className="p-3">Subscriber Email</th>
                      <th className="p-3">Region</th>
                      <th className="p-3">Promo Code</th>
                      <th className="p-3">Mailchimp Sync</th>
                      <th className="p-3">Joined</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-100">
                    {subscribers.map((sub) => (
                      <tr key={sub.id} className="hover:bg-neutral-50">
                        <td className="p-3 font-medium">{sub.email}</td>
                        <td className="p-3 uppercase font-mono-tabular">{sub.region_code}</td>
                        <td className="p-3 font-mono-tabular">{sub.discount_code}</td>
                        <td className="p-3">
                          <span
                            className={`px-2 py-0.5 text-[10px] uppercase font-semibold ${
                              sub.mailchimp_status === 'synced'
                                ? 'bg-[#4F8A47]/15 text-[#4F8A47]'
                                : sub.mailchimp_status === 'error'
                                ? 'bg-red-100 text-red-700'
                                : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            {sub.mailchimp_status.replace('_', ' ')}
                          </span>
                        </td>
                        <td className="p-3 font-mono-tabular text-neutral-500">{sub.created_at}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* STAFF & RBAC PERMISSIONS (OWNER ONLY) */}
          {safeActiveTab === 'staff' && hasPermission(authUser, 'manage_staff') && (
            <div className="space-y-6">
              <div className="border-b border-neutral-200 pb-3">
                <h1 className="text-base font-semibold uppercase tracking-wide">
                  Staff Accounts & Role-Based Permissions (Owner Only)
                </h1>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                <div className="lg:col-span-7 space-y-3">
                  {staffList.map((member) => (
                    <div key={member.id} className="border border-neutral-200 bg-white p-4 space-y-2 text-xs">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div>
                          <span className="font-semibold text-sm">{member.name}</span>
                          <span className="ml-2 px-2 py-0.5 bg-[#142B4E]/10 text-[#142B4E] uppercase text-[10px] font-semibold">
                            {member.role}
                          </span>
                        </div>
                        {member.role !== 'owner' && (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                editingStaffId === member.id
                                  ? setEditingStaffId(null)
                                  : beginEditStaffPerms(member)
                              }
                              className="px-2.5 py-1 border border-neutral-300 text-neutral-700 hover:bg-neutral-100 text-[11px] cursor-pointer"
                            >
                              {editingStaffId === member.id ? 'Cancel' : 'Edit Access'}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleToggleStaffActive(member)}
                              className={`px-2.5 py-1 border text-[11px] cursor-pointer ${
                                member.active
                                  ? 'border-neutral-300 text-neutral-700 hover:bg-neutral-100'
                                  : 'border-red-300 text-red-700 bg-red-50'
                              }`}
                            >
                              {member.active ? 'Active (Suspend)' : 'Suspended (Restore)'}
                            </button>
                          </div>
                        )}
                      </div>
                      <div className="text-neutral-500">{member.email}</div>
                      {editingStaffId === member.id ? (
                        <div className="space-y-2 pt-2 border-t border-neutral-100">
                          {PERMISSION_LABELS.map((perm) => (
                            <label key={perm.key} className="flex items-center gap-2 text-xs cursor-pointer">
                              <input
                                type="checkbox"
                                checked={editingStaffPerms[perm.key]}
                                onChange={(e) =>
                                  setEditingStaffPerms((prev) => ({
                                    ...prev,
                                    [perm.key]: e.target.checked,
                                  }))
                                }
                                className="accent-[#142B4E]"
                              />
                              <span>{perm.label}</span>
                            </label>
                          ))}
                          <button
                            type="button"
                            disabled={staffUpdateBusy}
                            onClick={() => handleSaveStaffPerms(member.id)}
                            className="mt-1 px-3 py-1.5 bg-[#142B4E] text-white text-[11px] uppercase tracking-wider cursor-pointer disabled:opacity-60 inline-flex items-center gap-2"
                          >
                            {staffUpdateBusy && <Loader2 className="w-3 h-3 animate-spin" />}
                            {staffUpdateBusy ? 'Saving…' : 'Save Access'}
                          </button>
                        </div>
                      ) : (
                        <div className="flex flex-wrap gap-1.5 pt-1 text-[11px] text-neutral-600">
                          {PERMISSION_LABELS.filter((p) => member.permissions[p.key]).map((p) => (
                            <span key={p.key} className="bg-neutral-100 px-2 py-0.5">
                              {p.label}
                            </span>
                          ))}
                          {PERMISSION_LABELS.every((p) => !member.permissions[p.key]) && (
                            <span className="text-amber-700">No modules granted</span>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                </div>

                <form
                  onSubmit={handleCreateStaff}
                  className="lg:col-span-5 border border-neutral-200 bg-[#FAFAFA] p-5 space-y-4"
                >
                  <div className="text-xs font-semibold uppercase tracking-wider text-[#142B4E] flex items-center gap-1.5">
                    <Shield className="w-4 h-4" />
                    <span>Invite Staff Member</span>
                  </div>
                  <input
                    required
                    placeholder="Staff Full Name"
                    value={staffName}
                    onChange={(e) => setStaffName(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-neutral-300 bg-white outline-none"
                  />
                  <input
                    required
                    type="email"
                    placeholder="Staff Email"
                    value={staffEmail}
                    onChange={(e) => setStaffEmail(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-neutral-300 bg-white outline-none"
                  />
                  <input
                    required
                    type="password"
                    minLength={6}
                    placeholder="Temporary Password (min 6 chars)"
                    value={staffPass}
                    onChange={(e) => setStaffPass(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-neutral-300 bg-white outline-none"
                  />

                  <div className="space-y-2 pt-1">
                    <div className="text-[11px] uppercase tracking-wider text-neutral-500">
                      Granular Staff Permissions
                    </div>
                    {PERMISSION_LABELS.map((perm) => (
                      <label key={perm.key} className="flex items-center gap-2 text-xs cursor-pointer">
                        <input
                          type="checkbox"
                          checked={staffPerms[perm.key]}
                          onChange={(e) =>
                            setStaffPerms((prev) => ({ ...prev, [perm.key]: e.target.checked }))
                          }
                          className="accent-[#142B4E]"
                        />
                        <span>{perm.label}</span>
                      </label>
                    ))}
                  </div>

                  {staffMsg && <div className="text-xs text-[#142B4E] font-medium">{staffMsg}</div>}

                  <button
                    type="submit"
                    disabled={staffBusy}
                    className="w-full py-2.5 bg-[#142B4E] text-white text-xs uppercase tracking-wider font-medium cursor-pointer disabled:opacity-60 inline-flex items-center justify-center gap-2"
                  >
                    {staffBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    {staffBusy ? 'Creating Staff...' : 'Create Staff Account'}
                  </button>
                </form>
              </div>
            </div>
          )}

          {/* MY PROFILE */}
          {safeActiveTab === 'profile' && (
            <div className="space-y-6">
              <div className="border-b border-neutral-200 pb-3">
                <h1 className="text-base font-semibold uppercase tracking-wide">My Profile</h1>
                <p className="text-xs text-neutral-500 mt-1">
                  Update your name, email, and password for this boutique account.
                </p>
              </div>
              <form
                onSubmit={handleSaveProfile}
                className="max-w-lg border border-neutral-200 bg-white p-5 space-y-4"
              >
                <div>
                  <label htmlFor="profile-name" className="block text-xs text-neutral-600 mb-1">
                    Full Name
                  </label>
                  <input
                    id="profile-name"
                    required
                    value={profileName}
                    onChange={(e) => setProfileName(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-neutral-300 outline-none focus:border-[#142B4E]"
                  />
                </div>
                <div>
                  <label htmlFor="profile-email" className="block text-xs text-neutral-600 mb-1">
                    Email Address
                  </label>
                  <input
                    id="profile-email"
                    type="email"
                    required
                    value={profileEmail}
                    onChange={(e) => setProfileEmail(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-neutral-300 outline-none focus:border-[#142B4E]"
                  />
                </div>
                <div className="pt-2 border-t border-neutral-100 space-y-3">
                  <div className="text-[11px] uppercase tracking-wider text-neutral-500">
                    Change Password (optional)
                  </div>
                  <div>
                    <label htmlFor="profile-current-pass" className="block text-xs text-neutral-600 mb-1">
                      Current Password
                    </label>
                    <input
                      id="profile-current-pass"
                      type="password"
                      value={profileCurrentPassword}
                      onChange={(e) => setProfileCurrentPassword(e.target.value)}
                      className="w-full px-3 py-2 text-xs border border-neutral-300 outline-none focus:border-[#142B4E]"
                      autoComplete="current-password"
                    />
                  </div>
                  <div>
                    <label htmlFor="profile-new-pass" className="block text-xs text-neutral-600 mb-1">
                      New Password (min 6 characters)
                    </label>
                    <input
                      id="profile-new-pass"
                      type="password"
                      minLength={6}
                      value={profileNewPassword}
                      onChange={(e) => setProfileNewPassword(e.target.value)}
                      className="w-full px-3 py-2 text-xs border border-neutral-300 outline-none focus:border-[#142B4E]"
                      autoComplete="new-password"
                    />
                  </div>
                </div>
                {profileMsg && <div className="text-xs text-[#142B4E] font-medium">{profileMsg}</div>}
                <button
                  type="submit"
                  disabled={profileBusy}
                  className="w-full py-2.5 bg-[#142B4E] text-white text-xs uppercase tracking-wider font-medium cursor-pointer disabled:opacity-60 inline-flex items-center justify-center gap-2"
                >
                  {profileBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {profileBusy ? 'Saving Profile...' : 'Save Profile'}
                </button>
              </form>
            </div>
          )}

          {/* REGIONAL SETTINGS & PAYMENT GATEWAYS (OWNER ONLY) */}
          {safeActiveTab === 'settings' && hasPermission(authUser, 'manage_settings') && (
            <div className="space-y-6">
              <div className="border-b border-neutral-200 pb-3">
                <h1 className="text-base font-semibold uppercase tracking-wide">
                  Regional Tax, DHL Tariffs & Payment Gateways (Owner Only)
                </h1>
                <p className="text-xs text-neutral-500 mt-1">
                  API keys stay in API Vault. Use this page to assign Vipps, Stripe, PayPal, or Local
                  Bank Transfer to International, Norway, Italy, or Vietnam, and to update each
                  region’s bank name, IBAN, and account details. Save the region after editing.
                </p>
                {regionSaveMsg && (
                  <div className="mt-2 text-xs text-[#142B4E] font-medium">{regionSaveMsg}</div>
                )}
              </div>

              {/* Gateway Secrets Status */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {Object.entries(gateways).map(([key, gw]) => (
                  <div key={key} className="border border-neutral-200 bg-white p-4 space-y-1">
                    <div className="text-xs font-semibold">{gw.label}</div>
                    <div className="text-[11px] font-mono-tabular">
                      {gw.configured ? (
                        <span className="text-[#4F8A47] inline-flex items-center gap-1">
                          <Check className="w-3.5 h-3.5" /> Live API Key Configured
                        </span>
                      ) : (
                        <span className="text-amber-700">Sandbox Mode (Set Secret in API Vault)</span>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              {/* Customer Gmail / Google OAuth Login & Auto-Mailchimp Settings */}
              <div className="border border-neutral-200 bg-white p-5 space-y-4 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-100 pb-3">
                  <div>
                    <div className="font-semibold text-sm text-[#142B4E]">
                      Customer Gmail / Google Login & Auto-Mailchimp Subscription
                    </div>
                    <p className="text-[11px] text-neutral-500 mt-0.5">
                      Control Gmail OAuth sign-in, corner welcome popup, and automatic Mailchimp audience subscription for shoppers.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab('credentials')}
                    className="px-3 py-1.5 border border-[#142B4E] text-[#142B4E] hover:bg-[#142B4E] hover:text-white text-[11px] uppercase tracking-wider cursor-pointer transition-colors"
                  >
                    Configure Google Client ID & Secret
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  <label className="flex items-start gap-2.5 p-3 border border-neutral-200 bg-[#FAFAFA] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={customerAuth.googleLoginEnabled}
                      onChange={(e) =>
                        setCustomerAuth((prev) => ({ ...prev, googleLoginEnabled: e.target.checked }))
                      }
                      className="mt-0.5 accent-[#142B4E]"
                    />
                    <div>
                      <div className="font-semibold">Enable Gmail Login</div>
                      <div className="text-[11px] text-neutral-500">Show Continue with Gmail on customer login</div>
                    </div>
                  </label>

                  <label className="flex items-start gap-2.5 p-3 border border-neutral-200 bg-[#FAFAFA] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={customerAuth.showCornerPopup}
                      onChange={(e) =>
                        setCustomerAuth((prev) => ({ ...prev, showCornerPopup: e.target.checked }))
                      }
                      className="mt-0.5 accent-[#142B4E]"
                    />
                    <div>
                      <div className="font-semibold">Corner Sign-In Popup</div>
                      <div className="text-[11px] text-neutral-500">Prompt guests cleanly at top-right corner</div>
                    </div>
                  </label>

                  <label className="flex items-start gap-2.5 p-3 border border-neutral-200 bg-[#FAFAFA] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={customerAuth.autoSubscribeMailchimp}
                      onChange={(e) =>
                        setCustomerAuth((prev) => ({ ...prev, autoSubscribeMailchimp: e.target.checked }))
                      }
                      className="mt-0.5 accent-[#142B4E]"
                    />
                    <div>
                      <div className="font-semibold">Auto-Sync to Mailchimp</div>
                      <div className="text-[11px] text-neutral-500">Send customer email directly to Mailchimp on login</div>
                    </div>
                  </label>

                  <div className="p-3 border border-neutral-200 bg-[#FAFAFA]">
                    <label htmlFor="corner-delay-input" className="block font-semibold mb-1">
                      Popup Delay (seconds)
                    </label>
                    <input
                      id="corner-delay-input"
                      type="number"
                      min={0}
                      max={30}
                      value={customerAuth.cornerPopupDelaySeconds}
                      onChange={(e) =>
                        setCustomerAuth((prev) => ({
                          ...prev,
                          cornerPopupDelaySeconds: Math.max(0, Math.min(30, Number(e.target.value))),
                        }))
                      }
                      className="w-full px-2.5 py-1 border border-neutral-300 bg-white font-mono-tabular"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3">
                  {customerAuthMsg ? (
                    <span className="text-xs text-[#2E5D28] font-medium">{customerAuthMsg}</span>
                  ) : (
                    <div className="text-[11px] text-neutral-600 space-y-0.5">
                      <div>
                        Authorized Redirect URI:{' '}
                        <span className="font-mono-tabular text-[#142B4E] font-medium">
                          {googleCallbackUrl ||
                            (typeof window !== 'undefined'
                              ? `${window.location.origin}/api/auth/google/callback`
                              : '/api/auth/google/callback')}
                        </span>
                      </div>
                      <div className="text-[10px] text-neutral-500">
                        Set <span className="font-mono-tabular">PUBLIC_DOMAIN_URL</span> in API Vault when deploying to a custom domain behind Nginx.
                      </div>
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={async () => {
                      if (!authToken) return;
                      setCustomerAuthMsg(null);
                      const res = await fetch('/api/admin/site-settings/customer_auth', {
                        method: 'PATCH',
                        headers: {
                          'Content-Type': 'application/json',
                          Authorization: `Bearer ${authToken}`,
                        },
                        body: JSON.stringify(customerAuth),
                      });
                      if (res.ok) {
                        setCustomerAuthMsg('Customer Gmail login settings saved & applied to storefront.');
                        onRefreshStorefront();
                      }
                    }}
                    className="px-4 py-2 bg-[#142B4E] hover:bg-[#0f213d] text-white text-xs uppercase tracking-wider font-medium cursor-pointer"
                  >
                    Save Gmail Login Settings
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                {regions.map((reg) => (
                  <div key={reg.code} className="border border-neutral-200 bg-white p-5 space-y-3 text-xs">
                    <div className="flex items-center justify-between border-b border-neutral-100 pb-2">
                      <span className="font-semibold text-sm">
                        {reg.name} ({reg.currency_code})
                      </span>
                      <span className="text-neutral-500">{reg.warehouse_name}</span>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] text-neutral-500 mb-1">VAT Rate (0.25 = 25%)</label>
                        <input
                          type="number"
                          step="0.01"
                          value={reg.vat_rate}
                          onChange={(e) =>
                            setRegions((prev) =>
                              prev.map((r) =>
                                r.code === reg.code ? { ...r, vat_rate: Number(e.target.value) } : r
                              )
                            )
                          }
                          className="w-full px-2.5 py-1.5 border border-neutral-300 font-mono-tabular"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-neutral-500 mb-1">
                          Free Shipping Threshold ({reg.currency_code})
                        </label>
                        <input
                          type="number"
                          value={reg.free_shipping_threshold}
                          onChange={(e) =>
                            setRegions((prev) =>
                              prev.map((r) =>
                                r.code === reg.code
                                  ? { ...r, free_shipping_threshold: Number(e.target.value) }
                                  : r
                              )
                            )
                          }
                          className="w-full px-2.5 py-1.5 border border-neutral-300 font-mono-tabular"
                        />
                      </div>
                    </div>

                    <div className="border border-neutral-200 bg-[#FAFAFA] p-3 space-y-2">
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-[#142B4E]">
                        Local Bank Transfer details
                      </div>
                      <p className="text-[10px] text-neutral-500">
                        These details appear on checkout and the order receipt when Local Bank Transfer
                        is enabled for {reg.name}.
                      </p>
                      <div>
                        <label className="block text-[11px] text-neutral-500 mb-1">Local Bank Name</label>
                        <input
                          value={reg.bank_name}
                          onChange={(e) =>
                            setRegions((prev) =>
                              prev.map((r) => (r.code === reg.code ? { ...r, bank_name: e.target.value } : r))
                            )
                          }
                          className="w-full px-2.5 py-1.5 border border-neutral-300 bg-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-neutral-500 mb-1">Local Bank Account / IBAN</label>
                        <input
                          value={reg.bank_iban}
                          onChange={(e) =>
                            setRegions((prev) =>
                              prev.map((r) => (r.code === reg.code ? { ...r, bank_iban: e.target.value } : r))
                            )
                          }
                          className="w-full px-2.5 py-1.5 border border-neutral-300 bg-white font-mono-tabular"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-neutral-500 mb-1">Account Display</label>
                        <input
                          value={reg.bank_account_display}
                          onChange={(e) =>
                            setRegions((prev) =>
                              prev.map((r) =>
                                r.code === reg.code ? { ...r, bank_account_display: e.target.value } : r
                              )
                            )
                          }
                          className="w-full px-2.5 py-1.5 border border-neutral-300 bg-white font-mono-tabular"
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-[11px] text-neutral-500 mb-1">BIC / SWIFT</label>
                          <input
                            value={reg.bank_bic}
                            onChange={(e) =>
                              setRegions((prev) =>
                                prev.map((r) => (r.code === reg.code ? { ...r, bank_bic: e.target.value } : r))
                              )
                            }
                            className="w-full px-2.5 py-1.5 border border-neutral-300 bg-white font-mono-tabular"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-neutral-500 mb-1">Payment reference prefix</label>
                          <input
                            value={reg.bank_reference_prefix}
                            onChange={(e) =>
                              setRegions((prev) =>
                                prev.map((r) =>
                                  r.code === reg.code ? { ...r, bank_reference_prefix: e.target.value } : r
                                )
                              )
                            }
                            className="w-full px-2.5 py-1.5 border border-neutral-300 bg-white font-mono-tabular"
                          />
                        </div>
                      </div>
                    </div>

                    <div>
                      <div className="text-[11px] text-neutral-500 mb-1.5">Enabled Payment Gateways</div>
                      <p className="text-[10px] text-neutral-500 mb-2">
                        Any gateway can be assigned to this region. Checkout shows a method when it is
                        enabled here and the API Vault keys are configured. Local Bank Transfer also
                        needs the bank details above. Vipps can be enabled on every region and
                        settles in NOK.
                      </p>
                      <div className="flex flex-wrap gap-3">
                        {(['vipps', 'stripe', 'paypal', 'bank_transfer'] as PaymentMethod[]).map((method) => {
                            const enabled = reg.enabled_payments.includes(method);
                            const vaultOk =
                              method === 'bank_transfer'
                                ? Boolean(reg.bank_name?.trim()) &&
                                  (Boolean(reg.bank_iban?.trim()) ||
                                    Boolean(reg.bank_account_display?.trim()))
                                : Boolean(gateways[method]?.configured);
                            return (
                              <label key={method} className="inline-flex items-center gap-1.5 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={enabled}
                                  onChange={(e) => {
                                    const next = e.target.checked
                                      ? [...reg.enabled_payments, method]
                                      : reg.enabled_payments.filter((x) => x !== method);
                                    setRegions((prev) =>
                                      prev.map((r) =>
                                        r.code === reg.code ? { ...r, enabled_payments: next } : r
                                      )
                                    );
                                  }}
                                  className="accent-[#142B4E]"
                                />
                                <span className="uppercase">{method.replace('_', ' ')}</span>
                                <span
                                  className={`text-[9px] uppercase px-1.5 py-0.5 ${
                                    vaultOk
                                      ? 'bg-[#4F8A47]/15 text-[#2E5D28]'
                                      : 'bg-amber-100 text-amber-800'
                                  }`}
                                >
                                  {vaultOk ? 'ready' : 'not configured'}
                                </span>
                              </label>
                            );
                          })}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleUpdateRegion(reg)}
                      className="px-4 py-2 bg-[#142B4E] text-white text-xs uppercase tracking-wider cursor-pointer"
                    >
                      Save {reg.name} Settings
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
          {/* OWNER-ONLY API CREDENTIALS VAULT & PROVIDER ONBOARDING */}
          {safeActiveTab === 'credentials' &&
            authToken &&
            authUser.role === 'owner' &&
            hasPermission(authUser, 'manage_settings') && (
              <ApiVaultAndOnboardingPanel
                authToken={authToken}
                googleCallbackUrl={googleCallbackUrl}
                onRefreshSettings={() => {
                  loadAdminData();
                  onRefreshStorefront();
                }}
              />
            )}

          {/* OWNER-ONLY DATABASE INSPECTOR & LIVE BACKUP DOWNLOAD */}
          {safeActiveTab === 'database' &&
            authToken &&
            authUser.role === 'owner' &&
            hasPermission(authUser, 'manage_settings') && (
              <DatabaseInspectorPanel authToken={authToken} />
            )}
        </section>
      </div>

      {/* EDIT PRODUCT & REGIONAL LOCALIZATION MODAL */}
      {editingProduct && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-black/50" onClick={() => setEditingProduct(null)} />
          <div className="relative w-full max-w-6xl bg-white border border-black/15 shadow-2xl flex flex-col max-h-[92vh] overflow-hidden">
            <div className="shrink-0 px-6 pt-5 pb-0 space-y-3 border-b border-black/10 bg-white">
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-sm font-semibold uppercase tracking-wider">
                  Edit Product · {editingProduct.sku}
                </h2>
                <button
                  type="button"
                  onClick={() => {
                    setEditingProduct(null);
                    setEditProductSaveError(null);
                    setEditProductSaveNotice(null);
                  }}
                  className="p-1 text-neutral-500 hover:text-black cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div className="flex flex-wrap gap-1">
                {(
                  [
                    ['details', 'Details'],
                    ['gallery', 'Gallery'],
                    ['categories', 'Categories'],
                    ['variants', 'Fit & Size'],
                    ['regions', 'Regions & SEO'],
                    ['report', 'Report'],
                  ] as Array<[EditProductTab, string]>
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setEditProductTab(id)}
                    className={`px-3 py-2 text-[11px] uppercase tracking-wider font-semibold border-b-2 cursor-pointer ${
                      editProductTab === id
                        ? 'border-[#142B4E] text-[#142B4E]'
                        : 'border-transparent text-neutral-500 hover:text-[#142B4E]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-5">
            {editProductSaveError && (
              <div className="p-3 bg-red-50 border border-red-200 text-xs text-red-700">
                {editProductSaveError}
              </div>
            )}
            {editProductSaveNotice && (
              <div className="p-3 bg-[#F6F9F6] border border-[#4F8A47]/40 text-xs text-[#2D5728]">
                {editProductSaveNotice}
              </div>
            )}
            {editProductTab === 'details' && (
              <div
                data-testid="edit-product-details"
                className="border border-neutral-200 bg-[#FAFAFA] p-4 space-y-4 text-xs"
              >
                <div>
                  <div className="font-semibold uppercase tracking-wider text-[#142B4E]">
                    Product identity
                  </div>
                  <p className="text-[11px] text-neutral-500 mt-0.5 max-w-2xl">
                    SKU is the catalog code. URL slug is the storefront path{' '}
                    <span className="font-mono-tabular">/product/&#123;slug&#125;</span>. Title below
                    is English; other languages are under Regions &amp; SEO.
                  </p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="block space-y-1">
                    <span className="text-[10px] uppercase tracking-wider text-neutral-500">
                      SKU *
                    </span>
                    <input
                      disabled={!hasPermission(authUser, 'manage_products')}
                      value={editingProduct.sku}
                      onChange={(e) =>
                        setEditingProduct((prev) =>
                          prev ? { ...prev, sku: e.target.value } : prev
                        )
                      }
                      className="w-full px-2.5 py-2 border border-neutral-300 bg-white font-mono-tabular disabled:bg-neutral-100"
                      placeholder="e.g. F94"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[10px] uppercase tracking-wider text-neutral-500">
                      URL slug *
                    </span>
                    <input
                      disabled={!hasPermission(authUser, 'manage_products')}
                      value={editingProduct.slug}
                      onChange={(e) =>
                        setEditingProduct((prev) =>
                          prev
                            ? {
                                ...prev,
                                slug: e.target.value
                                  .toLowerCase()
                                  .replace(/[^a-z0-9]+/g, '-')
                                  .replace(/^-+|-+$/g, ''),
                              }
                            : prev
                        )
                      }
                      className="w-full px-2.5 py-2 border border-neutral-300 bg-white font-mono-tabular disabled:bg-neutral-100"
                      placeholder="e.g. f94-blue-linen-shirt"
                    />
                  </label>
                </div>
                <label className="block space-y-1">
                  <span className="flex items-center justify-between gap-2">
                    <span className="text-[10px] uppercase tracking-wider text-neutral-500">
                      Title (EN) *
                    </span>
                    {hasPermission(authUser, 'manage_products') && (
                      <button
                        type="button"
                        disabled={Boolean(copyAiBusyKey)}
                        onClick={() => void handleGenerateProductCopy('en', 'title')}
                        className="inline-flex items-center gap-1 px-2 py-0.5 border border-[#142B4E] text-[#142B4E] hover:bg-[#142B4E] hover:text-white text-[10px] uppercase tracking-wider font-semibold cursor-pointer disabled:opacity-50"
                      >
                        {copyAiBusyKey === 'en:title' ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Sparkles className="w-3 h-3" />
                        )}
                        {copyAiBusyKey === 'en:title' ? 'Generating…' : 'AI'}
                      </button>
                    )}
                  </span>
                  <input
                    disabled={!hasPermission(authUser, 'manage_products')}
                    value={editingProduct.localizations?.en?.title || editingProduct.title || ''}
                    onChange={(e) => {
                      const value = e.target.value;
                      setEditingProduct((prev) => {
                        if (!prev?.localizations?.en) {
                          return prev ? { ...prev, title: value } : prev;
                        }
                        return {
                          ...prev,
                          title: value,
                          localizations: {
                            ...prev.localizations,
                            en: { ...prev.localizations.en, title: value },
                          },
                        };
                      });
                    }}
                    className="w-full px-2.5 py-2 border border-neutral-300 bg-white disabled:bg-neutral-100"
                    placeholder="Storefront title"
                  />
                </label>
                <div className="space-y-3 pt-1">
                  <div>
                    <div className="font-semibold uppercase tracking-wider text-[#142B4E]">
                      Storefront description
                    </div>
                    <p className="text-[11px] text-neutral-500 mt-0.5 max-w-2xl">
                      Shown to customers on the product page. Write one region first, then use AI on
                      another region to adapt that first description.
                    </p>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {(['en', 'no', 'it', 'vn'] as const).map((rc) => {
                      const loc = editingProduct.localizations?.[rc];
                      if (!loc) return null;
                      const busy = copyAiBusyKey === `${rc}:description`;
                      return (
                        <label key={rc} className="block space-y-1">
                          <span className="flex items-center justify-between gap-2">
                            <span className="text-[10px] uppercase tracking-wider text-neutral-500">
                              Description ({rc.toUpperCase()})
                            </span>
                            {hasPermission(authUser, 'manage_products') && (
                              <button
                                type="button"
                                disabled={Boolean(copyAiBusyKey)}
                                onClick={() => void handleGenerateProductCopy(rc, 'description')}
                                className="inline-flex items-center gap-1 px-2 py-0.5 border border-[#142B4E] text-[#142B4E] hover:bg-[#142B4E] hover:text-white text-[10px] uppercase tracking-wider font-semibold cursor-pointer disabled:opacity-50"
                              >
                                {busy ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <Sparkles className="w-3 h-3" />
                                )}
                                {busy ? 'Generating…' : 'AI'}
                              </button>
                            )}
                          </span>
                          <textarea
                            rows={5}
                            disabled={!hasPermission(authUser, 'manage_products')}
                            value={loc.description || ''}
                            onChange={(e) => {
                              const value = e.target.value;
                              setEditingProduct((prev) => {
                                if (!prev?.localizations?.[rc]) return prev;
                                return {
                                  ...prev,
                                  description: rc === 'en' ? value : prev.description,
                                  localizations: {
                                    ...prev.localizations,
                                    [rc]: { ...prev.localizations[rc], description: value },
                                  },
                                };
                              });
                            }}
                            className="w-full px-2.5 py-2 border border-neutral-300 bg-white disabled:bg-neutral-100"
                            placeholder={`Customer-facing description (${rc.toUpperCase()})`}
                          />
                        </label>
                      );
                    })}
                  </div>
                </div>
                <label className="block space-y-1">
                  <span className="text-[10px] uppercase tracking-wider text-neutral-500">
                    Fabric / article note
                  </span>
                  <input
                    disabled={!hasPermission(authUser, 'manage_products')}
                    value={editingProduct.fabric_spec || ''}
                    onChange={(e) =>
                      setEditingProduct((prev) =>
                        prev ? { ...prev, fabric_spec: e.target.value } : prev
                      )
                    }
                    className="w-full px-2.5 py-2 border border-neutral-300 bg-white disabled:bg-neutral-100"
                    placeholder="#F94 · 100% linen"
                  />
                </label>
                <div className="flex flex-wrap gap-4 pt-1">
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      disabled={!hasPermission(authUser, 'manage_products')}
                      checked={Boolean(editingProduct.active)}
                      onChange={(e) =>
                        setEditingProduct((prev) =>
                          prev ? { ...prev, active: e.target.checked } : prev
                        )
                      }
                      className="accent-[#142B4E]"
                    />
                    <span>Published</span>
                  </label>
                  {(
                    [
                      ['is_featured', 'Featured'],
                      ['is_b2b_eligible', 'B2B eligible'],
                      ['is_outlet', 'Outlet'],
                      ['preorder_allowed', 'Preorder'],
                    ] as const
                  ).map(([key, label]) => (
                    <label key={key} className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        disabled={!hasPermission(authUser, 'manage_products')}
                        checked={Boolean(editingProduct[key])}
                        onChange={(e) =>
                          setEditingProduct((prev) =>
                            prev ? { ...prev, [key]: e.target.checked } : prev
                          )
                        }
                        className="accent-[#142B4E]"
                      />
                      <span>{label}</span>
                    </label>
                  ))}
                </div>
                <p className="text-[11px] text-neutral-500">
                  Unpublished shirts stay in admin and are hidden from the shop, search, and sitemap.
                </p>
              </div>
            )}
            {editProductTab === 'gallery' && (
            <div
              data-testid="edit-product-gallery-editor"
              className="border border-neutral-200 bg-[#F7F7F7] p-4 space-y-3 text-xs"
            >
              <div className="flex flex-wrap items-end justify-between gap-2">
                <div>
                  <div className="font-semibold uppercase tracking-wider text-[#142B4E]">
                    Product Gallery
                  </div>
                  <p className="text-[11px] text-neutral-500 mt-0.5 max-w-2xl">
                    Listing preview on the right. Slot cards on the left — drag images between
                    fixed slots to swap. Fabric files always pin to slot 5; video to slot 6.
                  </p>
                </div>
                {hasPermission(authUser, 'manage_products') && (
                  <button
                    type="button"
                    data-testid="admin-gallery-optimize-all"
                    disabled={imageOptimizeBusy || editGallerySlots.every((u) => !u || !imageStatusByUrl[u]?.needsOptimize)}
                    onClick={() =>
                      void handleOptimizeImages({
                        urls: editGallerySlots.filter((u) => u && imageStatusByUrl[u]?.needsOptimize),
                      })
                    }
                    className="px-2.5 py-1.5 border border-[#142B4E] text-[#142B4E] hover:bg-[#142B4E] hover:text-white text-[10px] uppercase tracking-wider cursor-pointer inline-flex items-center gap-1 disabled:opacity-40"
                  >
                    <Minimize2 className="w-3 h-3" />
                    {imageOptimizeBusy && !galleryOptimizeBusyUrl ? 'Optimizing…' : 'Compress gallery'}
                  </button>
                )}
              </div>

              {(() => {
                const listingIdx = resolveListingSlotIndex(
                  editGallerySlots,
                  editListingSlotIndex,
                  editingProduct.primary_image
                );
                const listingUrl = editGallerySlots[listingIdx] || '';
                const listingMeta = PRODUCT_GALLERY_SLOTS[listingIdx];
                return (
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
                    <div className="lg:col-span-5 space-y-2.5 max-h-[62vh] overflow-y-auto pr-1">
                      {PRODUCT_GALLERY_SLOTS.map((slot) => {
                        const idx = slot.index;
                        const slotUrl = editGallerySlots[idx] || '';
                        const slotVisible = editGalleryVisibility[idx] !== false;
                        const isListing =
                          Boolean(slotUrl) &&
                          !isProductVideoUrl(slotUrl) &&
                          listingIdx === idx;
                        const isDragOver = dragOverGalleryIdx === idx && dragGalleryIdx !== idx;
                        return (
                          <div
                            key={slot.id}
                            data-testid={`gallery-slot-${idx}`}
                            onDragOver={(e) => {
                              e.preventDefault();
                              if (dragGalleryIdx !== null && dragGalleryIdx !== idx) {
                                setDragOverGalleryIdx(idx);
                              }
                            }}
                            onDragLeave={() => {
                              if (dragOverGalleryIdx === idx) setDragOverGalleryIdx(null);
                            }}
                            onDrop={(e) => {
                              e.preventDefault();
                              const from =
                                dragGalleryIdx ?? Number(e.dataTransfer.getData('text/plain'));
                              if (Number.isFinite(from)) handleMoveGallerySlot(Number(from), idx);
                            }}
                            className={`bg-white border p-2.5 flex gap-2.5 transition-colors ${
                              isListing ? 'border-[#142B4E] border-2' : 'border-neutral-200'
                            } ${slotVisible ? '' : 'opacity-60'} ${
                              isDragOver ? 'ring-2 ring-[#142B4E] bg-[#F3F6FA]' : ''
                            }`}
                          >
                            <div
                              draggable={Boolean(slotUrl)}
                              onDragStart={(e) => {
                                if (!slotUrl) return;
                                setDragGalleryIdx(idx);
                                e.dataTransfer.setData('text/plain', String(idx));
                                e.dataTransfer.effectAllowed = 'move';
                              }}
                              onDragEnd={() => {
                                setDragGalleryIdx(null);
                                setDragOverGalleryIdx(null);
                              }}
                              className={`w-20 h-24 shrink-0 bg-[#ECECEC] border border-dashed border-neutral-300 overflow-hidden relative flex items-center justify-center ${
                                slotUrl ? 'cursor-grab active:cursor-grabbing' : ''
                              } ${dragGalleryIdx === idx ? 'opacity-40' : ''}`}
                            >
                              {slotUrl ? (
                                isProductVideoUrl(slotUrl) ? (
                                  <ProductGalleryMedia
                                    src={slotUrl}
                                    alt={slot.label}
                                    className="w-full h-full pointer-events-none"
                                    fitClassName="object-cover"
                                  />
                                ) : (
                                  <img
                                    src={slotUrl}
                                    alt={slot.label}
                                    referrerPolicy="no-referrer"
                                    className="w-full h-full object-cover pointer-events-none"
                                  />
                                )
                              ) : (
                                <span className="text-[8px] text-neutral-400 text-center px-1 uppercase tracking-wider">
                                  {slot.kind === 'video' ? 'Video' : 'Empty'}
                                </span>
                              )}
                              {isListing && (
                                <span className="absolute top-0.5 left-0.5 bg-[#142B4E] text-white text-[7px] uppercase px-1">
                                  List
                                </span>
                              )}
                            </div>
                            <div className="flex-1 min-w-0 space-y-1.5">
                              <div className="flex items-start justify-between gap-1">
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5">
                                    <span
                                      className={`px-1.5 py-0.5 text-[9px] uppercase tracking-wider font-semibold ${
                                        slot.kind === 'video'
                                          ? 'bg-[#4F8A47] text-white'
                                          : isListing
                                            ? 'bg-[#142B4E] text-white'
                                            : 'bg-neutral-100 text-[#142B4E]'
                                      }`}
                                    >
                                      {slot.kind === 'video' ? 'Video' : `#${idx + 1}`}
                                    </span>
                                    <span className="text-[11px] font-semibold text-[#1A1A1A] truncate">
                                      {slot.label}
                                    </span>
                                  </div>
                                  <div className="text-[9px] text-neutral-500 mt-0.5">{slot.hint}</div>
                                </div>
                                {slotUrl && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditGallerySlots((prev) => {
                                        const next = normalizeGallerySlots(prev);
                                        next[idx] = '';
                                        return next;
                                      });
                                      if (editListingSlotIndex === idx) {
                                        const nextSlots = normalizeGallerySlots(editGallerySlots);
                                        nextSlots[idx] = '';
                                        setEditListingSlotIndex(
                                          resolveListingSlotIndex(nextSlots, null, null)
                                        );
                                      }
                                    }}
                                    aria-label={`Clear ${slot.label}`}
                                    className="p-0.5 text-red-500 hover:text-red-700 cursor-pointer shrink-0"
                                  >
                                    <X className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                              <div className="flex flex-wrap gap-1">
                                <button
                                  type="button"
                                  onClick={() => setMediaPickerTarget({ type: 'gallery', index: idx })}
                                  className="px-2 py-1 border border-neutral-300 hover:border-[#142B4E] text-[#142B4E] text-[10px] cursor-pointer bg-[#FAFAFA]"
                                >
                                  {slot.kind === 'video' ? 'Choose video' : 'Choose image'}
                                </button>
                                <button
                                  type="button"
                                  disabled={idx === 0}
                                  onClick={() => handleMoveGallerySlot(idx, idx - 1)}
                                  className="px-2 py-1 border border-neutral-300 text-neutral-600 disabled:opacity-30 cursor-pointer text-[10px]"
                                >
                                  ←
                                </button>
                                <button
                                  type="button"
                                  disabled={idx === PRODUCT_GALLERY_SLOTS.length - 1}
                                  onClick={() => handleMoveGallerySlot(idx, idx + 1)}
                                  className="px-2 py-1 border border-neutral-300 text-neutral-600 disabled:opacity-30 cursor-pointer text-[10px]"
                                >
                                  →
                                </button>
                                {slotUrl && slot.kind !== 'video' && (
                                  <button
                                    type="button"
                                    onClick={() => setEditListingSlotIndex(idx)}
                                    className={`px-2 py-1 text-[9px] uppercase tracking-wider font-semibold cursor-pointer ${
                                      isListing
                                        ? 'bg-[#142B4E] text-white'
                                        : 'border border-neutral-300 text-neutral-600'
                                    }`}
                                  >
                                    {isListing ? 'Listing' : 'Use as listing'}
                                  </button>
                                )}
                                {slotUrl &&
                                  slot.kind !== 'video' &&
                                  imageStatusByUrl[slotUrl]?.needsOptimize &&
                                  hasPermission(authUser, 'manage_products') && (
                                    <button
                                      type="button"
                                      data-testid={`gallery-optimize-slot-${idx}`}
                                      disabled={imageOptimizeBusy}
                                      onClick={() =>
                                        void handleOptimizeImages({
                                          urls: [slotUrl],
                                          busyUrl: slotUrl,
                                        })
                                      }
                                      className="px-2 py-1 border border-[#142B4E] text-[#142B4E] text-[9px] uppercase tracking-wider font-semibold cursor-pointer disabled:opacity-40"
                                    >
                                      {galleryOptimizeBusyUrl === slotUrl ? 'Optimizing…' : 'Optimize'}
                                    </button>
                                  )}
                              </div>
                              <label className="flex items-center gap-1.5 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={slotVisible}
                                  onChange={(e) => {
                                    const checked = e.target.checked;
                                    setEditGalleryVisibility((prev) => {
                                      const next = normalizeGalleryVisibility(prev);
                                      next[idx] = checked;
                                      return next;
                                    });
                                  }}
                                  className="accent-[#142B4E]"
                                />
                                <span className="text-[9px] text-neutral-600">Show on product page</span>
                              </label>
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    <div className="lg:col-span-7 lg:sticky lg:top-0">
                      <div className="bg-white border border-neutral-200 p-3 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <div>
                            <div className="text-[10px] uppercase tracking-wider text-neutral-500 font-semibold">
                              Listing preview
                            </div>
                            <div className="text-[12px] font-semibold text-[#142B4E]">
                              {listingMeta?.label || 'Main image'}
                            </div>
                          </div>
                          <span className="px-2 py-0.5 bg-[#142B4E] text-white text-[9px] uppercase tracking-wider">
                            Catalog card
                          </span>
                        </div>
                        <div className="relative aspect-[3/4] max-h-[56vh] w-full bg-[#ECECEC] overflow-hidden border border-neutral-200">
                          {listingUrl && !isProductVideoUrl(listingUrl) ? (
                            <img
                              src={listingUrl}
                              alt="Listing preview"
                              referrerPolicy="no-referrer"
                              className="absolute inset-0 w-full h-full object-cover"
                            />
                          ) : listingUrl && isProductVideoUrl(listingUrl) ? (
                            <ProductGalleryMedia
                              src={listingUrl}
                              alt="Listing preview"
                              className="absolute inset-0 w-full h-full"
                              fitClassName="object-cover"
                            />
                          ) : (
                            <div className="absolute inset-0 flex flex-col items-center justify-center text-neutral-400 gap-1">
                              <ImageIcon className="w-8 h-8 opacity-40" />
                              <span className="text-[11px] uppercase tracking-wider">No listing image</span>
                            </div>
                          )}
                        </div>
                        <p className="text-[10px] text-neutral-500 leading-relaxed">
                          This large preview is the catalog / hover card image. Use “Use as listing”
                          on any shirt slot (not fabric or video) to change it.
                        </p>
                      </div>
                    </div>
                  </div>
                );
              })()}
            </div>
            )}

            {editProductTab === 'categories' && (
            <>
            {/* Multi-Category Assignment (Parent & Child Categories) */}
            <div className="border border-neutral-200 p-3.5 bg-[#FAFAFA] space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold uppercase tracking-wider text-[#142B4E]">
                  Assigned Categories (Multiple Parent & Child Supported)
                </span>
                <span className="font-mono-tabular text-[11px] text-neutral-500">
                  Selected: {(editingProduct.category_slugs || [editingProduct.category_slug]).join(', ')}
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2 max-h-40 overflow-y-auto pt-1">
                {(() => {
                  const usableCats = categories.filter((c) => c.slug !== 'all' && c.slug !== 'b2b');
                  const parents = usableCats.filter((c) => !c.parent_id);
                  const ordered: Array<{ slug: string; label: string; isChild: boolean }> = [];
                  parents.forEach((par) => {
                    ordered.push({ slug: par.slug, label: par.name_en, isChild: false });
                    usableCats
                      .filter((ch) => ch.parent_id === par.id)
                      .forEach((ch) =>
                        ordered.push({ slug: ch.slug, label: `↳ ${ch.name_en}`, isChild: true })
                      );
                  });
                  usableCats
                    .filter((c) => !ordered.some((o) => o.slug === c.slug))
                    .forEach((c) => ordered.push({ slug: c.slug, label: c.name_en, isChild: Boolean(c.parent_id) }));
                  const fallbackSlugs =
                    ordered.length > 0
                      ? ordered
                      : ['linen', 'business', 'oxford', 'flannel', 'stretch'].map((s) => ({
                          slug: s,
                          label: s.toUpperCase(),
                          isChild: false,
                        }));
                  const selectedList =
                    editingProduct.category_slugs && editingProduct.category_slugs.length > 0
                      ? editingProduct.category_slugs
                      : [editingProduct.category_slug];
                  return fallbackSlugs.map((item) => {
                    const checked = selectedList.includes(item.slug);
                    return (
                      <label
                        key={item.slug}
                        className={`flex items-center gap-1.5 px-2 py-1.5 border cursor-pointer ${
                          checked
                            ? 'bg-[#142B4E] text-white border-[#142B4E]'
                            : 'bg-white text-neutral-700 border-neutral-300'
                        } ${item.isChild ? 'pl-3' : 'font-medium'}`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            const next = e.target.checked
                              ? Array.from(new Set([...selectedList, item.slug]))
                              : selectedList.filter((s) => s !== item.slug);
                            const safeNext = next.length > 0 ? next : [item.slug];
                            setEditingProduct((prev) =>
                              prev
                                ? {
                                    ...prev,
                                    category_slug: safeNext[0],
                                    category_slugs: safeNext,
                                  }
                                : prev
                            );
                          }}
                          className="accent-white"
                        />
                        <span className="truncate">{item.label}</span>
                      </label>
                    );
                  });
                })()}
              </div>
            </div>
            </>
            )}

            {editProductTab === 'variants' && (
            <>
            {/* Per-Product Variations: Body Fits, Custom Fits & Sizes */}
            <div
              data-testid="edit-product-variations-section"
              className="border border-neutral-200 p-4 bg-[#FAFAFA] space-y-3 text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-semibold uppercase tracking-wider text-[#142B4E]">
                    Product Variations · Body Fits & Sizes ({(editingProduct.variants || []).length})
                  </span>
                  <div className="text-[11px] text-neutral-500 mt-0.5">
                    Add custom body fits or sizes directly for this product, or adjust individual SKU pricing and stock.
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const existing = editingProduct.variants || [];
                    const baseEnPrice = editingProduct.localizations?.en?.price ?? null;
                    const baseNoPrice = editingProduct.localizations?.no?.price ?? null;
                    const baseItPrice = editingProduct.localizations?.it?.price ?? null;
                    const baseVnPrice = editingProduct.localizations?.vn?.price ?? null;
                    const nextVars = [...existing];
                    for (const fitVal of editVarSelectedFits) {
                      for (const szVal of editVarSelectedSizes) {
                        const dup = nextVars.some(
                          (v) =>
                            v.fit.toLowerCase() === fitVal.toLowerCase() &&
                            v.size_label.toLowerCase() === szVal.toLowerCase()
                        );
                        if (!dup) {
                          const fitSlug = fitVal
                            .replace(/[^a-z0-9]/gi, '')
                            .slice(0, 4)
                            .toUpperCase();
                          const szSlug = szVal
                            .split('/')[0]
                            .trim()
                            .replace(/[^a-z0-9]/gi, '')
                            .toUpperCase();
                          nextVars.push({
                            product_id: editingProduct.id,
                            fit: fitVal,
                            size_label: szVal,
                            sku_variant: `${editingProduct.sku}-${fitSlug}-${szSlug || 'VAR'}`,
                            price_en: baseEnPrice,
                            price_no: baseNoPrice,
                            price_it: baseItPrice,
                            price_vn: baseVnPrice,
                            stock_en: 10,
                            stock_no: 10,
                            stock_it: 10,
                            stock_vn: 10,
                            active: true,
                          });
                        }
                      }
                    }
                    setEditingProduct((prev) =>
                      prev ? { ...prev, variants: nextVars } : prev
                    );
                  }}
                  className="px-3 py-1.5 bg-[#142B4E] hover:bg-[#0f213d] text-white text-[11px] uppercase tracking-wider font-medium cursor-pointer"
                >
                  + Generate Selected Fit × Size Rows
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-white border border-neutral-200 p-3">
                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-neutral-600">
                    Fits for Generator
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {Array.from(
                      new Set([
                        ...ATTR_FIT_OPTIONS,
                        ...(editingProduct.variants || []).map((v) => v.fit),
                        ...editVarSelectedFits,
                      ])
                    ).map((fitVal) => {
                      const active = editVarSelectedFits.includes(fitVal);
                      return (
                        <button
                          key={fitVal}
                          type="button"
                          onClick={() =>
                            setEditVarSelectedFits((prev) =>
                              prev.includes(fitVal)
                                ? prev.filter((x) => x !== fitVal)
                                : [...prev, fitVal]
                            )
                          }
                          className={`px-2.5 py-1 border text-[11px] cursor-pointer ${
                            active
                              ? 'bg-[#142B4E] text-white border-[#142B4E]'
                              : 'bg-white text-neutral-700 border-neutral-300'
                          }`}
                        >
                          {fitVal}
                        </button>
                      );
                    })}
                  </div>
                  <div className="flex gap-1.5 pt-1">
                    <select
                      value=""
                      onChange={(e) => {
                        const clean = e.target.value.trim();
                        if (clean && !editVarSelectedFits.includes(clean)) {
                          setEditVarSelectedFits((prev) => [...prev, clean]);
                        }
                      }}
                      className="flex-1 px-2 py-1.5 border border-neutral-300 text-[11px] outline-none focus:border-[#142B4E] bg-white"
                    >
                      <option value="">Add fit from list…</option>
                      {ATTR_FIT_OPTIONS.map((fit) => (
                        <option key={fit} value={fit}>
                          {fit}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="flex gap-1.5">
                    <input
                      value={editVarFitInput}
                      onChange={(e) => setEditVarFitInput(e.target.value)}
                      placeholder="Custom body fit name…"
                      className="flex-1 px-2 py-1.5 border border-neutral-300 text-[11px] outline-none focus:border-[#142B4E]"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const clean = editVarFitInput.trim();
                        if (!clean) return;
                        setEditVarSelectedFits((prev) =>
                          prev.includes(clean) ? prev : [...prev, clean]
                        );
                        setEditVarFitInput('');
                      }}
                      className="px-2.5 py-1.5 border border-[#142B4E] text-[#142B4E] text-[10px] uppercase tracking-wider cursor-pointer"
                    >
                      Add
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-neutral-600">
                    Sizes for Generator
                  </div>
                  <div className="flex flex-wrap gap-1.5 max-h-20 overflow-y-auto">
                    {Array.from(
                      new Set([
                        ...ATTR_SIZE_OPTIONS,
                        ...(editingProduct.sizes || []),
                        ...(editingProduct.variants || []).map((v) => v.size_label),
                        ...editVarSelectedSizes,
                      ])
                    ).map((szVal) => {
                      const active = editVarSelectedSizes.includes(szVal);
                      return (
                        <button
                          key={szVal}
                          type="button"
                          onClick={() =>
                            setEditVarSelectedSizes((prev) =>
                              prev.includes(szVal)
                                ? prev.filter((x) => x !== szVal)
                                : [...prev, szVal]
                            )
                          }
                          className={`px-2 py-1 border font-mono-tabular text-[11px] cursor-pointer ${
                            active
                              ? 'bg-[#142B4E] text-white border-[#142B4E]'
                              : 'bg-white text-neutral-700 border-neutral-300'
                          }`}
                        >
                          {szVal}
                        </button>
                      );
                    })}
                  </div>
                  <div className="flex gap-1.5 pt-1">
                    <select
                      value=""
                      onChange={(e) => {
                        const clean = e.target.value.trim();
                        if (clean && !editVarSelectedSizes.includes(clean)) {
                          setEditVarSelectedSizes((prev) => [...prev, clean]);
                        }
                      }}
                      className="flex-1 px-2 py-1.5 border border-neutral-300 text-[11px] outline-none focus:border-[#142B4E] bg-white font-mono-tabular"
                    >
                      <option value="">Add size from list…</option>
                      {ATTR_SIZE_OPTIONS.map((sz) => (
                        <option key={sz} value={sz}>
                          {sz}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="flex gap-1.5">
                    <input
                      value={editVarSizeInput}
                      onChange={(e) => setEditVarSizeInput(e.target.value)}
                      placeholder="Custom size (e.g. 47 / 5XL)…"
                      className="flex-1 px-2 py-1.5 border border-neutral-300 text-[11px] outline-none focus:border-[#142B4E] font-mono-tabular"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const clean = editVarSizeInput.trim();
                        if (!clean) return;
                        setEditVarSelectedSizes((prev) =>
                          prev.includes(clean) ? prev : [...prev, clean]
                        );
                        setEditVarSizeInput('');
                      }}
                      className="px-2.5 py-1.5 border border-[#142B4E] text-[#142B4E] text-[10px] uppercase tracking-wider cursor-pointer"
                    >
                      Add
                    </button>
                  </div>
                </div>
              </div>

              {(editingProduct.variants || []).length > 0 && (
                <div className="border border-neutral-200 bg-white overflow-x-auto max-h-56 overflow-y-auto">
                  <table className="w-full text-[11px] text-left">
                    <thead className="bg-[#F7F7F7] border-b border-neutral-200 text-neutral-600 uppercase sticky top-0">
                      <tr>
                        <th className="p-2">Fit</th>
                        <th className="p-2">Size</th>
                        <th className="p-2">Variant SKU</th>
                        <th className="p-2">EN Price</th>
                        <th className="p-2">EN Stock</th>
                        <th className="p-2">Active</th>
                        <th className="p-2 text-right">Remove</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-neutral-100">
                      {(editingProduct.variants || []).map((v, idx) => {
                        const fitChoices = Array.from(
                          new Set([...ATTR_FIT_OPTIONS, v.fit].filter(Boolean))
                        );
                        const sizeChoices = Array.from(
                          new Set([...ATTR_SIZE_OPTIONS, v.size_label].filter(Boolean))
                        );
                        return (
                        <tr key={`${v.fit}-${v.size_label}-${idx}`}>
                          <td className="p-1.5">
                            <select
                              value={v.fit}
                              onChange={(e) =>
                                setEditingProduct((prev) => {
                                  if (!prev) return prev;
                                  const next = [...(prev.variants || [])];
                                  next[idx] = { ...next[idx], fit: e.target.value };
                                  return { ...prev, variants: next };
                                })
                              }
                              className="w-36 px-1.5 py-1 border border-neutral-200 bg-white"
                            >
                              {fitChoices.map((fit) => (
                                <option key={fit} value={fit}>
                                  {fit}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="p-1.5">
                            <select
                              value={v.size_label}
                              onChange={(e) =>
                                setEditingProduct((prev) => {
                                  if (!prev) return prev;
                                  const next = [...(prev.variants || [])];
                                  next[idx] = { ...next[idx], size_label: e.target.value };
                                  return { ...prev, variants: next };
                                })
                              }
                              className="w-28 px-1.5 py-1 border border-neutral-200 font-mono-tabular bg-white"
                            >
                              {sizeChoices.map((sz) => (
                                <option key={sz} value={sz}>
                                  {sz}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="p-1.5">
                            <input
                              value={v.sku_variant}
                              onChange={(e) =>
                                setEditingProduct((prev) => {
                                  if (!prev) return prev;
                                  const next = [...(prev.variants || [])];
                                  next[idx] = { ...next[idx], sku_variant: e.target.value };
                                  return { ...prev, variants: next };
                                })
                              }
                              className="w-32 px-1.5 py-1 border border-neutral-200 font-mono-tabular bg-white"
                            />
                          </td>
                          <td className="p-1.5">
                            <input
                              type="number"
                              step="any"
                              value={v.price_en ?? ''}
                              placeholder="Base"
                              onChange={(e) =>
                                setEditingProduct((prev) => {
                                  if (!prev) return prev;
                                  const next = [...(prev.variants || [])];
                                  next[idx] = {
                                    ...next[idx],
                                    price_en: e.target.value === '' ? null : Number(e.target.value),
                                  };
                                  return { ...prev, variants: next };
                                })
                              }
                              className="w-16 px-1.5 py-1 border border-neutral-200 font-mono-tabular bg-white"
                            />
                          </td>
                          <td className="p-1.5">
                            <input
                              type="number"
                              value={v.stock_en}
                              onChange={(e) =>
                                setEditingProduct((prev) => {
                                  if (!prev) return prev;
                                  const next = [...(prev.variants || [])];
                                  next[idx] = { ...next[idx], stock_en: Number(e.target.value) };
                                  return { ...prev, variants: next };
                                })
                              }
                              className="w-14 px-1.5 py-1 border border-neutral-200 font-mono-tabular bg-white"
                            />
                          </td>
                          <td className="p-1.5 text-center">
                            <input
                              type="checkbox"
                              checked={v.active !== false}
                              onChange={(e) =>
                                setEditingProduct((prev) => {
                                  if (!prev) return prev;
                                  const next = [...(prev.variants || [])];
                                  next[idx] = { ...next[idx], active: e.target.checked };
                                  return { ...prev, variants: next };
                                })
                              }
                            />
                          </td>
                          <td className="p-1.5 text-right">
                            <button
                              type="button"
                              onClick={() =>
                                setEditingProduct((prev) =>
                                  prev
                                    ? {
                                        ...prev,
                                        variants: (prev.variants || []).filter((_, j) => j !== idx),
                                      }
                                    : prev
                                )
                              }
                              aria-label={`Remove variation ${v.fit} ${v.size_label}`}
                              className="text-red-600 hover:underline cursor-pointer"
                            >
                              Remove
                            </button>
                          </td>
                        </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
            </>
            )}

            {editProductTab === 'regions' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              {(['en', 'no', 'it', 'vn'] as const).map((rc) => {
                const loc = editingProduct.localizations?.[rc];
                if (!loc) return null;
                return (
                  <div key={rc} className="border border-neutral-200 p-4 space-y-2.5 bg-[#FAFAFA]">
                    <div className="font-semibold uppercase text-[#142B4E]">
                      Region: {rc.toUpperCase()} ({loc.warehouse_location})
                    </div>
                    <label className="block space-y-0.5">
                      <span className="flex items-center justify-between gap-2">
                        <span className="text-[10px] uppercase tracking-wider text-neutral-500">
                          Title ({rc.toUpperCase()})
                        </span>
                        {hasPermission(authUser, 'manage_products') && (
                          <button
                            type="button"
                            disabled={Boolean(copyAiBusyKey)}
                            onClick={() => void handleGenerateProductCopy(rc, 'title')}
                            className="inline-flex items-center gap-1 px-2 py-0.5 border border-[#142B4E] text-[#142B4E] hover:bg-[#142B4E] hover:text-white text-[10px] uppercase tracking-wider font-semibold cursor-pointer disabled:opacity-50"
                          >
                            {copyAiBusyKey === `${rc}:title` ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <Sparkles className="w-3 h-3" />
                            )}
                            {copyAiBusyKey === `${rc}:title` ? 'Generating…' : 'AI'}
                          </button>
                        )}
                      </span>
                      <input
                        disabled={!hasPermission(authUser, 'manage_products')}
                        value={loc.title}
                        onChange={(e) =>
                          setEditingProduct((prev) =>
                            prev && prev.localizations
                              ? {
                                  ...prev,
                                  title: rc === 'en' ? e.target.value : prev.title,
                                  localizations: {
                                    ...prev.localizations,
                                    [rc]: { ...loc, title: e.target.value },
                                  },
                                }
                              : prev
                          )
                        }
                        className="w-full px-2.5 py-1.5 border border-neutral-300 bg-white"
                        placeholder="Localized title"
                      />
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[10px] text-neutral-500">Regional Price</label>
                        <input
                          type="number"
                          disabled={!hasPermission(authUser, 'manage_pricing')}
                          value={loc.price}
                          onChange={(e) =>
                            setEditingProduct((prev) =>
                              prev && prev.localizations
                                ? {
                                    ...prev,
                                    localizations: {
                                      ...prev.localizations,
                                      [rc]: { ...loc, price: Number(e.target.value) },
                                    },
                                  }
                                : prev
                            )
                          }
                          className="w-full px-2.5 py-1.5 border border-neutral-300 bg-white font-mono-tabular disabled:bg-neutral-100"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] text-neutral-500">Warehouse Stock</label>
                        <input
                          type="number"
                          disabled={!hasPermission(authUser, 'manage_inventory')}
                          value={loc.stock_qty}
                          onChange={(e) =>
                            setEditingProduct((prev) =>
                              prev && prev.localizations
                                ? {
                                    ...prev,
                                    localizations: {
                                      ...prev.localizations,
                                      [rc]: { ...loc, stock_qty: Number(e.target.value) },
                                    },
                                  }
                                : prev
                            )
                          }
                          className="w-full px-2.5 py-1.5 border border-neutral-300 bg-white font-mono-tabular disabled:bg-neutral-100"
                        />
                      </div>
                    </div>

                    {/* Per-Region Product SEO Fields */}
                    <div className="pt-3 mt-1 border-t border-neutral-200 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="text-[10px] font-semibold uppercase tracking-wider text-[#142B4E]">
                          SEO · {rc.toUpperCase()}
                        </div>
                        {hasPermission(authUser, 'manage_products') && (
                          <button
                            type="button"
                            disabled={Boolean(copyAiBusyKey)}
                            onClick={() => void handleGenerateProductCopy(rc, 'seo')}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 border border-[#142B4E] text-[#142B4E] hover:bg-[#142B4E] hover:text-white text-[10px] uppercase tracking-wider font-semibold cursor-pointer disabled:opacity-50"
                          >
                            {copyAiBusyKey === `${rc}:seo` ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <Sparkles className="w-3 h-3" />
                            )}
                            {copyAiBusyKey === `${rc}:seo` ? 'Generating…' : 'AI generate SEO'}
                          </button>
                        )}
                      </div>
                      <p className="text-[10px] text-neutral-500">
                        These fields go into the browser title and search tags. They are not shown as
                        the product description on the page.
                      </p>
                      <label className="block space-y-0.5">
                        <span className="flex items-center justify-between gap-2">
                          <span className="text-[9px] uppercase tracking-wider text-neutral-500">
                            Meta title
                          </span>
                          {hasPermission(authUser, 'manage_products') && (
                            <button
                              type="button"
                              disabled={Boolean(copyAiBusyKey)}
                              onClick={() => void handleGenerateProductCopy(rc, 'seo_title')}
                              className="inline-flex items-center gap-1 px-2 py-0.5 border border-[#142B4E] text-[#142B4E] hover:bg-[#142B4E] hover:text-white text-[10px] uppercase tracking-wider font-semibold cursor-pointer disabled:opacity-50"
                            >
                              {copyAiBusyKey === `${rc}:seo_title` ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <Sparkles className="w-3 h-3" />
                              )}
                              {copyAiBusyKey === `${rc}:seo_title` ? 'Generating…' : 'AI'}
                            </button>
                          )}
                        </span>
                        <input
                          disabled={!hasPermission(authUser, 'manage_products')}
                          value={loc.seo_title || ''}
                          onChange={(e) =>
                            setEditingProduct((prev) =>
                              prev && prev.localizations
                                ? {
                                    ...prev,
                                    localizations: {
                                      ...prev.localizations,
                                      [rc]: { ...loc, seo_title: e.target.value },
                                    },
                                  }
                                : prev
                            )
                          }
                          placeholder="SEO title (≈ 50–60 chars)"
                          className="w-full px-2.5 py-1.5 border border-neutral-300 bg-white text-[11px]"
                        />
                      </label>
                      <label className="block space-y-0.5">
                        <span className="flex items-center justify-between gap-2">
                          <span className="text-[9px] uppercase tracking-wider text-neutral-500">
                            Meta description
                          </span>
                          {hasPermission(authUser, 'manage_products') && (
                            <button
                              type="button"
                              disabled={Boolean(copyAiBusyKey)}
                              onClick={() => void handleGenerateProductCopy(rc, 'seo_description')}
                              className="inline-flex items-center gap-1 px-2 py-0.5 border border-[#142B4E] text-[#142B4E] hover:bg-[#142B4E] hover:text-white text-[10px] uppercase tracking-wider font-semibold cursor-pointer disabled:opacity-50"
                            >
                              {copyAiBusyKey === `${rc}:seo_description` ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <Sparkles className="w-3 h-3" />
                              )}
                              {copyAiBusyKey === `${rc}:seo_description` ? 'Generating…' : 'AI'}
                            </button>
                          )}
                        </span>
                        <textarea
                          rows={3}
                          disabled={!hasPermission(authUser, 'manage_products')}
                          value={loc.seo_description || ''}
                          onChange={(e) =>
                            setEditingProduct((prev) =>
                              prev && prev.localizations
                                ? {
                                    ...prev,
                                    localizations: {
                                      ...prev.localizations,
                                      [rc]: { ...loc, seo_description: e.target.value },
                                    },
                                  }
                                : prev
                            )
                          }
                          placeholder="Meta description (120–160 chars)"
                          className="w-full px-2.5 py-1.5 border border-neutral-300 bg-white text-[11px]"
                        />
                      </label>
                      <label className="block space-y-0.5">
                        <span className="flex items-center justify-between gap-2">
                          <span className="text-[9px] uppercase tracking-wider text-neutral-500">
                            Keywords
                          </span>
                          {hasPermission(authUser, 'manage_products') && (
                            <button
                              type="button"
                              disabled={Boolean(copyAiBusyKey)}
                              onClick={() => void handleGenerateProductCopy(rc, 'seo_keywords')}
                              className="inline-flex items-center gap-1 px-2 py-0.5 border border-[#142B4E] text-[#142B4E] hover:bg-[#142B4E] hover:text-white text-[10px] uppercase tracking-wider font-semibold cursor-pointer disabled:opacity-50"
                            >
                              {copyAiBusyKey === `${rc}:seo_keywords` ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <Sparkles className="w-3 h-3" />
                              )}
                              {copyAiBusyKey === `${rc}:seo_keywords` ? 'Generating…' : 'AI'}
                            </button>
                          )}
                        </span>
                        <input
                          disabled={!hasPermission(authUser, 'manage_products')}
                          value={loc.seo_keywords || ''}
                          onChange={(e) =>
                            setEditingProduct((prev) =>
                              prev && prev.localizations
                                ? {
                                    ...prev,
                                    localizations: {
                                      ...prev.localizations,
                                      [rc]: { ...loc, seo_keywords: e.target.value },
                                    },
                                  }
                                : prev
                            )
                          }
                          placeholder="Italian linen shirt, Oslo dress shirt, …"
                          className="w-full px-2.5 py-1.5 border border-neutral-300 bg-white text-[11px]"
                        />
                      </label>
                    </div>
                  </div>
                );
              })}
            </div>
            )}

            {editProductTab === 'report' && (
              <div className="border border-neutral-200 bg-[#FAFAFA] p-4 space-y-4 text-xs">
                {(() => {
                  const badge = resolvePerfBadge(editingProduct.sku);
                  const sales = skuSalesRank.get(String(editingProduct.sku).toUpperCase());
                  const locs = editingProduct.localizations;
                  return (
                    <>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold uppercase tracking-wider text-[#142B4E]">
                          Product performance
                        </span>
                        {badge ? (
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 text-[10px] uppercase tracking-wider font-semibold ${
                              badge.tone === 'star'
                                ? 'bg-[#FFCC00] text-[#142B4E]'
                                : badge.tone === 'top'
                                  ? 'bg-[#142B4E] text-white'
                                  : 'bg-emerald-100 text-emerald-800'
                            }`}
                          >
                            <Star className="w-3 h-3" />
                            {badge.label}
                          </span>
                        ) : (
                          <span className="text-neutral-500">No sales rank yet</span>
                        )}
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                        <div className="bg-white border border-neutral-200 p-3">
                          <div className="text-[10px] uppercase text-neutral-500">Units sold</div>
                          <div className="font-mono-tabular text-lg font-semibold text-[#142B4E]">
                            {sales?.units ?? 0}
                          </div>
                        </div>
                        <div className="bg-white border border-neutral-200 p-3">
                          <div className="text-[10px] uppercase text-neutral-500">Revenue (mixed)</div>
                          <div className="font-mono-tabular text-lg font-semibold">
                            {Math.round(sales?.revenue || 0).toLocaleString()}
                          </div>
                        </div>
                        <div className="bg-white border border-neutral-200 p-3">
                          <div className="text-[10px] uppercase text-neutral-500">Variants</div>
                          <div className="font-mono-tabular text-lg font-semibold">
                            {(editingProduct.variants || []).length}
                          </div>
                        </div>
                        <div className="bg-white border border-neutral-200 p-3">
                          <div className="text-[10px] uppercase text-neutral-500">Rank</div>
                          <div className="font-mono-tabular text-lg font-semibold">
                            {sales?.rank ? `#${sales.rank}` : '—'}
                          </div>
                        </div>
                      </div>
                      <div className="bg-white border border-neutral-200 overflow-hidden">
                        <div className="px-3 py-2 border-b border-neutral-200 font-semibold uppercase tracking-wider text-[#142B4E]">
                          Stock by region
                        </div>
                        <table className="w-full text-left">
                          <thead className="bg-[#F7F7F7] text-[10px] uppercase text-neutral-500">
                            <tr>
                              <th className="p-2">Region</th>
                              <th className="p-2">Price</th>
                              <th className="p-2">Stock</th>
                              <th className="p-2">Warehouse</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-neutral-100">
                            {(['en', 'no', 'it', 'vn'] as const).map((rc) => {
                              const loc = locs?.[rc];
                              if (!loc) return null;
                              return (
                                <tr key={rc}>
                                  <td className="p-2 uppercase font-medium">{rc}</td>
                                  <td className="p-2 font-mono-tabular">
                                    {formatRegionalPrice(loc.price, rc)}
                                  </td>
                                  <td className="p-2 font-mono-tabular">{loc.stock_qty}</td>
                                  <td className="p-2 text-neutral-600">{loc.warehouse_location}</td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                      <div className="text-[11px] text-neutral-500 leading-relaxed">
                        Categories:{' '}
                        {(editingProduct.category_slugs || [editingProduct.category_slug]).join(', ')}
                        . Fabric: {editingProduct.fabric_spec || '—'}.
                      </div>
                    </>
                  );
                })()}
              </div>
            )}
            </div>

            <div className="shrink-0 flex justify-end gap-3 px-6 py-3 border-t border-black/10 bg-white">
              <button
                type="button"
                onClick={() => setEditingProduct(null)}
                className="px-4 py-2 border border-neutral-300 text-xs cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={editProductSaving}
                onClick={() => void handleSaveProductEdit()}
                className="px-5 py-2 bg-[#142B4E] text-white text-xs uppercase tracking-wider font-medium cursor-pointer disabled:opacity-60"
              >
                {editProductSaving ? 'Saving…' : 'Save Changes'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MEDIA PICKER MODAL FOR PRODUCTS & TAILORING SKETCHES */}
      {mediaPickerTarget && authToken && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4">
          {/* Backdrop stays visual only — outside click does NOT close the picker */}
          <div className="fixed inset-0 bg-black/60" aria-hidden="true" />
          <div
            role="dialog"
            aria-modal="true"
            className="relative w-full max-w-5xl bg-white border border-black/20 shadow-2xl flex flex-col max-h-[90vh] overflow-hidden"
          >
            <div className="flex items-center justify-between border-b border-black/10 px-5 py-3.5 shrink-0">
              <h3 className="text-sm font-semibold uppercase tracking-wider">
                Select{' '}
                {mediaPickerTarget === 'tailoring'
                  ? 'Tailoring Measurement Sketch'
                  : mediaPickerTarget === 'menu'
                  ? 'Mega-Dropdown Menu Card'
                  : mediaPickerTarget === 'hero'
                  ? 'Hero Banner'
                  : mediaPickerTarget === 'primary'
                  ? 'Primary'
                  : typeof mediaPickerTarget === 'object' && mediaPickerTarget?.type === 'gallery'
                  ? `Gallery Slot #${mediaPickerTarget.index + 1}`
                  : 'Secondary'}{' '}
                Image from Media Library
              </h3>
              <button
                type="button"
                onClick={() => {
                  setMediaPickerTarget(null);
                  mediaPickerCbRef.current = null;
                  setMediaPickerPreview(null);
                }}
                className="p-1 text-neutral-500 hover:text-black cursor-pointer"
                aria-label="Close media picker"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4">
              <MediaLibraryPanel
                authToken={authToken}
                media={media}
                products={products}
                pickerMode
                showStickyBar={false}
                selectedAssetId={mediaPickerPreview?.id ?? null}
                onSelectedAssetChange={setMediaPickerPreview}
                onRefresh={loadAdminData}
                onSelectMedia={(asset) => {
                  const apply = (url: string) => {
                    if (
                      mediaPickerTarget === 'tailoring' ||
                      mediaPickerTarget === 'menu' ||
                      mediaPickerTarget === 'hero'
                    ) {
                      mediaPickerCbRef.current?.(url);
                    } else if (
                      typeof mediaPickerTarget === 'object' &&
                      mediaPickerTarget?.type === 'gallery'
                    ) {
                      const targetIdx = mediaPickerTarget.index;
                      if (creatingProduct) {
                        setNewGallerySlots((prev) => assignGallerySlotUrl(prev, targetIdx, url));
                        if (targetIdx === 0 && !isFabricCloseupUrl(url) && !isProductVideoUrl(url)) {
                          setNewPrimaryImg(url);
                        }
                      } else {
                        setEditGallerySlots((prev) => assignGallerySlotUrl(prev, targetIdx, url));
                        if (
                          targetIdx === 0 &&
                          editingProduct &&
                          !isFabricCloseupUrl(url) &&
                          !isProductVideoUrl(url)
                        ) {
                          setEditingProduct((prev) =>
                            prev ? { ...prev, primary_image: url } : prev
                          );
                        }
                      }
                    } else if (editingProduct) {
                      setEditingProduct((prev) =>
                        prev
                          ? {
                              ...prev,
                              primary_image:
                                mediaPickerTarget === 'primary' ? url : prev.primary_image,
                              secondary_image:
                                mediaPickerTarget === 'secondary' ? url : prev.secondary_image,
                            }
                          : prev
                      );
                    } else if (creatingProduct) {
                      setNewPrimaryImg(url);
                      setNewGallerySlots((prev) => {
                        const next = normalizeGallerySlots(prev);
                        next[0] = url;
                        return next;
                      });
                    }
                  };
                  apply(asset.url);
                  mediaPickerCbRef.current = null;
                  setMediaPickerPreview(null);
                  setMediaPickerTarget(null);
                }}
              />
            </div>

            <div className="shrink-0 border-t border-neutral-200 px-5 py-3.5 bg-white flex flex-wrap items-center justify-between gap-3">
              {mediaPickerPreview ? (
                <>
                  <div className="flex items-center gap-3 min-w-0">
                    {String(mediaPickerPreview.mime_type || '').startsWith('video/') ||
                    isProductVideoUrl(mediaPickerPreview.url) ? (
                      <video
                        src={mediaPickerPreview.url}
                        muted
                        playsInline
                        preload="metadata"
                        className="w-11 h-11 object-cover border border-neutral-200 bg-[#F4F4F4] shrink-0 pointer-events-none"
                      />
                    ) : (
                      <img
                        src={mediaPickerPreview.url}
                        alt={mediaPickerPreview.alt_text || mediaPickerPreview.original_name}
                        referrerPolicy="no-referrer"
                        className="w-11 h-11 object-cover border border-neutral-200 bg-[#F4F4F4] shrink-0"
                      />
                    )}
                    <div className="min-w-0 text-xs">
                      <div className="font-semibold text-[#142B4E] truncate max-w-[260px] sm:max-w-md">
                        {mediaPickerPreview.original_name}
                      </div>
                      <div className="text-[11px] font-mono-tabular text-neutral-500 truncate max-w-[260px] sm:max-w-md">
                        {mediaPickerPreview.url}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    data-testid="media-picker-choose-btn"
                    onClick={() => {
                      const asset = mediaPickerPreview;
                      if (!asset) return;
                      if (
                        mediaPickerTarget === 'tailoring' ||
                        mediaPickerTarget === 'menu' ||
                        mediaPickerTarget === 'hero'
                      ) {
                        mediaPickerCbRef.current?.(asset.url);
                      } else if (
                        typeof mediaPickerTarget === 'object' &&
                        mediaPickerTarget?.type === 'gallery'
                      ) {
                        const targetIdx = mediaPickerTarget.index;
                        if (creatingProduct) {
                          setNewGallerySlots((prev) =>
                            assignGallerySlotUrl(prev, targetIdx, asset.url)
                          );
                          if (
                            targetIdx === 0 &&
                            !isFabricCloseupUrl(asset.url) &&
                            !isProductVideoUrl(asset.url)
                          ) {
                            setNewPrimaryImg(asset.url);
                          }
                        } else {
                          setEditGallerySlots((prev) =>
                            assignGallerySlotUrl(prev, targetIdx, asset.url)
                          );
                          if (
                            targetIdx === 0 &&
                            !isFabricCloseupUrl(asset.url) &&
                            !isProductVideoUrl(asset.url)
                          ) {
                            setEditingProduct((prev) =>
                              prev ? { ...prev, primary_image: asset.url } : prev
                            );
                          }
                        }
                      } else if (editingProduct) {
                        setEditingProduct((prev) =>
                          prev
                            ? {
                                ...prev,
                                primary_image:
                                  mediaPickerTarget === 'primary'
                                    ? asset.url
                                    : prev.primary_image,
                                secondary_image:
                                  mediaPickerTarget === 'secondary'
                                    ? asset.url
                                    : prev.secondary_image,
                              }
                            : prev
                        );
                      } else if (creatingProduct) {
                        setNewPrimaryImg(asset.url);
                        setNewGallerySlots((prev) => {
                          const next = normalizeGallerySlots(prev);
                          next[0] = asset.url;
                          return next;
                        });
                      }
                      mediaPickerCbRef.current = null;
                      setMediaPickerPreview(null);
                      setMediaPickerTarget(null);
                    }}
                    className="px-6 py-2.5 bg-[#142B4E] hover:bg-[#0f213d] text-white text-xs uppercase tracking-[0.16em] font-semibold inline-flex items-center gap-2 cursor-pointer"
                  >
                    <Check className="w-4 h-4" />
                    <span>Choose Media</span>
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
          </div>
        </div>
      )}

      {/* CREATE PRODUCT MODAL */}
      {creatingProduct && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4">
          <div className="fixed inset-0 bg-black/55" onClick={() => !newCreateBusy && setCreatingProduct(false)} />
          <form
            onSubmit={handleCreateProduct}
            className="relative w-full max-w-6xl max-h-[94vh] overflow-y-auto bg-white border border-black/15 shadow-2xl text-xs"
          >
            <div className="sticky top-0 z-10 border-b border-black/10 bg-white px-5 sm:px-6 pt-3 space-y-2">
              <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold uppercase tracking-wider text-[#142B4E]">
                  Add New Shirt
                </h2>
                <p className="text-[11px] text-neutral-500 mt-0.5">
                  Fits × sizes generate variants for all regions automatically.
                </p>
              </div>
              <button
                type="button"
                onClick={() => !newCreateBusy && setCreatingProduct(false)}
                className="p-1.5 text-neutral-500 hover:bg-neutral-100 cursor-pointer"
                aria-label="Close create product"
              >
                <X className="w-4 h-4" />
              </button>
              </div>
              <div className="flex flex-wrap gap-1">
                {(
                  [
                    ['details', 'Details'],
                    ['gallery', 'Gallery'],
                    ['attributes', 'Fit & Size'],
                  ] as Array<[CreateProductTab, string]>
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setCreateProductTab(id)}
                    className={`px-3 py-2 text-[11px] uppercase tracking-wider font-semibold border-b-2 cursor-pointer ${
                      createProductTab === id
                        ? 'border-[#142B4E] text-[#142B4E]'
                        : 'border-transparent text-neutral-500 hover:text-[#142B4E]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="px-5 sm:px-6 py-4 grid grid-cols-1 lg:grid-cols-12 gap-4">
              {/* Left: identity + prices + image */}
              <div
                className={`lg:col-span-5 space-y-3 ${
                  createProductTab === 'attributes' ? 'hidden' : ''
                }`}
              >
                <div
                  className={`space-y-3 ${createProductTab === 'gallery' ? 'hidden' : ''}`}
                >
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] text-neutral-600 mb-1">SKU *</label>
                    <input
                      required
                      placeholder="e.g. MN-L50"
                      value={newSku}
                      onChange={(e) => setNewSku(e.target.value)}
                      className="w-full px-3 py-2 border border-neutral-300 font-mono-tabular outline-none focus:border-[#142B4E]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-neutral-600 mb-1">Stock / Variant</label>
                    <input
                      type="number"
                      min={0}
                      value={newStockQty}
                      onChange={(e) => setNewStockQty(Math.max(0, Number(e.target.value) || 0))}
                      className="w-full px-3 py-2 border border-neutral-300 font-mono-tabular outline-none focus:border-[#142B4E]"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] text-neutral-600 mb-1">Title (EN) *</label>
                  <input
                    required
                    placeholder="e.g. White Signature Twill"
                    value={newTitleEn}
                    onChange={(e) => setNewTitleEn(e.target.value)}
                    className="w-full px-3 py-2 border border-neutral-300 outline-none focus:border-[#142B4E]"
                  />
                </div>

                <div>
                  <label className="block text-[11px] text-neutral-600 mb-1">Fabric Spec *</label>
                  <input
                    required
                    placeholder="100% Italian 2-Ply Cotton"
                    value={newFabric}
                    onChange={(e) => setNewFabric(e.target.value)}
                    className="w-full px-3 py-2 border border-neutral-300 outline-none focus:border-[#142B4E]"
                  />
                </div>

                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-neutral-600 mb-1.5">
                    Prices
                  </div>
                  <div className="grid grid-cols-4 gap-1.5">
                    <div>
                      <label className="text-[10px] text-neutral-500">USD</label>
                      <input
                        type="number"
                        value={newPriceEn}
                        onChange={(e) => setNewPriceEn(Number(e.target.value))}
                        className="w-full px-2 py-1.5 border border-neutral-300 font-mono-tabular outline-none focus:border-[#142B4E]"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] text-neutral-500">NOK</label>
                      <input
                        type="number"
                        value={newPriceNo}
                        onChange={(e) => setNewPriceNo(Number(e.target.value))}
                        className="w-full px-2 py-1.5 border border-neutral-300 font-mono-tabular outline-none focus:border-[#142B4E]"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] text-neutral-500">EUR</label>
                      <input
                        type="number"
                        value={newPriceIt}
                        onChange={(e) => setNewPriceIt(Number(e.target.value))}
                        className="w-full px-2 py-1.5 border border-neutral-300 font-mono-tabular outline-none focus:border-[#142B4E]"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] text-neutral-500">VND</label>
                      <input
                        type="number"
                        value={newPriceVn}
                        onChange={(e) => setNewPriceVn(Number(e.target.value))}
                        className="w-full px-2 py-1.5 border border-neutral-300 font-mono-tabular outline-none focus:border-[#142B4E]"
                      />
                    </div>
                  </div>
                </div>

                </div>
                <div
                  data-testid="create-product-gallery-editor"
                  className={`border border-neutral-200 bg-[#FAFAFA] p-3 space-y-2.5 ${
                    createProductTab === 'details' ? 'hidden' : ''
                  }`}
                >
                  <div>
                    <div className="font-semibold uppercase tracking-wider text-[#142B4E] text-[11px]">
                      Product Gallery — Fixed 6 Slots
                    </div>
                    <p className="text-[10px] text-neutral-500 mt-0.5">
                      1 Folded shirt (main) · 2 Ghost mannequin-front · 3 Sideway · 4 Shirt with model · 5
                      Fabric close up · 6 Short video clip. Empty slots stay in place (gray on storefront).
                      Listing defaults to the first shirt photo.
                    </p>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {PRODUCT_GALLERY_SLOTS.map((slot) => {
                      const idx = slot.index;
                      const slotUrl = newGallerySlots[idx] || '';
                      const isListing =
                        Boolean(slotUrl) &&
                        !isProductVideoUrl(slotUrl) &&
                        resolveListingSlotIndex(newGallerySlots, newListingSlotIndex, newPrimaryImg) ===
                          idx;
                      return (
                        <div
                          key={slot.id}
                          className={`bg-white border p-2 space-y-1 ${
                            isListing ? 'border-[#142B4E] border-2' : 'border-neutral-200'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span
                              className={`px-1.5 py-0.5 text-[9px] uppercase tracking-wider font-semibold ${
                                slot.kind === 'video'
                                  ? 'bg-[#4F8A47] text-white'
                                  : isListing
                                    ? 'bg-[#142B4E] text-white'
                                    : 'bg-neutral-100 text-[#142B4E]'
                              }`}
                            >
                              {slot.kind === 'video' ? 'Video' : `#${idx + 1}`}
                            </span>
                            {slotUrl && (
                              <button
                                type="button"
                                onClick={() => {
                                  setNewGallerySlots((prev) => {
                                    const next = normalizeGallerySlots(prev);
                                    next[idx] = '';
                                    return next;
                                  });
                                  if (newListingSlotIndex === idx) {
                                    const nextSlots = normalizeGallerySlots(newGallerySlots);
                                    nextSlots[idx] = '';
                                    const nextIdx = resolveListingSlotIndex(nextSlots, null, null);
                                    setNewListingSlotIndex(nextIdx);
                                    setNewPrimaryImg(nextSlots[nextIdx] || '');
                                  }
                                }}
                                className="p-0.5 text-red-500 hover:text-red-700 cursor-pointer"
                                aria-label={`Clear ${slot.label}`}
                              >
                                <X className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                          <div className="text-[10px] font-semibold text-[#1A1A1A] leading-snug">
                            {slot.label}
                          </div>
                          <div className="aspect-[4/5] w-full bg-[#F1F1F1] border border-dashed border-neutral-300 overflow-hidden flex items-center justify-center relative">
                            {slotUrl ? (
                              <ProductGalleryMedia
                                src={slotUrl}
                                alt={slot.label}
                                className="w-full h-full pointer-events-none"
                                fitClassName="object-cover"
                              />
                            ) : (
                              <span className="text-[9px] text-neutral-400 text-center px-1">
                                {slot.kind === 'video' ? 'No video' : 'No image'}
                              </span>
                            )}
                            {isListing && (
                              <span className="absolute top-1 left-1 bg-[#142B4E] text-white text-[8px] uppercase tracking-wider px-1.5 py-0.5">
                                Listing
                              </span>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => setMediaPickerTarget({ type: 'gallery', index: idx })}
                            className="w-full py-1.5 border border-neutral-300 hover:border-[#142B4E] text-[#142B4E] text-[10px] font-medium cursor-pointer bg-white"
                          >
                            {slot.kind === 'video' ? 'Choose Video' : 'Choose Image'}
                          </button>
                          {slotUrl && slot.kind !== 'video' && (
                            <button
                              type="button"
                              onClick={() => {
                                setNewListingSlotIndex(idx);
                                setNewPrimaryImg(slotUrl);
                              }}
                              className={`w-full py-1 text-[9px] uppercase tracking-wider font-semibold cursor-pointer ${
                                isListing
                                  ? 'bg-[#142B4E] text-white'
                                  : 'border border-neutral-300 text-neutral-600 hover:border-[#142B4E]'
                              }`}
                            >
                              {isListing ? 'Listing image' : 'Use as listing'}
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div
                  className={`px-3 py-2 bg-emerald-50 border border-emerald-200 text-[11px] text-emerald-800 ${
                    createProductTab === 'gallery' ? 'hidden' : ''
                  }`}
                >
                  Will create{' '}
                  <strong className="font-mono-tabular">
                    {Math.max(0, newFits.length) * Math.max(0, newSizes.length)}
                  </strong>{' '}
                  variants ({newFits.length || 0} fits × {newSizes.length || 0} sizes).
                </div>

                {newCreateError && (
                  <div className="px-3 py-2 bg-red-50 border border-red-200 text-red-700 text-[11px]">
                    {newCreateError}
                  </div>
                )}
              </div>

              {/* Right: categories + fits + sizes side by side */}
              <div
                className={`lg:col-span-7 grid grid-cols-1 sm:grid-cols-3 gap-3 ${
                  createProductTab === 'gallery' ? 'hidden' : ''
                }`}
              >
                <div className="border border-neutral-200 p-3 bg-[#FAFAFA] space-y-2 min-h-0">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-[#142B4E]">
                    Categories
                  </div>
                  <div className="flex flex-col gap-1 max-h-64 overflow-y-auto pr-0.5">
                    {(() => {
                      const usableCats = categories.filter((c) => c.slug !== 'all' && c.slug !== 'b2b');
                      const parents = usableCats.filter((c) => !c.parent_id);
                      const ordered: Array<{ slug: string; label: string; isChild: boolean }> = [];
                      parents.forEach((par) => {
                        ordered.push({ slug: par.slug, label: par.name_en, isChild: false });
                        usableCats
                          .filter((ch) => ch.parent_id === par.id)
                          .forEach((ch) =>
                            ordered.push({ slug: ch.slug, label: `↳ ${ch.name_en}`, isChild: true })
                          );
                      });
                      usableCats
                        .filter((c) => !ordered.some((o) => o.slug === c.slug))
                        .forEach((c) =>
                          ordered.push({ slug: c.slug, label: c.name_en, isChild: Boolean(c.parent_id) })
                        );
                      const list =
                        ordered.length > 0
                          ? ordered
                          : ['linen', 'business', 'oxford', 'flannel', 'stretch'].map((s) => ({
                              slug: s,
                              label: s.toUpperCase(),
                              isChild: false,
                            }));
                      return list.map((item) => {
                        const checked = newCategories.includes(item.slug);
                        return (
                          <label
                            key={item.slug}
                            className={`flex items-center gap-1.5 px-2 py-1.5 border cursor-pointer ${
                              checked
                                ? 'bg-[#142B4E] text-white border-[#142B4E]'
                                : 'bg-white text-neutral-700 border-neutral-300'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => {
                                const next = e.target.checked
                                  ? Array.from(new Set([...newCategories, item.slug]))
                                  : newCategories.filter((s) => s !== item.slug);
                                setNewCategories(next.length > 0 ? next : [item.slug]);
                              }}
                              className="accent-white"
                            />
                            <span className="truncate">{item.label}</span>
                          </label>
                        );
                      });
                    })()}
                  </div>
                </div>

                <div className="border border-[#142B4E]/15 bg-[#F8FAFC] p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-[#142B4E]">
                      Fits *
                    </div>
                    <span className="text-[10px] font-mono-tabular text-neutral-500">
                      {newFits.length}
                    </span>
                  </div>
                  <div className="flex flex-col gap-1.5">
                    {CREATE_FIT_OPTIONS.map((fit) => {
                      const checked = newFits.includes(fit);
                      return (
                        <button
                          key={fit}
                          type="button"
                          onClick={() =>
                            setNewFits((prev) =>
                              checked ? prev.filter((f) => f !== fit) : [...prev, fit]
                            )
                          }
                          className={`w-full text-left px-2.5 py-2 border text-[11px] cursor-pointer ${
                            checked
                              ? 'bg-[#142B4E] text-white border-[#142B4E]'
                              : 'bg-white text-neutral-700 border-neutral-300 hover:border-[#142B4E]'
                          }`}
                        >
                          {fit}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="border border-[#142B4E]/15 bg-[#F8FAFC] p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-[#142B4E]">
                      Sizes *
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setNewSizes([...CREATE_SIZE_OPTIONS])}
                        className="text-[10px] text-[#142B4E] hover:underline cursor-pointer"
                      >
                        All
                      </button>
                      <button
                        type="button"
                        onClick={() => setNewSizes([])}
                        className="text-[10px] text-neutral-500 hover:underline cursor-pointer"
                      >
                        Clear
                      </button>
                      <span className="text-[10px] font-mono-tabular text-neutral-500">
                        {newSizes.length}
                      </span>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5 max-h-64 overflow-y-auto">
                    {CREATE_SIZE_OPTIONS.map((size) => {
                      const checked = newSizes.includes(size);
                      return (
                        <button
                          key={size}
                          type="button"
                          onClick={() =>
                            setNewSizes((prev) =>
                              checked ? prev.filter((s) => s !== size) : [...prev, size]
                            )
                          }
                          className={`px-2 py-1.5 border font-mono-tabular text-[11px] cursor-pointer ${
                            checked
                              ? 'bg-[#142B4E] text-white border-[#142B4E]'
                              : 'bg-white text-neutral-700 border-neutral-300 hover:border-[#142B4E]'
                          }`}
                        >
                          {size}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>

            <div className="sticky bottom-0 border-t border-black/10 bg-white px-5 sm:px-6 py-3 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={newCreateBusy}
                onClick={() => setCreatingProduct(false)}
                className="px-4 py-2.5 border border-neutral-300 text-neutral-700 uppercase tracking-wider font-medium cursor-pointer hover:bg-neutral-50 disabled:opacity-60"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={newCreateBusy}
                className="px-5 py-2.5 bg-[#142B4E] hover:bg-[#0f213d] text-white uppercase tracking-wider font-medium cursor-pointer disabled:opacity-60"
              >
                {newCreateBusy
                  ? 'Creating...'
                  : `Create Shirt · ${newFits.length * newSizes.length || 0} Variants`}
              </button>
            </div>
          </form>
        </div>
      )}
      </main>
    </div>
  );
};

import type { RegionConfig } from '../types.ts';

type Props = {
  region: RegionConfig;
  /** Optional product slug that could not be resolved */
  slug?: string | null;
  onGoHome: () => void;
  onGoShop: () => void;
};

/**
 * Storefront 404 — missing product or unknown page.
 * Must never fall through to AdminDashboard.
 */
export function NotFoundView({ region, slug, onGoHome, onGoShop }: Props) {
  const rc = region.code;
  const copy =
    rc === 'no'
      ? {
          kicker: '404',
          title: 'Siden ble ikke funnet',
          body: slug
            ? `Vi fant ikke produktet «${slug}». Det kan være fjernet eller lenken er feil.`
            : 'Siden du leter etter finnes ikke eller er flyttet.',
          shop: 'Til butikken',
          home: 'Til forsiden',
        }
      : rc === 'it'
        ? {
            kicker: '404',
            title: 'Pagina non trovata',
            body: slug
              ? `Non abbiamo trovato il prodotto «${slug}». Potrebbe essere stato rimosso o il link non è corretto.`
              : 'La pagina che stai cercando non esiste o è stata spostata.',
            shop: 'Vai al negozio',
            home: 'Torna alla home',
          }
        : rc === 'vn'
          ? {
              kicker: '404',
              title: 'Không tìm thấy trang',
              body: slug
                ? `Không tìm thấy sản phẩm «${slug}». Có thể đã bị gỡ hoặc đường dẫn không đúng.`
                : 'Trang bạn tìm không tồn tại hoặc đã được chuyển.',
              shop: 'Xem cửa hàng',
              home: 'Về trang chủ',
            }
          : {
              kicker: '404',
              title: 'Page not found',
              body: slug
                ? `We couldn’t find the product “${slug}”. It may have been removed, or the link is incorrect.`
                : 'The page you’re looking for doesn’t exist or has moved.',
              shop: 'Browse the shop',
              home: 'Back to home',
            };

  return (
    <section className="mx-auto flex min-h-[60vh] max-w-xl flex-col items-center justify-center px-6 py-24 text-center">
      <p className="font-[family-name:Cinzel,Georgia,serif] text-[11px] tracking-[0.28em] text-[#142B4E]">
        {copy.kicker}
      </p>
      <h1 className="mt-4 font-[family-name:Cinzel,Georgia,serif] text-2xl tracking-wide text-neutral-900 md:text-3xl">
        {copy.title}
      </h1>
      <p className="mt-4 text-sm leading-relaxed text-neutral-600">{copy.body}</p>
      <div className="mt-10 flex flex-wrap items-center justify-center gap-3">
        <button
          type="button"
          onClick={onGoShop}
          className="bg-[#142B4E] px-6 py-3 text-[11px] font-medium uppercase tracking-[0.18em] text-white transition hover:bg-[#1c3a66]"
        >
          {copy.shop}
        </button>
        <button
          type="button"
          onClick={onGoHome}
          className="border border-neutral-300 px-6 py-3 text-[11px] font-medium uppercase tracking-[0.18em] text-neutral-800 transition hover:border-neutral-500"
        >
          {copy.home}
        </button>
      </div>
    </section>
  );
}

import React, { useEffect, useMemo, useRef } from 'react';
import type { RegionConfig } from '../types.ts';
import type { RegionCopy } from '../i18n/translations.ts';
import '../content/about-us/about-us.css';
import enHtml from '../content/about-us/lang/en.html?raw';
import nbHtml from '../content/about-us/lang/nb.html?raw';
import itHtml from '../content/about-us/lang/it.html?raw';
import viHtml from '../content/about-us/lang/vi.html?raw';

interface AboutUsViewProps {
  region: RegionConfig;
  copy: RegionCopy;
  onNavigateCatalog: () => void;
  onNavigateB2B: () => void;
}

const ABOUT_MEDIA = {
  img1: 'https://montenapoleone1974.com/wp-content/uploads/2026/08/5553.jpeg',
  video2: 'https://montenapoleone1974.com/wp-content/uploads/2025/02/original-EEC388E6-6C6E-4852-A3D4-B4AC3427BEF0.mp4',
  img3: 'https://montenapoleone1974.com/wp-content/uploads/2026/08/34534534.jpeg',
};

const ABOUT_HTML: Record<string, string> = {
  en: enHtml,
  no: nbHtml,
  it: itHtml,
  vn: viHtml,
};

const ABOUT_LANG: Record<string, string> = {
  en: 'en',
  no: 'nb',
  it: 'it',
  vn: 'vi',
};

function buildAboutHtml(regionCode: string): string {
  const partial = ABOUT_HTML[regionCode] || ABOUT_HTML.en;
  const media2 = `<video src="${ABOUT_MEDIA.video2}" autoplay muted loop playsinline preload="metadata" aria-label="Monte Napoleone"></video>`;
  return partial
    .replaceAll('{{img1}}', ABOUT_MEDIA.img1)
    .replaceAll('{{img3}}', ABOUT_MEDIA.img3)
    .replaceAll('{{media2}}', media2)
    .replaceAll('{{img2}}', media2);
}

export const AboutUsView: React.FC<AboutUsViewProps> = ({ region }) => {
  const rootRef = useRef<HTMLElement | null>(null);
  const lang = ABOUT_LANG[region.code] || 'en';
  const html = useMemo(() => buildAboutHtml(region.code), [region.code]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    root.querySelectorAll('video').forEach((video) => {
      video.muted = true;
      video.defaultMuted = true;
      video.playsInline = true;
      video.play().catch(() => {});
    });
  }, [html]);

  return (
    <main ref={rootRef} className="pt-20 pb-0 bg-white">
      <div
        className="mont-about notranslate"
        data-lang={lang}
        lang={lang}
        data-testid="about-us-page"
        dangerouslySetInnerHTML={{ __html: html }}
      />
    </main>
  );
};

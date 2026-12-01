import React from 'react';
import type { TailoringZoneKey } from '../types.ts';

export const CUFF_SPECS: Record<
  string,
  { subtitle: string; detail: string; stitchSpec: string }
> = {
  Angle: {
    subtitle: '45° Mitred Edge · 1 Button',
    detail: 'Sharp chamfered corner crafted to slide effortlessly beneath tailored suit cuffs.',
    stitchSpec: '7 cm cuff height · 2 mm edge stitch',
  },
  Modern: {
    subtitle: 'Soft Bevelled · 1 Button',
    detail: 'Signature Monte Napoleone house cuff balancing daily business and smart-casual wear.',
    stitchSpec: '6.8 cm cuff height · Mother-of-pearl button',
  },
  Rounded: {
    subtitle: 'Curved Barrel · 1 Button',
    detail: 'Generously rounded tip suited to soft linen and relaxed Oxford weaves.',
    stitchSpec: '6.8 cm cuff height · Soft interlining',
  },
  'Single French': {
    subtitle: 'Convertible French / Double',
    detail: 'Formal fold-over construction accommodating silk knots or gold cufflinks.',
    stitchSpec: '7.5 cm cuff height · Dual buttonhole',
  },
};

/** Zone baseline (cm) used to subtly scale measurement marks when size changes. */
const ZONE_BASE_CM: Record<TailoringZoneKey, number> = {
  shirt_length: 80,
  sleeve_length: 66,
  waist: 100,
  chest: 110,
  bottom_hem: 108,
  shoulder: 46,
};

export const TailoringZoneSketch: React.FC<{
  zone: TailoringZoneKey;
  /** Optional JPG override (admin matrix). Storefront prefers live SVG + size cm. */
  customImageUrl?: string;
  sizeLabel?: string;
  cmValue?: number;
  preferSvg?: boolean;
  /** thumb = row chip; diagram = large popup preview */
  variant?: 'thumb' | 'diagram';
  onActivate?: () => void;
}> = ({
  zone,
  customImageUrl,
  sizeLabel,
  cmValue,
  preferSvg = true,
  variant = 'thumb',
  onActivate,
}) => {
  const isDiagram = variant === 'diagram';
  if (!preferSvg && customImageUrl && customImageUrl.trim().length > 0) {
    return (
      <button
        type="button"
        onClick={onActivate}
        disabled={!onActivate}
        className={`${
          isDiagram ? 'w-56 h-56' : 'w-12 h-12'
        } rounded-none bg-[#F0F0F0] border border-black/10 overflow-hidden relative shrink-0 ${
          onActivate ? 'cursor-pointer hover:border-[#142B4E]' : ''
        }`}
      >
        <img
          src={customImageUrl}
          alt={`${zone} sketch`}
          referrerPolicy="no-referrer"
          className="w-full h-full object-cover"
        />
        {cmValue !== undefined && (
          <span className="absolute bottom-0 inset-x-0 bg-black/70 text-white text-[8px] font-mono-tabular text-center leading-tight py-[1px]">
            {cmValue}cm
          </span>
        )}
      </button>
    );
  }

  const scale =
    cmValue && ZONE_BASE_CM[zone]
      ? Math.max(0.82, Math.min(1.18, cmValue / ZONE_BASE_CM[zone]))
      : 1;

  const Wrapper: React.ElementType = onActivate ? 'button' : 'div';

  return (
    <Wrapper
      type={onActivate ? 'button' : undefined}
      onClick={onActivate}
      className={`${
        isDiagram ? 'w-56 h-56 sm:w-64 sm:h-64' : 'w-12 h-12'
      } rounded-none bg-[#F0F0F0] border border-black/10 flex flex-col items-center justify-center relative shrink-0 overflow-hidden ${
        onActivate ? 'cursor-pointer hover:border-[#142B4E] transition-colors' : ''
      }`}
      title={sizeLabel ? `${sizeLabel}: ${cmValue ?? ''} cm` : undefined}
      aria-label={onActivate ? `Open ${zone} diagram` : undefined}
    >
      <svg
        viewBox="0 0 48 48"
        className={`${isDiagram ? 'w-48 h-48' : 'w-10 h-10'} text-neutral-500 transition-transform duration-300`}
        style={{ transform: `scale(${0.92 + (scale - 1) * 0.35})` }}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.25"
      >
        {/* Dress shirt silhouette: pointed collar, placket, long sleeves + cuffs */}
        <path
          d="M17.5 9.5 L20.5 6.5 L24 11 L27.5 6.5 L30.5 9.5
             L37 12.5 L40.5 16 L39.5 29.5 L34.5 29.5 L34.5 27.5 L35.5 16.5 L33 13.5
             L33 41.5 Q24 44.5 15 41.5
             L15 13.5 L12.5 16.5 L13.5 27.5 L13.5 29.5 L8.5 29.5 L7.5 16 L11 12.5 Z"
          fill="#FFFFFF"
          stroke="#9CA3AF"
          strokeWidth="1.1"
          strokeLinejoin="round"
        />
        {/* Collar fold / stand */}
        <path
          d="M20.5 6.5 L24 11 L27.5 6.5"
          stroke="#9CA3AF"
          strokeWidth="1.05"
          strokeLinejoin="round"
        />
        <path
          d="M18.2 10.2 L24 13.2 L29.8 10.2"
          stroke="#CBD5E1"
          strokeWidth="0.9"
        />
        {/* Center front placket */}
        <line x1="24" y1="13.5" x2="24" y2="41.2" stroke="#9CA3AF" strokeWidth="1" />
        <line x1="22.6" y1="13.8" x2="22.6" y2="41" stroke="#D1D5DB" strokeWidth="0.7" />
        <line x1="25.4" y1="13.8" x2="25.4" y2="41" stroke="#D1D5DB" strokeWidth="0.7" />
        {/* Buttons */}
        {[17.5, 22.5, 27.5, 32.5, 37.5].map((cy) => (
          <circle key={cy} cx="24" cy={cy} r="0.85" fill="#9CA3AF" stroke="none" />
        ))}
        {/* Sleeve cuffs */}
        <rect x="7.2" y="27.8" width="6.6" height="3.2" fill="#F8FAFC" stroke="#9CA3AF" strokeWidth="0.95" />
        <rect x="34.2" y="27.8" width="6.6" height="3.2" fill="#F8FAFC" stroke="#9CA3AF" strokeWidth="0.95" />
        <circle cx="10.5" cy="29.4" r="0.55" fill="#9CA3AF" stroke="none" />
        <circle cx="37.5" cy="29.4" r="0.55" fill="#9CA3AF" stroke="none" />
        {zone === 'shirt_length' && (
          <g stroke="#142B4E" strokeWidth="1.6">
            <line x1="24" y1={11 - 1.5 * scale} x2="24" y2={41 + 2.5 * scale} />
            <polyline points={`21.5,${12 - 1.5 * scale} 24,${9.5 - 1.5 * scale} 26.5,${12 - 1.5 * scale}`} />
            <polyline points={`21.5,${40.5 + 2 * scale} 24,${43 + 2 * scale} 26.5,${40.5 + 2 * scale}`} />
          </g>
        )}
        {zone === 'sleeve_length' && (
          <g stroke="#142B4E" strokeWidth="1.6">
            <line x1="33.5" y1="12" x2={39 + 1.5 * scale} y2={28 + 1.5 * scale} />
            <circle cx="33.5" cy="12" r="1.4" fill="#142B4E" />
            <polyline
              points={`${36.2 + scale},${26.5 + 1.5 * scale} ${39 + 1.5 * scale},${28 + 1.5 * scale} ${40.2 + 1.5 * scale},${25.5 + scale}`}
            />
          </g>
        )}
        {zone === 'waist' && (
          <g stroke="#1D63DC" strokeWidth="1.7">
            <line x1={16 - 1.5 * scale} y1="30" x2={32 + 1.5 * scale} y2="30" />
            <polyline points={`${18.2 - 1.5 * scale},27.5 ${16 - 1.5 * scale},30 ${18.2 - 1.5 * scale},32.5`} />
            <polyline points={`${29.8 + 1.5 * scale},27.5 ${32 + 1.5 * scale},30 ${29.8 + 1.5 * scale},32.5`} />
          </g>
        )}
        {zone === 'chest' && (
          <g stroke="#1D63DC" strokeWidth="1.7">
            <line x1={16 - 1.5 * scale} y1="19.5" x2={32 + 1.5 * scale} y2="19.5" />
            <polyline points={`${18.2 - 1.5 * scale},17 ${16 - 1.5 * scale},19.5 ${18.2 - 1.5 * scale},22`} />
            <polyline points={`${29.8 + 1.5 * scale},17 ${32 + 1.5 * scale},19.5 ${29.8 + 1.5 * scale},22`} />
          </g>
        )}
        {zone === 'bottom_hem' && (
          <g stroke="#1D63DC" strokeWidth="1.7">
            <line x1={16 - 1.5 * scale} y1="41" x2={32 + 1.5 * scale} y2="41" />
            <polyline points={`${18.2 - 1.5 * scale},38.5 ${16 - 1.5 * scale},41 ${18.2 - 1.5 * scale},43.5`} />
            <polyline points={`${29.8 + 1.5 * scale},38.5 ${32 + 1.5 * scale},41 ${29.8 + 1.5 * scale},43.5`} />
          </g>
        )}
        {zone === 'shoulder' && (
          <g stroke="#1D63DC" strokeWidth="1.7">
            <line x1={12.5 - 1.5 * scale} y1="12.2" x2={35.5 + 1.5 * scale} y2="12.2" />
            <circle cx={12.5 - 1.5 * scale} cy="12.2" r="1.4" fill="#1D63DC" />
            <circle cx={35.5 + 1.5 * scale} cy="12.2" r="1.4" fill="#1D63DC" />
          </g>
        )}
      </svg>
      {cmValue !== undefined && (
        <span
          className={`${
            isDiagram ? 'text-sm mt-1' : 'text-[8px] -mt-1 pb-0.5'
          } font-mono-tabular font-semibold text-[#142B4E] leading-none`}
        >
          {cmValue}cm
        </span>
      )}
    </Wrapper>
  );
};

export const CuffShowcaseIllustration: React.FC<{ name: string; selected?: boolean }> = ({
  name,
  selected,
}) => {
  const accent = selected ? '#142B4E' : '#262626';
  const fill = selected ? '#F3F6FA' : '#FAFAFA';

  if (name === 'Single French') {
    return (
      <svg viewBox="0 0 110 64" className="w-24 h-14" fill="none">
        {/* Sleeve arm base */}
        <path d="M4 16 H26 V48 H4 Z" fill="#EFEFEF" stroke="#9CA3AF" strokeWidth="1.2" />
        {/* Folded double French cuff */}
        <rect x="26" y="10" width="72" height="44" rx="2" fill={fill} stroke={accent} strokeWidth="1.6" />
        <line x1="62" y1="10" x2="62" y2="54" stroke={accent} strokeDasharray="3 2" strokeWidth="1.2" />
        <rect x="30" y="14" width="64" height="36" rx="1" stroke="#CBD5E1" strokeDasharray="2 2" strokeWidth="0.9" />
        {/* Cufflink oval studs */}
        <ellipse cx="44" cy="32" rx="4" ry="2.8" fill="#142B4E" />
        <ellipse cx="80" cy="32" rx="4" ry="2.8" fill="#142B4E" />
      </svg>
    );
  }

  if (name === 'Rounded') {
    return (
      <svg viewBox="0 0 110 64" className="w-24 h-14" fill="none">
        <path d="M4 16 H26 V48 H4 Z" fill="#EFEFEF" stroke="#9CA3AF" strokeWidth="1.2" />
        <path
          d="M26 11 H80 Q98 11 98 30 V34 Q98 53 80 53 H26 Z"
          fill={fill}
          stroke={accent}
          strokeWidth="1.6"
        />
        <path
          d="M30 15 H78 Q93 15 93 30 V34 Q93 49 78 49 H30"
          stroke="#CBD5E1"
          strokeDasharray="2 2"
          strokeWidth="0.9"
        />
        {/* Mother of pearl button */}
        <circle cx="80" cy="32" r="5" fill="#FFFFFF" stroke={accent} strokeWidth="1.3" />
        <circle cx="78.8" cy="30.8" r="0.8" fill={accent} />
        <circle cx="81.2" cy="30.8" r="0.8" fill={accent} />
        <circle cx="78.8" cy="33.2" r="0.8" fill={accent} />
        <circle cx="81.2" cy="33.2" r="0.8" fill={accent} />
      </svg>
    );
  }

  if (name === 'Angle') {
    return (
      <svg viewBox="0 0 110 64" className="w-24 h-14" fill="none">
        <path d="M4 16 H26 V48 H4 Z" fill="#EFEFEF" stroke="#9CA3AF" strokeWidth="1.2" />
        <path
          d="M26 11 H84 L98 25 V39 L84 53 H26 Z"
          fill={fill}
          stroke={accent}
          strokeWidth="1.6"
        />
        <path
          d="M30 15 H82 L94 27 V37 L82 49 H30"
          stroke="#CBD5E1"
          strokeDasharray="2 2"
          strokeWidth="0.9"
        />
        <circle cx="79" cy="32" r="5" fill="#FFFFFF" stroke={accent} strokeWidth="1.3" />
        <circle cx="77.8" cy="30.8" r="0.8" fill={accent} />
        <circle cx="80.2" cy="30.8" r="0.8" fill={accent} />
        <circle cx="77.8" cy="33.2" r="0.8" fill={accent} />
        <circle cx="80.2" cy="33.2" r="0.8" fill={accent} />
      </svg>
    );
  }

  // Modern
  return (
    <svg viewBox="0 0 110 64" className="w-24 h-14" fill="none">
      <path d="M4 16 H26 V48 H4 Z" fill="#EFEFEF" stroke="#9CA3AF" strokeWidth="1.2" />
      <path
        d="M26 11 H87 L98 20 V44 L87 53 H26 Z"
        fill={fill}
        stroke={accent}
        strokeWidth="1.6"
      />
      <path
        d="M30 15 H85 L94 22 V42 L85 49 H30"
        stroke="#CBD5E1"
        strokeDasharray="2 2"
        strokeWidth="0.9"
      />
      <circle cx="80" cy="32" r="5" fill="#FFFFFF" stroke={accent} strokeWidth="1.3" />
      <circle cx="78.8" cy="30.8" r="0.8" fill={accent} />
      <circle cx="81.2" cy="30.8" r="0.8" fill={accent} />
      <circle cx="78.8" cy="33.2" r="0.8" fill={accent} />
      <circle cx="81.2" cy="33.2" r="0.8" fill={accent} />
    </svg>
  );
};

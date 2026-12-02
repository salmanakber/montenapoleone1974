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

const ACCENT_BLUE = '#2E75B6';
const ACCENT_SLIM = '#5B2C91';

type FitKind = 'slim' | 'contemporary' | 'modern';

function normalizeFit(fit?: string): FitKind {
  const s = (fit || '').toLowerCase();
  if (s.includes('slim')) return 'slim';
  if (s.includes('contemporary')) return 'contemporary';
  return 'modern';
}

/** Match JPG headers: SLIMFIT / CONTEMPORARY / MODERN + size. */
function fitHeaderLabel(fit?: string): string {
  const kind = normalizeFit(fit);
  if (kind === 'slim') return 'SLIMFIT';
  if (kind === 'contemporary') return 'CONTEMPORARY';
  if ((fit || '').toLowerCase().includes('regular')) return 'REGULAR';
  return 'MODERN';
}

function formatSizeToken(sizeLabel?: string): string {
  const raw = (sizeLabel || '').trim();
  if (!raw) return '';
  // "M / 40", "M/40", "40", "XL/44"
  const m = raw.match(/([A-Z]{1,3})\s*[/·-]?\s*(\d{2})/i);
  if (m) return `${m[1].toUpperCase()}/${m[2]}`;
  const digits = raw.match(/(\d{2})/);
  return digits ? digits[1] : raw.toUpperCase();
}

function waistInset(fit: FitKind): number {
  if (fit === 'slim') return 14;
  if (fit === 'contemporary') return 9;
  return 5;
}

function ArrowHead({
  x,
  y,
  angleDeg,
  color,
  size = 7,
}: {
  x: number;
  y: number;
  angleDeg: number;
  color: string;
  size?: number;
}) {
  const rad = (angleDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const p1 = { x: x - size * cos + size * 0.45 * sin, y: y - size * sin - size * 0.45 * cos };
  const p2 = { x: x - size * cos - size * 0.45 * sin, y: y - size * sin + size * 0.45 * cos };
  return <polygon points={`${x},${y} ${p1.x},${p1.y} ${p2.x},${p2.y}`} fill={color} stroke="none" />;
}

/** Technical flat matching Downloads/Size JPG diagrams (front or back). */
function MeasurementShirtSvg({
  zone,
  fit,
  sizeLabel,
  cmValue,
  compact,
}: {
  zone: TailoringZoneKey;
  fit?: string;
  sizeLabel?: string;
  cmValue?: number;
  compact?: boolean;
}) {
  const fitKind = normalizeFit(fit);
  const accent = fitKind === 'slim' && (zone === 'chest' || zone === 'waist' || zone === 'bottom_hem')
    ? ACCENT_SLIM
    : ACCENT_BLUE;
  const inset = waistInset(fitKind);
  const showBack = zone === 'shirt_length' || zone === 'sleeve_length' || zone === 'shoulder';
  const header = `${fitHeaderLabel(fit)} ${formatSizeToken(sizeLabel)}`.trim();

  // Body geometry (viewBox 0 0 640 420) — landscape like source JPGs
  const cx = 300;
  const topY = 58;
  const hemY = 340;
  const chestY = 150;
  const waistY = 230;
  const shoulderY = 95;
  const shoulderW = 88;
  const chestW = 92;
  const hemW = 96;
  const waistW = chestW - inset;

  const Lsh = cx - shoulderW;
  const Rsh = cx + shoulderW;
  const Lch = cx - chestW;
  const Rch = cx + chestW;
  const Lw = cx - waistW;
  const Rw = cx + waistW;
  const Lh = cx - hemW;
  const Rh = cx + hemW;

  // Sleeve tips
  const sleeveLY = 210;
  const sleeveRY = 210;
  const cuffL = { x: 78, y: sleeveLY };
  const cuffR = { x: 522, y: sleeveRY };

  const bodyPath = showBack
    ? [
        // Back silhouette with collar band
        `M ${cx - 22} ${topY + 8}`,
        `L ${cx - 10} ${topY}`,
        `L ${cx + 10} ${topY}`,
        `L ${cx + 22} ${topY + 8}`,
        `L ${Rsh} ${shoulderY}`,
        `L ${cuffR.x + 18} ${cuffR.y - 14}`,
        `L ${cuffR.x + 22} ${cuffR.y + 18}`,
        `L ${cuffR.x - 8} ${cuffR.y + 22}`,
        `L ${Rch + 8} ${chestY + 18}`,
        `L ${Rw} ${waistY}`,
        `L ${Rh} ${hemY}`,
        `Q ${cx} ${hemY + 18} ${Lh} ${hemY}`,
        `L ${Lw} ${waistY}`,
        `L ${Lch - 8} ${chestY + 18}`,
        `L ${cuffL.x + 8} ${cuffL.y + 22}`,
        `L ${cuffL.x - 22} ${cuffL.y + 18}`,
        `L ${cuffL.x - 18} ${cuffL.y - 14}`,
        `L ${Lsh} ${shoulderY}`,
        'Z',
      ].join(' ')
    : [
        // Front silhouette with pointed collar
        `M ${cx - 28} ${topY + 18}`,
        `L ${cx - 34} ${topY + 2}`,
        `L ${cx - 8} ${topY + 28}`,
        `L ${cx} ${topY + 18}`,
        `L ${cx + 8} ${topY + 28}`,
        `L ${cx + 34} ${topY + 2}`,
        `L ${cx + 28} ${topY + 18}`,
        `L ${Rsh} ${shoulderY}`,
        `L ${cuffR.x + 18} ${cuffR.y - 14}`,
        `L ${cuffR.x + 22} ${cuffR.y + 18}`,
        `L ${cuffR.x - 8} ${cuffR.y + 22}`,
        `L ${Rch + 8} ${chestY + 18}`,
        `L ${Rw} ${waistY}`,
        `L ${Rh} ${hemY}`,
        `Q ${cx} ${hemY + 18} ${Lh} ${hemY}`,
        `L ${Lw} ${waistY}`,
        `L ${Lch - 8} ${chestY + 18}`,
        `L ${cuffL.x + 8} ${cuffL.y + 22}`,
        `L ${cuffL.x - 22} ${cuffL.y + 18}`,
        `L ${cuffL.x - 18} ${cuffL.y - 14}`,
        `L ${Lsh} ${shoulderY}`,
        'Z',
      ].join(' ');

  const halfDisplay =
    zone === 'chest' || zone === 'waist' || zone === 'bottom_hem'
      ? Math.round(((cmValue ?? 0) / 2) * 10) / 10
      : cmValue;

  const calloutLines = ((): string[] => {
    const cm = halfDisplay ?? '';
    switch (zone) {
      case 'shirt_length':
        return [`Back Length ${cm} cm`];
      case 'sleeve_length':
        return ['Sleeve Length', `${cm} cm`];
      case 'waist':
        return ['HALF WAIST', `WIDTH ${cm} cm`];
      case 'chest':
        return [`HALF CHEST WIDTH ${cm} cm`];
      case 'bottom_hem':
        return ['HALF BOTTOM', `WIDTH ${cm} cm`];
      case 'shoulder':
        return [`Back Shoulder Width (Yoke) ${cm} cm`];
      default:
        return [`${cm} cm`];
    }
  })();

  // Measurement geometry
  let measure: React.ReactNode = null;
  if (zone === 'shirt_length') {
    const x1 = cx;
    const y1 = topY + 12;
    const y2 = hemY + 4;
    measure = (
      <g>
        <line x1={x1} y1={y1} x2={x1} y2={y2} stroke={accent} strokeWidth="2.4" />
        <ArrowHead x={x1} y={y1} angleDeg={-90} color={accent} />
        <ArrowHead x={x1} y={y2} angleDeg={90} color={accent} />
        <line
          x1={x1}
          y1={(y1 + y2) / 2}
          x2={470}
          y2={310}
          stroke={accent}
          strokeWidth="1.4"
          strokeDasharray="5 4"
        />
      </g>
    );
  } else if (zone === 'sleeve_length') {
    const x1 = Rsh - 4;
    const y1 = shoulderY + 4;
    const x2 = cuffR.x + 6;
    const y2 = cuffR.y + 2;
    const ang = (Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI;
    measure = (
      <g>
        <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={accent} strokeWidth="2.4" />
        <ArrowHead x={x1} y={y1} angleDeg={ang + 180} color={accent} />
        <ArrowHead x={x2} y={y2} angleDeg={ang} color={accent} />
        <line
          x1={(x1 + x2) / 2}
          y1={(y1 + y2) / 2}
          x2={520}
          y2={88}
          stroke={accent}
          strokeWidth="1.4"
          strokeDasharray="5 4"
        />
      </g>
    );
  } else if (zone === 'shoulder') {
    const y = shoulderY + 2;
    const x1 = Lsh + 2;
    const x2 = Rsh - 2;
    measure = (
      <g>
        <line x1={x1} y1={y} x2={x2} y2={y} stroke={accent} strokeWidth="2.4" />
        <ArrowHead x={x1} y={y} angleDeg={180} color={accent} />
        <ArrowHead x={x2} y={y} angleDeg={0} color={accent} />
        <line
          x1={cx}
          y1={y}
          x2={470}
          y2={70}
          stroke={accent}
          strokeWidth="1.4"
          strokeDasharray="5 4"
        />
      </g>
    );
  } else {
    const y = zone === 'chest' ? chestY + 8 : zone === 'waist' ? waistY : hemY - 6;
    const half =
      zone === 'chest' ? chestW - 4 : zone === 'waist' ? waistW - 2 : hemW - 4;
    const x1 = cx - half;
    const x2 = cx + half;
    measure = (
      <g>
        <line x1={x1} y1={y} x2={x2} y2={y} stroke={accent} strokeWidth="2.6" />
        <ArrowHead x={x1} y={y} angleDeg={180} color={accent} size={8} />
        <ArrowHead x={x2} y={y} angleDeg={0} color={accent} size={8} />
        <line
          x1={cx}
          y1={y}
          x2={500}
          y2={zone === 'chest' ? 78 : zone === 'waist' ? 200 : 300}
          stroke={accent}
          strokeWidth="1.4"
          strokeDasharray="5 4"
        />
      </g>
    );
  }

  const labelY =
    zone === 'shirt_length' ? 318 : zone === 'sleeve_length' ? 78 : zone === 'shoulder' ? 62 : zone === 'waist' ? 192 : zone === 'bottom_hem' ? 292 : 70;

  return (
    <svg
      viewBox="0 0 640 420"
      className={compact ? 'w-full h-full' : 'w-full max-w-[560px] h-auto'}
      role="img"
      aria-label={`${header} ${calloutLines.join(' ')}`}
    >
      <rect width="640" height="420" fill="#FFFFFF" />
      {/* Subtle fabric grain */}
      <defs>
        <pattern id="shirtGrain" width="4" height="4" patternUnits="userSpaceOnUse">
          <circle cx="1" cy="1" r="0.35" fill="#D4D4D4" opacity="0.45" />
          <circle cx="3" cy="3" r="0.25" fill="#C8C8C8" opacity="0.35" />
        </pattern>
      </defs>

      <text
        x="18"
        y="28"
        fill={ACCENT_BLUE}
        fontFamily="Figtree, Rubik, sans-serif"
        fontSize={compact ? 14 : 18}
        fontWeight="700"
        letterSpacing="0.04em"
      >
        {header}
      </text>

      <path d={bodyPath} fill="#F4F4F4" stroke="#111111" strokeWidth="1.35" strokeLinejoin="round" />
      <path d={bodyPath} fill="url(#shirtGrain)" stroke="none" opacity="0.55" />

      {showBack ? (
        <>
          {/* Yoke seam */}
          <path
            d={`M ${Lsh + 6} ${shoulderY + 2} Q ${cx} ${shoulderY + 18} ${Rsh - 6} ${shoulderY + 2}`}
            fill="none"
            stroke="#111111"
            strokeWidth="1.1"
          />
          {/* Collar band */}
          <path
            d={`M ${cx - 22} ${topY + 8} Q ${cx} ${topY + 22} ${cx + 22} ${topY + 8}`}
            fill="none"
            stroke="#111111"
            strokeWidth="1.1"
          />
        </>
      ) : (
        <>
          {/* Collar inner */}
          <path
            d={`M ${cx - 8} ${topY + 28} L ${cx} ${topY + 18} L ${cx + 8} ${topY + 28}`}
            fill="none"
            stroke="#111111"
            strokeWidth="1.1"
          />
          {/* Placket */}
          <line x1={cx - 7} y1={topY + 32} x2={cx - 7} y2={hemY - 8} stroke="#111111" strokeWidth="1" />
          <line x1={cx + 7} y1={topY + 32} x2={cx + 7} y2={hemY - 8} stroke="#111111" strokeWidth="1" />
          {[70, 120, 170, 220, 270].map((yy) => (
            <circle key={yy} cx={cx} cy={yy} r="3.2" fill="#F4F4F4" stroke="#111111" strokeWidth="1" />
          ))}
        </>
      )}

      {/* Cuff detail boxes */}
      <rect
        x={cuffL.x - 28}
        y={cuffL.y - 2}
        width="36"
        height="28"
        fill="#F8F8F8"
        stroke="#111111"
        strokeWidth="1.1"
      />
      <rect
        x={cuffR.x - 8}
        y={cuffR.y - 2}
        width="36"
        height="28"
        fill="#F8F8F8"
        stroke="#111111"
        strokeWidth="1.1"
      />
      <circle cx={cuffL.x - 8} cy={cuffL.y + 12} r="2.2" fill="#111111" />
      <circle cx={cuffR.x + 16} cy={cuffR.y + 12} r="2.2" fill="#111111" />

      {measure}

      <text
        x="500"
        y={labelY}
        fill={accent}
        fontFamily="Figtree, Rubik, sans-serif"
        fontSize={compact ? 12 : 15}
        fontWeight="500"
      >
        {calloutLines.map((line, i) => (
          <tspan key={line} x="500" dy={i === 0 ? 0 : 18}>
            {line}
          </tspan>
        ))}
      </text>
    </svg>
  );
}

export const TailoringZoneSketch: React.FC<{
  zone: TailoringZoneKey;
  /** Optional JPG override (admin matrix). Storefront prefers live SVG + size cm. */
  customImageUrl?: string;
  /** Body fit name e.g. Slim Fit / Contemporary Fit / Regular Fit */
  fit?: string;
  sizeLabel?: string;
  cmValue?: number;
  preferSvg?: boolean;
  /** thumb = row chip; diagram = large popup preview */
  variant?: 'thumb' | 'diagram';
  onActivate?: () => void;
}> = ({
  zone,
  customImageUrl,
  fit,
  sizeLabel,
  cmValue,
  preferSvg = true,
  variant = 'diagram',
  onActivate,
}) => {
  const isDiagram = variant === 'diagram';

  // Prefer dynamic SVG always for storefront (JPGs are heavy); only use admin JPG when preferSvg=false.
  if (!preferSvg && customImageUrl && customImageUrl.trim().length > 0) {
    return (
      <button
        type="button"
        onClick={onActivate}
        disabled={!onActivate}
        className={`${
          isDiagram ? 'w-full max-w-xl' : 'w-12 h-12'
        } rounded-none bg-white border border-black/10 overflow-hidden relative shrink-0 ${
          onActivate ? 'cursor-pointer hover:border-[#142B4E]' : ''
        }`}
      >
        <img
          src={customImageUrl}
          alt={`${zone} sketch`}
          referrerPolicy="no-referrer"
          className="w-full h-full object-contain bg-white"
        />
      </button>
    );
  }

  const Wrapper: React.ElementType = onActivate ? 'button' : 'div';

  if (isDiagram) {
    return (
      <Wrapper
        type={onActivate ? 'button' : undefined}
        onClick={onActivate}
        className={`w-full bg-white border border-black/10 overflow-hidden ${
          onActivate ? 'cursor-pointer hover:border-[#2E75B6]' : ''
        }`}
        title={sizeLabel ? `${sizeLabel}: ${cmValue ?? ''} cm` : undefined}
        aria-label={onActivate ? `Open ${zone} diagram` : undefined}
      >
        <MeasurementShirtSvg
          zone={zone}
          fit={fit}
          sizeLabel={sizeLabel}
          cmValue={cmValue}
        />
      </Wrapper>
    );
  }

  // Compact thumb — same SVG cropped
  return (
    <Wrapper
      type={onActivate ? 'button' : undefined}
      onClick={onActivate}
      className={`w-14 h-14 rounded-none bg-white border border-black/10 flex items-center justify-center relative shrink-0 overflow-hidden ${
        onActivate ? 'cursor-pointer hover:border-[#2E75B6] transition-colors' : ''
      }`}
      title={sizeLabel ? `${sizeLabel}: ${cmValue ?? ''} cm` : undefined}
      aria-label={onActivate ? `Open ${zone} diagram` : undefined}
    >
      <div className="w-[160%] h-[160%] -mt-1">
        <MeasurementShirtSvg
          zone={zone}
          fit={fit}
          sizeLabel={sizeLabel}
          cmValue={cmValue}
          compact
        />
      </div>
      {cmValue !== undefined && (
        <span className="absolute bottom-0 inset-x-0 bg-black/65 text-white text-[8px] font-mono-tabular text-center leading-tight py-[1px]">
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
        <path d="M4 16 H26 V48 H4 Z" fill="#EFEFEF" stroke="#9CA3AF" strokeWidth="1.2" />
        <rect x="26" y="10" width="72" height="44" rx="2" fill={fill} stroke={accent} strokeWidth="1.6" />
        <line x1="62" y1="10" x2="62" y2="54" stroke={accent} strokeDasharray="3 2" strokeWidth="1.2" />
        <rect x="30" y="14" width="64" height="36" rx="1" stroke="#CBD5E1" strokeDasharray="2 2" strokeWidth="0.9" />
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

// Keep ZONE_BASE_CM referenced so scale helpers remain available to callers if needed.
void ZONE_BASE_CM;

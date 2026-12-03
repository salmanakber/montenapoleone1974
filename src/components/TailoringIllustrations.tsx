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

/** Zone baseline (cm) — used to gently scale arrow length with size. */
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
  const m = raw.match(/([A-Z]{1,3})\s*[/·-]?\s*(\d{2})/i);
  if (m) return `${m[1].toUpperCase()}/${m[2]}`;
  const digits = raw.match(/(\d{2})/);
  return digits ? digits[1] : raw.toUpperCase();
}

function ArrowHead({
  x,
  y,
  angleDeg,
  color,
  size = 28,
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
  const p1 = {
    x: x - size * cos + size * 0.42 * sin,
    y: y - size * sin - size * 0.42 * cos,
  };
  const p2 = {
    x: x - size * cos - size * 0.42 * sin,
    y: y - size * sin + size * 0.42 * cos,
  };
  return <polygon points={`${x},${y} ${p1.x},${p1.y} ${p2.x},${p2.y}`} fill={color} stroke="none" />;
}

/** User-designed shirt flat (exact path) — measurement arrows drawn dynamically per zone/size. */
function ShirtBaseArtwork() {
  return (
    <>
      <path
        d="M46 811L58 833L102 897L112 915L115 917L117 922L120 923L161 905L219 891L244 882L252 881L297 867L319 858L356 848L366 843L405 832L440 819L460 814L498 800L534 790L538 787L609 765L654 747L686 737L692 733L737 718L760 708L767 707L775 703L786 703L788 712L789 737L794 766L799 831L802 846L804 881L813 952L815 989L817 992L823 1069L828 1104L828 1121L830 1127L827 1158L824 1167L818 1219L814 1236L813 1252L809 1268L809 1279L806 1289L799 1339L814 1352L849 1373L899 1397L914 1402L921 1407L950 1418L972 1421L989 1426L1007 1427L1025 1431L1044 1432L1099 1440L1113 1440L1121 1443L1237 1447L1296 1447L1312 1445L1355 1432L1364 1431L1383 1425L1390 1421L1409 1416L1432 1407L1451 1397L1460 1389L1446 1263L1443 1253L1441 1226L1437 1205L1434 1165L1437 1162L1436 1142L1443 1082L1447 1070L1461 922L1466 896L1480 755L1482 751L1485 728L1494 728L1521 741L1548 751L1555 756L1572 762L1619 784L1625 785L1653 799L1659 800L1688 814L1717 824L1736 833L1765 843L1773 848L1790 853L1981 929L2001 935L2007 939L2012 939L2021 944L2055 955L2061 959L2097 970L2116 978L2139 983L2182 1004L2191 997L2259 888L2259 886L2215 863L2145 806L2141 801L2135 798L2099 766L2075 752L2071 748L2058 742L2056 739L2052 738L2018 715L2015 715L2010 710L1996 703L1963 681L1959 680L1954 675L1898 642L1885 632L1866 622L1829 598L1807 588L1666 512L1661 511L1657 507L1616 487L1602 478L1589 473L1585 469L1535 444L1512 430L1479 414L1444 400L1436 395L1382 375L1378 372L1344 362L1335 357L1282 342L1278 338L1257 300L1247 291L1229 280L1181 266L1143 262L1106 263L1080 266L1038 279L1018 291L990 335L974 338L966 342L953 344L947 347L938 348L929 352L908 357L897 362L862 372L855 376L848 377L798 396L792 400L751 417L709 439L653 464L638 473L624 478L598 492L524 526L517 531L503 536L477 550L441 566L405 588L383 599L379 603L317 637L279 661L198 706L90 790L72 800Z"
        fill="#f3f3f3"
        stroke="none"
      />
      <g fill="none" stroke="#111" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
        <path d="M1434.0 1141.0L1436.1 1136.0L1441.9 1085.0L1447.2 1052.0L1460.0 925.0L1483.0 725.0" />
        <path d="M1546.0 452.0L1521.0 475.0L1511.0 488.0" />
        <path d="M1137.0 474.0L1130.0 475.0L938.0 470.0L762.0 468.0" />
        <path d="M1278.0 340.0L1262.3 311.0L1254.9 300.0L1245.0 291.1L1229.0 281.8L1192.0 269.6L1162.0 264.8L1137.0 263.0L1108.0 264.0L1075.0 268.7L1054.0 274.1L1039.0 279.8L1023.0 289.2L1015.6 296.0L1000.7 320.0L994.0 334.0" />
        <path d="M2138.0 981.0L2129.0 980.0L2065.0 958.4L1874.0 885.8L1691.0 813.4L1507.0 732.6L1484.0 724.0" />
        <path d="M1483.0 723.0L1486.0 663.0L1489.9 615.0L1511.0 489.0" />
        <path d="M162.0 903.0L181.0 899.7L227.0 887.0L458.0 813.0L597.0 767.3L750.0 710.9L786.0 699.0" />
        <path d="M1119.0 1440.0L1145.0 1443.0L1242.0 1446.0L1291.0 1446.0L1307.0 1444.3L1361.0 1430.0L1409.0 1414.2L1430.0 1405.8L1455.8 1391.4L1458.2 1388.0L1458.9 1384.0L1433.0 1174.0L1433.1 1167.0L1435.0 1162.0" />
        <path d="M1546.0 451.0L1526.0 439.1L1495.0 423.2L1431.0 394.4L1370.0 370.8L1322.0 354.2L1278.0 341.0" />
        <path d="M1110.0 1437.0L1104.0 1438.9L993.0 1424.8L949.0 1416.1L891.0 1391.8L850.0 1371.7L817.0 1352.0L805.0 1342.4L801.6 1338.0L801.8 1323.0L830.9 1131.0L787.0 700.0" />
        <path d="M994.0 334.0L915.0 356.0L842.0 380.7L777.0 406.6L740.0 423.9L728.0 431.0" />
        <path d="M994.0 334.0L1002.0 335.0L1070.0 330.0L1124.0 329.0L1196.0 332.0L1277.0 341.0" />
        <path d="M761.0 467.0L750.0 453.0L728.0 431.0" />
        <path d="M761.0 469.0L782.2 598.0L785.0 637.0L787.0 698.0" />
        <path d="M728.0 431.0L719.0 434.2L439.0 568.7L198.0 707.6L87.0 794.0" />
        <path d="M1510.0 488.0L1487.0 486.0L1433.0 484.0L1407.0 484.0L1348.0 481.0L1150.0 475.0" />
        <path d="M2215.0 865.0L2211.0 860.6L2096.0 765.8L1881.0 631.2L1824.0 597.1L1547.0 451.0" />
        <path d="M1110 1437L1119 1440" />
        <path d="M1435 1162L1434 1141" />
        <path d="M1137 474L1150 475" />
        <path d="M88 793L47 812.5L119 923L162.5 904" />
        <path d="M88 793L162.5 904" />
        <path d="M91 879C107.5 885 127.5 884 140 874L313.75 819.5L302.5 797L133.75 857" />
        <path d="M114.5 830.5L201 782" />
        <path d="M121 839.5L180 820" />
        <circle cx="110.5" cy="858" r="9.5" />
        <circle cx="204.5" cy="846" r="7.5" />
        <path d="M2215.5 865.5L2258.75 886.25L2183.75 1002.5L2139.5 981" />
        <path d="M2215.5 865.5L2139.5 980.5" />
        <path d="M2212.5 957.5C2200 962.5 2180 960 2160 948.75L2092.5 922.5L1977 881.25L1990.5 859.25L2170 931.75" />
        <path d="M2096.25 845.75L2187.5 903.75" />
        <path d="M2117.5 888.75L2182.5 913.75" />
        <circle cx="2193" cy="934.25" r="9.5" />
        <circle cx="2094.25" cy="915" r="7.5" />
      </g>
    </>
  );
}

/**
 * Anchors in the designer SVG viewBox (25 235 2255 1240).
 * Coordinates taken from the shirt seams so arrows sit on real edges.
 */
const ANCHORS = {
  centerX: 1145,
  collarY: 330,
  yokeY: 472,
  shoulderL: { x: 762, y: 468 },
  shoulderR: { x: 1510, y: 486 },
  chestY: 700,
  chestL: 790,
  chestR: 1480,
  waistY: 980,
  waistL: 820,
  waistR: 1450,
  hemY: 1438,
  hemL: 900,
  hemR: 1380,
  sleeveShoulder: { x: 1510, y: 486 },
  sleeveCuff: { x: 2170, y: 940 },
};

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
  const accent =
    fitKind === 'slim' && (zone === 'chest' || zone === 'waist' || zone === 'bottom_hem')
      ? ACCENT_SLIM
      : ACCENT_BLUE;
  const header = `${fitHeaderLabel(fit)} ${formatSizeToken(sizeLabel)}`.trim();

  const base = ZONE_BASE_CM[zone] || 100;
  const scale =
    cmValue && base
      ? Math.max(0.88, Math.min(1.14, cmValue / base))
      : 1;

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

  let measure: React.ReactNode = null;
  let labelX = 1680;
  let labelY = 360;

  if (zone === 'shirt_length') {
    const x = ANCHORS.centerX;
    const y1 = ANCHORS.collarY;
    const y2 = ANCHORS.hemY;
    const midY = (y1 + y2) / 2;
    measure = (
      <g>
        <line x1={x} y1={y1} x2={x} y2={y2} stroke={accent} strokeWidth="10" />
        <ArrowHead x={x} y={y1} angleDeg={-90} color={accent} size={36} />
        <ArrowHead x={x} y={y2} angleDeg={90} color={accent} size={36} />
        <line
          x1={x}
          y1={midY}
          x2={1680}
          y2={1180}
          stroke={accent}
          strokeWidth="5"
          strokeDasharray="18 14"
        />
      </g>
    );
    labelX = 1700;
    labelY = 1200;
  } else if (zone === 'sleeve_length') {
    const x1 = ANCHORS.sleeveShoulder.x;
    const y1 = ANCHORS.sleeveShoulder.y;
    const x2 = ANCHORS.sleeveCuff.x;
    const y2 = ANCHORS.sleeveCuff.y;
    // Scale cuff end slightly with size so longer sleeves read longer
    const dx = x2 - x1;
    const dy = y2 - y1;
    const sx2 = x1 + dx * scale;
    const sy2 = y1 + dy * scale;
    const ang = (Math.atan2(sy2 - y1, sx2 - x1) * 180) / Math.PI;
    measure = (
      <g>
        <line x1={x1} y1={y1} x2={sx2} y2={sy2} stroke={accent} strokeWidth="10" />
        <ArrowHead x={x1} y={y1} angleDeg={ang + 180} color={accent} size={34} />
        <ArrowHead x={sx2} y={sy2} angleDeg={ang} color={accent} size={34} />
        <line
          x1={(x1 + sx2) / 2}
          y1={(y1 + sy2) / 2}
          x2={1880}
          y2={380}
          stroke={accent}
          strokeWidth="5"
          strokeDasharray="18 14"
        />
      </g>
    );
    labelX = 1900;
    labelY = 360;
  } else if (zone === 'shoulder') {
    const y = ANCHORS.yokeY;
    const half = ((ANCHORS.shoulderR.x - ANCHORS.shoulderL.x) / 2) * scale;
    const x1 = ANCHORS.centerX - half;
    const x2 = ANCHORS.centerX + half;
    measure = (
      <g>
        <line x1={x1} y1={y} x2={x2} y2={y} stroke={accent} strokeWidth="10" />
        <ArrowHead x={x1} y={y} angleDeg={180} color={accent} size={34} />
        <ArrowHead x={x2} y={y} angleDeg={0} color={accent} size={34} />
        <line
          x1={ANCHORS.centerX}
          y1={y}
          x2={1680}
          y2={320}
          stroke={accent}
          strokeWidth="5"
          strokeDasharray="18 14"
        />
      </g>
    );
    labelX = 1700;
    labelY = 300;
  } else {
    const isChest = zone === 'chest';
    const isWaist = zone === 'waist';
    const y = isChest ? ANCHORS.chestY : isWaist ? ANCHORS.waistY : ANCHORS.hemY - 8;
    const baseHalf = isChest
      ? (ANCHORS.chestR - ANCHORS.chestL) / 2
      : isWaist
        ? (ANCHORS.waistR - ANCHORS.waistL) / 2
        : (ANCHORS.hemR - ANCHORS.hemL) / 2;
    // Slim looks narrower; contemporary slightly narrower
    const fitFactor = fitKind === 'slim' ? 0.9 : fitKind === 'contemporary' ? 0.96 : 1;
    const half = baseHalf * scale * fitFactor;
    const x1 = ANCHORS.centerX - half;
    const x2 = ANCHORS.centerX + half;
    measure = (
      <g>
        <line x1={x1} y1={y} x2={x2} y2={y} stroke={accent} strokeWidth="11" />
        <ArrowHead x={x1} y={y} angleDeg={180} color={accent} size={36} />
        <ArrowHead x={x2} y={y} angleDeg={0} color={accent} size={36} />
        <line
          x1={ANCHORS.centerX}
          y1={y}
          x2={1780}
          y2={isChest ? 360 : isWaist ? 760 : 1280}
          stroke={accent}
          strokeWidth="5"
          strokeDasharray="18 14"
        />
      </g>
    );
    labelX = 1800;
    labelY = isChest ? 340 : isWaist ? 740 : 1260;
  }

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="25 235 2255 1240"
      className={compact ? 'w-full h-full' : 'w-full max-w-[720px] h-auto'}
      role="img"
      aria-label={`${header} ${calloutLines.join(' ')}`}
    >
      <rect x="25" y="235" width="2255" height="1240" fill="#FFFFFF" />
      <ShirtBaseArtwork />
      {measure}

      <text
        x="60"
        y="290"
        fill={ACCENT_BLUE}
        fontFamily="Figtree, Rubik, sans-serif"
        fontSize={compact ? 48 : 64}
        fontWeight="700"
        letterSpacing="2"
      >
        {header}
      </text>

      <text
        x={labelX}
        y={labelY}
        fill={accent}
        fontFamily="Figtree, Rubik, sans-serif"
        fontSize={compact ? 42 : 52}
        fontWeight="500"
      >
        {calloutLines.map((line, i) => (
          <tspan key={line} x={labelX} dy={i === 0 ? 0 : 58}>
            {line}
          </tspan>
        ))}
      </text>
    </svg>
  );
}

export const TailoringZoneSketch: React.FC<{
  zone: TailoringZoneKey;
  customImageUrl?: string;
  fit?: string;
  sizeLabel?: string;
  cmValue?: number;
  preferSvg?: boolean;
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
        <MeasurementShirtSvg zone={zone} fit={fit} sizeLabel={sizeLabel} cmValue={cmValue} />
      </Wrapper>
    );
  }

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
      <div className="w-[170%] h-[170%]">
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
        <circle cx="80" cy="32" r="5" fill="#FFFFFF" stroke={accent} strokeWidth="1.3" />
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
        <circle cx="79" cy="32" r="5" fill="#FFFFFF" stroke={accent} strokeWidth="1.3" />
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
      <circle cx="80" cy="32" r="5" fill="#FFFFFF" stroke={accent} strokeWidth="1.3" />
    </svg>
  );
};

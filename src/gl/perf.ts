export type QualityTier = 'high' | 'balanced' | 'low';

export interface QualityProfile {
  tier: QualityTier;
  isMobile: boolean;
  isCoarsePointer: boolean;
  dprCap: number;
  antialias: boolean;
  insetMaxDim: number;
  insetDprCap: number;
  insetFps: number;
  bedTexelsPerUnit: number;
  bedMaxSize: number;
  waterSimRes: number;
  waterSimFps: number;
  waterInkDensity: number;
  waterInkMaxSize: number;
  shoreSegsX: number;
  shoreSegsY: number;
  shoreTexCols: number;
  shoreTexRows: number;
  beachLeafCount: number;
  pondLeafCount: number;
  pondFlowerCount: number;
  koiCount: number;
  sheetSegsX: number;
  sheetSegsY: number;
  posterTexWidth: number;
  posterTexHeight: number;
  posterFps: number;
}

const TIER_PRESETS: Record<QualityTier, Omit<QualityProfile, 'tier' | 'isMobile' | 'isCoarsePointer'>> = {
  high: {
    dprCap: 2,
    antialias: true,
    insetMaxDim: 1440,
    insetDprCap: 1.25,
    insetFps: 60,
    bedTexelsPerUnit: 20,
    bedMaxSize: 1536,
    waterSimRes: 448,
    waterSimFps: 60,
    waterInkDensity: 84,
    waterInkMaxSize: 896,
    shoreSegsX: 168,
    shoreSegsY: 120,
    shoreTexCols: 192,
    shoreTexRows: 148,
    beachLeafCount: 34,
    pondLeafCount: 32,
    pondFlowerCount: 10,
    koiCount: 6,
    sheetSegsX: 40,
    sheetSegsY: 56,
    posterTexWidth: 512,
    posterTexHeight: 416,
    posterFps: 24,
  },
  balanced: {
    dprCap: 1.5,
    antialias: false,
    insetMaxDim: 960,
    insetDprCap: 1.0,
    insetFps: 30,
    bedTexelsPerUnit: 14,
    bedMaxSize: 1024,
    waterSimRes: 320,
    waterSimFps: 45,
    waterInkDensity: 60,
    waterInkMaxSize: 640,
    shoreSegsX: 112,
    shoreSegsY: 84,
    shoreTexCols: 144,
    shoreTexRows: 112,
    beachLeafCount: 24,
    pondLeafCount: 24,
    pondFlowerCount: 8,
    koiCount: 5,
    sheetSegsX: 28,
    sheetSegsY: 40,
    posterTexWidth: 384,
    posterTexHeight: 312,
    posterFps: 15,
  },
  low: {
    dprCap: 1.0,
    antialias: false,
    insetMaxDim: 640,
    insetDprCap: 0.75,
    insetFps: 24,
    bedTexelsPerUnit: 9,
    bedMaxSize: 768,
    waterSimRes: 224,
    waterSimFps: 30,
    waterInkDensity: 40,
    waterInkMaxSize: 448,
    shoreSegsX: 76,
    shoreSegsY: 56,
    shoreTexCols: 112,
    shoreTexRows: 88,
    beachLeafCount: 16,
    pondLeafCount: 16,
    pondFlowerCount: 6,
    koiCount: 3,
    sheetSegsX: 20,
    sheetSegsY: 28,
    posterTexWidth: 256,
    posterTexHeight: 208,
    posterFps: 10,
  },
};

export function detectQualityProfile(viewportW: number): QualityProfile {
  const nav = typeof navigator !== 'undefined' ? (navigator as any) : undefined;
  const win = typeof window !== 'undefined' ? window : undefined;

  const isCoarsePointer = Boolean(win?.matchMedia?.('(pointer: coarse)').matches);
  const isMobile = viewportW <= 768 || isCoarsePointer;
  const cores: number = Number(nav?.hardwareConcurrency) || 4;
  const mem: number = Number(nav?.deviceMemory) || 8;
  const saveData = Boolean(nav?.connection?.saveData);
  const reducedMotion = Boolean(win?.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

  let tier: QualityTier = 'high';
  if (saveData || mem <= 2 || cores <= 2 || reducedMotion) {
    tier = 'low';
  } else if (isMobile || mem <= 4 || cores <= 4) {
    tier = 'balanced';
  }

  return {
    tier,
    isMobile,
    isCoarsePointer,
    ...TIER_PRESETS[tier],
  };
}

export function getTierPreset(tier: QualityTier) {
  return TIER_PRESETS[tier];
}

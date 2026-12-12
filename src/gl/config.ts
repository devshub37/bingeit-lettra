export interface PosterEntry {
  id: string;
  title: string;
  year: string;
  rating: string;
  platform: string;
  src: string;
}

export const MOVIE_POSTERS: PosterEntry[] = [
  { id: 'interstellar', title: 'Interstellar', year: '2014', rating: 'IMDb 8.7', platform: 'PRIME', src: '/posters/interstellar.jpg' },
  { id: 'dune-part-two', title: 'Dune: Part Two', year: '2024', rating: 'IMDb 8.5', platform: 'NETFLIX', src: '/posters/dune-part-two.jpeg' },
  { id: 'oppenheimer', title: 'Oppenheimer', year: '2023', rating: 'IMDb 8.3', platform: 'HOTSTAR', src: '/posters/oppenheimer.jpg' },
  { id: 'inception', title: 'Inception', year: '2010', rating: 'IMDb 8.8', platform: 'PRIME', src: '/posters/inception.jpg' },
  { id: 'blade-runner-2049', title: 'Blade Runner 2049', year: '2017', rating: 'IMDb 8.0', platform: 'NETFLIX', src: '/posters/blade-runner-2049.png' },
  { id: 'the-dark-knight', title: 'The Dark Knight', year: '2008', rating: 'IMDb 9.0', platform: 'PRIME', src: '/posters/the-dark-knight.jpg' },
  { id: 'mad-max-fury-road', title: 'Mad Max: Fury Road', year: '2015', rating: 'IMDb 8.1', platform: 'NETFLIX', src: '/posters/mad-max-fury-road.jpg' },
  { id: 'top-gun-maverick', title: 'Top Gun: Maverick', year: '2022', rating: 'IMDb 8.2', platform: 'PRIME', src: '/posters/top-gun-maverick.jpg' },
  { id: 'the-matrix', title: 'The Matrix', year: '1999', rating: 'IMDb 8.7', platform: 'NETFLIX', src: '/posters/the-matrix.png' },
  { id: 'spider-verse', title: 'Across the Spider-Verse', year: '2023', rating: 'IMDb 8.5', platform: 'NETFLIX', src: '/posters/spider-verse.jpg' },
  { id: 'spirited-away', title: 'Spirited Away', year: '2001', rating: 'IMDb 8.6', platform: 'NETFLIX', src: '/posters/spirited-away.png' },
  { id: 'everything-everywhere', title: 'Everything Everywhere', year: '2022', rating: 'IMDb 7.8', platform: 'PRIME', src: '/posters/everything-everywhere.jpg' },
  { id: 'parasite', title: 'Parasite', year: '2019', rating: 'IMDb 8.5', platform: 'HOTSTAR', src: '/posters/parasite.png' },
  { id: 'the-godfather', title: 'The Godfather', year: '1972', rating: 'IMDb 9.2', platform: 'PRIME', src: '/posters/the-godfather.jpg' },
  { id: 'pulp-fiction', title: 'Pulp Fiction', year: '1994', rating: 'IMDb 8.9', platform: 'NETFLIX', src: '/posters/pulp-fiction.jpg' },
  { id: 'fight-club', title: 'Fight Club', year: '1999', rating: 'IMDb 8.8', platform: 'HOTSTAR', src: '/posters/fight-club.jpg' },
  { id: 'whiplash', title: 'Whiplash', year: '2014', rating: 'IMDb 8.5', platform: 'NETFLIX', src: '/posters/whiplash.jpg' },
  { id: 'shawshank-redemption', title: 'The Shawshank Redemption', year: '1994', rating: 'IMDb 9.3', platform: 'PRIME', src: '/posters/shawshank-redemption.jpg' },
];

export const SCREEN_POSTER_REELS: Record<string, PosterEntry[]> = {
  // TV2 (upper left)
  a_surface: [
    MOVIE_POSTERS[0], // Interstellar
    MOVIE_POSTERS[1], // Dune Part Two
    MOVIE_POSTERS[2], // Oppenheimer
    MOVIE_POSTERS[3], // Inception
    MOVIE_POSTERS[4], // Blade Runner 2049
  ],
  // TV3 (right)
  give_words: [
    MOVIE_POSTERS[5], // The Dark Knight
    MOVIE_POSTERS[6], // Mad Max
    MOVIE_POSTERS[7], // Top Gun Maverick
    MOVIE_POSTERS[8], // The Matrix
  ],
  // TV4 (top)
  lettra: [
    MOVIE_POSTERS[9], // Spider-Verse
    MOVIE_POSTERS[10], // Spirited Away
    MOVIE_POSTERS[11], // Everything Everywhere
    MOVIE_POSTERS[12], // Parasite
  ],
  // MAC (bottom-right compact CRT)
  any_angle: [
    MOVIE_POSTERS[13], // The Godfather
    MOVIE_POSTERS[14], // Pulp Fiction
    MOVIE_POSTERS[15], // Fight Club
    MOVIE_POSTERS[16], // Whiplash
    MOVIE_POSTERS[17], // Shawshank
  ],
};

export interface NoteSpan {
  start: number;
  end: number;
  weight?: number;
  italic?: boolean;
}

export interface NoteBlock {
  kind: 'heading' | 'paragraph';
  level?: 1 | 2;
  text: string;
  spans: NoteSpan[];
}

function buildBlock(
  kind: 'heading' | 'paragraph',
  parts: Array<string | [string, { weight?: number; italic?: boolean }]>,
  level?: 1 | 2,
): NoteBlock {
  let text = '';
  const spans: NoteSpan[] = [];
  for (const part of parts) {
    if (typeof part === 'string') {
      text += part;
    } else {
      const [str, opts] = part;
      spans.push({ start: text.length, end: text.length + str.length, ...opts });
      text += str;
    }
  }
  return { kind, level, text, spans };
}

export const BINGEIT_LAKE_NOTE: NoteBlock[] = [
  buildBlock('heading', [['About bingeIT', { weight: 500 }]], 1),
  buildBlock('paragraph', [
    'Streaming, simplified — ',
    ['every major catalog unified in one native app.', { italic: true }],
  ]),
  buildBlock('paragraph', [
    'bingeIT brings ',
    ['Netflix, Prime Video, Disney+, and JioHotstar', { weight: 500 }],
    ' together in a fast, ad-free client at an extremely affordable price.',
  ]),
  buildBlock('paragraph', [
    'Built natively for ',
    ['macOS Universal, Windows x64/x86, and Android', { weight: 500 }],
    ' — with synced Continue Watching, IMDb ratings, and up to 3 devices on one pass.',
  ]),
  buildBlock('paragraph', [
    'Launch Special: claim your ',
    ['first 15 days completely free', { weight: 500 }],
    ' (Dec 1–15, 2026) — zero ads, zero clutter, pure cinema.',
  ]),
];

export const SCENE_COPY = {
  lakeTitle: 'Cinema,\nunbound.',
  lakeSubtitle: 'Netflix · Prime · Disney+ · Hotstar',
  tvHeading: 'Now press\nplay.',
  tvMonitor: 'bingeIT — Cinema, unbound.\nAll platforms. One native app.',
};

// Camera & timeline stops:
// Progress j runs 0.0 -> 3.0 across the 3D journey:
//   0.00 - 0.22 : Hook 1 (Pond — spontaneous start when scrolling down)
//   0.22 - 1.15 : Glide smoothly down onto tilted Beach Note
//   1.15 - 1.62 : Hook 2 (Note on the Beach — compact dwell for faster continuation)
//   1.62 - 2.04 : TV Pullback Phase 1 — optical match-cut into Hook 3 (Note inside main CRT screen)
//   2.04 - 2.52 : TV Pullback Phase 2 — desk & 4 poster CRTs fly in to Hook 4 (TV Wall)
//   2.52 - 3.00 : Desk landing settle & free scroll into BingeIt pricing
export const JOURNEY_STOPS = {
  pond: { from: 0, to: 0.22 },
  sheet: { from: 1.15, to: 1.62 },
  tvStart: 1.62,
  tvExit: 2.04,
  tvLanded: 2.52,
  tvEnd: 3.0,
};

// Canonical 3D progress stops for the 4 smooth scroll-snap hooks:
//   [0] Pond landing screen
//   [1] Note on the beach
//   [2] Note framed on the main CRT screen before stack pullback
//   [3] Full TV Wall
export const HOOK_PROGRESS_STOPS = [0, 1.24, 2.01, 2.58] as const;

export const WATER_CONFIG = {
  motion: {
    scale: 0.81,
    waveAmp: 0.185,
    waveScale: 2.95,
    waveSpeed: 2.15,
    causticWobble: 0.7,
  },
  rosettes: {
    radius: 0.8,
    bumpFreq: 7.4,
    bumpDepth: 0.33,
    creaseBlur: 3.5,
    crease: 0.025,
  },
  lace: {
    width: -0.115,
    core: -0.022,
    breath: 1.85,
    bite: 4.2,
    glints: 0.32,
  },
  stamps: {
    freqA: 3.65,
    freqB: 5,
    freqC: 1.95,
    radius: 0.55,
    rim: 0.01,
    variation: 5,
    bias: 2,
  },
  light: {
    x: 9.6,
    y: -13.8,
    angle: -84,
    width: 8,
    length: 3.5,
    strength: 1.25,
    glow: 0.82,
    thinStamps: 1.88,
    widenLace: 2.1,
    ambient: 0.08,
    ambientGradient: 0.45,
    midLight: 0.3,
  },
  ripples: {
    domain: 24,
    speed: 1.05,
    damping: 0.964,
    fingerRadius: 0.175,
    fingerStrength: 0.24,
    fingerSlow: 0.28,
    fingerFast: 4.5,
    dropRadius: 0.19,
    dropStrength: 0.65,
    dropRings: 1.1,
    dropRebound: 0.5,
    dropReboundDelay: 0.28,
    refraction: 4.4,
    crest: 0.68,
    trough: 0.34,
    threshold: 0.032,
    ringLight: 0.18,
  },
  depth: {
    opacity: 0.58,
    edge: 0.34,
    shadow: 0.62,
    shadowX: -0.13,
    shadowY: -0.36,
    softness: 1,
    lift: 0.163,
    color: '#084175',
  },
  palette: {
    // Demon Slayer Water Breathing (Mizu no Kokyu): luminous light cerulean, sky cyan & crisp icy Ukiyo-e white-foam lace
    laceCore: { shade: '#99e6ff', mid: '#dcf5ff', sun: '#ffffff' },
    lace: { shade: '#22b3f5', mid: '#78d8ff', sun: '#ecf9ff' },
    rim: { shade: '#138ad1', mid: '#3ebdf5', sun: '#c9efff' },
    fill: { shade: '#117bc4', mid: '#37b2f0', sun: '#9fe1ff' },
    stamp1: { shade: '#0f6cb0', mid: '#269be0', sun: '#82d3fc' },
    stamp2: { shade: '#0d5b99', mid: '#1c87cc', sun: '#68c3f7' },
    stamp3: { shade: '#0b4b82', mid: '#1572b3', sun: '#4db0eb' },
  },
};

export const BED_CONFIG = {
  ground: { color: '#115d96', mottle: 0.34, mottleScale: 0.3, grit: 0.14 },
  stones: {
    spacing: 1.15,
    density: 0.62,
    size: 0.47,
    sizeJitter: 0.59,
    squash: 0.41,
    wobble: 0.1,
    angular: 0.43,
    colorJitter: 0.24,
  },
  kinds: {
    mossy: { share: 0.35, size: 1.1, color: '#4786ab' },
    grey: { share: 0.3, size: 1.0, color: '#79acc9' },
    dark: { share: 0.2, size: 1.15, color: '#103152' },
    white: { share: 0.15, size: 0.45, color: '#d4f2ff' },
  },
  moss: { color: '#399ed6', cover: 0.52, scale: 3.5, soft: 0.12, others: 0.25 },
  shading: { light: 0.52, shade: 0.42, edge: 0.1, soft: 0.2, flat: 1, highlight: 0.38, rim: 0.45, grain: 0.15 },
  shadow: { strength: 0.6, length: 0.22, soft: 0.1, contact: 0.45 },
  water: { drift: 0.4, touch: 1.17, depth: 1.1, maxBend: 0.94, rings: 0.18, caustics: 0.4, murk: 0.58 },
};

export const INK_CONFIG = {
  words: {
    color: '#ffffff',
    drift: 0.32,
    touch: 0.52,
    maxBend: 0.46,
  },
  underwater: {
    depth: 0.64,
    murk: 0.68,
    surface: 0.55,
    absorb: 0.36,
    caustics: 0.34,
  },
  sim: {
    restore: 1.95,
    settle: 1.25,
    dragRadius: 1.15,
    maxDrag: 14,
    slosh: 1.54,
    rippleStir: 2.1,
    swirl: 2.5,
    spread: 3.6,
  },
};

export const FLOATS_CONFIG = {
  finger: { radius: 2.3, push: 1.45 },
  rings: { push: 0.55, speed: 4.2, width: 0.82, decay: 0.9, bob: 0.06 },
  settle: { spring: 2.6, damping: 0.5, spin: 0.35 },
};

export const KOI_CONFIG = {
  school: { count: 6, length: 2.9, lengthJitter: 0.28, speed: 2.35, speedJitter: 0.25, turn: 0.85, spacing: 3.8 },
  area: { x: 0, y: -1.5, rx: 13.5, ry: 12.0, shallows: 0.15 },
  depth: { shallow: 0.2, deep: 0.85, drift: 0.08, murk: 0.65, caustics: 0.35 },
  refraction: { drift: 0.4, touch: 1.17, depth: 0.58, maxBend: 0.94 },
  swim: { beat: 4, beatPerSpeed: 1.2, bend: 0.6 },
  wake: {
    strength: 0.01,
    radius: 0.2,
    at: -0.2,
    length: 0.45,
    follow: 0.45,
    reach: 1.8,
    waveSpeed: 0.4,
    damping: 0.93,
    push: 1.25,
    pushRadius: 4.2,
  },
  react: { flee: 3.2, fleeSlow: 2, fleeFast: 25, scatter: 6, boost: 2.3, kiss: 0.25 },
  look: { light: 1.05, shade: 0.6, edge: 0.05, soft: 0.3, highlight: 0.25, fin: 0.55, finLight: 0.45, patchScale: 1 },
  breeds: [
    { base: '#f3eee4', patch: '#e2461b', spot: '#151515', patchAmt: 1, spotAmt: 0 },
    { base: '#f3eee4', patch: '#df4a1c', spot: '#141414', patchAmt: 1, spotAmt: 1 },
    { base: '#bb8a32', patch: '#dea97b', spot: '#000000', patchAmt: 0.7, spotAmt: 0 },
    { base: '#1a1a1a', patch: '#e4521f', spot: '#f2ece2', patchAmt: 1, spotAmt: 0.9 },
    { base: '#ff7b2e', patch: '#fff3e6', spot: '#000000', patchAmt: 0.8, spotAmt: 0 },
  ],
};

export const SHEET_PLACE = {
  x: 0.0,
  y: -21.5,
  z: 0.135,
  yaw: 0.06,
  width: 3.6,
  height: 3.6 * Math.SQRT2,
};

export const WATER_Z = 0;
export const BED_Z = -1.9;
export const WATER_SCALE = 0.475;

export const TV_CONFIG = {
  pullback: { exitAt: 2.04, exitDistance: 1.31, pullOut: 1.22, lookAbove: 17, lookAbovePeak: 0.82 },
  deskFlyIn: { from: 2.04, until: 2.52 },
  deskShadows: { opacity: 0.55, growFrom: 0.4, fadeHeight: 2, maskFrom: 2.38, maskTo: 2.52 },
  timing: { headingAt: 2.44, monitorsFrom: 2.34 },
  scroll: { drop: 0.36, back: 0, tip: 0.65 },
  fog: { fogStart: 0.05, fogEnd: -1.4, color: '#090b0b', sideStart: 6, sideEnd: 0.5 },
  heading: {
    wallGap: 0.05,
    lineHeight: 1.0,
    tracking: -0.04,
    color: '#6f5035',
    paperColor: '#e9e1cf',
    woodGrain: 0.72,
    wallLight: 5.2,
    wallLightContrast: 1.0,
    wallLightSaturation: 0.3,
    plankHeight: 0.5,
  },
  monitor: { gap: 12, brighten: 0.28 },
  pointer: {
    fadeIn: 0.18,
    cameraSway: 0.015,
    tiltMax: 7,
    tiltGain: 1.4,
    tiltLag: 3,
    tiltBounce: 0.45,
    scrollLag: 6,
    scrollLagGain: 2,
    floatBob: 0.04,
    floatTurn: 2.5,
    floatSpeed: 1,
  },
  room: { authored: 1, studio: 0.55 },
  filter: {
    noiseStrength: 0.032,
    noiseCells: 166,
    noiseSpeed: 5,
    scanlineStrength: 0.28,
    scanlineCount: 92,
    bandStrength: 0.22,
    bandWidth: 0.32,
    bandSpeed: 0.28,
    distortion: 0.085,
    vignette: 1.05,
    flicker: 0.018,
    desaturation: 0,
  },
};

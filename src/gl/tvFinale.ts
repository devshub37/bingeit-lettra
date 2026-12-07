import {
  AmbientLight,
  AnimationClip,
  Box3,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  DirectionalLight,
  DoubleSide,
  FogExp2,
  Group,
  KeyframeTrack,
  LinearFilter,
  Mesh,
  MeshBasicNodeMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Object3D,
  PerspectiveCamera,
  PointLight,
  Quaternion,
  Raycaster,
  Scene,
  SRGBColorSpace,
  Texture,
  Vector2,
  Vector3,
} from 'three/webgpu';
import {
  abs,
  clamp,
  dot,
  float,
  fract,
  length,
  mix,
  mod,
  sin,
  smoothstep,
  texture,
  uniform,
  uv,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { configureFontTexture, createText, loadFont } from 'lettra/three';
import type { TextHandle } from 'lettra/three';
import { PosterEntry, SCENE_COPY, SCREEN_POSTER_REELS, TV_CONFIG } from './config';

export type ScreenId = 'hero' | 'a_surface' | 'give_words' | 'lettra' | 'any_angle';

export interface TvHit {
  kind: 'screen' | 'key' | 'knob';
  screenId?: ScreenId;
  code?: string;
  knobId?: 'hue' | 'tint';
}

export interface ScreenScreenInfo {
  id: ScreenId;
  isHero: boolean;
  poster?: PosterEntry;
  left: number;
  top: number;
  width: number;
  height: number;
  visible: boolean;
}

export interface TvFinaleHandle {
  scene: Scene;
  camera: PerspectiveCamera;
  ready: Promise<void>;
  update(
    time: number,
    dt: number,
    progressJ: number,
    viewportW: number,
    viewportH: number,
    pointerNdc: { x: number; y: number } | null,
    reducedMotion: boolean,
  ): void;
  hitTest(ndcX: number, ndcY: number): TvHit | null;
  handleClick(hit: TvHit): boolean;
  setHoveredScreen(id: ScreenId | null): void;
  setTerminalFocus(focused: boolean): void;
  typeCharacter(char: string): void;
  backspace(): void;
  submitCommand(): string | null;
  getTerminalText(): string;
  pressVirtualKey(code: string): void;
  getScreenInfos(viewportW: number, viewportH: number): ScreenScreenInfo[];
  dispose(): void;
}

const SCREEN_NAME_MAP: Record<string, ScreenId> = {
  hero: 'hero',
  stay_curious: 'a_surface',
  tune_in: 'give_words',
  lettra: 'lettra',
  a_surface: 'any_angle',
};

const SECONDARY_SCREENS: ScreenId[] = ['a_surface', 'give_words', 'lettra', 'any_angle'];

const KNOB_SPECS: Array<{ id: 'hue' | 'tint'; centre: [number, number]; radius: number; front: number }> = [
  { id: 'hue', centre: [0.3806, 0.2317], radius: 0.036, front: 0.4425 },
  { id: 'tint', centre: [0.3806, 0.1017], radius: 0.036, front: 0.4425 },
];

const KEY_CODE_CHAR_MAP: Record<string, string> = {
  Space: ' ',
  Period: '.',
  Comma: ',',
  Slash: '/',
  Minus: '-',
  Equal: '=',
  Semicolon: ';',
  Quote: "'",
};

function stripSuffix(name: string): string {
  // Three's GLTFLoader strips dots via PropertyBinding.sanitizeNodeName (e.g. tv_hero.001 -> tv_hero001)
  return name.replace(/(?:\.\d+|\d{3})$/, '');
}

interface ParsedTrack {
  property: 'position' | 'quaternion' | 'scale';
  interpolant: { evaluate(t: number): ArrayLike<number> };
  stride: number;
}

interface ObjectTrackBinding {
  object: Object3D;
  tracks: ParsedTrack[];
}

function isValidTrack(track: KeyframeTrack): ParsedTrack | null {
  const dotIdx = track.name.lastIndexOf('.');
  if (dotIdx < 0) return null;
  const prop = track.name.slice(dotIdx + 1);
  if (prop !== 'position' && prop !== 'quaternion' && prop !== 'scale') return null;

  const stride = prop === 'quaternion' ? 4 : 3;
  const times = track.times;
  if (!times.length) return null;

  // Use Three's native interpolant so both LINEAR and glTF CUBICSPLINE tracks evaluate properly
  const interpolant = (track as any).createInterpolant() as { evaluate(t: number): ArrayLike<number> };
  const t0 = times[0];
  const t1 = times[times.length - 1];
  const sampleCount = 5;
  const samples: number[][] = [];

  for (let s = 0; s < sampleCount; s++) {
    const t = t0 + ((t1 - t0) * s) / (sampleCount - 1);
    const val = Array.from(interpolant.evaluate(t) as ArrayLike<number>);
    if (prop === 'quaternion') {
      const len = Math.hypot(val[0], val[1], val[2], val[3]);
      if (!Number.isFinite(len) || len < 0.25) return null;
    } else if (prop === 'scale') {
      if (Math.abs(val[0]) + Math.abs(val[1]) + Math.abs(val[2]) < 1e-4) return null;
    }
    samples.push(val);
  }

  // Only keep tracks that actually animate over the clip so resting props stay intact
  let moves = false;
  for (let s = 1; s < samples.length && !moves; s++) {
    for (let c = 0; c < stride; c++) {
      if (Math.abs(samples[s][c] - samples[0][c]) > 1e-4) {
        moves = true;
        break;
      }
    }
  }
  if (!moves) return null;

  return { property: prop, interpolant, stride };
}

/** Builds planar [0,1]x[0,1] screen UVs directly from local XY vertex bounds. */
function buildPlanarScreenUVs(geo: BufferGeometry): void {
  geo.computeBoundingBox();
  const bb = geo.boundingBox;
  if (!bb) return;
  const pos = geo.getAttribute('position');
  if (!pos) return;

  const minX = bb.min.x;
  const minY = bb.min.y;
  const sizeX = Math.max(bb.max.x - bb.min.x, 1e-5);
  const sizeY = Math.max(bb.max.y - bb.min.y, 1e-5);

  const uvArr = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    uvArr[i * 2] = (pos.getX(i) - minX) / sizeX;
    uvArr[i * 2 + 1] = (pos.getY(i) - minY) / sizeY;
  }
  geo.setAttribute('uv', new BufferAttribute(uvArr, 2));
}

function getTriangleList(geo: BufferGeometry): number[][] {
  const index = geo.getIndex();
  const count = index ? index.count : geo.getAttribute('position').count;
  const tris: number[][] = [];
  for (let i = 0; i < count; i += 3) {
    if (index) {
      tris.push([index.getX(i), index.getX(i + 1), index.getX(i + 2)]);
    } else {
      tris.push([i, i + 1, i + 2]);
    }
  }
  return tris;
}

/** Splits rotary knob geometry cleanly from tv_hero_body so it spins on click. */
function splitRotaryKnob(
  bodyMesh: Mesh,
  spec: { id: 'hue' | 'tint'; centre: [number, number]; radius: number; front: number },
): Mesh | null {
  const geo = bodyMesh.geometry;
  const pos = geo.getAttribute('position');
  if (!pos) return null;
  const tris = getTriangleList(geo);
  const v = new Vector3();

  const isKnobVert = (idx: number) => {
    v.fromBufferAttribute(pos, idx);
    return (
      v.z >= spec.front &&
      Math.hypot(v.x - spec.centre[0], v.y - spec.centre[1]) <= spec.radius
    );
  };

  const knobTris = tris.filter((t) => t.every(isKnobVert));
  if (!knobTris.length) return null;

  const restTris = tris.filter((t) => !t.every(isKnobVert));
  const knobGeo = new BufferGeometry();

  for (const [attrName, attr] of Object.entries(geo.attributes)) {
    const itemSize = attr.itemSize;
    const out = new Float32Array(knobTris.length * 3 * itemSize);
    knobTris.forEach((tri, tIdx) => {
      tri.forEach((vIdx, cIdx) => {
        for (let k = 0; k < itemSize; k++) {
          let val = attr.getComponent(vIdx, k);
          if (attrName === 'position' && k < 2) {
            val -= spec.centre[k];
          }
          out[(tIdx * 3 + cIdx) * itemSize + k] = val;
        }
      });
    });
    knobGeo.setAttribute(attrName, new BufferAttribute(out, itemSize, attr.normalized));
  }

  geo.setIndex(restTris.flat());

  const knobMesh = new Mesh(knobGeo, bodyMesh.material);
  knobMesh.name = `${bodyMesh.name}_knob_${spec.id}`;
  knobMesh.position.set(spec.centre[0], spec.centre[1], 0);
  knobMesh.userData.knobId = spec.id;
  return knobMesh;
}

class HeroTerminalCanvas {
  readonly canvas: HTMLCanvasElement;
  readonly texture: CanvasTexture;
  private ctx: CanvasRenderingContext2D;
  private inputBuffer = '';
  private outputLines: string[] = [
    'NETFLIX · PRIME · DISNEY+ · HOTSTAR',
    'DEC 1–15 PASS · ₹0 / 15 DAYS · 3 DEVICES',
    'TYPE "help" OR SCROLL BELOW TO CLAIM PASS',
  ];
  private dirty = true;
  private lastCaretOn = true;
  private focused = false;

  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = 1024;
    this.canvas.height = 916;
    const ctx = this.canvas.getContext('2d')!;
    this.ctx = ctx;

    this.texture = new CanvasTexture(this.canvas);
    this.texture.colorSpace = SRGBColorSpace;
    this.texture.minFilter = LinearFilter;
    this.texture.magFilter = LinearFilter;
    this.texture.generateMipmaps = false;
  }

  setFocused(focused: boolean): void {
    if (this.focused !== focused) {
      this.focused = focused;
      this.dirty = true;
    }
  }

  getText(): string {
    return this.inputBuffer;
  }

  pushChar(ch: string): void {
    if (this.inputBuffer.length >= 34) return;
    this.inputBuffer += ch;
    this.dirty = true;
  }

  backspace(): void {
    if (!this.inputBuffer.length) return;
    this.inputBuffer = this.inputBuffer.slice(0, -1);
    this.dirty = true;
  }

  submit(): string | null {
    const raw = this.inputBuffer.trim();
    const cmd = raw.toLowerCase();
    this.inputBuffer = '';
    this.dirty = true;

    if (!raw) return null;

    if (cmd === 'clear' || cmd === 'cls') {
      this.outputLines = ['TERMINAL CLEARED · TYPE "help"'];
      return 'clear';
    }
    if (cmd === 'help' || cmd === '?') {
      this.outputLines = [
        'CMDS: help | platforms | pass | posters',
        'FX  : degauss | static | clear',
      ];
      return 'help';
    }
    if (cmd === 'platforms' || cmd === 'apps') {
      this.outputLines = [
        'UNIFIED: NETFLIX · PRIME VIDEO',
        '       : DISNEY+ · JIOHOTSTAR · 4K HDR',
        'CLIENTS: MACOS · WINDOWS · ANDROID APK',
      ];
      return 'platforms';
    }
    if (cmd === 'pass' || cmd === 'free' || cmd === 'price') {
      this.outputLines = [
        '15-DAY LAUNCH PASS · DEC 1–15, 2026',
        'PRICE: ₹0 LAUNCH SPECIAL · ZERO ADS',
        'INVITE FRIENDS FOR +7D PER UPGRADE',
      ];
      return 'pass';
    }
    if (cmd === 'posters' || cmd === 'next' || cmd === 'play') {
      this.outputLines = ['CYCLED ALL 4 MOVIE POSTER SCREENS.'];
      return 'posters';
    }
    if (cmd === 'degauss') {
      this.outputLines = ['DEGAUSS COIL FIRED ACROSS TUBE STACK.'];
      return 'degauss';
    }
    if (cmd === 'static') {
      this.outputLines = ['TUNER STATIC BURST DISPATCHED.'];
      return 'static';
    }

    this.outputLines = [
      `> ${raw}`,
      'STREAMING QUEUED IN BINGEIT ENGINE · TRY "help"',
    ];
    return cmd;
  }

  appendMessage(line: string): void {
    this.outputLines = [...this.outputLines.slice(-2), line];
    this.dirty = true;
  }

  update(time: number): void {
    const caretOn = Math.floor(time * 2.1) % 2 === 0;
    if (!this.dirty && caretOn === this.lastCaretOn) return;
    this.lastCaretOn = caretOn;
    this.dirty = false;
    this.draw(caretOn);
    this.texture.needsUpdate = true;
  }

  private drawBrandIcon(x: number, y: number, size: number): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(x, y);
    const s = size / 24;
    ctx.scale(s, s);
    ctx.shadowColor = 'rgba(217, 174, 128, 0.9)';
    ctx.shadowBlur = 16;
    ctx.fillStyle = '#D9AE80';
    // Outer square frame
    ctx.fillRect(2, 2, 20, 2.2);
    ctx.fillRect(2, 19.8, 20, 2.2);
    ctx.fillRect(2, 2, 2.2, 20);
    ctx.fillRect(19.8, 2, 2.2, 20);
    // Projector circle & beam / play diamond
    ctx.beginPath();
    ctx.arc(12, 12, 5.2, 0, Math.PI * 2);
    ctx.fillStyle = '#FAF0E0';
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(10.2, 9.2);
    ctx.lineTo(15.6, 12);
    ctx.lineTo(10.2, 14.8);
    ctx.closePath();
    ctx.fillStyle = '#070605';
    ctx.fill();
    ctx.restore();
  }

  private draw(caretOn: boolean): void {
    const ctx = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;

    // Deep CRT phosphor black background with warm center bloom
    ctx.fillStyle = '#040404';
    ctx.fillRect(0, 0, w, h);

    const grad = ctx.createRadialGradient(w * 0.5, h * 0.44, 24, w * 0.5, h * 0.48, w * 0.62);
    grad.addColorStop(0, 'rgba(217, 174, 128, 0.14)');
    grad.addColorStop(0.55, 'rgba(130, 88, 44, 0.05)');
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Subtle bezel guide frame
    ctx.strokeStyle = 'rgba(217, 174, 128, 0.22)';
    ctx.lineWidth = 2;
    ctx.strokeRect(48, 48, w - 96, h - 96);

    // Top status bar with BingeIt BrandMark icon
    this.drawBrandIcon(84, 80, 52);

    ctx.font = '700 22px "JetBrains Mono", ui-monospace, monospace';
    ctx.fillStyle = '#D9AE80';
    ctx.textBaseline = 'middle';
    ctx.fillText('BINGEIT // NATIVE TERMINAL', 156, 98);

    ctx.font = '500 18px "JetBrains Mono", ui-monospace, monospace';
    ctx.fillStyle = 'rgba(250, 240, 224, 0.68)';
    ctx.fillText('CH-01 · MAC / WIN / ANDROID', 156, 128);

    // Live pill right
    ctx.fillStyle = 'rgba(52, 211, 153, 0.16)';
    ctx.fillRect(w - 280, 84, 196, 40);
    ctx.strokeStyle = 'rgba(52, 211, 153, 0.55)';
    ctx.strokeRect(w - 280, 84, 196, 40);
    ctx.fillStyle = '#34D399';
    ctx.beginPath();
    ctx.arc(w - 254, 104, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.font = '700 18px "JetBrains Mono", ui-monospace, monospace';
    ctx.fillText('DEC 1–15 LIVE', w - 238, 105);

    // Hero BingeIt Wordmark inside CRT
    ctx.save();
    ctx.shadowColor = 'rgba(255, 237, 210, 0.72)';
    ctx.shadowBlur = 24;
    ctx.fillStyle = '#FFEDD2';
    ctx.font = '900 118px "Aspekta", -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText('bingeIT', 84, 315);
    ctx.restore();

    ctx.font = '600 32px "JetBrains Mono", ui-monospace, monospace';
    ctx.fillStyle = '#D9AE80';
    ctx.fillText('Cinema, unbound.', 88, 376);

    ctx.font = '400 24px "JetBrains Mono", ui-monospace, monospace';
    ctx.fillStyle = 'rgba(250, 240, 224, 0.78)';
    ctx.fillText('Every catalog. One clean native app.', 88, 422);

    // Horizontal rule
    ctx.fillStyle = 'rgba(217, 174, 128, 0.28)';
    ctx.fillRect(88, 462, w - 176, 2);

    // Output lines
    ctx.font = '500 24px "JetBrains Mono", ui-monospace, monospace';
    this.outputLines.slice(-4).forEach((line, idx) => {
      ctx.fillStyle = idx === 0 ? '#FAF0E0' : 'rgba(250, 240, 224, 0.78)';
      ctx.fillText(line, 88, 520 + idx * 46);
    });

    // Interactive prompt box at bottom
    const promptY = 740;
    ctx.fillStyle = this.focused ? 'rgba(217, 174, 128, 0.14)' : 'rgba(255, 255, 255, 0.04)';
    ctx.fillRect(84, promptY - 46, w - 168, 88);
    ctx.strokeStyle = this.focused ? 'rgba(217, 174, 128, 0.85)' : 'rgba(217, 174, 128, 0.35)';
    ctx.lineWidth = 2;
    ctx.strokeRect(84, promptY - 46, w - 168, 88);

    ctx.save();
    ctx.shadowColor = 'rgba(255, 237, 210, 0.85)';
    ctx.shadowBlur = 14;
    ctx.fillStyle = '#FFEDD2';
    ctx.font = '700 34px "JetBrains Mono", ui-monospace, monospace';
    ctx.textBaseline = 'middle';
    const prefix = '> ';
    const promptText = prefix + this.inputBuffer;
    ctx.fillText(promptText, 112, promptY - 2);
    if (caretOn) {
      const m = ctx.measureText(promptText);
      ctx.fillStyle = '#D9AE80';
      ctx.fillRect(116 + m.width, promptY - 20, 18, 36);
    }
    ctx.restore();

    ctx.font = '500 18px "JetBrains Mono", ui-monospace, monospace';
    ctx.fillStyle = 'rgba(217, 174, 128, 0.72)';
    ctx.fillText('CLICK TO TYPE · PRESS ENTER FOR COMMANDS · CLICK KEYS ON DESK', 88, 834);
  }

  dispose(): void {
    this.texture.dispose();
  }
}

class PosterReelCanvas {
  readonly screenId: ScreenId;
  readonly posters: PosterEntry[];
  readonly canvas: HTMLCanvasElement;
  readonly texture: CanvasTexture;
  private ctx: CanvasRenderingContext2D;
  private images = new Map<string, HTMLImageElement>();
  private index = 0;
  private phaseOffset: number;
  private switchAt = 0;
  private manualStep = 0;
  private lastDraw = -1;

  constructor(screenId: ScreenId, posters: PosterEntry[], phaseOffset: number) {
    this.screenId = screenId;
    this.posters = posters;
    this.phaseOffset = phaseOffset;

    this.canvas = document.createElement('canvas');
    this.canvas.width = 512;
    this.canvas.height = 416;
    this.ctx = this.canvas.getContext('2d')!;

    this.texture = new CanvasTexture(this.canvas);
    this.texture.colorSpace = SRGBColorSpace;
    this.texture.minFilter = LinearFilter;
    this.texture.magFilter = LinearFilter;
    this.texture.generateMipmaps = false;

    for (const p of posters) {
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => {
        this.images.set(p.id, img);
        this.lastDraw = -1;
      };
      img.src = p.src;
    }

    this.draw(0, 0, 1);
  }

  currentPoster(): PosterEntry {
    return this.posters[this.index % this.posters.length];
  }

  advancePoster(now: number): PosterEntry {
    this.manualStep += 1;
    this.switchAt = now;
    this.index = (this.index + 1) % this.posters.length;
    this.lastDraw = -1;
    return this.currentPoster();
  }

  update(time: number, force = false): void {
    const cycleSec = 4.6;
    const autoIdx = Math.floor((time + this.phaseOffset) / cycleSec);
    const desiredIdx = (autoIdx + this.manualStep) % this.posters.length;
    if (desiredIdx !== this.index) {
      this.index = desiredIdx;
      this.switchAt = time;
    }

    // Throttle redraw to ~24 fps when active so CRT stays silky without hogging GPU uploads
    if (!force && time - this.lastDraw < 1 / 24) return;
    this.lastDraw = time;

    const fadeAge = time - this.switchAt;
    const fade = Math.min(Math.max(fadeAge / 0.45, 0), 1);
    const kenBurns = ((time + this.phaseOffset) % cycleSec) / cycleSec;
    this.draw(kenBurns, time, fade);
    this.texture.needsUpdate = true;
  }

  private drawCoverImage(img: HTMLImageElement, alpha: number, zoom: number, panX: number): void {
    const ctx = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;
    const iw = img.naturalWidth || 400;
    const ih = img.naturalHeight || 600;
    const scale = Math.max(w / iw, h / ih) * zoom;
    const dw = iw * scale;
    const dh = ih * scale;
    // Favor upper-middle crop so movie titles & lead faces stay cleanly framed
    const dx = (w - dw) * 0.5 + panX;
    const dy = (h - dh) * 0.24;

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.drawImage(img, dx, dy, dw, dh);
    ctx.restore();
  }

  private draw(kenBurns: number, time: number, fade: number): void {
    const ctx = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;
    const curr = this.posters[this.index % this.posters.length];
    const prev = this.posters[(this.index - 1 + this.posters.length) % this.posters.length];

    ctx.fillStyle = '#080809';
    ctx.fillRect(0, 0, w, h);

    const prevImg = this.images.get(prev.id);
    const currImg = this.images.get(curr.id);

    if (fade < 1 && prevImg) {
      this.drawCoverImage(prevImg, 1 - fade, 1.06, -4);
    }
    if (currImg) {
      const zoom = 1.0 + kenBurns * 0.06;
      const panX = Math.sin(time * 0.45 + this.phaseOffset) * 5;
      this.drawCoverImage(currImg, fade, zoom, panX);
    } else {
      // Fallback theatrical gradient while image decodes
      const g = ctx.createLinearGradient(0, 0, w, h);
      g.addColorStop(0, '#1e1610');
      g.addColorStop(1, '#09090b');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    }

    // Bottom cinematic gradient for legible title & badge
    const scrim = ctx.createLinearGradient(0, h * 0.44, 0, h);
    scrim.addColorStop(0, 'rgba(5, 5, 6, 0)');
    scrim.addColorStop(0.58, 'rgba(5, 5, 6, 0.72)');
    scrim.addColorStop(1, 'rgba(5, 5, 6, 0.94)');
    ctx.fillStyle = scrim;
    ctx.fillRect(0, h * 0.44, w, h * 0.56);

    // Top platform + bingeIT tag
    ctx.fillStyle = 'rgba(8, 8, 9, 0.72)';
    ctx.fillRect(18, 16, 128, 30);
    ctx.strokeStyle = 'rgba(217, 174, 128, 0.55)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(18, 16, 128, 30);
    ctx.fillStyle = '#D9AE80';
    ctx.font = '700 14px "JetBrains Mono", monospace';
    ctx.textBaseline = 'middle';
    ctx.fillText(curr.platform, 30, 32);

    ctx.fillStyle = 'rgba(250, 240, 224, 0.85)';
    ctx.font = '700 13px "JetBrains Mono", monospace';
    ctx.fillText('bingeIT', w - 82, 32);

    // Movie Title + Rating at bottom
    ctx.fillStyle = '#FAF0E0';
    ctx.font = '800 30px "Aspekta", -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(curr.title, 22, h - 48, w - 44);

    ctx.fillStyle = '#D9AE80';
    ctx.font = '600 16px "JetBrains Mono", monospace';
    ctx.fillText(`${curr.year}  ·  ${curr.rating}  ·  HD`, 22, h - 22);

    // Progress dots on bottom right
    const n = this.posters.length;
    for (let i = 0; i < n; i++) {
      ctx.fillStyle = i === this.index ? '#FAF0E0' : 'rgba(255,255,255,0.28)';
      ctx.fillRect(w - 22 - (n - i) * 14, h - 28, i === this.index ? 10 : 6, 4);
    }
  }

  dispose(): void {
    this.texture.dispose();
  }
}

export function createTvFinale(): TvFinaleHandle {
  const scene = new Scene();
  scene.background = new Color('#090b0b');
  scene.fog = new FogExp2(TV_CONFIG.fog.color, 0.042);

  const camera = new PerspectiveCamera(34, 16 / 9, 0.1, 150);
  camera.position.set(-0.27, 2.5, 4.5);

  const stageGroup = new Group();
  scene.add(stageGroup);

  // Warm studio lamps & ambient room light matching Lettra's cozy CRT nook
  const ambient = new AmbientLight('#fff1e0', 0.48);
  const keyLight = new DirectionalLight('#ffe2ba', 1.85);
  keyLight.position.set(3.2, 5.4, 4.6);
  const rimLight = new DirectionalLight('#6c95b8', 0.65);
  rimLight.position.set(-4.5, 3.8, -2.2);
  const lampLeft = new PointLight('#ffb978', 3.4, 7.5, 1.5);
  lampLeft.position.set(-2.5, 1.4, 0.9);
  const lampRight = new PointLight('#ffd3a6', 3.2, 7.5, 1.5);
  lampRight.position.set(2.8, 1.5, -0.2);
  scene.add(ambient, keyLight, rimLight, lampLeft, lampRight);

  const heroTerminal = new HeroTerminalCanvas();
  const posterReels = new Map<ScreenId, PosterReelCanvas>();
  SECONDARY_SCREENS.forEach((id, idx) => {
    posterReels.set(id, new PosterReelCanvas(id, SCREEN_POSTER_REELS[id], idx * 1.15));
  });

  // Shared CRT shader uniforms & per-screen uniforms
  const uTime = uniform(0);
  const screenBindings = new Map<
    ScreenId,
    {
      mesh: Mesh;
      uHover: any;
      uStatic: any;
      uDegauss: any;
      uHue: any;
      uSat: any;
      cornersLocal: Vector3[];
      staticUntil: number;
      degaussUntil: number;
    }
  >();

  const keyMeshes = new Map<string, { mesh: Mesh; baseZ: number; pressOffset: number }>();
  const knobMeshes = new Map<'hue' | 'tint', { mesh: Mesh; angle: number }>();
  let hoveredId: ScreenId | null = null;
  let hueAngle = 0;
  let tintSaturation = 1.0;

  let flyTracks: ObjectTrackBinding[] = [];
  let flyClipDuration = 2.5;
  let glCameraNode: Object3D | null = null;
  let headingHandle: TextHandle | null = null;
  let headingMap: Texture | null = null;

  const raycaster = new Raycaster();
  const _ndc = new Vector2();
  const _swayVec = new Vector3();
  const _fwd = new Vector3();
  const _up = new Vector3();
  const _right = new Vector3();
  const _proj = new Vector3();
  const _smoothPointer = new Vector2(0, 0);

  let loaded = false;
  let disposed = false;

  const gltfLoader = new GLTFLoader();
  const dracoLoader = new DRACOLoader();
  dracoLoader.setDecoderPath('/draco/');
  gltfLoader.setDRACOLoader(dracoLoader);

  const loadPromise = (async () => {
    const [gltf, font] = await Promise.all([
      gltfLoader.loadAsync('/models/tv-stack-flying-next_4.glb'),
      loadFont('/fonts/roboto-serif-500.json'),
    ]);

    if (disposed) return;

    const root = gltf.scene;

    // Shift TV stack down by TABLE maxY so desk support surface sits at y = 0
    root.updateMatrixWorld(true);
    let tableMaxY = 0;
    root.traverse((obj) => {
      if (stripSuffix(obj.name) === 'TABLE' || obj.name === 'Table - support plane Z=0') {
        tableMaxY = new Box3().setFromObject(obj).max.y;
      }
    });
    if (tableMaxY !== 0) {
      root.position.y -= tableMaxY;
    }

    stageGroup.add(root);

    // Index all named objects (supporting both raw GLTF and GLTFLoader-sanitized names)
    const objectLookup = new Map<string, Object3D>();
    root.traverse((obj) => {
      if (obj.name) {
        objectLookup.set(obj.name, obj);
        objectLookup.set(obj.name.replace(/\./g, ''), obj);
      }
    });

    const clipTargets = new Map<string, ObjectTrackBinding>();
    for (const clip of gltf.animations as AnimationClip[]) {
      flyClipDuration = Math.max(flyClipDuration, clip.duration || 2.5);
      for (const rawTrack of clip.tracks) {
        const parsed = isValidTrack(rawTrack);
        if (!parsed) continue;
        const targetName = rawTrack.name.slice(0, rawTrack.name.lastIndexOf('.'));
        const node = objectLookup.get(targetName) ?? root.getObjectByName(targetName);
        if (!node) continue;
        let binding = clipTargets.get(node.uuid);
        if (!binding) {
          binding = { object: node, tracks: [] };
          clipTargets.set(node.uuid, binding);
        }
        binding.tracks.push(parsed);
      }
    }
    flyTracks = Array.from(clipTargets.values());

    // Find camera node + wall + screens + keyboard keys + split knobs
    const knobParents: Mesh[] = [];

    root.traverse((obj) => {
      const base = stripSuffix(obj.name);
      if (base === 'Finale camera' || base === 'Finale_camera') {
        glCameraNode = obj;
      }

      if (!(obj instanceof Mesh)) return;

      // Convert Lettra's baked emissive materials into clean lit/unlit node materials
      if (obj.material instanceof MeshStandardMaterial) {
        const stdMat = obj.material;
        if (stdMat.emissiveMap && (stdMat.name.startsWith('baked:') || !stdMat.map)) {
          const basic = new MeshBasicNodeMaterial();
          if (stdMat.emissiveMap.colorSpace !== SRGBColorSpace) {
            stdMat.emissiveMap.colorSpace = SRGBColorSpace;
            stdMat.emissiveMap.needsUpdate = true;
          }
          const str = stdMat.emissiveIntensity || 1;
          basic.colorNode = texture(stdMat.emissiveMap).rgb.mul(str);
          basic.side = stdMat.side;
          obj.material = basic;
        }
      }

      if (base === 'tv_hero_body') {
        knobParents.push(obj);
      }

      // Keyboard keys (keyboard_right_key_KeyA etc.)
      const keyMatch = base.match(/^keyboard_right_key_(.+)$/);
      if (keyMatch) {
        keyMeshes.set(keyMatch[1], {
          mesh: obj,
          baseZ: obj.position.z,
          pressOffset: 0,
        });
      }

      // CRT glass overlays
      const glassMatch = base.match(/^screen_glass_(.+)$/);
      if (glassMatch) {
        obj.material = new MeshPhysicalMaterial({
          color: new Color('#0e1112'),
          transparent: true,
          opacity: 0.24,
          roughness: 0.08,
          metalness: 0.1,
          reflectivity: 0.9,
          depthWrite: false,
        });
      }

      // CRT Screens (hero terminal + 4 movie poster reels)
      const screenMatch = base.match(/^screen_(?!glass_)(.+)$/);
      if (screenMatch) {
        const rawKey = screenMatch[1];
        const screenId = SCREEN_NAME_MAP[rawKey];
        if (!screenId) return;

        buildPlanarScreenUVs(obj.geometry);
        obj.geometry.computeBoundingBox();
        const bb = obj.geometry.boundingBox!;
        const zAvg = (bb.min.z + bb.max.z) * 0.5;
        const cornersLocal = [
          new Vector3(bb.min.x, bb.max.y, zAvg), // top-left
          new Vector3(bb.max.x, bb.max.y, zAvg), // top-right
          new Vector3(bb.max.x, bb.min.y, zAvg), // bottom-right
          new Vector3(bb.min.x, bb.min.y, zAvg), // bottom-left
        ];

        const srcTex =
          screenId === 'hero'
            ? heroTerminal.texture
            : posterReels.get(screenId)!.texture;

        const uHover = uniform(0);
        const uStatic = uniform(0);
        const uDegauss = uniform(0);
        const uHue = uniform(0);
        const uSat = uniform(1);

        // Build CRT barrel distortion + scanline + rolling band + vignette + static TSL node
        const screenUv = uv();
        const centered = screenUv.sub(0.5);
        const r2 = dot(centered, centered);
        const distUv = centered.mul(float(1).add(r2.mul(TV_CONFIG.filter.distortion))).add(0.5);

        // Edge clamp mask outside curved glass border
        const edgeMaskX = smoothstep(0.0, 0.025, distUv.x).mul(smoothstep(1.0, 0.975, distUv.x));
        const edgeMaskY = smoothstep(0.0, 0.025, distUv.y).mul(smoothstep(1.0, 0.975, distUv.y));
        const borderMask = edgeMaskX.mul(edgeMaskY);

        const baseSample = texture(srcTex, clamp(distUv, 0.002, 0.998)).rgb;

        // Horizontal CRT scanlines & subtle rolling refresh bar
        const scan = sin(distUv.y.mul(TV_CONFIG.filter.scanlineCount * Math.PI * 2))
          .mul(0.5)
          .add(0.5)
          .mul(TV_CONFIG.filter.scanlineStrength);
        const bandPos = fract(distUv.y.sub(uTime.mul(TV_CONFIG.filter.bandSpeed)));
        const band = smoothstep(0.0, TV_CONFIG.filter.bandWidth * 0.5, bandPos)
          .mul(smoothstep(TV_CONFIG.filter.bandWidth, TV_CONFIG.filter.bandWidth * 0.5, bandPos))
          .mul(TV_CONFIG.filter.bandStrength);

        // Static noise snow burst on channel switches
        const snowSeed = dot(
          vec2(
            mod(distUv.x.mul(160).add(uTime.mul(37)), 97),
            mod(distUv.y.mul(140).sub(uTime.mul(53)), 89),
          ),
          vec2(12.9898, 78.233),
        );
        const snow = fract(sin(snowSeed).mul(43758.5453));

        // Degauss chromatic ripple wave
        const degaussRing = sin(length(centered).mul(26).sub(uTime.mul(18)))
          .mul(0.5)
          .add(0.5)
          .mul(uDegauss);
        const degaussTint = vec3(
          sin(uTime.mul(11).add(distUv.x.mul(6))).mul(0.5).add(0.5),
          sin(uTime.mul(11).add(distUv.x.mul(6).add(2.1))).mul(0.5).add(0.5),
          sin(uTime.mul(11).add(distUv.x.mul(6).add(4.2))).mul(0.5).add(0.5),
        );

        // Optional knob saturation & phosphor warm shift
        const luma = dot(baseSample, vec3(0.299, 0.587, 0.114));
        const graded = mix(vec3(luma), baseSample, uSat).mul(
          mix(vec3(1, 1, 1), vec3(1.06, 0.92, 0.78), abs(sin(uHue))),
        );

        const vig = clamp(float(1).sub(r2.mul(TV_CONFIG.filter.vignette)), 0.36, 1.0);
        const hoverGain = float(1).add(uHover.mul(TV_CONFIG.monitor.brighten));
        const scanMod = float(1).sub(scan).sub(band);

        const crtColor = mix(
          graded.mul(scanMod).mul(vig).mul(hoverGain).add(degaussTint.mul(degaussRing).mul(0.45)),
          vec3(snow).mul(vec3(0.95, 0.88, 0.75)),
          clamp(uStatic.add(0.015), 0, 1),
        ).mul(borderMask);

        const crtMat = new MeshBasicNodeMaterial();
        crtMat.colorNode = vec4(crtColor, 1.0);
        crtMat.toneMapped = false;
        crtMat.side = DoubleSide;

        obj.material = crtMat;
        obj.userData.screenId = screenId;

        screenBindings.set(screenId, {
          mesh: obj,
          uHover,
          uStatic,
          uDegauss,
          uHue,
          uSat,
          cornersLocal,
          staticUntil: 0,
          degaussUntil: 0,
        });
      }
    });

    // Split physical knobs on main hero TV so they spin interactively
    for (const parentBody of knobParents) {
      for (const spec of KNOB_SPECS) {
        const knob = splitRotaryKnob(parentBody, spec);
        if (knob) {
          parentBody.add(knob);
          knobMeshes.set(spec.id, { mesh: knob, angle: 0 });
        }
      }
    }

    // Wall MSDF heading ("Now press\nplay.") mounted on the desk wall
    const loaderRes = await fetch('/fonts/roboto-serif-500.webp');
    const blob = await loaderRes.blob();
    const bitmap = await createImageBitmap(blob);
    if (!disposed) {
      const tex = new Texture(bitmap);
      configureFontTexture(tex);
      headingMap = tex;

      const textH = createText({
        font,
        map: tex,
        text: SCENE_COPY.tvHeading,
        material: {
          fill: '#c9a072',
          opacity: 0.88,
        },
        layout: {
          align: 'center',
          lineHeight: font.size * 0.96,
          letterSpacing: font.size * -0.04,
        },
      });
      (textH.mesh.material as any).side = DoubleSide;
      headingHandle = textH;
      // Place centered cleanly above all stacked TVs on WALL (WALL world z = -1.475)
      textH.mesh.position.set(-0.2, 3.08, -1.39);
      textH.mesh.scale.setScalar(0.76);
      textH.mesh.renderOrder = 2;
      stageGroup.add(textH.mesh);
    }

    // Set initial clip state to airborne start and force-draw poster canvases once ready
    applyFlyProgress(0);
    heroTerminal.update(0);
    for (const reel of posterReels.values()) reel.update(0, true);
    loaded = true;
  })();

  function applyFlyProgress(uFly: number): void {
    // Evaluate clip at t = uFly * flyClipDuration (t=0 is airborne entry, t=2.5 is seated on desk)
    const clipTime = Math.min(Math.max(uFly, 0), 1) * flyClipDuration;
    for (const binding of flyTracks) {
      for (const tr of binding.tracks) {
        const res = tr.interpolant.evaluate(clipTime) as ArrayLike<number>;
        if (tr.property === 'position') {
          binding.object.position.set(res[0], res[1], res[2]);
        } else if (tr.property === 'quaternion') {
          binding.object.quaternion.set(res[0], res[1], res[2], res[3]).normalize();
        } else {
          binding.object.scale.set(res[0], res[1], res[2]);
        }
      }
    }
    stageGroup.updateMatrixWorld(true);
  }

  function update(
    time: number,
    dt: number,
    progressJ: number,
    viewportW: number,
    viewportH: number,
    pointerNdc: { x: number; y: number } | null,
    reducedMotion: boolean,
  ): void {
    uTime.value = time;
    camera.aspect = Math.max(viewportW / Math.max(viewportH, 1), 0.25);

    if (!loaded) return;

    // 1. Animate desk & TV fly-in from deskFlyIn.from (1.95) -> deskFlyIn.until (2.68)
    const { from, until } = TV_CONFIG.deskFlyIn;
    const rawU = Math.min(Math.max((progressJ - from) / Math.max(until - from, 0.01), 0), 1);
    const easedU = reducedMotion ? 1 : 1 - Math.pow(1 - rawU, 2.15);
    applyFlyProgress(easedU);

    // 2. Align WebGL camera smoothly with Finale camera + pointer parallax sway
    if (glCameraNode) {
      glCameraNode.getWorldPosition(camera.position);
      glCameraNode.getWorldQuaternion(camera.quaternion);
    }

    // Exit tilt & drift when scrolling past tvLanded towards BingeIt's Pricing/Footer ending
    const exitT = Math.min(Math.max((progressJ - TV_CONFIG.pullback.exitAt) / 0.45, 0), 1);
    if (exitT > 0 && !reducedMotion) {
      camera.position.z += exitT * 1.15;
      camera.position.y += exitT * 0.55;
    }

    // Subtle pointer sway after desk lands
    if (!reducedMotion && pointerNdc) {
      _smoothPointer.x += (pointerNdc.x - _smoothPointer.x) * Math.min(1, dt * 6);
      _smoothPointer.y += (pointerNdc.y - _smoothPointer.y) * Math.min(1, dt * 6);
    } else {
      _smoothPointer.lerp({ x: 0, y: 0 } as Vector2, Math.min(1, dt * 4));
    }

    const swayAmp = rawU * TV_CONFIG.pointer.cameraSway * 5.2 * (1 - exitT * 0.7);
    if (swayAmp > 1e-4) {
      _right.set(1, 0, 0).applyQuaternion(camera.quaternion);
      _up.set(0, 1, 0).applyQuaternion(camera.quaternion);
      _fwd.set(0, 0, -1).applyQuaternion(camera.quaternion);
      camera.position.addScaledVector(_right, _smoothPointer.x * swayAmp);
      camera.position.addScaledVector(_up, _smoothPointer.y * swayAmp * 0.45);
      _swayVec.copy(camera.position).addScaledVector(_fwd, 6.2);
      camera.lookAt(_swayVec);
    }

    // Responsively widen FOV slightly on portrait phones so all 5 CRTs stay comfortably inside frame
    const narrowBoost = camera.aspect < 0.85 ? (0.85 - camera.aspect) * 38 : 0;
    const targetFov = 34 + narrowBoost + exitT * 5;
    if (Math.abs(camera.fov - targetFov) > 0.05) {
      camera.fov = targetFov;
      camera.updateProjectionMatrix();
    }
    camera.updateMatrixWorld(true);

    // 3. Fade in wall MSDF heading ("Now press\nplay.") & fit cleanly above TVs
    if (headingHandle) {
      const hAlpha = Math.min(
        Math.max((progressJ - (TV_CONFIG.timing.headingAt - 0.35)) / 0.35, 0),
        1,
      );
      headingHandle.mesh.visible = hAlpha > 0.02;
      headingHandle.mesh.scale.setScalar(camera.aspect < 0.85 ? 0.54 : 0.76);
      headingHandle.uniforms.opacity.value = 0.88 * hAlpha;
    }

    // 4. Update hero terminal canvas + 4 movie poster reels when visible
    const monitorsVisible = progressJ >= TV_CONFIG.timing.monitorsFrom - 0.65;
    if (monitorsVisible) {
      heroTerminal.update(time);
      for (const reel of posterReels.values()) {
        reel.update(time, reducedMotion);
      }
    }

    // 5. Animate hover highlight, static burst, degauss wave & knob color shifts
    for (const [id, b] of screenBindings.entries()) {
      const targetHover = hoveredId === id ? 1 : 0;
      b.uHover.value += (targetHover - b.uHover.value) * Math.min(1, dt * 10);
      const staticActive = time < b.staticUntil ? (b.staticUntil - time) / 0.24 : 0;
      b.uStatic.value = Math.min(Math.max(staticActive, 0), 1);
      const degaussActive = time < b.degaussUntil ? (b.degaussUntil - time) / 0.9 : 0;
      b.uDegauss.value = Math.min(Math.max(degaussActive, 0), 1);
      b.uHue.value = hueAngle;
      b.uSat.value = tintSaturation;
    }

    // 6. Spring physical pressed 3D keyboard keys back up
    for (const k of keyMeshes.values()) {
      if (k.pressOffset > 0.0001) {
        k.pressOffset = Math.max(0, k.pressOffset - dt * 0.045);
        k.mesh.position.z = k.baseZ - k.pressOffset;
      }
    }
  }

  function triggerStatic(id?: ScreenId, duration = 0.24): void {
    const now = uTime.value;
    if (id) {
      const b = screenBindings.get(id);
      if (b) b.staticUntil = now + duration;
    } else {
      for (const b of screenBindings.values()) b.staticUntil = now + duration;
    }
  }

  function triggerDegauss(): void {
    const now = uTime.value;
    for (const b of screenBindings.values()) {
      b.degaussUntil = now + 0.9;
    }
  }

  function hitTest(ndcX: number, ndcY: number): TvHit | null {
    if (!loaded) return null;
    _ndc.set(ndcX, ndcY);
    raycaster.setFromCamera(_ndc, camera);

    const targets: Object3D[] = [];
    for (const b of screenBindings.values()) targets.push(b.mesh);
    for (const k of keyMeshes.values()) targets.push(k.mesh);
    for (const kb of knobMeshes.values()) targets.push(kb.mesh);

    const hits = raycaster.intersectObjects(targets, false);
    if (!hits.length) return null;

    const first = hits[0].object;
    if (first.userData.screenId) {
      return { kind: 'screen', screenId: first.userData.screenId as ScreenId };
    }
    if (first.userData.knobId) {
      return { kind: 'knob', knobId: first.userData.knobId as 'hue' | 'tint' };
    }
    for (const [code, entry] of keyMeshes.entries()) {
      if (entry.mesh === first) {
        return { kind: 'key', code };
      }
    }
    return null;
  }

  function pressVirtualKey(code: string): void {
    const k = keyMeshes.get(code);
    if (k) {
      k.pressOffset = 0.007;
      k.mesh.position.z = k.baseZ - 0.007;
    }
  }

  function handleClick(hit: TvHit): boolean {
    if (hit.kind === 'screen' && hit.screenId) {
      if (hit.screenId === 'hero') {
        setTerminalFocus(true);
        return true;
      }
      const reel = posterReels.get(hit.screenId);
      if (reel) {
        reel.advancePoster(uTime.value);
        triggerStatic(hit.screenId, 0.22);
        return true;
      }
    }

    if (hit.kind === 'knob' && hit.knobId) {
      const k = knobMeshes.get(hit.knobId);
      if (k) {
        k.angle += Math.PI * 0.35;
        k.mesh.rotation.z = k.angle;
      }
      if (hit.knobId === 'hue') {
        hueAngle += 0.6;
        heroTerminal.appendMessage(`PHOSPHOR HUE: ${Math.round((hueAngle * 57.3) % 360)}°`);
      } else {
        tintSaturation = tintSaturation > 1.2 ? 0.55 : tintSaturation + 0.35;
        heroTerminal.appendMessage(`CRT CONTRAST/SAT: ${Math.round(tintSaturation * 100)}%`);
      }
      return true;
    }

    if (hit.kind === 'key' && hit.code) {
      pressVirtualKey(hit.code);
      if (hit.code === 'Backspace') {
        backspace();
      } else if (hit.code === 'Enter') {
        submitCommand();
      } else if (hit.code.startsWith('Key')) {
        typeCharacter(hit.code.slice(3).toLowerCase());
      } else if (hit.code.startsWith('Digit')) {
        typeCharacter(hit.code.slice(5));
      } else if (KEY_CODE_CHAR_MAP[hit.code]) {
        typeCharacter(KEY_CODE_CHAR_MAP[hit.code]);
      }
      return true;
    }

    return false;
  }

  function setHoveredScreen(id: ScreenId | null): void {
    hoveredId = id;
  }

  function setTerminalFocus(focused: boolean): void {
    heroTerminal.setFocused(focused);
  }

  function typeCharacter(char: string): void {
    heroTerminal.pushChar(char);
  }

  function backspace(): void {
    heroTerminal.backspace();
  }

  function submitCommand(): string | null {
    const result = heroTerminal.submit();
    if (result === 'posters') {
      for (const reel of posterReels.values()) {
        reel.advancePoster(uTime.value);
      }
      triggerStatic(undefined, 0.25);
    } else if (result === 'degauss') {
      triggerDegauss();
    } else if (result === 'static') {
      triggerStatic(undefined, 0.35);
    }
    return result;
  }

  function getScreenInfos(viewportW: number, viewportH: number): ScreenScreenInfo[] {
    if (!loaded || viewportW <= 0 || viewportH <= 0) return [];
    const out: ScreenScreenInfo[] = [];

    for (const [id, b] of screenBindings.entries()) {
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      let inFront = true;

      for (const corner of b.cornersLocal) {
        _proj.copy(corner).applyMatrix4(b.mesh.matrixWorld).project(camera);
        if (_proj.z > 1) inFront = false;
        const px = (_proj.x * 0.5 + 0.5) * viewportW;
        const py = (-_proj.y * 0.5 + 0.5) * viewportH;
        minX = Math.min(minX, px);
        maxX = Math.max(maxX, px);
        minY = Math.min(minY, py);
        maxY = Math.max(maxY, py);
      }

      const width = maxX - minX;
      const height = maxY - minY;
      const visible =
        inFront &&
        width > 24 &&
        height > 24 &&
        maxX > 0 &&
        minX < viewportW &&
        maxY > 0 &&
        minY < viewportH;

      out.push({
        id,
        isHero: id === 'hero',
        poster: id === 'hero' ? undefined : posterReels.get(id)?.currentPoster(),
        left: minX,
        top: minY,
        width,
        height,
        visible,
      });
    }

    return out;
  }

  function dispose(): void {
    disposed = true;
    heroTerminal.dispose();
    for (const reel of posterReels.values()) reel.dispose();
    if (headingHandle) headingHandle.dispose?.();
    headingMap?.dispose();
    dracoLoader.dispose();
    scene.traverse((obj) => {
      if (obj instanceof Mesh) {
        obj.geometry?.dispose();
        if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
        else obj.material?.dispose();
      }
    });
  }

  return {
    scene,
    camera,
    ready: loadPromise,
    update,
    hitTest,
    handleClick,
    setHoveredScreen,
    setTerminalFocus,
    typeCharacter,
    backspace,
    submitCommand,
    getTerminalText: () => heroTerminal.getText(),
    pressVirtualKey,
    getScreenInfos,
    dispose,
  };
}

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
  Matrix4,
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
  mix,
  mod,
  screenUV,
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
import { JOURNEY_STOPS, PosterEntry, SCENE_COPY, SCREEN_POSTER_REELS, TV_CONFIG } from './config';

export type ScreenId = 'hero' | 'a_surface' | 'give_words' | 'lettra' | 'any_angle';

export interface TvHit {
  kind: 'screen' | 'knob';
  screenId?: ScreenId;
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
  setRuntimePosterFps?(fps: number): void;
  hitTest(ndcX: number, ndcY: number): TvHit | null;
  handleClick(hit: TvHit): boolean;
  setHoveredScreen(id: ScreenId | null): void;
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
  private targetFps: number;

  constructor(
    screenId: ScreenId,
    posters: PosterEntry[],
    phaseOffset: number,
    width = 512,
    height = 416,
    targetFps = 24,
  ) {
    this.screenId = screenId;
    this.posters = posters;
    this.phaseOffset = phaseOffset;
    this.targetFps = targetFps;

    this.canvas = document.createElement('canvas');
    this.canvas.width = width;
    this.canvas.height = height;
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

  setTargetFps(fps: number): void {
    this.targetFps = Math.max(4, fps);
  }

  update(time: number, force = false): void {
    const cycleSec = 4.6;
    const autoIdx = Math.floor((time + this.phaseOffset) / cycleSec);
    const desiredIdx = (autoIdx + this.manualStep) % this.posters.length;
    if (desiredIdx !== this.index) {
      this.index = desiredIdx;
      this.switchAt = time;
    }

    if (!force && time - this.lastDraw < 1 / this.targetFps) return;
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
      const g = ctx.createLinearGradient(0, 0, w, h);
      g.addColorStop(0, '#1e1610');
      g.addColorStop(1, '#09090b');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    }

    const sc = w / 512;
    const scrim = ctx.createLinearGradient(0, h * 0.44, 0, h);
    scrim.addColorStop(0, 'rgba(5, 5, 6, 0)');
    scrim.addColorStop(0.58, 'rgba(5, 5, 6, 0.72)');
    scrim.addColorStop(1, 'rgba(5, 5, 6, 0.94)');
    ctx.fillStyle = scrim;
    ctx.fillRect(0, h * 0.44, w, h * 0.56);

    ctx.fillStyle = 'rgba(8, 8, 9, 0.72)';
    ctx.fillRect(18 * sc, 16 * sc, 128 * sc, 30 * sc);
    ctx.strokeStyle = 'rgba(217, 174, 128, 0.55)';
    ctx.lineWidth = Math.max(1, 1.5 * sc);
    ctx.strokeRect(18 * sc, 16 * sc, 128 * sc, 30 * sc);
    ctx.fillStyle = '#D9AE80';
    ctx.font = `700 ${Math.round(14 * sc)}px "JetBrains Mono", monospace`;
    ctx.textBaseline = 'middle';
    ctx.fillText(curr.platform, 30 * sc, 32 * sc);

    ctx.fillStyle = 'rgba(250, 240, 224, 0.85)';
    ctx.font = `700 ${Math.round(13 * sc)}px "JetBrains Mono", monospace`;
    ctx.fillText('bingeIT', w - 82 * sc, 32 * sc);

    ctx.fillStyle = '#FAF0E0';
    ctx.font = `800 ${Math.round(30 * sc)}px "Aspekta", -apple-system, BlinkMacSystemFont, sans-serif`;
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(curr.title, 22 * sc, h - 48 * sc, w - 44 * sc);

    ctx.fillStyle = '#D9AE80';
    ctx.font = `600 ${Math.round(16 * sc)}px "JetBrains Mono", monospace`;
    ctx.fillText(`${curr.year}  ·  ${curr.rating}  ·  HD`, 22 * sc, h - 22 * sc);

    const n = this.posters.length;
    for (let i = 0; i < n; i++) {
      ctx.fillStyle = i === this.index ? '#FAF0E0' : 'rgba(255,255,255,0.28)';
      ctx.fillRect(w - (22 + (n - i) * 14) * sc, h - 28 * sc, (i === this.index ? 10 : 6) * sc, Math.max(2, 4 * sc));
    }
  }

  dispose(): void {
    this.texture.dispose();
  }
}

export function createTvFinale(
  insetBeachNoteTex: Texture,
  opts?: { posterWidth?: number; posterHeight?: number; posterFps?: number },
): TvFinaleHandle {
  const scene = new Scene();
  scene.background = new Color('#090b0b');
  scene.fog = new FogExp2(TV_CONFIG.fog.color, 0.042);

  const camera = new PerspectiveCamera(34, 16 / 9, 0.1, 150);
  camera.position.set(-0.27, 2.5, 4.5);

  const stageGroup = new Group();
  scene.add(stageGroup);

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

  const posterReels = new Map<ScreenId, PosterReelCanvas>();
  const pW = opts?.posterWidth ?? 512;
  const pH = opts?.posterHeight ?? 416;
  const pFps = opts?.posterFps ?? 24;
  SECONDARY_SCREENS.forEach((id, idx) => {
    posterReels.set(id, new PosterReelCanvas(id, SCREEN_POSTER_REELS[id], idx * 1.15, pW, pH, pFps));
  });

  const uTime = uniform(0);
  const uCrtStrength = uniform(0);
  const uScreenBlend = uniform(0);
  const uHeroCoverCrop = uniform(new Vector2(1, 1));
  let heroScreenAspect = 1.24;

  const screenBindings = new Map<
    ScreenId,
    {
      mesh: Mesh;
      uHover: any;
      uStatic: any;
      uHue: any;
      uSat: any;
      cornersLocal: Vector3[];
      localCenter: Vector3;
      localSize: Vector3;
      staticUntil: number;
    }
  >();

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

  // Pullback camera scratch objects for Lettra 2-stage zoom-out from Beach Note -> TV Wall
  const _heroCenterW = new Vector3();
  const _heroNormalW = new Vector3();
  const _heroUpW = new Vector3();
  const _closeCamPos = new Vector3();
  const _closeCamQuat = new Quaternion();
  const _closeLookMat = new Matrix4();
  const _exitCamPos = new Vector3();
  const _flyCamPos = new Vector3();
  const _flyCamQuat = new Quaternion();
  const _portraitDestPos = new Vector3();
  const _portraitDestQuat = new Quaternion();
  const _pivotPos = new Vector3();
  const _heroQuat = new Quaternion();
  const _landedStackCenter = new Vector3();
  const _landedHeroCenter = new Vector3();
  const _landedHeroNormal = new Vector3();
  const _landedHeroUp = new Vector3();
  const _landedHeroSize = new Vector3(1.3, 1.0, 0.1);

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

    const knobParents: Mesh[] = [];

    root.traverse((obj) => {
      const base = stripSuffix(obj.name);
      if (base === 'Finale camera' || base === 'Finale_camera') {
        glCameraNode = obj;
      }

      if (!(obj instanceof Mesh)) return;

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

      const glassMatch = base.match(/^screen_glass_(.+)$/);
      if (glassMatch) {
        obj.material = new MeshPhysicalMaterial({
          color: new Color('#0e1112'),
          transparent: true,
          opacity: 0.22,
          roughness: 0.08,
          metalness: 0.1,
          reflectivity: 0.9,
          depthWrite: false,
        });
      }

      const screenMatch = base.match(/^screen_(?!glass_)(.+)$/);
      if (screenMatch) {
        const rawKey = screenMatch[1];
        const screenId = SCREEN_NAME_MAP[rawKey];
        if (!screenId) return;

        buildPlanarScreenUVs(obj.geometry);
        obj.geometry.computeBoundingBox();
        const bb = obj.geometry.boundingBox!;
        const localCenter = bb.getCenter(new Vector3());
        const localSize = bb.getSize(new Vector3());
        const zAvg = (bb.min.z + bb.max.z) * 0.5;
        const cornersLocal = [
          new Vector3(bb.min.x, bb.max.y, zAvg),
          new Vector3(bb.max.x, bb.max.y, zAvg),
          new Vector3(bb.max.x, bb.min.y, zAvg),
          new Vector3(bb.min.x, bb.min.y, zAvg),
        ];

        const isHero = screenId === 'hero';
        const srcTex = isHero
          ? insetBeachNoteTex
          : posterReels.get(screenId)!.texture;

        const uHover = uniform(0);
        const uStatic = uniform(0);
        const uHue = uniform(0);
        const uSat = uniform(1);

        // Blend CRT curvature, vignette, scanlines & viewport->mesh UV smoothly as camera exits screen_hero
        const crtMask = isHero ? uCrtStrength : float(1);
        const screenUv = uv();
        const centered = screenUv.sub(0.5);
        const r2 = dot(centered, centered);
        const distUv = centered.mul(float(1).add(r2.mul(TV_CONFIG.filter.distortion).mul(crtMask))).add(0.5);

        const edgeMaskX = smoothstep(0.0, 0.025, distUv.x).mul(smoothstep(1.0, 0.975, distUv.x));
        const edgeMaskY = smoothstep(0.0, 0.025, distUv.y).mul(smoothstep(1.0, 0.975, distUv.y));
        const borderMask = mix(float(1), edgeMaskX.mul(edgeMaskY), crtMask);

        // Hero CRT transitions seamlessly from full-viewport screenUV (1:1 live optical continuity) to cover-cropped phosphor UVs
        const croppedMeshUv = distUv.sub(0.5).mul(uHeroCoverCrop).add(0.5);
        const heroMeshTexUv = vec2(croppedMeshUv.x, float(1).sub(croppedMeshUv.y));
        const sampleUv = isHero
          ? clamp(mix(screenUV, heroMeshTexUv, uScreenBlend), 0.001, 0.999)
          : clamp(distUv, 0.002, 0.998);
        const baseSample = texture(srcTex, sampleUv).rgb;

        const scan = sin(distUv.y.mul(TV_CONFIG.filter.scanlineCount * Math.PI * 2))
          .mul(0.5)
          .add(0.5)
          .mul(TV_CONFIG.filter.scanlineStrength)
          .mul(crtMask);
        const bandPos = fract(distUv.y.sub(uTime.mul(TV_CONFIG.filter.bandSpeed)));
        const band = smoothstep(0.0, TV_CONFIG.filter.bandWidth * 0.5, bandPos)
          .mul(smoothstep(TV_CONFIG.filter.bandWidth, TV_CONFIG.filter.bandWidth * 0.5, bandPos))
          .mul(TV_CONFIG.filter.bandStrength)
          .mul(crtMask);

        const snowSeed = dot(
          vec2(
            mod(distUv.x.mul(160).add(uTime.mul(37)), 97),
            mod(distUv.y.mul(140).sub(uTime.mul(53)), 89),
          ),
          vec2(12.9898, 78.233),
        );
        const snow = fract(sin(snowSeed).mul(43758.5453));

        const luma = dot(baseSample, vec3(0.299, 0.587, 0.114));
        const graded = mix(vec3(luma), baseSample, uSat).mul(
          mix(vec3(1, 1, 1), vec3(1.06, 0.92, 0.78), abs(sin(uHue))),
        );

        const vig = clamp(float(1).sub(r2.mul(TV_CONFIG.filter.vignette).mul(crtMask)), 0.38, 1.0);
        const hoverGain = float(1).add(uHover.mul(TV_CONFIG.monitor.brighten));
        const scanMod = float(1).sub(scan).sub(band);

        const crtColor = mix(
          graded.mul(scanMod).mul(vig).mul(hoverGain),
          vec3(snow).mul(vec3(0.95, 0.88, 0.75)),
          clamp(uStatic.add(float(isHero ? 0.012 : 0.015).mul(crtMask)), 0, 1),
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
          uHue,
          uSat,
          cornersLocal,
          localCenter,
          localSize,
          staticUntil: 0,
        });
      }
    });

    for (const parentBody of knobParents) {
      for (const spec of KNOB_SPECS) {
        const knob = splitRotaryKnob(parentBody, spec);
        if (knob) {
          parentBody.add(knob);
          knobMeshes.set(spec.id, { mesh: knob, angle: 0 });
        }
      }
    }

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
      textH.mesh.position.set(-0.2, 3.08, -1.39);
      textH.mesh.scale.setScalar(0.76);
      textH.mesh.renderOrder = 2;
      stageGroup.add(textH.mesh);
    }

    // Measure landed hero screen & stack bounds at animation end pose (uFly = 1), then reset to uFly = 0
    applyFlyProgress(1);
    stageGroup.updateMatrixWorld(true);
    const landedBox = new Box3().setFromObject(root);
    landedBox.getCenter(_landedStackCenter);
    _landedStackCenter.x = root.position.x;

    const heroEnd = screenBindings.get('hero');
    if (heroEnd) {
      const hm = heroEnd.mesh;
      hm.updateWorldMatrix(true, false);
      _landedHeroCenter.copy(heroEnd.localCenter).applyMatrix4(hm.matrixWorld);
      hm.getWorldQuaternion(_heroQuat);
      _landedHeroNormal.set(0, 0, 1).applyQuaternion(_heroQuat).normalize();
      _landedHeroUp.set(0, 1, 0).applyQuaternion(_heroQuat).normalize();
      const ws = hm.getWorldScale(_proj);
      _landedHeroSize.set(heroEnd.localSize.x * ws.x, heroEnd.localSize.y * ws.y, 0.1);
      heroScreenAspect = _landedHeroSize.x / Math.max(_landedHeroSize.y, 0.01);
    }

    applyFlyProgress(0);
    for (const reel of posterReels.values()) reel.update(0, true);
    loaded = true;
  })();

  let lastFlyClipU = -1;

  function applyFlyProgress(uFly: number): void {
    const clampedU = Math.min(Math.max(uFly, 0), 1);
    if (Math.abs(clampedU - lastFlyClipU) < 1e-5) return;
    lastFlyClipU = clampedU;
    const clipTime = clampedU * flyClipDuration;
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

  function smoothstepRange(edge0: number, edge1: number, x: number): number {
    const t = Math.min(Math.max((x - edge0) / Math.max(edge1 - edge0, 1e-4), 0), 1);
    return t * t * (3 - 2 * t);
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
    const aspect = Math.max(viewportW / Math.max(viewportH, 1), 0.25);
    const camAspectChanged = Math.abs(camera.aspect - aspect) > 1e-4;
    camera.aspect = aspect;

    // Cover-crop aspect ratio so the live Beach Note inside screen_hero never stretches on any viewport
    uHeroCoverCrop.value.set(Math.min(1, heroScreenAspect / aspect), Math.min(1, aspect / heroScreenAspect));

    if (!loaded) return;

    const tvStart = JOURNEY_STOPS.tvStart;
    const { exitAt, exitDistance, pullOut, lookAbove, lookAbovePeak } = TV_CONFIG.pullback;
    const { from: flyFrom, until: flyUntil } = TV_CONFIG.deskFlyIn;

    // Normalize TV progress:
    // Phase 1 [tvStart .. exitAt] : pull straight out of fullscreen Beach Note bezel into elevated main CRT
    // Phase 2 [exitAt .. flyUntil] : desk props + 4 poster CRTs fly in while camera sweeps to wide stack view
    const phase1Raw = Math.min(Math.max((progressJ - tvStart) / Math.max(exitAt - tvStart, 0.01), 0), 1);
    const phase1Smooth = reducedMotion ? 1 : phase1Raw * phase1Raw * (3 - 2 * phase1Raw);

    const rawFly = Math.min(Math.max((progressJ - flyFrom) / Math.max(flyUntil - flyFrom, 0.01), 0), 1);
    const easedFly = reducedMotion ? 1 : 1 - Math.pow(1 - rawFly, 2.15);
    applyFlyProgress(easedFly);

    // Gradually illuminate room & desk lamps as camera emerges from self-lit Beach Note glass
    const roomFade = smoothstepRange(tvStart + 0.02, exitAt, progressJ);
    const flyLightFade = smoothstepRange(flyFrom, flyUntil - 0.1, progressJ);
    ambient.intensity = 0.48 * roomFade;
    keyLight.intensity = 1.85 * roomFade;
    rimLight.intensity = 0.65 * roomFade;
    lampLeft.intensity = 3.4 * flyLightFade;
    lampRight.intensity = 3.2 * flyLightFade;

    // Blend optical screenUV -> mesh UVs and CRT phosphor scanline/vignette filters across Phase 1
    uScreenBlend.value = reducedMotion ? 1 : smoothstepRange(tvStart + 0.1, exitAt - 0.04, progressJ);
    uCrtStrength.value = reducedMotion ? 1 : smoothstepRange(tvStart + 0.03, exitAt + 0.12, progressJ);

    const isPortrait = aspect < 0.85;
    const tanHalf34 = Math.tan((34 * Math.PI) / 360);
    const exitPostT = smoothstepRange(flyUntil + 0.16, JOURNEY_STOPS.tvEnd, progressJ);

    const heroBinding = screenBindings.get('hero');
    if (heroBinding) {
      const hm = heroBinding.mesh;
      hm.updateWorldMatrix(true, false);
      _heroCenterW.copy(heroBinding.localCenter).applyMatrix4(hm.matrixWorld);
      hm.getWorldQuaternion(_heroQuat);
      _heroNormalW.set(0, 0, 1).applyQuaternion(_heroQuat).normalize();
      _heroUpW.set(0, 1, 0).applyQuaternion(_heroQuat).normalize();

      const worldScale = hm.getWorldScale(_proj);
      const wSpan = heroBinding.localSize.x * worldScale.x;
      const hSpan = heroBinding.localSize.y * worldScale.y;
      // 0.78 factor ensures screen_hero overflows viewport cleanly at phase1=0 for a 100% seamless match-cut
      const fitDist = (Math.min(hSpan, wSpan / aspect) / (2 * tanHalf34)) * 0.78;

      _closeCamPos.copy(_heroCenterW).addScaledVector(_heroNormalW, fitDist);
      _closeLookMat.lookAt(_closeCamPos, _heroCenterW, _heroUpW);
      _closeCamQuat.setFromRotationMatrix(_closeLookMat);

      if (!isPortrait && glCameraNode) {
        // Desktop landscape: glide from close fullscreen -> Blender Finale camera track (Finale camera.002Action)
        glCameraNode.updateWorldMatrix(true, false);
        glCameraNode.getWorldPosition(_flyCamPos);
        glCameraNode.getWorldQuaternion(_flyCamQuat);

        // Aspect guard if viewport is narrower than authored 16:9 (1.778)
        const authoredAspect = 16 / 9;
        if (aspect < authoredAspect) {
          _fwd.set(0, 0, -1).applyQuaternion(_flyCamQuat);
          const distAlong = Math.max(_heroCenterW.clone().sub(_flyCamPos).dot(_fwd), 0);
          _flyCamPos.addScaledVector(_fwd, -distAlong * (authoredAspect / aspect - 1) * 0.72);
        }

        if (progressJ < exitAt) {
          camera.position.lerpVectors(_closeCamPos, _flyCamPos, phase1Smooth);
          camera.quaternion.slerpQuaternions(_closeCamQuat, _flyCamQuat, phase1Smooth);
        } else {
          camera.position.copy(_flyCamPos);
          camera.quaternion.copy(_flyCamQuat);

          // Dramatic Lettra lookAbove pitch wave peaking at 82% of the fly-in sweep
          if (!reducedMotion && rawFly > 0 && rawFly < 1) {
            const peakTri =
              rawFly < lookAbovePeak
                ? rawFly / lookAbovePeak
                : 1 - (rawFly - lookAbovePeak) / Math.max(1 - lookAbovePeak, 0.01);
            const lookAboveRad = ((lookAbove * 0.68 * Math.PI) / 180) * peakTri * peakTri * (3 - 2 * peakTri);
            camera.rotateX(lookAboveRad);
          }
        }
      } else {
        // Portrait mobile: Lettra 2-knot pullback path around tv_hero -> stacked vertical tower
        const exitFitDist = (Math.max(hSpan * 1.15, (wSpan * 1.24) / aspect) / (2 * tanHalf34));
        _exitCamPos.copy(_heroCenterW).addScaledVector(_heroNormalW, exitFitDist);
        const portraitDist =
          (Math.max(1.4 * _landedHeroSize.y, (_landedHeroSize.x / aspect) * 2.45) / (2 * tanHalf34)) * pullOut;
        _portraitDestPos.set(_landedStackCenter.x, _landedHeroCenter.y + 0.15, _landedStackCenter.z + portraitDist);
        _closeLookMat.lookAt(
          _portraitDestPos,
          _pivotPos.set(_landedStackCenter.x, _landedHeroCenter.y + 0.35, _landedStackCenter.z),
          _up.set(0, 1, 0),
        );
        _portraitDestQuat.setFromRotationMatrix(_closeLookMat);

        if (progressJ < exitAt) {
          camera.position.lerpVectors(_closeCamPos, _exitCamPos, phase1Smooth);
          camera.quaternion.copy(_closeCamQuat);
        } else {
          const flySmooth = rawFly * rawFly * (3 - 2 * rawFly);
          camera.position.lerpVectors(_exitCamPos, _portraitDestPos, flySmooth);
          camera.quaternion.slerpQuaternions(_closeCamQuat, _portraitDestQuat, flySmooth);

          if (!reducedMotion && rawFly > 0 && rawFly < 1) {
            const peakTri =
              rawFly < lookAbovePeak
                ? rawFly / lookAbovePeak
                : 1 - (rawFly - lookAbovePeak) / Math.max(1 - lookAbovePeak, 0.01);
            camera.rotateX(((lookAbove * Math.PI) / 180) * peakTri * 0.75);
          }
        }
      }
    }

    // Gentle scroll-past rise & tip after desk settles toward BingeIt pricing section
    if (exitPostT > 0 && !reducedMotion) {
      camera.position.y -= exitPostT * TV_CONFIG.scroll.drop * 1.15;
      camera.position.z += exitPostT * 0.55;
      camera.rotateX(exitPostT * 0.14);
    }

    // Subtle pointer sway after emerging from the Beach Note
    if (!reducedMotion && pointerNdc) {
      _smoothPointer.x += (pointerNdc.x - _smoothPointer.x) * Math.min(1, dt * 6);
      _smoothPointer.y += (pointerNdc.y - _smoothPointer.y) * Math.min(1, dt * 6);
    } else {
      _smoothPointer.lerp({ x: 0, y: 0 } as Vector2, Math.min(1, dt * 4));
    }

    const swayAmp = easedFly * TV_CONFIG.pointer.cameraSway * 4.8 * (1 - exitPostT * 0.75);
    if (swayAmp > 1e-4) {
      _right.set(1, 0, 0).applyQuaternion(camera.quaternion);
      _up.set(0, 1, 0).applyQuaternion(camera.quaternion);
      _fwd.set(0, 0, -1).applyQuaternion(camera.quaternion);
      camera.position.addScaledVector(_right, _smoothPointer.x * swayAmp);
      camera.position.addScaledVector(_up, _smoothPointer.y * swayAmp * 0.45);
      _swayVec.copy(camera.position).addScaledVector(_fwd, 6.2);
      camera.lookAt(_swayVec);
    }

    const narrowFovBoost = isPortrait ? (0.85 - aspect) * 30 * rawFly : 0;
    const targetFov = 34 + narrowFovBoost + exitPostT * 4;
    if (camAspectChanged || Math.abs(camera.fov - targetFov) > 0.05) {
      camera.fov = targetFov;
      camera.updateProjectionMatrix();
    }
    camera.updateMatrixWorld(true);

    // 4. Wall MSDF heading ("Now press play.")
    if (headingHandle) {
      const hAlpha = smoothstepRange(TV_CONFIG.timing.headingAt - 0.25, TV_CONFIG.timing.headingAt + 0.12, progressJ);
      headingHandle.mesh.visible = hAlpha > 0.02;
      headingHandle.mesh.scale.setScalar(isPortrait ? 0.54 : 0.76);
      headingHandle.uniforms.opacity.value = 0.88 * hAlpha;
    }

    // 5. Update the 4 secondary movie poster CRTs continuously once inside TV world
    if (progressJ >= JOURNEY_STOPS.tvStart) {
      for (const reel of posterReels.values()) {
        reel.update(time, reducedMotion);
      }
    }

    // 6. Animate hover highlight, static burst & rotary knob adjustments
    for (const [id, b] of screenBindings.entries()) {
      const targetHover = id !== 'hero' && hoveredId === id ? 1 : 0;
      b.uHover.value += (targetHover - b.uHover.value) * Math.min(1, dt * 10);
      const staticActive = time < b.staticUntil ? (b.staticUntil - time) / 0.24 : 0;
      b.uStatic.value = Math.min(Math.max(staticActive, 0), 1);
      b.uHue.value = hueAngle;
      b.uSat.value = tintSaturation;
    }
  }

  function triggerStatic(id: ScreenId, duration = 0.24): void {
    const b = screenBindings.get(id);
    if (b) b.staticUntil = uTime.value + duration;
  }

  function hitTest(ndcX: number, ndcY: number): TvHit | null {
    if (!loaded) return null;
    _ndc.set(ndcX, ndcY);
    raycaster.setFromCamera(_ndc, camera);

    const targets: Object3D[] = [];
    for (const [id, b] of screenBindings.entries()) {
      if (id !== 'hero') targets.push(b.mesh);
    }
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
    return null;
  }

  function handleClick(hit: TvHit): boolean {
    if (hit.kind === 'screen' && hit.screenId && hit.screenId !== 'hero') {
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
      } else {
        tintSaturation = tintSaturation > 1.2 ? 0.55 : tintSaturation + 0.35;
      }
      return true;
    }

    return false;
  }

  function setHoveredScreen(id: ScreenId | null): void {
    hoveredId = id;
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
    setRuntimePosterFps(fps: number) {
      for (const reel of posterReels.values()) reel.setTargetFps(fps);
    },
    hitTest,
    handleClick,
    setHoveredScreen,
    getScreenInfos,
    dispose,
  };
}

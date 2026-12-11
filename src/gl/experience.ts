import {
  Color,
  ImageBitmapLoader,
  LinearFilter,
  PerspectiveCamera,
  Plane,
  Raycaster,
  RenderTarget,
  Scene,
  SRGBColorSpace,
  Texture,
  Vector2,
  Vector3,
  WebGPURenderer,
} from 'three/webgpu';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { configureFontTexture, loadFont } from 'lettra/three';
import {
  BED_Z,
  JOURNEY_STOPS,
  NoteBlock,
  SCENE_COPY,
  SHEET_PLACE,
  TV_CONFIG,
  WATER_Z,
} from './config';
import { createPondShore, isOnShore } from './shore';
import { createPondWater } from './water';
import { createPondBed } from './bed';
import { createWaterInk } from './waterInk';
import { createFloatingLeavesAndFlowers } from './leaves';
import { createKoiSchool } from './koi';
import { createLakeSheet, SheetHandle } from './sheet';
import { createTvFinale, ScreenId, ScreenScreenInfo, TvFinaleHandle, TvHit } from './tvFinale';

export interface ExperienceCallbacks {
  onReady?: () => void;
  onError?: (err: unknown) => void;
  onSheetAnchor?: (anchor: { x: number; y: number; scale: number; visible: boolean }) => void;
  onScreenInfos?: (infos: ScreenScreenInfo[]) => void;
  onVeilChange?: (opacity: number) => void;
  onHoverHit?: (hit: TvHit | null) => void;
  onPondClick?: () => void;
  onPosterCycle?: () => void;
  onKeyClick?: () => void;
}

export interface ExperienceController {
  ready: Promise<void>;
  setProgress(j: number): void;
  setSheetEditing(editing: boolean): void;
  setSheetBlocks(blocks: NoteBlock[]): void;
  getSheetBlocks(): NoteBlock[];
  cyclePosterOnScreen(id: ScreenId): void;
  setHoveredScreen(id: ScreenId | null): void;
  resize(width: number, height: number): void;
  dispose(): void;
}

async function loadImageTexture(url: string, srgb = true): Promise<Texture> {
  const loader = new ImageBitmapLoader();
  loader.setOptions({ imageOrientation: 'flipY' });
  const bitmap = await loader.loadAsync(url);
  const tex = new Texture(bitmap);
  tex.colorSpace = srgb ? SRGBColorSpace : tex.colorSpace;
  tex.minFilter = LinearFilter;
  tex.magFilter = LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

export function createExperience(
  canvas: HTMLCanvasElement,
  callbacks: ExperienceCallbacks = {},
): ExperienceController {
  let disposed = false;
  let rafId = 0;
  let viewportW = canvas.clientWidth || window.innerWidth || 1440;
  let viewportH = canvas.clientHeight || window.innerHeight || 900;

  let progressJ = 0;
  let targetProgressJ = 0;
  let pointerNdc: { x: number; y: number } | null = null;
  let lastVeil = -1;
  let activeHit: TvHit | null = null;
  let reducedMotion =
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  const renderer = new WebGPURenderer({
    canvas,
    antialias: true,
    alpha: false,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(viewportW, viewportH, false);

  const pondScene = new Scene();
  pondScene.background = new Color('#052017');

  const pondCamera = new PerspectiveCamera(42, Math.max(viewportW / viewportH, 0.25), 0.1, 120);
  pondCamera.position.set(0, -2.0, 19.0);
  pondCamera.lookAt(0, 0.2, 0);

  // Offscreen camera & target framing the live Note on the Beach to display inside main CRT screen_hero
  const insetTarget = new RenderTarget(1440, 1290, {
    minFilter: LinearFilter,
    magFilter: LinearFilter,
    depthBuffer: true,
    generateMipmaps: false,
  });
  const insetCamera = new PerspectiveCamera(41, 1440 / 1290, 0.1, 120);
  insetCamera.position.set(SHEET_PLACE.x - 1.15, SHEET_PLACE.y - 1.55, 14.2);
  insetCamera.up.set(0, 1, 0);
  insetCamera.lookAt(SHEET_PLACE.x - 0.35, SHEET_PLACE.y + 0.08, SHEET_PLACE.z);
  insetCamera.updateMatrixWorld(true);

  const waterPlane = new Plane(new Vector3(0, 0, 1), -WATER_Z);
  const raycaster = new Raycaster();
  const _ndc = new Vector2();
  const _hitPt = new Vector3();

  // Camera interpolation scratch vectors
  const _camFrom = new Vector3();
  const _camTo = new Vector3();
  const _lookFrom = new Vector3();
  const _lookTo = new Vector3();
  const _lookCur = new Vector3();

  // Sub-systems populated once assets decode
  let shore: ReturnType<typeof createPondShore> | null = null;
  let water: Awaited<ReturnType<typeof createPondWater>> | null = null;
  let bed: ReturnType<typeof createPondBed> | null = null;
  let waterInk: ReturnType<typeof createWaterInk> | null = null;
  let foliage: ReturnType<typeof createFloatingLeavesAndFlowers> | null = null;
  let koi: ReturnType<typeof createKoiSchool> | null = null;
  let sheet: SheetHandle | null = null;
  let tvFinale: TvFinaleHandle | null = null;
  let bedBaked = false;

  const disposableTextures: Texture[] = [];
  const dracoLoader = new DRACOLoader();
  dracoLoader.setDecoderPath('/draco/');
  const gltfLoader = new GLTFLoader();
  gltfLoader.setDRACOLoader(dracoLoader);

  const readyPromise = (async () => {
    try {
      await renderer.init();
      if (disposed) return;

      // Load pond assets in parallel
      const [
        voronoiTex,
        noiseTex,
        paperTex,
        leafAtlas,
        flowerAtlas,
        baseFont,
        fontMapRes,
        koiGltf,
      ] = await Promise.all([
        loadImageTexture('/textures/voronoi-tiled.webp', false),
        loadImageTexture('/textures/water-noise.webp', false),
        loadImageTexture('/textures/sheet-paper.webp', true),
        loadImageTexture('/textures/hero/gust-leaves.webp', true),
        loadImageTexture('/textures/hero/pond-flowers.webp', true),
        loadFont('/fonts/roboto-serif-500.json'),
        fetch('/fonts/roboto-serif-500.webp').then((r) => r.blob()).then((b) => createImageBitmap(b)),
        gltfLoader.loadAsync('/models/koi.glb'),
      ]);

      if (disposed) return;

      const fontMap = new Texture(fontMapRes);
      configureFontTexture(fontMap);

      disposableTextures.push(
        voronoiTex,
        noiseTex,
        paperTex,
        leafAtlas,
        flowerAtlas,
        fontMap,
      );

      shore = createPondShore();
      shore.scatterBeachProps(leafAtlas, flowerAtlas);
      water = await createPondWater(voronoiTex, noiseTex, {
        texture: shore.distanceTexture,
        origin: shore.origin,
        size: shore.size,
        reach: shore.reach,
      });
      if (disposed) return;

      bed = createPondBed(water, BED_Z);
      waterInk = createWaterInk(
        baseFont,
        fontMap,
        water,
        SCENE_COPY.lakeTitle.split('\n'),
        [4.5, 4.4],
        1.02,
      );
      waterInk.moveTo(0, 0.25);

      foliage = createFloatingLeavesAndFlowers(leafAtlas, flowerAtlas);
      koi = createKoiSchool(koiGltf, water, foliage.field, BED_Z);

      sheet = createLakeSheet(paperTex, leafAtlas, water, { font: baseFont, map: fontMap });
      await sheet.ready;
      if (disposed) return;

      // Assemble pond world
      pondScene.add(shore.root);
      pondScene.add(bed.root);
      pondScene.add(koi.root);
      pondScene.add(water.root);
      pondScene.add(waterInk.root);
      pondScene.add(foliage.root);
      pondScene.add(sheet.root);

      // Create TV Stack finale fed with live Beach Note RenderTarget texture on main CRT
      tvFinale = createTvFinale(insetTarget.texture);
      void tvFinale.ready;

      // Bake pond riverbed & warm up first frame
      await bed.bake(renderer);
      bedBaked = true;

      callbacks.onReady?.();
      startLoop();
    } catch (err) {
      callbacks.onError?.(err);
      throw err;
    }
  })();

  function updatePondCamera(j: number): void {
    const aspect = Math.max(viewportW / Math.max(viewportH, 1), 0.25);
    const mobileScale = aspect < 0.85 ? 1 + (0.85 - aspect) * 0.72 : 1;

    // 1. Pond hero stop (j: 0 -> 0.72) — zoomed-out wide framing over pond, leaves, koi & underwater ink
    const pondPos = new Vector3(-0.35, -2.05, 19.0 * mobileScale);
    const pondLook = new Vector3(-0.2, 0.25, 0);

    // 2. Note on the Beach stop (j: 1.15 -> 1.72) — zoomed-out shore view showing water lapping sand & full beach note
    const sheetZoom = aspect < 0.85 ? 20.4 : 15.8;
    const sheetPos = new Vector3(SHEET_PLACE.x - 1.55, SHEET_PLACE.y - 1.9, sheetZoom);
    const sheetLook = new Vector3(SHEET_PLACE.x - 0.65, SHEET_PLACE.y + 0.08, SHEET_PLACE.z);

    // Blend smoothly from pond -> beach sheet across [0.68 .. 1.24]
    const toSheetT = Math.min(Math.max((j - 0.68) / (1.24 - 0.68), 0), 1);
    const smoothSheet = toSheetT * toSheetT * (3 - 2 * toSheetT);

    // Align cleanly toward the inset framing as handoff to TV monitor approaches [1.66 .. 1.90]
    const toInsetT = Math.min(Math.max((j - 1.66) / 0.24, 0), 1);
    const smoothInset = toInsetT * toInsetT * (3 - 2 * toInsetT);

    _camFrom.lerpVectors(pondPos, sheetPos, smoothSheet);
    _lookFrom.lerpVectors(pondLook, sheetLook, smoothSheet);

    // Gentle arc along Y while gliding across the water toward the beach
    _camFrom.y += Math.sin(Math.PI * smoothSheet) * 0.85 * (1 - smoothInset);
    _camFrom.z += Math.sin(Math.PI * smoothSheet) * 2.2 * (1 - smoothInset);

    // Converge onto insetCamera view of the Beach Note so entering the CRT screen feels continuous
    _camTo.copy(insetCamera.position);
    _lookTo.set(SHEET_PLACE.x - 0.35, SHEET_PLACE.y + 0.08, SHEET_PLACE.z);

    pondCamera.position.lerpVectors(_camFrom, _camTo, smoothInset);
    _lookCur.lerpVectors(_lookFrom, _lookTo, smoothInset);

    if (pointerNdc && !reducedMotion) {
      pondCamera.position.x += pointerNdc.x * 0.34 * (1 - smoothInset);
      pondCamera.position.y += pointerNdc.y * 0.22 * (1 - smoothInset);
    }

    pondCamera.aspect = aspect;
    pondCamera.up.set(0, 1, 0);
    pondCamera.lookAt(_lookCur);

    const fov = 42 + smoothSheet * -1.0;
    if (Math.abs(pondCamera.fov - fov) > 0.05) {
      pondCamera.fov = fov;
      pondCamera.updateProjectionMatrix();
    }
    pondCamera.updateMatrixWorld(true);
  }

  function startLoop(): void {
    let lastTs = performance.now();
    let elapsed = 0;

    const tick = (now: number) => {
      if (disposed) return;
      rafId = requestAnimationFrame(tick);

      const rawDt = (now - lastTs) / 1000;
      lastTs = now;
      const dt = Math.min(Math.max(rawDt, 0.001), 0.05);
      elapsed += dt;

      // Smoothly damp scroll progress for buttery transitions
      const damp = reducedMotion ? 1 : 1 - Math.exp(-dt * 12);
      progressJ += (targetProgressJ - progressJ) * damp;

      // Soft subtle dusk bridge strictly around j = 1.88 swap
      const veilRaw =
        progressJ < 1.78
          ? 0
          : progressJ > 1.98
            ? 0
            : progressJ <= 1.88
              ? (progressJ - 1.78) / 0.1
              : (1.98 - progressJ) / 0.1;
      const veil = Math.max(0, Math.min(0.32, veilRaw * 0.32));
      if (Math.abs(veil - lastVeil) > 0.008) {
        lastVeil = veil;
        callbacks.onVeilChange?.(veil);
      }

      const inTvWorld = progressJ >= 1.88 && Boolean(tvFinale);

      if (!inTvWorld) {
        updatePondCamera(progressJ);

        if (water && waterInk && foliage && koi && sheet) {
          // Run simulation steps
          water.advance(dt);
          water.render(renderer);
          water.update(elapsed, dt);

          waterInk.advance(dt, elapsed);
          waterInk.render(renderer);

          foliage.update(elapsed, dt, reducedMotion);
          koi.update(dt, progressJ < 1.78, reducedMotion);
          shore?.update(elapsed, dt, reducedMotion);
          sheet.update(elapsed, dt, reducedMotion, shore?.sampleWind);

          renderer.render(pondScene, pondCamera);

          if (progressJ >= JOURNEY_STOPS.sheet.from - 0.35 && progressJ <= 1.84) {
            const anchor = sheet.headOnScreen(pondCamera, viewportW, viewportH);
            callbacks.onSheetAnchor?.(
              anchor ? { x: anchor.x, y: anchor.y, scale: 1, visible: true } : { x: 0, y: 0, scale: 1, visible: false },
            );
          } else {
            callbacks.onSheetAnchor?.({ x: 0, y: 0, scale: 1, visible: false });
          }
          callbacks.onScreenInfos?.([]);
        }
      } else if (tvFinale) {
        callbacks.onSheetAnchor?.({ x: 0, y: 0, scale: 1, visible: false });

        // Keep live Beach Note rendering into insetTarget for main CRT screen_hero
        if (water && shore && sheet) {
          water.update(elapsed, dt);
          shore.update(elapsed, dt, reducedMotion);
          sheet.update(elapsed, dt, reducedMotion, shore.sampleWind);

          const prevTarget = renderer.getRenderTarget();
          renderer.setRenderTarget(insetTarget);
          renderer.render(pondScene, insetCamera);
          renderer.setRenderTarget(prevTarget);
        }

        tvFinale.update(
          elapsed,
          dt,
          progressJ,
          viewportW,
          viewportH,
          pointerNdc,
          reducedMotion,
        );
        renderer.render(tvFinale.scene, tvFinale.camera);

        if (progressJ >= TV_CONFIG.timing.monitorsFrom - 0.15) {
          callbacks.onScreenInfos?.(tvFinale.getScreenInfos(viewportW, viewportH));
        } else {
          callbacks.onScreenInfos?.([]);
        }
      }
    };

    rafId = requestAnimationFrame(tick);
  }

  function pointerToNdc(clientX: number, clientY: number): { x: number; y: number } {
    const rect = canvas.getBoundingClientRect();
    const w = rect.width || viewportW || 1;
    const h = rect.height || viewportH || 1;
    return {
      x: ((clientX - rect.left) / w) * 2 - 1,
      y: -(((clientY - rect.top) / h) * 2 - 1),
    };
  }

  function pondHitWorld(ndcX: number, ndcY: number): Vector3 | null {
    _ndc.set(ndcX, ndcY);
    raycaster.setFromCamera(_ndc, pondCamera);
    return raycaster.ray.intersectPlane(waterPlane, _hitPt);
  }

  function onPointerMove(e: PointerEvent): void {
    const ndc = pointerToNdc(e.clientX, e.clientY);
    pointerNdc = ndc;

    if (progressJ < 1.88) {
      const pt = pondHitWorld(ndc.x, ndc.y);
      if (pt) {
        if (progressJ >= 0.85 && isOnShore(pt.x, pt.y, -0.02)) {
          // On land (sandy beach): cursor generates a swift of wind & scatters beach leaves without rippling pond
          water?.liftFinger();
          waterInk?.liftFinger();
          foliage?.field.liftFinger();
          shore?.blowWind(pt.x, pt.y);
        } else if (water && waterInk && foliage && koi) {
          // On water: preserve exact water ripples, underwater ink swirl, pond leaves & koi physics
          shore?.liftWind();
          water.moveFinger(pt.x, pt.y);
          waterInk.moveFinger(pt.x, pt.y);
          foliage.field.moveFinger(pt.x, pt.y);
          koi.noticePointer(pt.x, pt.y, 0.016);
        }
      }
      if (activeHit) {
        activeHit = null;
        callbacks.onHoverHit?.(null);
      }
    } else if (tvFinale) {
      const hit = tvFinale.hitTest(ndc.x, ndc.y);
      activeHit = hit;
      tvFinale.setHoveredScreen(hit?.kind === 'screen' ? (hit.screenId ?? null) : null);
      callbacks.onHoverHit?.(hit);
    }
  }

  function onPointerLeave(): void {
    pointerNdc = null;
    shore?.liftWind();
    water?.liftFinger();
    waterInk?.liftFinger();
    foliage?.field.liftFinger();
    tvFinale?.setHoveredScreen(null);
    activeHit = null;
    callbacks.onHoverHit?.(null);
  }

  function onPointerDown(e: PointerEvent): void {
    const ndc = pointerToNdc(e.clientX, e.clientY);
    pointerNdc = ndc;

    if (progressJ < 1.88) {
      const pt = pondHitWorld(ndc.x, ndc.y);
      if (pt) {
        if (progressJ >= 0.85 && isOnShore(pt.x, pt.y, -0.02)) {
          shore?.gustBurst(pt.x, pt.y);
        } else if (water && foliage && koi) {
          water.ripple(pt.x, pt.y);
          foliage.field.ring(pt.x, pt.y, 1.35);
          koi.scatter(pt.x, pt.y);
          callbacks.onPondClick?.();
        }
      }
    } else if (tvFinale) {
      const hit = tvFinale.hitTest(ndc.x, ndc.y);
      if (hit) {
        const handled = tvFinale.handleClick(hit);
        if (handled) {
          if (hit.kind === 'screen') {
            callbacks.onPosterCycle?.();
          } else if (hit.kind === 'knob') {
            callbacks.onKeyClick?.();
          }
        }
      }
    }
  }

  // Note: Attach pointer events to window so overlays with pointer-events: none never block ripples/clicks
  window.addEventListener('pointermove', onPointerMove, { passive: true });
  window.addEventListener('pointerleave', onPointerLeave, { passive: true });
  canvas.addEventListener('pointerdown', onPointerDown);

  return {
    ready: readyPromise,
    setProgress(j: number) {
      targetProgressJ = Math.min(Math.max(j, 0), JOURNEY_STOPS.tvEnd);
    },
    setSheetEditing(editing: boolean) {
      sheet?.setEditing(editing);
    },
    setSheetBlocks(blocks: NoteBlock[]) {
      sheet?.setBlocks(blocks);
    },
    getSheetBlocks() {
      return sheet?.blocks ?? [];
    },
    cyclePosterOnScreen(id: ScreenId) {
      tvFinale?.handleClick({ kind: 'screen', screenId: id });
      callbacks.onPosterCycle?.();
    },
    setHoveredScreen(id: ScreenId | null) {
      tvFinale?.setHoveredScreen(id);
    },
    resize(w: number, h: number) {
      viewportW = Math.max(w, 1);
      viewportH = Math.max(h, 1);
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(viewportW, viewportH, false);
    },
    dispose() {
      disposed = true;
      cancelAnimationFrame(rafId);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerleave', onPointerLeave);
      canvas.removeEventListener('pointerdown', onPointerDown);

      shore?.dispose();
      water?.dispose();
      bed?.dispose();
      waterInk?.dispose();
      foliage?.dispose();
      koi?.dispose();
      sheet?.dispose();
      tvFinale?.dispose();
      insetTarget.dispose();
      dracoLoader.dispose();
      for (const tex of disposableTextures) tex.dispose();
      if (bedBaked) renderer.dispose();
    },
  };
}

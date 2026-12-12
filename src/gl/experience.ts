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
import { detectQualityProfile, getTierPreset, QualityProfile } from './perf';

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

  let quality: QualityProfile = detectQualityProfile(viewportW);
  let runtimeDownscaled = false;
  let lastPointerType = 'mouse';

  const renderer = new WebGPURenderer({
    canvas,
    antialias: quality.antialias,
    alpha: false,
    powerPreference: quality.tier === 'low' ? 'low-power' : 'high-performance',
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, quality.dprCap));
  renderer.setSize(viewportW, viewportH, false);

  const pondScene = new Scene();
  const pondBgColor = new Color('#0b4d82');
  const beachBgColor = new Color('#7bc4f0');
  pondScene.background = pondBgColor.clone();

  const pondCamera = new PerspectiveCamera(42, Math.max(viewportW / viewportH, 0.25), 0.1, 120);
  pondCamera.position.set(0, -0.05, 19.6);
  pondCamera.up.set(0, 1, 1).normalize();
  pondCamera.lookAt(0, 0, 0);

  // Offscreen RenderTarget matching viewport aspect so screen_hero optically continues live pondCamera view
  const insetTarget = new RenderTarget(1280, 800, {
    minFilter: LinearFilter,
    magFilter: LinearFilter,
    depthBuffer: true,
    generateMipmaps: false,
  });

  function syncInsetTargetSize(w: number, h: number): void {
    const dpr = Math.min(
      window.devicePixelRatio || 1,
      quality.insetDprCap,
      quality.insetMaxDim / Math.max(w, h, 1),
    );
    insetTarget.setSize(Math.max(1, Math.round(w * dpr)), Math.max(1, Math.round(h * dpr)));
  }
  syncInsetTargetSize(viewportW, viewportH);

  function stepDownToLowQuality(): void {
    if (runtimeDownscaled && quality.tier === 'low') return;
    runtimeDownscaled = true;
    const lowPreset = getTierPreset('low');
    quality = {
      ...quality,
      ...lowPreset,
      tier: 'low',
    };
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, quality.dprCap));
    renderer.setSize(viewportW, viewportH, false);
    syncInsetTargetSize(viewportW, viewportH);
    tvFinale?.setRuntimePosterFps?.(lowPreset.posterFps);
  }

  const waterPlane = new Plane(new Vector3(0, 0, 1), -WATER_Z);
  const raycaster = new Raycaster();
  const _ndc = new Vector2();
  const _hitPt = new Vector3();

  // Camera interpolation scratch vectors
  const _pondPos = new Vector3();
  const _pondLook = new Vector3();
  const _sheetPos = new Vector3();
  const _sheetLook = new Vector3();
  const _editPos = new Vector3();
  const _editLook = new Vector3();
  const _lookCur = new Vector3();
  const _upPondXY = new Vector2(0, 1);
  const _upSheetXY = new Vector2();
  const _upCurXY = new Vector2();
  const _bgCur = new Color();
  let sheetEditing = false;
  let editBlend = 0;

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

      // Detect software / fallback GPU adapters before allocating simulation textures & meshes
      const backend = renderer.backend as any;
      const glCtx = backend?.gl as WebGLRenderingContext | undefined;
      if (glCtx) {
        const dbgExt = glCtx.getExtension?.('WEBGL_debug_renderer_info');
        const glRenderer = dbgExt ? String(glCtx.getParameter(dbgExt.UNMASKED_RENDERER_WEBGL) || '') : '';
        if (/swiftshader|llvmpipe|software|microsoft basic render/i.test(glRenderer)) {
          stepDownToLowQuality();
        }
      }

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

      shore = createPondShore({
        segsX: quality.shoreSegsX,
        segsY: quality.shoreSegsY,
        texCols: quality.shoreTexCols,
        texRows: quality.shoreTexRows,
        leafCount: quality.beachLeafCount,
      });
      shore.scatterBeachProps(leafAtlas, flowerAtlas);
      water = await createPondWater(
        voronoiTex,
        noiseTex,
        {
          texture: shore.distanceTexture,
          origin: shore.origin,
          size: shore.size,
          reach: shore.reach,
        },
        quality.waterSimRes,
      );
      if (disposed) return;

      bed = createPondBed(water, BED_Z, {
        texelsPerUnit: quality.bedTexelsPerUnit,
        maxSize: quality.bedMaxSize,
      });
      waterInk = createWaterInk(
        baseFont,
        fontMap,
        water,
        SCENE_COPY.lakeTitle.split('\n'),
        [4.5, 4.4],
        1.02,
        {
          density: quality.waterInkDensity,
          maxSize: quality.waterInkMaxSize,
        },
      );
      waterInk.moveTo(0, 0.25);

      foliage = createFloatingLeavesAndFlowers(leafAtlas, flowerAtlas, {
        leafCount: quality.pondLeafCount,
        flowerCount: quality.pondFlowerCount,
      });
      koi = createKoiSchool(koiGltf, water, foliage.field, BED_Z, {
        count: quality.koiCount,
      });

      sheet = createLakeSheet(paperTex, leafAtlas, water, { font: baseFont, map: fontMap }, {
        segsX: quality.sheetSegsX,
        segsY: quality.sheetSegsY,
      });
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
      tvFinale = createTvFinale(insetTarget.texture, {
        posterWidth: quality.posterTexWidth,
        posterHeight: quality.posterTexHeight,
        posterFps: quality.posterFps,
      });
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

  function updatePondCamera(j: number, dt: number): void {
    const aspect = Math.max(viewportW / Math.max(viewportH, 1), 0.25);
    const isPortrait = aspect < 0.85;
    const pondReach = isPortrait ? Math.min(1.65, 1 + (0.85 - aspect) * 0.72) : 1;
    const sheetReach = isPortrait ? Math.min(1.85, Math.max(1, 0.72 / aspect)) : 1;

    // 1. Overhead Pond shot (j: 0 .. 0.62)
    _pondPos.set(0, -0.05, 19.6 * pondReach);
    _pondLook.set(0, 0, 0);

    // 2. Lettra-faithful oblique Beach Note framing (lean 37°, turn -11°, sheet yaw +0.06)
    const baseDist = 8.4 * sheetReach;
    const lean = (37 * Math.PI) / 180;
    const turn = (-11 * Math.PI) / 180;
    const horizDist = baseDist * Math.sin(lean);
    _sheetPos.set(
      SHEET_PLACE.x + horizDist * Math.sin(turn),
      SHEET_PLACE.y - horizDist * Math.cos(turn),
      SHEET_PLACE.z + baseDist * Math.cos(lean),
    );
    _sheetLook.set(SHEET_PLACE.x - 0.14, SHEET_PLACE.y + 0.04, SHEET_PLACE.z);

    // Closer upright framing while actively editing the Beach Note
    const editTarget = sheetEditing && j < JOURNEY_STOPS.tvStart ? 1 : 0;
    if (reducedMotion) {
      editBlend = editTarget;
    } else {
      editBlend = Math.min(1, Math.max(0, editBlend + Math.sign(editTarget - editBlend) * (dt / 0.9)));
    }
    const editEase = editBlend * editBlend * (3 - 2 * editBlend);
    if (editEase > 0) {
      const editDist = baseDist * 0.8;
      const editLean = ((isPortrait ? 0 : 6) * Math.PI) / 180;
      const eHoriz = editDist * Math.sin(editLean);
      _editPos.set(
        SHEET_PLACE.x + eHoriz * Math.sin(SHEET_PLACE.yaw),
        SHEET_PLACE.y - eHoriz * Math.cos(SHEET_PLACE.yaw),
        SHEET_PLACE.z + editDist * Math.cos(editLean),
      );
      _editLook.set(SHEET_PLACE.x, SHEET_PLACE.y, SHEET_PLACE.z);
      _sheetPos.lerp(_editPos, editEase);
      _sheetLook.lerp(_editLook, editEase);
    }

    // Smooth flight & gaze curve from Pond -> Beach Note across [pond.to .. sheet.from]
    const segSpan = JOURNEY_STOPS.sheet.from - JOURNEY_STOPS.pond.to;
    const rawT = Math.min(Math.max((j - JOURNEY_STOPS.pond.to) / Math.max(segSpan, 0.01), 0), 1);
    const posT = rawT * rawT * (3 - 2 * rawT);
    const aimT = 1 - Math.pow(1 - posT, 1.15);

    pondCamera.position.lerpVectors(_pondPos, _sheetPos, posT);
    _lookCur.lerpVectors(_pondLook, _sheetLook, aimT);

    // Subtle interior zoom-out inside the live RenderTarget across [tvStart .. exitAt] (Lettra eR)
    const rtPullRaw = Math.min(
      Math.max((j - JOURNEY_STOPS.tvStart) / Math.max(TV_CONFIG.pullback.exitAt - JOURNEY_STOPS.tvStart, 0.01), 0),
      1,
    );
    const rtPull = rtPullRaw * rtPullRaw * (3 - 2 * rtPullRaw);
    if (rtPull > 0) {
      const pullFactor = 1 + ((isPortrait ? 1.85 : 1.42) - 1) * rtPull;
      pondCamera.position.sub(_lookCur).multiplyScalar(pullFactor).add(_lookCur);
    }

    // Blend horizon background color smoothly from deep pond emerald -> sunlit beach gold
    const skyMix = Math.min(Math.max((posT - 0.25) / 0.72, 0), 1);
    _bgCur.copy(pondBgColor).lerp(beachBgColor, skyMix);
    if (pondScene.background instanceof Color) {
      pondScene.background.copy(_bgCur);
    }

    // Rotate camera up-vector smoothly from Pond north (+Y) toward Beach Note oblique azimuth
    _upSheetXY.set(_sheetLook.x - _sheetPos.x, _sheetLook.y - _sheetPos.y);
    if (_upSheetXY.lengthSq() > 1e-6) _upSheetXY.normalize();
    else _upSheetXY.set(0, 1);

    if (editEase > 0) {
      _upSheetXY.lerp(new Vector2(-Math.sin(SHEET_PLACE.yaw), Math.cos(SHEET_PLACE.yaw)), editEase).normalize();
    }
    _upCurXY.lerpVectors(_upPondXY, _upSheetXY, posT);
    if (_upCurXY.lengthSq() > 1e-6) _upCurXY.normalize();

    if (pointerNdc && lastPointerType === 'mouse' && !quality.isCoarsePointer && !reducedMotion && j < JOURNEY_STOPS.tvStart) {
      const swayAtten = 1 - editEase;
      pondCamera.position.x += pointerNdc.x * 0.28 * swayAtten;
      pondCamera.position.y += pointerNdc.y * 0.18 * swayAtten;
    }

    const aspectChanged = Math.abs(pondCamera.aspect - aspect) > 1e-4;
    const fovChanged = Math.abs(pondCamera.fov - 42) > 0.05;
    pondCamera.aspect = aspect;
    pondCamera.fov = 42;
    if (aspectChanged || fovChanged) {
      pondCamera.updateProjectionMatrix();
    }
    pondCamera.up.set(_upCurXY.x, _upCurXY.y, 1).normalize();
    pondCamera.lookAt(_lookCur);
    pondCamera.updateMatrixWorld(true);
  }

  function startLoop(): void {
    let lastTs = performance.now();
    let elapsed = 0;
    let slowFrames = 0;
    let lastWaterRenderTs = -1;
    let lastInsetRenderTs = -1;
    let insetReadyOnce = false;

    const tick = (now: number) => {
      if (disposed) return;
      rafId = requestAnimationFrame(tick);

      const rawDt = (now - lastTs) / 1000;
      lastTs = now;

      // Dynamic FPS watchdog: automatically step down resolution/sim rates on constrained hardware
      if (!runtimeDownscaled && rawDt > 0.04 && rawDt < 0.5) {
        slowFrames += 1;
        if (slowFrames >= 24) {
          stepDownToLowQuality();
        }
      } else if (rawDt < 0.028) {
        slowFrames = Math.max(0, slowFrames - 1);
      }

      const dt = Math.min(Math.max(rawDt, 0.001), 0.05);
      elapsed += dt;

      // Smoothly damp scroll progress for buttery transitions
      const damp = reducedMotion ? 1 : 1 - Math.exp(-dt * 12);
      progressJ += (targetProgressJ - progressJ) * damp;

      // Keep clean optical match-cut into TV monitor with zero dark veil flash
      if (lastVeil !== 0) {
        lastVeil = 0;
        callbacks.onVeilChange?.(0);
      }

      const inTvWorld = progressJ >= JOURNEY_STOPS.tvStart && Boolean(tvFinale);

      if (!inTvWorld) {
        insetReadyOnce = false;
        updatePondCamera(progressJ, dt);

        if (water && waterInk && foliage && koi && sheet) {
          water.advance(dt);
          if (lastWaterRenderTs < 0 || elapsed - lastWaterRenderTs >= 1 / quality.waterSimFps) {
            water.render(renderer);
            lastWaterRenderTs = elapsed;
          }
          water.update(elapsed, dt);

          // Underwater pond ink stays north near (0,0); skip ping-pong advection once fully on south beach
          if (progressJ < JOURNEY_STOPS.sheet.from - 0.12) {
            waterInk.advance(dt, elapsed);
            waterInk.render(renderer);
          }

          foliage.update(elapsed, dt, reducedMotion);
          koi.update(dt, progressJ < JOURNEY_STOPS.sheet.from + 0.08, reducedMotion);
          shore?.update(elapsed, dt, reducedMotion);
          sheet.update(elapsed, dt, reducedMotion, shore?.sampleWind);

          renderer.render(pondScene, pondCamera);

          if (progressJ >= JOURNEY_STOPS.sheet.from - 0.2 && progressJ <= JOURNEY_STOPS.tvStart - 0.02) {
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

        // Render live Beach Note from exact matching pondCamera into insetTarget for seamless optical CRT continuity
        const settledOnDesk = progressJ >= TV_CONFIG.deskFlyIn.until + 0.05;
        if (water && !settledOnDesk) {
          water.advance(dt);
        }
        const insetInterval = settledOnDesk ? 1 / Math.min(quality.insetFps, 12) : 1 / quality.insetFps;
        const shouldRenderInset = !insetReadyOnce || elapsed - lastInsetRenderTs >= insetInterval;

        if (water && shore && sheet && shouldRenderInset) {
          insetReadyOnce = true;
          lastInsetRenderTs = elapsed;
          updatePondCamera(Math.min(progressJ, TV_CONFIG.pullback.exitAt + 0.05), dt);
          if (!settledOnDesk) {
            water.render(renderer);
          }
          water.update(elapsed, dt);
          shore.update(elapsed, dt, reducedMotion);
          sheet.update(elapsed, dt, reducedMotion, shore.sampleWind);

          const prevTarget = renderer.getRenderTarget();
          renderer.setRenderTarget(insetTarget);
          renderer.render(pondScene, pondCamera);
          renderer.setRenderTarget(prevTarget);
        }

        tvFinale.update(
          elapsed,
          dt,
          progressJ,
          viewportW,
          viewportH,
          lastPointerType === 'mouse' && !quality.isCoarsePointer ? pointerNdc : null,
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
    lastPointerType = e.pointerType || 'mouse';
    const ndc = pointerToNdc(e.clientX, e.clientY);
    pointerNdc = ndc;

    if (progressJ < JOURNEY_STOPS.tvStart) {
      const pt = pondHitWorld(ndc.x, ndc.y);
      if (pt) {
        if (progressJ >= 0.72 && isOnShore(pt.x, pt.y, -0.02)) {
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

  function onPointerUp(e: PointerEvent): void {
    if (e.pointerType !== 'mouse') {
      pointerNdc = null;
      shore?.liftWind();
      water?.liftFinger();
      waterInk?.liftFinger();
      foliage?.field.liftFinger();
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
    lastPointerType = e.pointerType || 'mouse';
    const ndc = pointerToNdc(e.clientX, e.clientY);
    pointerNdc = ndc;

    if (progressJ < JOURNEY_STOPS.tvStart) {
      const pt = pondHitWorld(ndc.x, ndc.y);
      if (pt) {
        if (progressJ >= 0.72 && isOnShore(pt.x, pt.y, -0.02)) {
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
  window.addEventListener('pointerup', onPointerUp, { passive: true });
  window.addEventListener('pointercancel', onPointerUp, { passive: true });
  window.addEventListener('pointerleave', onPointerLeave, { passive: true });
  canvas.addEventListener('pointerdown', onPointerDown);

  return {
    ready: readyPromise,
    setProgress(j: number) {
      targetProgressJ = Math.min(Math.max(j, 0), JOURNEY_STOPS.tvEnd);
    },
    setSheetEditing(editing: boolean) {
      sheetEditing = editing;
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
      if (!runtimeDownscaled) {
        const refreshed = detectQualityProfile(viewportW);
        quality = {
          ...refreshed,
          dprCap: Math.min(refreshed.dprCap, quality.tier === 'low' ? 1.0 : refreshed.dprCap),
        };
      }
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, quality.dprCap));
      renderer.setSize(viewportW, viewportH, false);
      syncInsetTargetSize(viewportW, viewportH);
    },
    dispose() {
      disposed = true;
      cancelAnimationFrame(rafId);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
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

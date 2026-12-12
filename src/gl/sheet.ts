import {
  Camera,
  Color,
  DoubleSide,
  Group,
  LinearFilter,
  Matrix4,
  Mesh,
  MeshBasicNodeMaterial,
  PlaneGeometry,
  Texture,
  Vector2,
  Vector3,
} from 'three/webgpu';
import {
  clamp,
  color,
  float,
  length,
  max,
  min,
  mix,
  mx_fractal_noise_float,
  mx_noise_float,
  positionLocal,
  positionWorld,
  sin,
  smoothstep,
  texture,
  uniform,
  uv,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import { configureFontTexture, createRichText, defineFamily, loadFont } from 'lettra/three';
import type { RichSpan, RichTextHandle } from 'lettra/three';
import { BINGEIT_LAKE_NOTE, NoteBlock, SHEET_PLACE, WATER_Z } from './config';
import type { PondWater } from './water';
import type { WindSample } from './beachWind';

export interface SheetHandle {
  root: Group;
  ready: Promise<void>;
  blocks: NoteBlock[];
  setBlocks(next: NoteBlock[]): void;
  setEditing(editing: boolean): void;
  isEditing(): boolean;
  update(
    time: number,
    dt: number,
    reducedMotion: boolean,
    sampleWind?: (x: number, y: number, out: WindSample) => void,
  ): void;
  headOnScreen(camera: Camera, width: number, height: number): { x: number; y: number } | undefined;
  dispose(): void;
}

const SHEET_W = SHEET_PLACE.width;
const SHEET_H = SHEET_PLACE.height;
const INK_COLOR = '#3c2a1a';

const CORNER_LEAVES = [
  { x: -1.52, y: 2.06, angle: 2.45, scale: 0.88, cell: new Vector2(0, 1) },
  { x: 1.62, y: -0.84, angle: -1.3, scale: 0.76, cell: new Vector2(2, 1) },
  { x: 0.28, y: -2.32, angle: 2.6, scale: 0.8, cell: new Vector2(1, 0) },
];

async function loadMsdfTexture(url: string): Promise<Texture> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to fetch font atlas ${url}`);
  const blob = await res.blob();
  const bitmap = await createImageBitmap(blob, {
    premultiplyAlpha: 'none',
    colorSpaceConversion: 'none',
  });
  const tex = new Texture(bitmap);
  tex.needsUpdate = true;
  return configureFontTexture(tex);
}

export function createLakeSheet(
  paperTex: Texture,
  leafAtlas: Texture,
  water: PondWater,
  baseFont: { font: any; map: Texture },
  opts?: { segsX?: number; segsY?: number },
): SheetHandle {
  const root = new Group();
  root.name = 'sheet on lake';
  root.position.set(SHEET_PLACE.x, SHEET_PLACE.y, SHEET_PLACE.z);
  root.rotation.z = SHEET_PLACE.yaw;

  const timeU = uniform(0);
  const editingU = uniform(0);
  const gustU = uniform(0);
  const toLakeU = uniform(new Matrix4());

  // Paper geometry with enough subdivisions for natural wind ripple, cupped curl & water buoyancy
  const paperGeo = new PlaneGeometry(SHEET_W, SHEET_H, opts?.segsX ?? 48, opts?.segsY ?? 64);

  const halfW = SHEET_W / 2;
  const halfH = SHEET_H / 2;

  const computePaperLift = (localXY: any) => {
    // Gentle paper settle & corner curl while resting on the sandy beach
    const waveBob = sin(timeU.mul(1.4).add(localXY.x.mul(0.6)).add(localXY.y.mul(0.5))).mul(0.012);
    const flap = sin(timeU.mul(2.1).add(localXY.x.mul(1.0)).sub(localXY.y.mul(0.7)))
      .mul(float(0.018).add(gustU.mul(0.038)))
      .mul(smoothstep(0, halfW, localXY.x.abs()));
    const cup = localXY.x.div(halfW).pow(2).add(localXY.y.div(halfH).pow(2)).mul(0.085);
    const cornerDist = length(vec2(localXY.x.sub(halfW), localXY.y.sub(halfH)));
    const cornerCurl = smoothstep(1.3, 0, cornerDist).mul(float(0.22).add(gustU.mul(0.14)));
    const windRelax = float(1).sub(editingU.mul(0.6));
    return waveBob.add(flap).add(cup).add(cornerCurl).mul(windRelax);
  };

  const pXY = positionLocal.xy;
  const edgeDistX = float(halfW).sub(pXY.x.abs());
  const edgeDistY = float(halfH).sub(pXY.y.abs());
  const minEdge = min(edgeDistX, edgeDistY);

  // Ragged deckle paper edge via fractal noise
  const edgeNoise = mx_fractal_noise_float(vec3(pXY.mul(3.4), 1.5)).mul(0.11);
  const edgeMask = smoothstep(0.02, 0.085, minEdge.add(edgeNoise));

  // Paper texture + warm cream grain + wet soak darkening around submerged border
  const paperUv = uv();
  const paperCol = texture(paperTex, paperUv).rgb;
  const fiberNoise = mx_noise_float(vec3(pXY.mul(22), 3.1)).mul(0.035);
  const soakBand = float(1).sub(smoothstep(0.05, 0.55, minEdge.add(edgeNoise.mul(1.4))));
  const wetTint = mix(paperCol.mul(color('#fff7e6')).add(fiberNoise), color('#b89b72'), soakBand.mul(0.45));

  // Subtle water caustics dappling onto the soaked paper edge
  const world2D = toLakeU.mul(vec3(pXY, 1)).xy;
  const edgeCaustics = water.caustics(world2D).mul(soakBand).mul(0.18);

  const paperMat = new MeshBasicNodeMaterial({
    side: DoubleSide,
    transparent: true,
    depthWrite: false,
  });
  paperMat.positionNode = positionLocal.add(vec3(0, 0, computePaperLift(pXY)));
  paperMat.colorNode = wetTint.add(edgeCaustics);
  paperMat.opacityNode = edgeMask;
  paperMat.alphaTestNode = float(0.1);

  const paperMesh = new Mesh(paperGeo, paperMat);
  paperMesh.name = 'floating paper sheet';
  paperMesh.renderOrder = 1.5;
  root.add(paperMesh);

  // Soft directional contact shadow cast onto the warm beach sand beneath the paper
  const shadowGeo = new PlaneGeometry(SHEET_W + 0.65, SHEET_H + 0.65, 1, 1);
  const shadowMat = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  const shDistX = float(halfW + 0.08).sub(positionLocal.x.abs());
  const shDistY = float(halfH + 0.08).sub(positionLocal.y.abs());
  const shEdge = min(shDistX, shDistY);
  const shAlpha = smoothstep(-0.32, 0.22, shEdge).mul(0.42);
  shadowMat.colorNode = color('#2e1b0b');
  shadowMat.opacityNode = shAlpha;
  const shadowMesh = new Mesh(shadowGeo, shadowMat);
  shadowMesh.position.set(-0.14, -0.18, -0.02);
  shadowMesh.renderOrder = 0.8;
  root.add(shadowMesh);

  // Resting leaves on the corner of the note
  const leafCellU = uniform(new Vector2(0, 0)).onObjectUpdate(({ object }: any) => object?.userData?.cell ?? new Vector2(0, 0));
  const leafSample = texture(leafAtlas, uv().add(leafCellU).div(vec2(3, 2)));
  const leafMat = new MeshBasicNodeMaterial({ side: DoubleSide, transparent: true, depthWrite: false });
  leafMat.colorNode = leafSample.rgb;
  leafMat.opacityNode = leafSample.a;
  leafMat.alphaTestNode = float(0.45);
  const leafGeo = new PlaneGeometry(0.42, 0.36);

  interface CornerLeafState {
    mesh: Mesh;
    restX: number;
    restY: number;
    restAngle: number;
    scale: number;
    dx: number;
    dy: number;
    vx: number;
    vy: number;
    zLift: number;
    vz: number;
    turn: number;
    spin: number;
    tiltX: number;
    tiltY: number;
    phase: number;
  }

  const cornerLeaves: CornerLeafState[] = [];

  CORNER_LEAVES.forEach((l, idx) => {
    const lm = new Mesh(leafGeo, leafMat);
    lm.userData = { cell: l.cell };
    lm.position.set(l.x, l.y, 0.085);
    lm.rotation.z = l.angle;
    lm.scale.setScalar(l.scale);
    lm.renderOrder = 3.2;
    root.add(lm);
    cornerLeaves.push({
      mesh: lm,
      restX: l.x,
      restY: l.y,
      restAngle: l.angle,
      scale: l.scale,
      dx: 0,
      dy: 0,
      vx: 0,
      vy: 0,
      zLift: 0,
      vz: 0,
      turn: l.angle,
      spin: 0,
      tiltX: 0,
      tiltY: 0,
      phase: idx * 2.1,
    });
  });

  // Load multi-weight serif family for Lettra rich text on the floating note
  const family = defineFamily({
    loaders: {
      font: (url) => (url === '/fonts/roboto-serif-400.json' ? Promise.resolve(baseFont.font) : loadFont(url)),
      texture: (url) => (url === '/fonts/roboto-serif-400.webp' ? Promise.resolve(baseFont.map) : loadMsdfTexture(url)),
    },
    src: [
      { json: '/fonts/roboto-serif-400.json', atlas: '/fonts/roboto-serif-400.webp', weight: 400 },
      { json: '/fonts/roboto-serif-500.json', atlas: '/fonts/roboto-serif-500.webp', weight: 500 },
      { json: '/fonts/roboto-serif-italic-400.json', atlas: '/fonts/roboto-serif-italic-400.webp', weight: 400, style: 'italic' },
      { json: '/fonts/roboto-serif-text-italic-500.json', atlas: '/fonts/roboto-serif-text-italic-500.webp', weight: 500, style: 'italic' },
    ],
  });

  const textContainer = new Group();
  textContainer.name = 'sheet rich text';
  const marginX = 0.42;
  const marginY = 0.46;
  textContainer.position.set(-halfW + marginX, halfH - marginY, 0.035);
  root.add(textContainer);

  const textWidth = SHEET_W - marginX * 2;
  let currentBlocks: NoteBlock[] = structuredClone(BINGEIT_LAKE_NOTE);
  let richHandles: RichTextHandle[] = [];
  let loaded = false;
  let isEdit = false;

  const textWorldToPaper = uniform(new Matrix4());

  const layoutBlocks = () => {
    richHandles.forEach((h) => {
      textContainer.remove(h.group);
      h.dispose();
    });
    richHandles = [];
    if (!loaded) return;

    let yCursor = 0;
    currentBlocks.forEach((block, idx) => {
      const isHeading = block.kind === 'heading';
      const fontSizeScale = isHeading ? 0.285 / 64 : 0.148 / 64;
      const lineH = isHeading ? 64 * 1.14 : 64 * 1.44;

      const spans: RichSpan[] = block.spans.map((s) => ({
        start: s.start,
        end: s.end,
        weight: s.weight ?? 400,
        style: s.italic ? 'italic' : 'normal',
      }));

      const handle = createRichText({
        family,
        text: block.text,
        spans,
        variant: { weight: isHeading ? 500 : 400, style: 'normal' },
        layout: {
          maxWidth: textWidth / fontSizeScale,
          lineHeight: lineH,
          align: 'left',
        },
        geometry: {
          scale: fontSizeScale,
          anchor: 'baseline-left',
        },
        material: {
          fill: isHeading ? '#2b1b0e' : INK_COLOR,
          opacity: 0.94,
        },
      });

      const baselineOffset = handle.layout.metrics.baseline * fontSizeScale;
      handle.group.position.set(0, -yCursor - baselineOffset, 0);
      handle.group.traverse((obj: any) => {
        if (obj instanceof Mesh) {
          obj.renderOrder = 2.4;
          const m = obj.material as MeshBasicNodeMaterial;
          // Lift ink glyphs right along the paper displacement surface and bypass depth test against waving triangles
          const pInPaper = (textWorldToPaper.mul(vec4(positionLocal, 1)) as any).xy;
          m.positionNode = positionLocal.add(vec3(0, 0, computePaperLift(pInPaper).add(0.014)));
          m.depthTest = false;
          m.depthWrite = false;
          m.needsUpdate = true;
        }
      });

      textContainer.add(handle.group);
      richHandles.push(handle);

      const blockHeight = handle.layout.metrics.lineCount * lineH * fontSizeScale;
      yCursor += blockHeight + (isHeading ? 0.15 : idx < currentBlocks.length - 1 ? 0.135 : 0);
    });
  };

  const ready = family.loadAll().then(() => {
    loaded = true;
    layoutBlocks();
  });

  const headWorld = new Vector3();
  const _cornerWorld = new Vector3();
  const _cornerWind: WindSample = { fx: 0, fy: 0, lift: 0, swirl: 0 };

  return {
    root,
    ready,
    get blocks() {
      return currentBlocks;
    },
    setBlocks(next: NoteBlock[]) {
      currentBlocks = structuredClone(next);
      layoutBlocks();
    },
    setEditing(ed: boolean) {
      isEdit = ed;
      editingU.value = ed ? 1 : 0;
    },
    isEditing() {
      return isEdit;
    },
    update(
      time: number,
      dt: number,
      reducedMotion: boolean,
      sampleWind?: (x: number, y: number, out: WindSample) => void,
    ) {
      timeU.value = reducedMotion ? 0 : time;
      root.updateMatrixWorld(true);
      toLakeU.value.copy(root.matrixWorld);
      textContainer.updateMatrixWorld(true);
      textWorldToPaper.value.copy(root.matrixWorld).invert().multiply(textContainer.matrixWorld);

      let maxPaperGust = 0;
      if (sampleWind && !reducedMotion) {
        sampleWind(SHEET_PLACE.x, SHEET_PLACE.y, _cornerWind);
        maxPaperGust = Math.min(_cornerWind.lift, 1.8);
        for (const cl of cornerLeaves) {
          _cornerWorld.set(cl.restX + cl.dx, cl.restY + cl.dy, 0).applyMatrix4(root.matrixWorld);
          sampleWind(_cornerWorld.x, _cornerWorld.y, _cornerWind);

          // Rotate world wind into sheet-local axes cleanly
          const cosY = Math.cos(SHEET_PLACE.yaw);
          const sinY = Math.sin(SHEET_PLACE.yaw);
          const lfx = _cornerWind.fx * cosY + _cornerWind.fy * sinY;
          const lfy = -_cornerWind.fx * sinY + _cornerWind.fy * cosY;

          cl.vx += (lfx * 1.15 - cl.dx * 16.0) * dt;
          cl.vy += (lfy * 1.15 - cl.dy * 16.0) * dt;
          cl.vx *= Math.exp(-dt * 4.5);
          cl.vy *= Math.exp(-dt * 4.5);
          cl.dx = Math.max(-0.55, Math.min(0.55, cl.dx + cl.vx * dt));
          cl.dy = Math.max(-0.55, Math.min(0.55, cl.dy + cl.vy * dt));

          cl.vz += (_cornerWind.lift * 2.8 - 5.2 * cl.zLift - cl.vz * 3.8) * dt;
          cl.zLift = Math.max(0, Math.min(0.35, cl.zLift + cl.vz * dt));
          cl.spin += (_cornerWind.swirl * 3.2 - (cl.turn - cl.restAngle) * 14.0 - cl.spin * 4.6) * dt;
          cl.turn += cl.spin * dt;

          const activeAir = cl.zLift > 0.015;
          const tx = activeAir ? Math.sin(time * 9 + cl.phase) * 0.35 : 0;
          const ty = activeAir ? Math.cos(time * 7.8 + cl.phase) * 0.32 : 0;
          cl.tiltX += (tx - cl.tiltX) * Math.min(1, dt * 10);
          cl.tiltY += (ty - cl.tiltY) * Math.min(1, dt * 10);

          cl.mesh.position.set(cl.restX + cl.dx, cl.restY + cl.dy, 0.085 + cl.zLift);
          cl.mesh.rotation.set(cl.tiltX, cl.tiltY, cl.turn);
          cl.mesh.scale.setScalar(cl.scale * (1 + cl.zLift * 0.14));
          maxPaperGust = Math.max(maxPaperGust, Math.min(_cornerWind.lift, 1.8));
        }
      }
      gustU.value += (maxPaperGust - gustU.value) * Math.min(1, dt * 6);
    },
    headOnScreen(camera: Camera, width: number, height: number) {
      if (width <= 0 || height <= 0) return undefined;
      root.updateMatrixWorld(true);
      headWorld.set(0, halfH, 0.1).applyMatrix4(root.matrixWorld).project(camera);
      if (headWorld.z > 1 || headWorld.z < -1) return undefined;
      return {
        x: ((headWorld.x + 1) * width) / 2,
        y: ((1 - headWorld.y) * height) / 2,
      };
    },
    dispose() {
      richHandles.forEach((h) => h.dispose());
      family.dispose();
      paperGeo.dispose();
      paperMat.dispose();
      shadowGeo.dispose();
      shadowMat.dispose();
      leafGeo.dispose();
      leafMat.dispose();
    },
  };
}

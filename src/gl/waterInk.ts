import {
  ClampToEdgeWrapping,
  Color,
  HalfFloatType,
  LinearFilter,
  Mesh,
  MeshBasicNodeMaterial,
  NodeMaterial,
  OrthographicCamera,
  PlaneGeometry,
  QuadMesh,
  RenderTarget,
  Scene,
  Texture,
  Vector2,
  Vector3,
  WebGPURenderer,
} from 'three/webgpu';
import {
  clamp,
  color,
  dot,
  exp,
  float,
  fwidth,
  length,
  max,
  min,
  mix,
  pow,
  smoothstep,
  texture,
  uniform,
  uv,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import { createText, parseFont } from 'lettra/three';
import { INK_CONFIG, WATER_CONFIG, WATER_SCALE, WATER_Z } from './config';
import type { PondWater } from './water';

export interface WaterInk {
  root: Mesh;
  moveTo(x: number, y: number): void;
  moveFinger(x: number, y: number): void;
  liftFinger(): void;
  advance(dt: number, elapsed: number): void;
  render(renderer: WebGPURenderer): void;
  dispose(): void;
}

export function createWaterInk(
  fontJson: Parameters<typeof parseFont>[0],
  fontMap: Texture,
  water: PondWater,
  lines: string[],
  widths: number[],
  gap: number,
  opts?: { density?: number; maxSize?: number },
): WaterInk {
  const parsed = parseFont(fontJson);
  const cfg = INK_CONFIG;
  const textGroup = new Scene();
  const textHandles: Array<ReturnType<typeof createText>> = [];
  const maxWidth = Math.max(...widths);

  lines.forEach((line, i) => {
    const h = createText({
      font: parsed,
      map: fontMap,
      text: line,
      material: { fill: '#ffffff', opacity: 1 },
    });
    const baseWidth = Math.max(h.layout.width / Math.max(h.layout.metrics.fontSize, 1), 0.01);
    h.mesh.scale.setScalar(widths[i] / baseWidth);
    h.mesh.position.set(
      (widths[i] - maxWidth) / 2,
      ((lines.length - 1) / 2 - i) * gap,
      0,
    );
    (h.mesh.material as any).alphaTest = 0;
    textHandles.push(h);
    textGroup.add(h.mesh);
  });

  // Compute bounding extent of the underwater ink area
  textGroup.updateMatrixWorld(true);
  const halfW = maxWidth * 0.55 + 2.2;
  const halfH = (lines.length * gap) * 0.55 + 2.2;
  const extent = new Vector2(halfW * 2, halfH * 2);
  const center = new Vector2(0, 0);

  const density = opts?.density ?? 96;
  const maxSize = opts?.maxSize ?? 1024;
  const texW = Math.min(maxSize, Math.round(extent.x * density));
  const texH = Math.min(maxSize, Math.round(extent.y * density));

  const makeRT = () =>
    new RenderTarget(texW, texH, {
      type: HalfFloatType,
      minFilter: LinearFilter,
      magFilter: LinearFilter,
      wrapS: ClampToEdgeWrapping,
      wrapT: ClampToEdgeWrapping,
      depthBuffer: false,
      generateMipmaps: false,
    });

  const stampRT = makeRT();
  const pingPong = [makeRT(), makeRT()];
  let readIdx = 0;
  let stamped = false;

  const stampCam = new OrthographicCamera(-extent.x / 2, extent.x / 2, extent.y / 2, -extent.y / 2, -10, 10);
  stampCam.position.set(0, 0, 5);

  const worldCenterU = uniform(center.clone());
  const dtU = uniform(0);
  const timeU = uniform(0);
  const initBlendU = uniform(1);
  const prevFingerU = uniform(new Vector2(1e4, 1e4));
  const curFingerU = uniform(new Vector2(1e4, 1e4));
  const fingerVelU = uniform(new Vector2(0, 0));
  const fingerOnU = uniform(0);

  const extentVec = vec2(extent.x, extent.y);
  const borderFade = (coord: any) => {
    const b = min(coord, vec2(1).sub(coord)).mul(extentVec);
    return min(b.x, b.y);
  };

  const prevTexNode = texture(pingPong[0].texture);
  const stampTexNode = texture(stampRT.texture);
  const uvNode = uv();

  const worldXY = worldCenterU.add(uvNode.sub(0.5).mul(extentVec));
  const stirAmount = prevTexNode.sample(uvNode).g;

  // Segment distance from pointer sweep in world space
  const pa = worldXY.sub(prevFingerU);
  const ba = curFingerU.sub(prevFingerU);
  const segT = clamp(dot(pa, ba).div(max(dot(ba, ba), 1e-8)), 0, 1);
  const dist = length(pa.sub(ba.mul(segT))).div(cfg.sim.dragRadius);
  const drag = exp(dist.mul(dist).mul(-2)).mul(fingerOnU);

  const toLake = (p: any) => vec2(p.x, p.y.negate()).mul(WATER_SCALE);
  const wSlope = water.slope(toLake(worldXY));
  const nFlow = texture(water.noise, worldXY.mul(0.12).add(timeU.mul(vec2(0.03, 0.02)))).rg.sub(0.5);
  const flow = fingerVelU
    .mul(drag)
    .sub(vec2(wSlope.x, wSlope.y.negate()).mul(cfg.sim.slosh))
    .add(nFlow.mul(stirAmount.mul(cfg.sim.swirl * 2)));

  const advUv = uvNode.sub(flow.mul(dtU).div(extentVec));
  const spreadPx = stirAmount.mul(cfg.sim.spread).add(1);
  const dx = vec2(spreadPx.div(texW), 0);
  const dy = vec2(0, spreadPx.div(texH));

  const cSample = prevTexNode.sample(advUv);
  const blurSample = prevTexNode
    .sample(advUv.add(dx))
    .add(prevTexNode.sample(advUv.sub(dx)))
    .add(prevTexNode.sample(advUv.add(dy)))
    .add(prevTexNode.sample(advUv.sub(dy)))
    .mul(0.25);
  const mixedPrev = mix(cSample, blurSample, stirAmount.mul(0.35));

  const dragStir = drag.mul(min(length(fingerVelU).mul(0.4), 1)).add(length(wSlope).mul(cfg.sim.rippleStir));
  const nextStir = clamp(max(mixedPrev.g.mul(exp(dtU.mul(-cfg.sim.settle))), dragStir), 0, 1);
  const calm = float(1).sub(nextStir);
  const heal = float(1).sub(exp(dtU.mul(-cfg.sim.restore).mul(calm).mul(calm)));
  const stampSample = stampTexNode.sample(vec2(uvNode.x, float(1).sub(uvNode.y))).r;
  const nextInk = clamp(mix(mixedPrev.r, stampSample, max(heal, initBlendU)), 0, 1).mul(
    smoothstep(0, 0.05, borderFade(uvNode)),
  );

  const simMat = new NodeMaterial();
  simMat.fragmentNode = vec4(nextInk, nextStir, float(0), float(1));
  simMat.depthTest = false;
  simMat.depthWrite = false;
  const simQuad = new QuadMesh(simMat);

  // Display material beneath water surface
  const displayTexNode = texture(pingPong[0].texture);
  const dispWorldXY = worldCenterU.add(uvNode.sub(0.5).mul(extentVec));
  const dispLakeXY = toLake(dispWorldXY);
  const depthScale = float(cfg.underwater.depth + 0.5);
  const bendVec = water.bend(dispLakeXY, { drift: float(cfg.words.drift), touch: float(cfg.words.touch) }).mul(depthScale);
  const clampedBend = bendVec.div(length(bendVec).div(depthScale.mul(cfg.words.maxBend)).add(1));
  const samp = displayTexNode.sample(uvNode.sub(clampedBend.div(extentVec)));

  const aa = max(fwidth(samp.r).mul(0.75), 1e-4);
  const crisp = smoothstep(float(0.5).sub(aa), float(0.5).add(aa), samp.r);
  const soft = smoothstep(0.02, 0.85, samp.r);
  const inkAlpha = mix(crisp, soft, smoothstep(0, 0.35, samp.g));

  const wPaint = water.paint(dispLakeXY);
  const waterBody = wPaint.body;
  const bodyNorm = waterBody.div(max(max(waterBody.r, waterBody.g), waterBody.b).max(1e-4)).max(0.001);
  const tintedInk = color(cfg.words.color).mul(pow(bodyNorm, float(cfg.underwater.absorb * cfg.underwater.depth * 2)));
  const caustics = water.caustics(dispWorldXY.sub(clampedBend).sub(vec2(WATER_CONFIG.depth.shadowX, WATER_CONFIG.depth.shadowY).mul(cfg.underwater.depth * 2)));
  let finalCol: any = mix(tintedInk.mul(caustics.mul(cfg.underwater.caustics * 1.6).add(1)), waterBody, cfg.underwater.depth * cfg.underwater.murk);
  for (const { tint, mask } of wPaint.layers) {
    finalCol = mix(finalCol, tint, mask.mul(cfg.underwater.surface));
  }

  const dispMat = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  dispMat.colorNode = finalCol;
  dispMat.opacityNode = inkAlpha.mul(smoothstep(0, 1, borderFade(uvNode)));

  const dispGeo = new PlaneGeometry(extent.x, extent.y);
  const dispMesh = new Mesh(dispGeo, dispMat);
  dispMesh.name = 'water ink text';
  dispMesh.position.set(center.x, center.y, WATER_Z + 0.008);
  dispMesh.renderOrder = -0.75;

  const prevF = new Vector2();
  const curF = new Vector2();
  let pointerOn = false;
  let accDt = 0;
  const clearColorTmp = new Color();

  return {
    root: dispMesh,
    moveTo(x: number, y: number) {
      center.set(x, y);
      worldCenterU.value.set(x, y);
      dispMesh.position.x = x;
      dispMesh.position.y = y;
    },
    moveFinger(x: number, y: number) {
      if (!pointerOn) prevF.set(x, y);
      curF.set(x, y);
      pointerOn = true;
    },
    liftFinger() {
      pointerOn = false;
    },
    advance(dt: number, elapsed: number) {
      accDt += dt;
      timeU.value = elapsed;
    },
    render(renderer: WebGPURenderer) {
      const prevRT = renderer.getRenderTarget();
      let passes = 1;
      if (!stamped) {
        renderer.getClearColor(clearColorTmp);
        const prevAlpha = renderer.getClearAlpha();
        renderer.setRenderTarget(stampRT);
        renderer.setClearColor(0x000000, 0);
        renderer.clear();
        renderer.render(textGroup, stampCam);
        renderer.setClearColor(clearColorTmp, prevAlpha);
        stamped = true;
        passes = 2;
      } else if (accDt <= 0) {
        return;
      }

      const step = Math.min(accDt, 0.05);
      accDt = 0;
      dtU.value = step;

      const moved = pointerOn && !curF.equals(prevF);
      fingerOnU.value = moved ? 1 : 0;
      prevFingerU.value.copy(prevF);
      curFingerU.value.copy(curF);
      if (moved && step > 0) {
        fingerVelU.value.subVectors(curF, prevF).divideScalar(step).clampLength(0, cfg.sim.maxDrag);
      } else {
        fingerVelU.value.set(0, 0);
      }
      prevF.copy(curF);

      for (let p = 0; p < passes; p++) {
        prevTexNode.value = pingPong[readIdx].texture;
        readIdx = 1 - readIdx;
        renderer.setRenderTarget(pingPong[readIdx]);
        simQuad.render(renderer);
      }
      initBlendU.value = 0;
      displayTexNode.value = pingPong[readIdx].texture;
      renderer.setRenderTarget(prevRT);
    },
    dispose() {
      stampRT.dispose();
      pingPong.forEach((rt) => rt.dispose());
      simMat.dispose();
      dispMat.dispose();
      dispGeo.dispose();
      textHandles.forEach((h) => h.dispose({ map: false }));
    },
  };
}

import {
  ClampToEdgeWrapping,
  Color,
  Group,
  HalfFloatType,
  LinearFilter,
  Mesh,
  MeshBasicNodeMaterial,
  NodeMaterial,
  PlaneGeometry,
  QuadMesh,
  RenderTarget,
  RepeatWrapping,
  Texture,
  Vector2,
  Vector4,
  WebGPURenderer,
} from 'three/webgpu';
import {
  Fn,
  If,
  abs,
  clamp,
  color,
  cos,
  dot,
  exp,
  float,
  floor,
  fwidth,
  length,
  max,
  min,
  mix,
  positionLocal,
  positionWorld,
  select,
  sin,
  smoothstep,
  sqrt,
  texture,
  uniform,
  uv,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import { WATER_CONFIG, WATER_SCALE, WATER_Z } from './config';

// Bicubic B-spline texture sampling in TSL for silky smooth wave slope & height interpolation
function sampleBicubic(texNode: ReturnType<typeof texture>, coord: any, res: number) {
  const fRes = float(res);
  const p: any = coord.mul(fRes).sub(0.5);
  const f: any = floor(p);
  const t: any = p.sub(f);
  const t2: any = t.mul(t);
  const t3: any = t2.mul(t);

  const w0: any = float(1).sub(t).pow(3).div(6);
  const w1: any = t3.mul(3).sub(t2.mul(6)).add(4).div(6);
  const w2: any = t3.mul(-3).add(t2.mul(3)).add(t.mul(3)).add(1).div(6);
  const w3: any = t3.div(6);

  const s0: any = w0.add(w1);
  const s1: any = w2.add(w3);

  const x0: any = f.sub(0.5).add(w1.div(s0)).div(fRes);
  const x1: any = f.add(1.5).add(w3.div(s1)).div(fRes);

  const sampleRow = (yCoord: any) =>
    (texNode.sample(vec2(x0.x, yCoord)) as any).mul(s0.x).add((texNode.sample(vec2(x1.x, yCoord)) as any).mul(s1.x));

  return sampleRow(x0.y).mul(s0.y).add(sampleRow(x1.y).mul(s1.y));
}

export interface RippleSim {
  surface: Texture;
  resolution: number;
  moveFinger(x: number, y: number): void;
  liftFinger(): void;
  swim(idx: number, x: number, y: number, strength: number, radius: number, dx?: number, dy?: number): void;
  drop(x: number, y: number, strength?: number, opts?: { rebound?: boolean }): void;
  land(x: number, y: number, strength: number, radius: number): void;
  advance(dt: number, slowFactor?: number): void;
  render(renderer: WebGPURenderer): void;
  dispose(): void;
}

export function createRippleSim(
  resolution = 512,
  maxSwimmers = 8,
  overrides?: { waveSpeed?: number; damping?: number },
): RippleSim {
  const cfg = WATER_CONFIG.ripples;
  const makeTarget = () =>
    new RenderTarget(resolution, resolution, {
      type: HalfFloatType,
      minFilter: LinearFilter,
      magFilter: LinearFilter,
      wrapS: ClampToEdgeWrapping,
      wrapT: ClampToEdgeWrapping,
      depthBuffer: false,
      generateMipmaps: false,
    });

  const pingPong = [makeTarget(), makeTarget()];
  let readIdx = 0;
  let initialized = false;
  let acc = 0;
  let paceScale = 1;
  const fixedStep = 1 / 60;
  const invRes = 1 / resolution;

  const fingerA = uniform(new Vector2(0, 0));
  const fingerB = uniform(new Vector2(0, 0));
  const fingerStrengthU = uniform(0);
  const fingerRadiusU = uniform(cfg.fingerRadius / cfg.domain);

  const drops = Array.from({ length: 4 }, () => uniform(new Vector4(0, 0, 0, 1)));
  const swimmerSegs = Array.from({ length: maxSwimmers }, () => uniform(new Vector4(0, 0, 0, 0)));
  const swimmerParams = Array.from({ length: maxSwimmers }, () => uniform(new Vector2(0, 1)));

  const speedU = uniform(0.5);
  const dampingU = uniform(overrides?.damping ?? cfg.damping);
  const dropRingsU = uniform(cfg.dropRings);
  const readTexU = texture(pingPong[0].texture);

  const uvNode = uv();
  const cur = readTexU.sample(uvNode);
  const tap = (ox: number, oy: number) => readTexU.sample(uvNode.add(vec2(ox * invRes, oy * invRes))).r;

  const axial = tap(1, 0).add(tap(-1, 0)).add(tap(0, 1)).add(tap(0, -1));
  const diag = tap(1, 1).add(tap(-1, 1)).add(tap(1, -1)).add(tap(-1, -1));
  const laplacian = axial.mul(4).add(diag).sub(cur.r.mul(20)).div(6);

  const borderDist = min(uvNode, vec2(1).sub(uvNode));
  const borderFade = smoothstep(0, 0.06, min(borderDist.x, borderDist.y));
  let nextH: any = cur.r.mul(2).sub(cur.g).add(laplacian.mul(speedU)).mul(mix(0.8, 1, borderFade).mul(dampingU));

  const capsule = (a: any, b: any, r: any) => {
    const pa = uvNode.sub(a);
    const ba = b.sub(a);
    const h = clamp(dot(pa, ba).div(max(dot(ba, ba), 1e-10)), 0, 1);
    const d = length(pa.sub(ba.mul(h))).div(max(r, 3 * invRes));
    const d2 = d.mul(d);
    return exp(d2.mul(-2)).sub(exp(d2.mul(-0.5)).mul(0.25));
  };

  nextH = nextH.sub(fingerStrengthU.mul(capsule(fingerA, fingerB, fingerRadiusU)));

  for (let i = 0; i < maxSwimmers; i++) {
    nextH = nextH.sub(swimmerParams[i].x.mul(capsule(swimmerSegs[i].xy, swimmerSegs[i].zw, swimmerParams[i].y)));
  }

  for (const d of drops) {
    const dist = length(uvNode.sub(d.xy)).div(max(d.w, 3 * invRes));
    const env = dist.div(max(dropRingsU, 0.5));
    nextH = nextH.sub(d.z.mul(cos(dist.mul(Math.PI))).mul(exp(env.mul(env).negate())));
  }

  const simMat = new NodeMaterial();
  simMat.fragmentNode = vec4(nextH, cur.r, float(0), float(1));
  simMat.depthTest = false;
  simMat.depthWrite = false;
  const simQuad = new QuadMesh(simMat);

  // Surface normal + curvature pass
  const surfaceTarget = makeTarget();
  const heightTexU = texture(pingPong[0].texture);
  const hTap = (ox: number, oy: number) => heightTexU.sample(uvNode.add(vec2(ox * invRes * 2, oy * invRes * 2))).r;
  const hL = hTap(-1, 0);
  const hR = hTap(1, 0);
  const hD = hTap(0, -1);
  const hU = hTap(0, 1);
  const hC = heightTexU.sample(uvNode).r;
  const hDiag = hTap(1, 1).add(hTap(-1, 1)).add(hTap(1, -1)).add(hTap(-1, -1));
  const curve = hC.sub(hL.add(hR).add(hD).add(hU).mul(4).add(hDiag).div(20));

  const hXX = hTap(2, 0).add(hTap(-2, 0)).sub(hC.mul(2)).div(4);
  const hYY = hTap(0, 2).add(hTap(0, -2)).sub(hC.mul(2)).div(4);
  const hXY = hTap(1, 1).sub(hTap(-1, 1)).sub(hTap(1, -1)).add(hTap(-1, -1)).div(4);
  const diff = hXX.sub(hYY).div(2);
  const focus = abs(hXX.add(hYY).div(2)).add(sqrt(diff.mul(diff).add(hXY.mul(hXY))));

  const surfMat = new NodeMaterial();
  surfMat.fragmentNode = vec4(hR.sub(hL), hU.sub(hD), curve, focus);
  surfMat.depthTest = false;
  surfMat.depthWrite = false;
  const surfQuad = new QuadMesh(surfMat);

  const prevFingerWorld = new Vector2();
  const curFingerWorld = new Vector2();
  const fingerUV0 = new Vector2();
  const fingerUV1 = new Vector2();
  let fingerActive = false;
  let fingerMoved = false;
  let smoothFingerSpeed = 0;

  const swimmers = Array.from({ length: maxSwimmers }, () => ({
    from: new Vector2(),
    to: new Vector2(),
    strength: 0,
    radius: 0,
    body: new Vector2(),
    placed: false,
  }));
  const tmpA = new Vector2();
  const tmpB = new Vector2();

  interface QueuedDrop {
    x: number;
    y: number;
    strength: number;
    radius: number;
    wait: number;
  }
  const dropQueue: QueuedDrop[] = [];

  // Map world XY coordinates into lake simulation UV matching paintWater(toLake(worldXY))
  const toSimUV = (wx: number, wy: number, out: Vector2) =>
    out.set((wx * WATER_SCALE) / cfg.domain + 0.5, (-wy * WATER_SCALE) / cfg.domain + 0.5);

  const stepSim = (renderer: WebGPURenderer, substeps: number, fStr: number, frameDrops: Array<Vector4 | undefined>) => {
    const prevTarget = renderer.getRenderTarget();
    for (let i = 0; i < substeps; i++) {
      fingerA.value.lerpVectors(fingerUV0, fingerUV1, i / substeps);
      fingerB.value.lerpVectors(fingerUV0, fingerUV1, (i + 1) / substeps);
      fingerStrengthU.value = fStr / substeps;

      for (let d = 0; d < 4; d++) {
        const dropVal = i === 0 ? frameDrops[d] : undefined;
        if (dropVal) drops[d].value.copy(dropVal);
        else drops[d].value.set(0, 0, 0, 1);
      }

      for (let s = 0; s < maxSwimmers; s++) {
        const sw = swimmers[s];
        tmpA.lerpVectors(sw.from, sw.to, i / substeps).sub(sw.body);
        tmpB.lerpVectors(sw.from, sw.to, (i + 1) / substeps).add(sw.body);
        toSimUV(tmpA.x, tmpA.y, tmpA);
        toSimUV(tmpB.x, tmpB.y, tmpB);
        swimmerSegs[s].value.set(tmpA.x, tmpA.y, tmpB.x, tmpB.y);
        swimmerParams[s].value.set(sw.strength / substeps, sw.radius / cfg.domain);
      }

      readTexU.value = pingPong[readIdx].texture;
      readIdx = 1 - readIdx;
      renderer.setRenderTarget(pingPong[readIdx]);
      simQuad.render(renderer);
    }
    heightTexU.value = pingPong[readIdx].texture;
    renderer.setRenderTarget(surfaceTarget);
    surfQuad.render(renderer);
    renderer.setRenderTarget(prevTarget);
  };

  return {
    surface: surfaceTarget.texture,
    resolution,
    moveFinger(x: number, y: number) {
      if (!fingerActive) prevFingerWorld.set(x, y);
      curFingerWorld.set(x, y);
      fingerActive = true;
      fingerMoved = true;
    },
    liftFinger() {
      fingerActive = false;
      smoothFingerSpeed = 0;
    },
    swim(idx: number, x: number, y: number, strength: number, radius: number, dx = 0, dy = 0) {
      const sw = swimmers[idx];
      if (!sw) return;
      sw.body.set(dx, dy);
      if (!sw.placed || strength === 0) sw.from.set(x, y);
      sw.to.set(x, y);
      sw.strength = strength;
      sw.radius = radius;
      sw.placed = strength !== 0;
    },
    drop(x: number, y: number, strength = 1, { rebound = true } = {}) {
      if (dropQueue.length < 8) dropQueue.push({ x, y, strength, radius: 0, wait: 0 });
      if (rebound && cfg.dropRebound > 0 && dropQueue.length < 8) {
        dropQueue.push({
          x,
          y,
          strength: strength * cfg.dropRebound,
          radius: 0,
          wait: cfg.dropReboundDelay,
        });
      }
    },
    land(x: number, y: number, strength: number, radius: number) {
      if (dropQueue.length < 8) dropQueue.push({ x, y, strength, radius, wait: 0 });
    },
    advance(dt: number, slow = 1) {
      paceScale = slow;
      acc = Math.min(acc + (slow > 0 ? dt / slow : 0), 4 * fixedStep);
    },
    render(renderer: WebGPURenderer) {
      if (!initialized) {
        initialized = true;
        stepSim(renderer, 1, 0, []);
        stepSim(renderer, 1, 0, []);
        return;
      }
      const steps = Math.floor(acc / fixedStep);
      if (steps === 0) return;
      acc -= steps * fixedStep;

      const spd = (overrides?.waveSpeed ?? cfg.speed) * paceScale;
      const damp = overrides?.damping ?? cfg.damping;
      const substeps = Math.max(1, Math.ceil(spd));
      speedU.value = 0.5 * Math.pow(Math.min(spd / substeps, 1), 2);
      dampingU.value = Math.pow(damp, paceScale / substeps);

      const frameDrops: Array<Vector4 | undefined> = [];
      for (let i = dropQueue.length - 1; i >= 0; i--) {
        const d = dropQueue[i];
        d.wait -= steps * fixedStep * paceScale;
        if (d.wait > 0 || frameDrops.length >= 4) continue;
        toSimUV(d.x, d.y, tmpA);
        const rad = (d.radius || cfg.dropRadius) / cfg.domain;
        frameDrops.push(new Vector4(tmpA.x, tmpA.y, cfg.dropStrength * d.strength, rad));
        dropQueue.splice(i, 1);
      }

      const span = steps * fixedStep;
      const dist = fingerActive && fingerMoved ? prevFingerWorld.distanceTo(curFingerWorld) : 0;
      smoothFingerSpeed += (dist / span - smoothFingerSpeed) * (1 - Math.exp(-span / 0.08));
      const norm = clampScalar((smoothFingerSpeed - cfg.fingerSlow) / Math.max(cfg.fingerFast - cfg.fingerSlow, 0.001), 0, 1);
      const strength = fingerActive && fingerMoved ? cfg.fingerStrength * norm * norm * (3 - 2 * norm) : 0;

      toSimUV(prevFingerWorld.x, prevFingerWorld.y, fingerUV0);
      toSimUV(curFingerWorld.x, curFingerWorld.y, fingerUV1);
      stepSim(renderer, steps * substeps, strength, frameDrops);
      prevFingerWorld.copy(curFingerWorld);
      fingerMoved = false;
      for (const sw of swimmers) sw.from.copy(sw.to);
    },
    dispose() {
      pingPong.forEach((rt) => rt.dispose());
      surfaceTarget.dispose();
      simMat.dispose();
      surfMat.dispose();
    },
  };
}

function clampScalar(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

export interface PondWater {
  root: Group;
  noise: Texture;
  voronoi: Texture;
  sim: RippleSim;
  ready: Promise<void>;
  ripple(x: number, y: number, strength?: number): void;
  land(x: number, y: number, strength: number, radius: number): void;
  moveFinger(x: number, y: number): void;
  liftFinger(): void;
  swim(idx: number, x: number, y: number, strength: number, radius: number, dx?: number, dy?: number): void;
  advance(dt: number): void;
  render(renderer: WebGPURenderer): void;
  update(time: number, dt: number): void;
  setOpacity(v: number): void;
  beneath(lakeXY: any, opts: { drift: any; touch: any }): { shift: any; caustics: any; wave: any };
  bend(lakeXY: any, opts: { drift: any; touch: any }): any;
  slope(lakeXY: any): any;
  caustics(lakeXY: any): any;
  paint(lakeXY: any): { body: any; opacity: any; light: any; layers: Array<{ tint: any; mask: any }> };
  dispose(): void;
}

function prepTileTexture(tex: Texture, flipY = true): Texture {
  tex.wrapS = tex.wrapT = RepeatWrapping;
  tex.magFilter = LinearFilter;
  tex.minFilter = LinearFilter;
  tex.generateMipmaps = true;
  tex.flipY = flipY;
  return tex;
}

function aaStep(edge: number | any, x: any) {
  const e = typeof edge === 'number' ? float(edge) : edge;
  const w = max(fwidth(x), 1e-4).mul(0.75);
  return smoothstep(e.sub(w), e.add(w), x);
}

export async function createPondWater(
  voronoiTex: Texture,
  noiseTex: Texture,
  shore?: { texture: Texture; origin: { x: number; y: number }; size: { x: number; y: number }; reach: number },
  simResolution = 512,
): Promise<PondWater> {
  const cfg = WATER_CONFIG;
  const sim = createRippleSim(simResolution, 8);
  const voronoi = prepTileTexture(voronoiTex.clone(), true);
  const noise = prepTileTexture(noiseTex.clone(), false);
  voronoi.needsUpdate = true;
  noise.needsUpdate = true;

  const timeU = uniform(0);
  const opacityU = uniform(1);
  const surfTexNode = texture(sim.surface);

  const lightRad = (cfg.light.angle * Math.PI) / 180;
  const lightDir = vec2(Math.cos(lightRad), Math.sin(lightRad));
  const lightPerp = vec2(-Math.sin(lightRad), Math.cos(lightRad));

  const sampleVoronoi = (coord: any) => texture(voronoi, coord.div(6.5)).r;
  const ringBand = (radius: number, val: any) => float(1).sub(smoothstep(radius - 0.02, radius + 0.02, val));

  const samplePalette = (key: keyof typeof cfg.palette, lightVal: any) => {
    const p = cfg.palette[key];
    const shade = color(p.shade);
    const mid = color(p.mid);
    const sun = color(p.sun);
    const midL = float(cfg.light.midLight);
    return select(
      lightVal.lessThan(midL),
      mix(shade, mid, lightVal.div(midL)),
      mix(mid, sun, lightVal.sub(midL).div(float(1).sub(midL))),
    );
  };

  const sampleSurface = (lakeXY: any) => {
    const p = lakeXY.mul(cfg.motion.scale);
    const wp = p.mul(cfg.motion.waveScale);
    const n1 = texture(noise, wp.mul(0.11).add(timeU.mul(vec2(0.013, 0.008)))).rgb;
    const n2 = texture(noise, wp.mul(vec2(-0.083, 0.091)).add(timeU.mul(vec2(-0.006, 0.012)))).rgb;

    const simUV = lakeXY.div(cfg.ripples.domain).add(0.5);
    const s = sampleBicubic(surfTexNode, simUV, sim.resolution);
    const slp = s.xy;
    const curve = s.z;
    const focus = s.w.mul(cfg.ripples.refraction).mul(sim.resolution).div(cfg.ripples.domain * cfg.motion.scale);
    const touch = slp.mul(cfg.ripples.refraction).mul(float(4).div(max(focus, 4)));

    return {
      p,
      slope: slp,
      focus: n1.z.add(n2.z).sub(1),
      ambient: n1.xy.add(n2.yx).sub(1).mul(cfg.motion.waveAmp),
      touch,
      wave: curve.mul(4).add(dot(slp, lightDir.negate()).mul(cfg.ripples.ringLight)),
    };
  };

  const bend = (lakeXY: any, opts: { drift: any; touch: any }) => {
    const s = sampleSurface(lakeXY);
    const r = s.ambient.mul(opts.drift).add(s.touch.mul(opts.touch)).div(-cfg.motion.scale * WATER_SCALE);
    return vec2(r.x, r.y.negate());
  };

  const causticsFn = (lakeXY: any) => {
    const s = sampleSurface(lakeXY);
    const pos = s.p.add(s.ambient.add(s.touch).mul(2)).mul(1.7);
    const v = sampleVoronoi(pos).sub(texture(voronoi, pos.div(6.5)).level(float(3)).r);
    return aaStep(float(0.02).sub(s.focus.mul(0.01)), v);
  };

  const beneath = (lakeXY: any, opts: { drift: any; touch: any }) => {
    const s = sampleSurface(lakeXY);
    const shift = bend(lakeXY, opts);
    return {
      shift,
      caustics: causticsFn(lakeXY.sub(shift)),
      wave: s.wave,
    };
  };

  const toLake = (worldXY: any) => vec2(worldXY.x, worldXY.y.negate()).mul(WATER_SCALE);

  const paintWater = (lakeXY: any) => {
    const s = sampleSurface(lakeXY);
    const disp = s.ambient.add(s.touch);
    const g = s.p.add(disp);
    const x = s.p.add(disp.mul(cfg.motion.causticWobble + 1));

    const vBase = sampleVoronoi(x);
    const vBump = sampleVoronoi(x.mul(cfg.rosettes.bumpFreq).add(vec2(3.7, 1.3)));
    const ros = float(cfg.rosettes.radius).sub(vBase).add(float(0.25).sub(vBump).mul(cfg.rosettes.bumpDepth));
    const vBlur = texture(voronoi, x.div(6.5)).level(float(cfg.rosettes.creaseBlur)).r;
    const crease = min(float(cfg.rosettes.crease).sub(vBase.sub(vBlur)), ros);
    const rimMask = smoothstep(cfg.stamps.rim, cfg.stamps.rim + 0.04, crease);

    const rotA = vec2(g.x.mul(0.8).add(g.y.mul(0.6)), g.x.mul(-0.6).add(g.y.mul(0.8)));
    const rotB = vec2(g.x.mul(0.6).sub(g.y.mul(0.8)), g.x.mul(0.8).add(g.y.mul(0.6)));
    const stampsSum = ringBand(
      cfg.stamps.radius,
      sampleVoronoi(g.mul(cfg.stamps.freqA).add(vec2(1.9, 7.1))).add(vBump.sub(0.25).mul(cfg.rosettes.bumpDepth * 0.5)),
    )
      .add(ringBand(cfg.stamps.radius, sampleVoronoi(rotA.mul(cfg.stamps.freqB).add(vec2(5.3, 2.2)))))
      .add(ringBand(cfg.stamps.radius, sampleVoronoi(rotB.mul(cfg.stamps.freqC).add(vec2(8.1, 4.4)))))
      .mul(rimMask);

    const fromLight = lakeXY.sub(vec2(cfg.light.x, cfg.light.y));
    const lw = dot(fromLight, lightPerp).div(cfg.light.width);
    const ll = dot(fromLight, lightDir).div(cfg.light.length);
    const lw2 = lw.mul(lw);
    const beam = exp(lw2.negate())
      .add(exp(lw2.mul(-0.08)).mul(cfg.light.glow))
      .mul(exp(max(ll, 0).negate()))
      .mul(smoothstep(-1.5, 0, ll));
    const sunAmt = clamp(
      lakeXY.x.mul(cfg.light.ambientGradient * 0.05).add(cfg.light.ambient).add(beam.mul(cfg.light.strength)),
      0,
      1,
    );

    const varNoise = texture(noise, s.p.mul(0.05)).b.sub(0.5);
    const shoreDist = shore
      ? (() => {
          const worldXY = vec2(lakeXY.x, lakeXY.y.negate()).div(WATER_SCALE);
          const suv = worldXY.sub(vec2(shore.origin.x, shore.origin.y)).div(vec2(shore.size.x, shore.size.y));
          const inBounds = smoothstep(0, 0.04, suv.x)
            .mul(smoothstep(1, 0.96, suv.x))
            .mul(smoothstep(0, 0.04, suv.y))
            .mul(smoothstep(1, 0.96, suv.y));
          const rawDist = texture(shore.texture, vec2(suv.x, float(1).sub(suv.y))).r.mul(shore.reach);
          return mix(float(shore.reach), rawDist, inBounds);
        })()
      : float(100);

    const foamMask = shore ? smoothstep(0.45, 0.04, shoreDist).mul(0.52) : float(0);
    const breath = s.focus
      .mul(cfg.lace.breath * 0.02)
      .add(sunAmt.mul(cfg.light.widenLace * 0.05))
      .sub(clamp(stampsSum, 0, 1).mul(cfg.lace.bite * 0.03))
      .add(foamMask.mul(0.45));

    const laceShape = float(1).sub(aaStep(breath.add(cfg.lace.width), crease));
    const laceCoreShape = float(1).sub(aaStep(breath.add(cfg.lace.core), crease));

    const stVal = stampsSum.add(cfg.stamps.bias).add(varNoise.mul(cfg.stamps.variation)).sub(sunAmt.mul(cfg.light.thinStamps));
    const stCol = mix(
      mix(samplePalette('stamp1', sunAmt), samplePalette('stamp2', sunAmt), aaStep(1.5, stVal)),
      samplePalette('stamp3', sunAmt),
      aaStep(2.5, stVal),
    );
    const bodyCol = mix(mix(samplePalette('rim', sunAmt), samplePalette('fill', sunAmt), aaStep(-0.5, stVal)), stCol, aaStep(0.5, stVal));

    const edgeVig = smoothstep(0.32, 0.95, length(uv().sub(0.5).mul(vec2(1.25, 1))).mul(1.15)).mul(cfg.depth.edge);
    const shadeCol = (cNode: any) => mix(cNode, cNode.mul(0.5), edgeVig);

    const rawLayers = [
      { tint: shadeCol(samplePalette('lace', sunAmt)), mask: laceShape },
      { tint: shadeCol(samplePalette('laceCore', sunAmt)), mask: laceCoreShape },
      { tint: shadeCol(samplePalette('laceCore', sunAmt)), mask: aaStep(cfg.ripples.threshold, s.wave).mul(cfg.ripples.crest) },
      { tint: shadeCol(samplePalette('stamp3', sunAmt)), mask: aaStep(cfg.ripples.threshold, s.wave.negate()).mul(cfg.ripples.trough) },
      {
        tint: shadeCol(vec3(0.92, 0.98, 1.0)),
        mask: laceCoreShape.mul(smoothstep(0.55, 0.75, s.focus)).mul(cfg.lace.glints),
      },
    ];

    const light = max(
      float(1).sub(smoothstep(-1.1, 0.1, stVal)),
      float(1).sub(smoothstep(breath.add(cfg.lace.width).sub(0.06), breath.add(cfg.lace.width).add(0.06), crease)),
    );

    return {
      body: shadeCol(bodyCol),
      opacity: float(cfg.depth.opacity),
      light,
      layers: rawLayers,
    };
  };

  const painted = paintWater(toLake(positionLocal.xy));
  let layerColor: any = vec3(0);
  let layerAlpha: any = float(0);
  for (const { tint, mask } of painted.layers) {
    layerColor = layerColor.mul(float(1).sub(mask)).add(tint.mul(mask));
    layerAlpha = layerAlpha.add(mask.mul(float(1).sub(layerAlpha)));
  }

  // Distance fog/tint far beyond the eastern shoreline
  const distFade = smoothstep(38, 86, length(positionWorld.sub(vec3(0, 0, WATER_Z))));

  const shallowFade = shore
    ? (() => {
        const wXY = positionLocal.xy;
        const suv = wXY.sub(vec2(shore.origin.x, shore.origin.y)).div(vec2(shore.size.x, shore.size.y));
        const inB = smoothstep(0, 0.04, suv.x)
          .mul(smoothstep(1, 0.96, suv.x))
          .mul(smoothstep(0, 0.04, suv.y))
          .mul(smoothstep(1, 0.96, suv.y));
        const sd = texture(shore.texture, vec2(suv.x, float(1).sub(suv.y))).r;
        const shoreEdge = smoothstep(0.01, 0.24, sd);
        const shallow = float(1).sub(smoothstep(0.0, 0.9, sd)).mul(inB);
        return { shallow, waterEdge: mix(float(1), shoreEdge, inB) };
      })()
    : { shallow: float(0), waterEdge: float(1) };

  const bodyMat = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  bodyMat.colorNode = mix(mix(painted.body, color('#5cd2f8'), shallowFade.shallow.mul(0.45)), color('#7bc4f0'), distFade.mul(0.35));
  bodyMat.opacityNode = mix(painted.opacity, float(0.16), shallowFade.shallow).mul(shallowFade.waterEdge).mul(opacityU);

  const foamMat = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  foamMat.colorNode = mix(layerColor.div(max(layerAlpha, 1e-4)), color('#f0faff'), shallowFade.shallow.mul(0.52));
  foamMat.opacityNode = layerAlpha.mul(0.85).mul(float(1).sub(distFade)).mul(shallowFade.waterEdge).mul(opacityU);

  const geo = new PlaneGeometry(160, 160);
  const bodyMesh = new Mesh(geo, bodyMat);
  bodyMesh.name = 'pond water body';
  bodyMesh.position.z = WATER_Z;
  bodyMesh.renderOrder = -1;

  const foamMesh = new Mesh(geo, foamMat);
  foamMesh.name = 'pond water foam';
  foamMesh.position.z = WATER_Z + 0.002;
  foamMesh.renderOrder = -0.8;

  const root = new Group();
  root.name = 'pond water';
  root.add(bodyMesh, foamMesh);

  return {
    root,
    noise,
    voronoi,
    sim,
    ready: Promise.resolve(),
    ripple(x: number, y: number, strength = 1) {
      sim.drop(x, y, strength);
    },
    land(x: number, y: number, strength: number, radius: number) {
      sim.land(x, y, strength, radius);
    },
    moveFinger(x: number, y: number) {
      sim.moveFinger(x, y);
    },
    liftFinger() {
      sim.liftFinger();
    },
    swim(idx: number, x: number, y: number, strength: number, radius: number, dx = 0, dy = 0) {
      sim.swim(idx, x, y, strength, radius, dx, dy);
    },
    advance(dt: number) {
      sim.advance(dt, 1);
    },
    render(renderer: WebGPURenderer) {
      sim.render(renderer);
    },
    update(time: number) {
      timeU.value = time;
    },
    setOpacity(v: number) {
      opacityU.value = v;
      root.visible = v > 0.001;
    },
    beneath,
    bend,
    slope: (lakeXY: any) => sampleSurface(lakeXY).slope,
    caustics: causticsFn,
    paint: paintWater,
    dispose() {
      sim.dispose();
      geo.dispose();
      bodyMat.dispose();
      foamMat.dispose();
      voronoi.dispose();
      noise.dispose();
    },
  };
}

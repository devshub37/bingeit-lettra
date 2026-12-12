import {
  Mesh,
  MeshBasicNodeMaterial,
  NodeMaterial,
  OrthographicCamera,
  PlaneGeometry,
  RenderTarget,
  Scene,
  Vector2,
  WebGPURenderer,
} from 'three/webgpu';
import {
  abs,
  atan,
  clamp,
  color,
  cos,
  dot,
  float,
  floor,
  fract,
  fwidth,
  hash,
  length,
  max,
  min,
  mix,
  mx_noise_float,
  positionLocal,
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
import { BED_CONFIG, WATER_SCALE } from './config';
import type { PondWater } from './water';

export interface PondBed {
  root: Mesh;
  paint(lakeXY: any): any;
  bake(renderer: WebGPURenderer): void;
  dispose(): void;
}

const BAKE_AREA = {
  origin: new Vector2(-28, -28),
  size: new Vector2(56, 54),
  maxFade: 3,
};

function rotate2D(p: any, angle: any) {
  const c = cos(angle);
  const s = sin(angle);
  return vec2(p.x.mul(c).sub(p.y.mul(s)), p.x.mul(s).add(p.y.mul(c)));
}

export function createPondBed(
  water: PondWater,
  bedZ: number,
  opts?: { texelsPerUnit?: number; maxSize?: number },
): PondBed {
  const cfg = BED_CONFIG;
  const texelsPerUnit = opts?.texelsPerUnit ?? 24;
  const maxSize = opts?.maxSize ?? 2048;
  const w = Math.min(maxSize, Math.round(BAKE_AREA.size.x * texelsPerUnit));
  const h = Math.min(maxSize, Math.round(BAKE_AREA.size.y * texelsPerUnit));

  const groundRT = new RenderTarget(w, h, { depthBuffer: false });
  const stonesRT = new RenderTarget(w, h, { depthBuffer: false });

  const sunDir = new Vector2(0.45, -0.55).normalize();
  const sun3 = vec3(sunDir.x, sunDir.y, 0.72).normalize();

  const buildBakeScene = (mode: 'ground' | 'stones') => {
    const uvN = uv();
    const worldP = vec2(BAKE_AREA.origin.x, BAKE_AREA.origin.y).add(
      vec2(uvN.x, float(1).sub(uvN.y)).mul(vec2(BAKE_AREA.size.x, BAKE_AREA.size.y)),
    );

    const mottle = mx_noise_float(vec3(worldP.mul(cfg.ground.mottleScale), 0.5));
    const grit = mx_noise_float(vec3(worldP.mul(14), 2.5));
    const groundCol = color(cfg.ground.color)
      .mul(mottle.mul(cfg.ground.mottle).add(1))
      .mul(grit.mul(cfg.ground.grit).add(1));

    const cell = floor(worldP.div(cfg.stones.spacing));
    const rand4 = (seedVec: any) =>
      vec4(
        hash(seedVec.x.add(seedVec.y.mul(127.1))),
        hash(seedVec.x.mul(269.5).add(seedVec.y.mul(183.3))),
        hash(seedVec.x.mul(419.2).add(seedVec.y.mul(371.9))),
        hash(seedVec.x.mul(91.7).add(seedVec.y.mul(233.1))),
      );

    // Evaluate closest stone in the current cell (fast, crisp, zero unroll bloat on WebGL2)
    const r0 = rand4(cell.add(vec2(13.7, 29.3)));
    const r1 = rand4(cell.add(vec2(31.1, 7.9)));
    const r2 = rand4(cell.add(vec2(67.3, 41.2)));

    const center = cell.add(0.5).add(r1.xy.sub(0.5).mul(0.58)).mul(cfg.stones.spacing);
    const hasStone = r0.x.lessThan(cfg.stones.density);

    const kindVal = r0.w;
    const sizeMult = select(
      kindVal.lessThan(0.35),
      float(cfg.kinds.mossy.size),
      select(
        kindVal.lessThan(0.65),
        float(cfg.kinds.grey.size),
        select(kindVal.lessThan(0.85), float(cfg.kinds.dark.size), float(cfg.kinds.white.size)),
      ),
    );
    const kRadius = float(cfg.stones.size)
      .mul(sizeMult)
      .mul(r0.z.sub(0.5).mul(2).mul(cfg.stones.sizeJitter).add(1));
    const squash = float(1).sub(r1.w.mul(cfg.stones.squash));
    const dims = vec2(kRadius, kRadius.mul(squash));
    const angle = r1.z.mul(Math.PI * 2);

    const rel = rotate2D(worldP.sub(center), angle.negate()).div(dims);
    const dist = length(rel);
    const theta = atan(rel.y, rel.x);
    const polyN = floor(r2.x.mul(3)).add(5);
    const sector = float(Math.PI * 2).div(polyN);
    const polyShape = cos(sector.mul(0.5)).div(
      cos(fract(theta.add(r2.y.mul(6.283)).div(sector)).mul(sector).sub(sector.mul(0.5))),
    );
    const shapeMult = select(r2.z.lessThan(cfg.stones.angular), mix(float(1), polyShape, 0.72), float(1));
    const wobble = sin(theta.mul(2).add(r0.y.mul(6.283)))
      .mul(0.6)
      .add(sin(theta.mul(3).add(r2.w.mul(6.283))).mul(0.4))
      .mul(cfg.stones.wobble)
      .add(1);
    const boundary = shapeMult.mul(wobble);

    const stoneSDF = select(hasStone, dist.sub(boundary).mul(kRadius), float(10));
    const shadowPos = rel.sub(rotate2D(vec2(sunDir.x, sunDir.y).mul(cfg.shadow.length), angle.negate()).div(dims));
    const shadowSDF = select(hasStone, length(shadowPos).sub(boundary).mul(kRadius), float(10));

    let fragOut: any;
    if (mode === 'ground') {
      const shSoft = smoothstep(cfg.shadow.soft, -cfg.shadow.soft * 0.3, shadowSDF).mul(cfg.shadow.strength);
      const contactSh = smoothstep(cfg.shadow.soft * 1.5, 0, stoneSDF).mul(cfg.shadow.contact);
      const shadedGround = groundCol.mul(float(1).sub(max(shSoft, contactSh)));
      const alpha = clamp(float(0.5).sub(stoneSDF.div(2 * cfg.shadow.soft)), 0, 1);
      fragOut = vec4(shadedGround, alpha);
    } else {
      const dome = sqrt(max(float(1).sub(dot(rel.div(boundary), rel.div(boundary))), 0));
      const normalS = vec3(rel.div(boundary), dome.mul(cfg.shading.flat)).normalize();
      const lLocal = vec3(rotate2D(sun3.xy, angle.negate()), sun3.z);
      const ndotl = dot(normalS, lLocal);
      const lit = smoothstep(cfg.shading.edge - cfg.shading.soft, cfg.shading.edge + cfg.shading.soft, ndotl);

      const baseTone = select(
        kindVal.lessThan(0.35),
        color(cfg.kinds.mossy.color),
        select(
          kindVal.lessThan(0.65),
          color(cfg.kinds.grey.color),
          select(kindVal.lessThan(0.85), color(cfg.kinds.dark.color), color(cfg.kinds.white.color)),
        ),
      ).mul(r2.w.sub(0.5).mul(2).mul(cfg.stones.colorJitter).add(1));

      const stoneGrain = mx_noise_float(vec3(worldP.mul(7), r2.x.mul(9)));
      let col: any = baseTone.mul(stoneGrain.mul(cfg.shading.grain).add(1));
      const mossMix = select(kindVal.lessThan(0.35), float(1), float(cfg.moss.others));
      const mossPattern = mx_noise_float(vec3(worldP.mul(cfg.moss.scale), r2.y.mul(11)))
        .mul(0.5)
        .add(0.5)
        .add(dome.sub(0.5).mul(0.6));
      col = mix(col, color(cfg.moss.color), smoothstep(cfg.moss.cover, cfg.moss.cover + cfg.moss.soft, mossPattern).mul(mossMix));
      col = col
        .mul(mix(cfg.shading.shade, cfg.shading.light, lit))
        .add(col.mul(smoothstep(0.8, 0.97, ndotl)).mul(cfg.shading.highlight))
        .mul(float(1).sub(smoothstep(0.55, 1, float(1).sub(dome)).mul(cfg.shading.rim)));
      fragOut = vec4(col, float(1));
    }

    const mat = new NodeMaterial();
    mat.fragmentNode = fragOut;
    mat.depthTest = false;
    mat.depthWrite = false;
    const sc = new Scene();
    sc.add(new Mesh(new PlaneGeometry(2, 2), mat));
    return { scene: sc, mat };
  };

  const groundPass = buildBakeScene('ground');
  const stonesPass = buildBakeScene('stones');
  const ortho = new OrthographicCamera(-1, 1, 1, -1, 0, 1);

  let baked = false;
  const gTex = texture(groundRT.texture);
  const sTex = texture(stonesRT.texture);

  const readBed = (worldXY: any) => {
    const buv = worldXY.sub(vec2(BAKE_AREA.origin.x, BAKE_AREA.origin.y)).div(vec2(BAKE_AREA.size.x, BAKE_AREA.size.y));
    const gSample = gTex.sample(vec2(buv.x, float(1).sub(buv.y)));
    const sSample = sTex.sample(vec2(buv.x, float(1).sub(buv.y)));
    const edgeDist = float(0.5).sub(gSample.a).mul(2 * cfg.shadow.soft);
    const aa = max(fwidth(edgeDist), 1e-4);
    const col = mix(gSample.rgb, sSample.rgb, smoothstep(aa, aa.negate(), edgeDist));
    const local = worldXY.sub(vec2(BAKE_AREA.origin.x, BAKE_AREA.origin.y));
    const border = min(min(local.x, local.y), min(float(BAKE_AREA.size.x).sub(local.x), float(BAKE_AREA.size.y).sub(local.y)));
    return mix(color(cfg.ground.color), col, smoothstep(0, BAKE_AREA.maxFade, border));
  };

  const paint = (lakeXY: any) => {
    const ben = water.beneath(lakeXY, { drift: float(cfg.water.drift), touch: float(cfg.water.touch) });
    const shift = ben.shift.mul(cfg.water.depth);
    const refracted = readBed(lakeXY.sub(shift.div(length(shift).div(cfg.water.maxBend).add(1))).div(WATER_SCALE));
    const ringGlow = smoothstep(0, 0.08, ben.wave).sub(smoothstep(0, 0.08, ben.wave.negate()).mul(0.6));
    const lit = refracted.mul(max(ben.caustics.mul(cfg.water.caustics).add(ringGlow.mul(cfg.water.rings)).add(1), 0));
    return mix(lit, color(cfg.ground.color), cfg.water.murk);
  };

  const meshMat = new MeshBasicNodeMaterial();
  meshMat.colorNode = paint(vec2(positionLocal.x, positionLocal.y.negate()).mul(WATER_SCALE));
  const geo = new PlaneGeometry(160, 160);
  const mesh = new Mesh(geo, meshMat);
  mesh.name = 'pond bed';
  mesh.position.z = bedZ;
  mesh.renderOrder = -2;

  return {
    root: mesh,
    paint,
    bake(renderer: WebGPURenderer) {
      if (baked) return;
      baked = true;
      const prev = renderer.getRenderTarget();
      renderer.setRenderTarget(groundRT);
      renderer.render(groundPass.scene, ortho);
      renderer.setRenderTarget(stonesRT);
      renderer.render(stonesPass.scene, ortho);
      renderer.setRenderTarget(prev);
    },
    dispose() {
      groundRT.dispose();
      stonesRT.dispose();
      groundPass.mat.dispose();
      stonesPass.mat.dispose();
      geo.dispose();
      meshMat.dispose();
    },
  };
}

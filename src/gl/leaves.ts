import {
  DoubleSide,
  Group,
  Mesh,
  MeshBasicNodeMaterial,
  PlaneGeometry,
  Texture,
  Vector2,
} from 'three/webgpu';
import { float, texture, uniform, uv, vec2, vec3 } from 'three/tsl';
import { FLOATS_CONFIG, SHEET_PLACE, WATER_Z } from './config';
import { isOnShore } from './shore';

function hash01(seed: number): number {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

interface FloatBody {
  x: number;
  y: number;
  vx: number;
  vy: number;
  turn: number;
  spin: number;
  lift: number;
  hand: number;
}

interface ActiveRing {
  x: number;
  y: number;
  born: number;
  strength: number;
}

interface SwimmerBody {
  x: number;
  y: number;
  radius: number;
  push: number;
}

export interface FloatPhysics {
  advance(dt: number, paused?: boolean): void;
  moveFinger(x: number, y: number): void;
  liftFinger(): void;
  swim(idx: number, x: number, y: number, radius: number, push: number): void;
  ring(x: number, y: number, strength?: number): void;
  respond(body: FloatBody, restX: number, restY: number, dt: number): void;
}

export function createFloatPhysics(): FloatPhysics {
  const cfg = FLOATS_CONFIG;
  const rings: ActiveRing[] = Array.from({ length: 4 }, () => ({ x: 0, y: 0, born: -1e9, strength: 1 }));
  let ringIdx = 0;
  let elapsed = 0;
  let pointerOn = false;
  let px = 0;
  let py = 0;
  let frozen = false;
  const swimmers: SwimmerBody[] = [];
  const subStep = 1 / 120;

  return {
    advance(dt: number, paused = false) {
      elapsed += dt;
      frozen = paused;
    },
    moveFinger(x: number, y: number) {
      pointerOn = true;
      px = x;
      py = y;
    },
    liftFinger() {
      pointerOn = false;
    },
    swim(idx: number, x: number, y: number, radius: number, push: number) {
      swimmers[idx] = { x, y, radius, push };
    },
    ring(x: number, y: number, strength = 1) {
      const slot = rings[ringIdx];
      ringIdx = (ringIdx + 1) % rings.length;
      slot.x = x;
      slot.y = y;
      slot.born = elapsed;
      slot.strength = strength;
    },
    respond(body: FloatBody, restX: number, restY: number, dt: number) {
      const active = frozen ? 0 : 1;
      const k = cfg.settle.spring * cfg.settle.spring;
      const c = 2 * cfg.settle.damping * cfg.settle.spring;
      const count = Math.min(Math.ceil(dt / subStep), 12);
      const step = count > 0 ? Math.min(dt, 12 * subStep) / count : 0;

      for (let i = 0; i < count; i++) {
        const bx = restX + body.x;
        const by = restY + body.y;
        let fx = 0;
        let fy = 0;
        let lift = 0;

        if (active > 0) {
          if (pointerOn) {
            const dx = bx - px;
            const dy = by - py;
            const d = Math.hypot(dx, dy);
            if (d < cfg.finger.radius && d > 1e-4) {
              const t = 1 - d / cfg.finger.radius;
              const f = (cfg.finger.push * k * t * t) / d;
              fx += dx * f;
              fy += dy * f;
            }
          }
          for (const sw of swimmers) {
            if (!sw || sw.push <= 0) continue;
            const dx = bx - sw.x;
            const dy = by - sw.y;
            const d = Math.hypot(dx, dy);
            if (d < sw.radius && d > 1e-4) {
              const t = 1 - d / sw.radius;
              const f = (sw.push * k * t * t) / d;
              fx += dx * f;
              fy += dy * f;
            }
          }
          for (const r of rings) {
            const age = elapsed - r.born;
            if (age > 5 * cfg.rings.decay || age < 0) continue;
            const dx = bx - r.x;
            const dy = by - r.y;
            const d = Math.hypot(dx, dy);
            if (d < 1e-4) continue;
            const wave = (d - cfg.rings.speed * age) / cfg.rings.width;
            if (Math.abs(wave) > 3) continue;
            const amp = r.strength * Math.exp(-wave * wave - age / cfg.rings.decay);
            const f = (cfg.rings.push * k * amp) / d;
            fx += dx * f;
            fy += dy * f;
            lift += cfg.rings.bob * amp;
          }
        }

        body.vx += (fx - k * body.x - c * body.vx) * step;
        body.vy += (fy - k * body.y - c * body.vy) * step;
        body.x += body.vx * step;
        body.y += body.vy * step;

        const torque = cfg.settle.spin * body.hand * Math.hypot(fx, fy);
        body.spin += (torque - k * body.turn - c * body.spin) * step;
        body.turn += body.spin * step;
        body.lift = lift;
      }
    },
  };
}

export interface FloatingFoliage {
  root: Group;
  field: FloatPhysics;
  update(time: number, dt: number, reducedMotion: boolean): void;
  dispose(): void;
}

const COLS = 3;
const ROWS = 2;
const ATLAS_CELLS = COLS * ROWS;

function cellVec(idx: number): Vector2 {
  const c = idx % ATLAS_CELLS;
  return new Vector2(c % COLS, ROWS - 1 - Math.floor(c / COLS));
}

export function createFloatingLeavesAndFlowers(
  leafAtlas: Texture,
  flowerAtlas: Texture,
  opts?: { leafCount?: number; flowerCount?: number },
): FloatingFoliage {
  const root = new Group();
  root.name = 'pond floating leaves & flowers';
  const field = createFloatPhysics();

  const clearZones = [
    { x: SHEET_PLACE.x, y: SHEET_PLACE.y, halfWidth: 3.1, halfHeight: 3.8 },
    { x: 0, y: 0.1, halfWidth: 4.5, halfHeight: 2.3 },
  ];

  const placed: Vector2[] = [];
  const scatter = (count: number, seedBase: number, minDist: number): Vector2[] => {
    const out: Vector2[] = [];
    for (let i = 0; out.length < count && i < count * 80; i++) {
      const p = new Vector2((hash01(seedBase + i * 2) - 0.5) * 32, (hash01(seedBase + i * 2 + 1) - 0.58) * 30);
      if (isOnShore(p.x, p.y, -0.22)) continue;
      if (clearZones.some((z) => Math.abs(p.x - z.x) < z.halfWidth && Math.abs(p.y - z.y) < z.halfHeight)) continue;
      if ([...placed, ...out].some((other) => other.distanceTo(p) < minDist)) continue;
      out.push(p);
    }
    placed.push(...out);
    return out;
  };

  const leafSpots = scatter(opts?.leafCount ?? 34, 204, 2.05);
  const flowerSpots = scatter(opts?.flowerCount ?? 11, 501, 1.9);

  const cellU = uniform(new Vector2(0, 0)).onObjectUpdate(({ object }: any) => object?.userData?.cell ?? new Vector2(0, 0));

  const makeAtlasMaterial = (atlas: Texture, size: number) => {
    const mat = new MeshBasicNodeMaterial({ side: DoubleSide, transparent: true, depthWrite: false });
    const sample = texture(atlas, uv().add(cellU).div(vec2(COLS, ROWS)));
    mat.colorNode = sample.rgb;
    mat.opacityNode = sample.a;
    mat.alphaTestNode = float(0.45);
    return { mat, geo: new PlaneGeometry(size, size * 0.85) };
  };

  const leafRes = makeAtlasMaterial(leafAtlas, 0.52);
  const flowerRes = makeAtlasMaterial(flowerAtlas, 0.72);

  // Subtle drop shadows beneath leaves & flowers on water
  const shadowMat = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  shadowMat.colorNode = vec3(0.02, 0.08, 0.16);
  shadowMat.opacityNode = texture(leafAtlas, uv().add(cellU).div(vec2(COLS, ROWS))).a.mul(0.28);
  const shadowGeo = new PlaneGeometry(0.52, 0.44);

  interface Item {
    mesh: Mesh;
    shadow?: Mesh;
    restX: number;
    restY: number;
    restScale: number;
    restTurn: number;
    body: FloatBody;
    index: number;
  }

  const items: Item[] = [];

  leafSpots.forEach((pos, idx) => {
    const cell = cellVec(idx);
    const scale = 2.05 + hash01(idx + 140) * 1.25;
    const turn = hash01(idx + 700) * Math.PI * 2;
    const m = new Mesh(leafRes.geo, leafRes.mat);
    m.userData = { cell };
    m.position.set(pos.x, pos.y, WATER_Z + 0.02 + idx * 0.001);
    m.scale.setScalar(scale);
    m.rotation.z = turn;
    m.renderOrder = 0.2;

    const sh = new Mesh(shadowGeo, shadowMat);
    sh.userData = { cell };
    sh.position.set(pos.x - 0.12, pos.y - 0.24, WATER_Z + 0.004);
    sh.scale.setScalar(scale * 1.03);
    sh.rotation.z = turn;
    sh.renderOrder = -0.1;

    root.add(sh, m);
    items.push({
      mesh: m,
      shadow: sh,
      restX: pos.x,
      restY: pos.y,
      restScale: scale,
      restTurn: turn,
      body: {
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        turn: 0,
        spin: 0,
        lift: 0,
        hand: (hash01(idx) < 0.5 ? -1 : 1) * (0.4 + 0.6 * hash01(idx + 0.5)),
      },
      index: idx,
    });
  });

  flowerSpots.forEach((pos, idx) => {
    const cell = cellVec(idx);
    const scale = 1.0 + hash01(idx + 800) * 0.55;
    const turn = hash01(idx + 200) * Math.PI * 2;
    const m = new Mesh(flowerRes.geo, flowerRes.mat);
    m.userData = { cell };
    m.position.set(pos.x, pos.y, WATER_Z + 0.045 + idx * 0.001);
    m.scale.setScalar(scale);
    m.rotation.z = turn;
    m.renderOrder = 0.35;

    root.add(m);
    items.push({
      mesh: m,
      restX: pos.x,
      restY: pos.y,
      restScale: scale,
      restTurn: turn,
      body: {
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        turn: 0,
        spin: 0,
        lift: 0,
        hand: (hash01(idx + 30) < 0.5 ? -1 : 1) * (0.4 + 0.6 * hash01(idx + 30.5)),
      },
      index: leafSpots.length + idx,
    });
  });

  return {
    root,
    field,
    update(time: number, dt: number, reducedMotion: boolean) {
      field.advance(dt, reducedMotion);
      for (const item of items) {
        field.respond(item.body, item.restX, item.restY, dt);
        const sway = reducedMotion ? 0 : 0.06 * Math.sin(0.32 * time + item.index);
        item.mesh.position.x = item.restX + item.body.x;
        item.mesh.position.y = item.restY + item.body.y;
        item.mesh.scale.setScalar(item.restScale * (1 + item.body.lift));
        item.mesh.rotation.z = item.restTurn + sway + item.body.turn;

        if (item.shadow) {
          item.shadow.position.x = item.mesh.position.x - 0.12;
          item.shadow.position.y = item.mesh.position.y - 0.24;
          item.shadow.scale.setScalar(item.mesh.scale.x * 1.03);
          item.shadow.rotation.z = item.mesh.rotation.z;
        }
      }
    },
    dispose() {
      leafRes.geo.dispose();
      leafRes.mat.dispose();
      flowerRes.geo.dispose();
      flowerRes.mat.dispose();
      shadowGeo.dispose();
      shadowMat.dispose();
    },
  };
}

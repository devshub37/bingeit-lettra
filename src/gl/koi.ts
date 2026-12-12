import {
  AnimationMixer,
  Color,
  DoubleSide,
  DynamicDrawUsage,
  FrontSide,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  MathUtils,
  Matrix4,
  Mesh,
  MeshBasicNodeMaterial,
  PlaneGeometry,
  Quaternion,
  SkinnedMesh,
  Vector3,
} from 'three/webgpu';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkeleton } from 'three/examples/jsm/utils/SkeletonUtils.js';
import {
  attribute,
  clamp,
  color,
  dot,
  float,
  instancedBufferAttribute,
  length,
  mix,
  modelWorldMatrix,
  mx_noise_float,
  positionLocal,
  positionWorld,
  select,
  smoothstep,
  uniform,
  uv,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import { KOI_CONFIG, SHEET_PLACE, WATER_SCALE, WATER_Z } from './config';
import type { FloatPhysics } from './leaves';
import { isOnShore, shoreElevation } from './shore';
import type { PondWater } from './water';

function hash01(seed: number): number {
  const x = Math.sin(seed * 91.345 + 17.13) * 43758.5453;
  return x - Math.floor(x);
}

interface KoiAgent {
  x: number;
  y: number;
  heading: number;
  speed: number;
  pace: number;
  size: number;
  depth: number;
  depthTarget: number;
  phase: number;
  bend: number;
  boost: number;
  tx: number;
  ty: number;
  breed: number;
  seed: number;
  wake: { x: number; y: number; dx: number; dy: number; strength: number; placed: boolean };
}

export interface KoiSchool {
  root: Group;
  scatter(x: number, y: number): void;
  noticePointer(x: number, y: number, dt: number): void;
  update(dt: number, active: boolean, reducedMotion: boolean): void;
  dispose(): void;
}

const SPINE_NAMES = ['spine.2', 'spine.3', 'spine.4', 'tail'];

export function createKoiSchool(
  koiGltf: GLTF,
  water: PondWater,
  floatField: FloatPhysics,
  bedZ: number,
  opts?: { count?: number },
): KoiSchool {
  const cfg = KOI_CONFIG;
  const root = new Group();
  root.name = 'koi school';

  const count = opts?.count ?? cfg.school.count;
  const worldToLakeU = uniform(new Matrix4());
  const lakeToWorldU = uniform(new Matrix4());

  const breedU = uniform(0).onObjectUpdate(({ object }: any) => object?.userData?.koi?.breed ?? 0);
  const seedU = uniform(0).onObjectUpdate(({ object }: any) => object?.userData?.koi?.seed ?? 0);
  const depthU = uniform(0.4).onObjectUpdate(({ object }: any) => object?.userData?.koi?.depth ?? 0.4);

  const pickBreed = <T extends string | number>(getter: (b: (typeof cfg.breeds)[0]) => T) =>
    cfg.breeds.slice(1).reduce<any>(
      (acc, b, idx) => select(breedU.greaterThan(idx + 0.5), typeof b.base === 'string' && typeof getter(b) === 'string' ? color(getter(b) as string) : float(getter(b) as number), acc),
      typeof getter(cfg.breeds[0]) === 'string' ? color(getter(cfg.breeds[0]) as string) : float(getter(cfg.breeds[0]) as number),
    );

  const pXZ = vec2(positionLocal.x, positionLocal.z);
  const patCoord = pXZ.mul(vec2(2.2, 4)).mul(cfg.look.patchScale).add(seedU);
  const patNoise = mx_noise_float(vec3(patCoord, seedU))
    .mul(0.7)
    .add(mx_noise_float(vec3(patCoord.mul(2.1), seedU.add(3.1))).mul(0.3));
  const patchMask = smoothstep(-0.04, 0.06, patNoise).mul(pickBreed((b) => b.patchAmt));
  const spotNoise = mx_noise_float(vec3(pXZ.mul(vec2(7, 9)), seedU.mul(1.7)));
  const spotMask = smoothstep(0.32, 0.4, spotNoise).mul(pickBreed((b) => b.spotAmt));

  const baseTone = mix(
    mix(pickBreed((b) => b.base), pickBreed((b) => b.patch), patchMask),
    pickBreed((b) => b.spot),
    spotMask,
  );

  const worldXY = worldToLakeU.mul(vec4(positionWorld, 1)).xy;
  const koiLakePos = vec2(worldXY.x, worldXY.y.negate()).mul(WATER_SCALE);
  const underCaustic = water.beneath(koiLakePos, { drift: float(1), touch: float(1) }).caustics;
  const depthFrac = clamp(depthU.div(Math.max(cfg.depth.deep, 0.05)), 0, 1);
  const causticBoost = underCaustic.mul(cfg.depth.caustics).mul(float(1).sub(depthFrac).mul(0.6).add(0.4));

  const refrWorld = worldToLakeU.mul(modelWorldMatrix).mul(vec4(positionLocal, 1)).xy;
  const refrSamplePos = vec2(refrWorld.x, refrWorld.y.negate()).mul(WATER_SCALE);
  const bend2D = water.bend(refrSamplePos, { drift: float(cfg.refraction.drift), touch: float(cfg.refraction.touch) }).mul(depthU.mul(cfg.refraction.depth));
  const clampedBend = bend2D.div(length(bend2D).div(cfg.refraction.maxBend).add(1));
  const dispLocal = worldToLakeU.mul(vec4(clampedBend.x, clampedBend.y.negate(), 0, 0)).xyz;
  const displacedPos = positionLocal.add(vec3(dispLocal.x, 0, dispLocal.z));

  const makeKoiMat = (isFin: boolean) => {
    const m = new MeshBasicNodeMaterial({
      side: isFin ? DoubleSide : FrontSide,
      transparent: isFin,
      depthWrite: !isFin,
    });
    const tone = isFin ? mix(baseTone, vec3(1), cfg.look.finLight) : baseTone;
    m.positionNode = displacedPos;
    m.colorNode = mix(tone.mul(causticBoost.add(1)), color('#073866'), depthFrac.mul(cfg.depth.murk));
    if (isFin) m.opacityNode = float(cfg.look.fin);
    return m;
  };

  const bodyMat = makeKoiMat(false);
  const finMat = makeKoiMat(true);

  // Soft shadows cast onto the riverbed beneath each fish
  const shadowOpacityAttr = new InstancedBufferAttribute(new Float32Array(count), 1);
  shadowOpacityAttr.setUsage(DynamicDrawUsage);
  const shadowMat = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  const sdDist = length(uv().sub(0.5).mul(2));
  shadowMat.colorNode = color('#073866');
  shadowMat.opacityNode = float(1)
    .sub(smoothstep(0.05, 1, sdDist))
    .mul(instancedBufferAttribute(shadowOpacityAttr))
    .mul(0.42);
  const shadowGeo = new PlaneGeometry(1, 1);
  const shadowMesh = new InstancedMesh(shadowGeo, shadowMat, count);
  shadowMesh.name = 'koi shadows';
  shadowMesh.frustumCulled = false;
  shadowMesh.renderOrder = -1.6;
  root.add(shadowMesh);

  const agents: KoiAgent[] = [];
  const rigs: Array<{
    holder: Group;
    mixer: AnimationMixer;
    bones: any[];
    unbent: Quaternion[];
    data: { breed: number; seed: number; depth: number };
  }> = [];

  const clearRect = { x: SHEET_PLACE.x, y: SHEET_PLACE.y, halfW: 3.1, halfH: 3.9 };
  const isBlocked = (x: number, y: number) =>
    Math.abs(x - clearRect.x) < clearRect.halfW && Math.abs(y - clearRect.y) < clearRect.halfH;

  const pickTarget = (a: KoiAgent, seedOffset: number) => {
    for (let k = 0; k < 20; k++) {
      const ang = hash01(a.seed + seedOffset + k * 7) * Math.PI * 2;
      const rad = 0.25 + 0.65 * Math.sqrt(hash01(a.seed + seedOffset + k * 13));
      const tx = cfg.area.x + Math.cos(ang) * cfg.area.rx * rad;
      const ty = cfg.area.y + Math.sin(ang) * cfg.area.ry * rad;
      if (!isBlocked(tx, ty) && !isOnShore(tx, ty, -0.4)) {
        a.tx = tx;
        a.ty = ty;
        return;
      }
    }
    a.tx = -3.5;
    a.ty = 2.5;
  };

  const swimClip = koiGltf.animations[0];

  for (let i = 0; i < count; i++) {
    const holder = new Group();
    const rig = cloneSkeleton(koiGltf.scene);
    // Koi GLB has nose along +X and dorsal back along +Y; rotate +90 deg around X so dorsal back faces up (+Z) and belly faces down
    rig.rotation.x = Math.PI / 2;
    holder.add(rig);

    const data = {
      breed: i % cfg.breeds.length,
      seed: 100 + i * 37.7,
      depth: 0.35 + hash01(i + 50) * 0.4,
    };

    const bones: any[] = [];
    const unbent: Quaternion[] = [];
    rig.traverse((obj: any) => {
      if (obj instanceof Mesh || obj instanceof SkinnedMesh) {
        const isFin = String(obj.material?.name || '').toLowerCase().includes('fin');
        obj.material = isFin ? finMat : bodyMat;
        obj.userData.koi = data;
        obj.renderOrder = isFin ? -1.48 : -1.5;
        obj.frustumCulled = false;
      }
      if (SPINE_NAMES.includes(obj.name)) {
        bones.push(obj);
        unbent.push(obj.quaternion.clone());
      }
    });

    const mixer = new AnimationMixer(rig);
    if (swimClip) {
      const action = mixer.clipAction(swimClip);
      action.play();
      mixer.update(i * 0.37);
    }

    const angle = (i / count) * Math.PI * 2 + 0.5;
    const sx = -2.2 + Math.cos(angle) * 6.5;
    const sy = 0.5 + Math.sin(angle) * 5.0;
    const agent: KoiAgent = {
      x: sx,
      y: sy,
      heading: angle + Math.PI / 2,
      speed: cfg.school.speed,
      pace: 0.85 + hash01(i + 12) * 0.3,
      size: 0.85 + hash01(i + 24) * 0.32,
      depth: data.depth,
      depthTarget: data.depth,
      phase: i * 1.1,
      bend: 0,
      boost: 0,
      tx: sx,
      ty: sy,
      breed: data.breed,
      seed: data.seed,
      wake: { x: sx, y: sy, dx: Math.cos(angle), dy: Math.sin(angle), strength: 0, placed: false },
    };
    pickTarget(agent, 1);

    holder.position.set(agent.x, agent.y, WATER_Z - agent.depth);
    holder.rotation.z = agent.heading;
    holder.scale.setScalar((cfg.school.length * agent.size) / 1.488);
    root.add(holder);

    agents.push(agent);
    rigs.push({ holder, mixer, bones, unbent, data });
  }

  const pointer = { x: 0, y: 0, on: false, idle: 0, speed: 0, hurry: 0 };
  const bendAxis = new Vector3(0, 0, 1);
  const bendQuat = new Quaternion();
  const matTmp = new Matrix4();
  const quatTmp = new Quaternion();
  const posTmp = new Vector3();
  const scaleTmp = new Vector3();
  const zAxis = new Vector3(0, 0, 1);
  let targetCounter = 10;

  const nudgeAway = (px: number, py: number, radius: number, boostAmt: number, turnBoost: number) => {
    for (const a of agents) {
      const dx = a.x - px;
      const dy = a.y - py;
      const d = Math.hypot(dx, dy);
      if (d < radius && d > 1e-4) {
        const away = Math.atan2(dy, dx);
        let diff = away - a.heading;
        diff = Math.atan2(Math.sin(diff), Math.cos(diff));
        a.heading += MathUtils.clamp(diff, -turnBoost, turnBoost);
        a.boost = Math.max(a.boost, boostAmt * (1 - d / radius));
        pickTarget(a, ++targetCounter);
      }
    }
  };

  return {
    root,
    scatter(x: number, y: number) {
      nudgeAway(x, y, cfg.react.scatter, cfg.react.boost, Math.PI * 0.9);
    },
    noticePointer(x: number, y: number, dt: number) {
      const dist = pointer.on && dt > 0 ? Math.hypot(x - pointer.x, y - pointer.y) / dt : 0;
      pointer.speed = pointer.on && dt > 0 ? pointer.speed + (dist - pointer.speed) * (1 - Math.exp(-dt / 0.08)) : 0;
      pointer.x = x;
      pointer.y = y;
      pointer.on = true;
      pointer.idle = 0;
      const h = MathUtils.smoothstep((pointer.speed - cfg.react.fleeSlow) / Math.max(cfg.react.fleeFast - cfg.react.fleeSlow, 0.001), 0, 1);
      pointer.hurry = h;
      nudgeAway(x, y, cfg.react.flee * (1 + h), 0.3 + 0.7 * h, (1.2 + 1.8 * h) * Math.max(dt, 0.016));
    },
    update(dt: number, active: boolean, reducedMotion: boolean) {
      pointer.idle += dt;
      if (pointer.idle > 0.15) pointer.on = false;

      root.updateMatrixWorld(true);
      lakeToWorldU.value.copy(root.matrixWorld);
      worldToLakeU.value.copy(root.matrixWorld).invert();

      agents.forEach((a, idx) => {
        const rig = rigs[idx];
        rig.holder.visible = active;
        if (!active || reducedMotion) {
          water.swim(idx, a.x, a.y, 0, 0);
          floatField.swim(idx, a.x, a.y, 0, 0);
          shadowOpacityAttr.setX(idx, 0);
          return;
        }

        const cLen = cfg.school.length * a.size;
        let dx = a.tx - a.x;
        let dy = a.ty - a.y;
        if (dx * dx + dy * dy < 2.5) {
          pickTarget(a, ++targetCounter);
          dx = a.tx - a.x;
          dy = a.ty - a.y;
        }

        const len = Math.hypot(dx, dy) || 1;
        let dirX = dx / len;
        let dirY = dy / len;

        // Avoid crowding other fish
        for (let j = 0; j < agents.length; j++) {
          if (j === idx) continue;
          const ox = a.x - agents[j].x;
          const oy = a.y - agents[j].y;
          const od = Math.hypot(ox, oy);
          if (od < cfg.school.spacing && od > 0.001) {
            const rep = ((cfg.school.spacing - od) / cfg.school.spacing) * 1.5;
            dirX += (ox / od) * rep;
            dirY += (oy / od) * rep;
          }
        }

        // Stay inside pond ellipse
        const rxn = (a.x - cfg.area.x) / cfg.area.rx;
        const ryn = (a.y - cfg.area.y) / cfg.area.ry;
        const ell = Math.hypot(rxn, ryn);
        if (ell > 0.72) {
          dirX -= rxn * (ell - 0.72) * 8;
          dirY -= ryn * (ell - 0.72) * 8;
        }

        // Steer around floating sheet & shoreline
        const aheadX = a.x + 3.0 * Math.cos(a.heading);
        const aheadY = a.y + 3.0 * Math.sin(a.heading);
        if (isBlocked(aheadX, aheadY) || isOnShore(aheadX, aheadY, -0.35)) {
          const awaySheet = Math.cos(a.heading) * (a.y - clearRect.y) - Math.sin(a.heading) * (a.x - clearRect.x) > 0 ? 1 : -1;
          dirX += -Math.sin(a.heading) * awaySheet * 3.5;
          dirY += Math.cos(a.heading) * awaySheet * 3.5;
          if (isBlocked(a.tx, a.ty) || isOnShore(a.tx, a.ty, -0.35)) pickTarget(a, ++targetCounter);
        }

        let turnDelta = Math.atan2(dirY, dirX) - a.heading;
        turnDelta = Math.atan2(Math.sin(turnDelta), Math.cos(turnDelta));
        const maxTurn = cfg.school.turn * (1 + 1.2 * a.boost) * dt;
        a.heading += MathUtils.clamp(turnDelta, -maxTurn, maxTurn);
        a.speed = cfg.school.speed * a.pace * (1 + a.boost);
        a.boost = Math.max(0, a.boost - 0.9 * dt);
        a.x += Math.cos(a.heading) * a.speed * dt;
        a.y += Math.sin(a.heading) * a.speed * dt;

        const maxDepthHere = Math.max(WATER_Z - shoreElevation(a.x, a.y) - 0.15, cfg.depth.shallow);
        const depthTgt = Math.min(a.depthTarget, maxDepthHere);
        a.depth += MathUtils.clamp(depthTgt - a.depth, -cfg.depth.drift * dt * 4, cfg.depth.drift * dt);
        a.phase = (a.phase + dt * (cfg.swim.beat + a.speed * cfg.swim.beatPerSpeed)) % (200 * Math.PI);
        a.bend += (MathUtils.clamp(0.9 * turnDelta, -1, 1) - a.bend) * Math.min(1, 3 * dt);

        const shallowFactor = MathUtils.clamp(1 - a.depth / Math.max(cfg.wake.reach, 0.05), 0, 1);
        const wakeStr = cfg.wake.strength * shallowFactor * (1 + a.boost * 0.08) * a.size;
        const follow = 1 - Math.exp(-dt / Math.max(cfg.wake.follow, 0.001));
        const wx = a.x + Math.cos(a.heading) * cLen * cfg.wake.at;
        const wy = a.y + Math.sin(a.heading) * cLen * cfg.wake.at;
        if (!a.wake.placed) {
          a.wake.x = wx;
          a.wake.y = wy;
          a.wake.dx = Math.cos(a.heading);
          a.wake.dy = Math.sin(a.heading);
          a.wake.placed = true;
        }
        a.wake.x += (wx - a.wake.x) * follow;
        a.wake.y += (wy - a.wake.y) * follow;
        a.wake.dx = Math.cos(a.heading);
        a.wake.dy = Math.sin(a.heading);
        a.wake.strength += (wakeStr - a.wake.strength) * follow;

        water.swim(idx, a.wake.x, a.wake.y, a.wake.strength, cfg.wake.radius * a.size, a.wake.dx * cLen * cfg.wake.length * 0.5, a.wake.dy * cLen * cfg.wake.length * 0.5);
        floatField.swim(idx, a.x, a.y, cfg.wake.pushRadius * a.size, cfg.wake.push * shallowFactor);

        const z = WATER_Z - a.depth;
        rig.holder.position.set(a.x, a.y, z);
        rig.holder.rotation.z = a.heading;
        rig.holder.scale.setScalar(cLen / 1.488);
        rig.data.depth = a.depth;

        rig.bones.forEach((b, bIdx) => b.quaternion.copy(rig.unbent[bIdx]));
        rig.mixer.update((dt * (cfg.swim.beat + a.speed * cfg.swim.beatPerSpeed) * 1.5) / (2 * Math.PI));
        bendQuat.setFromAxisAngle(bendAxis, (-a.bend * cfg.swim.bend) / Math.max(rig.bones.length, 1));
        rig.bones.forEach((b, bIdx) => {
          rig.unbent[bIdx].copy(b.quaternion);
          b.quaternion.multiply(bendQuat);
        });

        const distBed = Math.max(0.1, z - bedZ);
        posTmp.set(a.x + 0.35 * distBed, a.y - 0.45 * distBed, 0);
        quatTmp.setFromAxisAngle(zAxis, a.heading - Math.PI / 2);
        scaleTmp.set(cLen * 0.38, cLen * 0.88, 1);
        matTmp.compose(posTmp, quatTmp, scaleTmp);
        shadowMesh.setMatrixAt(idx, matTmp);
        shadowOpacityAttr.setX(idx, 0.42);
      });

      shadowMesh.instanceMatrix.needsUpdate = true;
      shadowOpacityAttr.needsUpdate = true;
    },
    dispose() {
      rigs.forEach((r) => {
        r.mixer.stopAllAction();
        r.mixer.uncacheRoot(r.mixer.getRoot());
        r.holder.traverse((obj: any) => {
          if (obj instanceof SkinnedMesh) obj.skeleton.dispose();
        });
      });
      shadowGeo.dispose();
      shadowMat.dispose();
      bodyMat.dispose();
      finMat.dispose();
    },
  };
}

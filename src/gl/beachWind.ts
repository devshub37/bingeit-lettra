import {
  DoubleSide,
  Group,
  Mesh,
  MeshBasicNodeMaterial,
  PlaneGeometry,
  Vector2,
} from 'three/webgpu';
import {
  color,
  exp,
  float,
  mix,
  positionLocal,
  sin,
  smoothstep,
  uniform,
  uv,
  vec3,
} from 'three/tsl';

export interface WindGust {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  strength: number;
  age: number;
  ttl: number;
  radialBias: number;
}

export interface BeachWindHandle {
  root: Group;
  moveWind(x: number, y: number, groundZ: number): void;
  liftWind(): void;
  burst(x: number, y: number, groundZ: number): void;
  update(time: number, dt: number, reducedMotion: boolean): void;
  sampleAt(x: number, y: number, out: WindSample): void;
  dispose(): void;
}

export interface WindSample {
  fx: number;
  fy: number;
  lift: number;
  swirl: number;
}

interface RibbonSlot {
  mesh: Mesh;
  uProgress: any;
  uSeed: any;
  uIntensity: any;
  active: boolean;
  age: number;
  ttl: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  angle: number;
  baseScaleX: number;
}

const MAX_RIBBONS = 20;
const MAX_GUSTS = 16;

export function createBeachWind(): BeachWindHandle {
  const root = new Group();
  root.name = 'beach cursor wind wisps';

  const geo = new PlaneGeometry(1.0, 0.24, 14, 1);
  const uvNode = uv();

  const ribbons: RibbonSlot[] = [];
  const materials: MeshBasicNodeMaterial[] = [];

  for (let i = 0; i < MAX_RIBBONS; i++) {
    const uProgress = uniform(0);
    const uSeed = uniform(i * 1.37);
    const uIntensity = uniform(0);

    // Tapered airstream silhouette: sharp leading filament, soft middle plume, silky trailing wisp
    const along = smoothstep(0.0, 0.24, uvNode.x).mul(smoothstep(1.0, 0.36, uvNode.x));
    const centeredY = uvNode.y.sub(0.5);
    const cross = exp(centeredY.mul(centeredY).mul(-26.0));
    const coreLine = exp(centeredY.mul(centeredY).mul(-120.0)).mul(0.55);

    // Sinuous travelling breeze whip along ribbon Y & subtle gentle loft along Z
    const phase = uProgress.mul(9.0).add(uSeed);
    const waveY = sin(uvNode.x.mul(7.2).sub(phase))
      .mul(0.11)
      .mul(smoothstep(0.0, 0.45, uvNode.x));
    const waveZ = sin(uvNode.x.mul(5.4).sub(phase).add(1.1))
      .mul(0.06)
      .mul(along);

    const alphaFade = sin(smoothstep(0.0, 1.0, uProgress).mul(Math.PI));

    const mat = new MeshBasicNodeMaterial({
      side: DoubleSide,
      transparent: true,
      depthWrite: false,
    });
    mat.positionNode = positionLocal.add(vec3(float(0), waveY, waveZ));
    mat.colorNode = mix(color('#f6e2b4'), color('#fffdf4'), along.mul(0.75));
    mat.opacityNode = along
      .mul(cross.add(coreLine))
      .mul(alphaFade)
      .mul(uIntensity)
      .mul(0.46);

    const mesh = new Mesh(geo, mat);
    mesh.visible = false;
    mesh.renderOrder = 3.6;
    mesh.frustumCulled = false;

    materials.push(mat);
    root.add(mesh);

    ribbons.push({
      mesh,
      uProgress,
      uSeed,
      uIntensity,
      active: false,
      age: 0,
      ttl: 0.55,
      x: 0,
      y: 0,
      z: 0,
      vx: 0,
      vy: 0,
      angle: 0,
      baseScaleX: 1.4,
    });
  }

  let ribbonCursor = 0;
  let hasPrev = false;
  const prevPos = new Vector2();
  const smoothVel = new Vector2();
  let accumDist = 0;
  let lastGroundZ = 0.25;
  let lastMoveMs = 0;

  const gusts: WindGust[] = [];

  function spawnRibbon(x: number, y: number, groundZ: number, vx: number, vy: number, speed: number, offsetSide = 0) {
    const slot = ribbons[ribbonCursor];
    ribbonCursor = (ribbonCursor + 1) % MAX_RIBBONS;

    const angle = Math.atan2(vy, vx);
    const perpX = -Math.sin(angle);
    const perpY = Math.cos(angle);
    const driftSpeed = Math.min(Math.max(speed * 0.42, 1.4), 7.5);

    slot.active = true;
    slot.age = 0;
    slot.ttl = 0.48 + (ribbonCursor % 3) * 0.08;
    slot.x = x + perpX * offsetSide;
    slot.y = y + perpY * offsetSide;
    slot.z = groundZ + 0.16 + ((ribbonCursor * 37) % 10) * 0.018;
    slot.vx = Math.cos(angle) * driftSpeed;
    slot.vy = Math.sin(angle) * driftSpeed;
    slot.angle = angle + (Math.sin(ribbonCursor * 2.1) * 0.08);
    slot.baseScaleX = Math.min(Math.max(1.2 + speed * 0.17, 1.35), 3.3);

    slot.uSeed.value = (ribbonCursor * 1.9 + performance.now() * 0.003) % 24;
    slot.uIntensity.value = Math.min(0.5 + speed * 0.12, 1.0);
    slot.uProgress.value = 0;

    slot.mesh.position.set(slot.x, slot.y, slot.z);
    slot.mesh.rotation.set(0, 0, slot.angle);
    slot.mesh.scale.set(slot.baseScaleX, 0.85 + (ribbonCursor % 2) * 0.35, 1);
    slot.mesh.visible = true;
  }

  function pushGust(x: number, y: number, vx: number, vy: number, radius: number, strength: number, ttl: number, radialBias = 0) {
    if (gusts.length >= MAX_GUSTS) gusts.shift();
    gusts.push({
      x,
      y,
      vx,
      vy,
      radius,
      strength,
      age: 0,
      ttl,
      radialBias,
    });
  }

  return {
    root,
    moveWind(x: number, y: number, groundZ: number) {
      lastGroundZ = groundZ;
      const now = performance.now();
      if (!hasPrev) {
        prevPos.set(x, y);
        lastMoveMs = now;
        hasPrev = true;
        return;
      }

      const dx = x - prevPos.x;
      const dy = y - prevPos.y;
      const dist = Math.hypot(dx, dy);
      const dt = Math.min(Math.max((now - lastMoveMs) / 1000, 0.008), 0.06);
      prevPos.set(x, y);
      lastMoveMs = now;

      if (dist < 0.015 || dist > 8) return;

      const instVx = dx / dt;
      const instVy = dy / dt;
      smoothVel.x += (instVx - smoothVel.x) * 0.45;
      smoothVel.y += (instVy - smoothVel.y) * 0.45;
      const speed = Math.min(smoothVel.length(), 18);

      if (speed < 0.35) return;

      // Record wind wake impulse along the glide
      pushGust(
        x,
        y,
        smoothVel.x,
        smoothVel.y,
        2.8 + Math.min(speed * 0.18, 1.5),
        Math.min(0.4 + speed * 0.24, 3.6),
        0.52,
        0.18,
      );

      // Emit graceful parallel sunlit wind filaments along the cursor's flow
      accumDist += dist;
      if (accumDist >= 0.38) {
        accumDist = 0;
        const side = (ribbonCursor % 2 === 0 ? 1 : -1) * (0.14 + (ribbonCursor % 3) * 0.14);
        spawnRibbon(x, y, groundZ, smoothVel.x, smoothVel.y, speed, side);
        if (speed > 3.6) {
          spawnRibbon(x, y, groundZ + 0.05, smoothVel.x * 1.1, smoothVel.y * 1.1, speed * 0.85, -side * 1.35);
        }
      }
    },
    liftWind() {
      hasPrev = false;
      smoothVel.set(0, 0);
      accumDist = 0;
    },
    burst(x: number, y: number, groundZ: number) {
      lastGroundZ = groundZ;
      // Swirling wind gust burst across nearby beach sand on land click
      pushGust(x, y, 0, 0, 4.4, 3.8, 0.65, 1.0);
      for (let k = 0; k < 5; k++) {
        const a = (k / 5) * Math.PI * 2 + 0.2;
        const vx = Math.cos(a) * 6.5;
        const vy = Math.sin(a) * 6.5;
        spawnRibbon(x + Math.cos(a) * 0.45, y + Math.sin(a) * 0.45, groundZ, vx, vy, 6.5, 0);
      }
    },
    update(_time: number, dt: number, reducedMotion: boolean) {

      if (reducedMotion) {
        for (const r of ribbons) {
          r.active = false;
          r.mesh.visible = false;
        }
        gusts.length = 0;
        return;
      }

      // Advance active gusts along wind direction & age them out
      for (let i = gusts.length - 1; i >= 0; i--) {
        const g = gusts[i];
        g.age += dt;
        if (g.age >= g.ttl) {
          gusts.splice(i, 1);
          continue;
        }
        g.x += g.vx * dt * 0.25;
        g.y += g.vy * dt * 0.25;
      }

      // Advance visible breeze ribbons smoothly forward and expand gracefully
      for (const r of ribbons) {
        if (!r.active) continue;
        r.age += dt;
        const t = r.age / r.ttl;
        if (t >= 1) {
          r.active = false;
          r.mesh.visible = false;
          continue;
        }

        const drag = Math.exp(-dt * 2.1);
        r.vx *= drag;
        r.vy *= drag;
        r.x += r.vx * dt;
        r.y += r.vy * dt;

        r.uProgress.value = t;
        r.mesh.position.set(r.x, r.y, Math.max(r.z, lastGroundZ + 0.14) + Math.sin(t * Math.PI) * 0.12);
        r.mesh.scale.x = r.baseScaleX * (0.75 + t * 0.85);
      }
    },
    sampleAt(x: number, y: number, out: WindSample) {
      let fx = 0;
      let fy = 0;
      let lift = 0;
      let swirl = 0;

      for (const g of gusts) {
        const dx = x - g.x;
        const dy = y - g.y;
        const d2 = dx * dx + dy * dy;
        const r2 = g.radius * g.radius;
        if (d2 >= r2) continue;

        const d = Math.sqrt(d2);
        const falloff = Math.pow(1 - d / g.radius, 1.6);
        const fade = Math.max(0, 1 - g.age / g.ttl);
        const gain = falloff * fade * g.strength;

        if (g.radialBias > 0.5 && d > 1e-4) {
          // Expanding swirl gust from click
          const nx = dx / d;
          const ny = dy / d;
          fx += (nx * 0.8 - ny * 0.65) * gain * 2.2;
          fy += (ny * 0.8 + nx * 0.65) * gain * 2.2;
          lift += gain * 0.95;
          swirl += gain * 1.4;
        } else {
          // Directional airflow following cursor stroke
          fx += g.vx * falloff * fade * 0.55;
          fy += g.vy * falloff * fade * 0.55;
          // Gentle transverse eddy pull toward/around cursor centerline
          const vLen = Math.max(Math.hypot(g.vx, g.vy), 0.01);
          const side = (dx * (-g.vy / vLen) + dy * (g.vx / vLen));
          fx += (-g.vy / vLen) * side * gain * 0.35;
          fy += (g.vx / vLen) * side * gain * 0.35;
          lift += gain * 0.55;
          swirl += gain * 0.9;
        }
      }

      out.fx = fx;
      out.fy = fy;
      out.lift = lift;
      out.swirl = swirl;
    },
    dispose() {
      geo.dispose();
      materials.forEach((m) => m.dispose());
    },
  };
}

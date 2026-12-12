import {
  DataTexture,
  DoubleSide,
  Group,
  LinearFilter,
  Mesh,
  MeshBasicNodeMaterial,
  PlaneGeometry,
  RedFormat,
  RepeatWrapping,
  Texture,
  Vector2,
} from 'three/webgpu';
import {
  clamp,
  color,
  dot,
  float,
  mix,
  mx_fractal_noise_float,
  mx_noise_float,
  positionLocal,
  smoothstep,
  texture,
  uniform,
  uv,
  vec2,
  vec3,
} from 'three/tsl';
import { SHEET_PLACE, WATER_Z } from './config';
import { createBeachWind, WindSample } from './beachWind';

// Curved southern sandy beach shoreline housing the bingeIT note (appears below pond on vertical scroll)
const SHORE_AREA = {
  origin: new Vector2(-26, -48),
  size: new Vector2(52, 36),
  reach: 3.5,
};

const BEACH_CURVE = {
  plateau: 0.12,
  top: 0.14,
  round: 0.05,
  drop: 0.28,
  reach: 0.34,
  slope: 0.08,
};

function smooth(e0: number, e1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

/** Transforms world (x, y) into beach note-aligned local coordinates (sx, sy). */
function toBeachLocal(x: number, y: number): { sx: number; sy: number } {
  const dx = x - SHEET_PLACE.x;
  const dy = y - SHEET_PLACE.y;
  const c = Math.cos(SHEET_PLACE.yaw);
  const s = Math.sin(SHEET_PLACE.yaw);
  return {
    sx: dx * c + dy * s,
    sy: -dx * s + dy * c,
  };
}

/** Signed inland distance from the curved water line (negative = northern pond, positive = dry southern beach plateau). */
function signedBeachU(sx: number, sy: number): number {
  // Gently curved northern shoreline across the top & top-left of the note so water meets sand as you scroll down
  const uRot = -sy * 0.94 + sx * 0.34;
  const vRot = sx * 0.94 + sy * 0.34;
  const bayCurve = 0.022 * vRot * vRot;
  const waveWiggle =
    0.3 * (0.6 * Math.sin(0.55 * vRot + 1.1) + 0.28 * Math.sin(1.45 * vRot + 0.4) + 0.12 * Math.sin(3.4 * vRot - 0.8));
  return uRot + 3.45 - bayCurve + waveWiggle;
}

/** Smoothly shapes beach elevation from submerged pond bed (-0.52) to sand plateau (+0.12..+0.26). */
export function shoreElevation(x: number, y: number): number {
  const { sx, sy } = toBeachLocal(x, y);
  const u = signedBeachU(sx, sy);

  // Softly stabilize sand plateau directly under & around the paper note
  const noteDist = Math.max(Math.abs(sx) - SHEET_PLACE.width / 2, Math.abs(sy) - SHEET_PLACE.height / 2, 0);
  const flatten = 1 - smooth(0.25, 1.1, noteDist);

  const { plateau, top, round, drop, reach, slope } = BEACH_CURVE;
  const uEff = u / (1 + 1.15 * flatten);
  const ramp = Math.min(Math.max(top - uEff + round, 0), 2 * round);
  const distDown = (ramp * ramp) / (4 * round) + Math.max(top - uEff - round, 0);
  const baseProfile = plateau - drop * (1 - Math.exp(-distDown / reach)) - slope * distDown;

  // Subtle sand berm and natural micro-dunes inland behind the note (flat directly beneath note)
  const inlandRise = 0.18 * smooth(2.8, 8.8, u) * (1 - flatten);
  const microRipple =
    0.04 * (0.6 * Math.sin(1.5 * x + 0.3) * Math.sin(1.2 * y - 0.7) + 0.4 * Math.sin(0.55 * x - 0.85 * y + 2.0));
  const dryMask = smooth(0, 0.7, u);

  return WATER_Z + Math.max(-0.56, baseProfile + (1 - flatten) * (inlandRise + microRipple * dryMask));
}

export function isOnShore(x: number, y: number, margin = 0): boolean {
  return shoreElevation(x, y) > WATER_Z + margin;
}

export interface PondShore {
  root: Group;
  distanceTexture: Texture;
  origin: Vector2;
  size: Vector2;
  reach: number;
  scatterBeachProps(leafAtlas: Texture, flowerAtlas: Texture): void;
  blowWind(x: number, y: number): void;
  gustBurst(x: number, y: number): void;
  liftWind(): void;
  sampleWind(x: number, y: number, out: WindSample): void;
  update(time: number, dt: number, reducedMotion: boolean): void;
  dispose(): void;
}

export function createPondShore(opts?: {
  segsX?: number;
  segsY?: number;
  texCols?: number;
  texRows?: number;
  leafCount?: number;
}): PondShore {
  const { origin, size, reach } = SHORE_AREA;
  const cols = opts?.texCols ?? 220;
  const rows = opts?.texRows ?? 168;
  const targetLeafCount = opts?.leafCount ?? 34;

  // Bake water-side distance from shoreline into Red channel for coastal foam & shallow refraction
  const data = new Uint8Array(cols * rows);
  const cellW = size.x / (cols - 1);
  const cellH = size.y / (rows - 1);
  const elevGrid = new Float32Array(cols * rows);

  for (let r = 0; r < rows; r++) {
    const wy = origin.y + (1 - r / (rows - 1)) * size.y;
    for (let c = 0; c < cols; c++) {
      const wx = origin.x + (c / (cols - 1)) * size.x;
      elevGrid[r * cols + c] = shoreElevation(wx, wy) - WATER_Z;
    }
  }

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const idx = r * cols + c;
      if (elevGrid[idx] > 0) {
        data[idx] = 0;
        continue;
      }
      // Estimate outward perpendicular distance using elevation gradient
      const gx = (elevGrid[r * cols + Math.min(cols - 1, c + 1)] - elevGrid[r * cols + Math.max(0, c - 1)]) / (2 * cellW);
      const gy = (elevGrid[Math.max(0, r - 1) * cols + c] - elevGrid[Math.min(rows - 1, r + 1) * cols + c]) / (2 * cellH);
      const grad = Math.max(Math.hypot(gx, gy), 0.14);
      const approxDist = Math.abs(elevGrid[idx]) / grad;
      const norm = Math.max(0, Math.min(1, approxDist / reach));
      data[idx] = Math.round(norm * 255);
    }
  }

  const distanceTexture = new DataTexture(data, cols, rows, RedFormat);
  distanceTexture.minFilter = LinearFilter;
  distanceTexture.magFilter = LinearFilter;
  distanceTexture.wrapS = RepeatWrapping;
  distanceTexture.wrapT = RepeatWrapping;
  distanceTexture.needsUpdate = true;

  // Shore terrain mesh covering shallow cove -> wide warm dry sand beach horizon
  const geo = new PlaneGeometry(size.x, size.y, opts?.segsX ?? 220, opts?.segsY ?? 160);
  geo.translate(origin.x + size.x / 2, origin.y + size.y / 2, 0);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    pos.setZ(i, shoreElevation(x, y));
  }
  geo.computeVertexNormals();

  // Prune invisible deep-bed triangles safely outside the shore apron
  const idxAttr = geo.getIndex();
  if (idxAttr) {
    const kept: number[] = [];
    for (let i = 0; i < idxAttr.count; i += 3) {
      const a = idxAttr.getX(i);
      const b = idxAttr.getX(i + 1);
      const c = idxAttr.getX(i + 2);
      if (pos.getZ(a) > WATER_Z - 0.52 || pos.getZ(b) > WATER_Z - 0.52 || pos.getZ(c) > WATER_Z - 0.52) {
        kept.push(a, b, c);
      }
    }
    geo.setIndex(kept);
  }

  // Lettra-faithful multi-tone warm sand + wet tide margin + canopy dapple shadows
  const pXY = positionLocal.xy;
  const elev = positionLocal.z.sub(WATER_Z);

  const sandWash = mx_noise_float(vec3(pXY.mul(0.55).add(9), 0));
  const fineGrain = mx_noise_float(vec3(pXY.mul(6.8).add(vec2(4.4, 9.1)), 1.3));
  const streak = mx_noise_float(vec3(pXY.x.mul(18), pXY.y.mul(4.5), 2.1)).mul(0.03);

  const dryTone = mix(color('#e4c68f'), color('#efdcb3'), smoothstep(-0.35, 0.45, fineGrain))
    .mul(sandWash.mul(0.14).add(1))
    .add(streak);

  // Darken shimmering wet sand band right at the waterline [elev: -0.10 .. +0.085]
  const wetWander = sandWash.mul(0.035);
  const wetMask = float(1).sub(smoothstep(0.015, 0.085, elev.sub(wetWander)));
  const wetSand = mix(dryTone, dryTone.mul(color('#9d7142')), wetMask.mul(0.68));

  // Warm fallen humus / organic beach pockets well back onto the dry beach
  const litterPatch = mx_fractal_noise_float(vec3(pXY.mul(0.42), 3.7));
  const inlandFactor = smoothstep(0.05, 0.14, elev);
  const withLitter = mix(wetSand, color('#a86838'), smoothstep(0.12, 0.48, litterPatch).mul(0.36).mul(inlandFactor));

  // Sunlit tree-canopy dappled shadow across sand (sun vector matching bed shadows)
  const sunUV = vec2(dot(pXY, vec2(0.77, 0.63)), dot(pXY, vec2(-0.63, 0.77)).div(1.4));
  const dappleNoise = mx_fractal_noise_float(vec3(sunUV.mul(0.28).add(vec2(3.1, 7.7)), 0.5));
  const dappleMask = smoothstep(-0.18, 0.38, dappleNoise);
  const shadedSand = mix(withLitter.mul(color('#7f6041')), withLitter, mix(0.45, 1.0, dappleMask));

  const mat = new MeshBasicNodeMaterial({ transparent: true, depthWrite: true });
  mat.colorNode = shadedSand;
  mat.opacityNode = smoothstep(WATER_Z - 0.46, WATER_Z - 0.14, positionLocal.z);

  const beachMesh = new Mesh(geo, mat);
  beachMesh.name = 'pond sandy beach';
  beachMesh.renderOrder = -0.9;

  const root = new Group();
  root.name = 'pond shore group';
  root.add(beachMesh);

  const wind = createBeachWind();
  root.add(wind.root);

  interface BeachLeafBody {
    mesh: Mesh;
    shadow: Mesh;
    restX: number;
    restY: number;
    restTurn: number;
    scale: number;
    x: number;
    y: number;
    vx: number;
    vy: number;
    zLift: number;
    vz: number;
    turn: number;
    spin: number;
    tiltX: number;
    tiltY: number;
    phase: number;
    flutter: number;
  }

  const beachLeaves: BeachLeafBody[] = [];
  const propsDisposables: Array<{ dispose(): void }> = [];
  const _windSample: WindSample = { fx: 0, fy: 0, lift: 0, swirl: 0 };

  function hash01(seed: number): number {
    const v = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
    return v - Math.floor(v);
  }

  function scatterBeachProps(leafAtlas: Texture, flowerAtlas: Texture): void {
    const propGroup = new Group();
    propGroup.name = 'beach leaves and flowers';

    const leafGeo = new PlaneGeometry(0.68, 0.58);
    const shadowGeo = new PlaneGeometry(0.68, 0.58);
    const flowerGeo = new PlaneGeometry(0.56, 0.52);

    const makePropMat = (atlas: Texture, cols: number, rows: number, cellX: number, cellY: number) => {
      const m = new MeshBasicNodeMaterial({ side: DoubleSide, transparent: true, depthWrite: false });
      const s = texture(atlas, uv().add(vec2(cellX, cellY)).div(vec2(cols, rows)));
      m.colorNode = s.rgb;
      m.opacityNode = s.a;
      m.alphaTestNode = float(0.42);
      propsDisposables.push(m);
      return m;
    };

    const leafMats = [
      makePropMat(leafAtlas, 3, 2, 0, 0),
      makePropMat(leafAtlas, 3, 2, 1, 0),
      makePropMat(leafAtlas, 3, 2, 2, 0),
      makePropMat(leafAtlas, 3, 2, 0, 1),
      makePropMat(leafAtlas, 3, 2, 1, 1),
      makePropMat(leafAtlas, 3, 2, 2, 1),
    ];

    const flowerMats = [
      makePropMat(flowerAtlas, 3, 2, 0, 0),
      makePropMat(flowerAtlas, 3, 2, 1, 0),
    ];

    const shadowMat = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
    const shadowFadeU = uniform(1).onObjectUpdate(({ object }: any) => object?.userData?.shadowFade ?? 1);
    const shSample = texture(leafAtlas, uv().div(vec2(3, 2)));
    shadowMat.colorNode = vec3(0.18, 0.11, 0.05);
    shadowMat.opacityNode = clamp(shSample.a.mul(0.32), 0, 0.35).mul(shadowFadeU);
    propsDisposables.push(leafGeo, shadowGeo, flowerGeo, shadowMat);

    // Scatter natural fallen leaves along the sandy beach surrounding the note (never covering the text area)
    let placed = 0;
    for (let i = 0; i < 200 && placed < targetLeafCount; i++) {
      const wx = SHEET_PLACE.x - 5.8 + hash01(i * 3.1 + 11) * 11.6;
      const wy = SHEET_PLACE.y - 4.8 + hash01(i * 5.7 + 23) * 10.6;
      const elev = shoreElevation(wx, wy) - WATER_Z;
      if (elev < 0.022) continue;

      const { sx, sy } = toBeachLocal(wx, wy);
      // Keep the center reading area of the sheet unobstructed (allow perimeter frame touches)
      if (Math.abs(sx) < SHEET_PLACE.width * 0.47 && Math.abs(sy) < SHEET_PLACE.height * 0.47) continue;

      const sc = 0.65 + hash01(i + 41) * 0.52;
      const rotZ = hash01(i + 97) * Math.PI * 2;
      const z = WATER_Z + elev + 0.015;

      const lm = new Mesh(leafGeo, leafMats[placed % leafMats.length]);
      lm.position.set(wx, wy, z);
      lm.rotation.z = rotZ;
      lm.scale.setScalar(sc);
      lm.renderOrder = 0.3;

      const sh = new Mesh(shadowGeo, shadowMat);
      sh.position.set(wx - 0.08, wy - 0.1, z - 0.006);
      sh.rotation.z = rotZ;
      sh.scale.setScalar(sc * 1.04);
      sh.renderOrder = 0.1;

      propGroup.add(sh, lm);
      beachLeaves.push({
        mesh: lm,
        shadow: sh,
        restX: wx,
        restY: wy,
        restTurn: rotZ,
        scale: sc,
        x: wx,
        y: wy,
        vx: 0,
        vy: 0,
        zLift: 0,
        vz: 0,
        turn: rotZ,
        spin: 0,
        tiltX: 0,
        tiltY: 0,
        phase: i * 1.13,
        flutter: (i % 2 === 0 ? 1 : -1) * (0.65 + hash01(i + 19) * 0.7),
      });
      placed++;
    }

    // Add 4 small shoreline flowers near wet northern sand edge
    let flowers = 0;
    for (let i = 0; i < 80 && flowers < 4; i++) {
      const wx = SHEET_PLACE.x - 4.8 + hash01(i * 7.3 + 5) * 9.6;
      const wy = SHEET_PLACE.y + 0.6 + hash01(i * 9.1 + 17) * 4.8;
      const elev = shoreElevation(wx, wy) - WATER_Z;
      if (elev < 0.01 || elev > 0.095) continue;
      const fm = new Mesh(flowerGeo, flowerMats[flowers % flowerMats.length]);
      fm.position.set(wx, wy, WATER_Z + elev + 0.02);
      fm.rotation.z = hash01(i + 301) * Math.PI * 2;
      fm.scale.setScalar(0.75 + hash01(i + 333) * 0.35);
      fm.renderOrder = 0.35;
      propGroup.add(fm);
      flowers++;
    }

    root.add(propGroup);
  }

  function update(time: number, dt: number, reducedMotion: boolean): void {
    wind.update(time, dt, reducedMotion);

    if (reducedMotion) return;

    const gravity = 4.6;
    for (const lf of beachLeaves) {
      wind.sampleAt(lf.x, lf.y, _windSample);

      // Horizontal aerodynamic push & curl from cursor wind
      const gustAccel = 3.2;
      lf.vx += (_windSample.fx * gustAccel + Math.sin(time * 7 + lf.phase) * _windSample.lift * 0.8) * dt;
      lf.vy += (_windSample.fy * gustAccel + Math.cos(time * 6.3 + lf.phase) * _windSample.lift * 0.8) * dt;

      // Vertical lift when swept by fast breeze
      if (_windSample.lift > 0.05) {
        lf.vz += _windSample.lift * (3.6 + 0.9 * Math.sin(lf.phase)) * dt;
        lf.spin += _windSample.swirl * lf.flutter * 5.2 * dt;
      }

      // Soft spring return toward balanced scatter positions once settled back onto sand
      const airborne = lf.zLift > 0.03;
      const spring = airborne ? 0.16 : 0.72;
      lf.vx += (lf.restX - lf.x) * spring * dt;
      lf.vy += (lf.restY - lf.y) * spring * dt;

      // Air drag & ground sand friction
      const dragXY = Math.exp(-(airborne ? 2.4 : 5.8) * dt);
      lf.vx *= dragXY;
      lf.vy *= dragXY;

      lf.x += lf.vx * dt;
      lf.y += lf.vy * dt;

      // Gently keep beach leaves on southern dry sand above waterline and outside central reading copy
      const groundElev = shoreElevation(lf.x, lf.y) - WATER_Z;
      if (groundElev < 0.015) {
        lf.y -= 0.08;
        lf.vy = -Math.abs(lf.vy) * 0.4;
      }
      const { sx, sy } = toBeachLocal(lf.x, lf.y);
      const padW = SHEET_PLACE.width * 0.44;
      const padH = SHEET_PLACE.height * 0.44;
      if (Math.abs(sx) < padW && Math.abs(sy) < padH) {
        // Skim softly around note perimeter instead of settling across body text
        const pushOutX = padW - Math.abs(sx);
        const pushOutY = padH - Math.abs(sy);
        if (pushOutX < pushOutY) lf.vx += Math.sign(sx || lf.flutter) * 3.5 * dt;
        else lf.vy += Math.sign(sy || 1) * 3.5 * dt;
      }

      // Vertical bounce / flutter settle
      lf.vz -= gravity * dt;
      lf.zLift += lf.vz * dt;
      if (lf.zLift > 1.2) {
        lf.zLift = 1.2;
        lf.vz = Math.min(0, lf.vz * 0.35);
      }
      if (lf.zLift <= 0) {
        lf.zLift = 0;
        lf.vz = Math.abs(lf.vz) > 0.65 ? -lf.vz * 0.18 : 0;
      }

      // Spin & 3D tilt flutter while lifted in wind
      lf.spin *= Math.exp(-(airborne ? 1.8 : 6.2) * dt);
      const speedMag = Math.hypot(lf.vx, lf.vy);
      lf.turn += (lf.spin + lf.flutter * speedMag * 0.15) * dt;
      // Gently align rest turn when calm
      const restDelta = Math.atan2(Math.sin(lf.restTurn - lf.turn), Math.cos(lf.restTurn - lf.turn));
      if (!airborne && speedMag < 0.15) {
        lf.turn += restDelta * Math.min(1, dt * 1.2);
      }

      const targetTiltX = airborne ? Math.sin(time * 9.5 + lf.phase) * 0.52 : 0;
      const targetTiltY = airborne ? Math.cos(time * 8.2 + lf.phase) * 0.48 : 0;
      lf.tiltX += (targetTiltX - lf.tiltX) * Math.min(1, dt * 12);
      lf.tiltY += (targetTiltY - lf.tiltY) * Math.min(1, dt * 12);

      const baseZ = WATER_Z + Math.max(0.015, groundElev);
      lf.mesh.position.set(lf.x, lf.y, baseZ + 0.016 + lf.zLift);
      lf.mesh.rotation.set(lf.tiltX, lf.tiltY, lf.turn);
      lf.mesh.scale.setScalar(lf.scale * (1 + lf.zLift * 0.12));
      lf.mesh.renderOrder = lf.zLift > 0.05 ? 3.45 : 0.3;

      const shadowFade = Math.max(0, 1 - lf.zLift * 0.95);
      const shX = lf.x - 0.08 - lf.zLift * 0.32;
      const shY = lf.y - 0.1 - lf.zLift * 0.42;
      const shLocal = toBeachLocal(shX, shY);
      const overSheet =
        Math.abs(shLocal.sx) < SHEET_PLACE.width * 0.60 &&
        Math.abs(shLocal.sy) < SHEET_PLACE.height * 0.60;
      lf.shadow.visible = shadowFade > 0.02 && !overSheet;
      lf.shadow.userData.shadowFade = shadowFade;
      lf.shadow.position.set(shX, shY, baseZ + 0.008);
      lf.shadow.rotation.z = lf.turn;
      lf.shadow.scale.setScalar(lf.scale * Math.max(0.55, 1.04 - lf.zLift * 0.25));
    }
  }

  return {
    root,
    distanceTexture,
    origin,
    size,
    reach,
    scatterBeachProps,
    blowWind(x: number, y: number) {
      wind.moveWind(x, y, shoreElevation(x, y));
    },
    gustBurst(x: number, y: number) {
      wind.burst(x, y, shoreElevation(x, y));
    },
    liftWind() {
      wind.liftWind();
    },
    sampleWind(x: number, y: number, out: WindSample) {
      wind.sampleAt(x, y, out);
    },
    update,
    dispose() {
      wind.dispose();
      geo.dispose();
      mat.dispose();
      distanceTexture.dispose();
      propsDisposables.forEach((d) => d.dispose());
    },
  };
}

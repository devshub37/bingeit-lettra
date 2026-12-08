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
  uv,
  vec2,
  vec3,
} from 'three/tsl';
import { SHEET_PLACE, WATER_Z } from './config';

// Lettra-faithful curved eastern sandy beach shoreline housing the bingeIT note
const SHORE_AREA = {
  origin: new Vector2(11, -21),
  size: new Vector2(26, 38),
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

/** Signed inland distance from the curved water line (negative = pond, positive = dry beach plateau). */
function signedBeachU(sx: number, sy: number): number {
  // Shoreline curves gently around ~sx = -3.15 so the full note sits comfortably on dry warm sand
  // while the sparkling shallow shoreline stays visible on the left side of the Beach Note camera.
  const bayCurve = 0.03 * sy * sy;
  const waveWiggle =
    0.32 * (0.6 * Math.sin(0.65 * sy + 1.2) + 0.28 * Math.sin(1.7 * sy + 0.4) + 0.12 * Math.sin(3.9 * sy - 0.8));
  return sx + 3.15 - bayCurve + waveWiggle;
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
  dispose(): void;
}

export function createPondShore(): PondShore {
  const { origin, size, reach } = SHORE_AREA;
  const cols = 192;
  const rows = 280;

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

  // High-density shore terrain mesh covering shallow cove -> warm dry sand beach
  const geo = new PlaneGeometry(size.x, size.y, 160, 220);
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

  const propsDisposables: Array<{ dispose(): void }> = [];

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
    const shSample = texture(leafAtlas, uv().div(vec2(3, 2)));
    shadowMat.colorNode = vec3(0.18, 0.11, 0.05);
    shadowMat.opacityNode = clamp(shSample.a.mul(0.32), 0, 0.35);
    propsDisposables.push(leafGeo, shadowGeo, flowerGeo, shadowMat);

    // Scatter natural fallen leaves along the sandy beach surrounding the note (never covering the text area)
    let placed = 0;
    for (let i = 0; i < 160 && placed < 28; i++) {
      const wx = SHEET_PLACE.x - 4.2 + hash01(i * 3.1 + 11) * 10.8;
      const wy = SHEET_PLACE.y - 7.4 + hash01(i * 5.7 + 23) * 14.8;
      const elev = shoreElevation(wx, wy) - WATER_Z;
      if (elev < 0.025) continue;

      const { sx, sy } = toBeachLocal(wx, wy);
      // Keep the center reading area of the sheet unobstructed (allow perimeter frame touches)
      if (Math.abs(sx) < SHEET_PLACE.width * 0.46 && Math.abs(sy) < SHEET_PLACE.height * 0.46) continue;

      const sc = 0.85 + hash01(i + 41) * 0.65;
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
      placed++;
    }

    // Add 4 small shoreline flowers near wet sand edge
    let flowers = 0;
    for (let i = 0; i < 60 && flowers < 4; i++) {
      const wx = SHEET_PLACE.x - 4.2 + hash01(i * 7.3 + 5) * 4.5;
      const wy = SHEET_PLACE.y - 5.2 + hash01(i * 9.1 + 17) * 10.4;
      const elev = shoreElevation(wx, wy) - WATER_Z;
      if (elev < 0.01 || elev > 0.095) continue;
      const fm = new Mesh(flowerGeo, flowerMats[flowers % flowerMats.length]);
      fm.position.set(wx, wy, WATER_Z + elev + 0.02);
      fm.rotation.z = hash01(i + 301) * Math.PI * 2;
      fm.scale.setScalar(0.95 + hash01(i + 333) * 0.45);
      fm.renderOrder = 0.35;
      propGroup.add(fm);
      flowers++;
    }

    root.add(propGroup);
  }

  return {
    root,
    distanceTexture,
    origin,
    size,
    reach,
    scatterBeachProps,
    dispose() {
      geo.dispose();
      mat.dispose();
      distanceTexture.dispose();
      propsDisposables.forEach((d) => d.dispose());
    },
  };
}

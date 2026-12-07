import {
  DataTexture,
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
  color,
  dot,
  float,
  length,
  max,
  min,
  mix,
  mx_noise_float,
  positionLocal,
  sin,
  smoothstep,
  texture,
  vec2,
  vec3,
} from 'three/tsl';
import { WATER_Z } from './config';

// Gentle organic shore arc along the far-top-right pond edge so the pond has natural shoreline framing
// while keeping the main camera view & sheet area cleanly immersed in water.
export function shoreElevation(x: number, y: number): number {
  const arc = y - 14.2 + 0.08 * (x - 4) * (x - 4) * 0.14 + Math.sin(x * 0.28) * 0.85;
  const leftBank = -x - 16.5 + Math.cos(y * 0.25) * 0.9;
  const d = Math.max(arc, leftBank);
  return WATER_Z + Math.max(-0.5, Math.min(2.2, d * 0.36));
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
  dispose(): void;
}

export function createPondShore(): PondShore {
  const origin = new Vector2(-24, -18);
  const size = new Vector2(54, 42);
  const cols = 192;
  const rows = 152;
  const reach = 3.5;

  // Precompute normalized distance from shoreline for water foam & wet sand band
  const data = new Uint8Array(cols * rows);
  for (let r = 0; r < rows; r++) {
    const wy = origin.y + (1 - r / (rows - 1)) * size.y;
    for (let c = 0; c < cols; c++) {
      const wx = origin.x + (c / (cols - 1)) * size.x;
      const elev = shoreElevation(wx, wy) - WATER_Z;
      const norm = Math.max(0, Math.min(1, (-elev) / reach));
      data[r * cols + c] = Math.round(norm * 255);
    }
  }
  const distanceTexture = new DataTexture(data, cols, rows, RedFormat);
  distanceTexture.minFilter = LinearFilter;
  distanceTexture.magFilter = LinearFilter;
  distanceTexture.wrapS = RepeatWrapping;
  distanceTexture.wrapT = RepeatWrapping;
  distanceTexture.needsUpdate = true;

  // Build sandy shore bank mesh only where ground rises near/above water
  const geo = new PlaneGeometry(size.x, size.y, 128, 96);
  geo.translate(origin.x + size.x / 2, origin.y + size.y / 2, 0);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    pos.setZ(i, shoreElevation(x, y));
  }
  geo.computeVertexNormals();

  const idx = geo.getIndex();
  if (idx) {
    const kept: number[] = [];
    for (let i = 0; i < idx.count; i += 3) {
      const a = idx.getX(i);
      const b = idx.getX(i + 1);
      const c = idx.getX(i + 2);
      if (pos.getZ(a) > WATER_Z - 0.35 || pos.getZ(b) > WATER_Z - 0.35 || pos.getZ(c) > WATER_Z - 0.35) {
        kept.push(a, b, c);
      }
    }
    geo.setIndex(kept);
  }

  const pXY = positionLocal.xy;
  const distUV = pXY.sub(vec2(origin.x, origin.y)).div(vec2(size.x, size.y));
  const inlandDist = texture(distanceTexture, vec2(distUV.x, float(1).sub(distUV.y))).r.mul(reach);
  const sandWash = mx_noise_float(vec3(pXY.mul(0.7).add(9), 0));
  const fineGrain = mx_noise_float(vec3(pXY.mul(6.3).add(vec2(4.4, 9.1)), 0));
  const wetBand = float(1).sub(smoothstep(0.05, 0.25, positionLocal.z.sub(WATER_Z)));
  const sandBase = color('#d9924a')
    .mul(sandWash.mul(0.18).add(1))
    .mul(mix(0.86, 1.1, smoothstep(-0.3, 0.4, fineGrain)));
  const wetSand = mix(sandBase, sandBase.mul(0.72), wetBand);
  const litterNoise = mx_noise_float(vec3(pXY.mul(0.45), 1.7));
  const withLitter = mix(wetSand, color('#a8552a'), smoothstep(0.1, 0.45, litterNoise).mul(0.42));
  const dapple = smoothstep(-0.2, 0.5, mx_noise_float(vec3(pXY.div(4.5).add(vec2(3.1, 7.7)), 0)));
  const shaded = withLitter.mul(mix(0.55, 1.05, dapple));

  const mat = new MeshBasicNodeMaterial({ transparent: true });
  mat.colorNode = shaded;
  mat.opacityNode = smoothstep(WATER_Z - 0.32, WATER_Z - 0.02, positionLocal.z);

  const bankMesh = new Mesh(geo, mat);
  bankMesh.name = 'pond shore bank';
  bankMesh.renderOrder = -0.6;

  const root = new Group();
  root.name = 'pond shore';
  root.add(bankMesh);

  return {
    root,
    distanceTexture,
    origin,
    size,
    reach,
    dispose() {
      geo.dispose();
      mat.dispose();
      distanceTexture.dispose();
    },
  };
}

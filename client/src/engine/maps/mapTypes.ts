import * as THREE from 'three';
import { GraphicsSettings, MapId } from '../../types/game.types';
import { disposeObject3D } from '../disposeObject3D';

export const ROAD_HALF = 3.5;
export const DITCH_W = 1.0;
export const ROAD_EDGE = ROAD_HALF + DITCH_W;
export const SAMPLES = 1000;
export const CELL = 30;

export interface CurveSample {
  u: number;
  p: THREE.Vector3;
  t: THREE.Vector3;
  ht: THREE.Vector3;
  right: THREE.Vector3;
}

export interface RoadInfo {
  dist: number;
  roadY: number;
  u: number;
  lat: number;
  idx: number;
}

export interface SurfaceInfo {
  y: number;
  rough: number;
  surface: string;
  grip?: number;
  drag?: number;
}

export interface SpawnTransform {
  u: number;
  lat?: number;
  distToStart?: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
}

export interface Obstacle {
  x: number;
  z: number;
  r: number;
  foliageR?: number;
  type: 'tree' | 'rock' | 'bush' | 'barrier';
}

export interface KnockableProp {
  mesh: THREE.InstancedMesh;
  index: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  r: number;
  knocked: boolean;
  settled: boolean;
  vx: number;
  vy: number;
  vz: number;
  tilt: number;
  tiltVel: number;
  spinVel: number;
  fallAxis: THREE.Vector3;
}

export interface DriftRing {
  id: number;
  u: number;
  x: number;
  y: number;
  z: number;
  hx: number;
  hz: number;
  radius: number;
  collected: boolean;
  group: THREE.Group;
  setCollected: (collected: boolean) => void;
}

export interface MapAtmosphereConfig {
  skyColor: number;
  fogConfig: {
    color: number;
    density: number;
  };
  cameraFar: number;
  hemiSkyColor: number;
  hemiGroundColor: number;
  ambientIntensity: number;
  sunColor: number;
  sunIntensity: number;
}

export interface WorldInstance {
  mapId: MapId;
  group: THREE.Group;
  atmosphere: MapAtmosphereConfig;
  isOpenTrack: boolean;
  startU: number;
  finishU: number;
  curve: THREE.CatmullRomCurve3;
  curveLength: number;
  samples: CurveSample[];
  obstacles: Obstacle[];
  knockableProps: KnockableProp[];
  driftRings: DriftRing[];
  resetDriftRings: () => void;
  knockProp: (prop: KnockableProp, carVx: number, carVz: number) => void;
  updateKnockableProps: (dt: number) => void;
  getClosestRoadInfo: (x: number, z: number, out?: RoadInfo) => RoadInfo;
  getTerrainHeight: (x: number, z: number) => number;
  getSurfaceInfo: (x: number, z: number, out?: SurfaceInfo) => SurfaceInfo;
  getFreeRoamSpawn: () => SpawnTransform;
  getGridSpawn: (slotIndex?: number) => SpawnTransform;
  getFinishLineSpawn: (distBefore?: number) => SpawnTransform;
  getResetSpawn?: (x: number, z: number) => SpawnTransform;
  updateDynamicWorld?: (carX: number, carZ: number) => void;
  setGraphicsQuality?: (settings: GraphicsSettings) => void;
  dispose: () => void;
}

export type MapBuildResult = WorldInstance;

export function mulberry32(a: number): () => number {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const smoothstep = (e0: number, e1: number, x: number): number => {
  const t = THREE.MathUtils.clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};

export interface ColoredPart {
  geo: THREE.BufferGeometry;
  color: number;
}

export function mergeColored(parts: ColoredPart[]): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const col: number[] = [];

  parts.forEach(({ geo, color }) => {
    const g = geo.index ? geo.toNonIndexed() : geo;
    const c = new THREE.Color(color);
    const p = g.attributes.position.array;
    const n = g.attributes.normal.array;
    for (let i = 0; i < p.length; i++) {
      pos.push(p[i]);
      nor.push(n[i]);
    }
    for (let i = 0; i < p.length / 3; i++) {
      col.push(c.r, c.g, c.b);
    }
    if (g !== geo) g.dispose();
    geo.dispose();
  });

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  out.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return out;
}

export function createSignTexture(
  text: string,
  subtext: string,
  bgColor: string,
  textColor: string,
  accentColor: string
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 192;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = bgColor;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.fillStyle = accentColor;
    ctx.fillRect(0, 0, canvas.width, 18);
    ctx.fillRect(0, canvas.height - 18, canvas.width, 18);

    ctx.fillStyle = textColor;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 78px "Chakra Petch", sans-serif';
    ctx.fillText(text, canvas.width / 2, subtext ? 82 : 96);

    if (subtext) {
      ctx.font = 'bold 30px "Plus Jakarta Sans", sans-serif';
      ctx.fillStyle = accentColor;
      ctx.fillText(subtext, canvas.width / 2, 140);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function createZzzNeonSignTexture(
  title: string,
  subtitle: string,
  bgHex: string,
  primaryHex: string,
  accentHex: string,
  vertical = false
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = vertical ? 192 : 512;
  canvas.height = vertical ? 512 : 192;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = bgHex;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Subtle scanline / CRT texture
    ctx.fillStyle = 'rgba(255, 255, 255, 0.045)';
    for (let y = 0; y < canvas.height; y += 6) {
      ctx.fillRect(0, y, canvas.width, 2);
    }

    // Outer technical frame & diagonal ZZZ hazard slashes
    ctx.strokeStyle = primaryHex;
    ctx.lineWidth = 6;
    ctx.strokeRect(8, 8, canvas.width - 16, canvas.height - 16);

    ctx.fillStyle = accentHex;
    if (vertical) {
      ctx.fillRect(14, 14, canvas.width - 28, 22);
      ctx.fillRect(14, canvas.height - 36, canvas.width - 28, 22);
      for (let i = 0; i < 4; i++) {
        ctx.fillRect(22 + i * 38, 44, 20, 8);
      }
      ctx.save();
      ctx.translate(canvas.width / 2, canvas.height / 2);
      ctx.rotate(-Math.PI / 2);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = primaryHex;
      ctx.font = '900 58px "Chakra Petch", sans-serif';
      ctx.fillText(title, 0, -18);
      ctx.fillStyle = accentHex;
      ctx.font = '700 24px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(subtitle, 0, 32);
      ctx.restore();
    } else {
      ctx.fillRect(14, 14, 24, canvas.height - 28);
      ctx.fillRect(canvas.width - 38, 14, 24, canvas.height - 28);
      for (let i = 0; i < 6; i++) {
        ctx.fillRect(50 + i * 28, 20, 14, 10);
      }
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = primaryHex;
      ctx.font = '900 66px "Chakra Petch", sans-serif';
      ctx.fillText(title, canvas.width / 2, 86);
      ctx.fillStyle = accentHex;
      ctx.font = '700 26px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(subtitle, canvas.width / 2, 142);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function createManholeTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#1b2029';
    ctx.fillRect(0, 0, 128, 128);
    ctx.strokeStyle = '#333b4a';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(64, 64, 54, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = '#11151c';
    ctx.lineWidth = 3;
    for (const r of [22, 36, 46]) {
      ctx.beginPath();
      ctx.arc(64, 64, r, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.fillStyle = '#0d1016';
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      ctx.fillRect(64 + Math.cos(a) * 28 - 4, 64 + Math.sin(a) * 28 - 4, 8, 8);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function createBeveledCurbGeometry(
  width: number,
  height: number,
  length: number
): THREE.BufferGeometry {
  const hw = width * 0.5;
  const bevel = Math.min(width * 0.28, height * 0.55);
  const shape = new THREE.Shape();
  shape.moveTo(-hw, 0);
  shape.lineTo(hw, 0);
  shape.lineTo(hw, height - bevel);
  shape.lineTo(hw - bevel, height);
  shape.lineTo(-hw + bevel, height);
  shape.lineTo(-hw, height - bevel);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: length,
    bevelEnabled: false,
    steps: 1,
  });
  geo.translate(0, 0, -length * 0.5);
  geo.computeVertexNormals();
  return geo;
}

export function createCorrugatedGuardrailGeometry(segLen: number): THREE.BufferGeometry {
  // W-beam metallic rail + two steel I-posts + reflective top flange
  return mergeColored([
    { geo: new THREE.BoxGeometry(0.14, 0.72, 0.14).translate(0, 0.36, -segLen * 0.28), color: 0x475569 },
    { geo: new THREE.BoxGeometry(0.14, 0.72, 0.14).translate(0, 0.36, segLen * 0.28), color: 0x475569 },
    { geo: new THREE.BoxGeometry(0.16, 0.12, segLen).translate(0, 0.66, 0), color: 0xdbe3ee },
    { geo: new THREE.BoxGeometry(0.12, 0.14, segLen).translate(0, 0.54, 0), color: 0x94a3b8 },
    { geo: new THREE.BoxGeometry(0.16, 0.12, segLen).translate(0, 0.42, 0), color: 0xdbe3ee },
  ]);
}

export function disposeGroupResources(root: THREE.Group, textures: THREE.Texture[]): void {
  const extraMaterials = Array.isArray(root.userData?.extraMaterials)
    ? (root.userData.extraMaterials as THREE.Material[])
    : [];
  disposeObject3D(root, extraMaterials, textures);
}

const GRID_BIAS = 32768;
const GRID_STRIDE = 65536;

export function createSpatialRoadLookup(
  samples: CurveSample[],
  sampleCount: number,
  curve: THREE.CatmullRomCurve3,
  isOpenTrack = false
) {
  const roadGrid = new Map<number, number[]>();
  for (let i = 0; i < sampleCount; i++) {
    const { p } = samples[i];
    const key = (Math.floor(p.x / CELL) + GRID_BIAS) * GRID_STRIDE + (Math.floor(p.z / CELL) + GRID_BIAS);
    let bucket = roadGrid.get(key);
    if (!bucket) {
      bucket = [];
      roadGrid.set(key, bucket);
    }
    bucket.push(i);
  }

  const defaultOut: RoadInfo = { dist: 0, roadY: 0, u: 0, lat: 0, idx: 0 };

  return function getClosestRoadInfo(x: number, z: number, out?: RoadInfo): RoadInfo {
    const cx = Math.floor(x / CELL);
    const cz = Math.floor(z / CELL);
    let bestIdx = -1;
    let bestDistSq = Infinity;

    for (let i = -2; i <= 2; i++) {
      const rowKey = (cx + i + GRID_BIAS) * GRID_STRIDE;
      for (let j = -2; j <= 2; j++) {
        const arr = roadGrid.get(rowKey + (cz + j + GRID_BIAS));
        if (!arr) continue;
        for (let k = 0; k < arr.length; k++) {
          const idx = arr[k];
          const p = samples[idx].p;
          const dx = p.x - x;
          const dz = p.z - z;
          const dSq = dx * dx + dz * dz;
          if (dSq < bestDistSq) {
            bestDistSq = dSq;
            bestIdx = idx;
          }
        }
      }
    }

    if (bestIdx === -1) {
      for (let idx = 0; idx < sampleCount; idx++) {
        const p = samples[idx].p;
        const dx = p.x - x;
        const dz = p.z - z;
        const dSq = dx * dx + dz * dz;
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          bestIdx = idx;
        }
      }
    }

    let bestDist = Infinity;
    let bestRoadY = samples[bestIdx].p.y;
    let bestU = samples[bestIdx].u;
    let bestLat = 0;

    for (let oIdx = 0; oIdx < 2; oIdx++) {
      const offset = oIdx === 0 ? -1 : 0;
      let i0: number;
      let i1: number;
      if (isOpenTrack) {
        i0 = bestIdx + offset;
        if (i0 < 0 || i0 >= sampleCount) continue;
        i1 = i0 + 1;
      } else {
        i0 = (bestIdx + offset + sampleCount) % sampleCount;
        i1 = (i0 + 1) % sampleCount;
      }

      const s0 = samples[i0];
      const s1 = samples[i1];
      const vx = s1.p.x - s0.p.x;
      const vz = s1.p.z - s0.p.z;
      const lenSq = vx * vx + vz * vz || 1;
      const t = THREE.MathUtils.clamp(((x - s0.p.x) * vx + (z - s0.p.z) * vz) / lenSq, 0, 1);
      const px = s0.p.x + vx * t;
      const pz = s0.p.z + vz * t;
      const py = s0.p.y + (s1.p.y - s0.p.y) * t;
      const dx = x - px;
      const dz = z - pz;
      const d = Math.hypot(dx, dz);
      if (d < bestDist) {
        bestDist = d;
        bestRoadY = py;
        bestU = (i0 + t) / sampleCount;
        const rx = s0.right.x + (s1.right.x - s0.right.x) * t;
        const rz = s0.right.z + (s1.right.z - s0.right.z) * t;
        bestLat = dx * rx + dz * rz;
      }
    }

    void curve;
    const res = out ?? defaultOut;
    res.dist = bestDist;
    res.roadY = bestRoadY;
    res.u = isOpenTrack ? THREE.MathUtils.clamp(bestU, 0, 1) : bestU % 1;
    res.lat = bestLat;
    res.idx = bestIdx;
    return res;
  };
}

export function buildCheckerLine(
  width: number,
  y: number,
  cols: number,
  rows = 2,
  tileD = 0.55
): THREE.Group {
  const group = new THREE.Group();
  const tileW = width / cols;
  const tileMat = new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true });
  const tileGeo = new THREE.BoxGeometry(tileW, 0.03, tileD);
  const inst = new THREE.InstancedMesh(tileGeo, tileMat, rows * cols);
  const dummy = new THREE.Object3D();
  const white = new THREE.Color(0xf5f5f5);
  const black = new THREE.Color(0x16181c);
  let idx = 0;

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      dummy.position.set((c - cols / 2 + 0.5) * tileW, y, (r - (rows - 1) / 2) * tileD);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      inst.setMatrixAt(idx, dummy.matrix);
      inst.setColorAt(idx, (r + c) % 2 ? black : white);
      idx++;
    }
  }
  inst.instanceMatrix.needsUpdate = true;
  if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
  inst.receiveShadow = true;
  group.add(inst);
  return group;
}

export function buildGantryArch(
  spanWidth: number,
  bannerText: string,
  subText: string,
  textures: THREE.Texture[],
  isStartLights = false
): THREE.Group {
  const arch = new THREE.Group();
  const halfSpan = spanWidth / 2 + 1.1;
  const height = 6.8;
  const dummy = new THREE.Object3D();

  const steelMat = new THREE.MeshLambertMaterial({ color: 0x2f3540, flatShading: true });
  const pillarSegMat = new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true });

  const baseInst = new THREE.InstancedMesh(new THREE.BoxGeometry(1.1, 0.8, 1.1), steelMat, 2);
  baseInst.castShadow = true;
  const segInst = new THREE.InstancedMesh(new THREE.BoxGeometry(0.62, 1.0, 0.62), pillarSegMat, 12);
  segInst.castShadow = true;

  const redColor = new THREE.Color(0xd62828);
  const whiteColor = new THREE.Color(0xf4f5f7);
  let segIdx = 0;

  [-halfSpan, halfSpan].forEach((px, bIdx) => {
    dummy.position.set(px, 0.4, 0);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    baseInst.setMatrixAt(bIdx, dummy.matrix);

    for (let seg = 0; seg < 6; seg++) {
      dummy.position.set(px, 1.3 + seg * 1.0, 0);
      dummy.updateMatrix();
      segInst.setMatrixAt(segIdx, dummy.matrix);
      segInst.setColorAt(segIdx, seg % 2 === 0 ? redColor : whiteColor);
      segIdx++;
    }
  });
  baseInst.instanceMatrix.needsUpdate = true;
  segInst.instanceMatrix.needsUpdate = true;
  if (segInst.instanceColor) segInst.instanceColor.needsUpdate = true;
  arch.add(baseInst, segInst);

  const beam = new THREE.Mesh(new THREE.BoxGeometry(spanWidth + 3.0, 0.65, 0.8), steelMat);
  beam.position.set(0, height + 0.1, 0);
  beam.castShadow = true;
  arch.add(beam);

  const bannerTex = createSignTexture(bannerText, subText, '#181b22', '#ffffff', '#ffb703');
  textures.push(bannerTex);
  const bannerMat = new THREE.MeshLambertMaterial({ map: bannerTex, flatShading: true });
  const boardWidth = Math.min(spanWidth * 0.82, 14);
  const board = new THREE.Mesh(new THREE.BoxGeometry(boardWidth, 2.0, 0.25), steelMat);
  board.position.set(0, height - 0.8, 0);
  board.castShadow = true;
  arch.add(board);

  const faceGeo = new THREE.PlaneGeometry(boardWidth - 0.3, 1.75);
  const frontFace = new THREE.Mesh(faceGeo, bannerMat);
  frontFace.position.set(0, height - 0.8, 0.14);
  arch.add(frontFace);

  const backFace = new THREE.Mesh(faceGeo, bannerMat);
  backFace.position.set(0, height - 0.8, -0.14);
  backFace.rotation.y = Math.PI;
  arch.add(backFace);

  if (isStartLights) {
    const podMat = new THREE.MeshLambertMaterial({ color: 0x121418, flatShading: true });
    const lightMat = new THREE.MeshStandardMaterial({
      color: 0xff2a2a,
      emissive: 0xd62828,
      emissiveIntensity: 0.9,
      flatShading: true,
    });
    const podCount = 5;
    const podInst = new THREE.InstancedMesh(new THREE.BoxGeometry(0.68, 0.9, 0.35), podMat, podCount);
    const bulbInst = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.2, 0.2, 0.4, 8), lightMat, podCount);
    for (let i = 0; i < podCount; i++) {
      const lx = (i - (podCount - 1) / 2) * 1.15;
      dummy.position.set(lx, height - 2.3, 0);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      podInst.setMatrixAt(i, dummy.matrix);

      dummy.position.set(lx, height - 2.3, 0.02);
      dummy.rotation.set(Math.PI / 2, 0, 0);
      dummy.updateMatrix();
      bulbInst.setMatrixAt(i, dummy.matrix);
    }
    podInst.instanceMatrix.needsUpdate = true;
    bulbInst.instanceMatrix.needsUpdate = true;
    arch.add(podInst, bulbInst);
  }

  return arch;
}

export function buildDriftRingsAtIndices(
  root: THREE.Group,
  samples: CurveSample[],
  selectedIndices: number[],
  ringRadius: number
): { driftRings: DriftRing[]; resetDriftRings: () => void } {
  if (selectedIndices.length === 0) {
    return { driftRings: [], resetDriftRings: () => {} };
  }

  const amberRingMat = new THREE.MeshStandardMaterial({
    color: 0xffb703,
    emissive: 0xff7b00,
    emissiveIntensity: 0.95,
    roughness: 0.25,
    metalness: 0.2,
    flatShading: true,
  });
  const amberGlowMat = new THREE.MeshBasicMaterial({
    color: 0xffd166,
    transparent: true,
    opacity: 0.3,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const greenRingMat = new THREE.MeshStandardMaterial({
    color: 0x22c55e,
    emissive: 0x00e676,
    emissiveIntensity: 1.0,
    roughness: 0.22,
    metalness: 0.2,
    flatShading: true,
  });
  const greenGlowMat = new THREE.MeshBasicMaterial({
    color: 0x69f0ae,
    transparent: true,
    opacity: 0.36,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const pylonMat = new THREE.MeshLambertMaterial({ color: 0x222831, flatShading: true });
  const existingExtra = Array.isArray(root.userData.extraMaterials)
    ? (root.userData.extraMaterials as THREE.Material[])
    : [];
  existingExtra.push(amberRingMat, amberGlowMat, greenRingMat, greenGlowMat, pylonMat);
  root.userData.extraMaterials = existingExtra;

  const outerArchGeo = new THREE.TorusGeometry(ringRadius, 0.24, 6, 14, Math.PI);
  const innerArchGeo = new THREE.TorusGeometry(Math.max(1.5, ringRadius - 0.42), 0.1, 5, 14, Math.PI);
  const glowBandGeo = new THREE.RingGeometry(
    Math.max(1.2, ringRadius - 0.56),
    ringRadius - 0.14,
    14,
    1,
    0,
    Math.PI
  );
  const pylonGeo = new THREE.BoxGeometry(0.64, 1.2, 0.64);
  const beaconGeo = new THREE.OctahedronGeometry(0.32, 0);
  const crownGeo = new THREE.OctahedronGeometry(0.42, 0);

  const driftRings: DriftRing[] = selectedIndices.map((sampleIdx, ringIdx) => {
    const s = samples[sampleIdx];
    const group = new THREE.Group();
    group.position.set(s.p.x, s.p.y, s.p.z);
    group.rotation.order = 'YXZ';
    group.rotation.y = Math.atan2(s.ht.x, s.ht.z);

    const outerArch = new THREE.Mesh(outerArchGeo, amberRingMat);
    outerArch.position.set(0, 0.5, 0);
    outerArch.castShadow = true;

    const innerArch = new THREE.Mesh(innerArchGeo, amberRingMat);
    innerArch.position.set(0, 0.5, 0);

    const glowBand = new THREE.Mesh(glowBandGeo, amberGlowMat);
    glowBand.position.set(0, 0.5, 0);

    const leftPylon = new THREE.Mesh(pylonGeo, pylonMat);
    leftPylon.position.set(-ringRadius, 0.55, 0);
    leftPylon.castShadow = true;

    const rightPylon = new THREE.Mesh(pylonGeo, pylonMat);
    rightPylon.position.set(ringRadius, 0.55, 0);
    rightPylon.castShadow = true;

    const leftBeacon = new THREE.Mesh(beaconGeo, amberRingMat);
    leftBeacon.position.set(-ringRadius, 1.35, 0);

    const rightBeacon = new THREE.Mesh(beaconGeo, amberRingMat);
    rightBeacon.position.set(ringRadius, 1.35, 0);

    const crown = new THREE.Mesh(crownGeo, amberRingMat);
    crown.position.set(0, ringRadius + 0.95, 0);

    group.add(
      outerArch,
      innerArch,
      glowBand,
      leftPylon,
      rightPylon,
      leftBeacon,
      rightBeacon,
      crown
    );
    root.add(group);

    const ringObj: DriftRing = {
      id: ringIdx,
      u: s.u,
      x: s.p.x,
      y: s.p.y,
      z: s.p.z,
      hx: s.ht.x,
      hz: s.ht.z,
      radius: ringRadius + 0.75,
      collected: false,
      group,
      setCollected: (collected: boolean) => {
        if (ringObj.collected === collected) return;
        ringObj.collected = collected;
        const rMat = collected ? greenRingMat : amberRingMat;
        const gMat = collected ? greenGlowMat : amberGlowMat;
        outerArch.material = rMat;
        innerArch.material = rMat;
        leftBeacon.material = rMat;
        rightBeacon.material = rMat;
        crown.material = rMat;
        glowBand.material = gMat;
      },
    };
    return ringObj;
  });

  const resetDriftRings = () => {
    for (const r of driftRings) {
      r.setCollected(false);
    }
  };

  return { driftRings, resetDriftRings };
}

export function buildDriftRingsForTrack(
  root: THREE.Group,
  samples: CurveSample[],
  startU: number,
  curveLength: number,
  ringRadius: number,
  minTurnAngle: number,
  isOpenTrack = false,
  finishU = 1
): { driftRings: DriftRing[]; resetDriftRings: () => void } {
  const sampleCount = samples.length - 1;
  const turnAngles = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    if (isOpenTrack && (i < 10 || i > sampleCount - 11)) {
      turnAngles[i] = 0;
      continue;
    }
    const sPrev = samples[(i - 10 + sampleCount) % sampleCount];
    const sNext = samples[(i + 10) % sampleCount];
    const crossY = sPrev.ht.x * sNext.ht.z - sPrev.ht.z * sNext.ht.x;
    turnAngles[i] = Math.abs(Math.asin(THREE.MathUtils.clamp(crossY, -1, 1)));
  }

  const candidates: Array<{ idx: number; score: number }> = [];
  for (let i = 0; i < sampleCount; i++) {
    const a = turnAngles[i];
    if (a < minTurnAngle) continue;
    const prevA = turnAngles[(i - 1 + sampleCount) % sampleCount];
    const nextA = turnAngles[(i + 1) % sampleCount];
    if (a >= prevA && a >= nextA) {
      const u = samples[i].u;
      if (isOpenTrack) {
        if ((u - startU) * curveLength < 34) continue;
        if ((finishU - u) * curveLength < 30) continue;
      } else {
        const duStart = Math.min(Math.abs(u - startU), 1 - Math.abs(u - startU));
        if (duStart * curveLength < 34) continue;
      }
      candidates.push({ idx: i, score: a });
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  const selectedIndices: number[] = [];
  const minGapDist = 62;
  for (const cand of candidates) {
    const u = samples[cand.idx].u;
    const tooClose = selectedIndices.some((selIdx) => {
      const selU = samples[selIdx].u;
      const du = isOpenTrack
        ? Math.abs(u - selU)
        : Math.min(Math.abs(u - selU), 1 - Math.abs(u - selU));
      return du * curveLength < minGapDist;
    });
    if (!tooClose) {
      selectedIndices.push(cand.idx);
    }
  }
  selectedIndices.sort((a, b) => a - b);

  return buildDriftRingsAtIndices(root, samples, selectedIndices, ringRadius);
}

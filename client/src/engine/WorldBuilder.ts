import * as THREE from 'three';
import { MapId, normalizeMapId } from '../types/game.types';

export const ROAD_HALF = 3.5;
export const DITCH_W = 1.0;
export const ROAD_EDGE = ROAD_HALF + DITCH_W;
export const SAMPLES = 1000;
const CELL = 30;
const BUMPY_ZONES: [number, number][] = [
  [0.16, 0.25],
  [0.47, 0.56],
  [0.77, 0.86],
];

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

export interface WorldInstance {
  mapId: MapId;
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
  getClosestRoadInfo: (x: number, z: number) => RoadInfo;
  getTerrainHeight: (x: number, z: number) => number;
  getSurfaceInfo: (x: number, z: number) => SurfaceInfo;
  getFreeRoamSpawn: () => SpawnTransform;
  getGridSpawn: (slotIndex?: number) => SpawnTransform;
  getFinishLineSpawn: (distBefore?: number) => SpawnTransform;
  dispose: () => void;
}

function mulberry32(a: number): () => number {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const smoothstep = (e0: number, e1: number, x: number): number => {
  const t = THREE.MathUtils.clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};

interface ColoredPart {
  geo: THREE.BufferGeometry;
  color: number;
}

function mergeColored(parts: ColoredPart[]): THREE.BufferGeometry {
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

function createSignTexture(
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

function disposeGroupResources(root: THREE.Group, textures: THREE.Texture[]): void {
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.isMesh) {
      mesh.geometry?.dispose();
      if (Array.isArray(mesh.material)) {
        mesh.material.forEach((m) => m.dispose());
      } else {
        mesh.material?.dispose();
      }
    }
  });
  textures.forEach((t) => t.dispose());
}

function createSpatialRoadLookup(samples: CurveSample[], sampleCount: number, curve: THREE.CatmullRomCurve3) {
  const roadGrid = new Map<string, number[]>();
  for (let i = 0; i < sampleCount; i++) {
    const { p } = samples[i];
    const key = Math.floor(p.x / CELL) + ',' + Math.floor(p.z / CELL);
    if (!roadGrid.has(key)) roadGrid.set(key, []);
    roadGrid.get(key)!.push(i);
  }

  return function getClosestRoadInfo(x: number, z: number): RoadInfo {
    const cx = Math.floor(x / CELL);
    const cz = Math.floor(z / CELL);
    let bestIdx = -1;
    let bestDistSq = Infinity;

    for (let i = -2; i <= 2; i++) {
      for (let j = -2; j <= 2; j++) {
        const arr = roadGrid.get(cx + i + ',' + (cz + j));
        if (!arr) continue;
        for (const idx of arr) {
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

    for (const offset of [-1, 0]) {
      const i0 = (bestIdx + offset + sampleCount) % sampleCount;
      const i1 = (i0 + 1) % sampleCount;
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
    return { dist: bestDist, roadY: bestRoadY, u: bestU % 1, lat: bestLat, idx: bestIdx };
  };
}

function buildCheckerLine(
  width: number,
  y: number,
  cols: number,
  rows = 2,
  tileD = 0.55
): THREE.Group {
  const group = new THREE.Group();
  const tileW = width / cols;
  const wMat = new THREE.MeshLambertMaterial({ color: 0xf5f5f5, flatShading: true });
  const bMat = new THREE.MeshLambertMaterial({ color: 0x16181c, flatShading: true });
  const tileGeo = new THREE.BoxGeometry(tileW, 0.03, tileD);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const m = new THREE.Mesh(tileGeo, (r + c) % 2 ? bMat : wMat);
      m.position.set((c - cols / 2 + 0.5) * tileW, y, (r - (rows - 1) / 2) * tileD);
      m.receiveShadow = true;
      group.add(m);
    }
  }
  return group;
}

function buildGantryArch(
  spanWidth: number,
  bannerText: string,
  subText: string,
  textures: THREE.Texture[],
  isStartLights = false
): THREE.Group {
  const arch = new THREE.Group();
  const halfSpan = spanWidth / 2 + 1.1;
  const height = 6.8;

  const steelMat = new THREE.MeshLambertMaterial({ color: 0x2f3540, flatShading: true });
  const redMat = new THREE.MeshLambertMaterial({ color: 0xd62828, flatShading: true });
  const whiteMat = new THREE.MeshLambertMaterial({ color: 0xf4f5f7, flatShading: true });

  [-halfSpan, halfSpan].forEach((px) => {
    const base = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.8, 1.1), steelMat);
    base.position.set(px, 0.4, 0);
    base.castShadow = true;
    arch.add(base);

    for (let seg = 0; seg < 6; seg++) {
      const segMesh = new THREE.Mesh(
        new THREE.BoxGeometry(0.62, 1.0, 0.62),
        seg % 2 === 0 ? redMat : whiteMat
      );
      segMesh.position.set(px, 1.3 + seg * 1.0, 0);
      segMesh.castShadow = true;
      arch.add(segMesh);
    }
  });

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

  const frontFace = new THREE.Mesh(new THREE.PlaneGeometry(boardWidth - 0.3, 1.75), bannerMat);
  frontFace.position.set(0, height - 0.8, 0.14);
  arch.add(frontFace);

  const backFace = new THREE.Mesh(new THREE.PlaneGeometry(boardWidth - 0.3, 1.75), bannerMat);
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
    for (let i = 0; i < podCount; i++) {
      const lx = (i - (podCount - 1) / 2) * 1.15;
      const box = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.9, 0.35), podMat);
      box.position.set(lx, height - 2.3, 0);
      arch.add(box);

      const bulbFront = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.4, 8), lightMat);
      bulbFront.rotation.x = Math.PI / 2;
      bulbFront.position.set(lx, height - 2.3, 0.02);
      arch.add(bulbFront);
    }
  }

  return arch;
}

function buildDriftRingsForTrack(
  root: THREE.Group,
  samples: CurveSample[],
  startU: number,
  curveLength: number,
  ringRadius: number,
  minTurnAngle: number
): { driftRings: DriftRing[]; resetDriftRings: () => void } {
  const sampleCount = samples.length - 1;
  const turnAngles = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    const sPrev = samples[(i - 10 + sampleCount) % sampleCount];
    const sNext = samples[(i + 10) % sampleCount];
    const crossY = sPrev.ht.x * sNext.ht.z - sPrev.ht.z * sNext.ht.x;
    turnAngles[i] = Math.abs(Math.asin(THREE.MathUtils.clamp(crossY, -1, 1)));
  }

  // Chọn các đỉnh khúc cua rõ rệt, cách xa vạch xuất phát và cách nhau tối thiểu 60m
  const candidates: Array<{ idx: number; score: number }> = [];
  for (let i = 0; i < sampleCount; i++) {
    const a = turnAngles[i];
    if (a < minTurnAngle) continue;
    const prevA = turnAngles[(i - 1 + sampleCount) % sampleCount];
    const nextA = turnAngles[(i + 1) % sampleCount];
    if (a >= prevA && a >= nextA) {
      const u = samples[i].u;
      const duStart = Math.min(Math.abs(u - startU), 1 - Math.abs(u - startU));
      if (duStart * curveLength >= 34) {
        candidates.push({ idx: i, score: a });
      }
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  const selectedIndices: number[] = [];
  const minGapDist = 62;
  for (const cand of candidates) {
    const u = samples[cand.idx].u;
    const tooClose = selectedIndices.some((selIdx) => {
      const selU = samples[selIdx].u;
      const du = Math.min(Math.abs(u - selU), 1 - Math.abs(u - selU));
      return du * curveLength < minGapDist;
    });
    if (!tooClose) {
      selectedIndices.push(cand.idx);
    }
  }
  selectedIndices.sort((a, b) => a - b);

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

/* ============================================================================
 * MAP 1: MOUNTAIN PASS (Original Rally Mountain Track)
 * ========================================================================== */
function buildMountainWorld(scene: THREE.Scene): WorldInstance {
  const root = new THREE.Group();
  scene.add(root);
  const textures: THREE.Texture[] = [];

  const rand = mulberry32(2026);
  const rr = (a: number, b: number) => a + (b - a) * rand();

  const pts = [
    [0, 0, -40],
    [0, 1, 30],
    [15, 7, 90],
    [60, 16, 130],
    [110, 21, 130],
    [155, 23, 115],
    [145, 22, 85],
    [95, 25, 75],
    [55, 19, 30],
    [90, 11, -15],
    [145, 5, -45],
    [160, 3, -95],
    [125, 4, -120],
    [75, 10, -80],
    [40, 14, -75],
    [45, 17, -125],
    [-10, 13, -145],
    [-65, 7, -110],
    [-45, 2, -65],
  ].map(([x, y, z]) => new THREE.Vector3(x, y, z));

  const curve = new THREE.CatmullRomCurve3(pts, true, 'centripetal');
  const curveLength = curve.getLength();
  const START_DIST = 26;
  const startU = START_DIST / curveLength;

  const samples: CurveSample[] = [];
  for (let i = 0; i <= SAMPLES; i++) {
    const u = (i / SAMPLES) % 1;
    const p = curve.getPointAt(u);
    const t = curve.getTangentAt(u);
    const ht = new THREE.Vector3(t.x, 0, t.z).normalize();
    const right = new THREE.Vector3(-ht.z, 0, ht.x);
    samples.push({ u, p, t, ht, right });
  }

  const getClosestRoadInfo = createSpatialRoadLookup(samples, SAMPLES, curve);

  function getRoughness(u: number): number {
    let r = 0;
    for (const [a, b] of BUMPY_ZONES) {
      const fade = 0.025;
      r = Math.max(r, smoothstep(a, a + fade, u) * (1 - smoothstep(b - fade, b, u)));
    }
    return r;
  }

  function getBumpOffset(u: number, lat: number): number {
    const r = getRoughness(u);
    if (r <= 0.001) return 0;
    const s = u * curveLength;
    return r * (Math.sin(s * 0.85 + lat * 0.7) * 0.07 + Math.sin(s * 1.85 - lat * 1.15) * 0.04);
  }

  function mountainNoise(x: number, z: number): number {
    return (
      Math.sin(x * 0.022 + 0.5) * Math.cos(z * 0.021 - 0.3) * 16 +
      Math.sin((x + z) * 0.045) * 6 +
      Math.cos(x * 0.08 - z * 0.07) * 2.5 +
      4
    );
  }

  function getTerrainHeight(x: number, z: number): number {
    const { dist, roadY } = getClosestRoadInfo(x, z);
    const wRoad = smoothstep(ROAD_EDGE + 0.2, ROAD_EDGE + 20, dist);
    const wFar = smoothstep(ROAD_EDGE + 23, ROAD_EDGE + 53, dist);
    const baseY = THREE.MathUtils.lerp(roadY, 12, wFar);
    return THREE.MathUtils.lerp(roadY - 0.25, baseY + mountainNoise(x, z), wRoad);
  }

  function getSurfaceInfo(x: number, z: number): SurfaceInfo {
    const info = getClosestRoadInfo(x, z);
    const absLat = Math.abs(info.lat);
    if (absLat <= ROAD_HALF + 0.15) {
      const bump = getBumpOffset(info.u, THREE.MathUtils.clamp(info.lat, -ROAD_HALF, ROAD_HALF));
      return {
        y: info.roadY + 0.04 + bump,
        rough: getRoughness(info.u),
        surface: getRoughness(info.u) > 0.1 ? 'Gồ ghề' : 'Đất phẳng',
        grip: 1.0,
      };
    }
    if (absLat <= ROAD_EDGE) {
      return { y: info.roadY - 0.04, rough: 0.45, surface: 'Rãnh lề đường', grip: 0.85 };
    }
    return { y: getTerrainHeight(x, z), rough: 0.75, surface: 'Ngoài đường', grip: 0.72 };
  }

  function getFreeRoamSpawn(): SpawnTransform {
    const cp = curve.getPointAt(0);
    const ct = curve.getTangentAt(0);
    const surf = getSurfaceInfo(cp.x, cp.z);
    return {
      u: 0,
      x: cp.x,
      y: surf.y,
      z: cp.z,
      yaw: Math.atan2(ct.x, ct.z),
      pitch: -Math.asin(THREE.MathUtils.clamp(ct.y, -0.9, 0.9)),
    };
  }

  function getGridSpawn(slotIndex = 0): SpawnTransform {
    const idx = THREE.MathUtils.clamp(Math.floor(slotIndex), 0, 4);
    const distToStart = 3.6 + idx * 3.8;
    const sDist = (((START_DIST - distToStart) % curveLength) + curveLength) % curveLength;
    const u = sDist / curveLength;
    const cp = curve.getPointAt(u);
    const ct = curve.getTangentAt(u);
    const ht = new THREE.Vector3(ct.x, 0, ct.z).normalize();
    const right = new THREE.Vector3(-ht.z, 0, ht.x);
    const lat = idx % 2 === 0 ? -1.65 : 1.65;
    const x = cp.x + right.x * lat;
    const z = cp.z + right.z * lat;
    const surf = getSurfaceInfo(x, z);
    return {
      u,
      lat,
      distToStart,
      x,
      y: surf.y,
      z,
      yaw: Math.atan2(ct.x, ct.z),
      pitch: -Math.asin(THREE.MathUtils.clamp(ct.y, -0.9, 0.9)),
    };
  }

  function getFinishLineSpawn(distBefore = 10): SpawnTransform {
    const sDist = (((START_DIST - distBefore) % curveLength) + curveLength) % curveLength;
    const u = sDist / curveLength;
    const cp = curve.getPointAt(u);
    const ct = curve.getTangentAt(u);
    const surf = getSurfaceInfo(cp.x, cp.z);
    return {
      u,
      x: cp.x,
      y: surf.y,
      z: cp.z,
      yaw: Math.atan2(ct.x, ct.z),
      pitch: -Math.asin(THREE.MathUtils.clamp(ct.y, -0.9, 0.9)),
    };
  }

  // Địa hình núi Low Poly
  {
    const SIZE = 800;
    const SEGS = 160;
    const g0 = new THREE.PlaneGeometry(SIZE, SIZE, SEGS, SEGS);
    g0.rotateX(-Math.PI / 2);
    g0.translate(40, 0, -10);
    const pos0 = g0.attributes.position;
    for (let i = 0; i < pos0.count; i++) {
      pos0.setY(i, getTerrainHeight(pos0.getX(i), pos0.getZ(i)));
    }
    const terrainGeo = g0.toNonIndexed();
    g0.dispose();
    terrainGeo.computeVertexNormals();
    const pArr = terrainGeo.attributes.position.array;
    const nArr = terrainGeo.attributes.normal.array;
    const cols = new Float32Array(pArr.length);
    const c = new THREE.Color();
    for (let i = 0; i < pArr.length; i += 9) {
      const avgY = (pArr[i + 1] + pArr[i + 4] + pArr[i + 7]) / 3;
      const ny = Math.abs(nArr[i + 1]);
      if (ny < 0.72 || avgY > 25) {
        c.setHSL(0.08 + rr(-0.015, 0.015), 0.16 + rr(-0.04, 0.04), 0.36 + rr(-0.05, 0.05));
      } else {
        const hNorm = THREE.MathUtils.clamp((avgY + 5) / 35, 0, 1);
        c.setHSL(
          0.28 - hNorm * 0.04 + rr(-0.015, 0.015),
          0.4 + rr(-0.05, 0.05),
          0.32 + hNorm * 0.08 + rr(-0.04, 0.04)
        );
      }
      for (let k = 0; k < 3; k++) {
        cols[i + k * 3] = c.r;
        cols[i + k * 3 + 1] = c.g;
        cols[i + k * 3 + 2] = c.b;
      }
    }
    terrainGeo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    const terrain = new THREE.Mesh(
      terrainGeo,
      new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true })
    );
    terrain.receiveShadow = true;
    root.add(terrain);
  }

  function buildRoadStrip(
    a: number,
    b: number,
    segsW: number,
    yOff: number,
    applyBump: boolean,
    colorFn: (c: THREE.Color, u: number) => void
  ): THREE.Mesh {
    const pos: number[] = [];
    const col: number[] = [];
    const c = new THREE.Color();
    const grid: number[][] = [];
    for (let i = 0; i <= SAMPLES; i++) {
      const s = samples[i];
      const row: number[] = [];
      for (let w = 0; w <= segsW; w++) {
        const lat = a + (b - a) * (w / segsW);
        const bump = applyBump ? getBumpOffset(s.u, lat) : 0;
        row.push(s.p.x + s.right.x * lat, s.p.y + yOff + bump, s.p.z + s.right.z * lat);
      }
      grid.push(row);
    }

    function pushTri(
      ax: number,
      ay: number,
      az: number,
      bx: number,
      by: number,
      bz: number,
      cx: number,
      cy: number,
      cz: number,
      u: number
    ) {
      pos.push(ax, ay, az, bx, by, bz, cx, cy, cz);
      colorFn(c, u);
      col.push(c.r, c.g, c.b, c.r, c.g, c.b, c.r, c.g, c.b);
    }

    for (let i = 0; i < SAMPLES; i++) {
      const r0 = grid[i];
      const r1 = grid[i + 1];
      const u = samples[i].u;
      for (let w = 0; w < segsW; w++) {
        const k0 = w * 3;
        const k1 = (w + 1) * 3;
        pushTri(
          r0[k0],
          r0[k0 + 1],
          r0[k0 + 2],
          r0[k1],
          r0[k1 + 1],
          r0[k1 + 2],
          r1[k0],
          r1[k0 + 1],
          r1[k0 + 2],
          u
        );
        pushTri(
          r0[k1],
          r0[k1 + 1],
          r0[k1 + 2],
          r1[k1],
          r1[k1 + 1],
          r1[k1 + 2],
          r1[k0],
          r1[k0 + 1],
          r1[k0 + 2],
          u
        );
      }
    }

    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.computeVertexNormals();
    const m = new THREE.Mesh(
      g,
      new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, side: THREE.DoubleSide })
    );
    m.receiveShadow = true;
    root.add(m);
    return m;
  }

  buildRoadStrip(-ROAD_HALF, ROAD_HALF, 8, 0.04, true, (c, u) => {
    const spread = 0.045 + getRoughness(u) * 0.035;
    c.setHSL(0.036 + rr(-0.01, 0.01), 0.56 + rr(-0.06, 0.06), 0.41 + rr(-spread, spread));
  });

  const ditchColor = (c: THREE.Color) =>
    c.setHSL(0.055 + rr(-0.01, 0.01), 0.42 + rr(-0.05, 0.05), 0.19 + rr(-0.03, 0.03));
  buildRoadStrip(-ROAD_EDGE, -ROAD_HALF, 1, -0.04, false, ditchColor);
  buildRoadStrip(ROAD_HALF, ROAD_EDGE, 1, -0.04, false, ditchColor);

  {
    const sp = curve.getPointAt(startU);
    const st = curve.getTangentAt(startU);
    const startGroup = buildCheckerLine(ROAD_HALF * 2, 0.055, 14, 2, 0.5);
    startGroup.position.copy(sp);
    startGroup.rotation.order = 'YXZ';
    startGroup.rotation.y = Math.atan2(st.x, st.z);
    startGroup.rotation.x = -Math.asin(THREE.MathUtils.clamp(st.y, -0.9, 0.9));
    root.add(startGroup);
  }

  const dummy = new THREE.Object3D();
  const obstacles: Obstacle[] = [];
  const knockableProps: KnockableProp[] = [];

  function buildChevronGeo(dir: number): THREE.BufferGeometry {
    const tilt = dir === -1 ? 0.58 : -0.58;
    const cx = dir === -1 ? -0.02 : 0.02;
    return mergeColored([
      { geo: new THREE.BoxGeometry(0.11, 2.2, 0.11).translate(0, 0.9, 0), color: 0x37474f },
      { geo: new THREE.BoxGeometry(1.15, 0.85, 0.08).translate(0, 1.85, 0), color: 0xfbc02d },
      { geo: new THREE.BoxGeometry(1.17, 0.07, 0.09).translate(0, 2.25, 0), color: 0x111111 },
      { geo: new THREE.BoxGeometry(1.17, 0.07, 0.09).translate(0, 1.45, 0), color: 0x111111 },
      { geo: new THREE.BoxGeometry(0.48, 0.13, 0.04).rotateZ(tilt).translate(cx, 1.98, 0.04), color: 0x111111 },
      { geo: new THREE.BoxGeometry(0.48, 0.13, 0.04).rotateZ(-tilt).translate(cx, 1.72, 0.04), color: 0x111111 },
    ]);
  }

  interface ChevronSpot {
    x: number;
    y: number;
    z: number;
    yaw: number;
  }

  const leftChevronSpots: ChevronSpot[] = [];
  const rightChevronSpots: ChevronSpot[] = [];
  {
    let lastSignIdx = -999;
    let accumDist = 0;
    for (let i = 0; i < SAMPLES; i++) {
      const sPrev = samples[(i - 8 + SAMPLES) % SAMPLES];
      const sCurr = samples[i];
      const sNext = samples[(i + 8) % SAMPLES];
      accumDist += sCurr.p.distanceTo(samples[(i + 1) % SAMPLES].p);
      const crossY = sPrev.ht.x * sNext.ht.z - sPrev.ht.z * sNext.ht.x;
      const turnAngle = Math.abs(Math.asin(THREE.MathUtils.clamp(crossY, -1, 1)));
      const crestDrop = sPrev.t.y - sNext.t.y;
      if ((turnAngle > 0.25 || (turnAngle > 0.16 && crestDrop > 0.08)) && i - lastSignIdx > 7 && accumDist >= 9) {
        accumDist = 0;
        lastSignIdx = i;
        const isLeftTurn = crossY < 0;
        const side = isLeftTurn ? 1 : -1;
        const off = ROAD_EDGE + 0.65;
        const x = sCurr.p.x + sCurr.right.x * side * off;
        const z = sCurr.p.z + sCurr.right.z * side * off;
        if (getClosestRoadInfo(x, z).dist >= ROAD_EDGE + 0.45) {
          const spot: ChevronSpot = {
            x,
            y: getTerrainHeight(x, z),
            z,
            yaw: Math.atan2(-sCurr.ht.x, -sCurr.ht.z) + side * 0.18,
          };
          (isLeftTurn ? leftChevronSpots : rightChevronSpots).push(spot);
        }
      }
    }
  }

  function buildChevronInstanced(geo: THREE.BufferGeometry, spots: ChevronSpot[]): THREE.InstancedMesh | null {
    if (!spots.length) {
      geo.dispose();
      return null;
    }
    const mesh = new THREE.InstancedMesh(
      geo,
      new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }),
      spots.length
    );
    spots.forEach(({ x, y, z, yaw }, i) => {
      dummy.position.set(x, y, z);
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      knockableProps.push({
        mesh,
        index: i,
        x,
        y,
        z,
        yaw,
        r: 0.45,
        knocked: false,
        settled: false,
        vx: 0,
        vy: 0,
        vz: 0,
        tilt: 0,
        tiltVel: 0,
        spinVel: 0,
        fallAxis: new THREE.Vector3(1, 0, 0),
      });
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    mesh.matrixAutoUpdate = false;
    root.add(mesh);
    return mesh;
  }

  buildChevronInstanced(buildChevronGeo(-1), leftChevronSpots);
  buildChevronInstanced(buildChevronGeo(1), rightChevronSpots);

  const UP = new THREE.Vector3(0, 1, 0);
  const qFall = new THREE.Quaternion();
  const qYaw = new THREE.Quaternion();

  function knockProp(prop: KnockableProp, carVx: number, carVz: number): void {
    if (prop.knocked) return;
    prop.knocked = true;
    prop.settled = false;
    const speed = Math.hypot(carVx, carVz);
    const dirX = speed > 0.1 ? carVx / speed : Math.sin(prop.yaw);
    const dirZ = speed > 0.1 ? carVz / speed : Math.cos(prop.yaw);
    const launchSpeed = Math.max(4.5, speed * 0.95);
    prop.vx = dirX * launchSpeed + (Math.random() - 0.5) * 1.4;
    prop.vz = dirZ * launchSpeed + (Math.random() - 0.5) * 1.4;
    prop.vy = 2.6 + Math.min(4.5, speed * 0.22);
    prop.tiltVel = 5.5 + Math.min(6.0, speed * 0.25);
    prop.spinVel = (Math.random() - 0.5) * 5.0;
    prop.fallAxis.set(dirZ, 0, -dirX).normalize();
  }

  function updateKnockableProps(dt: number): void {
    for (let i = 0; i < knockableProps.length; i++) {
      const p = knockableProps[i];
      if (!p.knocked || p.settled) continue;
      p.vy -= 16 * dt;
      p.x += p.vx * dt;
      p.z += p.vz * dt;
      p.y += p.vy * dt;
      p.tilt = Math.min(Math.PI * 0.48, p.tilt + p.tiltVel * dt);
      p.yaw += p.spinVel * dt;

      const groundY = getTerrainHeight(p.x, p.z);
      if (p.y <= groundY + 0.12) {
        p.y = groundY + 0.12;
        p.vy = 0;
        p.vx *= Math.exp(-8 * dt);
        p.vz *= Math.exp(-8 * dt);
        p.spinVel *= Math.exp(-8 * dt);
        if (Math.hypot(p.vx, p.vz) < 0.15 && p.tilt >= Math.PI * 0.46) {
          p.settled = true;
        }
      }

      qFall.setFromAxisAngle(p.fallAxis, p.tilt);
      qYaw.setFromAxisAngle(UP, p.yaw);
      dummy.position.set(p.x, p.y, p.z);
      dummy.quaternion.copy(qFall).multiply(qYaw);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      p.mesh.setMatrixAt(p.index, dummy.matrix);
      p.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  function scatterAlongRoad(
    count: number,
    minOff: number,
    maxOff: number,
    clearance: number
  ): Array<{ x: number; z: number }> {
    const spots: Array<{ x: number; z: number }> = [];
    for (let tries = 0; spots.length < count && tries < count * 25; tries++) {
      const s = samples[Math.floor(rand() * SAMPLES)];
      const side = rand() < 0.5 ? -1 : 1;
      const off = minOff + (maxOff - minOff) * Math.pow(rand(), 1.45);
      const x = s.p.x + s.right.x * side * off;
      const z = s.p.z + s.right.z * side * off;
      if (getClosestRoadInfo(x, z).dist >= clearance) spots.push({ x, z });
    }
    return spots;
  }

  const treeGeo = mergeColored([
    { geo: new THREE.CylinderGeometry(0.25, 0.35, 1.2, 5).translate(0, 0.6, 0), color: 0x5b3a22 },
    { geo: new THREE.ConeGeometry(2.0, 2.6, 6).translate(0, 2.2, 0), color: 0x1b4d2b },
    { geo: new THREE.ConeGeometry(1.5, 2.4, 6).translate(0, 3.6, 0), color: 0x205c33 },
    { geo: new THREE.ConeGeometry(1.0, 2.2, 6).translate(0, 4.9, 0), color: 0x266b3a },
  ]);
  const treeMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  const rockGeo = new THREE.IcosahedronGeometry(1, 0);
  const rockMat = new THREE.MeshLambertMaterial({ color: 0x8d8a85, flatShading: true });
  const bushGeo = mergeColored([
    { geo: new THREE.IcosahedronGeometry(0.55, 0).translate(0, 0.32, 0), color: 0x2f6b36 },
    { geo: new THREE.IcosahedronGeometry(0.42, 0).translate(-0.36, 0.24, 0.2), color: 0x3b7d3e },
    { geo: new THREE.IcosahedronGeometry(0.4, 0).translate(0.34, 0.22, -0.18), color: 0x27592d },
  ]);
  const bushMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });

  function buildInstanced(
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    spots: Array<{ x: number; z: number }>,
    setup: (spot: { x: number; z: number }) => number
  ): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(geo, mat, spots.length);
    const tint = new THREE.Color();
    spots.forEach((spot, i) => {
      const brightness = setup(spot);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      mesh.setColorAt(i, tint.setScalar(brightness));
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    mesh.matrixAutoUpdate = false;
    root.add(mesh);
    return mesh;
  }

  buildInstanced(treeGeo, treeMat, scatterAlongRoad(1100, ROAD_EDGE + 2.8, 65, ROAD_EDGE + 2.6), ({ x, z }) => {
    const s = rr(0.85, 1.7);
    const sx = s * rr(0.9, 1.1);
    const sy = s * rr(0.9, 1.35);
    const sz = s;
    dummy.position.set(x, getTerrainHeight(x, z) - 0.25, z);
    dummy.rotation.set(0, rand() * Math.PI * 2, 0);
    dummy.scale.set(sx, sy, sz);
    const trunkRadius = THREE.MathUtils.clamp(0.32 * s, 0.35, 0.5);
    obstacles.push({ x, z, r: trunkRadius, foliageR: 1.75 * s, type: 'tree' });
    return rr(0.8, 1.15);
  });

  buildInstanced(rockGeo, rockMat, scatterAlongRoad(320, ROAD_EDGE + 1.8, 42, ROAD_EDGE + 1.8), ({ x, z }) => {
    const sx = rr(0.6, 1.8);
    const sy = rr(0.5, 1.2);
    const sz = rr(0.6, 1.8);
    dummy.position.set(x, getTerrainHeight(x, z) + sy * 0.25, z);
    dummy.rotation.set(rr(-0.3, 0.3), rand() * Math.PI * 2, rr(-0.3, 0.3));
    dummy.scale.set(sx, sy, sz);
    obstacles.push({ x, z, r: 0.43 * (sx + sz), type: 'rock' });
    return rr(0.75, 1.2);
  });

  buildInstanced(bushGeo, bushMat, scatterAlongRoad(200, ROAD_EDGE + 0.5, 22, ROAD_EDGE + 0.4), ({ x, z }) => {
    const s = rr(0.75, 1.35);
    dummy.position.set(x, getTerrainHeight(x, z) - 0.05, z);
    dummy.rotation.set(0, rand() * Math.PI * 2, 0);
    dummy.scale.set(s, s * rr(0.8, 1.1), s);
    obstacles.push({ x, z, r: 0.72 * s, type: 'bush' });
    return rr(0.82, 1.15);
  });

  const { driftRings, resetDriftRings } = buildDriftRingsForTrack(
    root,
    samples,
    startU,
    curveLength,
    ROAD_HALF + 1.25,
    0.28
  );

  return {
    mapId: 'mountain',
    isOpenTrack: false,
    startU,
    finishU: startU,
    curve,
    curveLength,
    samples,
    obstacles,
    knockableProps,
    driftRings,
    resetDriftRings,
    knockProp,
    updateKnockableProps,
    getClosestRoadInfo,
    getTerrainHeight,
    getSurfaceInfo,
    getFreeRoamSpawn,
    getGridSpawn,
    getFinishLineSpawn,
    dispose: () => {
      scene.remove(root);
      disposeGroupResources(root, textures);
    },
  };
}

/* ============================================================================
 * MAP 2: FLAT TECHNICAL CIRCUIT (Trường đua phẳng khép kín)
 * ========================================================================== */
function buildCircuitWorld(scene: THREE.Scene): WorldInstance {
  const root = new THREE.Group();
  scene.add(root);
  const textures: THREE.Texture[] = [];

  const rand = mulberry32(4096);
  const rr = (a: number, b: number) => a + (b - a) * rand();

  const TRACK_HALF = 6.5;
  const CURB_W = 1.45;
  const TRACK_EDGE = TRACK_HALF + CURB_W;
  const RUNOFF_EDGE = TRACK_EDGE + 5.2;

  // Đường đua kỹ thuật khép kín hoàn toàn phẳng (y = 0)
  const pts = [
    [0, 0, -45],
    [0, 0, 30],
    [0, 0, 105],
    [28, 0, 160],
    [92, 0, 178],
    [152, 0, 140],
    [126, 0, 80],
    [176, 0, 42],
    [192, 0, -28],
    [158, 0, -105],
    [96, 0, -130],
    [56, 0, -74],
    [22, 0, -140],
    [-48, 0, -162],
    [-102, 0, -122],
    [-92, 0, -68],
    [-40, 0, -86],
    [-4, 0, -72],
  ].map(([x, y, z]) => new THREE.Vector3(x, y, z));

  const curve = new THREE.CatmullRomCurve3(pts, true, 'centripetal');
  const curveLength = curve.getLength();
  const START_DIST = 45; // Tại z ≈ 0 trên đoạn thẳng chính
  const startU = START_DIST / curveLength;

  const samples: CurveSample[] = [];
  for (let i = 0; i <= SAMPLES; i++) {
    const u = (i / SAMPLES) % 1;
    const p = curve.getPointAt(u);
    p.y = 0;
    const t = curve.getTangentAt(u);
    t.y = 0;
    t.normalize();
    const ht = t.clone();
    const right = new THREE.Vector3(-ht.z, 0, ht.x);
    samples.push({ u, p, t, ht, right });
  }

  const getClosestRoadInfo = createSpatialRoadLookup(samples, SAMPLES, curve);

  function getTerrainHeight(x: number, z: number): number {
    // Nội khu bằng phẳng, đồi low poly chỉ nâng dần ở vành đai ngoài
    const dx = x - 40;
    const dz = z - 5;
    const radial = Math.hypot(dx / 215, dz / 210);
    if (radial <= 1.0) return 0;
    const w = smoothstep(1.0, 1.45, radial);
    const hill =
      Math.sin(x * 0.028) * Math.cos(z * 0.026) * 14 +
      Math.sin((x + z) * 0.05) * 5 +
      10;
    return Math.max(0, hill * w);
  }

  function getSurfaceInfo(x: number, z: number): SurfaceInfo {
    const info = getClosestRoadInfo(x, z);
    const absLat = Math.abs(info.lat);
    if (absLat <= TRACK_HALF) {
      return {
        y: 0.04,
        rough: 0.01,
        surface: 'Đường nhựa bám cao',
        grip: 1.5,
      };
    }
    if (absLat <= TRACK_EDGE) {
      return {
        y: 0.065,
        rough: 0.2,
        surface: 'Lề đỏ-trắng',
        grip: 1.18,
      };
    }
    if (absLat <= RUNOFF_EDGE) {
      return {
        y: 0.01,
        rough: 0.35,
        surface: 'Vùng đệm lề',
        grip: 0.92,
      };
    }
    return {
      y: getTerrainHeight(x, z),
      rough: 0.7,
      surface: 'Ngoài đường',
      grip: 0.72,
    };
  }

  function getFreeRoamSpawn(): SpawnTransform {
    const sDist = (((START_DIST - 18) % curveLength) + curveLength) % curveLength;
    const u = sDist / curveLength;
    const cp = curve.getPointAt(u);
    const ct = curve.getTangentAt(u);
    return {
      u,
      x: cp.x,
      y: 0.04,
      z: cp.z,
      yaw: Math.atan2(ct.x, ct.z),
      pitch: 0,
    };
  }

  function getGridSpawn(slotIndex = 0): SpawnTransform {
    const idx = THREE.MathUtils.clamp(Math.floor(slotIndex), 0, 4);
    const distToStart = 4.2 + idx * 4.4;
    const sDist = (((START_DIST - distToStart) % curveLength) + curveLength) % curveLength;
    const u = sDist / curveLength;
    const cp = curve.getPointAt(u);
    const ct = curve.getTangentAt(u);
    const ht = new THREE.Vector3(ct.x, 0, ct.z).normalize();
    const right = new THREE.Vector3(-ht.z, 0, ht.x);
    const lat = idx % 2 === 0 ? -2.4 : 2.4;
    const x = cp.x + right.x * lat;
    const z = cp.z + right.z * lat;
    return {
      u,
      lat,
      distToStart,
      x,
      y: 0.04,
      z,
      yaw: Math.atan2(ct.x, ct.z),
      pitch: 0,
    };
  }

  function getFinishLineSpawn(distBefore = 12): SpawnTransform {
    const sDist = (((START_DIST - distBefore) % curveLength) + curveLength) % curveLength;
    const u = sDist / curveLength;
    const cp = curve.getPointAt(u);
    const ct = curve.getTangentAt(u);
    return {
      u,
      x: cp.x,
      y: 0.04,
      z: cp.z,
      yaw: Math.atan2(ct.x, ct.z),
      pitch: 0,
    };
  }

  // Mặt cỏ & vành đai đồi Low Poly
  {
    const SIZE = 880;
    const SEGS = 130;
    const g0 = new THREE.PlaneGeometry(SIZE, SIZE, SEGS, SEGS);
    g0.rotateX(-Math.PI / 2);
    g0.translate(45, 0, 5);
    const pos0 = g0.attributes.position;
    for (let i = 0; i < pos0.count; i++) {
      pos0.setY(i, getTerrainHeight(pos0.getX(i), pos0.getZ(i)));
    }
    const terrainGeo = g0.toNonIndexed();
    g0.dispose();
    terrainGeo.computeVertexNormals();
    const pArr = terrainGeo.attributes.position.array;
    const cols = new Float32Array(pArr.length);
    const c = new THREE.Color();
    for (let i = 0; i < pArr.length; i += 9) {
      const avgY = (pArr[i + 1] + pArr[i + 4] + pArr[i + 7]) / 3;
      const cx = (pArr[i] + pArr[i + 3] + pArr[i + 6]) / 3;
      const cz = (pArr[i + 2] + pArr[i + 5] + pArr[i + 8]) / 3;
      const roadDist = getClosestRoadInfo(cx, cz).dist;
      if (avgY > 3.5) {
        c.setHSL(0.28 + rr(-0.02, 0.02), 0.34, 0.34 + rr(-0.04, 0.04));
      } else if (roadDist < RUNOFF_EDGE + 1.5 && roadDist > TRACK_EDGE - 0.2) {
        // Sỏi cát vùng đệm lề
        c.setHSL(0.1 + rr(-0.01, 0.01), 0.2 + rr(-0.04, 0.04), 0.62 + rr(-0.04, 0.04));
      } else {
        c.setHSL(0.3 + rr(-0.015, 0.015), 0.45 + rr(-0.05, 0.05), 0.35 + rr(-0.04, 0.04));
      }
      for (let k = 0; k < 3; k++) {
        cols[i + k * 3] = c.r;
        cols[i + k * 3 + 1] = c.g;
        cols[i + k * 3 + 2] = c.b;
      }
    }
    terrainGeo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    const terrain = new THREE.Mesh(
      terrainGeo,
      new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true })
    );
    terrain.receiveShadow = true;
    root.add(terrain);
  }

  function buildFlatStrip(
    a: number,
    b: number,
    segsW: number,
    yOff: number,
    colorFn: (c: THREE.Color, segIdx: number, wIdx: number) => void
  ): THREE.Mesh {
    const pos: number[] = [];
    const col: number[] = [];
    const c = new THREE.Color();
    const grid: number[][] = [];
    for (let i = 0; i <= SAMPLES; i++) {
      const s = samples[i];
      const row: number[] = [];
      for (let w = 0; w <= segsW; w++) {
        const lat = a + (b - a) * (w / segsW);
        row.push(s.p.x + s.right.x * lat, yOff, s.p.z + s.right.z * lat);
      }
      grid.push(row);
    }

    function pushTri(
      ax: number,
      ay: number,
      az: number,
      bx: number,
      by: number,
      bz: number,
      cx: number,
      cy: number,
      cz: number,
      segIdx: number,
      wIdx: number
    ) {
      pos.push(ax, ay, az, bx, by, bz, cx, cy, cz);
      colorFn(c, segIdx, wIdx);
      col.push(c.r, c.g, c.b, c.r, c.g, c.b, c.r, c.g, c.b);
    }

    for (let i = 0; i < SAMPLES; i++) {
      const r0 = grid[i];
      const r1 = grid[i + 1];
      for (let w = 0; w < segsW; w++) {
        const k0 = w * 3;
        const k1 = (w + 1) * 3;
        pushTri(r0[k0], r0[k0 + 1], r0[k0 + 2], r0[k1], r0[k1 + 1], r0[k1 + 2], r1[k0], r1[k0 + 1], r1[k0 + 2], i, w);
        pushTri(r0[k1], r0[k1 + 1], r0[k1 + 2], r1[k1], r1[k1 + 1], r1[k1 + 2], r1[k0], r1[k0 + 1], r1[k0 + 2], i, w);
      }
    }

    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.computeVertexNormals();
    const m = new THREE.Mesh(
      g,
      new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, side: THREE.DoubleSide })
    );
    m.receiveShadow = true;
    root.add(m);
    return m;
  }

  // Mặt đường nhựa bám cao
  buildFlatStrip(-TRACK_HALF, TRACK_HALF, 6, 0.04, (c) => {
    c.setHSL(0.61, 0.1, 0.2 + rr(-0.015, 0.015));
  });

  // Vạch kẻ biên trắng hai bên mép đường đua
  buildFlatStrip(-TRACK_HALF + 0.12, -TRACK_HALF + 0.36, 1, 0.052, (c) => c.setHex(0xf2f4f7));
  buildFlatStrip(TRACK_HALF - 0.36, TRACK_HALF - 0.12, 1, 0.052, (c) => c.setHex(0xf2f4f7));

  // Dải phân cách / gờ lề đỏ-trắng hai bên lề (Rumble Curbs)
  const curbColor = (c: THREE.Color, segIdx: number) => {
    const isRed = Math.floor(segIdx / 3) % 2 === 0;
    c.setHex(isRed ? 0xd62828 : 0xf4f5f7);
  };
  buildFlatStrip(-TRACK_EDGE, -TRACK_HALF, 1, 0.065, curbColor);
  buildFlatStrip(TRACK_HALF, TRACK_EDGE, 1, 0.065, curbColor);

  // Vạch xuất phát / về đích & Cổng Start/Finish rõ ràng
  {
    const sp = curve.getPointAt(startU);
    const st = curve.getTangentAt(startU);
    const yaw = Math.atan2(st.x, st.z);

    const checker = buildCheckerLine(TRACK_HALF * 2, 0.058, 16, 2, 0.65);
    checker.position.set(sp.x, 0, sp.z);
    checker.rotation.y = yaw;
    root.add(checker);

    const gantry = buildGantryArch(TRACK_HALF * 2, 'START / FINISH', 'CIRCUIT GRAND PRIX', textures, true);
    gantry.position.set(sp.x, 0, sp.z);
    gantry.rotation.y = yaw;
    root.add(gantry);

    // Sơn 5 ô vạch xuất phát trên mặt đường phía sau vạch xuất phát
    const lineMat = new THREE.MeshLambertMaterial({ color: 0xf5f5f5, flatShading: true });
    for (let slot = 0; slot < 5; slot++) {
      const gSpawn = getGridSpawn(slot);
      const boxGroup = new THREE.Group();
      const frontBar = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.02, 0.18), lineMat);
      frontBar.position.set(0, 0.052, 2.0);
      const leftBar = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.02, 1.4), lineMat);
      leftBar.position.set(-1.02, 0.052, 1.35);
      const rightBar = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.02, 1.4), lineMat);
      rightBar.position.set(1.02, 0.052, 1.35);
      boxGroup.add(frontBar, leftBar, rightBar);
      boxGroup.position.set(gSpawn.x, 0, gSpawn.z);
      boxGroup.rotation.y = gSpawn.yaw;
      root.add(boxGroup);
    }
  }

  const obstacles: Obstacle[] = [];
  const dummy = new THREE.Object3D();

  // Dải hàng rào lốp / dải phân cách bảo vệ dọc theo vành đai lề ngoài & trong
  const barrierSpots: Array<{ x: number; z: number; yaw: number; red: boolean }> = [];
  let accumB = 0;
  let bCount = 0;
  for (let i = 0; i < SAMPLES; i++) {
    const s = samples[i];
    const sNext = samples[(i + 1) % SAMPLES];
    accumB += s.p.distanceTo(sNext.p);
    if (accumB >= 3.2) {
      accumB = 0;
      const yaw = Math.atan2(s.ht.x, s.ht.z);
      for (const side of [-1, 1]) {
        const off = TRACK_EDGE + 4.8;
        const bx = s.p.x + s.right.x * side * off;
        const bz = s.p.z + s.right.z * side * off;
        if (getClosestRoadInfo(bx, bz).dist >= TRACK_EDGE + 4.2) {
          barrierSpots.push({ x: bx, z: bz, yaw, red: bCount % 2 === 0 });
          obstacles.push({ x: bx, z: bz, r: 1.05, type: 'barrier' });
        }
      }
      bCount++;
    }
  }

  if (barrierSpots.length > 0) {
    const redSpots = barrierSpots.filter((b) => b.red);
    const whiteSpots = barrierSpots.filter((b) => !b.red);
    const barrierGeo = mergeColored([
      { geo: new THREE.BoxGeometry(0.65, 0.85, 3.1).translate(0, 0.425, 0), color: 0xffffff },
      { geo: new THREE.BoxGeometry(0.72, 0.2, 3.12).translate(0, 0.82, 0), color: 0x37474f },
    ]);
    const redBarrierMat = new THREE.MeshLambertMaterial({ color: 0xd62828, flatShading: true });
    const whiteBarrierMat = new THREE.MeshLambertMaterial({ color: 0xf1f3f5, flatShading: true });

    const buildBarrierBatch = (list: typeof barrierSpots, mat: THREE.Material) => {
      if (!list.length) return;
      const mesh = new THREE.InstancedMesh(barrierGeo, mat, list.length);
      list.forEach((b, i) => {
        dummy.position.set(b.x, 0, b.z);
        dummy.rotation.set(0, b.yaw, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
      });
      mesh.instanceMatrix.needsUpdate = true;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      root.add(mesh);
    };

    buildBarrierBatch(redSpots, redBarrierMat);
    buildBarrierBatch(whiteSpots, whiteBarrierMat);
  }

  // Khán đài Low Poly (Grandstands)
  function buildGrandstand(x: number, z: number, yaw: number, length = 34): void {
    const stand = new THREE.Group();
    const concreteMat = new THREE.MeshLambertMaterial({ color: 0x6c757d, flatShading: true });
    const darkMat = new THREE.MeshLambertMaterial({ color: 0x2b2f38, flatShading: true });
    const roofMat = new THREE.MeshLambertMaterial({ color: 0xd62828, flatShading: true });
    const seatColors = [0xf77f00, 0xfcbf49, 0x3a86ff, 0xeeeeee, 0xd62828];

    const tiers = 5;
    for (let t = 0; t < tiers; t++) {
      const stepW = 1.6;
      const stepH = 0.85 + t * 0.75;
      const tierMesh = new THREE.Mesh(new THREE.BoxGeometry(stepW, stepH, length), concreteMat);
      tierMesh.position.set(-t * 1.4, stepH / 2, 0);
      tierMesh.castShadow = true;
      tierMesh.receiveShadow = true;
      stand.add(tierMesh);

      // Hàng ghế / khán giả Low Poly
      const seats = Math.floor(length / 1.4);
      for (let s = 0; s < seats; s++) {
        if (rand() < 0.18) continue;
        const seatColor = seatColors[Math.floor(rand() * seatColors.length)];
        const seatMat = new THREE.MeshLambertMaterial({ color: seatColor, flatShading: true });
        const seat = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.55, 0.75), seatMat);
        seat.position.set(-t * 1.4 + 0.15, stepH + 0.28, -length / 2 + 1.0 + s * 1.4);
        seat.castShadow = true;
        stand.add(seat);
      }
    }

    // Mái che khán đài
    const roof = new THREE.Mesh(new THREE.BoxGeometry(9.2, 0.35, length + 1.5), roofMat);
    roof.position.set(-3.2, 6.2, 0);
    roof.rotation.z = -0.14;
    roof.castShadow = true;
    stand.add(roof);

    for (let p = -length / 2 + 2; p <= length / 2 - 2; p += (length - 4) / 3) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.45, 6.4, 0.45), darkMat);
      post.position.set(-6.8, 3.2, p);
      post.castShadow = true;
      stand.add(post);
    }

    stand.position.set(x, 0, z);
    stand.rotation.y = yaw;
    root.add(stand);

    // Chắn va chạm dọc theo khán đài
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    for (let dz = -length / 2; dz <= length / 2; dz += 2.5) {
      obstacles.push({
        x: x + dz * sinY,
        z: z + dz * cosY,
        r: 2.2,
        type: 'barrier',
      });
    }
  }

  // Khán đài chính dọc đoạn thẳng xuất phát, khán đài góc cua T1 và khu vực kỹ thuật
  buildGrandstand(-19.5, 25, Math.PI, 44);
  buildGrandstand(-19.5, -22, Math.PI, 28);
  buildGrandstand(108, 198, -Math.PI * 0.42, 34);
  buildGrandstand(212, -25, 0, 32);

  // Khu nhà Pit Lane đối diện khán đài chính
  {
    const pitGroup = new THREE.Group();
    const wallMat = new THREE.MeshLambertMaterial({ color: 0xe9ecef, flatShading: true });
    const roofMat = new THREE.MeshLambertMaterial({ color: 0x22262e, flatShading: true });
    const trimMat = new THREE.MeshLambertMaterial({ color: 0xf77f00, flatShading: true });

    const body = new THREE.Mesh(new THREE.BoxGeometry(8, 4.2, 46), wallMat);
    body.position.set(0, 2.1, 0);
    body.castShadow = true;
    body.receiveShadow = true;
    pitGroup.add(body);

    const roof = new THREE.Mesh(new THREE.BoxGeometry(9.6, 0.5, 47), roofMat);
    roof.position.set(-0.5, 4.45, 0);
    roof.castShadow = true;
    pitGroup.add(roof);

    const stripe = new THREE.Mesh(new THREE.BoxGeometry(8.2, 0.45, 46.2), trimMat);
    stripe.position.set(0, 3.85, 0);
    pitGroup.add(stripe);

    for (let gz = -18; gz <= 18; gz += 7.2) {
      const door = new THREE.Mesh(new THREE.BoxGeometry(0.25, 2.8, 4.8), roofMat);
      door.position.set(-4.05, 1.4, gz);
      pitGroup.add(door);
    }

    pitGroup.position.set(18.5, 0, 18);
    root.add(pitGroup);

    for (let gz = -22; gz <= 22; gz += 2.5) {
      obstacles.push({ x: 18.5, z: 18 + gz, r: 4.2, type: 'barrier' });
    }
  }

  // Cây xanh Low Poly ngoài hàng rào trường đua
  const treeGeo = mergeColored([
    { geo: new THREE.CylinderGeometry(0.25, 0.35, 1.4, 5).translate(0, 0.7, 0), color: 0x5b3a22 },
    { geo: new THREE.ConeGeometry(1.9, 2.6, 6).translate(0, 2.3, 0), color: 0x206035 },
    { geo: new THREE.ConeGeometry(1.35, 2.3, 6).translate(0, 3.7, 0), color: 0x287842 },
  ]);
  const treeMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  const treeSpots: Array<{ x: number; z: number }> = [];
  for (let tries = 0; treeSpots.length < 320 && tries < 6000; tries++) {
    const tx = rr(-240, 310);
    const tz = rr(-260, 270);
    if (getClosestRoadInfo(tx, tz).dist >= TRACK_EDGE + 14) {
      treeSpots.push({ x: tx, z: tz });
    }
  }
  if (treeSpots.length > 0) {
    const treeInst = new THREE.InstancedMesh(treeGeo, treeMat, treeSpots.length);
    const tint = new THREE.Color();
    treeSpots.forEach(({ x, z }, i) => {
      const s = rr(0.9, 1.5);
      dummy.position.set(x, getTerrainHeight(x, z) - 0.1, z);
      dummy.rotation.set(0, rand() * Math.PI * 2, 0);
      dummy.scale.set(s, s * rr(0.9, 1.25), s);
      dummy.updateMatrix();
      treeInst.setMatrixAt(i, dummy.matrix);
      treeInst.setColorAt(i, tint.setScalar(rr(0.85, 1.15)));
      obstacles.push({ x, z, r: 0.42 * s, foliageR: 1.6 * s, type: 'tree' });
    });
    treeInst.instanceMatrix.needsUpdate = true;
    if (treeInst.instanceColor) treeInst.instanceColor.needsUpdate = true;
    treeInst.castShadow = true;
    treeInst.receiveShadow = true;
    treeInst.frustumCulled = false;
    root.add(treeInst);
  }

  const { driftRings, resetDriftRings } = buildDriftRingsForTrack(
    root,
    samples,
    startU,
    curveLength,
    TRACK_HALF + 1.1,
    0.3
  );

  return {
    mapId: 'circuit',
    isOpenTrack: false,
    startU,
    finishU: startU,
    curve,
    curveLength,
    samples,
    obstacles,
    knockableProps: [],
    driftRings,
    resetDriftRings,
    knockProp: () => {},
    updateKnockableProps: () => {},
    getClosestRoadInfo,
    getTerrainHeight,
    getSurfaceInfo,
    getFreeRoamSpawn,
    getGridSpawn,
    getFinishLineSpawn,
    dispose: () => {
      scene.remove(root);
      disposeGroupResources(root, textures);
    },
  };
}

/* ============================================================================
 * MAP 3: 3000M DRAG STRIP (Đường đua thẳng tốc độ 3000m)
 * ========================================================================== */
function buildDragWorld(scene: THREE.Scene): WorldInstance {
  const root = new THREE.Group();
  scene.add(root);
  const textures: THREE.Texture[] = [];

  const rand = mulberry32(8080);
  const rr = (a: number, b: number) => a + (b - a) * rand();

  const Z_MIN = -80;
  const Z_MAX = 3420; // 80m staging + 3000m race + 420m deceleration zone = 3500m
  const TOTAL_LEN = Z_MAX - Z_MIN;
  const START_Z = 0;
  const FINISH_Z = 3000;
  const DECEL_GRAVEL_Z = 3200;
  const END_BARRIER_Z = 3412;

  const DRAG_HALF = 12.0; // 24m rộng cho 5 xe xếp ngang (5 làn x 4m + lề)
  const LANE_X = [-8.0, -4.0, 0.0, 4.0, 8.0];
  const BARRIER_X = DRAG_HALF + 0.75;

  const pts: THREE.Vector3[] = [];
  for (let z = Z_MIN; z <= Z_MAX; z += 250) {
    pts.push(new THREE.Vector3(0, 0, z));
  }
  const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
  const curveLength = TOTAL_LEN;
  const startU = (START_Z - Z_MIN) / TOTAL_LEN;
  const finishU = (FINISH_Z - Z_MIN) / TOTAL_LEN;

  const samples: CurveSample[] = [];
  for (let i = 0; i <= SAMPLES; i++) {
    const u = i / SAMPLES;
    const z = Z_MIN + u * TOTAL_LEN;
    samples.push({
      u,
      p: new THREE.Vector3(0, 0, z),
      t: new THREE.Vector3(0, 0, 1),
      ht: new THREE.Vector3(0, 0, 1),
      right: new THREE.Vector3(-1, 0, 0),
    });
  }

  function getClosestRoadInfo(x: number, z: number): RoadInfo {
    const clampedZ = THREE.MathUtils.clamp(z, Z_MIN, Z_MAX);
    const u = (clampedZ - Z_MIN) / TOTAL_LEN;
    const dz = z - clampedZ;
    const dist = Math.hypot(x, dz);
    const idx = Math.min(SAMPLES - 1, Math.floor(u * SAMPLES));
    return {
      dist,
      roadY: 0,
      u,
      lat: -x,
      idx,
    };
  }

  function getTerrainHeight(x: number, z: number): number {
    const ax = Math.abs(x);
    if (ax <= DRAG_HALF + 16 && z >= Z_MIN - 20 && z <= Z_MAX + 30) return 0;
    const wX = smoothstep(DRAG_HALF + 16, DRAG_HALF + 58, ax);
    const mesa =
      Math.sin(z * 0.015 + x * 0.02) * 10 +
      Math.cos(x * 0.035 - z * 0.01) * 5 +
      11;
    return Math.max(0, mesa * wX);
  }

  function getSurfaceInfo(x: number, z: number): SurfaceInfo {
    if (Math.abs(x) <= DRAG_HALF && z >= Z_MIN && z <= Z_MAX) {
      if (z >= DECEL_GRAVEL_Z) {
        return {
          y: 0.02,
          rough: 0.62,
          surface: 'Bẫy cát giảm tốc',
          grip: 0.85,
          drag: 5.5,
        };
      }
      if (z >= FINISH_Z) {
        return {
          y: 0.04,
          rough: 0.16,
          surface: 'Đoạn giảm tốc',
          grip: 1.05,
          drag: 1.6,
        };
      }
      return {
        y: 0.04,
        rough: 0.01,
        surface: 'Đường đua Drag bám cao',
        grip: 1.6,
      };
    }
    return {
      y: getTerrainHeight(x, z),
      rough: 0.65,
      surface: 'Ngoài đường',
      grip: 0.75,
    };
  }

  function getFreeRoamSpawn(): SpawnTransform {
    const z = -12;
    return {
      u: (z - Z_MIN) / TOTAL_LEN,
      x: 0,
      y: 0.04,
      z,
      yaw: 0,
      pitch: 0,
    };
  }

  function getGridSpawn(slotIndex = 0): SpawnTransform {
    const idx = THREE.MathUtils.clamp(Math.floor(slotIndex), 0, 4);
    const x = LANE_X[idx];
    const z = START_Z - 4.5;
    const u = (z - Z_MIN) / TOTAL_LEN;
    return {
      u,
      lat: -x,
      distToStart: 4.5,
      x,
      y: 0.04,
      z,
      yaw: 0,
      pitch: 0,
    };
  }

  function getFinishLineSpawn(distBefore = 15): SpawnTransform {
    const z = FINISH_Z - distBefore;
    return {
      u: (z - Z_MIN) / TOTAL_LEN,
      x: 0,
      y: 0.04,
      z,
      yaw: 0,
      pitch: 0,
    };
  }

  // Địa hình sa mạc / sân bay tốc độ Low Poly trải dài 3600m
  {
    const g0 = new THREE.PlaneGeometry(360, TOTAL_LEN + 260, 44, 180);
    g0.rotateX(-Math.PI / 2);
    g0.translate(0, 0, (Z_MIN + Z_MAX) / 2);
    const pos0 = g0.attributes.position;
    for (let i = 0; i < pos0.count; i++) {
      pos0.setY(i, getTerrainHeight(pos0.getX(i), pos0.getZ(i)));
    }
    const terrainGeo = g0.toNonIndexed();
    g0.dispose();
    terrainGeo.computeVertexNormals();
    const pArr = terrainGeo.attributes.position.array;
    const cols = new Float32Array(pArr.length);
    const c = new THREE.Color();
    for (let i = 0; i < pArr.length; i += 9) {
      const avgY = (pArr[i + 1] + pArr[i + 4] + pArr[i + 7]) / 3;
      if (avgY > 4.0) {
        c.setHSL(0.08 + rr(-0.015, 0.015), 0.34, 0.44 + rr(-0.05, 0.05));
      } else {
        c.setHSL(0.11 + rr(-0.01, 0.01), 0.28 + rr(-0.04, 0.04), 0.54 + rr(-0.04, 0.04));
      }
      for (let k = 0; k < 3; k++) {
        cols[i + k * 3] = c.r;
        cols[i + k * 3 + 1] = c.g;
        cols[i + k * 3 + 2] = c.b;
      }
    }
    terrainGeo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    const terrain = new THREE.Mesh(
      terrainGeo,
      new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true })
    );
    terrain.receiveShadow = true;
    root.add(terrain);
  }

  // Mặt đường nhựa chính (Z_MIN -> DECEL_GRAVEL_Z)
  {
    const asphaltLen = DECEL_GRAVEL_Z - Z_MIN;
    const g0 = new THREE.PlaneGeometry(DRAG_HALF * 2, asphaltLen, 12, 220);
    g0.rotateX(-Math.PI / 2);
    g0.translate(0, 0.04, Z_MIN + asphaltLen / 2);
    const roadGeo = g0.toNonIndexed();
    g0.dispose();
    roadGeo.computeVertexNormals();
    const pArr = roadGeo.attributes.position.array;
    const cols = new Float32Array(pArr.length);
    const c = new THREE.Color();
    for (let i = 0; i < pArr.length; i += 9) {
      const avgZ = (pArr[i + 2] + pArr[i + 5] + pArr[i + 8]) / 3;
      if (avgZ >= FINISH_Z) {
        // Đoạn đường giảm tốc phía sau vạch đích: màu nhựa sọc cảnh báo
        const stripe = Math.floor((avgZ - FINISH_Z) / 14) % 2 === 0;
        c.setHex(stripe ? 0x2d3038 : 0x3b3526);
      } else {
        c.setHSL(0.61, 0.08, 0.19 + rr(-0.014, 0.014));
      }
      for (let k = 0; k < 3; k++) {
        cols[i + k * 3] = c.r;
        cols[i + k * 3 + 1] = c.g;
        cols[i + k * 3 + 2] = c.b;
      }
    }
    roadGeo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    const roadMesh = new THREE.Mesh(
      roadGeo,
      new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true })
    );
    roadMesh.receiveShadow = true;
    root.add(roadMesh);
  }

  // Bẫy cát/sỏi giảm tốc cuối đường (DECEL_GRAVEL_Z -> Z_MAX)
  {
    const gravelLen = Z_MAX - DECEL_GRAVEL_Z;
    const g0 = new THREE.PlaneGeometry(DRAG_HALF * 2, gravelLen, 10, 24);
    g0.rotateX(-Math.PI / 2);
    g0.translate(0, 0.02, DECEL_GRAVEL_Z + gravelLen / 2);
    const gravelGeo = g0.toNonIndexed();
    g0.dispose();
    gravelGeo.computeVertexNormals();
    const pArr = gravelGeo.attributes.position.array;
    const cols = new Float32Array(pArr.length);
    const c = new THREE.Color();
    for (let i = 0; i < pArr.length; i += 9) {
      c.setHSL(0.09 + rr(-0.01, 0.01), 0.44, 0.52 + rr(-0.05, 0.05));
      for (let k = 0; k < 3; k++) {
        cols[i + k * 3] = c.r;
        cols[i + k * 3 + 1] = c.g;
        cols[i + k * 3 + 2] = c.b;
      }
    }
    gravelGeo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    const gravelMesh = new THREE.Mesh(
      gravelGeo,
      new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true })
    );
    gravelMesh.receiveShadow = true;
    root.add(gravelMesh);
  }

  // Vạch kẻ biên, vạch chia 5 làn & ô xuất phát cho 5 xe xếp ngang
  {
    const whiteMat = new THREE.MeshLambertMaterial({ color: 0xf4f5f7, flatShading: true });
    const yellowMat = new THREE.MeshLambertMaterial({ color: 0xffb703, flatShading: true });

    // 2 vạch biên liên tục
    const edgeLen = DECEL_GRAVEL_Z - Z_MIN;
    const edgeGeo = new THREE.BoxGeometry(0.28, 0.02, edgeLen);
    [-DRAG_HALF + 0.3, DRAG_HALF - 0.3].forEach((ex) => {
      const edge = new THREE.Mesh(edgeGeo, whiteMat);
      edge.position.set(ex, 0.052, Z_MIN + edgeLen / 2);
      edge.receiveShadow = true;
      root.add(edge);
    });

    // Vạch đứt chia 5 làn (x = -10, -6, -2, +2, +6, +10)
    const dashGeo = new THREE.BoxGeometry(0.18, 0.02, 7.5);
    const dashZList: number[] = [];
    for (let z = 12; z < FINISH_Z - 12; z += 18) {
      dashZList.push(z);
    }
    const laneDividers = [-6, -2, 2, 6];
    const dashInst = new THREE.InstancedMesh(dashGeo, whiteMat, dashZList.length * laneDividers.length);
    const dummy = new THREE.Object3D();
    let idx = 0;
    for (const lx of laneDividers) {
      for (const lz of dashZList) {
        dummy.position.set(lx, 0.052, lz);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        dashInst.setMatrixAt(idx++, dummy.matrix);
      }
    }
    dashInst.instanceMatrix.needsUpdate = true;
    dashInst.receiveShadow = true;
    dashInst.frustumCulled = false;
    root.add(dashInst);

    // 5 ô xuất phát xếp ngang phía sau vạch z = 0
    for (let s = 0; s < 5; s++) {
      const lx = LANE_X[s];
      const pad = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.02, 0.25), yellowMat);
      pad.position.set(lx, 0.055, START_Z - 2.1);
      root.add(pad);

      const leftL = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.02, 4.6), yellowMat);
      leftL.position.set(lx - 1.25, 0.055, START_Z - 4.4);
      const rightL = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.02, 4.6), yellowMat);
      rightL.position.set(lx + 1.25, 0.055, START_Z - 4.4);
      root.add(leftL, rightL);
    }

    // Các dải vạch vàng giảm tốc phía sau vạch đích (3020m -> 3190m)
    const decelBarGeo = new THREE.BoxGeometry(DRAG_HALF * 1.7, 0.025, 1.4);
    for (let dz = FINISH_Z + 25; dz <= DECEL_GRAVEL_Z - 15; dz += 25) {
      const bar = new THREE.Mesh(decelBarGeo, yellowMat);
      bar.position.set(0, 0.054, dz);
      bar.receiveShadow = true;
      root.add(bar);
    }
  }

  // Vạch xuất phát & Cổng xuất phát (z = 0)
  {
    const startChecker = buildCheckerLine(DRAG_HALF * 2, 0.058, 24, 2, 0.65);
    startChecker.position.set(0, 0, START_Z);
    root.add(startChecker);

    const startArch = buildGantryArch(DRAG_HALF * 2, 'DRAG STRIP · 3000M', '5-LANE START GRID', textures, true);
    startArch.position.set(0, 0, START_Z);
    root.add(startArch);
  }

  // Cổng vạch đích ở cuối đường (z = 3000m)
  {
    const finishChecker = buildCheckerLine(DRAG_HALF * 2, 0.058, 24, 3, 0.8);
    finishChecker.position.set(0, 0, FINISH_Z);
    root.add(finishChecker);

    const finishArch = buildGantryArch(DRAG_HALF * 2, 'FINISH · 3000M', 'DECELERATION ZONE AHEAD', textures, false);
    finishArch.position.set(0, 0, FINISH_Z);
    root.add(finishArch);
  }

  // Cột mốc báo khoảng cách mỗi 500m (500m, 1000m, 1500m, 2000m, 2500m)
  {
    const postMat = new THREE.MeshLambertMaterial({ color: 0x37474f, flatShading: true });
    const barMat = new THREE.MeshLambertMaterial({ color: 0xffb703, flatShading: true });

    for (const distM of [500, 1000, 1500, 2000, 2500]) {
      // Vạch kẻ ngang trên mặt đường đánh dấu mốc 500m
      const roadMarker = new THREE.Mesh(new THREE.BoxGeometry(DRAG_HALF * 2, 0.025, 0.6), barMat);
      roadMarker.position.set(0, 0.052, distM);
      roadMarker.receiveShadow = true;
      root.add(roadMarker);

      const signTex = createSignTexture(`${distM}m`, `${3000 - distM}m TO FINISH`, '#1c212b', '#ffb703', '#f4f5f7');
      textures.push(signTex);
      const signFaceMat = new THREE.MeshLambertMaterial({ map: signTex, flatShading: true });

      [-1, 1].forEach((side) => {
        const pylon = new THREE.Group();
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.45, 5.2, 0.45), postMat);
        post.position.set(0, 2.6, 0);
        post.castShadow = true;
        pylon.add(post);

        const board = new THREE.Mesh(new THREE.BoxGeometry(4.2, 1.8, 0.28), postMat);
        board.position.set(-side * 1.4, 4.4, 0);
        board.castShadow = true;
        pylon.add(board);

        const faceFront = new THREE.Mesh(new THREE.PlaneGeometry(3.9, 1.55), signFaceMat);
        faceFront.position.set(-side * 1.4, 4.4, -0.16);
        faceFront.rotation.y = Math.PI;
        pylon.add(faceFront);

        const faceBack = new THREE.Mesh(new THREE.PlaneGeometry(3.9, 1.55), signFaceMat);
        faceBack.position.set(-side * 1.4, 4.4, 0.16);
        pylon.add(faceBack);

        pylon.position.set(side * (BARRIER_X + 1.4), 0, distM);
        root.add(pylon);
      });
    }
  }

  // Hàng rào bảo vệ hai bên toàn tuyến & chướng ngại vật va chạm
  const obstacles: Obstacle[] = [];
  const dummy = new THREE.Object3D();

  {
    const segLen = 4.0;
    const zSteps: number[] = [];
    for (let z = Z_MIN + 2; z <= Z_MAX - 2; z += segLen) {
      zSteps.push(z);
    }

    const railGeo = mergeColored([
      { geo: new THREE.BoxGeometry(0.6, 0.9, segLen).translate(0, 0.45, 0), color: 0xcfd4da },
      { geo: new THREE.BoxGeometry(0.68, 0.24, segLen).translate(0, 0.92, 0), color: 0xd62828 },
    ]);
    const railMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
    const railInst = new THREE.InstancedMesh(railGeo, railMat, zSteps.length * 2);
    let rIdx = 0;

    for (const z of zSteps) {
      for (const side of [-1, 1]) {
        const bx = side * BARRIER_X;
        dummy.position.set(bx, 0, z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        railInst.setMatrixAt(rIdx++, dummy.matrix);
      }
    }
    railInst.instanceMatrix.needsUpdate = true;
    railInst.castShadow = true;
    railInst.receiveShadow = true;
    railInst.frustumCulled = false;
    root.add(railInst);

    // Điểm va chạm hàng rào mỗi 2m để trượt mượt dọc tường
    for (let z = Z_MIN; z <= Z_MAX; z += 2.0) {
      obstacles.push({ x: -BARRIER_X, z, r: 0.95, type: 'barrier' });
      obstacles.push({ x: BARRIER_X, z, r: 0.95, type: 'barrier' });
    }

    // Hàng rào chặn cuối đoạn đường giảm tốc
    const endWallMat = new THREE.MeshLambertMaterial({ color: 0xd62828, flatShading: true });
    const endWallStripeMat = new THREE.MeshLambertMaterial({ color: 0xf4f5f7, flatShading: true });
    for (let wx = -DRAG_HALF + 1; wx <= DRAG_HALF - 1; wx += 2.0) {
      const block = new THREE.Mesh(
        new THREE.BoxGeometry(1.9, 1.35, 1.4),
        Math.round(wx) % 4 === 0 ? endWallMat : endWallStripeMat
      );
      block.position.set(wx, 0.675, END_BARRIER_Z);
      block.castShadow = true;
      root.add(block);
      obstacles.push({ x: wx, z: END_BARRIER_Z, r: 1.0, type: 'barrier' });
    }
  }

  // Cột đèn cao áp hai bên đường đua thẳng (mỗi 140m)
  {
    const poleGeo = mergeColored([
      { geo: new THREE.CylinderGeometry(0.18, 0.26, 9.0, 5).translate(0, 4.5, 0), color: 0x3f4754 },
      { geo: new THREE.BoxGeometry(1.6, 0.25, 0.5).translate(0.7, 9.0, 0), color: 0x2b303a },
      { geo: new THREE.BoxGeometry(1.2, 0.18, 0.45).translate(0.9, 8.82, 0), color: 0xfff3b0 },
    ]);
    const poleMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
    const zList: number[] = [];
    for (let z = -40; z <= 3320; z += 140) zList.push(z);
    const poleInst = new THREE.InstancedMesh(poleGeo, poleMat, zList.length * 2);
    let pIdx = 0;
    for (const z of zList) {
      for (const side of [-1, 1]) {
        dummy.position.set(side * (BARRIER_X + 2.2), 0, z);
        dummy.rotation.set(0, side === -1 ? 0 : Math.PI, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        poleInst.setMatrixAt(pIdx++, dummy.matrix);
      }
    }
    poleInst.instanceMatrix.needsUpdate = true;
    poleInst.castShadow = true;
    poleInst.frustumCulled = false;
    root.add(poleInst);
  }

  // Đá sa mạc Low Poly trang trí ngoài hành lang
  {
    const rockGeo = new THREE.IcosahedronGeometry(1, 0);
    const rockMat = new THREE.MeshLambertMaterial({ color: 0xa68a64, flatShading: true });
    const rockInst = new THREE.InstancedMesh(rockGeo, rockMat, 180);
    const tint = new THREE.Color();
    for (let i = 0; i < 180; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const rx = side * rr(DRAG_HALF + 12, 90);
      const rz = rr(Z_MIN, Z_MAX);
      const sx = rr(1.2, 3.8);
      const sy = rr(0.8, 2.5);
      const sz = rr(1.2, 3.8);
      dummy.position.set(rx, getTerrainHeight(rx, rz) + sy * 0.25, rz);
      dummy.rotation.set(rr(-0.2, 0.2), rand() * Math.PI * 2, rr(-0.2, 0.2));
      dummy.scale.set(sx, sy, sz);
      dummy.updateMatrix();
      rockInst.setMatrixAt(i, dummy.matrix);
      rockInst.setColorAt(i, tint.setScalar(rr(0.8, 1.15)));
    }
    rockInst.instanceMatrix.needsUpdate = true;
    if (rockInst.instanceColor) rockInst.instanceColor.needsUpdate = true;
    rockInst.castShadow = true;
    rockInst.receiveShadow = true;
    rockInst.frustumCulled = false;
    root.add(rockInst);
  }

  return {
    mapId: 'drag',
    isOpenTrack: true,
    startU,
    finishU,
    curve,
    curveLength,
    samples,
    obstacles,
    knockableProps: [],
    driftRings: [],
    resetDriftRings: () => {},
    knockProp: () => {},
    updateKnockableProps: () => {},
    getClosestRoadInfo,
    getTerrainHeight,
    getSurfaceInfo,
    getFreeRoamSpawn,
    getGridSpawn,
    getFinishLineSpawn,
    dispose: () => {
      scene.remove(root);
      disposeGroupResources(root, textures);
    },
  };
}

export function createWorld(scene: THREE.Scene, mapId: MapId | string = 'mountain'): WorldInstance {
  const normalized = normalizeMapId(mapId);
  if (normalized === 'circuit') return buildCircuitWorld(scene);
  if (normalized === 'drag') return buildDragWorld(scene);
  return buildMountainWorld(scene);
}

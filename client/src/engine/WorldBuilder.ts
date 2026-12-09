import * as THREE from 'three';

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
}

export interface SpawnTransform {
  u: number;
  lat?: number;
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
  type: 'tree' | 'rock' | 'bush';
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

export interface WorldInstance {
  curve: THREE.CatmullRomCurve3;
  curveLength: number;
  samples: CurveSample[];
  obstacles: Obstacle[];
  knockableProps: KnockableProp[];
  knockProp: (prop: KnockableProp, carVx: number, carVz: number) => void;
  updateKnockableProps: (dt: number) => void;
  getClosestRoadInfo: (x: number, z: number) => RoadInfo;
  getTerrainHeight: (x: number, z: number) => number;
  getSurfaceInfo: (x: number, z: number) => SurfaceInfo;
  getGridSpawn: (slotIndex?: number) => SpawnTransform;
  getFinishLineSpawn: (distBefore?: number) => SpawnTransform;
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
  });

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  out.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return out;
}

export function createWorld(scene: THREE.Scene): WorldInstance {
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

  const samples: CurveSample[] = [];
  for (let i = 0; i <= SAMPLES; i++) {
    const u = (i / SAMPLES) % 1;
    const p = curve.getPointAt(u);
    const t = curve.getTangentAt(u);
    const ht = new THREE.Vector3(t.x, 0, t.z).normalize();
    const right = new THREE.Vector3(-ht.z, 0, ht.x);
    samples.push({ u, p, t, ht, right });
  }

  const roadGrid = new Map<string, number[]>();
  for (let i = 0; i < SAMPLES; i++) {
    const { p } = samples[i];
    const key = Math.floor(p.x / CELL) + ',' + Math.floor(p.z / CELL);
    if (!roadGrid.has(key)) roadGrid.set(key, []);
    roadGrid.get(key)!.push(i);
  }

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

  function getClosestRoadInfo(x: number, z: number): RoadInfo {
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
      for (let idx = 0; idx < SAMPLES; idx++) {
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
      const i0 = (bestIdx + offset + SAMPLES) % SAMPLES;
      const i1 = (i0 + 1) % SAMPLES;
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
        bestU = (i0 + t) / SAMPLES;
        const rx = s0.right.x + (s1.right.x - s0.right.x) * t;
        const rz = s0.right.z + (s1.right.z - s0.right.z) * t;
        bestLat = dx * rx + dz * rz;
      }
    }

    return { dist: bestDist, roadY: bestRoadY, u: bestU % 1, lat: bestLat, idx: bestIdx };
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
      };
    }
    if (absLat <= ROAD_EDGE) {
      return { y: info.roadY - 0.04, rough: 0.45, surface: 'Rãnh lề đường' };
    }
    return { y: getTerrainHeight(x, z), rough: 0.75, surface: 'Ngoài đường' };
  }

  function getGridSpawn(slotIndex = 0): SpawnTransform {
    const idx = THREE.MathUtils.clamp(Math.floor(slotIndex), 0, 4);
    const sDist = (((START_DIST - 3.6 - idx * 3.8) % curveLength) + curveLength) % curveLength;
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
    scene.add(terrain);
  }

  // Mặt đường rộng & rãnh đất Low Poly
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
    scene.add(m);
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

  // Vạch xuất phát Low Poly trên mặt đường rộng
  {
    const startU = START_DIST / curveLength;
    const sp = curve.getPointAt(startU);
    const st = curve.getTangentAt(startU);
    const startGroup = new THREE.Group();
    const cols = 14;
    const rows = 2;
    const tileW = (ROAD_HALF * 2) / cols;
    const tileD = 0.5;
    const wMat = new THREE.MeshLambertMaterial({ color: 0xf5f5f5, flatShading: true });
    const bMat = new THREE.MeshLambertMaterial({ color: 0x1a1a1a, flatShading: true });
    const tileGeo = new THREE.BoxGeometry(tileW, 0.03, tileD);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const m = new THREE.Mesh(tileGeo, (r + c) % 2 ? bMat : wMat);
        m.position.set((c - cols / 2 + 0.5) * tileW, 0.055, (r - 0.5) * tileD);
        m.receiveShadow = true;
        startGroup.add(m);
      }
    }
    startGroup.position.copy(sp);
    startGroup.rotation.order = 'YXZ';
    startGroup.rotation.y = Math.atan2(st.x, st.z);
    startGroup.rotation.x = -Math.asin(THREE.MathUtils.clamp(st.y, -0.9, 0.9));
    scene.add(startGroup);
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
    if (!spots.length) return null;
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
    scene.add(mesh);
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
    scene.add(mesh);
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

  return {
    curve,
    curveLength,
    samples,
    obstacles,
    knockableProps,
    knockProp,
    updateKnockableProps,
    getClosestRoadInfo,
    getTerrainHeight,
    getSurfaceInfo,
    getGridSpawn,
    getFinishLineSpawn,
  };
}

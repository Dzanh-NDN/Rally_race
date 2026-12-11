import * as THREE from 'three';
import {
  CurveSample,
  MapAtmosphereConfig,
  Obstacle,
  RoadInfo,
  SAMPLES,
  SpawnTransform,
  SurfaceInfo,
  WorldInstance,
  buildCheckerLine,
  buildGantryArch,
  createSignTexture,
  disposeGroupResources,
  mergeColored,
  mulberry32,
} from './mapTypes';

export const HIGHWAY_LANE_X = [7.8, 3.9, 0.0, -3.9, -7.8] as const;
export const HIGHWAY_HALF = 11.25;
export const HIGHWAY_BARRIER_X = HIGHWAY_HALF + 0.75;

const CHUNK_COUNT = 10;
const CHUNK_LEN = 100;
const RECYCLE_BEHIND_DIST = 150;
const RECYCLE_AHEAD_DIST = 760;

const HIGHWAY_ATMOSPHERE: MapAtmosphereConfig = {
  skyColor: 0x87ceeb,
  fogConfig: {
    color: 0xb8e2f8,
    density: 0.0012,
  },
  cameraFar: 950,
  hemiSkyColor: 0xdbeeff,
  hemiGroundColor: 0x4a5568,
  ambientIntensity: 0.85,
  sunColor: 0xfff8e7,
  sunIntensity: 1.4,
};

function createBuildingFacadeTexture(seed: number): THREE.CanvasTexture {
  const rand = mulberry32(seed);
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#151c2c';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const cols = 8;
    const rows = 20;
    const padX = 10;
    const padY = 10;
    const cellW = (canvas.width - padX * 2) / cols;
    const cellH = (canvas.height - padY * 2) / rows;
    const litColors = ['#ffd166', '#ffe8a3', '#8ecae6', '#ffb703'];

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (rand() < 0.48) {
          ctx.fillStyle = rand() < 0.5 ? '#1c263b' : '#24314a';
        } else {
          ctx.fillStyle = litColors[Math.floor(rand() * litColors.length)];
        }
        ctx.fillRect(padX + c * cellW + 3, padY + r * cellH + 3, cellW - 6, cellH - 6);
      }
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

interface ChunkSlot {
  slotIndex: number;
  zStart: number;
  worldChunkIdx: number;
}

const GANTRY_SIGNS: Array<{ title: string; sub: string }> = [
  { title: 'CAO TỐC VÔ TẬN · 5 LÀN', sub: 'LÀN TRÁI 110-130 KM/H · LẠNG LÁCH +BONUS' },
  { title: 'GIỮ KHOẢNG CÁCH AN TOÀN', sub: 'QUAN SÁT ĐÈN XI-NHAN CHUYỂN LÀN' },
  { title: 'ENDLESS EXPRESSWAY · 5 LANES', sub: 'NO SPEED LIMIT · PASS WITH CARE' },
  { title: 'TRẠM QUAN SÁT CAO TỐC', sub: 'NEAR-MISS >120 KM/H · +250 PTS' },
  { title: 'ĐẠI LỘ XUYÊN ĐÊM', sub: 'CHÚ Ý XE TẢI THÙNG LÀN PHẢI' },
];

export function buildEndlessHighwayWorld(scene: THREE.Scene): WorldInstance {
  const root = new THREE.Group();
  scene.add(root);
  const textures: THREE.Texture[] = [];

  const START_Z = 0;
  const FINISH_Z = 5000;
  const Z_MIN = -100;
  const Z_MAX = 5200;
  const TOTAL_LEN = Z_MAX - Z_MIN;

  const pts: THREE.Vector3[] = [];
  for (let z = Z_MIN; z <= Z_MAX; z += 400) {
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

  const defaultRoad: RoadInfo = { dist: 0, roadY: 0, u: 0, lat: 0, idx: 0 };
  const defaultSurf: SurfaceInfo = { y: 0.04, rough: 0.012, surface: '', grip: 1.45 };

  function getClosestRoadInfo(x: number, z: number, out?: RoadInfo): RoadInfo {
    const clampedZ = THREE.MathUtils.clamp(z, Z_MIN, Z_MAX);
    const u = (clampedZ - Z_MIN) / TOTAL_LEN;
    const idx = Math.min(SAMPLES - 1, Math.floor(u * SAMPLES));
    const res = out ?? defaultRoad;
    res.dist = Math.abs(x);
    res.roadY = 0;
    res.u = u;
    res.lat = -x;
    res.idx = idx;
    return res;
  }

  function getTerrainHeight(x: number, z: number): number {
    const ax = Math.abs(x);
    if (ax <= HIGHWAY_HALF + 8) return 0;
    const w = THREE.MathUtils.smoothstep(ax, HIGHWAY_HALF + 8, HIGHWAY_HALF + 45);
    const hill = Math.sin(z * 0.018 + x * 0.025) * 4.5 + Math.cos(x * 0.04 - z * 0.012) * 3.0 + 4.0;
    return Math.max(0, hill * w);
  }

  function getSurfaceInfo(x: number, z: number, out?: SurfaceInfo): SurfaceInfo {
    void z;
    const res = out ?? defaultSurf;
    res.drag = undefined;
    const ax = Math.abs(x);
    if (ax <= HIGHWAY_HALF - 1.2) {
      res.y = 0.04;
      res.rough = 0.012;
      res.surface = 'Cao tốc 5 làn';
      res.grip = 1.5;
      return res;
    }
    if (ax <= HIGHWAY_HALF) {
      res.y = 0.04;
      res.rough = 0.14;
      res.surface = 'Lề giảm chấn';
      res.grip = 1.2;
      return res;
    }
    res.y = 0;
    res.rough = 0.55;
    res.surface = 'Ngoài đường';
    res.grip = 0.8;
    return res;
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
    const x = HIGHWAY_LANE_X[idx];
    const z = START_Z - 4.5;
    return {
      u: (z - Z_MIN) / TOTAL_LEN,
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

  function getResetSpawn(_x: number, z: number): SpawnTransform {
    return {
      u: THREE.MathUtils.clamp((z - Z_MIN) / TOTAL_LEN, 0, 1),
      x: 0,
      y: 0.04,
      z,
      yaw: 0,
      pitch: 0,
    };
  }

  // =========================================================================
  // INSTANCED POOLS CHO 10 ROAD CHUNKS CUỐN CHIẾU (ZERO MEMORY LEAK)
  // =========================================================================
  const dummy = new THREE.Object3D();
  const tempColor = new THREE.Color();

  // 1. Mặt đường nhựa 5 làn (10 chunks)
  const asphaltGeo = new THREE.BoxGeometry(HIGHWAY_HALF * 2, 0.08, CHUNK_LEN);
  const asphaltMat = new THREE.MeshStandardMaterial({
    color: 0x222732,
    roughness: 0.78,
    metalness: 0.08,
    flatShading: true,
  });
  const asphaltInst = new THREE.InstancedMesh(asphaltGeo, asphaltMat, CHUNK_COUNT);
  asphaltInst.receiveShadow = true;
  asphaltInst.frustumCulled = false;
  root.add(asphaltInst);

  // 2. Nền đất / thành phố hai bên cao tốc (20 strips: trái + phải cho 10 chunks)
  const groundStripW = 220;
  const groundStripGeo = new THREE.BoxGeometry(groundStripW, 0.2, CHUNK_LEN);
  const groundStripMat = new THREE.MeshLambertMaterial({
    color: 0x1a2230,
    flatShading: true,
  });
  const groundInst = new THREE.InstancedMesh(groundStripGeo, groundStripMat, CHUNK_COUNT * 2);
  groundInst.receiveShadow = true;
  groundInst.frustumCulled = false;
  root.add(groundInst);

  // 3. Vạch kẻ biên liên tục trái/phải (20 instances)
  const edgeLineGeo = new THREE.BoxGeometry(0.28, 0.02, CHUNK_LEN);
  const yellowLineMat = new THREE.MeshBasicMaterial({ color: 0xffc300 });
  const edgeLineInst = new THREE.InstancedMesh(edgeLineGeo, yellowLineMat, CHUNK_COUNT * 2);
  edgeLineInst.frustumCulled = false;
  root.add(edgeLineInst);

  // 4. Vạch kẻ phân làn đứt đoạn cho 5 làn (4 vạch chia x 5 vạch/chunk x 10 chunks = 200 instances)
  const LANE_DIVIDERS = [5.85, 1.95, -1.95, -5.85];
  const DASHES_PER_CHUNK = 5;
  const dashGeo = new THREE.BoxGeometry(0.18, 0.02, 7.5);
  const whiteLineMat = new THREE.MeshBasicMaterial({ color: 0xf1f5f9 });
  const dashInst = new THREE.InstancedMesh(
    dashGeo,
    whiteLineMat,
    CHUNK_COUNT * LANE_DIVIDERS.length * DASHES_PER_CHUNK
  );
  dashInst.frustumCulled = false;
  root.add(dashInst);

  // 5. Dải phân cách cứng hai bên rìa (4 đoạn 25m x 2 bên x 10 chunks = 80 instances)
  const BARRIER_SEGS_PER_SIDE = 4;
  const barrierSegLen = CHUNK_LEN / BARRIER_SEGS_PER_SIDE;
  const barrierGeo = mergeColored([
    { geo: new THREE.BoxGeometry(0.62, 0.88, barrierSegLen).translate(0, 0.44, 0), color: 0x9aa4b2 },
    { geo: new THREE.BoxGeometry(0.7, 0.2, barrierSegLen).translate(0, 0.94, 0), color: 0xef4444 },
  ]);
  const barrierMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  const barrierInst = new THREE.InstancedMesh(
    barrierGeo,
    barrierMat,
    CHUNK_COUNT * 2 * BARRIER_SEGS_PER_SIDE
  );
  barrierInst.castShadow = true;
  barrierInst.receiveShadow = true;
  barrierInst.frustumCulled = false;
  root.add(barrierInst);

  // 6. Cột đèn cao tốc (2 vị trí/chunk x 2 bên x 10 chunks = 40 instances)
  const POLES_PER_CHUNK_SIDE = 2;
  const poleBodyGeo = mergeColored([
    { geo: new THREE.CylinderGeometry(0.14, 0.22, 9.6, 5).translate(0, 4.8, 0), color: 0x475569 },
    { geo: new THREE.BoxGeometry(2.6, 0.2, 0.36).translate(1.15, 9.6, 0), color: 0x334155 },
  ]);
  const poleBodyMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  const poleInst = new THREE.InstancedMesh(
    poleBodyGeo,
    poleBodyMat,
    CHUNK_COUNT * 2 * POLES_PER_CHUNK_SIDE
  );
  poleInst.castShadow = true;
  poleInst.frustumCulled = false;
  root.add(poleInst);

  const lampHeadGeo = new THREE.BoxGeometry(1.15, 0.16, 0.46);
  const lampHeadMat = new THREE.MeshStandardMaterial({
    color: 0xffedd5,
    emissive: 0xffb703,
    emissiveIntensity: 2.4,
    roughness: 0.2,
  });
  const lampHeadInst = new THREE.InstancedMesh(
    lampHeadGeo,
    lampHeadMat,
    CHUNK_COUNT * 2 * POLES_PER_CHUNK_SIDE
  );
  lampHeadInst.frustumCulled = false;
  root.add(lampHeadInst);

  // 7. Biển báo trên cao (5 cổng gantry tái sử dụng mỗi 200m)
  const GANTRY_COUNT = 5;
  const gantryFrameGeo = mergeColored([
    { geo: new THREE.BoxGeometry(0.7, 7.6, 0.7).translate(-(HIGHWAY_HALF + 1.5), 3.8, 0), color: 0x334155 },
    { geo: new THREE.BoxGeometry(0.7, 7.6, 0.7).translate(HIGHWAY_HALF + 1.5, 3.8, 0), color: 0x334155 },
    { geo: new THREE.BoxGeometry(HIGHWAY_HALF * 2 + 3.8, 0.58, 0.65).translate(0, 7.5, 0), color: 0x475569 },
    { geo: new THREE.BoxGeometry(14.6, 2.2, 0.3).translate(0, 6.4, 0), color: 0x1e293b },
  ]);
  const gantryFrameMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  const gantryInst = new THREE.InstancedMesh(gantryFrameGeo, gantryFrameMat, GANTRY_COUNT);
  gantryInst.castShadow = true;
  gantryInst.frustumCulled = false;
  root.add(gantryInst);

  const gantryFaceGeo = new THREE.PlaneGeometry(14.1, 1.9);
  const gantryFaces: THREE.Mesh[] = [];
  for (let i = 0; i < GANTRY_COUNT; i++) {
    const spec = GANTRY_SIGNS[i % GANTRY_SIGNS.length];
    const tex = createSignTexture(spec.title, spec.sub, '#0b1b33', '#ffffff', '#ffb703');
    textures.push(tex);
    const mat = new THREE.MeshLambertMaterial({ map: tex, flatShading: true });
    const face = new THREE.Mesh(gantryFaceGeo, mat);
    face.rotation.y = Math.PI;
    face.position.set(0, 6.4, -1000);
    root.add(face);
    gantryFaces.push(face);
  }

  // 8. Tòa nhà thành phố & đồi núi hai bên lướt qua (InstancedMesh)
  const BUILDINGS_PER_CHUNK = 14;
  const buildingGeo = new THREE.BoxGeometry(1, 1, 1);
  const buildingTex = createBuildingFacadeTexture(4242);
  textures.push(buildingTex);
  const buildingMat = new THREE.MeshStandardMaterial({
    map: buildingTex,
    roughness: 0.72,
    metalness: 0.15,
    emissive: 0xffe4a0,
    emissiveMap: buildingTex,
    emissiveIntensity: 0.35,
  });
  const buildingInst = new THREE.InstancedMesh(
    buildingGeo,
    buildingMat,
    CHUNK_COUNT * BUILDINGS_PER_CHUNK
  );
  buildingInst.castShadow = false;
  buildingInst.receiveShadow = true;
  buildingInst.frustumCulled = false;
  root.add(buildingInst);

  const HILLS_PER_CHUNK = 8;
  const hillGeo = new THREE.ConeGeometry(1, 1, 5);
  const hillMat = new THREE.MeshLambertMaterial({ color: 0x263547, flatShading: true });
  const hillInst = new THREE.InstancedMesh(hillGeo, hillMat, CHUNK_COUNT * HILLS_PER_CHUNK);
  hillInst.receiveShadow = true;
  hillInst.frustumCulled = false;
  root.add(hillInst);

  const TREES_PER_CHUNK = 14;
  const treeGeo = mergeColored([
    { geo: new THREE.CylinderGeometry(0.18, 0.28, 1.8, 5).translate(0, 0.9, 0), color: 0x5c4033 },
    { geo: new THREE.ConeGeometry(1.15, 3.2, 6).translate(0, 3.0, 0), color: 0x2d5a3c },
    { geo: new THREE.ConeGeometry(0.85, 2.4, 6).translate(0, 4.5, 0), color: 0x356b46 },
  ]);
  const treeMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  const treeInst = new THREE.InstancedMesh(treeGeo, treeMat, CHUNK_COUNT * TREES_PER_CHUNK);
  treeInst.castShadow = false;
  treeInst.frustumCulled = false;
  root.add(treeInst);

  // Cổng xuất phát & vạch đích cho chế độ RACE (Z = 0 và Z = 5000)
  {
    const startChecker = buildCheckerLine(HIGHWAY_HALF * 2, 0.056, 22, 2, 0.65);
    startChecker.position.set(0, 0, START_Z);
    root.add(startChecker);

    const startArch = buildGantryArch(
      HIGHWAY_HALF * 2,
      'CAO TỐC VÔ TẬN · 5 LÀN',
      'START GRID · 5000M EXPRESS SPRINT',
      textures,
      true
    );
    startArch.position.set(0, 0, START_Z);
    root.add(startArch);

    const finishChecker = buildCheckerLine(HIGHWAY_HALF * 2, 0.056, 22, 3, 0.8);
    finishChecker.position.set(0, 0, FINISH_Z);
    root.add(finishChecker);

    const finishArch = buildGantryArch(
      HIGHWAY_HALF * 2,
      'FINISH · 5000M',
      'CONTINUE ENDLESSLY IN FREE ROAM',
      textures,
      false
    );
    finishArch.position.set(0, 0, FINISH_Z);
    root.add(finishArch);
  }

  // =========================================================================
  // HÀM CẬP NHẬT MA TRẬN CHO 1 CHUNK KHI CUỐN CHIẾU
  // =========================================================================
  function updateChunkSlot(slot: ChunkSlot): void {
    const sIdx = slot.slotIndex;
    const z0 = slot.zStart;
    const zMid = z0 + CHUNK_LEN * 0.5;
    const wIdx = slot.worldChunkIdx;

    // 1. Mặt đường nhựa
    dummy.position.set(0, 0, zMid);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    asphaltInst.setMatrixAt(sIdx, dummy.matrix);

    // 2. Hai dải đất bên ngoài cao tốc
    const stripCenterX = HIGHWAY_HALF + groundStripW * 0.5;
    for (let side = 0; side < 2; side++) {
      const sign = side === 0 ? -1 : 1;
      dummy.position.set(sign * stripCenterX, -0.1, zMid);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      groundInst.setMatrixAt(sIdx * 2 + side, dummy.matrix);
    }

    // 3. Vạch biên vàng trái/phải
    for (let side = 0; side < 2; side++) {
      const sign = side === 0 ? -1 : 1;
      dummy.position.set(sign * (HIGHWAY_HALF - 1.15), 0.048, zMid);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      edgeLineInst.setMatrixAt(sIdx * 2 + side, dummy.matrix);
    }

    // 4. Vạch kẻ đứt đoạn 5 làn
    let dashBase = sIdx * LANE_DIVIDERS.length * DASHES_PER_CHUNK;
    const dashStep = CHUNK_LEN / DASHES_PER_CHUNK;
    for (let l = 0; l < LANE_DIVIDERS.length; l++) {
      const lx = LANE_DIVIDERS[l];
      for (let d = 0; d < DASHES_PER_CHUNK; d++) {
        dummy.position.set(lx, 0.048, z0 + (d + 0.5) * dashStep);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        dashInst.setMatrixAt(dashBase++, dummy.matrix);
      }
    }

    // 5. Dải phân cách cứng
    let barBase = sIdx * 2 * BARRIER_SEGS_PER_SIDE;
    for (let side = 0; side < 2; side++) {
      const bx = (side === 0 ? -1 : 1) * HIGHWAY_BARRIER_X;
      for (let b = 0; b < BARRIER_SEGS_PER_SIDE; b++) {
        dummy.position.set(bx, 0, z0 + (b + 0.5) * barrierSegLen);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        barrierInst.setMatrixAt(barBase++, dummy.matrix);
      }
    }

    // 6. Cột đèn cao tốc mỗi 50m
    let poleBase = sIdx * 2 * POLES_PER_CHUNK_SIDE;
    for (let p = 0; p < POLES_PER_CHUNK_SIDE; p++) {
      const pz = z0 + 25 + p * 50;
      for (let side = 0; side < 2; side++) {
        const sign = side === 0 ? -1 : 1;
        const px = sign * (HIGHWAY_BARRIER_X + 0.9);
        const rotY = sign === -1 ? 0 : Math.PI;
        dummy.position.set(px, 0, pz);
        dummy.rotation.set(0, rotY, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        poleInst.setMatrixAt(poleBase, dummy.matrix);

        dummy.position.set(px - sign * 1.95, 9.45, pz);
        dummy.rotation.set(0, rotY, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        lampHeadInst.setMatrixAt(poleBase, dummy.matrix);
        poleBase++;
      }
    }

    // 7. Biển báo trên cao (mỗi 200m: khi worldChunkIdx là số chẵn)
    if (Math.abs(wIdx) % 2 === 0) {
      const gantryIdx = ((Math.floor(wIdx / 2) % GANTRY_COUNT) + GANTRY_COUNT) % GANTRY_COUNT;
      const gz = z0 + 50;
      dummy.position.set(0, 0, gz);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      gantryInst.setMatrixAt(gantryIdx, dummy.matrix);
      gantryFaces[gantryIdx].position.set(0, 6.4, gz - 0.17);
    }

    // 8. Scenery deterministic theo worldChunkIdx
    const chunkSeed = ((wIdx * 73856093) ^ 0x9e3779b9) >>> 0;
    const rng = mulberry32(chunkSeed);

    const bBase = sIdx * BUILDINGS_PER_CHUNK;
    for (let i = 0; i < BUILDINGS_PER_CHUNK; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const distX = HIGHWAY_HALF + 16 + rng() * 68;
      const bz = z0 + rng() * CHUNK_LEN;
      const bw = 9 + rng() * 14;
      const bd = 9 + rng() * 14;
      const bh = 16 + rng() * 46;
      dummy.position.set(side * distX, bh * 0.5, bz);
      dummy.rotation.set(0, (rng() - 0.5) * 0.25, 0);
      dummy.scale.set(bw, bh, bd);
      dummy.updateMatrix();
      buildingInst.setMatrixAt(bBase + i, dummy.matrix);

      tempColor.setHSL(0.58 + (rng() - 0.5) * 0.08, 0.24, 0.55 + rng() * 0.35);
      buildingInst.setColorAt(bBase + i, tempColor);
    }

    const hBase = sIdx * HILLS_PER_CHUNK;
    for (let i = 0; i < HILLS_PER_CHUNK; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const distX = HIGHWAY_HALF + 52 + rng() * 75;
      const hz = z0 + rng() * CHUNK_LEN;
      const rad = 18 + rng() * 24;
      const hh = 14 + rng() * 26;
      dummy.position.set(side * distX, hh * 0.45, hz);
      dummy.rotation.set(0, rng() * Math.PI * 2, 0);
      dummy.scale.set(rad, hh, rad);
      dummy.updateMatrix();
      hillInst.setMatrixAt(hBase + i, dummy.matrix);
      tempColor.setHSL(0.57, 0.22, 0.28 + rng() * 0.14);
      hillInst.setColorAt(hBase + i, tempColor);
    }

    const tBase = sIdx * TREES_PER_CHUNK;
    for (let i = 0; i < TREES_PER_CHUNK; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const distX = HIGHWAY_HALF + 5 + rng() * 12;
      const tz = z0 + rng() * CHUNK_LEN;
      const sc = 0.85 + rng() * 0.55;
      dummy.position.set(side * distX, 0, tz);
      dummy.rotation.set(0, rng() * Math.PI * 2, 0);
      dummy.scale.setScalar(sc);
      dummy.updateMatrix();
      treeInst.setMatrixAt(tBase + i, dummy.matrix);
      tempColor.setScalar(0.85 + rng() * 0.3);
      treeInst.setColorAt(tBase + i, tempColor);
    }
  }

  function flushInstanceUpdates(): void {
    asphaltInst.instanceMatrix.needsUpdate = true;
    groundInst.instanceMatrix.needsUpdate = true;
    edgeLineInst.instanceMatrix.needsUpdate = true;
    dashInst.instanceMatrix.needsUpdate = true;
    barrierInst.instanceMatrix.needsUpdate = true;
    poleInst.instanceMatrix.needsUpdate = true;
    lampHeadInst.instanceMatrix.needsUpdate = true;
    gantryInst.instanceMatrix.needsUpdate = true;
    buildingInst.instanceMatrix.needsUpdate = true;
    if (buildingInst.instanceColor) buildingInst.instanceColor.needsUpdate = true;
    hillInst.instanceMatrix.needsUpdate = true;
    if (hillInst.instanceColor) hillInst.instanceColor.needsUpdate = true;
    treeInst.instanceMatrix.needsUpdate = true;
    if (treeInst.instanceColor) treeInst.instanceColor.needsUpdate = true;
  }

  // Khởi tạo 10 chunks từ Z = -200 tới Z = +800
  const chunks: ChunkSlot[] = [];
  for (let i = 0; i < CHUNK_COUNT; i++) {
    const worldChunkIdx = i - 2;
    const slot: ChunkSlot = {
      slotIndex: i,
      zStart: worldChunkIdx * CHUNK_LEN,
      worldChunkIdx,
    };
    chunks.push(slot);
    updateChunkSlot(slot);
  }
  flushInstanceUpdates();

  // Bể obstacle cố định cho dải phân cách hai bên (tịnh tiến theo xe, 0 allocation)
  const GUARDRAIL_POOL_COUNT = 18;
  const obstacles: Obstacle[] = [];
  for (let i = 0; i < GUARDRAIL_POOL_COUNT; i++) {
    obstacles.push({ x: -HIGHWAY_BARRIER_X, z: i * 2 - 16, r: 0.95, type: 'barrier' });
    obstacles.push({ x: HIGHWAY_BARRIER_X, z: i * 2 - 16, r: 0.95, type: 'barrier' });
  }

  let lastBarrierGridZ = Number.NaN;

  function updateDynamicWorld(_carX: number, carZ: number): void {
    // 1. Cập nhật vị trí các segment lan can quanh xe
    const gridZ = Math.floor(carZ / 2) * 2;
    if (gridZ !== lastBarrierGridZ) {
      lastBarrierGridZ = gridZ;
      const baseZ = gridZ - 16;
      for (let i = 0; i < GUARDRAIL_POOL_COUNT; i++) {
        const z = baseZ + i * 2;
        obstacles[i * 2].z = z;
        obstacles[i * 2 + 1].z = z;
      }
    }

    // 2. Cuốn chiếu 10 Road Chunks
    let minWorldIdx = chunks[0].worldChunkIdx;
    let maxWorldIdx = chunks[0].worldChunkIdx;
    for (let i = 1; i < CHUNK_COUNT; i++) {
      const w = chunks[i].worldChunkIdx;
      if (w < minWorldIdx) minWorldIdx = w;
      if (w > maxWorldIdx) maxWorldIdx = w;
    }

    let dirty = false;
    for (let i = 0; i < CHUNK_COUNT; i++) {
      const slot = chunks[i];
      if (carZ - (slot.zStart + CHUNK_LEN) > RECYCLE_BEHIND_DIST) {
        maxWorldIdx += 1;
        slot.worldChunkIdx = maxWorldIdx;
        slot.zStart = maxWorldIdx * CHUNK_LEN;
        updateChunkSlot(slot);
        dirty = true;
      } else if (slot.zStart - carZ > RECYCLE_AHEAD_DIST) {
        minWorldIdx -= 1;
        slot.worldChunkIdx = minWorldIdx;
        slot.zStart = minWorldIdx * CHUNK_LEN;
        updateChunkSlot(slot);
        dirty = true;
      }
    }

    if (dirty) {
      flushInstanceUpdates();
    }
  }

  return {
    mapId: 'endless_highway',
    group: root,
    atmosphere: HIGHWAY_ATMOSPHERE,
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
    getResetSpawn,
    updateDynamicWorld,
    dispose: () => {
      scene.remove(root);
      disposeGroupResources(root, textures);
    },
  };
}

import * as THREE from 'three';
import { GraphicsSettings } from '../../types/game.types';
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
  createBeveledCurbGeometry,
  createCorrugatedGuardrailGeometry,
  createManholeTexture,
  createSignTexture,
  createZzzNeonSignTexture,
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
  skyColor: 0x0b1224,
  fogConfig: {
    color: 0x10182e,
    density: 0.0012,
  },
  cameraFar: 950,
  hemiSkyColor: 0x456db8,
  hemiGroundColor: 0x161b33,
  ambientIntensity: 0.42,
  sunColor: 0xc2d8ff,
  sunIntensity: 0.54,
};

function createBuildingFacadeTexture(seed: number): THREE.CanvasTexture {
  const rand = mulberry32(seed);
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#0b101e';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const cols = 8;
    const rows = 20;
    const padX = 10;
    const padY = 10;
    const cellW = (canvas.width - padX * 2) / cols;
    const cellH = (canvas.height - padY * 2) / rows;
    const litColors = ['#ff5500', '#d4ff00', '#00f0ff', '#f8fafc'];

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (rand() < 0.46) {
          ctx.fillStyle = rand() < 0.5 ? '#121a2d' : '#18243d';
        } else {
          ctx.fillStyle = litColors[Math.floor(rand() * litColors.length)];
        }
        ctx.fillRect(padX + c * cellW + 3, padY + r * cellH + 3, cellW - 6, cellH - 7);
      }
      ctx.fillStyle = '#060912';
      ctx.fillRect(0, padY + r * cellH, canvas.width, 2);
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
  { title: 'ENDLESS EXPRESSWAY · 5 LANES', sub: 'NEW ERIDU OUTER RING · PASS WITH CARE' },
  { title: 'TRẠM QUAN SÁT CAO TỐC', sub: 'NEAR-MISS >120 KM/H · +250 PTS' },
  { title: 'ĐẠI LỘ XUYÊN ĐÊM', sub: 'CHÚ Ý XE TẢI THÙNG LÀN PHẢI' },
];

export function buildEndlessHighwayWorld(scene: THREE.Scene): WorldInstance {
  const root = new THREE.Group();
  scene.add(root);
  const textures: THREE.Texture[] = [];
  const lowQualityHiddenObjects: THREE.Object3D[] = [];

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
  const hazardYellowColor = new THREE.Color(0xfacc15);
  const hazardDarkColor = new THREE.Color(0x1f2738);
  const zzzCrownColors = [
    new THREE.Color(0xff5500),
    new THREE.Color(0xd4ff00),
    new THREE.Color(0x00f0ff),
  ];

  // 1. Mặt đường nhựa 5 làn (10 chunks)
  const asphaltGeo = new THREE.BoxGeometry(HIGHWAY_HALF * 2, 0.08, CHUNK_LEN);
  const asphaltMat = new THREE.MeshStandardMaterial({
    color: 0x1c2230,
    roughness: 0.56,
    metalness: 0.16,
    flatShading: true,
  });
  const asphaltInst = new THREE.InstancedMesh(asphaltGeo, asphaltMat, CHUNK_COUNT);
  asphaltInst.receiveShadow = true;
  asphaltInst.frustumCulled = false;
  root.add(asphaltInst);

  // 2. Nền đất / thành phố hai bên cao tốc
  const groundStripW = 220;
  const groundStripGeo = new THREE.BoxGeometry(groundStripW, 0.2, CHUNK_LEN);
  const groundStripMat = new THREE.MeshStandardMaterial({
    color: 0x121827,
    roughness: 0.9,
    metalness: 0.05,
    flatShading: true,
  });
  const groundInst = new THREE.InstancedMesh(groundStripGeo, groundStripMat, CHUNK_COUNT * 2);
  groundInst.receiveShadow = true;
  groundInst.frustumCulled = false;
  root.add(groundInst);

  // 3. Vạch kẻ biên liên tục trái/phải & lề vát cạnh ZZZ (beveled curbs)
  const edgeLineGeo = new THREE.BoxGeometry(0.28, 0.02, CHUNK_LEN);
  const yellowLineMat = new THREE.MeshStandardMaterial({
    color: 0xfacc15,
    emissive: 0x854d0e,
    emissiveIntensity: 0.24,
    roughness: 0.42,
  });
  const edgeLineInst = new THREE.InstancedMesh(edgeLineGeo, yellowLineMat, CHUNK_COUNT * 2);
  edgeLineInst.frustumCulled = false;
  root.add(edgeLineInst);

  const CURBS_PER_SIDE_CHUNK = 10;
  const curbSegLen = CHUNK_LEN / CURBS_PER_SIDE_CHUNK - 0.04;
  const curbGeo = createBeveledCurbGeometry(0.46, 0.2, curbSegLen);
  const curbMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.54,
    metalness: 0.15,
    flatShading: true,
  });
  const curbInst = new THREE.InstancedMesh(
    curbGeo,
    curbMat,
    CHUNK_COUNT * 2 * CURBS_PER_SIDE_CHUNK
  );
  curbInst.receiveShadow = true;
  curbInst.frustumCulled = false;
  root.add(curbInst);

  // 4. Vạch kẻ phân làn đứt đoạn & nắp cống làn khẩn cấp
  const LANE_DIVIDERS = [5.85, 1.95, -1.95, -5.85];
  const DASHES_PER_CHUNK = 5;
  const dashGeo = new THREE.BoxGeometry(0.18, 0.02, 7.5);
  const whiteLineMat = new THREE.MeshStandardMaterial({
    color: 0xf1f5f9,
    emissive: 0x334155,
    emissiveIntensity: 0.14,
    roughness: 0.4,
  });
  const dashInst = new THREE.InstancedMesh(
    dashGeo,
    whiteLineMat,
    CHUNK_COUNT * LANE_DIVIDERS.length * DASHES_PER_CHUNK
  );
  dashInst.frustumCulled = false;
  root.add(dashInst);

  const MANHOLES_PER_CHUNK = 3;
  const manholeTex = createManholeTexture();
  textures.push(manholeTex);
  const manholeGeo = new THREE.CircleGeometry(0.48, 12);
  manholeGeo.rotateX(-Math.PI / 2);
  const manholeMat = new THREE.MeshStandardMaterial({
    map: manholeTex,
    roughness: 0.3,
    metalness: 0.72,
  });
  const manholeInst = new THREE.InstancedMesh(
    manholeGeo,
    manholeMat,
    CHUNK_COUNT * MANHOLES_PER_CHUNK
  );
  manholeInst.receiveShadow = true;
  manholeInst.frustumCulled = false;
  root.add(manholeInst);
  lowQualityHiddenObjects.push(manholeInst);

  // 5. Rào chắn kim loại phản quang W-beam hai bên rìa
  const BARRIER_SEGS_PER_SIDE = 4;
  const barrierSegLen = CHUNK_LEN / BARRIER_SEGS_PER_SIDE;
  const barrierGeo = createCorrugatedGuardrailGeometry(barrierSegLen);
  const barrierMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.22,
    metalness: 0.8,
    envMapIntensity: 1.0,
    flatShading: true,
  });
  const barrierInst = new THREE.InstancedMesh(
    barrierGeo,
    barrierMat,
    CHUNK_COUNT * 2 * BARRIER_SEGS_PER_SIDE
  );
  barrierInst.castShadow = true;
  barrierInst.receiveShadow = true;
  barrierInst.frustumCulled = false;
  root.add(barrierInst);

  const reflectorGeo = new THREE.BoxGeometry(0.18, 0.14, 0.42);
  const reflectorMat = new THREE.MeshStandardMaterial({
    color: 0xff5500,
    emissive: 0xff5500,
    emissiveIntensity: 1.4,
    roughness: 0.25,
  });
  const reflectorInst = new THREE.InstancedMesh(
    reflectorGeo,
    reflectorMat,
    CHUNK_COUNT * 2 * BARRIER_SEGS_PER_SIDE
  );
  reflectorInst.frustumCulled = false;
  root.add(reflectorInst);

  // 6. Cột đèn cao tốc (2 vị trí/chunk x 2 bên x 10 chunks = 40 instances)
  const POLES_PER_CHUNK_SIDE = 2;
  const poleBodyGeo = mergeColored([
    { geo: new THREE.CylinderGeometry(0.14, 0.22, 9.6, 6).translate(0, 4.8, 0), color: 0x3b485e },
    { geo: new THREE.BoxGeometry(2.6, 0.2, 0.36).translate(1.15, 9.6, 0), color: 0x242e42 },
  ]);
  const poleBodyMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.42,
    metalness: 0.65,
    flatShading: true,
  });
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
    emissiveIntensity: 2.3,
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
    { geo: new THREE.BoxGeometry(0.7, 7.6, 0.7).translate(-(HIGHWAY_HALF + 1.5), 3.8, 0), color: 0x2a3448 },
    { geo: new THREE.BoxGeometry(0.7, 7.6, 0.7).translate(HIGHWAY_HALF + 1.5, 3.8, 0), color: 0x2a3448 },
    { geo: new THREE.BoxGeometry(HIGHWAY_HALF * 2 + 3.8, 0.58, 0.65).translate(0, 7.5, 0), color: 0x3f4c66 },
    { geo: new THREE.BoxGeometry(14.6, 2.2, 0.3).translate(0, 6.4, 0), color: 0x161d2e },
  ]);
  const gantryFrameMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.48,
    metalness: 0.55,
    flatShading: true,
  });
  const gantryInst = new THREE.InstancedMesh(gantryFrameGeo, gantryFrameMat, GANTRY_COUNT);
  gantryInst.castShadow = true;
  gantryInst.frustumCulled = false;
  root.add(gantryInst);

  const gantryFaceGeo = new THREE.PlaneGeometry(14.1, 1.9);
  const gantryFaces: THREE.Mesh[] = [];
  for (let i = 0; i < GANTRY_COUNT; i++) {
    const spec = GANTRY_SIGNS[i % GANTRY_SIGNS.length];
    const tex = createSignTexture(spec.title, spec.sub, '#070c1a', '#d4ff00', '#ff5500');
    textures.push(tex);
    const mat = new THREE.MeshStandardMaterial({
      map: tex,
      emissive: 0xffffff,
      emissiveMap: tex,
      emissiveIntensity: 0.65,
      roughness: 0.3,
    });
    const face = new THREE.Mesh(gantryFaceGeo, mat);
    face.rotation.y = Math.PI;
    face.position.set(0, 6.4, -1000);
    root.add(face);
    gantryFaces.push(face);
  }

  // 8. Kiến trúc tòa nhà đô thị đa tầng hai bên cao tốc (InstancedMesh pools, 0 allocation)
  const BUILDINGS_PER_CHUNK = 10;
  const TOTAL_BUILDINGS = CHUNK_COUNT * BUILDINGS_PER_CHUNK;
  const unitBoxGeo = new THREE.BoxGeometry(1, 1, 1);

  const buildingTex = createBuildingFacadeTexture(4242);
  textures.push(buildingTex);
  const buildingMat = new THREE.MeshStandardMaterial({
    map: buildingTex,
    roughness: 0.15,
    metalness: 0.8,
    envMapIntensity: 1.05,
    emissive: 0xffffff,
    emissiveMap: buildingTex,
    emissiveIntensity: 0.65,
  });
  const buildingInst = new THREE.InstancedMesh(unitBoxGeo, buildingMat, TOTAL_BUILDINGS);
  buildingInst.receiveShadow = true;
  buildingInst.frustumCulled = false;
  root.add(buildingInst);

  const podiumMat = new THREE.MeshStandardMaterial({
    color: 0x1b2233,
    roughness: 0.72,
    metalness: 0.28,
    flatShading: true,
  });
  const podiumInst = new THREE.InstancedMesh(unitBoxGeo, podiumMat, TOTAL_BUILDINGS);
  podiumInst.receiveShadow = true;
  podiumInst.frustumCulled = false;
  root.add(podiumInst);

  const awningMat = new THREE.MeshStandardMaterial({
    color: 0x111726,
    roughness: 0.44,
    metalness: 0.55,
    flatShading: true,
  });
  const awningInst = new THREE.InstancedMesh(unitBoxGeo, awningMat, TOTAL_BUILDINGS);
  awningInst.frustumCulled = false;
  root.add(awningInst);

  const crownMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: 0xffffff,
    emissiveIntensity: 1.15,
    roughness: 0.25,
    flatShading: true,
  });
  const crownInst = new THREE.InstancedMesh(unitBoxGeo, crownMat, TOTAL_BUILDINGS);
  crownInst.frustumCulled = false;
  root.add(crownInst);

  const pilasterMat = new THREE.MeshStandardMaterial({
    color: 0x26324a,
    roughness: 0.62,
    metalness: 0.35,
    flatShading: true,
  });
  const pilasterInst = new THREE.InstancedMesh(unitBoxGeo, pilasterMat, TOTAL_BUILDINGS * 4);
  pilasterInst.frustumCulled = false;
  root.add(pilasterInst);
  lowQualityHiddenObjects.push(pilasterInst);

  const corniceInst = new THREE.InstancedMesh(unitBoxGeo, podiumMat, TOTAL_BUILDINGS * 2);
  corniceInst.frustumCulled = false;
  root.add(corniceInst);
  lowQualityHiddenObjects.push(corniceInst);

  const rooftopMat = new THREE.MeshStandardMaterial({
    color: 0x141b2b,
    roughness: 0.72,
    metalness: 0.3,
    flatShading: true,
  });
  const rooftopInst = new THREE.InstancedMesh(unitBoxGeo, rooftopMat, TOTAL_BUILDINGS * 2);
  rooftopInst.frustumCulled = false;
  root.add(rooftopInst);
  lowQualityHiddenObjects.push(rooftopInst);

  const neonHorizTex = createZzzNeonSignTexture(
    'NEW ERIDU',
    'EXPRESSWAY SECTOR · 24H',
    '#090e1c',
    '#ff5500',
    '#d4ff00',
    false
  );
  const neonVertTex = createZzzNeonSignTexture(
    'NITRO',
    'HOLLOW RUN',
    '#09111e',
    '#00f0ff',
    '#d4ff00',
    true
  );
  textures.push(neonHorizTex, neonVertTex);

  const neonHorizMat = new THREE.MeshStandardMaterial({
    map: neonHorizTex,
    emissive: 0xffffff,
    emissiveMap: neonHorizTex,
    emissiveIntensity: 1.4,
    roughness: 0.25,
  });
  const neonVertMat = new THREE.MeshStandardMaterial({
    map: neonVertTex,
    emissive: 0xffffff,
    emissiveMap: neonVertTex,
    emissiveIntensity: 1.5,
    roughness: 0.25,
  });
  const neonPlaneGeo = new THREE.PlaneGeometry(1, 1);
  const neonHorizInst = new THREE.InstancedMesh(neonPlaneGeo, neonHorizMat, TOTAL_BUILDINGS);
  neonHorizInst.frustumCulled = false;
  root.add(neonHorizInst);

  const neonVertInst = new THREE.InstancedMesh(neonPlaneGeo, neonVertMat, TOTAL_BUILDINGS);
  neonVertInst.frustumCulled = false;
  root.add(neonVertInst);
  lowQualityHiddenObjects.push(neonVertInst);

  const HILLS_PER_CHUNK = 8;
  const hillGeo = new THREE.ConeGeometry(1, 1, 5);
  const hillMat = new THREE.MeshLambertMaterial({ color: 0x1c273b, flatShading: true });
  const hillInst = new THREE.InstancedMesh(hillGeo, hillMat, CHUNK_COUNT * HILLS_PER_CHUNK);
  hillInst.receiveShadow = true;
  hillInst.frustumCulled = false;
  root.add(hillInst);

  const TREES_PER_CHUNK = 14;
  const treeGeo = mergeColored([
    { geo: new THREE.CylinderGeometry(0.18, 0.28, 1.8, 5).translate(0, 0.9, 0), color: 0x4b3528 },
    { geo: new THREE.ConeGeometry(1.15, 3.2, 6).translate(0, 3.0, 0), color: 0x204732 },
    { geo: new THREE.ConeGeometry(0.85, 2.4, 6).translate(0, 4.5, 0), color: 0x27573d },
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
  // HÀM CẬP NHẬT MA TRẬN CHO 1 CHUNK KHI CUỐN CHIẾU (ZERO GC)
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

    // 3. Vạch biên vàng & lề đường vát cạnh 3D trái/phải
    let curbBase = sIdx * 2 * CURBS_PER_SIDE_CHUNK;
    const curbStep = CHUNK_LEN / CURBS_PER_SIDE_CHUNK;
    for (let side = 0; side < 2; side++) {
      const sign = side === 0 ? -1 : 1;
      dummy.position.set(sign * (HIGHWAY_HALF - 1.15), 0.048, zMid);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      edgeLineInst.setMatrixAt(sIdx * 2 + side, dummy.matrix);

      for (let c = 0; c < CURBS_PER_SIDE_CHUNK; c++) {
        dummy.position.set(sign * (HIGHWAY_HALF + 0.16), 0.02, z0 + (c + 0.5) * curbStep);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        curbInst.setMatrixAt(curbBase, dummy.matrix);
        curbInst.setColorAt(curbBase, c % 2 === 0 ? hazardYellowColor : hazardDarkColor);
        curbBase++;
      }
    }

    // 4. Vạch kẻ đứt đoạn 5 làn & nắp cống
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

    const mhBase = sIdx * MANHOLES_PER_CHUNK;
    for (let m = 0; m < MANHOLES_PER_CHUNK; m++) {
      const sideSign = (m + wIdx) % 2 === 0 ? -1 : 1;
      dummy.position.set(sideSign * (HIGHWAY_HALF - 0.65), 0.049, z0 + 16 + m * 33);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      manholeInst.setMatrixAt(mhBase + m, dummy.matrix);
    }

    // 5. Rào chắn kim loại phản quang W-beam + đèn phản quang
    let barBase = sIdx * 2 * BARRIER_SEGS_PER_SIDE;
    for (let side = 0; side < 2; side++) {
      const sign = side === 0 ? -1 : 1;
      const bx = sign * HIGHWAY_BARRIER_X;
      for (let b = 0; b < BARRIER_SEGS_PER_SIDE; b++) {
        const bz = z0 + (b + 0.5) * barrierSegLen;
        dummy.position.set(bx, 0, bz);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        barrierInst.setMatrixAt(barBase, dummy.matrix);

        dummy.position.set(bx - sign * 0.09, 0.68, bz);
        dummy.updateMatrix();
        reflectorInst.setMatrixAt(barBase, dummy.matrix);
        barBase++;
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

    // 8. Kiến trúc tòa nhà đô thị đa tầng hai bên cao tốc (deterministic, 0 GC)
    const chunkSeed = ((wIdx * 73856093) ^ 0x9e3779b9) >>> 0;
    const rng = mulberry32(chunkSeed);

    const bBase = sIdx * BUILDINGS_PER_CHUNK;
    for (let i = 0; i < BUILDINGS_PER_CHUNK; i++) {
      const bIdx = bBase + i;
      const side = i % 2 === 0 ? -1 : 1;
      const distX = HIGHWAY_HALF + 19 + rng() * 64;
      const bx = side * distX;
      const bz = z0 + 5 + (i / BUILDINGS_PER_CHUNK) * (CHUNK_LEN - 10) + (rng() - 0.5) * 6;
      const bw = 11 + rng() * 12; // width facing highway
      const bd = 11 + rng() * 12; // depth
      const bh = 20 + rng() * 48;
      const bYaw = (side === -1 ? Math.PI * 0.5 : -Math.PI * 0.5) + (rng() - 0.5) * 0.12;
      const cosY = Math.cos(bYaw);
      const sinY = Math.sin(bYaw);

      const podiumH = THREE.MathUtils.clamp(bh * 0.22, 4.8, 7.6);
      const shaftH = Math.max(8, bh - podiumH);

      // Podium
      dummy.position.set(bx, podiumH * 0.5, bz);
      dummy.rotation.set(0, bYaw, 0);
      dummy.scale.set(bw + 0.9, podiumH, bd + 0.9);
      dummy.updateMatrix();
      podiumInst.setMatrixAt(bIdx, dummy.matrix);

      // Cantilevered canopy facing highway (+Z in local building space)
      const canopyLZ = bd * 0.5 + 1.05;
      dummy.position.set(bx + canopyLZ * sinY, podiumH + 0.2, bz + canopyLZ * cosY);
      dummy.rotation.set(0, bYaw, 0);
      dummy.scale.set(bw + 1.2, 0.34, 2.2);
      dummy.updateMatrix();
      awningInst.setMatrixAt(bIdx, dummy.matrix);

      // Reflective glass tower shaft
      dummy.position.set(bx, podiumH + shaftH * 0.5, bz);
      dummy.rotation.set(0, bYaw, 0);
      dummy.scale.set(bw * 0.92, shaftH, bd * 0.92);
      dummy.updateMatrix();
      buildingInst.setMatrixAt(bIdx, dummy.matrix);
      tempColor.setHSL(0.58 + (rng() - 0.5) * 0.08, 0.28, 0.65 + rng() * 0.3);
      buildingInst.setColorAt(bIdx, tempColor);

      // ZZZ Glowing roof crown
      dummy.position.set(bx, bh + 0.4, bz);
      dummy.rotation.set(0, bYaw, 0);
      dummy.scale.set(bw * 0.95, 0.8, bd * 0.95);
      dummy.updateMatrix();
      crownInst.setMatrixAt(bIdx, dummy.matrix);
      crownInst.setColorAt(bIdx, zzzCrownColors[(i + Math.abs(wIdx)) % zzzCrownColors.length]);

      // 4 Vertical corner pilasters
      const pxOut = bw * 0.46;
      const pzOut = bd * 0.46;
      let pSlot = bIdx * 4;
      for (let cxSign = -1; cxSign <= 1; cxSign += 2) {
        for (let czSign = -1; czSign <= 1; czSign += 2) {
          const lx = cxSign * pxOut;
          const lz = czSign * pzOut;
          dummy.position.set(bx + lx * cosY + lz * sinY, podiumH + shaftH * 0.5, bz - lx * sinY + lz * cosY);
          dummy.rotation.set(0, bYaw, 0);
          dummy.scale.set(0.92, shaftH + 0.5, 0.92);
          dummy.updateMatrix();
          pilasterInst.setMatrixAt(pSlot++, dummy.matrix);
        }
      }

      // 2 Horizontal balcony / cornice slabs
      let cSlot = bIdx * 2;
      for (let c = 0; c < 2; c++) {
        dummy.position.set(bx, podiumH + shaftH * (0.35 + c * 0.34), bz);
        dummy.rotation.set(0, bYaw, 0);
        dummy.scale.set(bw * 0.98, 0.44, bd * 0.98);
        dummy.updateMatrix();
        corniceInst.setMatrixAt(cSlot++, dummy.matrix);
      }

      // 2 Rooftop AC / mechanical penthouse blocks
      const rSlot = bIdx * 2;
      dummy.position.set(bx - bw * 0.16 * cosY, bh + 1.8, bz + bw * 0.16 * sinY);
      dummy.rotation.set(0, bYaw, 0);
      dummy.scale.set(bw * 0.42, 2.2, bd * 0.42);
      dummy.updateMatrix();
      rooftopInst.setMatrixAt(rSlot, dummy.matrix);

      dummy.position.set(bx + bw * 0.22 * cosY, bh + 3.2, bz - bw * 0.22 * sinY);
      dummy.rotation.set(0, bYaw, 0);
      dummy.scale.set(0.24, 4.6, 0.24);
      dummy.updateMatrix();
      rooftopInst.setMatrixAt(rSlot + 1, dummy.matrix);

      // Horizontal & Vertical New Eridu Neon Signs facing expressway
      const hSignLZ = bd * 0.5 + 2.2;
      const hSignW = Math.min(bw * 0.7, 9.5);
      dummy.position.set(bx + hSignLZ * sinY, podiumH + 1.35, bz + hSignLZ * cosY);
      dummy.rotation.set(0, bYaw, 0);
      dummy.scale.set(hSignW, hSignW * 0.34, 1);
      dummy.updateMatrix();
      neonHorizInst.setMatrixAt(bIdx, dummy.matrix);

      const vLX = (i % 2 === 0 ? -1 : 1) * (bw * 0.34);
      const vLZ = bd * 0.5 + 0.72;
      dummy.position.set(bx + vLX * cosY + vLZ * sinY, podiumH + Math.min(shaftH * 0.45, 10.5), bz - vLX * sinY + vLZ * cosY);
      dummy.rotation.set(0, bYaw, 0);
      dummy.scale.set(2.4, 6.8, 1);
      dummy.updateMatrix();
      neonVertInst.setMatrixAt(bIdx, dummy.matrix);
    }

    const hBase = sIdx * HILLS_PER_CHUNK;
    for (let i = 0; i < HILLS_PER_CHUNK; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const distX = HIGHWAY_HALF + 54 + rng() * 75;
      const hz = z0 + rng() * CHUNK_LEN;
      const rad = 18 + rng() * 24;
      const hh = 14 + rng() * 26;
      dummy.position.set(side * distX, hh * 0.45, hz);
      dummy.rotation.set(0, rng() * Math.PI * 2, 0);
      dummy.scale.set(rad, hh, rad);
      dummy.updateMatrix();
      hillInst.setMatrixAt(hBase + i, dummy.matrix);
      tempColor.setHSL(0.61, 0.24, 0.22 + rng() * 0.12);
      hillInst.setColorAt(hBase + i, tempColor);
    }

    const tBase = sIdx * TREES_PER_CHUNK;
    for (let i = 0; i < TREES_PER_CHUNK; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const distX = HIGHWAY_HALF + 5 + rng() * 11;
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
    curbInst.instanceMatrix.needsUpdate = true;
    if (curbInst.instanceColor) curbInst.instanceColor.needsUpdate = true;
    dashInst.instanceMatrix.needsUpdate = true;
    manholeInst.instanceMatrix.needsUpdate = true;
    barrierInst.instanceMatrix.needsUpdate = true;
    reflectorInst.instanceMatrix.needsUpdate = true;
    poleInst.instanceMatrix.needsUpdate = true;
    lampHeadInst.instanceMatrix.needsUpdate = true;
    gantryInst.instanceMatrix.needsUpdate = true;
    buildingInst.instanceMatrix.needsUpdate = true;
    if (buildingInst.instanceColor) buildingInst.instanceColor.needsUpdate = true;
    podiumInst.instanceMatrix.needsUpdate = true;
    awningInst.instanceMatrix.needsUpdate = true;
    crownInst.instanceMatrix.needsUpdate = true;
    if (crownInst.instanceColor) crownInst.instanceColor.needsUpdate = true;
    pilasterInst.instanceMatrix.needsUpdate = true;
    corniceInst.instanceMatrix.needsUpdate = true;
    rooftopInst.instanceMatrix.needsUpdate = true;
    neonHorizInst.instanceMatrix.needsUpdate = true;
    neonVertInst.instanceMatrix.needsUpdate = true;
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

  function setGraphicsQuality(settings: GraphicsSettings): void {
    const isLow = settings.preset === 'low';
    for (let i = 0; i < lowQualityHiddenObjects.length; i++) {
      lowQualityHiddenObjects[i].visible = !isLow;
    }
    buildingMat.metalness = isLow ? 0.15 : 0.8;
    buildingMat.roughness = isLow ? 0.65 : 0.15;
    buildingMat.envMapIntensity = isLow ? 0.25 : 1.05;
    barrierMat.metalness = isLow ? 0.25 : 0.8;
    barrierMat.roughness = isLow ? 0.55 : 0.22;
    barrierMat.envMapIntensity = isLow ? 0.25 : 1.0;
    neonHorizMat.emissiveIntensity = isLow ? 0.65 : 1.4;
    neonVertMat.emissiveIntensity = isLow ? 0.65 : 1.5;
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
    setGraphicsQuality,
    dispose: () => {
      scene.remove(root);
      disposeGroupResources(root, textures);
    },
  };
}

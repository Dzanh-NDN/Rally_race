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
  buildDriftRingsAtIndices,
  buildGantryArch,
  createBeveledCurbGeometry,
  createCorrugatedGuardrailGeometry,
  createManholeTexture,
  createSignTexture,
  createSpatialRoadLookup,
  createZzzNeonSignTexture,
  disposeGroupResources,
  mergeColored,
  mulberry32,
} from './mapTypes';

const NIGHT_CITY_ATMOSPHERE: MapAtmosphereConfig = {
  skyColor: 0x070b1a,
  fogConfig: {
    color: 0x090f22,
    density: 0.0036,
  },
  cameraFar: 600,
  hemiSkyColor: 0x3b60a8,
  hemiGroundColor: 0x11152c,
  ambientIntensity: 0.34,
  sunColor: 0xb5cbff,
  sunIntensity: 0.34,
};

interface StreetSegment {
  x1: number;
  z1: number;
  x2: number;
  z2: number;
}

interface IntersectionTurn {
  cx: number;
  cz: number;
  /** Hướng xe đi tới ngã tư (unit vector) */
  inX: number;
  inZ: number;
  /** Hướng rẽ hợp lệ (unit vector) */
  outX: number;
  outZ: number;
}

function createWindowFacadeTexture(
  palette: [string, string, string],
  litChance: number,
  seed: number
): THREE.CanvasTexture {
  const rand = mulberry32(seed);
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#090e1c';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const cols = 8;
    const rows = 20;
    const padX = 8;
    const padY = 8;
    const cellW = (canvas.width - padX * 2) / cols;
    const cellH = (canvas.height - padY * 2) / rows;

    for (let r = 0; r < rows; r++) {
      const floorLitBoost = r % 4 === 0 ? 0.14 : 0;
      for (let c = 0; c < cols; c++) {
        const roll = rand();
        if (roll > litChance + floorLitBoost) {
          ctx.fillStyle = rand() < 0.5 ? '#10192d' : '#16233c';
        } else {
          const colorRoll = rand();
          if (colorRoll < 0.42) {
            ctx.fillStyle = palette[0];
          } else if (colorRoll < 0.75) {
            ctx.fillStyle = palette[1];
          } else {
            ctx.fillStyle = palette[2];
          }
        }
        ctx.fillRect(padX + c * cellW + 4, padY + r * cellH + 4, cellW - 8, cellH - 8);
      }
      // Subtle floor spandrel mullion line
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

function createTurnArrowSignTexture(direction: 'left' | 'right'): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 768;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#070c1a';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Viền cảnh báo ZZZ cam cháy trên và dưới
    ctx.fillStyle = '#ff5500';
    ctx.fillRect(0, 0, canvas.width, 20);
    ctx.fillRect(0, canvas.height - 20, canvas.width, 20);

    // Vẽ 3 mũi tên Chevron phản quang chỉ đúng hướng rẽ
    const dirSign = direction === 'right' ? 1 : -1;
    const chevronCenters = direction === 'right' ? [520, 595, 670] : [248, 173, 98];

    chevronCenters.forEach((cx, idx) => {
      ctx.fillStyle = idx === 2 ? '#d4ff00' : idx === 1 ? '#facc15' : '#ff5500';
      ctx.beginPath();
      ctx.moveTo(cx - dirSign * 34, 52);
      ctx.lineTo(cx + dirSign * 8, 52);
      ctx.lineTo(cx + dirSign * 44, 108);
      ctx.lineTo(cx + dirSign * 8, 164);
      ctx.lineTo(cx - dirSign * 34, 164);
      ctx.lineTo(cx + dirSign * 2, 108);
      ctx.closePath();
      ctx.fill();
    });

    const textCenterX = direction === 'right' ? 250 : 518;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#d4ff00';
    ctx.font = 'bold 64px "Chakra Petch", sans-serif';
    ctx.fillText(direction === 'right' ? 'RẼ PHẢI' : 'RẼ TRÁI', textCenterX, 95);

    ctx.fillStyle = '#00f0ff';
    ctx.font = 'bold 28px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(
      direction === 'right' ? 'TURN RIGHT · ROAD CLOSED' : 'TURN LEFT · ROAD CLOSED',
      canvas.width / 2,
      206
    );
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createRoadArrowTexture(direction: 'left' | 'right'): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, 256, 256);
    ctx.fillStyle = 'rgba(248, 250, 252, 0.92)';
    const dir = direction === 'right' ? 1 : -1;
    ctx.fillRect(112, 118, 32, 114);
    ctx.beginPath();
    ctx.moveTo(112, 118);
    ctx.lineTo(144, 118);
    ctx.lineTo(144, 100);
    ctx.lineTo(128 + dir * 56, 100);
    ctx.lineTo(128 + dir * 56, 68);
    ctx.lineTo(128 + dir * 102, 112);
    ctx.lineTo(128 + dir * 56, 156);
    ctx.lineTo(128 + dir * 56, 128);
    ctx.lineTo(112, 128);
    ctx.closePath();
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createLightPoolTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
    grad.addColorStop(0, 'rgba(255, 224, 140, 0.65)');
    grad.addColorStop(0.45, 'rgba(255, 178, 72, 0.25)');
    grad.addColorStop(1, 'rgba(255, 160, 40, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function pointToSegmentDist(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number
): number {
  const vx = bx - ax;
  const vz = bz - az;
  const lenSq = vx * vx + vz * vz || 1;
  const t = THREE.MathUtils.clamp(((px - ax) * vx + (pz - az) * vz) / lenSq, 0, 1);
  return Math.hypot(px - (ax + vx * t), pz - (az + vz * t));
}

export function buildNightCityWorld(scene: THREE.Scene): WorldInstance {
  const root = new THREE.Group();
  scene.add(root);
  const textures: THREE.Texture[] = [];
  const lowQualityHiddenObjects: THREE.Object3D[] = [];

  const rand = mulberry32(9901);
  const rr = (a: number, b: number) => a + (b - a) * rand();

  // Mở rộng đường 1.5x (từ 12m lên 18m = 4 làn xe thoải mái drift)
  const ROAD_HALF = 9.0;
  const SIDEWALK_WIDTH = 3.0;
  const SIDEWALK_EDGE = ROAD_HALF + SIDEWALK_WIDTH;
  const START_Z = 0;
  const FINISH_X = 20;
  const FINISH_Z = 880;
  const END_BARRIER_Z = 936;

  // Tuyến phố thẳng vuông góc 90 độ không tự giao nhau
  const activeSegments: StreetSegment[] = [
    { x1: 0, z1: -55, x2: 0, z2: 320 }, // +Z
    { x1: 0, z1: 320, x2: 280, z2: 320 }, // +X
    { x1: 280, z1: 320, x2: 280, z2: 600 }, // +Z
    { x1: 280, z1: 600, x2: 20, z2: 600 }, // -X
    { x1: 20, z1: 600, x2: 20, z2: 942 }, // +Z
  ];

  const intersections: IntersectionTurn[] = [
    { cx: 0, cz: 320, inX: 0, inZ: 1, outX: 1, outZ: 0 }, // +Z -> +X (Rẽ trái)
    { cx: 280, cz: 320, inX: 1, inZ: 0, outX: 0, outZ: 1 }, // +X -> +Z (Rẽ phải)
    { cx: 280, cz: 600, inX: 0, inZ: 1, outX: -1, outZ: 0 }, // +Z -> -X (Rẽ phải)
    { cx: 20, cz: 600, inX: -1, inZ: 0, outX: 0, outZ: 1 }, // -X -> +Z (Rẽ trái)
  ];

  const stubSegments: StreetSegment[] = [];
  for (const ix of intersections) {
    stubSegments.push({
      x1: ix.cx,
      z1: ix.cz,
      x2: ix.cx + ix.inX * 52,
      z2: ix.cz + ix.inZ * 52,
    });
    stubSegments.push({
      x1: ix.cx,
      z1: ix.cz,
      x2: ix.cx - ix.outX * 52,
      z2: ix.cz - ix.outZ * 52,
    });
  }

  const cornerFillet = 14.5;
  const pts: THREE.Vector3[] = [
    new THREE.Vector3(0, 0, -55),
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0, 0, 140),
    new THREE.Vector3(0, 0, 260),
    new THREE.Vector3(0, 0, 320 - cornerFillet),
    new THREE.Vector3(5.0, 0, 320 - 5.0),
    new THREE.Vector3(cornerFillet, 0, 320),
    new THREE.Vector3(140, 0, 320),
    new THREE.Vector3(280 - cornerFillet, 0, 320),
    new THREE.Vector3(280 - 5.0, 0, 320 + 5.0),
    new THREE.Vector3(280, 0, 320 + cornerFillet),
    new THREE.Vector3(280, 0, 460),
    new THREE.Vector3(280, 0, 600 - cornerFillet),
    new THREE.Vector3(280 - 5.0, 0, 600 - 5.0),
    new THREE.Vector3(280 - cornerFillet, 0, 600),
    new THREE.Vector3(150, 0, 600),
    new THREE.Vector3(20 + cornerFillet, 0, 600),
    new THREE.Vector3(20 + 5.0, 0, 600 + 5.0),
    new THREE.Vector3(20, 0, 600 + cornerFillet),
    new THREE.Vector3(20, 0, 740),
    new THREE.Vector3(20, 0, FINISH_Z),
    new THREE.Vector3(20, 0, 940),
  ];

  const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
  const curveLength = curve.getLength();

  const samples: CurveSample[] = [];
  for (let i = 0; i <= SAMPLES; i++) {
    const u = i / SAMPLES;
    const p = curve.getPointAt(u);
    p.y = 0;
    const t = curve.getTangentAt(u);
    t.y = 0;
    t.normalize();
    const ht = t.clone();
    const right = new THREE.Vector3(-ht.z, 0, ht.x);
    samples.push({ u, p, t, ht, right });
  }

  const findNearestSample = (tx: number, tz: number): number => {
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i <= SAMPLES; i++) {
      const dx = samples[i].p.x - tx;
      const dz = samples[i].p.z - tz;
      const d = dx * dx + dz * dz;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    return best;
  };

  const startIdx = findNearestSample(0, START_Z);
  const finishIdx = findNearestSample(FINISH_X, FINISH_Z);
  const startU = samples[startIdx].u;
  const finishU = samples[finishIdx].u;

  const getClosestRoadInfo = createSpatialRoadLookup(samples, SAMPLES, curve, true);

  const tmpRoad: RoadInfo = { dist: 0, roadY: 0, u: 0, lat: 0, idx: 0 };
  const defaultSurf: SurfaceInfo = { y: 0.04, rough: 0.015, surface: '', grip: 1.48 };

  function getDistToAllStreets(x: number, z: number): number {
    let minD = Infinity;
    for (let i = 0; i < activeSegments.length; i++) {
      const seg = activeSegments[i];
      minD = Math.min(minD, pointToSegmentDist(x, z, seg.x1, seg.z1, seg.x2, seg.z2));
    }
    for (let i = 0; i < stubSegments.length; i++) {
      const seg = stubSegments[i];
      minD = Math.min(minD, pointToSegmentDist(x, z, seg.x1, seg.z1, seg.x2, seg.z2));
    }
    return minD;
  }

  function getTerrainHeight(_x: number, _z: number): number {
    return 0;
  }

  function getSurfaceInfo(x: number, z: number, out?: SurfaceInfo): SurfaceInfo {
    const info = getClosestRoadInfo(x, z, tmpRoad);
    const streetDist = getDistToAllStreets(x, z);
    const res = out ?? defaultSurf;
    res.drag = undefined;
    if (streetDist <= ROAD_HALF) {
      if (z >= FINISH_Z && Math.abs(x - FINISH_X) <= ROAD_HALF + 1) {
        res.y = 0.04;
        res.rough = 0.1;
        res.surface = 'Đoạn giảm tốc đêm';
        res.grip = 1.15;
        res.drag = 1.6;
        return res;
      }
      res.y = 0.04;
      res.rough = 0.015;
      res.surface = 'Đường phố đêm';
      res.grip = 1.48;
      return res;
    }
    if (info.dist <= ROAD_HALF + 0.3) {
      res.y = 0.04;
      res.rough = 0.02;
      res.surface = 'Đường phố đêm';
      res.grip = 1.45;
      return res;
    }
    res.y = 0.16;
    res.rough = 0.25;
    res.surface = 'Vỉa hè thành phố';
    res.grip = 1.0;
    return res;
  }

  function getFreeRoamSpawn(): SpawnTransform {
    const u = Math.max(0.002, startU - 14 / curveLength);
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
    const distToStart = 4.0 + idx * 4.4;
    const u = Math.max(0.001, startU - distToStart / curveLength);
    const cp = curve.getPointAt(u);
    const ct = curve.getTangentAt(u);
    const ht = new THREE.Vector3(ct.x, 0, ct.z).normalize();
    const right = new THREE.Vector3(-ht.z, 0, ht.x);
    const lat = idx % 2 === 0 ? -3.0 : 3.0;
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

  function getFinishLineSpawn(distBefore = 14): SpawnTransform {
    const u = THREE.MathUtils.clamp(finishU - distBefore / curveLength, 0.01, 0.99);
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

  // Nền thành phố ban đêm
  {
    const baseGeo = new THREE.PlaneGeometry(960, 1360, 12, 16);
    baseGeo.rotateX(-Math.PI / 2);
    const baseMat = new THREE.MeshStandardMaterial({
      color: 0x0d1221,
      roughness: 0.92,
      metalness: 0.06,
      flatShading: true,
    });
    const baseGround = new THREE.Mesh(baseGeo, baseMat);
    baseGround.position.set(140, 0, 440);
    baseGround.receiveShadow = true;
    root.add(baseGround);
  }

  // Mặt đường nhựa bán bóng đêm đô thị (phản chiếu đèn đường & đèn pha)
  const asphaltMat = new THREE.MeshStandardMaterial({
    color: 0x1d2433,
    roughness: 0.56,
    metalness: 0.16,
    flatShading: true,
  });
  const yellowCenterMat = new THREE.MeshStandardMaterial({
    color: 0xfacc15,
    emissive: 0xb45309,
    emissiveIntensity: 0.22,
    roughness: 0.45,
    flatShading: true,
  });
  const whiteLineMat = new THREE.MeshStandardMaterial({
    color: 0xe2e8f0,
    emissive: 0x334155,
    emissiveIntensity: 0.14,
    roughness: 0.42,
    flatShading: true,
  });
  const sidewalkMat = new THREE.MeshStandardMaterial({
    color: 0x222a3d,
    roughness: 0.82,
    metalness: 0.1,
    flatShading: true,
  });
  const curbBevelMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.55,
    metalness: 0.15,
    flatShading: true,
  });
  const guardrailMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    metalness: 0.8,
    roughness: 0.22,
    envMapIntensity: 1.0,
    flatShading: true,
  });

  const obstacles: Obstacle[] = [];
  const dummy = new THREE.Object3D();

  interface BoxTransform {
    x: number;
    y: number;
    z: number;
    sx: number;
    sy: number;
    sz: number;
    yaw?: number;
  }
  const unitBoxGeoShared = new THREE.BoxGeometry(1, 1, 1);
  const roadBoxes: BoxTransform[] = [];
  const whiteLineBoxes: BoxTransform[] = [];
  const yellowLineBoxes: BoxTransform[] = [];
  const sidewalkBoxes: BoxTransform[] = [];
  const curbSegs: Array<{ x: number; z: number; yaw: number; hazard: boolean }> = [];
  const guardrailSegs: Array<{ x: number; z: number; yaw: number }> = [];
  const manholeSpots: Array<{ x: number; z: number }> = [];

  const emitBoxBatch = (
    list: BoxTransform[],
    mat: THREE.Material,
    receiveShadow: boolean,
    castShadow = false
  ) => {
    if (!list.length) return;
    const inst = new THREE.InstancedMesh(unitBoxGeoShared, mat, list.length);
    for (let i = 0; i < list.length; i++) {
      const b = list[i];
      dummy.position.set(b.x, b.y, b.z);
      dummy.rotation.set(0, b.yaw ?? 0, 0);
      dummy.scale.set(b.sx, b.sy, b.sz);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
    }
    inst.instanceMatrix.needsUpdate = true;
    inst.receiveShadow = receiveShadow;
    inst.castShadow = castShadow;
    inst.frustumCulled = false;
    root.add(inst);
  };

  const collectStreetSegment = (seg: StreetSegment, isStub = false) => {
    const dx = seg.x2 - seg.x1;
    const dz = seg.z2 - seg.z1;
    const len = Math.hypot(dx, dz);
    const isAlongX = Math.abs(dx) > Math.abs(dz);
    const cx = (seg.x1 + seg.x2) / 2;
    const cz = (seg.z1 + seg.z2) / 2;

    const roadW = isAlongX ? len + ROAD_HALF * 2 : ROAD_HALF * 2;
    const roadD = isAlongX ? ROAD_HALF * 2 : len + ROAD_HALF * 2;
    roadBoxes.push({ x: cx, y: 0, z: cz, sx: roadW, sy: 0.08, sz: roadD });

    const lineLen = Math.max(4, len - ROAD_HALF * 2 - 2.0);
    const ux = dx / (len || 1);
    const uz = dz / (len || 1);
    const rx = -uz;
    const rz = ux;

    if (isAlongX) {
      for (const zOff of [-ROAD_HALF + 0.35, ROAD_HALF - 0.35]) {
        whiteLineBoxes.push({ x: cx, y: 0.048, z: cz + zOff, sx: lineLen, sy: 0.02, sz: 0.22 });
      }
    } else {
      for (const xOff of [-ROAD_HALF + 0.35, ROAD_HALF - 0.35]) {
        whiteLineBoxes.push({ x: cx + xOff, y: 0.048, z: cz, sx: 0.22, sy: 0.02, sz: lineLen });
      }
    }

    if (!isStub) {
      for (const centerOff of [-0.22, 0.22]) {
        yellowLineBoxes.push({
          x: cx + rx * centerOff,
          y: 0.05,
          z: cz + rz * centerOff,
          sx: isAlongX ? lineLen : 0.18,
          sy: 0.02,
          sz: isAlongX ? 0.18 : lineLen,
        });
      }

      const laneOffset = ROAD_HALF * 0.5;
      const dashSpacing = 13.0;
      const startMargin = ROAD_HALF + 4.0;
      const endMargin = ROAD_HALF + 4.0;
      for (let dist = startMargin; dist <= len - endMargin; dist += dashSpacing) {
        for (const side of [-1, 1]) {
          const mx = seg.x1 + ux * dist + rx * side * laneOffset;
          const mz = seg.z1 + uz * dist + rz * side * laneOffset;
          whiteLineBoxes.push({
            x: mx,
            y: 0.05,
            z: mz,
            sx: isAlongX ? 5.2 : 0.2,
            sy: 0.02,
            sz: isAlongX ? 0.2 : 5.2,
          });
        }
      }

      // Nắp cống gang dọc lề trong các làn phố chính
      let mhIdx = 0;
      for (let dist = startMargin + 10; dist <= len - endMargin - 6; dist += 34) {
        const side = mhIdx % 2 === 0 ? -1 : 1;
        manholeSpots.push({
          x: seg.x1 + ux * dist + rx * side * (ROAD_HALF - 2.3),
          z: seg.z1 + uz * dist + rz * side * (ROAD_HALF - 2.3),
        });
        mhIdx++;
      }
    }
  };

  activeSegments.forEach((seg) => collectStreetSegment(seg, false));
  stubSegments.forEach((seg) => collectStreetSegment(seg, true));

  const collectSidewalkWalls = (seg: StreetSegment, isStub: boolean, inset = ROAD_HALF + 2.4) => {
    const dx = seg.x2 - seg.x1;
    const dz = seg.z2 - seg.z1;
    const len = Math.hypot(dx, dz);
    const ux = dx / (len || 1);
    const uz = dz / (len || 1);
    const rx = -uz;
    const rz = ux;
    const isAlongX = Math.abs(dx) > Math.abs(dz);
    const segYaw = Math.atan2(ux, uz);

    const usableStart = inset;
    const usableEnd = len - inset;
    if (usableEnd <= usableStart + 4) return;
    const usableLen = usableEnd - usableStart;
    const midDist = (usableStart + usableEnd) / 2;

    for (const side of [-1, 1]) {
      // Lề đường vát cạnh 3D sơn đan xen ZZZ vàng chanh / đen xám (hoặc đỏ trắng)
      const curbStep = 3.0;
      let curbIdx = 0;
      for (let d = usableStart + curbStep * 0.5; d <= usableEnd - curbStep * 0.4; d += curbStep) {
        const cx = seg.x1 + ux * d + rx * side * (ROAD_HALF + 0.24);
        const cz = seg.z1 + uz * d + rz * side * (ROAD_HALF + 0.24);
        curbSegs.push({
          x: cx,
          z: cz,
          yaw: segYaw,
          hazard: curbIdx % 2 === 0,
        });
        curbIdx++;
      }

      // Rào chắn kim loại phản quang dọc mép vỉa hè trên các tuyến phố chính
      if (!isStub) {
        const railStep = 4.0;
        for (let d = usableStart + railStep * 0.5; d <= usableEnd - railStep * 0.4; d += railStep) {
          const gx = seg.x1 + ux * d + rx * side * (ROAD_HALF + 0.68);
          const gz = seg.z1 + uz * d + rz * side * (ROAD_HALF + 0.68);
          if (getDistToAllStreets(gx, gz) >= ROAD_HALF + 0.45) {
            guardrailSegs.push({ x: gx, z: gz, yaw: segYaw });
          }
        }
      }

      const swX = seg.x1 + ux * midDist + rx * side * (ROAD_HALF + 1.68);
      const swZ = seg.z1 + uz * midDist + rz * side * (ROAD_HALF + 1.68);
      sidewalkBoxes.push({
        x: swX,
        y: 0.09,
        z: swZ,
        sx: isAlongX ? usableLen : 2.5,
        sy: 0.18,
        sz: isAlongX ? 2.5 : usableLen,
      });

      for (let d = usableStart; d <= usableEnd; d += 3.0) {
        const ox = seg.x1 + ux * d + rx * side * (ROAD_HALF + 0.95);
        const oz = seg.z1 + uz * d + rz * side * (ROAD_HALF + 0.95);
        if (getDistToAllStreets(ox, oz) >= ROAD_HALF + 0.5) {
          obstacles.push({ x: ox, z: oz, r: 0.95, type: 'barrier' });
        }
      }
    }
  };

  activeSegments.forEach((seg) => collectSidewalkWalls(seg, false, ROAD_HALF + 2.4));
  stubSegments.forEach((seg) => collectSidewalkWalls(seg, true, ROAD_HALF + 2.4));

  // Vạch dừng & mũi tên sơn trên mặt đường trước mỗi ngã tư
  const arrowGeo = new THREE.PlaneGeometry(4.6, 5.4);
  arrowGeo.rotateX(-Math.PI / 2);
  intersections.forEach((ix) => {
    const rightX = -ix.inZ;
    const rightZ = ix.inX;
    const dotRight = ix.outX * rightX + ix.outZ * rightZ;
    const turnDir: 'left' | 'right' = dotRight > 0 ? 'right' : 'left';
    const inYaw = Math.atan2(ix.inX, ix.inZ);

    const stopBarDist = ROAD_HALF + 1.2;
    whiteLineBoxes.push({
      x: ix.cx - ix.inX * stopBarDist,
      y: 0.052,
      z: ix.cz - ix.inZ * stopBarDist,
      sx: ROAD_HALF * 1.9,
      sy: 0.02,
      sz: 0.55,
      yaw: inYaw,
    });

    const arrowTex = createRoadArrowTexture(turnDir);
    textures.push(arrowTex);
    const arrowMat = new THREE.MeshStandardMaterial({
      map: arrowTex,
      transparent: true,
      opacity: 0.9,
      roughness: 0.6,
      depthWrite: false,
    });

    [-4.5, 4.5].forEach((laneOff) => {
      const arrowDist = ROAD_HALF + 8.5;
      const ax = ix.cx - ix.inX * arrowDist + rightX * laneOff;
      const az = ix.cz - ix.inZ * arrowDist + rightZ * laneOff;
      const arrowMesh = new THREE.Mesh(arrowGeo, arrowMat);
      arrowMesh.position.set(ax, 0.055, az);
      arrowMesh.rotation.y = inYaw + Math.PI;
      root.add(arrowMesh);
    });
  });

  emitBoxBatch(roadBoxes, asphaltMat, true);
  emitBoxBatch(whiteLineBoxes, whiteLineMat, true);
  emitBoxBatch(yellowLineBoxes, yellowCenterMat, true);
  emitBoxBatch(sidewalkBoxes, sidewalkMat, true);

  // Batch lề đường vát cạnh 3D (curb) đan xen vàng-đen kiểu ZZZ / đỏ-trắng
  if (curbSegs.length > 0) {
    const curbGeo = createBeveledCurbGeometry(0.48, 0.22, 2.98);
    const curbInst = new THREE.InstancedMesh(curbGeo, curbBevelMat, curbSegs.length);
    const hazardYellow = new THREE.Color(0xfacc15);
    const hazardDark = new THREE.Color(0x1f2738);
    curbSegs.forEach((cs, i) => {
      dummy.position.set(cs.x, 0.02, cs.z);
      dummy.rotation.set(0, cs.yaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      curbInst.setMatrixAt(i, dummy.matrix);
      curbInst.setColorAt(i, cs.hazard ? hazardYellow : hazardDark);
    });
    curbInst.instanceMatrix.needsUpdate = true;
    if (curbInst.instanceColor) curbInst.instanceColor.needsUpdate = true;
    curbInst.receiveShadow = true;
    curbInst.frustumCulled = false;
    root.add(curbInst);
  }

  // Batch rào chắn kim loại phản quang W-beam
  if (guardrailSegs.length > 0) {
    const railGeo = createCorrugatedGuardrailGeometry(3.96);
    const railInst = new THREE.InstancedMesh(railGeo, guardrailMat, guardrailSegs.length);
    guardrailSegs.forEach((gs, i) => {
      dummy.position.set(gs.x, 0.16, gs.z);
      dummy.rotation.set(0, gs.yaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      railInst.setMatrixAt(i, dummy.matrix);
    });
    railInst.instanceMatrix.needsUpdate = true;
    railInst.castShadow = true;
    railInst.receiveShadow = true;
    railInst.frustumCulled = false;
    root.add(railInst);
  }

  // Batch nắp cống trên mặt đường
  if (manholeSpots.length > 0) {
    const mhTex = createManholeTexture();
    textures.push(mhTex);
    const mhGeo = new THREE.CircleGeometry(0.48, 12);
    mhGeo.rotateX(-Math.PI / 2);
    const mhMat = new THREE.MeshStandardMaterial({
      map: mhTex,
      roughness: 0.32,
      metalness: 0.72,
    });
    const mhInst = new THREE.InstancedMesh(mhGeo, mhMat, manholeSpots.length);
    manholeSpots.forEach((m, i) => {
      dummy.position.set(m.x, 0.049, m.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      mhInst.setMatrixAt(i, dummy.matrix);
    });
    mhInst.instanceMatrix.needsUpdate = true;
    mhInst.receiveShadow = true;
    mhInst.frustumCulled = false;
    root.add(mhInst);
    lowQualityHiddenObjects.push(mhInst);
  }

  // Chốt chặn sáng đèn & biển mũi tên phát sáng tại 4 ngã tư
  {
    const concreteMat = new THREE.MeshStandardMaterial({
      color: 0x2a3448,
      roughness: 0.76,
      metalness: 0.15,
      flatShading: true,
    });
    const redStripeMat = new THREE.MeshStandardMaterial({
      color: 0xff5500,
      emissive: 0x992e00,
      emissiveIntensity: 0.35,
      roughness: 0.44,
      flatShading: true,
    });
    const whiteStripeMat = new THREE.MeshStandardMaterial({
      color: 0xf8fafc,
      emissive: 0x475569,
      emissiveIntensity: 0.24,
      roughness: 0.42,
      flatShading: true,
    });
    const beaconRedMat = new THREE.MeshStandardMaterial({
      color: 0xff5500,
      emissive: 0xff4500,
      emissiveIntensity: 2.0,
      roughness: 0.2,
      flatShading: true,
    });
    const beaconAmberMat = new THREE.MeshStandardMaterial({
      color: 0xd4ff00,
      emissive: 0xbef200,
      emissiveIntensity: 1.7,
      roughness: 0.2,
      flatShading: true,
    });
    const postMat = new THREE.MeshLambertMaterial({ color: 0x161d2e, flatShading: true });

    const redBlockBoxes: BoxTransform[] = [];
    const whiteBlockBoxes: BoxTransform[] = [];
    const baseBoxes: BoxTransform[] = [];
    const redBeaconBoxes: BoxTransform[] = [];
    const amberBeaconBoxes: BoxTransform[] = [];
    const signPostBoxes: BoxTransform[] = [];
    const signBoardBoxes: BoxTransform[] = [];
    const signPlaneGeo = new THREE.PlaneGeometry(9.0, 2.52);

    const placeBarricadeAcrossBranch = (
      cx: number,
      cz: number,
      dirX: number,
      dirZ: number,
      turnSignDir: 'left' | 'right' | 'end' | null
    ) => {
      const dist = ROAD_HALF + 2.6;
      const bx = cx + dirX * dist;
      const bz = cz + dirZ * dist;
      const yaw = Math.atan2(dirX, dirZ);
      const cosY = Math.cos(yaw);
      const sinY = Math.sin(yaw);

      const toWorldX = (lx: number, lz: number) => bx + lx * cosY + lz * sinY;
      const toWorldZ = (lx: number, lz: number) => bz - lx * sinY + lz * cosY;

      for (let lx = -ROAD_HALF + 1.0; lx <= ROAD_HALF - 1.0; lx += 2.2) {
        const isRed = Math.round(lx) % 2 === 0;
        const wx = toWorldX(lx, 0);
        const wz = toWorldZ(lx, 0);
        (isRed ? redBlockBoxes : whiteBlockBoxes).push({
          x: wx,
          y: 0.58,
          z: wz,
          sx: 2.08,
          sy: 1.15,
          sz: 1.05,
          yaw,
        });
        baseBoxes.push({ x: wx, y: 0.13, z: wz, sx: 2.18, sy: 0.26, sz: 1.25, yaw });
        (isRed ? redBeaconBoxes : amberBeaconBoxes).push({
          x: wx,
          y: 1.32,
          z: wz,
          sx: 0.42,
          sy: 0.28,
          sz: 0.42,
          yaw,
        });
        obstacles.push({ x: wx, z: wz, r: 1.15, type: 'barrier' });
      }

      if (turnSignDir) {
        const signTex =
          turnSignDir === 'end'
            ? createSignTexture(
                'END OF ROUTE',
                'FINISH AREA · SLOW DOWN',
                '#070c1a',
                '#d4ff00',
                '#ff5500'
              )
            : createTurnArrowSignTexture(turnSignDir);
        textures.push(signTex);

        const signMat = new THREE.MeshStandardMaterial({
          map: signTex,
          emissive: 0xffffff,
          emissiveMap: signTex,
          emissiveIntensity: 0.9,
          roughness: 0.3,
        });

        for (const px of [-3.6, 3.6]) {
          signPostBoxes.push({
            x: toWorldX(px, 0.22),
            y: 2.05,
            z: toWorldZ(px, 0.22),
            sx: 0.3,
            sy: 4.1,
            sz: 0.3,
            yaw,
          });
        }

        signBoardBoxes.push({
          x: toWorldX(0, 0.22),
          y: 3.55,
          z: toWorldZ(0, 0.22),
          sx: 9.4,
          sy: 2.8,
          sz: 0.24,
          yaw,
        });

        const front = new THREE.Mesh(signPlaneGeo, signMat);
        front.position.set(toWorldX(0, 0.08), 3.55, toWorldZ(0, 0.08));
        front.rotation.y = yaw + Math.PI;
        root.add(front);
      }
    };

    for (const ix of intersections) {
      const rightX = -ix.inZ;
      const rightZ = ix.inX;
      const dotRight = ix.outX * rightX + ix.outZ * rightZ;
      const turnDir: 'left' | 'right' = dotRight > 0 ? 'right' : 'left';

      placeBarricadeAcrossBranch(ix.cx, ix.cz, ix.inX, ix.inZ, turnDir);
      placeBarricadeAcrossBranch(ix.cx, ix.cz, -ix.outX, -ix.outZ, null);
    }

    placeBarricadeAcrossBranch(FINISH_X, END_BARRIER_Z - ROAD_HALF - 2.6, 0, 1, 'end');

    emitBoxBatch(redBlockBoxes, redStripeMat, false, true);
    emitBoxBatch(whiteBlockBoxes, whiteStripeMat, false, true);
    emitBoxBatch(baseBoxes, concreteMat, false, false);
    emitBoxBatch(redBeaconBoxes, beaconRedMat, false, false);
    emitBoxBatch(amberBeaconBoxes, beaconAmberMat, false, false);
    emitBoxBatch(signPostBoxes, postMat, false, false);
    emitBoxBatch(signBoardBoxes, postMat, false, false);
  }

  // Đèn đường hai bên vỉa hè & quầng sáng ấm hắt xuống mặt đường nhựa tối màu
  {
    const poleGeo = mergeColored([
      { geo: new THREE.CylinderGeometry(0.13, 0.2, 8.6, 6).translate(0, 4.3, 0), color: 0x334155 },
      { geo: new THREE.BoxGeometry(2.4, 0.2, 0.34).translate(1.05, 8.5, 0), color: 0x1e293b },
    ]);
    const poleMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.42,
      metalness: 0.65,
      flatShading: true,
    });
    const bulbGeo = new THREE.BoxGeometry(1.15, 0.16, 0.42).translate(1.85, 8.36, 0);
    const bulbMat = new THREE.MeshStandardMaterial({
      color: 0xfff8dc,
      emissive: 0xffd166,
      emissiveIntensity: 2.3,
      roughness: 0.18,
    });
    const poolTex = createLightPoolTexture();
    textures.push(poolTex);
    const poolGeo = new THREE.PlaneGeometry(11.5, 11.5);
    poolGeo.rotateX(-Math.PI / 2);
    const poolMat = new THREE.MeshBasicMaterial({
      map: poolTex,
      transparent: true,
      opacity: 0.48,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    const lampSpots: Array<{ x: number; z: number; yaw: number; poolX: number; poolZ: number }> = [];
    for (const seg of activeSegments) {
      const dx = seg.x2 - seg.x1;
      const dz = seg.z2 - seg.z1;
      const len = Math.hypot(dx, dz);
      const ux = dx / (len || 1);
      const uz = dz / (len || 1);
      const rx = -uz;
      const rz = ux;
      for (let d = 18; d <= len - 18; d += 34) {
        for (const side of [-1, 1]) {
          const lx = seg.x1 + ux * d + rx * side * (ROAD_HALF + 1.25);
          const lz = seg.z1 + uz * d + rz * side * (ROAD_HALF + 1.25);
          if (getDistToAllStreets(lx, lz) < ROAD_HALF + 0.6) continue;
          const yaw = Math.atan2(-rx * side, -rz * side) - Math.PI / 2;
          const poolX = seg.x1 + ux * d + rx * side * (ROAD_HALF - 2.6);
          const poolZ = seg.z1 + uz * d + rz * side * (ROAD_HALF - 2.6);
          lampSpots.push({ x: lx, z: lz, yaw, poolX, poolZ });
        }
      }
    }

    if (lampSpots.length > 0) {
      const poleInst = new THREE.InstancedMesh(poleGeo, poleMat, lampSpots.length);
      const bulbInst = new THREE.InstancedMesh(bulbGeo, bulbMat, lampSpots.length);
      const poolInst = new THREE.InstancedMesh(poolGeo, poolMat, lampSpots.length);
      lampSpots.forEach((lp, i) => {
        dummy.position.set(lp.x, 0.16, lp.z);
        dummy.rotation.set(0, lp.yaw, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        poleInst.setMatrixAt(i, dummy.matrix);
        bulbInst.setMatrixAt(i, dummy.matrix);

        dummy.position.set(lp.poolX, 0.056, lp.poolZ);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        poolInst.setMatrixAt(i, dummy.matrix);
      });
      poleInst.instanceMatrix.needsUpdate = true;
      bulbInst.instanceMatrix.needsUpdate = true;
      poolInst.instanceMatrix.needsUpdate = true;
      poleInst.frustumCulled = false;
      bulbInst.frustumCulled = false;
      poolInst.frustumCulled = false;
      root.add(poleInst, bulbInst, poolInst);
    }
  }

  // =========================================================================
  // KIẾN TRÚC TÒA NHÀ ĐÔ THỊ ĐA TẦNG NEW ERIDU (ZZZ) + INSTANCED MESH
  // =========================================================================
  const facadeMats: THREE.MeshStandardMaterial[] = [];
  const neonSignMats: THREE.MeshStandardMaterial[] = [];
  {
    const winTexOrangeCyan = createWindowFacadeTexture(['#ff5500', '#00f0ff', '#f8fafc'], 0.58, 101);
    const winTexCyanLime = createWindowFacadeTexture(['#00f0ff', '#d4ff00', '#f8fafc'], 0.54, 202);
    const winTexAmberCyan = createWindowFacadeTexture(['#ffb703', '#ff5500', '#00f0ff'], 0.6, 303);
    const winTexLimeWhite = createWindowFacadeTexture(['#d4ff00', '#f8fafc', '#00f0ff'], 0.5, 404);
    textures.push(winTexOrangeCyan, winTexCyanLime, winTexAmberCyan, winTexLimeWhite);

    [winTexOrangeCyan, winTexCyanLime, winTexAmberCyan, winTexLimeWhite].forEach((tex) => {
      facadeMats.push(
        new THREE.MeshStandardMaterial({
          map: tex,
          emissive: 0xffffff,
          emissiveMap: tex,
          emissiveIntensity: 0.72,
          roughness: 0.15,
          metalness: 0.8,
          envMapIntensity: 1.05,
        })
      );
    });

    const roofTrimMats = [
      new THREE.MeshStandardMaterial({
        color: 0xff5500,
        emissive: 0xff5500,
        emissiveIntensity: 1.45,
        roughness: 0.25,
        flatShading: true,
      }),
      new THREE.MeshStandardMaterial({
        color: 0xd4ff00,
        emissive: 0xbef200,
        emissiveIntensity: 1.35,
        roughness: 0.25,
        flatShading: true,
      }),
      new THREE.MeshStandardMaterial({
        color: 0x00f0ff,
        emissive: 0x00d9ff,
        emissiveIntensity: 1.45,
        roughness: 0.25,
        flatShading: true,
      }),
      new THREE.MeshStandardMaterial({
        color: 0xf8fafc,
        emissive: 0x94a3b8,
        emissiveIntensity: 1.0,
        roughness: 0.3,
        flatShading: true,
      }),
    ];

    const podiumMat = new THREE.MeshStandardMaterial({
      color: 0x1b2233,
      roughness: 0.72,
      metalness: 0.28,
      flatShading: true,
    });
    const awningMat = new THREE.MeshStandardMaterial({
      color: 0x131826,
      roughness: 0.45,
      metalness: 0.55,
      flatShading: true,
    });
    const pilasterMat = new THREE.MeshStandardMaterial({
      color: 0x263147,
      roughness: 0.62,
      metalness: 0.35,
      flatShading: true,
    });
    const roofDarkMat = new THREE.MeshStandardMaterial({
      color: 0x141b2b,
      roughness: 0.72,
      metalness: 0.3,
      flatShading: true,
    });

    interface BuildingSpot {
      x: number;
      z: number;
      w: number; // width along street
      d: number; // depth perpendicular to street
      h: number;
      yaw: number; // faces +Z toward street
      isFrontRow: boolean;
      worldW: number;
      worldD: number;
    }

    const buildingSpots: BuildingSpot[] = [];

    const addBuildingsAlongSegment = (seg: StreetSegment) => {
      const dx = seg.x2 - seg.x1;
      const dz = seg.z2 - seg.z1;
      const len = Math.hypot(dx, dz);
      const ux = dx / (len || 1);
      const uz = dz / (len || 1);
      const rx = -uz;
      const rz = ux;
      const isAlongX = Math.abs(dx) > Math.abs(dz);

      for (const side of [-1, 1]) {
        const streetYaw = Math.atan2(-rx * side, -rz * side);
        for (let d = 16; d <= len - 16; d += 27) {
          const wStreet = rr(16, 23);
          const depth = rr(15, 24);
          const off = SIDEWALK_EDGE + 1.8 + depth * 0.5;
          const bx = seg.x1 + ux * d + rx * side * off;
          const bz = seg.z1 + uz * d + rz * side * off;
          const clearanceNeeded = SIDEWALK_EDGE + depth * 0.5 + 0.9;
          if (getDistToAllStreets(bx, bz) < clearanceNeeded) continue;
          const worldW = isAlongX ? wStreet : depth;
          const worldD = isAlongX ? depth : wStreet;
          const overlap = buildingSpots.some(
            (b) => Math.abs(b.x - bx) < (b.worldW + worldW) * 0.46 && Math.abs(b.z - bz) < (b.worldD + worldD) * 0.46
          );
          if (overlap) continue;
          buildingSpots.push({
            x: bx,
            z: bz,
            w: wStreet,
            d: depth,
            h: rr(24, 82),
            yaw: streetYaw,
            isFrontRow: true,
            worldW,
            worldD,
          });
        }
      }
    };

    activeSegments.forEach(addBuildingsAlongSegment);

    // Hàng cao ốc nền phía sau tạo đường chân trời đa tầng
    for (let i = 0; i < 72; i++) {
      const seg = activeSegments[Math.floor(rand() * activeSegments.length)];
      const dx = seg.x2 - seg.x1;
      const dz = seg.z2 - seg.z1;
      const len = Math.hypot(dx, dz);
      const ux = dx / (len || 1);
      const uz = dz / (len || 1);
      const rx = -uz;
      const rz = ux;
      const side = rand() < 0.5 ? -1 : 1;
      const d = rr(-24, len + 24);
      const off = rr(SIDEWALK_EDGE + 30, 76);
      const bx = seg.x1 + ux * d + rx * side * off;
      const bz = seg.z1 + uz * d + rz * side * off;
      if (getDistToAllStreets(bx, bz) < SIDEWALK_EDGE + 18) continue;
      const w = rr(18, 30);
      const depth = rr(18, 30);
      buildingSpots.push({
        x: bx,
        z: bz,
        w,
        d: depth,
        h: rr(38, 106),
        yaw: Math.atan2(-rx * side, -rz * side),
        isFrontRow: false,
        worldW: w,
        worldD: depth,
      });
    }

    const unitBoxGeo = new THREE.BoxGeometry(1, 1, 1);
    const batches: Array<BuildingSpot[]> = [[], [], [], []];
    buildingSpots.forEach((b, idx) => batches[idx % 4].push(b));

    const podiumBoxes: BoxTransform[] = [];
    const awningBoxes: BoxTransform[] = [];
    const pilasterBoxes: BoxTransform[] = [];
    const corniceBoxes: BoxTransform[] = [];
    const rooftopBoxes: BoxTransform[] = [];
    const neonBackBoxes: BoxTransform[] = [];
    const canopyTrimBatches: Array<BoxTransform[]> = [[], [], [], []];

    const horizSignSpecs: Array<[string, string, string, string, string]> = [
      ['NEW ERIDU', 'SIXTH ST · SECTOR 04', '#0b0f1d', '#ff5500', '#d4ff00'],
      ['COFF CAFE', '24H NITRO ROASTERY', '#0a1220', '#d4ff00', '#00f0ff'],
      ['RANDOM PLAY', 'VHS · TUNING ARCHIVE', '#0b1022', '#00f0ff', '#ff5500'],
      ['141 MARKET', 'BANGBOO EXPRESS', '#120d1c', '#ff5500', '#f8fafc'],
    ];
    const vertSignSpecs: Array<[string, string, string, string, string]> = [
      ['TURBO', 'HOLLOW RUN', '#090e1c', '#ff5500', '#d4ff00'],
      ['NITRO', '24H GARAGE', '#09111e', '#00f0ff', '#d4ff00'],
      ['SECTOR', 'URBAN ZONE', '#100c1a', '#d4ff00', '#ff5500'],
      ['ERIDU', 'APEX CLUB', '#0a1020', '#00f0ff', '#f8fafc'],
    ];
    const horizPlacements: Array<Array<{ x: number; y: number; z: number; yaw: number; sx: number; sy: number }>> = [
      [],
      [],
      [],
      [],
    ];
    const vertPlacements: Array<Array<{ x: number; y: number; z: number; yaw: number; sx: number; sy: number }>> = [
      [],
      [],
      [],
      [],
    ];

    batches.forEach((list, bIdx) => {
      if (!list.length) return;
      const towerInst = new THREE.InstancedMesh(unitBoxGeo, facadeMats[bIdx], list.length);
      const crownInst = new THREE.InstancedMesh(unitBoxGeo, roofTrimMats[bIdx], list.length);
      const capInst = new THREE.InstancedMesh(unitBoxGeo, roofDarkMat, list.length);

      list.forEach((b, i) => {
        const cosY = Math.cos(b.yaw);
        const sinY = Math.sin(b.yaw);
        const toWX = (lx: number, lz: number) => b.x + lx * cosY + lz * sinY;
        const toWZ = (lx: number, lz: number) => b.z - lx * sinY + lz * cosY;

        const podiumH = b.isFrontRow ? THREE.MathUtils.clamp(b.h * 0.22, 5.2, 8.2) : Math.min(8.5, b.h * 0.16);
        const shaftH = Math.max(8, b.h - podiumH);

        // 1. Khối đế thương mại (podium)
        podiumBoxes.push({
          x: b.x,
          y: podiumH * 0.5,
          z: b.z,
          sx: b.w + 0.9,
          sy: podiumH,
          sz: b.d + 0.9,
          yaw: b.yaw,
        });

        // 2. Thân kính phản xạ chính (setback so với khối đế)
        dummy.position.set(b.x, podiumH + shaftH * 0.5, b.z);
        dummy.rotation.set(0, b.yaw, 0);
        dummy.scale.set(b.w * 0.92, shaftH, b.d * 0.92);
        dummy.updateMatrix();
        towerInst.setMatrixAt(i, dummy.matrix);

        // 3. Viền phát sáng trên mái
        dummy.position.set(b.x, b.h + 0.42, b.z);
        dummy.rotation.set(0, b.yaw, 0);
        dummy.scale.set(b.w * 0.95, 0.84, b.d * 0.95);
        dummy.updateMatrix();
        crownInst.setMatrixAt(i, dummy.matrix);

        // 4. Hộp kỹ thuật sân thượng chính
        dummy.position.set(b.x, b.h + 2.3, b.z);
        dummy.rotation.set(0, b.yaw, 0);
        dummy.scale.set(b.w * 0.52, 3.1, b.d * 0.52);
        dummy.updateMatrix();
        capInst.setMatrixAt(i, dummy.matrix);

        // 5. Chi tiết kiến trúc đa tầng cho dãy phố mặt tiền
        if (b.isFrontRow) {
          // Mái hiên nhô ra (canopy) + viền neon trên mép hiên
          const canopyZ = b.d * 0.5 + 1.15;
          awningBoxes.push({
            x: toWX(0, canopyZ),
            y: podiumH + 0.22,
            z: toWZ(0, canopyZ),
            sx: b.w + 1.2,
            sy: 0.34,
            sz: 2.3,
            yaw: b.yaw,
          });
          canopyTrimBatches[bIdx].push({
            x: toWX(0, canopyZ + 1.15),
            y: podiumH + 0.22,
            z: toWZ(0, canopyZ + 1.15),
            sx: b.w + 1.22,
            sy: 0.16,
            sz: 0.12,
            yaw: b.yaw,
          });

          // 4 cột gờ bê tông dọc ở các góc + 2 cột mặt tiền
          const pxOut = b.w * 0.46;
          const pzOut = b.d * 0.46;
          for (const cx of [-pxOut, pxOut]) {
            for (const cz of [-pzOut, pzOut]) {
              pilasterBoxes.push({
                x: toWX(cx, cz),
                y: podiumH + shaftH * 0.5,
                z: toWZ(cx, cz),
                sx: 0.95,
                sy: shaftH + 0.6,
                sz: 0.95,
                yaw: b.yaw,
              });
            }
          }
          pilasterBoxes.push({
            x: toWX(-b.w * 0.17, pzOut + 0.08),
            y: podiumH + shaftH * 0.5,
            z: toWZ(-b.w * 0.17, pzOut + 0.08),
            sx: 0.62,
            sy: shaftH,
            sz: 0.65,
            yaw: b.yaw,
          });
          pilasterBoxes.push({
            x: toWX(b.w * 0.17, pzOut + 0.08),
            y: podiumH + shaftH * 0.5,
            z: toWZ(b.w * 0.17, pzOut + 0.08),
            sx: 0.62,
            sy: shaftH,
            sz: 0.65,
            yaw: b.yaw,
          });

          // Các gờ ban công / sàn kỹ thuật chia tầng
          for (let ly = podiumH + 10; ly < b.h - 4; ly += 13) {
            corniceBoxes.push({
              x: b.x,
              y: ly,
              z: b.z,
              sx: b.w * 0.98,
              sy: 0.46,
              sz: b.d * 0.98,
              yaw: b.yaw,
            });
          }

          // Cục nóng điều hòa, bồn nước & ăng-ten sân thượng
          rooftopBoxes.push({
            x: toWX(-b.w * 0.25, b.d * 0.18),
            y: b.h + 1.55,
            z: toWZ(-b.w * 0.25, b.d * 0.18),
            sx: 2.3,
            sy: 1.5,
            sz: 1.7,
            yaw: b.yaw,
          });
          rooftopBoxes.push({
            x: toWX(b.w * 0.24, -b.d * 0.16),
            y: b.h + 1.9,
            z: toWZ(b.w * 0.24, -b.d * 0.16),
            sx: 1.6,
            sy: 2.2,
            sz: 1.6,
            yaw: b.yaw,
          });
          rooftopBoxes.push({
            x: toWX(b.w * 0.1, b.d * 0.08),
            y: b.h + 6.4,
            z: toWZ(b.w * 0.1, b.d * 0.08),
            sx: 0.22,
            sy: 5.8,
            sz: 0.22,
            yaw: b.yaw,
          });

          // Biển hiệu ngang gắn mặt tiền tầng thương mại
          const hSignType = (i + bIdx) % 4;
          const signW = Math.min(b.w * 0.66, 10.5);
          const signH = signW * 0.34;
          const hz = b.d * 0.5 + 2.35;
          const hy = podiumH + 1.45;
          neonBackBoxes.push({
            x: toWX(0, hz - 0.14),
            y: hy,
            z: toWZ(0, hz - 0.14),
            sx: signW + 0.3,
            sy: signH + 0.25,
            sz: 0.24,
            yaw: b.yaw,
          });
          horizPlacements[hSignType].push({
            x: toWX(0, hz),
            y: hy,
            z: toWZ(0, hz),
            yaw: b.yaw,
            sx: signW,
            sy: signH,
          });

          // Biển hiệu dọc phong cách New Eridu gắn lệch một bên mặt tiền
          if ((i + bIdx) % 2 === 0 && b.h >= 26) {
            const vSignType = (i * 3 + bIdx) % 4;
            const vSide = i % 2 === 0 ? -1 : 1;
            const vx = vSide * (b.w * 0.36);
            const vz = b.d * 0.5 + 0.95;
            const vy = podiumH + Math.min(shaftH * 0.45, 11.5);
            const vw = 2.6;
            const vh = 7.4;
            neonBackBoxes.push({
              x: toWX(vx, vz - 0.16),
              y: vy,
              z: toWZ(vx, vz - 0.16),
              sx: vw + 0.24,
              sy: vh + 0.24,
              sz: 0.26,
              yaw: b.yaw,
            });
            vertPlacements[vSignType].push({
              x: toWX(vx, vz),
              y: vy,
              z: toWZ(vx, vz),
              yaw: b.yaw,
              sx: vw,
              sy: vh,
            });
          }
        }
      });

      towerInst.instanceMatrix.needsUpdate = true;
      crownInst.instanceMatrix.needsUpdate = true;
      capInst.instanceMatrix.needsUpdate = true;
      towerInst.frustumCulled = false;
      crownInst.frustumCulled = false;
      capInst.frustumCulled = false;
      root.add(towerInst, crownInst, capInst);
    });

    emitBoxBatch(podiumBoxes, podiumMat, true, false);
    emitBoxBatch(awningBoxes, awningMat, true, false);

    // Các batch chi tiết kiến trúc phụ (tự ẩn khi Preset = Low)
    const addHiddenBoxBatch = (list: BoxTransform[], mat: THREE.Material) => {
      if (!list.length) return;
      const inst = new THREE.InstancedMesh(unitBoxGeo, mat, list.length);
      for (let i = 0; i < list.length; i++) {
        const b = list[i];
        dummy.position.set(b.x, b.y, b.z);
        dummy.rotation.set(0, b.yaw ?? 0, 0);
        dummy.scale.set(b.sx, b.sy, b.sz);
        dummy.updateMatrix();
        inst.setMatrixAt(i, dummy.matrix);
      }
      inst.instanceMatrix.needsUpdate = true;
      inst.frustumCulled = false;
      root.add(inst);
      lowQualityHiddenObjects.push(inst);
    };

    addHiddenBoxBatch(pilasterBoxes, pilasterMat);
    addHiddenBoxBatch(corniceBoxes, podiumMat);
    addHiddenBoxBatch(rooftopBoxes, roofDarkMat);
    addHiddenBoxBatch(neonBackBoxes, roofDarkMat);
    canopyTrimBatches.forEach((list, idx) => addHiddenBoxBatch(list, roofTrimMats[idx]));

    const unitPlaneGeo = new THREE.PlaneGeometry(1, 1);
    horizSignSpecs.forEach((spec, idx) => {
      const list = horizPlacements[idx];
      if (!list.length) return;
      const tex = createZzzNeonSignTexture(spec[0], spec[1], spec[2], spec[3], spec[4], false);
      textures.push(tex);
      const mat = new THREE.MeshStandardMaterial({
        map: tex,
        emissive: 0xffffff,
        emissiveMap: tex,
        emissiveIntensity: 1.45,
        roughness: 0.25,
      });
      neonSignMats.push(mat);
      const inst = new THREE.InstancedMesh(unitPlaneGeo, mat, list.length);
      list.forEach((p, i) => {
        dummy.position.set(p.x, p.y, p.z);
        dummy.rotation.set(0, p.yaw, 0);
        dummy.scale.set(p.sx, p.sy, 1);
        dummy.updateMatrix();
        inst.setMatrixAt(i, dummy.matrix);
      });
      inst.instanceMatrix.needsUpdate = true;
      inst.frustumCulled = false;
      root.add(inst);
    });

    vertSignSpecs.forEach((spec, idx) => {
      const list = vertPlacements[idx];
      if (!list.length) return;
      const tex = createZzzNeonSignTexture(spec[0], spec[1], spec[2], spec[3], spec[4], true);
      textures.push(tex);
      const mat = new THREE.MeshStandardMaterial({
        map: tex,
        emissive: 0xffffff,
        emissiveMap: tex,
        emissiveIntensity: 1.55,
        roughness: 0.25,
      });
      neonSignMats.push(mat);
      const inst = new THREE.InstancedMesh(unitPlaneGeo, mat, list.length);
      list.forEach((p, i) => {
        dummy.position.set(p.x, p.y, p.z);
        dummy.rotation.set(0, p.yaw, 0);
        dummy.scale.set(p.sx, p.sy, 1);
        dummy.updateMatrix();
        inst.setMatrixAt(i, dummy.matrix);
      });
      inst.instanceMatrix.needsUpdate = true;
      inst.frustumCulled = false;
      root.add(inst);
      lowQualityHiddenObjects.push(inst);
    });
  }

  // Vạch xuất phát & Cổng Start (0, 0, 0)
  {
    const startChecker = buildCheckerLine(ROAD_HALF * 2, 0.058, 18, 2, 0.6);
    startChecker.position.set(0, 0, START_Z);
    root.add(startChecker);

    const startArch = buildGantryArch(
      ROAD_HALF * 2,
      'NIGHT CITY · SPRINT',
      'NEW ERIDU 90° INTERSECTIONS',
      textures,
      true
    );
    startArch.position.set(0, 0, START_Z);
    root.add(startArch);

    const lineMat = new THREE.MeshLambertMaterial({ color: 0x00f0ff, flatShading: true });
    const gridBarInst = new THREE.InstancedMesh(unitBoxGeoShared, lineMat, 15);
    let barIdx = 0;
    for (let slot = 0; slot < 5; slot++) {
      const gSpawn = getGridSpawn(slot);
      const cosY = Math.cos(gSpawn.yaw);
      const sinY = Math.sin(gSpawn.yaw);
      const addBar = (lx: number, lz: number, sx: number, sz: number) => {
        dummy.position.set(gSpawn.x + lx * cosY + lz * sinY, 0.054, gSpawn.z - lx * sinY + lz * cosY);
        dummy.rotation.set(0, gSpawn.yaw, 0);
        dummy.scale.set(sx, 0.02, sz);
        dummy.updateMatrix();
        gridBarInst.setMatrixAt(barIdx++, dummy.matrix);
      };
      addBar(0, 1.9, 2.3, 0.16);
      addBar(-1.08, 1.25, 0.14, 1.3);
      addBar(1.08, 1.25, 0.14, 1.3);
    }
    gridBarInst.instanceMatrix.needsUpdate = true;
    root.add(gridBarInst);
  }

  // Cổng về đích tại đại lộ cuối (20, 0, 880)
  {
    const finishChecker = buildCheckerLine(ROAD_HALF * 2, 0.058, 18, 3, 0.7);
    finishChecker.position.set(FINISH_X, 0, FINISH_Z);
    root.add(finishChecker);

    const finishArch = buildGantryArch(
      ROAD_HALF * 2,
      'FINISH · NIGHT CITY',
      'NEW ERIDU CHAMPION',
      textures,
      false
    );
    finishArch.position.set(FINISH_X, 0, FINISH_Z);
    root.add(finishArch);
  }

  // Vòng Drift đặt ngay tại 4 khúc cua ngã tư 90°
  const cornerRingIndices = intersections
    .map((ix) => findNearestSample(ix.cx, ix.cz))
    .filter((v, idx, arr) => v > 0 && arr.indexOf(v) === idx);

  const { driftRings, resetDriftRings } = buildDriftRingsAtIndices(
    root,
    samples,
    cornerRingIndices,
    ROAD_HALF - 0.5
  );

  function setGraphicsQuality(settings: GraphicsSettings): void {
    const isLow = settings.preset === 'low';
    for (let i = 0; i < lowQualityHiddenObjects.length; i++) {
      lowQualityHiddenObjects[i].visible = !isLow;
    }
    for (let i = 0; i < facadeMats.length; i++) {
      facadeMats[i].metalness = isLow ? 0.15 : 0.8;
      facadeMats[i].roughness = isLow ? 0.65 : 0.15;
      facadeMats[i].envMapIntensity = isLow ? 0.25 : 1.05;
      facadeMats[i].emissiveIntensity = isLow ? 0.5 : 0.72;
    }
    for (let i = 0; i < neonSignMats.length; i++) {
      neonSignMats[i].emissiveIntensity = isLow ? 0.65 : 1.5;
    }
    guardrailMat.metalness = isLow ? 0.25 : 0.8;
    guardrailMat.roughness = isLow ? 0.55 : 0.22;
    guardrailMat.envMapIntensity = isLow ? 0.25 : 1.0;
  }

  return {
    mapId: 'night_city',
    group: root,
    atmosphere: NIGHT_CITY_ATMOSPHERE,
    isOpenTrack: true,
    startU,
    finishU,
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
    setGraphicsQuality,
    dispose: () => {
      scene.remove(root);
      disposeGroupResources(root, textures);
    },
  };
}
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
  buildDriftRingsAtIndices,
  buildGantryArch,
  createSignTexture,
  createSpatialRoadLookup,
  disposeGroupResources,
  mergeColored,
  mulberry32,
} from './mapTypes';

const NIGHT_CITY_ATMOSPHERE: MapAtmosphereConfig = {
  skyColor: 0x060a16,
  fogConfig: {
    color: 0x060a16,
    density: 0.0038,
  },
  cameraFar: 580,
  hemiSkyColor: 0x263f6a,
  hemiGroundColor: 0x0a101d,
  ambientIntensity: 0.26,
  sunColor: 0x8eb0ff,
  sunIntensity: 0.22,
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
    ctx.fillStyle = '#0b101d';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const cols = 8;
    const rows = 20;
    const padX = 8;
    const padY = 8;
    const cellW = (canvas.width - padX * 2) / cols;
    const cellH = (canvas.height - padY * 2) / rows;

    for (let r = 0; r < rows; r++) {
      const floorLitBoost = r % 5 === 0 ? 0.14 : 0;
      for (let c = 0; c < cols; c++) {
        const roll = rand();
        if (roll > litChance + floorLitBoost) {
          ctx.fillStyle = rand() < 0.5 ? '#121a2b' : '#182338';
        } else {
          const colorRoll = rand();
          if (colorRoll < 0.42) {
            ctx.fillStyle = palette[0];
          } else if (colorRoll < 0.74) {
            ctx.fillStyle = palette[1];
          } else {
            ctx.fillStyle = palette[2];
          }
        }
        ctx.fillRect(padX + c * cellW + 4, padY + r * cellH + 4, cellW - 8, cellH - 7);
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

function createTurnArrowSignTexture(direction: 'left' | 'right'): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 768;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#070e1f';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Viền cảnh báo đỏ trên và dưới
    ctx.fillStyle = '#ef4444';
    ctx.fillRect(0, 0, canvas.width, 20);
    ctx.fillRect(0, canvas.height - 20, canvas.width, 20);

    // Vẽ 3 mũi tên Chevron phản quang chỉ đúng hướng rẽ
    const dirSign = direction === 'right' ? 1 : -1;
    const chevronCenters = direction === 'right' ? [520, 595, 670] : [248, 173, 98];

    chevronCenters.forEach((cx, idx) => {
      const alpha = idx === 2 ? 1.0 : idx === 1 ? 0.85 : 0.65;
      ctx.fillStyle = alpha > 0.9 ? '#fde047' : '#fbbf24';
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

    // Nhãn hướng rẽ rõ ràng ở nửa còn lại
    const textCenterX = direction === 'right' ? 250 : 518;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#fde047';
    ctx.font = 'bold 64px "Chakra Petch", sans-serif';
    ctx.fillText(direction === 'right' ? 'RẼ PHẢI' : 'RẼ TRÁI', textCenterX, 95);

    ctx.fillStyle = '#f87171';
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
    ctx.fillStyle = 'rgba(248, 250, 252, 0.9)';
    const dir = direction === 'right' ? 1 : -1;
    // Thân mũi tên từ dưới đi lên rồi bẻ vuông góc 90 độ sang hướng rẽ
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
    grad.addColorStop(0, 'rgba(255, 224, 140, 0.62)');
    grad.addColorStop(0.45, 'rgba(255, 198, 92, 0.24)');
    grad.addColorStop(1, 'rgba(255, 180, 60, 0)');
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

  // Các nhánh cụt tại ngã tư (để tạo ngã tư 4 chiều thật và dựng chốt chặn)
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

  // Waypoints trung tâm chạy dọc phố thẳng & bo góc 90 độ cho AI & tính tiến độ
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

  // Nền thành phố ban đêm tối màu (dùng MeshStandardMaterial để nhận ánh sáng đèn xe)
  {
    const baseGeo = new THREE.PlaneGeometry(960, 1360, 12, 16);
    baseGeo.rotateX(-Math.PI / 2);
    const baseMat = new THREE.MeshStandardMaterial({
      color: 0x101624,
      roughness: 0.92,
      metalness: 0.06,
      flatShading: true,
    });
    const baseGround = new THREE.Mesh(baseGeo, baseMat);
    baseGround.position.set(140, 0, 440);
    baseGround.receiveShadow = true;
    root.add(baseGround);
  }

  // Mặt đường nhựa tối màu (MeshStandardMaterial để đèn pha chiếu sáng rõ nét), vạch liền đôi vàng & vạch đứt trắng 4 làn
  const asphaltMat = new THREE.MeshStandardMaterial({
    color: 0x222938,
    roughness: 0.62,
    metalness: 0.12,
    flatShading: true,
  });
  const yellowCenterMat = new THREE.MeshStandardMaterial({
    color: 0xfbbf24,
    emissive: 0x92400e,
    emissiveIntensity: 0.16,
    roughness: 0.5,
    flatShading: true,
  });
  const whiteLineMat = new THREE.MeshStandardMaterial({
    color: 0xe2e8f0,
    emissive: 0x334155,
    emissiveIntensity: 0.12,
    roughness: 0.46,
    flatShading: true,
  });
  const sidewalkMat = new THREE.MeshStandardMaterial({
    color: 0x262f42,
    roughness: 0.84,
    metalness: 0.08,
    flatShading: true,
  });
  const curbLipMat = new THREE.MeshStandardMaterial({
    color: 0x4b596e,
    roughness: 0.68,
    metalness: 0.12,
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
  const curbLipBoxes: BoxTransform[] = [];
  const sidewalkBoxes: BoxTransform[] = [];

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
    }
  };

  activeSegments.forEach((seg) => collectStreetSegment(seg, false));
  stubSegments.forEach((seg) => collectStreetSegment(seg, true));

  const collectSidewalkWalls = (seg: StreetSegment, inset = ROAD_HALF + 2.4) => {
    const dx = seg.x2 - seg.x1;
    const dz = seg.z2 - seg.z1;
    const len = Math.hypot(dx, dz);
    const ux = dx / (len || 1);
    const uz = dz / (len || 1);
    const rx = -uz;
    const rz = ux;
    const isAlongX = Math.abs(dx) > Math.abs(dz);

    const usableStart = inset;
    const usableEnd = len - inset;
    if (usableEnd <= usableStart + 4) return;
    const usableLen = usableEnd - usableStart;
    const midDist = (usableStart + usableEnd) / 2;

    for (const side of [-1, 1]) {
      const curbLipX = seg.x1 + ux * midDist + rx * side * (ROAD_HALF + 0.22);
      const curbLipZ = seg.z1 + uz * midDist + rz * side * (ROAD_HALF + 0.22);
      curbLipBoxes.push({
        x: curbLipX,
        y: 0.11,
        z: curbLipZ,
        sx: isAlongX ? usableLen : 0.44,
        sy: 0.22,
        sz: isAlongX ? 0.44 : usableLen,
      });

      const swX = seg.x1 + ux * midDist + rx * side * (ROAD_HALF + 1.65);
      const swZ = seg.z1 + uz * midDist + rz * side * (ROAD_HALF + 1.65);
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

  activeSegments.forEach((seg) => collectSidewalkWalls(seg, ROAD_HALF + 2.4));
  stubSegments.forEach((seg) => collectSidewalkWalls(seg, ROAD_HALF + 2.4));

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
  emitBoxBatch(curbLipBoxes, curbLipMat, true);
  emitBoxBatch(sidewalkBoxes, sidewalkMat, true);

  // Chốt chặn sáng đèn & biển mũi tên phát sáng tại 4 ngã tư (đã kiểm chuẩn hướng trái/phải theo góc nhìn người lái)
  {
    const concreteMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      roughness: 0.8,
      flatShading: true,
    });
    const redStripeMat = new THREE.MeshStandardMaterial({
      color: 0xef4444,
      emissive: 0x7f1d1d,
      emissiveIntensity: 0.25,
      roughness: 0.5,
      flatShading: true,
    });
    const whiteStripeMat = new THREE.MeshStandardMaterial({
      color: 0xf8fafc,
      emissive: 0x475569,
      emissiveIntensity: 0.22,
      roughness: 0.45,
      flatShading: true,
    });
    const beaconRedMat = new THREE.MeshStandardMaterial({
      color: 0xff3b30,
      emissive: 0xff2a1f,
      emissiveIntensity: 1.9,
      roughness: 0.2,
      flatShading: true,
    });
    const beaconAmberMat = new THREE.MeshStandardMaterial({
      color: 0xffb703,
      emissive: 0xff9f0a,
      emissiveIntensity: 1.7,
      roughness: 0.2,
      flatShading: true,
    });
    const postMat = new THREE.MeshLambertMaterial({ color: 0x1e293b, flatShading: true });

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
                '#0b132b',
                '#fbbf24',
                '#ef4444'
              )
            : createTurnArrowSignTexture(turnSignDir);
        textures.push(signTex);

        const signMat = new THREE.MeshStandardMaterial({
          map: signTex,
          emissive: 0xffffff,
          emissiveMap: signTex,
          emissiveIntensity: 0.85,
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
    const poleMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
    const bulbGeo = new THREE.BoxGeometry(1.15, 0.16, 0.42).translate(1.85, 8.36, 0);
    const bulbMat = new THREE.MeshStandardMaterial({
      color: 0xfff8dc,
      emissive: 0xffd166,
      emissiveIntensity: 2.2,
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

  // Nhà cao tầng Low Poly hai bên phố đa dạng chiều cao & màu cửa sổ sáng đèn (vàng ấm, trắng, xanh cyan)
  {
    const winTexWarmCyan = createWindowFacadeTexture(['#ffd166', '#f8fafc', '#38bdf8'], 0.58, 101);
    const winTexCyanWhite = createWindowFacadeTexture(['#38bdf8', '#f8fafc', '#ffd166'], 0.54, 202);
    const winTexGoldWhite = createWindowFacadeTexture(['#ffd166', '#ffe8a3', '#f8fafc'], 0.62, 303);
    const winTexUrbanMix = createWindowFacadeTexture(['#f8fafc', '#38bdf8', '#fde047'], 0.5, 404);
    textures.push(winTexWarmCyan, winTexCyanWhite, winTexGoldWhite, winTexUrbanMix);

    const facadeMats = [winTexWarmCyan, winTexCyanWhite, winTexGoldWhite, winTexUrbanMix].map(
      (tex) =>
        new THREE.MeshStandardMaterial({
          map: tex,
          emissive: 0xffffff,
          emissiveMap: tex,
          emissiveIntensity: 0.9,
          roughness: 0.68,
          flatShading: true,
        })
    );
    const roofTrimMats = [
      new THREE.MeshStandardMaterial({
        color: 0x38bdf8,
        emissive: 0x0ea5e9,
        emissiveIntensity: 1.4,
        flatShading: true,
      }),
      new THREE.MeshStandardMaterial({
        color: 0xfbbf24,
        emissive: 0xf59e0b,
        emissiveIntensity: 1.35,
        flatShading: true,
      }),
      new THREE.MeshStandardMaterial({
        color: 0xf8fafc,
        emissive: 0x94a3b8,
        emissiveIntensity: 1.1,
        flatShading: true,
      }),
      new THREE.MeshStandardMaterial({
        color: 0xf43f5e,
        emissive: 0xe11d48,
        emissiveIntensity: 1.3,
        flatShading: true,
      }),
    ];
    const roofDarkMat = new THREE.MeshLambertMaterial({ color: 0x0f172a, flatShading: true });

    const buildingSpots: Array<{ x: number; z: number; w: number; d: number; h: number }> = [];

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
        for (let d = 16; d <= len - 16; d += 27) {
          const wStreet = rr(16, 23);
          const depth = rr(15, 25);
          const off = SIDEWALK_EDGE + 1.6 + depth * 0.5;
          const bx = seg.x1 + ux * d + rx * side * off;
          const bz = seg.z1 + uz * d + rz * side * off;
          const clearanceNeeded = SIDEWALK_EDGE + depth * 0.5 + 0.8;
          if (getDistToAllStreets(bx, bz) < clearanceNeeded) continue;
          const overlap = buildingSpots.some(
            (b) => Math.abs(b.x - bx) < (b.w + wStreet) * 0.45 && Math.abs(b.z - bz) < (b.d + depth) * 0.45
          );
          if (overlap) continue;
          buildingSpots.push({
            x: bx,
            z: bz,
            w: isAlongX ? wStreet : depth,
            d: isAlongX ? depth : wStreet,
            h: rr(22, 82),
          });
        }
      }
    };

    activeSegments.forEach(addBuildingsAlongSegment);

    // Hàng cao ốc nền phía sau tạo đường chân trời đa tầng
    for (let i = 0; i < 75; i++) {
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
      const off = rr(SIDEWALK_EDGE + 28, 76);
      const bx = seg.x1 + ux * d + rx * side * off;
      const bz = seg.z1 + uz * d + rz * side * off;
      if (getDistToAllStreets(bx, bz) < SIDEWALK_EDGE + 18) continue;
      buildingSpots.push({
        x: bx,
        z: bz,
        w: rr(18, 30),
        d: rr(18, 30),
        h: rr(36, 104),
      });
    }

    const unitBoxGeo = new THREE.BoxGeometry(1, 1, 1);
    const batches: Array<Array<typeof buildingSpots[number]>> = [[], [], [], []];
    buildingSpots.forEach((b, idx) => batches[idx % 4].push(b));

    batches.forEach((list, bIdx) => {
      if (!list.length) return;
      const towerInst = new THREE.InstancedMesh(unitBoxGeo, facadeMats[bIdx], list.length);
      const crownInst = new THREE.InstancedMesh(unitBoxGeo, roofTrimMats[bIdx], list.length);
      const capInst = new THREE.InstancedMesh(unitBoxGeo, roofDarkMat, list.length);

      list.forEach((b, i) => {
        dummy.position.set(b.x, b.h * 0.5, b.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(b.w, b.h, b.d);
        dummy.updateMatrix();
        towerInst.setMatrixAt(i, dummy.matrix);

        dummy.position.set(b.x, b.h + 0.45, b.z);
        dummy.scale.set(b.w * 0.9, 0.9, b.d * 0.9);
        dummy.updateMatrix();
        crownInst.setMatrixAt(i, dummy.matrix);

        dummy.position.set(b.x, b.h + 2.6, b.z);
        dummy.scale.set(b.w * 0.54, 3.6, b.d * 0.54);
        dummy.updateMatrix();
        capInst.setMatrixAt(i, dummy.matrix);
      });

      towerInst.instanceMatrix.needsUpdate = true;
      crownInst.instanceMatrix.needsUpdate = true;
      capInst.instanceMatrix.needsUpdate = true;
      towerInst.frustumCulled = false;
      crownInst.frustumCulled = false;
      capInst.frustumCulled = false;
      root.add(towerInst, crownInst, capInst);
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
      '4-LANE 90° INTERSECTIONS',
      textures,
      true
    );
    startArch.position.set(0, 0, START_Z);
    root.add(startArch);

    const lineMat = new THREE.MeshLambertMaterial({ color: 0x38bdf8, flatShading: true });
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
      'MIDNIGHT STREET CHAMPION',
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
    dispose: () => {
      scene.remove(root);
      disposeGroupResources(root, textures);
    },
  };
}
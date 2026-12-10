import * as THREE from 'three';
import {
  CurveSample,
  MapAtmosphereConfig,
  Obstacle,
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
  skyColor: 0x070b19,
  fogConfig: {
    color: 0x070b19,
    density: 0.0042,
  },
  cameraFar: 560,
  hemiSkyColor: 0x2a4570,
  hemiGroundColor: 0x101726,
  ambientIntensity: 0.52,
  sunColor: 0x9bb8ff,
  sunIntensity: 0.44,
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
  turnLabel: 'RIGHT >>>' | '<<< LEFT';
}

function createWindowFacadeTexture(accentHex: string, seed: number): THREE.CanvasTexture {
  const rand = mulberry32(seed);
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#0e1422';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const cols = 8;
    const rows = 18;
    const padX = 8;
    const padY = 8;
    const cellW = (canvas.width - padX * 2) / cols;
    const cellH = (canvas.height - padY * 2) / rows;

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const roll = rand();
        if (roll < 0.36) {
          ctx.fillStyle = '#182135';
        } else if (roll < 0.72) {
          ctx.fillStyle = '#ffd166';
        } else {
          ctx.fillStyle = accentHex;
        }
        ctx.fillRect(
          padX + c * cellW + 4,
          padY + r * cellH + 4,
          cellW - 8,
          cellH - 8
        );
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

  const ROAD_HALF = 6.0; // Đại lộ 12m thẳng tắp
  const SIDEWALK_EDGE = ROAD_HALF + 2.6;
  const START_Z = 0;
  const FINISH_X = 20;
  const FINISH_Z = 880;
  const END_BARRIER_Z = 934;

  // Tuyến phố thẳng vuông góc 90 độ không tự giao nhau
  const activeSegments: StreetSegment[] = [
    { x1: 0, z1: -55, x2: 0, z2: 320 }, // +Z
    { x1: 0, z1: 320, x2: 280, z2: 320 }, // +X
    { x1: 280, z1: 320, x2: 280, z2: 600 }, // +Z
    { x1: 280, z1: 600, x2: 20, z2: 600 }, // -X
    { x1: 20, z1: 600, x2: 20, z2: 940 }, // +Z
  ];

  const intersections: IntersectionTurn[] = [
    { cx: 0, cz: 320, inX: 0, inZ: 1, outX: 1, outZ: 0, turnLabel: 'RIGHT >>>' },
    { cx: 280, cz: 320, inX: 1, inZ: 0, outX: 0, outZ: 1, turnLabel: '<<< LEFT' },
    { cx: 280, cz: 600, inX: 0, inZ: 1, outX: -1, outZ: 0, turnLabel: '<<< LEFT' },
    { cx: 20, cz: 600, inX: -1, inZ: 0, outX: 0, outZ: 1, turnLabel: 'RIGHT >>>' },
  ];

  // Các nhánh cụt tại ngã tư (để tạo ngã tư 4 chiều thật và dựng chốt chặn)
  const stubSegments: StreetSegment[] = [];
  for (const ix of intersections) {
    // Nhánh đi thẳng bị chặn
    stubSegments.push({
      x1: ix.cx,
      z1: ix.cz,
      x2: ix.cx + ix.inX * 48,
      z2: ix.cz + ix.inZ * 48,
    });
    // Nhánh rẽ sai hướng bị chặn (-out)
    stubSegments.push({
      x1: ix.cx,
      z1: ix.cz,
      x2: ix.cx - ix.outX * 48,
      z2: ix.cz - ix.outZ * 48,
    });
  }

  // Waypoints trung tâm chạy dọc phố thẳng & bo góc 90 độ gọn gàng cho AI & tính tiến độ
  const cornerFillet = 11;
  const pts: THREE.Vector3[] = [
    new THREE.Vector3(0, 0, -55),
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0, 0, 140),
    new THREE.Vector3(0, 0, 260),
    new THREE.Vector3(0, 0, 320 - cornerFillet),
    new THREE.Vector3(3.5, 0, 320 - 3.5),
    new THREE.Vector3(cornerFillet, 0, 320),
    new THREE.Vector3(140, 0, 320),
    new THREE.Vector3(280 - cornerFillet, 0, 320),
    new THREE.Vector3(280 - 3.5, 0, 320 + 3.5),
    new THREE.Vector3(280, 0, 320 + cornerFillet),
    new THREE.Vector3(280, 0, 460),
    new THREE.Vector3(280, 0, 600 - cornerFillet),
    new THREE.Vector3(280 - 3.5, 0, 600 - 3.5),
    new THREE.Vector3(280 - cornerFillet, 0, 600),
    new THREE.Vector3(150, 0, 600),
    new THREE.Vector3(20 + cornerFillet, 0, 600),
    new THREE.Vector3(20 + 3.5, 0, 600 + 3.5),
    new THREE.Vector3(20, 0, 600 + cornerFillet),
    new THREE.Vector3(20, 0, 740),
    new THREE.Vector3(20, 0, FINISH_Z),
    new THREE.Vector3(20, 0, 938),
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

  function getDistToAllStreets(x: number, z: number): number {
    let minD = Infinity;
    for (const seg of activeSegments) {
      minD = Math.min(minD, pointToSegmentDist(x, z, seg.x1, seg.z1, seg.x2, seg.z2));
    }
    for (const seg of stubSegments) {
      minD = Math.min(minD, pointToSegmentDist(x, z, seg.x1, seg.z1, seg.x2, seg.z2));
    }
    return minD;
  }

  function getTerrainHeight(_x: number, _z: number): number {
    return 0;
  }

  function getSurfaceInfo(x: number, z: number): SurfaceInfo {
    const info = getClosestRoadInfo(x, z);
    const streetDist = getDistToAllStreets(x, z);
    if (streetDist <= ROAD_HALF) {
      if (z >= FINISH_Z && Math.abs(x - FINISH_X) <= ROAD_HALF + 1) {
        return {
          y: 0.04,
          rough: 0.1,
          surface: 'Đoạn giảm tốc đêm',
          grip: 1.15,
          drag: 1.6,
        };
      }
      return {
        y: 0.04,
        rough: 0.015,
        surface: 'Đường phố đêm',
        grip: 1.48,
      };
    }
    if (info.dist <= ROAD_HALF + 0.3) {
      return {
        y: 0.04,
        rough: 0.02,
        surface: 'Đường phố đêm',
        grip: 1.45,
      };
    }
    return {
      y: 0.14,
      rough: 0.25,
      surface: 'Vỉa hè thành phố',
      grip: 1.0,
    };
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
    const distToStart = 4.0 + idx * 4.2;
    const u = Math.max(0.001, startU - distToStart / curveLength);
    const cp = curve.getPointAt(u);
    const ct = curve.getTangentAt(u);
    const ht = new THREE.Vector3(ct.x, 0, ct.z).normalize();
    const right = new THREE.Vector3(-ht.z, 0, ht.x);
    const lat = idx % 2 === 0 ? -2.2 : 2.2;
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

  // Nền thành phố ban đêm phẳng (vỉa hè & khu đô thị)
  {
    const baseGeo = new THREE.PlaneGeometry(900, 1300);
    baseGeo.rotateX(-Math.PI / 2);
    const baseMat = new THREE.MeshLambertMaterial({ color: 0x161c2a, flatShading: true });
    const baseGround = new THREE.Mesh(baseGeo, baseMat);
    baseGround.position.set(140, 0, 440);
    baseGround.receiveShadow = true;
    root.add(baseGround);
  }

  // Dựng mặt đường nhựa thẳng tắp, vạch kẻ vàng & lề vỉa hè cho từng đoạn phố + nhánh cụt
  const asphaltMat = new THREE.MeshLambertMaterial({ color: 0x1c2230, flatShading: true });
  const dashMat = new THREE.MeshLambertMaterial({ color: 0xfbbf24, flatShading: true });
  const edgeLineMat = new THREE.MeshLambertMaterial({ color: 0xe2e8f0, flatShading: true });
  const curbMat = new THREE.MeshLambertMaterial({ color: 0x2c3548, flatShading: true });

  const renderStreetSegment = (seg: StreetSegment, isStub = false) => {
    const dx = seg.x2 - seg.x1;
    const dz = seg.z2 - seg.z1;
    const len = Math.hypot(dx, dz);
    const isAlongX = Math.abs(dx) > Math.abs(dz);
    const cx = (seg.x1 + seg.x2) / 2;
    const cz = (seg.z1 + seg.z2) / 2;

    const roadW = isAlongX ? len + ROAD_HALF * 2 : ROAD_HALF * 2;
    const roadD = isAlongX ? ROAD_HALF * 2 : len + ROAD_HALF * 2;
    const roadMesh = new THREE.Mesh(new THREE.BoxGeometry(roadW, 0.08, roadD), asphaltMat);
    roadMesh.position.set(cx, 0, cz);
    roadMesh.receiveShadow = true;
    root.add(roadMesh);

    // Vạch kẻ biên trắng hai bên
    const lineLen = Math.max(4, len - ROAD_HALF * 2);
    if (isAlongX) {
      [-ROAD_HALF + 0.25, ROAD_HALF - 0.25].forEach((zOff) => {
        const l = new THREE.Mesh(new THREE.BoxGeometry(lineLen, 0.02, 0.2), edgeLineMat);
        l.position.set(cx, 0.048, cz + zOff);
        l.receiveShadow = true;
        root.add(l);
      });
    } else {
      [-ROAD_HALF + 0.25, ROAD_HALF - 0.25].forEach((xOff) => {
        const l = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.02, lineLen), edgeLineMat);
        l.position.set(cx + xOff, 0.048, cz);
        l.receiveShadow = true;
        root.add(l);
      });
    }

    // Vạch tim đường đứt đoạn màu vàng
    if (!isStub) {
      const steps = Math.floor((len - 18) / 14);
      const ux = dx / (len || 1);
      const uz = dz / (len || 1);
      for (let k = 1; k <= steps; k++) {
        const dist = 9 + (k - 1) * 14;
        const mx = seg.x1 + ux * dist;
        const mz = seg.z1 + uz * dist;
        const dash = new THREE.Mesh(
          new THREE.BoxGeometry(isAlongX ? 6.0 : 0.22, 0.02, isAlongX ? 0.22 : 6.0),
          dashMat
        );
        dash.position.set(mx, 0.05, mz);
        root.add(dash);
      }
    }
  };

  activeSegments.forEach((seg) => renderStreetSegment(seg, false));
  stubSegments.forEach((seg) => renderStreetSegment(seg, true));

  // Vỉa hè nổi hai bên đoạn phố (tách khỏi giao lộ để không đè mặt đường)
  const obstacles: Obstacle[] = [];
  const dummy = new THREE.Object3D();

  const buildSidewalkWalls = (seg: StreetSegment, inset = ROAD_HALF + 1.5) => {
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
      const sx = seg.x1 + ux * midDist + rx * side * (ROAD_HALF + 1.1);
      const sz = seg.z1 + uz * midDist + rz * side * (ROAD_HALF + 1.1);
      const curbMesh = new THREE.Mesh(
        new THREE.BoxGeometry(isAlongX ? usableLen : 2.1, 0.16, isAlongX ? 2.1 : usableLen),
        curbMat
      );
      curbMesh.position.set(sx, 0.08, sz);
      curbMesh.receiveShadow = true;
      root.add(curbMesh);

      // Chướng ngại vật dọc mép lề phố để xe không đâm xuyên qua vỉa hè/tòa nhà
      for (let d = usableStart; d <= usableEnd; d += 3.0) {
        const ox = seg.x1 + ux * d + rx * side * (ROAD_HALF + 0.95);
        const oz = seg.z1 + uz * d + rz * side * (ROAD_HALF + 0.95);
        if (getDistToAllStreets(ox, oz) >= ROAD_HALF + 0.5) {
          obstacles.push({ x: ox, z: oz, r: 0.95, type: 'barrier' });
        }
      }
    }
  };

  activeSegments.forEach((seg) => buildSidewalkWalls(seg, ROAD_HALF + 2.2));
  stubSegments.forEach((seg) => buildSidewalkWalls(seg, ROAD_HALF + 2.2));

  // Chốt chặn sáng đèn & biển mũi tên phát sáng tại 4 ngã tư
  {
    const concreteMat = new THREE.MeshLambertMaterial({ color: 0x334155, flatShading: true });
    const redStripeMat = new THREE.MeshLambertMaterial({ color: 0xef4444, flatShading: true });
    const whiteStripeMat = new THREE.MeshLambertMaterial({ color: 0xf8fafc, flatShading: true });
    const beaconRedMat = new THREE.MeshStandardMaterial({
      color: 0xff3b30,
      emissive: 0xff2a1f,
      emissiveIntensity: 1.8,
      roughness: 0.2,
      flatShading: true,
    });
    const beaconAmberMat = new THREE.MeshStandardMaterial({
      color: 0xffb703,
      emissive: 0xff9f0a,
      emissiveIntensity: 1.6,
      roughness: 0.2,
      flatShading: true,
    });
    const postMat = new THREE.MeshLambertMaterial({ color: 0x1e293b, flatShading: true });

    const placeBarricadeAcrossBranch = (
      cx: number,
      cz: number,
      dirX: number,
      dirZ: number,
      signText: string | null
    ) => {
      const dist = ROAD_HALF + 2.6;
      const bx = cx + dirX * dist;
      const bz = cz + dirZ * dist;
      const yaw = Math.atan2(dirX, dirZ);

      const barGroup = new THREE.Group();
      barGroup.position.set(bx, 0, bz);
      barGroup.rotation.y = yaw;

      // Dải rào chắn bê tông + sọc đỏ trắng phát quang
      for (let lx = -ROAD_HALF + 0.8; lx <= ROAD_HALF - 0.8; lx += 2.2) {
        const isRed = Math.round(lx) % 2 === 0;
        const block = new THREE.Mesh(
          new THREE.BoxGeometry(2.05, 1.15, 1.05),
          isRed ? redStripeMat : whiteStripeMat
        );
        block.position.set(lx, 0.58, 0);
        block.castShadow = true;
        barGroup.add(block);

        const base = new THREE.Mesh(new THREE.BoxGeometry(2.15, 0.26, 1.25), concreteMat);
        base.position.set(lx, 0.13, 0);
        barGroup.add(base);

        // Đèn nháy cảnh báo trên đỉnh rào chắn
        const lamp = new THREE.Mesh(
          new THREE.BoxGeometry(0.42, 0.28, 0.42),
          isRed ? beaconRedMat : beaconAmberMat
        );
        lamp.position.set(lx, 1.3, 0);
        barGroup.add(lamp);

        const worldOx = bx + Math.cos(yaw) * lx;
        const worldOz = bz - Math.sin(yaw) * lx;
        obstacles.push({ x: worldOx, z: worldOz, r: 1.15, type: 'barrier' });
      }

      // Biển mũi tên neon dẫn hướng ngay trên rào chắn nhánh đi thẳng
      if (signText) {
        const signTex = createSignTexture(
          signText,
          'ROAD CLOSED · TURN NOW',
          '#0b132b',
          '#fbbf24',
          '#ef4444'
        );
        textures.push(signTex);
        const signMat = new THREE.MeshStandardMaterial({
          map: signTex,
          emissive: 0xffffff,
          emissiveMap: signTex,
          emissiveIntensity: 0.72,
          roughness: 0.35,
        });

        [-2.8, 2.8].forEach((px) => {
          const post = new THREE.Mesh(new THREE.BoxGeometry(0.28, 3.6, 0.28), postMat);
          post.position.set(px, 1.8, 0.2);
          barGroup.add(post);
        });

        const board = new THREE.Mesh(new THREE.BoxGeometry(7.2, 2.2, 0.22), postMat);
        board.position.set(0, 3.1, 0.2);
        barGroup.add(board);

        const front = new THREE.Mesh(new THREE.PlaneGeometry(6.9, 1.95), signMat);
        front.position.set(0, 3.1, 0.07);
        front.rotation.y = Math.PI;
        barGroup.add(front);
      }

      root.add(barGroup);
    };

    for (const ix of intersections) {
      // Chặn nhánh đi thẳng (với biển chỉ dẫn lớn hướng rẽ)
      placeBarricadeAcrossBranch(ix.cx, ix.cz, ix.inX, ix.inZ, ix.turnLabel);
      // Chặn nhánh rẽ sai hướng (-out)
      placeBarricadeAcrossBranch(ix.cx, ix.cz, -ix.outX, -ix.outZ, null);
    }

    // Chốt chặn cuối đường sau vạch đích
    placeBarricadeAcrossBranch(FINISH_X, END_BARRIER_Z - ROAD_HALF - 2.6, 0, 1, 'END OF ROUTE');
  }

  // Đèn đường phát sáng & quầng sáng trên mặt đường (InstancedMesh hiệu năng cao)
  {
    const poleGeo = mergeColored([
      { geo: new THREE.CylinderGeometry(0.12, 0.18, 7.6, 5).translate(0, 3.8, 0), color: 0x334155 },
      { geo: new THREE.BoxGeometry(1.8, 0.18, 0.32).translate(0.75, 7.55, 0), color: 0x1e293b },
    ]);
    const poleMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
    const bulbGeo = new THREE.BoxGeometry(0.95, 0.16, 0.36).translate(1.25, 7.42, 0);
    const bulbMat = new THREE.MeshStandardMaterial({
      color: 0xfff3b0,
      emissive: 0xffd166,
      emissiveIntensity: 1.9,
      roughness: 0.2,
    });
    const poolGeo = new THREE.CircleGeometry(4.6, 12);
    poolGeo.rotateX(-Math.PI / 2);
    const poolMat = new THREE.MeshBasicMaterial({
      color: 0xffd166,
      transparent: true,
      opacity: 0.14,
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
      for (let d = 16; d <= len - 16; d += 34) {
        for (const side of [-1, 1]) {
          const lx = seg.x1 + ux * d + rx * side * (ROAD_HALF + 1.2);
          const lz = seg.z1 + uz * d + rz * side * (ROAD_HALF + 1.2);
          if (getDistToAllStreets(lx, lz) < ROAD_HALF + 0.6) continue;
          const yaw = Math.atan2(-rx * side, -rz * side) - Math.PI / 2;
          const poolX = seg.x1 + ux * d + rx * side * (ROAD_HALF - 1.8);
          const poolZ = seg.z1 + uz * d + rz * side * (ROAD_HALF - 1.8);
          lampSpots.push({ x: lx, z: lz, yaw, poolX, poolZ });
        }
      }
    }

    if (lampSpots.length > 0) {
      const poleInst = new THREE.InstancedMesh(poleGeo, poleMat, lampSpots.length);
      const bulbInst = new THREE.InstancedMesh(bulbGeo, bulbMat, lampSpots.length);
      const poolInst = new THREE.InstancedMesh(poolGeo, poolMat, lampSpots.length);
      lampSpots.forEach((lp, i) => {
        dummy.position.set(lp.x, 0.12, lp.z);
        dummy.rotation.set(0, lp.yaw, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        poleInst.setMatrixAt(i, dummy.matrix);
        bulbInst.setMatrixAt(i, dummy.matrix);

        dummy.position.set(lp.poolX, 0.055, lp.poolZ);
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

  // Nhà cao tầng Low Poly hai bên phố với cửa sổ sáng đèn đêm
  {
    const winTexGold = createWindowFacadeTexture('#ffd166', 101);
    const winTexCyan = createWindowFacadeTexture('#38bdf8', 202);
    const winTexWarm = createWindowFacadeTexture('#fb923c', 303);
    textures.push(winTexGold, winTexCyan, winTexWarm);

    const facadeMats = [winTexGold, winTexCyan, winTexWarm].map(
      (tex) =>
        new THREE.MeshStandardMaterial({
          map: tex,
          emissive: 0xffffff,
          emissiveMap: tex,
          emissiveIntensity: 0.82,
          roughness: 0.7,
          flatShading: true,
        })
    );
    const roofTrimMats = [
      new THREE.MeshStandardMaterial({
        color: 0x38bdf8,
        emissive: 0x0ea5e9,
        emissiveIntensity: 1.35,
        flatShading: true,
      }),
      new THREE.MeshStandardMaterial({
        color: 0xfbbf24,
        emissive: 0xf59e0b,
        emissiveIntensity: 1.35,
        flatShading: true,
      }),
      new THREE.MeshStandardMaterial({
        color: 0xf43f5e,
        emissive: 0xe11d48,
        emissiveIntensity: 1.25,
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
        for (let d = 14; d <= len - 14; d += 26) {
          const wStreet = rr(16, 22);
          const depth = rr(15, 24);
          const off = ROAD_HALF + 4.2 + depth * 0.5;
          const bx = seg.x1 + ux * d + rx * side * off;
          const bz = seg.z1 + uz * d + rz * side * off;
          const clearanceNeeded = SIDEWALK_EDGE + depth * 0.5 + 1.0;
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
            h: rr(24, 72),
          });
        }
      }
    };

    activeSegments.forEach(addBuildingsAlongSegment);

    // Thêm hàng tòa nhà nền phía sau để đường chân trời dày đặc đô thị
    for (let i = 0; i < 65; i++) {
      const seg = activeSegments[Math.floor(rand() * activeSegments.length)];
      const dx = seg.x2 - seg.x1;
      const dz = seg.z2 - seg.z1;
      const len = Math.hypot(dx, dz);
      const ux = dx / (len || 1);
      const uz = dz / (len || 1);
      const rx = -uz;
      const rz = ux;
      const side = rand() < 0.5 ? -1 : 1;
      const d = rr(-20, len + 20);
      const off = rr(ROAD_HALF + 32, 72);
      const bx = seg.x1 + ux * d + rx * side * off;
      const bz = seg.z1 + uz * d + rz * side * off;
      if (getDistToAllStreets(bx, bz) < ROAD_HALF + 22) continue;
      buildingSpots.push({
        x: bx,
        z: bz,
        w: rr(18, 28),
        d: rr(18, 28),
        h: rr(35, 92),
      });
    }

    const unitBoxGeo = new THREE.BoxGeometry(1, 1, 1);
    const batches: Array<Array<typeof buildingSpots[number]>> = [[], [], []];
    buildingSpots.forEach((b, idx) => batches[idx % 3].push(b));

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

        dummy.position.set(b.x, b.h + 0.4, b.z);
        dummy.scale.set(b.w * 0.92, 0.8, b.d * 0.92);
        dummy.updateMatrix();
        crownInst.setMatrixAt(i, dummy.matrix);

        dummy.position.set(b.x, b.h + 2.4, b.z);
        dummy.scale.set(b.w * 0.56, 3.2, b.d * 0.56);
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
    const startChecker = buildCheckerLine(ROAD_HALF * 2, 0.058, 14, 2, 0.6);
    startChecker.position.set(0, 0, START_Z);
    root.add(startChecker);

    const startArch = buildGantryArch(
      ROAD_HALF * 2,
      'NIGHT CITY · SPRINT',
      '90° INTERSECTIONS AHEAD',
      textures,
      true
    );
    startArch.position.set(0, 0, START_Z);
    root.add(startArch);

    const lineMat = new THREE.MeshLambertMaterial({ color: 0x38bdf8, flatShading: true });
    for (let slot = 0; slot < 5; slot++) {
      const gSpawn = getGridSpawn(slot);
      const boxGroup = new THREE.Group();
      const frontBar = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.02, 0.16), lineMat);
      frontBar.position.set(0, 0.054, 1.9);
      const leftBar = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.02, 1.3), lineMat);
      leftBar.position.set(-0.98, 0.054, 1.25);
      const rightBar = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.02, 1.3), lineMat);
      rightBar.position.set(0.98, 0.054, 1.25);
      boxGroup.add(frontBar, leftBar, rightBar);
      boxGroup.position.set(gSpawn.x, 0, gSpawn.z);
      boxGroup.rotation.y = gSpawn.yaw;
      root.add(boxGroup);
    }
  }

  // Cổng về đích tại đại lộ cuối (20, 0, 880)
  {
    const finishChecker = buildCheckerLine(ROAD_HALF * 2, 0.058, 14, 3, 0.7);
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
    ROAD_HALF + 0.9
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

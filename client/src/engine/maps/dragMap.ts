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
  disposeGroupResources,
  mergeColored,
  mulberry32,
  smoothstep,
} from './mapTypes';

const DRAG_ATMOSPHERE: MapAtmosphereConfig = {
  skyColor: 0xe6d4bc,
  fogConfig: {
    color: 0xe6d4bc,
    density: 0.00052,
  },
  cameraFar: 1800,
  hemiSkyColor: 0xfff2dc,
  hemiGroundColor: 0x3b3556,
  ambientIntensity: 0.66,
  sunColor: 0xfff2cf,
  sunIntensity: 1.38,
};

export function buildDragWorld(scene: THREE.Scene): WorldInstance {
  const root = new THREE.Group();
  scene.add(root);
  const textures: THREE.Texture[] = [];

  const rand = mulberry32(8080);
  const rr = (a: number, b: number) => a + (b - a) * rand();

  const Z_MIN = -80;
  const Z_MAX = 3420;
  const TOTAL_LEN = Z_MAX - Z_MIN;
  const START_Z = 0;
  const FINISH_Z = 3000;
  const DECEL_GRAVEL_Z = 3200;
  const END_BARRIER_Z = 3412;

  const DRAG_HALF = 12.0;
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

  const defaultRoad: RoadInfo = { dist: 0, roadY: 0, u: 0, lat: 0, idx: 0 };
  const defaultSurf: SurfaceInfo = { y: 0.04, rough: 0.01, surface: '', grip: 1.6 };

  function getClosestRoadInfo(x: number, z: number, out?: RoadInfo): RoadInfo {
    const clampedZ = THREE.MathUtils.clamp(z, Z_MIN, Z_MAX);
    const u = (clampedZ - Z_MIN) / TOTAL_LEN;
    const dz = z - clampedZ;
    const dist = Math.hypot(x, dz);
    const idx = Math.min(SAMPLES - 1, Math.floor(u * SAMPLES));
    const res = out ?? defaultRoad;
    res.dist = dist;
    res.roadY = 0;
    res.u = u;
    res.lat = -x;
    res.idx = idx;
    return res;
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

  function getSurfaceInfo(x: number, z: number, out?: SurfaceInfo): SurfaceInfo {
    const res = out ?? defaultSurf;
    res.drag = undefined;
    if (Math.abs(x) <= DRAG_HALF && z >= Z_MIN && z <= Z_MAX) {
      if (z >= DECEL_GRAVEL_Z) {
        res.y = 0.02;
        res.rough = 0.62;
        res.surface = 'Bẫy cát giảm tốc';
        res.grip = 0.85;
        res.drag = 5.5;
        return res;
      }
      if (z >= FINISH_Z) {
        res.y = 0.04;
        res.rough = 0.16;
        res.surface = 'Đoạn giảm tốc';
        res.grip = 1.05;
        res.drag = 1.6;
        return res;
      }
      res.y = 0.04;
      res.rough = 0.01;
      res.surface = 'Đường đua Drag bám cao';
      res.grip = 1.6;
      return res;
    }
    res.y = getTerrainHeight(x, z);
    res.rough = 0.65;
    res.surface = 'Ngoài đường';
    res.grip = 0.75;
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

    const dummy = new THREE.Object3D();
    const edgeLen = DECEL_GRAVEL_Z - Z_MIN;
    const edgeInst = new THREE.InstancedMesh(new THREE.BoxGeometry(0.28, 0.02, edgeLen), whiteMat, 2);
    [-DRAG_HALF + 0.3, DRAG_HALF - 0.3].forEach((ex, eIdx) => {
      dummy.position.set(ex, 0.052, Z_MIN + edgeLen / 2);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      edgeInst.setMatrixAt(eIdx, dummy.matrix);
    });
    edgeInst.instanceMatrix.needsUpdate = true;
    edgeInst.receiveShadow = true;
    root.add(edgeInst);

    const dashGeo = new THREE.BoxGeometry(0.18, 0.02, 7.5);
    const dashZList: number[] = [];
    for (let z = 12; z < FINISH_Z - 12; z += 18) {
      dashZList.push(z);
    }
    const laneDividers = [-6, -2, 2, 6];
    const dashInst = new THREE.InstancedMesh(dashGeo, whiteMat, dashZList.length * laneDividers.length);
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

    const yellowBoxes: Array<{ pos: [number, number, number]; scale: [number, number, number] }> = [];
    for (let s = 0; s < 5; s++) {
      const lx = LANE_X[s];
      yellowBoxes.push({ pos: [lx, 0.055, START_Z - 2.1], scale: [2.6, 0.02, 0.25] });
      yellowBoxes.push({ pos: [lx - 1.25, 0.055, START_Z - 4.4], scale: [0.16, 0.02, 4.6] });
      yellowBoxes.push({ pos: [lx + 1.25, 0.055, START_Z - 4.4], scale: [0.16, 0.02, 4.6] });
    }
    for (let dz = FINISH_Z + 25; dz <= DECEL_GRAVEL_Z - 15; dz += 25) {
      yellowBoxes.push({ pos: [0, 0.054, dz], scale: [DRAG_HALF * 1.7, 0.025, 1.4] });
    }
    const yellowInst = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1, 1, 1),
      yellowMat,
      yellowBoxes.length
    );
    yellowBoxes.forEach((b, i) => {
      dummy.position.set(b.pos[0], b.pos[1], b.pos[2]);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(b.scale[0], b.scale[1], b.scale[2]);
      dummy.updateMatrix();
      yellowInst.setMatrixAt(i, dummy.matrix);
    });
    yellowInst.instanceMatrix.needsUpdate = true;
    yellowInst.receiveShadow = true;
    yellowInst.frustumCulled = false;
    root.add(yellowInst);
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

  // Cột mốc báo khoảng cách mỗi 500m
  {
    const dummy = new THREE.Object3D();
    const postMat = new THREE.MeshLambertMaterial({ color: 0x37474f, flatShading: true });
    const barMat = new THREE.MeshLambertMaterial({ color: 0xffb703, flatShading: true });
    const distances = [500, 1000, 1500, 2000, 2500];

    const roadMarkerInst = new THREE.InstancedMesh(
      new THREE.BoxGeometry(DRAG_HALF * 2, 0.025, 0.6),
      barMat,
      distances.length
    );
    const postInst = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.45, 5.2, 0.45),
      postMat,
      distances.length * 2
    );
    const boardInst = new THREE.InstancedMesh(
      new THREE.BoxGeometry(4.2, 1.8, 0.28),
      postMat,
      distances.length * 2
    );
    const faceGeo = new THREE.PlaneGeometry(3.9, 1.55);

    let pIdx = 0;
    distances.forEach((distM, mIdx) => {
      dummy.position.set(0, 0.052, distM);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      roadMarkerInst.setMatrixAt(mIdx, dummy.matrix);

      const signTex = createSignTexture(`${distM}m`, `${3000 - distM}m TO FINISH`, '#1c212b', '#ffb703', '#f4f5f7');
      textures.push(signTex);
      const signFaceMat = new THREE.MeshLambertMaterial({ map: signTex, flatShading: true });

      [-1, 1].forEach((side) => {
        const px = side * (BARRIER_X + 1.4);
        dummy.position.set(px, 2.6, distM);
        dummy.updateMatrix();
        postInst.setMatrixAt(pIdx, dummy.matrix);

        dummy.position.set(px - side * 1.4, 4.4, distM);
        dummy.updateMatrix();
        boardInst.setMatrixAt(pIdx, dummy.matrix);
        pIdx++;

        const faceFront = new THREE.Mesh(faceGeo, signFaceMat);
        faceFront.position.set(px - side * 1.4, 4.4, distM - 0.16);
        faceFront.rotation.y = Math.PI;
        root.add(faceFront);

        const faceBack = new THREE.Mesh(faceGeo, signFaceMat);
        faceBack.position.set(px - side * 1.4, 4.4, distM + 0.16);
        root.add(faceBack);
      });
    });

    roadMarkerInst.instanceMatrix.needsUpdate = true;
    roadMarkerInst.receiveShadow = true;
    roadMarkerInst.frustumCulled = false;
    postInst.instanceMatrix.needsUpdate = true;
    postInst.castShadow = true;
    postInst.frustumCulled = false;
    boardInst.instanceMatrix.needsUpdate = true;
    boardInst.castShadow = true;
    boardInst.frustumCulled = false;
    root.add(roadMarkerInst, postInst, boardInst);
  }

  // Hàng rào bảo vệ kim loại phản quang hai bên toàn tuyến & lề đường vát cạnh
  const obstacles: Obstacle[] = [];
  const dummy = new THREE.Object3D();
  const lowQualityHiddenObjects: THREE.Object3D[] = [];
  let railMat: THREE.MeshStandardMaterial | null = null;

  {
    const segLen = 4.0;
    const zSteps: number[] = [];
    for (let z = Z_MIN + 2; z <= Z_MAX - 2; z += segLen) {
      zSteps.push(z);
    }

    const railGeo = createCorrugatedGuardrailGeometry(segLen);
    railMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.24,
      metalness: 0.78,
      envMapIntensity: 1.0,
      flatShading: true,
    });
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

    // Lề đường vát cạnh 3D đan xen ZZZ vàng-đen dọc 2 biên đường Drag
    const curbLen = 10.0;
    const curbZList: number[] = [];
    for (let z = Z_MIN + 5; z <= DECEL_GRAVEL_Z - 5; z += curbLen) {
      curbZList.push(z);
    }
    const curbGeo = createBeveledCurbGeometry(0.46, 0.2, curbLen - 0.06);
    const curbMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.54,
      metalness: 0.14,
      flatShading: true,
    });
    const curbInst = new THREE.InstancedMesh(curbGeo, curbMat, curbZList.length * 2);
    const yellowCurb = new THREE.Color(0xfacc15);
    const darkCurb = new THREE.Color(0x1f2738);
    let cIdx = 0;
    curbZList.forEach((z, stepIdx) => {
      for (const side of [-1, 1]) {
        dummy.position.set(side * (DRAG_HALF + 0.18), 0.02, z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        curbInst.setMatrixAt(cIdx, dummy.matrix);
        curbInst.setColorAt(cIdx, stepIdx % 2 === 0 ? yellowCurb : darkCurb);
        cIdx++;
      }
    });
    curbInst.instanceMatrix.needsUpdate = true;
    if (curbInst.instanceColor) curbInst.instanceColor.needsUpdate = true;
    curbInst.receiveShadow = true;
    curbInst.frustumCulled = false;
    root.add(curbInst);

    // Nắp cống gang dọc lề kỹ thuật
    const mhTex = createManholeTexture();
    textures.push(mhTex);
    const mhGeo = new THREE.CircleGeometry(0.46, 12);
    mhGeo.rotateX(-Math.PI / 2);
    const mhMat = new THREE.MeshStandardMaterial({
      map: mhTex,
      roughness: 0.32,
      metalness: 0.72,
    });
    const mhSpots: number[] = [];
    for (let z = 40; z <= FINISH_Z - 40; z += 90) mhSpots.push(z);
    const mhInst = new THREE.InstancedMesh(mhGeo, mhMat, mhSpots.length);
    mhSpots.forEach((z, idx) => {
      dummy.position.set((idx % 2 === 0 ? -1 : 1) * (DRAG_HALF - 1.15), 0.049, z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      mhInst.setMatrixAt(idx, dummy.matrix);
    });
    mhInst.instanceMatrix.needsUpdate = true;
    mhInst.receiveShadow = true;
    mhInst.frustumCulled = false;
    root.add(mhInst);
    lowQualityHiddenObjects.push(mhInst);

    for (let z = Z_MIN; z <= Z_MAX; z += 2.0) {
      obstacles.push({ x: -BARRIER_X, z, r: 0.95, type: 'barrier' });
      obstacles.push({ x: BARRIER_X, z, r: 0.95, type: 'barrier' });
    }

    const endBlocksX: number[] = [];
    for (let wx = -DRAG_HALF + 1; wx <= DRAG_HALF - 1; wx += 2.0) {
      endBlocksX.push(wx);
      obstacles.push({ x: wx, z: END_BARRIER_Z, r: 1.0, type: 'barrier' });
    }
    const endWallMat = new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true });
    const endWallInst = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1.9, 1.35, 1.4),
      endWallMat,
      endBlocksX.length
    );
    const redColor = new THREE.Color(0xd62828);
    const whiteColor = new THREE.Color(0xf4f5f7);
    endBlocksX.forEach((wx, i) => {
      dummy.position.set(wx, 0.675, END_BARRIER_Z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      endWallInst.setMatrixAt(i, dummy.matrix);
      endWallInst.setColorAt(i, Math.round(wx) % 4 === 0 ? redColor : whiteColor);
    });
    endWallInst.instanceMatrix.needsUpdate = true;
    if (endWallInst.instanceColor) endWallInst.instanceColor.needsUpdate = true;
    endWallInst.castShadow = true;
    root.add(endWallInst);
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
    group: root,
    atmosphere: DRAG_ATMOSPHERE,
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
    setGraphicsQuality: (settings: GraphicsSettings) => {
      const isLow = settings.preset === 'low';
      for (let i = 0; i < lowQualityHiddenObjects.length; i++) {
        lowQualityHiddenObjects[i].visible = !isLow;
      }
      if (railMat) {
        railMat.metalness = isLow ? 0.22 : 0.78;
        railMat.roughness = isLow ? 0.55 : 0.24;
        railMat.envMapIntensity = isLow ? 0.25 : 1.0;
      }
    },
    dispose: () => {
      scene.remove(root);
      disposeGroupResources(root, textures);
    },
  };
}

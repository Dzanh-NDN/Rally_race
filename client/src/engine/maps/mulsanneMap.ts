import * as THREE from 'three';
import { GraphicsSettings } from '../../types/game.types';
import {
  CurveSample,
  MapAtmosphereConfig,
  Obstacle,
  RoadInfo,
  SpawnTransform,
  SurfaceInfo,
  WorldInstance,
  buildCheckerLine,
  buildDriftRingsAtIndices,
  buildGantryArch,
  createCorrugatedGuardrailGeometry,
  createSignTexture,
  createSpatialRoadLookup,
  disposeGroupResources,
  mergeColored,
  mulberry32,
  smoothstep,
} from './mapTypes';

const MULSANNE_SAMPLES = 1400;

const MULSANNE_ATMOSPHERE: MapAtmosphereConfig = {
  skyColor: 0xd0e4f6,
  fogConfig: {
    color: 0xd0e4f6,
    density: 0.001,
  },
  cameraFar: 1450,
  hemiSkyColor: 0xeaf4ff,
  hemiGroundColor: 0x24314f,
  ambientIntensity: 0.66,
  sunColor: 0xfff5db,
  sunIntensity: 1.36,
};

export function buildMulsanneWorld(scene: THREE.Scene): WorldInstance {
  const root = new THREE.Group();
  scene.add(root);
  const textures: THREE.Texture[] = [];

  const rand = mulberry32(2424);
  const rr = (a: number, b: number) => a + (b - a) * rand();

  const TRACK_HALF = 6.8;
  const CURB_W = 1.4;
  const TRACK_EDGE = TRACK_HALF + CURB_W;
  const BARRIER_OFF = TRACK_EDGE + 2.4;

  const FINISH_Z = 2750;
  const GRAVEL_Z = 2900;
  const END_BARRIER_Z = 3030;

  // Đoạn thẳng Mulsanne dài xen kẽ 2 khúc cua Chicane gắt
  const rawPts: Array<[number, number, number]> = [
    // Đoạn xuất phát & thẳng 1
    [0, 0, -75],
    [0, 0, -35],
    [0, 0, 0],
    [0, 0, 140],
    [0, 0, 300],
    [0, 0, 460],
    [0, 0, 620],
    [0, 0, 760],
    [0, 0, 815],
    // Chicane 1 (Phải - Trái) quanh z = 840..980
    [2, 0, 840],
    [15, 0, 862],
    [26, 0, 888],
    [26, 0, 922],
    [14, 0, 950],
    [2, 0, 972],
    [0, 0, 995],
    // Thẳng 2
    [0, 0, 1050],
    [0, 0, 1200],
    [0, 0, 1360],
    [0, 0, 1520],
    [0, 0, 1680],
    [0, 0, 1745],
    // Chicane 2 (Trái - Phải) quanh z = 1770..1920
    [-2, 0, 1770],
    [-16, 0, 1794],
    [-28, 0, 1822],
    [-28, 0, 1858],
    [-15, 0, 1886],
    [-2, 0, 1910],
    [0, 0, 1935],
    // Thẳng 3 -> Vạch đích & bẫy giảm tốc
    [0, 0, 2000],
    [0, 0, 2160],
    [0, 0, 2320],
    [0, 0, 2480],
    [0, 0, 2640],
    [0, 0, FINISH_Z],
    [0, 0, 2830],
    [0, 0, GRAVEL_Z],
    [0, 0, 2975],
    [0, 0, 3045],
  ];

  const pts = rawPts.map(([x, y, z]) => new THREE.Vector3(x, y, z));
  const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
  const curveLength = curve.getLength();

  const samples: CurveSample[] = [];
  for (let i = 0; i <= MULSANNE_SAMPLES; i++) {
    const u = i / MULSANNE_SAMPLES;
    const p = curve.getPointAt(u);
    p.y = 0;
    const t = curve.getTangentAt(u);
    t.y = 0;
    t.normalize();
    const ht = t.clone();
    const right = new THREE.Vector3(-ht.z, 0, ht.x);
    samples.push({ u, p, t, ht, right });
  }

  const findSampleIdxByZ = (targetZ: number): number => {
    let best = 0;
    let bestDiff = Infinity;
    for (let i = 0; i <= MULSANNE_SAMPLES; i++) {
      const diff = Math.abs(samples[i].p.z - targetZ);
      if (diff < bestDiff && Math.abs(samples[i].p.x) < 4) {
        bestDiff = diff;
        best = i;
      }
    }
    return best;
  };

  const startIdx = findSampleIdxByZ(0);
  const finishIdx = findSampleIdxByZ(FINISH_Z);
  const startU = samples[startIdx].u;
  const finishU = samples[finishIdx].u;

  const getClosestRoadInfo = createSpatialRoadLookup(samples, MULSANNE_SAMPLES, curve, true);

  const tmpRoad: RoadInfo = { dist: 0, roadY: 0, u: 0, lat: 0, idx: 0 };
  const defaultSurf: SurfaceInfo = { y: 0.04, rough: 0.01, surface: '', grip: 1.55 };

  function getTerrainHeight(x: number, z: number): number {
    const info = getClosestRoadInfo(x, z, tmpRoad);
    if (info.dist <= BARRIER_OFF + 8) return 0;
    const w = smoothstep(BARRIER_OFF + 8, BARRIER_OFF + 52, info.dist);
    const hill =
      Math.sin(x * 0.022) * Math.cos(z * 0.014) * 9 +
      Math.sin((x - z) * 0.03) * 4 +
      8;
    return Math.max(0, hill * w);
  }

  function getSurfaceInfo(x: number, z: number, out?: SurfaceInfo): SurfaceInfo {
    const info = getClosestRoadInfo(x, z, tmpRoad);
    const res = out ?? defaultSurf;
    res.drag = undefined;
    const absLat = Math.abs(info.lat);
    if (absLat <= TRACK_HALF) {
      if (z >= GRAVEL_Z) {
        res.y = 0.02;
        res.rough = 0.65;
        res.surface = 'Bẫy sỏi giảm tốc';
        res.grip = 0.85;
        res.drag = 5.5;
        return res;
      }
      if (z >= FINISH_Z) {
        res.y = 0.04;
        res.rough = 0.12;
        res.surface = 'Đoạn giảm tốc';
        res.grip = 1.1;
        res.drag = 1.4;
        return res;
      }
      res.y = 0.04;
      res.rough = 0.01;
      res.surface = 'Đường đua Mulsanne';
      res.grip = 1.55;
      return res;
    }
    if (absLat <= TRACK_EDGE) {
      res.y = 0.065;
      res.rough = 0.22;
      res.surface = 'Lề đỏ-trắng';
      res.grip = 1.15;
      return res;
    }
    res.y = getTerrainHeight(x, z);
    res.rough = 0.7;
    res.surface = 'Ngoài đường';
    res.grip = 0.72;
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
    const distToStart = 4.2 + idx * 4.4;
    const u = Math.max(0.001, startU - distToStart / curveLength);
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

  // Địa hình thung lũng rừng thông Sarthe
  {
    const g0 = new THREE.PlaneGeometry(340, 3360, 46, 210);
    g0.rotateX(-Math.PI / 2);
    g0.translate(0, 0, 1480);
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
      if (avgY > 3.2) {
        c.setHSL(0.28 + rr(-0.02, 0.02), 0.35, 0.31 + rr(-0.04, 0.04));
      } else {
        c.setHSL(0.29 + rr(-0.015, 0.015), 0.43 + rr(-0.04, 0.04), 0.34 + rr(-0.04, 0.04));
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

  function buildStrip(
    a: number,
    b: number,
    segsW: number,
    yOff: number,
    colorFn: (c: THREE.Color, segIdx: number, wIdx: number, zPos: number) => void
  ): THREE.Mesh {
    const pos: number[] = [];
    const col: number[] = [];
    const c = new THREE.Color();
    const grid: number[][] = [];
    for (let i = 0; i <= MULSANNE_SAMPLES; i++) {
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
      wIdx: number,
      zPos: number
    ) {
      pos.push(ax, ay, az, bx, by, bz, cx, cy, cz);
      colorFn(c, segIdx, wIdx, zPos);
      col.push(c.r, c.g, c.b, c.r, c.g, c.b, c.r, c.g, c.b);
    }

    for (let i = 0; i < MULSANNE_SAMPLES; i++) {
      const r0 = grid[i];
      const r1 = grid[i + 1];
      const zPos = samples[i].p.z;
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
          i,
          w,
          zPos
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
          i,
          w,
          zPos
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

  // Mặt đường nhựa đua tốc độ cao + vùng sỏi cuối đường
  buildStrip(-TRACK_HALF, TRACK_HALF, 6, 0.04, (c, _segIdx, _wIdx, zPos) => {
    if (zPos >= GRAVEL_Z) {
      c.setHSL(0.09 + rr(-0.01, 0.01), 0.42, 0.52 + rr(-0.05, 0.05));
    } else if (zPos >= FINISH_Z) {
      const stripe = Math.floor((zPos - FINISH_Z) / 14) % 2 === 0;
      c.setHex(stripe ? 0x2d3038 : 0x3b3526);
    } else {
      c.setHSL(0.61, 0.09, 0.19 + rr(-0.014, 0.014));
    }
  });

  // Vạch kẻ biên trắng hai bên & vạch chia giữa đứt đoạn
  buildStrip(-TRACK_HALF + 0.14, -TRACK_HALF + 0.38, 1, 0.052, (c) => c.setHex(0xf2f4f7));
  buildStrip(TRACK_HALF - 0.38, TRACK_HALF - 0.14, 1, 0.052, (c) => c.setHex(0xf2f4f7));
  {
    const dashSpots: Array<{ x: number; z: number; yaw: number }> = [];
    let dAccum = 0;
    for (let i = 0; i < MULSANNE_SAMPLES; i++) {
      const s = samples[i];
      if (s.p.z >= GRAVEL_Z) continue;
      const sNext = samples[i + 1];
      dAccum += s.p.distanceTo(sNext.p);
      if (dAccum >= 14) {
        dAccum = 0;
        dashSpots.push({ x: s.p.x, z: s.p.z, yaw: Math.atan2(s.ht.x, s.ht.z) });
      }
    }
    if (dashSpots.length > 0) {
      const dDummy = new THREE.Object3D();
      const dashInst = new THREE.InstancedMesh(
        new THREE.BoxGeometry(0.18, 0.02, 5.2),
        new THREE.MeshLambertMaterial({ color: 0xe2e8f0, flatShading: true }),
        dashSpots.length
      );
      dashSpots.forEach((d, idx) => {
        dDummy.position.set(d.x, 0.051, d.z);
        dDummy.rotation.set(0, d.yaw, 0);
        dDummy.updateMatrix();
        dashInst.setMatrixAt(idx, dDummy.matrix);
      });
      dashInst.instanceMatrix.needsUpdate = true;
      dashInst.receiveShadow = true;
      dashInst.frustumCulled = false;
      root.add(dashInst);
    }
  }

  // Dải lề vát cạnh 3D đỏ-trắng (Beveled Rumble Curbs) hai bên
  function buildBeveledCurbStrip(
    a: number,
    b: number,
    yBase: number,
    yTop: number,
    colorFn: (c: THREE.Color, segIdx: number) => void
  ): void {
    const pos: number[] = [];
    const col: number[] = [];
    const c = new THREE.Color();
    const grid: number[][] = [];
    const wFracs = [0, 0.18, 0.82, 1.0];
    const yVals = [yBase, yTop, yTop, yBase];
    for (let i = 0; i <= MULSANNE_SAMPLES; i++) {
      const s = samples[i];
      const row: number[] = [];
      for (let w = 0; w < 4; w++) {
        const lat = a + (b - a) * wFracs[w];
        row.push(s.p.x + s.right.x * lat, yVals[w], s.p.z + s.right.z * lat);
      }
      grid.push(row);
    }
    for (let i = 0; i < MULSANNE_SAMPLES; i++) {
      const r0 = grid[i];
      const r1 = grid[i + 1];
      colorFn(c, i);
      for (let w = 0; w < 3; w++) {
        const k0 = w * 3;
        const k1 = (w + 1) * 3;
        pos.push(
          r0[k0], r0[k0 + 1], r0[k0 + 2],
          r0[k1], r0[k1 + 1], r0[k1 + 2],
          r1[k0], r1[k0 + 1], r1[k0 + 2],
          r0[k1], r0[k1 + 1], r0[k1 + 2],
          r1[k1], r1[k1 + 1], r1[k1 + 2],
          r1[k0], r1[k0 + 1], r1[k0 + 2]
        );
        for (let k = 0; k < 6; k++) col.push(c.r, c.g, c.b);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.computeVertexNormals();
    const m = new THREE.Mesh(
      g,
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.56,
        metalness: 0.12,
        flatShading: true,
        side: THREE.DoubleSide,
      })
    );
    m.receiveShadow = true;
    root.add(m);
  }

  const curbColor = (c: THREE.Color, segIdx: number) => {
    const isRed = Math.floor(segIdx / 2) % 2 === 0;
    c.setHex(isRed ? 0xe11d48 : 0xf4f5f7);
  };
  buildBeveledCurbStrip(-TRACK_EDGE, -TRACK_HALF, 0.035, 0.14, curbColor);
  buildBeveledCurbStrip(TRACK_HALF, TRACK_EDGE, 0.035, 0.14, curbColor);

  // Vạch xuất phát & Cổng Start (z = 0)
  {
    const sp = samples[startIdx].p;
    const checker = buildCheckerLine(TRACK_HALF * 2, 0.058, 16, 2, 0.65);
    checker.position.set(sp.x, 0, sp.z);
    root.add(checker);

    const startArch = buildGantryArch(
      TRACK_HALF * 2,
      'MULSANNE · 2.75KM',
      '2 CHICANES · HIGH SPEED',
      textures,
      true
    );
    startArch.position.set(sp.x, 0, sp.z);
    root.add(startArch);

    // 5 ô xuất phát
    const lineMat = new THREE.MeshLambertMaterial({ color: 0xffb703, flatShading: true });
    const gridBarInst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.02, 1), lineMat, 15);
    const gDummy = new THREE.Object3D();
    let barIdx = 0;
    for (let slot = 0; slot < 5; slot++) {
      const gSpawn = getGridSpawn(slot);
      const cosY = Math.cos(gSpawn.yaw);
      const sinY = Math.sin(gSpawn.yaw);
      const addBar = (lx: number, lz: number, sx: number, sz: number) => {
        gDummy.position.set(gSpawn.x + lx * cosY + lz * sinY, 0.054, gSpawn.z - lx * sinY + lz * cosY);
        gDummy.rotation.set(0, gSpawn.yaw, 0);
        gDummy.scale.set(sx, 1, sz);
        gDummy.updateMatrix();
        gridBarInst.setMatrixAt(barIdx++, gDummy.matrix);
      };
      addBar(0, 2.0, 2.2, 0.18);
      addBar(-1.02, 1.35, 0.16, 1.4);
      addBar(1.02, 1.35, 0.16, 1.4);
    }
    gridBarInst.instanceMatrix.needsUpdate = true;
    root.add(gridBarInst);
  }

  // Cổng về đích (z = 2750)
  {
    const fp = samples[finishIdx].p;
    const finishChecker = buildCheckerLine(TRACK_HALF * 2, 0.058, 16, 3, 0.75);
    finishChecker.position.set(fp.x, 0, fp.z);
    root.add(finishChecker);

    const finishArch = buildGantryArch(
      TRACK_HALF * 2,
      'FINISH · MULSANNE',
      'RUN-OFF GRAVEL AHEAD',
      textures,
      false
    );
    finishArch.position.set(fp.x, 0, fp.z);
    root.add(finishArch);
  }

  // Biển báo khoảng cách phanh trước 2 Chicane (300m, 200m, 100m)
  {
    const signDummy = new THREE.Object3D();
    const postMat = new THREE.MeshLambertMaterial({ color: 0x37474f, flatShading: true });
    const postInst = new THREE.InstancedMesh(new THREE.BoxGeometry(0.32, 3.8, 0.32), postMat, 12);
    const boardInst = new THREE.InstancedMesh(new THREE.BoxGeometry(3.4, 1.4, 0.22), postMat, 12);
    const faceGeo = new THREE.PlaneGeometry(3.15, 1.2);
    let sIdx = 0;

    const chicaneEntries = [
      { entryZ: 835, label: 'CHICANE 1 AHEAD · BRAKE' },
      { entryZ: 1770, label: 'CHICANE 2 AHEAD · BRAKE' },
    ];

    for (const ch of chicaneEntries) {
      for (const distBefore of [300, 200, 100]) {
        const z = ch.entryZ - distBefore;
        const signTex = createSignTexture(
          `${distBefore}m`,
          ch.label,
          '#1b2029',
          '#ffffff',
          distBefore === 100 ? '#ef4444' : '#ffb703'
        );
        textures.push(signTex);
        const faceMat = new THREE.MeshLambertMaterial({ map: signTex, flatShading: true });

        [-1, 1].forEach((side) => {
          const px = side * (BARRIER_OFF + 1.1);
          signDummy.position.set(px, 1.9, z);
          signDummy.rotation.set(0, 0, 0);
          signDummy.scale.set(1, 1, 1);
          signDummy.updateMatrix();
          postInst.setMatrixAt(sIdx, signDummy.matrix);

          signDummy.position.set(px - side * 1.1, 3.3, z);
          signDummy.updateMatrix();
          boardInst.setMatrixAt(sIdx, signDummy.matrix);
          sIdx++;

          const face = new THREE.Mesh(faceGeo, faceMat);
          face.position.set(px - side * 1.1, 3.3, z - 0.13);
          face.rotation.y = Math.PI;
          root.add(face);
        });
      }
    }
    postInst.instanceMatrix.needsUpdate = true;
    postInst.castShadow = true;
    postInst.frustumCulled = false;
    boardInst.instanceMatrix.needsUpdate = true;
    boardInst.castShadow = true;
    boardInst.frustumCulled = false;
    root.add(postInst, boardInst);
  }

  // Hàng rào thép & lốp bảo vệ hai bên tuyến + hàng rào chặn cuối đường
  const obstacles: Obstacle[] = [];
  const dummy = new THREE.Object3D();
  let guardrailMat: THREE.MeshStandardMaterial | null = null;

  {
    const barrierSpots: Array<{ x: number; z: number; yaw: number; red: boolean }> = [];
    let accum = 0;
    let count = 0;
    for (let i = 0; i < MULSANNE_SAMPLES; i++) {
      const s = samples[i];
      const sNext = samples[i + 1];
      accum += s.p.distanceTo(sNext.p);
      if (accum >= 3.2) {
        accum = 0;
        const yaw = Math.atan2(s.ht.x, s.ht.z);
        for (const side of [-1, 1]) {
          const bx = s.p.x + s.right.x * side * BARRIER_OFF;
          const bz = s.p.z + s.right.z * side * BARRIER_OFF;
          if (getClosestRoadInfo(bx, bz).dist >= BARRIER_OFF - 0.8) {
            barrierSpots.push({ x: bx, z: bz, yaw, red: count % 2 === 0 });
            obstacles.push({ x: bx, z: bz, r: 1.0, type: 'barrier' });
          }
        }
        count++;
      }
    }

    if (barrierSpots.length > 0) {
      const redSpots = barrierSpots.filter((b) => b.red);
      const whiteSpots = barrierSpots.filter((b) => !b.red);
      const barrierGeo = createCorrugatedGuardrailGeometry(3.15);
      guardrailMat = new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.24,
        metalness: 0.78,
        envMapIntensity: 1.0,
        flatShading: true,
      });
      const railInst = new THREE.InstancedMesh(barrierGeo, guardrailMat, barrierSpots.length);
      barrierSpots.forEach((b, i) => {
        dummy.position.set(b.x, 0, b.z);
        dummy.rotation.set(0, b.yaw, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        railInst.setMatrixAt(i, dummy.matrix);
      });
      railInst.instanceMatrix.needsUpdate = true;
      railInst.castShadow = true;
      railInst.receiveShadow = true;
      railInst.frustumCulled = false;
      root.add(railInst);

      const accentGeo = new THREE.BoxGeometry(0.18, 0.12, 3.12).translate(0, 0.78, 0);
      const redMat = new THREE.MeshStandardMaterial({ color: 0xe11d48, roughness: 0.42, metalness: 0.25, flatShading: true });
      const whiteMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.38, metalness: 0.25, flatShading: true });

      const buildAccent = (list: typeof barrierSpots, mat: THREE.Material) => {
        if (!list.length) return;
        const inst = new THREE.InstancedMesh(accentGeo, mat, list.length);
        list.forEach((b, i) => {
          dummy.position.set(b.x, 0, b.z);
          dummy.rotation.set(0, b.yaw, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          inst.setMatrixAt(i, dummy.matrix);
        });
        inst.instanceMatrix.needsUpdate = true;
        inst.frustumCulled = false;
        root.add(inst);
      };

      buildAccent(redSpots, redMat);
      buildAccent(whiteSpots, whiteMat);
    }

    // Rào chắn cuối khu vực giảm tốc
    const endBlocksX: number[] = [];
    for (let wx = -TRACK_HALF - 1; wx <= TRACK_HALF + 1; wx += 2.0) {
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

  // Rừng thông Low Poly dọc hai bên đại lộ Mulsanne
  {
    const treeGeo = mergeColored([
      { geo: new THREE.CylinderGeometry(0.24, 0.36, 1.3, 5).translate(0, 0.65, 0), color: 0x5b3a22 },
      { geo: new THREE.ConeGeometry(2.0, 2.7, 6).translate(0, 2.3, 0), color: 0x1b4d2b },
      { geo: new THREE.ConeGeometry(1.45, 2.4, 6).translate(0, 3.8, 0), color: 0x226237 },
    ]);
    const treeMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
    const spots: Array<{ x: number; z: number }> = [];
    for (let tries = 0; spots.length < 750 && tries < 10000; tries++) {
      const s = samples[Math.floor(rand() * MULSANNE_SAMPLES)];
      const side = rand() < 0.5 ? -1 : 1;
      const off = rr(BARRIER_OFF + 4.5, 95);
      const tx = s.p.x + s.right.x * side * off;
      const tz = s.p.z + s.right.z * side * off;
      if (getClosestRoadInfo(tx, tz).dist >= BARRIER_OFF + 3.8) {
        spots.push({ x: tx, z: tz });
      }
    }
    if (spots.length > 0) {
      const treeInst = new THREE.InstancedMesh(treeGeo, treeMat, spots.length);
      const tint = new THREE.Color();
      spots.forEach(({ x, z }, i) => {
        const sc = rr(0.9, 1.7);
        dummy.position.set(x, getTerrainHeight(x, z) - 0.15, z);
        dummy.rotation.set(0, rand() * Math.PI * 2, 0);
        dummy.scale.set(sc, sc * rr(0.9, 1.3), sc);
        dummy.updateMatrix();
        treeInst.setMatrixAt(i, dummy.matrix);
        treeInst.setColorAt(i, tint.setScalar(rr(0.82, 1.15)));
        obstacles.push({ x, z, r: 0.42 * sc, foliageR: 1.65 * sc, type: 'tree' });
      });
      treeInst.instanceMatrix.needsUpdate = true;
      if (treeInst.instanceColor) treeInst.instanceColor.needsUpdate = true;
      treeInst.castShadow = true;
      treeInst.receiveShadow = true;
      treeInst.frustumCulled = false;
      root.add(treeInst);
    }
  }

  // Vòng Drift đặt ngay tại 2 khúc cua Chicane
  const chicaneApexIndices = [
    findSampleIdxByZClosest(samples, 888, 26),
    findSampleIdxByZClosest(samples, 924, 26),
    findSampleIdxByZClosest(samples, 1822, -28),
    findSampleIdxByZClosest(samples, 1858, -28),
  ].filter((v, idx, arr) => v > 0 && arr.indexOf(v) === idx);

  const { driftRings, resetDriftRings } = buildDriftRingsAtIndices(
    root,
    samples,
    chicaneApexIndices,
    TRACK_HALF + 1.1
  );

  return {
    mapId: 'mulsanne',
    group: root,
    atmosphere: MULSANNE_ATMOSPHERE,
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
    setGraphicsQuality: (settings: GraphicsSettings) => {
      const isLow = settings.preset === 'low';
      if (guardrailMat) {
        guardrailMat.metalness = isLow ? 0.22 : 0.78;
        guardrailMat.roughness = isLow ? 0.55 : 0.24;
        guardrailMat.envMapIntensity = isLow ? 0.25 : 1.0;
      }
    },
    dispose: () => {
      scene.remove(root);
      disposeGroupResources(root, textures);
    },
  };
}

function findSampleIdxByZClosest(samples: CurveSample[], targetZ: number, targetX: number): number {
  let bestIdx = 0;
  let bestD = Infinity;
  for (let i = 0; i < samples.length; i++) {
    const dx = samples[i].p.x - targetX;
    const dz = samples[i].p.z - targetZ;
    const d = dx * dx + dz * dz;
    if (d < bestD) {
      bestD = d;
      bestIdx = i;
    }
  }
  return bestIdx;
}

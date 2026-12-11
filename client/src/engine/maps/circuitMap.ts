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
  buildDriftRingsForTrack,
  buildGantryArch,
  createCorrugatedGuardrailGeometry,
  createSpatialRoadLookup,
  disposeGroupResources,
  mergeColored,
  mulberry32,
  smoothstep,
} from './mapTypes';

const CIRCUIT_ATMOSPHERE: MapAtmosphereConfig = {
  skyColor: 0xcbe2f8,
  fogConfig: {
    color: 0xcbe2f8,
    density: 0.0018,
  },
  cameraFar: 900,
  hemiSkyColor: 0xe6f3ff,
  hemiGroundColor: 0x263254,
  ambientIntensity: 0.68,
  sunColor: 0xfff5dc,
  sunIntensity: 1.38,
};

export function buildCircuitWorld(scene: THREE.Scene): WorldInstance {
  const root = new THREE.Group();
  scene.add(root);
  const textures: THREE.Texture[] = [];

  const rand = mulberry32(4096);
  const rr = (a: number, b: number) => a + (b - a) * rand();

  const TRACK_HALF = 6.5;
  const CURB_W = 1.45;
  const TRACK_EDGE = TRACK_HALF + CURB_W;
  const RUNOFF_EDGE = TRACK_EDGE + 5.2;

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
  const START_DIST = 45;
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

  const getClosestRoadInfo = createSpatialRoadLookup(samples, SAMPLES, curve, false);

  const tmpRoad: RoadInfo = { dist: 0, roadY: 0, u: 0, lat: 0, idx: 0 };
  const defaultSurf: SurfaceInfo = { y: 0.04, rough: 0.01, surface: '', grip: 1.5 };

  function getTerrainHeight(x: number, z: number): number {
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

  function getSurfaceInfo(x: number, z: number, out?: SurfaceInfo): SurfaceInfo {
    const info = getClosestRoadInfo(x, z, tmpRoad);
    const res = out ?? defaultSurf;
    res.drag = undefined;
    const absLat = Math.abs(info.lat);
    if (absLat <= TRACK_HALF) {
      res.y = 0.04;
      res.rough = 0.01;
      res.surface = 'Đường nhựa bám cao';
      res.grip = 1.5;
      return res;
    }
    if (absLat <= TRACK_EDGE) {
      res.y = 0.065;
      res.rough = 0.2;
      res.surface = 'Lề đỏ-trắng';
      res.grip = 1.18;
      return res;
    }
    if (absLat <= RUNOFF_EDGE) {
      res.y = 0.01;
      res.rough = 0.35;
      res.surface = 'Vùng đệm lề';
      res.grip = 0.92;
      return res;
    }
    res.y = getTerrainHeight(x, z);
    res.rough = 0.7;
    res.surface = 'Ngoài đường';
    res.grip = 0.72;
    return res;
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

  buildFlatStrip(-TRACK_HALF, TRACK_HALF, 6, 0.04, (c) => {
    c.setHSL(0.61, 0.1, 0.19 + rr(-0.014, 0.014));
  });

  buildFlatStrip(-TRACK_HALF + 0.12, -TRACK_HALF + 0.36, 1, 0.052, (c) => c.setHex(0xf2f4f7));
  buildFlatStrip(TRACK_HALF - 0.36, TRACK_HALF - 0.12, 1, 0.052, (c) => c.setHex(0xf2f4f7));

  // Vạch kẻ đường đứt nét trung tâm dọc theo mạch Circuit
  {
    const dashPositions: Array<{ x: number; z: number; yaw: number }> = [];
    let dAccum = 0;
    for (let i = 0; i < SAMPLES; i++) {
      const s = samples[i];
      const sNext = samples[(i + 1) % SAMPLES];
      dAccum += s.p.distanceTo(sNext.p);
      if (dAccum >= 11.5) {
        dAccum = 0;
        dashPositions.push({ x: s.p.x, z: s.p.z, yaw: Math.atan2(s.ht.x, s.ht.z) });
      }
    }
    if (dashPositions.length > 0) {
      const dashDummy = new THREE.Object3D();
      const dashMat = new THREE.MeshLambertMaterial({ color: 0xe2e8f0, flatShading: true });
      const dashInst = new THREE.InstancedMesh(
        new THREE.BoxGeometry(0.18, 0.02, 4.6),
        dashMat,
        dashPositions.length
      );
      dashPositions.forEach((d, idx) => {
        dashDummy.position.set(d.x, 0.051, d.z);
        dashDummy.rotation.set(0, d.yaw, 0);
        dashDummy.updateMatrix();
        dashInst.setMatrixAt(idx, dashDummy.matrix);
      });
      dashInst.instanceMatrix.needsUpdate = true;
      dashInst.receiveShadow = true;
      dashInst.frustumCulled = false;
      root.add(dashInst);
    }
  }

  // Lề đường vát cạnh 3D sơn đan xen đỏ-trắng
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
    for (let i = 0; i <= SAMPLES; i++) {
      const s = samples[i];
      const row: number[] = [];
      for (let w = 0; w < 4; w++) {
        const lat = a + (b - a) * wFracs[w];
        row.push(s.p.x + s.right.x * lat, yVals[w], s.p.z + s.right.z * lat);
      }
      grid.push(row);
    }
    for (let i = 0; i < SAMPLES; i++) {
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
    const isRed = Math.floor(segIdx / 3) % 2 === 0;
    c.setHex(isRed ? 0xe11d48 : 0xf4f5f7);
  };
  buildBeveledCurbStrip(-TRACK_EDGE, -TRACK_HALF, 0.035, 0.14, curbColor);
  buildBeveledCurbStrip(TRACK_HALF, TRACK_EDGE, 0.035, 0.14, curbColor);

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

    const lineMat = new THREE.MeshLambertMaterial({ color: 0xf5f5f5, flatShading: true });
    const gridBarInst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.02, 1), lineMat, 15);
    const gDummy = new THREE.Object3D();
    let barIdx = 0;
    for (let slot = 0; slot < 5; slot++) {
      const gSpawn = getGridSpawn(slot);
      const cosY = Math.cos(gSpawn.yaw);
      const sinY = Math.sin(gSpawn.yaw);
      const addBar = (lx: number, lz: number, sx: number, sz: number) => {
        gDummy.position.set(gSpawn.x + lx * cosY + lz * sinY, 0.052, gSpawn.z - lx * sinY + lz * cosY);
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
    gridBarInst.receiveShadow = true;
    root.add(gridBarInst);
  }

  const obstacles: Obstacle[] = [];
  const dummy = new THREE.Object3D();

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

  let guardrailMat: THREE.MeshStandardMaterial | null = null;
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
    const redAccentGeo = new THREE.BoxGeometry(0.18, 0.12, 3.12).translate(0, 0.78, 0);
    const redAccentMat = new THREE.MeshStandardMaterial({
      color: 0xe11d48,
      roughness: 0.42,
      metalness: 0.25,
      flatShading: true,
    });
    const whiteAccentMat = new THREE.MeshStandardMaterial({
      color: 0xf8fafc,
      roughness: 0.38,
      metalness: 0.25,
      flatShading: true,
    });

    const allRailInst = new THREE.InstancedMesh(barrierGeo, guardrailMat, barrierSpots.length);
    barrierSpots.forEach((b, i) => {
      dummy.position.set(b.x, 0, b.z);
      dummy.rotation.set(0, b.yaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      allRailInst.setMatrixAt(i, dummy.matrix);
    });
    allRailInst.instanceMatrix.needsUpdate = true;
    allRailInst.castShadow = true;
    allRailInst.receiveShadow = true;
    allRailInst.frustumCulled = false;
    root.add(allRailInst);

    const buildAccentBatch = (list: typeof barrierSpots, mat: THREE.Material) => {
      if (!list.length) return;
      const mesh = new THREE.InstancedMesh(redAccentGeo, mat, list.length);
      list.forEach((b, i) => {
        dummy.position.set(b.x, 0, b.z);
        dummy.rotation.set(0, b.yaw, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
      });
      mesh.instanceMatrix.needsUpdate = true;
      mesh.frustumCulled = false;
      root.add(mesh);
    };

    buildAccentBatch(redSpots, redAccentMat);
    buildAccentBatch(whiteSpots, whiteAccentMat);
  }

  {
    const concreteMat = new THREE.MeshLambertMaterial({ color: 0x6c757d, flatShading: true });
    const darkMat = new THREE.MeshLambertMaterial({ color: 0x2b2f38, flatShading: true });
    const roofMat = new THREE.MeshLambertMaterial({ color: 0xd62828, flatShading: true });
    const seatBaseMat = new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true });
    const seatPalette = [0xf77f00, 0xfcbf49, 0x3a86ff, 0xeeeeee, 0xd62828].map(
      (hex) => new THREE.Color(hex)
    );

    const tierTransforms: Array<{ pos: [number, number, number]; scale: [number, number, number]; yaw: number }> = [];
    const seatTransforms: Array<{ pos: [number, number, number]; yaw: number; color: THREE.Color }> = [];
    const roofTransforms: Array<{ pos: [number, number, number]; scaleZ: number; yaw: number }> = [];
    const postTransforms: Array<{ pos: [number, number, number]; yaw: number }> = [];

    const collectGrandstand = (x: number, z: number, yaw: number, length = 34) => {
      const cosY = Math.cos(yaw);
      const sinY = Math.sin(yaw);
      const toWorld = (lx: number, ly: number, lz: number): [number, number, number] => [
        x + lx * cosY + lz * sinY,
        ly,
        z - lx * sinY + lz * cosY,
      ];

      const tiers = 5;
      for (let t = 0; t < tiers; t++) {
        const stepW = 1.6;
        const stepH = 0.85 + t * 0.75;
        tierTransforms.push({
          pos: toWorld(-t * 1.4, stepH / 2, 0),
          scale: [stepW, stepH, length],
          yaw,
        });

        const seats = Math.floor(length / 1.4);
        for (let s = 0; s < seats; s++) {
          if (rand() < 0.18) continue;
          const seatColor = seatPalette[Math.floor(rand() * seatPalette.length)];
          seatTransforms.push({
            pos: toWorld(-t * 1.4 + 0.15, stepH + 0.28, -length / 2 + 1.0 + s * 1.4),
            yaw,
            color: seatColor,
          });
        }
      }

      roofTransforms.push({
        pos: toWorld(-3.2, 6.2, 0),
        scaleZ: length + 1.5,
        yaw,
      });

      for (let p = -length / 2 + 2; p <= length / 2 - 2; p += (length - 4) / 3) {
        postTransforms.push({
          pos: toWorld(-6.8, 3.2, p),
          yaw,
        });
      }

      for (let dz = -length / 2; dz <= length / 2; dz += 2.5) {
        obstacles.push({
          x: x + dz * sinY,
          z: z + dz * cosY,
          r: 2.2,
          type: 'barrier',
        });
      }
    };

    collectGrandstand(-19.5, 25, Math.PI, 44);
    collectGrandstand(-19.5, -22, Math.PI, 28);
    collectGrandstand(108, 198, -Math.PI * 0.42, 34);
    collectGrandstand(212, -25, 0, 32);

    const unitBoxGeo = new THREE.BoxGeometry(1, 1, 1);

    const tierInst = new THREE.InstancedMesh(unitBoxGeo, concreteMat, tierTransforms.length);
    tierTransforms.forEach((t, i) => {
      dummy.position.set(t.pos[0], t.pos[1], t.pos[2]);
      dummy.rotation.set(0, t.yaw, 0);
      dummy.scale.set(t.scale[0], t.scale[1], t.scale[2]);
      dummy.updateMatrix();
      tierInst.setMatrixAt(i, dummy.matrix);
    });
    tierInst.instanceMatrix.needsUpdate = true;
    tierInst.castShadow = true;
    tierInst.receiveShadow = true;
    tierInst.frustumCulled = false;

    const seatInst = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.65, 0.55, 0.75),
      seatBaseMat,
      seatTransforms.length
    );
    seatTransforms.forEach((s, i) => {
      dummy.position.set(s.pos[0], s.pos[1], s.pos[2]);
      dummy.rotation.set(0, s.yaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      seatInst.setMatrixAt(i, dummy.matrix);
      seatInst.setColorAt(i, s.color);
    });
    seatInst.instanceMatrix.needsUpdate = true;
    if (seatInst.instanceColor) seatInst.instanceColor.needsUpdate = true;
    seatInst.castShadow = true;
    seatInst.frustumCulled = false;

    const roofInst = new THREE.InstancedMesh(unitBoxGeo, roofMat, roofTransforms.length);
    roofTransforms.forEach((r, i) => {
      dummy.position.set(r.pos[0], r.pos[1], r.pos[2]);
      dummy.rotation.order = 'YXZ';
      dummy.rotation.set(0, r.yaw, -0.14);
      dummy.scale.set(9.2, 0.35, r.scaleZ);
      dummy.updateMatrix();
      roofInst.setMatrixAt(i, dummy.matrix);
    });
    roofInst.rotation.order = 'XYZ';
    dummy.rotation.order = 'XYZ';
    roofInst.instanceMatrix.needsUpdate = true;
    roofInst.castShadow = true;
    roofInst.frustumCulled = false;

    const postInst = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.45, 6.4, 0.45),
      darkMat,
      postTransforms.length
    );
    postTransforms.forEach((p, i) => {
      dummy.position.set(p.pos[0], p.pos[1], p.pos[2]);
      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      postInst.setMatrixAt(i, dummy.matrix);
    });
    postInst.instanceMatrix.needsUpdate = true;
    postInst.castShadow = true;
    postInst.frustumCulled = false;

    root.add(tierInst, seatInst, roofInst, postInst);
  }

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

    const doorZList: number[] = [];
    for (let gz = -18; gz <= 18; gz += 7.2) {
      doorZList.push(gz);
    }
    const doorInst = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.25, 2.8, 4.8),
      roofMat,
      doorZList.length
    );
    doorZList.forEach((gz, i) => {
      dummy.position.set(-4.05, 1.4, gz);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      doorInst.setMatrixAt(i, dummy.matrix);
    });
    doorInst.instanceMatrix.needsUpdate = true;
    pitGroup.add(doorInst);

    pitGroup.position.set(18.5, 0, 18);
    root.add(pitGroup);

    for (let gz = -22; gz <= 22; gz += 2.5) {
      obstacles.push({ x: 18.5, z: 18 + gz, r: 4.2, type: 'barrier' });
    }
  }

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
    0.3,
    false
  );

  return {
    mapId: 'circuit',
    group: root,
    atmosphere: CIRCUIT_ATMOSPHERE,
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

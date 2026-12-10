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
  buildDriftRingsForTrack,
  buildGantryArch,
  createSpatialRoadLookup,
  disposeGroupResources,
  mergeColored,
  mulberry32,
  smoothstep,
} from './mapTypes';

const CIRCUIT_ATMOSPHERE: MapAtmosphereConfig = {
  skyColor: 0xcfe3f5,
  fogConfig: {
    color: 0xcfe3f5,
    density: 0.0018,
  },
  cameraFar: 900,
  hemiSkyColor: 0xe8f4ff,
  hemiGroundColor: 0x3b6a3c,
  ambientIntensity: 0.72,
  sunColor: 0xfff8e6,
  sunIntensity: 1.15,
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
    c.setHSL(0.61, 0.1, 0.2 + rr(-0.015, 0.015));
  });

  buildFlatStrip(-TRACK_HALF + 0.12, -TRACK_HALF + 0.36, 1, 0.052, (c) => c.setHex(0xf2f4f7));
  buildFlatStrip(TRACK_HALF - 0.36, TRACK_HALF - 0.12, 1, 0.052, (c) => c.setHex(0xf2f4f7));

  const curbColor = (c: THREE.Color, segIdx: number) => {
    const isRed = Math.floor(segIdx / 3) % 2 === 0;
    c.setHex(isRed ? 0xd62828 : 0xf4f5f7);
  };
  buildFlatStrip(-TRACK_EDGE, -TRACK_HALF, 1, 0.065, curbColor);
  buildFlatStrip(TRACK_HALF, TRACK_EDGE, 1, 0.065, curbColor);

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

  buildGrandstand(-19.5, 25, Math.PI, 44);
  buildGrandstand(-19.5, -22, Math.PI, 28);
  buildGrandstand(108, 198, -Math.PI * 0.42, 34);
  buildGrandstand(212, -25, 0, 32);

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
    dispose: () => {
      scene.remove(root);
      disposeGroupResources(root, textures);
    },
  };
}

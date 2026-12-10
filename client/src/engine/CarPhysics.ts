import * as THREE from 'three';
import { CarTuningConfig } from '../types/game.types';
import { SpawnTransform, WorldInstance } from './WorldBuilder';

const GRAVITY_SLOPE = 14.5;
const MAX_CLIMB_DEG = 35;
const CAR_HALF_W = 1.04;
const CAR_HALF_L = 2.04;

export interface GearSpec {
  label: string;
  maxSpeed: number;
  accel: number;
  ratio: number;
}

export const GEARS: Record<number, GearSpec> = {
  [-1]: { label: 'R', maxSpeed: 48 / 3.6, accel: 20.0, ratio: 3.1 },
  [0]: { label: 'N', maxSpeed: 0, accel: 0.0, ratio: 0 },
  [1]: { label: '1', maxSpeed: 48 / 3.6, accel: 27.5, ratio: 3.45 },
  [2]: { label: '2', maxSpeed: 84 / 3.6, accel: 23.0, ratio: 2.35 },
  [3]: { label: '3', maxSpeed: 122 / 3.6, accel: 19.2, ratio: 1.72 },
  [4]: { label: '4', maxSpeed: 162 / 3.6, accel: 15.8, ratio: 1.32 },
  [5]: { label: '5', maxSpeed: 202 / 3.6, accel: 13.0, ratio: 1.05 },
  [6]: { label: '6', maxSpeed: 245 / 3.6, accel: 10.8, ratio: 0.86 },
};

export interface WheelAssembly {
  pivot: THREE.Group;
  wheel: THREE.Group;
  front: boolean;
}

export interface CarMeshParts {
  car: THREE.Group;
  chassis: THREE.Group;
  wheels: WheelAssembly[];
  steeringWheel: THREE.Group;
  paintMat: THREE.MeshLambertMaterial;
  tailLightMat: THREE.MeshStandardMaterial;
  rearWingGroup: THREE.Group;
  fogLightGroup: THREE.Group;
  fogSpotLight: THREE.SpotLight;
}

export interface CarState {
  crashShake: number;
}

export interface CarInputProvider {
  getInputs: () => { throttle: number; brakeInput: number; handbrake: boolean };
  getTransmissionMode?: () => 'auto' | 'manual';
  getSteerOffset: () => number;
  updateSteer: (dt: number, vx: number, vz: number, isDrifting: boolean) => void;
  getNormalizedSteer: () => number;
}

export interface CarUpdateResult {
  speedKmh: number;
  surfaceText: string;
  surfaceWarn: boolean;
  gear: number;
  gearLabel: string;
  rpmInt: number;
  steerNorm: number;
  isDrifting: boolean;
}

export interface CarNetworkState {
  x: number;
  y: number;
  z: number;
  rx: number;
  ry: number;
  rz: number;
  gear: number;
  speed: number;
  carConfig: CarTuningConfig;
}

export interface CarMotion {
  x: number;
  z: number;
  yaw: number;
  /** Vận tốc dọc theo hướng xe (m/s), âm khi đang lùi. */
  vFwd: number;
  /** Tốc độ tuyệt đối (m/s). */
  speed: number;
}

export interface CarController {
  car: THREE.Group;
  state: CarState;
  setWorld: (nextWorld: WorldInstance) => void;
  applyTuning: (config?: Partial<CarTuningConfig>) => void;
  getTuning: () => CarTuningConfig;
  resetCar: (uPos?: number) => void;
  teleportTo: (spawn: SpawnTransform) => void;
  shiftUp: () => void;
  shiftDown: () => void;
  getNetworkState: () => CarNetworkState;
  /** Trạng thái chuyển động hiện tại (dùng cho Autopilot). */
  getMotion: () => CarMotion;
  /** Cộng thêm `kmh` km/h vào vận tốc theo hướng xe (admin test nhanh). */
  boostSpeed: (kmh?: number) => void;
  update: (dt: number, controls: CarInputProvider) => CarUpdateResult;
  dispose: () => void;
}

function partMesh(
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  x = 0,
  y = 0,
  z = 0,
  cast = true
): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = cast;
  return m;
}

export function buildCarMesh(bodyColor: THREE.ColorRepresentation = 0xd62828): CarMeshParts {
  const car = new THREE.Group();
  car.rotation.order = 'YXZ';

  const chassis = new THREE.Group();

  const paintMat = new THREE.MeshLambertMaterial({ color: bodyColor, flatShading: true });
  const trimMat = new THREE.MeshLambertMaterial({ color: 0x1e2228, flatShading: true });
  const wheelWellMat = new THREE.MeshLambertMaterial({ color: 0x101214, flatShading: true });
  const metalMat = new THREE.MeshStandardMaterial({
    color: 0xb0bec5,
    metalness: 0.75,
    roughness: 0.3,
    flatShading: true,
  });
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x0a1520,
    roughness: 0.2,
    metalness: 0.45,
    transparent: true,
    opacity: 0.44,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const rearGlassMat = new THREE.MeshStandardMaterial({
    color: 0x081018,
    roughness: 0.2,
    metalness: 0.5,
    transparent: true,
    opacity: 0.78,
    side: THREE.DoubleSide,
  });
  const headLightMat = new THREE.MeshStandardMaterial({
    color: 0xfff8dc,
    emissive: 0xffe082,
    emissiveIntensity: 0.55,
    roughness: 0.2,
  });
  const tailLightMat = new THREE.MeshStandardMaterial({
    color: 0x8e0000,
    emissive: 0xff1744,
    emissiveIntensity: 0.18,
    roughness: 0.22,
  });

  // 1. Thân xe Rally Coupe/Hatchback vát góc khí động học
  const bodyShape = new THREE.Shape();
  bodyShape.moveTo(-1.96, 0.44);
  bodyShape.lineTo(-1.76, 0.44);
  bodyShape.lineTo(-1.66, 0.84);
  bodyShape.lineTo(-1.3, 0.92);
  bodyShape.lineTo(-0.94, 0.84);
  bodyShape.lineTo(-0.82, 0.42);
  bodyShape.lineTo(0.82, 0.42);
  bodyShape.lineTo(0.94, 0.84);
  bodyShape.lineTo(1.3, 0.92);
  bodyShape.lineTo(1.66, 0.84);
  bodyShape.lineTo(1.78, 0.44);
  bodyShape.lineTo(1.98, 0.46);
  bodyShape.lineTo(2.04, 0.66);
  bodyShape.lineTo(1.9, 0.84);
  bodyShape.lineTo(0.86, 1.04);
  bodyShape.lineTo(-1.84, 1.08);
  bodyShape.lineTo(-1.98, 0.86);
  bodyShape.closePath();

  const bodyGeo = new THREE.ExtrudeGeometry(bodyShape, {
    depth: 1.72,
    bevelEnabled: true,
    bevelThickness: 0.05,
    bevelSize: 0.04,
    bevelSegments: 1,
    curveSegments: 1,
  });
  bodyGeo.translate(0, 0, -0.86);
  bodyGeo.rotateY(-Math.PI / 2);
  bodyGeo.computeVertexNormals();
  chassis.add(partMesh(bodyGeo, paintMat));

  // Lót hốc bánh
  const linerGeo = new THREE.BoxGeometry(1.56, 0.46, 0.88);
  chassis.add(partMesh(linerGeo, wheelWellMat, 0, 0.66, 1.3, false));
  chassis.add(partMesh(linerGeo, wheelWellMat, 0, 0.66, -1.3, false));

  // Hốc hút gió nắp capo
  const scoopGeo = new THREE.BoxGeometry(0.56, 0.08, 0.42);
  const scoop = partMesh(scoopGeo, trimMat, 0, 0.99, 1.38);
  scoop.rotation.x = 0.16;
  chassis.add(scoop);
  chassis.add(partMesh(new THREE.BoxGeometry(0.48, 0.04, 0.08), wheelWellMat, 0, 1.0, 1.56, false));

  // 2. Bốn hốc bánh xe (Wheel Arches)
  const flareShape = new THREE.Shape();
  flareShape.moveTo(-0.54, 0.38);
  flareShape.lineTo(-0.46, 0.85);
  flareShape.lineTo(0, 0.97);
  flareShape.lineTo(0.46, 0.85);
  flareShape.lineTo(0.54, 0.38);
  flareShape.lineTo(0.42, 0.38);
  flareShape.lineTo(0.36, 0.77);
  flareShape.lineTo(0, 0.87);
  flareShape.lineTo(-0.36, 0.77);
  flareShape.lineTo(-0.42, 0.38);
  flareShape.closePath();

  const flareGeo = new THREE.ExtrudeGeometry(flareShape, {
    depth: 0.16,
    bevelEnabled: true,
    bevelThickness: 0.025,
    bevelSize: 0.02,
    bevelSegments: 1,
  });
  flareGeo.translate(0, 0, -0.08);
  flareGeo.rotateY(-Math.PI / 2);
  flareGeo.computeVertexNormals();

  [
    [-0.94, 1.3],
    [0.94, 1.3],
    [-0.94, -1.3],
    [0.94, -1.3],
  ].forEach(([fx, fz]) => {
    chassis.add(partMesh(flareGeo, paintMat, fx, 0, fz));
  });

  // Ốp bậc lên xuống hông xe
  chassis.add(partMesh(new THREE.BoxGeometry(0.12, 0.12, 1.56), trimMat, -0.92, 0.42, 0));
  chassis.add(partMesh(new THREE.BoxGeometry(0.12, 0.12, 1.56), trimMat, 0.92, 0.42, 0));

  // 3. Khoang cabin + Kính chắn gió, kính hậu, cửa sổ bên
  const roofGeo = new THREE.BoxGeometry(1.4, 0.08, 1.28);
  const roof = partMesh(roofGeo, paintMat, 0, 1.51, -0.36);
  roof.rotation.x = 0.015;
  chassis.add(roof);

  const aLen = Math.hypot(0.6, 0.48);
  const aAngle = -Math.atan2(0.6, 0.48);
  const aPillarGeo = new THREE.BoxGeometry(0.08, aLen, 0.09);
  [-0.68, 0.68].forEach((px) => {
    const p = partMesh(aPillarGeo, trimMat, px, 1.28, 0.54);
    p.rotation.x = aAngle;
    chassis.add(p);
  });

  const bPillarGeo = new THREE.BoxGeometry(0.07, 0.46, 0.08);
  chassis.add(partMesh(bPillarGeo, trimMat, -0.7, 1.27, -0.36));
  chassis.add(partMesh(bPillarGeo, trimMat, 0.7, 1.27, -0.36));

  const cLen = Math.hypot(0.84, 0.43);
  const cAngle = Math.atan2(0.84, 0.43);
  const cPillarGeo = new THREE.BoxGeometry(0.11, cLen, 0.16);
  [-0.66, 0.66].forEach((px) => {
    const p = partMesh(cPillarGeo, paintMat, px, 1.285, -1.38);
    p.rotation.x = cAngle;
    chassis.add(p);
  });

  const frontGlass = partMesh(
    new THREE.PlaneGeometry(1.3, aLen - 0.03),
    glassMat,
    0,
    1.28,
    0.54,
    false
  );
  frontGlass.rotation.x = aAngle;
  chassis.add(frontGlass);

  const rearGlass = partMesh(
    new THREE.PlaneGeometry(1.22, cLen - 0.04),
    rearGlassMat,
    0,
    1.285,
    -1.38,
    false
  );
  rearGlass.rotation.x = cAngle;
  chassis.add(rearGlass);

  const sideWinShape = new THREE.Shape();
  sideWinShape.moveTo(0.76, 1.05);
  sideWinShape.lineTo(0.24, 1.49);
  sideWinShape.lineTo(-0.94, 1.47);
  sideWinShape.lineTo(-1.62, 1.08);
  sideWinShape.closePath();
  const sideWinGeo = new THREE.ShapeGeometry(sideWinShape);
  sideWinGeo.rotateY(-Math.PI / 2);
  chassis.add(partMesh(sideWinGeo, glassMat, -0.69, 0, 0, false));
  chassis.add(partMesh(sideWinGeo, glassMat, 0.69, 0, 0, false));

  [-1, 1].forEach((side) => {
    chassis.add(partMesh(new THREE.BoxGeometry(0.14, 0.04, 0.05), trimMat, side * 0.84, 1.07, 0.62));
    const housing = partMesh(
      new THREE.BoxGeometry(0.18, 0.11, 0.11),
      paintMat,
      side * 0.94,
      1.1,
      0.6
    );
    housing.rotation.y = side * -0.18;
    chassis.add(housing);
  });

  // 4. Cản trước, cản sau, diffuser & ống xả đôi
  chassis.add(partMesh(new THREE.BoxGeometry(1.74, 0.24, 0.18), trimMat, 0, 0.52, 2.02));
  chassis.add(partMesh(new THREE.BoxGeometry(0.96, 0.16, 0.06), wheelWellMat, 0, 0.56, 2.09, false));
  chassis.add(partMesh(new THREE.BoxGeometry(1.82, 0.05, 0.24), trimMat, 0, 0.39, 2.04));

  chassis.add(partMesh(new THREE.BoxGeometry(1.74, 0.28, 0.18), trimMat, 0, 0.52, -2.01));
  chassis.add(partMesh(new THREE.BoxGeometry(1.1, 0.14, 0.12), wheelWellMat, 0, 0.42, -2.06));
  [-0.32, 0, 0.32].forEach((fx) => {
    chassis.add(partMesh(new THREE.BoxGeometry(0.04, 0.12, 0.16), trimMat, fx, 0.4, -2.07));
  });

  const pipeGeo = new THREE.CylinderGeometry(0.065, 0.065, 0.24, 8);
  pipeGeo.rotateX(Math.PI / 2);
  const innerPipeGeo = new THREE.CylinderGeometry(0.045, 0.045, 0.04, 8);
  innerPipeGeo.rotateX(Math.PI / 2);
  [-0.48, 0.48].forEach((px) => {
    chassis.add(partMesh(pipeGeo, metalMat, px, 0.38, -2.08));
    chassis.add(partMesh(innerPipeGeo, wheelWellMat, px, 0.38, -2.19, false));
  });

  // 5. Cụm đèn pha trước & đèn hậu
  const headGeo = new THREE.BoxGeometry(0.36, 0.13, 0.08);
  [-0.64, 0.64].forEach((hx) => {
    const hl = partMesh(headGeo, headLightMat, hx, 0.76, 1.98);
    hl.rotation.y = hx < 0 ? -0.18 : 0.18;
    hl.rotation.x = -0.15;
    chassis.add(hl);
  });

  const tailGeo = new THREE.BoxGeometry(0.44, 0.12, 0.08);
  [-0.62, 0.62].forEach((tx) => {
    const tl = partMesh(tailGeo, tailLightMat, tx, 0.88, -1.97);
    tl.rotation.y = tx < 0 ? 0.12 : -0.12;
    chassis.add(tl);
  });
  chassis.add(partMesh(new THREE.BoxGeometry(0.84, 0.06, 0.05), tailLightMat, 0, 0.88, -1.98));

  // 6. Nội thất buồng lái & vô lăng
  chassis.add(partMesh(new THREE.BoxGeometry(1.36, 0.18, 0.36), trimMat, 0, 0.99, 0.6, false));
  chassis.add(partMesh(new THREE.BoxGeometry(0.36, 0.1, 0.06), wheelWellMat, 0, 1.11, 0.5, false));

  const steeringMount = new THREE.Group();
  steeringMount.position.set(0, 1.12, 0.3);
  steeringMount.rotation.x = -0.34;
  chassis.add(steeringMount);
  steeringMount.add(partMesh(new THREE.BoxGeometry(0.08, 0.08, 0.28), trimMat, 0, 0, 0.14, false));

  const steeringWheel = new THREE.Group();
  const rimMat = new THREE.MeshLambertMaterial({ color: 0x1c1c1c, flatShading: true });
  steeringWheel.add(new THREE.Mesh(new THREE.TorusGeometry(0.18, 0.024, 5, 10), rimMat));
  steeringWheel.add(
    partMesh(
      new THREE.BoxGeometry(0.042, 0.05, 0.055),
      new THREE.MeshLambertMaterial({ color: 0xff3d00, flatShading: true }),
      0,
      0.18,
      0,
      false
    )
  );
  steeringWheel.add(partMesh(new THREE.BoxGeometry(0.34, 0.036, 0.022), metalMat, 0, 0, 0, false));
  steeringWheel.add(partMesh(new THREE.BoxGeometry(0.04, 0.16, 0.022), metalMat, 0, -0.08, 0, false));
  steeringWheel.add(partMesh(new THREE.BoxGeometry(0.08, 0.08, 0.04), trimMat, 0, 0, 0.01, false));
  steeringMount.add(steeringWheel);

  // 7. Cánh gió sau (Rear Wing)
  const rearWingGroup = new THREE.Group();
  rearWingGroup.visible = false;
  const wingBlade = partMesh(new THREE.BoxGeometry(1.68, 0.05, 0.3), trimMat, 0, 1.62, -1.72);
  wingBlade.rotation.x = 0.14;
  rearWingGroup.add(wingBlade);
  [-0.84, 0.84].forEach((ex) => {
    const endPlate = partMesh(new THREE.BoxGeometry(0.04, 0.2, 0.36), paintMat, ex, 1.6, -1.72);
    endPlate.rotation.x = 0.14;
    rearWingGroup.add(endPlate);
  });
  [-0.42, 0.42].forEach((px) => {
    const pylon = partMesh(new THREE.BoxGeometry(0.05, 0.3, 0.16), trimMat, px, 1.46, -1.58);
    pylon.rotation.x = 0.42;
    rearWingGroup.add(pylon);
  });
  chassis.add(rearWingGroup);

  // 8. Dàn 4 đèn pha sương mù Rally trước + SpotLight
  const fogLightGroup = new THREE.Group();
  fogLightGroup.visible = false;
  fogLightGroup.add(partMesh(new THREE.BoxGeometry(1.14, 0.05, 0.12), trimMat, 0, 0.72, 2.02));
  const fogHousingGeo = new THREE.CylinderGeometry(0.105, 0.115, 0.1, 10);
  fogHousingGeo.rotateX(Math.PI / 2);
  const fogLensGeo = new THREE.CylinderGeometry(0.085, 0.085, 0.02, 10);
  fogLensGeo.rotateX(Math.PI / 2);
  const fogLensMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: 0xfff3b0,
    emissiveIntensity: 1.6,
    roughness: 0.15,
  });
  [-0.44, -0.15, 0.15, 0.44].forEach((fx) => {
    fogLightGroup.add(partMesh(fogHousingGeo, trimMat, fx, 0.8, 2.04));
    fogLightGroup.add(partMesh(fogLensGeo, fogLensMat, fx, 0.8, 2.09, false));
  });
  const fogSpotLight = new THREE.SpotLight(0xfff4d6, 3.2, 65, Math.PI / 4.8, 0.5, 1.1);
  fogSpotLight.position.set(0, 0.84, 2.12);
  fogSpotLight.target.position.set(0, 0.05, 24);
  fogSpotLight.visible = false;
  fogLightGroup.add(fogSpotLight, fogSpotLight.target);
  chassis.add(fogLightGroup);

  car.add(chassis);

  // 9. 4 Bánh xe Rally
  const tireMat = new THREE.MeshLambertMaterial({ color: 0x181a1d, flatShading: true });
  const rimWhiteMat = new THREE.MeshLambertMaterial({ color: 0xf1f5f9, flatShading: true });
  const rimGoldMat = new THREE.MeshLambertMaterial({ color: 0xfbc02d, flatShading: true });
  const tireGeo = new THREE.CylinderGeometry(0.4, 0.4, 0.34, 12);
  tireGeo.rotateZ(Math.PI / 2);
  const rimGeo = new THREE.CylinderGeometry(0.24, 0.24, 0.355, 8);
  rimGeo.rotateZ(Math.PI / 2);
  const hubGeo = new THREE.CylinderGeometry(0.075, 0.075, 0.37, 6);
  hubGeo.rotateZ(Math.PI / 2);
  const spokeGeo = new THREE.BoxGeometry(0.365, 0.42, 0.045);

  const wheels: WheelAssembly[] = [];
  (
    [
      [-1.02, 1.3],
      [1.02, 1.3],
      [-1.02, -1.3],
      [1.02, -1.3],
    ] as [number, number][]
  ).forEach(([wx, wz], i) => {
    const pivot = new THREE.Group();
    pivot.position.set(wx, 0.4, wz);
    const wheelGroup = new THREE.Group();
    wheelGroup.add(partMesh(tireGeo, tireMat));
    wheelGroup.add(partMesh(rimGeo, rimWhiteMat, 0, 0, 0, false));
    wheelGroup.add(partMesh(hubGeo, rimGoldMat, 0, 0, 0, false));
    const spoke1 = partMesh(spokeGeo, rimGoldMat, 0, 0, 0, false);
    const spoke2 = partMesh(spokeGeo, rimGoldMat, 0, 0, 0, false);
    spoke2.rotation.x = Math.PI / 2;
    wheelGroup.add(spoke1, spoke2);
    pivot.add(wheelGroup);
    car.add(pivot);
    wheels.push({ pivot, wheel: wheelGroup, front: i < 2 });
  });

  return {
    car,
    chassis,
    wheels,
    steeringWheel,
    paintMat,
    tailLightMat,
    rearWingGroup,
    fogLightGroup,
    fogSpotLight,
  };
}

function getEngineTorqueFactor(curRpm: number, curGear: number, vFwd: number): number {
  if (curGear === 1 && vFwd < 6 && curRpm >= 1000) {
    return THREE.MathUtils.clamp(0.78 + (curRpm - 1000) / 14000, 0.78, 1.0);
  }
  if (curRpm < 1800) {
    return THREE.MathUtils.lerp(0.56, 0.74, Math.max(0, (curRpm - 1000) / 800));
  }
  if (curRpm < 3200) {
    return THREE.MathUtils.lerp(0.74, 0.92, (curRpm - 1800) / 1400);
  }
  if (curRpm <= 6600) {
    return THREE.MathUtils.lerp(0.92, 1.0, Math.sin(((curRpm - 3200) / 3400) * Math.PI * 0.55));
  }
  return THREE.MathUtils.lerp(0.98, 0.84, Math.max(0, (curRpm - 6600) / 1400));
}

export function createCar(scene: THREE.Scene, world: WorldInstance): CarController {
  let activeWorld = world;
  const {
    car,
    chassis,
    wheels,
    steeringWheel,
    paintMat,
    tailLightMat,
    rearWingGroup,
    fogLightGroup,
    fogSpotLight,
  } = buildCarMesh(0xd62828);

  scene.add(car);
  const dummy = new THREE.Object3D();

  const tuning: CarTuningConfig = {
    enginePower: 1.0,
    tireGrip: 1.0,
    rideHeight: 0.0,
    suspensionStiffness: 1.0,
    gearRatio: 1.0,
    color: '#d62828',
    rearWing: false,
    fogLights: false,
  };

  function applyTuning(config: Partial<CarTuningConfig> = {}): void {
    if (config.enginePower !== undefined) {
      tuning.enginePower = THREE.MathUtils.clamp(Number(config.enginePower), 0.8, 1.6);
    }
    if (config.tireGrip !== undefined) {
      tuning.tireGrip = THREE.MathUtils.clamp(Number(config.tireGrip), 0.45, 1.45);
    }
    if (config.rideHeight !== undefined) {
      tuning.rideHeight = THREE.MathUtils.clamp(Number(config.rideHeight), -0.1, 0.18);
    }
    if (config.suspensionStiffness !== undefined) {
      tuning.suspensionStiffness = THREE.MathUtils.clamp(
        Number(config.suspensionStiffness),
        0.5,
        1.8
      );
    }
    if (config.gearRatio !== undefined) {
      tuning.gearRatio = THREE.MathUtils.clamp(Number(config.gearRatio), 0.75, 1.3);
    }
    if (config.color !== undefined) {
      tuning.color = config.color;
      paintMat.color.set(config.color);
    }
    if (config.rearWing !== undefined) {
      tuning.rearWing = !!config.rearWing;
      rearWingGroup.visible = tuning.rearWing;
    }
    if (config.fogLights !== undefined) {
      tuning.fogLights = !!config.fogLights;
      fogLightGroup.visible = tuning.fogLights;
      fogSpotLight.visible = tuning.fogLights;
    }
    chassis.position.y = tuning.rideHeight;
  }

  // Bụi đất
  const DUST_COUNT = 90;
  const dustGeo = new THREE.IcosahedronGeometry(0.22, 0);
  const dustMat = new THREE.MeshLambertMaterial({ color: 0xc9744d, flatShading: true });
  const dustMesh = new THREE.InstancedMesh(dustGeo, dustMat, DUST_COUNT);
  dustMesh.frustumCulled = false;
  scene.add(dustMesh);

  const dustPool = Array.from({ length: DUST_COUNT }, () => ({
    life: 0,
    maxLife: 0.6,
    pos: new THREE.Vector3(),
    vel: new THREE.Vector3(),
    scale: 0,
  }));
  let dustCursor = 0;

  function spawnDust(wx: number, wy: number, wz: number, vxBase: number, vzBase: number): void {
    const d = dustPool[dustCursor];
    dustCursor = (dustCursor + 1) % DUST_COUNT;
    d.life = d.maxLife = 0.45 + Math.random() * 0.25;
    d.pos.set(wx + (Math.random() - 0.5) * 0.25, wy + 0.1, wz + (Math.random() - 0.5) * 0.25);
    d.vel.set(
      vxBase * 0.25 + (Math.random() - 0.5) * 1.8,
      1.2 + Math.random() * 1.4,
      vzBase * 0.25 + (Math.random() - 0.5) * 1.8
    );
    d.scale = 0.7 + Math.random() * 0.6;
  }

  // Vệt bánh xe
  const SKID_COUNT = 220;
  const skidGeo = new THREE.BoxGeometry(0.32, 0.02, 0.85);
  const skidMat = new THREE.MeshLambertMaterial({ color: 0x3b1f14, flatShading: true });
  const skidMesh = new THREE.InstancedMesh(skidGeo, skidMat, SKID_COUNT);
  skidMesh.frustumCulled = false;
  scene.add(skidMesh);

  for (let i = 0; i < SKID_COUNT; i++) {
    dummy.scale.set(0, 0, 0);
    dummy.updateMatrix();
    skidMesh.setMatrixAt(i, dummy.matrix);
  }
  skidMesh.instanceMatrix.needsUpdate = true;

  let skidCursor = 0;
  let skidAccum = 0;

  function placeSkid(wx: number, wy: number, wz: number, yaw: number, pitch: number): void {
    dummy.position.set(wx, wy + 0.02, wz);
    dummy.rotation.order = 'YXZ';
    dummy.rotation.set(pitch, yaw, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    skidMesh.setMatrixAt(skidCursor, dummy.matrix);
    skidCursor = (skidCursor + 1) % SKID_COUNT;
    skidMesh.instanceMatrix.needsUpdate = true;
  }

  // Trạng thái vật lý xe
  let vx = 0;
  let vz = 0;
  let vy = 0;
  let wasAirborne = false;
  let yawRate = 0;
  let vibPhase = 0;
  let vibY = 0;
  let gear = 1;
  let rpm = 1000;
  let prevVFwd = 0;
  let shiftCooldown = 0;
  let joltPitch = 0;
  let joltRoll = 0;
  let joltY = 0;

  const state: CarState = {
    crashShake: 0,
  };

  function resetCar(uPos = 0): void {
    const cp = activeWorld.curve.getPointAt(uPos);
    const ct = activeWorld.curve.getTangentAt(uPos);
    car.position.set(cp.x, cp.y + 0.04, cp.z);
    car.rotation.set(-Math.asin(THREE.MathUtils.clamp(ct.y, -0.9, 0.9)), Math.atan2(ct.x, ct.z), 0);
    vx = 0;
    vz = 0;
    vy = 0;
    wasAirborne = false;
    yawRate = 0;
    vibY = 0;
    gear = 1;
    rpm = 1000;
    prevVFwd = 0;
    shiftCooldown = 0;
    state.crashShake = 0;
    joltPitch = 0;
    joltRoll = 0;
    joltY = 0;
    chassis.position.set(0, tuning.rideHeight, 0);
    chassis.rotation.set(0, 0, 0);
  }

  function setWorld(nextWorld: WorldInstance): void {
    activeWorld = nextWorld;
    for (let i = 0; i < SKID_COUNT; i++) {
      dummy.scale.set(0, 0, 0);
      dummy.updateMatrix();
      skidMesh.setMatrixAt(i, dummy.matrix);
    }
    skidMesh.instanceMatrix.needsUpdate = true;
    for (let i = 0; i < DUST_COUNT; i++) {
      dustPool[i].life = 0;
    }
  }

  resetCar(0);

  function teleportTo(spawn: SpawnTransform): void {
    if (!spawn) return;
    car.position.set(spawn.x, spawn.y + 0.04, spawn.z);
    car.rotation.set(spawn.pitch || 0, spawn.yaw || 0, 0);
    vx = 0;
    vz = 0;
    vy = 0;
    wasAirborne = false;
    yawRate = 0;
    vibY = 0;
    prevVFwd = 0;
    state.crashShake = 0;
    joltPitch = 0;
    joltRoll = 0;
    joltY = 0;
    chassis.position.set(0, tuning.rideHeight, 0);
    chassis.rotation.set(0, 0, 0);
  }

  function resolveObstacleCollisions(
    fx: number,
    fz: number,
    rx: number,
    rz: number,
    groundY: number,
    dt: number
  ): boolean {
    let inSoftFoliage = false;
    const { knockableProps, knockProp, obstacles } = activeWorld;

    for (let iter = 0; iter < 2; iter++) {
      const cx = car.position.x;
      const cz = car.position.z;

      if (iter === 0 && knockableProps.length) {
        for (let i = 0; i < knockableProps.length; i++) {
          const prop = knockableProps[i];
          if (prop.knocked) continue;
          const dx = prop.x - cx;
          const dz = prop.z - cz;
          if (dx * dx + dz * dz > 225) continue;
          const lx = dx * rx + dz * rz;
          const lz = dx * fx + dz * fz;
          const clampedX = THREE.MathUtils.clamp(lx, -CAR_HALF_W, CAR_HALF_W);
          const clampedZ = THREE.MathUtils.clamp(lz, -CAR_HALF_L, CAR_HALF_L);
          const penX = lx - clampedX;
          const penZ = lz - clampedZ;
          if (penX * penX + penZ * penZ < prop.r * prop.r) {
            if (knockProp) knockProp(prop, vx, vz);
            vx *= 0.93;
            vz *= 0.93;
            joltPitch -= 0.022;
            state.crashShake = Math.max(state.crashShake, 0.14);
            for (let p = 0; p < 2; p++) spawnDust(prop.x, groundY, prop.z, vx * 0.5, vz * 0.5);
          }
        }
      }

      for (let i = 0; i < obstacles.length; i++) {
        const obs = obstacles[i];
        const dx = obs.x - cx;
        const dz = obs.z - cz;
        if (dx * dx + dz * dz > 225) continue;
        const lx = dx * rx + dz * rz;
        const lz = dx * fx + dz * fz;
        const clampedX = THREE.MathUtils.clamp(lx, -CAR_HALF_W, CAR_HALF_W);
        const clampedZ = THREE.MathUtils.clamp(lz, -CAR_HALF_L, CAR_HALF_L);
        const penX = lx - clampedX;
        const penZ = lz - clampedZ;
        const distSq = penX * penX + penZ * penZ;

        if (iter === 0) {
          if (obs.type === 'bush') {
            if (distSq < obs.r * obs.r) inSoftFoliage = true;
            continue;
          }
          if (
            obs.type === 'tree' &&
            obs.foliageR !== undefined &&
            distSq < obs.foliageR * obs.foliageR &&
            distSq >= obs.r * obs.r
          ) {
            inSoftFoliage = true;
          }
        } else if (obs.type === 'bush') {
          continue;
        }

        if (distSq >= obs.r * obs.r) continue;

        let nlx = 0;
        let nlz = 0;
        let penetration = 0;
        if (distSq > 1e-6) {
          const dist = Math.sqrt(distSq);
          nlx = -penX / dist;
          nlz = -penZ / dist;
          penetration = obs.r - dist;
        } else {
          const overX = CAR_HALF_W - Math.abs(lx);
          const overZ = CAR_HALF_L - Math.abs(lz);
          if (overX < overZ) {
            nlx = lx >= 0 ? -1 : 1;
            penetration = obs.r + overX;
          } else {
            nlz = lz >= 0 ? -1 : 1;
            penetration = obs.r + overZ;
          }
        }

        const nx = nlx * rx + nlz * fx;
        const nz = nlx * rz + nlz * fz;
        car.position.x += nx * (penetration + 0.02);
        car.position.z += nz * (penetration + 0.02);

        const vn = vx * nx + vz * nz;
        if (vn < 0) {
          const impactSpeed = -vn;
          const align = Math.abs(nlz);
          const tx = -nz;
          const tz = nx;
          const vt = vx * tx + vz * tz;
          const bounce =
            obs.type === 'barrier'
              ? impactSpeed > 1.8
                ? Math.min(2.2, impactSpeed * 0.14)
                : 0
              : impactSpeed > 2.2
                ? Math.min(3.2, impactSpeed * (0.2 - align * 0.06))
                : 0;
          const tangentDamp = obs.type === 'barrier' ? 1 - (0.08 + 0.25 * align) : 1 - (0.3 + 0.45 * align);
          vx = nx * bounce + tx * (vt * tangentDamp);
          vz = nz * bounce + tz * (vt * tangentDamp);

          if (impactSpeed > 1.2) {
            const rpmDrop = THREE.MathUtils.clamp(impactSpeed / 12, 0.2, 0.88);
            rpm = Math.max(1000, rpm * (1 - rpmDrop));
            const shakeLvl = THREE.MathUtils.clamp(impactSpeed / 13, 0.15, 1.0);
            state.crashShake = Math.max(state.crashShake, shakeLvl);
            joltPitch += -nlz * 0.085 * shakeLvl;
            joltRoll += nlx * 0.085 * shakeLvl;
            joltY = -0.055 * shakeLvl;
            const hitX = obs.x + nx * obs.r;
            const hitZ = obs.z + nz * obs.r;
            for (let p = 0; p < 3; p++) spawnDust(hitX, groundY, hitZ, nx * 4, nz * 4);
          }
        }
      }
    }

    if (inSoftFoliage) {
      const foliageDrag = Math.exp(-1.8 * dt);
      vx *= foliageDrag;
      vz *= foliageDrag;
    }

    return inSoftFoliage;
  }

  function update(dt: number, controls: CarInputProvider): CarUpdateResult {
    const admin = typeof window !== 'undefined' && window.adminState?.isUnlocked ? window.adminState : null;
    const speedMult = admin ? THREE.MathUtils.clamp(Number(admin.speedMultiplier) || 1, 1, 5) : 1;
    const noclip = Boolean(admin?.noclip);
    const lowGrav = Boolean(admin?.lowGravity);
    // Super Steering: hệ số nhân góc đánh lái tối đa (1.0x - 2.5x)
    const steerMult = admin
      ? THREE.MathUtils.clamp(Number(admin.steerMultiplier) || 1, 1, 2.5)
      : 1;

    const centerSurf = activeWorld.getSurfaceInfo(car.position.x, car.position.z);
    const { throttle, brakeInput, handbrake } = controls.getInputs();
    const transMode = controls.getTransmissionMode ? controls.getTransmissionMode() : 'manual';

    if (shiftCooldown > 0) shiftCooldown = Math.max(0, shiftCooldown - dt);

    const isBrakingLight = brakeInput > 0 || handbrake;
    tailLightMat.emissiveIntensity = isBrakingLight ? 2.4 : 0.18;
    tailLightMat.color.setHex(isBrakingLight ? 0xff2a00 : 0x8e0000);

    let yaw = car.rotation.y;
    let fx = Math.sin(yaw);
    let fz = Math.cos(yaw);
    let rx = -fz;
    let rz = fx;
    const vFwd0 = vx * fx + vz * fz;
    const vLat0 = vx * rx + vz * rz;

    const hF0 = activeWorld.getSurfaceInfo(car.position.x + fx * 1.3, car.position.z + fz * 1.3).y;
    const hR0 = activeWorld.getSurfaceInfo(car.position.x - fx * 1.3, car.position.z - fz * 1.3).y;
    const hL0 = activeWorld.getSurfaceInfo(car.position.x - rx * 1.0, car.position.z - rz * 1.0).y;
    const hRight0 = activeWorld.getSurfaceInfo(car.position.x + rx * 1.0, car.position.z + rz * 1.0).y;

    const dF = (hF0 - hR0) / 2.6;
    const dR = (hRight0 - hL0) / 2.0;
    const ny = 1 / Math.sqrt(1 + dF * dF + dR * dR);
    const slopeDeg = THREE.MathUtils.radToDeg(Math.atan(Math.hypot(dF, dR)));
    const isTooSteep = !noclip && slopeDeg > MAX_CLIMB_DEG;
    const steepSlip = isTooSteep
      ? THREE.MathUtils.clamp((slopeDeg - MAX_CLIMB_DEG) / 7, 0.25, 1.0)
      : 0;

    const isDrifting =
      Math.abs(vLat0) > 2.2 ||
      (handbrake && Math.abs(vFwd0) > 4.5 && Math.abs(controls.getSteerOffset()) > 15);

    controls.updateSteer(dt, vx, vz, isDrifting);
    const steerNorm = controls.getNormalizedSteer();
    const maxSteerAngle = (0.56 * steerMult) / (1 + Math.abs(vFwd0) * 0.036);
    const steerAngle = steerNorm * maxSteerAngle;
    const speedTurnScale = THREE.MathUtils.clamp(Math.hypot(vx, vz) / 3.2, 0, 1);
    const dirSign = vFwd0 >= -0.15 ? 1 : -1;
    const driftTurnBoost = handbrake ? 1.55 : isDrifting ? 1.18 : 1.0;
    const targetYawRate =
      -steerAngle * 3.1 * speedTurnScale * dirSign * driftTurnBoost * (1 - steepSlip * 0.6);

    yawRate += (targetYawRate - yawRate) * Math.min(1, dt * (handbrake ? 7.5 : 11));
    car.rotation.y += yawRate * dt;

    yaw = car.rotation.y;
    fx = Math.sin(yaw);
    fz = Math.cos(yaw);
    rx = -fz;
    rz = fx;
    let vFwd = vx * fx + vz * fz;
    let vLat = vx * rx + vz * rz;

    if (transMode === 'auto') {
      if (gear === 0) {
        if (throttle > 0 || vFwd > 0.4) {
          gear = 1;
          shiftCooldown = 0.2;
        } else if (brakeInput > 0 && Math.abs(vFwd) <= 0.45) {
          gear = -1;
          shiftCooldown = 0.2;
        }
      } else if (gear === -1) {
        if ((throttle > 0 && vFwd >= -0.5) || vFwd > 0.6) {
          gear = 1;
          shiftCooldown = 0.22;
        }
      } else if (gear >= 1) {
        if (brakeInput > 0 && throttle === 0 && vFwd <= 0.35) {
          gear = -1;
          shiftCooldown = 0.25;
        } else {
          const curMaxSpeed = GEARS[gear].maxSpeed * tuning.gearRatio * speedMult;
          const curWheelRpm = (Math.max(0, vFwd) / curMaxSpeed) * 8000;
          const accelRate = (vFwd - prevVFwd) / Math.max(dt, 0.001);
          if (
            gear < 6 &&
            shiftCooldown <= 0 &&
            throttle > 0 &&
            accelRate > -0.2 &&
            !handbrake &&
            !isTooSteep &&
            curWheelRpm >= 7250 &&
            rpm >= 7050
          ) {
            gear += 1;
            shiftCooldown = 0.25;
          } else if (
            gear > 1 &&
            shiftCooldown <= 0 &&
            (curWheelRpm < 2600 || (curWheelRpm < 3000 && rpm < 3050))
          ) {
            gear -= 1;
            shiftCooldown = brakeInput > 0 ? 0.14 : 0.24;
          }
        }
      }
    }

    const gInfo = GEARS[gear];
    const effMaxSpeed = gear === 0 ? 0 : gInfo.maxSpeed * tuning.gearRatio * speedMult;
    const effAccel = (gInfo.accel / tuning.gearRatio) * tuning.enginePower * speedMult;

    let rawMechanicalRpm = 1000;
    if (gear >= 1) {
      const wheelRpm = (Math.max(0, vFwd) / effMaxSpeed) * 8000;
      const launchMaxV = gear === 1 ? 6.0 : Math.min(effMaxSpeed * 0.42, 6.5 + gear * 1.8);
      const slipPeak = gear === 1 ? 2200 : 1850 + Math.min(gear - 2, 4) * 120;
      const slipFactor =
        vFwd < launchMaxV && throttle > 0
          ? 1 - THREE.MathUtils.clamp(Math.max(0, vFwd) / launchMaxV, 0, 1)
          : 0;
      const clutchSlipRpm = 1000 + slipFactor * slipPeak * throttle;
      rawMechanicalRpm = THREE.MathUtils.clamp(Math.max(1000, wheelRpm, clutchSlipRpm), 1000, 8000);
    } else if (gear === -1) {
      rawMechanicalRpm = THREE.MathUtils.clamp(
        Math.max(1000, (Math.max(0, -vFwd) / effMaxSpeed) * 8000),
        1000,
        8000
      );
    } else {
      rawMechanicalRpm = throttle > 0 ? 7700 : 1000;
    }
    rpm += (rawMechanicalRpm - rpm) * Math.min(1, dt * 14);

    const slopeClimbTraction =
      isTooSteep && dF > 0.15 ? Math.max(0.05, 1 - steepSlip * 0.95) : isTooSteep ? 0.35 : 1.0;
    const brakeGrip = isTooSteep ? 1 - steepSlip * 0.78 : 1.0;

    if (gear >= 1) {
      if (throttle > 0 && vFwd < effMaxSpeed) {
        const torqueEff = getEngineTorqueFactor(rpm, gear, vFwd);
        const capFade = THREE.MathUtils.clamp((effMaxSpeed - vFwd) / 1.5, 0, 1);
        let driveAccel = effAccel * torqueEff;

        if (gear >= 3 && vFwd < 12.0) {
          const launchBlend = Math.pow(
            1 - THREE.MathUtils.clamp(Math.max(0, vFwd) / 12.0, 0, 1),
            1.35
          );
          const minCrawlAccel = (14.0 - (gear - 3) * 1.1) * tuning.enginePower;
          driveAccel = Math.max(driveAccel, THREE.MathUtils.lerp(driveAccel, minCrawlAccel, launchBlend));
        }
        vFwd += driveAccel * capFade * slopeClimbTraction * throttle * dt;
      }
      if (vFwd > effMaxSpeed) {
        vFwd -= Math.min(vFwd - effMaxSpeed, 14 * dt);
      }
      if (brakeInput > 0) {
        if (vFwd > 0.1) vFwd = Math.max(0, vFwd - 35 * brakeGrip * brakeInput * dt);
        else vFwd = Math.min(0, vFwd + 22 * brakeGrip * brakeInput * dt);
      }
      if (!throttle && !brakeInput) {
        vFwd -= Math.sign(vFwd) * Math.min(Math.abs(vFwd), 2.8 * brakeGrip * dt);
      }
    } else if (gear === -1) {
      if (brakeInput > 0) {
        if (vFwd > 0.15) vFwd = Math.max(0, vFwd - 35 * brakeGrip * brakeInput * dt);
        else if (vFwd > -effMaxSpeed) {
          const revTraction =
            isTooSteep && dF < -0.15
              ? Math.max(0.05, 1 - steepSlip * 0.95)
              : isTooSteep
                ? 0.35
                : 1.0;
          vFwd = Math.max(-effMaxSpeed, vFwd - effAccel * revTraction * brakeInput * dt);
        }
      }
      if (throttle > 0 && vFwd < -0.1) {
        vFwd = Math.min(0, vFwd + 32 * brakeGrip * throttle * dt);
      }
      if (!throttle && !brakeInput) {
        vFwd -= Math.sign(vFwd) * Math.min(Math.abs(vFwd), 2.8 * brakeGrip * dt);
      }
    } else {
      if (brakeInput > 0) vFwd -= Math.sign(vFwd) * Math.min(Math.abs(vFwd), 30 * brakeGrip * dt);
    }

    if (handbrake) {
      vFwd -= Math.sign(vFwd) * Math.min(Math.abs(vFwd), 10 * brakeGrip * dt);
    }

    const slopeGravity = lowGrav ? GRAVITY_SLOPE * 0.25 : GRAVITY_SLOPE;
    const gFwd = wasAirborne ? 0 : -slopeGravity * dF * ny;
    vFwd += gFwd * dt;

    const offroadDrag = 1.2 + 4.2 * Math.min(1, Math.abs(vFwd) / 8);
    const baseRolling = wasAirborne
      ? 0.08
      : centerSurf.drag !== undefined
        ? centerSurf.drag
        : centerSurf.surface === 'Ngoài đường'
          ? isTooSteep
            ? 1.2
            : offroadDrag
          : 0.7;
    const rollingDrag = baseRolling + (0.0014 * vFwd * Math.abs(vFwd)) / speedMult;
    vFwd -= Math.sign(vFwd) * Math.min(Math.abs(vFwd), rollingDrag * dt);

    if (!wasAirborne && (isTooSteep || slopeDeg > 18 || Math.abs(vFwd) > 0.5 || handbrake)) {
      vLat += -slopeGravity * dR * ny * dt;
    }

    const surfaceGrip = centerSurf.grip ?? 1.0;
    let latGrip = (centerSurf.surface === 'Ngoài đường' ? 5.2 : 8.8) * surfaceGrip * tuning.tireGrip;
    if (tuning.rearWing) {
      latGrip += Math.min(2.4, Math.abs(vFwd) * 0.055);
    }
    if (handbrake) latGrip = 1.65 * Math.min(1.0, tuning.tireGrip);
    if (isTooSteep) latGrip *= 1 - steepSlip * 0.78;
    // Bù lực bám ngang theo hệ số góc lái để xe bẻ gắt không bị văng đuôi (giữ nguyên khi phanh tay drift)
    if (steerMult > 1 && !handbrake) latGrip *= 1 + (steerMult - 1) * 1.2;
    if (wasAirborne) latGrip = 0.25;
    vLat *= Math.exp(-latGrip * dt);

    vx = fx * vFwd + rx * vLat;
    vz = fz * vFwd + rz * vLat;

    const cosPitch = Math.cos(car.rotation.x);
    car.position.x += vx * cosPitch * dt;
    car.position.z += vz * cosPitch * dt;

    const inFoliage = noclip ? false : resolveObstacleCollisions(fx, fz, rx, rz, centerSurf.y, dt);
    if (activeWorld.updateKnockableProps) activeWorld.updateKnockableProps(dt);

    vFwd = vx * fx + vz * fz;
    vLat = vx * rx + vz * rz;
    prevVFwd = vFwd;

    const hF = activeWorld.getSurfaceInfo(car.position.x + fx * 1.3, car.position.z + fz * 1.3).y;
    const hR = activeWorld.getSurfaceInfo(car.position.x - fx * 1.3, car.position.z - fz * 1.3).y;
    const hLeft = activeWorld.getSurfaceInfo(car.position.x - rx * 1.0, car.position.z - rz * 1.0).y;
    const hRight = activeWorld.getSurfaceInfo(car.position.x + rx * 1.0, car.position.z + rz * 1.0).y;
    const targetY = (hF + hR + hLeft + hRight) * 0.25;
    const targetPitch = -Math.atan2(hF - hR, 2.6);
    const targetRoll = Math.atan2(hLeft - hRight, 2.0);

    const gravityY = lowGrav ? 5.2 : 22.0;
    const slopeVy = vFwd * Math.sin(-targetPitch);

    if (lowGrav) {
      if (!wasAirborne) {
        vy = Math.max(vy, slopeVy);
      }
      vy -= gravityY * dt;
      car.position.y += vy * dt;
      if (car.position.y <= targetY + 0.02) {
        if (wasAirborne && vy < -3.0) {
          joltY = Math.max(-0.18, vy * 0.015);
        }
        car.position.y = targetY;
        vy = Math.max(0, slopeVy);
        wasAirborne = false;
      } else {
        wasAirborne = true;
      }
    } else if (wasAirborne) {
      vy -= gravityY * dt;
      car.position.y += vy * dt;
      if (car.position.y <= targetY + 0.02) {
        car.position.y = targetY;
        vy = 0;
        wasAirborne = false;
      }
    } else {
      car.position.y += (targetY - car.position.y) * Math.min(1, dt * 24);
      vy = 0;
    }

    if (wasAirborne) {
      const airPitch = THREE.MathUtils.clamp(-vy * 0.035, -0.32, 0.32);
      car.rotation.x += (airPitch - car.rotation.x) * Math.min(1, dt * 4);
      car.rotation.z += (0 - car.rotation.z) * Math.min(1, dt * 4);
    } else {
      car.rotation.x += (targetPitch - car.rotation.x) * Math.min(1, dt * 16);
      car.rotation.z += (targetRoll - car.rotation.z) * Math.min(1, dt * 16);
    }

    const speedRatio = Math.min(1, Math.hypot(vx, vz) / 35);
    const vibAmp = centerSurf.rough * speedRatio;
    const suspInv = 1 / tuning.suspensionStiffness;
    const suspDamp = 10 + tuning.suspensionStiffness * 5;
    if (vibAmp > 0.01 && Math.hypot(vx, vz) > 0.5) {
      vibPhase += dt * (18 + Math.hypot(vx, vz) * 1.7);
      vibY = Math.sin(vibPhase) * 0.045 * vibAmp * suspInv;
      chassis.rotation.z = Math.sin(vibPhase * 0.73) * 0.03 * vibAmp * suspInv;
      chassis.rotation.x = Math.cos(vibPhase * 0.57) * 0.02 * vibAmp * suspInv;
    } else {
      vibY *= Math.exp(-dt * suspDamp);
      chassis.rotation.z *= Math.exp(-dt * suspDamp);
      chassis.rotation.x *= Math.exp(-dt * suspDamp);
    }

    chassis.rotation.z += THREE.MathUtils.clamp(vLat * 0.012 * suspInv, -0.075, 0.075) * dt * 10;
    chassis.position.y = tuning.rideHeight + vibY + joltY;
    chassis.rotation.x += joltPitch;
    chassis.rotation.z += joltRoll;
    joltY *= Math.exp(-dt * 14);
    joltPitch *= Math.exp(-dt * 12);
    joltRoll *= Math.exp(-dt * 12);

    wheels.forEach((w) => {
      if (w.front || !handbrake) w.wheel.rotation.x += vFwd * dt * 2.5;
      if (w.front) w.pivot.rotation.y = -steerAngle * 1.1;
    });

    steeringWheel.rotation.z = steerNorm * (Math.PI * 1.15);

    const driftingNow =
      Math.abs(vLat) > 2.0 ||
      (handbrake && Math.abs(vFwd) > 4.0) ||
      (isTooSteep && Math.hypot(vx, vz) > 1.5);

    if (
      !wasAirborne &&
      (driftingNow ||
        (Math.abs(vFwd) > 10 && centerSurf.rough > 0.25) ||
        (inFoliage && Math.hypot(vx, vz) > 3))
    ) {
      const rlx = car.position.x - fx * 1.3 - rx * 1.05;
      const rlz = car.position.z - fz * 1.3 - rz * 1.05;
      const rrx = car.position.x - fx * 1.3 + rx * 1.05;
      const rrz = car.position.z - fz * 1.3 + rz * 1.05;
      spawnDust(rlx, hR, rlz, vx, vz);
      spawnDust(rrx, hR, rrz, vx, vz);
      skidAccum += Math.hypot(vx, vz) * dt;
      if (driftingNow && skidAccum > 0.65 && centerSurf.surface !== 'Ngoài đường') {
        skidAccum = 0;
        const moveYaw = Math.atan2(vx, vz);
        placeSkid(rlx, hLeft * 0.5 + hR * 0.5, rlz, moveYaw, targetPitch);
        placeSkid(rrx, hRight * 0.5 + hR * 0.5, rrz, moveYaw, targetPitch);
      }
    }

    for (let i = 0; i < DUST_COUNT; i++) {
      const d = dustPool[i];
      if (d.life > 0) {
        d.life -= dt;
        d.pos.addScaledVector(d.vel, dt);
        d.vel.y -= 1.5 * dt;
        const s = d.scale * Math.max(0, d.life / d.maxLife);
        dummy.position.copy(d.pos);
        dummy.rotation.set(d.life * 3, d.life * 2, 0);
        dummy.scale.setScalar(s);
      } else {
        dummy.scale.setScalar(0);
      }
      dummy.updateMatrix();
      dustMesh.setMatrixAt(i, dummy.matrix);
    }
    dustMesh.instanceMatrix.needsUpdate = true;

    const totalSpeedAfter = Math.hypot(vx, vz);
    const slipRad = Math.atan2(Math.abs(vLat), Math.max(0.5, Math.abs(vFwd)));
    const slipDeg = THREE.MathUtils.radToDeg(slipRad);
    const isDriftingFinal =
      totalSpeedAfter > 4.2 &&
      (handbrake || Math.abs(vLat) > 1.85 || slipDeg > 12.5);

    let surfaceText = centerSurf.surface;
    let surfaceWarn = false;
    if (wasAirborne) {
      surfaceText = 'Đang bay trên không';
    } else if (isTooSteep) {
      surfaceText = `Dốc ${Math.round(slopeDeg)}° (Trượt!)`;
      surfaceWarn = true;
    } else if (inFoliage) {
      surfaceText = 'Xuyên tán lá / Bụi cây';
    } else if (isDriftingFinal || isDrifting) {
      surfaceText = 'Trượt (Drift)';
    }

    return {
      speedKmh: Math.abs(Math.round(vFwd * 3.6)),
      surfaceText,
      surfaceWarn,
      gear,
      gearLabel: gInfo.label,
      rpmInt: Math.round(rpm),
      steerNorm,
      isDrifting: isDriftingFinal,
    };
  }

  function getMotion(): CarMotion {
    const yaw = car.rotation.y;
    return {
      x: car.position.x,
      z: car.position.z,
      yaw,
      vFwd: vx * Math.sin(yaw) + vz * Math.cos(yaw),
      speed: Math.hypot(vx, vz),
    };
  }

  function boostSpeed(kmh = 80): void {
    const dv = Math.max(0, Number(kmh) || 0) / 3.6;
    if (dv <= 0) return;
    const yaw = car.rotation.y;
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    vx += fx * dv;
    vz += fz * dv;
    const vF = vx * fx + vz * fz;
    prevVFwd = vF;

    // Chọn số phù hợp với tốc độ mới để xe không bị hãm lại ngay vì vượt tốc độ tối đa của số hiện tại
    const adminNow = typeof window !== 'undefined' && window.adminState?.isUnlocked ? window.adminState : null;
    const speedMult = adminNow ? THREE.MathUtils.clamp(Number(adminNow.speedMultiplier) || 1, 1, 5) : 1;
    let needed = 6;
    for (let g = 1; g <= 6; g += 1) {
      if (vF <= GEARS[g].maxSpeed * tuning.gearRatio * speedMult * 0.92) {
        needed = g;
        break;
      }
    }
    gear = gear >= 1 ? Math.max(gear, needed) : needed;
    shiftCooldown = 0.3;
  }

  function dispose(): void {
    scene.remove(car, dustMesh, skidMesh);
    dustGeo.dispose();
    dustMat.dispose();
    skidGeo.dispose();
    skidMat.dispose();
    car.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        const m = child as THREE.Mesh;
        m.geometry?.dispose();
        if (Array.isArray(m.material)) {
          m.material.forEach((mat) => mat.dispose());
        } else {
          m.material?.dispose();
        }
      }
    });
  }

  return {
    car,
    state,
    setWorld,
    applyTuning,
    getTuning: () => ({ ...tuning }),
    resetCar,
    teleportTo,
    shiftUp: () => {
      gear = Math.min(6, gear + 1);
    },
    shiftDown: () => {
      gear = Math.max(-1, gear - 1);
    },
    getNetworkState: () => ({
      x: car.position.x,
      y: car.position.y,
      z: car.position.z,
      rx: car.rotation.x,
      ry: car.rotation.y,
      rz: car.rotation.z,
      gear,
      speed: Math.hypot(vx, vz),
      carConfig: { ...tuning },
    }),
    getMotion,
    boostSpeed,
    update,
    dispose,
  };
}
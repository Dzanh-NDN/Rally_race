import * as THREE from 'three';
import { CarTuningConfig } from '../types/game.types';
import { DEFAULT_TUNING, normalizeCarTuningConfig } from '../services/storageService';
import { SurfaceInfo, SpawnTransform, WorldInstance, getCarLightingProfile } from './WorldBuilder';
import { disposeObject3D } from './disposeObject3D';

const GRAVITY_SLOPE = 14.5;
const MAX_CLIMB_DEG = 35;
const BASE_TIRE_RADIUS = 0.4;
const BASE_HALF_TIRE_W = 0.17;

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
  camberGroup: THREE.Group;
  brakeGroup: THREE.Group;
  wheel: THREE.Group;
  rimSportGroup: THREE.Group;
  rimTurbofanGroup: THREE.Group;
  rimDeepDishGroup: THREE.Group;
  front: boolean;
  sideSign: number;
}

export interface ExhaustTipAnchor {
  localPos: THREE.Vector3;
  localDir: THREE.Vector3;
}

export interface ExhaustFlameUnit {
  group: THREE.Group;
  outerCone: THREE.Mesh;
  innerCone: THREE.Mesh;
  glowMesh: THREE.Mesh;
  outerMat: THREE.MeshBasicMaterial;
  innerMat: THREE.MeshBasicMaterial;
  glowMat: THREE.MeshBasicMaterial;
}

export interface CarMeshParts {
  car: THREE.Group;
  chassis: THREE.Group;
  midGroup: THREE.Group;
  frontGroup: THREE.Group;
  rearGroup: THREE.Group;
  rearGlassMesh: THREE.Mesh;
  cPillarL: THREE.Mesh;
  cPillarR: THREE.Mesh;
  wheels: WheelAssembly[];
  steeringWheel: THREE.Group;
  paintMat: THREE.MeshLambertMaterial;
  secondaryMat: THREE.MeshLambertMaterial;
  headLightMat: THREE.MeshStandardMaterial;
  tailLightMat: THREE.MeshStandardMaterial;
  isLocalCar: boolean;
  headSpotLight: THREE.SpotLight;
  headSpotTarget: THREE.Object3D;
  headFillLight: THREE.PointLight;
  brakePointLight: THREE.PointLight;
  headlightBeamsGroup: THREE.Group;
  headlightBeamL: THREE.Mesh;
  headlightBeamR: THREE.Mesh;
  rearWingGroup: THREE.Group;
  wingBladeGroup: THREE.Group;
  wingEndPlateL: THREE.Mesh;
  wingEndPlateR: THREE.Mesh;
  wingPylonL: THREE.Mesh;
  wingPylonR: THREE.Mesh;
  frontBumperStockGroup: THREE.Group;
  frontBumperSplitterGroup: THREE.Group;
  frontBumperRallyGroup: THREE.Group;
  hoodStockGroup: THREE.Group;
  hoodTurboScoopGroup: THREE.Group;
  hoodExposedEngineGroup: THREE.Group;
  fenderFlareMeshes: THREE.Object3D[];
  exhaustRootGroup: THREE.Group;
  exhaustStockGroup: THREE.Group;
  exhaustDualTitanGroup: THREE.Group;
  exhaustJdmBlastGroup: THREE.Group;
  exhaustSideExitGroup: THREE.Group;
  exhaustFlameGroup: THREE.Group;
  exhaustFlameUnits: ExhaustFlameUnit[];
  exhaustTips: ExhaustTipAnchor[];
  activeTipCount: number;
  backfireTimer: number;
  backfireDuration: number;
  backfireStrength: number;
  fogLightGroup: THREE.Group;
  fogSpotLight: THREE.SpotLight;
  baseChassisY: number;
  wheelRadius: number;
  frontAxleZ: number;
  rearAxleZ: number;
  trackHalfW: number;
  bodyHalfW: number;
  bodyHalfL: number;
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
  steer: number;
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
  setDynamicLightsEnabled: (enabled: boolean) => void;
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

export function getWheelRadius(wheelSize = 0.5): number {
  const clamped = THREE.MathUtils.clamp(Number(wheelSize ?? 0.5), 0, 1);
  const wheelScale = THREE.MathUtils.lerp(0.72, 1.32, clamped);
  return BASE_TIRE_RADIUS * wheelScale;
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

const EXHAUST_AXIS_Z = new THREE.Vector3(0, 0, 1);

function createHeadlightBeamTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 16;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    // Ở CylinderGeometry, y=0 (v=1) nằm tại đầu đèn pha, y=height (v=0) mờ dần về 0 ở cuối chùm tia 9m
    const grad = ctx.createLinearGradient(0, 0, 0, canvas.height);
    grad.addColorStop(0.0, '#ffffff');
    grad.addColorStop(0.25, '#cccccc');
    grad.addColorStop(0.7, '#555555');
    grad.addColorStop(1.0, '#000000');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

export function triggerCarBackfire(meshParts: CarMeshParts, strength = 1.0): void {
  meshParts.backfireDuration = 0.22;
  meshParts.backfireTimer = 0.22;
  meshParts.backfireStrength = THREE.MathUtils.clamp(strength, 0.65, 1.5);
}

export function updateCarBackfire(meshParts: CarMeshParts, dt: number): void {
  if (meshParts.backfireTimer <= 0) {
    if (meshParts.exhaustFlameGroup.visible) {
      meshParts.exhaustFlameGroup.visible = false;
    }
    return;
  }

  meshParts.backfireTimer = Math.max(0, meshParts.backfireTimer - dt);
  if (meshParts.backfireTimer <= 0) {
    meshParts.exhaustFlameGroup.visible = false;
    return;
  }

  meshParts.exhaustFlameGroup.visible = true;
  const progress = 1 - meshParts.backfireTimer / Math.max(0.05, meshParts.backfireDuration);
  const envelope = Math.sin(Math.min(1, progress) * Math.PI);
  const flicker =
    0.78 +
    0.26 * Math.sin(meshParts.backfireTimer * 155) +
    0.14 * Math.cos(meshParts.backfireTimer * 240);
  const s = Math.max(0.15, envelope * flicker * meshParts.backfireStrength);

  for (let i = 0; i < meshParts.exhaustFlameUnits.length; i++) {
    const unit = meshParts.exhaustFlameUnits[i];
    const active = i < meshParts.activeTipCount;
    unit.group.visible = active;
    if (!active) continue;

    unit.outerCone.scale.set(0.8 + s * 0.35, 0.8 + s * 0.35, 0.55 + s * 1.15);
    unit.innerCone.scale.set(0.75 + s * 0.28, 0.75 + s * 0.28, 0.45 + s * 1.05);
    unit.glowMesh.scale.setScalar(0.7 + s * 0.5);
    unit.outerMat.opacity = THREE.MathUtils.clamp(envelope * 0.92, 0, 1);
    unit.innerMat.opacity = THREE.MathUtils.clamp(envelope * 0.96, 0, 1);
    unit.glowMat.opacity = THREE.MathUtils.clamp(envelope * 0.85, 0, 1);
  }
}

export function applyCarMorph(
  meshParts: CarMeshParts,
  rawConfig?: Partial<CarTuningConfig>
): void {
  const cfg = normalizeCarTuningConfig(rawConfig);

  meshParts.paintMat.color.set(cfg.primaryColor);
  meshParts.secondaryMat.color.set(cfg.secondaryColor);

  const hoodScaleZ = THREE.MathUtils.lerp(0.64, 1.4, cfg.hoodLength);
  const rearScaleZ = THREE.MathUtils.lerp(0.62, 1.42, cfg.rearLength);
  const widthScale = THREE.MathUtils.lerp(0.84, 1.26, cfg.bodyWidth);
  const wheelScale = THREE.MathUtils.lerp(0.72, 1.32, cfg.wheelSize);
  const wheelWidthScale = THREE.MathUtils.lerp(0.82, 1.28, cfg.wheelSize);
  const camberRad = THREE.MathUtils.lerp(0, THREE.MathUtils.degToRad(15), cfg.wheelCamber);

  const wheelRadius = BASE_TIRE_RADIUS * wheelScale;
  const halfTireW = BASE_HALF_TIRE_W * wheelWidthScale;
  const wheelCenterY = wheelRadius * Math.cos(camberRad) + halfTireW * Math.sin(camberRad);
  const chassisBaseY =
    THREE.MathUtils.lerp(-0.24, 0.24, cfg.rideHeight) +
    Math.max(0, (wheelRadius - BASE_TIRE_RADIUS) * 0.42);

  meshParts.midGroup.scale.set(widthScale, 1, 1);
  meshParts.frontGroup.scale.set(widthScale, 1, hoodScaleZ);
  meshParts.rearGroup.scale.set(widthScale, 1, rearScaleZ);

  // Kính hậu và cột C chuyển đổi mượt từ hatchback (rearLength=0) sang coupe (rearLength=1)
  const zRoof = -0.96;
  const yRoof = 1.5;
  const zDeck = THREE.MathUtils.lerp(-1.42, -1.98, cfg.rearLength);
  const yDeck = 1.07;
  const dz = zRoof - zDeck;
  const dy = yRoof - yDeck;
  const rearLen = Math.hypot(dz, dy);
  const rearAngle = Math.atan2(dz, dy);
  const midZ = (zRoof + zDeck) * 0.5;
  const midY = (yRoof + yDeck) * 0.5;

  meshParts.rearGlassMesh.position.set(0, midY, midZ);
  meshParts.rearGlassMesh.rotation.x = rearAngle;
  meshParts.rearGlassMesh.scale.set(widthScale, rearLen, 1);

  const pillarX = 0.66 * widthScale;
  [meshParts.cPillarL, meshParts.cPillarR].forEach((pillar, idx) => {
    pillar.position.set(idx === 0 ? -pillarX : pillarX, midY, midZ);
    pillar.rotation.x = rearAngle;
    pillar.scale.set(widthScale, rearLen, 1);
  });

  // Cánh gió sau: 0 = ẩn, 0.05 -> 1.0 = hiện và tăng dần kích thước
  const showSpoiler = cfg.spoilerSize >= 0.03;
  meshParts.rearWingGroup.visible = showSpoiler;
  if (showSpoiler) {
    const t = THREE.MathUtils.clamp((cfg.spoilerSize - 0.05) / 0.95, 0, 1);
    const wingSpan = THREE.MathUtils.lerp(0.62, 1.32, t) * widthScale;
    const wingHeight = THREE.MathUtils.lerp(0.18, 0.6, t);
    const wingChord = THREE.MathUtils.lerp(0.65, 1.48, t);
    const plateScaleY = THREE.MathUtils.lerp(0.45, 1.45, t);
    const wingZ = -0.82 - 1.0 * rearScaleZ;

    meshParts.rearWingGroup.position.set(0, 1.06, wingZ);
    meshParts.wingBladeGroup.position.set(0, wingHeight, -0.05 * wingChord);
    meshParts.wingBladeGroup.scale.set(wingSpan, 1, wingChord);

    const endX = 0.84 * wingSpan;
    meshParts.wingEndPlateL.position.set(-endX, wingHeight, -0.05 * wingChord);
    meshParts.wingEndPlateL.scale.set(1, plateScaleY, wingChord);
    meshParts.wingEndPlateR.position.set(endX, wingHeight, -0.05 * wingChord);
    meshParts.wingEndPlateR.scale.set(1, plateScaleY, wingChord);

    const pylonX = 0.42 * wingSpan;
    const pylonLen = Math.max(0.12, wingHeight + 0.06);
    meshParts.wingPylonL.position.set(-pylonX, wingHeight * 0.5, 0.02);
    meshParts.wingPylonL.scale.set(1, pylonLen, wingChord * 0.85);
    meshParts.wingPylonR.position.set(pylonX, wingHeight * 0.5, 0.02);
    meshParts.wingPylonR.scale.set(1, pylonLen, wingChord * 0.85);
  }

  // Cản trước, Nắp capo & Ốp vè Widebody
  meshParts.frontBumperStockGroup.visible = cfg.frontBumper === 'stock';
  meshParts.frontBumperSplitterGroup.visible = cfg.frontBumper === 'splitter_canards';
  meshParts.frontBumperRallyGroup.visible = cfg.frontBumper === 'rally_guard';

  meshParts.hoodStockGroup.visible = cfg.hoodStyle === 'stock';
  meshParts.hoodTurboScoopGroup.visible = cfg.hoodStyle === 'turbo_scoop';
  meshParts.hoodExposedEngineGroup.visible = cfg.hoodStyle === 'exposed_engine';

  for (let i = 0; i < meshParts.fenderFlareMeshes.length; i++) {
    meshParts.fenderFlareMeshes[i].visible = cfg.fenderFlares;
  }

  // Đèn pha sương mù Rally (hiện thêm khi chọn cản Rally Guard)
  meshParts.fogLightGroup.visible = Boolean(cfg.fogLights) || cfg.frontBumper === 'rally_guard';
  meshParts.fogSpotLight.visible = meshParts.isLocalCar && Boolean(cfg.fogLights);

  // Định vị đèn pha trước, target chiếu xa (25-30m) & 2 chùm tia volumetric theo kích thước thân/mũi xe
  const frontBumperZ = 0.82 + 1.24 * hoodScaleZ;
  const headlightZ = 0.82 + 1.18 * hoodScaleZ;
  const headlightX = 0.64 * widthScale;
  meshParts.headSpotLight.position.set(0, 0.92, frontBumperZ + 0.04);
  meshParts.headSpotTarget.position.set(0, -0.8, frontBumperZ + 28);
  meshParts.headFillLight.position.set(0, 0.84, frontBumperZ + 0.85);
  meshParts.headlightBeamL.position.set(-headlightX, 0.76, headlightZ);
  meshParts.headlightBeamR.position.set(headlightX, 0.76, headlightZ);

  // Định vị 4 bánh xe khớp với mũi xe, đuôi xe, độ rộng, kích thước bánh và camber (luôn chạm y = 0)
  const frontAxleZ = 0.82 + 0.48 * hoodScaleZ;
  const rearAxleZ = -0.82 - 0.48 * rearScaleZ;
  const trackHalfW =
    THREE.MathUtils.lerp(0.84, 1.28, cfg.bodyWidth) +
    (wheelWidthScale - 1) * 0.1 +
    Math.sin(camberRad) * 0.1 +
    (cfg.fenderFlares ? 0.05 : 0);

  meshParts.wheels.forEach((w) => {
    const wz = w.front ? frontAxleZ : rearAxleZ;
    const wx = w.sideSign * trackHalfW;
    w.pivot.position.set(wx, wheelCenterY, wz);
    w.camberGroup.rotation.z = w.sideSign * camberRad;
    w.brakeGroup.scale.set(wheelWidthScale, wheelScale, wheelScale);
    w.wheel.scale.set(wheelWidthScale, wheelScale, wheelScale);
    w.rimSportGroup.visible = cfg.rimStyle === 'sport_5spoke';
    w.rimTurbofanGroup.visible = cfg.rimStyle === 'rally_turbofan';
    w.rimDeepDishGroup.visible = cfg.rimStyle === 'deep_dish';
  });

  // Định vị 4 kiểu ống xả (không bị méo khi kéo dài đuôi/rộng thân) & đồng bộ tọa độ tia lửa
  const rearBumperZ = -0.82 - 1.24 * rearScaleZ;
  meshParts.brakePointLight.position.set(0, 0.74, rearBumperZ - 0.35);
  meshParts.exhaustStockGroup.visible = cfg.exhaustType === 'stock';
  meshParts.exhaustDualTitanGroup.visible = cfg.exhaustType === 'dual_titanium';
  meshParts.exhaustJdmBlastGroup.visible = cfg.exhaustType === 'jdm_blast';
  meshParts.exhaustSideExitGroup.visible = cfg.exhaustType === 'side_exit';

  if (cfg.exhaustType === 'stock') {
    const px = -0.44 * widthScale;
    meshParts.exhaustStockGroup.position.set(px, 0.37, rearBumperZ);
    meshParts.exhaustTips[0].localPos.set(px, 0.37, rearBumperZ - 0.14);
    meshParts.exhaustTips[0].localDir.set(0, 0.03, -1).normalize();
    meshParts.activeTipCount = 1;
  } else if (cfg.exhaustType === 'dual_titanium') {
    const px = 0.48 * widthScale;
    meshParts.exhaustDualTitanGroup.position.set(0, 0.38, rearBumperZ);
    meshParts.exhaustDualTitanGroup.children[0].position.set(-px, 0, 0);
    meshParts.exhaustDualTitanGroup.children[1].position.set(px, 0, 0);
    meshParts.exhaustTips[0].localPos.set(-px, 0.38, rearBumperZ - 0.18);
    meshParts.exhaustTips[0].localDir.set(0, 0.04, -1).normalize();
    meshParts.exhaustTips[1].localPos.set(px, 0.38, rearBumperZ - 0.18);
    meshParts.exhaustTips[1].localDir.set(0, 0.04, -1).normalize();
    meshParts.activeTipCount = 2;
  } else if (cfg.exhaustType === 'jdm_blast') {
    const px = 0.42 * widthScale;
    meshParts.exhaustJdmBlastGroup.position.set(0, 0.36, rearBumperZ + 0.02);
    meshParts.exhaustJdmBlastGroup.children[0].position.set(-px, 0, 0);
    meshParts.exhaustJdmBlastGroup.children[1].position.set(px, 0, 0);
    meshParts.exhaustTips[0].localPos.set(-px, 0.36 + 0.39, rearBumperZ + 0.02 - 0.39);
    meshParts.exhaustTips[0].localDir.set(0, Math.SQRT1_2, -Math.SQRT1_2);
    meshParts.exhaustTips[1].localPos.set(px, 0.36 + 0.39, rearBumperZ + 0.02 - 0.39);
    meshParts.exhaustTips[1].localDir.set(0, Math.SQRT1_2, -Math.SQRT1_2);
    meshParts.activeTipCount = 2;
  } else {
    const sideZ = Math.min(0.45, rearAxleZ + Math.max(0.54, wheelRadius + 0.16));
    const sideX = 0.94 * widthScale;
    meshParts.exhaustSideExitGroup.position.set(0, 0.37, sideZ);
    meshParts.exhaustSideExitGroup.children[0].position.set(-sideX, 0, 0);
    meshParts.exhaustSideExitGroup.children[1].position.set(sideX, 0, 0);
    meshParts.exhaustTips[0].localPos.set(-sideX - 0.16, 0.37, sideZ - 0.09);
    meshParts.exhaustTips[0].localDir.set(-0.88, 0.06, -0.47).normalize();
    meshParts.exhaustTips[1].localPos.set(sideX + 0.16, 0.37, sideZ - 0.09);
    meshParts.exhaustTips[1].localDir.set(0.88, 0.06, -0.47).normalize();
    meshParts.activeTipCount = 2;
  }

  for (let i = 0; i < meshParts.exhaustFlameUnits.length; i++) {
    const unit = meshParts.exhaustFlameUnits[i];
    const tip = meshParts.exhaustTips[i];
    unit.group.position.copy(tip.localPos);
    unit.group.quaternion.setFromUnitVectors(EXHAUST_AXIS_Z, tip.localDir);
  }

  meshParts.chassis.position.y = chassisBaseY;
  meshParts.baseChassisY = chassisBaseY;
  meshParts.wheelRadius = wheelRadius;
  meshParts.frontAxleZ = frontAxleZ;
  meshParts.rearAxleZ = rearAxleZ;
  meshParts.trackHalfW = trackHalfW;
  meshParts.bodyHalfW = Math.max(trackHalfW + 0.12, (cfg.fenderFlares ? 1.12 : 1.02) * widthScale);
  meshParts.bodyHalfL = Math.max(
    0.82 + (cfg.frontBumper === 'stock' ? 1.22 : 1.32) * hoodScaleZ,
    0.82 + 1.18 * rearScaleZ
  );
}

export interface BuildCarMeshOptions {
  isLocalCar?: boolean;
}

export function buildCarMesh(
  configOrColor: Partial<CarTuningConfig> | THREE.ColorRepresentation = DEFAULT_TUNING,
  options: BuildCarMeshOptions = {}
): CarMeshParts {
  const isLocalCar = Boolean(options.isLocalCar);
  const initialConfig: CarTuningConfig =
    typeof configOrColor === 'object' && configOrColor !== null && !(configOrColor instanceof THREE.Color)
      ? normalizeCarTuningConfig(configOrColor)
      : normalizeCarTuningConfig({
          ...DEFAULT_TUNING,
          primaryColor:
            typeof configOrColor === 'number'
              ? `#${configOrColor.toString(16).padStart(6, '0')}`
              : typeof configOrColor === 'string'
                ? configOrColor
                : DEFAULT_TUNING.primaryColor,
        });

  const car = new THREE.Group();
  car.rotation.order = 'YXZ';

  const chassis = new THREE.Group();
  const midGroup = new THREE.Group();
  const frontGroup = new THREE.Group();
  frontGroup.position.set(0, 0, 0.82);
  const rearGroup = new THREE.Group();
  rearGroup.position.set(0, 0, -0.82);

  const paintMat = new THREE.MeshLambertMaterial({
    color: initialConfig.primaryColor,
    flatShading: true,
  });
  const secondaryMat = new THREE.MeshLambertMaterial({
    color: initialConfig.secondaryColor,
    flatShading: true,
  });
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
    color: 0xffffff,
    emissive: 0xfff5cc,
    emissiveIntensity: 1.25,
    roughness: 0.14,
  });
  const tailLightMat = new THREE.MeshStandardMaterial({
    color: 0xaa0000,
    emissive: 0xaa0000,
    emissiveIntensity: 0.55,
    roughness: 0.2,
  });

  // 1. Phần giữa thân xe & khoang cabin (Mid Section)
  const midBodyShape = new THREE.Shape();
  midBodyShape.moveTo(-0.82, 0.42);
  midBodyShape.lineTo(0.82, 0.42);
  midBodyShape.lineTo(0.82, 1.04);
  midBodyShape.lineTo(-0.82, 1.055);
  midBodyShape.closePath();

  const midBodyGeo = new THREE.ExtrudeGeometry(midBodyShape, {
    depth: 1.72,
    bevelEnabled: true,
    bevelThickness: 0.04,
    bevelSize: 0.03,
    bevelSegments: 1,
    curveSegments: 1,
  });
  midBodyGeo.translate(0, 0, -0.86);
  midBodyGeo.rotateY(-Math.PI / 2);
  midBodyGeo.computeVertexNormals();
  midGroup.add(partMesh(midBodyGeo, paintMat));

  // Ốp bậc lên xuống hông xe
  midGroup.add(partMesh(new THREE.BoxGeometry(0.12, 0.12, 1.56), trimMat, -0.92, 0.42, 0));
  midGroup.add(partMesh(new THREE.BoxGeometry(0.12, 0.12, 1.56), trimMat, 0.92, 0.42, 0));

  // Mui xe (sử dụng màu phụ secondaryMat) + hốc gió nóc
  const roof = partMesh(new THREE.BoxGeometry(1.42, 0.08, 1.28), secondaryMat, 0, 1.51, -0.34);
  roof.rotation.x = 0.015;
  midGroup.add(roof);
  midGroup.add(partMesh(new THREE.BoxGeometry(0.46, 0.06, 0.36), trimMat, 0, 1.56, -0.18));

  const aLen = Math.hypot(0.6, 0.48);
  const aAngle = -Math.atan2(0.6, 0.48);
  const aPillarGeo = new THREE.BoxGeometry(0.08, aLen, 0.09);
  [-0.68, 0.68].forEach((px) => {
    const p = partMesh(aPillarGeo, trimMat, px, 1.28, 0.54);
    p.rotation.x = aAngle;
    midGroup.add(p);
  });

  const bPillarGeo = new THREE.BoxGeometry(0.07, 0.46, 0.08);
  midGroup.add(partMesh(bPillarGeo, trimMat, -0.7, 1.27, -0.36));
  midGroup.add(partMesh(bPillarGeo, trimMat, 0.7, 1.27, -0.36));

  const frontGlass = partMesh(
    new THREE.PlaneGeometry(1.3, aLen - 0.03),
    glassMat,
    0,
    1.28,
    0.54,
    false
  );
  frontGlass.rotation.x = aAngle;
  midGroup.add(frontGlass);

  const sideWinShape = new THREE.Shape();
  sideWinShape.moveTo(0.76, 1.05);
  sideWinShape.lineTo(0.24, 1.49);
  sideWinShape.lineTo(-0.96, 1.48);
  sideWinShape.lineTo(-0.96, 1.06);
  sideWinShape.closePath();
  const sideWinGeo = new THREE.ShapeGeometry(sideWinShape);
  sideWinGeo.rotateY(-Math.PI / 2);
  midGroup.add(partMesh(sideWinGeo, glassMat, -0.69, 0, 0, false));
  midGroup.add(partMesh(sideWinGeo, glassMat, 0.69, 0, 0, false));

  // Gương chiếu hậu hai bên (phối màu phụ)
  [-1, 1].forEach((side) => {
    midGroup.add(partMesh(new THREE.BoxGeometry(0.14, 0.04, 0.05), trimMat, side * 0.84, 1.07, 0.62));
    const housing = partMesh(
      new THREE.BoxGeometry(0.18, 0.11, 0.11),
      secondaryMat,
      side * 0.94,
      1.1,
      0.6
    );
    housing.rotation.y = side * -0.18;
    midGroup.add(housing);
  });

  // Nội thất buồng lái & vô lăng
  midGroup.add(partMesh(new THREE.BoxGeometry(1.36, 0.18, 0.36), trimMat, 0, 0.99, 0.6, false));
  midGroup.add(partMesh(new THREE.BoxGeometry(0.36, 0.1, 0.06), wheelWellMat, 0, 1.11, 0.5, false));

  const steeringMount = new THREE.Group();
  steeringMount.position.set(0, 1.12, 0.3);
  steeringMount.rotation.x = -0.34;
  midGroup.add(steeringMount);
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

  chassis.add(midGroup);

  // 2. Phần mũi xe & nắp capo (Front Nose Section, gốc neo tại z = +0.82)
  const frontBodyShape = new THREE.Shape();
  frontBodyShape.moveTo(0.0, 0.42);
  frontBodyShape.lineTo(0.12, 0.84);
  frontBodyShape.lineTo(0.48, 0.92);
  frontBodyShape.lineTo(0.84, 0.84);
  frontBodyShape.lineTo(0.96, 0.44);
  frontBodyShape.lineTo(1.16, 0.46);
  frontBodyShape.lineTo(1.22, 0.66);
  frontBodyShape.lineTo(1.08, 0.84);
  frontBodyShape.lineTo(0.04, 1.04);
  frontBodyShape.lineTo(0.0, 1.04);
  frontBodyShape.closePath();

  const frontBodyGeo = new THREE.ExtrudeGeometry(frontBodyShape, {
    depth: 1.72,
    bevelEnabled: true,
    bevelThickness: 0.04,
    bevelSize: 0.03,
    bevelSegments: 1,
    curveSegments: 1,
  });
  frontBodyGeo.translate(0, 0, -0.86);
  frontBodyGeo.rotateY(-Math.PI / 2);
  frontBodyGeo.computeVertexNormals();
  frontGroup.add(partMesh(frontBodyGeo, paintMat));

  // Nắp capo: Stock / Turbo Scoop / Exposed V8 Blower
  const hoodStockGroup = new THREE.Group();
  const hoodStripe = partMesh(new THREE.BoxGeometry(0.74, 0.03, 0.92), secondaryMat, 0, 0.96, 0.52);
  hoodStripe.rotation.x = 0.17;
  const stockVent = partMesh(new THREE.BoxGeometry(0.42, 0.03, 0.24), trimMat, 0, 0.98, 0.42);
  stockVent.rotation.x = 0.16;
  hoodStockGroup.add(hoodStripe, stockVent);
  frontGroup.add(hoodStockGroup);

  const hoodTurboScoopGroup = new THREE.Group();
  const turboStripe = partMesh(new THREE.BoxGeometry(0.76, 0.03, 0.92), secondaryMat, 0, 0.96, 0.52);
  turboStripe.rotation.x = 0.17;
  hoodTurboScoopGroup.add(turboStripe);
  const scoopBase = partMesh(new THREE.BoxGeometry(0.68, 0.12, 0.58), secondaryMat, 0, 1.02, 0.52);
  scoopBase.rotation.x = 0.15;
  const scoopHoodLip = partMesh(new THREE.BoxGeometry(0.64, 0.045, 0.18), paintMat, 0, 1.08, 0.68);
  scoopHoodLip.rotation.x = 0.14;
  const scoopMouth = partMesh(new THREE.BoxGeometry(0.56, 0.07, 0.05), wheelWellMat, 0, 1.03, 0.8, false);
  const scoopSplitter = partMesh(new THREE.BoxGeometry(0.04, 0.07, 0.06), metalMat, 0, 1.03, 0.79, false);
  hoodTurboScoopGroup.add(scoopBase, scoopHoodLip, scoopMouth, scoopSplitter);
  [-0.5, 0.5].forEach((vx) => {
    const sideLouvre = partMesh(new THREE.BoxGeometry(0.18, 0.025, 0.36), trimMat, vx, 0.94, 0.56);
    sideLouvre.rotation.x = 0.17;
    const hoodPin = partMesh(new THREE.CylinderGeometry(0.025, 0.025, 0.02, 6), metalMat, vx * 1.1, 0.9, 1.0);
    hoodTurboScoopGroup.add(sideLouvre, hoodPin);
  });
  frontGroup.add(hoodTurboScoopGroup);

  const hoodExposedEngineGroup = new THREE.Group();
  const engineBayPlate = partMesh(new THREE.BoxGeometry(0.78, 0.035, 0.68), wheelWellMat, 0, 0.96, 0.54, false);
  engineBayPlate.rotation.x = 0.17;
  const engineBlock = partMesh(new THREE.BoxGeometry(0.54, 0.16, 0.52), metalMat, 0, 1.03, 0.54);
  engineBlock.rotation.x = 0.15;
  const valveCoverMat = new THREE.MeshLambertMaterial({ color: 0xc62828, flatShading: true });
  const valveCoverL = partMesh(new THREE.BoxGeometry(0.14, 0.08, 0.48), valveCoverMat, -0.24, 1.07, 0.54);
  valveCoverL.rotation.set(0.15, 0, 0.22);
  const valveCoverR = partMesh(new THREE.BoxGeometry(0.14, 0.08, 0.48), valveCoverMat, 0.24, 1.07, 0.54);
  valveCoverR.rotation.set(0.15, 0, -0.22);
  const blowerBody = partMesh(new THREE.BoxGeometry(0.32, 0.13, 0.44), metalMat, 0, 1.15, 0.54);
  blowerBody.rotation.x = 0.14;
  const blowerScoopHat = partMesh(new THREE.BoxGeometry(0.34, 0.1, 0.34), metalMat, 0, 1.25, 0.56);
  blowerScoopHat.rotation.x = 0.12;
  const butterflyGeo = new THREE.CylinderGeometry(0.038, 0.038, 0.04, 8);
  butterflyGeo.rotateX(Math.PI / 2);
  [-0.09, 0, 0.09].forEach((bx) => {
    hoodExposedEngineGroup.add(partMesh(butterflyGeo, valveCoverMat, bx, 1.24, 0.73, false));
  });
  const pulleyGeo = new THREE.CylinderGeometry(0.075, 0.075, 0.04, 10);
  pulleyGeo.rotateX(Math.PI / 2);
  hoodExposedEngineGroup.add(
    engineBayPlate,
    engineBlock,
    valveCoverL,
    valveCoverR,
    blowerBody,
    blowerScoopHat,
    partMesh(pulleyGeo, trimMat, 0, 1.12, 0.8)
  );
  frontGroup.add(hoodExposedEngineGroup);

  // Lót hốc bánh trước
  const linerGeo = new THREE.BoxGeometry(1.56, 0.46, 0.88);
  frontGroup.add(partMesh(linerGeo, wheelWellMat, 0, 0.66, 0.48, false));

  // Hốc bánh xe (Wheel Arches) dùng chung cho cả trước & sau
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

  frontGroup.add(partMesh(flareGeo, paintMat, -0.94, 0, 0.48));
  frontGroup.add(partMesh(flareGeo, paintMat, 0.94, 0, 0.48));

  // Ốp vè Widebody đen nhám (Fender Flares)
  const wideFlareGeo = new THREE.ExtrudeGeometry(flareShape, {
    depth: 0.24,
    bevelEnabled: true,
    bevelThickness: 0.03,
    bevelSize: 0.025,
    bevelSegments: 1,
  });
  wideFlareGeo.translate(0, 0, -0.12);
  wideFlareGeo.rotateY(-Math.PI / 2);
  wideFlareGeo.computeVertexNormals();

  const fenderFlareMeshes: THREE.Object3D[] = [];
  const createWidebodyArch = (sideSign: number, zPos: number): THREE.Group => {
    const g = new THREE.Group();
    g.position.set(sideSign * 1.0, 0, zPos);
    const archMesh = partMesh(wideFlareGeo, trimMat, 0, 0, 0);
    archMesh.scale.set(1, 1.04, 1.08);
    g.add(archMesh);
    const rivetGeo = new THREE.BoxGeometry(0.03, 0.03, 0.03);
    [-0.45, -0.25, 0, 0.25, 0.45].forEach((rz) => {
      const ry = 0.89 - Math.abs(rz) * 0.66;
      g.add(partMesh(rivetGeo, metalMat, sideSign * 0.11, ry, rz, false));
    });
    fenderFlareMeshes.push(g);
    return g;
  };
  frontGroup.add(createWidebodyArch(-1, 0.48), createWidebodyArch(1, 0.48));

  // Cản trước cơ bản, lưới tản nhiệt & cụm đèn pha
  frontGroup.add(partMesh(new THREE.BoxGeometry(1.74, 0.24, 0.18), trimMat, 0, 0.52, 1.2));
  frontGroup.add(partMesh(new THREE.BoxGeometry(0.96, 0.16, 0.06), wheelWellMat, 0, 0.56, 1.27, false));

  const frontBumperStockGroup = new THREE.Group();
  frontBumperStockGroup.add(partMesh(new THREE.BoxGeometry(1.82, 0.05, 0.24), trimMat, 0, 0.39, 1.22));
  frontGroup.add(frontBumperStockGroup);

  const frontBumperSplitterGroup = new THREE.Group();
  const splitterBlade = partMesh(new THREE.BoxGeometry(2.04, 0.045, 0.38), trimMat, 0, 0.36, 1.31);
  const splitterAccent = partMesh(new THREE.BoxGeometry(1.96, 0.02, 0.05), secondaryMat, 0, 0.365, 1.49);
  frontBumperSplitterGroup.add(splitterBlade, splitterAccent);
  const rodGeo = new THREE.CylinderGeometry(0.015, 0.015, 0.22, 6);
  [-0.42, 0.42].forEach((rx) => {
    const rod = partMesh(rodGeo, metalMat, rx, 0.46, 1.36, false);
    rod.rotation.x = -0.35;
    frontBumperSplitterGroup.add(rod);
  });
  [-1, 1].forEach((side) => {
    frontBumperSplitterGroup.add(partMesh(new THREE.BoxGeometry(0.04, 0.14, 0.28), trimMat, side * 1.0, 0.42, 1.3));
    const canardLower = partMesh(new THREE.BoxGeometry(0.24, 0.025, 0.16), trimMat, side * 0.94, 0.5, 1.22);
    canardLower.rotation.set(0.18, side * 0.28, side * -0.22);
    const canardUpper = partMesh(new THREE.BoxGeometry(0.2, 0.025, 0.14), secondaryMat, side * 0.93, 0.61, 1.19);
    canardUpper.rotation.set(0.18, side * 0.28, side * -0.22);
    frontBumperSplitterGroup.add(canardLower, canardUpper);
  });
  frontGroup.add(frontBumperSplitterGroup);

  const frontBumperRallyGroup = new THREE.Group();
  const bullBarMat = new THREE.MeshLambertMaterial({ color: 0x262b33, flatShading: true });
  const barUpper = partMesh(new THREE.BoxGeometry(1.28, 0.06, 0.06), bullBarMat, 0, 0.72, 1.33);
  const barLower = partMesh(new THREE.BoxGeometry(1.68, 0.065, 0.07), bullBarMat, 0, 0.46, 1.34);
  const skidPlate = partMesh(new THREE.BoxGeometry(1.36, 0.045, 0.34), metalMat, 0, 0.37, 1.24);
  skidPlate.rotation.x = -0.24;
  frontBumperRallyGroup.add(barUpper, barLower, skidPlate);
  [-0.56, 0.56].forEach((bx) => {
    const upright = partMesh(new THREE.BoxGeometry(0.06, 0.32, 0.06), bullBarMat, bx, 0.58, 1.33);
    const wrapWing = partMesh(new THREE.BoxGeometry(0.28, 0.055, 0.06), bullBarMat, bx + Math.sign(bx) * 0.14, 0.48, 1.29);
    wrapWing.rotation.y = Math.sign(bx) * -0.35;
    frontBumperRallyGroup.add(upright, wrapWing);
  });
  frontGroup.add(frontBumperRallyGroup);

  // 2 cụm đèn pha trước (vỏ tối + chóa đèn phát sáng vàng ấm/trắng)
  const headHousingGeo = new THREE.BoxGeometry(0.4, 0.16, 0.08);
  const headGeo = new THREE.BoxGeometry(0.35, 0.115, 0.06);
  [-0.64, 0.64].forEach((hx) => {
    const yawAng = hx < 0 ? -0.18 : 0.18;
    const housing = partMesh(headHousingGeo, trimMat, hx, 0.76, 1.15, false);
    housing.rotation.y = yawAng;
    housing.rotation.x = -0.15;
    const hl = partMesh(headGeo, headLightMat, hx, 0.76, 1.175, false);
    hl.rotation.y = yawAng;
    hl.rotation.x = -0.15;
    frontGroup.add(housing, hl);
  });

  // Hiệu ứng 2 chùm tia sáng nhẹ phía trước đèn pha (Volumetric Light Cone giả lập, dài 9m)
  const headlightBeamsGroup = new THREE.Group();
  headlightBeamsGroup.visible = false;
  const beamTex = createHeadlightBeamTexture();
  const beamLength = 9.0;
  const beamGeo = new THREE.CylinderGeometry(0.13, 1.38, beamLength, 14, 1, true);
  beamGeo.rotateX(-Math.PI / 2);
  beamGeo.translate(0, 0, beamLength * 0.5);
  const beamMat = new THREE.MeshBasicMaterial({
    color: 0xfff6d6,
    alphaMap: beamTex,
    transparent: true,
    opacity: 0.08,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide,
  });
  const headlightBeamL = new THREE.Mesh(beamGeo, beamMat);
  headlightBeamL.position.set(-0.64, 0.76, 2.0);
  headlightBeamL.rotation.set(0.055, -0.025, 0);
  headlightBeamL.castShadow = false;
  const headlightBeamR = new THREE.Mesh(beamGeo, beamMat);
  headlightBeamR.position.set(0.64, 0.76, 2.0);
  headlightBeamR.rotation.set(0.055, 0.025, 0);
  headlightBeamR.castShadow = false;
  headlightBeamsGroup.add(headlightBeamL, headlightBeamR);
  chassis.add(headlightBeamsGroup);

  // Nguồn sáng chiếu xa từ đèn pha trước (chỉ bật cho localCar, tắt bóng đổ để giữ FPS mượt)
  const headSpotLight = new THREE.SpotLight(0xfff6d6, 5.5, 68, Math.PI / 5, 0.45, 1.2);
  headSpotLight.castShadow = false;
  headSpotLight.position.set(0, 0.92, 2.1);
  const headSpotTarget = new THREE.Object3D();
  headSpotTarget.position.set(0, -0.8, 30);
  headSpotLight.target = headSpotTarget;

  const headFillLight = new THREE.PointLight(0xfff6d6, 0.8, 16, 1.2);
  headFillLight.castShadow = false;
  headFillLight.position.set(0, 0.84, 2.9);

  // Nguồn sáng hắt đỏ phía sau khi nhấn phanh
  const brakePointLight = new THREE.PointLight(0xff1111, 0.2, 7.0, 1.8);
  brakePointLight.castShadow = false;
  brakePointLight.position.set(0, 0.74, -2.35);

  if (isLocalCar) {
    chassis.add(headSpotLight, headSpotTarget, headFillLight, brakePointLight);
  } else {
    headSpotLight.visible = false;
    headFillLight.visible = false;
    brakePointLight.visible = false;
  }

  // Dàn 4 đèn pha sương mù Rally trước + SpotLight
  const fogLightGroup = new THREE.Group();
  fogLightGroup.visible = false;
  fogLightGroup.add(partMesh(new THREE.BoxGeometry(1.14, 0.05, 0.12), trimMat, 0, 0.72, 1.2));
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
    fogLightGroup.add(partMesh(fogHousingGeo, trimMat, fx, 0.8, 1.22));
    fogLightGroup.add(partMesh(fogLensGeo, fogLensMat, fx, 0.8, 1.27, false));
  });
  const fogSpotLight = new THREE.SpotLight(0xfff6d6, 5.2, 65, Math.PI / 4.8, 0.45, 1.2);
  fogSpotLight.castShadow = false;
  fogSpotLight.position.set(0, 0.84, 1.3);
  fogSpotLight.target.position.set(0, -0.6, 26);
  fogSpotLight.visible = false;
  if (isLocalCar) {
    fogLightGroup.add(fogSpotLight, fogSpotLight.target);
  }
  frontGroup.add(fogLightGroup);

  chassis.add(frontGroup);

  // 3. Phần đuôi xe (Rear Tail Section, gốc neo tại z = -0.82)
  const rearBodyShape = new THREE.Shape();
  rearBodyShape.moveTo(-1.14, 0.44);
  rearBodyShape.lineTo(-0.94, 0.44);
  rearBodyShape.lineTo(-0.84, 0.84);
  rearBodyShape.lineTo(-0.48, 0.92);
  rearBodyShape.lineTo(-0.12, 0.84);
  rearBodyShape.lineTo(0.0, 0.42);
  rearBodyShape.lineTo(0.0, 1.055);
  rearBodyShape.lineTo(-1.02, 1.08);
  rearBodyShape.lineTo(-1.16, 0.86);
  rearBodyShape.closePath();

  const rearBodyGeo = new THREE.ExtrudeGeometry(rearBodyShape, {
    depth: 1.72,
    bevelEnabled: true,
    bevelThickness: 0.04,
    bevelSize: 0.03,
    bevelSegments: 1,
    curveSegments: 1,
  });
  rearBodyGeo.translate(0, 0, -0.86);
  rearBodyGeo.rotateY(-Math.PI / 2);
  rearBodyGeo.computeVertexNormals();
  rearGroup.add(partMesh(rearBodyGeo, paintMat));

  rearGroup.add(partMesh(linerGeo, wheelWellMat, 0, 0.66, -0.48, false));
  rearGroup.add(partMesh(flareGeo, paintMat, -0.94, 0, -0.48));
  rearGroup.add(partMesh(flareGeo, paintMat, 0.94, 0, -0.48));
  rearGroup.add(createWidebodyArch(-1, -0.48), createWidebodyArch(1, -0.48));

  // Dải cốp sau phối màu phụ
  rearGroup.add(partMesh(new THREE.BoxGeometry(0.76, 0.03, 0.62), secondaryMat, 0, 1.085, -0.72));

  // Cản sau & diffuser
  rearGroup.add(partMesh(new THREE.BoxGeometry(1.74, 0.28, 0.18), trimMat, 0, 0.52, -1.19));
  rearGroup.add(partMesh(new THREE.BoxGeometry(1.1, 0.14, 0.12), wheelWellMat, 0, 0.42, -1.24));
  [-0.32, 0, 0.32].forEach((fx) => {
    rearGroup.add(partMesh(new THREE.BoxGeometry(0.04, 0.12, 0.16), trimMat, fx, 0.4, -1.25));
  });

  const tailGeo = new THREE.BoxGeometry(0.44, 0.12, 0.08);
  [-0.62, 0.62].forEach((tx) => {
    const tl = partMesh(tailGeo, tailLightMat, tx, 0.88, -1.15);
    tl.rotation.y = tx < 0 ? 0.12 : -0.12;
    rearGroup.add(tl);
  });
  rearGroup.add(partMesh(new THREE.BoxGeometry(0.84, 0.06, 0.05), tailLightMat, 0, 0.88, -1.16));

  chassis.add(rearGroup);

  // Hệ thống 4 kiểu ống xả (gắn trực tiếp vào chassis để không bị méo khi scale rearGroup)
  const exhaustRootGroup = new THREE.Group();
  const titaniumTipMat = new THREE.MeshStandardMaterial({
    color: 0x3b82f6,
    emissive: 0x312e81,
    emissiveIntensity: 0.45,
    metalness: 0.88,
    roughness: 0.18,
    flatShading: true,
  });

  // 3a. Stock: 1 ống xả đơn gọn dưới cản sau
  const exhaustStockGroup = new THREE.Group();
  const stockPipeGeo = new THREE.CylinderGeometry(0.055, 0.055, 0.24, 8);
  stockPipeGeo.rotateX(Math.PI / 2);
  const stockBoreGeo = new THREE.CylinderGeometry(0.04, 0.04, 0.04, 8);
  stockBoreGeo.rotateX(Math.PI / 2);
  exhaustStockGroup.add(partMesh(stockPipeGeo, metalMat, 0, 0, 0));
  exhaustStockGroup.add(partMesh(stockBoreGeo, wheelWellMat, 0, 0, -0.11, false));
  exhaustRootGroup.add(exhaustStockGroup);

  // 3b. Dual Titanium: 2 ống xả tròn cỡ lớn đầu xanh tím Titan
  const exhaustDualTitanGroup = new THREE.Group();
  const titanBarrelGeo = new THREE.CylinderGeometry(0.088, 0.082, 0.22, 10);
  titanBarrelGeo.rotateX(Math.PI / 2);
  const titanCollarGeo = new THREE.CylinderGeometry(0.094, 0.088, 0.09, 10);
  titanCollarGeo.rotateX(Math.PI / 2);
  const titanBoreGeo = new THREE.CylinderGeometry(0.068, 0.068, 0.04, 10);
  titanBoreGeo.rotateX(Math.PI / 2);
  [-0.48, 0.48].forEach((px) => {
    const unit = new THREE.Group();
    unit.position.set(px, 0, 0);
    unit.add(partMesh(titanBarrelGeo, metalMat, 0, 0, 0));
    unit.add(partMesh(titanCollarGeo, titaniumTipMat, 0, 0, -0.12));
    unit.add(partMesh(titanBoreGeo, wheelWellMat, 0, 0, -0.16, false));
    exhaustDualTitanGroup.add(unit);
  });
  exhaustRootGroup.add(exhaustDualTitanGroup);

  // 3c. JDM Blast: 2 ống xả dài vểnh chéo 45 độ sau đuôi xe
  const exhaustJdmBlastGroup = new THREE.Group();
  const blastTubeGeo = new THREE.CylinderGeometry(0.06, 0.064, 0.56, 10);
  const blastTipGeo = new THREE.CylinderGeometry(0.065, 0.06, 0.14, 10);
  const blastBoreGeo = new THREE.CylinderGeometry(0.045, 0.045, 0.04, 10);
  [-0.42, 0.42].forEach((px) => {
    const holder = new THREE.Group();
    holder.position.set(px, 0, 0);
    const angled = new THREE.Group();
    angled.rotation.x = -Math.PI / 4;
    angled.add(partMesh(blastTubeGeo, metalMat, 0, 0.22, 0));
    angled.add(partMesh(blastTipGeo, titaniumTipMat, 0, 0.5, 0));
    angled.add(partMesh(blastBoreGeo, wheelWellMat, 0, 0.56, 0, false));
    holder.add(angled);
    exhaustJdmBlastGroup.add(holder);
  });
  exhaustRootGroup.add(exhaustJdmBlastGroup);

  // 3d. Side Exit: Ống xả đôi thò bên hông ngay trước bánh sau
  const exhaustSideExitGroup = new THREE.Group();
  const sidePipeGeo = new THREE.CylinderGeometry(0.048, 0.048, 0.24, 8);
  sidePipeGeo.rotateZ(Math.PI / 2);
  const sideBoreGeo = new THREE.CylinderGeometry(0.034, 0.034, 0.04, 8);
  sideBoreGeo.rotateZ(Math.PI / 2);
  [-1, 1].forEach((side) => {
    const sidePod = new THREE.Group();
    sidePod.position.set(side * 0.94, 0, 0);
    const angledOut = new THREE.Group();
    angledOut.rotation.y = side * 0.48;
    [-0.065, 0.065].forEach((zOff) => {
      angledOut.add(partMesh(sidePipeGeo, metalMat, side * 0.07, 0, zOff));
      angledOut.add(partMesh(sidePipeGeo, titaniumTipMat, side * 0.1, 0, zOff));
      angledOut.add(partMesh(sideBoreGeo, wheelWellMat, side * 0.2, 0, zOff, false));
    });
    sidePod.add(angledOut);
    exhaustSideExitGroup.add(sidePod);
  });
  exhaustRootGroup.add(exhaustSideExitGroup);
  chassis.add(exhaustRootGroup);

  // Tia lửa ống xả (Backfire flames) gắn đúng tọa độ mũi ống xả
  const exhaustFlameGroup = new THREE.Group();
  exhaustFlameGroup.visible = false;
  const outerFlameGeo = new THREE.ConeGeometry(0.09, 0.62, 7);
  outerFlameGeo.rotateX(Math.PI / 2);
  outerFlameGeo.translate(0, 0, 0.31);
  const innerFlameGeo = new THREE.ConeGeometry(0.048, 0.36, 6);
  innerFlameGeo.rotateX(Math.PI / 2);
  innerFlameGeo.translate(0, 0, 0.18);
  const glowSphereGeo = new THREE.IcosahedronGeometry(0.07, 0);

  const exhaustFlameUnits: ExhaustFlameUnit[] = [0, 1].map(() => {
    const outerMat = new THREE.MeshBasicMaterial({
      color: 0xff7b00,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const innerMat = new THREE.MeshBasicMaterial({
      color: 0x93c5fd,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const glowMat = new THREE.MeshBasicMaterial({
      color: 0xffe082,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const group = new THREE.Group();
    const outerCone = new THREE.Mesh(outerFlameGeo, outerMat);
    const innerCone = new THREE.Mesh(innerFlameGeo, innerMat);
    const glowMesh = new THREE.Mesh(glowSphereGeo, glowMat);
    outerCone.castShadow = false;
    innerCone.castShadow = false;
    glowMesh.castShadow = false;
    group.add(outerCone, innerCone, glowMesh);
    exhaustFlameGroup.add(group);
    return {
      group,
      outerCone,
      innerCone,
      glowMesh,
      outerMat,
      innerMat,
      glowMat,
    };
  });
  chassis.add(exhaustFlameGroup);

  // Kính hậu & cột C biến thiên mượt theo rearLength
  const cPillarGeo = new THREE.BoxGeometry(0.11, 1.0, 0.16);
  const cPillarL = partMesh(cPillarGeo, secondaryMat, -0.66, 1.28, -1.38);
  const cPillarR = partMesh(cPillarGeo, secondaryMat, 0.66, 1.28, -1.38);
  const rearGlassMesh = partMesh(new THREE.PlaneGeometry(1.22, 0.96), rearGlassMat, 0, 1.28, -1.38, false);
  chassis.add(cPillarL, cPillarR, rearGlassMesh);

  // 4. Cánh gió sau (Rear Wing) - tỷ lệ động theo spoilerSize
  const rearWingGroup = new THREE.Group();
  const wingBladeGroup = new THREE.Group();
  const mainBlade = partMesh(new THREE.BoxGeometry(1.68, 0.05, 0.3), trimMat, 0, 0, 0);
  mainBlade.rotation.x = 0.14;
  const bladeAccent = partMesh(new THREE.BoxGeometry(1.64, 0.025, 0.07), secondaryMat, 0, 0.025, -0.11);
  bladeAccent.rotation.x = 0.14;
  wingBladeGroup.add(mainBlade, bladeAccent);
  rearWingGroup.add(wingBladeGroup);

  const endPlateGeo = new THREE.BoxGeometry(0.045, 0.22, 0.36);
  const wingEndPlateL = partMesh(endPlateGeo, paintMat, -0.84, 0, 0);
  wingEndPlateL.rotation.x = 0.14;
  const wingEndPlateR = partMesh(endPlateGeo, paintMat, 0.84, 0, 0);
  wingEndPlateR.rotation.x = 0.14;
  rearWingGroup.add(wingEndPlateL, wingEndPlateR);

  const pylonGeo = new THREE.BoxGeometry(0.05, 1.0, 0.14);
  const wingPylonL = partMesh(pylonGeo, trimMat, -0.42, 0, 0);
  wingPylonL.rotation.x = 0.32;
  const wingPylonR = partMesh(pylonGeo, trimMat, 0.42, 0, 0);
  wingPylonR.rotation.x = 0.32;
  rearWingGroup.add(wingPylonL, wingPylonR);

  chassis.add(rearWingGroup);
  car.add(chassis);

  // 5. 4 Bánh xe Rally (steerPivot -> camberGroup -> brakeGroup + wheelSpinGroup với 3 kiểu mâm)
  const tireMat = new THREE.MeshLambertMaterial({ color: 0x181a1d, flatShading: true });
  const rimWhiteMat = new THREE.MeshLambertMaterial({ color: 0xf1f5f9, flatShading: true });
  const rimGoldMat = new THREE.MeshLambertMaterial({ color: 0xfbc02d, flatShading: true });
  const rimDarkAlloyMat = new THREE.MeshStandardMaterial({
    color: 0x2b303a,
    metalness: 0.72,
    roughness: 0.34,
    flatShading: true,
  });
  const caliperMat = new THREE.MeshLambertMaterial({ color: 0xef4444, flatShading: true });

  const tireGeo = new THREE.CylinderGeometry(BASE_TIRE_RADIUS, BASE_TIRE_RADIUS, BASE_HALF_TIRE_W * 2, 12);
  tireGeo.rotateZ(Math.PI / 2);
  const innerRimCylinderGeo = new THREE.CylinderGeometry(0.245, 0.245, 0.35, 10);
  innerRimCylinderGeo.rotateZ(Math.PI / 2);
  const rotorGeo = new THREE.CylinderGeometry(0.215, 0.215, 0.04, 10);
  rotorGeo.rotateZ(Math.PI / 2);
  const caliperGeo = new THREE.BoxGeometry(0.08, 0.12, 0.085);

  const sportSpokeGeo = new THREE.BoxGeometry(0.045, 0.23, 0.045);
  const sportHubGeo = new THREE.CylinderGeometry(0.07, 0.07, 0.06, 8);
  sportHubGeo.rotateZ(Math.PI / 2);

  const turboDiscGeo = new THREE.CylinderGeometry(0.245, 0.23, 0.055, 12);
  turboDiscGeo.rotateZ(Math.PI / 2);
  const turboFinGeo = new THREE.BoxGeometry(0.065, 0.1, 0.025);
  const turboNutGeo = new THREE.CylinderGeometry(0.06, 0.06, 0.08, 6);
  turboNutGeo.rotateZ(Math.PI / 2);

  const deepOuterLipGeo = new THREE.CylinderGeometry(0.25, 0.25, 0.13, 12, 1, true);
  deepOuterLipGeo.rotateZ(Math.PI / 2);
  const deepRingRimGeo = new THREE.TorusGeometry(0.245, 0.022, 6, 12);
  deepRingRimGeo.rotateY(Math.PI / 2);
  const deepInnerBackGeo = new THREE.CylinderGeometry(0.22, 0.22, 0.16, 10);
  deepInnerBackGeo.rotateZ(Math.PI / 2);
  const deepSpokeGeo = new THREE.BoxGeometry(0.04, 0.2, 0.036);

  const wheels: WheelAssembly[] = [];
  (
    [
      [-1.02, 1.3],
      [1.02, 1.3],
      [-1.02, -1.3],
      [1.02, -1.3],
    ] as [number, number][]
  ).forEach(([wx, wz], i) => {
    const sideSign = wx > 0 ? 1 : -1;
    const pivot = new THREE.Group();
    pivot.position.set(wx, BASE_TIRE_RADIUS, wz);

    const camberGroup = new THREE.Group();
    pivot.add(camberGroup);

    // Đĩa phanh + cùm phanh đứng yên không quay theo bánh
    const brakeGroup = new THREE.Group();
    brakeGroup.add(partMesh(rotorGeo, metalMat, sideSign * -0.02, 0, 0, false));
    brakeGroup.add(partMesh(caliperGeo, caliperMat, sideSign * -0.02, 0.13, -0.11, false));
    camberGroup.add(brakeGroup);

    const wheelGroup = new THREE.Group();
    wheelGroup.add(partMesh(tireGeo, tireMat));

    // Kiểu 1: Sport 5 chấu ngôi sao
    const rimSportGroup = new THREE.Group();
    rimSportGroup.add(partMesh(innerRimCylinderGeo, rimDarkAlloyMat, 0, 0, 0, false));
    rimSportGroup.add(partMesh(sportHubGeo, rimGoldMat, sideSign * 0.155, 0, 0, false));
    for (let s = 0; s < 5; s++) {
      const ang = (s / 5) * Math.PI * 2;
      const spoke = partMesh(
        sportSpokeGeo,
        rimWhiteMat,
        sideSign * 0.155,
        Math.cos(ang) * 0.125,
        Math.sin(ang) * 0.125,
        false
      );
      spoke.rotation.x = -ang;
      rimSportGroup.add(spoke);
    }
    wheelGroup.add(rimSportGroup);

    // Kiểu 2: Rally Turbofan (đĩa kín có khe gió + ốc khóa tâm vàng)
    const rimTurbofanGroup = new THREE.Group();
    rimTurbofanGroup.add(partMesh(innerRimCylinderGeo, rimDarkAlloyMat, 0, 0, 0, false));
    rimTurbofanGroup.add(partMesh(turboDiscGeo, rimWhiteMat, sideSign * 0.15, 0, 0, false));
    rimTurbofanGroup.add(partMesh(turboNutGeo, rimGoldMat, sideSign * 0.165, 0, 0, false));
    for (let f = 0; f < 8; f++) {
      const ang = (f / 8) * Math.PI * 2;
      const fin = partMesh(
        turboFinGeo,
        trimMat,
        sideSign * 0.162,
        Math.cos(ang) * 0.17,
        Math.sin(ang) * 0.17,
        false
      );
      fin.rotation.x = -ang + 0.35;
      rimTurbofanGroup.add(fin);
    }
    wheelGroup.add(rimTurbofanGroup);

    // Kiểu 3: Deep Dish (vành ngoài mạ bóng sâu + lõi 6 chấu lùi vào trong)
    const rimDeepDishGroup = new THREE.Group();
    rimDeepDishGroup.add(partMesh(deepInnerBackGeo, wheelWellMat, sideSign * -0.05, 0, 0, false));
    const dishMat = new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      metalness: 0.88,
      roughness: 0.16,
      side: THREE.DoubleSide,
      flatShading: true,
    });
    rimDeepDishGroup.add(partMesh(deepOuterLipGeo, dishMat, sideSign * 0.115, 0, 0, false));
    rimDeepDishGroup.add(partMesh(deepRingRimGeo, dishMat, sideSign * 0.172, 0, 0, false));
    rimDeepDishGroup.add(partMesh(sportHubGeo, rimGoldMat, sideSign * 0.045, 0, 0, false));
    for (let s = 0; s < 6; s++) {
      const ang = (s / 6) * Math.PI * 2;
      const dSpoke = partMesh(
        deepSpokeGeo,
        rimGoldMat,
        sideSign * 0.04,
        Math.cos(ang) * 0.11,
        Math.sin(ang) * 0.11,
        false
      );
      dSpoke.rotation.x = -ang;
      rimDeepDishGroup.add(dSpoke);
    }
    wheelGroup.add(rimDeepDishGroup);

    camberGroup.add(wheelGroup);
    car.add(pivot);
    wheels.push({
      pivot,
      camberGroup,
      brakeGroup,
      wheel: wheelGroup,
      rimSportGroup,
      rimTurbofanGroup,
      rimDeepDishGroup,
      front: i < 2,
      sideSign,
    });
  });

  const meshParts: CarMeshParts = {
    car,
    chassis,
    midGroup,
    frontGroup,
    rearGroup,
    rearGlassMesh,
    cPillarL,
    cPillarR,
    wheels,
    steeringWheel,
    paintMat,
    secondaryMat,
    headLightMat,
    tailLightMat,
    isLocalCar,
    headSpotLight,
    headSpotTarget,
    headFillLight,
    brakePointLight,
    headlightBeamsGroup,
    headlightBeamL,
    headlightBeamR,
    rearWingGroup,
    wingBladeGroup,
    wingEndPlateL,
    wingEndPlateR,
    wingPylonL,
    wingPylonR,
    frontBumperStockGroup,
    frontBumperSplitterGroup,
    frontBumperRallyGroup,
    hoodStockGroup,
    hoodTurboScoopGroup,
    hoodExposedEngineGroup,
    fenderFlareMeshes,
    exhaustRootGroup,
    exhaustStockGroup,
    exhaustDualTitanGroup,
    exhaustJdmBlastGroup,
    exhaustSideExitGroup,
    exhaustFlameGroup,
    exhaustFlameUnits,
    exhaustTips: [
      { localPos: new THREE.Vector3(), localDir: new THREE.Vector3(0, 0, -1) },
      { localPos: new THREE.Vector3(), localDir: new THREE.Vector3(0, 0, -1) },
    ],
    activeTipCount: 1,
    backfireTimer: 0,
    backfireDuration: 0.22,
    backfireStrength: 1.0,
    fogLightGroup,
    fogSpotLight,
    baseChassisY: 0,
    wheelRadius: BASE_TIRE_RADIUS,
    frontAxleZ: 1.3,
    rearAxleZ: -1.3,
    trackHalfW: 1.02,
    bodyHalfW: 1.04,
    bodyHalfL: 2.04,
  };

  applyCarMorph(meshParts, initialConfig);
  return meshParts;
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

export function createCar(
  scene: THREE.Scene,
  world: WorldInstance,
  options: BuildCarMeshOptions = { isLocalCar: true }
): CarController {
  let activeWorld = world;
  let tuning: CarTuningConfig = { ...DEFAULT_TUNING };
  const meshParts = buildCarMesh(tuning, { isLocalCar: options.isLocalCar ?? true });
  const { car, chassis, wheels, steeringWheel, tailLightMat, brakePointLight } = meshParts;
  let isNightEnv = false;
  let dynamicLightsEnabled = true;

  function syncWorldLighting(): void {
    const lighting = getCarLightingProfile(activeWorld);
    isNightEnv = lighting.isNight;
    meshParts.headLightMat.emissiveIntensity = lighting.headlightEmissive;
    meshParts.headlightBeamsGroup.visible = lighting.isNight;
    if (meshParts.isLocalCar && dynamicLightsEnabled) {
      meshParts.headSpotLight.visible = true;
      meshParts.headSpotLight.intensity = lighting.headSpotIntensity;
      meshParts.headFillLight.visible = true;
      meshParts.headFillLight.intensity = lighting.headFillIntensity;
      meshParts.fogSpotLight.visible = Boolean(tuning.fogLights);
      meshParts.fogSpotLight.intensity = lighting.fogSpotIntensity;
      meshParts.brakePointLight.visible = true;
    } else {
      meshParts.headSpotLight.visible = false;
      meshParts.headFillLight.visible = false;
      meshParts.brakePointLight.visible = false;
      meshParts.brakePointLight.intensity = 0;
      meshParts.fogSpotLight.visible = false;
    }
  }

  function setDynamicLightsEnabled(enabled: boolean): void {
    dynamicLightsEnabled = enabled;
    syncWorldLighting();
  }

  syncWorldLighting();
  scene.add(car);
  const dummy = new THREE.Object3D();

  function applyTuning(config: Partial<CarTuningConfig> = {}): void {
    tuning = normalizeCarTuningConfig({ ...tuning, ...config });
    applyCarMorph(meshParts, tuning);
    syncWorldLighting();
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
  let prevThrottle = 0;
  let shiftCooldown = 0;
  let backfireCooldown = 0;
  let joltPitch = 0;
  let joltRoll = 0;
  let joltY = 0;
  let lastSteerAngle = 0;
  const exhaustWorldPos = new THREE.Vector3();

  const centerSurfPool: SurfaceInfo = { y: 0, rough: 0, surface: '', grip: 1.0 };
  const probeSurfPool: SurfaceInfo = { y: 0, rough: 0, surface: '', grip: 1.0 };
  const hudResultPool: CarUpdateResult = {
    speedKmh: 0,
    surfaceText: '',
    surfaceWarn: false,
    gear: 1,
    gearLabel: '1',
    rpmInt: 1000,
    steerNorm: 0,
    isDrifting: false,
  };
  const motionPool: CarMotion = { x: 0, z: 0, yaw: 0, vFwd: 0, speed: 0 };
  const netStatePool: CarNetworkState = {
    x: 0,
    y: 0,
    z: 0,
    rx: 0,
    ry: 0,
    rz: 0,
    gear: 1,
    speed: 0,
    steer: 0,
    carConfig: tuning,
  };

  function emitExhaustBackfire(strength = 1.0): void {
    if (backfireCooldown > 0) return;
    backfireCooldown = 0.16;
    triggerCarBackfire(meshParts, strength);
    chassis.updateMatrixWorld(true);
    for (let i = 0; i < meshParts.activeTipCount; i++) {
      const tip = meshParts.exhaustTips[i];
      exhaustWorldPos.copy(tip.localPos);
      chassis.localToWorld(exhaustWorldPos);
      spawnDust(exhaustWorldPos.x, exhaustWorldPos.y - 0.1, exhaustWorldPos.z, vx * 0.4, vz * 0.4);
    }
  }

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
    chassis.position.set(0, meshParts.baseChassisY, 0);
    chassis.rotation.set(0, 0, 0);
  }

  function setWorld(nextWorld: WorldInstance): void {
    activeWorld = nextWorld;
    syncWorldLighting();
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
    chassis.position.set(0, meshParts.baseChassisY, 0);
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
          const clampedX = THREE.MathUtils.clamp(lx, -meshParts.bodyHalfW, meshParts.bodyHalfW);
          const clampedZ = THREE.MathUtils.clamp(lz, -meshParts.bodyHalfL, meshParts.bodyHalfL);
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
        const clampedX = THREE.MathUtils.clamp(lx, -meshParts.bodyHalfW, meshParts.bodyHalfW);
        const clampedZ = THREE.MathUtils.clamp(lz, -meshParts.bodyHalfL, meshParts.bodyHalfL);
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
          const overX = meshParts.bodyHalfW - Math.abs(lx);
          const overZ = meshParts.bodyHalfL - Math.abs(lz);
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

    const centerSurf = activeWorld.getSurfaceInfo(car.position.x, car.position.z, centerSurfPool);
    const { throttle, brakeInput, handbrake } = controls.getInputs();
    const transMode = controls.getTransmissionMode ? controls.getTransmissionMode() : 'manual';

    if (shiftCooldown > 0) shiftCooldown = Math.max(0, shiftCooldown - dt);
    if (backfireCooldown > 0) backfireCooldown = Math.max(0, backfireCooldown - dt);

    const prevGear = gear;
    const isBrakingLight = brakeInput > 0 || handbrake;
    if (isBrakingLight) {
      tailLightMat.color.setHex(0xff1111);
      tailLightMat.emissive.setHex(0xff1111);
      tailLightMat.emissiveIntensity = isNightEnv ? 3.8 : 3.0;
      brakePointLight.intensity = meshParts.isLocalCar && dynamicLightsEnabled ? (isNightEnv ? 2.4 : 0.9) : 0;
    } else {
      tailLightMat.color.setHex(0xaa0000);
      tailLightMat.emissive.setHex(0xaa0000);
      tailLightMat.emissiveIntensity = isNightEnv ? 0.85 : 0.45;
      brakePointLight.intensity = meshParts.isLocalCar && dynamicLightsEnabled ? (isNightEnv ? 0.3 : 0) : 0;
    }

    let yaw = car.rotation.y;
    let fx = Math.sin(yaw);
    let fz = Math.cos(yaw);
    let rx = -fz;
    let rz = fx;
    const vFwd0 = vx * fx + vz * fz;
    const vLat0 = vx * rx + vz * rz;

    const hF0 = activeWorld.getSurfaceInfo(car.position.x + fx * 1.3, car.position.z + fz * 1.3, probeSurfPool).y;
    const hR0 = activeWorld.getSurfaceInfo(car.position.x - fx * 1.3, car.position.z - fz * 1.3, probeSurfPool).y;
    const hL0 = activeWorld.getSurfaceInfo(car.position.x - rx * 1.0, car.position.z - rz * 1.0, probeSurfPool).y;
    const hRight0 = activeWorld.getSurfaceInfo(car.position.x + rx * 1.0, car.position.z + rz * 1.0, probeSurfPool).y;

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
    lastSteerAngle = steerAngle;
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

    if (gear !== prevGear && (rpm > 3400 || Math.abs(vFwd) > 4)) {
      emitExhaustBackfire(gear > prevGear ? 1.2 : 0.95);
    } else if (prevThrottle > 0.35 && throttle === 0 && rpm > 4600 && gear !== 0) {
      emitExhaustBackfire(1.1);
    } else if (rpm > 7450 && throttle > 0.6 && Math.random() < 0.07) {
      emitExhaustBackfire(0.8);
    }
    prevThrottle = throttle;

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
    if (tuning.spoilerSize >= 0.05) {
      latGrip += Math.min(2.6, Math.abs(vFwd) * 0.055 * (0.4 + tuning.spoilerSize * 0.8));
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

    const hF = activeWorld.getSurfaceInfo(car.position.x + fx * 1.3, car.position.z + fz * 1.3, probeSurfPool).y;
    const hR = activeWorld.getSurfaceInfo(car.position.x - fx * 1.3, car.position.z - fz * 1.3, probeSurfPool).y;
    const hLeft = activeWorld.getSurfaceInfo(car.position.x - rx * 1.0, car.position.z - rz * 1.0, probeSurfPool).y;
    const hRight = activeWorld.getSurfaceInfo(car.position.x + rx * 1.0, car.position.z + rz * 1.0, probeSurfPool).y;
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
    chassis.position.y = meshParts.baseChassisY + vibY + joltY;
    chassis.rotation.x += joltPitch;
    chassis.rotation.z += joltRoll;
    joltY *= Math.exp(-dt * 14);
    joltPitch *= Math.exp(-dt * 12);
    joltRoll *= Math.exp(-dt * 12);

    for (let i = 0; i < wheels.length; i++) {
      const w = wheels[i];
      if (w.front || !handbrake) {
        w.wheel.rotation.x += (vFwd * dt) / Math.max(0.2, meshParts.wheelRadius);
      }
      if (w.front) w.pivot.rotation.y = -steerAngle * 1.1;
    }

    steeringWheel.rotation.z = steerNorm * (Math.PI * 1.15);
    updateCarBackfire(meshParts, dt);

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
      const rearDist = Math.abs(meshParts.rearAxleZ);
      const trackW = meshParts.trackHalfW;
      const rlx = car.position.x - fx * rearDist - rx * trackW;
      const rlz = car.position.z - fz * rearDist - rz * trackW;
      const rrx = car.position.x - fx * rearDist + rx * trackW;
      const rrz = car.position.z - fz * rearDist + rz * trackW;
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

    hudResultPool.speedKmh = Math.abs(Math.round(vFwd * 3.6));
    hudResultPool.surfaceText = surfaceText;
    hudResultPool.surfaceWarn = surfaceWarn;
    hudResultPool.gear = gear;
    hudResultPool.gearLabel = gInfo.label;
    hudResultPool.rpmInt = Math.round(rpm);
    hudResultPool.steerNorm = steerNorm;
    hudResultPool.isDrifting = isDriftingFinal;
    return hudResultPool;
  }

  function getMotion(): CarMotion {
    const yaw = car.rotation.y;
    motionPool.x = car.position.x;
    motionPool.z = car.position.z;
    motionPool.yaw = yaw;
    motionPool.vFwd = vx * Math.sin(yaw) + vz * Math.cos(yaw);
    motionPool.speed = Math.hypot(vx, vz);
    return motionPool;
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
    disposeObject3D(car);
  }

  return {
    car,
    state,
    setWorld,
    setDynamicLightsEnabled,
    applyTuning,
    getTuning: () => ({ ...tuning }),
    resetCar,
    teleportTo,
    shiftUp: () => {
      const next = Math.min(6, gear + 1);
      if (next !== gear && (rpm > 2800 || Math.abs(vx) + Math.abs(vz) > 3)) {
        emitExhaustBackfire(1.15);
      }
      gear = next;
    },
    shiftDown: () => {
      const next = Math.max(-1, gear - 1);
      if (next !== gear && (rpm > 2800 || Math.abs(vx) + Math.abs(vz) > 3)) {
        emitExhaustBackfire(0.95);
      }
      gear = next;
    },
    getNetworkState: () => {
      netStatePool.x = car.position.x;
      netStatePool.y = car.position.y;
      netStatePool.z = car.position.z;
      netStatePool.rx = car.rotation.x;
      netStatePool.ry = car.rotation.y;
      netStatePool.rz = car.rotation.z;
      netStatePool.gear = gear;
      netStatePool.speed = Math.hypot(vx, vz);
      netStatePool.steer = lastSteerAngle;
      netStatePool.carConfig = tuning;
      return netStatePool;
    },
    getMotion,
    boostSpeed,
    update,
    dispose,
  };
}
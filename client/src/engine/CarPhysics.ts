import * as THREE from 'three';
import { CarTuningConfig, GraphicsSettings } from '../types/game.types';
import { DEFAULT_TUNING, normalizeCarTuningConfig } from '../services/storageService';
import { SurfaceInfo, SpawnTransform, WorldInstance, getCarLightingProfile } from './WorldBuilder';
import { disposeObject3D } from './disposeObject3D';
import {
  applyCarMorph,
  applyHeadlightState,
  BASE_HALF_TIRE_W,
  BASE_TIRE_RADIUS,
  buildCarMesh,
  BuildCarMeshOptions,
  CarMeshParts,
  ExhaustFlameUnit,
  ExhaustTipAnchor,
  getWheelRadius,
  triggerCarBackfire,
  updateCarBackfire,
  WheelAssembly,
} from './CarMeshBuilder';

export {
  applyCarMorph,
  applyHeadlightState,
  BASE_HALF_TIRE_W,
  BASE_TIRE_RADIUS,
  buildCarMesh,
  getWheelRadius,
  triggerCarBackfire,
  updateCarBackfire,
};
export type {
  BuildCarMeshOptions,
  CarMeshParts,
  ExhaustFlameUnit,
  ExhaustTipAnchor,
  WheelAssembly,
};

const GRAVITY_SLOPE = 14.5;
const MAX_CLIMB_DEG = 35;
const ZONE_ACTIVATION_SECONDS = 5;
const ZONE_ENTER_SPEED_KMH = 130;
const ZONE_EXIT_SPEED_KMH = 100;
const ZONE_STAT_MULT = 1.1;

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
  isInTheZone: boolean;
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
  setGraphicsQuality: (settings: GraphicsSettings) => void;
  setHeadlightsOn: (on: boolean) => boolean;
  toggleHeadlights: () => boolean;
  getHeadlightsOn: () => boolean;
  applyTuning: (config?: Partial<CarTuningConfig>) => void;
  getTuning: () => CarTuningConfig;
  resetCar: (uPos?: number) => void;
  teleportTo: (spawn: SpawnTransform) => void;
  shiftUp: () => void;
  shiftDown: () => void;
  getNetworkState: () => CarNetworkState;
  /** Trạng thái chuyển động hiện tại (dùng cho Autopilot). */
  getMotion: () => CarMotion;
  getDimensions: () => { halfW: number; halfL: number };
  getVelocity: () => { vx: number; vz: number };
  applyCollisionImpulse: (
    nx: number,
    nz: number,
    penetration: number,
    otherVx: number,
    otherVz: number
  ) => number;
  /** Cộng thêm `kmh` km/h vào vận tốc theo hướng xe (admin test nhanh). */
  boostSpeed: (kmh?: number) => void;
  update: (dt: number, controls: CarInputProvider, isRearViewMode?: boolean) => CarUpdateResult;
  dispose: () => void;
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
  let headlightsOn = false;

  function syncWorldLighting(): void {
    const lighting = getCarLightingProfile(activeWorld);
    isNightEnv = lighting.isNight;
    applyHeadlightState(
      meshParts,
      headlightsOn,
      isNightEnv,
      dynamicLightsEnabled,
      Boolean(tuning.fogLights)
    );
    if (meshParts.isLocalCar && dynamicLightsEnabled) {
      meshParts.brakePointLight.visible = true;
    } else {
      meshParts.brakePointLight.visible = false;
      meshParts.brakePointLight.intensity = 0;
    }
  }

  function setDynamicLightsEnabled(enabled: boolean): void {
    dynamicLightsEnabled = enabled;
    syncWorldLighting();
  }

  function setHeadlightsOn(on: boolean): boolean {
    headlightsOn = Boolean(on);
    syncWorldLighting();
    return headlightsOn;
  }

  function toggleHeadlights(): boolean {
    return setHeadlightsOn(!headlightsOn);
  }

  function getHeadlightsOn(): boolean {
    return headlightsOn;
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
  let zoneTimer = 0;
  let isInTheZone = false;
  let hadZoneCollision = false;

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
    isInTheZone: false,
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
    zoneTimer = 0;
    isInTheZone = false;
    hadZoneCollision = false;
    state.crashShake = 0;
    joltPitch = 0;
    joltRoll = 0;
    joltY = 0;
    chassis.position.set(0, meshParts.baseChassisY, 0);
    chassis.rotation.set(0, 0, 0);
  }

  function setWorld(nextWorld: WorldInstance): void {
    activeWorld = nextWorld;
    zoneTimer = 0;
    isInTheZone = false;
    hadZoneCollision = false;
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
    zoneTimer = 0;
    isInTheZone = false;
    hadZoneCollision = false;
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

          if (impactSpeed > 2.0) {
            hadZoneCollision = true;
          }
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

  function update(dt: number, controls: CarInputProvider, isRearViewMode = false): CarUpdateResult {
    hadZoneCollision = false;
    const zoneBoost = isInTheZone ? ZONE_STAT_MULT : 1.0;
    const admin = typeof window !== 'undefined' && window.adminState?.isUnlocked ? window.adminState : null;
    const speedMult = admin ? THREE.MathUtils.clamp(Number(admin.speedMultiplier) || 1, 1, 50) : 1;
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
    const zoneYawBoost = zoneBoost;
    const zoneSteerLerpBoost = zoneBoost;
    const targetYawRate =
      -steerAngle *
      3.1 *
      speedTurnScale *
      dirSign *
      driftTurnBoost *
      zoneYawBoost *
      (1 - steepSlip * 0.6);

    yawRate += (targetYawRate - yawRate) * Math.min(1, dt * (handbrake ? 7.5 : 11) * zoneSteerLerpBoost);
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
          const curMaxSpeed = GEARS[gear].maxSpeed * tuning.gearRatio * speedMult * zoneBoost;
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
    const maxForwardSpeed = GEARS[6].maxSpeed * tuning.gearRatio * speedMult;
    const isUnlockedReverse = gear === -1 && isRearViewMode;
    const effMaxSpeed =
      gear === 0
        ? 0
        : (isUnlockedReverse
            ? maxForwardSpeed * 0.78
            : gInfo.maxSpeed * tuning.gearRatio * speedMult) * zoneBoost;
    const effAccel =
      ((isUnlockedReverse ? 22.5 : gInfo.accel) / tuning.gearRatio) *
      tuning.enginePower *
      speedMult *
      zoneBoost;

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
    const baseBrakeGrip = isTooSteep ? 1 - steepSlip * 0.78 : 1.0;
    const brakeGrip = baseBrakeGrip * zoneBoost;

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
          const minCrawlAccel = (14.0 - (gear - 3) * 1.1) * tuning.enginePower * zoneBoost;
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
        vFwd -= Math.sign(vFwd) * Math.min(Math.abs(vFwd), 2.8 * baseBrakeGrip * dt);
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
          const revCapFade = isUnlockedReverse
            ? THREE.MathUtils.clamp((effMaxSpeed - Math.max(0, -vFwd)) / 1.5, 0, 1)
            : 1.0;
          vFwd = Math.max(-effMaxSpeed, vFwd - effAccel * revCapFade * revTraction * brakeInput * dt);
        }
      }
      if (vFwd < -effMaxSpeed) {
        vFwd += Math.min(-effMaxSpeed - vFwd, 24 * dt);
      }
      if (throttle > 0 && vFwd < -0.1) {
        vFwd = Math.min(0, vFwd + 32 * brakeGrip * throttle * dt);
      }
      if (!throttle && !brakeInput) {
        vFwd -= Math.sign(vFwd) * Math.min(Math.abs(vFwd), 2.8 * baseBrakeGrip * dt);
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
    const rollingDrag = baseRolling + (0.0014 * vFwd * Math.abs(vFwd)) / (speedMult * zoneBoost);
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
    if (isInTheZone) latGrip *= zoneBoost;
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
    steeringWheel.rotation.z = steerAngle * 2.6;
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
    const zoneSpeedKmh = Math.abs(vFwd) * 3.6;
    if (hadZoneCollision) {
      zoneTimer = 0;
      isInTheZone = false;
    } else if (isInTheZone) {
      if (zoneSpeedKmh < ZONE_EXIT_SPEED_KMH) {
        zoneTimer = 0;
        isInTheZone = false;
      }
    } else if (zoneSpeedKmh > ZONE_ENTER_SPEED_KMH) {
      zoneTimer += dt;
      if (zoneTimer >= ZONE_ACTIVATION_SECONDS) {
        zoneTimer = ZONE_ACTIVATION_SECONDS;
        isInTheZone = true;
      }
    } else {
      zoneTimer = 0;
    }

    hudResultPool.steerNorm = steerNorm;
    hudResultPool.isDrifting = isDriftingFinal;
    hudResultPool.isInTheZone = isInTheZone;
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

  function getDimensions(): { halfW: number; halfL: number } {
    return { halfW: meshParts.bodyHalfW, halfL: meshParts.bodyHalfL };
  }

  function getVelocity(): { vx: number; vz: number } {
    return { vx, vz };
  }

  function applyCollisionImpulse(
    nx: number,
    nz: number,
    penetration: number,
    otherVx: number,
    otherVz: number
  ): number {
    const adminNow =
      typeof window !== 'undefined' && window.adminState?.isUnlocked ? window.adminState : null;
    if (adminNow?.noclip) return 0;

    car.position.x += nx * (penetration + 0.04);
    car.position.z += nz * (penetration + 0.04);

    const relVn = (vx - otherVx) * nx + (vz - otherVz) * nz;
    if (relVn >= 0) return 0;

    const impactSpeed = -relVn;
    const restitution = 0.28;
    const tx = -nz;
    const tz = nx;
    const relVt = (vx - otherVx) * tx + (vz - otherVz) * tz;

    const newVn = impactSpeed * restitution;
    const newVt = relVt * 0.72;
    vx = otherVx + nx * newVn + tx * newVt;
    vz = otherVz + nz * newVn + tz * newVt;
    prevVFwd = vx * Math.sin(car.rotation.y) + vz * Math.cos(car.rotation.y);

    if (impactSpeed > 2.0) {
      hadZoneCollision = true;
      zoneTimer = 0;
      isInTheZone = false;
    }

    if (impactSpeed > 1.5) {
      const rpmDrop = THREE.MathUtils.clamp(impactSpeed / 16, 0.15, 0.75);
      rpm = Math.max(1000, rpm * (1 - rpmDrop));
      const shakeLvl = THREE.MathUtils.clamp(impactSpeed / 14, 0.18, 1.0);
      state.crashShake = Math.max(state.crashShake, shakeLvl);
      joltPitch += -nz * 0.09 * shakeLvl;
      joltRoll += nx * 0.09 * shakeLvl;
      joltY = -0.06 * shakeLvl;
      for (let p = 0; p < 4; p++) {
        spawnDust(car.position.x - nx * 1.1, car.position.y + 0.3, car.position.z - nz * 1.1, nx * 5, nz * 5);
      }
    }
    return impactSpeed;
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
    setGraphicsQuality: (settings: GraphicsSettings) => meshParts.setGraphicsQuality(settings),
    setHeadlightsOn,
    toggleHeadlights,
    getHeadlightsOn,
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
    getDimensions,
    getVelocity,
    applyCollisionImpulse,
    boostSpeed,
    update,
    dispose,
  };
}
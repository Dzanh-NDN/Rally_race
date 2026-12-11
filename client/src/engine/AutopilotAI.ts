import * as THREE from 'three';
import { AdminState, KeyAction, KeyBindings, ToastType } from '../types/game.types';
import { CarInputProvider, CarMotion, GEARS } from './CarPhysics';
import { InputManager } from './InputManager';
import { CurveSample, WorldInstance } from './WorldBuilder';

export interface AutopilotMotion {
  x: number;
  z: number;
  yaw: number;
  vFwd: number;
}

export interface AutopilotOutput {
  throttle: number;
  brakeInput: number;
  handbrake: boolean;
  steer: number;
  targetGear: number;
  stuck: boolean;
}

export interface AutopilotAIOptions {
  onAdminStateChange?: (partial: Partial<AdminState>) => void;
  onToast?: (message: string, type: ToastType) => void;
}

const STEER_BASE = 0.56;
const YAW_GAIN = 3.1;
const SPEED_DECAY = 0.036;

const STEER_SAFETY = 0.55;
const BASE_LAT_ACCEL = 9;
const BRAKE_DECEL = 15;
const END_BRAKE_DECEL = 8;
const SAMPLE_STEP = 7;
const MIN_CORNER_SPEED = 6;
const OFFROAD_SPEED = 16;
const STUCK_SECONDS = 3;

const CRUISE_SPEED: Record<string, number> = {
  mountain: 34,
  circuit: 58,
  drag: 95,
  mulsanne: 86,
  night_city: 52,
  endless_highway: 72,
};

const AUTOPILOT_CANCEL_ACTIONS: KeyAction[] = [
  'throttle',
  'brake',
  'steerLeft',
  'steerRight',
  'handbrake',
];

function wrapAngle(a: number): number {
  const twoPi = Math.PI * 2;
  return ((((a + Math.PI) % twoPi) + twoPi) % twoPi) - Math.PI;
}

function isTextEntryTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || !el.tagName) return false;
  if (el.isContentEditable || el.tagName === 'TEXTAREA') return true;
  if (el.tagName !== 'INPUT') return false;
  const type = ((el as HTMLInputElement).type || 'text').toLowerCase();
  return !['checkbox', 'radio', 'range', 'button', 'submit', 'reset'].includes(type);
}

function sampleIndex(world: WorldInstance, waypoints: CurveSample[], distance: number): number {
  const n = waypoints.length - 1;
  let u = distance / world.curveLength;
  u = world.isOpenTrack ? THREE.MathUtils.clamp(u, 0, 1) : u - Math.floor(u);
  return Math.min(n, Math.max(0, Math.round(u * n)));
}

function headingAt(world: WorldInstance, waypoints: CurveSample[], distance: number): number {
  const t = waypoints[sampleIndex(world, waypoints, distance)].t;
  return Math.atan2(t.x, t.z);
}

function cornerSpeed(kappa: number, steerMult: number, latAccel: number): number {
  if (kappa < 1e-4) return Infinity;
  const c = (STEER_BASE * YAW_GAIN * steerMult * STEER_SAFETY) / kappa;
  const bySteer = (-1 + Math.sqrt(1 + 4 * SPEED_DECAY * c)) / (2 * SPEED_DECAY);
  const byGrip = Math.sqrt(latAccel / kappa);
  return Math.min(bySteer, byGrip);
}

function computeRecommendedGear(speedMs: number): number {
  const absSpeed = Math.abs(speedMs);
  for (let g = 1; g <= 5; g += 1) {
    if (absSpeed < GEARS[g].maxSpeed * 0.92) {
      return g;
    }
  }
  return 6;
}

export class AutopilotAI {
  private readonly options: AutopilotAIOptions;
  private steer = 0;
  private stuckTime = 0;
  private readonly headings: number[] = [];
  private readonly inputs = {
    throttle: 0,
    brakeInput: 0,
    handbrake: false,
    steer: 0,
  };
  private readonly out: AutopilotOutput = {
    throttle: 0,
    brakeInput: 0,
    handbrake: false,
    steer: 0,
    targetGear: 1,
    stuck: false,
  };
  private readonly provider: CarInputProvider;

  constructor(options: AutopilotAIOptions = {}) {
    this.options = options;
    this.provider = {
      getInputs: () => this.inputs,
      getTransmissionMode: () => 'auto' as const,
      getSteerOffset: () => this.inputs.steer * 100,
      updateSteer: () => {},
      getNormalizedSteer: () => this.inputs.steer,
    };
  }

  public isEnabled(): boolean {
    const admin = typeof window !== 'undefined' ? window.adminState : undefined;
    return Boolean(admin?.isUnlocked && admin.autopilot);
  }

  public reset(): void {
    this.steer = 0;
    this.stuckTime = 0;
    this.inputs.throttle = 0;
    this.inputs.brakeInput = 0;
    this.inputs.handbrake = false;
    this.inputs.steer = 0;
    this.out.throttle = 0;
    this.out.brakeInput = 0;
    this.out.handbrake = false;
    this.out.steer = 0;
    this.out.targetGear = 1;
    this.out.stuck = false;
  }

  public disable(announce: boolean, inputManager?: InputManager): void {
    if (typeof window === 'undefined' || !window.adminState?.autopilot) return;
    window.adminState.autopilot = false;
    this.reset();
    inputManager?.resetSteer();
    this.options.onAdminStateChange?.({ autopilot: false });
    if (announce) {
      this.options.onToast?.('🕹️ Bot tự lái đã tắt — bạn đang điều khiển', 'host');
    }
  }

  public handleManualOverrideKey(e: KeyboardEvent, inputManager: InputManager): void {
    if (!this.isEnabled() || e.repeat) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (isTextEntryTarget(e.target)) return;
    const bindings: KeyBindings = inputManager.getKeyBindings();
    const pressed = [e.code, e.key].map((k) => String(k || '').toLowerCase());
    const hit = AUTOPILOT_CANCEL_ACTIONS.some((action) =>
      pressed.includes(String(bindings[action] || '').toLowerCase())
    );
    if (hit) {
      this.disable(true, inputManager);
    }
  }

  public updateAdminState(partial: Partial<AdminState>, inputManager: InputManager): void {
    if (typeof window === 'undefined' || !window.adminState) return;
    const admin = window.adminState;
    const next: Partial<AdminState> = { ...partial };
    if (next.steerMultiplier !== undefined) {
      next.steerMultiplier = THREE.MathUtils.clamp(Number(next.steerMultiplier) || 1, 1, 2.5);
    }
    const autopilotChanged = next.autopilot !== undefined && next.autopilot !== admin.autopilot;
    Object.assign(admin, next);
    if (autopilotChanged) {
      this.reset();
      inputManager.resetSteer();
    }
  }

  public resolveDriver(
    dt: number,
    world: WorldInstance,
    motion: CarMotion,
    inputManager: InputManager,
    onStuckReset: () => void
  ): CarInputProvider {
    if (!this.isEnabled()) return inputManager;

    const manual = inputManager.getInputs();
    if (manual.throttle > 0 || manual.brakeInput > 0 || manual.handbrake) {
      this.disable(true, inputManager);
      return inputManager;
    }

    const steerMult = THREE.MathUtils.clamp(
      Number(window.adminState?.steerMultiplier) || 1,
      1,
      2.5
    );
    const out = this.update(dt, world, motion, steerMult);
    this.inputs.throttle = out.throttle;
    this.inputs.brakeInput = out.brakeInput;
    this.inputs.handbrake = out.handbrake;
    this.inputs.steer = out.steer;

    if (out.stuck) {
      onStuckReset();
      this.reset();
    }
    return this.provider;
  }

  public update(
    dt: number,
    world: WorldInstance,
    motion: AutopilotMotion,
    steerMult: number
  ): AutopilotOutput {
    const waypoints = world.samples;
    const length = world.curveLength;
    const info = world.getClosestRoadInfo(motion.x, motion.z);
    const s0 = info.u * length;
    const v = Math.max(0, motion.vFwd);
    const fx = Math.sin(motion.yaw);
    const fz = Math.cos(motion.yaw);

    // 1. Pure pursuit tới waypoint tâm đường phía trước
    const lookAhead = THREE.MathUtils.clamp(9 + v * 0.5, 10, 60);
    let targetX: number;
    let targetZ: number;
    if (world.mapId === 'endless_highway') {
      targetX = 0;
      targetZ = motion.z + lookAhead;
    } else {
      const target = waypoints[sampleIndex(world, waypoints, s0 + lookAhead)].p;
      targetX = target.x;
      targetZ = target.z;
    }
    const dx = targetX - motion.x;
    const dz = targetZ - motion.z;
    const forwardComp = dx * fx + dz * fz;
    const lateralComp = -dx * fz + dz * fx;
    const alpha = Math.atan2(lateralComp, forwardComp);
    const dist = Math.max(1, Math.hypot(dx, dz));

    let steerTarget: number;
    if (Math.abs(alpha) > 1.5) {
      steerTarget = Math.sign(alpha);
    } else if (v < 3) {
      steerTarget = THREE.MathUtils.clamp(alpha * 1.6, -1, 1);
    } else {
      const yawRateNeeded = ((2 * Math.sin(alpha)) / dist) * v;
      const yawRateMax =
        (STEER_BASE * steerMult * YAW_GAIN * THREE.MathUtils.clamp(v / 3.2, 0, 1)) /
        (1 + SPEED_DECAY * v);
      steerTarget = THREE.MathUtils.clamp(yawRateNeeded / yawRateMax, -1, 1);
    }
    this.steer += (steerTarget - this.steer) * (1 - Math.exp(-dt * 12));

    // 2. Nhìn trước độ cong đường đua để giảm tốc trước khúc cua gắt
    const surface = world.getSurfaceInfo(motion.x, motion.z);
    const grip = THREE.MathUtils.clamp(surface.grip ?? 1, 0.6, 1.3);
    const latAccel = BASE_LAT_ACCEL * grip * (1 + (steerMult - 1) * 1.2);

    const horizon = THREE.MathUtils.clamp((v * v) / (2 * BRAKE_DECEL) + 40, 50, 280);
    const count = Math.ceil(horizon / SAMPLE_STEP) + 2;
    for (let i = 0; i < count; i += 1) {
      this.headings[i] = headingAt(world, waypoints, s0 + i * SAMPLE_STEP);
    }

    let vPlan = CRUISE_SPEED[world.mapId] ?? 34;
    for (let i = 0; i < count - 1; i += 1) {
      const prev = i === 0 ? this.headings[0] : this.headings[i - 1];
      const span = (i === 0 ? 1 : 2) * SAMPLE_STEP;
      const kappa = Math.abs(wrapAngle(this.headings[i + 1] - prev)) / span;
      const vCorner = cornerSpeed(kappa, steerMult, latAccel);
      const allowed = Math.sqrt(vCorner * vCorner + 2 * BRAKE_DECEL * i * SAMPLE_STEP);
      if (allowed < vPlan) vPlan = allowed;
    }
    vPlan = Math.max(vPlan, MIN_CORNER_SPEED);

    if (surface.surface === 'Ngoài đường') vPlan = Math.min(vPlan, OFFROAD_SPEED);
    if (Math.abs(alpha) > 1.2) vPlan = Math.min(vPlan, 7);
    else if (Math.abs(alpha) > 0.9) vPlan = Math.min(vPlan, 12);

    if (world.isOpenTrack && world.mapId !== 'endless_highway' && info.u > world.finishU) {
      const remaining = (1 - info.u) * length;
      const vEnd = Math.sqrt(2 * END_BRAKE_DECEL * Math.max(0, remaining - 12));
      vPlan = Math.min(vPlan, vEnd);
    }

    // 3. Ga / Phanh + tính số tự động phù hợp
    const err = vPlan - v;
    let throttle = 0;
    let brake = 0;
    if (err > 0.6) {
      throttle = THREE.MathUtils.clamp(0.35 + err * 0.25, 0.35, 1);
    } else if (err < -1.2) {
      brake = THREE.MathUtils.clamp(0.2 + (-err - 1.2) * 0.12, 0.2, 0.85);
    }

    // 4. Phát hiện kẹt để reset xe lên đường
    if (v < 1 && throttle > 0.3) this.stuckTime += dt;
    else this.stuckTime = Math.max(0, this.stuckTime - dt * 2);
    const stuck = this.stuckTime > STUCK_SECONDS;
    if (stuck) this.stuckTime = 0;

    this.out.throttle = throttle;
    this.out.brakeInput = brake;
    this.out.handbrake = false;
    this.out.steer = this.steer;
    this.out.targetGear = computeRecommendedGear(v);
    this.out.stuck = stuck;
    return this.out;
  }
}
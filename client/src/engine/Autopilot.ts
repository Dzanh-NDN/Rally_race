import * as THREE from 'three';
import { WorldInstance } from './WorldBuilder';

export interface AutopilotMotion {
  x: number;
  z: number;
  yaw: number;
  /** Vận tốc dọc theo hướng xe (m/s). Âm khi đang lùi. */
  vFwd: number;
}

export interface AutopilotOutput {
  throttle: number;
  brakeInput: number;
  handbrake: boolean;
  /** -1..1, dương = rẽ phải (cùng quy ước với CarPhysics). */
  steer: number;
  /** Xe kẹt (gần như đứng yên dù đang ga) quá lâu -> engine nên reset xe lên đường. */
  stuck: boolean;
}

// Các hằng số này phải khớp CarPhysics.update():
//   maxSteerAngle = 0.56 * mult / (1 + |v| * 0.036)
//   yawRate       = steer * maxSteerAngle * 3.1 * min(1, speed / 3.2)
const STEER_BASE = 0.56;
const YAW_GAIN = 3.1;
const SPEED_DECAY = 0.036;

const STEER_SAFETY = 0.55; // chỉ dùng 55% khả năng bẻ lái tối đa khi tính tốc độ vào cua
const BASE_LAT_ACCEL = 9; // m/s², gia tốc ngang an toàn trên mặt đường grip = 1
const BRAKE_DECEL = 15; // m/s², lực phanh dự tính (vật lý thật phanh được ~35)
const END_BRAKE_DECEL = 8; // m/s², giảm tốc ở vùng sau vạch đích (đường thẳng)
const SAMPLE_STEP = 7; // m, bước lấy mẫu độ cong phía trước
const MIN_CORNER_SPEED = 6; // m/s, không bao giờ hạ thấp hơn mức này (trừ vùng cuối đường)
const OFFROAD_SPEED = 16; // m/s, giới hạn khi lỡ ra ngoài đường
const STUCK_SECONDS = 3;

const CRUISE_SPEED: Record<string, number> = {
  mountain: 34, // ~122 km/h
  circuit: 58, // ~209 km/h
  drag: 95, // hết ga
  mulsanne: 86, // tốc độ cao đoạn thẳng Le Mans
  night_city: 52, // tốc độ đô thị ban đêm
};

function wrapAngle(a: number): number {
  const twoPi = Math.PI * 2;
  return ((((a + Math.PI) % twoPi) + twoPi) % twoPi) - Math.PI;
}

function sampleIndex(world: WorldInstance, distance: number): number {
  const n = world.samples.length - 1;
  let u = distance / world.curveLength;
  u = world.isOpenTrack ? THREE.MathUtils.clamp(u, 0, 1) : u - Math.floor(u);
  return Math.min(n, Math.max(0, Math.round(u * n)));
}

function headingAt(world: WorldInstance, distance: number): number {
  const t = world.samples[sampleIndex(world, distance)].t;
  return Math.atan2(t.x, t.z);
}

/** Tốc độ tối đa để vào được khúc cua có độ cong kappa (1/m). */
function cornerSpeed(kappa: number, steerMult: number, latAccel: number): number {
  if (kappa < 1e-4) return Infinity;
  // Giải 0.036v² + v - C = 0 với C = 0.56*3.1*mult*safety / kappa (xe còn đủ góc lái để bám cua)
  const c = (STEER_BASE * YAW_GAIN * steerMult * STEER_SAFETY) / kappa;
  const bySteer = (-1 + Math.sqrt(1 + 4 * SPEED_DECAY * c)) / (2 * SPEED_DECAY);
  const byGrip = Math.sqrt(latAccel / kappa);
  return Math.min(bySteer, byGrip);
}

export class Autopilot {
  private steer = 0;
  private stuckTime = 0;
  private readonly headings: number[] = [];
  private readonly out: AutopilotOutput = {
    throttle: 0,
    brakeInput: 0,
    handbrake: false,
    steer: 0,
    stuck: false,
  };

  public reset(): void {
    this.steer = 0;
    this.stuckTime = 0;
    this.out.throttle = 0;
    this.out.brakeInput = 0;
    this.out.steer = 0;
    this.out.stuck = false;
  }

  public update(
    dt: number,
    world: WorldInstance,
    motion: AutopilotMotion,
    steerMult: number
  ): AutopilotOutput {
    const length = world.curveLength;
    const info = world.getClosestRoadInfo(motion.x, motion.z);
    const s0 = info.u * length;
    const v = Math.max(0, motion.vFwd);
    const fx = Math.sin(motion.yaw);
    const fz = Math.cos(motion.yaw);

    /* ---------- 1. Lái: pure pursuit tới điểm tâm đường phía trước ---------- */
    const lookAhead = THREE.MathUtils.clamp(9 + v * 0.5, 10, 60);
    const target = world.samples[sampleIndex(world, s0 + lookAhead)].p;
    const dx = target.x - motion.x;
    const dz = target.z - motion.z;
    const forwardComp = dx * fx + dz * fz;
    const lateralComp = -dx * fz + dz * fx; // dương = mục tiêu nằm bên phải xe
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

    /* ---------- 2. Tốc độ mục tiêu: nhìn trước độ cong, phanh sớm trước cua ---------- */
    const surface = world.getSurfaceInfo(motion.x, motion.z);
    const grip = THREE.MathUtils.clamp(surface.grip ?? 1, 0.6, 1.3);
    const latAccel = BASE_LAT_ACCEL * grip * (1 + (steerMult - 1) * 1.2);

    const horizon = THREE.MathUtils.clamp((v * v) / (2 * BRAKE_DECEL) + 40, 50, 280);
    const count = Math.ceil(horizon / SAMPLE_STEP) + 2;
    for (let i = 0; i < count; i += 1) {
      this.headings[i] = headingAt(world, s0 + i * SAMPLE_STEP);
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

    // Đường thẳng hở (drag): chạy hết ga tới vạch đích, sau đó giảm tốc dừng trước cuối đường
    if (world.isOpenTrack && info.u > world.finishU) {
      const remaining = (1 - info.u) * length;
      const vEnd = Math.sqrt(2 * END_BRAKE_DECEL * Math.max(0, remaining - 12));
      vPlan = Math.min(vPlan, vEnd);
    }

    /* ---------- 3. Ga / phanh ---------- */
    const err = vPlan - v;
    let throttle = 0;
    let brake = 0;
    if (err > 0.6) {
      throttle = THREE.MathUtils.clamp(0.35 + err * 0.25, 0.35, 1);
    } else if (err < -1.2) {
      brake = THREE.MathUtils.clamp(0.2 + (-err - 1.2) * 0.12, 0.2, 0.85);
    }

    /* ---------- 4. Phát hiện kẹt ---------- */
    if (v < 1 && throttle > 0.3) this.stuckTime += dt;
    else this.stuckTime = Math.max(0, this.stuckTime - dt * 2);
    const stuck = this.stuckTime > STUCK_SECONDS;
    if (stuck) this.stuckTime = 0;

    this.out.throttle = throttle;
    this.out.brakeInput = brake;
    this.out.handbrake = false;
    this.out.steer = this.steer;
    this.out.stuck = stuck;
    return this.out;
  }
}
export type TrafficNpcTuple = [
  number, // npcId (0..29)
  number, // xPos
  number, // zPos
  number, // speed (m/s)
  number, // colorId (0..9)
  0 | 1,  // isBraking
  -1 | 0 | 1, // turnSignal: -1 = trái (+X), 0 = tắt, 1 = phải (-X)
];

const POOL_SIZE = 30;
const LANE_X = [7.8, 3.9, 0.0, -3.9, -7.8] as const;

// Dải tốc độ theo từng làn (km/h -> m/s):
// Làn 0 (trái trong cùng): 110-130 km/h
// Làn 1: 95-115 km/h
// Làn 2 (giữa): 80-100 km/h
// Làn 3: 70-90 km/h
// Làn 4 (phải ngoài cùng): 60-80 km/h
const LANE_SPEED_MIN_MS = [30.56, 26.39, 22.22, 19.44, 16.67];
const LANE_SPEED_MAX_MS = [36.11, 31.94, 27.78, 25.0, 22.22];

const MERGE_DISTANCE_M = 300;
const SPLIT_DISTANCE_M = 350;
const BUBBLE_BACK_M = 100;
const BUBBLE_AHEAD_M = 350;
const CLIENT_RADIUS_M = 400;
const SINGLE_BUBBLE_COUNT = 18;

type LaneChangeState = 'CRUISING' | 'SIGNALING' | 'CHANGING';

interface NpcVehicle {
  id: number;
  active: boolean;
  bubbleId: number;
  laneIndex: number;
  targetLaneIndex: number;
  xPos: number;
  zPos: number;
  speed: number;
  desiredSpeed: number;
  colorId: number;
  isBraking: 0 | 1;
  turnSignal: -1 | 0 | 1;
  laneChangeState: LaneChangeState;
  stateTimer: number;
  stateDuration: number;
  cooldownTimer: number;
  hitRecoveryTimer: number;
  halfLen: number;
}

export interface PlayerZSnapshot {
  id: string;
  z: number;
}

interface TrafficBubble {
  id: number;
  minZ: number;
  maxZ: number;
  playerIds: string[];
  targetCount: number;
}

function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

function round2(val: number): number {
  return Math.round(val * 100) / 100;
}

function smoothstep01(t: number): number {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
}

function randomRange(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

function laneSpeedFor(laneIndex: number): number {
  const idx = clamp(laneIndex, 0, LANE_X.length - 1);
  return randomRange(LANE_SPEED_MIN_MS[idx], LANE_SPEED_MAX_MS[idx]);
}

function pickLaneForStyle(npcId: number): number {
  const styleIdx = npcId % 3;
  // Xe tải thùng (styleIdx === 2) ưu tiên 3 làn bên phải
  if (styleIdx === 2) {
    return 2 + Math.floor(Math.random() * 3);
  }
  return Math.floor(Math.random() * LANE_X.length);
}

export class RoomTrafficSimulation {
  private readonly vehicles: NpcVehicle[] = [];
  private prevPlayerBubbleKey = new Map<string, number>();

  constructor() {
    for (let i = 0; i < POOL_SIZE; i++) {
      const styleIdx = i % 3;
      const halfLen = styleIdx === 2 ? 3.5 : styleIdx === 1 ? 2.4 : 2.25;
      const lane = pickLaneForStyle(i);
      const desiredSpeed = laneSpeedFor(lane);
      this.vehicles.push({
        id: i,
        active: false,
        bubbleId: -1,
        laneIndex: lane,
        targetLaneIndex: lane,
        xPos: LANE_X[lane],
        zPos: 0,
        speed: desiredSpeed,
        desiredSpeed,
        colorId: i % 10,
        isBraking: 0,
        turnSignal: 0,
        laneChangeState: 'CRUISING',
        stateTimer: 0,
        stateDuration: 0,
        cooldownTimer: randomRange(2.5, 7.5),
        hitRecoveryTimer: 0,
        halfLen,
      });
    }
  }

  public reset(): void {
    this.prevPlayerBubbleKey.clear();
    for (const v of this.vehicles) {
      v.active = false;
      v.bubbleId = -1;
      v.isBraking = 0;
      v.turnSignal = 0;
      v.laneChangeState = 'CRUISING';
      v.stateTimer = 0;
      v.hitRecoveryTimer = 0;
      v.cooldownTimer = randomRange(2.5, 7.5);
    }
  }

  public applyHit(npcId: number, pushX: number, pushZ: number, impactSpeed: number): void {
    const v = this.vehicles[npcId];
    if (!v || !v.active) return;
    const clampedImpact = clamp(Number(impactSpeed) || 0, 0, 45);
    const dx = clamp(Number(pushX) || 0, -1, 1) * Math.min(1.4, clampedImpact * 0.05);
    const dz = clamp(Number(pushZ) || 0, -1, 1) * Math.min(2.4, clampedImpact * 0.08);
    v.xPos = clamp(v.xPos + dx, LANE_X[4] - 1.2, LANE_X[0] + 1.2);
    v.zPos += dz;
    v.speed = Math.max(6, v.speed * 0.65 + dz * 2.5);
    v.isBraking = 1;
    v.hitRecoveryTimer = 1.4;
    if (v.laneChangeState === 'SIGNALING') {
      v.laneChangeState = 'CRUISING';
      v.turnSignal = 0;
      v.targetLaneIndex = v.laneIndex;
    }
  }

  private buildBubbles(players: PlayerZSnapshot[]): TrafficBubble[] {
    if (players.length === 0) return [];
    const sorted = [...players].sort((a, b) => a.z - b.z);
    const bubbles: TrafficBubble[] = [];

    let curGroup: PlayerZSnapshot[] = [sorted[0]];
    for (let i = 1; i < sorted.length; i++) {
      const prev = sorted[i - 1];
      const curr = sorted[i];
      const gap = curr.z - prev.z;
      const prevKey = this.prevPlayerBubbleKey.get(prev.id);
      const currKey = this.prevPlayerBubbleKey.get(curr.id);
      const wereSameBubble = prevKey !== undefined && prevKey === currKey;
      const threshold = wereSameBubble ? SPLIT_DISTANCE_M : MERGE_DISTANCE_M;

      if (gap <= threshold) {
        curGroup.push(curr);
      } else {
        bubbles.push(this.makeBubble(bubbles.length, curGroup));
        curGroup = [curr];
      }
    }
    bubbles.push(this.makeBubble(bubbles.length, curGroup));

    this.prevPlayerBubbleKey.clear();
    for (const b of bubbles) {
      for (const pid of b.playerIds) {
        this.prevPlayerBubbleKey.set(pid, b.id);
      }
    }

    if (bubbles.length === 1) {
      bubbles[0].targetCount = SINGLE_BUBBLE_COUNT;
    } else {
      const base = Math.floor(POOL_SIZE / bubbles.length);
      let rem = POOL_SIZE - base * bubbles.length;
      for (const b of bubbles) {
        b.targetCount = base + (rem > 0 ? 1 : 0);
        if (rem > 0) rem -= 1;
      }
    }

    return bubbles;
  }

  private makeBubble(id: number, group: PlayerZSnapshot[]): TrafficBubble {
    let minZ = group[0].z;
    let maxZ = group[0].z;
    const playerIds: string[] = [];
    for (const p of group) {
      if (p.z < minZ) minZ = p.z;
      if (p.z > maxZ) maxZ = p.z;
      playerIds.push(p.id);
    }
    return { id, minZ, maxZ, playerIds, targetCount: 0 };
  }

  private isSlotClear(
    laneIndex: number,
    zPos: number,
    ignoreId: number,
    players: PlayerZSnapshot[],
    protectStartGrid: boolean
  ): boolean {
    if (protectStartGrid && zPos > -32 && zPos < 55) {
      return false;
    }
    for (const p of players) {
      if (Math.abs(zPos - p.z) < 42) return false;
    }
    for (const other of this.vehicles) {
      if (!other.active || other.id === ignoreId) continue;
      if (
        (other.laneIndex === laneIndex || other.targetLaneIndex === laneIndex) &&
        Math.abs(other.zPos - zPos) < 26
      ) {
        return false;
      }
    }
    return true;
  }

  private placeNpcInBubble(
    npc: NpcVehicle,
    bubble: TrafficBubble,
    players: PlayerZSnapshot[],
    preferAheadOnly: boolean,
    protectStartGrid: boolean
  ): boolean {
    const zLow = bubble.minZ - BUBBLE_BACK_M;
    const zHigh = bubble.maxZ + BUBBLE_AHEAD_M;

    for (let attempt = 0; attempt < 18; attempt++) {
      const lane = pickLaneForStyle(npc.id);
      let zCandidate: number;
      if (preferAheadOnly) {
        zCandidate = randomRange(bubble.maxZ + 170, zHigh);
      } else {
        const aheadBias = Math.random() < 0.78;
        zCandidate = aheadBias
          ? randomRange(bubble.maxZ + 55, zHigh)
          : randomRange(zLow, bubble.minZ - 35);
      }

      if (this.isSlotClear(lane, zCandidate, npc.id, players, protectStartGrid)) {
        npc.active = true;
        npc.bubbleId = bubble.id;
        npc.laneIndex = lane;
        npc.targetLaneIndex = lane;
        npc.xPos = LANE_X[lane];
        npc.zPos = zCandidate;
        npc.desiredSpeed = laneSpeedFor(lane);
        npc.speed = npc.desiredSpeed;
        npc.isBraking = 0;
        npc.turnSignal = 0;
        npc.laneChangeState = 'CRUISING';
        npc.stateTimer = 0;
        npc.hitRecoveryTimer = 0;
        npc.cooldownTimer = randomRange(2.0, 6.5);
        return true;
      }
    }
    return false;
  }

  private isAdjacentLaneClear(npc: NpcVehicle, targetLane: number): boolean {
    const minGap = 24 + npc.halfLen * 2;
    for (const other of this.vehicles) {
      if (!other.active || other.id === npc.id) continue;
      const inTarget = other.laneIndex === targetLane || other.targetLaneIndex === targetLane;
      if (!inTarget) continue;
      const dz = other.zPos - npc.zPos;
      if (Math.abs(dz) < minGap) return false;
      // Kiểm tra xe đang lao tới từ phía sau ở làn mục tiêu
      if (dz < 0 && dz > -38 && other.speed > npc.speed + 4) return false;
    }
    return true;
  }

  public step(
    dt: number,
    players: PlayerZSnapshot[],
    protectStartGrid: boolean
  ): Map<string, TrafficNpcTuple[]> {
    const safeDt = clamp(dt, 0.005, 0.1);
    const bubbles = this.buildBubbles(players);
    const result = new Map<string, TrafficNpcTuple[]>();

    if (bubbles.length === 0) {
      return result;
    }

    // 1. Giữ lại các xe đang nằm trong phạm vi của bubble hợp lệ, thu hồi xe ở quá xa
    const bubbleAssigned = new Array<number>(bubbles.length).fill(0);
    for (const npc of this.vehicles) {
      if (!npc.active) continue;
      let matchedBubble = -1;
      for (let bIdx = 0; bIdx < bubbles.length; bIdx++) {
        const b = bubbles[bIdx];
        if (
          bubbleAssigned[bIdx] < b.targetCount &&
          npc.zPos >= b.minZ - BUBBLE_BACK_M - 30 &&
          npc.zPos <= b.maxZ + BUBBLE_AHEAD_M + 40
        ) {
          matchedBubble = bIdx;
          break;
        }
      }
      if (matchedBubble >= 0) {
        npc.bubbleId = matchedBubble;
        bubbleAssigned[matchedBubble] += 1;
      } else {
        npc.active = false;
        npc.bubbleId = -1;
      }
    }

    // 2. Phân bổ xe từ Pool cho các Bubble đang thiếu xe
    const freePool = this.vehicles.filter((v) => !v.active);
    let freeCursor = 0;
    for (let bIdx = 0; bIdx < bubbles.length; bIdx++) {
      const b = bubbles[bIdx];
      while (bubbleAssigned[bIdx] < b.targetCount && freeCursor < freePool.length) {
        const npc = freePool[freeCursor++];
        if (this.placeNpcInBubble(npc, b, players, false, protectStartGrid)) {
          bubbleAssigned[bIdx] += 1;
        }
      }
    }

    // 3. Cập nhật vật lý dọc làn, giữ khoảng cách an toàn và quy trình xi-nhan chuyển làn 2 giai đoạn
    for (const npc of this.vehicles) {
      if (!npc.active) continue;

      if (npc.hitRecoveryTimer > 0) {
        npc.hitRecoveryTimer = Math.max(0, npc.hitRecoveryTimer - safeDt);
      }

      // Tìm xe gần nhất phía trước trên cùng làn hoặc làn mục tiêu
      let closestAhead: NpcVehicle | null = null;
      let minGap = Infinity;
      for (const other of this.vehicles) {
        if (!other.active || other.id === npc.id) continue;
        const samePath =
          other.laneIndex === npc.laneIndex ||
          other.targetLaneIndex === npc.laneIndex ||
          (npc.laneChangeState === 'CHANGING' &&
            (other.laneIndex === npc.targetLaneIndex ||
              other.targetLaneIndex === npc.targetLaneIndex));
        if (!samePath) continue;
        const centerGap = other.zPos - npc.zPos;
        if (centerGap > 0) {
          const bumperGap = centerGap - npc.halfLen - other.halfLen;
          if (bumperGap < minGap) {
            minGap = bumperGap;
            closestAhead = other;
          }
        }
      }

      const safeFollowingDist = 13 + npc.speed * 0.55;
      let targetSpeed = npc.desiredSpeed;
      let brakingNow = npc.hitRecoveryTimer > 0;

      if (closestAhead && minGap < safeFollowingDist * 1.45) {
        if (minGap < safeFollowingDist * 0.65) {
          targetSpeed = Math.max(8, closestAhead.speed - 5);
          brakingNow = true;
        } else if (minGap < safeFollowingDist) {
          targetSpeed = Math.min(npc.desiredSpeed, closestAhead.speed);
          if (npc.speed > closestAhead.speed + 1.5) brakingNow = true;
        } else {
          targetSpeed = Math.min(npc.desiredSpeed, closestAhead.speed + 2);
        }
      }

      const accelRate = targetSpeed < npc.speed ? 12.0 : 4.2;
      npc.speed += (targetSpeed - npc.speed) * Math.min(1, safeDt * accelRate);
      if (npc.hitRecoveryTimer <= 0) {
        npc.isBraking = brakingNow || targetSpeed < npc.speed - 2.2 ? 1 : 0;
      }

      npc.zPos += npc.speed * safeDt;

      // Máy trạng thái chuyển làn 2 giai đoạn
      if (npc.laneChangeState === 'CRUISING') {
        npc.turnSignal = 0;
        npc.xPos = LANE_X[npc.laneIndex];
        npc.cooldownTimer -= safeDt;

        const blockedAhead = closestAhead !== null && minGap < safeFollowingDist * 1.35;
        if (npc.cooldownTimer <= 0 || (blockedAhead && npc.cooldownTimer < 2.2)) {
          const candidates: number[] = [];
          if (npc.laneIndex > 0) candidates.push(npc.laneIndex - 1);
          if (npc.laneIndex < LANE_X.length - 1) candidates.push(npc.laneIndex + 1);
          // Xe tải thùng hạn chế lên làn nhanh nhất bên trái (index 0)
          const filtered =
            npc.id % 3 === 2 ? candidates.filter((c) => c >= 1) : candidates;

          if (filtered.length > 0) {
            const pick = filtered[Math.floor(Math.random() * filtered.length)];
            if (this.isAdjacentLaneClear(npc, pick)) {
              // Giai đoạn 1: Báo hiệu xi-nhan 1.5 - 2.0 giây trước khi đánh lái
              npc.targetLaneIndex = pick;
              npc.laneChangeState = 'SIGNALING';
              npc.stateTimer = 0;
              npc.stateDuration = randomRange(1.5, 2.0);
              npc.turnSignal = LANE_X[pick] > npc.xPos ? -1 : 1;
            } else {
              npc.cooldownTimer = randomRange(1.5, 3.5);
            }
          } else {
            npc.cooldownTimer = randomRange(2.5, 5.0);
          }
        }
      } else if (npc.laneChangeState === 'SIGNALING') {
        npc.stateTimer += safeDt;
        npc.xPos = LANE_X[npc.laneIndex];
        npc.turnSignal = LANE_X[npc.targetLaneIndex] > npc.xPos ? -1 : 1;

        if (!this.isAdjacentLaneClear(npc, npc.targetLaneIndex)) {
          // Hủy chuyển làn nếu có xe lao vào khoảng trống
          npc.laneChangeState = 'CRUISING';
          npc.targetLaneIndex = npc.laneIndex;
          npc.turnSignal = 0;
          npc.cooldownTimer = randomRange(1.8, 3.8);
        } else if (npc.stateTimer >= npc.stateDuration) {
          // Giai đoạn 2: Đánh lái mượt mà sang làn mới
          npc.laneChangeState = 'CHANGING';
          npc.stateTimer = 0;
          npc.stateDuration = 1.55;
        }
      } else if (npc.laneChangeState === 'CHANGING') {
        npc.stateTimer += safeDt;
        const progress = npc.stateTimer / npc.stateDuration;
        const startX = LANE_X[npc.laneIndex];
        const endX = LANE_X[npc.targetLaneIndex];
        npc.xPos = startX + (endX - startX) * smoothstep01(progress);
        npc.turnSignal = endX > startX ? -1 : 1;

        if (progress >= 1) {
          npc.laneIndex = npc.targetLaneIndex;
          npc.xPos = endX;
          npc.desiredSpeed = laneSpeedFor(npc.laneIndex);
          npc.laneChangeState = 'CRUISING';
          npc.turnSignal = 0;
          npc.cooldownTimer = randomRange(4.0, 9.0);
        }
      }

      // Cuốn chiếu xe NPC nếu bị tụt quá xa phía sau hoặc vượt quá xa phía trước bubble
      const bubble = bubbles[npc.bubbleId];
      if (bubble) {
        if (npc.zPos < bubble.minZ - BUBBLE_BACK_M - 15) {
          this.placeNpcInBubble(npc, bubble, players, true, protectStartGrid);
        } else if (npc.zPos > bubble.maxZ + BUBBLE_AHEAD_M + 25) {
          this.placeNpcInBubble(npc, bubble, players, false, protectStartGrid);
        }
      }
    }

    // 4. Đóng gói mảng nén gọn và lọc bán kính 400m riêng cho từng client
    for (const p of players) {
      const list: TrafficNpcTuple[] = [];
      for (const npc of this.vehicles) {
        if (!npc.active) continue;
        if (Math.abs(npc.zPos - p.z) > CLIENT_RADIUS_M) continue;
        list.push([
          npc.id,
          round2(npc.xPos),
          round2(npc.zPos),
          round1(npc.speed),
          npc.colorId,
          npc.isBraking,
          npc.turnSignal,
        ]);
      }
      result.set(p.id, list);
    }

    return result;
  }

  public getActiveNpcs(focusZ?: number, maxRadius = CLIENT_RADIUS_M * 2): TrafficNpcTuple[] {
    const list: TrafficNpcTuple[] = [];
    for (const npc of this.vehicles) {
      if (!npc.active) continue;
      if (typeof focusZ === 'number' && Math.abs(npc.zPos - focusZ) > maxRadius) continue;
      list.push([
        npc.id,
        round2(npc.xPos),
        round2(npc.zPos),
        round1(npc.speed),
        npc.colorId,
        npc.isBraking,
        npc.turnSignal,
      ]);
    }
    return list;
  }
}
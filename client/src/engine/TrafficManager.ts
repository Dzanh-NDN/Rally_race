import * as THREE from 'three';
import { DriftNotice, TrafficNpcTuple } from '../types/game.types';
import { disposeObject3D } from './disposeObject3D';
import { SoundSynth } from './SoundSynth';
import { CarController } from './CarPhysics';

export const TRAFFIC_POOL_SIZE = 30;
const NEAR_MISS_SPEED_KMH = 120;
const NEAR_MISS_MAX_GAP_X = 1.75;
const NEAR_MISS_MIN_GAP_X = 0.04;
const BLINK_PERIOD_SEC = 0.3;

const NPC_PALETTE = [
  0xe63946, // Đỏ thể thao
  0xf4a261, // Cam đồng
  0x2a9d8f, // Xanh ngọc
  0x457b9d, // Xanh thép
  0xe9c46a, // Vàng cát
  0xf1faee, // Trắng ngọc
  0x64748b, // Xám titan
  0x3b82f6, // Xanh dương
  0x1e293b, // Đen xám
  0xa855f7, // Tím ánh kim
];

type NpcBodyStyle = 'sedan' | 'suv' | 'truck';

interface NpcPoolEntry {
  npcId: number;
  style: NpcBodyStyle;
  halfW: number;
  halfL: number;
  wheelRadius: number;
  active: boolean;
  group: THREE.Group;
  chassis: THREE.Group;
  wheels: THREE.Mesh[];
  frontPivots: THREE.Group[];
  paintMat: THREE.MeshStandardMaterial;
  brakeMat: THREE.MeshStandardMaterial;
  leftSignalMat: THREE.MeshStandardMaterial;
  rightSignalMat: THREE.MeshStandardMaterial;
  targetX: number;
  targetZ: number;
  prevX: number;
  speed: number;
  colorId: number;
  isBraking: 0 | 1;
  turnSignal: -1 | 0 | 1;
  currentSteer: number;
  currentRoll: number;
  collisionCooldown: number;
  nearMissCooldown: number;
}

export interface TrafficManagerOptions {
  scene: THREE.Scene;
  sound: SoundSynth;
  onDriftNotice?: (notice: Omit<DriftNotice, 'id'>) => void;
  onNpcHit?: (npcId: number, pushX: number, pushZ: number, impactSpeed: number) => void;
}

export class TrafficManager {
  private readonly scene: THREE.Scene;
  private readonly sound: SoundSynth;
  private readonly onDriftNotice?: (notice: Omit<DriftNotice, 'id'>) => void;
  private readonly onNpcHit?: (
    npcId: number,
    pushX: number,
    pushZ: number,
    impactSpeed: number
  ) => void;

  private readonly root = new THREE.Group();
  private readonly pool: NpcPoolEntry[] = [];
  private readonly sharedGeometries: THREE.BufferGeometry[] = [];
  private readonly sharedMaterials: THREE.Material[] = [];

  private enabled = false;
  private elapsedTime = 0;
  private bonusScore = 0;
  private nearMissCount = 0;

  constructor(options: TrafficManagerOptions) {
    this.scene = options.scene;
    this.sound = options.sound;
    this.onDriftNotice = options.onDriftNotice;
    this.onNpcHit = options.onNpcHit;

    this.root.visible = false;
    this.scene.add(this.root);
    this.initPool();
  }

  private initPool(): void {
    const tireGeo = new THREE.CylinderGeometry(1, 1, 0.28, 12);
    tireGeo.rotateZ(Math.PI / 2);
    const rimGeo = new THREE.CylinderGeometry(0.58, 0.58, 0.3, 8);
    rimGeo.rotateZ(Math.PI / 2);
    const boxGeo = new THREE.BoxGeometry(1, 1, 1);

    this.sharedGeometries.push(tireGeo, rimGeo, boxGeo);

    const tireMat = new THREE.MeshStandardMaterial({
      color: 0x17191e,
      roughness: 0.85,
      metalness: 0.05,
    });
    const rimMat = new THREE.MeshStandardMaterial({
      color: 0xcbd5e1,
      roughness: 0.3,
      metalness: 0.75,
    });
    const glassMat = new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      roughness: 0.15,
      metalness: 0.55,
    });
    const trimMat = new THREE.MeshStandardMaterial({
      color: 0x1e242e,
      roughness: 0.7,
      metalness: 0.15,
    });
    const cargoMat = new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      roughness: 0.65,
      metalness: 0.1,
    });
    const headLightMat = new THREE.MeshStandardMaterial({
      color: 0xfff8dc,
      emissive: 0xfff3b0,
      emissiveIntensity: 1.8,
      roughness: 0.2,
    });

    this.sharedMaterials.push(tireMat, rimMat, glassMat, trimMat, cargoMat, headLightMat);

    for (let i = 0; i < TRAFFIC_POOL_SIZE; i++) {
      const styleIdx = i % 3;
      const style: NpcBodyStyle = styleIdx === 0 ? 'sedan' : styleIdx === 1 ? 'suv' : 'truck';
      const entry = this.buildNpcEntry(i, style, {
        tireGeo,
        rimGeo,
        boxGeo,
        tireMat,
        rimMat,
        glassMat,
        trimMat,
        cargoMat,
        headLightMat,
      });
      entry.group.visible = false;
      this.root.add(entry.group);
      this.pool.push(entry);
    }
  }

  private buildNpcEntry(
    npcId: number,
    style: NpcBodyStyle,
    shared: {
      tireGeo: THREE.BufferGeometry;
      rimGeo: THREE.BufferGeometry;
      boxGeo: THREE.BufferGeometry;
      tireMat: THREE.Material;
      rimMat: THREE.Material;
      glassMat: THREE.Material;
      trimMat: THREE.Material;
      cargoMat: THREE.Material;
      headLightMat: THREE.Material;
    }
  ): NpcPoolEntry {
    const group = new THREE.Group();
    const chassis = new THREE.Group();
    group.add(chassis);

    const paintMat = new THREE.MeshStandardMaterial({
      color: NPC_PALETTE[npcId % NPC_PALETTE.length],
      roughness: 0.34,
      metalness: 0.45,
    });
    const brakeMat = new THREE.MeshStandardMaterial({
      color: 0x991111,
      emissive: 0xff1111,
      emissiveIntensity: 0.45,
      roughness: 0.25,
    });
    const leftSignalMat = new THREE.MeshStandardMaterial({
      color: 0xb45309,
      emissive: 0xff8c00,
      emissiveIntensity: 0.12,
      roughness: 0.25,
    });
    const rightSignalMat = new THREE.MeshStandardMaterial({
      color: 0xb45309,
      emissive: 0xff8c00,
      emissiveIntensity: 0.12,
      roughness: 0.25,
    });

    const wheelRadius = style === 'truck' ? 0.44 : style === 'suv' ? 0.4 : 0.36;
    const halfW = style === 'truck' ? 1.15 : style === 'suv' ? 0.98 : 0.92;
    const halfL = style === 'truck' ? 3.45 : style === 'suv' ? 2.34 : 2.22;

    const addPart = (
      mat: THREE.Material,
      sx: number,
      sy: number,
      sz: number,
      px: number,
      py: number,
      pz: number,
      rx = 0,
      castShadow = false
    ) => {
      const m = new THREE.Mesh(shared.boxGeo, mat);
      m.scale.set(sx, sy, sz);
      m.position.set(px, py, pz);
      m.rotation.x = rx;
      m.castShadow = castShadow;
      m.receiveShadow = true;
      chassis.add(m);
      return m;
    };

    if (style === 'sedan') {
      // Thân dưới & cản trước/sau
      addPart(paintMat, 1.82, 0.56, 4.35, 0, 0.56, 0, 0, true);
      addPart(shared.trimMat, 1.86, 0.18, 4.46, 0, 0.28, 0);
      // Cabin & kính
      addPart(paintMat, 1.54, 0.48, 2.1, 0, 1.06, -0.15, 0, true);
      addPart(shared.glassMat, 1.46, 0.36, 2.16, 0, 1.04, -0.15);
      addPart(shared.glassMat, 1.42, 0.34, 0.55, 0, 0.98, 0.88, -0.45);
      addPart(shared.glassMat, 1.42, 0.34, 0.5, 0, 0.98, -1.16, 0.42);
    } else if (style === 'suv') {
      addPart(paintMat, 1.94, 0.72, 4.58, 0, 0.68, 0, 0, true);
      addPart(shared.trimMat, 1.98, 0.2, 4.68, 0, 0.32, 0);
      addPart(paintMat, 1.72, 0.6, 2.75, 0, 1.32, -0.32, 0, true);
      addPart(shared.glassMat, 1.66, 0.44, 2.8, 0, 1.3, -0.32);
      addPart(shared.trimMat, 0.08, 0.08, 2.3, 0.68, 1.66, -0.35);
      addPart(shared.trimMat, 0.08, 0.08, 2.3, -0.68, 1.66, -0.35);
    } else {
      // Xe tải thùng (Box Truck)
      addPart(shared.trimMat, 2.1, 0.32, 6.75, 0, 0.48, 0);
      // Đầu cabin (+Z)
      addPart(paintMat, 2.14, 1.35, 1.85, 0, 1.28, 2.42, 0, true);
      addPart(shared.glassMat, 1.98, 0.56, 0.14, 0, 1.52, 3.32);
      addPart(shared.glassMat, 2.16, 0.5, 1.1, 0, 1.52, 2.45);
      // Thùng hàng (-Z)
      addPart(shared.cargoMat, 2.28, 2.15, 4.65, 0, 1.72, -0.95, 0, true);
      addPart(paintMat, 2.3, 0.22, 4.68, 0, 0.74, -0.95);
    }

    // Cụm đèn pha (+Z), đèn hậu phanh (-Z) và 4 cụm xi-nhan vàng cam (+X trái, -X phải)
    const frontZ = halfL + 0.02;
    const rearZ = -halfL - 0.02;
    const lightY = style === 'truck' ? 0.82 : style === 'suv' ? 0.74 : 0.62;
    const lightX = halfW - 0.34;
    const sigX = halfW - 0.12;

    // Đèn pha
    addPart(shared.headLightMat, 0.36, 0.16, 0.06, lightX, lightY, frontZ);
    addPart(shared.headLightMat, 0.36, 0.16, 0.06, -lightX, lightY, frontZ);

    // Đèn hậu phanh (đỏ)
    addPart(brakeMat, 0.42, 0.18, 0.06, lightX - 0.1, lightY, rearZ);
    addPart(brakeMat, 0.42, 0.18, 0.06, -lightX + 0.1, lightY, rearZ);

    // Đèn xi-nhan trái (+X) trước & sau
    addPart(leftSignalMat, 0.2, 0.18, 0.12, sigX, lightY, frontZ);
    addPart(leftSignalMat, 0.22, 0.18, 0.12, sigX, lightY, rearZ);

    // Đèn xi-nhan phải (-X) trước & sau
    addPart(rightSignalMat, 0.2, 0.18, 0.12, -sigX, lightY, frontZ);
    addPart(rightSignalMat, 0.22, 0.18, 0.12, -sigX, lightY, rearZ);

    // 4 bánh xe
    const wheels: THREE.Mesh[] = [];
    const frontPivots: THREE.Group[] = [];
    const axleFrontZ = style === 'truck' ? 2.25 : 1.35;
    const axleRearZ = style === 'truck' ? -2.05 : -1.35;
    const trackX = halfW - 0.06;

    const wheelCoords: Array<{ x: number; z: number; front: boolean }> = [
      { x: trackX, z: axleFrontZ, front: true },
      { x: -trackX, z: axleFrontZ, front: true },
      { x: trackX, z: axleRearZ, front: false },
      { x: -trackX, z: axleRearZ, front: false },
    ];

    for (const wc of wheelCoords) {
      const pivot = new THREE.Group();
      pivot.position.set(wc.x, wheelRadius, wc.z);
      const wheelMesh = new THREE.Mesh(shared.tireGeo, shared.tireMat);
      wheelMesh.scale.set(1, wheelRadius, wheelRadius);
      const rimMesh = new THREE.Mesh(shared.rimGeo, shared.rimMat);
      rimMesh.scale.set(1, wheelRadius, wheelRadius);
      wheelMesh.add(rimMesh);
      pivot.add(wheelMesh);
      group.add(pivot);
      wheels.push(wheelMesh);
      if (wc.front) {
        frontPivots.push(pivot);
      }
    }

    return {
      npcId,
      style,
      halfW,
      halfL,
      wheelRadius,
      active: false,
      group,
      chassis,
      wheels,
      frontPivots,
      paintMat,
      brakeMat,
      leftSignalMat,
      rightSignalMat,
      targetX: 0,
      targetZ: 0,
      prevX: 0,
      speed: 0,
      colorId: npcId % NPC_PALETTE.length,
      isBraking: 0,
      turnSignal: 0,
      currentSteer: 0,
      currentRoll: 0,
      collisionCooldown: 0,
      nearMissCooldown: 0,
    };
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    this.root.visible = enabled;
    if (!enabled) {
      this.reset();
    }
  }

  public reset(): void {
    this.bonusScore = 0;
    this.nearMissCount = 0;
    for (let i = 0; i < this.pool.length; i++) {
      const entry = this.pool[i];
      entry.active = false;
      entry.group.visible = false;
      entry.collisionCooldown = 0;
      entry.nearMissCooldown = 0;
      entry.turnSignal = 0;
      entry.isBraking = 0;
    }
  }

  public getBonusScore(): number {
    return this.bonusScore;
  }

  public getNearMissCount(): number {
    return this.nearMissCount;
  }

  public applyServerSnapshot(tuples: TrafficNpcTuple[]): void {
    if (!this.enabled) return;

    for (let i = 0; i < this.pool.length; i++) {
      this.pool[i].active = false;
    }

    for (let i = 0; i < tuples.length; i++) {
      const t = tuples[i];
      const npcId = t[0];
      if (npcId < 0 || npcId >= this.pool.length) continue;
      const entry = this.pool[npcId];

      const wasVisible = entry.group.visible;
      const nextX = t[1];
      const nextZ = t[2];
      const nextSpeed = t[3];
      const nextColorId = Math.abs(Math.round(t[4])) % NPC_PALETTE.length;
      const nextBraking = t[5] ? 1 : 0;
      const nextSignal: -1 | 0 | 1 = t[6] < 0 ? -1 : t[6] > 0 ? 1 : 0;

      if (entry.colorId !== nextColorId) {
        entry.colorId = nextColorId;
        entry.paintMat.color.setHex(NPC_PALETTE[nextColorId]);
      }

      const jumpDist = Math.abs(nextZ - entry.group.position.z);
      if (!wasVisible || jumpDist > 30) {
        entry.group.position.set(nextX, 0.04, nextZ);
        entry.prevX = nextX;
      }

      entry.targetX = nextX;
      entry.targetZ = nextZ;
      entry.speed = nextSpeed;
      entry.isBraking = nextBraking;
      entry.turnSignal = nextSignal;
      entry.active = true;
      entry.group.visible = true;
    }

    for (let i = 0; i < this.pool.length; i++) {
      if (!this.pool[i].active) {
        this.pool[i].group.visible = false;
      }
    }
  }

  public update(
    dt: number,
    carCtrl: CarController,
    canScoreNearMiss: boolean,
    collisionsEnabled = true
  ): void {
    if (!this.enabled) return;
    this.elapsedTime += dt;

    const blinkOn = Math.floor(this.elapsedTime / BLINK_PERIOD_SEC) % 2 === 0;
    const posAlpha = 1 - Math.exp(-dt * 12);
    const tiltAlpha = 1 - Math.exp(-dt * 10);

    const carPos = carCtrl.car.position;
    const carDim = carCtrl.getDimensions();
    const carVel = carCtrl.getVelocity();
    const carSpeedMs = Math.hypot(carVel.vx, carVel.vz);
    const carSpeedKmh = carSpeedMs * 3.6;
    const carYaw = carCtrl.car.rotation.y;
    const cosY = Math.abs(Math.cos(carYaw));
    const sinY = Math.abs(Math.sin(carYaw));
    // Hình chiếu AABB của xe người chơi theo trục X và Z
    const playerHalfW = carDim.halfW * cosY + carDim.halfL * sinY;
    const playerHalfL = carDim.halfL * cosY + carDim.halfW * sinY;

    for (let i = 0; i < this.pool.length; i++) {
      const npc = this.pool[i];
      if (!npc.active) continue;

      if (npc.collisionCooldown > 0) npc.collisionCooldown = Math.max(0, npc.collisionCooldown - dt);
      if (npc.nearMissCooldown > 0) npc.nearMissCooldown = Math.max(0, npc.nearMissCooldown - dt);

      // Nội suy mượt 60fps + dead reckoning nhẹ theo tốc độ xe NPC
      npc.targetZ += npc.speed * dt;
      const oldX = npc.group.position.x;
      npc.group.position.x += (npc.targetX - oldX) * posAlpha;
      npc.group.position.z += (npc.targetZ - npc.group.position.z) * posAlpha;

      const latVel = dt > 0.001 ? (npc.group.position.x - oldX) / dt : 0;
      const targetSteer = THREE.MathUtils.clamp(latVel * 0.07, -0.26, 0.26);
      npc.currentSteer += (targetSteer - npc.currentSteer) * tiltAlpha;
      npc.group.rotation.y = npc.currentSteer * 0.55;

      const targetRoll = THREE.MathUtils.clamp(-latVel * 0.025, -0.08, 0.08);
      npc.currentRoll += (targetRoll - npc.currentRoll) * tiltAlpha;
      npc.chassis.rotation.z = npc.currentRoll;

      // Xoay bánh xe & đánh lái bánh trước
      const wheelSpin = (npc.speed * dt) / Math.max(0.25, npc.wheelRadius);
      for (let w = 0; w < npc.wheels.length; w++) {
        npc.wheels[w].rotation.x += wheelSpin;
      }
      for (let p = 0; p < npc.frontPivots.length; p++) {
        npc.frontPivots[p].rotation.y = npc.currentSteer;
      }

      // Đèn phanh đỏ
      if (npc.isBraking) {
        npc.brakeMat.color.setHex(0xff2222);
        npc.brakeMat.emissiveIntensity = 3.5;
      } else {
        npc.brakeMat.color.setHex(0x991111);
        npc.brakeMat.emissiveIntensity = 0.45;
      }

      // Đèn xi-nhan trái (-1) / phải (1) nhấp nháy chu kỳ ~0.3s
      const leftOn = npc.turnSignal === -1 && blinkOn;
      const rightOn = npc.turnSignal === 1 && blinkOn;
      npc.leftSignalMat.color.setHex(leftOn ? 0xffb703 : 0x7c3a06);
      npc.leftSignalMat.emissiveIntensity = leftOn ? 4.2 : 0.1;
      npc.rightSignalMat.color.setHex(rightOn ? 0xffb703 : 0x7c3a06);
      npc.rightSignalMat.emissiveIntensity = rightOn ? 4.2 : 0.1;

      if (!collisionsEnabled || !carCtrl.car.visible) {
        continue;
      }

      // Kiểm tra va chạm & Lạng lách (Near-Miss)
      const dx = carPos.x - npc.group.position.x;
      const dz = carPos.z - npc.group.position.z;
      const sumW = playerHalfW + npc.halfW;
      const sumL = playerHalfL + npc.halfL;

      if (Math.abs(dz) > sumL + 2.0 || Math.abs(dx) > sumW + 3.0) {
        continue;
      }

      const overlapX = sumW - Math.abs(dx);
      const overlapZ = sumL - Math.abs(dz);

      if (overlapX > 0 && overlapZ > 0) {
        // Va chạm vật lý với xe NPC
        let nx = 0;
        let nz = 0;
        let pen = 0;
        if (overlapX < overlapZ) {
          nx = dx >= 0 ? 1 : -1;
          pen = overlapX;
        } else {
          nz = dz >= 0 ? 1 : -1;
          pen = overlapZ;
        }

        const impactSpeed = carCtrl.applyCollisionImpulse(nx, nz, pen, 0, npc.speed);
        npc.collisionCooldown = 1.8;
        npc.nearMissCooldown = 2.5;
        if (impactSpeed > 2.5) {
          this.onNpcHit?.(npc.npcId, -nx, -nz, impactSpeed);
        }
      } else if (
        canScoreNearMiss &&
        npc.collisionCooldown <= 0 &&
        npc.nearMissCooldown <= 0 &&
        carSpeedKmh > NEAR_MISS_SPEED_KMH
      ) {
        const gapX = Math.abs(dx) - sumW;
        const longitudinalNear = Math.abs(dz) <= sumL + 0.4;
        if (
          longitudinalNear &&
          gapX >= NEAR_MISS_MIN_GAP_X &&
          gapX <= NEAR_MISS_MAX_GAP_X
        ) {
          npc.nearMissCooldown = 4.0;
          const bonusPts = carSpeedKmh >= 210 ? 500 : carSpeedKmh >= 165 ? 350 : 250;
          this.bonusScore += bonusPts;
          this.nearMissCount += 1;
          this.sound.playDriftBonus();
          this.onDriftNotice?.({
            text: `⚡ LẠNG LÁCH +${bonusPts}! (${Math.round(carSpeedKmh)} km/h)`,
            type: 'bonus',
          });
        }
      }
    }
  }

  public dispose(): void {
    this.scene.remove(this.root);
    disposeObject3D(this.root, this.sharedMaterials);
    for (let i = 0; i < this.sharedGeometries.length; i++) {
      this.sharedGeometries[i].dispose();
    }
    this.pool.length = 0;
  }
}
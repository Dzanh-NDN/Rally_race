import * as THREE from 'three';
import { DriftNotice } from '../types/game.types';
import { SoundSynth } from './SoundSynth';
import { CurveSample, DriftRing, ROAD_HALF, WorldInstance } from './WorldBuilder';

export const DRIFT_RING_BONUS_POINTS = 500;

export interface DriftRingManagerOptions {
  sound: SoundSynth;
  onDriftNotice?: (notice: Omit<DriftNotice, 'id'>) => void;
}

export interface DriftRingUpdateParams {
  dt: number;
  prevCarX: number;
  prevCarZ: number;
  carPos: THREE.Vector3;
  isDriftingNow: boolean;
  canCollect: boolean;
}

function buildFallbackRingsForWorld(
  scene: THREE.Scene,
  world: WorldInstance
): { group: THREE.Group; rings: DriftRing[]; dispose: () => void } | null {
  if (world.mapId !== 'mountain' && world.mapId !== 'circuit') return null;

  const samples: CurveSample[] = world.samples;
  const sampleCount = samples.length - 1;
  if (sampleCount <= 20) return null;

  const minTurnAngle = world.mapId === 'circuit' ? 0.3 : 0.28;
  const ringRadius = world.mapId === 'circuit' ? 6.5 + 1.1 : ROAD_HALF + 1.25;
  const turnAngles = new Float32Array(sampleCount);

  for (let i = 0; i < sampleCount; i++) {
    const sPrev = samples[(i - 10 + sampleCount) % sampleCount];
    const sNext = samples[(i + 10) % sampleCount];
    const crossY = sPrev.ht.x * sNext.ht.z - sPrev.ht.z * sNext.ht.x;
    turnAngles[i] = Math.abs(Math.asin(THREE.MathUtils.clamp(crossY, -1, 1)));
  }

  const candidates: Array<{ idx: number; score: number }> = [];
  for (let i = 0; i < sampleCount; i++) {
    const a = turnAngles[i];
    if (a < minTurnAngle) continue;
    const prevA = turnAngles[(i - 1 + sampleCount) % sampleCount];
    const nextA = turnAngles[(i + 1) % sampleCount];
    if (a >= prevA && a >= nextA) {
      const u = samples[i].u;
      const duStart = Math.min(Math.abs(u - world.startU), 1 - Math.abs(u - world.startU));
      if (duStart * world.curveLength >= 34) {
        candidates.push({ idx: i, score: a });
      }
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  const selectedIndices: number[] = [];
  for (const cand of candidates) {
    const u = samples[cand.idx].u;
    const tooClose = selectedIndices.some((selIdx) => {
      const selU = samples[selIdx].u;
      const du = Math.min(Math.abs(u - selU), 1 - Math.abs(u - selU));
      return du * world.curveLength < 62;
    });
    if (!tooClose) {
      selectedIndices.push(cand.idx);
    }
  }
  selectedIndices.sort((a, b) => a - b);

  if (selectedIndices.length === 0) return null;

  const container = new THREE.Group();
  scene.add(container);

  const amberRingMat = new THREE.MeshStandardMaterial({
    color: 0xffb703,
    emissive: 0xff7b00,
    emissiveIntensity: 0.95,
    roughness: 0.25,
    metalness: 0.2,
    flatShading: true,
  });
  const amberGlowMat = new THREE.MeshBasicMaterial({
    color: 0xffd166,
    transparent: true,
    opacity: 0.3,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const greenRingMat = new THREE.MeshStandardMaterial({
    color: 0x22c55e,
    emissive: 0x00e676,
    emissiveIntensity: 1.0,
    roughness: 0.22,
    metalness: 0.2,
    flatShading: true,
  });
  const greenGlowMat = new THREE.MeshBasicMaterial({
    color: 0x69f0ae,
    transparent: true,
    opacity: 0.36,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const pylonMat = new THREE.MeshLambertMaterial({ color: 0x222831, flatShading: true });

  const outerArchGeo = new THREE.TorusGeometry(ringRadius, 0.24, 6, 14, Math.PI);
  const innerArchGeo = new THREE.TorusGeometry(Math.max(1.5, ringRadius - 0.42), 0.1, 5, 14, Math.PI);
  const glowBandGeo = new THREE.RingGeometry(
    Math.max(1.2, ringRadius - 0.56),
    ringRadius - 0.14,
    14,
    1,
    0,
    Math.PI
  );
  const pylonGeo = new THREE.BoxGeometry(0.64, 1.2, 0.64);
  const beaconGeo = new THREE.OctahedronGeometry(0.32, 0);
  const crownGeo = new THREE.OctahedronGeometry(0.42, 0);

  const rings: DriftRing[] = selectedIndices.map((sampleIdx, ringIdx) => {
    const s = samples[sampleIdx];
    const group = new THREE.Group();
    group.position.set(s.p.x, s.p.y, s.p.z);
    group.rotation.order = 'YXZ';
    group.rotation.y = Math.atan2(s.ht.x, s.ht.z);

    const outerArch = new THREE.Mesh(outerArchGeo, amberRingMat);
    outerArch.position.set(0, 0.5, 0);
    outerArch.castShadow = true;

    const innerArch = new THREE.Mesh(innerArchGeo, amberRingMat);
    innerArch.position.set(0, 0.5, 0);

    const glowBand = new THREE.Mesh(glowBandGeo, amberGlowMat);
    glowBand.position.set(0, 0.5, 0);

    const leftPylon = new THREE.Mesh(pylonGeo, pylonMat);
    leftPylon.position.set(-ringRadius, 0.55, 0);
    leftPylon.castShadow = true;

    const rightPylon = new THREE.Mesh(pylonGeo, pylonMat);
    rightPylon.position.set(ringRadius, 0.55, 0);
    rightPylon.castShadow = true;

    const leftBeacon = new THREE.Mesh(beaconGeo, amberRingMat);
    leftBeacon.position.set(-ringRadius, 1.35, 0);

    const rightBeacon = new THREE.Mesh(beaconGeo, amberRingMat);
    rightBeacon.position.set(ringRadius, 1.35, 0);

    const crown = new THREE.Mesh(crownGeo, amberRingMat);
    crown.position.set(0, ringRadius + 0.95, 0);

    group.add(
      outerArch,
      innerArch,
      glowBand,
      leftPylon,
      rightPylon,
      leftBeacon,
      rightBeacon,
      crown
    );
    container.add(group);

    const ringObj: DriftRing = {
      id: ringIdx,
      u: s.u,
      x: s.p.x,
      y: s.p.y,
      z: s.p.z,
      hx: s.ht.x,
      hz: s.ht.z,
      radius: ringRadius + 0.75,
      collected: false,
      group,
      setCollected: (collected: boolean) => {
        if (ringObj.collected === collected) return;
        ringObj.collected = collected;
        const rMat = collected ? greenRingMat : amberRingMat;
        const gMat = collected ? greenGlowMat : amberGlowMat;
        outerArch.material = rMat;
        innerArch.material = rMat;
        leftBeacon.material = rMat;
        rightBeacon.material = rMat;
        crown.material = rMat;
        glowBand.material = gMat;
      },
    };
    return ringObj;
  });

  const dispose = () => {
    scene.remove(container);
    outerArchGeo.dispose();
    innerArchGeo.dispose();
    glowBandGeo.dispose();
    pylonGeo.dispose();
    beaconGeo.dispose();
    crownGeo.dispose();
    amberRingMat.dispose();
    amberGlowMat.dispose();
    greenRingMat.dispose();
    greenGlowMat.dispose();
    pylonMat.dispose();
  };

  return { group: container, rings, dispose };
}

export class DriftRingManager {
  private readonly sound: SoundSynth;
  private readonly onDriftNotice?: (notice: Omit<DriftNotice, 'id'>) => void;

  private world: WorldInstance | null = null;
  private activeRings: DriftRing[] = [];
  private localCleanup: (() => void) | null = null;
  private driftScore = 0;
  private driftRings = 0;
  private elapsedTime = 0;
  private readonly missedRingIds = new Set<number>();
  private readonly originalMaterials = new Map<
    number,
    { ringMat: THREE.Material; glowMat: THREE.Material }
  >();
  private readonly redRingMat = new THREE.MeshStandardMaterial({
    color: 0xef4444,
    emissive: 0xd62828,
    emissiveIntensity: 0.95,
    roughness: 0.25,
    metalness: 0.2,
    flatShading: true,
  });
  private readonly redGlowMat = new THREE.MeshBasicMaterial({
    color: 0xf87171,
    transparent: true,
    opacity: 0.32,
    side: THREE.DoubleSide,
    depthWrite: false,
  });

  constructor(options: DriftRingManagerOptions) {
    this.sound = options.sound;
    this.onDriftNotice = options.onDriftNotice;
  }

  public attachWorld(scene: THREE.Scene, world: WorldInstance): void {
    this.disposeLocalRings();
    this.world = world;

    if (world.driftRings.length > 0) {
      this.activeRings = world.driftRings;
    } else if (world.mapId === 'mountain' || world.mapId === 'circuit') {
      const built = buildFallbackRingsForWorld(scene, world);
      if (built) {
        this.activeRings = built.rings;
        this.localCleanup = built.dispose;
      } else {
        this.activeRings = [];
      }
    } else {
      this.activeRings = [];
    }

    this.originalMaterials.clear();
    for (const ring of this.activeRings) {
      const outerArch = ring.group.children[0] as THREE.Mesh | undefined;
      const glowBand = ring.group.children[2] as THREE.Mesh | undefined;
      if (outerArch && glowBand) {
        this.originalMaterials.set(ring.id, {
          ringMat: outerArch.material as THREE.Material,
          glowMat: glowBand.material as THREE.Material,
        });
      }
    }

    this.reset();
  }

  public reset(): void {
    this.driftScore = 0;
    this.driftRings = 0;
    for (const ring of this.activeRings) {
      if (this.missedRingIds.has(ring.id)) {
        this.setRingMissedVisual(ring, false);
      }
      ring.setCollected(false);
    }
    this.missedRingIds.clear();
    this.world?.resetDriftRings();
  }

  public getScore(): number {
    return this.driftScore;
  }

  public getCollectedCount(): number {
    return this.driftRings;
  }

  public getRings(): DriftRing[] {
    return this.activeRings;
  }

  public update(params: DriftRingUpdateParams): void {
    if (this.activeRings.length === 0) return;

    const { dt, prevCarX, prevCarZ, carPos, isDriftingNow, canCollect } = params;
    this.elapsedTime += dt;
    this.animateRings(dt);

    if (!canCollect) return;

    const cx = carPos.x;
    const cy = carPos.y;
    const cz = carPos.z;

    for (const ring of this.activeRings) {
      if (ring.collected || this.missedRingIds.has(ring.id)) continue;
      if (Math.abs(cy - ring.y) > 4.8) continue;

      const rx = -ring.hz;
      const rz = ring.hx;
      const dxCurr = cx - ring.x;
      const dzCurr = cz - ring.z;
      const latDist = Math.abs(dxCurr * rx + dzCurr * rz);
      if (latDist > ring.radius) continue;

      const dPrev = (prevCarX - ring.x) * ring.hx + (prevCarZ - ring.z) * ring.hz;
      const dCurr = dxCurr * ring.hx + dzCurr * ring.hz;
      const crossedPlane =
        (dPrev <= 0 && dCurr >= 0) ||
        (dPrev >= 0 && dCurr <= 0) ||
        Math.abs(dCurr) <= 2.1;

      if (!crossedPlane) continue;

      if (isDriftingNow) {
        ring.setCollected(true);
        this.driftScore += DRIFT_RING_BONUS_POINTS;
        this.driftRings += 1;
        this.sound.playDriftBonus();
        this.onDriftNotice?.({
          text: '+500 DRIFT BONUS!',
          type: 'bonus',
        });
      } else {
        // Chỉ khóa vòng & chuyển đỏ khi xe thực sự băng qua mặt phẳng vòng mà không drift
        const passedThroughPlane =
          (dPrev <= 0 && dCurr > 0) || (dPrev >= 0 && dCurr < 0);
        if (!passedThroughPlane) continue;

        this.missedRingIds.add(ring.id);
        this.setRingMissedVisual(ring, true);
        this.onDriftNotice?.({
          text: 'Cần Drift để ăn vòng!',
          type: 'hint',
        });
      }
    }
  }

  private setRingMissedVisual(ring: DriftRing, missed: boolean): void {
    const children = ring.group.children;
    const orig = this.originalMaterials.get(ring.id);
    const rMat = missed ? this.redRingMat : orig?.ringMat;
    const gMat = missed ? this.redGlowMat : orig?.glowMat;

    if (rMat) {
      [0, 1, 5, 6, 7].forEach((idx) => {
        const mesh = children[idx] as THREE.Mesh | undefined;
        if (mesh) mesh.material = rMat;
      });
    }
    if (gMat) {
      const glowBand = children[2] as THREE.Mesh | undefined;
      if (glowBand) glowBand.material = gMat;
    }
  }

  private animateRings(dt: number): void {
    const spin = dt * 2.1;
    for (let i = 0; i < this.activeRings.length; i++) {
      const ring = this.activeRings[i];
      const children = ring.group.children;
      const leftBeacon = children[5];
      const rightBeacon = children[6];
      const crown = children[7];

      if (leftBeacon) leftBeacon.rotation.y += spin;
      if (rightBeacon) rightBeacon.rotation.y -= spin;
      if (crown) {
        crown.rotation.y += spin * 1.2;
        crown.position.y = ring.radius + 0.2 + Math.sin(this.elapsedTime * 3.2 + ring.id) * 0.14;
      }

      const glowMesh = children[2] as THREE.Mesh | undefined;
      const glowMat = glowMesh?.material as THREE.MeshBasicMaterial | undefined;
      if (glowMat && glowMat.transparent && !ring.collected && !this.missedRingIds.has(ring.id)) {
        glowMat.opacity = 0.24 + Math.sin(this.elapsedTime * 3.6 + ring.id * 0.9) * 0.08;
      }
    }
  }

  private disposeLocalRings(): void {
    if (this.localCleanup) {
      this.localCleanup();
      this.localCleanup = null;
    }
  }

  public dispose(): void {
    this.disposeLocalRings();
    this.redRingMat.dispose();
    this.redGlowMat.dispose();
    this.activeRings = [];
    this.missedRingIds.clear();
    this.originalMaterials.clear();
    this.world = null;
  }
}
import * as THREE from 'three';
import { CameraMode, RoomMode, SpectatorViewMode } from '../types/game.types';
import { CarState } from './CarPhysics';
import { CAM_NAMES, InputManager } from './InputManager';
import { RemotePlayerManager } from './RemotePlayerManager';
import { SurfaceInfo, WorldInstance } from './WorldBuilder';

const UP = new THREE.Vector3(0, 1, 0);
const BASE_FOV = 62;
const COCKPIT_FOV = 78;
const MAX_SPEED_FOV_BOOST = 8;
const SPECTATE_SWITCH_DELAY_MS = 500;
const MIN_FREE_CAM_SPEED = 8;
const MAX_FREE_CAM_SPEED = 220;
const MIN_FREE_CAM_FOV = 30;
const MAX_FREE_CAM_FOV = 105;
const MIN_ORBIT_DIST = 5.2;
const MAX_ORBIT_DIST = 24;

export interface PipViewportRect {
  left: number;
  top: number;
  width: number;
  height: number;
  bottomY: number;
}

export function getPipMirrorRect(
  viewportWidth: number,
  viewportHeight: number
): PipViewportRect {
  const width = Math.round(Math.min(310, Math.max(180, viewportWidth * 0.23)));
  const height = Math.round(Math.min(116, Math.max(68, width * 0.37)));
  const top = 14;
  const left = Math.round((viewportWidth - width) * 0.5);
  const bottomY = Math.max(0, Math.round(viewportHeight - top - height));
  return { left, top, width, height, bottomY };
}

export interface CameraControllerOptions {
  camera: THREE.PerspectiveCamera;
  sun: THREE.DirectionalLight;
  getCar: () => THREE.Group;
  getSurfaceInfo: (x: number, z: number) => SurfaceInfo;
  remotePlayers: RemotePlayerManager;
  onCameraChange?: (mode: CameraMode, name: string) => void;
}

export interface SpectateContext {
  mode: RoomMode | undefined;
  raceLapFinished: boolean;
  raceEnded: boolean;
  raceStatus: string;
  isSpectatorRole?: boolean;
  carState: CarState;
  onSyncNeeded: () => void;
}

export interface FreeCamMoveInput {
  forward: number;
  right: number;
  up: number;
  boost: boolean;
}

export class CameraController {
  private readonly camera: THREE.PerspectiveCamera;
  private readonly sun: THREE.DirectionalLight;
  private readonly getCar: () => THREE.Group;
  private readonly getSurfaceInfo: (x: number, z: number) => SurfaceInfo;
  private readonly remotePlayers: RemotePlayerManager;
  private readonly onCameraChange?: (mode: CameraMode, name: string) => void;

  private inputManager: InputManager | null = null;
  private camMode: CameraMode = 0;
  private camBlend = 1;
  private currentFov = BASE_FOV;
  private orbitAngle = 0.75;
  private spectateTargetId: string | null = null;
  private lastSpectateCamTargetId: string | null = null;
  private preSpectateCamMode: CameraMode = 0;
  private spectateCamOverride = false;
  private finishedAtPerfMs: number | null = null;
  private readonly finishViewCenterVec = new THREE.Vector3();
  private hasFinishViewCenter = false;

  private spectatorViewMode: SpectatorViewMode = 'follow';
  private followOrbitActive = false;
  private followOrbitYaw = 0;
  private followOrbitPitch = 0.28;
  private followOrbitDist = 10.2;

  private readonly freeCamPos = new THREE.Vector3(0, 14, -30);
  private readonly freeCamVel = new THREE.Vector3();
  private freeCamYaw = 0;
  private freeCamPitch = -0.18;
  private freeCamSpeed = 42;
  private freeCamFov = BASE_FOV;
  private worldBounds = {
    minX: -900,
    maxX: 900,
    minZ: -900,
    maxZ: 900,
    isEndlessHighway: false,
  };

  private readonly camTarget = new THREE.Vector3();
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpLook = new THREE.Vector3();
  private readonly tmpOffset = new THREE.Vector3();
  private readonly tmpLookOffset = new THREE.Vector3(0, 1.35, 0);
  private readonly tmpFreeForward = new THREE.Vector3();
  private readonly tmpFreeRight = new THREE.Vector3();
  private readonly tmpFreeWish = new THREE.Vector3();
  private readonly orbitLookTarget = new THREE.Vector3();
  private readonly orbitCamGoal = new THREE.Vector3();
  private readonly pipPos = new THREE.Vector3();
  private readonly pipLook = new THREE.Vector3();

  constructor(options: CameraControllerOptions) {
    this.camera = options.camera;
    this.sun = options.sun;
    this.getCar = options.getCar;
    this.getSurfaceInfo = options.getSurfaceInfo;
    this.remotePlayers = options.remotePlayers;
    this.onCameraChange = options.onCameraChange;
  }

  public setInputManager(inputManager: InputManager): void {
    this.inputManager = inputManager;
    this.camMode = inputManager.getCameraMode();
  }

  public getMode(): CameraMode {
    return this.camMode;
  }

  public getModeName(): string {
    return CAM_NAMES[this.camMode];
  }

  public getSpectateTargetId(): string | null {
    return this.spectateTargetId;
  }

  public getPreSpectateMode(): CameraMode {
    return this.preSpectateCamMode;
  }

  public getFinishViewCenter(): THREE.Vector3 | null {
    return this.hasFinishViewCenter ? this.finishViewCenterVec : null;
  }

  public setFinishViewCenter(center: THREE.Vector3 | null): void {
    if (center) {
      this.finishViewCenterVec.copy(center);
      this.hasFinishViewCenter = true;
    } else {
      this.hasFinishViewCenter = false;
    }
  }

  public setFinishedAt(perfMs: number | null): void {
    this.finishedAtPerfMs = perfMs;
  }

  public setOrbitAngle(angle: number): void {
    this.orbitAngle = angle;
  }

  public setMode(mode: CameraMode): void {
    this.camMode = mode;
    this.camBlend = 0;
    if (this.inputManager && this.inputManager.getCameraMode() !== mode) {
      this.inputManager.setCameraMode(mode);
      return;
    }
    this.applyModeSideEffects(mode, CAM_NAMES[mode]);
  }

  public cycleMode(): void {
    if (this.inputManager) {
      this.inputManager.cycleCameraMode();
      return;
    }
    const next = ((this.camMode + 1) % 4) as CameraMode;
    this.setMode(next);
  }

  public syncModeFromInput(mode: CameraMode, name: string): void {
    this.camMode = mode;
    this.camBlend = 0;
    this.applyModeSideEffects(mode, name);
  }

  private applyModeSideEffects(mode: CameraMode, name: string): void {
    this.followOrbitActive = false;
    if (this.spectateTargetId) {
      this.remotePlayers.setNameplateVisible(this.spectateTargetId, mode === 0 || mode === 3);
    }
    this.onCameraChange?.(mode, name);
  }

  public computeWorldBounds(world: WorldInstance): void {
    const isEndlessHighway = world.mapId === 'endless_highway';
    if (isEndlessHighway || !world.samples || world.samples.length === 0) {
      this.worldBounds = {
        minX: isEndlessHighway ? -280 : -900,
        maxX: isEndlessHighway ? 280 : 900,
        minZ: -900,
        maxZ: 900,
        isEndlessHighway,
      };
      return;
    }
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < world.samples.length; i++) {
      const p = world.samples[i].p;
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.z < minZ) minZ = p.z;
      if (p.z > maxZ) maxZ = p.z;
    }
    const pad = 340;
    this.worldBounds = {
      minX: minX - pad,
      maxX: maxX + pad,
      minZ: minZ - pad,
      maxZ: maxZ + pad,
      isEndlessHighway: false,
    };
  }

  public getSpectatorViewMode(): SpectatorViewMode {
    return this.spectatorViewMode;
  }

  public setSpectatorViewMode(mode: SpectatorViewMode): void {
    if (this.spectatorViewMode === mode) return;
    this.spectatorViewMode = mode;
    if (mode === 'free') {
      this.enterFreeCamFromCurrent();
    } else {
      this.freeCamVel.set(0, 0, 0);
      this.followOrbitActive = false;
    }
  }

  public getFreeCamSpeed(): number {
    return this.freeCamSpeed;
  }

  public adjustFreeCamSpeed(deltaSteps: number): number {
    this.freeCamSpeed = THREE.MathUtils.clamp(
      Math.round(this.freeCamSpeed + deltaSteps * 5),
      MIN_FREE_CAM_SPEED,
      MAX_FREE_CAM_SPEED
    );
    return this.freeCamSpeed;
  }

  public getFreeCamFov(): number {
    return this.freeCamFov;
  }

  public adjustFreeCamFov(deltaSteps: number): number {
    this.freeCamFov = THREE.MathUtils.clamp(
      Math.round(this.freeCamFov + deltaSteps * 3),
      MIN_FREE_CAM_FOV,
      MAX_FREE_CAM_FOV
    );
    return this.freeCamFov;
  }

  public adjustFollowOrbitDistance(deltaSteps: number): void {
    this.followOrbitActive = true;
    if (this.camMode !== 0) {
      this.setMode(0);
      this.followOrbitActive = true;
    }
    this.followOrbitDist = THREE.MathUtils.clamp(
      this.followOrbitDist + deltaSteps * 0.9,
      MIN_ORBIT_DIST,
      MAX_ORBIT_DIST
    );
  }

  public resetFollowOrbit(): void {
    this.followOrbitActive = false;
    this.followOrbitYaw = 0;
    this.followOrbitPitch = 0.28;
    this.followOrbitDist = 10.2;
  }

  public addSpectatorLookDelta(dx: number, dy: number): void {
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
    if (this.spectatorViewMode === 'free') {
      this.freeCamYaw -= dx * 0.0028;
      this.freeCamPitch = THREE.MathUtils.clamp(this.freeCamPitch - dy * 0.0028, -1.42, 1.42);
    } else {
      if (this.camMode !== 0) {
        this.setMode(0);
      }
      this.followOrbitActive = true;
      this.followOrbitYaw -= dx * 0.0052;
      this.followOrbitPitch = THREE.MathUtils.clamp(
        this.followOrbitPitch + dy * 0.0042,
        -0.06,
        1.15
      );
    }
  }

  public enterFreeCamFromCurrent(): void {
    this.camera.getWorldDirection(this.tmpFreeForward);
    const len = this.tmpFreeForward.length();
    if (len > 0.001) {
      this.tmpFreeForward.divideScalar(len);
      this.freeCamYaw = Math.atan2(this.tmpFreeForward.x, this.tmpFreeForward.z);
      this.freeCamPitch = Math.asin(THREE.MathUtils.clamp(this.tmpFreeForward.y, -0.98, 0.98));
    }
    this.freeCamPos.copy(this.camera.position);
    const groundY = this.getSurfaceInfo(this.freeCamPos.x, this.freeCamPos.z).y;
    if (this.freeCamPos.y < groundY + 1.5) {
      this.freeCamPos.y = groundY + 1.5;
    }
    this.freeCamVel.set(0, 0, 0);
  }

  public setFreeCamPose(x: number, y: number, z: number, yaw = 0, pitch = -0.18): void {
    this.freeCamPos.set(x, y, z);
    this.freeCamYaw = yaw;
    this.freeCamPitch = THREE.MathUtils.clamp(pitch, -1.42, 1.42);
    this.freeCamVel.set(0, 0, 0);
    this.camera.position.copy(this.freeCamPos);
    const cosP = Math.cos(this.freeCamPitch);
    this.tmpLook.set(
      this.freeCamPos.x + Math.sin(this.freeCamYaw) * cosP * 20,
      this.freeCamPos.y + Math.sin(this.freeCamPitch) * 20,
      this.freeCamPos.z + Math.cos(this.freeCamYaw) * cosP * 20
    );
    this.camera.lookAt(this.tmpLook);
    this.updateDynamicFov(this.freeCamFov, 1);
    this.updateSunTarget(this.freeCamPos);
  }

  public updateFreeCam(dt: number, input: FreeCamMoveInput): THREE.Vector3 {
    const safeDt = Math.min(0.1, Math.max(0.001, dt));
    const cosP = Math.cos(this.freeCamPitch);
    const sinP = Math.sin(this.freeCamPitch);
    this.tmpFreeForward.set(
      Math.sin(this.freeCamYaw) * cosP,
      sinP,
      Math.cos(this.freeCamYaw) * cosP
    ).normalize();
    this.tmpFreeRight.crossVectors(this.tmpFreeForward, UP);
    if (this.tmpFreeRight.lengthSq() < 1e-6) {
      this.tmpFreeRight.set(-Math.cos(this.freeCamYaw), 0, Math.sin(this.freeCamYaw));
    } else {
      this.tmpFreeRight.normalize();
    }

    this.tmpFreeWish.set(0, 0, 0);
    if (input.forward !== 0) {
      this.tmpFreeWish.addScaledVector(this.tmpFreeForward, input.forward);
    }
    if (input.right !== 0) {
      this.tmpFreeWish.addScaledVector(this.tmpFreeRight, input.right);
    }
    if (input.up !== 0) {
      this.tmpFreeWish.y += input.up;
    }

    const wishLen = this.tmpFreeWish.length();
    if (wishLen > 1) {
      this.tmpFreeWish.divideScalar(wishLen);
    }

    const targetSpeed = this.freeCamSpeed * (input.boost ? 2.4 : 1.0);
    this.tmpFreeWish.multiplyScalar(targetSpeed);

    const smooth = 1 - Math.exp(-safeDt * 10);
    this.freeCamVel.lerp(this.tmpFreeWish, smooth);
    this.freeCamPos.addScaledVector(this.freeCamVel, safeDt);

    this.freeCamPos.x = THREE.MathUtils.clamp(
      this.freeCamPos.x,
      this.worldBounds.minX,
      this.worldBounds.maxX
    );
    if (this.worldBounds.isEndlessHighway) {
      if (this.freeCamPos.z < -300) {
        this.freeCamPos.z = -300;
        if (this.freeCamVel.z < 0) this.freeCamVel.z = 0;
      }
    } else {
      this.freeCamPos.z = THREE.MathUtils.clamp(
        this.freeCamPos.z,
        this.worldBounds.minZ,
        this.worldBounds.maxZ
      );
    }

    const groundY = this.getSurfaceInfo(this.freeCamPos.x, this.freeCamPos.z).y;
    const minY = groundY + 1.25;
    const maxY = Math.min(260, groundY + 185);
    if (this.freeCamPos.y < minY) {
      this.freeCamPos.y = minY;
      if (this.freeCamVel.y < 0) this.freeCamVel.y = 0;
    } else if (this.freeCamPos.y > maxY) {
      this.freeCamPos.y = maxY;
      if (this.freeCamVel.y > 0) this.freeCamVel.y = 0;
    }

    this.camera.position.copy(this.freeCamPos);
    this.tmpLook.copy(this.freeCamPos).addScaledVector(this.tmpFreeForward, 20);
    this.camera.lookAt(this.tmpLook);
    this.updateDynamicFov(this.freeCamFov, safeDt);
    this.updateSunTarget(this.freeCamPos);
    return this.freeCamPos;
  }

  public isSpectateAllowed(
    mode: RoomMode | undefined,
    raceLapFinished: boolean,
    raceEnded: boolean,
    isSpectatorRole = false
  ): boolean {
    if (isSpectatorRole) return !raceEnded;
    if (mode !== 'RACE') return false;
    return raceLapFinished && !raceEnded;
  }

  public setSpectateTarget(playerId: string | null, ctx: SpectateContext): void {
    const isSpecRole = Boolean(ctx.isSpectatorRole);
    if (
      playerId !== null &&
      !this.isSpectateAllowed(ctx.mode, ctx.raceLapFinished, ctx.raceEnded, isSpecRole)
    ) {
      return;
    }
    if (playerId === null && (isSpecRole || (ctx.raceLapFinished && !ctx.raceEnded))) {
      if (!isSpecRole) return;
    }
    if (
      !isSpecRole &&
      ctx.raceLapFinished &&
      this.finishedAtPerfMs !== null &&
      performance.now() - this.finishedAtPerfMs < SPECTATE_SWITCH_DELAY_MS
    ) {
      return;
    }
    if (playerId) {
      const targetMesh = this.remotePlayers.getPlayerMesh(playerId);
      if (!targetMesh || !targetMesh.visible) return;
    }
    this.applySpectateTarget(playerId, ctx);
  }

  public applySpectateTarget(playerId: string | null, ctx: SpectateContext): void {
    if (this.lastSpectateCamTargetId && this.lastSpectateCamTargetId !== playerId) {
      this.remotePlayers.setNameplateVisible(this.lastSpectateCamTargetId, true);
      this.lastSpectateCamTargetId = null;
    }
    this.spectateTargetId = playerId;
    this.lastSpectateCamTargetId = playerId;
    if (playerId) {
      this.inputManager?.clearInputs();
      this.inputManager?.resetSteer();
      this.inputManager?.releasePointerLock();
      this.remotePlayers.setNameplateVisible(playerId, this.camMode === 0 || this.camMode === 3);
      const targetMesh = this.remotePlayers.getPlayerMesh(playerId);
      if (targetMesh) {
        this.updateFollowCamera(true, 0, null, targetMesh, 0);
      }
    } else if (!ctx.raceLapFinished && !ctx.raceEnded) {
      this.updateFollowCamera(true, 0, ctx.carState, null, 0);
    }
    ctx.onSyncNeeded();
  }

  public enterFinishedSpectatorMode(ctx: SpectateContext): void {
    if (ctx.raceEnded || !ctx.raceLapFinished || ctx.raceStatus !== 'RACING') return;
    const activeIds = this.remotePlayers.getActiveSpectateIds(ctx.mode);
    if (activeIds.length > 0) {
      if (!this.spectateCamOverride) {
        this.preSpectateCamMode = this.camMode;
        this.spectateCamOverride = true;
      }
      this.setMode(2);
      this.applySpectateTarget(activeIds[0], ctx);
    } else {
      this.applySpectateTarget(null, ctx);
    }
  }

  public clearSpectate(ctx: SpectateContext): void {
    if (this.lastSpectateCamTargetId) {
      this.remotePlayers.setNameplateVisible(this.lastSpectateCamTargetId, true);
      this.lastSpectateCamTargetId = null;
    }
    this.spectateTargetId = null;
    this.restoreCameraAfterSpectate();
    if (!ctx.raceLapFinished && !ctx.raceEnded) {
      this.updateFollowCamera(true, 0, ctx.carState, null, 0);
    }
    ctx.onSyncNeeded();
  }

  public restoreCameraAfterSpectate(): void {
    if (!this.spectateCamOverride) return;
    this.spectateCamOverride = false;
    this.setMode(this.preSpectateCamMode);
  }

  public resetSpectateState(restoreMode = true): void {
    if (this.lastSpectateCamTargetId) {
      this.remotePlayers.setNameplateVisible(this.lastSpectateCamTargetId, true);
      this.lastSpectateCamTargetId = null;
    }
    this.spectateTargetId = null;
    this.spectatorViewMode = 'follow';
    this.followOrbitActive = false;
    this.followOrbitYaw = 0;
    this.followOrbitPitch = 0.28;
    this.followOrbitDist = 10.2;
    this.freeCamVel.set(0, 0, 0);
    this.freeCamFov = BASE_FOV;
    this.hasFinishViewCenter = false;
    this.finishedAtPerfMs = null;
    if (restoreMode) {
      this.restoreCameraAfterSpectate();
    } else {
      this.spectateCamOverride = false;
      this.setMode(this.preSpectateCamMode);
    }
  }

  public updateFollowCamera(
    snap: boolean,
    dt: number,
    carState?: CarState | null,
    overrideTarget?: THREE.Object3D | null,
    speedKmh = 0
  ): void {
    const car = overrideTarget || this.getCar();
    car.updateMatrixWorld();

    const activeCamMode = this.camMode;
    const speedMs = Math.abs(speedKmh) / 3.6;

    if (activeCamMode === 0) {
      if (overrideTarget && this.followOrbitActive) {
        const horizDist = Math.cos(this.followOrbitPitch) * this.followOrbitDist;
        const vertDist = Math.sin(this.followOrbitPitch) * this.followOrbitDist + 1.4;
        const yawAngle = car.rotation.y + this.followOrbitYaw;
        this.tmpPos.set(
          car.position.x - Math.sin(yawAngle) * horizDist,
          car.position.y + vertDist,
          car.position.z - Math.cos(yawAngle) * horizDist
        );
        const minY = this.getSurfaceInfo(this.tmpPos.x, this.tmpPos.z).y + 1.2;
        if (this.tmpPos.y < minY) this.tmpPos.y = minY;
        this.tmpLook.copy(car.position).add(this.tmpLookOffset);
      } else {
        const speedPullback = THREE.MathUtils.clamp(speedMs * 0.032, 0, 1.45);
        this.tmpOffset.set(0, 4.2, -(9.8 + speedPullback)).applyAxisAngle(UP, car.rotation.y);
        this.tmpPos.copy(car.position).add(this.tmpOffset);
        this.tmpPos.y += Math.sin(car.rotation.x) * 3.2;
        const minY = this.getSurfaceInfo(this.tmpPos.x, this.tmpPos.z).y + 1.6;
        if (this.tmpPos.y < minY) this.tmpPos.y = minY;
        this.tmpLook.copy(car.position).add(this.tmpLookOffset);
      }
    } else if (activeCamMode === 1) {
      this.tmpPos.set(0, 1.24, 1.15).applyMatrix4(car.matrixWorld);
      this.tmpLook.set(0, 1.06, 16.0).applyMatrix4(car.matrixWorld);
    } else if (activeCamMode === 2) {
      const eye = car.userData?.cockpitEyePos as
        | { x: number; y: number; z: number }
        | undefined;
      const eyeX = eye ? eye.x : 0.38;
      const eyeY = eye ? eye.y : 1.38;
      const eyeZ = eye ? eye.z : -0.04;
      this.tmpPos.set(eyeX, eyeY, eyeZ).applyMatrix4(car.matrixWorld);
      this.tmpLook.set(eyeX, eyeY - 0.32, 14.0).applyMatrix4(car.matrixWorld);
    } else {
      this.tmpPos.set(0, 1.98, 2.85).applyMatrix4(car.matrixWorld);
      const minY = this.getSurfaceInfo(this.tmpPos.x, this.tmpPos.z).y + 0.85;
      if (this.tmpPos.y < minY) this.tmpPos.y = minY;
      this.tmpLook.set(0, 1.38, -16.0).applyMatrix4(car.matrixWorld);
    }

    if (snap) {
      this.camera.position.copy(this.tmpPos);
      this.camTarget.copy(this.tmpLook);
      this.camBlend = 1;
    } else if (activeCamMode === 0) {
      const followSharpness = 6.5 + THREE.MathUtils.clamp(speedMs * 0.08, 0, 4.5);
      const lookSharpness = 10 + THREE.MathUtils.clamp(speedMs * 0.1, 0, 5);
      this.camera.position.lerp(this.tmpPos, 1 - Math.exp(-dt * followSharpness));
      this.camTarget.lerp(this.tmpLook, 1 - Math.exp(-dt * lookSharpness));
      this.camBlend = Math.min(1, this.camBlend + dt * 3);
    } else {
      if (this.camBlend < 1) {
        this.camBlend = Math.min(1, this.camBlend + dt * 3.8);
        const alpha = 1 - Math.exp(-dt * 12);
        this.camera.position.lerp(this.tmpPos, alpha);
        this.camTarget.lerp(this.tmpLook, alpha);
        if (this.camera.position.distanceTo(this.tmpPos) < 0.05) this.camBlend = 1;
      } else {
        this.camera.position.copy(this.tmpPos);
        this.camTarget.copy(this.tmpLook);
      }
    }

    if (carState && carState.crashShake > 0.005) {
      const amp = carState.crashShake * (activeCamMode === 0 || activeCamMode === 3 ? 0.3 : 0.16);
      this.camera.position.x += (Math.random() - 0.5) * amp;
      this.camera.position.y += (Math.random() - 0.5) * amp;
      this.camera.position.z += (Math.random() - 0.5) * amp;
      carState.crashShake *= Math.exp(-dt * 11);
    } else if (carState) {
      carState.crashShake = 0;
    }

    const targetFov =
      activeCamMode === 2
        ? COCKPIT_FOV +
          (!overrideTarget
            ? THREE.MathUtils.clamp((Math.abs(speedKmh) - 60) * 0.025, 0, 3)
            : 0)
        : BASE_FOV +
          ((activeCamMode === 0 || activeCamMode === 3) && !overrideTarget
            ? THREE.MathUtils.clamp((Math.abs(speedKmh) - 45) * 0.045, 0, MAX_SPEED_FOV_BOOST)
            : 0);
    this.updateDynamicFov(targetFov, snap ? 1 : dt);

    this.camera.lookAt(this.camTarget);
    this.updateSunTarget(car.position);
  }

  public updateFrontPipCamera(
    pipCamera: THREE.PerspectiveCamera,
    overrideTarget?: THREE.Object3D | null
  ): void {
    const car = overrideTarget || this.getCar();
    car.updateMatrixWorld();
    this.pipPos.set(0, 1.12, 2.7).applyMatrix4(car.matrixWorld);
    const minY = this.getSurfaceInfo(this.pipPos.x, this.pipPos.z).y + 0.55;
    if (this.pipPos.y < minY) this.pipPos.y = minY;
    this.pipLook.set(0, 0.98, 28.0).applyMatrix4(car.matrixWorld);
    pipCamera.position.copy(this.pipPos);
    pipCamera.lookAt(this.pipLook);
  }

  public updateOrbitCamera(
    dt: number,
    speed = 0.48,
    center?: THREE.Vector3 | null,
    radius = 5.6,
    height = 1.85
  ): void {
    this.orbitAngle += dt * speed;
    const carPos = center || this.getCar().position;
    const camX = carPos.x + Math.sin(this.orbitAngle) * radius;
    const camZ = carPos.z + Math.cos(this.orbitAngle) * radius;
    const groundMinY = this.getSurfaceInfo(camX, camZ).y + 0.9;
    const camY = Math.max(groundMinY, carPos.y + height);
    this.orbitCamGoal.set(camX, camY, camZ);
    this.camera.position.lerp(this.orbitCamGoal, 1 - Math.exp(-dt * 8));
    this.orbitLookTarget.set(carPos.x, carPos.y + 0.85, carPos.z);
    this.updateDynamicFov(BASE_FOV, dt);
    this.camera.lookAt(this.orbitLookTarget);
    this.updateSunTarget(carPos);
  }

  public updateSpectating(dt: number, ctx: SpectateContext, targetSpeedKmh = 0): void {
    if (!this.spectateTargetId) return;
    const targetMesh = this.remotePlayers.getPlayerMesh(this.spectateTargetId);
    if (targetMesh && targetMesh.visible) {
      this.updateFollowCamera(false, dt, null, targetMesh, targetSpeedKmh);
    } else {
      const nextIds = this.remotePlayers.getActiveSpectateIds(ctx.mode);
      this.applySpectateTarget(nextIds[0] || null, ctx);
    }
  }

  public updateSunTarget(focusPos: THREE.Vector3): void {
    this.sun.position.set(focusPos.x + 40, focusPos.y + 60, focusPos.z + 25);
    this.sun.target.position.copy(focusPos);
  }

  private updateDynamicFov(targetFov: number, dt: number): void {
    const nextFov =
      dt >= 1
        ? targetFov
        : THREE.MathUtils.lerp(this.currentFov, targetFov, 1 - Math.exp(-dt * 6));
    if (Math.abs(nextFov - this.camera.fov) > 0.02) {
      this.currentFov = nextFov;
      this.camera.fov = nextFov;
      this.camera.updateProjectionMatrix();
    }
  }
}
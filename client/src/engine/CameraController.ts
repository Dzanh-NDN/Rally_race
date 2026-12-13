import * as THREE from 'three';
import { CameraMode, RoomMode } from '../types/game.types';
import { CarState } from './CarPhysics';
import { CAM_NAMES, InputManager } from './InputManager';
import { RemotePlayerManager } from './RemotePlayerManager';
import { SurfaceInfo } from './WorldBuilder';

const UP = new THREE.Vector3(0, 1, 0);
const BASE_FOV = 62;
const COCKPIT_FOV = 78;
const MAX_SPEED_FOV_BOOST = 8;
const SPECTATE_SWITCH_DELAY_MS = 500;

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
  carState: CarState;
  onSyncNeeded: () => void;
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

  private readonly camTarget = new THREE.Vector3();
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpLook = new THREE.Vector3();
  private readonly tmpOffset = new THREE.Vector3();
  private readonly tmpLookOffset = new THREE.Vector3(0, 1.35, 0);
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
    if (this.spectateTargetId) {
      this.remotePlayers.setNameplateVisible(this.spectateTargetId, mode === 0 || mode === 3);
    }
    this.onCameraChange?.(mode, name);
  }

  public isSpectateAllowed(mode: RoomMode | undefined, raceLapFinished: boolean, raceEnded: boolean): boolean {
    if (mode !== 'RACE') return false;
    return raceLapFinished && !raceEnded;
  }

  public setSpectateTarget(playerId: string | null, ctx: SpectateContext): void {
    if (playerId !== null && !this.isSpectateAllowed(ctx.mode, ctx.raceLapFinished, ctx.raceEnded)) {
      return;
    }
    if (playerId === null && ctx.raceLapFinished && !ctx.raceEnded) {
      return;
    }
    if (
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
      const speedPullback = THREE.MathUtils.clamp(speedMs * 0.032, 0, 1.45);
      this.tmpOffset.set(0, 4.2, -(9.8 + speedPullback)).applyAxisAngle(UP, car.rotation.y);
      this.tmpPos.copy(car.position).add(this.tmpOffset);
      this.tmpPos.y += Math.sin(car.rotation.x) * 3.2;
      const minY = this.getSurfaceInfo(this.tmpPos.x, this.tmpPos.z).y + 1.6;
      if (this.tmpPos.y < minY) this.tmpPos.y = minY;
      this.tmpLook.copy(car.position).add(this.tmpLookOffset);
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

  public updateSpectating(dt: number, ctx: SpectateContext): void {
    if (!this.spectateTargetId) return;
    const targetMesh = this.remotePlayers.getPlayerMesh(this.spectateTargetId);
    if (targetMesh && targetMesh.visible) {
      this.updateFollowCamera(false, dt, null, targetMesh, 0);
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
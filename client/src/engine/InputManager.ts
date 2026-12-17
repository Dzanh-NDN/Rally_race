import * as THREE from 'three';
import { CameraMode, ControlMode, KeyBindings, TransmissionMode } from '../types/game.types';
import {
  loadControlSettings,
  loadKeyBindings,
  resetKeyBindings as resetStoredKeyBindings,
  saveControlSettings,
  saveKeyBindings,
} from '../services/storageService';
import { CarInputProvider, CarState } from './CarPhysics';
import { SurfaceInfo } from './WorldBuilder';

export const CAM_NAMES: Record<CameraMode, string> = {
  0: 'Đuôi xe',
  1: 'Nắp capo',
  2: 'Buồng lái',
  3: 'Nhìn sau',
};

const MAX_STEER_RANGE = 450;
const DEADZONE = 0.05;
const UP = new THREE.Vector3(0, 1, 0);

export interface InputManagerOptions {
  canvas: HTMLCanvasElement;
  camera: THREE.PerspectiveCamera;
  getCar: () => THREE.Group;
  getSurfaceInfo: (x: number, z: number) => SurfaceInfo;
  isControlLocked: () => boolean;
  isSpectating?: () => boolean;
  canOpenGarage?: () => boolean;
  isGarageOpen: () => boolean;
  isSettingsOpen: () => boolean;
  onOpenSettings: () => void;
  onCloseSettings: () => void;
  onToggleGarage: () => void;
  onCloseGarage: () => void;
  onResetCar: () => void;
  onShiftUp: () => void;
  onShiftDown: () => void;
  onResume: () => void;
  onCameraModeChange?: (mode: CameraMode, name: string) => void;
  onPointerLockChange?: (locked: boolean) => void;
  onToggleLeaderboard?: () => void;
  canUseAccessoryControls?: () => boolean;
  onToggleHeadlights?: () => void;
  onHornChange?: (active: boolean) => void;
  onToggleSpectatorViewMode?: () => void;
  onSpectatePrev?: () => void;
  onSpectateNext?: () => void;
  onSpectatorLookDelta?: (dx: number, dy: number) => void;
  onSpectatorWheel?: (deltaY: number) => void;
  onToggleSpectatorWheelTarget?: () => void;
}

export class InputManager implements CarInputProvider {
  private canvas: HTMLCanvasElement;
  private camera: THREE.PerspectiveCamera;
  private options: InputManagerOptions;

  private keys: Record<string, boolean> = {};
  private controlMode: ControlMode;
  private transmissionMode: TransmissionMode;
  private steerSensitivity: number;
  private keyBindings: KeyBindings;

  private steerOffset = 0;
  private lastSteerTime = 0;
  private mouseLeft = false;
  private mouseRight = false;
  private isDraggingSpectator = false;
  private ignoreNextUnlock = false;
  private hornActive = false;

  private isMobileMode = false;
  private touchThrottle = false;
  private touchBrake = false;
  private touchHandbrake = false;
  private touchSteerLeft = false;
  private touchSteerRight = false;
  private touchWheelActive = false;
  private touchWheelNorm = 0;

  private camMode: CameraMode = 0;
  private camBlend = 1;
  private camTarget = new THREE.Vector3();
  private tmpPos = new THREE.Vector3();
  private tmpLook = new THREE.Vector3();
  private tmpOffset = new THREE.Vector3();
  private tmpLookOffset = new THREE.Vector3(0, 1.35, 0);
  private readonly inputsResult = { throttle: 0, brakeInput: 0, handbrake: false };
  private readonly spectatorMoveResult = { forward: 0, right: 0, up: 0, boost: false };

  constructor(options: InputManagerOptions) {
    this.options = options;
    this.canvas = options.canvas;
    this.camera = options.camera;

    const saved = loadControlSettings();
    this.controlMode = saved.controlMode;
    this.transmissionMode = saved.transmissionMode;
    this.steerSensitivity = saved.steerSensitivity;
    this.keyBindings = loadKeyBindings();

    this.bindEvents();
  }

  private persistSettings(): void {
    saveControlSettings({
      controlMode: this.controlMode,
      transmissionMode: this.transmissionMode,
      steerSensitivity: this.steerSensitivity,
    });
  }

  private isKeyBound(code: string): boolean {
    return Object.values(this.keyBindings).includes(code);
  }

  public getControlMode(): ControlMode {
    return this.controlMode;
  }

  public getTransmissionMode(): TransmissionMode {
    return this.transmissionMode;
  }

  public getSteerSensitivity(): number {
    return this.steerSensitivity;
  }

  public getKeyBindings(): KeyBindings {
    return { ...this.keyBindings };
  }

  public getCameraMode(): CameraMode {
    return this.camMode;
  }

  public getCameraName(): string {
    return CAM_NAMES[this.camMode];
  }

  public isPointerLocked(): boolean {
    return document.pointerLockElement === this.canvas;
  }

  public setControlMode(mode: ControlMode): void {
    this.controlMode = mode;
    this.steerOffset = 0;
    if (
      this.controlMode === 'keyboard' &&
      document.pointerLockElement === this.canvas &&
      document.exitPointerLock
    ) {
      this.ignoreNextUnlock = true;
      document.exitPointerLock();
    }
    this.persistSettings();
  }

  public setTransmissionMode(mode: TransmissionMode): void {
    this.transmissionMode = mode;
    this.persistSettings();
  }

  public setSteerSensitivity(val: number): void {
    this.steerSensitivity = THREE.MathUtils.clamp(val, 0.4, 2.0);
    this.persistSettings();
  }

  public setKeyBindings(bindings: KeyBindings): void {
    saveKeyBindings(bindings);
    this.keyBindings = loadKeyBindings();
    this.clearInputs();
  }

  public resetKeyBindings(): KeyBindings {
    this.keyBindings = resetStoredKeyBindings();
    this.clearInputs();
    return { ...this.keyBindings };
  }

  public releasePointerLock(): void {
    if (document.pointerLockElement === this.canvas && document.exitPointerLock) {
      this.ignoreNextUnlock = true;
      document.exitPointerLock();
    }
  }

  public setMobileMode(enabled: boolean): void {
    this.isMobileMode = enabled;
    if (enabled) {
      this.releasePointerLock();
    }
  }

  public isMobileModeEnabled(): boolean {
    return this.isMobileMode;
  }

  public setTouchThrottle(active: boolean): void {
    this.touchThrottle = active;
  }

  public setTouchBrake(active: boolean): void {
    this.touchBrake = active;
  }

  public setTouchHandbrake(active: boolean): void {
    this.touchHandbrake = active;
  }

  public setTouchSteerLeft(active: boolean): void {
    this.touchSteerLeft = active;
  }

  public setTouchSteerRight(active: boolean): void {
    this.touchSteerRight = active;
  }

  public setTouchWheelSteer(active: boolean, norm = 0): void {
    this.touchWheelActive = active;
    if (active) {
      this.touchWheelNorm = THREE.MathUtils.clamp(norm, -1, 1);
      this.steerOffset = this.touchWheelNorm * MAX_STEER_RANGE;
      this.lastSteerTime = performance.now();
    } else {
      this.lastSteerTime = performance.now();
    }
  }

  public requestPointerLockIfMouse(): void {
    if (this.isMobileMode) return;
    if (
      !this.options.isControlLocked() &&
      !this.options.isGarageOpen() &&
      !this.options.isSettingsOpen() &&
      this.controlMode === 'mouse' &&
      document.pointerLockElement !== this.canvas &&
      this.canvas.requestPointerLock
    ) {
      const hasUserActivation =
        typeof navigator === 'undefined' ||
        !navigator.userActivation ||
        navigator.userActivation.isActive;
      if (!hasUserActivation) return;

      try {
        const lockPromise = this.canvas.requestPointerLock() as unknown as Promise<void> | undefined;
        if (lockPromise && typeof lockPromise.catch === 'function') {
          lockPromise.catch(() => {
            // Ignore rejected pointer lock promises when user gesture is missing or declined
          });
        }
      } catch {
        // Ignore if browser rejects pointer lock outside gesture
      }
    }
  }

  public requestSpectatorPointerLock(): void {
    if (
      this.options.isSpectating?.() &&
      !this.options.isGarageOpen() &&
      !this.options.isSettingsOpen() &&
      document.pointerLockElement !== this.canvas &&
      this.canvas.requestPointerLock
    ) {
      try {
        const lockPromise = this.canvas.requestPointerLock() as unknown as Promise<void> | undefined;
        if (lockPromise && typeof lockPromise.catch === 'function') {
          lockPromise.catch(() => {});
        }
      } catch {
        // Ignore if browser rejects pointer lock outside gesture
      }
    }
  }

  public clearInputs(): void {
    for (const k in this.keys) this.keys[k] = false;
    this.mouseLeft = false;
    this.mouseRight = false;
    this.touchThrottle = false;
    this.touchBrake = false;
    this.touchHandbrake = false;
    this.touchSteerLeft = false;
    this.touchSteerRight = false;
    this.touchWheelActive = false;
    this.isDraggingSpectator = false;
    if (this.hornActive) {
      this.hornActive = false;
      this.options.onHornChange?.(false);
    }
  }

  public resetSteer(): void {
    this.steerOffset = 0;
  }

  public exitToMenu(): void {
    this.clearInputs();
    this.steerOffset = 0;
    this.releasePointerLock();
  }

  public setCameraMode(mode: CameraMode): void {
    this.camMode = mode;
    this.camBlend = 0;
    this.options.onCameraModeChange?.(this.camMode, CAM_NAMES[this.camMode]);
  }

  public cycleCameraMode(): void {
    this.camMode = ((this.camMode + 1) % 4) as CameraMode;
    this.camBlend = 0;
    this.options.onCameraModeChange?.(this.camMode, CAM_NAMES[this.camMode]);
  }

  public getInputs(): { throttle: number; brakeInput: number; handbrake: boolean } {
    const res = this.inputsResult;
    res.throttle =
      this.keys[this.keyBindings.throttle] ||
      (this.controlMode === 'keyboard' && !this.isKeyBound('ArrowUp') && this.keys['ArrowUp']) ||
      (this.controlMode === 'mouse' && this.mouseLeft) ||
      this.touchThrottle
        ? 1
        : 0;
    res.brakeInput =
      this.keys[this.keyBindings.brake] ||
      (this.controlMode === 'keyboard' && !this.isKeyBound('ArrowDown') && this.keys['ArrowDown']) ||
      (this.controlMode === 'mouse' && this.mouseRight) ||
      this.touchBrake
        ? 1
        : 0;
    res.handbrake = Boolean(this.keys[this.keyBindings.handbrake] || this.touchHandbrake);
    return res;
  }

  public getSpectatorMoveInputs(): {
    forward: number;
    right: number;
    up: number;
    boost: boolean;
  } {
    const res = this.spectatorMoveResult;
    const w = this.keys['KeyW'] || this.keys['ArrowUp'] ? 1 : 0;
    const s = this.keys['KeyS'] || this.keys['ArrowDown'] ? 1 : 0;
    const d = this.keys['KeyD'] || this.keys['ArrowRight'] ? 1 : 0;
    const a = this.keys['KeyA'] || this.keys['ArrowLeft'] ? 1 : 0;
    const up = this.keys['Space'] || this.keys['KeyE'] ? 1 : 0;
    const down = this.keys['ShiftLeft'] || this.keys['ShiftRight'] || this.keys['KeyQ'] ? 1 : 0;
    res.forward = w - s;
    res.right = d - a;
    res.up = up - down;
    res.boost = Boolean(
      this.keys['ControlLeft'] ||
        this.keys['ControlRight'] ||
        this.keys['AltLeft'] ||
        this.keys['AltRight']
    );
    return res;
  }

  public updateSteer(dt: number, vx: number, vz: number, isDrifting: boolean): void {
    const now = performance.now();
    if (this.controlMode === 'mouse') {
      if (this.touchWheelActive) {
        this.steerOffset = this.touchWheelNorm * MAX_STEER_RANGE;
        this.lastSteerTime = now;
      } else if (this.isMobileMode) {
        if (Math.abs(this.steerOffset) > 0.01) {
          const speedMag = Math.hypot(vx, vz);
          const minReturn = (MAX_STEER_RANGE / 0.24) * (isDrifting ? 0.65 : 1.0);
          const returnSpeed = Math.max(speedMag * 12.5 * (isDrifting ? 0.5 : 1.0), minReturn);
          const drop = Math.min(Math.abs(this.steerOffset), returnSpeed * dt);
          this.steerOffset -= Math.sign(this.steerOffset) * drop;
        } else {
          this.steerOffset = 0;
        }
      } else if (now - this.lastSteerTime > 200 && Math.abs(this.steerOffset) > 0.01) {
        const speedMag = Math.hypot(vx, vz);
        let returnSpeed = speedMag * 12.5;
        if (isDrifting) returnSpeed *= 0.5;
        const drop = Math.min(Math.abs(this.steerOffset), returnSpeed * dt);
        this.steerOffset -= Math.sign(this.steerOffset) * drop;
      }
    } else {
      const kbRight =
        this.keys[this.keyBindings.steerRight] ||
        (!this.isKeyBound('ArrowRight') && this.keys['ArrowRight']) ||
        this.touchSteerRight;
      const kbLeft =
        this.keys[this.keyBindings.steerLeft] ||
        (!this.isKeyBound('ArrowLeft') && this.keys['ArrowLeft']) ||
        this.touchSteerLeft;
      const kbInput = (kbRight ? 1 : 0) - (kbLeft ? 1 : 0);
      const rampRate = (MAX_STEER_RANGE / 0.25) * this.steerSensitivity;
      if (kbInput !== 0) {
        const counterBoost = kbInput * this.steerOffset < 0 ? 1.35 : 1.0;
        this.steerOffset = THREE.MathUtils.clamp(
          this.steerOffset + kbInput * rampRate * counterBoost * dt,
          -MAX_STEER_RANGE,
          MAX_STEER_RANGE
        );
      } else if (Math.abs(this.steerOffset) > 0.01) {
        const returnRate =
          (MAX_STEER_RANGE / 0.24) * this.steerSensitivity * (isDrifting ? 0.65 : 1.0);
        const drop = Math.min(Math.abs(this.steerOffset), returnRate * dt);
        this.steerOffset -= Math.sign(this.steerOffset) * drop;
      }
    }
  }

  public getSteerOffset(): number {
    return this.steerOffset;
  }

  public getNormalizedSteer(): number {
    const raw = this.steerOffset / MAX_STEER_RANGE;
    if (this.controlMode === 'keyboard') return raw;
    if (Math.abs(raw) < DEADZONE) return 0;
    return Math.sign(raw) * ((Math.abs(raw) - DEADZONE) / (1 - DEADZONE));
  }

  public updateCamera(
    snap: boolean,
    dt: number,
    carState?: CarState | null,
    overrideTarget?: THREE.Object3D | null
  ): void {
    const car = overrideTarget || this.options.getCar();
    car.updateMatrixWorld();

    const activeCamMode: CameraMode = this.camMode;

    if (activeCamMode === 0) {
      this.tmpOffset.set(0, 4.2, -9.8).applyAxisAngle(UP, car.rotation.y);
      this.tmpPos.copy(car.position).add(this.tmpOffset);
      this.tmpPos.y += Math.sin(car.rotation.x) * 3.2;
      const minY = this.options.getSurfaceInfo(this.tmpPos.x, this.tmpPos.z).y + 1.6;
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
      this.tmpLook.set(0, 1.38, -16.0).applyMatrix4(car.matrixWorld);
    }

    if (snap) {
      this.camera.position.copy(this.tmpPos);
      this.camTarget.copy(this.tmpLook);
      this.camBlend = 1;
    } else if (activeCamMode === 0) {
      this.camera.position.lerp(this.tmpPos, 1 - Math.exp(-dt * 6.5));
      this.camTarget.lerp(this.tmpLook, 1 - Math.exp(-dt * 10));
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
      const amp = carState.crashShake * (activeCamMode === 0 ? 0.34 : 0.16);
      this.camera.position.x += (Math.random() - 0.5) * amp;
      this.camera.position.y += (Math.random() - 0.5) * amp;
      this.camera.position.z += (Math.random() - 0.5) * amp;
      carState.crashShake *= Math.exp(-dt * 11);
    } else if (carState) {
      carState.crashShake = 0;
    }

    this.camera.lookAt(this.camTarget);
  }

  private onCanvasClick = (): void => {
    if (
      this.options.isSettingsOpen() ||
      this.options.isGarageOpen() ||
      this.options.isControlLocked()
    ) {
      return;
    }
    this.requestPointerLockIfMouse();
  };

  private onPointerLockChange = (): void => {
    const locked = document.pointerLockElement === this.canvas;
    if (!locked) {
      this.mouseLeft = false;
      this.mouseRight = false;
      this.isDraggingSpectator = false;
      if (this.ignoreNextUnlock) {
        this.ignoreNextUnlock = false;
      } else if (
        this.controlMode === 'mouse' &&
        !this.options.isSettingsOpen() &&
        !this.options.isGarageOpen() &&
        !this.options.isControlLocked()
      ) {
        this.clearInputs();
        this.options.onOpenSettings();
      }
    }
    this.options.onPointerLockChange?.(locked);
  };

  private onPointerLockError = (): void => {
    this.options.onPointerLockChange?.(document.pointerLockElement === this.canvas);
  };

  private onMouseMove = (e: MouseEvent): void => {
    if (this.options.isSettingsOpen() || this.options.isGarageOpen()) {
      return;
    }
    if (this.options.isSpectating?.()) {
      if (document.pointerLockElement === this.canvas || this.isDraggingSpectator) {
        if (e.movementX !== 0 || e.movementY !== 0) {
          this.options.onSpectatorLookDelta?.(e.movementX, e.movementY);
        }
      }
      return;
    }
    if (this.options.isControlLocked() || this.controlMode !== 'mouse') {
      return;
    }
    if (document.pointerLockElement !== this.canvas) return;
    if (e.movementX !== 0) {
      this.steerOffset = THREE.MathUtils.clamp(
        this.steerOffset + e.movementX * this.steerSensitivity,
        -MAX_STEER_RANGE,
        MAX_STEER_RANGE
      );
      this.lastSteerTime = performance.now();
    }
  };

  private onMouseDown = (e: MouseEvent): void => {
    if (this.options.isSettingsOpen() || this.options.isGarageOpen()) {
      return;
    }
    if (this.options.isSpectating?.()) {
      const target = e.target as HTMLElement | null;
      const isCanvasClick = target === this.canvas;
      if (isCanvasClick && (e.button === 0 || e.button === 2)) {
        this.isDraggingSpectator = true;
      }
      return;
    }
    if (this.options.isControlLocked() || this.controlMode !== 'mouse') {
      return;
    }
    if (document.pointerLockElement !== this.canvas) return;
    if (e.button === 0) this.mouseLeft = true;
    if (e.button === 2) this.mouseRight = true;
  };

  private onMouseUp = (e: MouseEvent): void => {
    if (e.button === 0) this.mouseLeft = false;
    if (e.button === 2) this.mouseRight = false;
    if (e.button === 0 || e.button === 2) {
      this.isDraggingSpectator = false;
    }
  };

  private onWheel = (e: WheelEvent): void => {
    if (this.options.isSettingsOpen() || this.options.isGarageOpen()) {
      return;
    }
    if (this.options.isSpectating?.()) {
      e.preventDefault();
      this.options.onSpectatorWheel?.(e.deltaY);
    }
  };

  private onContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
  };

  private onKeyDown = (e: KeyboardEvent): void => {
    const target = e.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
    ) {
      if (e.code === 'Escape' && this.options.isSettingsOpen()) {
        e.preventDefault();
        this.options.onCloseSettings();
      }
      return;
    }

    if (e.code === 'Tab') {
      const garageAllowed = this.options.canOpenGarage ? this.options.canOpenGarage() : true;
      if (garageAllowed && !this.options.isControlLocked() && !this.options.isSettingsOpen()) {
        e.preventDefault();
        if (!e.repeat) {
          this.clearInputs();
          this.options.onToggleGarage();
        }
      }
      return;
    }

    if (e.code === 'Escape' && !e.repeat) {
      e.preventDefault();
      if (this.options.isSettingsOpen()) {
        this.options.onCloseSettings();
      } else if (this.options.isGarageOpen()) {
        this.options.onCloseGarage();
      } else if (!this.options.isControlLocked() || this.options.isSpectating?.()) {
        this.clearInputs();
        this.releasePointerLock();
        this.options.onOpenSettings();
      }
      return;
    }

    if (
      this.options.isGarageOpen() ||
      this.options.isSettingsOpen()
    ) {
      return;
    }

    if (this.options.isControlLocked()) {
      if (this.options.isSpectating?.()) {
        const isSpecMoveKey = [
          'KeyW',
          'KeyA',
          'KeyS',
          'KeyD',
          'KeyQ',
          'KeyE',
          'Space',
          'ShiftLeft',
          'ShiftRight',
          'ControlLeft',
          'ControlRight',
          'AltLeft',
          'AltRight',
          'ArrowUp',
          'ArrowDown',
          'ArrowLeft',
          'ArrowRight',
        ].includes(e.code);
        if (isSpecMoveKey && !e.metaKey) {
          if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'AltLeft', 'AltRight'].includes(e.code)) {
            e.preventDefault();
          }
          this.keys[e.code] = true;
        }
        if (!e.repeat) {
          if (e.code === 'KeyC') {
            e.preventDefault();
            this.options.onToggleSpectatorViewMode?.();
          } else if (e.code === this.keyBindings.camera || e.code === 'KeyV') {
            e.preventDefault();
            this.cycleCameraMode();
          } else if (e.code === 'ArrowLeft' || e.code === 'KeyQ') {
            this.options.onSpectatePrev?.();
          } else if (e.code === 'ArrowRight' || e.code === 'KeyE') {
            this.options.onSpectateNext?.();
          } else if (e.code === 'KeyF') {
            e.preventDefault();
            this.options.onToggleSpectatorWheelTarget?.();
          } else if (e.code === 'KeyL' && !this.isKeyBound('KeyL')) {
            this.options.onToggleLeaderboard?.();
          }
        }
      } else if (!e.repeat && this.options.canUseAccessoryControls?.()) {
        if (e.code === this.keyBindings.toggleHeadlights) {
          e.preventDefault();
          this.options.onToggleHeadlights?.();
        } else if (e.code === this.keyBindings.horn) {
          e.preventDefault();
          if (!this.hornActive) {
            this.hornActive = true;
            this.options.onHornChange?.(true);
          }
        }
      }
      return;
    }

    const bound = this.isKeyBound(e.code);
    const isDrivingKey =
      bound ||
      [
        'Space',
        'ShiftLeft',
        'ShiftRight',
        'ControlLeft',
        'ControlRight',
        'ArrowUp',
        'ArrowDown',
        'ArrowLeft',
        'ArrowRight',
        'KeyW',
        'KeyA',
        'KeyS',
        'KeyD',
        'KeyE',
        'KeyQ',
        'KeyR',
        'KeyV',
        'KeyC',
        'KeyL',
        'KeyH',
      ].includes(e.code);

    if (isDrivingKey && !e.metaKey) {
      if (
        bound ||
        [
          'Space',
          'ShiftLeft',
          'ShiftRight',
          'ControlLeft',
          'ControlRight',
          'ArrowUp',
          'ArrowDown',
          'ArrowLeft',
          'ArrowRight',
        ].includes(e.code) ||
        e.ctrlKey
      ) {
        e.preventDefault();
      }
    }

    this.keys[e.code] = true;
    if (e.repeat) return;

    if (e.code === this.keyBindings.camera) {
      this.cycleCameraMode();
    } else if (e.code === this.keyBindings.resetCar) {
      this.options.onResetCar();
    } else if (e.code === this.keyBindings.toggleHeadlights) {
      this.options.onToggleHeadlights?.();
    } else if (e.code === this.keyBindings.horn) {
      if (!this.hornActive) {
        this.hornActive = true;
        this.options.onHornChange?.(true);
      }
    } else if (
      e.code === this.keyBindings.shiftUp ||
      (!bound && (e.code === 'ShiftRight' || e.code === 'KeyE'))
    ) {
      if (this.transmissionMode === 'manual') this.options.onShiftUp();
    } else if (
      e.code === this.keyBindings.shiftDown ||
      (!bound && (e.code === 'ControlRight' || e.code === 'KeyQ'))
    ) {
      if (this.transmissionMode === 'manual') this.options.onShiftDown();
    } else if (e.code === 'KeyC' && !bound) {
      this.steerOffset = 0;
    } else if (e.code === 'KeyL' && !bound) {
      this.options.onToggleLeaderboard?.();
    }
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.keys[e.code] = false;
    if (e.code === this.keyBindings.horn && this.hornActive) {
      this.hornActive = false;
      this.options.onHornChange?.(false);
    }
  };

  private onWindowBlur = (): void => {
    this.clearInputs();
  };

  private bindEvents(): void {
    this.canvas.addEventListener('click', this.onCanvasClick);
    this.canvas.addEventListener('wheel', this.onWheel, { passive: false });
    document.addEventListener('pointerlockchange', this.onPointerLockChange);
    document.addEventListener('pointerlockerror', this.onPointerLockError);
    document.addEventListener('mousemove', this.onMouseMove);
    window.addEventListener('mousedown', this.onMouseDown);
    window.addEventListener('mouseup', this.onMouseUp);
    window.addEventListener('contextmenu', this.onContextMenu);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onWindowBlur);
  }

  public dispose(): void {
    this.clearInputs();
    this.releasePointerLock();
    this.canvas.removeEventListener('click', this.onCanvasClick);
    this.canvas.removeEventListener('wheel', this.onWheel);
    document.removeEventListener('pointerlockchange', this.onPointerLockChange);
    document.removeEventListener('pointerlockerror', this.onPointerLockError);
    document.removeEventListener('mousemove', this.onMouseMove);
    window.removeEventListener('mousedown', this.onMouseDown);
    window.removeEventListener('mouseup', this.onMouseUp);
    window.removeEventListener('contextmenu', this.onContextMenu);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onWindowBlur);
  }
}
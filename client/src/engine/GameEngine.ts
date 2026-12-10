import * as THREE from 'three';
import {
  AdminState,
  CameraMode,
  CarTuningConfig,
  ControlMode,
  AdminVerifyResult,
  GameSettings,
  KeyAction,
  KeyBindings,
  LeaderboardEntry,
  MapId,
  normalizeMapId,
  PlayerState,
  RaceEndReason,
  RoomInfo,
  RoomMode,
  SpectateTarget,
  TelemetryData,
  ToastType,
  TransmissionMode,
} from '../types/game.types';
import { loadGarageConfig, saveGarageConfig } from '../services/storageService';
import { SocketService } from '../services/socketService';
import { CarController, CarInputProvider, createCar } from './CarPhysics';
import { Autopilot } from './Autopilot';
import { CAM_NAMES, InputManager } from './InputManager';
import { SoundSynth } from './SoundSynth';
import { createWorld, WorldInstance } from './WorldBuilder';

export type ScreenPhase = 'menu' | 'lobby' | 'countdown' | 'racing';

type RaceStatus = 'IDLE' | 'COUNTDOWN' | 'RACING' | 'ENDED';

export interface RaceCountdownBannerData {
  finisherId: string;
  finisherName: string;
  remainingSec: number;
}

export interface GameEngineCallbacks {
  onTelemetry?: (data: TelemetryData) => void;
  onPhaseChange?: (phase: ScreenPhase) => void;
  onRoomInfoChange?: (info: RoomInfo | null) => void;
  onJoinError?: (message: string) => void;
  onJoinLoadingChange?: (loading: boolean) => void;
  onToast?: (message: string, type: ToastType) => void;
  onClearToasts?: () => void;
  onCountdownTick?: (value: number | 'GO' | null) => void;
  onGarageOpenChange?: (open: boolean) => void;
  onSettingsOpenChange?: (open: boolean) => void;
  onSettingsValuesChange?: (settings: GameSettings) => void;
  onAdminAuthChange?: (unlocked: boolean, error?: string) => void;
  onAdminStateChange?: (partial: Partial<AdminState>) => void;
  onLeaderboardChange?: (entries: LeaderboardEntry[]) => void;
  onSpectateTargetsChange?: (targets: SpectateTarget[], activeId: string | null) => void;
  onToggleLeaderboard?: () => void;
  onRaceFinished?: () => void;
  onRaceCountdownEnd?: (data: RaceCountdownBannerData | null) => void;
  onRaceEnded?: (reason: RaceEndReason) => void;
}

const FOG_COLOR = 0xecd2ae;
const TELEMETRY_INTERVAL_MS = 40;
const LEADERBOARD_INTERVAL_MS = 250;

// Điều kiện cán vạch đích: tối thiểu 3 giây kể từ lúc xuất phát và đã qua >= 1 checkpoint trung gian
const MIN_RACE_TIME_BEFORE_FINISH_MS = 3000;
const FINISH_REQUEST_RETRY_MS = 1000;
const SPECTATE_SWITCH_DELAY_MS = 500;
const CHECKPOINT_COUNT = 3;
const CHECKPOINT_WINDOW = 0.03;
// Bỏ qua các bước nhảy tiến độ bất thường trong 1 frame (lỗi nhận diện u)
const MAX_STEP_PER_FRAME = 0.1;

function detectSoftwareWebGL(): boolean {
  try {
    const probeCanvas = document.createElement('canvas');
    const gl = probeCanvas.getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return false;
  }
}

const AUTOPILOT_CANCEL_ACTIONS: KeyAction[] = [
  'throttle',
  'brake',
  'steerLeft',
  'steerRight',
  'handbrake',
];

function isTextEntryTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || !el.tagName) return false;
  if (el.isContentEditable || el.tagName === 'TEXTAREA') return true;
  if (el.tagName !== 'INPUT') return false;
  const type = ((el as HTMLInputElement).type || 'text').toLowerCase();
  return !['checkbox', 'radio', 'range', 'button', 'submit', 'reset'].includes(type);
}

export class GameEngine {
  private container: HTMLElement;
  private callbacks: GameEngineCallbacks;
  private isSoftwareGl: boolean;

  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private renderer: THREE.WebGLRenderer;
  private hemiLight: THREE.HemisphereLight;
  private sun: THREE.DirectionalLight;
  private world: WorldInstance;
  private currentMapId: MapId = 'mountain';
  private carCtrl: CarController;
  private sound: SoundSynth;
  private inputManager: InputManager;
  private socketService: SocketService;
  private autopilot = new Autopilot();
  private autopilotInputs = { throttle: 0, brakeInput: 0, handbrake: false, steer: 0 };
  private autopilotProvider: CarInputProvider;
  private adminDialogOpen = false;
  private clock: THREE.Clock;

  private phase: ScreenPhase = 'menu';
  private garageOpen = false;
  private settingsOpen = false;
  private roomInfo: RoomInfo | null = null;
  private spectateTargetId: string | null = null;
  private lastSpectateCamTargetId: string | null = null;
  private preSpectateCamMode: CameraMode = 0;
  private currentTuning: CarTuningConfig;

  private orbitAngle = 0.75;
  private readonly orbitLookTarget = new THREE.Vector3();
  private readonly orbitCamGoal = new THREE.Vector3();

  private raceLapState = {
    active: false,
    finished: false,
    prevU: 0,
    totalProgress: 0,
    targetProgress: 1,
    startTimeMs: null as number | null,
    finishTimeMs: null as number | null,
    checkpoints: [] as Array<{ u: number; hit: boolean }>,
    checkpointRadius: 0,
  };

  private raceEnded = false;
  private raceStatus: RaceStatus = 'IDLE';
  private spectateCamOverride = false;
  private pendingFinishTimeMs: number | null = null;
  private lastFinishRequestMs = 0;
  private finishAckPending = false;
  private finishedAtPerfMs: number | null = null;
  private finishViewCenter: THREE.Vector3 | null = null;
  private finalRaceResults: LeaderboardEntry[] | null = null;
  private raceEndCountdownTimer: number | null = null;
  private raceEndDeadlinePerfMs: number | null = null;

  private countdownTimer: number | null = null;
  private rafId = 0;
  private softwareTimerId = 0;
  private destroyed = false;
  private lastTelemetryTime = 0;
  private lastLeaderboardTime = 0;
  private latestTelemetry: TelemetryData;
  private resizeObserver: ResizeObserver | null = null;

  constructor(container: HTMLElement, callbacks: GameEngineCallbacks = {}) {
    this.container = container;
    this.callbacks = callbacks;
    this.isSoftwareGl = detectSoftwareWebGL();

    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(FOG_COLOR);
    this.scene.fog = new THREE.FogExp2(FOG_COLOR, 0.0046);

    this.camera = new THREE.PerspectiveCamera(62, width / height, 0.1, 650);
    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.setSize(width, height);
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    container.appendChild(this.renderer.domElement);

    this.hemiLight = new THREE.HemisphereLight(0xdaf0ff, 0x4b6b38, 0.65);
    this.scene.add(this.hemiLight);
    this.sun = new THREE.DirectionalLight(0xfff1d0, 1.05);
    this.sun.castShadow = !this.isSoftwareGl;
    this.sun.shadow.mapSize.set(2048, 2048);
    Object.assign(this.sun.shadow.camera, {
      left: -45,
      right: 45,
      top: 45,
      bottom: -45,
      near: 1,
      far: 220,
    });
    this.scene.add(this.sun, this.sun.target);

    this.world = createWorld(this.scene, this.currentMapId);
    this.applyMapAtmosphere(this.currentMapId);
    this.carCtrl = createCar(this.scene, this.world);
    this.sound = new SoundSynth();
    this.clock = new THREE.Clock();

    this.currentTuning = loadGarageConfig();
    this.carCtrl.applyTuning(this.currentTuning);

    this.latestTelemetry = {
      speedKmh: 0,
      surfaceText: 'Đất phẳng',
      surfaceWarn: false,
      gear: 1,
      gearLabel: '1',
      rpmInt: 1000,
      steerNorm: 0,
      camMode: 0,
      camName: CAM_NAMES[0],
      isPointerLocked: false,
    };

    this.inputManager = new InputManager({
      canvas: this.renderer.domElement,
      camera: this.camera,
      getCar: () => this.carCtrl.car,
      getSurfaceInfo: (x, z) => this.world.getSurfaceInfo(x, z),
      isControlLocked: () =>
        this.phase !== 'racing' ||
        this.spectateTargetId !== null ||
        this.raceLapState.finished ||
        this.raceEnded,
      isSpectating: () => this.phase === 'racing' && this.spectateTargetId !== null,
      isGarageOpen: () => this.garageOpen,
      isSettingsOpen: () => this.settingsOpen,
      onOpenSettings: () => this.setSettingsOpen(true),
      onCloseSettings: () => this.setSettingsOpen(false, false),
      onToggleGarage: () => this.setGarageOpen(!this.garageOpen, false),
      onCloseGarage: () => this.setGarageOpen(false, false),
      onResetCar: () => this.resetCarOnTrack(),
      onShiftUp: () => {
        if (
          this.phase === 'racing' &&
          !this.spectateTargetId &&
          !this.raceLapState.finished &&
          !this.raceEnded
        ) {
          this.carCtrl.shiftUp();
        }
      },
      onShiftDown: () => {
        if (
          this.phase === 'racing' &&
          !this.spectateTargetId &&
          !this.raceLapState.finished &&
          !this.raceEnded
        ) {
          this.carCtrl.shiftDown();
        }
      },
      onResume: () => {
        this.clock.getDelta();
      },
      onCameraModeChange: (mode, name) => {
        if (this.spectateTargetId) {
          this.socketService.setRemoteNameplateVisible(this.spectateTargetId, mode === 0);
        }
        this.latestTelemetry = { ...this.latestTelemetry, camMode: mode, camName: name };
        this.callbacks.onTelemetry?.({ ...this.latestTelemetry });
      },
      onPointerLockChange: (locked) => {
        this.latestTelemetry = { ...this.latestTelemetry, isPointerLocked: locked };
        this.callbacks.onTelemetry?.({ ...this.latestTelemetry });
      },
      onToggleLeaderboard: () => {
        this.callbacks.onToggleLeaderboard?.();
      },
    });

    this.autopilotProvider = {
      getInputs: () => this.autopilotInputs,
      getTransmissionMode: () => 'auto' as const,
      getSteerOffset: () => this.autopilotInputs.steer * 100,
      updateSteer: () => {},
      getNormalizedSteer: () => this.autopilotInputs.steer,
    };

    this.socketService = new SocketService(this.scene, this.world, {
      onRoomJoined: ({ roomId, mode, mapId, status, hostId, myId, playerName, players }) => {
        this.callbacks.onJoinLoadingChange?.(false);
        this.callbacks.onClearToasts?.();
        this.resetRaceLapState();
        this.stopRaceEndCountdown();
        this.raceEnded = false;
        this.finalRaceResults = null;
        this.spectateTargetId = null;
        this.lastSpectateCamTargetId = null;
        this.restoreCameraAfterSpectate();
        this.raceStatus = 'IDLE';
        this.carCtrl.car.visible = true;

        const resolvedMapId = normalizeMapId(mapId);
        this.rebuildWorld(resolvedMapId);

        const info: RoomInfo = {
          roomId,
          mode,
          mapId: resolvedMapId,
          status,
          hostId,
          myId,
          players,
        };
        this.roomInfo = info;
        this.callbacks.onRoomInfoChange?.(info);
        this.callbacks.onToast?.(`${playerName} đã vào phòng`, 'join');

        const freeSpawn = this.world.getFreeRoamSpawn();
        this.carCtrl.teleportTo(freeSpawn);
        if (mode === 'RACE' && status === 'WAITING') {
          this.setPhase('lobby');
        } else {
          this.setPhase('racing');
          this.clock.getDelta();
          this.inputManager.updateCamera(true, 0, this.carCtrl.state);
        }
        this.syncLeaderboardAndSpectate();
      },
      onRoomUpdated: (info) => {
        this.roomInfo = info;
        this.callbacks.onRoomInfoChange?.(info);
        this.syncLeaderboardAndSpectate();
      },
      onPlayerJoined: ({ playerName }) => {
        this.callbacks.onToast?.(`${playerName} đã vào phòng`, 'join');
      },
      onPlayerLeft: ({ playerId, playerName, newHostName }) => {
        if (this.spectateTargetId === playerId) {
          if (this.raceLapState.finished && !this.raceEnded) {
            const nextIds = this.getActiveSpectateIds();
            this.applySpectateTarget(nextIds[0] || null);
          } else {
            this.applySpectateTarget(null);
          }
        }
        this.callbacks.onToast?.(`${playerName} đã rời phòng`, 'leave');
        if (newHostName) {
          this.callbacks.onToast?.(`👑 ${newHostName} trở thành chủ phòng mới`, 'host');
        }
        this.syncLeaderboardAndSpectate();
      },
      onRaceStarting: ({ mySlot, countdownSec }) => {
        // Reset tuyệt đối trạng thái người chơi trước mỗi ván mới
        this.resetPlayerRaceState();
        this.raceStatus = 'COUNTDOWN';
        this.placeCarAtGridSlot(mySlot);
        const car = this.carCtrl.car;
        this.socketService.sendPlayerState(
          {
            x: car.position.x,
            y: car.position.y,
            z: car.position.z,
            qx: car.quaternion.x,
            qy: car.quaternion.y,
            qz: car.quaternion.z,
            qw: car.quaternion.w,
            gear: 1,
            speed: 0,
            progress: 0,
            finished: false,
            finishTimeMs: null,
          },
          true
        );
        this.startCountdown(countdownSec);
      },
      // NGƯỜI KHÁC về đích: chỉ ẩn xe của họ + cập nhật bảng xếp hạng.
      // Tuyệt đối không khóa điều khiển / bật Spectate của người chơi hiện tại.
      onPlayerFinished: ({ playerId }) => {
        const remoteMesh = this.socketService.getRemotePlayerMesh(playerId);
        if (remoteMesh) remoteMesh.visible = false;
        // Chỉ khi chính mình đang xem POV đúng người này (đã về đích trước đó) mới chuyển mục tiêu
        if (this.spectateTargetId === playerId) {
          const nextIds = this.getActiveSpectateIds();
          this.applySpectateTarget(nextIds[0] || null);
        }
        this.syncLeaderboardAndSpectate();
      },
      // CHÍNH MÌNH (socket.id) được server xác nhận về đích.
      onLocalPlayerFinished: ({ finishTimeMs }) => {
        // Server đã xác nhận: dừng gửi lại. Hàm nội bộ idempotent nếu đã khóa từ trước.
        this.finishAckPending = false;
        this.onLocalPlayerFinished(finishTimeMs);
      },
      onRaceCountdownEnd: (payload) => {
        this.startRaceEndCountdown(payload.finisherId, payload.finisherName, payload.countdownSec);
      },
      onRaceEnded: (payload) => {
        this.raceEnded = true;
        this.raceStatus = 'ENDED';
        this.stopRaceEndCountdown();
        this.setGarageOpen(false, false);
        this.inputManager.clearInputs();
        this.inputManager.releasePointerLock();
        this.sound.stopDrivingSounds();

        if (this.lastSpectateCamTargetId) {
          this.socketService.setRemoteNameplateVisible(this.lastSpectateCamTargetId, true);
          this.lastSpectateCamTargetId = null;
        }
        this.spectateTargetId = null;

        const myId = this.socketService.getMyPlayerId();
        this.finalRaceResults = (payload.results || []).map((item) => ({
          id: item.id,
          name: item.name,
          color: item.color || '#d62828',
          isHost: item.isHost,
          isMe: item.id === myId,
          speedKmh: item.speedKmh,
          progress: item.progress,
          finished: item.finished,
          finishTimeMs: item.finishTimeMs,
          statusText: item.finished ? null : item.statusText || 'Chưa xong',
          rank: item.rank,
        }));

        this.callbacks.onLeaderboardChange?.(this.finalRaceResults);
        this.callbacks.onSpectateTargetsChange?.([], null);
        this.callbacks.onRaceEnded?.(payload.reason);
        this.callbacks.onToast?.(
          payload.reason === 'all_finished'
            ? '🏁 Tất cả tay đua đã về đích! Cuộc đua kết thúc.'
            : '⏱️ Hết 20 giây! Cuộc đua đã kết thúc.',
          'host'
        );
      },
      onJoinError: (message) => {
        this.callbacks.onJoinLoadingChange?.(false);
        this.raceStatus = 'IDLE';
        this.restoreCameraAfterSpectate();
        this.resetRaceLapState();
        this.stopRaceEndCountdown();
        this.raceEnded = false;
        this.finalRaceResults = null;
        this.carCtrl.car.visible = true;
        this.callbacks.onClearToasts?.();
        this.sound.stopDrivingSounds();
        this.roomInfo = null;
        this.callbacks.onRoomInfoChange?.(null);
        this.setPhase('menu');
        this.callbacks.onJoinError?.(message);
      },
      onAdminAuthChange: (unlocked, error) => {
        this.callbacks.onAdminAuthChange?.(unlocked, error);
      },
    });

    this.inputManager.updateCamera(true, 0, this.carCtrl.state);
    this.emitSettingsSnapshot();

    window.addEventListener('pointerdown', this.unlockAudioOnce, { once: true });
    window.addEventListener('keydown', this.unlockAudioOnce, { once: true });
    window.addEventListener('resize', this.handleResize);
    window.addEventListener('keydown', this.handleManualOverrideKey, true);
    this.renderer.domElement.addEventListener('webglcontextlost', this.handleContextLost);
    this.renderer.domElement.addEventListener('webglcontextrestored', this.handleContextRestored);

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.handleResize());
      this.resizeObserver.observe(this.container);
    }

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }
    this.startLoop();
  }

  private unlockAudioOnce = (): void => {
    this.sound.unlock();
  };

  /* ===================== AUTOPILOT ===================== */

  private isAutopilotOn(): boolean {
    const admin = typeof window !== 'undefined' ? window.adminState : undefined;
    return Boolean(admin?.isUnlocked && admin.autopilot);
  }

  /** Tắt Autopilot và trả quyền điều khiển cho người chơi. */
  private disableAutopilot(announce: boolean): void {
    if (typeof window === 'undefined' || !window.adminState?.autopilot) return;
    window.adminState.autopilot = false;
    this.autopilot.reset();
    this.inputManager.resetSteer();
    this.callbacks.onAdminStateChange?.({ autopilot: false });
    if (announce) {
      this.callbacks.onToast?.('🕹️ Bot tự lái đã tắt — bạn đang điều khiển', 'host');
    }
  }

  /** Người chơi bấm phím lái thủ công (Ga / Phanh / Rẽ / Phanh tay) -> tắt Autopilot ngay. */
  private handleManualOverrideKey = (e: KeyboardEvent): void => {
    if (!this.isAutopilotOn() || e.repeat) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (isTextEntryTarget(e.target)) return;
    const bindings = this.inputManager.getKeyBindings();
    const pressed = [e.code, e.key].map((k) => String(k || '').toLowerCase());
    const hit = AUTOPILOT_CANCEL_ACTIONS.some((action) =>
      pressed.includes(String(bindings[action] || '').toLowerCase())
    );
    if (hit) this.disableAutopilot(true);
  };

  /** Chọn nguồn điều khiển cho khung hình này: InputManager (người chơi) hoặc Autopilot. */
  private resolveDriver(dt: number): CarInputProvider {
    if (!this.isAutopilotOn()) return this.inputManager;

    const manual = this.inputManager.getInputs();
    if (manual.throttle > 0 || manual.brakeInput > 0 || manual.handbrake) {
      this.disableAutopilot(true);
      return this.inputManager;
    }

    const steerMult = THREE.MathUtils.clamp(
      Number(window.adminState?.steerMultiplier) || 1,
      1,
      2.5
    );
    const out = this.autopilot.update(dt, this.world, this.carCtrl.getMotion(), steerMult);
    this.autopilotInputs.throttle = out.throttle;
    this.autopilotInputs.brakeInput = out.brakeInput;
    this.autopilotInputs.handbrake = out.handbrake;
    this.autopilotInputs.steer = out.steer;

    if (out.stuck) {
      this.resetCarOnTrack();
      this.autopilot.reset();
    }
    return this.autopilotProvider;
  }

  private handleContextLost = (e: Event): void => {
    e.preventDefault();
    this.stopLoop();
  };

  private handleContextRestored = (): void => {
    this.clock.getDelta();
    this.startLoop();
  };

  private handleResize = (): void => {
    if (this.destroyed) return;
    const width = this.container.clientWidth || window.innerWidth;
    const height = this.container.clientHeight || window.innerHeight;
    if (width <= 0 || height <= 0) return;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
  };

  private applyMapAtmosphere(mapId: MapId): void {
    if (mapId === 'circuit') {
      const sky = 0xcfe3f5;
      this.scene.background = new THREE.Color(sky);
      this.scene.fog = new THREE.FogExp2(sky, 0.0018);
      this.camera.far = 900;
      this.hemiLight.color.setHex(0xe8f4ff);
      this.hemiLight.groundColor.setHex(0x3b6a3c);
      this.hemiLight.intensity = 0.72;
      this.sun.color.setHex(0xfff8e6);
      this.sun.intensity = 1.15;
    } else if (mapId === 'drag') {
      const sky = 0xe8d7be;
      this.scene.background = new THREE.Color(sky);
      this.scene.fog = new THREE.FogExp2(sky, 0.00052);
      this.camera.far = 1800;
      this.hemiLight.color.setHex(0xfff3de);
      this.hemiLight.groundColor.setHex(0x9b7e56);
      this.hemiLight.intensity = 0.72;
      this.sun.color.setHex(0xfff4d8);
      this.sun.intensity = 1.15;
    } else {
      this.scene.background = new THREE.Color(FOG_COLOR);
      this.scene.fog = new THREE.FogExp2(FOG_COLOR, 0.0046);
      this.camera.far = 650;
      this.hemiLight.color.setHex(0xdaf0ff);
      this.hemiLight.groundColor.setHex(0x4b6b38);
      this.hemiLight.intensity = 0.65;
      this.sun.color.setHex(0xfff1d0);
      this.sun.intensity = 1.05;
    }
    this.camera.updateProjectionMatrix();
  }

  private rebuildWorld(mapId: MapId): void {
    const nextMapId = normalizeMapId(mapId);
    this.world.dispose();
    this.world = createWorld(this.scene, nextMapId);
    this.currentMapId = nextMapId;
    this.carCtrl.setWorld(this.world);
    this.socketService.setWorld(this.world);
    this.applyMapAtmosphere(nextMapId);
  }

  private setPhase(nextPhase: ScreenPhase): void {
    this.phase = nextPhase;
    if (nextPhase !== 'racing') {
      this.inputManager.clearInputs();
      this.inputManager.releasePointerLock();
    }
    this.callbacks.onPhaseChange?.(nextPhase);
  }

  private resetRaceLapState(): void {
    this.raceLapState.active = false;
    this.raceLapState.finished = false;
    this.raceLapState.prevU = 0;
    this.raceLapState.totalProgress = 0;
    this.raceLapState.targetProgress = 1;
    this.raceLapState.startTimeMs = null;
    this.raceLapState.finishTimeMs = null;
    this.raceLapState.checkpoints = [];
    this.raceLapState.checkpointRadius = 0;
    this.pendingFinishTimeMs = null;
    this.lastFinishRequestMs = 0;
    this.finishAckPending = false;
    this.finishViewCenter = null;
    this.finishedAtPerfMs = null;
  }

  private stopRaceEndCountdown(): void {
    if (this.raceEndCountdownTimer !== null) {
      window.clearInterval(this.raceEndCountdownTimer);
      this.raceEndCountdownTimer = null;
    }
    this.raceEndDeadlinePerfMs = null;
    this.callbacks.onRaceCountdownEnd?.(null);
  }

  private startRaceEndCountdown(finisherId: string, finisherName: string, countdownSec: number): void {
    this.stopRaceEndCountdown();
    const safeSec = Math.max(1, Math.round(countdownSec || 20));
    this.raceEndDeadlinePerfMs = performance.now() + safeSec * 1000;

    const myId = this.socketService.getMyPlayerId();
    if (finisherId !== myId) {
      this.callbacks.onToast?.(
        `🏁 ${finisherName} đã về đích! Còn ${safeSec} giây để hoàn thành!`,
        'host'
      );
    }

    const emitRemaining = () => {
      if (this.destroyed || this.raceEnded || this.raceEndDeadlinePerfMs === null) return;
      const remainingMs = Math.max(0, this.raceEndDeadlinePerfMs - performance.now());
      const remainingSec = Math.max(0, Math.ceil(remainingMs / 1000));
      this.callbacks.onRaceCountdownEnd?.({
        finisherId,
        finisherName,
        remainingSec,
      });
    };

    emitRemaining();
    this.raceEndCountdownTimer = window.setInterval(emitRemaining, 200);
  }

  private placeCarAtGridSlot(slotIndex: number): void {
    this.stopRaceEndCountdown();
    this.raceEnded = false;
    this.finalRaceResults = null;
    if (this.lastSpectateCamTargetId) {
      this.socketService.setRemoteNameplateVisible(this.lastSpectateCamTargetId, true);
      this.lastSpectateCamTargetId = null;
    }
    if (this.spectateTargetId) {
      this.spectateTargetId = null;
      this.inputManager.setCameraMode(this.preSpectateCamMode);
    }
    this.carCtrl.car.visible = true;

    const spawn = this.world.getGridSpawn(slotIndex);
    this.carCtrl.teleportTo(spawn);
    this.inputManager.resetSteer();
    this.inputManager.updateCamera(true, 0, this.carCtrl.state);

    this.raceLapState.active = true;
    this.raceLapState.finished = false;
    this.raceLapState.prevU = spawn.u;
    this.raceLapState.totalProgress = 0;
    if (this.world.isOpenTrack) {
      this.raceLapState.targetProgress = Math.max(0.01, this.world.finishU - spawn.u);
    } else {
      const distToStart =
        spawn.distToStart ?? 3.6 + Math.min(4, Math.max(0, Math.floor(slotIndex))) * 3.8;
      this.raceLapState.targetProgress = 1 + distToStart / this.world.curveLength;
    }
    this.raceLapState.startTimeMs = null;
    this.raceLapState.finishTimeMs = null;
  }

  private stopCountdown(): void {
    if (this.countdownTimer !== null) {
      window.clearTimeout(this.countdownTimer);
      this.countdownTimer = null;
    }
    this.callbacks.onCountdownTick?.(null);
  }

  private startCountdown(seconds = 3): void {
    this.stopCountdown();
    this.setPhase('countdown');
    let remain = Math.max(1, Math.round(seconds));

    const tick = () => {
      if (this.destroyed) return;
      if (remain > 0) {
        this.sound.playCountdownBeep(false);
        this.callbacks.onCountdownTick?.(remain);
        remain -= 1;
        this.countdownTimer = window.setTimeout(tick, 1000);
      } else {
        this.sound.playCountdownBeep(true);
        this.callbacks.onCountdownTick?.('GO');
        this.armRaceStart();
        this.clock.getDelta();
        this.setPhase('racing');
        this.countdownTimer = window.setTimeout(() => {
          this.callbacks.onCountdownTick?.(null);
          this.countdownTimer = null;
        }, 750);
      }
    };

    tick();
  }

  /**
   * Đặt lại toàn bộ trạng thái của bản thân về mặc định khi bắt đầu đếm ngược / ván mới:
   * isFinished = false, isSpectating = false, spectateTargetId = null,
   * xe hiển thị (visible = true) và điều khiển lái được mở khóa.
   */
  private resetPlayerRaceState(): void {
    this.stopRaceEndCountdown();
    this.raceEnded = false;
    this.finalRaceResults = null;
    this.resetRaceLapState();

    if (this.lastSpectateCamTargetId) {
      this.socketService.setRemoteNameplateVisible(this.lastSpectateCamTargetId, true);
      this.lastSpectateCamTargetId = null;
    }
    this.spectateTargetId = null;
    this.restoreCameraAfterSpectate();

    this.carCtrl.car.visible = true;
    this.inputManager.clearInputs();
    this.inputManager.resetSteer();
    this.callbacks.onSpectateTargetsChange?.([], null);
  }

  private restoreCameraAfterSpectate(): void {
    if (!this.spectateCamOverride) return;
    this.spectateCamOverride = false;
    this.inputManager.setCameraMode(this.preSpectateCamMode);
  }

  /** Gọi đúng lúc "GO": mở khóa hoàn toàn và bắt đầu tính giờ / tiến độ từ vị trí xuất phát thực tế. */
  private armRaceStart(): void {
    this.raceStatus = 'RACING';
    this.raceEnded = false;
    this.spectateTargetId = null;
    this.carCtrl.car.visible = true;

    const lap = this.raceLapState;
    const car = this.carCtrl.car;
    const info = this.world.getClosestRoadInfo(car.position.x, car.position.z);
    lap.active = true;
    lap.finished = false;
    lap.finishTimeMs = null;
    this.pendingFinishTimeMs = null;
    this.lastFinishRequestMs = 0;
    this.finishAckPending = false;
    this.finishViewCenter = null;
    this.finishedAtPerfMs = null;
    lap.totalProgress = 0;
    lap.prevU = info.u;
    lap.startTimeMs = performance.now();
    this.buildCheckpoints(info.u);
  }

  private buildCheckpoints(startU: number): void {
    const lap = this.raceLapState;
    lap.checkpoints = [];
    lap.checkpointRadius = 0;

    if (this.world.isOpenTrack) {
      const span = this.world.finishU - startU;
      if (span <= 0.05) return;
      for (let k = 1; k <= CHECKPOINT_COUNT; k += 1) {
        lap.checkpoints.push({ u: startU + (span * k) / (CHECKPOINT_COUNT + 1), hit: false });
      }
      lap.checkpointRadius = CHECKPOINT_WINDOW * span;
    } else {
      for (let k = 1; k <= CHECKPOINT_COUNT; k += 1) {
        lap.checkpoints.push({ u: (startU + k / (CHECKPOINT_COUNT + 1)) % 1, hit: false });
      }
      lap.checkpointRadius = CHECKPOINT_WINDOW;
    }
  }

  private updateCheckpoints(u: number): void {
    const lap = this.raceLapState;
    for (const cp of lap.checkpoints) {
      if (cp.hit) continue;
      let d = Math.abs(u - cp.u);
      if (!this.world.isOpenTrack) d = Math.min(d, 1 - d);
      if (d <= lap.checkpointRadius) cp.hit = true;
    }
  }

  /** Chỉ cho phép xét cán vạch đích khi đang RACING, đã >= 3 giây, và đã qua >= 1 checkpoint. */
  private canCheckFinish(): boolean {
    const lap = this.raceLapState;
    if (this.roomInfo?.mode !== 'RACE') return false;
    if (this.raceStatus !== 'RACING' || this.phase !== 'racing') return false;
    if (!lap.active || lap.finished || this.raceEnded) return false;
    if (lap.startTimeMs === null) return false;
    if (performance.now() - lap.startTimeMs < MIN_RACE_TIME_BEFORE_FINISH_MS) return false;
    if (lap.checkpoints.length > 0 && !lap.checkpoints.some((cp) => cp.hit)) return false;
    return true;
  }

  /** Ở chế độ đua, chỉ được xem POV khi chính mình đã về đích. */
  private isSpectateAllowed(): boolean {
    // Lái tự do: không có Spectate POV
    if (this.roomInfo?.mode !== 'RACE') return false;
    return this.raceLapState.finished && !this.raceEnded;
  }

  private clearSpectate(): void {
    if (this.lastSpectateCamTargetId) {
      this.socketService.setRemoteNameplateVisible(this.lastSpectateCamTargetId, true);
      this.lastSpectateCamTargetId = null;
    }
    this.spectateTargetId = null;
    this.restoreCameraAfterSpectate();
    if (!this.raceLapState.finished && !this.raceEnded) {
      this.inputManager.updateCamera(true, 0, this.carCtrl.state);
    }
    this.syncLeaderboardAndSpectate();
  }

  /**
   * Chính mình về đích: khóa điều khiển + ẩn xe + bật Spectate NGAY (không chờ mạng).
   * Idempotent: gọi lại khi server xác nhận sẽ không làm gì thêm.
   */
  private onLocalPlayerFinished(finishTimeMs: number | null): void {
    const lap = this.raceLapState;
    if (lap.finished || this.raceEnded) return;
    if (this.roomInfo?.mode !== 'RACE' || this.raceStatus !== 'RACING') return;

    lap.finished = true;
    this.finishedAtPerfMs = performance.now();
    lap.totalProgress = lap.targetProgress;
    lap.finishTimeMs = finishTimeMs ?? this.pendingFinishTimeMs;
    this.finishViewCenter = this.carCtrl.car.position.clone();

    this.carCtrl.car.visible = false;
    this.inputManager.clearInputs();
    this.inputManager.resetSteer();
    this.inputManager.releasePointerLock();
    this.sound.stopDrivingSounds();
    this.sound.playFinishBell();
    this.callbacks.onToast?.(
      this.world.isOpenTrack
        ? '🏁 Bạn đã cán đích đường đua thẳng 3000m!'
        : '🏁 Bạn đã hoàn thành vòng đua!',
      'host'
    );
    this.callbacks.onRaceFinished?.();

    // Chọn tay đua chưa về đích đầu tiên; nếu không còn ai -> camera toàn cảnh vạch đích
    this.enterFinishedSpectatorMode();
    this.syncLeaderboardAndSpectate();
  }

  private getActiveSpectateIds(): string[] {
    const playersMap = this.socketService.getRoomPlayersSnapshot();
    const myId = this.socketService.getMyPlayerId();
    const isRace = this.roomInfo?.mode === 'RACE';
    return Object.values(playersMap)
      .filter((p) => p.id !== myId && (!isRace || !p.finished))
      .sort((a, b) => (b.progress || 0) - (a.progress || 0))
      .map((p) => p.id);
  }

  private enterFinishedSpectatorMode(): void {
    // Chỉ khi chính mình đã về đích VÀ vẫn còn ít nhất 1 người khác chưa về đích
    if (this.raceEnded || !this.raceLapState.finished || this.raceStatus !== 'RACING') return;
    const activeIds = this.getActiveSpectateIds();
    if (activeIds.length > 0) {
      if (!this.spectateCamOverride) {
        this.preSpectateCamMode = this.inputManager.getCameraMode();
        this.spectateCamOverride = true;
      }
      // Chuyển camera sang góc nhìn POV buồng lái (mode 2) khi sang chế độ khán giả
      this.inputManager.setCameraMode(2);
      this.applySpectateTarget(activeIds[0]);
    } else {
      this.applySpectateTarget(null);
    }
  }

  private updateOrbitCamera(
    dt: number,
    speed = 0.48,
    center?: THREE.Vector3 | null,
    radius = 5.6,
    height = 1.85
  ): void {
    this.orbitAngle += dt * speed;
    const carPos = center || this.carCtrl.car.position;
    const camX = carPos.x + Math.sin(this.orbitAngle) * radius;
    const camZ = carPos.z + Math.cos(this.orbitAngle) * radius;
    const groundMinY = this.world.getSurfaceInfo(camX, camZ).y + 0.9;
    const camY = Math.max(groundMinY, carPos.y + height);
    this.orbitCamGoal.set(camX, camY, camZ);
    this.camera.position.lerp(this.orbitCamGoal, 1 - Math.exp(-dt * 8));
    this.orbitLookTarget.set(carPos.x, carPos.y + 0.85, carPos.z);
    this.camera.lookAt(this.orbitLookTarget);
    this.sun.position.set(carPos.x + 40, carPos.y + 60, carPos.z + 25);
    this.sun.target.position.copy(carPos);
  }

  private emitSettingsSnapshot(): void {
    const audio = this.sound.getSettings();
    this.callbacks.onSettingsValuesChange?.({
      controlMode: this.inputManager.getControlMode(),
      transmissionMode: this.inputManager.getTransmissionMode(),
      steerSensitivity: this.inputManager.getSteerSensitivity(),
      volume: audio.volume,
      muted: audio.muted,
      keyBindings: this.inputManager.getKeyBindings(),
    });
  }

  private syncLeaderboardAndSpectate(): void {
    if (this.raceEnded && this.finalRaceResults) {
      this.callbacks.onLeaderboardChange?.(this.finalRaceResults);
      this.callbacks.onSpectateTargetsChange?.([], null);
      return;
    }

    const playersMap = this.socketService.getRoomPlayersSnapshot();
    const myId = this.socketService.getMyPlayerId();
    const hostId = this.socketService.getRoomHostId();
    const isRace = this.roomInfo?.mode === 'RACE';
    const entries: LeaderboardEntry[] = [];
    const targets: SpectateTarget[] = [];

    const playerList: PlayerState[] = Object.values(playersMap);
    playerList.forEach((p) => {
      const isMe = p.id === myId;
      const progress = isMe
        ? this.raceLapState.active
          ? Math.min(1, Math.max(0, this.raceLapState.totalProgress / this.raceLapState.targetProgress))
          : 0
        : Math.min(1, Math.max(0, p.progress || 0));
      const finished = isMe ? this.raceLapState.finished : Boolean(p.finished);
      const finishTimeMs = isMe
        ? this.raceLapState.finishTimeMs
        : typeof p.finishTimeMs === 'number'
          ? p.finishTimeMs
          : null;
      const speedKmh = isMe
        ? this.latestTelemetry.speedKmh
        : Math.abs(Math.round((p.speed || 0) * 3.6));

      entries.push({
        id: p.id,
        name: p.name || 'Racer',
        color: p.carConfig?.color || '#d62828',
        isHost: p.id === hostId,
        isMe,
        speedKmh,
        progress,
        finished,
        finishTimeMs,
        statusText: null,
        rank: 0,
      });

      if (isRace && !isMe && !finished) {
        targets.push({
          id: p.id,
          name: p.name || 'Racer',
          color: p.carConfig?.color || '#d62828',
          speedKmh,
        });
      }
    });

    entries.sort((a, b) => {
      if (a.finished !== b.finished) return a.finished ? -1 : 1;
      if (a.finished && b.finished) {
        const ta = a.finishTimeMs ?? Number.MAX_SAFE_INTEGER;
        const tb = b.finishTimeMs ?? Number.MAX_SAFE_INTEGER;
        if (ta !== tb) return ta - tb;
      }
      if (Math.abs(b.progress - a.progress) > 0.0001) return b.progress - a.progress;
      return b.speedKmh - a.speedKmh;
    });

    entries.forEach((e, idx) => {
      e.rank = idx + 1;
    });

    this.callbacks.onLeaderboardChange?.(entries);
    this.callbacks.onSpectateTargetsChange?.(targets, this.spectateTargetId);
  }

  private stepFrame = (): void => {
    if (this.destroyed) return;
    const rawDt = this.clock.getDelta();
    const dt = Math.min(rawDt, 0.05);

    // Gửi lại 'finish_race' cho tới khi server xác nhận (phòng khi gói tin bị từ chối/mất)
    if (this.finishAckPending) {
      const nowPerf = performance.now();
      if (this.raceEnded || !this.raceLapState.finished) {
        this.finishAckPending = false;
      } else if (nowPerf - this.lastFinishRequestMs >= FINISH_REQUEST_RETRY_MS) {
        this.lastFinishRequestMs = nowPerf;
        this.socketService.sendFinishRace({ finishTimeMs: this.pendingFinishTimeMs });
      }
    }

    // Chốt chặn: trong ván đua, chưa về đích thì không được ở chế độ khán giả
    if (this.spectateTargetId !== null && !this.isSpectateAllowed()) {
      this.clearSpectate();
    }

    if (this.phase === 'menu' || this.phase === 'lobby') {
      this.updateOrbitCamera(dt, 0.25);
      this.sound.stopDrivingSounds();
    } else if (this.phase === 'countdown') {
      this.inputManager.updateCamera(false, dt, this.carCtrl.state);
      this.sun.position.set(
        this.carCtrl.car.position.x + 40,
        this.carCtrl.car.position.y + 60,
        this.carCtrl.car.position.z + 25
      );
      this.sun.target.position.copy(this.carCtrl.car.position);
      this.sound.updateEngine({ rpm: 1000, speedKmh: 0, throttle: 0, active: true });
      this.sound.updateScreech({ active: false });
    } else if (this.garageOpen || this.settingsOpen) {
      if (this.garageOpen) {
        this.updateOrbitCamera(dt, 0.48);
      }
      this.sound.stopDrivingSounds();
    } else if (this.spectateTargetId) {
      const targetMesh = this.socketService.getRemotePlayerMesh(this.spectateTargetId);
      if (targetMesh && targetMesh.visible) {
        this.inputManager.updateCamera(false, dt, null, targetMesh);
        this.sun.position.set(
          targetMesh.position.x + 40,
          targetMesh.position.y + 60,
          targetMesh.position.z + 25
        );
        this.sun.target.position.copy(targetMesh.position);
      } else {
        const nextIds = this.getActiveSpectateIds();
        this.applySpectateTarget(nextIds[0] || null);
      }
      this.sound.stopDrivingSounds();
    } else if (this.raceLapState.finished || this.raceEnded) {
      this.sound.stopDrivingSounds();
      if (this.raceLapState.finished && !this.raceEnded && this.finishViewCenter) {
        // Không còn ai để xem: camera toàn cảnh quanh vạch đích
        this.updateOrbitCamera(dt, 0.18, this.finishViewCenter, 16, 6);
      } else {
        this.updateOrbitCamera(dt, 0.22);
      }
    } else {
      const driver = this.resolveDriver(dt);
      const hud = this.carCtrl.update(dt, driver);
      const inputs = driver.getInputs();

      this.inputManager.updateCamera(false, dt, this.carCtrl.state);
      this.sun.position.set(
        this.carCtrl.car.position.x + 40,
        this.carCtrl.car.position.y + 60,
        this.carCtrl.car.position.z + 25
      );
      this.sun.target.position.copy(this.carCtrl.car.position);

      this.latestTelemetry = {
        ...hud,
        camMode: this.inputManager.getCameraMode(),
        camName: this.inputManager.getCameraName(),
        isPointerLocked: this.inputManager.isPointerLocked(),
      };

      const now = performance.now();
      if (now - this.lastTelemetryTime >= TELEMETRY_INTERVAL_MS) {
        this.lastTelemetryTime = now;
        this.callbacks.onTelemetry?.(this.latestTelemetry);
      }

      this.sound.updateEngine({
        rpm: hud.rpmInt,
        speedKmh: hud.speedKmh,
        throttle: inputs.throttle,
        active: true,
      });
      this.sound.updateScreech({
        speedKmh: hud.speedKmh,
        isDrifting: hud.surfaceText === 'Trượt (Drift)',
        isBraking: inputs.brakeInput > 0 || inputs.handbrake,
        steerNorm: hud.steerNorm,
        surfaceText: hud.surfaceText,
        active: true,
      });

      if (this.raceLapState.active && !this.raceLapState.finished && !this.raceEnded) {
        const roadInfo = this.world.getClosestRoadInfo(
          this.carCtrl.car.position.x,
          this.carCtrl.car.position.z
        );
        const step = this.world.isOpenTrack
          ? roadInfo.u - this.raceLapState.prevU
          : ((roadInfo.u - this.raceLapState.prevU + 1.5) % 1) - 0.5;
        if (Math.abs(step) <= MAX_STEP_PER_FRAME) {
          this.raceLapState.totalProgress += step;
        }
        this.raceLapState.prevU = roadInfo.u;
        this.updateCheckpoints(roadInfo.u);

        if (
          this.canCheckFinish() &&
          this.raceLapState.totalProgress >= this.raceLapState.targetProgress
        ) {
          // Chỉ xét vạch đích cho xe của CHÍNH MÌNH: khóa/ẩn xe ngay, rồi báo server.
          const nowPerf = performance.now();
          this.pendingFinishTimeMs = this.raceLapState.startTimeMs
            ? Math.max(0, Math.round(nowPerf - this.raceLapState.startTimeMs))
            : 0;
          this.lastFinishRequestMs = nowPerf;
          this.finishAckPending = true;
          this.socketService.sendFinishRace({ finishTimeMs: this.pendingFinishTimeMs });
          this.onLocalPlayerFinished(this.pendingFinishTimeMs);
        }
      }

      if (this.socketService.isConnected()) {
        const car = this.carCtrl.car;
        const netState = this.carCtrl.getNetworkState();
        const lapProgress = this.raceLapState.active
          ? this.raceLapState.finished
            ? 1
            : Math.min(1, Math.max(0, this.raceLapState.totalProgress / this.raceLapState.targetProgress))
          : 0;
        this.socketService.sendPlayerState(
          {
            x: car.position.x,
            y: car.position.y,
            z: car.position.z,
            qx: car.quaternion.x,
            qy: car.quaternion.y,
            qz: car.quaternion.z,
            qw: car.quaternion.w,
            gear: netState.gear,
            speed: netState.speed,
            progress: lapProgress,
            finished: this.raceLapState.finished,
            finishTimeMs: this.raceLapState.finishTimeMs,
          },
          false
        );
      }

    }

    this.socketService.update(dt);
    const nowMs = performance.now();
    if (this.roomInfo && nowMs - this.lastLeaderboardTime >= LEADERBOARD_INTERVAL_MS) {
      this.lastLeaderboardTime = nowMs;
      this.syncLeaderboardAndSpectate();
    }

    this.renderer.render(this.scene, this.camera);
    if (this.isSoftwareGl) {
      this.afterDraw(this.stepFrame);
    } else {
      this.rafId = window.requestAnimationFrame(this.stepFrame);
    }
  };

  private afterDraw(cb: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    const sync = gl.fenceSync ? gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0) : null;
    if (!sync) {
      this.softwareTimerId = window.setTimeout(cb, 80);
      return;
    }
    gl.flush();
    const poll = () => {
      if (this.destroyed) {
        gl.deleteSync(sync);
        return;
      }
      const state = gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        this.softwareTimerId = window.setTimeout(poll, 5);
      } else {
        gl.deleteSync(sync);
        this.softwareTimerId = window.setTimeout(cb, 80);
      }
    };
    this.softwareTimerId = window.setTimeout(poll, 5);
  }

  private startLoop(): void {
    this.stopLoop();
    this.rafId = window.requestAnimationFrame(this.stepFrame);
  }

  private stopLoop(): void {
    if (this.rafId) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
    if (this.softwareTimerId) {
      window.clearTimeout(this.softwareTimerId);
      this.softwareTimerId = 0;
    }
  }

  public joinOrCreateRoom(params: {
    action: 'join' | 'create';
    name: string;
    roomId: string;
    mode: RoomMode;
    mapId?: MapId;
  }): void {
    this.sound.unlock();
    this.callbacks.onJoinLoadingChange?.(true);
    this.socketService.connectAndJoin({
      ...params,
      carConfig: { ...this.currentTuning },
    });
  }

  public startRace(): void {
    this.sound.unlock();
    this.socketService.startRace();
  }

  public leaveRoom(): void {
    this.sound.unlock();
    this.socketService.leaveRoom();
    this.stopCountdown();
    this.stopRaceEndCountdown();
    this.raceEnded = false;
    this.finalRaceResults = null;
    this.setGarageOpen(false);
    this.setSettingsOpen(false);
    if (this.lastSpectateCamTargetId) {
      this.socketService.setRemoteNameplateVisible(this.lastSpectateCamTargetId, true);
      this.lastSpectateCamTargetId = null;
    }
    this.spectateTargetId = null;
    this.spectateCamOverride = false;
    this.raceStatus = 'IDLE';
    this.inputManager.setCameraMode(this.preSpectateCamMode);
    this.inputManager.exitToMenu();
    if (this.currentMapId !== 'mountain') {
      this.rebuildWorld('mountain');
    }
    this.carCtrl.car.visible = true;
    this.carCtrl.teleportTo(this.world.getFreeRoamSpawn());
    this.resetRaceLapState();
    this.sound.stopDrivingSounds();
    this.roomInfo = null;
    this.callbacks.onRoomInfoChange?.(null);
    this.callbacks.onClearToasts?.();
    this.callbacks.onLeaderboardChange?.([]);
    this.callbacks.onSpectateTargetsChange?.([], null);

    this.latestTelemetry = {
      speedKmh: 0,
      surfaceText: 'Đất phẳng',
      surfaceWarn: false,
      gear: 1,
      gearLabel: '1',
      rpmInt: 1000,
      steerNorm: 0,
      camMode: this.inputManager.getCameraMode(),
      camName: this.inputManager.getCameraName(),
      isPointerLocked: false,
    };
    this.callbacks.onTelemetry?.(this.latestTelemetry);
    this.setPhase('menu');
  }

  public resetCarOnTrack(): void {
    if (
      this.phase !== 'racing' ||
      this.spectateTargetId ||
      this.raceLapState.finished ||
      this.raceEnded
    ) {
      return;
    }
    const info = this.world.getClosestRoadInfo(
      this.carCtrl.car.position.x,
      this.carCtrl.car.position.z
    );
    this.carCtrl.resetCar(info.u);
    this.inputManager.resetSteer();
    this.inputManager.updateCamera(true, 0, this.carCtrl.state);
  }

  public setGarageOpen(open: boolean, requestLock = true): void {
    if ((this.phase !== 'racing' || this.raceLapState.finished || this.raceEnded) && open) return;
    if (this.garageOpen === open) return;
    this.garageOpen = open;
    this.clock.getDelta();
    if (open) {
      this.inputManager.clearInputs();
      this.inputManager.releasePointerLock();
      this.orbitAngle = this.carCtrl.car.rotation.y + 0.75;
      this.sound.stopDrivingSounds();
    } else {
      this.inputManager.updateCamera(true, 0, this.carCtrl.state);
      if (this.socketService.isConnected()) {
        this.socketService.sendCarConfig({ ...this.currentTuning });
      }
      if (requestLock) {
        this.inputManager.requestPointerLockIfMouse();
      }
    }
    this.callbacks.onGarageOpenChange?.(open);
  }

  public setSettingsOpen(open: boolean, requestLock = true): void {
    if (this.settingsOpen === open) return;
    this.settingsOpen = open;
    if (open) {
      this.inputManager.clearInputs();
      this.inputManager.releasePointerLock();
      this.sound.stopDrivingSounds();
    } else {
      this.clock.getDelta();
      if (
        requestLock &&
        this.phase === 'racing' &&
        !this.raceLapState.finished &&
        !this.raceEnded &&
        !this.spectateTargetId
      ) {
        this.inputManager.requestPointerLockIfMouse();
      }
    }
    this.callbacks.onSettingsOpenChange?.(open);
  }

  public getTuning(): CarTuningConfig {
    return { ...this.currentTuning };
  }

  public updateTuning(partial: Partial<CarTuningConfig>): CarTuningConfig {
    this.currentTuning = { ...this.currentTuning, ...partial };
    this.carCtrl.applyTuning(this.currentTuning);
    saveGarageConfig(this.currentTuning);
    return { ...this.currentTuning };
  }

  public resetTuning(defaults: CarTuningConfig): CarTuningConfig {
    this.currentTuning = { ...defaults };
    this.carCtrl.applyTuning(this.currentTuning);
    saveGarageConfig(this.currentTuning);
    return { ...this.currentTuning };
  }

  public setControlMode(mode: ControlMode): void {
    this.inputManager.setControlMode(mode);
    this.emitSettingsSnapshot();
  }

  public setTransmissionMode(mode: TransmissionMode): void {
    this.inputManager.setTransmissionMode(mode);
    this.emitSettingsSnapshot();
  }

  public setSteerSensitivity(val: number): void {
    this.inputManager.setSteerSensitivity(val);
    this.emitSettingsSnapshot();
  }

  public setKeyBindings(bindings: KeyBindings): void {
    this.inputManager.setKeyBindings(bindings);
    this.emitSettingsSnapshot();
  }

  public resetKeyBindings(): void {
    this.inputManager.resetKeyBindings();
    this.emitSettingsSnapshot();
  }

  public setVolume(vol: number): void {
    this.sound.unlock();
    this.sound.setVolume(vol);
    if (vol > 0 && this.sound.getSettings().muted) {
      this.sound.setMuted(false);
    }
    this.emitSettingsSnapshot();
  }

  public toggleMute(): void {
    this.sound.unlock();
    this.sound.toggleMute();
    this.emitSettingsSnapshot();
  }

  public cycleCamera(): void {
    this.inputManager.cycleCameraMode();
  }

  /** Gọi từ UI (SpectateBar / bảng xếp hạng): chặn đổi mục tiêu trong 500ms đầu sau khi về đích. */
  public setSpectateTarget(playerId: string | null): void {
    if (this.roomInfo?.mode !== 'RACE') return;
    if (
      this.raceLapState.finished &&
      this.finishedAtPerfMs !== null &&
      performance.now() - this.finishedAtPerfMs < SPECTATE_SWITCH_DELAY_MS
    ) {
      return;
    }
    this.applySpectateTarget(playerId);
  }

  private applySpectateTarget(playerId: string | null): void {
    if (playerId !== null && !this.isSpectateAllowed()) return;

    if (playerId === null && this.raceLapState.finished && !this.raceEnded) {
      const activeIds = this.getActiveSpectateIds();
      if (activeIds.length > 0) {
        return;
      }
    }

    if (this.lastSpectateCamTargetId && this.lastSpectateCamTargetId !== playerId) {
      this.socketService.setRemoteNameplateVisible(this.lastSpectateCamTargetId, true);
    }

    this.spectateTargetId = playerId;
    this.lastSpectateCamTargetId = playerId;

    if (playerId) {
      this.inputManager.clearInputs();
      this.inputManager.resetSteer();
      this.inputManager.releasePointerLock();
      this.socketService.setRemoteNameplateVisible(
        playerId,
        this.inputManager.getCameraMode() === 0
      );
      const targetMesh = this.socketService.getRemotePlayerMesh(playerId);
      if (targetMesh) {
        this.inputManager.updateCamera(true, 0, null, targetMesh);
      }
    } else if (!this.raceLapState.finished && !this.raceEnded) {
      this.inputManager.updateCamera(true, 0, this.carCtrl.state);
    }
    this.syncLeaderboardAndSpectate();
  }

  /** Xác thực Admin qua server (`verify_admin`). */
  public verifyAdmin(password: string): Promise<AdminVerifyResult> {
    return this.socketService.verifyAdmin(password);
  }

  /** Hộp thoại nhập mật khẩu: nhả chuột + xóa phím đang giữ để không lái nhầm khi gõ. */
  public setAdminDialogOpen(open: boolean): void {
    if (this.adminDialogOpen === open) return;
    this.adminDialogOpen = open;
    if (open) {
      this.inputManager.clearInputs();
      this.inputManager.releasePointerLock();
    } else {
      this.clock.getDelta();
    }
  }

  /** Mở Admin Panel: nhả khóa chuột để người dùng bấm được vào bảng điều khiển. */
  public setAdminPanelOpen(open: boolean): void {
    if (open) this.inputManager.releasePointerLock();
  }

  public updateAdminState(partial: Partial<AdminState>): void {
    if (typeof window === 'undefined' || !window.adminState) return;
    const admin = window.adminState;
    const next: Partial<AdminState> = { ...partial };
    if (next.steerMultiplier !== undefined) {
      next.steerMultiplier = THREE.MathUtils.clamp(Number(next.steerMultiplier) || 1, 1, 2.5);
    }
    const autopilotChanged = next.autopilot !== undefined && next.autopilot !== admin.autopilot;
    Object.assign(admin, next);
    if (autopilotChanged) {
      this.autopilot.reset();
      this.inputManager.resetSteer();
    }
  }

  /** Boost tức thì: cộng thêm `kmh` km/h vào vận tốc hiện tại (chỉ khi đang lái được xe). */
  public boostSpeed(kmh = 80): void {
    if (typeof window === 'undefined' || !window.adminState?.isUnlocked) return;
    if (
      this.phase !== 'racing' ||
      this.spectateTargetId ||
      this.raceLapState.finished ||
      this.raceEnded ||
      this.garageOpen ||
      this.settingsOpen
    ) {
      return;
    }
    this.carCtrl.boostSpeed(kmh);
  }

  public teleportToFinish(): void {
    if (typeof window === 'undefined' || !window.adminState?.isUnlocked) return;
    if (this.raceLapState.finished || this.raceEnded) return;

    const finishSpawn = this.world.getFinishLineSpawn(10);
    this.carCtrl.teleportTo(finishSpawn);
    this.inputManager.resetSteer();
    this.inputManager.updateCamera(true, 0, this.carCtrl.state);

    if (this.raceLapState.active && !this.raceLapState.finished) {
      this.raceLapState.checkpoints.forEach((cp) => {
        cp.hit = true;
      });
      this.raceLapState.prevU = finishSpawn.u;
      if (this.world.isOpenTrack) {
        this.raceLapState.totalProgress = Math.max(
          0,
          this.raceLapState.targetProgress - 10 / this.world.curveLength
        );
      } else {
        this.raceLapState.totalProgress = Math.max(
          0,
          this.raceLapState.targetProgress - 10 / this.world.curveLength
        );
      }
    }

    if (this.socketService.isConnected()) {
      const car = this.carCtrl.car;
      const netState = this.carCtrl.getNetworkState();
      this.socketService.sendPlayerState(
        {
          x: car.position.x,
          y: car.position.y,
          z: car.position.z,
          qx: car.quaternion.x,
          qy: car.quaternion.y,
          qz: car.quaternion.z,
          qw: car.quaternion.w,
          gear: netState.gear,
          speed: netState.speed,
        },
        true
      );
    }

    this.callbacks.onToast?.('🏁 Đã dịch chuyển tới trước vạch đích!', 'host');
  }

  public getCameraName(): string {
    return this.inputManager.getCameraName();
  }

  public getCameraMode(): CameraMode {
    return this.inputManager.getCameraMode();
  }

  public dispose(): void {
    this.destroyed = true;
    this.stopCountdown();
    this.stopRaceEndCountdown();
    this.stopLoop();
    this.resizeObserver?.disconnect();
    window.removeEventListener('pointerdown', this.unlockAudioOnce);
    window.removeEventListener('keydown', this.unlockAudioOnce);
    window.removeEventListener('resize', this.handleResize);
    window.removeEventListener('keydown', this.handleManualOverrideKey, true);
    this.renderer.domElement.removeEventListener('webglcontextlost', this.handleContextLost);
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.handleContextRestored);
    this.inputManager.dispose();
    this.socketService.dispose();
    this.carCtrl.dispose();
    this.world.dispose();
    this.sound.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
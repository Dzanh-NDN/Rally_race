import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  AdminState,
  AdminVerifyResult,
  CameraMode,
  CarTuningConfig,
  clampRaceLaps,
  ControlMode,
  DEFAULT_RACE_LAPS,
  DriftNotice,
  GameSettings,
  GraphicsSettings,
  KeyBindings,
  LeaderboardEntry,
  MapId,
  getMapLabel,
  normalizeMapId,
  PlayerRole,
  RACE_CHECKPOINT_COUNT,
  RACE_FINISH_COUNTDOWN_SECONDS,
  RaceEndReason,
  RoomInfo,
  RoomMode,
  SpectateTarget,
  SpectatorHudState,
  SpectatorViewMode,
  SpectatorWheelTarget,
  TelemetryData,
  ToastType,
  TransmissionMode,
} from '../types/game.types';
import {
  loadGarageConfig,
  loadGraphicsSettings,
  normalizeCarTuningConfig,
  normalizeGraphicsSettings,
  saveGarageConfig,
  saveGraphicsSettings,
} from '../services/storageService';
import { SocketService } from '../services/socketService';
import { AutopilotAI } from './AutopilotAI';
import { CameraController, getPipMirrorRect, SpectateContext } from './CameraController';
import { CarController, createCar } from './CarPhysics';
import { disposeObject3D } from './disposeObject3D';
import { DriftRingManager, DriftRingUpdateParams } from './DriftRingManager';
import { CAM_NAMES, InputManager } from './InputManager';
import { RemotePlayerManager } from './RemotePlayerManager';
import { SoundSynth } from './SoundSynth';
import { TrafficManager } from './TrafficManager';
import { createWorld, RoadInfo, SurfaceInfo, WorldInstance } from './WorldBuilder';

export type ScreenPhase = 'menu' | 'lobby' | 'countdown' | 'racing';
type RaceStatus = 'IDLE' | 'COUNTDOWN' | 'RACING' | 'ENDED';

export interface RaceCountdownBannerData {
  finisherId: string;
  finisherName: string;
  remainingSec: number;
}

export interface RaceEndedSummaryData {
  reason: RaceEndReason;
  mapId: MapId;
  totalLaps: number;
  fastestLapPlayerId?: string | null;
  fastestLapMs?: number | null;
  results: LeaderboardEntry[];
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
  onSpectatorHudChange?: (state: SpectatorHudState) => void;
  onRoleError?: (message: string) => void;
  onToggleLeaderboard?: () => void;
  onDriftNotice?: (notice: Omit<DriftNotice, 'id'>) => void;
  onRaceFinished?: () => void;
  onRaceCountdownEnd?: (data: RaceCountdownBannerData | null) => void;
  onRaceEnded?: (data: RaceEndedSummaryData) => void;
}

const FOG_COLOR = 0xecd2ae;
const TELEMETRY_INTERVAL_MS = 40;
const LEADERBOARD_INTERVAL_MS = 250;
const MIN_RACE_TIME_BEFORE_FINISH_MS = 3000;
const MIN_LAP_TIME_MS = 2000;
const FINISH_REQUEST_RETRY_MS = 1000;
const CHECKPOINT_COUNT = RACE_CHECKPOINT_COUNT;
const CHECKPOINT_WINDOW = 0.032;

function formatLapShort(ms: number): string {
  const safeMs = Math.max(0, Math.round(ms));
  const centis = Math.floor((safeMs % 1000) / 10);
  const totalSeconds = Math.floor(safeMs / 1000);
  const seconds = totalSeconds % 60;
  const minutes = Math.floor(totalSeconds / 60);
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(centis).padStart(2, '0')}`;
}
const MAX_STEP_PER_FRAME = 0.1;
const PIP_FOV = 58;
const PIP_RENDER_SCALE = 0.55;
const PIP_FAR_MAX = 350;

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

export class GameEngine {
  private readonly container: HTMLElement;
  private readonly callbacks: GameEngineCallbacks;
  private readonly isSoftwareGl: boolean;

  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly frontPipCamera: THREE.PerspectiveCamera;
  private readonly pipRenderTarget: THREE.WebGLRenderTarget;
  private readonly pipBlitScene: THREE.Scene;
  private readonly pipBlitCamera: THREE.OrthographicCamera;
  private readonly pipBlitGeo: THREE.PlaneGeometry;
  private readonly pipBlitMat: THREE.MeshBasicMaterial;
  private readonly pipBlitMesh: THREE.Mesh;
  private readonly rendererSizePool = new THREE.Vector2();
  private readonly renderer: THREE.WebGLRenderer;
  private readonly envTarget: THREE.WebGLRenderTarget;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly sun: THREE.DirectionalLight;
  private world: WorldInstance;
  private currentMapId: MapId = 'mountain';
  private readonly carCtrl: CarController;
  private readonly sound: SoundSynth;
  private readonly inputManager: InputManager;
  private readonly socketService: SocketService;
  private readonly clock: THREE.Clock;

  private readonly autopilotAI: AutopilotAI;
  private readonly driftRingManager: DriftRingManager;
  private readonly trafficManager: TrafficManager;
  private readonly remotePlayerManager: RemotePlayerManager;
  private readonly cameraController: CameraController;

  private phase: ScreenPhase = 'menu';
  private raceStatus: RaceStatus = 'IDLE';
  private garageOpen = false;
  private settingsOpen = false;
  private adminDialogOpen = false;
  private roomInfo: RoomInfo | null = null;
  private currentTuning: CarTuningConfig;
  private graphicsSettings: GraphicsSettings;
  private isPageHidden = typeof document !== 'undefined' ? document.hidden : false;

  private readonly roadInfoPool: RoadInfo = { dist: 0, roadY: 0, u: 0, lat: 0, idx: 0 };
  private readonly surfaceInfoPool: SurfaceInfo = { y: 0, rough: 0, surface: '', grip: 1.0 };
  private readonly driftUpdateParamsPool: DriftRingUpdateParams = {
    dt: 0,
    prevCarX: 0,
    prevCarZ: 0,
    carPos: new THREE.Vector3(),
    isDriftingNow: false,
    canCollect: false,
  };
  private readonly engineSoundParamsPool = {
    rpm: 1000,
    speedKmh: 0,
    throttle: 0,
    active: true,
    isInTheZone: false,
  };
  private readonly screechSoundParamsPool = {
    speedKmh: 0,
    isDrifting: false,
    isBraking: false,
    steerNorm: 0,
    surfaceText: '',
    active: true,
    isInTheZone: false,
  };
  private readonly netMovePayloadPool = {
    x: 0,
    y: 0,
    z: 0,
    qx: 0,
    qy: 0,
    qz: 0,
    qw: 1,
    gear: 1,
    speed: 0,
    steer: 0,
    progress: 0,
    finished: false,
    finishTimeMs: null as number | null,
    driftScore: 0,
    driftRings: 0,
    currentLap: 1,
    completedLaps: 0,
    currentCheckpoint: 0,
    distToNextCheckpoint: 0,
    bestLapMs: null as number | null,
  };
  private readonly spectateCtxPool: SpectateContext;

  private myRaceSlot = 0;
  private checkpointGateGroup: THREE.Group | null = null;

  private readonly raceLapState = {
    active: false,
    finished: false,
    totalLaps: DEFAULT_RACE_LAPS,
    currentLap: 1,
    completedLaps: 0,
    nextCheckpointIndex: 0,
    prevU: 0,
    lapSignedProgress: 0,
    totalProgress: 0,
    targetProgress: 1,
    startTimeMs: null as number | null,
    currentLapStartTimeMs: null as number | null,
    finishTimeMs: null as number | null,
    lapTimesMs: [] as number[],
    bestLapMs: null as number | null,
    distToNextCheckpoint: 0,
    finishPoint: { x: 0, y: 0, z: 0 },
    checkpoints: [] as Array<{
      index: number;
      u: number;
      relU: number;
      x: number;
      y: number;
      z: number;
      yaw: number;
      hit: boolean;
    }>,
    checkpointRadius: 0,
  };

  private raceEnded = false;
  private pendingFinishTimeMs: number | null = null;
  private lastFinishRequestMs = 0;
  private finishAckPending = false;
  private finalRaceResults: LeaderboardEntry[] | null = null;
  private raceEndCountdownTimer: number | null = null;
  private raceEndDeadlinePerfMs: number | null = null;

  private countdownTimer: number | null = null;
  private rafId = 0;
  private softwareTimerId = 0;
  private destroyed = false;
  private lastTelemetryTime = 0;
  private lastLeaderboardTime = 0;
  private lastSpectatorHudTime = 0;
  private carConfigSyncTimer: number | null = null;
  private latestTelemetry: TelemetryData;
  private wheelTarget: SpectatorWheelTarget = 'speed';
  private raceStartPerfMs: number | null = null;
  private resizeObserver: ResizeObserver | null = null;

  constructor(container: HTMLElement, callbacks: GameEngineCallbacks = {}) {
    this.container = container;
    this.callbacks = callbacks;
    this.isSoftwareGl = detectSoftwareWebGL();
    this.graphicsSettings = loadGraphicsSettings(this.isSoftwareGl);

    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(FOG_COLOR);
    this.scene.fog = new THREE.Fog(
      FOG_COLOR,
      Math.round(this.graphicsSettings.renderDistance * 0.14),
      this.graphicsSettings.renderDistance
    );

    this.camera = new THREE.PerspectiveCamera(
      62,
      width / height,
      0.1,
      this.graphicsSettings.renderDistance
    );
    const initialPipRect = getPipMirrorRect(width, height);
    this.frontPipCamera = new THREE.PerspectiveCamera(
      PIP_FOV,
      initialPipRect.width / initialPipRect.height,
      0.2,
      Math.min(this.graphicsSettings.renderDistance, PIP_FAR_MAX)
    );
    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.setSize(width, height);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.shadowMap.enabled = this.graphicsSettings.shadows;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    container.appendChild(this.renderer.domElement);

    const canHalfFloat =
      this.renderer.capabilities.isWebGL2 &&
      (this.renderer.extensions.has('EXT_color_buffer_half_float') ||
        this.renderer.extensions.has('EXT_color_buffer_float'));
    const pipRtW = Math.max(128, Math.round(initialPipRect.width * PIP_RENDER_SCALE));
    const pipRtH = Math.max(48, Math.round(initialPipRect.height * PIP_RENDER_SCALE));
    this.pipRenderTarget = new THREE.WebGLRenderTarget(pipRtW, pipRtH, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
      type: canHalfFloat ? THREE.HalfFloatType : THREE.UnsignedByteType,
      depthBuffer: true,
      stencilBuffer: false,
    });
    this.pipBlitScene = new THREE.Scene();
    this.pipBlitCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.pipBlitGeo = new THREE.PlaneGeometry(2, 2);
    this.pipBlitMat = new THREE.MeshBasicMaterial({
      map: this.pipRenderTarget.texture,
      depthTest: false,
      depthWrite: false,
    });
    this.pipBlitMesh = new THREE.Mesh(this.pipBlitGeo, this.pipBlitMat);
    this.pipBlitMesh.frustumCulled = false;
    this.pipBlitScene.add(this.pipBlitMesh);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const roomEnv = new RoomEnvironment();
    this.envTarget = pmrem.fromScene(roomEnv, 0.04);
    this.scene.environment = this.envTarget.texture;
    this.scene.environmentIntensity = 0.62;
    roomEnv.dispose();
    pmrem.dispose();

    this.hemiLight = new THREE.HemisphereLight(0xdaf0ff, 0x4b6b38, 0.65);
    this.scene.add(this.hemiLight);
    this.sun = new THREE.DirectionalLight(0xfff1d0, 1.05);
    this.sun.castShadow = this.graphicsSettings.shadows;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0005;
    this.sun.shadow.normalBias = 0.02;
    this.sun.shadow.radius = 2;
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
    this.carCtrl = createCar(this.scene, this.world, { isLocalCar: true });
    this.sound = new SoundSynth();
    this.clock = new THREE.Clock();

    this.currentTuning = loadGarageConfig();
    this.carCtrl.applyTuning(this.currentTuning);
    this.applyMapAtmosphere();
    this.applyGraphicsSettings();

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
      isDrifting: false,
      isInTheZone: false,
      driftScore: 0,
      driftRings: 0,
      headlightsOn: this.carCtrl.getHeadlightsOn(),
      hornActive: false,
      currentLap: 1,
      totalLaps: DEFAULT_RACE_LAPS,
      currentCheckpoint: 0,
      totalCheckpoints: CHECKPOINT_COUNT,
      currentLapTimeMs: 0,
      bestLapMs: null,
    };

    this.spectateCtxPool = {
      mode: undefined,
      raceLapFinished: false,
      raceEnded: false,
      raceStatus: 'IDLE',
      isSpectatorRole: false,
      carState: this.carCtrl.state,
      onSyncNeeded: () => this.syncLeaderboardAndSpectate(),
    };

    this.autopilotAI = new AutopilotAI({
      onAdminStateChange: (partial) => this.callbacks.onAdminStateChange?.(partial),
      onToast: (msg, type) => this.callbacks.onToast?.(msg, type),
    });

    this.driftRingManager = new DriftRingManager({
      sound: this.sound,
      onDriftNotice: (notice) => this.callbacks.onDriftNotice?.(notice),
    });
    this.driftRingManager.attachWorld(this.scene, this.world);

    this.trafficManager = new TrafficManager({
      scene: this.scene,
      sound: this.sound,
      onDriftNotice: (notice) => this.callbacks.onDriftNotice?.(notice),
      onNpcHit: (npcId, pushX, pushZ, impactSpeed) =>
        this.socketService.sendNpcHit(npcId, pushX, pushZ, impactSpeed),
    });

    this.remotePlayerManager = new RemotePlayerManager(this.scene, this.world);

    this.cameraController = new CameraController({
      camera: this.camera,
      sun: this.sun,
      getCar: () => this.carCtrl.car,
      getSurfaceInfo: (x, z) => this.world.getSurfaceInfo(x, z, this.surfaceInfoPool),
      remotePlayers: this.remotePlayerManager,
      onCameraChange: (mode, name) => {
        this.latestTelemetry.camMode = mode;
        this.latestTelemetry.camName = name;
        this.callbacks.onTelemetry?.({ ...this.latestTelemetry });
      },
    });

    this.cameraController.computeWorldBounds(this.world);

    this.inputManager = new InputManager({
      canvas: this.renderer.domElement,
      camera: this.camera,
      getCar: () => this.carCtrl.car,
      getSurfaceInfo: (x, z) => this.world.getSurfaceInfo(x, z, this.surfaceInfoPool),
      isControlLocked: () =>
        this.phase !== 'racing' ||
        this.isSpectatorRole() ||
        this.cameraController.getSpectateTargetId() !== null ||
        this.raceLapState.finished ||
        this.raceEnded,
      isSpectating: () => this.isSpectatingActive(),
      canOpenGarage: () =>
        this.phase === 'menu' || (this.phase === 'lobby' && !this.isSpectatorRole()),
      isGarageOpen: () => this.garageOpen,
      isSettingsOpen: () => this.settingsOpen,
      onOpenSettings: () => this.setSettingsOpen(true),
      onCloseSettings: () => this.setSettingsOpen(false, false),
      onToggleGarage: () => this.setGarageOpen(!this.garageOpen, false),
      onCloseGarage: () => this.setGarageOpen(false, false),
      onResetCar: () => this.resetCarOnTrack(),
      onShiftUp: () => this.shiftUp(),
      onShiftDown: () => this.shiftDown(),
      onResume: () => {
        this.clock.getDelta();
      },
      onCameraModeChange: (mode, name) => {
        this.cameraController.syncModeFromInput(mode, name);
      },
      onPointerLockChange: (locked) => {
        this.latestTelemetry.isPointerLocked = locked;
        this.callbacks.onTelemetry?.({ ...this.latestTelemetry });
        this.emitSpectatorHud(true);
      },
      onToggleLeaderboard: () => {
        this.callbacks.onToggleLeaderboard?.();
      },
      canUseAccessoryControls: () => this.canUseDrivingAccessoryControls(),
      onToggleHeadlights: () => {
        this.toggleHeadlights();
      },
      onHornChange: (active) => {
        this.setHornActive(active);
      },
      onToggleSpectatorViewMode: () => {
        this.toggleSpectatorViewMode();
      },
      onSpectatePrev: () => {
        if (this.cameraController.getSpectatorViewMode() === 'follow') {
          this.stepSpectateTarget(-1);
        }
      },
      onSpectateNext: () => {
        if (this.cameraController.getSpectatorViewMode() === 'follow') {
          this.stepSpectateTarget(1);
        }
      },
      onSpectatorLookDelta: (dx, dy) => {
        this.cameraController.addSpectatorLookDelta(dx, dy);
      },
      onSpectatorWheel: (deltaY) => {
        this.handleSpectatorWheel(deltaY);
      },
      onToggleSpectatorWheelTarget: () => {
        this.toggleSpectatorWheelTarget();
      },
    });
    this.cameraController.setInputManager(this.inputManager);

    this.socketService = new SocketService(this.scene, this.world, {
      onRoomJoined: ({
        roomId,
        mode,
        mapId,
        totalLaps,
        status,
        hostId,
        myId,
        myRole,
        raceStartAtMs,
        raceEndDeadlineMs,
        firstFinisherId,
        firstFinisherName,
        serverNowMs,
        playerName,
        players,
      }) => {
        this.callbacks.onJoinLoadingChange?.(false);
        this.callbacks.onClearToasts?.();
        const resolvedLaps = clampRaceLaps(totalLaps, DEFAULT_RACE_LAPS);
        const resolvedRole: PlayerRole = myRole === 'spectator' ? 'spectator' : 'racer';
        this.raceLapState.totalLaps = resolvedLaps;
        this.resetRaceLapState();
        this.stopRaceEndCountdown();
        this.raceEnded = false;
        this.finalRaceResults = null;
        this.raceStartPerfMs = null;
        this.cameraController.resetSpectateState(true);
        this.raceStatus = 'IDLE';

        const resolvedMapId = normalizeMapId(mapId);
        this.rebuildWorld(resolvedMapId);

        const info: RoomInfo = {
          roomId,
          mode,
          mapId: resolvedMapId,
          totalLaps: resolvedLaps,
          status,
          hostId,
          myId,
          myRole: resolvedRole,
          raceStartAtMs,
          raceEndDeadlineMs,
          firstFinisherId,
          firstFinisherName,
          serverNowMs,
          players,
        };
        this.roomInfo = info;
        this.latestTelemetry.totalLaps = resolvedLaps;
        this.latestTelemetry.currentLap = 1;
        this.latestTelemetry.currentCheckpoint = 0;
        this.latestTelemetry.totalCheckpoints = CHECKPOINT_COUNT;
        this.latestTelemetry.currentLapTimeMs = 0;
        this.latestTelemetry.bestLapMs = null;
        this.callbacks.onTelemetry?.({ ...this.latestTelemetry });
        this.callbacks.onRoomInfoChange?.(info);
        this.callbacks.onToast?.(
          resolvedRole === 'spectator'
            ? `👁️ ${playerName} đã vào phòng (Khán giả)`
            : `${playerName} đã vào phòng`,
          'join'
        );

        const spawn = this.world.getFreeRoamSpawn();
        this.carCtrl.teleportTo(spawn);
        this.carCtrl.car.visible = resolvedRole !== 'spectator';
        this.world.updateDynamicWorld?.(this.carCtrl.car.position.x, this.carCtrl.car.position.z);

        const refServerMs = typeof serverNowMs === 'number' ? serverNowMs : Date.now();
        if (typeof raceStartAtMs === 'number' && refServerMs >= raceStartAtMs) {
          this.raceStartPerfMs = performance.now() - Math.max(0, refServerMs - raceStartAtMs);
        }

        if (mode === 'RACE' && status === 'WAITING') {
          this.setPhase('lobby');
        } else if (resolvedRole === 'spectator') {
          this.setGarageOpen(false, false);
          this.cameraController.setSpectatorViewMode('follow');
          if (typeof raceStartAtMs === 'number' && refServerMs < raceStartAtMs) {
            const remSec = Math.max(1, Math.ceil((raceStartAtMs - refServerMs) / 1000));
            this.raceStatus = 'COUNTDOWN';
            this.startCountdown(remSec);
          } else {
            this.raceStatus = 'RACING';
            this.clock.getDelta();
            this.setPhase('racing');
          }
          if (typeof raceEndDeadlineMs === 'number' && firstFinisherId) {
            const remEndSec = Math.max(1, Math.ceil((raceEndDeadlineMs - refServerMs) / 1000));
            this.startRaceEndCountdown(firstFinisherId, firstFinisherName || 'Tay đua', remEndSec);
          }
          const activeIds = this.remotePlayerManager.getActiveSpectateIds(mode);
          if (activeIds.length > 0) {
            this.cameraController.setMode(0);
            this.cameraController.applySpectateTarget(activeIds[0], this.getSpectateContext());
          } else {
            this.cameraController.setSpectatorViewMode('free');
            this.cameraController.setFreeCamPose(
              spawn.x,
              spawn.y + 16,
              spawn.z - 22,
              spawn.yaw,
              -0.25
            );
          }
          this.callbacks.onToast?.('👁️ Đang xem trực tiếp trận đấu (Khán giả)', 'host');
        } else {
          this.setPhase('racing');
          this.clock.getDelta();
          this.cameraController.updateFollowCamera(true, 0, this.carCtrl.state, null, 0);
        }
        this.syncLeaderboardAndSpectate();
        this.emitSpectatorHud(true);
      },
      onRoomUpdated: (info) => {
        this.roomInfo = info;
        if (this.phase === 'lobby') {
          this.carCtrl.car.visible = info.myRole !== 'spectator';
          if (info.myRole === 'spectator' && this.garageOpen) {
            this.setGarageOpen(false, false);
          }
        }
        this.callbacks.onRoomInfoChange?.(info);
        this.syncLeaderboardAndSpectate();
        this.emitSpectatorHud(true);
      },
      onPlayerJoined: ({ playerName }) => {
        this.callbacks.onToast?.(`${playerName} đã vào phòng`, 'join');
      },
      onPlayerLeft: ({ playerId, playerName, newHostName }) => {
        if (this.cameraController.getSpectateTargetId() === playerId) {
          if (this.isSpectatorRole() || (this.raceLapState.finished && !this.raceEnded)) {
            const nextIds = this.remotePlayerManager.getActiveSpectateIds(this.roomInfo?.mode);
            if (nextIds.length > 0) {
              this.cameraController.applySpectateTarget(nextIds[0], this.getSpectateContext());
            } else if (this.isSpectatorRole()) {
              this.cameraController.applySpectateTarget(null, this.getSpectateContext());
              this.setSpectatorViewMode('free');
            } else {
              this.cameraController.applySpectateTarget(null, this.getSpectateContext());
            }
          } else {
            this.cameraController.applySpectateTarget(null, this.getSpectateContext());
          }
        }
        this.callbacks.onToast?.(`${playerName} đã rời phòng`, 'leave');
        if (newHostName) {
          this.callbacks.onToast?.(`👑 ${newHostName} trở thành chủ phòng mới`, 'host');
        }
        this.syncLeaderboardAndSpectate();
      },
      onRaceStarting: ({ mySlot, countdownSec, totalLaps }) => {
        this.resetPlayerRaceState();
        this.myRaceSlot = mySlot;
        this.raceLapState.totalLaps = clampRaceLaps(
          totalLaps,
          this.roomInfo?.totalLaps ?? DEFAULT_RACE_LAPS
        );
        this.raceStatus = 'COUNTDOWN';
        this.raceStartPerfMs = null;

        if (this.isSpectatorRole()) {
          this.carCtrl.car.visible = false;
          this.cameraController.setSpectatorViewMode('follow');
          this.cameraController.setMode(0);
          const activeIds = this.remotePlayerManager.getActiveSpectateIds(this.roomInfo?.mode);
          if (activeIds.length > 0) {
            this.cameraController.applySpectateTarget(activeIds[0], this.getSpectateContext());
          } else {
            const sp = this.world.getFreeRoamSpawn();
            this.cameraController.setSpectatorViewMode('free');
            this.cameraController.setFreeCamPose(sp.x, sp.y + 16, sp.z - 22, sp.yaw, -0.25);
          }
          this.startCountdown(countdownSec);
          this.emitSpectatorHud(true);
          return;
        }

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
            driftScore: 0,
            driftRings: 0,
            currentLap: 1,
            completedLaps: 0,
            currentCheckpoint: 0,
            distToNextCheckpoint: this.raceLapState.distToNextCheckpoint,
            bestLapMs: null,
          },
          true
        );
        this.startCountdown(countdownSec);
      },
      onPlayerFinished: ({ playerId }) => {
        this.remotePlayerManager.setPlayerFinished(playerId, true);
        if (this.cameraController.getSpectateTargetId() === playerId) {
          const nextIds = this.remotePlayerManager.getActiveSpectateIds(this.roomInfo?.mode);
          if (nextIds.length > 0) {
            this.cameraController.applySpectateTarget(nextIds[0], this.getSpectateContext());
          } else if (this.isSpectatorRole()) {
            this.cameraController.applySpectateTarget(null, this.getSpectateContext());
            this.setSpectatorViewMode('free');
          } else {
            this.cameraController.applySpectateTarget(null, this.getSpectateContext());
          }
        }
        this.syncLeaderboardAndSpectate();
      },
      onLocalPlayerFinished: ({ finishTimeMs }) => {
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
        if (typeof document !== 'undefined' && document.pointerLockElement) {
          document.exitPointerLock();
        }
        this.sound.stopDrivingSounds();
        this.cameraController.resetSpectateState(false);

        const myId = this.socketService.getMyPlayerId();
        const summaryTotalLaps = clampRaceLaps(
          payload.totalLaps,
          this.roomInfo?.totalLaps ?? this.raceLapState.totalLaps
        );
        this.finalRaceResults = (payload.results || []).map((item) => ({
          id: item.id,
          name: item.name,
          color: item.color || '#d62828',
          isHost: item.isHost,
          isMe: item.id === myId,
          speedKmh: item.speedKmh,
          progress: item.progress,
          completedLaps: item.completedLaps ?? (item.finished ? summaryTotalLaps : 0),
          totalLaps: item.totalLaps ?? summaryTotalLaps,
          bestLapMs: item.bestLapMs ?? null,
          lapTimesMs: item.lapTimesMs ?? [],
          isFastestLap: Boolean(item.isFastestLap),
          fiaPoints: item.fiaPoints ?? 0,
          fastestLapBonus: item.fastestLapBonus ?? 0,
          finished: item.finished,
          finishTimeMs: item.finishTimeMs,
          statusText: item.finished ? null : item.statusText || 'DNF',
          driftScore: item.driftScore ?? 0,
          driftRings: item.driftRings ?? 0,
          timeScore: item.timeScore ?? 0,
          totalScore: item.totalScore ?? item.driftScore ?? 0,
          rank: item.rank,
        }));

        this.callbacks.onLeaderboardChange?.(this.finalRaceResults);
        this.callbacks.onSpectateTargetsChange?.([], null);
        this.emitSpectatorHud(true);
        this.callbacks.onRaceEnded?.({
          reason: payload.reason,
          mapId: normalizeMapId(payload.mapId || this.currentMapId),
          totalLaps: summaryTotalLaps,
          fastestLapPlayerId: payload.fastestLapPlayerId ?? null,
          fastestLapMs: payload.fastestLapMs ?? null,
          results: this.finalRaceResults,
        });
        this.callbacks.onToast?.(
          payload.reason === 'all_finished'
            ? '🏁 Tất cả tay đua đã về đích! Cuộc đua kết thúc.'
            : `⏱️ Hết ${RACE_FINISH_COUNTDOWN_SECONDS} giây! Cuộc đua đã kết thúc.`,
          'host'
        );
      },
      onReturnedToLobby: (info) => {
        this.roomInfo = info;
        this.raceLapState.totalLaps = clampRaceLaps(info.totalLaps, DEFAULT_RACE_LAPS);
        this.resetPlayerRaceState();
        this.raceStatus = 'IDLE';
        this.raceStartPerfMs = null;
        this.callbacks.onRoomInfoChange?.(info);
        this.carCtrl.teleportTo(this.world.getFreeRoamSpawn());
        this.carCtrl.car.visible = info.myRole !== 'spectator';
        this.inputManager.resetSteer();
        this.setPhase('lobby');
        this.syncLeaderboardAndSpectate();
        this.emitSpectatorHud(true);
      },
      onJoinError: (message) => {
        this.callbacks.onJoinLoadingChange?.(false);
        this.raceStatus = 'IDLE';
        this.raceStartPerfMs = null;
        this.cameraController.resetSpectateState(true);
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
        this.emitSpectatorHud(true);
        this.callbacks.onJoinError?.(message);
      },
      onRoleError: (message) => {
        this.callbacks.onRoleError?.(message);
        this.callbacks.onToast?.(message, 'leave');
      },
      onAdminAuthChange: (unlocked, error) => {
        this.callbacks.onAdminAuthChange?.(unlocked, error);
      },
      onRemoteHorn: (playerId, active) => {
        const mesh = this.remotePlayerManager.getPlayerMesh(playerId);
        const dist = mesh ? this.camera.position.distanceTo(mesh.position) : 25;
        this.sound.setRemoteHorn(playerId, active, dist);
      },
      onTrafficUpdate: (npcs) => {
        this.trafficManager.applyServerSnapshot(npcs);
      },
    });

    this.socketService.setDynamicLightsEnabled(this.graphicsSettings.dynamicLights);
    this.remotePlayerManager.attachSocketService(this.socketService);
    this.cameraController.updateFollowCamera(true, 0, this.carCtrl.state, null, 0);
    this.emitSettingsSnapshot();

    window.addEventListener('pointerdown', this.unlockAudioOnce, { once: true });
    window.addEventListener('keydown', this.unlockAudioOnce, { once: true });
    window.addEventListener('resize', this.handleResize);
    window.addEventListener('keydown', this.handleManualOverrideKey, true);
    document.addEventListener('visibilitychange', this.handleVisibilityChange);
    this.renderer.domElement.addEventListener('webglcontextlost', this.handleContextLost);
    this.renderer.domElement.addEventListener('webglcontextrestored', this.handleContextRestored);

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.handleResize());
      this.resizeObserver.observe(this.container);
    }

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }
    if (!this.isPageHidden) {
      this.startLoop();
    }
  }

  private isSpectatorRole(): boolean {
    return this.socketService.isLocalSpectator();
  }

  private isSpectatingActive(): boolean {
    return (
      (this.phase === 'racing' || this.phase === 'countdown') &&
      !this.raceEnded &&
      (this.isSpectatorRole() || this.cameraController.getSpectateTargetId() !== null)
    );
  }

  private getSpectateTargetSpeedKmh(playerId: string | null): number {
    if (!playerId) return 0;
    const snap = this.socketService.getRoomPlayersSnapshot();
    const p = snap[playerId];
    return p ? Math.abs(Math.round((p.speed || 0) * 3.6)) : 0;
  }

  private emitSpectatorHud(force = false): void {
    const now = performance.now();
    if (!force && now - this.lastSpectatorHudTime < 120) return;
    this.lastSpectatorHudTime = now;
    const isSpecRole = this.isSpectatorRole();
    const isSpecActive = this.isSpectatingActive();
    const raceElapsedMs =
      this.raceStartPerfMs !== null && (this.raceStatus === 'RACING' || this.phase === 'racing')
        ? Math.max(0, Math.round(now - this.raceStartPerfMs))
        : 0;
    this.callbacks.onSpectatorHudChange?.({
      isSpectatorRole: isSpecRole,
      isSpectating: isSpecActive,
      viewMode: this.cameraController.getSpectatorViewMode(),
      flySpeed: this.cameraController.getFreeCamSpeed(),
      fov: this.cameraController.getFreeCamFov(),
      wheelTarget: this.wheelTarget,
      isPointerLocked: this.inputManager.isPointerLocked(),
      raceElapsedMs,
    });
  }

  private getSpectateContext(): SpectateContext {
    this.spectateCtxPool.mode = this.roomInfo?.mode;
    this.spectateCtxPool.raceLapFinished = this.raceLapState.finished;
    this.spectateCtxPool.raceEnded = this.raceEnded;
    this.spectateCtxPool.raceStatus = this.raceStatus;
    this.spectateCtxPool.isSpectatorRole = this.isSpectatorRole();
    this.spectateCtxPool.carState = this.carCtrl.state;
    return this.spectateCtxPool;
  }

  private unlockAudioOnce = (): void => {
    this.sound.unlock();
  };

  private handleManualOverrideKey = (e: KeyboardEvent): void => {
    this.autopilotAI.handleManualOverrideKey(e, this.inputManager);
  };

  private handleVisibilityChange = (): void => {
    if (this.destroyed || typeof document === 'undefined') return;
    this.isPageHidden = document.hidden;
    if (this.isPageHidden) {
      this.stopLoop();
      this.sound.stopDrivingSounds();
    } else {
      this.clock.getDelta();
      this.startLoop();
    }
  };

  private handleContextLost = (e: Event): void => {
    e.preventDefault();
    this.stopLoop();
  };

  private handleContextRestored = (): void => {
    this.clock.getDelta();
    if (!this.isPageHidden) {
      this.startLoop();
    }
  };

  private handleResize = (): void => {
    if (this.destroyed) return;
    const width = this.container.clientWidth || window.innerWidth;
    const height = this.container.clientHeight || window.innerHeight;
    if (width <= 0 || height <= 0) return;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
    this.updateFrontPipViewport(width, height);
  };

  private updateFrontPipViewport(width: number, height: number): void {
    const pipRect = getPipMirrorRect(width, height);
    const nextAspect = pipRect.width / pipRect.height;
    if (Math.abs(this.frontPipCamera.aspect - nextAspect) > 0.001) {
      this.frontPipCamera.aspect = nextAspect;
      this.frontPipCamera.updateProjectionMatrix();
    }
    const rtW = Math.max(128, Math.round(pipRect.width * PIP_RENDER_SCALE));
    const rtH = Math.max(48, Math.round(pipRect.height * PIP_RENDER_SCALE));
    if (this.pipRenderTarget.width !== rtW || this.pipRenderTarget.height !== rtH) {
      this.pipRenderTarget.setSize(rtW, rtH);
    }
  }

  private shouldRenderFrontPip(): boolean {
    return (
      this.cameraController.getMode() === 3 &&
      (this.phase === 'racing' || this.phase === 'countdown') &&
      !this.garageOpen &&
      !this.settingsOpen &&
      !this.isSpectatorRole() &&
      !this.raceLapState.finished &&
      !this.raceEnded &&
      this.cameraController.getSpectateTargetId() === null
    );
  }

  private renderFrontPipView(): void {
    this.renderer.getSize(this.rendererSizePool);
    const fullW = this.rendererSizePool.x;
    const fullH = this.rendererSizePool.y;
    if (fullW <= 0 || fullH <= 0) return;

    this.updateFrontPipViewport(fullW, fullH);
    const pipRect = getPipMirrorRect(fullW, fullH);
    this.cameraController.updateFrontPipCamera(this.frontPipCamera);

    const prevShadowAutoUpdate = this.renderer.shadowMap.autoUpdate;
    const prevAutoClear = this.renderer.autoClear;
    this.renderer.shadowMap.autoUpdate = false;

    this.renderer.autoClear = true;
    this.renderer.setRenderTarget(this.pipRenderTarget);
    this.renderer.clear();
    this.renderer.render(this.scene, this.frontPipCamera);

    this.renderer.setRenderTarget(null);
    this.renderer.setViewport(pipRect.left, pipRect.bottomY, pipRect.width, pipRect.height);
    this.renderer.setScissor(pipRect.left, pipRect.bottomY, pipRect.width, pipRect.height);
    this.renderer.setScissorTest(true);
    this.renderer.autoClear = false;
    this.renderer.render(this.pipBlitScene, this.pipBlitCamera);

    this.renderer.setScissorTest(false);
    this.renderer.setViewport(0, 0, fullW, fullH);
    this.renderer.setScissor(0, 0, fullW, fullH);
    this.renderer.autoClear = prevAutoClear;
    this.renderer.shadowMap.autoUpdate = prevShadowAutoUpdate;
  }

  private applyRenderDistanceAndFog(): void {
    const far = this.graphicsSettings.renderDistance;
    const near = Math.round(far * 0.14);
    const fogColor = this.world.atmosphere.fogConfig.color;
    if (this.scene.fog instanceof THREE.Fog) {
      this.scene.fog.color.setHex(fogColor);
      this.scene.fog.near = near;
      this.scene.fog.far = far;
    } else {
      this.scene.fog = new THREE.Fog(fogColor, near, far);
    }
    if (this.camera.far !== far) {
      this.camera.far = far;
      this.camera.updateProjectionMatrix();
    }
    const pipFar = Math.min(far, PIP_FAR_MAX);
    if (this.frontPipCamera.far !== pipFar) {
      this.frontPipCamera.far = pipFar;
      this.frontPipCamera.updateProjectionMatrix();
    }
  }

  private applyGraphicsSettings(): void {
    const dpr =
      this.graphicsSettings.pixelRatio === 'native'
        ? Math.min(window.devicePixelRatio || 1, 2)
        : this.graphicsSettings.pixelRatio;
    this.renderer.setPixelRatio(dpr);

    const shadowsChanged = this.renderer.shadowMap.enabled !== this.graphicsSettings.shadows;
    this.renderer.shadowMap.enabled = this.graphicsSettings.shadows;
    this.sun.castShadow = this.graphicsSettings.shadows;
    if (shadowsChanged) {
      this.scene.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (!mesh.material) return;
        if (Array.isArray(mesh.material)) {
          for (let i = 0; i < mesh.material.length; i++) {
            mesh.material[i].needsUpdate = true;
          }
        } else {
          mesh.material.needsUpdate = true;
        }
      });
    }

    this.carCtrl.setDynamicLightsEnabled(this.graphicsSettings.dynamicLights);
    this.carCtrl.setGraphicsQuality(this.graphicsSettings);
    this.world.setGraphicsQuality?.(this.graphicsSettings);
    this.socketService?.setDynamicLightsEnabled(this.graphicsSettings.dynamicLights);
    this.applyEnvironmentIntensity();
    this.applyRenderDistanceAndFog();
  }

  private applyEnvironmentIntensity(): void {
    const isLow = this.graphicsSettings.preset === 'low';
    if (this.currentMapId === 'night_city') {
      this.scene.environmentIntensity = isLow ? 0.18 : 0.42;
    } else if (this.currentMapId === 'endless_highway') {
      this.scene.environmentIntensity = isLow ? 0.24 : 0.55;
    } else {
      this.scene.environmentIntensity = isLow ? 0.34 : 0.72;
    }
  }

  private applyMapAtmosphere(): void {
    const atmo = this.world.atmosphere;
    if (this.scene.background instanceof THREE.Color) {
      this.scene.background.setHex(atmo.skyColor);
    } else {
      this.scene.background = new THREE.Color(atmo.skyColor);
    }
    this.hemiLight.color.setHex(atmo.hemiSkyColor);
    this.hemiLight.groundColor.setHex(atmo.hemiGroundColor);
    this.hemiLight.intensity = atmo.ambientIntensity;
    this.sun.color.setHex(atmo.sunColor);
    this.sun.intensity = atmo.sunIntensity;
    this.applyEnvironmentIntensity();
    this.applyRenderDistanceAndFog();
  }

  private rebuildWorld(mapId: MapId): void {
    this.disposeCheckpointGate();
    const nextMapId = normalizeMapId(mapId);
    this.world = createWorld(this.scene, nextMapId, this.world);
    this.currentMapId = nextMapId;
    this.carCtrl.setWorld(this.world);
    this.remotePlayerManager.setWorld(this.world);
    this.cameraController.computeWorldBounds(this.world);
    this.driftRingManager.attachWorld(this.scene, this.world);
    this.trafficManager.setEnabled(nextMapId === 'endless_highway');
    this.applyMapAtmosphere();
    this.world.setGraphicsQuality?.(this.graphicsSettings);
  }

  private setPhase(nextPhase: ScreenPhase): void {
    this.phase = nextPhase;
    if (nextPhase !== 'racing') {
      this.inputManager.clearInputs();
      this.inputManager.releasePointerLock();
    }
    this.callbacks.onPhaseChange?.(nextPhase);
    this.emitSpectatorHud(true);
  }

  private resetRaceLapState(): void {
    const preservedLaps = clampRaceLaps(
      this.roomInfo?.totalLaps ?? this.raceLapState.totalLaps,
      DEFAULT_RACE_LAPS
    );
    this.raceLapState.active = false;
    this.raceLapState.finished = false;
    this.raceLapState.totalLaps = preservedLaps;
    this.raceLapState.currentLap = 1;
    this.raceLapState.completedLaps = 0;
    this.raceLapState.nextCheckpointIndex = 0;
    this.raceLapState.prevU = 0;
    this.raceLapState.lapSignedProgress = 0;
    this.raceLapState.totalProgress = 0;
    this.raceLapState.targetProgress = 1;
    this.raceLapState.startTimeMs = null;
    this.raceLapState.currentLapStartTimeMs = null;
    this.raceLapState.finishTimeMs = null;
    this.raceLapState.lapTimesMs = [];
    this.raceLapState.bestLapMs = null;
    this.raceLapState.distToNextCheckpoint = 0;
    this.raceLapState.checkpoints = [];
    this.raceLapState.checkpointRadius = 0;
    this.pendingFinishTimeMs = null;
    this.lastFinishRequestMs = 0;
    this.finishAckPending = false;
    this.updateCheckpointGateVisual();
    this.cameraController.setFinishViewCenter(null);
    this.cameraController.setFinishedAt(null);
    this.driftRingManager.reset();
    this.trafficManager.reset();
    if (this.latestTelemetry) {
      this.latestTelemetry.currentLap = 1;
      this.latestTelemetry.totalLaps = preservedLaps;
      this.latestTelemetry.currentCheckpoint = 0;
      this.latestTelemetry.totalCheckpoints = CHECKPOINT_COUNT;
      this.latestTelemetry.currentLapTimeMs = 0;
      this.latestTelemetry.bestLapMs = null;
    }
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
    const safeSec = Math.max(1, Math.round(countdownSec || RACE_FINISH_COUNTDOWN_SECONDS));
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
    this.cameraController.resetSpectateState(true);
    this.carCtrl.car.visible = true;

    const spawn = this.world.getGridSpawn(slotIndex);
    this.carCtrl.teleportTo(spawn);
    this.world.updateDynamicWorld?.(this.carCtrl.car.position.x, this.carCtrl.car.position.z);
    this.inputManager.resetSteer();
    this.cameraController.updateFollowCamera(true, 0, this.carCtrl.state, null, 0);

    this.raceLapState.active = true;
    this.raceLapState.finished = false;
    this.raceLapState.currentLap = 1;
    this.raceLapState.completedLaps = 0;
    this.raceLapState.nextCheckpointIndex = 0;
    this.raceLapState.prevU = spawn.u;
    this.raceLapState.lapSignedProgress = 0;
    this.raceLapState.totalProgress = 0;
    this.raceLapState.targetProgress = 1;
    this.raceLapState.startTimeMs = null;
    this.raceLapState.currentLapStartTimeMs = null;
    this.raceLapState.finishTimeMs = null;
    this.raceLapState.lapTimesMs = [];
    this.raceLapState.bestLapMs = null;
    this.buildCheckpoints();
    this.updateDistToNextCheckpoint();
    this.updateCheckpointGateVisual();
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
    this.setGarageOpen(false, false);
    this.setSettingsOpen(false, false);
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

  private resetPlayerRaceState(): void {
    this.stopRaceEndCountdown();
    this.raceEnded = false;
    this.finalRaceResults = null;
    this.resetRaceLapState();
    this.cameraController.resetSpectateState(true);
    this.carCtrl.car.visible = true;
    this.inputManager.clearInputs();
    this.inputManager.resetSteer();
    this.callbacks.onSpectateTargetsChange?.([], null);
  }

  private sampleWorldPoseAtU(rawU: number): { x: number; y: number; z: number; yaw: number } {
    const samples = this.world.samples;
    if (!samples || samples.length === 0) {
      return { x: 0, y: 0, z: 0, yaw: 0 };
    }
    const u = this.world.isOpenTrack
      ? THREE.MathUtils.clamp(rawU, 0, 1)
      : ((rawU % 1) + 1) % 1;
    const maxIdx = samples.length - 1;
    const fIdx = u * maxIdx;
    const idx0 = Math.min(maxIdx, Math.max(0, Math.floor(fIdx)));
    const idx1 = this.world.isOpenTrack ? Math.min(maxIdx, idx0 + 1) : (idx0 + 1) % samples.length;
    const frac = fIdx - idx0;
    const s0 = samples[idx0];
    const s1 = samples[idx1];
    const x = THREE.MathUtils.lerp(s0.p.x, s1.p.x, frac);
    const y = THREE.MathUtils.lerp(s0.p.y, s1.p.y, frac);
    const z = THREE.MathUtils.lerp(s0.p.z, s1.p.z, frac);
    const tx = THREE.MathUtils.lerp(s0.ht.x, s1.ht.x, frac);
    const tz = THREE.MathUtils.lerp(s0.ht.z, s1.ht.z, frac);
    return { x, y, z, yaw: Math.atan2(tx, tz) };
  }

  private ensureCheckpointGate(): THREE.Group {
    if (this.checkpointGateGroup) return this.checkpointGateGroup;
    const group = new THREE.Group();
    const gateWidth = 10.5;
    const gateHeight = 5.2;

    const pylonGeo = new THREE.BoxGeometry(0.45, gateHeight, 0.45);
    const pylonMat = new THREE.MeshStandardMaterial({
      color: 0x0ea5e9,
      emissive: 0x0284c7,
      emissiveIntensity: 0.9,
      roughness: 0.3,
      metalness: 0.4,
    });
    const bannerGeo = new THREE.BoxGeometry(gateWidth + 0.6, 0.55, 0.45);
    const bannerMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0ea5e9,
      emissiveIntensity: 1.15,
      roughness: 0.25,
    });
    const stripGeo = new THREE.PlaneGeometry(gateWidth, 1.3);
    const stripMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.28,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    const leftPylon = new THREE.Mesh(pylonGeo, pylonMat);
    leftPylon.position.set(-gateWidth / 2, gateHeight / 2, 0);
    const rightPylon = new THREE.Mesh(pylonGeo, pylonMat);
    rightPylon.position.set(gateWidth / 2, gateHeight / 2, 0);
    const banner = new THREE.Mesh(bannerGeo, bannerMat);
    banner.position.set(0, gateHeight + 0.2, 0);
    const strip = new THREE.Mesh(stripGeo, stripMat);
    strip.rotation.x = -Math.PI / 2;
    strip.position.set(0, 0.08, 0);

    group.add(leftPylon, rightPylon, banner, strip);
    group.visible = false;
    this.scene.add(group);
    this.checkpointGateGroup = group;
    return group;
  }

  private disposeCheckpointGate(): void {
    if (!this.checkpointGateGroup) return;
    this.scene.remove(this.checkpointGateGroup);
    disposeObject3D(this.checkpointGateGroup);
    this.checkpointGateGroup = null;
  }

  private updateCheckpointGateVisual(): void {
    const lap = this.raceLapState;
    const shouldShow =
      this.roomInfo?.mode === 'RACE' &&
      lap.active &&
      !lap.finished &&
      !this.raceEnded &&
      lap.nextCheckpointIndex < lap.checkpoints.length &&
      (this.phase === 'racing' || this.phase === 'countdown');

    if (!shouldShow) {
      if (this.checkpointGateGroup) {
        this.checkpointGateGroup.visible = false;
      }
      return;
    }

    const cp = lap.checkpoints[lap.nextCheckpointIndex];
    if (!cp) return;
    const gate = this.ensureCheckpointGate();
    gate.position.set(cp.x, cp.y, cp.z);
    gate.rotation.set(0, cp.yaw, 0);
    gate.visible = true;
  }

  private armRaceStart(): void {
    this.raceStatus = 'RACING';
    this.raceEnded = false;
    this.cameraController.setFinishViewCenter(null);
    this.cameraController.setFinishedAt(null);
    const nowPerf = performance.now();
    this.raceStartPerfMs = nowPerf;

    if (this.isSpectatorRole()) {
      this.carCtrl.car.visible = false;
      this.raceLapState.active = false;
      this.updateCheckpointGateVisual();
      this.emitSpectatorHud(true);
      return;
    }

    this.carCtrl.car.visible = true;

    const lap = this.raceLapState;
    const car = this.carCtrl.car;
    const info = this.world.getClosestRoadInfo(car.position.x, car.position.z);
    lap.active = true;
    lap.finished = false;
    lap.totalLaps = clampRaceLaps(
      this.roomInfo?.totalLaps ?? lap.totalLaps,
      DEFAULT_RACE_LAPS
    );
    lap.currentLap = 1;
    lap.completedLaps = 0;
    lap.nextCheckpointIndex = 0;
    lap.finishTimeMs = null;
    lap.lapTimesMs = [];
    lap.bestLapMs = null;
    this.pendingFinishTimeMs = null;
    this.lastFinishRequestMs = 0;
    this.finishAckPending = false;
    lap.totalProgress = 0;
    lap.prevU = info.u;

    if (this.world.isOpenTrack) {
      const span = Math.max(0.05, this.world.finishU - this.world.startU);
      lap.lapSignedProgress = (info.u - this.world.startU) / span;
    } else {
      let deltaU = ((info.u - this.world.startU + 1.5) % 1) - 0.5;
      if (deltaU > 0.25) deltaU -= 1;
      lap.lapSignedProgress = deltaU;
    }

    lap.startTimeMs = nowPerf;
    lap.currentLapStartTimeMs = nowPerf;
    this.buildCheckpoints();
    this.updateDistToNextCheckpoint();
    this.updateCheckpointGateVisual();
  }

  private buildCheckpoints(): void {
    const lap = this.raceLapState;
    lap.checkpoints = [];
    lap.checkpointRadius = 0;
    const finishPose = this.sampleWorldPoseAtU(this.world.finishU);
    lap.finishPoint = { x: finishPose.x, y: finishPose.y, z: finishPose.z };

    if (this.world.isOpenTrack) {
      const span = this.world.finishU - this.world.startU;
      if (span <= 0.05) return;
      for (let k = 0; k < CHECKPOINT_COUNT; k += 1) {
        const relU = (k + 1) / (CHECKPOINT_COUNT + 1);
        const u = this.world.startU + span * relU;
        const pose = this.sampleWorldPoseAtU(u);
        lap.checkpoints.push({
          index: k,
          u,
          relU,
          x: pose.x,
          y: pose.y,
          z: pose.z,
          yaw: pose.yaw,
          hit: false,
        });
      }
      lap.checkpointRadius = CHECKPOINT_WINDOW * span;
    } else {
      for (let k = 0; k < CHECKPOINT_COUNT; k += 1) {
        const relU = (k + 1) / (CHECKPOINT_COUNT + 1);
        const u = (this.world.startU + relU) % 1;
        const pose = this.sampleWorldPoseAtU(u);
        lap.checkpoints.push({
          index: k,
          u,
          relU,
          x: pose.x,
          y: pose.y,
          z: pose.z,
          yaw: pose.yaw,
          hit: false,
        });
      }
      lap.checkpointRadius = CHECKPOINT_WINDOW;
    }
  }

  private updateDistToNextCheckpoint(): void {
    const lap = this.raceLapState;
    const target =
      lap.nextCheckpointIndex < lap.checkpoints.length
        ? lap.checkpoints[lap.nextCheckpointIndex]
        : lap.finishPoint;
    lap.distToNextCheckpoint = Math.hypot(
      this.carCtrl.car.position.x - target.x,
      this.carCtrl.car.position.z - target.z
    );
  }

  private updateRaceLapProgress(roadInfo: RoadInfo, nowPerf: number): void {
    const lap = this.raceLapState;
    const prevU = lap.prevU;
    const currU = roadInfo.u;
    const step = this.world.isOpenTrack
      ? currU - prevU
      : ((currU - prevU + 1.5) % 1) - 0.5;
    lap.prevU = currU;

    const openSpan = this.world.isOpenTrack
      ? Math.max(0.05, this.world.finishU - this.world.startU)
      : 1;
    if (Math.abs(step) <= MAX_STEP_PER_FRAME) {
      lap.lapSignedProgress += this.world.isOpenTrack ? step / openSpan : step;
    }

    // 1. Kiểm tra tuần tự Checkpoint kế tiếp (chỉ chấp nhận khi tiến về phía trước)
    if (lap.nextCheckpointIndex < lap.checkpoints.length && step > 0) {
      const cp = lap.checkpoints[lap.nextCheckpointIndex];
      const distToCp = Math.hypot(
        this.carCtrl.car.position.x - cp.x,
        this.carCtrl.car.position.z - cp.z
      );

      let passed = false;
      if (lap.lapSignedProgress >= cp.relU - 0.14) {
        if (this.world.isOpenTrack) {
          passed =
            (prevU <= cp.u && currU >= cp.u) ||
            (Math.abs(currU - cp.u) <= lap.checkpointRadius && distToCp <= 45);
        } else {
          const prevRel = (((prevU - this.world.startU) % 1) + 1) % 1;
          const currRel = (((currU - this.world.startU) % 1) + 1) % 1;
          passed =
            (prevRel <= cp.relU && currRel >= cp.relU && currRel - prevRel < 0.25) ||
            (Math.abs(currRel - cp.relU) <= CHECKPOINT_WINDOW && distToCp <= 45);
        }
      }

      if (passed) {
        cp.hit = true;
        const passedIdx = cp.index;
        lap.nextCheckpointIndex += 1;
        this.updateDistToNextCheckpoint();
        this.updateCheckpointGateVisual();
        this.socketService.sendCheckpointPassed({
          lap: lap.currentLap,
          checkpointIndex: passedIdx,
          distToNextCheckpoint: lap.distToNextCheckpoint,
        });
      }
    }

    this.updateDistToNextCheckpoint();

    // Cập nhật overall progress [0..0.999]
    const clampedLapFraction = THREE.MathUtils.clamp(
      (lap.nextCheckpointIndex + 0.5) / (CHECKPOINT_COUNT + 1),
      0,
      0.999
    );
    const lapFraction = Math.max(
      THREE.MathUtils.clamp(lap.lapSignedProgress, 0, 0.999),
      lap.nextCheckpointIndex > 0 ? clampedLapFraction * 0.85 : 0
    );
    lap.totalProgress = lap.finished
      ? 1
      : THREE.MathUtils.clamp(
          (lap.completedLaps + lapFraction) / Math.max(1, lap.totalLaps),
          0,
          0.999
        );

    // 2. Kiểm tra cán vạch đích sau khi đã qua TOÀN BỘ Checkpoint theo đúng thứ tự
    if (lap.nextCheckpointIndex < lap.checkpoints.length || step <= 0 || !this.canCheckFinish()) {
      return;
    }

    let crossedFinish = false;
    let postFinishRel = 0;
    if (this.world.isOpenTrack) {
      crossedFinish = currU >= this.world.finishU && lap.lapSignedProgress >= 0.82;
    } else {
      const prevFinishRel = (((prevU - this.world.finishU) % 1) + 1) % 1;
      const currFinishRel = (((currU - this.world.finishU) % 1) + 1) % 1;
      crossedFinish =
        prevFinishRel > 0.72 && currFinishRel < 0.28 && lap.lapSignedProgress >= 0.82;
      postFinishRel = currFinishRel;
    }

    if (!crossedFinish) return;

    const lapRefMs = lap.currentLapStartTimeMs ?? lap.startTimeMs ?? nowPerf;
    const lapElapsedMs = Math.max(100, Math.round(nowPerf - lapRefMs));
    if (lapElapsedMs < MIN_LAP_TIME_MS) return;

    if (lap.currentLap < lap.totalLaps) {
      const completedLapNum = lap.currentLap;
      lap.lapTimesMs.push(lapElapsedMs);
      lap.bestLapMs = lap.bestLapMs === null ? lapElapsedMs : Math.min(lap.bestLapMs, lapElapsedMs);
      lap.completedLaps = completedLapNum;
      lap.currentLap = completedLapNum + 1;
      lap.nextCheckpointIndex = 0;
      lap.currentLapStartTimeMs = nowPerf;
      for (const cp of lap.checkpoints) {
        cp.hit = false;
      }
      this.driftRingManager.reset();

      if (this.world.isOpenTrack) {
        const nextSpawn = this.world.getGridSpawn(this.myRaceSlot);
        this.carCtrl.teleportTo(nextSpawn);
        this.world.updateDynamicWorld?.(this.carCtrl.car.position.x, this.carCtrl.car.position.z);
        this.cameraController.updateFollowCamera(true, 0, this.carCtrl.state, null, 0);
        lap.prevU = nextSpawn.u;
        lap.lapSignedProgress = -Math.max(0, (this.world.startU - nextSpawn.u) / openSpan);
      } else {
        lap.lapSignedProgress = postFinishRel;
      }

      this.updateDistToNextCheckpoint();
      this.updateCheckpointGateVisual();
      this.socketService.sendLapCompleted({
        lap: completedLapNum,
        lapTimeMs: lapElapsedMs,
        bestLapMs: lap.bestLapMs,
      });
      this.callbacks.onToast?.(
        `🏁 Vòng ${completedLapNum}/${lap.totalLaps} · ${formatLapShort(lapElapsedMs)}`,
        'host'
      );
      return;
    }

    // Hoàn thành vòng cuối -> Cán đích!
    const totalFinishMs = lap.startTimeMs
      ? Math.max(0, Math.round(nowPerf - lap.startTimeMs))
      : lapElapsedMs;
    lap.lapTimesMs.push(lapElapsedMs);
    lap.bestLapMs = lap.bestLapMs === null ? lapElapsedMs : Math.min(lap.bestLapMs, lapElapsedMs);
    lap.completedLaps = lap.totalLaps;
    lap.nextCheckpointIndex = lap.checkpoints.length;
    lap.distToNextCheckpoint = 0;
    this.updateCheckpointGateVisual();

    this.pendingFinishTimeMs = totalFinishMs;
    this.lastFinishRequestMs = nowPerf;
    this.finishAckPending = true;
    this.socketService.sendFinishRace({
      finishTimeMs: totalFinishMs,
      lastLapTimeMs: lapElapsedMs,
      lapTimesMs: [...lap.lapTimesMs],
      bestLapMs: lap.bestLapMs,
      driftScore: this.getBonusScoreTotal(),
      driftRings: this.getBonusCountTotal(),
    });
    this.onLocalPlayerFinished(totalFinishMs);
  }

  private canCheckFinish(): boolean {
    const lap = this.raceLapState;
    if (this.roomInfo?.mode !== 'RACE') return false;
    if (this.raceStatus !== 'RACING' || this.phase !== 'racing') return false;
    if (!lap.active || lap.finished || this.raceEnded) return false;
    if (lap.startTimeMs === null) return false;
    if (performance.now() - lap.startTimeMs < MIN_RACE_TIME_BEFORE_FINISH_MS) return false;
    if (lap.nextCheckpointIndex < lap.checkpoints.length) return false;
    return true;
  }

  private onLocalPlayerFinished(finishTimeMs: number | null): void {
    const lap = this.raceLapState;
    if (lap.finished || this.raceEnded) return;
    if (this.roomInfo?.mode !== 'RACE' || this.raceStatus !== 'RACING') return;

    lap.finished = true;
    lap.completedLaps = lap.totalLaps;
    lap.totalProgress = 1;
    lap.distToNextCheckpoint = 0;
    lap.finishTimeMs = finishTimeMs ?? this.pendingFinishTimeMs;
    this.updateCheckpointGateVisual();

    this.cameraController.setFinishedAt(performance.now());
    this.cameraController.setFinishViewCenter(this.carCtrl.car.position);
    this.carCtrl.car.visible = false;
    this.inputManager.clearInputs();
    this.inputManager.resetSteer();
    this.inputManager.releasePointerLock();
    this.sound.stopDrivingSounds();
    this.sound.playFinishBell();
    this.callbacks.onToast?.(
      this.world.isOpenTrack
        ? `🏁 Bạn đã cán đích ${getMapLabel(this.currentMapId)}!`
        : '🏁 Bạn đã hoàn thành vòng đua!',
      'host'
    );
    this.callbacks.onRaceFinished?.();
    this.cameraController.enterFinishedSpectatorMode(this.getSpectateContext());
    this.syncLeaderboardAndSpectate();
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
      graphics: { ...this.graphicsSettings },
    });
  }

  private getBonusScoreTotal(): number {
    return this.driftRingManager.getScore() + this.trafficManager.getBonusScore();
  }

  private getBonusCountTotal(): number {
    return this.driftRingManager.getCollectedCount() + this.trafficManager.getNearMissCount();
  }

  private syncLeaderboardAndSpectate(): void {
    if (this.raceEnded && this.finalRaceResults) {
      this.callbacks.onLeaderboardChange?.(this.finalRaceResults);
      this.callbacks.onSpectateTargetsChange?.([], null);
      return;
    }

    const lapProgress = this.raceLapState.active
      ? this.raceLapState.finished
        ? 1
        : Math.min(0.999, Math.max(0, this.raceLapState.totalProgress))
      : 0;
    const { entries, targets } = this.remotePlayerManager.buildLeaderboardAndSpectate(
      {
        speedKmh: this.latestTelemetry.speedKmh,
        lapActive: this.raceLapState.active,
        progress: lapProgress,
        totalLaps: this.raceLapState.totalLaps,
        currentLap: this.raceLapState.currentLap,
        completedLaps: this.raceLapState.completedLaps,
        currentCheckpoint: this.raceLapState.nextCheckpointIndex,
        totalCheckpoints: CHECKPOINT_COUNT,
        distToNextCheckpoint: this.raceLapState.distToNextCheckpoint,
        bestLapMs: this.raceLapState.bestLapMs,
        finished: this.raceLapState.finished,
        finishTimeMs: this.raceLapState.finishTimeMs,
        driftScore: this.getBonusScoreTotal(),
        driftRings: this.getBonusCountTotal(),
      },
      this.roomInfo?.mode
    );

    this.callbacks.onLeaderboardChange?.(entries);
    this.callbacks.onSpectateTargetsChange?.(targets, this.cameraController.getSpectateTargetId());
  }

  private animate = (): void => {
    if (this.destroyed || this.isPageHidden) return;

    const rawDt = this.clock.getDelta();
    const dt = Math.min(rawDt, 0.05);

    if (this.finishAckPending) {
      const nowPerf = performance.now();
      if (this.raceEnded || !this.raceLapState.finished) {
        this.finishAckPending = false;
      } else if (nowPerf - this.lastFinishRequestMs >= FINISH_REQUEST_RETRY_MS) {
        this.lastFinishRequestMs = nowPerf;
        this.socketService.sendFinishRace({
          finishTimeMs: this.pendingFinishTimeMs,
          lastLapTimeMs:
            this.raceLapState.lapTimesMs[this.raceLapState.lapTimesMs.length - 1] ?? null,
          lapTimesMs: [...this.raceLapState.lapTimesMs],
          bestLapMs: this.raceLapState.bestLapMs,
          driftScore: this.getBonusScoreTotal(),
          driftRings: this.getBonusCountTotal(),
        });
      }
    }

    if (
      this.cameraController.getSpectateTargetId() !== null &&
      !this.cameraController.isSpectateAllowed(
        this.roomInfo?.mode,
        this.raceLapState.finished,
        this.raceEnded,
        this.isSpectatorRole()
      )
    ) {
      this.cameraController.clearSpectate(this.getSpectateContext());
    }

    const activeSpectateId = this.cameraController.getSpectateTargetId();
    const isSpecRole = this.isSpectatorRole();
    const isFreeCamMode =
      this.cameraController.getSpectatorViewMode() === 'free' &&
      this.isSpectatingActive();

    if (this.phase === 'menu' || this.phase === 'lobby') {
      this.cameraController.updateOrbitCamera(dt, 0.25);
      this.sound.stopDrivingSounds();
      const dp = this.driftUpdateParamsPool;
      dp.dt = dt;
      dp.prevCarX = this.carCtrl.car.position.x;
      dp.prevCarZ = this.carCtrl.car.position.z;
      dp.carPos = this.carCtrl.car.position;
      dp.isDriftingNow = false;
      dp.canCollect = false;
      this.driftRingManager.update(dp);
      this.trafficManager.update(dt, this.carCtrl, false, !isSpecRole);
    } else if (this.phase === 'countdown') {
      if (isSpecRole) {
        this.latestTelemetry.isInTheZone = false;
        this.sound.stopDrivingSounds();
        if (!this.settingsOpen && isFreeCamMode) {
          const camPos = this.cameraController.updateFreeCam(
            dt,
            this.inputManager.getSpectatorMoveInputs()
          );
          this.world.updateDynamicWorld?.(camPos.x, camPos.z);
        } else if (activeSpectateId) {
          this.cameraController.updateSpectating(
            dt,
            this.getSpectateContext(),
            this.getSpectateTargetSpeedKmh(activeSpectateId)
          );
        } else {
          const nextIds = this.remotePlayerManager.getActiveSpectateIds(this.roomInfo?.mode);
          if (nextIds.length > 0) {
            this.cameraController.applySpectateTarget(nextIds[0], this.getSpectateContext());
          } else {
            this.cameraController.updateOrbitCamera(dt, 0.2);
          }
        }
        this.trafficManager.update(dt, this.carCtrl, false, false);
      } else {
        this.cameraController.updateFollowCamera(false, dt, this.carCtrl.state, null, 0);
        this.latestTelemetry.isInTheZone = false;
        const ep = this.engineSoundParamsPool;
        ep.rpm = 1000;
        ep.speedKmh = 0;
        ep.throttle = 0;
        ep.active = true;
        ep.isInTheZone = false;
        this.sound.updateEngine(ep);
        this.screechSoundParamsPool.active = false;
        this.screechSoundParamsPool.isInTheZone = false;
        this.sound.updateScreech(this.screechSoundParamsPool);
        const dp = this.driftUpdateParamsPool;
        dp.dt = dt;
        dp.prevCarX = this.carCtrl.car.position.x;
        dp.prevCarZ = this.carCtrl.car.position.z;
        dp.carPos = this.carCtrl.car.position;
        dp.isDriftingNow = false;
        dp.canCollect = false;
        this.driftRingManager.update(dp);
        this.trafficManager.update(dt, this.carCtrl, false, true);
      }
    } else if (this.garageOpen || this.settingsOpen) {
      this.latestTelemetry.isInTheZone = false;
      if (this.garageOpen) {
        this.cameraController.updateOrbitCamera(dt, 0.48);
      }
      this.sound.stopDrivingSounds();
      this.trafficManager.update(dt, this.carCtrl, false, false);
    } else if (isSpecRole || activeSpectateId) {
      this.latestTelemetry.isInTheZone = false;
      this.sound.stopDrivingSounds();
      if (isFreeCamMode) {
        const camPos = this.cameraController.updateFreeCam(
          dt,
          this.inputManager.getSpectatorMoveInputs()
        );
        this.world.updateDynamicWorld?.(camPos.x, camPos.z);
      } else if (activeSpectateId) {
        this.cameraController.updateSpectating(
          dt,
          this.getSpectateContext(),
          this.getSpectateTargetSpeedKmh(activeSpectateId)
        );
      } else if (isSpecRole) {
        const nextIds = this.remotePlayerManager.getActiveSpectateIds(this.roomInfo?.mode);
        if (nextIds.length > 0) {
          this.cameraController.applySpectateTarget(nextIds[0], this.getSpectateContext());
        } else {
          this.cameraController.setSpectatorViewMode('free');
          const camPos = this.cameraController.updateFreeCam(
            dt,
            this.inputManager.getSpectatorMoveInputs()
          );
          this.world.updateDynamicWorld?.(camPos.x, camPos.z);
        }
      }
      const dp = this.driftUpdateParamsPool;
      dp.dt = dt;
      dp.prevCarX = this.carCtrl.car.position.x;
      dp.prevCarZ = this.carCtrl.car.position.z;
      dp.carPos = this.carCtrl.car.position;
      dp.isDriftingNow = false;
      dp.canCollect = false;
      this.driftRingManager.update(dp);
      this.trafficManager.update(dt, this.carCtrl, false, false);
    } else if (this.raceLapState.finished || this.raceEnded) {
      this.latestTelemetry.isInTheZone = false;
      this.sound.stopDrivingSounds();
      const finishCenter = this.cameraController.getFinishViewCenter();
      if (this.raceLapState.finished && !this.raceEnded && finishCenter) {
        this.cameraController.updateOrbitCamera(dt, 0.18, finishCenter, 16, 6);
      } else {
        this.cameraController.updateOrbitCamera(dt, 0.22);
      }
      this.trafficManager.update(dt, this.carCtrl, false, false);
    } else {
      const prevCarX = this.carCtrl.car.position.x;
      const prevCarZ = this.carCtrl.car.position.z;
      const driver = this.autopilotAI.resolveDriver(
        dt,
        this.world,
        this.carCtrl.getMotion(),
        this.inputManager,
        () => this.resetCarOnTrack()
      );
      const isRearCamMode = this.cameraController.getMode() === 3;
      const hud = this.carCtrl.update(dt, driver, isRearCamMode);
      const inputs = driver.getInputs();

      this.world.updateDynamicWorld?.(this.carCtrl.car.position.x, this.carCtrl.car.position.z);
      const canScoreNearMiss =
        !this.raceLapState.finished &&
        !this.raceEnded &&
        (this.roomInfo?.mode !== 'RACE' || this.raceStatus === 'RACING');
      this.trafficManager.update(dt, this.carCtrl, canScoreNearMiss);

      this.cameraController.updateFollowCamera(false, dt, this.carCtrl.state, null, hud.speedKmh);

      const canCollectRings =
        this.roomInfo?.mode === 'RACE' &&
        this.raceStatus === 'RACING' &&
        this.raceLapState.active &&
        !this.raceLapState.finished &&
        !this.raceEnded;

      const dp = this.driftUpdateParamsPool;
      dp.dt = dt;
      dp.prevCarX = prevCarX;
      dp.prevCarZ = prevCarZ;
      dp.carPos = this.carCtrl.car.position;
      dp.isDriftingNow = hud.isDrifting || inputs.handbrake;
      dp.canCollect = canCollectRings;
      this.driftRingManager.update(dp);

      const now = performance.now();
      const tel = this.latestTelemetry;
      tel.speedKmh = hud.speedKmh;
      tel.surfaceText = hud.surfaceText;
      tel.surfaceWarn = hud.surfaceWarn;
      tel.gear = hud.gear;
      tel.gearLabel = hud.gearLabel;
      tel.rpmInt = hud.rpmInt;
      tel.steerNorm = hud.steerNorm;
      tel.isDrifting = hud.isDrifting;
      tel.isInTheZone = hud.isInTheZone;
      tel.camMode = this.cameraController.getMode();
      tel.camName = this.cameraController.getModeName();
      tel.isPointerLocked = this.inputManager.isPointerLocked();
      tel.driftScore = this.getBonusScoreTotal();
      tel.driftRings = this.getBonusCountTotal();
      tel.currentLap = this.raceLapState.currentLap;
      tel.totalLaps = this.raceLapState.totalLaps;
      tel.currentCheckpoint = this.raceLapState.nextCheckpointIndex;
      tel.totalCheckpoints = CHECKPOINT_COUNT;
      tel.currentLapTimeMs =
        this.raceLapState.active &&
        !this.raceLapState.finished &&
        this.raceLapState.currentLapStartTimeMs !== null
          ? Math.max(0, Math.round(now - this.raceLapState.currentLapStartTimeMs))
          : 0;
      tel.bestLapMs = this.raceLapState.bestLapMs;

      if (now - this.lastTelemetryTime >= TELEMETRY_INTERVAL_MS) {
        this.lastTelemetryTime = now;
        this.callbacks.onTelemetry?.({ ...tel });
      }

      const ep = this.engineSoundParamsPool;
      ep.rpm = hud.rpmInt;
      ep.speedKmh = hud.speedKmh;
      ep.throttle = inputs.throttle;
      ep.active = true;
      ep.isInTheZone = hud.isInTheZone;
      this.sound.updateEngine(ep);

      const sp = this.screechSoundParamsPool;
      sp.speedKmh = hud.speedKmh;
      sp.isDrifting = hud.isDrifting;
      sp.isBraking = inputs.brakeInput > 0 || inputs.handbrake;
      sp.steerNorm = hud.steerNorm;
      sp.surfaceText = hud.surfaceText;
      sp.active = true;
      sp.isInTheZone = hud.isInTheZone;
      this.sound.updateScreech(sp);

      if (this.raceLapState.active && !this.raceLapState.finished && !this.raceEnded) {
        const roadInfo = this.world.getClosestRoadInfo(
          this.carCtrl.car.position.x,
          this.carCtrl.car.position.z,
          this.roadInfoPool
        );
        this.updateRaceLapProgress(roadInfo, now);
      }

      if (this.socketService.isConnected()) {
        const car = this.carCtrl.car;
        const netState = this.carCtrl.getNetworkState();
        const lapProgress = this.raceLapState.active
          ? this.raceLapState.finished
            ? 1
            : Math.min(0.999, Math.max(0, this.raceLapState.totalProgress))
          : 0;
        const np = this.netMovePayloadPool;
        np.x = car.position.x;
        np.y = car.position.y;
        np.z = car.position.z;
        np.qx = car.quaternion.x;
        np.qy = car.quaternion.y;
        np.qz = car.quaternion.z;
        np.qw = car.quaternion.w;
        np.gear = netState.gear;
        np.speed = netState.speed;
        np.steer = netState.steer;
        np.progress = lapProgress;
        np.finished = this.raceLapState.finished;
        np.finishTimeMs = this.raceLapState.finishTimeMs;
        np.driftScore = this.getBonusScoreTotal();
        np.driftRings = this.getBonusCountTotal();
        np.currentLap = this.raceLapState.currentLap;
        np.completedLaps = this.raceLapState.completedLaps;
        np.currentCheckpoint = this.raceLapState.nextCheckpointIndex;
        np.distToNextCheckpoint = this.raceLapState.distToNextCheckpoint;
        np.bestLapMs = this.raceLapState.bestLapMs;
        this.socketService.sendPlayerState(np, false);
      }
    }

    const spectateMesh =
      !isFreeCamMode && activeSpectateId
        ? this.remotePlayerManager.getPlayerMesh(activeSpectateId)
        : null;
    if (spectateMesh) {
      this.world.updateDynamicWorld?.(spectateMesh.position.x, spectateMesh.position.z);
    }

    this.remotePlayerManager.update(dt);
    const activeRemoteHorns = this.sound.getActiveRemoteHornIds();
    const audioRefPos = isSpecRole || activeSpectateId ? this.camera.position : this.carCtrl.car.position;
    for (let i = 0; i < activeRemoteHorns.length; i++) {
      const pid = activeRemoteHorns[i];
      const mesh = this.remotePlayerManager.getPlayerMesh(pid);
      if (mesh) {
        this.sound.updateRemoteHornDistance(pid, audioRefPos.distanceTo(mesh.position));
      } else {
        this.sound.clearRemoteHorn(pid);
      }
    }
    const nowMs = performance.now();
    if (this.roomInfo && nowMs - this.lastLeaderboardTime >= LEADERBOARD_INTERVAL_MS) {
      this.lastLeaderboardTime = nowMs;
      this.syncLeaderboardAndSpectate();
    }
    if (this.isSpectatingActive()) {
      this.emitSpectatorHud(false);
    }

    this.renderer.render(this.scene, this.camera);
    if (this.shouldRenderFrontPip()) {
      this.renderFrontPipView();
    }
    if (this.isSoftwareGl) {
      this.afterDraw(this.animate);
    } else {
      this.rafId = window.requestAnimationFrame(this.animate);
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
    this.rafId = window.requestAnimationFrame(this.animate);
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
    totalLaps?: number;
    role?: PlayerRole;
  }): void {
    this.sound.unlock();
    this.callbacks.onJoinLoadingChange?.(true);
    this.socketService.connectAndJoin({
      ...params,
      carConfig: { ...this.currentTuning },
      headlightsOn: this.carCtrl.getHeadlightsOn(),
    });
  }

  public switchRole(role?: PlayerRole): void {
    this.sound.unlock();
    this.socketService.switchRole(role);
  }

  public startRace(): void {
    this.sound.unlock();
    this.socketService.startRace();
  }

  public returnToLobby(): void {
    this.sound.unlock();
    this.socketService.returnToLobby();
  }

  public leaveRoom(): void {
    this.sound.unlock();
    this.socketService.leaveRoom();
    this.stopCountdown();
    this.stopRaceEndCountdown();
    this.raceEnded = false;
    this.finalRaceResults = null;
    this.raceStartPerfMs = null;
    this.setGarageOpen(false);
    this.setSettingsOpen(false);
    this.raceStatus = 'IDLE';
    this.cameraController.resetSpectateState(false);
    this.inputManager.exitToMenu();
    if (this.currentMapId !== 'mountain') {
      this.rebuildWorld('mountain');
    } else {
      this.carCtrl.setWorld(this.world);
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
    this.emitSpectatorHud(true);

    this.latestTelemetry = {
      speedKmh: 0,
      surfaceText: 'Đất phẳng',
      surfaceWarn: false,
      gear: 1,
      gearLabel: '1',
      rpmInt: 1000,
      steerNorm: 0,
      camMode: this.cameraController.getMode(),
      camName: this.cameraController.getModeName(),
      isPointerLocked: false,
      isDrifting: false,
      isInTheZone: false,
      driftScore: 0,
      driftRings: 0,
      headlightsOn: this.carCtrl.getHeadlightsOn(),
      hornActive: false,
      currentLap: 1,
      totalLaps: DEFAULT_RACE_LAPS,
      currentCheckpoint: 0,
      totalCheckpoints: CHECKPOINT_COUNT,
      currentLapTimeMs: 0,
      bestLapMs: null,
    };
    this.callbacks.onTelemetry?.(this.latestTelemetry);
    this.setPhase('menu');
  }

  public resetCarOnTrack(): void {
    if (
      this.phase !== 'racing' ||
      this.cameraController.getSpectateTargetId() ||
      this.raceLapState.finished ||
      this.raceEnded
    ) {
      return;
    }
    if (this.world.getResetSpawn) {
      this.carCtrl.teleportTo(
        this.world.getResetSpawn(this.carCtrl.car.position.x, this.carCtrl.car.position.z)
      );
      this.world.updateDynamicWorld?.(this.carCtrl.car.position.x, this.carCtrl.car.position.z);
    } else {
      const info = this.world.getClosestRoadInfo(
        this.carCtrl.car.position.x,
        this.carCtrl.car.position.z
      );
      this.carCtrl.resetCar(info.u);
    }
    this.inputManager.resetSteer();
    this.cameraController.updateFollowCamera(true, 0, this.carCtrl.state, null, 0);
  }

  public setGarageOpen(open: boolean, requestLock = true): void {
    if (open) {
      if (this.phase === 'countdown' || this.phase === 'racing') return;
      if (this.phase === 'lobby' && this.isSpectatorRole()) return;
    }
    if (this.garageOpen === open) return;
    this.garageOpen = open;
    this.clock.getDelta();
    if (open) {
      this.inputManager.clearInputs();
      this.inputManager.releasePointerLock();
      this.cameraController.setOrbitAngle(this.carCtrl.car.rotation.y + 0.75);
      this.sound.stopDrivingSounds();
    } else {
      if (this.phase === 'racing') {
        this.cameraController.updateFollowCamera(true, 0, this.carCtrl.state, null, 0);
      }
      if (this.carConfigSyncTimer !== null) {
        window.clearTimeout(this.carConfigSyncTimer);
        this.carConfigSyncTimer = null;
      }
      if (this.socketService.isConnected()) {
        this.socketService.sendCarConfig({ ...this.currentTuning });
      }
      if (
        requestLock &&
        this.phase === 'racing' &&
        !this.raceLapState.finished &&
        !this.raceEnded &&
        !this.cameraController.getSpectateTargetId()
      ) {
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
      if (this.latestTelemetry.isInTheZone) {
        this.latestTelemetry.isInTheZone = false;
        this.callbacks.onTelemetry?.({ ...this.latestTelemetry });
      }
    } else {
      this.clock.getDelta();
      if (
        requestLock &&
        this.phase === 'racing' &&
        !this.raceLapState.finished &&
        !this.raceEnded &&
        !this.cameraController.getSpectateTargetId()
      ) {
        this.inputManager.requestPointerLockIfMouse();
      }
    }
    this.callbacks.onSettingsOpenChange?.(open);
  }

  private scheduleCarConfigSync(immediate = false): void {
    if (!this.socketService.isConnected()) return;
    if (this.carConfigSyncTimer !== null) {
      window.clearTimeout(this.carConfigSyncTimer);
      this.carConfigSyncTimer = null;
    }
    if (immediate) {
      this.socketService.sendCarConfig({ ...this.currentTuning });
      return;
    }
    this.carConfigSyncTimer = window.setTimeout(() => {
      this.carConfigSyncTimer = null;
      if (!this.destroyed && this.socketService.isConnected()) {
        this.socketService.sendCarConfig({ ...this.currentTuning });
      }
    }, 65);
  }

  public getTuning(): CarTuningConfig {
    return { ...this.currentTuning };
  }

  public updateTuning(partial: Partial<CarTuningConfig>): CarTuningConfig {
    this.currentTuning = normalizeCarTuningConfig({ ...this.currentTuning, ...partial }, false);
    this.carCtrl.applyTuning(this.currentTuning);
    saveGarageConfig(this.currentTuning);
    this.scheduleCarConfigSync(false);
    return { ...this.currentTuning };
  }

  public resetTuning(defaults: CarTuningConfig): CarTuningConfig {
    this.currentTuning = normalizeCarTuningConfig(defaults, false);
    this.carCtrl.applyTuning(this.currentTuning);
    saveGarageConfig(this.currentTuning);
    this.scheduleCarConfigSync(true);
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

  public getGraphicsSettings(): GraphicsSettings {
    return { ...this.graphicsSettings };
  }

  public setGraphicsSettings(partial: Partial<GraphicsSettings>): GraphicsSettings {
    this.graphicsSettings = normalizeGraphicsSettings(
      { ...this.graphicsSettings, ...partial },
      this.isSoftwareGl
    );
    saveGraphicsSettings(this.graphicsSettings);
    this.applyGraphicsSettings();
    this.emitSettingsSnapshot();
    return { ...this.graphicsSettings };
  }

  private canUseDrivingAccessoryControls(): boolean {
    return (
      (this.phase === 'racing' || this.phase === 'countdown') &&
      !this.isSpectatorRole() &&
      this.cameraController.getSpectateTargetId() === null &&
      !this.raceLapState.finished &&
      !this.raceEnded &&
      !this.garageOpen &&
      !this.settingsOpen
    );
  }

  private canUseDrivingGearControls(): boolean {
    return (
      this.phase === 'racing' &&
      !this.isSpectatorRole() &&
      !this.cameraController.getSpectateTargetId() &&
      !this.raceLapState.finished &&
      !this.raceEnded &&
      !this.garageOpen &&
      !this.settingsOpen
    );
  }

  public unlockSound(): void {
    this.sound.unlock();
  }

  public setMobileMode(enabled: boolean): void {
    this.inputManager.setMobileMode(enabled);
  }

  public setTouchThrottle(active: boolean): void {
    if (active) this.sound.unlock();
    this.inputManager.setTouchThrottle(active);
  }

  public setTouchBrake(active: boolean): void {
    if (active) this.sound.unlock();
    this.inputManager.setTouchBrake(active);
  }

  public setTouchHandbrake(active: boolean): void {
    if (active) this.sound.unlock();
    this.inputManager.setTouchHandbrake(active);
  }

  public setTouchSteerLeft(active: boolean): void {
    if (active) this.sound.unlock();
    this.inputManager.setTouchSteerLeft(active);
  }

  public setTouchSteerRight(active: boolean): void {
    if (active) this.sound.unlock();
    this.inputManager.setTouchSteerRight(active);
  }

  public setTouchWheelSteer(active: boolean, norm = 0): void {
    if (active) this.sound.unlock();
    this.inputManager.setTouchWheelSteer(active, norm);
  }

  public shiftUp(): void {
    if (!this.canUseDrivingGearControls()) return;
    this.sound.unlock();
    this.carCtrl.shiftUp();
  }

  public shiftDown(): void {
    if (!this.canUseDrivingGearControls()) return;
    this.sound.unlock();
    this.carCtrl.shiftDown();
  }

  public toggleHeadlights(): boolean {
    if (!this.canUseDrivingAccessoryControls()) {
      return this.latestTelemetry.headlightsOn;
    }
    this.sound.unlock();
    const on = this.carCtrl.toggleHeadlights();
    this.latestTelemetry.headlightsOn = on;
    this.callbacks.onTelemetry?.({ ...this.latestTelemetry });
    this.socketService.sendHeadlights(on);
    return on;
  }

  public setHornActive(active: boolean): void {
    if (active && !this.canUseDrivingAccessoryControls()) return;
    if (this.latestTelemetry.hornActive === active) return;
    if (active) this.sound.unlock();
    this.sound.setLocalHorn(active);
    this.latestTelemetry.hornActive = active;
    this.callbacks.onTelemetry?.({ ...this.latestTelemetry });
    this.socketService.sendHorn(active);
  }

  public cycleCamera(): void {
    this.cameraController.cycleMode();
  }

  public setSpectateTarget(playerId: string | null): void {
    if (playerId !== null && this.cameraController.getSpectatorViewMode() === 'free') {
      this.cameraController.setSpectatorViewMode('follow');
      this.inputManager.releasePointerLock();
    }
    this.cameraController.setSpectateTarget(playerId, this.getSpectateContext());
    this.emitSpectatorHud(true);
  }

  public setSpectatorViewMode(mode: SpectatorViewMode): void {
    if (!this.isSpectatingActive()) return;
    if (mode === 'follow') {
      const activeIds = this.remotePlayerManager.getActiveSpectateIds(this.roomInfo?.mode);
      if (activeIds.length === 0) {
        this.callbacks.onToast?.('Hiện không còn tay đua nào trên đường đua để theo dõi.', 'host');
        return;
      }
      this.cameraController.setSpectatorViewMode('follow');
      this.inputManager.releasePointerLock();
      const currentTarget = this.cameraController.getSpectateTargetId();
      if (!currentTarget || !activeIds.includes(currentTarget)) {
        this.cameraController.applySpectateTarget(activeIds[0], this.getSpectateContext());
      }
    } else {
      this.cameraController.setSpectatorViewMode('free');
    }
    this.emitSpectatorHud(true);
  }

  public toggleSpectatorViewMode(): void {
    const next: SpectatorViewMode =
      this.cameraController.getSpectatorViewMode() === 'follow' ? 'free' : 'follow';
    this.setSpectatorViewMode(next);
  }

  public stepSpectateTarget(dir: -1 | 1): void {
    if (!this.isSpectatingActive()) return;
    const activeIds = this.remotePlayerManager.getActiveSpectateIds(this.roomInfo?.mode);
    if (activeIds.length === 0) return;
    if (this.cameraController.getSpectatorViewMode() !== 'follow') {
      this.cameraController.setSpectatorViewMode('follow');
      this.inputManager.releasePointerLock();
    }
    const curId = this.cameraController.getSpectateTargetId();
    const idx = curId ? activeIds.indexOf(curId) : -1;
    const nextIdx =
      idx === -1 ? 0 : (idx + dir + activeIds.length) % activeIds.length;
    this.cameraController.setSpectateTarget(activeIds[nextIdx], this.getSpectateContext());
    this.emitSpectatorHud(true);
  }

  public toggleSpectatorWheelTarget(): void {
    this.wheelTarget = this.wheelTarget === 'speed' ? 'fov' : 'speed';
    this.emitSpectatorHud(true);
  }

  public handleSpectatorWheel(deltaY: number): void {
    if (!this.isSpectatingActive()) return;
    const step = deltaY < 0 ? 1 : -1;
    if (this.cameraController.getSpectatorViewMode() === 'free') {
      if (this.wheelTarget === 'speed') {
        this.cameraController.adjustFreeCamSpeed(step);
      } else {
        this.cameraController.adjustFreeCamFov(-step * 1);
      }
      this.emitSpectatorHud(true);
    } else {
      this.cameraController.adjustFollowOrbitDistance(-step);
    }
  }

  public requestSpectatorPointerLock(): void {
    this.inputManager.requestSpectatorPointerLock();
  }

  public resetFollowOrbit(): void {
    this.cameraController.resetFollowOrbit();
    this.cameraController.setMode(0);
  }

  public verifyAdmin(password: string): Promise<AdminVerifyResult> {
    return this.socketService.verifyAdmin(password);
  }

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

  public setAdminPanelOpen(open: boolean): void {
    if (open) this.inputManager.releasePointerLock();
  }

  public updateAdminState(partial: Partial<AdminState>): void {
    this.autopilotAI.updateAdminState(partial, this.inputManager);
  }

  public boostSpeed(kmh = 80): void {
    if (typeof window === 'undefined' || !window.adminState?.isUnlocked) return;
    if (
      this.phase !== 'racing' ||
      this.cameraController.getSpectateTargetId() ||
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
    this.cameraController.updateFollowCamera(true, 0, this.carCtrl.state, null, 0);

    if (this.raceLapState.active && !this.raceLapState.finished) {
      const lap = this.raceLapState;
      while (lap.nextCheckpointIndex < lap.checkpoints.length) {
        const cp = lap.checkpoints[lap.nextCheckpointIndex];
        cp.hit = true;
        this.socketService.sendCheckpointPassed({
          lap: lap.currentLap,
          checkpointIndex: cp.index,
          distToNextCheckpoint: 10,
        });
        lap.nextCheckpointIndex += 1;
      }
      lap.prevU = finishSpawn.u;
      lap.lapSignedProgress = 0.96;
      lap.distToNextCheckpoint = 10;
      this.updateCheckpointGateVisual();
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
    return this.cameraController.getModeName();
  }

  public getCameraMode(): CameraMode {
    return this.cameraController.getMode();
  }

  public dispose(): void {
    this.destroyed = true;
    this.stopCountdown();
    this.stopRaceEndCountdown();
    if (this.carConfigSyncTimer !== null) {
      window.clearTimeout(this.carConfigSyncTimer);
      this.carConfigSyncTimer = null;
    }
    this.stopLoop();
    this.resizeObserver?.disconnect();
    window.removeEventListener('pointerdown', this.unlockAudioOnce);
    window.removeEventListener('keydown', this.unlockAudioOnce);
    window.removeEventListener('resize', this.handleResize);
    window.removeEventListener('keydown', this.handleManualOverrideKey, true);
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    this.renderer.domElement.removeEventListener('webglcontextlost', this.handleContextLost);
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.handleContextRestored);
    this.inputManager.dispose();
    this.remotePlayerManager.dispose();
    this.driftRingManager.dispose();
    this.trafficManager.dispose();
    this.socketService.dispose();
    this.disposeCheckpointGate();
    this.carCtrl.dispose();
    this.world.dispose();
    this.sound.dispose();
    this.envTarget.dispose();
    this.pipRenderTarget.dispose();
    this.pipBlitGeo.dispose();
    this.pipBlitMat.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  AdminState,
  AdminVerifyResult,
  CameraMode,
  CarTuningConfig,
  ControlMode,
  DriftNotice,
  GameSettings,
  GraphicsSettings,
  KeyBindings,
  LeaderboardEntry,
  MapId,
  getMapLabel,
  normalizeMapId,
  RaceEndReason,
  RoomInfo,
  RoomMode,
  SpectateTarget,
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
const FINISH_REQUEST_RETRY_MS = 1000;
const CHECKPOINT_COUNT = 3;
const CHECKPOINT_WINDOW = 0.03;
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
  };
  private readonly spectateCtxPool: SpectateContext;

  private readonly raceLapState = {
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
  private carConfigSyncTimer: number | null = null;
  private latestTelemetry: TelemetryData;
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
    };

    this.spectateCtxPool = {
      mode: undefined,
      raceLapFinished: false,
      raceEnded: false,
      raceStatus: 'IDLE',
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

    this.inputManager = new InputManager({
      canvas: this.renderer.domElement,
      camera: this.camera,
      getCar: () => this.carCtrl.car,
      getSurfaceInfo: (x, z) => this.world.getSurfaceInfo(x, z, this.surfaceInfoPool),
      isControlLocked: () =>
        this.phase !== 'racing' ||
        this.cameraController.getSpectateTargetId() !== null ||
        this.raceLapState.finished ||
        this.raceEnded,
      isSpectating: () =>
        this.phase === 'racing' && this.cameraController.getSpectateTargetId() !== null,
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
          !this.cameraController.getSpectateTargetId() &&
          !this.raceLapState.finished &&
          !this.raceEnded
        ) {
          this.carCtrl.shiftUp();
        }
      },
      onShiftDown: () => {
        if (
          this.phase === 'racing' &&
          !this.cameraController.getSpectateTargetId() &&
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
        this.cameraController.syncModeFromInput(mode, name);
      },
      onPointerLockChange: (locked) => {
        this.latestTelemetry.isPointerLocked = locked;
        this.callbacks.onTelemetry?.({ ...this.latestTelemetry });
      },
      onToggleLeaderboard: () => {
        this.callbacks.onToggleLeaderboard?.();
      },
      canUseAccessoryControls: () =>
        (this.phase === 'racing' || this.phase === 'countdown') &&
        this.cameraController.getSpectateTargetId() === null &&
        !this.raceLapState.finished &&
        !this.raceEnded &&
        !this.garageOpen &&
        !this.settingsOpen,
      onToggleHeadlights: () => {
        const on = this.carCtrl.toggleHeadlights();
        this.latestTelemetry.headlightsOn = on;
        this.callbacks.onTelemetry?.({ ...this.latestTelemetry });
        this.socketService.sendHeadlights(on);
      },
      onHornChange: (active) => {
        this.sound.setLocalHorn(active);
        this.latestTelemetry.hornActive = active;
        this.callbacks.onTelemetry?.({ ...this.latestTelemetry });
        this.socketService.sendHorn(active);
      },
    });
    this.cameraController.setInputManager(this.inputManager);

    this.socketService = new SocketService(this.scene, this.world, {
      onRoomJoined: ({ roomId, mode, mapId, status, hostId, myId, playerName, players }) => {
        this.callbacks.onJoinLoadingChange?.(false);
        this.callbacks.onClearToasts?.();
        this.resetRaceLapState();
        this.stopRaceEndCountdown();
        this.raceEnded = false;
        this.finalRaceResults = null;
        this.cameraController.resetSpectateState(true);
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

        this.carCtrl.teleportTo(this.world.getFreeRoamSpawn());
        this.world.updateDynamicWorld?.(this.carCtrl.car.position.x, this.carCtrl.car.position.z);
        if (mode === 'RACE' && status === 'WAITING') {
          this.setPhase('lobby');
        } else {
          this.setPhase('racing');
          this.clock.getDelta();
          this.cameraController.updateFollowCamera(true, 0, this.carCtrl.state, null, 0);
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
        if (this.cameraController.getSpectateTargetId() === playerId) {
          if (this.raceLapState.finished && !this.raceEnded) {
            const nextIds = this.remotePlayerManager.getActiveSpectateIds(this.roomInfo?.mode);
            this.cameraController.applySpectateTarget(nextIds[0] || null, this.getSpectateContext());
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
      onRaceStarting: ({ mySlot, countdownSec }) => {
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
            driftScore: 0,
            driftRings: 0,
          },
          true
        );
        this.startCountdown(countdownSec);
      },
      onPlayerFinished: ({ playerId }) => {
        this.remotePlayerManager.setPlayerFinished(playerId, true);
        if (this.cameraController.getSpectateTargetId() === playerId) {
          const nextIds = this.remotePlayerManager.getActiveSpectateIds(this.roomInfo?.mode);
          this.cameraController.applySpectateTarget(nextIds[0] || null, this.getSpectateContext());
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
          driftScore: item.driftScore ?? 0,
          driftRings: item.driftRings ?? 0,
          timeScore: item.timeScore ?? 0,
          totalScore: item.totalScore ?? item.driftScore ?? 0,
          rank: item.rank,
        }));

        this.callbacks.onLeaderboardChange?.(this.finalRaceResults);
        this.callbacks.onSpectateTargetsChange?.([], null);
        this.callbacks.onRaceEnded?.({
          reason: payload.reason,
          mapId: normalizeMapId(payload.mapId || this.currentMapId),
          results: this.finalRaceResults,
        });
        this.callbacks.onToast?.(
          payload.reason === 'all_finished'
            ? '🏁 Tất cả tay đua đã về đích! Cuộc đua kết thúc.'
            : '⏱️ Hết 20 giây! Cuộc đua đã kết thúc.',
          'host'
        );
      },
      onReturnedToLobby: (info) => {
        this.resetPlayerRaceState();
        this.raceStatus = 'IDLE';
        this.roomInfo = info;
        this.callbacks.onRoomInfoChange?.(info);
        this.carCtrl.teleportTo(this.world.getFreeRoamSpawn());
        this.inputManager.resetSteer();
        this.setPhase('lobby');
        this.syncLeaderboardAndSpectate();
      },
      onJoinError: (message) => {
        this.callbacks.onJoinLoadingChange?.(false);
        this.raceStatus = 'IDLE';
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
        this.callbacks.onJoinError?.(message);
      },
      onAdminAuthChange: (unlocked, error) => {
        this.callbacks.onAdminAuthChange?.(unlocked, error);
      },
      onRemoteHorn: (playerId, active) => {
        const mesh = this.remotePlayerManager.getPlayerMesh(playerId);
        const dist = mesh ? this.carCtrl.car.position.distanceTo(mesh.position) : 25;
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

  private getSpectateContext(): SpectateContext {
    this.spectateCtxPool.mode = this.roomInfo?.mode;
    this.spectateCtxPool.raceLapFinished = this.raceLapState.finished;
    this.spectateCtxPool.raceEnded = this.raceEnded;
    this.spectateCtxPool.raceStatus = this.raceStatus;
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
    const nextMapId = normalizeMapId(mapId);
    this.world = createWorld(this.scene, nextMapId, this.world);
    this.currentMapId = nextMapId;
    this.carCtrl.setWorld(this.world);
    this.remotePlayerManager.setWorld(this.world);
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
    this.cameraController.setFinishViewCenter(null);
    this.cameraController.setFinishedAt(null);
    this.driftRingManager.reset();
    this.trafficManager.reset();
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
    this.cameraController.resetSpectateState(true);
    this.carCtrl.car.visible = true;

    const spawn = this.world.getGridSpawn(slotIndex);
    this.carCtrl.teleportTo(spawn);
    this.world.updateDynamicWorld?.(this.carCtrl.car.position.x, this.carCtrl.car.position.z);
    this.inputManager.resetSteer();
    this.cameraController.updateFollowCamera(true, 0, this.carCtrl.state, null, 0);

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

  private armRaceStart(): void {
    this.raceStatus = 'RACING';
    this.raceEnded = false;
    this.cameraController.setFinishViewCenter(null);
    this.cameraController.setFinishedAt(null);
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
    for (const cp of this.raceLapState.checkpoints) {
      if (cp.hit) continue;
      let d = Math.abs(u - cp.u);
      if (!this.world.isOpenTrack) d = Math.min(d, 1 - d);
      if (d <= this.raceLapState.checkpointRadius) cp.hit = true;
    }
  }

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

  private onLocalPlayerFinished(finishTimeMs: number | null): void {
    const lap = this.raceLapState;
    if (lap.finished || this.raceEnded) return;
    if (this.roomInfo?.mode !== 'RACE' || this.raceStatus !== 'RACING') return;

    lap.finished = true;
    lap.totalProgress = lap.targetProgress;
    lap.finishTimeMs = finishTimeMs ?? this.pendingFinishTimeMs;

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
      ? this.raceLapState.totalProgress / this.raceLapState.targetProgress
      : 0;
    const { entries, targets } = this.remotePlayerManager.buildLeaderboardAndSpectate(
      {
        speedKmh: this.latestTelemetry.speedKmh,
        lapActive: this.raceLapState.active,
        progress: lapProgress,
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
        this.raceEnded
      )
    ) {
      this.cameraController.clearSpectate(this.getSpectateContext());
    }

    const activeSpectateId = this.cameraController.getSpectateTargetId();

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
      this.trafficManager.update(dt, this.carCtrl, false);
    } else if (this.phase === 'countdown') {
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
      this.trafficManager.update(dt, this.carCtrl, false);
    } else if (this.garageOpen || this.settingsOpen) {
      this.latestTelemetry.isInTheZone = false;
      if (this.garageOpen) {
        this.cameraController.updateOrbitCamera(dt, 0.48);
      }
      this.sound.stopDrivingSounds();
      this.trafficManager.update(dt, this.carCtrl, false);
    } else if (activeSpectateId) {
      this.latestTelemetry.isInTheZone = false;
      this.cameraController.updateSpectating(dt, this.getSpectateContext());
      this.sound.stopDrivingSounds();
      const dp = this.driftUpdateParamsPool;
      dp.dt = dt;
      dp.prevCarX = this.carCtrl.car.position.x;
      dp.prevCarZ = this.carCtrl.car.position.z;
      dp.carPos = this.carCtrl.car.position;
      dp.isDriftingNow = false;
      dp.canCollect = false;
      this.driftRingManager.update(dp);
      this.trafficManager.update(dt, this.carCtrl, false);
    } else if (this.raceLapState.finished || this.raceEnded) {
      this.latestTelemetry.isInTheZone = false;
      this.sound.stopDrivingSounds();
      const finishCenter = this.cameraController.getFinishViewCenter();
      if (this.raceLapState.finished && !this.raceEnded && finishCenter) {
        this.cameraController.updateOrbitCamera(dt, 0.18, finishCenter, 16, 6);
      } else {
        this.cameraController.updateOrbitCamera(dt, 0.22);
      }
      this.trafficManager.update(dt, this.carCtrl, false);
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
          const nowPerf = performance.now();
          this.pendingFinishTimeMs = this.raceLapState.startTimeMs
            ? Math.max(0, Math.round(nowPerf - this.raceLapState.startTimeMs))
            : 0;
          this.lastFinishRequestMs = nowPerf;
          this.finishAckPending = true;
          this.socketService.sendFinishRace({
            finishTimeMs: this.pendingFinishTimeMs,
            driftScore: this.getBonusScoreTotal(),
            driftRings: this.getBonusCountTotal(),
          });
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
        this.socketService.sendPlayerState(np, false);
      }
    }

    const spectateMesh = activeSpectateId
      ? this.remotePlayerManager.getPlayerMesh(activeSpectateId)
      : null;
    if (spectateMesh) {
      this.world.updateDynamicWorld?.(spectateMesh.position.x, spectateMesh.position.z);
    }

    this.remotePlayerManager.update(dt);
    const activeRemoteHorns = this.sound.getActiveRemoteHornIds();
    for (let i = 0; i < activeRemoteHorns.length; i++) {
      const pid = activeRemoteHorns[i];
      const mesh = this.remotePlayerManager.getPlayerMesh(pid);
      if (mesh) {
        this.sound.updateRemoteHornDistance(pid, this.carCtrl.car.position.distanceTo(mesh.position));
      } else {
        this.sound.clearRemoteHorn(pid);
      }
    }
    const nowMs = performance.now();
    if (this.roomInfo && nowMs - this.lastLeaderboardTime >= LEADERBOARD_INTERVAL_MS) {
      this.lastLeaderboardTime = nowMs;
      this.syncLeaderboardAndSpectate();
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
  }): void {
    this.sound.unlock();
    this.callbacks.onJoinLoadingChange?.(true);
    this.socketService.connectAndJoin({
      ...params,
      carConfig: { ...this.currentTuning },
      headlightsOn: this.carCtrl.getHeadlightsOn(),
    });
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
      if (this.phase === 'countdown') return;
      if (this.phase === 'racing' && (this.raceLapState.finished || this.raceEnded)) return;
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

  public cycleCamera(): void {
    this.cameraController.cycleMode();
  }

  public setSpectateTarget(playerId: string | null): void {
    this.cameraController.setSpectateTarget(playerId, this.getSpectateContext());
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
      this.raceLapState.checkpoints.forEach((cp) => {
        cp.hit = true;
      });
      this.raceLapState.prevU = finishSpawn.u;
      this.raceLapState.totalProgress = Math.max(
        0,
        this.raceLapState.targetProgress - 10 / this.world.curveLength
      );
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
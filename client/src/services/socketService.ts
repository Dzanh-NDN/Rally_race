import * as THREE from 'three';
import { io, Socket } from 'socket.io-client';
import {
  AdminVerifyResult,
  CarTuningConfig,
  clampRaceLaps,
  CompactPlayerMovedTuple,
  CompactPlayerMoveTuple,
  DEFAULT_RACE_LAPS,
  LobbyRoomSummary,
  MapId,
  normalizeMapId,
  PlayerRole,
  PlayerState,
  RaceCountdownEndPayload,
  RaceEndedPayload,
  RoomInfo,
  RoomMode,
  RoomStatus,
  TrafficNpcTuple,
} from '../types/game.types';
import {
  applyCarMorph,
  applyHeadlightState,
  buildCarMesh,
  CarMeshParts,
} from '../engine/CarPhysics';
import { disposeObject3D } from '../engine/disposeObject3D';
import { createNameplate, NameplateSprite } from '../engine/Nameplate3D';
import { getCarLightingProfile, WorldInstance } from '../engine/WorldBuilder';

const ENV_SERVER_URL: string =
  (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_MULTIPLAYER_SERVER_URL ||
  '';

let activeSocketService: SocketService | null = null;
let latestLobbyRooms: LobbyRoomSummary[] = [];
let pendingLobbyRequest = false;
const lobbyRoomListeners = new Set<(rooms: LobbyRoomSummary[]) => void>();

export function subscribeLobbyRooms(listener: (rooms: LobbyRoomSummary[]) => void): () => void {
  lobbyRoomListeners.add(listener);
  listener(latestLobbyRooms);
  return () => {
    lobbyRoomListeners.delete(listener);
  };
}

export function requestLobbyRooms(): void {
  if (activeSocketService) {
    activeSocketService.requestRooms();
  } else {
    pendingLobbyRequest = true;
  }
}

export interface RemotePlayerEntry {
  id: string;
  name: string;
  carConfig: Partial<CarTuningConfig>;
  headlightsOn: boolean;
  mesh: THREE.Group;
  meshParts: CarMeshParts;
  nameplate: NameplateSprite;
  targetPos: THREE.Vector3;
  targetQuat: THREE.Quaternion;
  speed: number;
  targetSteer: number;
  currentSteer: number;
  progress: number;
  currentLap: number;
  completedLaps: number;
  currentCheckpoint: number;
  distToNextCheckpoint: number;
  bestLapMs: number | null;
  finished: boolean;
  finishTimeMs: number | null;
}

export interface OutgoingPlayerMove {
  x: number;
  y: number;
  z: number;
  qx: number;
  qy: number;
  qz: number;
  qw: number;
  gear: number;
  speed: number;
  steer?: number;
  progress?: number;
  currentLap?: number;
  completedLaps?: number;
  currentCheckpoint?: number;
  distToNextCheckpoint?: number;
  bestLapMs?: number | null;
  finished?: boolean;
  finishTimeMs?: number | null;
  driftScore?: number;
  driftRings?: number;
}

export interface SocketCallbacks {
  onRoomsList?: (rooms: LobbyRoomSummary[]) => void;
  onRoomJoined?: (info: RoomInfo & { playerName: string; playerCount: number }) => void;
  onRoomUpdated?: (info: RoomInfo) => void;
  onPlayerJoined?: (data: { playerId: string; playerName: string; hostId: string }) => void;
  onPlayerLeft?: (data: {
    playerId: string;
    playerName: string;
    hostId: string;
    newHostId: string | null;
    newHostName: string | null;
  }) => void;
  onRaceStarting?: (data: {
    roomId: string | null;
    totalLaps: number;
    mySlot: number;
    slots: Record<string, number>;
    countdownSec: number;
  }) => void;
  /** Một người chơi KHÁC (remote) vừa về đích: chỉ ẩn xe + cập nhật bảng xếp hạng. */
  onPlayerFinished?: (data: { playerId: string; finishTimeMs: number | null }) => void;
  /** CHÍNH MÌNH (socket.id) được server xác nhận về đích: khóa điều khiển + bật Spectate. */
  onLocalPlayerFinished?: (data: { playerId: string; finishTimeMs: number | null }) => void;
  onRaceCountdownEnd?: (payload: RaceCountdownEndPayload) => void;
  onRaceEnded?: (payload: RaceEndedPayload) => void;
  onReturnedToLobby?: (info: RoomInfo) => void;
  onJoinError?: (message: string) => void;
  onRoleError?: (message: string) => void;
  onRoomCountChange?: (data: { roomId: string; mode: RoomMode; playerCount: number }) => void;
  onAdminAuthChange?: (unlocked: boolean, errorMsg?: string) => void;
  onPlayersStateChange?: (players: Record<string, PlayerState>) => void;
  onRemoteHorn?: (playerId: string, active: boolean) => void;
  onTrafficUpdate?: (npcs: TrafficNpcTuple[]) => void;
}

function applyRemoteCarConfig(
  meshParts: CarMeshParts,
  carConfig: Partial<CarTuningConfig> & { wing?: boolean; fog?: boolean; height?: number } = {},
  headlightsOn = true,
  isNight = false,
  dynamicLightsEnabled = false
): void {
  if (!meshParts) return;

  const merged: Partial<CarTuningConfig> = {
    ...carConfig,
    primaryColor: carConfig.primaryColor ?? carConfig.color,
    spoilerSize:
      carConfig.spoilerSize !== undefined
        ? carConfig.spoilerSize
        : carConfig.wing
          ? 0.5
          : 0,
    fogLights: carConfig.fogLights ?? carConfig.fog,
  };
  applyCarMorph(meshParts, merged);
  applyHeadlightState(
    meshParts,
    headlightsOn,
    isNight,
    dynamicLightsEnabled,
    Boolean(merged.fogLights)
  );
}

function round2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function round4(n: number): number {
  return Math.round((Number(n) || 0) * 10000) / 10000;
}

export class SocketService {
  private scene: THREE.Scene;
  private world: WorldInstance;
  private serverUrl: string;
  private callbacks: SocketCallbacks;
  private socket: Socket | null = null;
  private myPlayerId: string | null = null;
  private currentRoomId: string | null = null;
  private currentMode: RoomMode = 'FREE_ROAM';
  private currentMapId: MapId = 'mountain';
  private currentTotalLaps = DEFAULT_RACE_LAPS;
  private currentStatus: RoomStatus = 'FREE_ROAM';
  private currentHostId: string | null = null;
  private myRole: PlayerRole = 'racer';
  private roomPlayersData: Record<string, PlayerState> = {};
  private lastSendTime = 0;
  private pendingJoinHandler: (() => void) | null = null;
  private isJoining = false;
  private readonly SEND_INTERVAL_MS = 50; // 20Hz
  private readonly HEARTBEAT_INTERVAL_MS = 1000;
  private readonly moveTuple: CompactPlayerMoveTuple = [
    0, 0, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0, 0, 1, 0, 0, -1,
  ];
  private readonly lastSentTuple: CompactPlayerMoveTuple = [
    0, 0, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0, 0, 1, 0, 0, -1,
  ];
  private hasSentMove = false;
  private dynamicLightsEnabled = true;
  private remotePlayers = new Map<string, RemotePlayerEntry>();
  private tempEuler = new THREE.Euler(0, 0, 0, 'YXZ');

  constructor(
    scene: THREE.Scene,
    world: WorldInstance,
    callbacks: SocketCallbacks = {},
    serverUrl: string = ENV_SERVER_URL
  ) {
    this.scene = scene;
    this.world = world;
    this.callbacks = callbacks;
    this.serverUrl = serverUrl;
    activeSocketService = this;

    if (typeof window !== 'undefined') {
      window.adminState = {
        isUnlocked: false,
        speedMultiplier: 1,
        noclip: false,
        lowGravity: false,
        autopilot: false,
        steerMultiplier: 1,
        ...window.adminState,
      };
      window.unlockAdmin = (password: string) => {
        const secretKey = typeof password === 'string' ? password : String(password ?? '');
        if (!secretKey) {
          return false;
        }
        void this.verifyAdmin(secretKey).then((result) => {
          console.info(
            result.success
              ? 'Admin: đã xác thực. Bấm Ctrl + Shift + L để mở/đóng panel.'
              : `Admin: ${result.error || 'Sai mật khẩu Admin.'}`
          );
        });
        return 'Đang gửi yêu cầu xác thực Admin lên server...';
      };
    }

    if (pendingLobbyRequest || lobbyRoomListeners.size > 0) {
      pendingLobbyRequest = false;
      this.requestRooms();
    }
  }

  public setWorld(world: WorldInstance): void {
    this.world = world;
    const isNight = getCarLightingProfile(this.world).isNight;
    for (const entry of this.remotePlayers.values()) {
      applyHeadlightState(
        entry.meshParts,
        entry.headlightsOn,
        isNight,
        this.dynamicLightsEnabled,
        Boolean(entry.carConfig?.fogLights)
      );
    }
  }

  public setDynamicLightsEnabled(enabled: boolean): void {
    const next = Boolean(enabled);
    if (this.dynamicLightsEnabled === next) return;
    this.dynamicLightsEnabled = next;
    const isNight = getCarLightingProfile(this.world).isNight;
    for (const entry of this.remotePlayers.values()) {
      applyHeadlightState(
        entry.meshParts,
        entry.headlightsOn,
        isNight,
        this.dynamicLightsEnabled,
        Boolean(entry.carConfig?.fogLights)
      );
    }
  }

  private emitRoomUpdated(): void {
    if (this.currentRoomId && this.myPlayerId && this.currentHostId) {
      this.callbacks.onRoomUpdated?.({
        roomId: this.currentRoomId,
        mode: this.currentMode,
        mapId: this.currentMapId,
        totalLaps: this.currentTotalLaps,
        status: this.currentStatus,
        hostId: this.currentHostId,
        myId: this.myPlayerId,
        myRole: this.myRole,
        players: { ...this.roomPlayersData },
      });
    }
    this.callbacks.onPlayersStateChange?.({ ...this.roomPlayersData });
  }

  private notifyCount(): void {
    if (this.currentRoomId) {
      this.callbacks.onRoomCountChange?.({
        roomId: this.currentRoomId,
        mode: this.currentMode,
        playerCount: Object.keys(this.roomPlayersData).length || this.remotePlayers.size + 1,
      });
    }
  }

  private removeRemotePlayer(id: string): void {
    this.callbacks.onRemoteHorn?.(id, false);
    const entry = this.remotePlayers.get(id);
    if (!entry) return;
    entry.nameplate?.userData?.dispose?.();
    if (entry.mesh) {
      this.scene.remove(entry.mesh);
      disposeObject3D(entry.mesh);
    }
    this.remotePlayers.delete(id);
  }

  private clearAllRemotePlayers(): void {
    for (const id of Array.from(this.remotePlayers.keys())) {
      this.removeRemotePlayer(id);
    }
    this.roomPlayersData = {};
    this.callbacks.onPlayersStateChange?.({});
  }

  private applyTransformFromData(
    entry: RemotePlayerEntry,
    data: Partial<PlayerState> & { rx?: number; ry?: number; rz?: number }
  ): void {
    entry.targetPos.set(Number(data.x) || 0, Number(data.y) || 0, Number(data.z) || 0);
    if (
      data.qx !== undefined &&
      data.qy !== undefined &&
      data.qz !== undefined &&
      data.qw !== undefined
    ) {
      entry.targetQuat
        .set(
          Number(data.qx) || 0,
          Number(data.qy) || 0,
          Number(data.qz) || 0,
          Number(data.qw) ?? 1
        )
        .normalize();
    } else {
      this.tempEuler.set(Number(data.rx) || 0, Number(data.ry) || 0, Number(data.rz) || 0);
      entry.targetQuat.setFromEuler(this.tempEuler);
    }
    entry.speed = Number(data.speed) || 0;
    if (data.steer !== undefined) {
      entry.targetSteer = THREE.MathUtils.clamp(Number(data.steer) || 0, -0.8, 0.8);
    }
    if (typeof data.progress === 'number' && !entry.finished) entry.progress = data.progress;
    if (typeof data.currentLap === 'number') entry.currentLap = data.currentLap;
    if (typeof data.completedLaps === 'number') entry.completedLaps = data.completedLaps;
    if (typeof data.currentCheckpoint === 'number') {
      entry.currentCheckpoint = data.currentCheckpoint;
    }
    if (typeof data.distToNextCheckpoint === 'number') {
      entry.distToNextCheckpoint = data.distToNextCheckpoint;
    }
    if (typeof data.bestLapMs === 'number' && data.bestLapMs > 0) {
      entry.bestLapMs = data.bestLapMs;
    }
  }

  private spawnRemotePlayer(player: PlayerState): void {
    if (!player || !player.id || player.id === this.myPlayerId) return;
    if (player.role === 'spectator') {
      this.removeRemotePlayer(player.id);
      return;
    }
    if (this.remotePlayers.has(player.id)) {
      this.removeRemotePlayer(player.id);
    }

    const headlightsOn = player.headlightsOn !== false;
    const isNight = getCarLightingProfile(this.world).isNight;
    const meshParts = buildCarMesh(player.carConfig || '#d62828');
    applyRemoteCarConfig(
      meshParts,
      player.carConfig || {},
      headlightsOn,
      isNight,
      this.dynamicLightsEnabled
    );

    const nameplate = createNameplate(player.name || 'Racer');
    meshParts.car.add(nameplate);

    const isFinished = Boolean(player.finished);
    meshParts.car.visible = !isFinished;

    const initialSteer = THREE.MathUtils.clamp(Number(player.steer) || 0, -0.8, 0.8);
    const entry: RemotePlayerEntry = {
      id: player.id,
      name: player.name || 'Racer',
      carConfig: player.carConfig || {},
      headlightsOn,
      mesh: meshParts.car,
      meshParts,
      nameplate,
      targetPos: new THREE.Vector3(),
      targetQuat: new THREE.Quaternion(),
      speed: 0,
      targetSteer: initialSteer,
      currentSteer: initialSteer,
      progress: player.progress || 0,
      currentLap: player.currentLap || 1,
      completedLaps: player.completedLaps || 0,
      currentCheckpoint: player.currentCheckpoint || 0,
      distToNextCheckpoint:
        typeof player.distToNextCheckpoint === 'number' ? player.distToNextCheckpoint : 999999,
      bestLapMs: typeof player.bestLapMs === 'number' && player.bestLapMs > 0 ? player.bestLapMs : null,
      finished: isFinished,
      finishTimeMs: typeof player.finishTimeMs === 'number' ? player.finishTimeMs : null,
    };

    this.applyTransformFromData(entry, player);
    meshParts.car.position.copy(entry.targetPos);
    meshParts.car.quaternion.copy(entry.targetQuat);

    this.scene.add(meshParts.car);
    this.remotePlayers.set(player.id, entry);
  }

  private snapRemotePlayersToGrid(slots: Record<string, number> = {}): void {
    Object.entries(slots).forEach(([playerId, slotIndex]) => {
      const entry = this.remotePlayers.get(playerId);
      if (!entry) return;
      const spawn = this.world.getGridSpawn(slotIndex);
      entry.targetPos.set(spawn.x, spawn.y, spawn.z);
      this.tempEuler.set(spawn.pitch, spawn.yaw, 0);
      entry.targetQuat.setFromEuler(this.tempEuler);
      entry.speed = 0;
      entry.targetSteer = 0;
      entry.currentSteer = 0;
      entry.progress = 0;
      entry.currentLap = 1;
      entry.completedLaps = 0;
      entry.currentCheckpoint = 0;
      entry.distToNextCheckpoint = 999999;
      entry.bestLapMs = null;
      entry.finished = false;
      entry.finishTimeMs = null;
      entry.mesh.visible = true;
      entry.nameplate.visible = true;
      entry.mesh.position.copy(entry.targetPos);
      entry.mesh.quaternion.copy(entry.targetQuat);
    });
  }

  private setupSocketListeners(s: Socket): void {
    s.on('connect', () => {
      if (pendingLobbyRequest || lobbyRoomListeners.size > 0) {
        pendingLobbyRequest = false;
        s.emit('get_rooms');
      }
    });

    s.on('rooms_list', (rooms: LobbyRoomSummary[]) => {
      const normalized = Array.isArray(rooms) ? rooms : [];
      latestLobbyRooms = normalized;
      this.callbacks.onRoomsList?.(normalized);
      lobbyRoomListeners.forEach((listener) => listener(normalized));
    });

    s.on('room_joined', (payload) => {
      this.isJoining = false;
      this.clearAllRemotePlayers();
      this.myPlayerId = payload.playerId || s.id || null;
      this.currentRoomId = payload.roomId;
      this.currentMode = payload.mode === 'RACE' ? 'RACE' : 'FREE_ROAM';
      this.currentMapId = normalizeMapId(payload.mapId);
      this.currentTotalLaps =
        this.currentMode === 'RACE' ? clampRaceLaps(payload.totalLaps, DEFAULT_RACE_LAPS) : 1;
      this.currentStatus = payload.status || 'FREE_ROAM';
      this.currentHostId = payload.hostId || this.myPlayerId;
      this.roomPlayersData = { ...(payload.players || {}) };
      const localEntry = this.myPlayerId ? this.roomPlayersData[this.myPlayerId] : undefined;
      this.myRole =
        payload.myRole === 'spectator' || localEntry?.role === 'spectator'
          ? 'spectator'
          : 'racer';

      const myId = this.myPlayerId;
      Object.values(this.roomPlayersData).forEach((p) => {
        if (p && p.id !== myId && p.role !== 'spectator') {
          this.spawnRemotePlayer(p);
        }
      });

      this.callbacks.onRoomJoined?.({
        roomId: this.currentRoomId!,
        mode: this.currentMode,
        mapId: this.currentMapId,
        totalLaps: this.currentTotalLaps,
        status: this.currentStatus,
        hostId: this.currentHostId!,
        myId: this.myPlayerId!,
        myRole: this.myRole,
        raceStartAtMs: typeof payload.raceStartAtMs === 'number' ? payload.raceStartAtMs : null,
        raceEndDeadlineMs:
          typeof payload.raceEndDeadlineMs === 'number' ? payload.raceEndDeadlineMs : null,
        firstFinisherId:
          typeof payload.firstFinisherId === 'string' ? payload.firstFinisherId : null,
        firstFinisherName:
          typeof payload.firstFinisherName === 'string' ? payload.firstFinisherName : null,
        serverNowMs: typeof payload.serverNowMs === 'number' ? payload.serverNowMs : Date.now(),
        playerName: payload.playerName,
        players: { ...this.roomPlayersData },
        playerCount: Object.keys(this.roomPlayersData).length,
      });
      this.callbacks.onPlayersStateChange?.({ ...this.roomPlayersData });
      this.notifyCount();
    });

    s.on('join_error', (payload) => {
      this.isJoining = false;
      this.callbacks.onJoinError?.(payload?.message || 'Không thể vào phòng.');
    });

    s.on('role_error', (payload) => {
      this.callbacks.onRoleError?.(payload?.message || 'Không thể đổi vai trò.');
    });

    s.on('room_roles_updated', (payload) => {
      if (!payload || !this.currentRoomId) return;
      this.roomPlayersData = { ...(payload.players || {}) };
      const localEntry = this.myPlayerId ? this.roomPlayersData[this.myPlayerId] : undefined;
      this.myRole = localEntry?.role === 'spectator' ? 'spectator' : 'racer';

      for (const pid of Array.from(this.remotePlayers.keys())) {
        const p = this.roomPlayersData[pid];
        if (!p || pid === this.myPlayerId || p.role === 'spectator') {
          this.removeRemotePlayer(pid);
        }
      }
      Object.values(this.roomPlayersData).forEach((p) => {
        if (p && p.id !== this.myPlayerId && p.role !== 'spectator' && !this.remotePlayers.has(p.id)) {
          this.spawnRemotePlayer(p);
        }
      });

      this.emitRoomUpdated();
      this.notifyCount();
    });

    s.on('player_joined', (payload) => {
      const player: PlayerState | undefined = payload?.player || payload;
      if (!player || !player.id || player.id === this.myPlayerId) return;
      if (payload?.hostId) this.currentHostId = payload.hostId;
      if (payload?.status) this.currentStatus = payload.status;
      this.roomPlayersData[player.id] = player;
      this.spawnRemotePlayer(player);
      this.emitRoomUpdated();
      this.notifyCount();
      this.callbacks.onPlayerJoined?.({
        playerId: player.id,
        playerName: payload?.playerName || player.name || 'Racer',
        hostId: this.currentHostId || '',
      });
    });

    s.on(
      'player_checkpoint',
      (payload: {
        id?: string;
        currentLap?: number;
        currentCheckpoint?: number;
        distToNextCheckpoint?: number;
      }) => {
        const id = payload?.id;
        if (!id || id === this.myPlayerId) return;
        const p = this.roomPlayersData[id];
        if (p) {
          if (typeof payload.currentLap === 'number') p.currentLap = payload.currentLap;
          if (typeof payload.currentCheckpoint === 'number') {
            p.currentCheckpoint = payload.currentCheckpoint;
          }
          if (typeof payload.distToNextCheckpoint === 'number') {
            p.distToNextCheckpoint = payload.distToNextCheckpoint;
          }
        }
        const entry = this.remotePlayers.get(id);
        if (entry) {
          if (typeof payload.currentLap === 'number') entry.currentLap = payload.currentLap;
          if (typeof payload.currentCheckpoint === 'number') {
            entry.currentCheckpoint = payload.currentCheckpoint;
          }
          if (typeof payload.distToNextCheckpoint === 'number') {
            entry.distToNextCheckpoint = payload.distToNextCheckpoint;
          }
        }
      }
    );

    s.on(
      'player_lap_completed',
      (payload: {
        id?: string;
        completedLaps?: number;
        currentLap?: number;
        currentCheckpoint?: number;
        bestLapMs?: number | null;
      }) => {
        const id = payload?.id;
        if (!id) return;
        const p = this.roomPlayersData[id];
        if (p) {
          if (typeof payload.completedLaps === 'number') p.completedLaps = payload.completedLaps;
          if (typeof payload.currentLap === 'number') p.currentLap = payload.currentLap;
          if (typeof payload.currentCheckpoint === 'number') {
            p.currentCheckpoint = payload.currentCheckpoint;
          }
          if (typeof payload.bestLapMs === 'number' && payload.bestLapMs > 0) {
            p.bestLapMs = payload.bestLapMs;
          }
        }
        const entry = this.remotePlayers.get(id);
        if (entry) {
          if (typeof payload.completedLaps === 'number') entry.completedLaps = payload.completedLaps;
          if (typeof payload.currentLap === 'number') entry.currentLap = payload.currentLap;
          if (typeof payload.currentCheckpoint === 'number') {
            entry.currentCheckpoint = payload.currentCheckpoint;
          }
          if (typeof payload.bestLapMs === 'number' && payload.bestLapMs > 0) {
            entry.bestLapMs = payload.bestLapMs;
          }
        }
      }
    );

    s.on(
      'player_moved',
      (raw: CompactPlayerMovedTuple | (Partial<PlayerState> & { id?: string })) => {
        if (!raw) return;
        let id: string | undefined;
        let x = 0;
        let y = 0;
        let z = 0;
        let qx = 0;
        let qy = 0;
        let qz = 0;
        let qw = 1;
        let gear: number | undefined;
        let speed = 0;
        let steer = 0;
        let progress: number | undefined;
        let driftScore: number | undefined;
        let driftRings: number | undefined;
        let currentLap: number | undefined;
        let currentCheckpoint: number | undefined;
        let distToNextCheckpoint: number | undefined;
        let bestLapMs: number | undefined;

        if (Array.isArray(raw)) {
          id = typeof raw[0] === 'string' ? raw[0] : undefined;
          x = Number(raw[1]) || 0;
          y = Number(raw[2]) || 0;
          z = Number(raw[3]) || 0;
          qx = Number(raw[4]) || 0;
          qy = Number(raw[5]) || 0;
          qz = Number(raw[6]) || 0;
          qw = raw[7] !== undefined ? Number(raw[7]) : 1;
          gear = Number(raw[8]);
          speed = Number(raw[9]) || 0;
          steer = Number(raw[10]) || 0;
          progress = typeof raw[11] === 'number' ? raw[11] : undefined;
          driftScore = typeof raw[12] === 'number' ? raw[12] : undefined;
          driftRings = typeof raw[13] === 'number' ? raw[13] : undefined;
          currentLap = typeof raw[14] === 'number' ? raw[14] : undefined;
          currentCheckpoint = typeof raw[15] === 'number' ? raw[15] : undefined;
          distToNextCheckpoint = typeof raw[16] === 'number' ? raw[16] : undefined;
          bestLapMs = typeof raw[17] === 'number' && raw[17] > 0 ? raw[17] : undefined;
        } else {
          id = raw.id;
          x = Number(raw.x) || 0;
          y = Number(raw.y) || 0;
          z = Number(raw.z) || 0;
          qx = Number(raw.qx) || 0;
          qy = Number(raw.qy) || 0;
          qz = Number(raw.qz) || 0;
          qw = raw.qw !== undefined ? Number(raw.qw) : 1;
          gear = raw.gear;
          speed = Number(raw.speed) || 0;
          steer = Number(raw.steer) || 0;
          progress = typeof raw.progress === 'number' ? raw.progress : undefined;
          driftScore = typeof raw.driftScore === 'number' ? raw.driftScore : undefined;
          driftRings = typeof raw.driftRings === 'number' ? raw.driftRings : undefined;
          currentLap = typeof raw.currentLap === 'number' ? raw.currentLap : undefined;
          currentCheckpoint =
            typeof raw.currentCheckpoint === 'number' ? raw.currentCheckpoint : undefined;
          distToNextCheckpoint =
            typeof raw.distToNextCheckpoint === 'number' ? raw.distToNextCheckpoint : undefined;
          bestLapMs =
            typeof raw.bestLapMs === 'number' && raw.bestLapMs > 0 ? raw.bestLapMs : undefined;
        }

        if (!id) return;
        const entry = this.remotePlayers.get(id);
        if (entry) {
          entry.targetPos.set(x, y, z);
          entry.targetQuat.set(qx, qy, qz, qw).normalize();
          entry.speed = speed;
          entry.targetSteer = THREE.MathUtils.clamp(steer, -0.8, 0.8);
          if (progress !== undefined && !entry.finished) {
            entry.progress = progress;
          }
          if (currentLap !== undefined && !entry.finished) {
            entry.currentLap = currentLap;
            entry.completedLaps = Math.max(0, currentLap - 1);
          }
          if (currentCheckpoint !== undefined && !entry.finished) {
            entry.currentCheckpoint = currentCheckpoint;
          }
          if (distToNextCheckpoint !== undefined && !entry.finished) {
            entry.distToNextCheckpoint = distToNextCheckpoint;
          }
          if (bestLapMs !== undefined) {
            entry.bestLapMs = bestLapMs;
          }
          if (entry.finished) {
            entry.mesh.visible = false;
          }
        }
        const p = this.roomPlayersData[id];
        if (p) {
          p.x = x;
          p.y = y;
          p.z = z;
          if (typeof gear === 'number' && Number.isFinite(gear)) p.gear = gear;
          p.speed = speed;
          p.steer = steer;
          if (progress !== undefined && !p.finished) p.progress = progress;
          if (driftScore !== undefined) p.driftScore = driftScore;
          if (driftRings !== undefined) p.driftRings = driftRings;
          if (currentLap !== undefined && !p.finished) {
            p.currentLap = currentLap;
            p.completedLaps = Math.max(0, currentLap - 1);
          }
          if (currentCheckpoint !== undefined && !p.finished) {
            p.currentCheckpoint = currentCheckpoint;
          }
          if (distToNextCheckpoint !== undefined && !p.finished) {
            p.distToNextCheckpoint = distToNextCheckpoint;
          }
          if (bestLapMs !== undefined) {
            p.bestLapMs = bestLapMs;
          }
        }
      }
    );

    s.on('player_finished', (data) => {
      const finishedId: string | undefined = data?.playerId || data?.id;
      if (!finishedId) return;
      const playerId = finishedId;
      const rawTime = data.finishTimeMs ?? data.finishTime;
      const finishTimeMs: number | null = typeof rawTime === 'number' ? rawTime : null;
      const myId = s.id ?? this.myPlayerId;
      const isLocal = finishedId === myId;

      const p = this.roomPlayersData[playerId];
      const alreadyFinished = Boolean(p?.finished);
      if (p) {
        p.finished = true;
        p.progress = 1;
        p.finishTimeMs = finishTimeMs;
        p.completedLaps =
          typeof data.completedLaps === 'number' ? data.completedLaps : this.currentTotalLaps;
        p.distToNextCheckpoint = 0;
        if (typeof data.bestLapMs === 'number' && data.bestLapMs > 0) p.bestLapMs = data.bestLapMs;
        if (Array.isArray(data.lapTimesMs)) p.lapTimesMs = data.lapTimesMs;
        if (typeof data.driftScore === 'number') p.driftScore = data.driftScore;
        if (typeof data.driftRings === 'number') p.driftRings = data.driftRings;
      }

      if (isLocal) {
        this.callbacks.onLocalPlayerFinished?.({ playerId, finishTimeMs });
        return;
      }

      const entry = this.remotePlayers.get(playerId);
      if (entry) {
        entry.finished = true;
        entry.progress = 1;
        entry.finishTimeMs = finishTimeMs;
        entry.completedLaps =
          typeof data.completedLaps === 'number' ? data.completedLaps : this.currentTotalLaps;
        entry.distToNextCheckpoint = 0;
        if (typeof data.bestLapMs === 'number' && data.bestLapMs > 0) entry.bestLapMs = data.bestLapMs;
        entry.mesh.visible = false;
      }

      if (alreadyFinished) return;
      this.callbacks.onPlayerFinished?.({ playerId, finishTimeMs });
    });

    s.on('player_car_updated', ({ id, carConfig }) => {
      if (this.roomPlayersData[id]) {
        this.roomPlayersData[id].carConfig = {
          ...this.roomPlayersData[id].carConfig,
          ...carConfig,
        };
      }
      const entry = this.remotePlayers.get(id);
      if (entry) {
        entry.carConfig = { ...entry.carConfig, ...carConfig };
        applyRemoteCarConfig(
          entry.meshParts,
          entry.carConfig,
          entry.headlightsOn,
          getCarLightingProfile(this.world).isNight,
          this.dynamicLightsEnabled
        );
      }
      this.emitRoomUpdated();
    });

    s.on('player_headlights', (payload: { id?: string; headlightsOn?: boolean }) => {
      const id = payload?.id;
      if (!id || id === this.myPlayerId) return;
      const on = Boolean(payload?.headlightsOn);
      if (this.roomPlayersData[id]) {
        this.roomPlayersData[id].headlightsOn = on;
      }
      const entry = this.remotePlayers.get(id);
      if (entry) {
        entry.headlightsOn = on;
        applyHeadlightState(
          entry.meshParts,
          on,
          getCarLightingProfile(this.world).isNight,
          this.dynamicLightsEnabled,
          Boolean(entry.carConfig?.fogLights)
        );
      }
    });

    s.on('player_horn', (payload: { id?: string; active?: boolean }) => {
      const id = payload?.id;
      if (!id || id === this.myPlayerId) return;
      this.callbacks.onRemoteHorn?.(id, Boolean(payload?.active));
    });

    s.on('traffic_update', (npcs: TrafficNpcTuple[]) => {
      if (!Array.isArray(npcs)) return;
      this.callbacks.onTrafficUpdate?.(npcs);
    });

    s.on('player_left', (payload) => {
      const leftId = typeof payload === 'string' ? payload : payload?.playerId;
      if (!leftId) return;
      const leftName =
        (typeof payload === 'object' && payload?.playerName) ||
        this.roomPlayersData[leftId]?.name ||
        'Racer';
      let newHostId: string | null = null;
      let newHostName: string | null = null;
      if (payload && typeof payload === 'object') {
        if (payload.hostId) this.currentHostId = payload.hostId;
        if (payload.status) this.currentStatus = payload.status;
        if (payload.newHostId) {
          newHostId = payload.newHostId;
          newHostName =
            payload.newHostName ||
            (newHostId ? this.roomPlayersData[newHostId]?.name : null) ||
            'Racer';
        }
      }
      delete this.roomPlayersData[leftId];
      this.removeRemotePlayer(leftId);
      this.emitRoomUpdated();
      this.notifyCount();
      this.callbacks.onPlayerLeft?.({
        playerId: leftId,
        playerName: leftName,
        hostId: this.currentHostId || '',
        newHostId,
        newHostName,
      });
    });

    s.on('race_starting', (payload) => {
      this.currentStatus = 'RACING';
      if (payload?.totalLaps !== undefined) {
        this.currentTotalLaps = clampRaceLaps(payload.totalLaps, this.currentTotalLaps);
      }
      const slots: Record<string, number> = payload?.slots || {};
      const countdownSec: number = payload?.countdownSec ?? 3;
      this.snapRemotePlayersToGrid(slots);
      Object.entries(slots).forEach(([pid, slotIdx]) => {
        if (this.roomPlayersData[pid]) {
          this.roomPlayersData[pid].slot = slotIdx;
          this.roomPlayersData[pid].progress = 0;
          this.roomPlayersData[pid].currentLap = 1;
          this.roomPlayersData[pid].completedLaps = 0;
          this.roomPlayersData[pid].currentCheckpoint = 0;
          this.roomPlayersData[pid].distToNextCheckpoint = 999999;
          this.roomPlayersData[pid].bestLapMs = null;
          this.roomPlayersData[pid].lapTimesMs = [];
          this.roomPlayersData[pid].finished = false;
          this.roomPlayersData[pid].finishTimeMs = null;
          this.roomPlayersData[pid].driftScore = 0;
          this.roomPlayersData[pid].driftRings = 0;
        }
      });
      this.callbacks.onRaceStarting?.({
        roomId: this.currentRoomId,
        totalLaps: this.currentTotalLaps,
        mySlot: this.myPlayerId ? (slots[this.myPlayerId] ?? 0) : 0,
        slots,
        countdownSec,
      });
    });

    s.on('race_countdown_end', (payload: RaceCountdownEndPayload) => {
      if (!payload) return;
      this.callbacks.onRaceCountdownEnd?.(payload);
    });

    s.on('race_ended', (payload: RaceEndedPayload) => {
      if (!payload) return;
      this.currentStatus = 'FINISHED';
      if (payload.totalLaps !== undefined) {
        this.currentTotalLaps = clampRaceLaps(payload.totalLaps, this.currentTotalLaps);
      }
      if (Array.isArray(payload.results)) {
        payload.results.forEach((item) => {
          if (this.roomPlayersData[item.id]) {
            this.roomPlayersData[item.id].finished = item.finished;
            this.roomPlayersData[item.id].finishTimeMs = item.finishTimeMs;
            this.roomPlayersData[item.id].progress = item.progress;
            this.roomPlayersData[item.id].completedLaps = item.completedLaps;
            this.roomPlayersData[item.id].bestLapMs = item.bestLapMs;
            this.roomPlayersData[item.id].lapTimesMs = item.lapTimesMs;
            this.roomPlayersData[item.id].driftScore = item.driftScore;
            this.roomPlayersData[item.id].driftRings = item.driftRings;
          }
          const entry = this.remotePlayers.get(item.id);
          if (entry) {
            entry.finished = item.finished;
            entry.finishTimeMs = item.finishTimeMs;
            entry.progress = item.progress;
            entry.completedLaps = item.completedLaps;
            entry.bestLapMs = item.bestLapMs;
            if (item.finished) {
              entry.mesh.visible = false;
            }
          }
        });
      }
      this.callbacks.onRaceEnded?.(payload);
    });

    s.on('returned_to_lobby', (payload) => {
      if (!payload || !this.currentRoomId) return;
      this.currentStatus = payload.status || 'WAITING';
      this.currentHostId = payload.hostId || this.currentHostId;
      this.currentMapId = normalizeMapId(payload.mapId || this.currentMapId);
      if (payload.totalLaps !== undefined) {
        this.currentTotalLaps = clampRaceLaps(payload.totalLaps, this.currentTotalLaps);
      }
      this.roomPlayersData = { ...(payload.players || {}) };
      const localEntry = this.myPlayerId ? this.roomPlayersData[this.myPlayerId] : undefined;
      this.myRole = localEntry?.role === 'spectator' ? 'spectator' : 'racer';

      for (const entry of this.remotePlayers.values()) {
        const remoteState = this.roomPlayersData[entry.id];
        if (!remoteState || remoteState.role === 'spectator') {
          this.removeRemotePlayer(entry.id);
          continue;
        }
        entry.finished = false;
        entry.finishTimeMs = null;
        entry.progress = 0;
        entry.currentLap = 1;
        entry.completedLaps = 0;
        entry.currentCheckpoint = 0;
        entry.distToNextCheckpoint = 999999;
        entry.bestLapMs = null;
        entry.speed = 0;
        entry.mesh.visible = true;
        entry.nameplate.visible = true;
        this.applyTransformFromData(entry, remoteState);
        entry.mesh.position.copy(entry.targetPos);
        entry.mesh.quaternion.copy(entry.targetQuat);
      }

      this.callbacks.onReturnedToLobby?.({
        roomId: this.currentRoomId,
        mode: this.currentMode,
        mapId: this.currentMapId,
        totalLaps: this.currentTotalLaps,
        status: this.currentStatus,
        hostId: this.currentHostId!,
        myId: this.myPlayerId!,
        myRole: this.myRole,
        players: { ...this.roomPlayersData },
      });
      this.callbacks.onPlayersStateChange?.({ ...this.roomPlayersData });
    });

    s.on('disconnect', () => {
      this.isJoining = false;
      this.clearAllRemotePlayers();
    });

    s.on('connect_error', () => {
      if (this.isJoining && !this.currentRoomId) {
        this.isJoining = false;
        this.callbacks.onJoinError?.(
          'Không kết nối được tới máy chủ Multiplayer. Hãy kiểm tra server.'
        );
      }
    });
  }

  private ensureSocket(): Socket {
    if (!this.socket) {
      const targetUrl = this.serverUrl || window.location.origin;
      this.socket = io(targetUrl, {
        transports: ['websocket', 'polling'],
        tryAllTransports: true,
        autoConnect: false,
      });
      this.setupSocketListeners(this.socket);
    }
    return this.socket;
  }

  public requestRooms(): void {
    const s = this.ensureSocket();
    if (s.connected) {
      s.emit('get_rooms');
    } else {
      pendingLobbyRequest = true;
      s.connect();
    }
  }

  /** Gửi `verify_admin` lên server và chờ kết quả { success } qua ack. */
  public verifyAdmin(password: string): Promise<AdminVerifyResult> {
    return new Promise<AdminVerifyResult>((resolve) => {
      const s = this.ensureSocket();
      let settled = false;
      let timer = 0;

      const finish = (result: AdminVerifyResult): void => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        s.off('connect', send);
        s.off('connect_error', onConnectError);
        if (result.success) {
          if (typeof window !== 'undefined' && window.adminState) {
            window.adminState.isUnlocked = true;
          }
          this.callbacks.onAdminAuthChange?.(true);
        } else {
          this.callbacks.onAdminAuthChange?.(false, result.error);
        }
        resolve(result);
      };

      function send(): void {
        s.emit(
          'verify_admin',
          { password },
          (res: { success?: boolean; error?: string } | undefined) => {
            finish(
              res && res.success === true
                ? { success: true }
                : { success: false, error: res?.error || 'Sai mật khẩu Admin.' }
            );
          }
        );
      }

      function onConnectError(): void {
        finish({ success: false, error: 'Không kết nối được tới máy chủ.' });
      }

      timer = window.setTimeout(() => {
        finish({ success: false, error: 'Máy chủ không phản hồi. Vui lòng thử lại.' });
      }, 8000);

      if (s.connected) {
        send();
      } else {
        s.once('connect', send);
        s.once('connect_error', onConnectError);
        s.connect();
      }
    });
  }

  public connectAndJoin({
    action = 'join',
    name,
    roomId,
    mode = 'FREE_ROAM',
    mapId,
    totalLaps,
    role,
    carConfig,
    headlightsOn = true,
  }: {
    action?: 'join' | 'create';
    name: string;
    roomId: string;
    mode?: RoomMode;
    mapId?: MapId;
    totalLaps?: number;
    role?: PlayerRole;
    carConfig: CarTuningConfig;
    headlightsOn?: boolean;
  }): void {
    const s = this.ensureSocket();
    this.isJoining = true;
    const emitJoin = () => {
      this.pendingJoinHandler = null;
      s.emit('join_room', {
        action,
        name,
        roomId,
        mode,
        mapId,
        totalLaps: mode === 'RACE' ? clampRaceLaps(totalLaps, DEFAULT_RACE_LAPS) : 1,
        role,
        carConfig,
        headlightsOn: headlightsOn !== false,
      });
    };
    if (this.pendingJoinHandler) {
      s.off('connect', this.pendingJoinHandler);
      this.pendingJoinHandler = null;
    }
    if (s.connected) {
      emitJoin();
    } else {
      this.pendingJoinHandler = emitJoin;
      s.once('connect', this.pendingJoinHandler);
      s.connect();
    }
  }

  public switchRole(role?: PlayerRole): void {
    if (!this.socket || !this.socket.connected || !this.currentRoomId) return;
    this.socket.emit('switch_role', role ? { role } : {});
  }

  public startRace(): void {
    if (!this.socket || !this.socket.connected || !this.currentRoomId) return;
    this.socket.emit('start_race');
  }

  public returnToLobby(): void {
    if (!this.socket || !this.socket.connected || !this.currentRoomId) return;
    this.socket.emit('return_to_lobby');
  }

  public leaveRoom(): void {
    this.isJoining = false;
    this.hasSentMove = false;
    this.lastSendTime = 0;
    if (this.socket && this.socket.connected && this.currentRoomId) {
      this.socket.emit('leave_room');
    }
    this.currentRoomId = null;
    this.currentTotalLaps = DEFAULT_RACE_LAPS;
    this.currentStatus = 'FREE_ROAM';
    this.currentHostId = null;
    this.myRole = 'racer';
    this.clearAllRemotePlayers();
  }

  public sendPlayerState(state: OutgoingPlayerMove, force = false): void {
    if (this.myRole === 'spectator') return;
    if (!this.socket || !this.socket.connected || !this.currentRoomId || !state) return;
    const now = performance.now();
    const elapsed = now - this.lastSendTime;
    if (!force && elapsed < this.SEND_INTERVAL_MS) return;

    const tuple = this.moveTuple;
    tuple[0] = round2(state.x);
    tuple[1] = round2(state.y);
    tuple[2] = round2(state.z);
    tuple[3] = round2(state.qx);
    tuple[4] = round2(state.qy);
    tuple[5] = round2(state.qz);
    tuple[6] = round2(state.qw);
    tuple[7] = Math.round(Number(state.gear) || 1);
    tuple[8] = round2(state.speed);
    tuple[9] = round2(state.steer ?? 0);
    tuple[10] = round4(state.progress ?? 0);
    tuple[11] = Math.max(0, Math.round(Number(state.driftScore) || 0));
    tuple[12] = Math.max(0, Math.round(Number(state.driftRings) || 0));
    tuple[13] = Math.max(1, Math.round(Number(state.currentLap) || 1));
    tuple[14] = Math.max(0, Math.round(Number(state.currentCheckpoint) || 0));
    tuple[15] = Math.max(0, round2(Number(state.distToNextCheckpoint) || 0));
    tuple[16] =
      typeof state.bestLapMs === 'number' && state.bestLapMs > 0
        ? Math.round(state.bestLapMs)
        : -1;

    if (!force && this.hasSentMove) {
      const isStationary = Math.abs(tuple[8]) < 0.05;
      let unchanged = true;
      for (let i = 0; i < 17; i++) {
        if (tuple[i] !== this.lastSentTuple[i]) {
          unchanged = false;
          break;
        }
      }
      if (isStationary && unchanged && elapsed < this.HEARTBEAT_INTERVAL_MS) {
        return;
      }
    }

    this.lastSendTime = now;
    this.hasSentMove = true;
    for (let i = 0; i < 17; i++) {
      this.lastSentTuple[i] = tuple[i];
    }

    if (this.myPlayerId && this.roomPlayersData[this.myPlayerId]) {
      const me = this.roomPlayersData[this.myPlayerId];
      me.x = tuple[0];
      me.y = tuple[1];
      me.z = tuple[2];
      me.gear = tuple[7];
      me.speed = tuple[8];
      me.steer = tuple[9];
      if (typeof state.progress === 'number') me.progress = tuple[10];
      if (typeof state.currentLap === 'number') me.currentLap = tuple[13];
      if (typeof state.completedLaps === 'number') me.completedLaps = state.completedLaps;
      if (typeof state.currentCheckpoint === 'number') me.currentCheckpoint = tuple[14];
      if (typeof state.distToNextCheckpoint === 'number') me.distToNextCheckpoint = tuple[15];
      if (state.bestLapMs !== undefined) me.bestLapMs = state.bestLapMs;
      if (typeof state.finished === 'boolean') me.finished = state.finished;
      if (typeof state.finishTimeMs === 'number' || state.finishTimeMs === null) {
        me.finishTimeMs = state.finishTimeMs;
      }
      if (typeof state.driftScore === 'number') me.driftScore = tuple[11];
      if (typeof state.driftRings === 'number') me.driftRings = tuple[12];
    }

    this.socket.emit('player_move', tuple);
  }

  public sendCheckpointPassed(payload: {
    lap: number;
    checkpointIndex: number;
    distToNextCheckpoint?: number;
  }): void {
    if (this.myRole === 'spectator') return;
    if (!this.socket || !this.socket.connected || !this.currentRoomId) return;
    this.socket.emit('checkpoint_passed', {
      lap: payload.lap,
      checkpointIndex: payload.checkpointIndex,
      distToNextCheckpoint:
        typeof payload.distToNextCheckpoint === 'number'
          ? round2(payload.distToNextCheckpoint)
          : 0,
    });
  }

  public sendLapCompleted(payload: {
    lap: number;
    lapTimeMs: number;
    bestLapMs: number | null;
  }): void {
    if (this.myRole === 'spectator') return;
    if (!this.socket || !this.socket.connected || !this.currentRoomId) return;
    this.socket.emit('lap_completed', {
      lap: payload.lap,
      lapTimeMs: Math.round(payload.lapTimeMs),
      bestLapMs: payload.bestLapMs !== null ? Math.round(payload.bestLapMs) : null,
    });
  }

  /** Báo cho server biết xe của CHÍNH MÌNH đã cán vạch đích ở vòng cuối (server dùng socket.id người gửi). */
  public sendFinishRace(payload: {
    finishTimeMs: number | null;
    lastLapTimeMs?: number | null;
    lapTimesMs?: number[];
    bestLapMs?: number | null;
    driftScore?: number;
    driftRings?: number;
  }): void {
    if (this.myRole === 'spectator') return;
    if (!this.socket || !this.socket.connected || !this.currentRoomId) return;
    this.socket.emit('finish_race', {
      playerId: this.socket.id,
      finishTimeMs: payload.finishTimeMs,
      finishTime: payload.finishTimeMs !== null ? payload.finishTimeMs / 1000 : null,
      lastLapTimeMs: payload.lastLapTimeMs ?? null,
      lapTimesMs: payload.lapTimesMs ?? [],
      bestLapMs: payload.bestLapMs ?? null,
      driftScore: payload.driftScore ?? 0,
      driftRings: payload.driftRings ?? 0,
    });
  }

  public sendCarConfig(carConfig: CarTuningConfig): void {
    if (this.myRole === 'spectator') return;
    if (!this.socket || !this.socket.connected || !this.currentRoomId || !carConfig) return;
    if (this.myPlayerId && this.roomPlayersData[this.myPlayerId]) {
      this.roomPlayersData[this.myPlayerId].carConfig = { ...carConfig };
    }
    this.socket.emit('update_car', carConfig);
  }

  public sendHeadlights(headlightsOn: boolean): void {
    if (this.myRole === 'spectator') return;
    if (!this.socket || !this.socket.connected || !this.currentRoomId) return;
    const on = Boolean(headlightsOn);
    if (this.myPlayerId && this.roomPlayersData[this.myPlayerId]) {
      this.roomPlayersData[this.myPlayerId].headlightsOn = on;
    }
    this.socket.emit('toggle_headlights', { headlightsOn: on });
  }

  public sendHorn(active: boolean): void {
    if (this.myRole === 'spectator') return;
    if (!this.socket || !this.socket.connected || !this.currentRoomId) return;
    this.socket.emit('car_horn', { active: Boolean(active) });
  }

  public sendNpcHit(npcId: number, pushX: number, pushZ: number, impactSpeed: number): void {
    if (this.myRole === 'spectator') return;
    if (!this.socket || !this.socket.connected || !this.currentRoomId) return;
    this.socket.emit('npc_hit', {
      npcId,
      pushX: round2(pushX),
      pushZ: round2(pushZ),
      impactSpeed: round2(impactSpeed),
    });
  }

  public update(dt: number): void {
    if (!dt || this.remotePlayers.size === 0) return;
    const alpha = 1 - Math.exp(-dt * 15);
    const wheelSteerAlpha = 1 - Math.exp(-dt * 18);
    for (const entry of this.remotePlayers.values()) {
      entry.mesh.position.lerp(entry.targetPos, alpha);
      entry.mesh.quaternion.slerp(entry.targetQuat, alpha);
      entry.currentSteer += (entry.targetSteer - entry.currentSteer) * wheelSteerAlpha;

      const wheels = entry.meshParts?.wheels;
      if (wheels && entry.mesh.visible) {
        const spin = entry.speed
          ? (entry.speed * dt) / Math.max(0.2, entry.meshParts.wheelRadius || 0.4)
          : 0;
        for (let i = 0; i < wheels.length; i++) {
          if (spin) wheels[i].wheel.rotation.x += spin;
          if (wheels[i].front) wheels[i].pivot.rotation.y = -entry.currentSteer * 1.1;
        }
      }
    }
  }

  public setRemoteNameplateVisible(playerId: string, visible: boolean): void {
    const entry = this.remotePlayers.get(playerId);
    if (entry?.nameplate) {
      entry.nameplate.visible = visible;
    }
  }

  public isConnected(): boolean {
    return Boolean(this.socket && this.socket.connected && this.currentRoomId);
  }

  public getMyPlayerId(): string | null {
    return this.myPlayerId;
  }

  public getMyRole(): PlayerRole {
    return this.myRole;
  }

  public isLocalSpectator(): boolean {
    return this.myRole === 'spectator';
  }

  public getRoomHostId(): string | null {
    return this.currentHostId;
  }

  public getRoomTotalLaps(): number {
    return this.currentTotalLaps;
  }

  public getRoomPlayersSnapshot(): Record<string, PlayerState> {
    return { ...this.roomPlayersData };
  }

  public getRemotePlayerMesh(playerId: string): THREE.Group | null {
    return this.remotePlayers.get(playerId)?.mesh || null;
  }

  public dispose(): void {
    this.leaveRoom();
    if (activeSocketService === this) {
      activeSocketService = null;
    }
    if (this.socket) {
      this.socket.removeAllListeners();
      this.socket.disconnect();
      this.socket = null;
    }
  }
}
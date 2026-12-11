import * as THREE from 'three';
import {
  CarTuningConfig,
  LeaderboardEntry,
  PlayerState,
  RoomMode,
  SpectateTarget,
} from '../types/game.types';
import { applyCarMorph, applyHeadlightState, buildCarMesh, CarMeshParts } from './CarPhysics';
import { disposeObject3D } from './disposeObject3D';
import { createNameplate, NameplateSprite } from './Nameplate3D';
import { SocketService } from '../services/socketService';
import { getCarLightingProfile, WorldInstance } from './WorldBuilder';

export interface StandaloneRemoteCar {
  id: string;
  name: string;
  carConfig: Partial<CarTuningConfig>;
  mesh: THREE.Group;
  meshParts: CarMeshParts;
  nameplate: NameplateSprite;
  targetPos: THREE.Vector3;
  targetQuat: THREE.Quaternion;
  speed: number;
  targetSteer: number;
  currentSteer: number;
  progress: number;
  finished: boolean;
  finishTimeMs: number | null;
}

export interface LocalLeaderboardSnapshot {
  speedKmh: number;
  lapActive: boolean;
  progress: number;
  finished: boolean;
  finishTimeMs: number | null;
  driftScore: number;
  driftRings: number;
}

function applyCarAppearance(
  meshParts: CarMeshParts,
  carConfig: Partial<CarTuningConfig> & { wing?: boolean; fog?: boolean; height?: number } = {},
  headlightsOn = true,
  isNight = false
): void {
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
  applyHeadlightState(meshParts, headlightsOn, isNight, false, Boolean(merged.fogLights));
}

export class RemotePlayerManager {
  private readonly scene: THREE.Scene;
  private world: WorldInstance;
  private socketService: SocketService | null = null;
  private readonly standaloneCars = new Map<string, StandaloneRemoteCar>();
  private readonly tempEuler = new THREE.Euler(0, 0, 0, 'YXZ');

  constructor(scene: THREE.Scene, world: WorldInstance) {
    this.scene = scene;
    this.world = world;
  }

  public attachSocketService(socketService: SocketService): void {
    this.socketService = socketService;
  }

  public setWorld(world: WorldInstance): void {
    this.world = world;
    this.socketService?.setWorld(world);
    const isNight = getCarLightingProfile(world).isNight;
    for (const entry of this.standaloneCars.values()) {
      applyHeadlightState(
        entry.meshParts,
        true,
        isNight,
        false,
        Boolean(entry.carConfig?.fogLights)
      );
    }
  }

  public spawnPlayer(player: PlayerState, myId: string | null): void {
    if (!player || !player.id || player.id === myId) return;
    if (this.socketService?.getRemotePlayerMesh(player.id)) return;

    this.removePlayer(player.id);
    const meshParts = buildCarMesh(player.carConfig || '#d62828');
    applyCarAppearance(
      meshParts,
      player.carConfig || {},
      player.headlightsOn !== false,
      getCarLightingProfile(this.world).isNight
    );

    const nameplate = createNameplate(player.name || 'Racer');
    meshParts.car.add(nameplate);
    meshParts.car.visible = !player.finished;

    const entry: StandaloneRemoteCar = {
      id: player.id,
      name: player.name || 'Racer',
      carConfig: player.carConfig || {},
      mesh: meshParts.car,
      meshParts,
      nameplate,
      targetPos: new THREE.Vector3(),
      targetQuat: new THREE.Quaternion(),
      speed: player.speed || 0,
      targetSteer: player.steer || 0,
      currentSteer: player.steer || 0,
      progress: player.progress || 0,
      finished: Boolean(player.finished),
      finishTimeMs: typeof player.finishTimeMs === 'number' ? player.finishTimeMs : null,
    };

    this.scene.add(meshParts.car);
    this.standaloneCars.set(player.id, entry);
    this.applyTransform(player.id, player);
    meshParts.car.position.copy(entry.targetPos);
    meshParts.car.quaternion.copy(entry.targetQuat);
  }

  public removePlayer(playerId: string): void {
    const entry = this.standaloneCars.get(playerId);
    if (!entry) return;
    entry.nameplate?.userData?.dispose?.();
    this.scene.remove(entry.mesh);
    disposeObject3D(entry.mesh);
    this.standaloneCars.delete(playerId);
  }

  public clearAll(): void {
    for (const id of Array.from(this.standaloneCars.keys())) {
      this.removePlayer(id);
    }
  }

  public applyTransform(
    playerId: string,
    data: Partial<PlayerState> & { rx?: number; ry?: number; rz?: number }
  ): void {
    const entry = this.standaloneCars.get(playerId);
    if (!entry) return;
    entry.targetPos.set(Number(data.x) || 0, Number(data.y) || 0, Number(data.z) || 0);
    if (
      data.qx !== undefined &&
      data.qy !== undefined &&
      data.qz !== undefined &&
      data.qw !== undefined
    ) {
      entry.targetQuat
        .set(Number(data.qx) || 0, Number(data.qy) || 0, Number(data.qz) || 0, Number(data.qw) ?? 1)
        .normalize();
    } else {
      this.tempEuler.set(Number(data.rx) || 0, Number(data.ry) || 0, Number(data.rz) || 0);
      entry.targetQuat.setFromEuler(this.tempEuler);
    }
    entry.speed = Number(data.speed) || 0;
    if (data.steer !== undefined) {
      entry.targetSteer = THREE.MathUtils.clamp(Number(data.steer) || 0, -0.8, 0.8);
    }
    if (typeof data.progress === 'number' && !entry.finished) {
      entry.progress = data.progress;
    }
  }

  public update(dt: number): void {
    this.socketService?.update(dt);

    if (!dt || this.standaloneCars.size === 0) return;
    const alpha = 1 - Math.exp(-dt * 15);
    const wheelSteerAlpha = 1 - Math.exp(-dt * 18);
    for (const entry of this.standaloneCars.values()) {
      entry.mesh.position.lerp(entry.targetPos, alpha);
      entry.mesh.quaternion.slerp(entry.targetQuat, alpha);
      entry.currentSteer += (entry.targetSteer - entry.currentSteer) * wheelSteerAlpha;

      const wheels = entry.meshParts.wheels;
      if (wheels && entry.mesh.visible) {
        const spin = entry.speed ? (entry.speed * dt) / Math.max(0.2, entry.meshParts.wheelRadius) : 0;
        for (let i = 0; i < wheels.length; i++) {
          if (spin) wheels[i].wheel.rotation.x += spin;
          if (wheels[i].front) wheels[i].pivot.rotation.y = -entry.currentSteer * 1.1;
        }
      }
    }
  }

  public setCarVisible(playerId: string, visible: boolean): void {
    const mesh = this.getPlayerMesh(playerId);
    if (mesh) {
      mesh.visible = visible;
    }
    const standalone = this.standaloneCars.get(playerId);
    if (standalone) {
      standalone.finished = !visible;
    }
  }

  public setPlayerFinished(playerId: string, finished: boolean): void {
    this.setCarVisible(playerId, !finished);
  }

  public setNameplateVisible(playerId: string, visible: boolean): void {
    this.socketService?.setRemoteNameplateVisible(playerId, visible);
    const standalone = this.standaloneCars.get(playerId);
    if (standalone?.nameplate) {
      standalone.nameplate.visible = visible;
    }
  }

  public getPlayerMesh(playerId: string): THREE.Group | null {
    return (
      this.socketService?.getRemotePlayerMesh(playerId) ||
      this.standaloneCars.get(playerId)?.mesh ||
      null
    );
  }

  public snapToGrid(slots: Record<string, number>): void {
    Object.entries(slots).forEach(([playerId, slotIndex]) => {
      const entry = this.standaloneCars.get(playerId);
      if (!entry) return;
      const spawn = this.world.getGridSpawn(slotIndex);
      entry.targetPos.set(spawn.x, spawn.y, spawn.z);
      this.tempEuler.set(spawn.pitch, spawn.yaw, 0);
      entry.targetQuat.setFromEuler(this.tempEuler);
      entry.speed = 0;
      entry.progress = 0;
      entry.finished = false;
      entry.finishTimeMs = null;
      entry.mesh.visible = true;
      entry.nameplate.visible = true;
      entry.mesh.position.copy(entry.targetPos);
      entry.mesh.quaternion.copy(entry.targetQuat);
    });
  }

  public getActiveSpectateIds(mode: RoomMode | undefined): string[] {
    if (!this.socketService) return [];
    const playersMap = this.socketService.getRoomPlayersSnapshot();
    const myId = this.socketService.getMyPlayerId();
    const isRace = mode === 'RACE';
    return Object.values(playersMap)
      .filter((p) => p.id !== myId && (!isRace || !p.finished))
      .sort((a, b) => (b.progress || 0) - (a.progress || 0))
      .map((p) => p.id);
  }

  public buildLeaderboardAndSpectate(
    local: LocalLeaderboardSnapshot,
    mode: RoomMode | undefined
  ): { entries: LeaderboardEntry[]; targets: SpectateTarget[] } {
    if (!this.socketService) {
      return { entries: [], targets: [] };
    }

    const playersMap = this.socketService.getRoomPlayersSnapshot();
    const myId = this.socketService.getMyPlayerId();
    const hostId = this.socketService.getRoomHostId();
    const isRace = mode === 'RACE';
    const entries: LeaderboardEntry[] = [];
    const targets: SpectateTarget[] = [];

    Object.values(playersMap).forEach((p) => {
      const isMe = p.id === myId;
      const progress = isMe
        ? local.lapActive
          ? Math.min(1, Math.max(0, local.progress))
          : 0
        : Math.min(1, Math.max(0, p.progress || 0));
      const finished = isMe ? local.finished : Boolean(p.finished);
      const finishTimeMs = isMe
        ? local.finishTimeMs
        : typeof p.finishTimeMs === 'number'
          ? p.finishTimeMs
          : null;
      const speedKmh = isMe
        ? local.speedKmh
        : Math.abs(Math.round((p.speed || 0) * 3.6));
      const driftScore = isMe
        ? local.driftScore
        : Math.max(0, Math.round(Number(p.driftScore) || 0));
      const driftRings = isMe
        ? local.driftRings
        : Math.max(0, Math.round(Number(p.driftRings) || Math.floor(driftScore / 500)));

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
        driftScore,
        driftRings,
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

    return { entries, targets };
  }

  public dispose(): void {
    this.clearAll();
    this.socketService = null;
  }
}

import crypto from 'crypto';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import express from 'express';
import cors from 'cors';
import { Server, Socket } from 'socket.io';
import { createServer as createViteServer } from 'vite';
import { RoomTrafficSimulation } from './server/trafficSimulation.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const MAX_RACERS_PER_ROOM = 5;
const MAX_SPECTATORS_PER_ROOM = 5;
const MAX_PLAYERS_PER_ROOM = MAX_RACERS_PER_ROOM;
type PlayerRole = 'racer' | 'spectator';
type MapId = 'mountain' | 'circuit' | 'drag' | 'mulsanne' | 'night_city' | 'endless_highway';
const VALID_MAP_IDS = new Set<MapId>([
  'mountain',
  'circuit',
  'drag',
  'mulsanne',
  'night_city',
  'endless_highway',
]);
const DEFAULT_MAP_ID: MapId = 'mountain';
const ADMIN_KEY = process.env.ADMIN_KEY || 'rallyadmin2026';
const ADMIN_MAX_FAILED_ATTEMPTS = 5;
const ADMIN_LOCK_MS = 30_000;
const RACE_FINISH_COUNTDOWN_SEC = 30;
const DEFAULT_TOTAL_LAPS = 3;
const MIN_TOTAL_LAPS = 1;
const MAX_TOTAL_LAPS = 20;
const CHECKPOINT_COUNT = 4;
// Chống nhận diện cán đích / qua vòng nhầm hoặc gian lận
const MIN_FINISH_ELAPSED_MS = 3000;
const MIN_LAP_ELAPSED_MS = 2000;
const MAX_UNFINISHED_PROGRESS = 0.999;
const DRIFT_RING_POINTS = 500;
const MAX_DRIFT_RINGS = 32;
const MAX_HIGHWAY_NEAR_MISS_SCORE = 100_000;
const TRAFFIC_TICK_MS = 50; // 20Hz

const FIA_POINTS_BY_RANK: Record<number, number> = {
  1: 25,
  2: 18,
  3: 15,
  4: 12,
  5: 10,
};
const FASTEST_LAP_BONUS_POINTS = 2;

interface ServerPlayerData {
  id: string;
  name: string;
  roomId: string;
  slot: number | null;
  x: number;
  y: number;
  z: number;
  qx: number;
  qy: number;
  qz: number;
  qw: number;
  gear: number;
  speed: number;
  steer: number;
  progress: number;
  currentLap: number;
  completedLaps: number;
  currentCheckpoint: number;
  distToNextCheckpoint: number;
  lapTimesMs: number[];
  bestLapMs: number | null;
  currentLapStartAtMs: number | null;
  finished: boolean;
  finishTimeMs: number | null;
  checkpointsPassed: number;
  driftScore: number;
  driftRings: number;
  headlightsOn: boolean;
  role: PlayerRole;
  carConfig: Record<string, unknown>;
}

interface RoomState {
  id: string;
  mode: 'FREE_ROAM' | 'RACE';
  mapId: MapId;
  totalLaps: number;
  status: 'FREE_ROAM' | 'WAITING' | 'RACING' | 'FINISHED';
  hostId: string;
  players: Map<string, ServerPlayerData>;
  raceStartAtMs: number | null;
  firstFinisherId: string | null;
  firstFinisherName: string | null;
  raceEndDeadlineMs: number | null;
  raceEndTimer: ReturnType<typeof setTimeout> | null;
  raceEnded: boolean;
  trafficSim: RoomTrafficSimulation | null;
}

interface LobbyRoomSummary {
  roomId: string;
  hostName: string;
  mode: 'FREE_ROAM' | 'RACE';
  mapId: MapId;
  totalLaps: number;
  playerCount: number;
  maxPlayers: number;
  racerCount: number;
  spectatorCount: number;
  maxRacers: number;
  maxSpectators: number;
  status: 'WAITING' | 'RACING';
}

interface RaceEndedResultItem {
  id: string;
  name: string;
  color: string;
  isHost: boolean;
  speedKmh: number;
  progress: number;
  completedLaps: number;
  totalLaps: number;
  bestLapMs: number | null;
  lapTimesMs: number[];
  isFastestLap: boolean;
  fiaPoints: number;
  fastestLapBonus: number;
  finished: boolean;
  finishTimeMs: number | null;
  statusText: string | null;
  driftScore: number;
  driftRings: number;
  timeScore: number;
  totalScore: number;
  rank: number;
}

function isAdminKeyValid(candidate: string): boolean {
  const a = crypto.createHash('sha256').update(candidate).digest();
  const b = crypto.createHash('sha256').update(ADMIN_KEY).digest();
  return crypto.timingSafeEqual(a, b);
}

function sanitizeName(rawName: unknown): string {
  const cleaned = String(rawName || '')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, 15)
    .trim();
  if (cleaned.length > 0) return cleaned;
  return `Racer_${Math.floor(1000 + Math.random() * 9000)}`;
}

function sanitizeRoomId(rawRoom: unknown): string {
  return String(rawRoom || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 12);
}

function sanitizeMapId(rawMap: unknown): MapId {
  const cleaned = String(rawMap || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '')
    .slice(0, 32);
  if (cleaned === 'mountain_pass') return 'mountain';
  if (cleaned === 'nightcity') return 'night_city';
  if (cleaned === 'endlesshighway' || cleaned === 'highway') return 'endless_highway';
  if (VALID_MAP_IDS.has(cleaned as MapId)) {
    return cleaned as MapId;
  }
  return DEFAULT_MAP_ID;
}

function sanitizeTotalLaps(rawLaps: unknown, fallback = DEFAULT_TOTAL_LAPS): number {
  const num = Math.round(Number(rawLaps));
  if (!Number.isFinite(num)) return fallback;
  return Math.min(MAX_TOTAL_LAPS, Math.max(MIN_TOTAL_LAPS, num));
}

function clamp01(val: unknown, fallback = 0.5): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(1, Math.max(0, Math.round(num * 100) / 100));
}

function clampNum(val: unknown, min: number, max: number, fallback: number): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

function round2(val: unknown, fallback = 0): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.round(num * 100) / 100;
}

function round4(val: unknown, fallback = 0): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.round(num * 10000) / 10000;
}

function sanitizeHexColor(raw: unknown, fallback: string): string {
  if (typeof raw === 'string' && /^#[0-9a-fA-F]{6}$/.test(raw.trim())) {
    return raw.trim();
  }
  return fallback;
}

const VALID_EXHAUST_TYPES = new Set(['stock', 'dual_titanium', 'jdm_blast', 'side_exit']);
const VALID_FRONT_BUMPERS = new Set(['stock', 'splitter_canards', 'rally_guard']);
const VALID_HOOD_STYLES = new Set(['stock', 'turbo_scoop', 'exposed_engine']);
const VALID_RIM_STYLES = new Set(['sport_5spoke', 'rally_turbofan', 'deep_dish']);

function sanitizeEnumField(
  raw: unknown,
  allowed: Set<string>,
  fallback: string
): string {
  return typeof raw === 'string' && allowed.has(raw) ? raw : fallback;
}

function sanitizeCarConfig(
  raw: unknown,
  existing?: Record<string, unknown>
): Record<string, unknown> {
  const src =
    raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const prev = existing || {};

  const primaryColor = sanitizeHexColor(
    src.primaryColor ?? src.color ?? prev.primaryColor ?? prev.color,
    '#d62828'
  );
  const secondaryColor = sanitizeHexColor(
    src.secondaryColor ?? prev.secondaryColor,
    '#1e2228'
  );

  let rideHeight = clamp01(prev.rideHeight, 0.5);
  if (typeof src.rideHeight === 'number' && Number.isFinite(src.rideHeight)) {
    rideHeight =
      src.rideHeight < 0
        ? clamp01((src.rideHeight + 0.1) / 0.28, 0.5)
        : clamp01(src.rideHeight, 0.5);
  }

  let spoilerSize = clamp01(prev.spoilerSize, 0.5);
  if (typeof src.spoilerSize === 'number' && Number.isFinite(src.spoilerSize)) {
    spoilerSize = clamp01(src.spoilerSize, 0.5);
  } else if (typeof src.rearWing === 'boolean') {
    spoilerSize = src.rearWing ? 0.65 : 0;
  }

  return {
    primaryColor,
    secondaryColor,
    hoodLength: clamp01(src.hoodLength ?? prev.hoodLength, 0.5),
    noseSlope: clamp01(src.noseSlope ?? prev.noseSlope, 0.45),
    rearLength: clamp01(src.rearLength ?? prev.rearLength, 0.5),
    roofSlope: clamp01(src.roofSlope ?? prev.roofSlope, 0.45),
    bodyWidth: clamp01(src.bodyWidth ?? prev.bodyWidth, 0.5),
    fenderFlare: clamp01(src.fenderFlare ?? prev.fenderFlare, 0.35),
    rideHeight,
    wheelSize: clamp01(src.wheelSize ?? prev.wheelSize, 0.5),
    wheelOffset: clamp01(src.wheelOffset ?? prev.wheelOffset, 0.5),
    wheelCamber: clamp01(src.wheelCamber ?? prev.wheelCamber, 0.5),
    spoilerSize,
    wingAngle: clamp01(src.wingAngle ?? prev.wingAngle, 0.35),
    exhaustType: sanitizeEnumField(
      src.exhaustType ?? prev.exhaustType,
      VALID_EXHAUST_TYPES,
      'stock'
    ),
    frontBumper: sanitizeEnumField(
      src.frontBumper ?? prev.frontBumper,
      VALID_FRONT_BUMPERS,
      'stock'
    ),
    hoodStyle: sanitizeEnumField(
      src.hoodStyle ?? prev.hoodStyle,
      VALID_HOOD_STYLES,
      'stock'
    ),
    fenderFlares: Boolean(src.fenderFlares ?? prev.fenderFlares ?? false),
    rimStyle: sanitizeEnumField(
      src.rimStyle ?? prev.rimStyle,
      VALID_RIM_STYLES,
      'sport_5spoke'
    ),
    enginePower: clampNum(src.enginePower ?? prev.enginePower, 0.8, 1.6, 1.0),
    tireGrip: clampNum(src.tireGrip ?? prev.tireGrip, 0.45, 1.45, 1.0),
    suspensionStiffness: clampNum(
      src.suspensionStiffness ?? prev.suspensionStiffness,
      0.5,
      1.8,
      1.0
    ),
    gearRatio: clampNum(src.gearRatio ?? prev.gearRatio, 0.75, 1.3, 1.0),
    fogLights: Boolean(src.fogLights ?? prev.fogLights ?? false),
  };
}

function getDefaultSpawnForMap(mapId: MapId): { x: number; y: number; z: number } {
  if (mapId === 'circuit') return { x: 0, y: 0.04, z: -25 };
  if (mapId === 'drag') return { x: 0, y: 0.04, z: -12 };
  if (mapId === 'mulsanne') return { x: 0, y: 0.04, z: -16 };
  if (mapId === 'night_city') return { x: 0, y: 0.04, z: -14 };
  if (mapId === 'endless_highway') return { x: 0, y: 0.04, z: -12 };
  return { x: 0, y: 0.04, z: -40 };
}

const rooms = new Map<string, RoomState>();

function generateRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  do {
    code = 'RL-';
    for (let i = 0; i < 4; i++) {
      code += chars[Math.floor(Math.random() * chars.length)];
    }
  } while (rooms.has(code));
  return code;
}

function getRacers(room: RoomState): ServerPlayerData[] {
  const racers: ServerPlayerData[] = [];
  for (const player of room.players.values()) {
    if (player.role === 'racer') racers.push(player);
  }
  return racers;
}

function getRacerCount(room: RoomState): number {
  let count = 0;
  for (const player of room.players.values()) {
    if (player.role === 'racer') count += 1;
  }
  return count;
}

function getSpectatorCount(room: RoomState): number {
  let count = 0;
  for (const player of room.players.values()) {
    if (player.role === 'spectator') count += 1;
  }
  return count;
}

function pickNextHostId(room: RoomState): string | null {
  for (const player of room.players.values()) {
    if (player.role === 'racer') return player.id;
  }
  const first = room.players.keys().next().value;
  return typeof first === 'string' ? first : null;
}

function findJoinableRoom(): RoomState | null {
  for (const room of rooms.values()) {
    const canJoinStatus = room.mode === 'FREE_ROAM' || room.status === 'WAITING';
    if (canJoinStatus && getRacerCount(room) < MAX_RACERS_PER_ROOM) {
      return room;
    }
  }
  return null;
}

function getRoomsList(): LobbyRoomSummary[] {
  const list: LobbyRoomSummary[] = [];
  for (const room of rooms.values()) {
    const hostPlayer = room.players.get(room.hostId);
    const firstPlayer = room.players.values().next().value as ServerPlayerData | undefined;
    const racerCount = getRacerCount(room);
    const spectatorCount = getSpectatorCount(room);
    list.push({
      roomId: room.id,
      hostName: hostPlayer?.name || firstPlayer?.name || 'Chủ phòng',
      mode: room.mode,
      mapId: room.mapId,
      totalLaps: room.totalLaps,
      playerCount: racerCount,
      maxPlayers: MAX_RACERS_PER_ROOM,
      racerCount,
      spectatorCount,
      maxRacers: MAX_RACERS_PER_ROOM,
      maxSpectators: MAX_SPECTATORS_PER_ROOM,
      status: room.status === 'RACING' || room.status === 'FINISHED' ? 'RACING' : 'WAITING',
    });
  }
  return list;
}

function broadcastRoomsList(io: Server): void {
  io.emit('rooms_list', getRoomsList());
}

function clearRoomRaceTimer(room: RoomState): void {
  if (room.raceEndTimer) {
    clearTimeout(room.raceEndTimer);
    room.raceEndTimer = null;
  }
}

function areAllPlayersFinished(room: RoomState): boolean {
  const racers = getRacers(room);
  if (racers.length === 0) return false;
  for (const player of racers) {
    if (!player.finished) return false;
  }
  return true;
}

function sanitizeDriftScore(rawScore: unknown, mapId?: MapId): number {
  const num = Number(rawScore);
  if (!Number.isFinite(num)) return 0;
  const maxScore =
    mapId === 'endless_highway'
      ? MAX_HIGHWAY_NEAR_MISS_SCORE
      : MAX_DRIFT_RINGS * DRIFT_RING_POINTS;
  return Math.min(maxScore, Math.max(0, Math.round(num)));
}

function sanitizeDriftRings(rawRings: unknown, fallbackScore: number, mapId?: MapId): number {
  const maxCount = mapId === 'endless_highway' ? 999 : MAX_DRIFT_RINGS;
  const num = Number(rawRings);
  if (Number.isFinite(num)) {
    return Math.min(maxCount, Math.max(0, Math.round(num)));
  }
  return Math.min(maxCount, Math.max(0, Math.floor(fallbackScore / DRIFT_RING_POINTS)));
}

function buildRaceResults(room: RoomState): {
  results: RaceEndedResultItem[];
  fastestLapPlayerId: string | null;
  fastestLapMs: number | null;
} {
  const totalLaps = room.totalLaps;

  const playersWithDist = getRacers(room).map((p) => {
    const rawColor = p.carConfig?.primaryColor ?? p.carConfig?.color;
    const color = typeof rawColor === 'string' && rawColor ? rawColor : '#d62828';
    const finished = Boolean(p.finished);
    const finishTimeMs =
      finished && typeof p.finishTimeMs === 'number' ? p.finishTimeMs : null;
    const driftScore = sanitizeDriftScore(p.driftScore, room.mapId);
    const driftRings = sanitizeDriftRings(p.driftRings, driftScore, room.mapId);
    const finishTimeSec = finishTimeMs !== null ? finishTimeMs / 1000 : null;
    const timeScore =
      finishTimeSec !== null ? Math.max(500, Math.round(10000 - finishTimeSec * 50)) : 0;
    const totalScore = timeScore + driftScore;
    const completedLaps = finished ? totalLaps : Math.max(0, p.completedLaps);
    const bestLapMs =
      typeof p.bestLapMs === 'number' && Number.isFinite(p.bestLapMs) && p.bestLapMs > 0
        ? Math.round(p.bestLapMs)
        : null;

    return {
      player: p,
      item: {
        id: p.id,
        name: p.name,
        color,
        isHost: p.id === room.hostId,
        speedKmh: Math.abs(Math.round((p.speed || 0) * 3.6)),
        progress: finished ? 1 : Math.min(1, Math.max(0, Number(p.progress) || 0)),
        completedLaps,
        totalLaps,
        bestLapMs,
        lapTimesMs: [...p.lapTimesMs],
        isFastestLap: false as boolean,
        fiaPoints: 0,
        fastestLapBonus: 0,
        finished,
        finishTimeMs,
        statusText: finished ? null : 'DNF',
        driftScore,
        driftRings,
        timeScore,
        totalScore,
        rank: 0,
      } satisfies RaceEndedResultItem,
    };
  });

  // Xếp hạng chuẩn luật đua xe:
  // 1. Tay đua đã về đích xếp trước, theo Tổng thời gian tăng dần
  // 2. Tay đua chưa về đích (DNF) xếp theo: Số vòng hoàn thành -> Số checkpoint đã qua -> Khoảng cách ngắn nhất tới checkpoint kế tiếp
  playersWithDist.sort((a, b) => {
    const ea = a.item;
    const eb = b.item;
    if (ea.finished !== eb.finished) return ea.finished ? -1 : 1;
    if (ea.finished && eb.finished) {
      const ta = ea.finishTimeMs ?? Number.MAX_SAFE_INTEGER;
      const tb = eb.finishTimeMs ?? Number.MAX_SAFE_INTEGER;
      if (ta !== tb) return ta - tb;
    }
    if (eb.completedLaps !== ea.completedLaps) {
      return eb.completedLaps - ea.completedLaps;
    }
    if (b.player.currentCheckpoint !== a.player.currentCheckpoint) {
      return b.player.currentCheckpoint - a.player.currentCheckpoint;
    }
    const da = Number.isFinite(a.player.distToNextCheckpoint)
      ? a.player.distToNextCheckpoint
      : 999999;
    const db = Number.isFinite(b.player.distToNextCheckpoint)
      ? b.player.distToNextCheckpoint
      : 999999;
    if (Math.abs(da - db) > 0.01) return da - db;
    if (Math.abs(eb.progress - ea.progress) > 0.0001) return eb.progress - ea.progress;
    return eb.speedKmh - ea.speedKmh;
  });

  const entries = playersWithDist.map((x) => x.item);
  entries.forEach((entry, idx) => {
    entry.rank = idx + 1;
  });

  // Tìm tay đua giữ Fastest Lap toàn trận
  let fastestLapPlayerId: string | null = null;
  let fastestLapMs: number | null = null;
  for (const entry of entries) {
    if (entry.bestLapMs !== null && entry.bestLapMs > 0) {
      if (fastestLapMs === null || entry.bestLapMs < fastestLapMs) {
        fastestLapMs = entry.bestLapMs;
        fastestLapPlayerId = entry.id;
      }
    }
  }

  for (const entry of entries) {
    entry.isFastestLap = fastestLapPlayerId !== null && entry.id === fastestLapPlayerId;
    if (entry.finished) {
      const basePts = FIA_POINTS_BY_RANK[entry.rank] ?? 0;
      const flBonus = entry.isFastestLap ? FASTEST_LAP_BONUS_POINTS : 0;
      entry.fastestLapBonus = flBonus;
      entry.fiaPoints = basePts + flBonus;
    } else {
      entry.fastestLapBonus = 0;
      entry.fiaPoints = 0;
    }
  }

  return { results: entries, fastestLapPlayerId, fastestLapMs };
}

function finishRace(room: RoomState, io: Server, reason: 'timeout' | 'all_finished'): void {
  if (room.mode !== 'RACE' || room.raceEnded) return;
  room.raceEnded = true;
  clearRoomRaceTimer(room);
  room.raceEndDeadlineMs = null;
  room.status = 'FINISHED';

  const { results, fastestLapPlayerId, fastestLapMs } = buildRaceResults(room);
  io.to(room.id).emit('race_ended', {
    roomId: room.id,
    mapId: room.mapId,
    totalLaps: room.totalLaps,
    fastestLapPlayerId,
    fastestLapMs,
    reason,
    results,
  });
  broadcastRoomsList(io);
}

function handlePlayerCrossedFinish(
  room: RoomState,
  player: ServerPlayerData,
  io: Server
): void {
  if (room.mode !== 'RACE' || room.status !== 'RACING' || room.raceEnded) return;

  if (!room.firstFinisherId) {
    room.firstFinisherId = player.id;
    room.firstFinisherName = player.name;
  }

  if (areAllPlayersFinished(room)) {
    finishRace(room, io, 'all_finished');
    return;
  }

  if (!room.raceEndTimer) {
    const endTimeMs = Date.now() + RACE_FINISH_COUNTDOWN_SEC * 1000;
    room.raceEndDeadlineMs = endTimeMs;

    io.to(room.id).emit('race_countdown_end', {
      roomId: room.id,
      finisherId: room.firstFinisherId,
      finisherName: room.firstFinisherName || player.name,
      countdownSec: RACE_FINISH_COUNTDOWN_SEC,
      endTimeMs,
    });

    room.raceEndTimer = setTimeout(() => {
      room.raceEndTimer = null;
      finishRace(room, io, 'timeout');
    }, RACE_FINISH_COUNTDOWN_SEC * 1000);
  }
}

function leaveCurrentRoom(socket: Socket, io?: Server): void {
  const roomId = socket.data.roomId as string | null | undefined;
  if (!roomId) return;
  const room = rooms.get(roomId);
  if (room) {
    const leavingPlayer = room.players.get(socket.id);
    const playerName = leavingPlayer?.name || 'Racer';
    room.players.delete(socket.id);
    if (room.players.size === 0) {
      clearRoomRaceTimer(room);
      room.trafficSim?.reset();
      room.trafficSim = null;
      rooms.delete(roomId);
    } else {
      let newHostId: string | null = null;
      let newHostName: string | null = null;
      if (room.hostId === socket.id) {
        const nextHostId = pickNextHostId(room);
        if (nextHostId) {
          room.hostId = nextHostId;
          newHostId = nextHostId;
          newHostName = room.players.get(nextHostId)?.name || 'Racer';
        }
      }
      socket.to(roomId).emit('player_left', {
        playerId: socket.id,
        playerName,
        hostId: room.hostId,
        newHostId,
        newHostName,
        status: room.status,
      });

      if (io && room.mode === 'RACE' && room.status === 'RACING' && !room.raceEnded) {
        if (getRacerCount(room) === 0) {
          finishRace(room, io, 'all_finished');
        } else if (room.firstFinisherId && areAllPlayersFinished(room)) {
          finishRace(room, io, 'all_finished');
        }
      }
    }
  }
  socket.leave(roomId);
  socket.data.roomId = null;
  if (io) {
    broadcastRoomsList(io);
  }
}

async function startServer(): Promise<void> {
  const app = express();
  app.use(cors({ origin: '*', methods: ['GET', 'POST'] }));
  app.use(express.json());

  app.get('/api/health', (_req, res) => {
    const roomStats: Record<
      string,
      { players: number; mode: string; mapId: MapId; totalLaps: number; status: string }
    > = {};
    let totalPlayers = 0;
    for (const [roomId, room] of rooms.entries()) {
      roomStats[roomId] = {
        players: room.players.size,
        mode: room.mode,
        mapId: room.mapId,
        totalLaps: room.totalLaps,
        status: room.status,
      };
      totalPlayers += room.players.size;
    }
    res.json({
      status: 'ok',
      game: 'Rally Low Poly Multiplayer Server',
      maxPlayersPerRoom: MAX_PLAYERS_PER_ROOM,
      maxRacersPerRoom: MAX_RACERS_PER_ROOM,
      maxSpectatorsPerRoom: MAX_SPECTATORS_PER_ROOM,
      totalPlayers,
      activeRooms: rooms.size,
      rooms: roomStats,
    });
  });

  const httpServer = http.createServer(app);
  const io = new Server(httpServer, {
    cors: { origin: '*', methods: ['GET', 'POST'] },
  });

  io.on('connection', (socket) => {
    socket.data.isAdmin = false;
    let adminFailedAttempts = 0;
    let adminLockedUntilMs = 0;
    socket.emit('rooms_list', getRoomsList());

    socket.on('get_rooms', () => {
      socket.emit('rooms_list', getRoomsList());
    });

    socket.on(
      'verify_admin',
      (
        payload: unknown,
        ack?: (result: { success: boolean; error?: string }) => void
      ) => {
        const reply = (result: { success: boolean; error?: string }): void => {
          if (typeof ack === 'function') ack(result);
          else socket.emit('verify_admin_result', result);
        };

        const nowMs = Date.now();
        if (nowMs < adminLockedUntilMs) {
          reply({ success: false, error: 'Nhập sai quá nhiều lần. Vui lòng thử lại sau ít phút.' });
          return;
        }

        const password =
          typeof payload === 'object' && payload !== null
            ? (payload as { password?: unknown }).password
            : undefined;

        if (
          typeof password === 'string' &&
          password.length > 0 &&
          password.length <= 128 &&
          isAdminKeyValid(password)
        ) {
          adminFailedAttempts = 0;
          socket.data.isAdmin = true;
          reply({ success: true });
          return;
        }

        adminFailedAttempts += 1;
        if (adminFailedAttempts >= ADMIN_MAX_FAILED_ATTEMPTS) {
          adminFailedAttempts = 0;
          adminLockedUntilMs = nowMs + ADMIN_LOCK_MS;
        }
        reply({ success: false });
      }
    );

    socket.on('join_room', (payload: Record<string, unknown> = {}) => {
      leaveCurrentRoom(socket, io);

      const action = payload.action === 'create' ? 'create' : 'join';
      const playerName = sanitizeName(payload.name);
      const requestedRole: PlayerRole | undefined =
        payload.role === 'spectator'
          ? 'spectator'
          : payload.role === 'racer'
            ? 'racer'
            : undefined;
      let targetRoomId = sanitizeRoomId(payload.roomId);
      let room: RoomState | undefined | null = null;
      let assignedRole: PlayerRole = 'racer';

      if (action === 'create') {
        const mode: 'FREE_ROAM' | 'RACE' = payload.mode === 'RACE' ? 'RACE' : 'FREE_ROAM';
        const mapId = sanitizeMapId(payload.mapId);
        const totalLaps = mode === 'RACE' ? sanitizeTotalLaps(payload.totalLaps) : 1;
        if (targetRoomId && rooms.has(targetRoomId)) {
          socket.emit('join_error', {
            message: `Mã phòng "${targetRoomId}" đã tồn tại. Vui lòng chọn mã khác hoặc để trống để tự tạo.`,
          });
          return;
        }
        if (!targetRoomId) {
          targetRoomId = generateRoomCode();
        }
        room = {
          id: targetRoomId,
          mode,
          mapId,
          totalLaps,
          status: mode === 'RACE' ? 'WAITING' : 'FREE_ROAM',
          hostId: socket.id,
          players: new Map(),
          raceStartAtMs: null,
          firstFinisherId: null,
          firstFinisherName: null,
          raceEndDeadlineMs: null,
          raceEndTimer: null,
          raceEnded: false,
          trafficSim: mapId === 'endless_highway' ? new RoomTrafficSimulation() : null,
        };
        rooms.set(targetRoomId, room);
        assignedRole = 'racer';
      } else {
        if (targetRoomId) {
          room = rooms.get(targetRoomId);
          if (!room) {
            socket.emit('join_error', {
              message: `Không tìm thấy phòng "${targetRoomId}". Kiểm tra lại mã phòng hoặc chuyển sang Tạo phòng mới.`,
            });
            return;
          }

          if (room.mode === 'RACE' && room.status === 'FINISHED') {
            socket.emit('join_error', {
              message: `Phòng đua "${targetRoomId}" đã kết thúc.`,
            });
            return;
          }

          if (room.mode === 'RACE' && room.status === 'RACING') {
            if (room.raceEnded) {
              socket.emit('join_error', {
                message: `Phòng đua "${targetRoomId}" đã kết thúc.`,
              });
              return;
            }
            if (getSpectatorCount(room) >= MAX_SPECTATORS_PER_ROOM) {
              socket.emit('join_error', {
                message: `Phòng "${targetRoomId}" đã đủ ${MAX_SPECTATORS_PER_ROOM}/${MAX_SPECTATORS_PER_ROOM} khán giả.`,
              });
              return;
            }
            assignedRole = 'spectator';
          } else {
            const racers = getRacerCount(room);
            const spectators = getSpectatorCount(room);
            if (requestedRole === 'spectator') {
              if (spectators >= MAX_SPECTATORS_PER_ROOM) {
                socket.emit('join_error', {
                  message: `Slot khán giả của phòng "${targetRoomId}" đã đầy (${MAX_SPECTATORS_PER_ROOM}/${MAX_SPECTATORS_PER_ROOM}).`,
                });
                return;
              }
              assignedRole = 'spectator';
            } else if (racers < MAX_RACERS_PER_ROOM) {
              assignedRole = 'racer';
            } else if (spectators < MAX_SPECTATORS_PER_ROOM) {
              assignedRole = 'spectator';
            } else {
              socket.emit('join_error', {
                message: `Phòng "${targetRoomId}" đã đầy (${MAX_RACERS_PER_ROOM} tay đua, ${MAX_SPECTATORS_PER_ROOM} khán giả).`,
              });
              return;
            }
          }
        } else {
          room = findJoinableRoom();
          const fallbackMapId = sanitizeMapId(payload.mapId);
          if (!room) {
            const newId = generateRoomCode();
            room = {
              id: newId,
              mode: 'FREE_ROAM',
              mapId: fallbackMapId,
              totalLaps: 1,
              status: 'FREE_ROAM',
              hostId: socket.id,
              players: new Map(),
              raceStartAtMs: null,
              firstFinisherId: null,
              firstFinisherName: null,
              raceEndDeadlineMs: null,
              raceEndTimer: null,
              raceEnded: false,
              trafficSim:
                fallbackMapId === 'endless_highway' ? new RoomTrafficSimulation() : null,
            };
            rooms.set(newId, room);
          }
          targetRoomId = room.id;
          assignedRole = 'racer';
        }
      }

      const spawn = getDefaultSpawnForMap(room.mapId);
      const playerData: ServerPlayerData = {
        id: socket.id,
        name: playerName,
        roomId: room.id,
        slot: null,
        x: spawn.x,
        y: spawn.y,
        z: spawn.z,
        qx: 0,
        qy: 0,
        qz: 0,
        qw: 1,
        gear: 1,
        speed: 0,
        steer: 0,
        progress: 0,
        currentLap: 1,
        completedLaps: 0,
        currentCheckpoint: 0,
        distToNextCheckpoint: 999999,
        lapTimesMs: [],
        bestLapMs: null,
        currentLapStartAtMs: null,
        finished: false,
        finishTimeMs: null,
        checkpointsPassed: 0,
        driftScore: 0,
        driftRings: 0,
        headlightsOn: typeof payload.headlightsOn === 'boolean' ? payload.headlightsOn : true,
        role: assignedRole,
        carConfig: sanitizeCarConfig(payload.carConfig),
      };

      room.players.set(socket.id, playerData);
      socket.data.roomId = room.id;
      socket.join(room.id);

      socket.emit('room_joined', {
        roomId: room.id,
        mode: room.mode,
        mapId: room.mapId,
        totalLaps: room.totalLaps,
        status: room.status,
        hostId: room.hostId,
        playerId: socket.id,
        playerName: playerData.name,
        myRole: playerData.role,
        raceStartAtMs: room.raceStartAtMs,
        raceEndDeadlineMs: room.raceEndDeadlineMs,
        firstFinisherId: room.firstFinisherId,
        firstFinisherName: room.firstFinisherName,
        serverNowMs: Date.now(),
        players: Object.fromEntries(room.players.entries()),
      });

      socket.to(room.id).emit('player_joined', {
        player: playerData,
        playerName: playerData.name,
        hostId: room.hostId,
        status: room.status,
      });

      broadcastRoomsList(io);
    });

    socket.on('switch_role', (payload?: { role?: PlayerRole }) => {
      const roomId = socket.data.roomId as string | undefined;
      if (!roomId) return;
      const room = rooms.get(roomId);
      if (!room) return;
      if (room.mode !== 'RACE' || room.status !== 'WAITING') {
        socket.emit('role_error', {
          message: 'Chỉ có thể đổi vai trò trong phòng chờ trước khi xuất phát.',
        });
        return;
      }
      const player = room.players.get(socket.id);
      if (!player) return;

      const targetRole: PlayerRole =
        payload?.role === 'racer' || payload?.role === 'spectator'
          ? payload.role
          : player.role === 'racer'
            ? 'spectator'
            : 'racer';

      if (player.role === targetRole) return;

      if (targetRole === 'racer' && getRacerCount(room) >= MAX_RACERS_PER_ROOM) {
        socket.emit('role_error', {
          message: `Slot Tay đua đã đầy (${MAX_RACERS_PER_ROOM}/${MAX_RACERS_PER_ROOM}).`,
        });
        return;
      }

      if (targetRole === 'spectator' && getSpectatorCount(room) >= MAX_SPECTATORS_PER_ROOM) {
        socket.emit('role_error', {
          message: `Slot Khán giả đã đầy (${MAX_SPECTATORS_PER_ROOM}/${MAX_SPECTATORS_PER_ROOM}).`,
        });
        return;
      }

      player.role = targetRole;
      player.slot = null;

      io.to(roomId).emit('room_roles_updated', {
        roomId: room.id,
        players: Object.fromEntries(room.players.entries()),
        changedPlayerId: socket.id,
        newRole: targetRole,
      });

      broadcastRoomsList(io);
    });

    socket.on('start_race', () => {
      const roomId = socket.data.roomId as string | undefined;
      if (!roomId) return;
      const room = rooms.get(roomId);
      if (!room) return;
      if (room.mode !== 'RACE' || room.status !== 'WAITING') return;
      if (room.hostId !== socket.id) return;

      if (getRacerCount(room) === 0) {
        socket.emit('role_error', {
          message: 'Cần ít nhất 1 Tay đua trong phòng để bắt đầu trận đấu.',
        });
        return;
      }

      clearRoomRaceTimer(room);
      room.trafficSim?.reset();
      room.status = 'RACING';
      room.raceEnded = false;
      room.firstFinisherId = null;
      room.firstFinisherName = null;
      room.raceEndDeadlineMs = null;
      room.raceStartAtMs = Date.now() + 3000;

      const spawn = getDefaultSpawnForMap(room.mapId);
      const slots: Record<string, number> = {};
      let idx = 0;
      for (const [playerId, player] of room.players.entries()) {
        player.x = spawn.x;
        player.y = spawn.y;
        player.z = spawn.z;
        player.progress = 0;
        player.currentLap = 1;
        player.completedLaps = 0;
        player.currentCheckpoint = 0;
        player.distToNextCheckpoint = 999999;
        player.lapTimesMs = [];
        player.bestLapMs = null;
        player.currentLapStartAtMs = player.role === 'racer' ? room.raceStartAtMs : null;
        player.finished = false;
        player.finishTimeMs = null;
        player.checkpointsPassed = 0;
        player.driftScore = 0;
        player.driftRings = 0;
        if (player.role === 'racer') {
          player.slot = idx;
          slots[playerId] = idx;
          idx += 1;
        } else {
          player.slot = null;
        }
      }

      io.to(roomId).emit('race_starting', {
        roomId,
        mapId: room.mapId,
        totalLaps: room.totalLaps,
        slots,
        countdownSec: 3,
        startAtMs: room.raceStartAtMs,
      });

      broadcastRoomsList(io);
    });

    socket.on('return_to_lobby', () => {
      const roomId = socket.data.roomId as string | undefined;
      if (!roomId) return;
      const room = rooms.get(roomId);
      if (!room) return;
      if (room.mode !== 'RACE' || room.status !== 'FINISHED') return;
      if (room.hostId !== socket.id) return;

      clearRoomRaceTimer(room);
      room.trafficSim?.reset();
      room.status = 'WAITING';
      room.raceEnded = false;
      room.raceStartAtMs = null;
      room.firstFinisherId = null;
      room.firstFinisherName = null;
      room.raceEndDeadlineMs = null;

      const spawn = getDefaultSpawnForMap(room.mapId);
      for (const player of room.players.values()) {
        player.slot = null;
        player.x = spawn.x;
        player.y = spawn.y;
        player.z = spawn.z;
        player.qx = 0;
        player.qy = 0;
        player.qz = 0;
        player.qw = 1;
        player.gear = 1;
        player.speed = 0;
        player.steer = 0;
        player.progress = 0;
        player.currentLap = 1;
        player.completedLaps = 0;
        player.currentCheckpoint = 0;
        player.distToNextCheckpoint = 999999;
        player.lapTimesMs = [];
        player.bestLapMs = null;
        player.currentLapStartAtMs = null;
        player.finished = false;
        player.finishTimeMs = null;
        player.checkpointsPassed = 0;
        player.driftScore = 0;
        player.driftRings = 0;
      }

      io.to(roomId).emit('returned_to_lobby', {
        roomId: room.id,
        mode: room.mode,
        mapId: room.mapId,
        totalLaps: room.totalLaps,
        status: room.status,
        hostId: room.hostId,
        players: Object.fromEntries(room.players.entries()),
      });

      broadcastRoomsList(io);
    });

    socket.on('leave_room', () => {
      leaveCurrentRoom(socket, io);
    });

    // Xác thực qua Checkpoint tuần tự trong vòng chạy (Anti-Cheat)
    socket.on('checkpoint_passed', (data: Record<string, unknown> | undefined) => {
      const roomId = socket.data.roomId as string | undefined;
      if (!roomId || !data || typeof data !== 'object') return;
      const room = rooms.get(roomId);
      if (!room || room.mode !== 'RACE' || room.status !== 'RACING' || room.raceEnded) return;
      const player = room.players.get(socket.id);
      if (!player || player.role === 'spectator' || player.finished) return;

      const nowMs = Date.now();
      if (room.raceStartAtMs === null || nowMs < room.raceStartAtMs) return;

      const lap = Math.round(Number(data.lap));
      const cpIdx = Math.round(Number(data.checkpointIndex));
      if (lap !== player.currentLap) return;
      if (cpIdx !== player.currentCheckpoint || cpIdx < 0 || cpIdx >= CHECKPOINT_COUNT) return;

      player.currentCheckpoint = cpIdx + 1;
      player.checkpointsPassed += 1;
      if (typeof data.distToNextCheckpoint === 'number' && Number.isFinite(data.distToNextCheckpoint)) {
        player.distToNextCheckpoint = Math.max(0, round2(data.distToNextCheckpoint));
      }

      socket.to(roomId).emit('player_checkpoint', {
        id: socket.id,
        currentLap: player.currentLap,
        currentCheckpoint: player.currentCheckpoint,
        distToNextCheckpoint: player.distToNextCheckpoint,
      });
    });

    // Hoàn thành một vòng trung gian (lap < totalLaps) và chuyển sang vòng mới
    socket.on('lap_completed', (data: Record<string, unknown> | undefined) => {
      const roomId = socket.data.roomId as string | undefined;
      if (!roomId || !data || typeof data !== 'object') return;
      const room = rooms.get(roomId);
      if (!room || room.mode !== 'RACE' || room.status !== 'RACING' || room.raceEnded) return;
      const player = room.players.get(socket.id);
      if (!player || player.role === 'spectator' || player.finished) return;

      const nowMs = Date.now();
      if (room.raceStartAtMs === null || nowMs < room.raceStartAtMs) return;

      const lap = Math.round(Number(data.lap));
      if (lap !== player.currentLap || player.currentLap >= room.totalLaps) return;
      if (player.currentCheckpoint < CHECKPOINT_COUNT) return;

      const lapRefMs = player.currentLapStartAtMs ?? room.raceStartAtMs;
      const serverLapElapsedMs = Math.max(0, nowMs - lapRefMs);
      if (serverLapElapsedMs < MIN_LAP_ELAPSED_MS) return;

      const clientLapMs =
        typeof data.lapTimeMs === 'number' &&
        Number.isFinite(data.lapTimeMs) &&
        data.lapTimeMs >= MIN_LAP_ELAPSED_MS
          ? Math.round(data.lapTimeMs)
          : serverLapElapsedMs;

      player.lapTimesMs.push(clientLapMs);
      player.bestLapMs =
        player.bestLapMs === null ? clientLapMs : Math.min(player.bestLapMs, clientLapMs);
      player.completedLaps = lap;
      player.currentLap = lap + 1;
      player.currentCheckpoint = 0;
      player.currentLapStartAtMs = nowMs;
      player.progress = Math.min(
        MAX_UNFINISHED_PROGRESS,
        round4(player.completedLaps / room.totalLaps)
      );

      io.to(roomId).emit('player_lap_completed', {
        id: socket.id,
        completedLaps: player.completedLaps,
        currentLap: player.currentLap,
        currentCheckpoint: player.currentCheckpoint,
        lapTimeMs: clientLapMs,
        bestLapMs: player.bestLapMs,
      });
    });

    socket.on('player_move', (raw: unknown) => {
      const roomId = socket.data.roomId as string | undefined;
      if (!roomId || !raw) return;
      const room = rooms.get(roomId);
      const player = room?.players.get(socket.id);
      if (!room || !player || player.role === 'spectator') return;

      let rawProgress: unknown;
      let rawDriftScore: unknown;
      let rawDriftRings: unknown;
      let rawDistToNextCp: unknown;

      if (Array.isArray(raw)) {
        if (raw.length < 9) return;
        player.x = round2(raw[0]);
        player.y = round2(raw[1]);
        player.z = round2(raw[2]);
        player.qx = round2(raw[3]);
        player.qy = round2(raw[4]);
        player.qz = round2(raw[5]);
        player.qw = round2(raw[6], 1);
        if (typeof raw[7] === 'number' && Number.isFinite(raw[7])) {
          player.gear = Math.round(raw[7]);
        }
        player.speed = round2(raw[8]);
        player.steer = clampNum(round2(raw[9]), -0.8, 0.8, 0);
        rawProgress = raw[10];
        rawDriftScore = raw[11];
        rawDriftRings = raw[12];
        rawDistToNextCp = raw[15];
      } else if (typeof raw === 'object') {
        const data = raw as Record<string, unknown>;
        player.x = round2(data.x);
        player.y = round2(data.y);
        player.z = round2(data.z);
        player.qx = round2(data.qx);
        player.qy = round2(data.qy);
        player.qz = round2(data.qz);
        player.qw = data.qw !== undefined ? round2(data.qw, 1) : 1;
        if (typeof data.gear === 'number' && Number.isFinite(data.gear)) {
          player.gear = Math.round(data.gear);
        }
        player.speed = round2(data.speed);
        player.steer =
          data.steer !== undefined ? clampNum(round2(data.steer), -0.8, 0.8, 0) : player.steer;
        rawProgress = data.progress;
        rawDriftScore = data.driftScore;
        rawDriftRings = data.driftRings;
        rawDistToNextCp = data.distToNextCheckpoint;
      } else {
        return;
      }

      if (room.mode === 'RACE') {
        if (!player.finished && room.status === 'RACING' && !room.raceEnded) {
          const raceStartAtMs = room.raceStartAtMs;
          const raceStarted = raceStartAtMs !== null && Date.now() >= raceStartAtMs;
          if (typeof rawProgress === 'number' && Number.isFinite(rawProgress)) {
            if (!raceStarted) {
              player.progress = 0;
            } else {
              const reported = Math.min(1, Math.max(0, round4(rawProgress)));
              player.progress = Math.min(reported, MAX_UNFINISHED_PROGRESS);
            }
          }
          if (
            raceStarted &&
            typeof rawDistToNextCp === 'number' &&
            Number.isFinite(rawDistToNextCp)
          ) {
            player.distToNextCheckpoint = Math.max(0, round2(rawDistToNextCp));
          }
          if (raceStarted && rawDriftScore !== undefined) {
            const nextDriftScore = sanitizeDriftScore(rawDriftScore, room.mapId);
            if (nextDriftScore >= player.driftScore) {
              player.driftScore = nextDriftScore;
              player.driftRings = sanitizeDriftRings(rawDriftRings, nextDriftScore, room.mapId);
            }
          }
        }
      } else {
        if (typeof rawProgress === 'number' && Number.isFinite(rawProgress)) {
          player.progress = round4(rawProgress);
        }
        if (rawDriftScore !== undefined) {
          const nextDriftScore = sanitizeDriftScore(rawDriftScore, room.mapId);
          if (nextDriftScore >= player.driftScore) {
            player.driftScore = nextDriftScore;
            player.driftRings = sanitizeDriftRings(rawDriftRings, nextDriftScore, room.mapId);
          }
        }
      }

      socket.to(roomId).emit('player_moved', [
        socket.id,
        player.x,
        player.y,
        player.z,
        player.qx,
        player.qy,
        player.qz,
        player.qw,
        player.gear,
        player.speed,
        player.steer,
        player.progress,
        player.driftScore,
        player.driftRings,
        player.currentLap,
        player.currentCheckpoint,
        player.distToNextCheckpoint,
        player.bestLapMs ?? -1,
      ]);
    });

    // Người chơi báo đã hoàn thành đủ totalLaps. Danh tính LUÔN lấy từ socket.id.
    socket.on('finish_race', (data: Record<string, unknown> | undefined) => {
      const roomId = socket.data.roomId as string | undefined;
      if (!roomId) return;
      const room = rooms.get(roomId);
      if (!room) return;
      if (room.mode !== 'RACE') return;
      const player = room.players.get(socket.id);
      if (!player || player.role === 'spectator') return;
      if (room.status !== 'RACING' || room.raceEnded) return;
      if (player.finished) return;

      const nowMs = Date.now();
      const raceStartAtMs = room.raceStartAtMs;
      const raceStarted = raceStartAtMs !== null && nowMs >= raceStartAtMs;
      const elapsedMs = raceStarted && raceStartAtMs !== null ? nowMs - raceStartAtMs : 0;

      // Bắt buộc phải ở vòng cuối (currentLap === totalLaps) và đã qua đủ toàn bộ Checkpoint tuần tự
      const canFinish =
        raceStarted &&
        elapsedMs >= MIN_FINISH_ELAPSED_MS &&
        player.currentLap === room.totalLaps &&
        player.currentCheckpoint >= CHECKPOINT_COUNT;
      if (!canFinish) return;

      player.finished = true;
      player.progress = 1;
      player.completedLaps = room.totalLaps;
      player.distToNextCheckpoint = 0;

      if (
        typeof data?.finishTimeMs === 'number' &&
        Number.isFinite(data.finishTimeMs) &&
        data.finishTimeMs >= MIN_FINISH_ELAPSED_MS
      ) {
        player.finishTimeMs = Math.max(0, Math.round(data.finishTimeMs));
      } else if (
        typeof data?.finishTime === 'number' &&
        Number.isFinite(data.finishTime) &&
        data.finishTime * 1000 >= MIN_FINISH_ELAPSED_MS
      ) {
        player.finishTimeMs = Math.max(0, Math.round(data.finishTime * 1000));
      } else {
        player.finishTimeMs = Math.max(0, nowMs - (raceStartAtMs ?? nowMs));
      }

      const prevSumMs = player.lapTimesMs.reduce((acc, val) => acc + val, 0);
      const finalLapMs = Math.max(100, player.finishTimeMs - prevSumMs);
      player.lapTimesMs.push(finalLapMs);
      player.bestLapMs =
        player.bestLapMs === null ? finalLapMs : Math.min(player.bestLapMs, finalLapMs);

      if (data?.driftScore !== undefined) {
        const reportedDrift = sanitizeDriftScore(data.driftScore, room.mapId);
        player.driftScore = Math.max(player.driftScore, reportedDrift);
        player.driftRings = sanitizeDriftRings(data.driftRings, player.driftScore, room.mapId);
      }

      const finishTimeSec = player.finishTimeMs / 1000;
      const timeScore = Math.max(500, Math.round(10000 - finishTimeSec * 50));
      const totalScore = timeScore + player.driftScore;

      let rank = 0;
      for (const p of room.players.values()) {
        if (p.role === 'racer' && p.finished) rank += 1;
      }

      io.to(roomId).emit('player_finished', {
        id: socket.id,
        playerId: socket.id,
        roomId,
        playerName: player.name,
        finishTime: player.finishTimeMs,
        finishTimeMs: player.finishTimeMs,
        completedLaps: player.completedLaps,
        currentLap: player.currentLap,
        bestLapMs: player.bestLapMs,
        lapTimesMs: [...player.lapTimesMs],
        driftScore: player.driftScore,
        driftRings: player.driftRings,
        timeScore,
        totalScore,
        rank,
      });

      handlePlayerCrossedFinish(room, player, io);
    });

    socket.on('update_car', (carConfig: Record<string, unknown> | undefined) => {
      const roomId = socket.data.roomId as string | undefined;
      if (!roomId || !carConfig || typeof carConfig !== 'object') return;
      const room = rooms.get(roomId);
      const player = room?.players.get(socket.id);
      if (!player || player.role === 'spectator') return;

      player.carConfig = sanitizeCarConfig(carConfig, player.carConfig);
      socket.to(roomId).emit('player_car_updated', {
        id: socket.id,
        carConfig: player.carConfig,
      });
    });

    socket.on('toggle_headlights', (payload: Record<string, unknown> | undefined) => {
      const roomId = socket.data.roomId as string | undefined;
      if (!roomId || !payload || typeof payload !== 'object') return;
      const room = rooms.get(roomId);
      const player = room?.players.get(socket.id);
      if (!player || player.role === 'spectator') return;

      player.headlightsOn = Boolean(payload.headlightsOn);
      socket.to(roomId).emit('player_headlights', {
        id: socket.id,
        headlightsOn: player.headlightsOn,
      });
    });

    socket.on('car_horn', (payload: Record<string, unknown> | undefined) => {
      const roomId = socket.data.roomId as string | undefined;
      if (!roomId || !payload || typeof payload !== 'object') return;
      const room = rooms.get(roomId);
      const player = room?.players.get(socket.id);
      if (!player || player.role === 'spectator') return;

      socket.to(roomId).emit('player_horn', {
        id: socket.id,
        active: Boolean(payload.active),
      });
    });

    socket.on('npc_hit', (payload: Record<string, unknown> | undefined) => {
      const roomId = socket.data.roomId as string | undefined;
      if (!roomId || !payload || typeof payload !== 'object') return;
      const room = rooms.get(roomId);
      if (!room || !room.trafficSim) return;
      const player = room.players.get(socket.id);
      if (!player || player.role === 'spectator') return;
      const npcId = Math.round(Number(payload.npcId));
      if (!Number.isFinite(npcId)) return;
      room.trafficSim.applyHit(
        npcId,
        Number(payload.pushX) || 0,
        Number(payload.pushZ) || 0,
        Number(payload.impactSpeed) || 0
      );
    });

    socket.on('disconnect', () => {
      leaveCurrentRoom(socket, io);
    });
  });

  let lastTrafficTickMs = Date.now();
  const trafficInterval = setInterval(() => {
    const nowMs = Date.now();
    const dt = Math.min(0.1, Math.max(0.01, (nowMs - lastTrafficTickMs) / 1000));
    lastTrafficTickMs = nowMs;

    for (const room of rooms.values()) {
      if (room.mapId !== 'endless_highway' || !room.trafficSim || room.players.size === 0) {
        continue;
      }
      const snapshots: Array<{ id: string; z: number }> = [];
      const spectatorIds: string[] = [];
      for (const player of room.players.values()) {
        if (player.role === 'spectator') {
          spectatorIds.push(player.id);
        } else {
          snapshots.push({ id: player.id, z: player.z });
        }
      }
      if (snapshots.length === 0) continue;

      const protectStart =
        room.mode === 'RACE' &&
        (room.status === 'WAITING' ||
          (room.raceStartAtMs !== null && nowMs < room.raceStartAtMs));
      const perClient = room.trafficSim.step(dt, snapshots, protectStart);
      for (const [playerId, npcs] of perClient.entries()) {
        io.to(playerId).emit('traffic_update', npcs);
      }
      if (spectatorIds.length > 0) {
        const spectatorNpcs = room.trafficSim.getActiveNpcs();
        for (const specId of spectatorIds) {
          io.to(specId).emit('traffic_update', spectatorNpcs);
        }
      }
    }
  }, TRAFFIC_TICK_MS);

  httpServer.on('close', () => {
    clearInterval(trafficInterval);
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Rally Multiplayer Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
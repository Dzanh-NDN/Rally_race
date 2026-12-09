import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import express from 'express';
import cors from 'cors';
import { Server, Socket } from 'socket.io';
import { createServer as createViteServer } from 'vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const MAX_PLAYERS_PER_ROOM = 5;
type MapId = 'mountain' | 'circuit' | 'drag';
const VALID_MAP_IDS = new Set<MapId>(['mountain', 'circuit', 'drag']);
const DEFAULT_MAP_ID: MapId = 'mountain';
const ADMIN_SECRET = process.env.ADMIN_SECRET || 'rally_admin_2026';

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
  progress: number;
  finished: boolean;
  finishTimeMs: number | null;
  carConfig: Record<string, unknown>;
}

interface RoomState {
  id: string;
  mode: 'FREE_ROAM' | 'RACE';
  mapId: MapId;
  status: 'FREE_ROAM' | 'WAITING' | 'RACING';
  hostId: string;
  players: Map<string, ServerPlayerData>;
}

interface LobbyRoomSummary {
  roomId: string;
  hostName: string;
  mode: 'FREE_ROAM' | 'RACE';
  mapId: MapId;
  playerCount: number;
  maxPlayers: number;
  status: 'WAITING' | 'RACING';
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
  if (VALID_MAP_IDS.has(cleaned as MapId)) {
    return cleaned as MapId;
  }
  return DEFAULT_MAP_ID;
}

function getDefaultSpawnForMap(mapId: MapId): { x: number; y: number; z: number } {
  if (mapId === 'circuit') return { x: 0, y: 0.04, z: -25 };
  if (mapId === 'drag') return { x: 0, y: 0.04, z: -12 };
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

function findJoinableRoom(): RoomState | null {
  for (const room of rooms.values()) {
    const canJoinStatus = room.mode === 'FREE_ROAM' || room.status === 'WAITING';
    if (canJoinStatus && room.players.size < MAX_PLAYERS_PER_ROOM) {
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
    list.push({
      roomId: room.id,
      hostName: hostPlayer?.name || firstPlayer?.name || 'Chủ phòng',
      mode: room.mode,
      mapId: room.mapId,
      playerCount: room.players.size,
      maxPlayers: MAX_PLAYERS_PER_ROOM,
      status: room.status === 'RACING' ? 'RACING' : 'WAITING',
    });
  }
  return list;
}

function broadcastRoomsList(io: Server): void {
  io.emit('rooms_list', getRoomsList());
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
      rooms.delete(roomId);
    } else {
      let newHostId: string | null = null;
      let newHostName: string | null = null;
      if (room.hostId === socket.id) {
        const nextHostId = room.players.keys().next().value;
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
      { players: number; mode: string; mapId: MapId; status: string }
    > = {};
    let totalPlayers = 0;
    for (const [roomId, room] of rooms.entries()) {
      roomStats[roomId] = {
        players: room.players.size,
        mode: room.mode,
        mapId: room.mapId,
        status: room.status,
      };
      totalPlayers += room.players.size;
    }
    res.json({
      status: 'ok',
      game: 'Rally Low Poly Multiplayer Server',
      maxPlayersPerRoom: MAX_PLAYERS_PER_ROOM,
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
    socket.emit('rooms_list', getRoomsList());

    socket.on('get_rooms', () => {
      socket.emit('rooms_list', getRoomsList());
    });

    socket.on('admin:auth', (payload: unknown) => {
      const secretKey =
        typeof payload === 'object' && payload !== null
          ? (payload as { secretKey?: unknown }).secretKey
          : payload;
      if (typeof secretKey === 'string' && secretKey.length > 0 && secretKey === ADMIN_SECRET) {
        socket.data.isAdmin = true;
        socket.emit('admin:authSuccess', { ok: true });
      } else {
        socket.emit('admin:authError', { message: 'Sai mật khẩu Admin.' });
      }
    });

    socket.on('join_room', (payload: Record<string, unknown> = {}) => {
      leaveCurrentRoom(socket, io);

      const action = payload.action === 'create' ? 'create' : 'join';
      const playerName = sanitizeName(payload.name);
      let targetRoomId = sanitizeRoomId(payload.roomId);
      let room: RoomState | undefined | null = null;

      if (action === 'create') {
        const mode: 'FREE_ROAM' | 'RACE' = payload.mode === 'RACE' ? 'RACE' : 'FREE_ROAM';
        const mapId = sanitizeMapId(payload.mapId);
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
          status: mode === 'RACE' ? 'WAITING' : 'FREE_ROAM',
          hostId: socket.id,
          players: new Map(),
        };
        rooms.set(targetRoomId, room);
      } else {
        if (targetRoomId) {
          room = rooms.get(targetRoomId);
          if (!room) {
            socket.emit('join_error', {
              message: `Không tìm thấy phòng "${targetRoomId}". Kiểm tra lại mã phòng hoặc chuyển sang Tạo phòng mới.`,
            });
            return;
          }
          if (room.mode === 'RACE' && room.status === 'RACING') {
            socket.emit('join_error', {
              message: `Phòng đua "${targetRoomId}" đã xuất phát và bị khóa.`,
            });
            return;
          }
          if (room.players.size >= MAX_PLAYERS_PER_ROOM) {
            socket.emit('join_error', {
              message: `Phòng "${targetRoomId}" đã đầy (${MAX_PLAYERS_PER_ROOM}/${MAX_PLAYERS_PER_ROOM} người).`,
            });
            return;
          }
        } else {
          room = findJoinableRoom();
          if (!room) {
            const newId = generateRoomCode();
            room = {
              id: newId,
              mode: 'FREE_ROAM',
              mapId: sanitizeMapId(payload.mapId),
              status: 'FREE_ROAM',
              hostId: socket.id,
              players: new Map(),
            };
            rooms.set(newId, room);
          }
          targetRoomId = room.id;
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
        progress: 0,
        finished: false,
        finishTimeMs: null,
        carConfig:
          payload.carConfig && typeof payload.carConfig === 'object'
            ? (payload.carConfig as Record<string, unknown>)
            : { color: '#d62828' },
      };

      room.players.set(socket.id, playerData);
      socket.data.roomId = room.id;
      socket.join(room.id);

      socket.emit('room_joined', {
        roomId: room.id,
        mode: room.mode,
        mapId: room.mapId,
        status: room.status,
        hostId: room.hostId,
        playerId: socket.id,
        playerName: playerData.name,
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

    socket.on('start_race', () => {
      const roomId = socket.data.roomId as string | undefined;
      if (!roomId) return;
      const room = rooms.get(roomId);
      if (!room) return;
      if (room.mode !== 'RACE' || room.status !== 'WAITING') return;
      if (room.hostId !== socket.id) return;

      room.status = 'RACING';
      const slots: Record<string, number> = {};
      let idx = 0;
      for (const [playerId, player] of room.players.entries()) {
        player.slot = idx;
        player.progress = 0;
        player.finished = false;
        player.finishTimeMs = null;
        slots[playerId] = idx;
        idx += 1;
      }

      io.to(roomId).emit('race_starting', {
        roomId,
        mapId: room.mapId,
        slots,
        countdownSec: 3,
      });

      broadcastRoomsList(io);
    });

    socket.on('leave_room', () => {
      leaveCurrentRoom(socket, io);
    });

    socket.on('player_move', (data: Record<string, unknown> | undefined) => {
      const roomId = socket.data.roomId as string | undefined;
      if (!roomId || !data) return;
      const room = rooms.get(roomId);
      const player = room?.players.get(socket.id);
      if (!player) return;

      player.x = Number(data.x) || 0;
      player.y = Number(data.y) || 0;
      player.z = Number(data.z) || 0;
      player.qx = Number(data.qx) || 0;
      player.qy = Number(data.qy) || 0;
      player.qz = Number(data.qz) || 0;
      player.qw = data.qw !== undefined ? Number(data.qw) : 1;
      player.gear = typeof data.gear === 'number' ? data.gear : player.gear;
      player.speed = Number(data.speed) || 0;
      if (typeof data.progress === 'number') player.progress = data.progress;
      if (typeof data.finished === 'boolean') player.finished = data.finished;
      if (typeof data.finishTimeMs === 'number') player.finishTimeMs = data.finishTimeMs;

      socket.to(roomId).emit('player_moved', {
        id: socket.id,
        x: player.x,
        y: player.y,
        z: player.z,
        qx: player.qx,
        qy: player.qy,
        qz: player.qz,
        qw: player.qw,
        gear: player.gear,
        speed: player.speed,
        progress: player.progress,
        finished: player.finished,
        finishTimeMs: player.finishTimeMs,
      });
    });

    socket.on('update_car', (carConfig: Record<string, unknown> | undefined) => {
      const roomId = socket.data.roomId as string | undefined;
      if (!roomId || !carConfig || typeof carConfig !== 'object') return;
      const room = rooms.get(roomId);
      const player = room?.players.get(socket.id);
      if (!player) return;

      player.carConfig = { ...player.carConfig, ...carConfig };
      socket.to(roomId).emit('player_car_updated', {
        id: socket.id,
        carConfig: player.carConfig,
      });
    });

    socket.on('disconnect', () => {
      leaveCurrentRoom(socket, io);
    });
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
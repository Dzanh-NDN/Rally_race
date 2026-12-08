import express from 'express';
import http from 'http';
import cors from 'cors';
import { Server } from 'socket.io';

const PORT = process.env.PORT || 3000;
const MAX_PLAYERS_PER_ROOM = 5;
const ADMIN_SECRET = process.env.ADMIN_SECRET || 'rally_admin_2026';

const rawClientUrl = process.env.CLIENT_URL?.trim();
const allowedOrigin = rawClientUrl
  ? rawClientUrl.includes(',')
    ? rawClientUrl
        .split(',')
        .map((url) => url.trim().replace(/\/+$/, ''))
        .filter(Boolean)
    : rawClientUrl.replace(/\/+$/, '')
  : '*';

const corsOptions = {
  origin: allowedOrigin,
  methods: ['GET', 'POST']
};

const app = express();
app.use(cors(corsOptions));
app.use(express.json());

const server = http.createServer(app);
const io = new Server(server, {
  cors: corsOptions
});

// Map<roomId, { id, mode, status, hostId, players: Map<socketId, playerData> }>
const rooms = new Map();

function sanitizeName(rawName) {
  const cleaned = String(rawName || '')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, 15)
    .trim();
  if (cleaned.length > 0) return cleaned;
  return `Racer_${Math.floor(1000 + Math.random() * 9000)}`;
}

function sanitizeRoomId(rawRoom) {
  return String(rawRoom || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 12);
}

function generateRoomCode() {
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

function findJoinableRoom() {
  for (const room of rooms.values()) {
    const canJoinStatus = room.mode === 'FREE_ROAM' || room.status === 'WAITING';
    if (canJoinStatus && room.players.size < MAX_PLAYERS_PER_ROOM) {
      return room;
    }
  }
  return null;
}

function leaveCurrentRoom(socket) {
  const roomId = socket.data.roomId;
  if (!roomId) return;

  const room = rooms.get(roomId);
  if (room) {
    const leavingPlayer = room.players.get(socket.id);
    const playerName = leavingPlayer?.name || 'Racer';

    room.players.delete(socket.id);
    if (room.players.size === 0) {
      rooms.delete(roomId);
      console.log(`[Server] Phòng ${roomId} trống, đã xóa khỏi RAM.`);
    } else {
      let newHostId = null;
      let newHostName = null;

      // Nếu chủ phòng rời đi, tự động chuyển quyền [HOST] cho người tiếp theo
      if (room.hostId === socket.id) {
        const nextHostId = room.players.keys().next().value;
        room.hostId = nextHostId;
        newHostId = nextHostId;
        newHostName = room.players.get(nextHostId)?.name || 'Racer';
      }

      socket.to(roomId).emit('player_left', {
        playerId: socket.id,
        playerName,
        hostId: room.hostId,
        newHostId,
        newHostName,
        status: room.status
      });
    }
  }

  socket.leave(roomId);
  socket.data.roomId = null;
}

app.get('/', (_req, res) => {
  const roomStats = {};
  let totalPlayers = 0;
  for (const [roomId, room] of rooms.entries()) {
    roomStats[roomId] = {
      players: room.players.size,
      mode: room.mode,
      status: room.status
    };
    totalPlayers += room.players.size;
  }
  res.json({
    status: 'ok',
    game: 'Rally Low Poly Multiplayer Server',
    maxPlayersPerRoom: MAX_PLAYERS_PER_ROOM,
    totalPlayers,
    activeRooms: rooms.size,
    rooms: roomStats
  });
});

io.on('connection', (socket) => {
  console.log(`[Server] Kết nối mới: ${socket.id}`);
  socket.isAdmin = false;

  socket.on('admin:auth', (payload) => {
    const secretKey =
      typeof payload === 'object' && payload !== null ? payload.secretKey : payload;

    if (typeof secretKey === 'string' && secretKey.length > 0 && secretKey === ADMIN_SECRET) {
      socket.isAdmin = true;
      socket.data.isAdmin = true;
      console.log(`[Server] Socket ${socket.id} đã xác thực quyền Admin.`);
      socket.emit('admin:authSuccess', { ok: true });
    } else {
      socket.emit('admin:authError', { message: 'Sai mật khẩu Admin.' });
    }
  });

  socket.on('join_room', (payload = {}) => {
    leaveCurrentRoom(socket);

    const action = payload.action === 'create' ? 'create' : 'join';
    const playerName = sanitizeName(payload.name);
    let targetRoomId = sanitizeRoomId(payload.roomId);
    let room = null;

    if (action === 'create') {
      const mode = payload.mode === 'RACE' ? 'RACE' : 'FREE_ROAM';
      if (targetRoomId && rooms.has(targetRoomId)) {
        socket.emit('join_error', {
          message: `Mã phòng "${targetRoomId}" đã tồn tại. Vui lòng chọn mã khác hoặc để trống để tự tạo.`
        });
        return;
      }
      if (!targetRoomId) {
        targetRoomId = generateRoomCode();
      }
      room = {
        id: targetRoomId,
        mode,
        status: mode === 'RACE' ? 'WAITING' : 'FREE_ROAM',
        hostId: socket.id,
        players: new Map()
      };
      rooms.set(targetRoomId, room);
    } else {
      // Tham gia phòng có sẵn hoặc ghép ngẫu nhiên
      if (targetRoomId) {
        room = rooms.get(targetRoomId);
        if (!room) {
          socket.emit('join_error', {
            message: `Không tìm thấy phòng "${targetRoomId}". Kiểm tra lại mã phòng hoặc chuyển sang Tạo phòng mới.`
          });
          return;
        }
        if (room.mode === 'RACE' && room.status === 'RACING') {
          socket.emit('join_error', {
            message: `Phòng đua "${targetRoomId}" đã xuất phát và bị khóa.`
          });
          return;
        }
        if (room.players.size >= MAX_PLAYERS_PER_ROOM) {
          socket.emit('join_error', {
            message: `Phòng "${targetRoomId}" đã đầy (${MAX_PLAYERS_PER_ROOM}/${MAX_PLAYERS_PER_ROOM} người).`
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
            status: 'FREE_ROAM',
            hostId: socket.id,
            players: new Map()
          };
          rooms.set(newId, room);
        }
        targetRoomId = room.id;
      }
    }

    const playerData = {
      id: socket.id,
      name: playerName,
      roomId: room.id,
      slot: null,
      x: 0,
      y: 0.04,
      z: -40,
      qx: 0,
      qy: 0,
      qz: 0,
      qw: 1,
      gear: 1,
      speed: 0,
      carConfig:
        payload.carConfig && typeof payload.carConfig === 'object'
          ? payload.carConfig
          : { color: '#d62828' }
    };

    room.players.set(socket.id, playerData);
    socket.data.roomId = room.id;
    socket.join(room.id);

    console.log(
      `[Server] ${playerName} (${socket.id}) -> phòng ${room.id} [${room.mode}/${room.status}] (${room.players.size}/${MAX_PLAYERS_PER_ROOM})`
    );

    socket.emit('room_joined', {
      roomId: room.id,
      mode: room.mode,
      status: room.status,
      hostId: room.hostId,
      playerId: socket.id,
      playerName: playerData.name,
      players: Object.fromEntries(room.players.entries())
    });

    socket.to(room.id).emit('player_joined', {
      player: playerData,
      playerName: playerData.name,
      hostId: room.hostId,
      status: room.status
    });
  });

  socket.on('start_race', () => {
    const roomId = socket.data.roomId;
    if (!roomId) return;
    const room = rooms.get(roomId);
    if (!room) return;
    if (room.mode !== 'RACE' || room.status !== 'WAITING') return;
    if (room.hostId !== socket.id) return;

    // Khóa phòng và chia thứ tự xuất phát (slot 0..4)
    room.status = 'RACING';
    const slots = {};
    let idx = 0;
    for (const [playerId, player] of room.players.entries()) {
      player.slot = idx;
      slots[playerId] = idx;
      idx += 1;
    }

    console.log(`[Server] Phòng ${roomId} bắt đầu đua (${idx} xe). Slots:`, slots);
    io.to(roomId).emit('race_starting', {
      roomId,
      slots,
      countdownSec: 3
    });
  });

  socket.on('leave_room', () => {
    leaveCurrentRoom(socket);
  });

  socket.on('player_move', (data) => {
    const roomId = socket.data.roomId;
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
    player.qw = Number(data.qw) ?? 1;
    player.gear = data.gear ?? player.gear;
    player.speed = Number(data.speed) || 0;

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
      speed: player.speed
    });
  });

  socket.on('update_car', (carConfig) => {
    const roomId = socket.data.roomId;
    if (!roomId || !carConfig || typeof carConfig !== 'object') return;
    const room = rooms.get(roomId);
    const player = room?.players.get(socket.id);
    if (!player) return;

    player.carConfig = { ...player.carConfig, ...carConfig };
    socket.to(roomId).emit('player_car_updated', {
      id: socket.id,
      carConfig: player.carConfig
    });
  });

  socket.on('disconnect', () => {
    console.log(`[Server] Ngắt kết nối: ${socket.id}`);
    leaveCurrentRoom(socket);
  });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Rally Multiplayer Server đang chạy tại port ${PORT}`);
});
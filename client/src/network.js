import * as THREE from 'three';
import { io } from 'socket.io-client';
import { buildCarMesh } from './car.js';
import { createNameplate } from './ui/nameplate.js';

const DEFAULT_SERVER_URL = (
  import.meta.env.VITE_SERVER_URL || 'http://localhost:3000'
).replace(/\/+$/, '');

if (typeof window !== 'undefined') {
  window.adminState = window.adminState || {
    isUnlocked: false,
    speedMultiplier: 1,
    noclip: false,
    lowGravity: false
  };
}

function applyRemoteCarConfig(meshParts, carConfig = {}) {
  if (!meshParts) return;

  if (carConfig.color !== undefined) {
    meshParts.paintMat.color.set(carConfig.color || '#d62828');
  }

  const hasWing = Boolean(carConfig.rearWing ?? carConfig.wing);
  meshParts.rearWingGroup.visible = hasWing;

  const hasFog = Boolean(carConfig.fogLights ?? carConfig.fog);
  meshParts.fogLightGroup.visible = hasFog;
  meshParts.fogSpotLight.visible = false; // Tắt SpotLight động cho xe đối thủ để tối ưu FPS

  const rideHeight =
    carConfig.rideHeight !== undefined
      ? Number(carConfig.rideHeight) || 0
      : (Number(carConfig.height) || 0) * 0.01;
  meshParts.chassis.position.y = THREE.MathUtils.clamp(rideHeight, -0.1, 0.18);
}

function disposeObject3D(obj) {
  obj.traverse((child) => {
    if (child.isMesh) {
      if (child.geometry) child.geometry.dispose();
      if (child.material) {
        if (Array.isArray(child.material)) {
          child.material.forEach((m) => m.dispose());
        } else {
          child.material.dispose();
        }
      }
    }
  });
}

export function createNetwork({
  scene,
  world,
  serverUrl = DEFAULT_SERVER_URL,
  onRoomJoined,
  onRoomUpdated,
  onPlayerJoined,
  onPlayerLeft,
  onRaceStarting,
  onJoinError,
  onRoomCountChange,
  onTeleportFinish
} = {}) {
  let socket = null;
  let myPlayerId = null;
  let currentRoomId = null;
  let currentMode = 'FREE_ROAM';
  let currentStatus = 'FREE_ROAM';
  let currentHostId = null;
  let roomPlayersData = {};
  let lastSendTime = 0;
  let pendingJoinHandler = null;
  const SEND_INTERVAL_MS = 33;

  const remotePlayers = new Map();
  const tempEuler = new THREE.Euler(0, 0, 0, 'YXZ');

  function emitRoomUpdated() {
    if (typeof onRoomUpdated === 'function' && currentRoomId) {
      onRoomUpdated({
        roomId: currentRoomId,
        mode: currentMode,
        status: currentStatus,
        hostId: currentHostId,
        myId: myPlayerId,
        players: roomPlayersData
      });
    }
  }

  function notifyCount() {
    if (typeof onRoomCountChange === 'function' && currentRoomId) {
      onRoomCountChange({
        roomId: currentRoomId,
        mode: currentMode,
        playerCount: Object.keys(roomPlayersData).length || remotePlayers.size + 1
      });
    }
  }

  function removeRemotePlayer(id) {
    const entry = remotePlayers.get(id);
    if (!entry) return;
    if (entry.nameplate?.userData?.dispose) {
      entry.nameplate.userData.dispose();
    }
    if (entry.mesh) {
      scene?.remove(entry.mesh);
      disposeObject3D(entry.mesh);
    }
    remotePlayers.delete(id);
  }

  function clearAllRemotePlayers() {
    for (const id of Array.from(remotePlayers.keys())) {
      removeRemotePlayer(id);
    }
    roomPlayersData = {};
  }

  function applyTransformFromData(entry, data) {
    if (!data) return;
    entry.targetPos.set(
      Number(data.x) || 0,
      Number(data.y) || 0,
      Number(data.z) || 0
    );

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
      tempEuler.set(
        Number(data.rx) || 0,
        Number(data.ry) || 0,
        Number(data.rz) || 0
      );
      entry.targetQuat.setFromEuler(tempEuler);
    }

    entry.speed = Number(data.speed) || 0;
  }

  function spawnRemotePlayer(player) {
    if (!player || !player.id || player.id === myPlayerId) return;
    if (remotePlayers.has(player.id)) {
      removeRemotePlayer(player.id);
    }

    const meshParts = buildCarMesh(player.carConfig?.color || '#d62828');
    applyRemoteCarConfig(meshParts, player.carConfig || {});

    const nameplate = createNameplate(player.name || 'Racer');
    meshParts.car.add(nameplate);

    const entry = {
      id: player.id,
      name: player.name || 'Racer',
      carConfig: player.carConfig || {},
      mesh: meshParts.car,
      meshParts,
      nameplate,
      targetPos: new THREE.Vector3(),
      targetQuat: new THREE.Quaternion(),
      speed: 0
    };

    applyTransformFromData(entry, player);
    meshParts.car.position.copy(entry.targetPos);
    meshParts.car.quaternion.copy(entry.targetQuat);

    scene?.add(meshParts.car);
    remotePlayers.set(player.id, entry);
  }

  function snapRemotePlayersToGrid(slots = {}) {
    if (!world?.getGridSpawn) return;
    Object.entries(slots).forEach(([playerId, slotIndex]) => {
      const entry = remotePlayers.get(playerId);
      if (!entry) return;
      const spawn = world.getGridSpawn(slotIndex);
      entry.targetPos.set(spawn.x, spawn.y, spawn.z);
      tempEuler.set(spawn.pitch, spawn.yaw, 0);
      entry.targetQuat.setFromEuler(tempEuler);
      entry.speed = 0;
      entry.mesh.position.copy(entry.targetPos);
      entry.mesh.quaternion.copy(entry.targetQuat);
    });
  }

  function setupSocketListeners(s) {
    s.on('room_joined', (payload) => {
      clearAllRemotePlayers();
      myPlayerId = payload.playerId || s.id;
      currentRoomId = payload.roomId;
      currentMode = payload.mode || 'FREE_ROAM';
      currentStatus = payload.status || 'FREE_ROAM';
      currentHostId = payload.hostId || myPlayerId;
      roomPlayersData = { ...(payload.players || {}) };

      Object.values(roomPlayersData).forEach((p) => {
        if (p.id !== myPlayerId) {
          spawnRemotePlayer(p);
        }
      });

      if (typeof onRoomJoined === 'function') {
        onRoomJoined({
          roomId: currentRoomId,
          mode: currentMode,
          status: currentStatus,
          hostId: currentHostId,
          myId: myPlayerId,
          playerName: payload.playerName || roomPlayersData[myPlayerId]?.name || 'Bạn',
          players: roomPlayersData,
          playerCount: Object.keys(roomPlayersData).length
        });
      }
      notifyCount();
    });

    s.on('join_error', (payload) => {
      currentRoomId = null;
      const msg = payload?.message || 'Không thể vào phòng. Vui lòng thử lại.';
      if (typeof onJoinError === 'function') {
        onJoinError(msg);
      }
    });

    s.on('player_joined', (payload) => {
      const player = payload?.player || payload;
      if (!player || !player.id) return;

      if (payload?.hostId) currentHostId = payload.hostId;
      if (payload?.status) currentStatus = payload.status;
      roomPlayersData[player.id] = player;

      spawnRemotePlayer(player);
      emitRoomUpdated();
      notifyCount();

      if (typeof onPlayerJoined === 'function') {
        onPlayerJoined({
          playerId: player.id,
          playerName: payload?.playerName || player.name || 'Racer',
          hostId: currentHostId
        });
      }
    });

    s.on('player_moved', (data) => {
      const entry = remotePlayers.get(data?.id);
      if (!entry) return;
      applyTransformFromData(entry, data);
    });

    s.on('player_car_updated', ({ id, carConfig }) => {
      if (roomPlayersData[id]) {
        roomPlayersData[id].carConfig = {
          ...roomPlayersData[id].carConfig,
          ...carConfig
        };
      }
      const entry = remotePlayers.get(id);
      if (entry) {
        entry.carConfig = { ...entry.carConfig, ...carConfig };
        applyRemoteCarConfig(entry.meshParts, entry.carConfig);
      }
      emitRoomUpdated();
    });

    s.on('player_left', (payload) => {
      const leftId = typeof payload === 'string' ? payload : payload?.playerId;
      if (!leftId) return;

      const leftName =
        (typeof payload === 'object' && payload?.playerName) ||
        roomPlayersData[leftId]?.name ||
        'Racer';
      let newHostId = null;
      let newHostName = null;

      if (payload && typeof payload === 'object') {
        if (payload.hostId) currentHostId = payload.hostId;
        if (payload.status) currentStatus = payload.status;
        if (payload.newHostId) {
          newHostId = payload.newHostId;
          newHostName =
            payload.newHostName ||
            roomPlayersData[newHostId]?.name ||
            'Racer';
        }
      }

      delete roomPlayersData[leftId];
      removeRemotePlayer(leftId);
      emitRoomUpdated();
      notifyCount();

      if (typeof onPlayerLeft === 'function') {
        onPlayerLeft({
          playerId: leftId,
          playerName: leftName,
          hostId: currentHostId,
          newHostId,
          newHostName
        });
      }
    });

    s.on('race_starting', (payload) => {
      currentStatus = 'RACING';
      const slots = payload?.slots || {};
      const countdownSec = payload?.countdownSec ?? 3;
      snapRemotePlayersToGrid(slots);
      if (typeof onRaceStarting === 'function') {
        onRaceStarting({
          roomId: currentRoomId,
          mySlot: slots[myPlayerId] ?? 0,
          slots,
          countdownSec
        });
      }
    });

    s.on('admin:authSuccess', () => {
      if (typeof window !== 'undefined') {
        window.adminState.isUnlocked = true;
        mountAdminCheatPanel();
      }
      console.info('%c[Admin] Xác thực thành công! Đã mở Admin Cheat Panel.', 'color:#69f0ae;font-weight:bold;');
    });

    s.on('admin:authError', (payload) => {
      if (typeof window !== 'undefined') {
        window.adminState.isUnlocked = false;
      }
      console.warn('[Admin] Xác thực thất bại:', payload?.message || 'Sai mật khẩu.');
    });

    s.on('disconnect', () => {
      currentRoomId = null;
      currentStatus = 'FREE_ROAM';
      clearAllRemotePlayers();
    });

    s.on('connect_error', () => {
      if (!currentRoomId && typeof onJoinError === 'function') {
        onJoinError('Không kết nối được tới máy chủ Multiplayer. Hãy kiểm tra server.');
      }
    });
  }

  function ensureSocket() {
    if (!socket) {
      socket = io(serverUrl, {
        transports: ['websocket', 'polling'],
        tryAllTransports: true,
        autoConnect: false
      });
      setupSocketListeners(socket);
    }
    return socket;
  }

  function mountAdminCheatPanel() {
    if (typeof document === 'undefined' || !window.adminState?.isUnlocked) return;
    let panel = document.getElementById('admin-cheat-panel');
    if (panel) {
      panel.classList.add('open');
      return;
    }

    panel = document.createElement('aside');
    panel.id = 'admin-cheat-panel';
    panel.className = 'open';
    panel.setAttribute('aria-label', 'Admin Cheat Panel');
    panel.innerHTML = `
      <div class="admin-panel-header">
        <span class="admin-panel-title">🛡 ADMIN CHEAT</span>
        <button type="button" id="admin-collapse-btn" title="Thu gọn / Mở rộng">−</button>
      </div>
      <div class="admin-panel-body" id="admin-panel-body">
        <div class="admin-control-group">
          <div class="admin-control-row">
            <span>Nhân tốc độ</span>
            <span class="admin-val" id="admin-speed-val">${Number(window.adminState.speedMultiplier || 1).toFixed(1)}x</span>
          </div>
          <input type="range" id="admin-speed-slider" min="1" max="5" step="0.1" value="${Number(window.adminState.speedMultiplier || 1)}" />
        </div>
        <label class="admin-toggle-item">
          <span>Xuyên vật thể (Noclip)</span>
          <input type="checkbox" id="admin-noclip-check" ${window.adminState.noclip ? 'checked' : ''} />
        </label>
        <label class="admin-toggle-item">
          <span>Trọng lực thấp (Low Gravity)</span>
          <input type="checkbox" id="admin-lowgrav-check" ${window.adminState.lowGravity ? 'checked' : ''} />
        </label>
        <button type="button" id="admin-teleport-btn">🏁 Dịch chuyển tới vạch đích</button>
      </div>
    `;

    ['mousedown', 'mouseup', 'click', 'keydown', 'keyup'].forEach((evt) => {
      panel.addEventListener(evt, (e) => e.stopPropagation());
    });

    document.body.appendChild(panel);

    const collapseBtn = document.getElementById('admin-collapse-btn');
    const panelBody = document.getElementById('admin-panel-body');
    const speedSlider = document.getElementById('admin-speed-slider');
    const speedVal = document.getElementById('admin-speed-val');
    const noclipCheck = document.getElementById('admin-noclip-check');
    const lowGravCheck = document.getElementById('admin-lowgrav-check');
    const teleportBtn = document.getElementById('admin-teleport-btn');

    collapseBtn?.addEventListener('click', () => {
      const collapsed = panel.classList.toggle('collapsed');
      if (panelBody) panelBody.style.display = collapsed ? 'none' : 'flex';
      collapseBtn.textContent = collapsed ? '+' : '−';
    });

    speedSlider?.addEventListener('input', (e) => {
      const val = THREE.MathUtils.clamp(parseFloat(e.target.value) || 1, 1, 5);
      window.adminState.speedMultiplier = val;
      if (speedVal) speedVal.textContent = `${val.toFixed(1)}x`;
    });

    noclipCheck?.addEventListener('change', (e) => {
      window.adminState.noclip = Boolean(e.target.checked);
    });

    lowGravCheck?.addEventListener('change', (e) => {
      window.adminState.lowGravity = Boolean(e.target.checked);
    });

    teleportBtn?.addEventListener('click', () => {
      if (typeof onTeleportFinish === 'function') {
        onTeleportFinish();
      }
    });
  }

  if (typeof window !== 'undefined') {
    window.unlockAdmin = (password) => {
      const secretKey = typeof password === 'string' ? password : String(password ?? '');
      if (!secretKey) {
        console.warn('[Admin] Vui lòng truyền mật khẩu: unlockAdmin("...")');
        return false;
      }

      const s = ensureSocket();
      const sendAuth = () => {
        s.emit('admin:auth', { secretKey });
      };

      if (s.connected) {
        sendAuth();
      } else {
        s.once('connect', sendAuth);
        s.connect();
      }
      return 'Đang gửi yêu cầu xác thực Admin lên server...';
    };
  }

  function connectAndJoin({ action = 'join', name, roomId, mode = 'FREE_ROAM', carConfig }) {
    ensureSocket();

    const emitJoin = () => {
      pendingJoinHandler = null;
      socket.emit('join_room', { action, name, roomId, mode, carConfig });
    };

    if (pendingJoinHandler) {
      socket.off('connect', pendingJoinHandler);
      pendingJoinHandler = null;
    }

    if (socket.connected) {
      emitJoin();
    } else {
      pendingJoinHandler = emitJoin;
      socket.once('connect', pendingJoinHandler);
      socket.connect();
    }
  }

  function startRace() {
    if (!socket || !socket.connected || !currentRoomId) return;
    socket.emit('start_race');
  }

  function leaveRoom() {
    if (socket && socket.connected && currentRoomId) {
      socket.emit('leave_room');
    }
    currentRoomId = null;
    currentStatus = 'FREE_ROAM';
    currentHostId = null;
    clearAllRemotePlayers();
  }

  function sendPlayerState(state, force = false) {
    if (!socket || !socket.connected || !currentRoomId || !state) return;
    const now = performance.now();
    if (!force && now - lastSendTime < SEND_INTERVAL_MS) return;
    lastSendTime = now;

    socket.emit('player_move', state);
  }

  function sendCarConfig(carConfig) {
    if (!socket || !socket.connected || !currentRoomId || !carConfig) return;
    if (myPlayerId && roomPlayersData[myPlayerId]) {
      roomPlayersData[myPlayerId].carConfig = { ...carConfig };
    }
    socket.emit('update_car', carConfig);
  }

  // Nội suy mượt vị trí (lerp) & góc xoay (slerp) xe đối thủ
  function update(dt) {
    if (!dt || remotePlayers.size === 0) return;

    const alpha = 1 - Math.exp(-dt * 15);
    for (const entry of remotePlayers.values()) {
      entry.mesh.position.lerp(entry.targetPos, alpha);
      entry.mesh.quaternion.slerp(entry.targetQuat, alpha);

      const wheels = entry.meshParts?.wheels;
      if (wheels && entry.speed) {
        const spin = (entry.speed * dt) / 0.4;
        for (let i = 0; i < wheels.length; i++) {
          wheels[i].wheel.rotation.x += spin;
        }
      }
    }
  }

  function isConnected() {
    return Boolean(socket && socket.connected && currentRoomId);
  }

  return {
    connectAndJoin,
    startRace,
    leaveRoom,
    sendPlayerState,
    sendCarConfig,
    update,
    isConnected
  };
}
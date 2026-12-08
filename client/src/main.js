import './styles/style.css';
import * as THREE from 'three';
import { createWorld } from './world.js';
import { createCar } from './car.js';
import { createControls } from './controls.js';
import { createGarage } from './garage.js';
import { createNetwork } from './network.js';
import { createLoginUI } from './ui/loginUI.js';
import { createAudio } from './audio.js';

// ---------- Đọc cấu hình độ xe từ localStorage / carCtrl ----------
function getSavedCarConfig(carCtrl) {
  const fromCtrl = carCtrl?.getTuning?.();
  const candidateKeys = ['rally_car_config', 'carConfig', 'garageConfig', 'rallyCarConfig'];
  for (const key of candidateKeys) {
    try {
      const raw = localStorage.getItem(key);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          return { ...parsed, ...(fromCtrl || {}) };
        }
      }
    } catch {
      // Bỏ qua nếu dữ liệu JSON lỗi
    }
  }
  return fromCtrl || { color: '#d62828' };
}

// ---------- Cảnh, camera, renderer ----------
const scene = new THREE.Scene();
const FOG_COLOR = 0xecd2ae;
scene.background = new THREE.Color(FOG_COLOR);
scene.fog = new THREE.FogExp2(FOG_COLOR, 0.0046);

const camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.1, 650);
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.appendChild(renderer.domElement);

// ---------- Ánh sáng ----------
scene.add(new THREE.HemisphereLight(0xdaf0ff, 0x4b6b38, 0.65));
const sun = new THREE.DirectionalLight(0xfff1d0, 1.05);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -45, right: 45, top: 45, bottom: -45, near: 1, far: 220 });
scene.add(sun, sun.target);

// ---------- Khởi tạo Thế giới, Xe & Âm thanh Web Audio ----------
const world = createWorld(scene);
const carCtrl = createCar(scene, world);
const audio = createAudio();
const clock = new THREE.Clock();

function unlockAudioOnce() {
  audio.unlock();
}
window.addEventListener('pointerdown', unlockAudioOnce, { once: true });
window.addEventListener('keydown', unlockAudioOnce, { once: true });

// ---------- Điều khiển Âm thanh trong Bảng Cài Đặt ----------
const audioMuteBtn = document.getElementById('audio-mute-btn');
const volumeSlider = document.getElementById('volume-slider');
const volumeValEl = document.getElementById('volume-val');

function syncAudioUI() {
  const { volume, muted } = audio.getSettings();
  const pct = Math.round(volume * 100);
  if (volumeSlider) volumeSlider.value = String(pct);
  if (volumeValEl) volumeValEl.textContent = muted ? 'Tắt' : `${pct}%`;
  if (audioMuteBtn) {
    audioMuteBtn.classList.toggle('muted', muted || pct === 0);
    audioMuteBtn.textContent = muted || pct === 0 ? '🔇 Đã tắt' : '🔊 Bật tiếng';
  }
}

if (audioMuteBtn) {
  audioMuteBtn.addEventListener('click', () => {
    audio.unlock();
    audio.toggleMute();
    syncAudioUI();
  });
}

if (volumeSlider) {
  volumeSlider.addEventListener('input', (e) => {
    audio.unlock();
    const pct = Number(e.target.value) || 0;
    audio.setVolume(pct / 100);
    if (pct > 0 && audio.getSettings().muted) {
      audio.setMuted(false);
    }
    syncAudioUI();
  });
}

syncAudioUI();

const roomBadgeEl = document.getElementById('room-badge');
const toastContainerEl = document.getElementById('toast-container');
const leaveRoomBtn = document.getElementById('leave-room-btn');
const countdownOverlayEl = document.getElementById('countdown-overlay');
const countdownTextEl = document.getElementById('countdown-text');

// Phát tiếng bíp đồng bộ mỗi nhịp 3 - 2 - 1 - XUẤT PHÁT!
if (countdownTextEl && countdownOverlayEl) {
  const countdownObserver = new MutationObserver(() => {
    if (!countdownOverlayEl.classList.contains('open')) return;
    const text = countdownTextEl.textContent.trim();
    if (!text) return;
    const isGo = countdownTextEl.classList.contains('go');
    audio.playCountdownBeep(isGo);
  });
  countdownObserver.observe(countdownTextEl, { childList: true });
}

const TOAST_DURATION_MS = 3500;
const TOAST_FADE_MS = 350;
const MAX_TOASTS = 5;

function showToast(message, type = 'join') {
  if (!toastContainerEl || !message) return;

  while (toastContainerEl.children.length >= MAX_TOASTS) {
    toastContainerEl.firstElementChild?.remove();
  }

  const item = document.createElement('div');
  item.className = `toast-item toast-${type}`;
  item.textContent = message;
  toastContainerEl.appendChild(item);

  setTimeout(() => {
    item.classList.add('leaving');
  }, TOAST_DURATION_MS - TOAST_FADE_MS);

  setTimeout(() => {
    item.remove();
  }, TOAST_DURATION_MS);
}

function clearToasts() {
  if (toastContainerEl) {
    toastContainerEl.innerHTML = '';
  }
}

function updateRoomBadge(roomId, mode, playerCount) {
  if (!roomBadgeEl) return;
  if (!roomId) {
    roomBadgeEl.textContent = '';
    roomBadgeEl.classList.remove('visible');
    return;
  }
  const modeLabel = mode === 'RACE' ? 'ĐUA' : 'TỰ DO';
  roomBadgeEl.textContent = `PHÒNG ${modeLabel}: ${roomId} (${playerCount}/5)`;
  roomBadgeEl.classList.add('visible');
}

// Theo dõi quãng đường vòng đua ở chế độ RACE để phát chuông về đích
const raceLapState = {
  active: false,
  finished: false,
  prevU: 0,
  totalProgress: 0,
  targetProgress: 1
};

function resetRaceLapState() {
  raceLapState.active = false;
  raceLapState.finished = false;
  raceLapState.prevU = 0;
  raceLapState.totalProgress = 0;
  raceLapState.targetProgress = 1;
}

function placeCarAtGridSlot(slotIndex) {
  const spawn = world.getGridSpawn(slotIndex);
  carCtrl.resetCar(spawn.u);
  carCtrl.car.position.set(spawn.x, spawn.y, spawn.z);
  carCtrl.car.rotation.set(spawn.pitch, spawn.yaw, 0);
  controls?.resetSteer();
  controls?.updateCamera(true, 0, carCtrl.state);

  const offsetToStart = (3.6 + Math.min(4, Math.max(0, Math.floor(slotIndex))) * 3.8) / world.curveLength;
  raceLapState.active = true;
  raceLapState.finished = false;
  raceLapState.prevU = spawn.u;
  raceLapState.totalProgress = 0;
  raceLapState.targetProgress = 1 + offsetToStart;
}

// ---------- Khởi tạo Mạng Multiplayer & Giao diện Login/Lobby ----------
let controls = null;
let garage = null;
let loginUI = null;

const network = createNetwork({
  scene,
  world,
  onRoomJoined: ({ roomId, mode, status, hostId, myId, playerName, players, playerCount }) => {
    clearToasts();
    resetRaceLapState();
    updateRoomBadge(roomId, mode, playerCount);
    showToast(`${playerName} đã vào phòng`, 'join');

    if (mode === 'RACE' && status === 'WAITING') {
      carCtrl.resetCar(0);
      loginUI.showLobby({ roomId, hostId, myId, players });
    } else {
      carCtrl.resetCar(0);
      loginUI.hide();
      clock.getDelta();
      controls?.updateCamera(true, 0, carCtrl.state);
    }
  },
  onRoomUpdated: ({ roomId, hostId, myId, players }) => {
    if (loginUI.isLobbyOpen()) {
      loginUI.updateLobby({ roomId, hostId, myId, players });
    }
  },
  onPlayerJoined: ({ playerName }) => {
    showToast(`${playerName} đã vào phòng`, 'join');
  },
  onPlayerLeft: ({ playerName, newHostName }) => {
    showToast(`${playerName} đã rời phòng`, 'leave');
    if (newHostName) {
      showToast(`👑 ${newHostName} trở thành chủ phòng mới`, 'host');
    }
  },
  onRaceStarting: ({ mySlot, countdownSec }) => {
    loginUI.hideLobby();
    placeCarAtGridSlot(mySlot);

    const car = carCtrl.car;
    network.sendPlayerState({
      x: car.position.x,
      y: car.position.y,
      z: car.position.z,
      qx: car.quaternion.x,
      qy: car.quaternion.y,
      qz: car.quaternion.z,
      qw: car.quaternion.w,
      gear: 1,
      speed: 0
    });

    if (countdownTextEl) countdownTextEl.textContent = '';
    loginUI.startCountdown(countdownSec, () => {
      clock.getDelta();
    });
  },
  onJoinError: (message) => {
    updateRoomBadge('', '', 0);
    resetRaceLapState();
    clearToasts();
    audio.stopDrivingSounds();
    loginUI.show(message);
  },
  onRoomCountChange: ({ roomId, mode, playerCount }) => {
    updateRoomBadge(roomId, mode, playerCount);
  },
  onTeleportFinish: () => {
    if (!window.adminState?.isUnlocked) return;
    const finishSpawn = world.getFinishLineSpawn(10);
    carCtrl.teleportTo(finishSpawn);
    controls?.resetSteer();
    controls?.updateCamera(true, 0, carCtrl.state);

    if (raceLapState.active && !raceLapState.finished) {
      raceLapState.prevU = finishSpawn.u;
      raceLapState.totalProgress = Math.max(
        0,
        raceLapState.targetProgress - 10 / world.curveLength
      );
    }

    if (network.isConnected()) {
      const car = carCtrl.car;
      const netState = carCtrl.getNetworkState();
      network.sendPlayerState(
        {
          x: car.position.x,
          y: car.position.y,
          z: car.position.z,
          qx: car.quaternion.x,
          qy: car.quaternion.y,
          qz: car.quaternion.z,
          qw: car.quaternion.w,
          gear: netState.gear,
          speed: netState.speed
        },
        true
      );
    }
    showToast('🏁 Đã dịch chuyển tới trước vạch đích!', 'host');
  }
});

// ---------- Phần tử HUD ----------
const speedEl = document.getElementById('speed');
const surfaceEl = document.getElementById('surface');
const gearBoxEl = document.getElementById('gear-box');
const rpmValEl = document.getElementById('rpm-val');
const rpmFillEl = document.getElementById('rpm-bar-fill');
const steerNeedleEl = document.getElementById('steer-needle');

function updateHUD(hud) {
  speedEl.textContent = hud.speedKmh;
  surfaceEl.textContent = hud.surfaceText;
  surfaceEl.className = hud.surfaceWarn ? 'warn' : '';
  gearBoxEl.textContent = hud.gearLabel;
  gearBoxEl.className = hud.gear === -1 ? 'rev' : hud.gear === 0 ? 'neu' : '';
  rpmValEl.textContent = hud.rpmInt;
  rpmValEl.classList.toggle('redline', hud.rpmInt >= 7750);
  rpmFillEl.style.width = (((hud.rpmInt - 1000) / 7000) * 100).toFixed(1) + '%';
  steerNeedleEl.style.left = (50 + hud.steerNorm * 46).toFixed(2) + '%';
  steerNeedleEl.classList.toggle('maxed', Math.abs(hud.steerNorm) >= 0.88);
}

function resetInGameState() {
  garage?.close();
  controls?.exitToMenu();
  carCtrl.resetCar(0);
  resetRaceLapState();
  audio.stopDrivingSounds();
  updateRoomBadge('', '', 0);
  updateHUD({
    speedKmh: 0,
    surfaceText: 'Đất phẳng',
    surfaceWarn: false,
    gearLabel: '1',
    gear: 1,
    rpmInt: 1000,
    steerNorm: 0
  });
  clearToasts();
}

function performLeaveRoom(showMenuAfter = true) {
  network.leaveRoom();
  resetInGameState();
  if (showMenuAfter) {
    loginUI.show();
  }
}

// Đăng ký loginUI trước createControls để chặn phím lái xe khi Login/Lobby/Countdown mở
loginUI = createLoginUI({
  onSubmit: ({ action, name, roomId, mode }) => {
    audio.unlock();
    const carConfig = getSavedCarConfig(carCtrl);
    loginUI.setLoading(true);
    network.connectAndJoin({ action, name, roomId, mode, carConfig });
  },
  onStartRace: () => {
    audio.unlock();
    network.startRace();
  },
  onLeaveRoom: () => {
    performLeaveRoom(false);
  }
});

if (leaveRoomBtn) {
  leaveRoomBtn.addEventListener('mousedown', (e) => e.stopPropagation());
  leaveRoomBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    audio.unlock();
    performLeaveRoom(true);
  });
}

// ---------- Điều khiển & Garage ----------
controls = createControls({
  canvas: renderer.domElement,
  camera,
  getCar: () => carCtrl.car,
  getSurfaceInfo: world.getSurfaceInfo,
  onResetCar: () => {
    if (loginUI.isControlLocked()) return;
    const info = world.getClosestRoadInfo(carCtrl.car.position.x, carCtrl.car.position.z);
    carCtrl.resetCar(info.u);
    controls.resetSteer();
    controls.updateCamera(true, 0, carCtrl.state);
  },
  onShiftUp: () => {
    if (!loginUI.isControlLocked()) carCtrl.shiftUp();
  },
  onShiftDown: () => {
    if (!loginUI.isControlLocked()) carCtrl.shiftDown();
  },
  onResume: () => clock.getDelta()
});

let orbitAngle = 0.75;
const orbitLookTarget = new THREE.Vector3();

garage = createGarage({
  carCtrl,
  onOpenChange: (opened) => {
    clock.getDelta();
    if (opened) {
      orbitAngle = carCtrl.car.rotation.y + 0.75;
      audio.stopDrivingSounds();
    } else {
      controls.updateCamera(true, 0, carCtrl.state);
      if (network.isConnected()) {
        network.sendCarConfig(getSavedCarConfig(carCtrl));
      }
    }
  }
});

// ---------- Game Loop ----------
controls.updateCamera(true, 0, carCtrl.state);

function updateOrbitCamera(dt, speed = 0.48) {
  orbitAngle += dt * speed;
  const carPos = carCtrl.car.position;
  const camX = carPos.x + Math.sin(orbitAngle) * 5.6;
  const camZ = carPos.z + Math.cos(orbitAngle) * 5.6;
  const groundMinY = world.getSurfaceInfo(camX, camZ).y + 0.9;
  const camY = Math.max(groundMinY, carPos.y + 1.85);
  camera.position.lerp(new THREE.Vector3(camX, camY, camZ), 1 - Math.exp(-dt * 8));
  orbitLookTarget.set(carPos.x, carPos.y + 0.85, carPos.z);
  camera.lookAt(orbitLookTarget);

  sun.position.set(carPos.x + 40, carPos.y + 60, carPos.z + 25);
  sun.target.position.copy(carPos);
}

function loop() {
  requestAnimationFrame(loop);
  const rawDt = clock.getDelta();
  const dt = Math.min(rawDt, 0.05);

  if (loginUI.isOpen() || loginUI.isLobbyOpen()) {
    updateOrbitCamera(dt, 0.25);
    audio.stopDrivingSounds();
  } else if (loginUI.isControlLocked()) {
    // Đang đếm ngược 3 - 2 - 1 ở Grid Start: tiếng nổ máy chờ (idle)
    controls.updateCamera(false, dt, carCtrl.state);
    sun.position.set(
      carCtrl.car.position.x + 40,
      carCtrl.car.position.y + 60,
      carCtrl.car.position.z + 25
    );
    sun.target.position.copy(carCtrl.car.position);
    audio.updateEngine({ rpm: 1000, speedKmh: 0, throttle: 0, active: true });
    audio.updateScreech({ active: false });
  } else if (garage.isOpen() || controls.isPaused()) {
    if (garage.isOpen()) {
      updateOrbitCamera(dt, 0.48);
    }
    audio.stopDrivingSounds();
  } else {
    const hud = carCtrl.update(dt, controls);
    const inputs = controls.getInputs();

    controls.updateCamera(false, dt, carCtrl.state);
    sun.position.set(
      carCtrl.car.position.x + 40,
      carCtrl.car.position.y + 60,
      carCtrl.car.position.z + 25
    );
    sun.target.position.copy(carCtrl.car.position);

    updateHUD(hud);

    // Cập nhật âm thanh Động cơ & Rít lốp
    audio.updateEngine({
      rpm: hud.rpmInt,
      speedKmh: hud.speedKmh,
      throttle: inputs.throttle,
      active: true
    });
    audio.updateScreech({
      speedKmh: hud.speedKmh,
      isDrifting: hud.surfaceText === 'Trượt (Drift)',
      isBraking: inputs.brakeInput > 0 || inputs.handbrake,
      steerNorm: hud.steerNorm,
      surfaceText: hud.surfaceText,
      active: true
    });

    // Kiểm tra qua vạch đích ở chế độ RACE
    if (raceLapState.active && !raceLapState.finished) {
      const roadInfo = world.getClosestRoadInfo(carCtrl.car.position.x, carCtrl.car.position.z);
      const step = ((roadInfo.u - raceLapState.prevU + 1.5) % 1) - 0.5;
      raceLapState.totalProgress += step;
      raceLapState.prevU = roadInfo.u;

      if (raceLapState.totalProgress >= raceLapState.targetProgress) {
        raceLapState.finished = true;
        audio.playFinishBell();
        showToast('🏁 Bạn đã hoàn thành vòng đua!', 'host');
      }
    }

    if (network.isConnected()) {
      const car = carCtrl.car;
      const netState = carCtrl.getNetworkState();
      network.sendPlayerState({
        x: car.position.x,
        y: car.position.y,
        z: car.position.z,
        qx: car.quaternion.x,
        qy: car.quaternion.y,
        qz: car.quaternion.z,
        qw: car.quaternion.w,
        gear: netState.gear,
        speed: netState.speed
      });
    }
  }

  // Luôn nội suy mượt xe đối thủ
  network.update(dt);
  renderer.render(scene, camera);
}

loop();

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});
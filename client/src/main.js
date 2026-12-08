import './styles/style.css';
import * as THREE from 'three';
import { createWorld } from './world.js';
import { createCar } from './car.js';
import { createControls } from './controls.js';
import { createGarage } from './garage.js';
import { createNetwork } from './network.js';
import { createLoginUI } from './ui/loginUI.js';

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

// ---------- Khởi tạo Thế giới & Xe ----------
const world = createWorld(scene);
const carCtrl = createCar(scene, world);
const clock = new THREE.Clock();

const roomBadgeEl = document.getElementById('room-badge');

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

function placeCarAtGridSlot(slotIndex) {
  const spawn = world.getGridSpawn(slotIndex);
  carCtrl.resetCar(spawn.u);
  carCtrl.car.position.set(spawn.x, spawn.y, spawn.z);
  carCtrl.car.rotation.set(spawn.pitch, spawn.yaw, 0);
  controls?.resetSteer();
  controls?.updateCamera(true, 0, carCtrl.state);
}

// ---------- Khởi tạo Mạng Multiplayer & Giao diện Login/Lobby ----------
let controls = null;
let loginUI = null;

const network = createNetwork({
  scene,
  world,
  onRoomJoined: ({ roomId, mode, status, hostId, myId, players, playerCount }) => {
    updateRoomBadge(roomId, mode, playerCount);

    if (mode === 'RACE' && status === 'WAITING') {
      // Vào màn hình Phòng chờ Lobby và giữ khóa xe
      carCtrl.resetCar(0);
      loginUI.showLobby({ roomId, hostId, myId, players });
    } else {
      // Chế độ CHẠY TỰ DO: vào thẳng đường đèo & mở khóa xe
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
  onRaceStarting: ({ mySlot, countdownSec }) => {
    loginUI.hideLobby();
    placeCarAtGridSlot(mySlot);

    // Gửi ngay vị trí Grid Start lên Server để các xe thấy nhau trước vạch xuất phát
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

    loginUI.startCountdown(countdownSec, () => {
      clock.getDelta();
    });
  },
  onJoinError: (message) => {
    updateRoomBadge('', '', 0);
    loginUI.show(message);
  },
  onRoomCountChange: ({ roomId, mode, playerCount }) => {
    updateRoomBadge(roomId, mode, playerCount);
  }
});

// Đăng ký loginUI trước createControls để chặn phím lái xe khi Login/Lobby/Countdown mở
loginUI = createLoginUI({
  onSubmit: ({ action, name, roomId, mode }) => {
    const carConfig = getSavedCarConfig(carCtrl);
    loginUI.setLoading(true);
    network.connectAndJoin({ action, name, roomId, mode, carConfig });
  },
  onStartRace: () => {
    network.startRace();
  },
  onLeaveRoom: () => {
    network.leaveRoom();
    updateRoomBadge('', '', 0);
  }
});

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

const garage = createGarage({
  carCtrl,
  onOpenChange: (opened) => {
    clock.getDelta();
    if (opened) {
      orbitAngle = carCtrl.car.rotation.y + 0.75;
    } else {
      controls.updateCamera(true, 0, carCtrl.state);
      if (network.isConnected()) {
        network.sendCarConfig(getSavedCarConfig(carCtrl));
      }
    }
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
    // Đang ở màn Login hoặc Phòng chờ Lobby: xoay camera ngắm xe
    updateOrbitCamera(dt, 0.25);
  } else if (loginUI.isControlLocked()) {
    // Đang đếm ngược 3 - 2 - 1 ở Grid Start: khóa vật lý xe, giữ camera sau đuôi xe
    controls.updateCamera(false, dt, carCtrl.state);
    sun.position.set(
      carCtrl.car.position.x + 40,
      carCtrl.car.position.y + 60,
      carCtrl.car.position.z + 25
    );
    sun.target.position.copy(carCtrl.car.position);
  } else if (garage.isOpen()) {
    updateOrbitCamera(dt, 0.48);
  } else if (!controls.isPaused()) {
    const hud = carCtrl.update(dt, controls);

    controls.updateCamera(false, dt, carCtrl.state);

    sun.position.set(
      carCtrl.car.position.x + 40,
      carCtrl.car.position.y + 60,
      carCtrl.car.position.z + 25
    );
    sun.target.position.copy(carCtrl.car.position);

    updateHUD(hud);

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
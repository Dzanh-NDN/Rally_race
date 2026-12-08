import * as THREE from 'three';

export const MAX_STEER_RANGE = 250;
const DEADZONE = 0.03;
const CAM_NAMES = ['Đuôi xe', 'Nắp capo', 'Buồng lái'];

export function createControls({
  canvas,
  camera,
  getCar,
  getSurfaceInfo,
  onResetCar,
  onShiftUp,
  onShiftDown,
  onResume
}) {
  let controlMode = 'mouse'; // 'mouse' | 'keyboard'
  let transmissionMode = 'manual'; // 'auto' | 'manual'
  let steerSensitivity = 1.0;
  let isSettingsOpen = false;
  let ignoreNextUnlock = false;
  let steerOffset = 0; // [-250, +250]
  let lastSteerTime = performance.now();

  let mouseLeft = false;
  let mouseRight = false;
  const keys = {};

  let camMode = 0;
  let camBlend = 1;
  const camTarget = new THREE.Vector3();
  const tmpPos = new THREE.Vector3();
  const tmpLook = new THREE.Vector3();
  const UP = new THREE.Vector3(0, 1, 0);

  const lockBadge = document.getElementById('lock-badge');
  const steerHintEl = document.getElementById('steer-hint');
  const transHintEl = document.getElementById('trans-hint');
  const settingsBtn = document.getElementById('settings-btn');
  const settingsOverlay = document.getElementById('settings-overlay');
  const resumeBtn = document.getElementById('resume-btn');
  const sensSlider = document.getElementById('sens-slider');
  const sensValEl = document.getElementById('sens-val');
  const cardMouse = document.getElementById('card-mouse');
  const cardKeyboard = document.getElementById('card-keyboard');
  const cardTransAuto = document.getElementById('card-trans-auto');
  const cardTransManual = document.getElementById('card-trans-manual');
  const camNameEl = document.getElementById('cam-name');

  function isMenuOrLobbyOpen() {
    return (
      document.body.classList.contains('login-open') ||
      document.body.classList.contains('lobby-open')
    );
  }

  function syncControlUI() {
    const isMouse = controlMode === 'mouse';
    cardMouse.classList.toggle('active', isMouse);
    cardKeyboard.classList.toggle('active', !isMouse);
    const ctrlRadio = document.querySelector(`input[name="ctrlMode"][value="${controlMode}"]`);
    if (ctrlRadio) ctrlRadio.checked = true;

    const isAuto = transmissionMode === 'auto';
    cardTransAuto.classList.toggle('active', isAuto);
    cardTransManual.classList.toggle('active', !isAuto);
    const transRadio = document.querySelector(`input[name="transMode"][value="${transmissionMode}"]`);
    if (transRadio) transRadio.checked = true;

    if (isMouse) {
      const locked = document.pointerLockElement === canvas;
      lockBadge.textContent = locked ? 'ĐÃ KHÓA CHUỘT (ESC mở Cài đặt)' : 'CLICK MÀN HÌNH ĐỂ KHÓA CHUỘT';
      lockBadge.className = locked ? 'locked' : '';
      steerHintEl.innerHTML = '<b>Chuột</b>: Vô lăng · <b>C</b>: Trả tâm · <b>W / Chuột trái</b>: Ga · <b>S / Chuột phải</b>: Phanh / Lùi (số R)';
    } else {
      lockBadge.textContent = 'CHẾ ĐỘ BÀN PHÍM THÔNG MINH';
      lockBadge.className = 'kb';
      steerHintEl.innerHTML = '<b>A / D hoặc ← / →</b>: Đánh lái mượt · <b>W / ↑</b>: Ga · <b>S / ↓</b>: Phanh / Lùi (số R)';
    }

    if (transHintEl) {
      transHintEl.innerHTML = isAuto
        ? '<b>Hộp số</b>: Tự động (W tiến / S phanh &amp; lùi)'
        : '<b>Shift / E</b>: Lên số · <b>Ctrl / Q</b>: Xuống số';
    }
  }

  function openSettings() {
    if (isSettingsOpen || isMenuOrLobbyOpen()) return;
    isSettingsOpen = true;
    settingsOverlay.classList.add('open');
    for (const k in keys) keys[k] = false;
    mouseLeft = false;
    mouseRight = false;
    if (document.pointerLockElement === canvas && document.exitPointerLock) {
      ignoreNextUnlock = true;
      document.exitPointerLock();
    }
  }

  function closeSettings(lockIfMouse = false) {
    const isOverlayOpen = settingsOverlay.classList.contains('open');
    if (!isSettingsOpen && !isOverlayOpen) return;
    isSettingsOpen = false;
    settingsOverlay.classList.remove('open');
    if (onResume) onResume();
    if (
      lockIfMouse &&
      !isMenuOrLobbyOpen() &&
      controlMode === 'mouse' &&
      document.pointerLockElement !== canvas &&
      canvas.requestPointerLock
    ) {
      try {
        canvas.requestPointerLock();
      } catch (_) {}
    }
  }

  function exitToMenu() {
    isSettingsOpen = false;
    settingsOverlay.classList.remove('open');
    for (const k in keys) keys[k] = false;
    mouseLeft = false;
    mouseRight = false;
    steerOffset = 0;
    if (document.pointerLockElement === canvas && document.exitPointerLock) {
      ignoreNextUnlock = true;
      document.exitPointerLock();
    }
    syncControlUI();
  }

  function cycleCameraMode() {
    camMode = (camMode + 1) % 3;
    camBlend = 0;
    camNameEl.textContent = CAM_NAMES[camMode];
  }

  settingsBtn.addEventListener('click', () => {
    if (isSettingsOpen) closeSettings(false);
    else openSettings();
  });
  resumeBtn.addEventListener('click', () => closeSettings(true));
  settingsOverlay.addEventListener('click', (e) => {
    if (e.target === settingsOverlay && !isMenuOrLobbyOpen()) {
      closeSettings(false);
    }
  });

  document.querySelectorAll('input[name="ctrlMode"]').forEach((radio) => {
    radio.addEventListener('change', (e) => {
      controlMode = e.target.value;
      steerOffset = 0;
      if (controlMode === 'keyboard' && document.pointerLockElement === canvas && document.exitPointerLock) {
        ignoreNextUnlock = true;
        document.exitPointerLock();
      }
      syncControlUI();
    });
  });

  document.querySelectorAll('input[name="transMode"]').forEach((radio) => {
    radio.addEventListener('change', (e) => {
      transmissionMode = e.target.value;
      syncControlUI();
    });
  });

  sensSlider.addEventListener('input', (e) => {
    steerSensitivity = parseFloat(e.target.value);
    sensValEl.textContent = steerSensitivity.toFixed(2) + 'x';
  });

  canvas.addEventListener('click', () => {
    if (isSettingsOpen || isMenuOrLobbyOpen()) return;
    if (controlMode === 'mouse' && document.pointerLockElement !== canvas && canvas.requestPointerLock) {
      canvas.requestPointerLock();
    }
  });

  document.addEventListener('pointerlockchange', () => {
    const locked = document.pointerLockElement === canvas;
    if (!locked) {
      mouseLeft = false;
      mouseRight = false;
      if (ignoreNextUnlock) {
        ignoreNextUnlock = false;
      } else if (controlMode === 'mouse' && !isSettingsOpen && !isMenuOrLobbyOpen()) {
        openSettings();
      }
    }
    syncControlUI();
  });

  document.addEventListener('mousemove', (e) => {
    if (isSettingsOpen || isMenuOrLobbyOpen() || controlMode !== 'mouse') return;
    if (document.pointerLockElement !== canvas) return;
    if (e.movementX !== 0) {
      steerOffset = THREE.MathUtils.clamp(
        steerOffset + e.movementX * steerSensitivity,
        -MAX_STEER_RANGE,
        MAX_STEER_RANGE
      );
      lastSteerTime = performance.now();
    }
  });

  window.addEventListener('mousedown', (e) => {
    if (isSettingsOpen || isMenuOrLobbyOpen() || controlMode !== 'mouse') return;
    if (document.pointerLockElement !== canvas) return;
    if (e.button === 0) mouseLeft = true;
    if (e.button === 2) mouseRight = true;
  });

  window.addEventListener('mouseup', (e) => {
    if (e.button === 0) mouseLeft = false;
    if (e.button === 2) mouseRight = false;
  });

  window.addEventListener('contextmenu', (e) => e.preventDefault());

  window.addEventListener('keydown', (e) => {
    if (isMenuOrLobbyOpen()) return;
    const isDrivingKey = [
      'Space', 'ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight',
      'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
      'KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyE', 'KeyQ', 'KeyR', 'KeyV', 'KeyC'
    ].includes(e.code);
    if (isDrivingKey && (!e.metaKey)) {
      if (
        ['Space', 'ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code) ||
        e.ctrlKey
      ) {
        e.preventDefault();
      }
    }
    if (e.code === 'Escape' && !e.repeat) {
      if (isSettingsOpen) closeSettings(false);
      else openSettings();
      return;
    }
    if (isSettingsOpen) return;
    keys[e.code] = true;
    if (e.repeat) return;

    if (e.code === 'KeyC') {
      steerOffset = 0;
    } else if (e.code === 'ShiftLeft' || e.code === 'ShiftRight' || e.code === 'KeyE') {
      if (transmissionMode === 'manual' && onShiftUp) onShiftUp();
    } else if (e.code === 'ControlLeft' || e.code === 'ControlRight' || e.code === 'KeyQ') {
      if (transmissionMode === 'manual' && onShiftDown) onShiftDown();
    } else if (e.code === 'KeyV') {
      cycleCameraMode();
    } else if (e.code === 'KeyR') {
      if (onResetCar) onResetCar();
    }
  });

  window.addEventListener('keyup', (e) => {
    keys[e.code] = false;
  });

  syncControlUI();

  function getInputs() {
    const throttle =
      keys['KeyW'] ||
      (controlMode === 'keyboard' && keys['ArrowUp']) ||
      (controlMode === 'mouse' && mouseLeft)
        ? 1
        : 0;
    const brakeInput =
      keys['KeyS'] ||
      (controlMode === 'keyboard' && keys['ArrowDown']) ||
      (controlMode === 'mouse' && mouseRight)
        ? 1
        : 0;
    const handbrake = !!keys['Space'];
    return { throttle, brakeInput, handbrake };
  }

  function updateSteer(dt, vx, vz, isDrifting) {
    const now = performance.now();
    if (controlMode === 'mouse') {
      if (now - lastSteerTime > 200 && Math.abs(steerOffset) > 0.01) {
        const speedMag = Math.hypot(vx, vz);
        let returnSpeed = speedMag * 12.5;
        if (isDrifting) returnSpeed *= 0.5;
        const drop = Math.min(Math.abs(steerOffset), returnSpeed * dt);
        steerOffset -= Math.sign(steerOffset) * drop;
      }
    } else {
      const kbRight = keys['KeyD'] || keys['ArrowRight'];
      const kbLeft = keys['KeyA'] || keys['ArrowLeft'];
      const kbInput = (kbRight ? 1 : 0) - (kbLeft ? 1 : 0);
      const rampRate = (MAX_STEER_RANGE / 0.25) * steerSensitivity;

      if (kbInput !== 0) {
        const counterBoost = kbInput * steerOffset < 0 ? 1.35 : 1.0;
        steerOffset = THREE.MathUtils.clamp(
          steerOffset + kbInput * rampRate * counterBoost * dt,
          -MAX_STEER_RANGE,
          MAX_STEER_RANGE
        );
      } else if (Math.abs(steerOffset) > 0.01) {
        const returnRate = (MAX_STEER_RANGE / 0.24) * steerSensitivity * (isDrifting ? 0.65 : 1.0);
        const drop = Math.min(Math.abs(steerOffset), returnRate * dt);
        steerOffset -= Math.sign(steerOffset) * drop;
      }
    }
  }

  function getNormalizedSteer() {
    const raw = steerOffset / MAX_STEER_RANGE;
    if (controlMode === 'keyboard') return raw;
    if (Math.abs(raw) < DEADZONE) return 0;
    return Math.sign(raw) * ((Math.abs(raw) - DEADZONE) / (1 - DEADZONE));
  }

  function updateCamera(snap, dt, carState) {
    const car = getCar();
    car.updateMatrixWorld();

    if (camMode === 0) {
      const offset = new THREE.Vector3(0, 4.2, -9.8).applyAxisAngle(UP, car.rotation.y);
      tmpPos.copy(car.position).add(offset);
      tmpPos.y += Math.sin(car.rotation.x) * 3.2;
      const minY = getSurfaceInfo(tmpPos.x, tmpPos.z).y + 1.6;
      if (tmpPos.y < minY) tmpPos.y = minY;
      tmpLook.copy(car.position).add(new THREE.Vector3(0, 1.35, 0));
    } else if (camMode === 1) {
      tmpPos.set(0, 1.28, 1.15).applyMatrix4(car.matrixWorld);
      tmpLook.set(0, 1.12, 16.0).applyMatrix4(car.matrixWorld);
    } else {
      tmpPos.set(0, 1.36, -0.26).applyMatrix4(car.matrixWorld);
      tmpLook.set(0, 1.16, 12.0).applyMatrix4(car.matrixWorld);
    }

    if (snap) {
      camera.position.copy(tmpPos);
      camTarget.copy(tmpLook);
      camBlend = 1;
    } else if (camMode === 0) {
      camera.position.lerp(tmpPos, 1 - Math.exp(-dt * 6.5));
      camTarget.lerp(tmpLook, 1 - Math.exp(-dt * 10));
      camBlend = Math.min(1, camBlend + dt * 3);
    } else {
      if (camBlend < 1) {
        camBlend = Math.min(1, camBlend + dt * 3.8);
        const alpha = 1 - Math.exp(-dt * 12);
        camera.position.lerp(tmpPos, alpha);
        camTarget.lerp(tmpLook, alpha);
        if (camera.position.distanceTo(tmpPos) < 0.05) camBlend = 1;
      } else {
        camera.position.copy(tmpPos);
        camTarget.copy(tmpLook);
      }
    }

    // Rung lắc camera khi va chạm cứng
    if (carState && carState.crashShake > 0.005) {
      const amp = carState.crashShake * (camMode === 0 ? 0.34 : 0.16);
      camera.position.x += (Math.random() - 0.5) * amp;
      camera.position.y += (Math.random() - 0.5) * amp;
      camera.position.z += (Math.random() - 0.5) * amp;
      carState.crashShake *= Math.exp(-dt * 11);
    } else if (carState) {
      carState.crashShake = 0;
    }

    camera.lookAt(camTarget);
  }

  return {
    getInputs,
    updateSteer,
    getNormalizedSteer,
    getSteerOffset: () => steerOffset,
    getTransmissionMode: () => transmissionMode,
    resetSteer: () => {
      steerOffset = 0;
    },
    exitToMenu,
    updateCamera,
    isPaused: () => isSettingsOpen
  };
}
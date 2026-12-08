import '../styles/login.css';

const STORAGE_NAME_KEY = 'rally_player_name';
const MAX_NAME_LENGTH = 15;

function sanitizePlayerName(rawName) {
  const cleaned = String(rawName || '')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, MAX_NAME_LENGTH)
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

export function createLoginUI({ onSubmit, onStartRace, onLeaveRoom }) {
  // Login elements
  const overlayEl = document.getElementById('login-overlay');
  const formEl = document.getElementById('login-form');
  const nameInput = document.getElementById('login-name');
  const roomInput = document.getElementById('login-room');
  const roomLabel = document.getElementById('login-room-label');
  const roomHint = document.getElementById('login-room-hint');
  const tabJoinBtn = document.getElementById('tab-join');
  const tabCreateBtn = document.getElementById('tab-create');
  const modeWrap = document.getElementById('mode-select-wrap');
  const modeCardFree = document.getElementById('mode-card-freeroam');
  const modeCardRace = document.getElementById('mode-card-race');
  const modeRadios = document.querySelectorAll('input[name="roomMode"]');
  const errorEl = document.getElementById('login-error');
  const submitBtn = document.getElementById('login-submit-btn');

  // Lobby elements
  const lobbyOverlayEl = document.getElementById('lobby-overlay');
  const lobbyRoomCodeEl = document.getElementById('lobby-room-code');
  const lobbyCopyBtn = document.getElementById('lobby-copy-btn');
  const lobbyCountEl = document.getElementById('lobby-count');
  const lobbyListEl = document.getElementById('lobby-player-list');
  const lobbyStatusEl = document.getElementById('lobby-status-msg');
  const lobbyStartBtn = document.getElementById('lobby-start-btn');
  const lobbyLeaveBtn = document.getElementById('lobby-leave-btn');

  // Countdown elements
  const countdownOverlayEl = document.getElementById('countdown-overlay');
  const countdownTextEl = document.getElementById('countdown-text');

  // Outer menu Settings elements
  const loginSettingsBtn = document.getElementById('login-settings-btn');
  const settingsOverlayEl = document.getElementById('settings-overlay');
  const settingsResumeBtn = document.getElementById('resume-btn');

  let loginOpen = true;
  let lobbyOpen = false;
  let countdownActive = false;
  let actionType = 'join'; // 'join' | 'create'
  let selectedMode = 'FREE_ROAM';
  let countdownTimer = null;
  let copyTimer = null;

  // Tự động điền tên cũ từ localStorage nếu có
  const savedName = localStorage.getItem(STORAGE_NAME_KEY);
  if (savedName) {
    nameInput.value = savedName.slice(0, MAX_NAME_LENGTH);
  }

  function setActionType(nextAction) {
    actionType = nextAction === 'create' ? 'create' : 'join';
    const isCreate = actionType === 'create';

    tabJoinBtn.classList.toggle('active', !isCreate);
    tabCreateBtn.classList.toggle('active', isCreate);
    modeWrap.style.display = isCreate ? 'block' : 'none';

    if (isCreate) {
      roomLabel.innerHTML = 'Mã phòng tự đặt <span class="opt-tag">(Không bắt buộc)</span>';
      roomInput.placeholder = 'Để trống để tạo mã ngẫu nhiên (VD: RALLY-XXXX)';
      roomHint.textContent = 'Chia sẻ mã phòng này cho bạn bè để cùng tham gia.';
      submitBtn.textContent = 'TẠO PHÒNG & VÀO';
    } else {
      roomLabel.innerHTML = 'Mã phòng <span class="opt-tag">(Không bắt buộc)</span>';
      roomInput.placeholder = 'Để trống để ghép phòng ngẫu nhiên';
      roomHint.textContent = 'Tự động nhận diện chế độ của phòng khi nhập mã.';
      submitBtn.textContent = 'VÀO ĐƯỜNG ĐUA';
    }
    showError('');
  }

  tabJoinBtn.addEventListener('click', () => setActionType('join'));
  tabCreateBtn.addEventListener('click', () => setActionType('create'));

  modeRadios.forEach((radio) => {
    radio.addEventListener('change', () => {
      if (!radio.checked) return;
      selectedMode = radio.value;
      modeCardFree.classList.toggle('active', selectedMode === 'FREE_ROAM');
      modeCardRace.classList.toggle('active', selectedMode === 'RACE');
    });
  });

  function showError(message) {
    if (!message) {
      errorEl.textContent = '';
      errorEl.classList.remove('visible');
      return;
    }
    errorEl.textContent = message;
    errorEl.classList.add('visible');
  }

  function setLoading(loading) {
    submitBtn.disabled = loading;
    if (loading) {
      submitBtn.textContent = actionType === 'create' ? 'ĐANG TẠO PHÒNG...' : 'ĐANG VÀO PHÒNG...';
    } else {
      submitBtn.textContent = actionType === 'create' ? 'TẠO PHÒNG & VÀO' : 'VÀO ĐƯỜNG ĐUA';
    }
  }

  function openMenuSettings() {
    if (!loginOpen || !settingsOverlayEl) return;
    settingsOverlayEl.classList.add('open');
  }

  function closeMenuSettings() {
    if (!settingsOverlayEl) return;
    settingsOverlayEl.classList.remove('open');
  }

  function showLogin(errorMessage = '') {
    hideLobby();
    stopCountdown();
    closeMenuSettings();
    loginOpen = true;
    document.body.classList.add('login-open');
    overlayEl.classList.add('open');
    if (document.pointerLockElement) {
      document.exitPointerLock();
    }
    setLoading(false);
    showError(errorMessage);
    setTimeout(() => nameInput.focus(), 30);
  }

  function hideLogin() {
    closeMenuSettings();
    loginOpen = false;
    document.body.classList.remove('login-open');
    overlayEl.classList.remove('open');
    setLoading(false);
    showError('');
  }

  function showLobby({ roomId, hostId, myId, players }) {
    hideLogin();
    stopCountdown();
    lobbyOpen = true;
    document.body.classList.add('lobby-open');
    lobbyOverlayEl.classList.add('open');
    if (document.pointerLockElement) {
      document.exitPointerLock();
    }
    updateLobby({ roomId, hostId, myId, players });
  }

  function updateLobby({ roomId, hostId, myId, players }) {
    if (!lobbyOpen) return;
    lobbyRoomCodeEl.textContent = roomId || '------';

    const list = Object.values(players || {});
    lobbyCountEl.textContent = `${list.length}/5`;
    lobbyListEl.innerHTML = '';

    let hostName = 'Chủ phòng';
    list.forEach((p, idx) => {
      const isHost = p.id === hostId;
      const isMe = p.id === myId;
      if (isHost) hostName = p.name || hostName;

      const li = document.createElement('li');
      li.className = `lobby-player-item${isMe ? ' me' : ''}`;

      const left = document.createElement('div');
      left.className = 'lobby-player-left';

      const dot = document.createElement('span');
      dot.className = 'lobby-car-dot';
      dot.style.background = p.carConfig?.color || '#d62828';

      const nameSpan = document.createElement('span');
      nameSpan.textContent = `${idx + 1}. ${p.name || 'Racer'}`;

      left.append(dot, nameSpan);

      const badges = document.createElement('div');
      badges.className = 'lobby-badges';

      if (isHost) {
        const hostTag = document.createElement('span');
        hostTag.className = 'tag-host';
        hostTag.textContent = '[HOST]';
        badges.appendChild(hostTag);
      }
      if (isMe) {
        const meTag = document.createElement('span');
        meTag.className = 'tag-me';
        meTag.textContent = 'Bạn';
        badges.appendChild(meTag);
      }

      li.append(left, badges);
      lobbyListEl.appendChild(li);
    });

    const amHost = myId === hostId;
    lobbyStartBtn.disabled = !amHost;
    lobbyStatusEl.textContent = amHost
      ? 'Bạn là chủ phòng! Bấm "BẮT ĐẦU ĐUA" khi mọi người đã sẵn sàng.'
      : `Đang chờ chủ phòng (${hostName}) bấm bắt đầu cuộc đua...`;
  }

  function hideLobby() {
    lobbyOpen = false;
    document.body.classList.remove('lobby-open');
    lobbyOverlayEl.classList.remove('open');
  }

  function stopCountdown() {
    if (countdownTimer) {
      clearTimeout(countdownTimer);
      countdownTimer = null;
    }
    countdownActive = false;
    countdownOverlayEl.classList.remove('open');
    countdownTextEl.classList.remove('go');
  }

  function startCountdown(seconds = 3, onComplete) {
    stopCountdown();
    countdownActive = true;
    countdownOverlayEl.classList.add('open');

    let remain = Math.max(1, Math.round(seconds));

    function renderStep(text, isGo) {
      countdownTextEl.classList.toggle('go', !!isGo);
      countdownTextEl.textContent = text;
      // Kích hoạt lại animation mỗi nhịp đếm
      countdownTextEl.style.animation = 'none';
      void countdownTextEl.offsetWidth;
      countdownTextEl.style.animation = '';
    }

    function tick() {
      if (remain > 0) {
        renderStep(String(remain), false);
        remain -= 1;
        countdownTimer = setTimeout(tick, 1000);
      } else {
        renderStep('XUẤT PHÁT!', true);
        countdownActive = false;
        if (typeof onComplete === 'function') onComplete();
        countdownTimer = setTimeout(() => {
          countdownOverlayEl.classList.remove('open');
          countdownTextEl.classList.remove('go');
        }, 750);
      }
    }

    tick();
  }

  lobbyCopyBtn.addEventListener('click', async () => {
    const code = lobbyRoomCodeEl.textContent.trim();
    if (!code || code === '------') return;
    try {
      await navigator.clipboard.writeText(code);
      lobbyCopyBtn.textContent = 'Đã chép ✓';
    } catch {
      lobbyCopyBtn.textContent = code;
    }
    if (copyTimer) clearTimeout(copyTimer);
    copyTimer = setTimeout(() => {
      lobbyCopyBtn.textContent = 'Sao chép';
    }, 1600);
  });

  lobbyStartBtn.addEventListener('click', () => {
    if (!lobbyStartBtn.disabled && typeof onStartRace === 'function') {
      onStartRace();
    }
  });

  lobbyLeaveBtn.addEventListener('click', () => {
    if (typeof onLeaveRoom === 'function') {
      onLeaveRoom();
    }
    showLogin();
  });

  function isOpen() {
    return loginOpen;
  }

  function isLobbyOpen() {
    return lobbyOpen;
  }

  function isControlLocked() {
    return loginOpen || lobbyOpen || countdownActive;
  }

  // Khóa các phím điều khiển xe khi đang Login, Lobby hoặc Countdown 3-2-1
  function blockGameKeys(e) {
    if (!isControlLocked()) return;
    if (
      loginOpen &&
      e.type === 'keydown' &&
      e.code === 'Escape' &&
      !e.repeat &&
      settingsOverlayEl?.classList.contains('open')
    ) {
      e.preventDefault();
      closeMenuSettings();
    }
    e.stopPropagation();
    if (typeof e.stopImmediatePropagation === 'function') {
      e.stopImmediatePropagation();
    }
  }

  document.addEventListener('keydown', blockGameKeys);
  document.addEventListener('keyup', blockGameKeys);

  loginSettingsBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    openMenuSettings();
  });

  settingsResumeBtn?.addEventListener('click', () => {
    if (loginOpen) closeMenuSettings();
  });

  settingsOverlayEl?.addEventListener('mousedown', (e) => {
    if (loginOpen) e.stopPropagation();
  });

  settingsOverlayEl?.addEventListener('click', (e) => {
    if (loginOpen && e.target === settingsOverlayEl) {
      closeMenuSettings();
    }
  });

  overlayEl.addEventListener('mousedown', (e) => {
    if (loginOpen) e.stopPropagation();
  });
  lobbyOverlayEl.addEventListener('mousedown', (e) => {
    if (lobbyOpen) e.stopPropagation();
  });

  formEl.addEventListener('submit', (e) => {
    e.preventDefault();
    showError('');

    const name = sanitizePlayerName(nameInput.value);
    const roomId = sanitizeRoomId(roomInput.value);

    nameInput.value = name;
    roomInput.value = roomId;
    localStorage.setItem(STORAGE_NAME_KEY, name);

    if (typeof onSubmit === 'function') {
      onSubmit({
        action: actionType,
        name,
        roomId,
        mode: selectedMode
      });
    }
  });

  setActionType('join');
  setTimeout(() => {
    if (loginOpen) nameInput.focus();
  }, 50);

  return {
    isOpen,
    isLobbyOpen,
    isControlLocked,
    show: showLogin,
    hide: hideLogin,
    showLobby,
    updateLobby,
    hideLobby,
    startCountdown,
    stopCountdown,
    showError,
    setLoading
  };
}
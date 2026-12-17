import React, { useEffect, useState } from 'react';
import {
  Compass,
  Keyboard,
  LogOut,
  Maximize2,
  Minimize2,
  Monitor,
  RotateCcw,
  Sliders,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  ControlMode,
  GameSettings,
  GraphicsSettings,
  KeyAction,
  KeyBindings,
  PixelRatioOption,
  RenderDistanceOption,
  TransmissionMode,
} from '../../types/game.types';
import { formatKeyCode, GRAPHICS_PRESETS } from '../../services/storageService';

export type SettingsTab = 'general' | 'graphics' | 'keyboard';

const GRAPHICS_LEVEL_CARDS: Array<{
  key: 'low' | 'medium' | 'high';
  title: string;
  desc: string;
}> = [
  { key: 'low', title: 'Thấp (Low)', desc: '0.75x · Tắt bóng · 250m' },
  { key: 'medium', title: 'Trung bình', desc: '1.0x · Có bóng · 500m' },
  { key: 'high', title: 'Cao (High)', desc: 'Native · Đủ hiệu ứng · 1000m' },
];

const PIXEL_RATIO_OPTIONS: Array<{ value: PixelRatioOption; title: string; sub: string }> = [
  { value: 0.75, title: '0.75x', sub: 'Máy yếu' },
  { value: 1, title: '1.0x', sub: 'Chuẩn' },
  { value: 'native', title: 'Native', sub: 'Sắc nét' },
];

const RENDER_DISTANCE_OPTIONS: Array<{
  value: RenderDistanceOption;
  title: string;
  sub: string;
}> = [
  { value: 250, title: '250m', sub: 'Gần (Nhẹ GPU)' },
  { value: 500, title: '500m', sub: 'Cân bằng' },
  { value: 1000, title: '1000m', sub: 'Tầm xa tối đa' },
];

interface KeybindMeta {
  action: KeyAction;
  label: string;
}

const KEYBIND_LIST: KeybindMeta[] = [
  { action: 'throttle', label: 'Ga' },
  { action: 'brake', label: 'Phanh / Lùi' },
  { action: 'steerLeft', label: 'Rẽ trái' },
  { action: 'steerRight', label: 'Rẽ phải' },
  { action: 'shiftUp', label: 'Lên số' },
  { action: 'shiftDown', label: 'Xuống số' },
  { action: 'handbrake', label: 'Drift / Phanh tay' },
  { action: 'camera', label: 'Đổi góc nhìn Camera' },
  { action: 'resetCar', label: 'Cứu hộ xe' },
  { action: 'toggleHeadlights', label: 'Bật/Tắt Đèn (Toggle Headlights)' },
  { action: 'horn', label: 'Còi Xe (Horn)' },
];

const RESERVED_KEYS = new Set([
  'Tab',
  'MetaLeft',
  'MetaRight',
  'OSLeft',
  'OSRight',
  'ContextMenu',
]);

export interface SettingsModalProps {
  isOpen: boolean;
  isMobile?: boolean;
  isFullscreen?: boolean;
  canResetCar?: boolean;
  canLeaveRoom?: boolean;
  initialTab?: SettingsTab;
  settings: GameSettings;
  onChangeControlMode: (mode: ControlMode) => void;
  onChangeTransmissionMode: (mode: TransmissionMode) => void;
  onChangeSensitivity: (val: number) => void;
  onChangeVolume: (vol: number) => void;
  onToggleMute: () => void;
  onChangeKeyBindings: (bindings: KeyBindings) => void;
  onResetKeyBindings: () => void;
  onChangeGraphics: (partial: Partial<GraphicsSettings>) => void;
  onResetCar?: () => void;
  onLeaveRoom?: () => void;
  onToggleFullscreen?: () => void;
  onClose: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  isMobile = false,
  isFullscreen = false,
  canResetCar = false,
  canLeaveRoom = false,
  initialTab = 'general',
  settings,
  onChangeControlMode,
  onChangeTransmissionMode,
  onChangeSensitivity,
  onChangeVolume,
  onToggleMute,
  onChangeKeyBindings,
  onResetKeyBindings,
  onChangeGraphics,
  onResetCar,
  onLeaveRoom,
  onToggleFullscreen,
  onClose,
}) => {
  const [activeTab, setActiveTab] = useState<SettingsTab>(initialTab);
  const [listeningAction, setListeningAction] = useState<KeyAction | null>(null);
  const [conflictError, setConflictError] = useState<string>('');

  useEffect(() => {
    if (isOpen) {
      setActiveTab(isMobile && initialTab === 'keyboard' ? 'general' : initialTab);
    } else {
      setListeningAction(null);
      setConflictError('');
    }
  }, [isOpen, initialTab, isMobile]);

  useEffect(() => {
    if (!isOpen || !listeningAction) return;

    const handleCaptureKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (typeof e.stopImmediatePropagation === 'function') {
        e.stopImmediatePropagation();
      }

      const code = e.code;
      if (!code) return;

      if (code === 'Escape') {
        setListeningAction(null);
        setConflictError('');
        return;
      }

      if (RESERVED_KEYS.has(code)) {
        setConflictError(`Phím "${formatKeyCode(code)}" được dành riêng cho hệ thống.`);
        return;
      }

      const duplicate = KEYBIND_LIST.find(
        (item) => item.action !== listeningAction && settings.keyBindings[item.action] === code
      );

      if (duplicate) {
        setConflictError(
          `Phím "${formatKeyCode(code)}" đã được gán cho "${duplicate.label}". Vui lòng chọn phím khác.`
        );
        return;
      }

      onChangeKeyBindings({
        ...settings.keyBindings,
        [listeningAction]: code,
      });
      setListeningAction(null);
      setConflictError('');
    };

    window.addEventListener('keydown', handleCaptureKeyDown, true);
    return () => {
      window.removeEventListener('keydown', handleCaptureKeyDown, true);
    };
  }, [isOpen, listeningAction, settings.keyBindings, onChangeKeyBindings]);

  if (!isOpen) return null;

  const volPct = Math.round(settings.volume * 100);
  const isMuted = settings.muted || volPct === 0;

  const handleTabSwitch = (tab: SettingsTab) => {
    setActiveTab(tab);
    setListeningAction(null);
    setConflictError('');
  };

  const handleStartRebind = (e: React.MouseEvent<HTMLButtonElement>, action: KeyAction) => {
    e.currentTarget.blur();
    setConflictError('');
    setListeningAction((prev) => (prev === action ? null : action));
  };

  const handleResetDefaults = () => {
    setListeningAction(null);
    setConflictError('');
    onResetKeyBindings();
  };

  return (
    <div
      className="settings-overlay"
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          if (listeningAction) {
            setListeningAction(null);
            setConflictError('');
          } else {
            onClose();
          }
        }
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Cài đặt điều khiển và âm thanh"
    >
      <div className="settings-panel">
        <h2>
          <span>Cài đặt</span>
          {!isMobile && <span className="settings-esc-hint">Phím Esc</span>}
        </h2>

        <div className="settings-tabs" role="tablist" aria-label="Danh mục cài đặt">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'general'}
            className={`settings-tab ${activeTab === 'general' ? 'active' : ''}`}
            onClick={() => handleTabSwitch('general')}
          >
            <Sliders size={14} />
            <span>Điều khiển</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'graphics'}
            className={`settings-tab ${activeTab === 'graphics' ? 'active' : ''}`}
            onClick={() => handleTabSwitch('graphics')}
          >
            <Monitor size={14} />
            <span>Đồ họa</span>
          </button>
          {!isMobile && (
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'keyboard'}
              className={`settings-tab ${activeTab === 'keyboard' ? 'active' : ''}`}
              onClick={() => handleTabSwitch('keyboard')}
            >
              <Keyboard size={14} />
              <span>Keyboard</span>
            </button>
          )}
        </div>

        <div className="settings-body">
          {activeTab === 'general' ? (
            <>
              <div className="setting-section">
                <div className="setting-label">Chọn phong cách lái</div>

                <label className={`mode-card ${settings.controlMode === 'mouse' ? 'active' : ''}`}>
                  <div className="mode-title">
                    <input
                      type="radio"
                      name="ctrlMode"
                      value="mouse"
                      checked={settings.controlMode === 'mouse'}
                      onChange={() => onChangeControlMode('mouse')}
                    />
                    <span>
                      {isMobile
                        ? 'Chế độ 1: Vô lăng ảo + Bàn đạp'
                        : 'Chế độ 1: Vô lăng Chuột + Ga/Phanh'}
                    </span>
                  </div>
                  <div className="mode-desc">
                    {isMobile
                      ? 'Vuốt vô lăng ảo ở góc dưới bên trái để xoay lái mượt và tự trả tâm khi thả tay.'
                      : 'Click màn hình để khóa chuột, kéo chuột trái/phải để bẻ lái có tự trả tâm. Ga/Phanh bằng phím đã gán hoặc Chuột trái/phải.'}
                  </div>
                </label>

                <label
                  className={`mode-card ${settings.controlMode === 'keyboard' ? 'active' : ''}`}
                >
                  <div className="mode-title">
                    <input
                      type="radio"
                      name="ctrlMode"
                      value="keyboard"
                      checked={settings.controlMode === 'keyboard'}
                      onChange={() => onChangeControlMode('keyboard')}
                    />
                    <span>
                      {isMobile
                        ? 'Chế độ 2: Phím mũi tên Trái / Phải'
                        : 'Chế độ 2: Bàn phím thông minh'}
                    </span>
                  </div>
                  <div className="mode-desc">
                    {isMobile
                      ? 'Hiển thị 2 nút mũi tên Trái và Phải ở góc dưới bên trái, đánh lái tăng dần mượt và tự trả tâm khi thả.'
                      : 'Tự động mở khóa chuột. Giữ phím Rẽ trái/phải (hoặc Mũi tên) để đánh lái tăng dần mượt (~0.25s hết lái), tự trả về 0 khi nhả phím.'}
                  </div>
                </label>
              </div>

              <div className="setting-section">
                <div className="setting-label">Hộp số (Transmission)</div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <label
                    className={`mode-card ${settings.transmissionMode === 'auto' ? 'active' : ''}`}
                    style={{ flex: 1, marginBottom: 0, padding: '8px 10px' }}
                  >
                    <div className="mode-title" style={{ fontSize: 13, marginBottom: 2 }}>
                      <input
                        type="radio"
                        name="transMode"
                        value="auto"
                        checked={settings.transmissionMode === 'auto'}
                        onChange={() => onChangeTransmissionMode('auto')}
                      />
                      <span>Số Tự Động</span>
                    </div>
                    <div className="mode-desc" style={{ paddingLeft: 20, fontSize: 11 }}>
                      Tự động sang số tiến/lùi thông minh
                    </div>
                  </label>

                  <label
                    className={`mode-card ${settings.transmissionMode === 'manual' ? 'active' : ''}`}
                    style={{ flex: 1, marginBottom: 0, padding: '8px 10px' }}
                  >
                    <div className="mode-title" style={{ fontSize: 13, marginBottom: 2 }}>
                      <input
                        type="radio"
                        name="transMode"
                        value="manual"
                        checked={settings.transmissionMode === 'manual'}
                        onChange={() => onChangeTransmissionMode('manual')}
                      />
                      <span>Số Sàn (Manual)</span>
                    </div>
                    <div className="mode-desc" style={{ paddingLeft: 20, fontSize: 11 }}>
                      {isMobile
                        ? 'Sang số tay bằng nút + / - phía trên bàn đạp'
                        : 'Sang số tay bằng phím Lên/Xuống số'}
                    </div>
                  </label>
                </div>
              </div>

              <div className="setting-section">
                <div className="setting-label">Độ nhạy lái (Steering Sensitivity)</div>
                <div className="slider-row">
                  <input
                    type="range"
                    min={0.4}
                    max={2.0}
                    step={0.05}
                    value={settings.steerSensitivity}
                    onChange={(e) => onChangeSensitivity(parseFloat(e.target.value))}
                  />
                  <span className="sens-val tabular-nums">
                    {settings.steerSensitivity.toFixed(2)}x
                  </span>
                </div>
              </div>

              <div className="setting-section">
                <div className="setting-label">Âm thanh (Web Audio)</div>
                <div className="audio-row">
                  <button
                    type="button"
                    className={`audio-mute-btn ${isMuted ? 'muted' : ''}`}
                    onClick={onToggleMute}
                  >
                    {isMuted ? <VolumeX size={14} /> : <Volume2 size={14} />}
                    <span>{isMuted ? 'Đã tắt' : 'Bật tiếng'}</span>
                  </button>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={1}
                    value={volPct}
                    onChange={(e) => onChangeVolume((Number(e.target.value) || 0) / 100)}
                  />
                  <span className="volume-val tabular-nums">{isMuted ? 'Tắt' : `${volPct}%`}</span>
                </div>
              </div>

              {((canResetCar && onResetCar) || onToggleFullscreen || (canLeaveRoom && onLeaveRoom)) && (
                <div className="setting-section" style={{ marginBottom: 6 }}>
                  <div className="setting-label">Tác vụ nhanh</div>
                  <div className="settings-mobile-actions">
                    {canResetCar && onResetCar && (
                      <button
                        type="button"
                        className="settings-action-btn rescue"
                        onClick={() => {
                          onResetCar();
                          onClose();
                        }}
                      >
                        <Compass size={15} />
                        <span>Cứu hộ xe</span>
                      </button>
                    )}

                    {onToggleFullscreen && (
                      <button
                        type="button"
                        className="settings-action-btn"
                        onClick={() => onToggleFullscreen()}
                      >
                        {isFullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
                        <span>{isFullscreen ? 'Thu nhỏ' : 'Toàn màn hình'}</span>
                      </button>
                    )}

                    {canLeaveRoom && onLeaveRoom && (
                      <button
                        type="button"
                        className="settings-action-btn danger"
                        onClick={() => {
                          onClose();
                          onLeaveRoom();
                        }}
                      >
                        <LogOut size={15} />
                        <span>Thoát phòng</span>
                      </button>
                    )}
                  </div>
                </div>
              )}
            </>
          ) : activeTab === 'graphics' ? (
            <>
              <div className="setting-section">
                <div className="gfx-section-head">
                  <span className="setting-label" style={{ marginBottom: 0 }}>
                    Cài đặt Đồ họa nhanh
                  </span>
                  {settings.graphics.preset === 'custom' && (
                    <span className="gfx-custom-tag">Tùy chỉnh</span>
                  )}
                </div>
                <div className="kit-grid cols-3" style={{ marginTop: 8 }}>
                  {GRAPHICS_LEVEL_CARDS.map((card) => {
                    const active = settings.graphics.preset === card.key;
                    return (
                      <button
                        key={card.key}
                        type="button"
                        className={`kit-card ${active ? 'active' : ''}`}
                        onClick={() => onChangeGraphics({ ...GRAPHICS_PRESETS[card.key] })}
                      >
                        <span className="kit-card-title">{card.title}</span>
                        <span className="kit-card-desc">{card.desc}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="setting-section">
                <div className="setting-label">Độ phân giải hiển thị (Pixel Ratio)</div>
                <div className="kit-grid cols-3">
                  {PIXEL_RATIO_OPTIONS.map((opt) => {
                    const active = settings.graphics.pixelRatio === opt.value;
                    return (
                      <button
                        key={String(opt.value)}
                        type="button"
                        className={`kit-card ${active ? 'active' : ''}`}
                        onClick={() => onChangeGraphics({ pixelRatio: opt.value })}
                      >
                        <span className="kit-card-title">{opt.title}</span>
                        <span className="kit-card-desc">{opt.sub}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="setting-section">
                <div className="setting-label">Hiệu ứng &amp; Chiếu sáng GPU</div>
                <label className="toggle-row">
                  <div>
                    <div className="toggle-title">Đổ bóng (Shadows)</div>
                    <div className="toggle-desc">Tắt để giảm tải GPU trên máy yếu</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.graphics.shadows}
                    onChange={(e) => onChangeGraphics({ shadows: e.target.checked })}
                  />
                  <span className="toggle-switch" />
                </label>

                <label className="toggle-row" style={{ marginBottom: 0 }}>
                  <div>
                    <div className="toggle-title">Ánh sáng động (Dynamic Lights)</div>
                    <div className="toggle-desc">
                      Tắt SpotLight/PointLight đèn pha (giữ vật liệu phát sáng)
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.graphics.dynamicLights}
                    onChange={(e) => onChangeGraphics({ dynamicLights: e.target.checked })}
                  />
                  <span className="toggle-switch" />
                </label>
              </div>

              <div className="setting-section" style={{ marginBottom: 6 }}>
                <div className="setting-label">Tầm nhìn (Render Distance &amp; Fog)</div>
                <div className="kit-grid cols-3">
                  {RENDER_DISTANCE_OPTIONS.map((opt) => {
                    const active = settings.graphics.renderDistance === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        className={`kit-card ${active ? 'active' : ''}`}
                        onClick={() => onChangeGraphics({ renderDistance: opt.value })}
                      >
                        <span className="kit-card-title">{opt.title}</span>
                        <span className="kit-card-desc">{opt.sub}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </>
          ) : (
            <div className="setting-section" style={{ marginBottom: 8 }}>
              <div className="setting-label">Tùy chỉnh phím điều khiển</div>

              {conflictError && (
                <div className="keybind-conflict" role="alert">
                  {conflictError}
                </div>
              )}

              <div className="keybind-list">
                {KEYBIND_LIST.map((item) => {
                  const isListening = listeningAction === item.action;
                  const keyCode = settings.keyBindings[item.action];
                  return (
                    <div key={item.action} className="keybind-row">
                      <div className="keybind-info">
                        <span className="keybind-label">{item.label}</span>
                        {!isListening && <span className="keybind-code">{keyCode}</span>}
                      </div>
                      <button
                        type="button"
                        className={`keybind-btn ${isListening ? 'listening' : ''}`}
                        onClick={(e) => handleStartRebind(e, item.action)}
                      >
                        {isListening ? 'Nhấn phím bất kỳ...' : formatKeyCode(keyCode)}
                      </button>
                    </div>
                  );
                })}
              </div>

              <button
                type="button"
                className="settings-reset-btn"
                onClick={handleResetDefaults}
              >
                <RotateCcw size={14} />
                <span>Khôi phục mặc định</span>
              </button>
            </div>
          )}
        </div>

        <button type="button" className="resume-btn" onClick={onClose}>
          Tiếp tục lái
        </button>
      </div>
    </div>
  );
};
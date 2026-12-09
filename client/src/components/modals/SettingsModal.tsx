import React, { useEffect, useState } from 'react';
import { Keyboard, RotateCcw, Sliders, Volume2, VolumeX } from 'lucide-react';
import {
  ControlMode,
  GameSettings,
  KeyAction,
  KeyBindings,
  TransmissionMode,
} from '../../types/game.types';
import { formatKeyCode } from '../../services/storageService';

type SettingsTab = 'general' | 'keyboard';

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
  settings: GameSettings;
  onChangeControlMode: (mode: ControlMode) => void;
  onChangeTransmissionMode: (mode: TransmissionMode) => void;
  onChangeSensitivity: (val: number) => void;
  onChangeVolume: (vol: number) => void;
  onToggleMute: () => void;
  onChangeKeyBindings: (bindings: KeyBindings) => void;
  onResetKeyBindings: () => void;
  onClose: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  settings,
  onChangeControlMode,
  onChangeTransmissionMode,
  onChangeSensitivity,
  onChangeVolume,
  onToggleMute,
  onChangeKeyBindings,
  onResetKeyBindings,
  onClose,
}) => {
  const [activeTab, setActiveTab] = useState<SettingsTab>('general');
  const [listeningAction, setListeningAction] = useState<KeyAction | null>(null);
  const [conflictError, setConflictError] = useState<string>('');

  useEffect(() => {
    if (!isOpen) {
      setListeningAction(null);
      setConflictError('');
    }
  }, [isOpen]);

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
          <span className="settings-esc-hint">Phím Esc</span>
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
            aria-selected={activeTab === 'keyboard'}
            className={`settings-tab ${activeTab === 'keyboard' ? 'active' : ''}`}
            onClick={() => handleTabSwitch('keyboard')}
          >
            <Keyboard size={14} />
            <span>Keyboard</span>
          </button>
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
                    <span>Chế độ 1: Vô lăng Chuột + Ga/Phanh</span>
                  </div>
                  <div className="mode-desc">
                    Click màn hình để khóa chuột, kéo chuột trái/phải để bẻ lái có tự trả tâm.
                    Ga/Phanh bằng phím đã gán hoặc Chuột trái/phải.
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
                    <span>Chế độ 2: Bàn phím thông minh</span>
                  </div>
                  <div className="mode-desc">
                    Tự động mở khóa chuột. Giữ phím Rẽ trái/phải (hoặc Mũi tên) để đánh lái tăng
                    dần mượt (~0.25s hết lái), tự trả về 0 khi nhả phím.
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
                      Sang số tay bằng phím Lên/Xuống số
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
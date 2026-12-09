import React from 'react';
import { Volume2, VolumeX } from 'lucide-react';
import { ControlMode, GameSettings, TransmissionMode } from '../../types/game.types';

export interface SettingsModalProps {
  isOpen: boolean;
  settings: GameSettings;
  onChangeControlMode: (mode: ControlMode) => void;
  onChangeTransmissionMode: (mode: TransmissionMode) => void;
  onChangeSensitivity: (val: number) => void;
  onChangeVolume: (vol: number) => void;
  onToggleMute: () => void;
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
  onClose,
}) => {
  if (!isOpen) return null;

  const volPct = Math.round(settings.volume * 100);
  const isMuted = settings.muted || volPct === 0;

  return (
    <div
      className="settings-overlay"
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Cài đặt điều khiển và âm thanh"
    >
      <div className="settings-panel">
        <h2>
          <span>Cài đặt điều khiển</span>
          <span className="settings-esc-hint">Phím Esc</span>
        </h2>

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
              <span>Chế độ 1: Vô lăng Chuột + W/S</span>
            </div>
            <div className="mode-desc">
              Click màn hình để khóa chuột, kéo chuột trái/phải để bẻ lái có tự trả tâm. Ga/Phanh
              bằng W/S hoặc Chuột trái/phải.
            </div>
          </label>

          <label className={`mode-card ${settings.controlMode === 'keyboard' ? 'active' : ''}`}>
            <div className="mode-title">
              <input
                type="radio"
                name="ctrlMode"
                value="keyboard"
                checked={settings.controlMode === 'keyboard'}
                onChange={() => onChangeControlMode('keyboard')}
              />
              <span>Chế độ 2: Bàn phím thông minh (WASD / Mũi tên)</span>
            </div>
            <div className="mode-desc">
              Tự động mở khóa chuột. Giữ A/D hoặc Mũi tên để đánh lái tăng dần mượt (~0.25s hết
              lái), tự trả về 0 khi nhả phím.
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
                Sang số tay Shift/E &amp; Ctrl/Q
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
            <span className="sens-val tabular-nums">{settings.steerSensitivity.toFixed(2)}x</span>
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

        <button type="button" className="resume-btn" onClick={onClose}>
          Tiếp tục lái
        </button>
      </div>
    </div>
  );
};

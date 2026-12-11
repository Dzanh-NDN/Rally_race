import React from 'react';
import { Flame, LogOut, Settings, Wrench } from 'lucide-react';
import {
  ControlMode,
  DriftNotice,
  GraphicsSettings,
  KeyBindings,
  RoomInfo,
  TelemetryData,
  TransmissionMode,
} from '../../types/game.types';
import { formatKeyCode } from '../../services/storageService';
import { GraphicsQuickMenu } from './GraphicsQuickMenu';

export interface GameHUDProps {
  visible: boolean;
  isGarageOpen: boolean;
  isLobbyOpen: boolean;
  isSpectating: boolean;
  telemetry: TelemetryData;
  driftNotice?: DriftNotice | null;
  controlMode: ControlMode;
  transmissionMode: TransmissionMode;
  keyBindings: KeyBindings;
  graphics: GraphicsSettings;
  roomInfo: RoomInfo | null;
  onOpenGarage: () => void;
  onOpenSettings: () => void;
  onOpenGraphicsSettings: () => void;
  onChangeGraphics: (partial: Partial<GraphicsSettings>) => void;
  onLeaveRoom: () => void;
}

export const GameHUD: React.FC<GameHUDProps> = ({
  visible,
  isGarageOpen,
  isLobbyOpen,
  isSpectating,
  telemetry,
  driftNotice,
  controlMode,
  transmissionMode,
  keyBindings,
  graphics,
  roomInfo,
  onOpenGarage,
  onOpenSettings,
  onOpenGraphicsSettings,
  onChangeGraphics,
  onLeaveRoom,
}) => {
  if (!visible) return null;

  const playerCount = roomInfo ? Object.keys(roomInfo.players || {}).length : 0;
  const isRaceMode = roomInfo?.mode === 'RACE';
  const modeLabel = isRaceMode ? 'ĐUA' : 'TỰ DO';

  const isMouse = controlMode === 'mouse';
  const lockLabel = isMouse
    ? telemetry.isPointerLocked
      ? 'ĐÃ KHÓA CHUỘT (ESC mở Cài đặt)'
      : 'CLICK MÀN HÌNH ĐỂ KHÓA CHUỘT'
    : 'CHẾ ĐỘ BÀN PHÍM THÔNG MINH';
  const lockClass = isMouse ? (telemetry.isPointerLocked ? 'locked' : '') : 'kb';

  const rpmPct = Math.min(100, Math.max(0, ((telemetry.rpmInt - 1000) / 7000) * 100));
  const steerLeftPct = 50 + telemetry.steerNorm * 46;
  const gearClass = telemetry.gear === -1 ? 'rev' : telemetry.gear === 0 ? 'neu' : '';

  const throttleKey = formatKeyCode(keyBindings.throttle);
  const brakeKey = formatKeyCode(keyBindings.brake);
  const steerLeftKey = formatKeyCode(keyBindings.steerLeft);
  const steerRightKey = formatKeyCode(keyBindings.steerRight);
  const shiftUpKey = formatKeyCode(keyBindings.shiftUp);
  const shiftDownKey = formatKeyCode(keyBindings.shiftDown);
  const handbrakeKey = formatKeyCode(keyBindings.handbrake);
  const cameraKey = formatKeyCode(keyBindings.camera);
  const resetCarKey = formatKeyCode(keyBindings.resetCar);
  const headlightsKey = formatKeyCode(keyBindings.toggleHeadlights);
  const hornKey = formatKeyCode(keyBindings.horn);
  const hasKeyCConflict = Object.values(keyBindings).includes('KeyC');

  return (
    <>
      {!isGarageOpen && (
        <div className="top-actions" onMouseDown={(e) => e.stopPropagation()}>
          {!isLobbyOpen && (
            <button type="button" className="hud-action-btn garage" onClick={onOpenGarage}>
              <Wrench size={14} />
              <span>GARAGE (Tab)</span>
            </button>
          )}
          <GraphicsQuickMenu
            graphics={graphics}
            onChangeGraphics={onChangeGraphics}
            onOpenFullGraphics={onOpenGraphicsSettings}
          />
          <button type="button" className="hud-action-btn" onClick={onOpenSettings}>
            <Settings size={14} />
            <span>Cài đặt (Esc)</span>
          </button>
          <button type="button" className="hud-action-btn leave" onClick={onLeaveRoom}>
            <LogOut size={14} />
            <span>Thoát phòng</span>
          </button>
        </div>
      )}

      {!isLobbyOpen && !isGarageOpen && !isSpectating && (
        <>
          {(isRaceMode || roomInfo?.mapId === 'endless_highway') && (
            <div
              className={`drift-hud-card ${telemetry.isDrifting ? 'drifting' : ''}`}
              aria-live="polite"
            >
              <div className="drift-hud-top">
                <span className="drift-hud-label">
                  <Flame size={13} />
                  <span>
                    {roomInfo?.mapId === 'endless_highway' ? 'LẠNG LÁCH' : 'ĐIỂM DRIFT'}
                  </span>
                </span>
                {telemetry.isDrifting && <span className="drift-state-badge">DRIFT</span>}
              </div>
              <div className="drift-hud-value-row">
                <span className="drift-hud-score tabular-nums">
                  +{telemetry.driftScore.toLocaleString('vi-VN')}
                </span>
                <span className="drift-hud-rings tabular-nums">
                  {roomInfo?.mapId === 'endless_highway'
                    ? `${telemetry.driftRings} lần`
                    : `${telemetry.driftRings} vòng`}
                </span>
              </div>
            </div>
          )}

          {(isRaceMode || roomInfo?.mapId === 'endless_highway') && driftNotice && (
            <div
              key={driftNotice.id}
              className={`drift-notice-banner ${driftNotice.type}`}
              role="status"
              aria-live="polite"
            >
              {driftNotice.text}
            </div>
          )}

          <div className="controls-hud">
            <div className="hud-status-row">
              <span className={`lock-status-label ${lockClass}`}>{lockLabel}</span>
              {roomInfo && (
                <span className="room-meta-text tabular-nums">
                  PHÒNG {modeLabel}: {roomInfo.roomId} ({playerCount}/5)
                </span>
              )}
            </div>

            <div>
              {isMouse ? (
                <>
                  <b>Chuột</b>: Vô lăng{!hasKeyCConflict && <> · <b>C</b>: Trả tâm</>} ·{' '}
                  <b>{throttleKey} / Chuột trái</b>: Ga · <b>{brakeKey} / Chuột phải</b>: Phanh /
                  Lùi (số R)
                </>
              ) : (
                <>
                  <b>
                    {steerLeftKey} / {steerRightKey}
                  </b>
                  : Đánh lái mượt · <b>{throttleKey}</b>: Ga · <b>{brakeKey}</b>: Phanh / Lùi (số
                  R)
                </>
              )}
            </div>

            <div>
              {transmissionMode === 'auto' ? (
                <>
                  <b>Hộp số</b>: Tự động ({throttleKey} tiến / {brakeKey} phanh &amp; lùi)
                </>
              ) : (
                <>
                  <b>{shiftUpKey}</b>: Lên số · <b>{shiftDownKey}</b>: Xuống số
                </>
              )}{' '}
              · <b>{handbrakeKey}</b>: Drift · <b>{cameraKey}</b>: Góc nhìn (
              <span>{telemetry.camName}</span>) · <b>{headlightsKey}</b>: Đèn pha (
              <span>{telemetry.headlightsOn ? 'Bật' : 'Tắt'}</span>) · <b>{hornKey}</b>: Còi ·{' '}
              <b>Tab</b>: Garage · <b>{resetCarKey}</b>: Cứu hộ
            </div>
          </div>

          <div className="steer-hud">
            <div className="steer-label">GÓC VÔ LĂNG</div>
            <div className="steer-track">
              <div className="steer-center" />
              <div
                className={`steer-needle ${Math.abs(telemetry.steerNorm) >= 0.88 ? 'maxed' : ''}`}
                style={{ left: `${steerLeftPct.toFixed(2)}%` }}
              />
            </div>
          </div>

          <div className="dash-hud">
            <div className="dash-top">
              <div className={`gear-box ${gearClass}`}>{telemetry.gearLabel}</div>
              <div className="speed-wrap">
                <div>
                  <span className="speed-value tabular-nums">{telemetry.speedKmh}</span>
                  <span className="speed-unit">km/h</span>
                </div>
                <div className={`surface-label ${telemetry.surfaceWarn ? 'warn' : ''}`}>
                  {telemetry.surfaceText}
                </div>
              </div>
            </div>

            <div className="rpm-header">
              <span>VÒNG TUA (RPM)</span>
              <span className={`rpm-val tabular-nums ${telemetry.rpmInt >= 7750 ? 'redline' : ''}`}>
                {telemetry.rpmInt}
              </span>
            </div>
            <div className="rpm-bar-bg">
              <div className="rpm-bar-fill" style={{ width: `${rpmPct.toFixed(1)}%` }} />
            </div>
          </div>
        </>
      )}
    </>
  );
};
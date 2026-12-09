import React from 'react';
import { LogOut, Settings, Wrench } from 'lucide-react';
import { ControlMode, RoomInfo, TelemetryData, TransmissionMode } from '../../types/game.types';

export interface GameHUDProps {
  visible: boolean;
  isGarageOpen: boolean;
  isLobbyOpen: boolean;
  isSpectating: boolean;
  telemetry: TelemetryData;
  controlMode: ControlMode;
  transmissionMode: TransmissionMode;
  roomInfo: RoomInfo | null;
  onOpenGarage: () => void;
  onOpenSettings: () => void;
  onLeaveRoom: () => void;
}

export const GameHUD: React.FC<GameHUDProps> = ({
  visible,
  isGarageOpen,
  isLobbyOpen,
  isSpectating,
  telemetry,
  controlMode,
  transmissionMode,
  roomInfo,
  onOpenGarage,
  onOpenSettings,
  onLeaveRoom,
}) => {
  if (!visible) return null;

  const playerCount = roomInfo ? Object.keys(roomInfo.players || {}).length : 0;
  const modeLabel = roomInfo?.mode === 'RACE' ? 'ĐUA' : 'TỰ DO';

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

  return (
    <>
      {!isGarageOpen && (
        <div className="top-actions" onMouseDown={(e) => e.stopPropagation()}>
          {!isLobbyOpen && (
            <>
              <button type="button" className="hud-action-btn garage" onClick={onOpenGarage}>
                <Wrench size={14} />
                <span>GARAGE (Tab)</span>
              </button>
              <button type="button" className="hud-action-btn" onClick={onOpenSettings}>
                <Settings size={14} />
                <span>Cài đặt (Esc)</span>
              </button>
            </>
          )}
          <button type="button" className="hud-action-btn leave" onClick={onLeaveRoom}>
            <LogOut size={14} />
            <span>Thoát phòng</span>
          </button>
        </div>
      )}

      {!isLobbyOpen && !isGarageOpen && !isSpectating && (
        <>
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
                  <b>Chuột</b>: Vô lăng · <b>C</b>: Trả tâm · <b>W / Chuột trái</b>: Ga ·{' '}
                  <b>S / Chuột phải</b>: Phanh / Lùi (số R)
                </>
              ) : (
                <>
                  <b>A / D hoặc ← / →</b>: Đánh lái mượt · <b>W / ↑</b>: Ga · <b>S / ↓</b>: Phanh
                  / Lùi (số R)
                </>
              )}
            </div>

            <div>
              {transmissionMode === 'auto' ? (
                <>
                  <b>Hộp số</b>: Tự động (W tiến / S phanh &amp; lùi)
                </>
              ) : (
                <>
                  <b>Shift / E</b>: Lên số · <b>Ctrl / Q</b>: Xuống số
                </>
              )}{' '}
              · <b>Space</b>: Drift · <b>V</b>: Góc nhìn (<span>{telemetry.camName}</span>) ·{' '}
              <b>Tab</b>: Garage · <b>R</b>: Cứu hộ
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

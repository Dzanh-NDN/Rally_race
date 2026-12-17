import React, { useEffect, useState } from 'react';
import { Clock, Eye, Flag, Flame, LogOut, Settings } from 'lucide-react';
import {
  ControlMode,
  DriftNotice,
  GraphicsSettings,
  KeyBindings,
  MAX_RACERS_PER_ROOM,
  MAX_SPECTATORS_PER_ROOM,
  RoomInfo,
  SpectatorHudState,
  TelemetryData,
  TransmissionMode,
} from '../../types/game.types';
import { formatKeyCode } from '../../services/storageService';
import { getPipMirrorRect } from '../../engine/CameraController';
import { GraphicsQuickMenu } from './GraphicsQuickMenu';
import { MobileControls } from './MobileControls';
import '../../styles/pip-mirror.css';
import '../../styles/in-the-zone.css';

export interface GameHUDProps {
  visible: boolean;
  isMobile?: boolean;
  isGarageOpen: boolean;
  isLobbyOpen: boolean;
  isSpectating: boolean;
  telemetry: TelemetryData;
  spectatorHud?: SpectatorHudState;
  driftNotice?: DriftNotice | null;
  controlMode: ControlMode;
  transmissionMode: TransmissionMode;
  steerSensitivity?: number;
  keyBindings: KeyBindings;
  graphics: GraphicsSettings;
  roomInfo: RoomInfo | null;
  onOpenSettings: () => void;
  onOpenGraphicsSettings: () => void;
  onChangeGraphics: (partial: Partial<GraphicsSettings>) => void;
  onLeaveRoom: () => void;
  onCycleCamera?: () => void;
  onToggleHeadlights?: () => void;
  onHornChange?: (active: boolean) => void;
  onShiftUp?: () => void;
  onShiftDown?: () => void;
  onSteerLeftChange?: (active: boolean) => void;
  onSteerRightChange?: (active: boolean) => void;
  onWheelSteer?: (active: boolean, norm?: number) => void;
  onThrottleChange?: (active: boolean) => void;
  onBrakeChange?: (active: boolean) => void;
  onHandbrakeChange?: (active: boolean) => void;
}

function formatLapClock(ms: number | null | undefined): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return '--:--.--';
  const safeMs = Math.max(0, Math.round(ms));
  const centis = Math.floor((safeMs % 1000) / 10);
  const totalSeconds = Math.floor(safeMs / 1000);
  const seconds = totalSeconds % 60;
  const minutes = Math.floor(totalSeconds / 60);
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(centis).padStart(2, '0')}`;
}

const NOOP = () => {};

export const GameHUD: React.FC<GameHUDProps> = ({
  visible,
  isMobile = false,
  isGarageOpen,
  isLobbyOpen,
  isSpectating,
  telemetry,
  spectatorHud,
  driftNotice,
  controlMode,
  transmissionMode,
  steerSensitivity = 1,
  keyBindings,
  graphics,
  roomInfo,
  onOpenSettings,
  onOpenGraphicsSettings,
  onChangeGraphics,
  onLeaveRoom,
  onCycleCamera = NOOP,
  onToggleHeadlights = NOOP,
  onHornChange = NOOP,
  onShiftUp = NOOP,
  onShiftDown = NOOP,
  onSteerLeftChange = NOOP,
  onSteerRightChange = NOOP,
  onWheelSteer = NOOP,
  onThrottleChange = NOOP,
  onBrakeChange = NOOP,
  onHandbrakeChange = NOOP,
}) => {
  const [viewportSize, setViewportSize] = useState(() => ({
    width: typeof window !== 'undefined' ? window.innerWidth : 1280,
    height: typeof window !== 'undefined' ? window.innerHeight : 720,
  }));

  useEffect(() => {
    const handleResize = () => {
      const nextW = window.innerWidth;
      const nextH = window.innerHeight;
      setViewportSize((prev) =>
        prev.width === nextW && prev.height === nextH
          ? prev
          : { width: nextW, height: nextH }
      );
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  if (!visible) return null;

  const pipRect = getPipMirrorRect(viewportSize.width, viewportSize.height);

  const playersList = roomInfo ? Object.values(roomInfo.players || {}) : [];
  const racerCount =
    roomInfo?.racerCount ?? playersList.filter((p) => p.role !== 'spectator').length;
  const spectatorCount =
    roomInfo?.spectatorCount ?? playersList.filter((p) => p.role === 'spectator').length;
  const maxRacers = roomInfo?.maxRacers ?? MAX_RACERS_PER_ROOM;
  const maxSpectators = roomInfo?.maxSpectators ?? MAX_SPECTATORS_PER_ROOM;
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

  const isMobileDriving = isMobile && !isLobbyOpen && !isGarageOpen && !isSpectating;

  return (
    <>
      {!isGarageOpen && !isMobileDriving && (
        <div className="top-actions" onMouseDown={(e) => e.stopPropagation()}>
          {!isMobile && (
            <GraphicsQuickMenu
              graphics={graphics}
              onChangeGraphics={onChangeGraphics}
              onOpenFullGraphics={onOpenGraphicsSettings}
            />
          )}
          <button type="button" className="hud-action-btn" onClick={onOpenSettings}>
            <Settings size={14} />
            <span>{isMobile ? 'Cài đặt' : 'Cài đặt (Esc)'}</span>
          </button>
          <button type="button" className="hud-action-btn leave" onClick={onLeaveRoom}>
            <LogOut size={14} />
            <span>Thoát phòng</span>
          </button>
        </div>
      )}

      {!isLobbyOpen && !isGarageOpen && isSpectating && (
        <div className="spectator-match-card" aria-live="polite">
          <div className="spectator-match-head">
            <span className="spectator-role-pill">
              <Eye size={12} />
              <span>{spectatorHud?.isSpectatorRole ? 'KHÁN GIẢ' : 'THEO DÕI'}</span>
            </span>
            {roomInfo && (
              <span className="spectator-room-code tabular-nums">
                {modeLabel} · {roomInfo.roomId}
              </span>
            )}
          </div>
          <div className="spectator-match-timer tabular-nums">
            <Clock size={14} />
            <span>THỜI GIAN TRẬN:</span>
            <strong>{formatLapClock(spectatorHud?.raceElapsedMs)}</strong>
          </div>
          {roomInfo && (
            <div className="spectator-match-counts tabular-nums">
              <span>
                Tay đua {racerCount}/{maxRacers}
              </span>
              <span aria-hidden="true">·</span>
              <span>
                Khán giả {spectatorCount}/{maxSpectators}
              </span>
            </div>
          )}
        </div>
      )}

      {!isLobbyOpen && !isGarageOpen && !isSpectating && (
        <>
          <div
            className={`zone-vignette-overlay ${telemetry.isInTheZone ? 'active' : ''}`}
            aria-hidden="true"
          />
          {!isMobile && (
            <div
              className={`zone-badge ${telemetry.isInTheZone ? 'active' : ''}`}
              role="status"
              aria-live="polite"
              aria-hidden={!telemetry.isInTheZone}
            >
              <span className="zone-badge-accent" />
              <span>IN THE ZONE</span>
            </div>
          )}
          {telemetry.camMode === 3 && (
            <div
              className="pip-mirror-frame"
              style={{
                left: `${pipRect.left}px`,
                top: `${pipRect.top}px`,
                width: `${pipRect.width}px`,
                height: `${pipRect.height}px`,
              }}
              aria-label="Gương chiếu trước"
            >
              <div className="pip-mirror-aperture" />
              <div className="pip-mirror-badge">PHÍA TRƯỚC · FRONT</div>
            </div>
          )}

          {isMobile ? (
            <MobileControls
              telemetry={telemetry}
              controlMode={controlMode}
              transmissionMode={transmissionMode}
              steerSensitivity={steerSensitivity}
              roomInfo={roomInfo}
              onOpenSettings={onOpenSettings}
              onCycleCamera={onCycleCamera}
              onToggleHeadlights={onToggleHeadlights}
              onHornChange={onHornChange}
              onShiftUp={onShiftUp}
              onShiftDown={onShiftDown}
              onSteerLeftChange={onSteerLeftChange}
              onSteerRightChange={onSteerRightChange}
              onWheelSteer={onWheelSteer}
              onThrottleChange={onThrottleChange}
              onBrakeChange={onBrakeChange}
              onHandbrakeChange={onHandbrakeChange}
            />
          ) : (
            <>
              {(isRaceMode || roomInfo?.mapId === 'endless_highway') && (
                <div className="race-hud-right-stack">
                  {isRaceMode && (
                    <div className="race-lap-hud-card" aria-live="polite">
                      <div className="race-lap-hud-top">
                        <span className="race-lap-hud-label">
                          <Flag size={13} />
                          <span>
                            LAP: {Math.min(telemetry.currentLap, telemetry.totalLaps)} /{' '}
                            {telemetry.totalLaps}
                          </span>
                        </span>
                        <span className="race-cp-badge tabular-nums">
                          CP {telemetry.currentCheckpoint}/{telemetry.totalCheckpoints}
                        </span>
                      </div>
                      <div className="race-lap-hud-times tabular-nums">
                        <div className="race-lap-time-row">
                          <span className="race-lap-time-tag">LAP TIME</span>
                          <span className="race-lap-time-val">
                            {formatLapClock(telemetry.currentLapTimeMs)}
                          </span>
                        </div>
                        <div className="race-lap-time-row best">
                          <span className="race-lap-time-tag">BEST LAP</span>
                          <span className="race-lap-time-val best">
                            {formatLapClock(telemetry.bestLapMs)}
                          </span>
                        </div>
                      </div>
                    </div>
                  )}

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
                      PHÒNG {modeLabel}: {roomInfo.roomId} ({racerCount}/{maxRacers} tay đua
                      {spectatorCount > 0 ? ` · ${spectatorCount} xem` : ''})
                    </span>
                  )}
                </div>

                <div>
                  {isMouse ? (
                    <>
                      <b>Chuột</b>: Vô lăng{!hasKeyCConflict && <> · <b>C</b>: Trả tâm</>} ·{' '}
                      <b>{throttleKey} / Chuột trái</b>: Ga · <b>{brakeKey} / Chuột phải</b>: Phanh
                      / Lùi (số R)
                    </>
                  ) : (
                    <>
                      <b>
                        {steerLeftKey} / {steerRightKey}
                      </b>
                      : Đánh lái mượt · <b>{throttleKey}</b>: Ga · <b>{brakeKey}</b>: Phanh / Lùi
                      (số R)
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
                  <b>{resetCarKey}</b>: Cứu hộ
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
                  <span
                    className={`rpm-val tabular-nums ${telemetry.rpmInt >= 7750 ? 'redline' : ''}`}
                  >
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
      )}
    </>
  );
};
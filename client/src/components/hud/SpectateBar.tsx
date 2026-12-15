import React, { useCallback, useEffect, useRef } from 'react';
import {
  Camera,
  ChevronLeft,
  ChevronRight,
  Compass,
  Crosshair,
  Eye,
  RotateCcw,
  SlidersHorizontal,
  Video,
} from 'lucide-react';
import { SpectateTarget, SpectatorHudState } from '../../types/game.types';

const SWITCH_DELAY_MS = 350;

export interface SpectateBarProps {
  visible: boolean;
  isRaceMode: boolean;
  targets: SpectateTarget[];
  activeTargetId: string | null;
  raceFinished: boolean;
  requireFinished?: boolean;
  canReturnToCar?: boolean;
  camName?: string;
  spectatorHud: SpectatorHudState;
  onCycleCamera?: () => void;
  onResetOrbit?: () => void;
  onToggleViewMode?: () => void;
  onToggleWheelTarget?: () => void;
  onRequestPointerLock?: () => void;
  onSelectTarget: (playerId: string | null) => void;
}

export const SpectateBar: React.FC<SpectateBarProps> = ({
  visible,
  isRaceMode,
  targets,
  activeTargetId,
  raceFinished,
  requireFinished = false,
  canReturnToCar = true,
  camName,
  spectatorHud,
  onCycleCamera,
  onResetOrbit,
  onToggleViewMode,
  onToggleWheelTarget,
  onRequestPointerLock,
  onSelectTarget,
}) => {
  const isDedicatedSpectator = spectatorHud.isSpectatorRole;
  const activeIdx = targets.findIndex((t) => t.id === activeTargetId);
  const activeTarget = activeIdx >= 0 ? targets[activeIdx] : null;
  const canShow =
    visible &&
    (isDedicatedSpectator || (isRaceMode && (!requireFinished || raceFinished)));

  const finishedAtRef = useRef<number | null>(null);
  useEffect(() => {
    finishedAtRef.current = raceFinished && !isDedicatedSpectator ? Date.now() : null;
  }, [raceFinished, isDedicatedSpectator]);

  const switchAllowed = useCallback(() => {
    if (isDedicatedSpectator) return true;
    const at = finishedAtRef.current;
    return at === null || Date.now() - at >= SWITCH_DELAY_MS;
  }, [isDedicatedSpectator]);

  const handlePrev = useCallback(() => {
    if (targets.length === 0 || !switchAllowed()) return;
    if (activeIdx <= 0) {
      onSelectTarget(targets[targets.length - 1].id);
    } else {
      onSelectTarget(targets[activeIdx - 1].id);
    }
  }, [activeIdx, onSelectTarget, switchAllowed, targets]);

  const handleNext = useCallback(() => {
    if (targets.length === 0 || !switchAllowed()) return;
    if (activeIdx < 0 || activeIdx >= targets.length - 1) {
      onSelectTarget(targets[0].id);
    } else {
      onSelectTarget(targets[activeIdx + 1].id);
    }
  }, [activeIdx, onSelectTarget, switchAllowed, targets]);

  if (!canShow) return null;

  const isFreeCam = spectatorHud.viewMode === 'free';
  const displayRank = activeTarget?.rank ?? (activeIdx >= 0 ? activeIdx + 1 : 1);

  return (
    <div
      className={`spectate-bar ${isFreeCam ? 'free-cam' : 'follow-cam'}`}
      role="region"
      aria-label="Thanh điều khiển Khán giả"
      onMouseDown={(e) => e.stopPropagation()}
    >
      <div className="spectate-main-row">
        {onToggleViewMode && (
          <button
            type="button"
            className={`spectate-mode-btn ${isFreeCam ? 'free' : 'follow'}`}
            onClick={onToggleViewMode}
            title="Chuyển chế độ camera (Phím C)"
          >
            {isFreeCam ? <Compass size={14} /> : <Video size={14} />}
            <span>{isFreeCam ? 'Camera tự do' : 'Theo dõi xe'}</span>
            <span className="spectate-key-hint">C</span>
          </button>
        )}

        {isFreeCam ? (
          <>
            <div className="spectate-free-stats tabular-nums">
              <span className="spectate-stat-chip">
                Tốc độ bay: <strong>{spectatorHud.flySpeed} m/s</strong>
              </span>
              <span className="spectate-stat-chip">
                FOV: <strong>{spectatorHud.fov}°</strong>
              </span>
            </div>

            {onToggleWheelTarget && (
              <button
                type="button"
                className="spectate-cam-btn"
                onClick={onToggleWheelTarget}
                title="Đổi tác dụng con lăn chuột (Phím F)"
              >
                <SlidersHorizontal size={13} />
                <span>
                  Cuộn: {spectatorHud.wheelTarget === 'speed' ? 'Tốc độ bay' : 'FOV (Zoom)'}
                </span>
                <span className="spectate-key-hint">F</span>
              </button>
            )}

            {onRequestPointerLock && (
              <button
                type="button"
                className={`spectate-nav-btn ${spectatorHud.isPointerLocked ? 'active' : ''}`}
                onClick={onRequestPointerLock}
                title="Khóa chuột để xoay flycam 360° (Esc để mở khóa)"
              >
                <Crosshair size={13} />
                <span>
                  {spectatorHud.isPointerLocked ? 'Đã khóa chuột (Esc)' : 'Khóa chuột 360°'}
                </span>
              </button>
            )}
          </>
        ) : targets.length === 0 ? (
          <div className="spectate-info" role="status" aria-live="polite">
            <Eye size={14} color="#69f0ae" />
            <span>
              {isDedicatedSpectator
                ? 'Chưa có tay đua đang thi đấu — hãy dùng Camera tự do (C).'
                : 'Đang chờ tổng kết kết quả...'}
            </span>
          </div>
        ) : activeTarget ? (
          <>
            <button
              type="button"
              className="spectate-nav-btn"
              onClick={handlePrev}
              title="Tay đua trước (← hoặc Q)"
            >
              <ChevronLeft size={14} />
              <span>Trước</span>
              <span className="spectate-key-hint">←/Q</span>
            </button>

            <div className="spectate-info">
              <span className="spectate-rank-pill tabular-nums">#{displayRank}</span>
              <span
                className="lobby-car-dot"
                style={{ width: 10, height: 10, background: activeTarget.color }}
              />
              <strong>{activeTarget.name}</strong>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums" style={{ color: '#ffcc80', fontWeight: 700 }}>
                {activeTarget.speedKmh} km/h
              </span>
            </div>

            <button
              type="button"
              className="spectate-nav-btn"
              onClick={handleNext}
              title="Tay đua tiếp theo (→ hoặc E)"
            >
              <span className="spectate-key-hint">E/→</span>
              <span>Sau</span>
              <ChevronRight size={14} />
            </button>

            {onCycleCamera && camName && (
              <button
                type="button"
                className="spectate-cam-btn"
                onClick={onCycleCamera}
                title="Đổi góc nhìn quanh xe (Phím V)"
              >
                <Camera size={13} />
                <span>{camName}</span>
                <span className="spectate-key-hint">V</span>
              </button>
            )}

            {onResetOrbit && (
              <button
                type="button"
                className="spectate-nav-btn"
                onClick={onResetOrbit}
                title="Đưa góc quay về mặc định sau xe"
              >
                <RotateCcw size={13} />
              </button>
            )}
          </>
        ) : (
          <>
            <div className="spectate-info">
              <Eye size={14} color="#69f0ae" />
              <span>
                {isDedicatedSpectator
                  ? 'Chọn một tay đua để theo dõi:'
                  : 'Đã hoàn thành! Theo dõi các tay đua còn lại:'}
              </span>
            </div>
            <button
              type="button"
              className="spectate-return-btn"
              onClick={() => onSelectTarget(targets[0].id)}
            >
              Xem {targets[0].name}
            </button>
          </>
        )}

        {canReturnToCar && !isDedicatedSpectator && (
          <button
            type="button"
            className="spectate-return-btn"
            onClick={() => onSelectTarget(null)}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <RotateCcw size={13} />
              <span>Quay lại xe</span>
            </span>
          </button>
        )}
      </div>

      <div className="spectate-hints-row">
        {isFreeCam ? (
          <span>
            <b>WASD</b>: Bay · <b>Space / E</b>: Bay lên · <b>Shift / Q</b>: Hạ xuống ·{' '}
            <b>Ctrl / Alt</b>: Tăng tốc · <b>Giữ chuột phải</b> hoặc <b>Khóa chuột</b>: Xoay
            360° · <b>Cuộn chuột</b>: Chỉnh {spectatorHud.wheelTarget === 'speed' ? 'tốc độ' : 'FOV'}
          </span>
        ) : (
          <span>
            <b>← / →</b> hoặc <b>Q / E</b>: Đổi tay đua · <b>V</b>: Đổi góc nhìn ·{' '}
            <b>Giữ chuột &amp; kéo</b>: Xoay quanh xe · <b>Cuộn chuột</b>: Zoom · <b>C</b>:
            Camera tự do
          </span>
        )}
      </div>
    </div>
  );
};
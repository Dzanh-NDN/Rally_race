import React, { useCallback, useEffect, useRef } from 'react';
import { Camera, ChevronLeft, ChevronRight, Eye, RotateCcw } from 'lucide-react';
import { SpectateTarget } from '../../types/game.types';

const SWITCH_DELAY_MS = 500;

export interface SpectateBarProps {
  visible: boolean;
  /** Chỉ chế độ đua (RACE) mới có Spectate; FREE_ROAM không bao giờ render. */
  isRaceMode: boolean;
  targets: SpectateTarget[];
  activeTargetId: string | null;
  raceFinished: boolean;
  requireFinished?: boolean;
  canReturnToCar?: boolean;
  hotkeysDisabled?: boolean;
  camName?: string;
  onCycleCamera?: () => void;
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
  hotkeysDisabled = false,
  camName,
  onCycleCamera,
  onSelectTarget,
}) => {
  const activeIdx = targets.findIndex((t) => t.id === activeTargetId);
  const activeTarget = activeIdx >= 0 ? targets[activeIdx] : null;
  // Hiện ngay khi chính mình đã về đích (kể cả khi không còn ai để xem)
  const canShow = isRaceMode && visible && raceFinished && (!requireFinished || raceFinished);

  // Mốc thời gian về đích: chỉ cho đổi mục tiêu sau >= 500ms
  const finishedAtRef = useRef<number | null>(null);
  useEffect(() => {
    finishedAtRef.current = raceFinished ? Date.now() : null;
  }, [raceFinished]);

  const switchAllowed = useCallback(() => {
    const at = finishedAtRef.current;
    return at === null || Date.now() - at >= SWITCH_DELAY_MS;
  }, []);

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

  useEffect(() => {
    if (!canShow || hotkeysDisabled || targets.length === 0) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      // Không dùng A/D để tránh trùng phím lái xe
      if (e.code === 'ArrowLeft' || e.code === 'KeyQ') {
        e.preventDefault();
        handlePrev();
      } else if (e.code === 'ArrowRight' || e.code === 'KeyE') {
        e.preventDefault();
        handleNext();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [canShow, handleNext, handlePrev, hotkeysDisabled, targets.length]);

  if (!canShow) return null;

  const camButton = onCycleCamera && camName && (
    <button
      type="button"
      className="spectate-cam-btn"
      onClick={onCycleCamera}
      title="Đổi góc nhìn (Phím V)"
    >
      <Camera size={13} />
      <span>{camName}</span>
    </button>
  );

  return (
    <div
      className="spectate-bar"
      role="region"
      aria-label="Thanh theo dõi tay đua"
      onMouseDown={(e) => e.stopPropagation()}
    >
      {targets.length === 0 ? (
        <>
          <div className="spectate-info" role="status" aria-live="polite">
            <Eye size={14} color="#69f0ae" />
            <span>Đang chờ tổng kết kết quả...</span>
          </div>
          {camButton}
        </>
      ) : activeTarget ? (
        <>
          <button
            type="button"
            className="spectate-nav-btn"
            onClick={handlePrev}
            title="Tay đua trước (← hoặc Q)"
          >
            <ChevronLeft size={14} />
            <span>&lt; Trước</span>
            <span className="spectate-key-hint">←/Q</span>
          </button>

          <div className="spectate-info">
            <Eye size={14} color="#ffcc80" />
            <span
              className="lobby-car-dot"
              style={{ width: 10, height: 10, background: activeTarget.color }}
            />
            <strong>{activeTarget.name}</strong>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums" style={{ color: '#ffcc80' }}>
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
            <span>Sau &gt;</span>
            <ChevronRight size={14} />
          </button>

          {camButton}

          {canReturnToCar && (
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
        </>
      ) : (
        <>
          <div className="spectate-info">
            <Eye size={14} color="#69f0ae" />
            <span>Đã hoàn thành! Theo dõi các tay đua còn lại:</span>
          </div>
          <button
            type="button"
            className="spectate-return-btn"
            onClick={() => onSelectTarget(targets[0].id)}
          >
            Xem POV {targets[0].name}
          </button>
        </>
      )}
    </div>
  );
};
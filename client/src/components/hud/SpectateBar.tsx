import React, { useCallback, useEffect } from 'react';
import { Camera, ChevronLeft, ChevronRight, Eye, RotateCcw } from 'lucide-react';
import { SpectateTarget } from '../../types/game.types';

export interface SpectateBarProps {
  visible: boolean;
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
  // Chỉ hiển thị khi còn người chưa về đích và (ở chế độ đua) chính mình đã về đích
  const canShow = visible && targets.length > 0 && (!requireFinished || raceFinished);

  const handlePrev = useCallback(() => {
    if (targets.length === 0) return;
    if (activeIdx <= 0) {
      onSelectTarget(targets[targets.length - 1].id);
    } else {
      onSelectTarget(targets[activeIdx - 1].id);
    }
  }, [activeIdx, onSelectTarget, targets]);

  const handleNext = useCallback(() => {
    if (targets.length === 0) return;
    if (activeIdx < 0 || activeIdx >= targets.length - 1) {
      onSelectTarget(targets[0].id);
    } else {
      onSelectTarget(targets[activeIdx + 1].id);
    }
  }, [activeIdx, onSelectTarget, targets]);

  useEffect(() => {
    if (!canShow || hotkeysDisabled) return;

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

      if (e.code === 'ArrowLeft' || e.code === 'KeyA' || e.code === 'BracketLeft') {
        e.preventDefault();
        handlePrev();
      } else if (e.code === 'ArrowRight' || e.code === 'KeyD' || e.code === 'BracketRight') {
        e.preventDefault();
        handleNext();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [canShow, handleNext, handlePrev, hotkeysDisabled]);

  if (!canShow) return null;
  if (!activeTargetId && !raceFinished) return null;

  return (
    <div
      className="spectate-bar"
      role="region"
      aria-label="Thanh theo dõi tay đua"
      onMouseDown={(e) => e.stopPropagation()}
    >
      {activeTarget ? (
        <>
          <button
            type="button"
            className="spectate-nav-btn"
            onClick={handlePrev}
            title="Tay đua trước (Phím A hoặc ←)"
          >
            <ChevronLeft size={14} />
            <span>Trước</span>
            <span className="spectate-key-hint">A/←</span>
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
            title="Tay đua tiếp theo (Phím D hoặc →)"
          >
            <span className="spectate-key-hint">D/→</span>
            <span>Sau</span>
            <ChevronRight size={14} />
          </button>

          {onCycleCamera && camName && (
            <button
              type="button"
              className="spectate-cam-btn"
              onClick={onCycleCamera}
              title="Đổi góc nhìn (Phím V)"
            >
              <Camera size={13} />
              <span>{camName}</span>
            </button>
          )}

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
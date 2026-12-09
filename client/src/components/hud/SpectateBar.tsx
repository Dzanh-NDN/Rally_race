import React from 'react';
import { ChevronLeft, ChevronRight, Eye, RotateCcw } from 'lucide-react';
import { SpectateTarget } from '../../types/game.types';

export interface SpectateBarProps {
  visible: boolean;
  targets: SpectateTarget[];
  activeTargetId: string | null;
  raceFinished: boolean;
  onSelectTarget: (playerId: string | null) => void;
}

export const SpectateBar: React.FC<SpectateBarProps> = ({
  visible,
  targets,
  activeTargetId,
  raceFinished,
  onSelectTarget,
}) => {
  if (!visible || targets.length === 0) return null;
  if (!activeTargetId && !raceFinished) return null;

  const activeIdx = targets.findIndex((t) => t.id === activeTargetId);
  const activeTarget = activeIdx >= 0 ? targets[activeIdx] : null;

  const handlePrev = () => {
    if (targets.length === 0) return;
    if (activeIdx <= 0) {
      onSelectTarget(targets[targets.length - 1].id);
    } else {
      onSelectTarget(targets[activeIdx - 1].id);
    }
  };

  const handleNext = () => {
    if (targets.length === 0) return;
    if (activeIdx < 0 || activeIdx >= targets.length - 1) {
      onSelectTarget(targets[0].id);
    } else {
      onSelectTarget(targets[activeIdx + 1].id);
    }
  };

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
            title="Tay đua trước"
          >
            <ChevronLeft size={14} />
            <span>Trước</span>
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
            title="Tay đua tiếp theo"
          >
            <span>Sau</span>
            <ChevronRight size={14} />
          </button>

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
        </>
      ) : (
        <>
          <div className="spectate-info">
            <Eye size={14} color="#69f0ae" />
            <span>Đã hoàn thành! Theo dõi các tay đua khác:</span>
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
    </div>
  );
};

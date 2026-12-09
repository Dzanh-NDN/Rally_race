import React, { useState } from 'react';
import { Flag, Shield } from 'lucide-react';
import { AdminState } from '../../types/game.types';

export interface AdminModalProps {
  adminState: AdminState;
  onUpdateAdminState: (partial: Partial<AdminState>) => void;
  onTeleportFinish: () => void;
}

export const AdminModal: React.FC<AdminModalProps> = ({
  adminState,
  onUpdateAdminState,
  onTeleportFinish,
}) => {
  const [collapsed, setCollapsed] = useState(false);

  if (!adminState.isUnlocked) return null;

  return (
    <aside
      className="admin-cheat-panel"
      aria-label="Admin Cheat Panel"
      onMouseDown={(e) => e.stopPropagation()}
      onMouseUp={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
      onKeyUp={(e) => e.stopPropagation()}
    >
      <div className="admin-panel-header">
        <span className="admin-panel-title">
          <Shield size={14} />
          <span>ADMIN CHEAT</span>
        </span>
        <button
          type="button"
          className="admin-collapse-btn"
          title="Thu gọn / Mở rộng"
          onClick={() => setCollapsed((c) => !c)}
        >
          {collapsed ? '+' : '−'}
        </button>
      </div>

      {!collapsed && (
        <div className="admin-panel-body">
          <div className="admin-control-group">
            <div className="admin-control-row">
              <span>Nhân tốc độ</span>
              <span className="admin-val tabular-nums">
                {adminState.speedMultiplier.toFixed(1)}x
              </span>
            </div>
            <input
              type="range"
              className="admin-speed-slider"
              min={1}
              max={1000}
              step={0.1}
              value={adminState.speedMultiplier}
              onChange={(e) =>
                onUpdateAdminState({
                  speedMultiplier: Math.min(5, Math.max(1, parseFloat(e.target.value) || 1)),
                })
              }
            />
          </div>

          <label className="admin-toggle-item">
            <span>Xuyên vật thể (Noclip)</span>
            <input
              type="checkbox"
              checked={adminState.noclip}
              onChange={(e) => onUpdateAdminState({ noclip: e.target.checked })}
            />
          </label>

          <label className="admin-toggle-item">
            <span>Trọng lực thấp (Low Gravity)</span>
            <input
              type="checkbox"
              checked={adminState.lowGravity}
              onChange={(e) => onUpdateAdminState({ lowGravity: e.target.checked })}
            />
          </label>

          <button type="button" className="admin-teleport-btn" onClick={onTeleportFinish}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <Flag size={14} />
              <span>Dịch chuyển tới vạch đích</span>
            </span>
          </button>
        </div>
      )}
    </aside>
  );
};

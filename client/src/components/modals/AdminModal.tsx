import React, { useState } from 'react';
import { Bot, Flag, Shield, X, Zap } from 'lucide-react';
import { AdminState } from '../../types/game.types';

export interface AdminModalProps {
  adminState: AdminState;
  /** Hiện Admin Panel (chỉ có tác dụng khi đã xác thực). */
  panelOpen: boolean;
  onUpdateAdminState: (partial: Partial<AdminState>) => void;
  onTeleportFinish: () => void;
  onBoost: () => void;
  onClosePanel: () => void;
}

const ADMIN_EXTRA_CSS = `
.adm-switch{appearance:none;-webkit-appearance:none;width:34px;height:18px;border-radius:999px;background:rgba(255,255,255,.22);position:relative;cursor:pointer;transition:background .15s;flex:none;margin:0;border:0;outline:none}
.adm-switch::after{content:'';position:absolute;top:2px;left:2px;width:14px;height:14px;border-radius:50%;background:#fff;transition:transform .15s}
.adm-switch:checked{background:#22c55e}
.adm-switch:checked::after{transform:translateX(16px)}
.adm-switch:focus-visible{box-shadow:0 0 0 2px rgba(255,255,255,.55)}
.adm-hint{font-size:10.5px;line-height:1.35;opacity:.65;margin-top:2px}
.adm-title-actions{display:inline-flex;align-items:center;gap:4px}
`;

const stopEvent = (e: React.SyntheticEvent): void => e.stopPropagation();
const blurTarget = (e: React.SyntheticEvent<HTMLElement>): void => e.currentTarget.blur();

export const AdminModal: React.FC<AdminModalProps> = ({
  adminState,
  panelOpen,
  onUpdateAdminState,
  onTeleportFinish,
  onBoost,
  onClosePanel,
}) => {
  const [collapsed, setCollapsed] = useState(false);
  const showPanel = panelOpen && adminState.isUnlocked;

  if (!showPanel) return null;

  return (
    <>
      <style>{ADMIN_EXTRA_CSS}</style>

      {showPanel && (
        <aside
          className="admin-cheat-panel"
          aria-label="Admin Cheat Panel"
          onMouseDown={stopEvent}
          onMouseUp={stopEvent}
          onClick={stopEvent}
          onKeyDown={stopEvent}
          onKeyUp={stopEvent}
        >
          <div className="admin-panel-header">
            <span className="admin-panel-title">
              <Shield size={14} />
              <span>ADMIN CHEAT</span>
            </span>
            <span className="adm-title-actions">
              <button
                type="button"
                className="admin-collapse-btn"
                title="Thu gọn / Mở rộng"
                onClick={(e) => {
                  setCollapsed((c) => !c);
                  blurTarget(e);
                }}
              >
                {collapsed ? '+' : '−'}
              </button>
              <button
                type="button"
                className="admin-collapse-btn"
                title="Đóng (Ctrl + Shift + L)"
                aria-label="Đóng Admin Panel"
                onClick={onClosePanel}
              >
                <X size={12} />
              </button>
            </span>
          </div>

          {!collapsed && (
            <div className="admin-panel-body">
              {/* Tính năng 1: Bot tự lái */}
              <div className="admin-control-group">
                <label className="admin-toggle-item">
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <Bot size={14} />
                    <span>Bot tự lái (Autopilot)</span>
                  </span>
                  <input
                    type="checkbox"
                    className="adm-switch"
                    checked={adminState.autopilot}
                    onChange={(e) => {
                      onUpdateAdminState({ autopilot: e.target.checked });
                      blurTarget(e);
                    }}
                  />
                </label>
                {adminState.autopilot && (
                  <div className="adm-hint">Bấm Ga / Phanh / Rẽ để tự tắt và lái tay.</div>
                )}
              </div>

              {/* Tính năng 2: Góc cua vô lăng */}
              <div className="admin-control-group">
                <div className="admin-control-row">
                  <span>Góc cua vô lăng</span>
                  <span className="admin-val tabular-nums">
                    {adminState.steerMultiplier.toFixed(1)}x
                  </span>
                </div>
                <input
                  type="range"
                  className="admin-speed-slider"
                  min={1}
                  max={2.5}
                  step={0.1}
                  value={adminState.steerMultiplier}
                  onChange={(e) =>
                    onUpdateAdminState({
                      steerMultiplier: Math.min(2.5, Math.max(1, parseFloat(e.target.value) || 1)),
                    })
                  }
                  onPointerUp={blurTarget}
                />
              </div>

              {/* Tính năng 3: Boost tức thì */}
              <button
                type="button"
                className="admin-teleport-btn"
                onClick={(e) => {
                  onBoost();
                  blurTarget(e);
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <Zap size={14} />
                  <span>Boost +80 km/h</span>
                </span>
              </button>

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
                  max={50}
                  step={0.1}
                  value={adminState.speedMultiplier}
                  onChange={(e) =>
                    onUpdateAdminState({
                      speedMultiplier: Math.min(50, Math.max(1, parseFloat(e.target.value) || 1)),
                    })
                  }
                  onPointerUp={blurTarget}
                />
              </div>

              <label className="admin-toggle-item">
                <span>Xuyên vật thể (Noclip)</span>
                <input
                  type="checkbox"
                  checked={adminState.noclip}
                  onChange={(e) => {
                    onUpdateAdminState({ noclip: e.target.checked });
                    blurTarget(e);
                  }}
                />
              </label>

              <label className="admin-toggle-item">
                <span>Trọng lực thấp (Low Gravity)</span>
                <input
                  type="checkbox"
                  checked={adminState.lowGravity}
                  onChange={(e) => {
                    onUpdateAdminState({ lowGravity: e.target.checked });
                    blurTarget(e);
                  }}
                />
              </label>

              <button
                type="button"
                className="admin-teleport-btn"
                onClick={(e) => {
                  onTeleportFinish();
                  blurTarget(e);
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <Flag size={14} />
                  <span>Dịch chuyển tới vạch đích</span>
                </span>
              </button>
            </div>
          )}
        </aside>
      )}
    </>
  );
};
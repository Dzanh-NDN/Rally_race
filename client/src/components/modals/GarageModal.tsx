import React from 'react';
import { Wrench, X } from 'lucide-react';
import { CarTuningConfig } from '../../types/game.types';

const COLOR_OPTIONS = [
  { color: '#d62828', name: 'Đỏ Rally' },
  { color: '#1d4ed8', name: 'Xanh dương' },
  { color: '#eab308', name: 'Vàng Rally' },
  { color: '#e8e8e8', name: 'Trắng sứ' },
  { color: '#22262e', name: 'Đen nhám' },
];

export interface GarageModalProps {
  isOpen: boolean;
  tuning: CarTuningConfig;
  onUpdateTuning: (partial: Partial<CarTuningConfig>) => void;
  onResetTuning: () => void;
  onClose: () => void;
}

export const GarageModal: React.FC<GarageModalProps> = ({
  isOpen,
  tuning,
  onUpdateTuning,
  onResetTuning,
  onClose,
}) => {
  if (!isOpen) return null;

  const heightCm = Math.round(tuning.rideHeight * 100);
  const activeColor =
    COLOR_OPTIONS.find((c) => c.color.toLowerCase() === String(tuning.color).toLowerCase()) ||
    COLOR_OPTIONS[0];

  return (
    <div
      className="garage-overlay"
      onMouseDown={(e) => e.stopPropagation()}
      role="dialog"
      aria-modal="true"
      aria-label="Garage Độ Xe Rally"
    >
      <div className="garage-panel">
        <div className="garage-header">
          <h2 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Wrench size={17} />
            <span>GARAGE ĐỘ XE</span>
          </h2>
          <button
            type="button"
            className="garage-close-btn"
            onClick={onClose}
            aria-label="Đóng Garage"
            title="Đóng (Tab / Esc)"
          >
            <X size={16} />
          </button>
        </div>

        <div className="garage-scroll">
          <div className="garage-section">
            <div className="setting-label">Thông số kỹ thuật (Performance)</div>

            <div className="tune-item">
              <div className="tune-row">
                <span>Công suất động cơ</span>
                <span className="tune-val tabular-nums">{Math.round(tuning.enginePower * 100)}%</span>
              </div>
              <input
                type="range"
                min={80}
                max={160}
                step={5}
                value={Math.round(tuning.enginePower * 100)}
                onChange={(e) => onUpdateTuning({ enginePower: parseFloat(e.target.value) / 100 })}
              />
              <div className="tune-sub">
                <span>80% (Êm)</span>
                <span>160% (Bốc)</span>
              </div>
            </div>

            <div className="tune-item">
              <div className="tune-row">
                <span>Độ bám lốp (Tire Grip)</span>
                <span className="tune-val tabular-nums">{Math.round(tuning.tireGrip * 100)}%</span>
              </div>
              <input
                type="range"
                min={45}
                max={145}
                step={5}
                value={Math.round(tuning.tireGrip * 100)}
                onChange={(e) => onUpdateTuning({ tireGrip: parseFloat(e.target.value) / 100 })}
              />
              <div className="tune-sub">
                <span>Lốp Drift (Trơn)</span>
                <span>Lốp Đất (Bám)</span>
              </div>
            </div>

            <div className="tune-item">
              <div className="tune-row">
                <span>Khoảng sáng gầm xe</span>
                <span className="tune-val tabular-nums">
                  {heightCm > 0 ? `+${heightCm}` : heightCm} cm
                </span>
              </div>
              <input
                type="range"
                min={-10}
                max={18}
                step={1}
                value={heightCm}
                onChange={(e) => onUpdateTuning({ rideHeight: parseFloat(e.target.value) / 100 })}
              />
              <div className="tune-sub">
                <span>Hạ gầm (-10cm)</span>
                <span>Nâng gầm (+18cm)</span>
              </div>
            </div>

            <div className="tune-item">
              <div className="tune-row">
                <span>Độ cứng phuộc (Suspension)</span>
                <span className="tune-val tabular-nums">
                  {Math.round(tuning.suspensionStiffness * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={50}
                max={180}
                step={5}
                value={Math.round(tuning.suspensionStiffness * 100)}
                onChange={(e) =>
                  onUpdateTuning({ suspensionStiffness: parseFloat(e.target.value) / 100 })
                }
              />
              <div className="tune-sub">
                <span>Mềm (Nhún)</span>
                <span>Cứng (Đầm)</span>
              </div>
            </div>

            <div className="tune-item">
              <div className="tune-row">
                <span>Tỷ số truyền hộp số</span>
                <span className="tune-val tabular-nums">{tuning.gearRatio.toFixed(2)}x</span>
              </div>
              <input
                type="range"
                min={0.75}
                max={1.3}
                step={0.05}
                value={tuning.gearRatio}
                onChange={(e) => onUpdateTuning({ gearRatio: parseFloat(e.target.value) })}
              />
              <div className="tune-sub">
                <span>Đề-pa bốc (Short)</span>
                <span>Tốc độ hậu (Long)</span>
              </div>
            </div>
          </div>

          <div className="garage-section">
            <div className="setting-label">Ngoại hình &amp; Khí động học</div>

            <div className="tune-item">
              <div className="tune-row" style={{ marginBottom: 8 }}>
                <span>Màu sơn thân xe</span>
                <span className="tune-val">{activeColor.name}</span>
              </div>
              <div className="color-swatches">
                {COLOR_OPTIONS.map((opt) => {
                  const active = opt.color.toLowerCase() === String(tuning.color).toLowerCase();
                  return (
                    <button
                      key={opt.color}
                      type="button"
                      className={`color-dot ${active ? 'active' : ''}`}
                      style={{ background: opt.color }}
                      title={opt.name}
                      aria-label={opt.name}
                      onClick={() => onUpdateTuning({ color: opt.color })}
                    />
                  );
                })}
              </div>
            </div>

            <label className="toggle-row">
              <div>
                <div className="toggle-title">Cánh gió sau (Rear Wing)</div>
                <div className="toggle-desc">Tăng lực ép và độ bám ở tốc độ cao</div>
              </div>
              <input
                type="checkbox"
                checked={tuning.rearWing}
                onChange={(e) => onUpdateTuning({ rearWing: e.target.checked })}
              />
              <span className="toggle-switch" />
            </label>

            <label className="toggle-row">
              <div>
                <div className="toggle-title">Dàn đèn pha sương mù</div>
                <div className="toggle-desc">4 đèn Rally cản trước + luồng sáng SpotLight</div>
              </div>
              <input
                type="checkbox"
                checked={tuning.fogLights}
                onChange={(e) => onUpdateTuning({ fogLights: e.target.checked })}
              />
              <span className="toggle-switch" />
            </label>
          </div>
        </div>

        <div className="garage-footer">
          <button type="button" className="garage-reset-btn" onClick={onResetTuning}>
            Khôi phục mặc định
          </button>
          <button type="button" className="garage-done-btn" onClick={onClose}>
            Lái thử (Tab)
          </button>
        </div>
      </div>
    </div>
  );
};

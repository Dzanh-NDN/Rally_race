import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, Monitor, SlidersHorizontal } from 'lucide-react';
import { GraphicsSettings } from '../../types/game.types';
import { GRAPHICS_PRESETS } from '../../services/storageService';

const PRESET_ITEMS: Array<{
  key: 'low' | 'medium' | 'high';
  label: string;
  shortLabel: string;
  spec: string;
}> = [
  { key: 'low', label: 'Thấp (Low)', shortLabel: 'Thấp', spec: '0.75x · Tắt bóng · 250m' },
  { key: 'medium', label: 'Trung bình', shortLabel: 'Trung bình', spec: '1.0x · Có bóng · 500m' },
  { key: 'high', label: 'Cao (High)', shortLabel: 'Cao', spec: 'Native · Đủ hiệu ứng · 1000m' },
];

export interface GraphicsQuickMenuProps {
  graphics: GraphicsSettings;
  onChangeGraphics: (partial: Partial<GraphicsSettings>) => void;
  onOpenFullGraphics?: () => void;
}

export const GraphicsQuickMenu: React.FC<GraphicsQuickMenuProps> = ({
  graphics,
  onChangeGraphics,
  onOpenFullGraphics,
}) => {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Escape') {
        setOpen(false);
      }
    };

    window.addEventListener('mousedown', handlePointerDown, true);
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('mousedown', handlePointerDown, true);
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [open]);

  const currentLabel =
    graphics.preset === 'low'
      ? 'Thấp'
      : graphics.preset === 'medium'
        ? 'Trung bình'
        : graphics.preset === 'high'
          ? 'Cao'
          : 'Tùy chỉnh';

  return (
    <div
      ref={rootRef}
      className="gfx-quick-wrap"
      onMouseDown={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        className={`hud-action-btn graphics ${open ? 'active' : ''}`}
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-haspopup="menu"
        title="Cài đặt Đồ họa nhanh (Thấp / Trung bình / Cao)"
      >
        <Monitor size={14} />
        <span>Đồ họa: {currentLabel}</span>
        <ChevronDown size={13} className={`gfx-chevron ${open ? 'open' : ''}`} />
      </button>

      {open && (
        <div className="gfx-quick-popover" role="menu" aria-label="Cài đặt Đồ họa">
          <div className="gfx-quick-title">Chất lượng Đồ họa</div>

          <div className="gfx-quick-presets">
            {PRESET_ITEMS.map((item) => {
              const active = graphics.preset === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  role="menuitemradio"
                  aria-checked={active}
                  className={`gfx-quick-preset-btn ${active ? 'active' : ''}`}
                  onClick={() => {
                    onChangeGraphics({ ...GRAPHICS_PRESETS[item.key] });
                  }}
                >
                  <span className="gfx-quick-preset-name">{item.label}</span>
                  <span className="gfx-quick-preset-spec">{item.spec}</span>
                </button>
              );
            })}
          </div>

          <div className="gfx-quick-toggles">
            <label className="gfx-quick-toggle-row">
              <span>Đổ bóng (Shadows)</span>
              <input
                type="checkbox"
                checked={graphics.shadows}
                onChange={(e) => onChangeGraphics({ shadows: e.target.checked })}
              />
              <span className="gfx-quick-switch" />
            </label>

            <label className="gfx-quick-toggle-row">
              <span>Ánh sáng động</span>
              <input
                type="checkbox"
                checked={graphics.dynamicLights}
                onChange={(e) => onChangeGraphics({ dynamicLights: e.target.checked })}
              />
              <span className="gfx-quick-switch" />
            </label>
          </div>

          {onOpenFullGraphics && (
            <button
              type="button"
              className="gfx-quick-more-btn"
              onClick={() => {
                setOpen(false);
                onOpenFullGraphics();
              }}
            >
              <SlidersHorizontal size={13} />
              <span>Tùy chỉnh đồ họa chi tiết</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
};

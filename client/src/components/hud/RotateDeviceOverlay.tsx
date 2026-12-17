import React from 'react';
import { Maximize2, Smartphone } from 'lucide-react';

export interface RotateDeviceOverlayProps {
  visible: boolean;
  onRequestLandscapeFullscreen: () => void;
}

export const RotateDeviceOverlay: React.FC<RotateDeviceOverlayProps> = ({
  visible,
  onRequestLandscapeFullscreen,
}) => {
  if (!visible) return null;

  return (
    <div
      className="rotate-device-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Yêu cầu xoay ngang thiết bị"
    >
      <div className="rotate-device-card">
        <div className="rotate-phone-anim" aria-hidden="true">
          <Smartphone size={52} strokeWidth={1.8} />
        </div>
        <h2>Please rotate your device</h2>
        <p>
          Vui lòng xoay ngang màn hình để mở khóa giao diện điều khiển công thái học cho Đèo Núi
          Rally 3D.
        </p>
        <button
          type="button"
          className="rotate-fullscreen-btn"
          onClick={onRequestLandscapeFullscreen}
        >
          <Maximize2 size={16} />
          <span>Xoay ngang &amp; Toàn màn hình</span>
        </button>
      </div>
    </div>
  );
};
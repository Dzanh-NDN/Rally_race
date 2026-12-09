import React, { useEffect, useRef, useState } from 'react';
import { Settings } from 'lucide-react';
import { RoomAction, RoomMode } from '../../types/game.types';
import { loadPlayerName, savePlayerName } from '../../services/storageService';

const MAX_NAME_LENGTH = 15;

function sanitizePlayerName(rawName: string): string {
  const cleaned = String(rawName || '')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, MAX_NAME_LENGTH)
    .trim();
  if (cleaned.length > 0) return cleaned;
  return `Racer_${Math.floor(1000 + Math.random() * 9000)}`;
}

function sanitizeRoomId(rawRoom: string): string {
  return String(rawRoom || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 12);
}

export interface MainMenuProps {
  isOpen: boolean;
  isLoading: boolean;
  errorMessage: string;
  onSubmit: (payload: { action: RoomAction; name: string; roomId: string; mode: RoomMode }) => void;
  onOpenSettings: () => void;
}

export const MainMenu: React.FC<MainMenuProps> = ({
  isOpen,
  isLoading,
  errorMessage,
  onSubmit,
  onOpenSettings,
}) => {
  const [playerName, setPlayerName] = useState<string>(() => loadPlayerName());
  const [roomId, setRoomId] = useState<string>('');
  const [actionType, setActionType] = useState<RoomAction>('join');
  const [selectedMode, setSelectedMode] = useState<RoomMode>('FREE_ROAM');
  const [localError, setLocalError] = useState<string>('');
  const nameInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setLocalError(errorMessage);
  }, [errorMessage]);

  useEffect(() => {
    if (isOpen) {
      const t = window.setTimeout(() => nameInputRef.current?.focus(), 40);
      return () => window.clearTimeout(t);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const isCreate = actionType === 'create';
  const displayedError = localError || errorMessage;

  const handleActionChange = (next: RoomAction) => {
    setActionType(next);
    setLocalError('');
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError('');
    const finalName = sanitizePlayerName(playerName);
    const finalRoom = sanitizeRoomId(roomId);
    setPlayerName(finalName);
    setRoomId(finalRoom);
    savePlayerName(finalName);
    onSubmit({
      action: actionType,
      name: finalName,
      roomId: finalRoom,
      mode: selectedMode,
    });
  };

  return (
    <div
      className="menu-overlay"
      onMouseDown={(e) => e.stopPropagation()}
      role="dialog"
      aria-modal="true"
      aria-label="Đăng nhập đường đua"
    >
      <div className="menu-panel">
        <div className="login-header">
          <div className="login-kicker">
            <span>Multiplayer Rally</span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">Tối đa 5 tay đua</span>
          </div>
          <h1>ĐÈO NÚI RALLY 3D</h1>
          <p>Chọn tham gia phòng sẵn có hoặc tạo phòng mới với chế độ bạn muốn.</p>
        </div>

        <form onSubmit={handleSubmit} noValidate>
          <div className="login-field">
            <label htmlFor="login-name">Tên tay đua</label>
            <input
              ref={nameInputRef}
              type="text"
              id="login-name"
              maxLength={MAX_NAME_LENGTH}
              autoComplete="off"
              value={playerName}
              onChange={(e) => setPlayerName(e.target.value)}
              placeholder="VD: SpeedRacer (tối đa 15 ký tự)"
            />
            <span className="field-hint">Bỏ trống sẽ tự tạo tên mặc định (Racer_xxxx)</span>
          </div>

          <div className="login-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={!isCreate}
              className={`login-tab ${!isCreate ? 'active' : ''}`}
              onClick={() => handleActionChange('join')}
            >
              VÀO PHÒNG
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={isCreate}
              className={`login-tab ${isCreate ? 'active' : ''}`}
              onClick={() => handleActionChange('create')}
            >
              TẠO PHÒNG MỚI
            </button>
          </div>

          <div className="login-field">
            <label htmlFor="login-room">
              {isCreate ? 'Mã phòng tự đặt ' : 'Mã phòng '}
              <span className="opt-tag">(Không bắt buộc)</span>
            </label>
            <input
              type="text"
              id="login-room"
              maxLength={12}
              autoComplete="off"
              value={roomId}
              onChange={(e) => setRoomId(e.target.value)}
              placeholder={
                isCreate
                  ? 'Để trống để tạo mã ngẫu nhiên (VD: RL-XXXX)'
                  : 'Để trống để ghép phòng ngẫu nhiên'
              }
            />
            <span className="field-hint">
              {isCreate
                ? 'Chia sẻ mã phòng này cho bạn bè để cùng tham gia.'
                : 'Tự động nhận diện chế độ của phòng khi nhập mã.'}
            </span>
          </div>

          {isCreate && (
            <div className="login-field">
              <label>Chọn chế độ chơi</label>
              <div className="mode-grid">
                <label
                  className={`race-mode-card ${selectedMode === 'FREE_ROAM' ? 'active' : ''}`}
                >
                  <input
                    type="radio"
                    name="roomMode"
                    value="FREE_ROAM"
                    checked={selectedMode === 'FREE_ROAM'}
                    onChange={() => setSelectedMode('FREE_ROAM')}
                  />
                  <div className="race-mode-title">Chạy Tự Do</div>
                  <div className="race-mode-desc">
                    Vào thẳng đường đèo, chạy tự do, bạn bè vào/ra bất kỳ lúc nào.
                  </div>
                </label>

                <label className={`race-mode-card ${selectedMode === 'RACE' ? 'active' : ''}`}>
                  <input
                    type="radio"
                    name="roomMode"
                    value="RACE"
                    checked={selectedMode === 'RACE'}
                    onChange={() => setSelectedMode('RACE')}
                  />
                  <div className="race-mode-title">Đua Tranh Hạng</div>
                  <div className="race-mode-desc">
                    Vào phòng chờ Lobby, chủ phòng bấm Bắt đầu, xếp vạch xuất phát 3-2-1.
                  </div>
                </label>
              </div>
            </div>
          )}

          {displayedError && (
            <div className="login-error" role="alert">
              {displayedError}
            </div>
          )}

          <button type="submit" className="login-submit-btn" disabled={isLoading}>
            {isLoading
              ? isCreate
                ? 'ĐANG TẠO PHÒNG...'
                : 'ĐANG VÀO PHÒNG...'
              : isCreate
                ? 'TẠO PHÒNG & VÀO'
                : 'VÀO ĐƯỜNG ĐUA'}
          </button>
        </form>

        <div className="login-footer-actions">
          <button
            type="button"
            className="login-settings-btn"
            onClick={(e) => {
              e.stopPropagation();
              onOpenSettings();
            }}
          >
            <Settings size={15} />
            <span>Cài đặt điều khiển &amp; Âm thanh</span>
          </button>
        </div>
      </div>
    </div>
  );
};

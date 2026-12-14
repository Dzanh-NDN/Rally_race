import React, { useEffect, useState } from 'react';
import { Check, Copy, Flag, Wrench } from 'lucide-react';
import {
  clampRaceLaps,
  DEFAULT_RACE_LAPS,
  RoomInfo,
  getMapLabel,
} from '../../types/game.types';

export interface LobbyModalProps {
  isOpen: boolean;
  roomInfo: RoomInfo | null;
  onStartRace: () => void;
  onOpenGarage: () => void;
  onLeaveRoom: () => void;
}

export const LobbyModal: React.FC<LobbyModalProps> = ({
  isOpen,
  roomInfo,
  onStartRace,
  onOpenGarage,
  onLeaveRoom,
}) => {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const t = window.setTimeout(() => setCopied(false), 1600);
    return () => window.clearTimeout(t);
  }, [copied]);

  if (!isOpen || !roomInfo) return null;

  const players = Object.values(roomInfo.players || {});
  const amHost = roomInfo.myId === roomInfo.hostId;
  const hostPlayer = players.find((p) => p.id === roomInfo.hostId);
  const hostName = hostPlayer?.name || 'Chủ phòng';
  const totalLaps = clampRaceLaps(roomInfo.totalLaps, DEFAULT_RACE_LAPS);

  const handleCopy = async () => {
    const code = roomInfo.roomId.trim();
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
    } catch {
      setCopied(true);
    }
  };

  return (
    <div
      className="menu-overlay"
      onMouseDown={(e) => e.stopPropagation()}
      role="dialog"
      aria-modal="true"
      aria-label="Phòng chờ xuất phát"
    >
      <div className="menu-panel">
        <div className="lobby-top">
          <div>
            <div className="login-kicker">
              <span>Phòng chờ</span>
              <span aria-hidden="true">·</span>
              <span>Đua tranh hạng</span>
              <span aria-hidden="true">·</span>
              <span>{getMapLabel(roomInfo.mapId)}</span>
            </div>
            <h2>SẢNH XUẤT PHÁT</h2>
          </div>

          <div className="lobby-room-box">
            <span className="lobby-room-label">MÃ PHÒNG</span>
            <div className="lobby-room-code-row">
              <strong className="lobby-room-code tabular-nums">{roomInfo.roomId}</strong>
              <button type="button" className="lobby-copy-btn" onClick={handleCopy}>
                {copied ? (
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    <Check size={12} /> Đã chép
                  </span>
                ) : (
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    <Copy size={12} /> Sao chép
                  </span>
                )}
              </button>
            </div>
          </div>
        </div>

        <div className="lobby-race-meta-bar">
          <div className="lobby-race-meta-item">
            <Flag size={14} />
            <span>Số vòng đua:</span>
            <strong className="tabular-nums">{totalLaps} vòng</strong>
          </div>
          <div className="lobby-race-meta-fia tabular-nums">
            FIA: 25 · 18 · 15 · 12 · 10 (+2 FL)
          </div>
        </div>

        <div className="lobby-list-header">
          <span>Tay đua trong phòng</span>
          <span className="lobby-count tabular-nums">{players.length}/5</span>
        </div>

        <ul className="lobby-player-list">
          {players.map((p, idx) => {
            const isHost = p.id === roomInfo.hostId;
            const isMe = p.id === roomInfo.myId;
            const primary = p.carConfig?.primaryColor || p.carConfig?.color || '#d62828';
            const secondary = p.carConfig?.secondaryColor || primary;
            return (
              <li key={p.id} className={`lobby-player-item ${isMe ? 'me' : ''}`}>
                <div className="lobby-player-left">
                  <span
                    className="lobby-car-dot"
                    style={{
                      background: `linear-gradient(135deg, ${primary} 55%, ${secondary} 55%)`,
                    }}
                  />
                  <span className="tabular-nums">
                    {idx + 1}. {p.name || 'Racer'}
                  </span>
                </div>
                <div className="lobby-badges">
                  {isHost && <span className="tag-host">[HOST]</span>}
                  {isHost && isMe && <span aria-hidden="true">·</span>}
                  {isMe && <span className="tag-me">Bạn</span>}
                </div>
              </li>
            );
          })}
        </ul>

        <div className="lobby-status-msg">
          {amHost
            ? `Bạn là chủ phòng! Đấu ${totalLaps} vòng — Bấm "BẮT ĐẦU ĐUA" khi sẵn sàng.`
            : `Chặng đua ${totalLaps} vòng — Đang chờ chủ phòng (${hostName}) bấm bắt đầu...`}
        </div>

        <div className="lobby-actions">
          <button type="button" className="lobby-leave-btn" onClick={onLeaveRoom}>
            Rời phòng
          </button>
          <button type="button" className="lobby-garage-btn" onClick={onOpenGarage}>
            <Wrench size={15} />
            <span>GARAGE</span>
          </button>
          {amHost && (
            <button type="button" className="lobby-start-btn" onClick={onStartRace}>
              BẮT ĐẦU ĐUA
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
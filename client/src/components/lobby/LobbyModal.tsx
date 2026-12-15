import React, { useEffect, useState } from 'react';
import { ArrowLeftRight, Check, Copy, Eye, Flag, Users, Wrench } from 'lucide-react';
import {
  clampRaceLaps,
  DEFAULT_RACE_LAPS,
  MAX_RACERS_PER_ROOM,
  MAX_SPECTATORS_PER_ROOM,
  PlayerRole,
  RoomInfo,
  getMapLabel,
} from '../../types/game.types';

export interface LobbyModalProps {
  isOpen: boolean;
  roomInfo: RoomInfo | null;
  onStartRace: () => void;
  onOpenGarage: () => void;
  onSwitchRole: (targetRole?: PlayerRole) => void;
  onLeaveRoom: () => void;
}

export const LobbyModal: React.FC<LobbyModalProps> = ({
  isOpen,
  roomInfo,
  onStartRace,
  onOpenGarage,
  onSwitchRole,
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
  const racers = players.filter((p) => p.role !== 'spectator');
  const spectators = players.filter((p) => p.role === 'spectator');

  const maxRacers = roomInfo.maxRacers ?? MAX_RACERS_PER_ROOM;
  const maxSpectators = roomInfo.maxSpectators ?? MAX_SPECTATORS_PER_ROOM;

  const me = players.find((p) => p.id === roomInfo.myId);
  const myRole: PlayerRole = roomInfo.myRole || me?.role || 'racer';
  const amSpectator = myRole === 'spectator';
  const canSwitchRole = amSpectator
    ? racers.length < maxRacers
    : spectators.length < maxSpectators;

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
      <div className="menu-panel menu-panel-wide">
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

        <div className="lobby-roles-grid">
          <div className="lobby-role-column">
            <div className="lobby-list-header">
              <span className="lobby-list-title">
                <Users size={13} />
                <span>Tay đua tham chiến</span>
              </span>
              <span className="lobby-count tabular-nums">
                {racers.length}/{maxRacers}
              </span>
            </div>

            <ul className="lobby-player-list">
              {racers.length === 0 ? (
                <li className="lobby-empty-slot">Chưa có tay đua nào ở vạch xuất phát.</li>
              ) : (
                racers.map((p, idx) => {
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
                })
              )}
            </ul>
          </div>

          <div className="lobby-role-column">
            <div className="lobby-list-header">
              <span className="lobby-list-title spectator">
                <Eye size={13} />
                <span>Khán giả theo dõi</span>
              </span>
              <span className="lobby-count spectator tabular-nums">
                {spectators.length}/{maxSpectators}
              </span>
            </div>

            <ul className="lobby-player-list lobby-spectator-list">
              {spectators.length === 0 ? (
                <li className="lobby-empty-slot">Chưa có khán giả trong phòng.</li>
              ) : (
                spectators.map((p, idx) => {
                  const isHost = p.id === roomInfo.hostId;
                  const isMe = p.id === roomInfo.myId;
                  return (
                    <li
                      key={p.id}
                      className={`lobby-player-item spectator ${isMe ? 'me' : ''}`}
                    >
                      <div className="lobby-player-left">
                        <Eye size={13} color="#80deea" />
                        <span className="tabular-nums">
                          {idx + 1}. {p.name || 'Spectator'}
                        </span>
                      </div>
                      <div className="lobby-badges">
                        <span className="tag-spectator">Khán giả</span>
                        {isHost && <span className="tag-host">[HOST]</span>}
                        {isMe && <span className="tag-me">Bạn</span>}
                      </div>
                    </li>
                  );
                })
              )}
            </ul>
          </div>
        </div>

        <div className="lobby-status-msg">
          {racers.length === 0
            ? 'Cần ít nhất 1 tay đua ở vạch xuất phát để bắt đầu trận đấu.'
            : amHost
              ? `Bạn là chủ phòng! Đấu ${totalLaps} vòng — Bấm "BẮT ĐẦU ĐUA" khi sẵn sàng.`
              : amSpectator
                ? `Bạn đang ở slot Khán giả (${hostName} làm chủ phòng). Bạn có thể chuyển sang Tay đua nếu còn chỗ.`
                : `Chặng đua ${totalLaps} vòng — Đang chờ chủ phòng (${hostName}) bấm bắt đầu...`}
        </div>

        <div className="lobby-actions">
          <button type="button" className="lobby-leave-btn" onClick={onLeaveRoom}>
            Rời phòng
          </button>

          <button
            type="button"
            className={`lobby-role-btn ${amSpectator ? 'to-racer' : 'to-spectator'}`}
            disabled={!canSwitchRole}
            onClick={() => onSwitchRole(amSpectator ? 'racer' : 'spectator')}
            title={
              !canSwitchRole
                ? amSpectator
                  ? 'Slot Tay đua đã đầy (5/5)'
                  : 'Slot Khán giả đã đầy (5/5)'
                : undefined
            }
          >
            <ArrowLeftRight size={15} />
            <span>{amSpectator ? 'Làm Tay đua' : 'Làm Khán giả'}</span>
          </button>

          {!amSpectator && (
            <button type="button" className="lobby-garage-btn" onClick={onOpenGarage}>
              <Wrench size={15} />
              <span>GARAGE</span>
            </button>
          )}

          {amHost && (
            <button
              type="button"
              className="lobby-start-btn"
              disabled={racers.length === 0}
              onClick={onStartRace}
            >
              BẮT ĐẦU ĐUA
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
import React, { useEffect } from 'react';
import { Award, LogOut, RotateCcw, Trophy } from 'lucide-react';
import {
  getMapLabel,
  LeaderboardEntry,
  MapId,
  RaceEndReason,
} from '../../types/game.types';

export interface RaceResultModalProps {
  isOpen: boolean;
  mapId?: MapId | null;
  reason?: RaceEndReason;
  results: LeaderboardEntry[];
  isHost: boolean;
  onLeaveToMenu: () => void;
  onReturnToLobby: () => void;
}

function formatRaceTime(ms: number): string {
  const safeMs = Math.max(0, Math.round(ms));
  const centis = Math.floor((safeMs % 1000) / 10);
  const totalSeconds = Math.floor(safeMs / 1000);
  const seconds = totalSeconds % 60;
  const minutes = Math.floor(totalSeconds / 60);
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  const cc = String(centis).padStart(2, '0');
  return `${mm}:${ss}.${cc}`;
}

function getRankTierClass(rank: number): string {
  if (rank === 1) return 'gold';
  if (rank === 2) return 'silver';
  if (rank === 3) return 'bronze';
  return 'standard';
}

export const RaceResultModal: React.FC<RaceResultModalProps> = ({
  isOpen,
  mapId,
  reason,
  results,
  isHost,
  onLeaveToMenu,
  onReturnToLobby,
}) => {
  useEffect(() => {
    if (!isOpen) return;
    if (document.pointerLockElement) {
      document.exitPointerLock();
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const sortedResults = [...results].sort((a, b) => {
    const scoreA = a.totalScore ?? a.driftScore ?? 0;
    const scoreB = b.totalScore ?? b.driftScore ?? 0;
    if (scoreB !== scoreA) return scoreB - scoreA;
    return a.rank - b.rank;
  });

  const mapLabel = getMapLabel(mapId);
  const reasonLabel =
    reason === 'all_finished'
      ? 'Tất cả tay đua đã hoàn thành chặng đua'
      : 'Đã hết 20 giây đếm ngược chốt kết quả';

  return (
    <div
      className="race-result-overlay"
      onMouseDown={(e) => e.stopPropagation()}
      role="dialog"
      aria-modal="true"
      aria-labelledby="race-result-title"
    >
      <div className="race-result-panel">
        <div className="race-result-header">
          <div className="race-result-kicker">
            <Trophy size={15} />
            <span>{mapLabel}</span>
            <span aria-hidden="true">·</span>
            <span>{reasonLabel}</span>
          </div>
          <h2 id="race-result-title" className="race-result-title">
            KẾT QUẢ CUỘC ĐUA
          </h2>
        </div>

        <div className="race-result-table-wrap">
          <table className="race-result-table">
            <thead>
              <tr>
                <th>Hạng</th>
                <th>Tay đua</th>
                <th>Thời gian</th>
                <th>{mapId === 'endless_highway' ? 'Lạng Lách' : 'Điểm Drift'}</th>
                <th>Tổng điểm</th>
              </tr>
            </thead>
            <tbody>
              {sortedResults.map((entry, idx) => {
                const rank = entry.rank || idx + 1;
                const tierClass = getRankTierClass(rank);
                const driftScore = entry.driftScore ?? 0;
                const driftRings = entry.driftRings ?? Math.floor(driftScore / 500);
                const timeScore = entry.timeScore ?? 0;
                const totalScore = entry.totalScore ?? timeScore + driftScore;
                const hasFinishTime = entry.finished && typeof entry.finishTimeMs === 'number';

                return (
                  <tr
                    key={entry.id}
                    className={`race-result-row ${entry.isMe ? 'me' : ''} ${
                      rank <= 3 ? `top-${rank}` : ''
                    }`}
                  >
                    <td className="race-result-rank-cell">
                      <span className={`race-rank-badge ${tierClass} tabular-nums`}>
                        {rank <= 3 && <Award size={14} />}
                        <span>#{rank}</span>
                      </span>
                    </td>
                    <td className="race-result-player-cell">
                      <span
                        className="lobby-car-dot"
                        style={{ background: entry.color || '#d62828' }}
                      />
                      <span className="race-result-player-name">{entry.name}</span>
                      {entry.isMe && <span className="tag-me">Bạn</span>}
                      {entry.isHost && <span className="tag-host">[HOST]</span>}
                    </td>
                    <td className="race-result-time-cell tabular-nums">
                      {hasFinishTime ? (
                        <span className="race-time-done">{formatRaceTime(entry.finishTimeMs!)}</span>
                      ) : (
                        <span className="race-time-dnf">{entry.statusText || 'Chưa xong'}</span>
                      )}
                    </td>
                    <td className="race-result-drift-cell tabular-nums">
                      <span className="race-drift-pts">
                        +{driftScore.toLocaleString('vi-VN')}
                      </span>
                      <span className="race-drift-rings">
                        ({driftRings} {mapId === 'endless_highway' ? 'lần' : 'vòng'})
                      </span>
                    </td>
                    <td className="race-result-total-cell tabular-nums">
                      <span className="race-total-score">
                        {totalScore.toLocaleString('vi-VN')}
                      </span>
                      {hasFinishTime && timeScore > 0 && (
                        <span className="race-time-pts">
                          TG: +{timeScore.toLocaleString('vi-VN')}
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {!isHost && (
          <div className="race-result-guest-hint">
            Bạn có thể thoát về Menu hoặc chờ Chủ phòng đưa cả phòng về Lobby để chơi lại.
          </div>
        )}

        <div className="race-result-actions">
          <button
            type="button"
            className="race-result-btn exit"
            onClick={onLeaveToMenu}
          >
            <LogOut size={18} />
            <span>Thoát về Menu</span>
          </button>

          {isHost && (
            <button
              type="button"
              className="race-result-btn lobby"
              onClick={onReturnToLobby}
            >
              <RotateCcw size={18} />
              <span>Chơi lại / Về Lobby</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

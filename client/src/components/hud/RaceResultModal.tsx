import React, { useEffect } from 'react';
import { Award, LogOut, RotateCcw, Trophy, Zap } from 'lucide-react';
import {
  getMapLabel,
  LeaderboardEntry,
  MapId,
  RACE_FINISH_COUNTDOWN_SECONDS,
  RaceEndReason,
} from '../../types/game.types';

export interface RaceResultModalProps {
  isOpen: boolean;
  mapId?: MapId | null;
  totalLaps?: number;
  reason?: RaceEndReason;
  results: LeaderboardEntry[];
  isHost: boolean;
  onLeaveToMenu: () => void;
  onReturnToLobby: () => void;
}

const FIA_POINTS_FALLBACK: Record<number, number> = {
  1: 25,
  2: 18,
  3: 15,
  4: 12,
  5: 10,
};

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
  totalLaps,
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

  const sortedResults = [...results].sort((a, b) => a.rank - b.rank);

  const mapLabel = getMapLabel(mapId);
  const resolvedLaps = totalLaps ?? sortedResults[0]?.totalLaps;
  const reasonLabel =
    reason === 'all_finished'
      ? 'Tất cả tay đua đã hoàn thành chặng đua'
      : `Đã hết ${RACE_FINISH_COUNTDOWN_SECONDS} giây đếm ngược chốt kết quả`;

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
            {typeof resolvedLaps === 'number' && resolvedLaps > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">{resolvedLaps} vòng</span>
              </>
            )}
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
                <th>Tổng thời gian</th>
                <th>Fastest Lap</th>
                <th>Điểm FIA</th>
              </tr>
            </thead>
            <tbody>
              {sortedResults.map((entry, idx) => {
                const rank = entry.rank || idx + 1;
                const tierClass = getRankTierClass(rank);
                const hasFinishTime = entry.finished && typeof entry.finishTimeMs === 'number';
                const hasBestLap =
                  typeof entry.bestLapMs === 'number' &&
                  Number.isFinite(entry.bestLapMs) &&
                  entry.bestLapMs > 0;
                const isFastestLap = Boolean(entry.isFastestLap);
                const flBonus =
                  typeof entry.fastestLapBonus === 'number'
                    ? entry.fastestLapBonus
                    : entry.finished && isFastestLap
                      ? 2
                      : 0;
                const fiaPoints =
                  typeof entry.fiaPoints === 'number'
                    ? entry.fiaPoints
                    : entry.finished
                      ? (FIA_POINTS_FALLBACK[rank] ?? 0) + flBonus
                      : 0;
                const completedLaps = entry.completedLaps ?? 0;
                const entryTotalLaps = entry.totalLaps ?? resolvedLaps ?? 3;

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
                      {isFastestLap && (
                        <span className="race-fl-badge" title="Vòng chạy nhanh nhất trận">
                          <Zap size={11} />
                          <span>FASTEST LAP</span>
                        </span>
                      )}
                    </td>
                    <td className="race-result-time-cell tabular-nums">
                      {hasFinishTime ? (
                        <span className="race-time-done">{formatRaceTime(entry.finishTimeMs!)}</span>
                      ) : (
                        <div className="race-dnf-stack">
                          <span className="race-time-dnf">{entry.statusText || 'DNF'}</span>
                          <span className="race-dnf-laps">
                            ({completedLaps}/{entryTotalLaps} vòng)
                          </span>
                        </div>
                      )}
                    </td>
                    <td className="race-result-drift-cell tabular-nums">
                      {hasBestLap ? (
                        <span className={`race-bestlap-val ${isFastestLap ? 'fastest' : ''}`}>
                          {formatRaceTime(entry.bestLapMs!)}
                        </span>
                      ) : (
                        <span className="race-drift-rings">--:--.--</span>
                      )}
                    </td>
                    <td className="race-result-total-cell tabular-nums">
                      <span className="race-total-score">+{fiaPoints} đ</span>
                      {flBonus > 0 && (
                        <span className="race-time-pts race-fl-bonus">
                          (+{flBonus} đ Fastest Lap)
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
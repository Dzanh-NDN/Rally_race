import React from 'react';
import { Eye, Trophy } from 'lucide-react';
import { LeaderboardEntry, RoomMode } from '../../types/game.types';

export interface LeaderboardProps {
  visible: boolean;
  collapsed: boolean;
  shiftedByAdmin: boolean;
  mode: RoomMode;
  raceFinished: boolean;
  isSpectator?: boolean;
  entries: LeaderboardEntry[];
  activeSpectateId: string | null;
  onToggleCollapse: () => void;
  onSelectSpectate: (playerId: string) => void;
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

export const Leaderboard: React.FC<LeaderboardProps> = ({
  visible,
  collapsed,
  shiftedByAdmin,
  mode,
  raceFinished,
  isSpectator = false,
  entries,
  activeSpectateId,
  onToggleCollapse,
  onSelectSpectate,
}) => {
  if (!visible || entries.length === 0) return null;

  const isRace = mode === 'RACE';
  const showResultsHeader = isRace && (raceFinished || entries.some((entry) => entry.finished));

  return (
    <aside
      className={`leaderboard-card ${shiftedByAdmin ? 'shifted' : ''}`}
      aria-label="Bảng xếp hạng tay đua"
      onMouseDown={(e) => e.stopPropagation()}
    >
      <div className="leaderboard-header">
        <span className="leaderboard-title">
          <Trophy size={13} />
          <span>
            {isRace
              ? showResultsHeader
                ? 'Kết quả cuộc đua'
                : 'Bảng xếp hạng'
              : 'Tay đua trong phòng'}
          </span>
        </span>
        <button type="button" className="leaderboard-toggle-btn" onClick={onToggleCollapse}>
          {collapsed ? 'Mở (L)' : 'Ẩn (L)'}
        </button>
      </div>

      {!collapsed && (
        <ul className="leaderboard-list">
          {entries.map((entry) => {
            const canSpectate =
              !entry.isMe && (isSpectator || isRace) && (!isRace || (!raceFinished && !entry.finished));
            const isBeingWatched = activeSpectateId === entry.id;
            const finishedText =
              typeof entry.finishTimeMs === 'number'
                ? formatRaceTime(entry.finishTimeMs)
                : 'Về đích';
            const isDnf = isRace && raceFinished && !entry.finished;

            let rightText: string;
            if (!isRace) {
              rightText = `${entry.speedKmh} km/h`;
            } else if (entry.finished) {
              rightText = finishedText;
            } else if (raceFinished) {
              rightText = entry.statusText || 'DNF';
            } else {
              const lapNum = entry.currentLap ?? 1;
              const totLaps = entry.totalLaps ?? 3;
              const cpNum = entry.currentCheckpoint ?? 0;
              const totCp = entry.totalCheckpoints ?? 4;
              rightText = `L${Math.min(lapNum, totLaps)}/${totLaps} · CP${cpNum}/${totCp}`;
            }

            return (
              <li
                key={entry.id}
                className={`leaderboard-row ${entry.isMe ? 'me' : ''} ${canSpectate ? 'clickable' : ''} ${isBeingWatched ? 'watching' : ''}`}
                title={canSpectate ? `Click để theo dõi ${entry.name}` : undefined}
                onClick={() => {
                  if (canSpectate) onSelectSpectate(entry.id);
                }}
              >
                <div className="leaderboard-left">
                  <span className="leaderboard-rank tabular-nums">#{entry.rank}</span>
                  <span
                    className="lobby-car-dot"
                    style={{ width: 9, height: 9, background: entry.color }}
                  />
                  <span className="leaderboard-name">
                    {entry.name}
                    {entry.isMe ? ' (Bạn)' : ''}
                  </span>
                  {isBeingWatched && <Eye size={12} color="#ffcc80" />}
                </div>
                <div className={`leaderboard-right tabular-nums ${isDnf ? 'leaderboard-dnf' : ''}`}>
                  {rightText}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </aside>
  );
};